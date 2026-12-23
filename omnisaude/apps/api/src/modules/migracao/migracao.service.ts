import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { TenantPrisma, type MasterClient } from '@omnisaude/database';
import {
  CHAVE_DE_PARA,
  colunasDaEntidade,
  dependenciaDaEntidade,
  ENTIDADES_MIGRACAO,
  errosDoMapeamento,
  isEntidadeMigracao,
  localDateString,
  MOTIVOS_AVISO,
  normalizarCabecalho,
  PRAZO_PREVIA_MIGRACAO_DIAS,
  SISTEMA_LEGADO,
  sugerirMapeamento,
  type AvisoMigracao,
  type CodificacaoMigracao,
  type ColunaArquivo,
  type ConferenciaMigracao,
  type ContagensMigracao,
  type DeParaValores,
  type DetalheMigracao,
  type EntidadeMigracao,
  type EntidadeMigracaoInfo,
  type ErroMigracao,
  type EstruturaArquivo,
  type EtapaMigracao,
  type ExtraMigracao,
  type MapeamentoColunas,
  type MapeamentoSalvo,
  type OrigemMapeamento,
  type PreviaMigracao,
  type RecusaMigracao,
  type RespostaMigracao,
  type ResultadoMigracao,
  type ResumoMigracao,
  type StatusMigracao,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { MASTER_DB, TenantsService } from '../../core/database';
import { conflict, DomainError, notFound } from '../../core/errors';
import { CargasDoProcesso } from '../../core/raw-body';
import { VagasService } from '../agenda/vagas.service';
import { juntarDePara } from './agenda-legado';
import { MAX_AVISOS_APLICACAO } from './agendas';
import { conferenciaCsv, linhaCsv } from './conferencia';
import { implementacaoDaEntidade, MAX_RECUSAS_APLICACAO, type ContextoDaEntidade } from './entidades';
import { ErroArquivo, lerTabela, type TabelaLida } from './leitura';
import { MAX_NOMES_FOLHAS } from './leitura/xlsx';
import { modeloCsv, modeloXlsx, TIPO_XLSX } from './modelo';
import { cabecalhoDaColuna, esconderDocumentos, exemplosDasColunas, type QuemImporta } from './pessoas';
import { Acumulador, contagensVazias, duplicadoDaLinha, somarContagens, somarNaoAceitos, type DuplicadaDoArquivo, type LinhaClassificada, type NaoAceitos } from './processamento';

/**
 * Migração do legado (Fase 1, entrega 1; critério 3 "mesmos dados"), no molde da importação oficial da vigilância:
 * o envio guarda o arquivo (RECEBIDA) com a estrutura lida e o mapeamento sugerido; a prévia (em segundo plano) lê o
 * arquivo inteiro com o mapeamento escolhido e conta novos, alterados, iguais, vinculados, recusados por motivo e
 * duplicados, sem gravar nada; a aplicação (em segundo plano) grava em lotes, cada lote numa transação com o cursor e
 * o resultado acumulado, e a interrompida continua do cursor; no fim, a conferência origem × destino fica com a
 * importação e o arquivo e os exemplos são apagados. Reaplicar o mesmo arquivo não duplica: os vínculos
 * (legacy_links) acham cada código.
 *
 * Um trabalho (prévia ou aplicação) por instituição de cada vez (409 MIGRACAO_OCUPADA), e o arquivo na memória conta
 * nas cargas do processo (core/raw-body), como os envios da vigilância e da SIGTAP. O pedido espera o trabalho até
 * `esperaMs`: terminou, responde como sempre; senão, 202 e a tela acompanha pelo detalhe. Sinal de vida parado há mais
 * de 2 min, fora deste processo, é trabalho interrompido (o servidor reiniciou): a prévia volta a RECEBIDA com o erro; a
 * aplicação fica APLICANDO sem a marca, para ser retomada.
 */

type Db = TenantPrisma.TransactionClient;
const DIA = 86_400_000;
/** Fatia do arquivo gravada ou lida por comando no banco. */
const FATIA = 4 * 1024 * 1024;

const MSG_OCUPADA = 'Outra importação do legado está sendo processada agora. Acompanhe no histórico e tente de novo quando ela terminar.';
const ERRO_PREVIA_INTERROMPIDA: ErroMigracao = { codigo: 'PREVIA_INTERROMPIDA', mensagem: 'A prévia foi interrompida (o servidor reiniciou). Gere a prévia de novo.' };
const ERRO_APLICACAO_INTERROMPIDA: ErroMigracao = {
  codigo: 'APLICACAO_INTERROMPIDA',
  mensagem: 'A aplicação foi interrompida (o servidor reiniciou). Retome: ela continua de onde parou, sem repetir o que já foi gravado.',
};

/** O que fica gravado no apply_result: o resultado da API mais o que a conferência e a retomada precisam. */
interface ResultadoGravado extends ResultadoMigracao {
  naoAceitos: NaoAceitos;
  /** Data de referência da idade na conferência (a do começo da aplicação, a mesma na retomada). */
  referencia: string;
}

interface Importacao {
  id: string;
  entity: string;
  source: string;
  status: StatusMigracao;
  fileName: string;
  fileFormat: string;
  sha256: string;
  sizeBytes: number;
  encoding: string | null;
  structure: unknown;
  mapping: unknown;
  mappingOrigin: string | null;
  counts: unknown;
  warnings: unknown;
  createdBy: string;
  createdAt: Date;
  previewedAt: Date | null;
  applyStartedBy: string | null;
  applyStartedAt: Date | null;
  finishedAt: Date | null;
  discardedBy: string | null;
  discardedAt: Date | null;
  workingStep: string | null;
  workingSince: Date | null;
  workingAt: Date | null;
  progress: unknown;
  error: unknown;
  applyResult: unknown;
  conference: unknown;
}

const SELECT_IMPORTACAO = {
  id: true,
  entity: true,
  source: true,
  status: true,
  fileName: true,
  fileFormat: true,
  sha256: true,
  sizeBytes: true,
  encoding: true,
  structure: true,
  mapping: true,
  mappingOrigin: true,
  counts: true,
  warnings: true,
  createdBy: true,
  createdAt: true,
  previewedAt: true,
  applyStartedBy: true,
  applyStartedAt: true,
  finishedAt: true,
  discardedBy: true,
  discardedAt: true,
  workingStep: true,
  workingSince: true,
  workingAt: true,
  progress: true,
  error: true,
  applyResult: true,
  conference: true,
} as const;

type Desfecho<T> = { ok: true; valor: T } | { ok: false; erro: unknown };

/** Violação de índice único (o P2002 do Prisma ou o SQLSTATE 23505 na consulta crua). */
function violouUnico(e: unknown): boolean {
  const x = e as { code?: unknown; meta?: { code?: unknown; driverAdapterError?: { cause?: { originalCode?: unknown } } }; cause?: { originalCode?: unknown } } | null;
  return !!x && (x.code === 'P2002' || x.code === '23505' || x.meta?.code === '23505' || x.meta?.driverAdapterError?.cause?.originalCode === '23505' || x.cause?.originalCode === '23505');
}

const json = (v: unknown) => v as TenantPrisma.InputJsonValue;

/** O mapeamento das colunas guardado (o da importação ou o da instituição), sem o de-para dos valores (a chave reservada). */
function soColunas<T>(m: unknown): Record<string, T> | null {
  if (!m) return null;
  const { [CHAVE_DE_PARA]: _dePara, ...colunas } = m as Record<string, unknown>;
  return colunas as Record<string, T>;
}

/** O de-para dos valores guardado no mapeamento (o da importação ou o da instituição). */
function deParaGuardado(m: unknown): DeParaValores {
  return ((m as Record<string, unknown> | null)?.[CHAVE_DE_PARA] as DeParaValores | undefined) ?? {};
}

/**
 * A estrutura sem os exemplos, gravada no fim da importação (aplicada, descartada ou encerrada; a expiração usa
 * ESTRUTURA_SEM_EXEMPLOS): os exemplos só servem ao mapeamento, como o arquivo, apagado nos mesmos momentos. Os
 * cabeçalhos ficam (dizem o que era cada coluna).
 */
function semExemplos(e: unknown): TenantPrisma.InputJsonValue | undefined {
  const x = e as EstruturaArquivo | null;
  return x?.colunas ? json({ ...x, colunas: x.colunas.map((c) => ({ ...c, exemplos: [] })) }) : undefined;
}

/** O mesmo que `semExemplos`, em SQL, para a expiração em lote. */
const ESTRUTURA_SEM_EXEMPLOS = TenantPrisma.sql`CASE WHEN jsonb_typeof(structure->'colunas') = 'array' THEN jsonb_set(structure, '{colunas}',
  COALESCE((SELECT jsonb_agg(c || '{"exemplos": []}'::jsonb ORDER BY i) FROM jsonb_array_elements(structure->'colunas') WITH ORDINALITY AS x(c, i)), '[]'::jsonb))
  ELSE structure END`;

/**
 * A estrutura que a API devolve: o CPF e o CNS dos exemplos e dos cabeçalhos escondidos (a estrutura gravada antes da
 * máscara ainda os tem no banco) e até MAX_NOMES_FOLHAS nomes de folha (a gravada antes do teto pode ter 10 mil). No
 * acompanhamento, sem os exemplos, sem a lista das folhas e sem os avisos, e com "Coluna N" no lugar dos cabeçalhos: no
 * arquivo sem linha de cabeçalho, o cabeçalho é a primeira linha de dados (a primeira pessoa), e a tela não lê a
 * estrutura enquanto acompanha (só no mapeamento, com o detalhe completo).
 */
function estruturaMostrada(e: unknown, acompanhar: boolean): EstruturaArquivo | null {
  const x = e as EstruturaArquivo | null;
  if (!x?.colunas) return x ?? null;
  return {
    ...x,
    planilhas: acompanhar ? [] : (x.planilhas ?? []).slice(0, MAX_NOMES_FOLHAS),
    avisos: acompanhar ? [] : (x.avisos ?? []),
    colunas: x.colunas.map((c) => (acompanhar ? { ...c, cabecalho: `Coluna ${c.indice + 1}`, exemplos: [] } : { ...c, cabecalho: cabecalhoDaColuna(c.cabecalho), exemplos: (c.exemplos ?? []).map(esconderDocumentos) })),
  };
}

/**
 * O resumo sem as listas da aplicação (as recusas, até 1.000, com a pessoa citada, e os avisos, até 5.000), na lista e
 * no acompanhamento: estão no detalhe, que vai para a trilha, e no CSV das pendências.
 */
function semListasDaAplicacao<T extends ResumoMigracao>(x: T): T {
  if (x.resultado) {
    const { avisosNaAplicacao: _avisos, ...resultado } = x.resultado;
    x.resultado = { ...resultado, recusadosNaAplicacao: [] };
  }
  return x;
}

@Injectable()
export class MigracaoService {
  /** Quanto o pedido espera a prévia ou a aplicação antes de responder 202 (os testes mudam). */
  static esperaMs = 15_000;
  /** Intervalo do sinal de vida (os testes diminuem). */
  static sinalMs = 10_000;
  /** Sinal parado há mais que isto, sem o trabalho neste processo: interrompido (os testes diminuem). */
  static sinalParadoMs = 2 * 60_000;
  /** Linhas do arquivo por lote da aplicação (cada lote numa transação). */
  static loteAplicacao = 250;
  /** Linhas comparadas com o banco por vez na prévia. */
  static lotePrevia = 500;
  /** Só para os testes: roda depois de cada lote gravado da aplicação (para simular a queda no meio). */
  static ganchoDeTeste: ((etapa: EtapaMigracao, id: string, lote: number) => Promise<void>) | null = null;
  /** Trabalhos em segundo plano neste processo (id da importação → fim). */
  private static readonly trabalhos = new Map<string, Promise<void>>();
  private readonly logger = new Logger('Migracao');

  constructor(
    private readonly audit: AuditService,
    private readonly tenants: TenantsService,
    private readonly vagas: VagasService,
    @Inject(MASTER_DB) private readonly master: MasterClient,
  ) {}

  /** Espera os trabalhos em segundo plano (os testes, antes de fechar a API). */
  static async aguardarTrabalhos(): Promise<void> {
    await Promise.allSettled([...MigracaoService.trabalhos.values()]);
  }

  // ───────────────────────────── entidades, modelos e mapeamento ─────────────────────────────

  /** As entidades, com os sistemas em que a dependência de cada uma já foi aplicada (a tela avisa antes do envio). */
  async entidades(ctx: RequestContext): Promise<EntidadeMigracaoInfo[]> {
    const aplicadas = await ctx.db.legacyImport.findMany({ where: { status: 'APLICADA' }, distinct: ['entity', 'source'], select: { entity: true, source: true } });
    return (Object.keys(ENTIDADES_MIGRACAO) as EntidadeMigracao[]).map((e) => {
      const dep = dependenciaDaEntidade(e);
      return {
        entidade: e,
        ...ENTIDADES_MIGRACAO[e],
        colunas: [...colunasDaEntidade(e)],
        ...(dep ? { dependenciaAplicadaEm: aplicadas.filter((a) => a.entity === dep).map((a) => a.source) } : {}),
      };
    });
  }

  /**
   * A ordem da migração (pessoas, agendas, as cotas do dia se houver, agendamentos, atendimentos, encaminhamentos): a
   * entidade só entra com a anterior aplicada no mesmo sistema, porque os códigos do legado das linhas são achados pelos
   * vínculos dela. 422 com o que falta.
   */
  private async conferirDependencia(db: Db, entidade: EntidadeMigracao, sistema: string): Promise<void> {
    const dep = dependenciaDaEntidade(entidade);
    if (!dep) return;
    const aplicada = await db.legacyImport.findFirst({ where: { entity: dep, source: sistema, status: 'APLICADA' }, select: { id: true } });
    if (aplicada) return;
    const rotuloSistema = SISTEMA_LEGADO[sistema as keyof typeof SISTEMA_LEGADO] ?? sistema;
    throw new DomainError(
      'DEPENDENCIA_PENDENTE',
      `Aplique antes a importação de ${ENTIDADES_MIGRACAO[dep].rotulo.toLowerCase()} (${rotuloSistema}). A ordem da migração é pessoas, agendas (e as cotas do dia, se houver), agendamentos, atendimentos e encaminhamentos: cada uma acha os códigos do sistema anterior nas importadas antes.`,
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  private entidadeDisponivel(entidade: string): EntidadeMigracao {
    if (!isEntidadeMigracao(entidade)) throw new DomainError('ENTIDADE_INVALIDA', 'Entidade desconhecida', HttpStatus.BAD_REQUEST);
    const info = ENTIDADES_MIGRACAO[entidade];
    if (!info.disponivel) throw new DomainError('ENTIDADE_INDISPONIVEL', `A importação de ${info.rotulo.toLowerCase()} chega na entrega ${info.entrega} da Fase 1.`, HttpStatus.UNPROCESSABLE_ENTITY);
    return entidade;
  }

  /** O que a entidade faz em cada passo (entidades.ts); a entidade sem implementação ainda é recusada. */
  private implementacao(entidade: string) {
    return implementacaoDaEntidade(this.entidadeDisponivel(entidade));
  }

  modelo(entidade: string, formato: 'csv' | 'xlsx'): { conteudo: Buffer; nome: string; tipo: string } {
    const e = this.entidadeDisponivel(entidade);
    const nome = `modelo-migracao-${e.toLowerCase()}.${formato}`;
    return formato === 'csv' ? { conteudo: modeloCsv(e), nome, tipo: 'text/csv; charset=utf-8' } : { conteudo: modeloXlsx(e), nome, tipo: TIPO_XLSX };
  }

  /**
   * O mapeamento guardado da instituição, com o CPF e o CNS escondidos nos cabeçalhos e nos cabeçalhos normalizados do
   * mapeamento: no arquivo sem cabeçalho, a primeira linha de dados vira o cabeçalho, e o guardado antes da máscara
   * ainda pode trazer os documentos dela. No normalizado, o "_" está no lugar dos separadores e volta a ser espaço
   * para a forma do documento aparecer; sai normalizado de novo, como a prévia grava agora. A leitura vai para a trilha
   * (`migracao.ver_mapeamento`): nesse arquivo, os cabeçalhos são a primeira pessoa (o nome, o nascimento).
   */
  async mapeamentoSalvo(ctx: RequestContext, entidade: string, sistema: string) {
    const e = this.entidadeDisponivel(entidade);
    const m = await ctx.db.legacyImportMapping.findUnique({ where: { entity_source: { entity: e, source: sistema } } });
    if (!m) return null;
    const escondido = (cab: string) => normalizarCabecalho(cabecalhoDaColuna(cab.replace(/_/g, ' ')));
    const mapeamento: MapeamentoSalvo = Object.fromEntries(Object.entries(soColunas<string | null>(m.mapping) ?? {}).map(([campo, cab]) => [campo, cab === null ? null : escondido(cab)]));
    const cabecalhos = (m.headers as string[]).map(cabecalhoDaColuna);
    await this.audit.recordStandalone(ctx, { action: 'migracao.ver_mapeamento', entityType: 'LegacyImportMapping', entityId: `${e}:${sistema}`, payload: { entidade: e, sistema, cabecalhos: cabecalhos.length } });
    return { mapeamento, cabecalhos, atualizadoEm: m.updatedAt.toISOString() };
  }

  // ───────────────────────────── arquivo ─────────────────────────────

  private async gravarArquivo(tx: Db, id: string, bytes: Uint8Array) {
    const gz = gzipSync(bytes, { level: 6 });
    for (let pos = 0; pos < gz.length; pos += FATIA) {
      const fatia = Buffer.from(gz.subarray(pos, Math.min(gz.length, pos + FATIA)));
      await tx.$executeRaw`UPDATE legacy_imports SET file = COALESCE(file, ''::bytea) || ${fatia} WHERE id = ${id}::uuid`;
    }
  }

  private async lerArquivo(db: Db, id: string): Promise<Uint8Array> {
    const [linha] = await db.$queryRaw<{ n: number | null }[]>`SELECT octet_length(file)::int AS n FROM legacy_imports WHERE id = ${id}::uuid`;
    const tamanho = linha?.n ?? 0;
    if (!tamanho) throw conflict('O arquivo desta importação não está mais guardado: envie de novo.');
    const partes: Buffer[] = [];
    for (let pos = 1; pos <= tamanho; pos += FATIA) {
      const [f] = await db.$queryRaw<{ parte: Uint8Array }[]>`SELECT substring(file FROM ${pos}::int FOR ${FATIA}::int) AS parte FROM legacy_imports WHERE id = ${id}::uuid`;
      if (!f?.parte) throw new Error('Arquivo da importação cortado no banco');
      partes.push(Buffer.from(f.parte));
    }
    return new Uint8Array(gunzipSync(Buffer.concat(partes)));
  }

  private lerTabelaOuRecusar(bytes: Uint8Array, codificacao: string | null): TabelaLida {
    try {
      return lerTabela(bytes, { codificacao: (codificacao as CodificacaoMigracao | null) ?? undefined });
    } catch (e) {
      if (e instanceof ErroArquivo) throw new DomainError('ARQUIVO_RECUSADO', e.message, HttpStatus.UNPROCESSABLE_ENTITY);
      throw e;
    }
  }

  /**
   * Estrutura do arquivo para o mapeamento: cabeçalhos com até 3 exemplos das primeiras linhas (exemplosDasColunas).
   * O CPF e o CNS saem escondidos, pela forma, no exemplo (antes do corte em 60 caracteres; o repetido é conferido pelo
   * que aparece) e no cabeçalho, que no arquivo sem linha de cabeçalho é a primeira linha de dados. O nome e o resto
   * ficam: servem para reconhecer a coluna, e os exemplos são apagados no fim da importação.
   */
  private estrutura(t: TabelaLida): EstruturaArquivo {
    const exemplos = exemplosDasColunas(t.cabecalhos.length, t.linhas());
    const colunas: ColunaArquivo[] = t.cabecalhos.map((cabecalho, indice) => ({ indice, cabecalho: cabecalho ? cabecalhoDaColuna(cabecalho) : `Coluna ${indice + 1}`, exemplos: exemplos[indice]! }));
    return { formato: t.formato, codificacao: t.codificacao, separador: t.separador, planilha: t.planilha, planilhas: t.planilhas, linhaCabecalho: t.linhaCabecalho, colunas, avisos: t.avisos };
  }

  /**
   * POST /migracao/importacoes (corpo cru). Lê a estrutura do arquivo (formato, codificação, separador, cabeçalhos e
   * exemplos), guarda o arquivo e devolve a importação RECEBIDA com o mapeamento sugerido: o salvo da instituição para
   * os cabeçalhos que ele conhece, o automático para os outros. Nada do arquivo vai para o cadastro aqui.
   */
  async receber(ctx: RequestContext, lerCorpo: () => Promise<Buffer>, q: { entidade: string; nome: string; sistema: string; codificacao?: CodificacaoMigracao }): Promise<DetalheMigracao> {
    const entidade = this.entidadeDisponivel(q.entidade);
    await this.conferirDependencia(ctx.db, entidade, q.sistema);
    const soltar = CargasDoProcesso.atual.reservar(ctx.tenant.id);
    let id: string;
    try {
      const arquivo = await lerCorpo();
      if (!arquivo.length) throw new DomainError('ARQUIVO_VAZIO', 'Arquivo vazio', HttpStatus.BAD_REQUEST);
      const bytes = new Uint8Array(arquivo.buffer, arquivo.byteOffset, arquivo.byteLength);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const tabela = this.lerTabelaOuRecusar(bytes, q.codificacao ?? null);
      const estrutura = this.estrutura(tabela);
      const salvo = await ctx.db.legacyImportMapping.findUnique({ where: { entity_source: { entity: entidade, source: q.sistema } } });
      const sugerido = sugerirMapeamento(
        colunasDaEntidade(entidade),
        estrutura.colunas.map((c) => c.cabecalho),
        salvo ? { mapeamento: salvo.mapping as MapeamentoSalvo, cabecalhos: salvo.headers as string[] } : null,
      );
      const avisos: string[] = [];
      const aplicada = await ctx.db.legacyImport.findFirst({ where: { sha256, entity: entidade, status: 'APLICADA' }, orderBy: { finishedAt: 'desc' }, select: { finishedAt: true } });
      if (aplicada?.finishedAt)
        avisos.push(
          `Este arquivo (o mesmo conteúdo) já foi aplicado em ${localDateString(aplicada.finishedAt, ctx.tenant.timeZone).split('-').reverse().join('/')}: a prévia deve mostrar tudo igual. Reaplicar não duplica.`,
        );
      const nome = q.nome.slice(0, 255);
      const criado = await ctx.db.$transaction(
        async (tx) => {
          const imp = await tx.legacyImport.create({
            data: {
              entity: entidade,
              source: q.sistema,
              status: 'RECEBIDA',
              fileName: nome,
              fileFormat: tabela.formato,
              sha256,
              sizeBytes: arquivo.length,
              file: new Uint8Array(0),
              encoding: q.codificacao ?? null,
              structure: json(estrutura),
              mapping: json(sugerido.mapeamento),
              mappingOrigin: sugerido.origem,
              warnings: json(avisos),
              createdBy: ctx.session.userId,
            },
            select: { id: true },
          });
          await this.gravarArquivo(tx, imp.id, bytes);
          await this.audit.record(ctx, tx, {
            action: 'migracao.receber',
            entityType: 'LegacyImport',
            entityId: imp.id,
            payload: { entidade, sistema: q.sistema, arquivo: nome, sha256, tamanho: arquivo.length, formato: tabela.formato, colunas: tabela.cabecalhos.length },
          });
          return imp;
        },
        { timeout: 120_000, maxWait: 30_000 },
      );
      id = criado.id;
    } finally {
      soltar();
    }
    return this.detalhe(ctx, id, { auditar: false });
  }

  // ───────────────────────────── segundo plano ─────────────────────────────

  /** Outra importação da instituição lendo ou aplicando agora (sinal de vida recente): 409. */
  private async conferirOcupada(db: Db, exceto?: string): Promise<void> {
    const viva = await db.legacyImport.findFirst({
      where: { workingStep: { not: null }, workingAt: { gte: new Date(Date.now() - MigracaoService.sinalParadoMs) }, ...(exceto ? { id: { not: exceto } } : {}) },
      select: { id: true },
    });
    if (viva) throw new DomainError('MIGRACAO_OCUPADA', MSG_OCUPADA, HttpStatus.CONFLICT);
  }

  /**
   * Roda `trabalho` em segundo plano com o sinal de vida e espera até `esperaMs`. Terminou dentro da espera: o desfecho
   * (a falha já gravada por `aoFalhar`). Continua: null (o pedido responde 202). `soltar` devolve a carga do processo
   * quando o trabalho acaba.
   */
  private async emSegundoPlano<T>(ctx: RequestContext, id: string, etapa: EtapaMigracao, trabalho: () => Promise<T>, aoFalhar: (erro: ErroMigracao) => Promise<unknown>, soltar: () => void): Promise<Desfecho<T> | null> {
    let desfecho = null as Desfecho<T> | null;
    const sinal = this.sinalDeVida(ctx, id, etapa);
    const fim = (async () => {
      try {
        desfecho = { ok: true, valor: await trabalho() };
      } catch (erro) {
        desfecho = { ok: false, erro };
        try {
          await aoFalhar(this.erroGravado(erro, etapa));
        } catch (e) {
          this.logger.error(`Importação ${id}: não deu para gravar a falha: ${(e as Error).message}`);
        }
      } finally {
        sinal.parar();
        soltar();
        MigracaoService.trabalhos.delete(id);
      }
    })();
    MigracaoService.trabalhos.set(id, fim);
    let espera: NodeJS.Timeout | undefined;
    await Promise.race([fim, new Promise<void>((ok) => (espera = setTimeout(ok, MigracaoService.esperaMs)))]);
    clearTimeout(espera);
    return desfecho;
  }

  /**
   * Sinal de vida: working_at a cada `sinalMs`, só na linha com a mesma etapa, sem esperar a linha presa pela transação
   * do lote (que também o atualiza). Usa o banco do tenant pelo gerenciador de conexões, que assim não fecha o pool.
   */
  private sinalDeVida(ctx: RequestContext, id: string, etapa: EtapaMigracao): { parar(): void } {
    let parado = false;
    let timer: NodeJS.Timeout | undefined;
    const agendar = () => {
      if (parado) return;
      timer = setTimeout(() => void bater(), MigracaoService.sinalMs);
      timer.unref();
    };
    const bater = async () => {
      try {
        await this.tenants.client(ctx.tenant.id).catch(() => undefined);
        await ctx.db.$executeRaw`
          UPDATE legacy_imports SET working_at = ${new Date().toISOString()}::timestamptz AT TIME ZONE 'UTC'
          WHERE id IN (SELECT id FROM legacy_imports WHERE id = ${id}::uuid AND working_step = ${etapa} FOR NO KEY UPDATE SKIP LOCKED)`;
      } catch (e) {
        this.logger.warn(`Sinal de vida da importação ${id}: ${(e as Error).message}`);
      }
      agendar();
    };
    agendar();
    return {
      parar: () => {
        parado = true;
        clearTimeout(timer);
      },
    };
  }

  private erroGravado(e: unknown, etapa: EtapaMigracao): ErroMigracao {
    if (e instanceof DomainError) return { codigo: e.code, mensagem: e.message };
    this.logger.error(`${etapa === 'PREVIA' ? 'Prévia' : 'Aplicação'} da migração em segundo plano: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    return etapa === 'PREVIA'
      ? { codigo: 'ERRO_INTERNO', mensagem: 'Erro interno ao gerar a prévia. Tente de novo; se o erro se repetir, avise o suporte.' }
      : { codigo: 'ERRO_INTERNO', mensagem: 'Erro interno durante a aplicação. Retome: ela continua de onde parou, sem repetir o que já foi gravado.' };
  }

  /**
   * Trabalho com o sinal parado há mais de 2 min, que não roda neste processo, foi interrompido: a prévia volta a
   * RECEBIDA com o erro; a aplicação perde a marca (fica APLICANDO, para ser retomada). Também expira a importação
   * RECEBIDA ou PREVIA parada há mais do prazo (o arquivo, a prévia nominal e os exemplos são apagados). Roda nas
   * ações, ao abrir o histórico ou a importação e na tarefa periódica `migracao` (MigracaoJobs), sem `id`. Com `id` e
   * na tarefa (`todas`), apaga ainda os exemplos da importação terminada antes de eles irem com o arquivo (aplicada ou
   * descartada antes da entrega 7); no histórico não, que não mostra a estrutura e leria a de todas. Devolve quantas
   * importações cada passo mudou.
   */
  private async manutencao(db: Db, id?: string, agora = new Date(), todas = false): Promise<{ previasInterrompidas: number; aplicacoesInterrompidas: number; expiradas: number; exemplosAntigos: number }> {
    const limite = new Date(agora.getTime() - MigracaoService.sinalParadoMs).toISOString();
    const meus = [...MigracaoService.trabalhos.keys()];
    const so = id ? TenantPrisma.sql`AND id = ${id}::uuid` : TenantPrisma.empty;
    const previasInterrompidas = await db.$executeRaw`
      UPDATE legacy_imports SET status = 'RECEBIDA', working_step = NULL, working_since = NULL, working_at = NULL, counts = NULL, preview = NULL,
        error = ${JSON.stringify(ERRO_PREVIA_INTERROMPIDA)}::jsonb
      WHERE status = 'PROCESSANDO' AND working_at < ${limite}::timestamptz AT TIME ZONE 'UTC' AND NOT (id = ANY(${meus}::uuid[])) ${so}`;
    const aplicacoesInterrompidas = await db.$executeRaw`
      UPDATE legacy_imports SET working_step = NULL, working_since = NULL, working_at = NULL, error = ${JSON.stringify(ERRO_APLICACAO_INTERROMPIDA)}::jsonb
      WHERE status = 'APLICANDO' AND working_step IS NOT NULL AND working_at < ${limite}::timestamptz AT TIME ZONE 'UTC' AND NOT (id = ANY(${meus}::uuid[])) ${so}`;
    // Do envio sem prévia, ou da última prévia: o prazo de PRAZO_PREVIA_MIGRACAO_DIAS.
    const prazo = new Date(agora.getTime() - PRAZO_PREVIA_MIGRACAO_DIAS * DIA).toISOString();
    const expiradas = await db.$executeRaw`
      UPDATE legacy_imports SET status = 'DESCARTADA', file = NULL, preview = NULL, structure = ${ESTRUTURA_SEM_EXEMPLOS},
        discarded_at = ${agora.toISOString()}::timestamptz AT TIME ZONE 'UTC', discarded_by = NULL
      WHERE status IN ('RECEBIDA', 'PREVIA') AND working_step IS NULL AND COALESCE(previewed_at, created_at) < ${prazo}::timestamptz AT TIME ZONE 'UTC' ${so}`;
    // A importação terminada que ainda tem exemplos (terminou antes de eles irem com o arquivo): o fim da finalidade
    // já passou, e eles saem do mesmo jeito (só os exemplos; os cabeçalhos ficam).
    const exemplosAntigos =
      id || todas
        ? await db.$executeRaw`
      UPDATE legacy_imports SET structure = ${ESTRUTURA_SEM_EXEMPLOS}
      WHERE status IN ('APLICADA', 'DESCARTADA') AND jsonb_path_exists(structure, '$.colunas[*].exemplos[0]') ${so}`
        : 0;
    return { previasInterrompidas, aplicacoesInterrompidas, expiradas, exemplosAntigos };
  }

  /**
   * A tarefa periódica `migracao` (MigracaoJobs, de hora em hora, por instituição): a mesma manutenção das ações, para
   * todas as importações, sem depender de alguém abrir a tela. O prazo de guarda das importações terminadas, quando o
   * encarregado de dados decidir, entra aqui (docs/MIGRACAO.md, "Estados, prazos e trabalho em segundo plano").
   */
  manutencaoPeriodica(db: Db, agora = new Date()) {
    return this.manutencao(db, undefined, agora, true);
  }

  // ───────────────────────────── prévia ─────────────────────────────

  /**
   * POST /migracao/importacoes/:id/previa. Confere o mapeamento (os obrigatórios ligados, cada coluna num campo só),
   * guarda-o (e, com `salvarMapeamento`, como o da instituição) e gera a prévia em segundo plano. `dePara`: o de-para
   * dos valores escolhido na prévia anterior (o tipo de vaga, a situação, o dia da semana), por cima do guardado na
   * importação e do guardado da instituição; vai junto com o mapeamento (a chave reservada CHAVE_DE_PARA).
   */
  async previa(ctx: RequestContext, id: string, body: { mapeamento: MapeamentoColunas; salvarMapeamento?: boolean; dePara?: DeParaValores }): Promise<RespostaMigracao> {
    await this.manutencao(ctx.db, id);
    const imp = await this.ler(ctx.db, id);
    if (imp.workingStep || imp.status === 'PROCESSANDO') throw conflict('A prévia desta importação já está sendo gerada: acompanhe nesta tela.');
    if (imp.status === 'APLICANDO' || imp.status === 'APLICADA') throw conflict('A importação já foi aplicada (ou está sendo): a prévia não muda mais.');
    if (imp.status === 'DESCARTADA') throw conflict(imp.discardedBy ? 'A importação foi descartada: envie o arquivo de novo.' : 'A importação expirou: envie o arquivo de novo.');
    const entidade = this.entidadeDisponivel(imp.entity);
    const colunas = colunasDaEntidade(entidade);
    const estrutura = imp.structure as EstruturaArquivo;
    const mapeamento: MapeamentoColunas = Object.fromEntries(colunas.map((c) => [c.campo, body.mapeamento[c.campo] ?? null]));
    const erros = errosDoMapeamento(colunas, mapeamento, estrutura.colunas.length);
    if (Object.keys(erros).length)
      throw new DomainError(
        'VALIDACAO',
        'Dados inválidos',
        HttpStatus.BAD_REQUEST,
        Object.entries(erros).map(([campo, message]) => ({ path: `mapeamento.${campo}`, message })),
      );
    await this.conferirOcupada(ctx.db, id);
    const soltar = CargasDoProcesso.atual.reservar(ctx.tenant.id);
    let comCarga = true;
    try {
      const agora = new Date();
      const sugerido = soColunas<number | null>(imp.mapping);
      const mesmo = !!sugerido && colunas.every((c) => (sugerido[c.campo] ?? null) === mapeamento[c.campo]);
      const origem: OrigemMapeamento = mesmo ? ((imp.mappingOrigin as OrigemMapeamento | null) ?? 'INFORMADO') : 'INFORMADO';
      // O de-para: o da instituição, o desta importação (a prévia anterior) e o escolhido agora, nessa ordem.
      const daInstituicao = await ctx.db.legacyImportMapping.findUnique({ where: { entity_source: { entity: entidade, source: imp.source } }, select: { mapping: true } });
      const dePara = juntarDePara(juntarDePara(deParaGuardado(daInstituicao?.mapping), deParaGuardado(imp.mapping)), body.dePara);
      const comDePara = Object.keys(dePara).length ? { ...mapeamento, [CHAVE_DE_PARA]: dePara } : mapeamento;
      const { count } = await ctx.db.legacyImport.updateMany({
        where: { id, status: { in: ['RECEBIDA', 'PREVIA'] }, workingStep: null },
        data: { status: 'PROCESSANDO', workingStep: 'PREVIA', workingSince: agora, workingAt: agora, mapping: json(comDePara), mappingOrigin: origem, error: TenantPrisma.DbNull },
      });
      if (count !== 1) throw conflict('A importação mudou: abra de novo.');
      if (body.salvarMapeamento !== false) {
        // Os cabeçalhos com o CPF e o CNS escondidos, também os da estrutura gravada antes da máscara (no arquivo
        // sem cabeçalho, a primeira linha de dados): o mapeamento guardado fica com a instituição, para os próximos.
        const cabecalhos = estrutura.colunas.map((c) => cabecalhoDaColuna(c.cabecalho));
        const salvo: MapeamentoSalvo = Object.fromEntries(colunas.map((c) => [c.campo, mapeamento[c.campo] === null ? null : normalizarCabecalho(cabecalhos[mapeamento[c.campo]!]!)]));
        const comoGuardar = Object.keys(dePara).length ? { ...salvo, [CHAVE_DE_PARA]: dePara } : salvo;
        await ctx.db.legacyImportMapping.upsert({
          where: { entity_source: { entity: entidade, source: imp.source } },
          create: { entity: entidade, source: imp.source, mapping: json(comoGuardar), headers: json(cabecalhos), updatedBy: ctx.session.userId },
          update: { mapping: json(comoGuardar), headers: json(cabecalhos), updatedBy: ctx.session.userId, updatedAt: agora },
        });
      }
      comCarga = false;
      const desfecho = await this.emSegundoPlano(
        ctx,
        id,
        'PREVIA',
        () => this.gerarPrevia(ctx, imp, mapeamento, dePara),
        (erro) =>
          ctx.db.legacyImport.updateMany({
            where: { id, status: 'PROCESSANDO' },
            data: { status: 'RECEBIDA', workingStep: null, workingSince: null, workingAt: null, counts: TenantPrisma.DbNull, preview: TenantPrisma.DbNull, error: json(erro) },
          }),
        soltar,
      );
      if (!desfecho) return { id, status: 'PROCESSANDO', emSegundoPlano: true };
      if (!desfecho.ok) throw desfecho.erro;
      return this.detalhe(ctx, id, { auditar: false });
    } finally {
      if (comCarga) soltar();
    }
  }

  /** Valores da linha pelo mapeamento (campo → texto), só dos campos ligados a uma coluna. */
  private static valores(valores: string[], mapeamento: MapeamentoColunas): Record<string, string> {
    const r: Record<string, string> = {};
    for (const [campo, i] of Object.entries(mapeamento)) if (typeof i === 'number') r[campo] = valores[i] ?? '';
    return r;
  }

  /** Quem importa (a sessão), para a gravação, os eventos e a trilha. */
  private quem(ctx: RequestContext, imp: Importacao): QuemImporta {
    return {
      userId: ctx.session.userId,
      papel: ctx.session.role,
      unidadeId: ctx.session.unitId,
      agora: new Date(),
      sistema: imp.source,
      rotuloSistema: SISTEMA_LEGADO[imp.source as keyof typeof SISTEMA_LEGADO] ?? imp.source,
    };
  }

  /** O que a passada e o banco da entidade recebem além da linha (entidades.ts): o dia, o fuso, o de-para, as vagas. */
  private async contexto(ctx: RequestContext, imp: Importacao, tabela: TabelaLida, modo: ContextoDaEntidade['modo'], dePara: DeParaValores): Promise<ContextoDaEntidade> {
    const impl = this.implementacao(imp.entity);
    let ibge: Promise<string> | null = null;
    return {
      hoje: localDateString(new Date(), ctx.tenant.timeZone),
      planilha: tabela.formato === 'XLSX',
      importacao: imp.id,
      fuso: ctx.tenant.timeZone,
      agora: new Date(),
      modo,
      dePara,
      vagas: this.vagas,
      dados: impl.preparar ? await impl.preparar(ctx.db, imp.source) : null,
      ibgeDaInstituicao: () => (ibge ??= this.master.tenant.findUniqueOrThrow({ where: { id: ctx.tenant.id }, select: { ibgeCode: true } }).then((t) => t.ibgeCode)),
      estado: new Map(),
    };
  }

  /**
   * Os itens da passada, em ordem: cada linha classificada que não ficou guardada e, no fim, os itens que a entidade
   * juntou (a agenda reúne as linhas dos turnos dela). `linhas`: quantas linhas do arquivo o item reúne.
   */
  private static *itens<V>(
    tabela: TabelaLida,
    mapeamento: MapeamentoColunas,
    classificador: { classificar(linha: number, ordem: number, valores: Record<string, string>): LinhaClassificada<V, DuplicadaDoArquivo>; fim?(): LinhaClassificada<V, DuplicadaDoArquivo>[] },
  ): Generator<Exclude<LinhaClassificada<V, DuplicadaDoArquivo>, { tipo: 'GUARDADA' }>> {
    let ordem = 0;
    for (const l of tabela.linhas()) {
      const c = classificador.classificar(l.linha, ordem++, MigracaoService.valores(l.valores, mapeamento));
      if (c.tipo !== 'GUARDADA') yield c;
    }
    for (const c of classificador.fim?.() ?? []) if (c.tipo !== 'GUARDADA') yield c;
  }

  /** Lê o arquivo inteiro com o mapeamento e grava a PREVIA (nada vai para o cadastro). */
  private async gerarPrevia(ctx: RequestContext, imp: Importacao, mapeamento: MapeamentoColunas, dePara: DeParaValores): Promise<void> {
    await MigracaoService.ganchoDeTeste?.('PREVIA', imp.id, 0);
    const bytes = await this.lerArquivo(ctx.db, imp.id);
    const tabela = this.lerTabelaOuRecusar(bytes, imp.encoding);
    const impl = this.implementacao(imp.entity);
    const c = await this.contexto(ctx, imp, tabela, 'PREVIA', dePara);
    const hoje = c.hoje;
    const classificador = impl.classificador(c, hoje);
    const acc = new Acumulador(true);
    const reivindicados = new Map<string, string>();
    let lote: unknown[] = [];
    const resolver = async () => {
      if (!lote.length) return;
      c.agora = new Date();
      impl.contarDecisoes(acc, await impl.resolverLote(ctx.db, imp.source, lote, reivindicados, c), hoje);
      lote = [];
    };
    let n = 0;
    try {
      for (const x of MigracaoService.itens(tabela, mapeamento, classificador)) {
        acc.linha(x.linhas ?? 1);
        if (x.tipo === 'RECUSADA') acc.recusada(x.recusas, x.categorias);
        else if (x.tipo === 'DUPLICADA') acc.duplicada(duplicadoDaLinha(x.duplicada), x.duplicada.categorias);
        else lote.push(x.valida);
        if (lote.length >= MigracaoService.lotePrevia) await resolver();
        if (++n % 2000 === 0) await new Promise((ok) => setImmediate(ok));
      }
      await resolver();
      // O que só se sabe no fim (as remarcações cuja origem veio depois no arquivo): na prévia, só conta.
      if (impl.finalizar) {
        const f = await impl.finalizar(ctx.db, { importacao: imp.id, sistema: imp.source, quem: this.quem(ctx, imp), ctx: c });
        for (const [k, v] of Object.entries(f.extras ?? {})) acc.extra(k as ExtraMigracao, v);
      }
    } catch (e) {
      if (e instanceof ErroArquivo) throw new DomainError('ARQUIVO_RECUSADO', e.message, HttpStatus.UNPROCESSABLE_ENTITY);
      throw e;
    }
    if (!acc.contagens.linhas) throw new DomainError('SEM_LINHAS', 'O arquivo não tem nenhuma linha de dados depois do cabeçalho.', HttpStatus.UNPROCESSABLE_ENTITY);
    const deParaDoArquivo = classificador.dePara?.();
    if (deParaDoArquivo?.length) acc.previa.dePara = deParaDoArquivo;
    const contagens = acc.contagens;
    const avisos = [...((imp.warnings as string[] | null) ?? []).filter((a) => a.startsWith('Este arquivo'))];
    if (contagens.motivosRecusa.LINHA_EXEMPLO) avisos.push('A linha de exemplo do modelo ficou no arquivo: ela é recusada (não entra).');
    if (contagens.possiveisDuplicidades)
      avisos.push(`${contagens.possiveisDuplicidades} pessoa(s) com o mesmo nome e nascimento de outra, sem a mãe para confirmar: entram como cadastro próprio e ficam para a unificação.`);
    // Os valores sem correspondência que ninguém escolheu ainda (o "nenhum" escolhido de propósito não avisa).
    const semEscolha = (deParaDoArquivo ?? []).reduce((t, campo) => t + campo.valores.filter((v) => v.codigo === null && !Object.hasOwn(dePara[campo.campo] ?? {}, v.chave)).length, 0);
    if (semEscolha) avisos.push(`${semEscolha} valor(es) do arquivo sem correspondência no de-para: escolha o que cada um é no OmniSaúde e gere a prévia de novo (senão as linhas com eles ficam de fora).`);
    avisos.push(...(impl.avisosDaPrevia?.(contagens, mapeamento) ?? []));
    await ctx.db.$transaction(async (tx) => {
      const { count } = await tx.legacyImport.updateMany({
        where: { id: imp.id, status: 'PROCESSANDO' },
        data: { status: 'PREVIA', counts: json(contagens), preview: json(acc.previa), warnings: json(avisos), previewedAt: new Date(), workingStep: null, workingSince: null, workingAt: null, error: TenantPrisma.DbNull },
      });
      if (count !== 1) throw conflict('A prévia foi interrompida: gere de novo.');
      await this.audit.record(ctx, tx, {
        action: 'migracao.previa',
        entityType: 'LegacyImport',
        entityId: imp.id,
        payload: { arquivo: imp.fileName, sha256: imp.sha256, mapeamento, contagens: { ...contagens, motivosRecusa: undefined, motivosAviso: undefined } },
      });
    });
  }

  // ───────────────────────────── aplicação ─────────────────────────────

  /**
   * POST /migracao/importacoes/:id/aplicar: começa a aplicação da PREVIA ou retoma a interrompida (do cursor).
   * Terminou dentro da espera: 200 com o detalhe (APLICADA, com a conferência); senão, 202.
   */
  async aplicar(ctx: RequestContext, id: string): Promise<RespostaMigracao> {
    await this.manutencao(ctx.db, id);
    const imp = await this.ler(ctx.db, id);
    if (imp.status === 'RECEBIDA') throw conflict('Gere a prévia antes de aplicar.');
    if (imp.status === 'PROCESSANDO') throw conflict('A prévia ainda está sendo gerada: aguarde.');
    if (imp.status === 'APLICADA') throw conflict('A importação já foi aplicada.');
    if (imp.status === 'DESCARTADA') throw conflict(imp.discardedBy ? 'A importação foi descartada: envie o arquivo de novo.' : 'A prévia expirou: envie o arquivo de novo.');
    if (imp.status === 'APLICANDO' && imp.workingStep) throw conflict('A importação já está sendo aplicada: acompanhe nesta tela.');
    const entidade = this.entidadeDisponivel(imp.entity);
    const retomada = imp.status === 'APLICANDO';
    if (!retomada) await this.conferirDependencia(ctx.db, entidade, imp.source);
    await this.conferirOcupada(ctx.db, id);
    const soltar = CargasDoProcesso.atual.reservar(ctx.tenant.id);
    let comCarga = true;
    try {
      const agora = new Date();
      const contagens = imp.counts as ContagensMigracao;
      const inicial: ResultadoGravado = {
        ...contagensVazias(),
        recusadosNaAplicacao: [],
        avisosNaAplicacao: [],
        lotes: 0,
        naoAceitos: {},
        referencia: localDateString(agora, ctx.tenant.timeZone),
      };
      const limite = new Date(agora.getTime() - MigracaoService.sinalParadoMs).toISOString();
      let count: number;
      try {
        count = await ctx.db.$executeRaw`
          UPDATE legacy_imports SET status = 'APLICANDO', working_step = 'APLICANDO', working_since = ${agora.toISOString()}::timestamptz AT TIME ZONE 'UTC',
            working_at = ${agora.toISOString()}::timestamptz AT TIME ZONE 'UTC', error = NULL,
            apply_started_by = COALESCE(apply_started_by, ${ctx.session.userId}::uuid),
            apply_started_at = COALESCE(apply_started_at, ${agora.toISOString()}::timestamptz AT TIME ZONE 'UTC'),
            progress = COALESCE(progress, ${JSON.stringify({ processados: 0, total: contagens.linhas })}::jsonb),
            apply_result = COALESCE(apply_result, ${JSON.stringify(inicial)}::jsonb)
          WHERE id = ${id}::uuid AND ((status = 'PREVIA' AND working_step IS NULL)
            OR (status = 'APLICANDO' AND (working_step IS NULL OR working_at < ${limite}::timestamptz AT TIME ZONE 'UTC')))`;
      } catch (e) {
        if (violouUnico(e))
          throw new DomainError(
            'MIGRACAO_OCUPADA',
            `Outra importação de ${ENTIDADES_MIGRACAO[imp.entity as EntidadeMigracao].rotulo.toLowerCase()} está em aplicação ou parou no meio: retome-a antes.`,
            HttpStatus.CONFLICT,
          );
        throw e;
      }
      if (count !== 1) throw conflict('A importação mudou: abra de novo.');
      await this.audit.recordStandalone(ctx, {
        action: retomada ? 'migracao.retomar' : 'migracao.aplicar',
        entityType: 'LegacyImport',
        entityId: id,
        payload: { arquivo: imp.fileName, sha256: imp.sha256, entidade: imp.entity, sistema: imp.source, contagensDaPrevia: { ...contagens, motivosRecusa: undefined, motivosAviso: undefined } },
      });
      comCarga = false;
      const desfecho = await this.emSegundoPlano(
        ctx,
        id,
        'APLICANDO',
        () => this.aplicarArquivo(ctx, id),
        (erro) => ctx.db.legacyImport.updateMany({ where: { id, status: 'APLICANDO' }, data: { workingStep: null, workingSince: null, workingAt: null, error: json(erro) } }),
        soltar,
      );
      if (!desfecho) return { id, status: 'APLICANDO', emSegundoPlano: true };
      if (!desfecho.ok) throw desfecho.erro;
      return this.detalhe(ctx, id, { auditar: false });
    } finally {
      if (comCarga) soltar();
    }
  }

  /**
   * A aplicação: a passada pelo arquivo, um lote por transação a partir do cursor (as linhas do arquivo já gravadas); no
   * fim, o que a entidade só faz depois do último lote (finalizar, na mesma transação que marca APLICADA) e a
   * conferência.
   */
  private async aplicarArquivo(ctx: RequestContext, id: string): Promise<void> {
    const imp = await this.ler(ctx.db, id);
    const mapeamento = soColunas<number | null>(imp.mapping) as MapeamentoColunas;
    const progresso = imp.progress as { processados: number; total: number };
    let acumulado = imp.applyResult as ResultadoGravado;
    const referencia = acumulado.referencia;
    const bytes = await this.lerArquivo(ctx.db, id);
    const tabela = this.lerTabelaOuRecusar(bytes, imp.encoding);
    const impl = this.implementacao(imp.entity);
    const c = await this.contexto(ctx, imp, tabela, 'APLICACAO', deParaGuardado(imp.mapping));
    const classificador = impl.classificador(c, referencia);
    const reivindicados = new Map<string, string>();
    const quem = this.quem(ctx, imp);
    const trava = `omnisaude_migracao:${imp.entity}:${imp.source}`;
    const cursor = progresso.processados;
    let lote: { validas: unknown[]; duplicadas: DuplicadaDoArquivo[]; acc: Acumulador } = { validas: [], duplicadas: [], acc: new Acumulador(false) };
    /** Linhas do arquivo dos itens já passados (o cursor gravado com cada lote). */
    let lidas = 0;
    let numero = acumulado.lotes;

    const gravar = async () => {
      if (!lote.acc.contagens.linhas) return;
      const antes = new Map(reivindicados);
      for (let tentativa = 1; ; tentativa++) {
        const acc = new Acumulador(false);
        Object.assign(acc.contagens, structuredClone(lote.acc.contagens));
        Object.assign(acc.naoAceitos, structuredClone(lote.acc.naoAceitos));
        const recusas: RecusaMigracao[] = [];
        const avisos: AvisoMigracao[] = [];
        try {
          const novo = await ctx.db.$transaction(
            async (tx) => {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${trava}))`;
              quem.agora = c.agora = new Date();
              const decisoes = await impl.resolverLote(tx, imp.source, lote.validas, reivindicados, c);
              impl.contarDecisoes(acc, decisoes, referencia, recusas, avisos);
              const r = await impl.gravarLote(tx, { importacao: id, sistema: imp.source, quem, fuso: ctx.tenant.timeZone, decisoes, duplicadas: lote.duplicadas, ctx: c });
              if (r.auditoria.length) await this.audit.recordMany(ctx, tx, r.auditoria);
              const soma: ResultadoGravado = {
                ...somarContagens(acumulado, acc.contagens),
                recusadosNaAplicacao: [...acumulado.recusadosNaAplicacao, ...recusas].slice(0, MAX_RECUSAS_APLICACAO),
                avisosNaAplicacao: [...(acumulado.avisosNaAplicacao ?? []), ...avisos].slice(0, MAX_AVISOS_APLICACAO),
                lotes: numero + 1,
                naoAceitos: somarNaoAceitos(acumulado.naoAceitos, acc.naoAceitos),
                referencia,
              };
              const { count } = await tx.legacyImport.updateMany({
                where: { id, status: 'APLICANDO', workingStep: 'APLICANDO' },
                data: { applyResult: json(soma), progress: json({ processados: lidas, total: progresso.total }), workingAt: new Date() },
              });
              if (count !== 1) throw conflict('A aplicação foi interrompida por outro processo: abra de novo.');
              return soma;
            },
            { timeout: 120_000, maxWait: 30_000 },
          );
          acumulado = novo;
          numero++;
          break;
        } catch (e) {
          // O CPF, o CNS ou a vaga tomados por outra pessoa ao mesmo tempo: o lote é refeito uma vez com o banco de agora
          // (o estado da passada volta a ser o do começo do lote: as unidades criadas no lote desfeito não existem).
          if (tentativa < 2 && violouUnico(e)) {
            reivindicados.clear();
            for (const [k, v] of antes) reivindicados.set(k, v);
            c.estado.clear();
            continue;
          }
          throw e;
        }
      }
      lote = { validas: [], duplicadas: [], acc: new Acumulador(false) };
      await MigracaoService.ganchoDeTeste?.('APLICANDO', id, numero);
    };

    try {
      for (const x of MigracaoService.itens(tabela, mapeamento, classificador)) {
        lidas += x.linhas ?? 1;
        // Já gravado numa execução anterior (aplicação retomada): só alimentou as chaves da duplicidade do arquivo.
        if (lidas <= cursor) continue;
        lote.acc.linha(x.linhas ?? 1);
        if (x.tipo === 'RECUSADA') lote.acc.recusada(x.recusas, x.categorias);
        else if (x.tipo === 'DUPLICADA') {
          lote.acc.duplicada(duplicadoDaLinha(x.duplicada), x.duplicada.categorias);
          lote.duplicadas.push(x.duplicada);
        } else lote.validas.push(x.valida);
        if (lote.acc.contagens.linhas >= MigracaoService.loteAplicacao) await gravar();
      }
      await gravar();
    } catch (e) {
      if (e instanceof ErroArquivo) throw new DomainError('ARQUIVO_RECUSADO', e.message, HttpStatus.UNPROCESSABLE_ENTITY);
      throw e;
    }

    const conferencia = await impl.conferencia(ctx.db, {
      importacao: id,
      sistema: imp.source,
      referencia,
      naoAceitos: acumulado.naoAceitos,
      linhas: acumulado.linhas,
      recusados: acumulado.recusados,
      duplicados: acumulado.duplicadosNoArquivo + acumulado.duplicadosNaBase,
      resultado: acumulado,
      fuso: ctx.tenant.timeZone,
    });
    await ctx.db.$transaction(
      async (tx) => {
        // O fim da entidade (as remarcações ligadas à origem que veio depois no arquivo): os números dele substituem os
        // de antes (a retomada depois de uma queda aqui refaz a mesma conta).
        if (impl.finalizar) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${trava}))`;
          quem.agora = c.agora = new Date();
          const f = await impl.finalizar(tx, { importacao: id, sistema: imp.source, quem, ctx: c });
          if (f.auditoria.length) await this.audit.recordMany(ctx, tx, f.auditoria);
          if (f.extras) {
            // Como na prévia, o número zero não aparece.
            const extras = { ...acumulado.extras };
            for (const [k, n] of Object.entries(f.extras) as [ExtraMigracao, number][])
              if (n) extras[k] = n;
              else delete extras[k];
            acumulado = { ...acumulado, extras };
          }
        }
        const { count } = await tx.legacyImport.updateMany({
          where: { id, status: 'APLICANDO', workingStep: 'APLICANDO' },
          data: {
            status: 'APLICADA',
            finishedAt: new Date(),
            file: null,
            structure: semExemplos(imp.structure),
            applyResult: json(acumulado),
            conference: json(conferencia),
            progress: json({ processados: lidas, total: progresso.total }),
            workingStep: null,
            workingSince: null,
            workingAt: null,
            error: TenantPrisma.DbNull,
          },
        });
        if (count !== 1) throw conflict('A aplicação foi interrompida por outro processo: abra de novo.');
        await this.audit.record(ctx, tx, {
          action: 'migracao.aplicada',
          entityType: 'LegacyImport',
          entityId: id,
          payload: {
            arquivo: imp.fileName,
            sha256: imp.sha256,
            entidade: imp.entity,
            sistema: imp.source,
            resultado: {
              ...acumulado,
              naoAceitos: undefined,
              recusadosNaAplicacao: acumulado.recusadosNaAplicacao.length,
              avisosNaAplicacao: acumulado.avisosNaAplicacao?.length ?? 0,
              motivosRecusa: undefined,
              motivosAviso: undefined,
            },
            conferencia: conferencia.totais,
          },
        });
      },
      { timeout: 120_000, maxWait: 30_000 },
    );
  }

  // ───────────────────────────── descarte e conferência ─────────────────────────────

  /**
   * POST /migracao/importacoes/:id/descartar. A importação recebida ou com a prévia pronta é descartada (o arquivo, a
   * prévia e os exemplos são apagados). A aplicação parada no meio (por erro ou queda, sem trabalho em andamento) é
   * encerrada: a saída para o erro que volta a cada retomada, que senão seguraria a vez das outras importações da
   * entidade e do sistema.
   */
  async descartar(ctx: RequestContext, id: string): Promise<DetalheMigracao> {
    await this.manutencao(ctx.db, id);
    const imp = await this.ler(ctx.db, id);
    if (imp.status === 'APLICANDO' && !imp.workingStep) return this.encerrar(ctx, imp);
    if (!['RECEBIDA', 'PREVIA'].includes(imp.status) || imp.workingStep)
      throw conflict(
        imp.status === 'APLICANDO'
          ? 'A aplicação está em andamento: acompanhe até o fim. Só a aplicação parada no meio pode ser encerrada.'
          : 'Só a importação recebida, com a prévia pronta ou com a aplicação parada no meio pode ser descartada.',
      );
    await ctx.db.$transaction(async (tx) => {
      const { count } = await tx.legacyImport.updateMany({
        where: { id, status: { in: ['RECEBIDA', 'PREVIA'] }, workingStep: null },
        data: { status: 'DESCARTADA', file: null, preview: TenantPrisma.DbNull, structure: semExemplos(imp.structure), discardedAt: new Date(), discardedBy: ctx.session.userId },
      });
      if (count !== 1) throw conflict('A importação mudou: abra de novo.');
      await this.audit.record(ctx, tx, { action: 'migracao.descartar', entityType: 'LegacyImport', entityId: id, payload: { arquivo: imp.fileName, sha256: imp.sha256 } });
    });
    return this.detalhe(ctx, id, { auditar: false });
  }

  /**
   * Encerra a aplicação parada no meio: o que já foi gravado fica (cadastros, vínculos e a trilha de cada pessoa), o resto
   * do arquivo não entra, o arquivo, a prévia e os exemplos são apagados e a importação passa a DESCARTADA com o
   * resultado parcial, soltando a vez (legacy_imports_uma_aplicando). O erro que a parou vai para a trilha, com o
   * quanto foi gravado; sem conferência (o arquivo não foi até o fim). Para terminar a carga, envie de novo: reaplicar
   * não duplica.
   */
  private async encerrar(ctx: RequestContext, imp: Importacao): Promise<DetalheMigracao> {
    const r = imp.applyResult as ResultadoGravado | null;
    const progresso = imp.progress as { processados: number; total: number } | null;
    await ctx.db.$transaction(async (tx) => {
      const { count } = await tx.legacyImport.updateMany({
        where: { id: imp.id, status: 'APLICANDO', workingStep: null },
        data: {
          status: 'DESCARTADA',
          file: null,
          preview: TenantPrisma.DbNull,
          structure: semExemplos(imp.structure),
          error: TenantPrisma.DbNull,
          discardedAt: new Date(),
          discardedBy: ctx.session.userId,
        },
      });
      if (count !== 1) throw conflict('A importação mudou: abra de novo.');
      await this.audit.record(ctx, tx, {
        action: 'migracao.encerrar',
        entityType: 'LegacyImport',
        entityId: imp.id,
        payload: {
          arquivo: imp.fileName,
          sha256: imp.sha256,
          entidade: imp.entity,
          sistema: imp.source,
          processados: progresso?.processados ?? 0,
          total: progresso?.total ?? 0,
          resultado: r ? { novos: r.novos, alterados: r.alterados, iguais: r.iguais, vinculados: r.vinculados, recusados: r.recusados, duplicados: r.duplicadosNoArquivo + r.duplicadosNaBase, lotes: r.lotes } : null,
          erro: (imp.error as ErroMigracao | null)?.codigo ?? null,
        },
      });
    });
    return this.detalhe(ctx, imp.id, { auditar: false });
  }

  private async ultimaAplicada(db: Db, imp: { entity: string; source: string }): Promise<string | null> {
    const u = await db.legacyImport.findFirst({ where: { entity: imp.entity, source: imp.source, status: 'APLICADA' }, orderBy: { finishedAt: 'desc' }, select: { id: true } });
    return u?.id ?? null;
  }

  /**
   * POST /migracao/importacoes/:id/conferencia: refaz o lado do destino agora (depois de unificações e correções),
   * com a mesma data de referência. Só na importação aplicada mais recente da entidade: os vínculos dela são os de
   * agora.
   */
  async refazerConferencia(ctx: RequestContext, id: string): Promise<ConferenciaMigracao> {
    const imp = await this.ler(ctx.db, id);
    if (imp.status !== 'APLICADA') throw conflict('A conferência é da importação aplicada.');
    if ((await this.ultimaAplicada(ctx.db, imp)) !== id) throw conflict('Só a conferência da importação aplicada mais recente pode ser refeita: os vínculos agora são os dela.');
    const r = imp.applyResult as ResultadoGravado;
    const conferencia = await this.implementacao(imp.entity).conferencia(ctx.db, {
      importacao: id,
      sistema: imp.source,
      referencia: r.referencia,
      naoAceitos: r.naoAceitos,
      linhas: r.linhas,
      recusados: r.recusados,
      duplicados: r.duplicadosNoArquivo + r.duplicadosNaBase,
      resultado: r,
      fuso: ctx.tenant.timeZone,
    });
    await ctx.db.$transaction(async (tx) => {
      await tx.legacyImport.update({ where: { id }, data: { conference: json(conferencia) } });
      await this.audit.record(ctx, tx, { action: 'migracao.conferencia', entityType: 'LegacyImport', entityId: id, payload: conferencia.totais });
    });
    return conferencia;
  }

  async conferenciaCsv(ctx: RequestContext, id: string): Promise<{ nome: string; conteudo: string }> {
    const imp = await this.ler(ctx.db, id);
    const c = imp.conference as ConferenciaMigracao | null;
    if (!c) throw conflict('A conferência sai quando a importação é aplicada.');
    await this.audit.recordStandalone(ctx, { action: 'migracao.exportar_conferencia', entityType: 'LegacyImport', entityId: id, payload: { totais: c.totais } });
    return {
      nome: `conferencia-${imp.entity.toLowerCase()}-${localDateString(imp.finishedAt ?? imp.createdAt, ctx.tenant.timeZone)}.csv`,
      conteudo: conferenciaCsv(c, { arquivo: imp.fileName, sha256: imp.sha256, aplicadaEm: imp.finishedAt?.toISOString() ?? null }),
    };
  }

  /** CSV das pendências da prévia (recusadas, duplicadas, possíveis duplicidades e avisos, com a linha) e das recusas da aplicação. */
  async pendenciasCsv(ctx: RequestContext, id: string): Promise<{ nome: string; conteudo: string }> {
    const imp = await this.ler(ctx.db, id);
    const p = (await ctx.db.legacyImport.findUnique({ where: { id }, select: { preview: true } }))?.preview as PreviaMigracao | null;
    const r = imp.applyResult as ResultadoGravado | null;
    if (!p && !r) throw conflict('As pendências saem com a prévia.');
    const linhas: string[] = [linhaCsv(['Tipo', 'Linha', 'Código no sistema anterior', 'Motivo', 'Campo', 'Valor', 'Detalhe'])];
    const impl = this.implementacao(imp.entity);
    const rotulos = impl.rotulosDosCampos;
    const rotulo = (c: string | null) => (c ? (rotulos[c] ?? c) : '');
    // Depois de começar a aplicação, as recusas e os avisos decididos contra o banco valem os da aplicação (o banco pode
    // ter mudado entre as duas: a vaga tomada, a unidade cadastrada, o óbito registrado).
    const doBanco = impl.motivosDoBanco;
    const recusas = [...(p?.recusados ?? []).filter((x) => !r || !doBanco.recusas.has(x.motivo)), ...(r?.recusadosNaAplicacao ?? [])].sort((a, b) => a.linha - b.linha);
    const avisos = [...(p?.avisos ?? []).filter((x) => !r || !doBanco.avisos.has(x.motivo)), ...(r?.avisosNaAplicacao ?? [])].sort((a, b) => a.linha - b.linha);
    for (const x of recusas) linhas.push(linhaCsv(['Recusada', x.linha, x.codigo, x.mensagem, rotulo(x.campo), x.valor ?? '', x.pessoa ? `Cadastro: ${x.pessoa.nome}` : '']));
    for (const x of p?.duplicados ?? [])
      linhas.push(
        linhaCsv([
          x.onde === 'ARQUIVO' ? 'Duplicada no arquivo' : 'Duplicada na base',
          x.linha,
          x.codigo,
          x.criterio,
          '',
          '',
          x.onde === 'ARQUIVO' ? `Repete a linha ${x.linhaOriginal} (código ${x.codigoOriginal})${x.dadosDiferentes ? ', com dados diferentes' : ''}` : `O cadastro já é do código ${x.codigoOriginal}`,
        ]),
      );
    for (const x of p?.possiveisDuplicidades ?? [])
      linhas.push(linhaCsv(['Possível duplicidade', x.linha, x.codigo, 'Mesmo nome e nascimento, sem a mãe para confirmar', '', '', x.pessoa ? `Cadastro: ${x.pessoa.nome}` : `Linha ${x.linhaOutra}`]));
    for (const x of avisos) linhas.push(linhaCsv(['Aviso', x.linha, x.codigo, MOTIVOS_AVISO[x.motivo] ?? x.motivo, rotulo(x.campo), x.valor ?? '', '']));
    await this.audit.recordStandalone(ctx, { action: 'migracao.exportar_pendencias', entityType: 'LegacyImport', entityId: id, payload: { linhas: linhas.length - 1 } });
    return { nome: `pendencias-${imp.entity.toLowerCase()}-${localDateString(imp.createdAt, ctx.tenant.timeZone)}.csv`, conteudo: `﻿${linhas.join('\r\n')}\r\n` };
  }

  // ───────────────────────────── consultas ─────────────────────────────

  private async ler(db: Db, id: string): Promise<Importacao> {
    const imp = (await db.legacyImport.findUnique({ where: { id }, select: SELECT_IMPORTACAO })) as Importacao | null;
    if (!imp) throw notFound('Importação');
    return imp;
  }

  private async nomes(ctx: RequestContext, ids: (string | null)[]): Promise<Map<string, string>> {
    const unicos = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unicos.length) return new Map();
    const users = await ctx.db.user.findMany({ where: { id: { in: unicos } }, select: { id: true, name: true, socialName: true } });
    return new Map(users.map((u) => [u.id, u.socialName ?? u.name]));
  }

  private resumo(imp: Importacao, nomes: Map<string, string>): ResumoMigracao {
    const r = imp.applyResult as ResultadoGravado | null;
    const resultado: ResultadoMigracao | null = r ? (({ naoAceitos: _n, referencia: _r, ...resto }) => resto)(r) : null;
    const c = imp.conference as ConferenciaMigracao | null;
    return {
      id: imp.id,
      entidade: imp.entity as EntidadeMigracao,
      sistema: imp.source,
      status: imp.status,
      arquivo: imp.fileName,
      formato: imp.fileFormat as ResumoMigracao['formato'],
      tamanhoBytes: imp.sizeBytes,
      sha256: imp.sha256,
      criadoEm: imp.createdAt.toISOString(),
      criadoPor: nomes.get(imp.createdBy) ?? null,
      previaEm: imp.previewedAt?.toISOString() ?? null,
      aplicacaoIniciadaEm: imp.applyStartedAt?.toISOString() ?? null,
      aplicadoPor: imp.applyStartedBy ? (nomes.get(imp.applyStartedBy) ?? null) : null,
      concluidoEm: imp.finishedAt?.toISOString() ?? null,
      descartadoEm: imp.discardedAt?.toISOString() ?? null,
      descartadoPor: imp.discardedBy ? (nomes.get(imp.discardedBy) ?? null) : null,
      expirada: imp.status === 'DESCARTADA' && !imp.discardedBy,
      contagens: (imp.counts as ContagensMigracao | null) ?? null,
      resultado,
      progresso: (imp.progress as { processados: number; total: number } | null) ?? null,
      processamento: imp.workingStep && imp.workingSince && imp.workingAt ? { etapa: imp.workingStep as EtapaMigracao, desde: imp.workingSince.toISOString(), atualizadoEm: imp.workingAt.toISOString() } : null,
      erro: (imp.error as ErroMigracao | null) ?? null,
      confere: c ? c.totais.confere : null,
    };
  }

  /** GET /migracao/importacoes: as 100 mais recentes. */
  async listar(ctx: RequestContext): Promise<ResumoMigracao[]> {
    await this.manutencao(ctx.db);
    const rows = (await ctx.db.legacyImport.findMany({ orderBy: { createdAt: 'desc' }, take: 100, select: SELECT_IMPORTACAO })) as Importacao[];
    const nomes = await this.nomes(
      ctx,
      rows.flatMap((r) => [r.createdBy, r.applyStartedBy, r.discardedBy]),
    );
    // Na lista, sem as listas da aplicação (semListasDaAplicacao) e sem trilha: só os números de cada importação.
    return rows.map((r) => semListasDaAplicacao(this.resumo(r, nomes)));
  }

  /**
   * GET /migracao/importacoes/:id. Toda leitura do detalhe completo vai para a trilha: `migracao.ver_previa` com a
   * prévia nominal (PREVIA, APLICANDO e APLICADA), `migracao.ver_importacao` sem ela (com a situação), porque os
   * exemplos, os cabeçalhos (no arquivo sem linha de cabeçalho, a primeira pessoa) e as listas da aplicação também têm
   * dado pessoal. Com `?acompanhar=1` (a tela acompanhando a prévia ou a aplicação em segundo plano, a cada 2 s), vem
   * sem dado nominal (sem a prévia, sem os exemplos, com "Coluna N" no lugar dos cabeçalhos e sem as listas da
   * aplicação) e sem trilha. As respostas das ações (`auditar: false`) também não gravam: a ação já está na trilha.
   */
  async detalhe(ctx: RequestContext, id: string, opts: { auditar?: boolean; acompanhar?: boolean } = {}): Promise<DetalheMigracao> {
    await this.manutencao(ctx.db, id);
    const imp = await this.ler(ctx.db, id);
    const acompanhar = !!opts.acompanhar;
    const comPrevia = !acompanhar && ['PREVIA', 'APLICANDO', 'APLICADA'].includes(imp.status);
    const previa = comPrevia ? (((await ctx.db.legacyImport.findUnique({ where: { id }, select: { preview: true } }))?.preview as PreviaMigracao | null) ?? null) : null;
    const nomes = await this.nomes(ctx, [imp.createdBy, imp.applyStartedBy, imp.discardedBy]);
    if (!acompanhar && opts.auditar !== false)
      await this.audit.recordStandalone(
        ctx,
        previa
          ? {
              action: 'migracao.ver_previa',
              entityType: 'LegacyImport',
              entityId: id,
              payload: { novos: previa.novos.length, alterados: previa.alterados.length, vinculados: previa.vinculados.length, recusados: previa.recusados.length },
            }
          : { action: 'migracao.ver_importacao', entityType: 'LegacyImport', entityId: id, payload: { status: imp.status } },
      );
    const base = imp.previewedAt ?? imp.createdAt;
    const resumo = this.resumo(imp, nomes);
    return {
      ...(acompanhar ? semListasDaAplicacao(resumo) : resumo),
      estrutura: estruturaMostrada(imp.structure, acompanhar),
      mapeamento: soColunas<number | null>(imp.mapping),
      origemMapeamento: (imp.mappingOrigin as OrigemMapeamento | null) ?? null,
      previa,
      avisos: (imp.warnings as string[] | null) ?? [],
      conferencia: (imp.conference as ConferenciaMigracao | null) ?? null,
      expiraEm: ['RECEBIDA', 'PREVIA'].includes(imp.status) ? new Date(base.getTime() + PRAZO_PREVIA_MIGRACAO_DIAS * DIA).toISOString() : null,
      ultimaAplicada: imp.status === 'APLICADA' && (await this.ultimaAplicada(ctx.db, imp)) === id,
    };
  }
}
