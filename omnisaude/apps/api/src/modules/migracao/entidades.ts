import { HttpStatus } from '@nestjs/common';
import { ENTIDADES_MIGRACAO, type ConferenciaMigracao, type EntidadeMigracao, type RecusaMigracao } from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import { DomainError } from '../../core/errors';
import { calcularConferencia } from './conferencia';
import { ROTULO_CAMPO, type ContextoNormalizacao, type QuemImporta } from './pessoas';
import { contarDecisoes, gravarLote, resolverLote, type Decisao } from './pessoas-banco';
import { ClassificadorDoArquivo, type Acumulador, type LinhaClassificada, type LinhaDuplicada, type LinhaValida, type NaoAceitos } from './processamento';

/**
 * Registro das entidades do legado na API: o que cada uma faz em cada passo da migração. A leitura do arquivo (CSV,
 * XLSX ou o leitor de outra fonte), o mapeamento, a prévia e a aplicação em lotes retomável, os vínculos
 * (legacy_links), a trilha e os CSV são os mesmos para todas.
 *
 * Para a próxima entidade (agendas e agendamentos na entrega 2; atendimentos e encaminhamentos na 3): as colunas do
 * modelo em @omnisaude/shared (COLUNAS_DA_ENTIDADE, e `disponivel: true` em ENTIDADES_MIGRACAO) e uma implementação
 * aqui, no molde da de pessoas (pessoas.ts, processamento.ts, pessoas-banco.ts e conferencia.ts): a normalização da
 * linha, as chaves da duplicidade, a resolução contra o banco (o código do legado pelo vínculo; as pessoas, os
 * profissionais e as unidades das linhas pelos vínculos das entidades já importadas), a gravação do lote e a
 * conferência de totais com as quebras da entidade.
 */

type Db = TenantPrisma.TransactionClient;

/** Teto das recusas decididas contra o banco guardadas no resultado da aplicação. */
export const MAX_RECUSAS_APLICACAO = 1000;

export interface ImplementacaoDaEntidade<D> {
  /** Campo → rótulo (CSV de pendências e prévia). */
  rotulosDosCampos: Record<string, string>;
  /** A passada pelo arquivo: normaliza, recusa e acha a duplicidade dentro do arquivo, linha a linha e em ordem. */
  classificador(ctx: ContextoNormalizacao, referencia: string): { classificar(linha: number, ordem: number, valores: Record<string, string>): LinhaClassificada };
  /** As linhas válidas de um lote contra o banco (só lê): o que cada uma vai ser. */
  resolverLote(db: Db, sistema: string, lote: LinhaValida[], reivindicados: Map<string, string>): Promise<D[]>;
  /** Conta as decisões no acumulador (e guarda as recusas decididas contra o banco). */
  contarDecisoes(acc: Acumulador, decisoes: D[], referencia: string, recusasDoBanco?: RecusaMigracao[]): void;
  /** Grava o lote, dentro da transação dele: os registros, os vínculos e o que vai para a trilha. */
  gravarLote(
    tx: Db,
    args: { importacao: string; sistema: string; quem: QuemImporta; fuso: string; decisoes: D[]; duplicadas: LinhaDuplicada[] },
  ): Promise<{ auditoria: { action: string; entityType: string; entityId: string; payload: unknown }[] }>;
  /** Conferência de totais origem × destino da importação aplicada. */
  conferencia(db: Db, args: { importacao: string; sistema: string; referencia: string; naoAceitos: NaoAceitos; linhas: number; recusados: number; duplicados: number }): Promise<ConferenciaMigracao>;
}

const PESSOAS: ImplementacaoDaEntidade<Decisao> = {
  rotulosDosCampos: ROTULO_CAMPO,
  classificador: (ctx, referencia) => new ClassificadorDoArquivo(ctx, referencia),
  resolverLote,
  contarDecisoes: (acc, decisoes, referencia, recusas) => contarDecisoes(acc, decisoes, referencia, recusas, MAX_RECUSAS_APLICACAO),
  gravarLote,
  conferencia: calcularConferencia,
};

const IMPLEMENTACOES: Partial<Record<EntidadeMigracao, ImplementacaoDaEntidade<unknown>>> = {
  PESSOAS: PESSOAS as ImplementacaoDaEntidade<unknown>,
};

export function implementacaoDaEntidade(entidade: EntidadeMigracao): ImplementacaoDaEntidade<unknown> {
  const impl = IMPLEMENTACOES[entidade];
  if (!impl) throw new DomainError('ENTIDADE_INDISPONIVEL', `A importação de ${ENTIDADES_MIGRACAO[entidade].rotulo.toLowerCase()} ainda não está disponível.`, HttpStatus.UNPROCESSABLE_ENTITY);
  return impl;
}
