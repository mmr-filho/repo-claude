import { HttpStatus } from '@nestjs/common';
import {
  ENTIDADES_MIGRACAO,
  type AvisoMigracao,
  type CampoDePara,
  type ConferenciaMigracao,
  type ContagensMigracao,
  type DeParaValores,
  type EntidadeMigracao,
  type ExtraMigracao,
  type MapeamentoColunas,
  type RecusaMigracao,
} from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import { DomainError } from '../../core/errors';
import type { VagasService } from '../agenda/vagas.service';
import { AGENDAMENTOS } from './agendamentos';
import { AGENDAS } from './agendas';
import { ATENDIMENTOS } from './atendimentos';
import { calcularConferencia } from './conferencia';
import { COTAS_DIA } from './cotas-dia';
import { ENCAMINHAMENTOS } from './encaminhamentos';
import { ROTULO_CAMPO, type ContextoNormalizacao, type QuemImporta } from './pessoas';
import { contarDecisoes, gravarLote, resolverLote, type Decisao } from './pessoas-banco';
import { ClassificadorDoArquivo, type Acumulador, type DuplicadaDoArquivo, type LinhaClassificada, type LinhaDuplicada, type LinhaValida, type NaoAceitos } from './processamento';

/**
 * Registro das entidades do legado na API: o que cada uma faz em cada passo da migração. A leitura do arquivo (CSV,
 * XLSX ou o leitor de outra fonte), o mapeamento, a prévia e a aplicação em lotes retomável, os vínculos
 * (legacy_links), a trilha e os CSV são os mesmos para todas.
 *
 * Pessoas (entrega 1): pessoas.ts, processamento.ts, pessoas-banco.ts e conferencia.ts. Agendas, cotas do dia e
 * agendamentos (entrega 2): agendas.ts, cotas-dia.ts e agendamentos.ts, com a leitura comum em agenda-legado.ts e a
 * conferência em conferencia-agenda.ts. Atendimentos e encaminhamentos (entrega 3): atendimentos.ts e
 * encaminhamentos.ts, com as tabelas da conferência em conferencia-atendimento.ts. Para a próxima entidade: as colunas
 * do modelo em @omnisaude/shared (COLUNAS_DA_ENTIDADE, e `disponivel: true` em ENTIDADES_MIGRACAO) e uma implementação
 * aqui, no mesmo molde: a normalização da linha, as chaves da duplicidade, a resolução contra o banco (o código do
 * legado pelo vínculo; as pessoas, os profissionais e as unidades das linhas pelos vínculos das entidades já
 * importadas), a gravação do lote e a conferência de totais com as quebras da entidade.
 */

type Db = TenantPrisma.TransactionClient;

/** Teto das recusas decididas contra o banco guardadas no resultado da aplicação. */
export const MAX_RECUSAS_APLICACAO = 1000;

/** O que a passada e o banco de cada entidade recebem além da linha: o dia, o fuso, o de-para, as vagas da agenda. */
export interface ContextoDaEntidade extends ContextoNormalizacao {
  /** A importação (os vínculos e as unidades criadas levam o id dela). */
  importacao: string;
  fuso: string;
  agora: Date;
  /** Na prévia nada é gravado; na aplicação, o lote roda dentro da transação dele (com as travas). */
  modo: 'PREVIA' | 'APLICACAO';
  /** O de-para dos valores escolhido na prévia (e o guardado da instituição). */
  dePara: DeParaValores;
  vagas: VagasService;
  /** O que a entidade leu do banco antes da passada (preparar): os tipos de vaga, por exemplo. */
  dados: unknown;
  /** O município da instituição (a unidade externa criada pela importação fica nele). */
  ibgeDaInstituicao: () => Promise<string>;
  /** Estado da passada inteira (a prévia simula os lotes anteriores sem gravar). */
  estado: Map<string, unknown>;
}

/** A passada pelo arquivo, linha a linha e em ordem; `fim` devolve os itens guardados (as linhas agrupadas). */
export interface ClassificadorDaEntidade<V, Dup extends DuplicadaDoArquivo> {
  classificar(linha: number, ordem: number, valores: Record<string, string>): LinhaClassificada<V, Dup>;
  fim?(): LinhaClassificada<V, Dup>[];
  /** O de-para dos valores que o arquivo trouxe (para a prévia). */
  dePara?(): CampoDePara[];
}

export interface ItemDeAuditoria {
  action: string;
  entityType: string;
  entityId: string;
  payload: unknown;
}

export interface ImplementacaoDaEntidade<D, V = LinhaValida, Dup extends DuplicadaDoArquivo = LinhaDuplicada> {
  /** Campo → rótulo (CSV de pendências e prévia). */
  rotulosDosCampos: Record<string, string>;
  /** Lê do banco o que a passada precisa (as opções do de-para), uma vez antes dela. */
  preparar?(db: Db, sistema: string): Promise<unknown>;
  /** A passada pelo arquivo: normaliza, recusa e acha a duplicidade dentro do arquivo, linha a linha e em ordem. */
  classificador(ctx: ContextoDaEntidade, referencia: string): ClassificadorDaEntidade<V, Dup>;
  /**
   * As linhas válidas de um lote contra o banco: o que cada uma vai ser. Na prévia só lê; na aplicação roda na transação
   * do lote e pode travar (a pessoa, a linha do dia) antes de decidir, na ordem de docs/AGENDA.md (seção 4).
   */
  resolverLote(db: Db, sistema: string, lote: V[], reivindicados: Map<string, string>, ctx: ContextoDaEntidade): Promise<D[]>;
  /** Conta as decisões no acumulador (e guarda as recusas e os avisos decididos contra o banco). */
  contarDecisoes(acc: Acumulador, decisoes: D[], referencia: string, recusasDoBanco?: RecusaMigracao[], avisosDoBanco?: AvisoMigracao[]): void;
  /**
   * Os motivos decididos contra o banco (não pelo arquivo): depois de começar a aplicação, as pendências desses motivos
   * são as da aplicação, no lugar das da prévia (o banco pode ter mudado entre as duas).
   */
  motivosDoBanco: { recusas: ReadonlySet<string>; avisos: ReadonlySet<string> };
  /** Avisos gerais da prévia (a coluna opcional que não veio no arquivo, por exemplo). */
  avisosDaPrevia?(contagens: ContagensMigracao, mapeamento: MapeamentoColunas): string[];
  /** Grava o lote, dentro da transação dele: os registros, os vínculos e o que vai para a trilha. */
  gravarLote(tx: Db, args: { importacao: string; sistema: string; quem: QuemImporta; fuso: string; decisoes: D[]; duplicadas: Dup[]; ctx: ContextoDaEntidade }): Promise<{ auditoria: ItemDeAuditoria[] }>;
  /**
   * Depois do último lote: na aplicação, numa transação (as remarcações cuja origem veio depois no arquivo); na prévia,
   * só conta (ctx.modo).
   */
  finalizar?(tx: Db, args: { importacao: string; sistema: string; quem: QuemImporta; ctx: ContextoDaEntidade }): Promise<{ auditoria: ItemDeAuditoria[]; extras?: Partial<Record<ExtraMigracao, number>> }>;
  /** Conferência de totais origem × destino da importação aplicada. */
  conferencia(
    db: Db,
    args: { importacao: string; sistema: string; referencia: string; naoAceitos: NaoAceitos; linhas: number; recusados: number; duplicados: number; resultado: ContagensMigracao; fuso: string },
  ): Promise<ConferenciaMigracao>;
}

const PESSOAS: ImplementacaoDaEntidade<Decisao> = {
  rotulosDosCampos: ROTULO_CAMPO,
  motivosDoBanco: { recusas: new Set(['CPF_DE_OUTRA_PESSOA', 'CNS_DE_OUTRA_PESSOA']), avisos: new Set() },
  classificador: (ctx, referencia) => new ClassificadorDoArquivo(ctx, referencia),
  resolverLote: (db, sistema, lote, reivindicados) => resolverLote(db, sistema, lote, reivindicados),
  contarDecisoes: (acc, decisoes, referencia, recusas) => contarDecisoes(acc, decisoes, referencia, recusas, MAX_RECUSAS_APLICACAO),
  gravarLote: (tx, a) => gravarLote(tx, a),
  conferencia: (db, a) => calcularConferencia(db, a),
};

type Qualquer = ImplementacaoDaEntidade<unknown, unknown, DuplicadaDoArquivo>;

const IMPLEMENTACOES: Partial<Record<EntidadeMigracao, Qualquer>> = {
  PESSOAS: PESSOAS as unknown as Qualquer,
  AGENDAS: AGENDAS as unknown as Qualquer,
  COTAS_DIA: COTAS_DIA as unknown as Qualquer,
  AGENDAMENTOS: AGENDAMENTOS as unknown as Qualquer,
  ATENDIMENTOS: ATENDIMENTOS as unknown as Qualquer,
  ENCAMINHAMENTOS: ENCAMINHAMENTOS as unknown as Qualquer,
};

export function implementacaoDaEntidade(entidade: EntidadeMigracao): Qualquer {
  const impl = IMPLEMENTACOES[entidade];
  if (!impl) throw new DomainError('ENTIDADE_INDISPONIVEL', `A importação de ${ENTIDADES_MIGRACAO[entidade].rotulo.toLowerCase()} ainda não está disponível.`, HttpStatus.UNPROCESSABLE_ENTITY);
  return impl;
}
