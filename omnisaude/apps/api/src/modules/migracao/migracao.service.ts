import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { TenantPrisma } from '@omnisaude/database';
import {
  colunasDaEntidade,
  ENTIDADES_MIGRACAO,
  errosDoMapeamento,
  isEntidadeMigracao,
  localDateString,
  normalizarCabecalho,
  PRAZO_PREVIA_MIGRACAO_DIAS,
  SISTEMA_LEGADO,
  sugerirMapeamento,
  type CodificacaoMigracao,
  type ColunaArquivo,
  type ConferenciaMigracao,
  type ContagensMigracao,
  type DetalheMigracao,
  type EntidadeMigracao,
  type EntidadeMigracaoInfo,
  type ErroMigracao,
  type EstruturaArquivo,
  type EtapaMigracao,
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
import { TenantsService } from '../../core/database';
import { conflict, DomainError, notFound } from '../../core/errors';
import { CargasDoProcesso } from '../../core/raw-body';
import { conferenciaCsv, linhaCsv } from './conferencia';
import { implementacaoDaEntidade, MAX_RECUSAS_APLICACAO } from './entidades';
import { ErroArquivo, lerTabela, type TabelaLida } from './leitura';
import { modeloCsv, modeloXlsx, TIPO_XLSX } from './modelo';
import { cortarTexto, type QuemImporta } from './pessoas';
import { Acumulador, contagensVazias, duplicadoDaLinha, somarContagens, somarNaoAceitos, type LinhaDuplicada, type LinhaValida, type NaoAceitos } from './processamento';

/**
 * Migração do legado (Fase 1, entrega 1; critério 3 "mesmos dados"), no molde da importação oficial da vigilância:
 * o envio guarda o arquivo (RECEBIDA) com a estrutura lida e o mapeamento sugerido; a prévia (em segundo plano) lê o
 * arquivo inteiro com o mapeamento escolhido e conta novos, alterados, iguais, vinculados, recusados por motivo e
 * duplicados, sem gravar nada; a aplicação (em segundo plano) grava em lotes, cada lote numa transação com o cursor e
 * o resultado acumulado, e a interrompida continua do cursor; no fim, a conferência origem × destino fica com a
 * importação e o arquivo é apagado. Reaplicar o mesmo arquivo não duplica: os vínculos (legacy_links) acham cada código.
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
/** Recusas decididas contra o banco (não pelo arquivo): a aplicação as refaz. */
const MOTIVOS_DO_BANCO: ReadonlySet<string> = new Set(['CPF_DE_OUTRA_PESSOA', 'CNS_DE_OUTRA_PESSOA']);
/** Linhas por exemplo de coluna na estrutura do arquivo. */
const LINHAS_DE_EXEMPLO = 200;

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
  ) {}

  /** Espera os trabalhos em segundo plano (os testes, antes de fechar a API). */
  static async aguardarTrabalhos(): Promise<void> {
    await Promise.allSettled([...MigracaoService.trabalhos.values()]);
  }

  // ───────────────────────────── entidades, modelos e mapeamento ─────────────────────────────

  entidades(): EntidadeMigracaoInfo[] {
    return (Object.keys(ENTIDADES_MIGRACAO) as EntidadeMigracao[]).map((e) => ({ entidade: e, ...ENTIDADES_MIGRACAO[e], colunas: [...colunasDaEntidade(e)] }));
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

  async mapeamentoSalvo(ctx: RequestContext, entidade: string, sistema: string) {
    const e = this.entidadeDisponivel(entidade);
    const m = await ctx.db.legacyImportMapping.findUnique({ where: { entity_source: { entity: e, source: sistema } } });
    return m ? { mapeamento: m.mapping as MapeamentoSalvo, cabecalhos: m.headers as string[], atualizadoEm: m.updatedAt.toISOString() } : null;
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

  /** Estrutura do arquivo para o mapeamento: cabeçalhos com até 3 exemplos das primeiras linhas. */
  private estrutura(t: TabelaLida): EstruturaArquivo {
    const exemplos: string[][] = t.cabecalhos.map(() => []);
    let n = 0;
    for (const l of t.linhas()) {
      l.valores.forEach((v, i) => {
        const x = v.trim();
        if (i < exemplos.length && x && exemplos[i]!.length < 3 && !exemplos[i]!.includes(x)) exemplos[i]!.push(x.length > 60 ? `${cortarTexto(x, 57)}...` : x);
      });
      if (++n >= LINHAS_DE_EXEMPLO) break;
    }
    const colunas: ColunaArquivo[] = t.cabecalhos.map((cabecalho, indice) => ({ indice, cabecalho: cabecalho || `Coluna ${indice + 1}`, exemplos: exemplos[indice]! }));
    return { formato: t.formato, codificacao: t.codificacao, separador: t.separador, planilha: t.planilha, planilhas: t.planilhas, linhaCabecalho: t.linhaCabecalho, colunas, avisos: t.avisos };
  }

  /**
   * POST /migracao/importacoes (corpo cru). Lê a estrutura do arquivo (formato, codificação, separador, cabeçalhos e
   * exemplos), guarda o arquivo e devolve a importação RECEBIDA com o mapeamento sugerido: o salvo da instituição para
   * os cabeçalhos que ele conhece, o automático para os outros. Nada do arquivo vai para o cadastro aqui.
   */
  async receber(ctx: RequestContext, lerCorpo: () => Promise<Buffer>, q: { entidade: string; nome: string; sistema: string; codificacao?: CodificacaoMigracao }): Promise<DetalheMigracao> {
    const entidade = this.entidadeDisponivel(q.entidade);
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
   * RECEBIDA ou PREVIA parada há mais do prazo (o arquivo e a prévia nominal são apagados).
   */
  private async manutencao(db: Db, id?: string): Promise<void> {
    const limite = new Date(Date.now() - MigracaoService.sinalParadoMs).toISOString();
    const meus = [...MigracaoService.trabalhos.keys()];
    const so = id ? TenantPrisma.sql`AND id = ${id}::uuid` : TenantPrisma.empty;
    await db.$executeRaw`
      UPDATE legacy_imports SET status = 'RECEBIDA', working_step = NULL, working_since = NULL, working_at = NULL, counts = NULL, preview = NULL,
        error = ${JSON.stringify(ERRO_PREVIA_INTERROMPIDA)}::jsonb
      WHERE status = 'PROCESSANDO' AND working_at < ${limite}::timestamptz AT TIME ZONE 'UTC' AND NOT (id = ANY(${meus}::uuid[])) ${so}`;
    await db.$executeRaw`
      UPDATE legacy_imports SET working_step = NULL, working_since = NULL, working_at = NULL, error = ${JSON.stringify(ERRO_APLICACAO_INTERROMPIDA)}::jsonb
      WHERE status = 'APLICANDO' AND working_step IS NOT NULL AND working_at < ${limite}::timestamptz AT TIME ZONE 'UTC' AND NOT (id = ANY(${meus}::uuid[])) ${so}`;
    const prazo = new Date(Date.now() - PRAZO_PREVIA_MIGRACAO_DIAS * DIA);
    await db.legacyImport.updateMany({
      where: { status: { in: ['RECEBIDA', 'PREVIA'] }, workingStep: null, OR: [{ previewedAt: { lt: prazo } }, { previewedAt: null, createdAt: { lt: prazo } }], ...(id ? { id } : {}) },
      data: { status: 'DESCARTADA', file: null, preview: TenantPrisma.DbNull, discardedAt: new Date(), discardedBy: null },
    });
  }

  // ───────────────────────────── prévia ─────────────────────────────

  /**
   * POST /migracao/importacoes/:id/previa. Confere o mapeamento (os obrigatórios ligados, cada coluna num campo só),
   * guarda-o (e, com `salvarMapeamento`, como o da instituição) e gera a prévia em segundo plano.
   */
  async previa(ctx: RequestContext, id: string, body: { mapeamento: MapeamentoColunas; salvarMapeamento?: boolean }): Promise<RespostaMigracao> {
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
      const sugerido = imp.mapping as MapeamentoColunas | null;
      const mesmo = !!sugerido && colunas.every((c) => (sugerido[c.campo] ?? null) === mapeamento[c.campo]);
      const origem: OrigemMapeamento = mesmo ? ((imp.mappingOrigin as OrigemMapeamento | null) ?? 'INFORMADO') : 'INFORMADO';
      const { count } = await ctx.db.legacyImport.updateMany({
        where: { id, status: { in: ['RECEBIDA', 'PREVIA'] }, workingStep: null },
        data: { status: 'PROCESSANDO', workingStep: 'PREVIA', workingSince: agora, workingAt: agora, mapping: json(mapeamento), mappingOrigin: origem, error: TenantPrisma.DbNull },
      });
      if (count !== 1) throw conflict('A importação mudou: abra de novo.');
      if (body.salvarMapeamento !== false) {
        const salvo: MapeamentoSalvo = Object.fromEntries(colunas.map((c) => [c.campo, mapeamento[c.campo] === null ? null : normalizarCabecalho(estrutura.colunas[mapeamento[c.campo]!]!.cabecalho)]));
        const cabecalhos = estrutura.colunas.map((c) => c.cabecalho);
        await ctx.db.legacyImportMapping.upsert({
          where: { entity_source: { entity: entidade, source: imp.source } },
          create: { entity: entidade, source: imp.source, mapping: json(salvo), headers: json(cabecalhos), updatedBy: ctx.session.userId },
          update: { mapping: json(salvo), headers: json(cabecalhos), updatedBy: ctx.session.userId, updatedAt: agora },
        });
      }
      comCarga = false;
      const desfecho = await this.emSegundoPlano(
        ctx,
        id,
        'PREVIA',
        () => this.gerarPrevia(ctx, imp, mapeamento),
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
    for (const [campo, i] of Object.entries(mapeamento)) if (i !== null && i !== undefined) r[campo] = valores[i] ?? '';
    return r;
  }

  /** Lê o arquivo inteiro com o mapeamento e grava a PREVIA (nada vai para o cadastro). */
  private async gerarPrevia(ctx: RequestContext, imp: Importacao, mapeamento: MapeamentoColunas): Promise<void> {
    await MigracaoService.ganchoDeTeste?.('PREVIA', imp.id, 0);
    const bytes = await this.lerArquivo(ctx.db, imp.id);
    const tabela = this.lerTabelaOuRecusar(bytes, imp.encoding);
    const hoje = localDateString(new Date(), ctx.tenant.timeZone);
    const impl = this.implementacao(imp.entity);
    const classificador = impl.classificador({ hoje, planilha: tabela.formato === 'XLSX' }, hoje);
    const acc = new Acumulador(true);
    const reivindicados = new Map<string, string>();
    let lote: LinhaValida[] = [];
    const resolver = async () => {
      if (!lote.length) return;
      impl.contarDecisoes(acc, await impl.resolverLote(ctx.db, imp.source, lote, reivindicados), hoje);
      lote = [];
    };
    let ordem = 0;
    try {
      for (const l of tabela.linhas()) {
        const c = classificador.classificar(l.linha, ordem++, MigracaoService.valores(l.valores, mapeamento));
        acc.linha();
        if (c.tipo === 'RECUSADA') acc.recusada(c.recusas, c.categorias);
        else if (c.tipo === 'DUPLICADA') acc.duplicada(duplicadoDaLinha(c.duplicada), c.duplicada.categorias);
        else lote.push(c.valida);
        if (lote.length >= MigracaoService.lotePrevia) await resolver();
        if (ordem % 2000 === 0) await new Promise((ok) => setImmediate(ok));
      }
      await resolver();
    } catch (e) {
      if (e instanceof ErroArquivo) throw new DomainError('ARQUIVO_RECUSADO', e.message, HttpStatus.UNPROCESSABLE_ENTITY);
      throw e;
    }
    if (!acc.contagens.linhas) throw new DomainError('SEM_LINHAS', 'O arquivo não tem nenhuma linha de dados depois do cabeçalho.', HttpStatus.UNPROCESSABLE_ENTITY);
    const contagens = acc.contagens;
    const avisos = [...((imp.warnings as string[] | null) ?? []).filter((a) => a.startsWith('Este arquivo'))];
    if (contagens.motivosRecusa.LINHA_EXEMPLO) avisos.push('A linha de exemplo do modelo ficou no arquivo: ela é recusada (não entra).');
    if (contagens.possiveisDuplicidades)
      avisos.push(`${contagens.possiveisDuplicidades} pessoa(s) com o mesmo nome e nascimento de outra, sem a mãe para confirmar: entram como cadastro próprio e ficam para a unificação.`);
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
    this.entidadeDisponivel(imp.entity);
    await this.conferirOcupada(ctx.db, id);
    const soltar = CargasDoProcesso.atual.reservar(ctx.tenant.id);
    let comCarga = true;
    try {
      const agora = new Date();
      const retomada = imp.status === 'APLICANDO';
      const contagens = imp.counts as ContagensMigracao;
      const inicial: ResultadoGravado = { ...contagensVazias(), recusadosNaAplicacao: [], lotes: 0, naoAceitos: {}, referencia: localDateString(agora, ctx.tenant.timeZone) };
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

  /** A aplicação: a passada pelo arquivo, um lote por transação a partir do cursor; no fim, a conferência. */
  private async aplicarArquivo(ctx: RequestContext, id: string): Promise<void> {
    const imp = await this.ler(ctx.db, id);
    const mapeamento = imp.mapping as MapeamentoColunas;
    const progresso = imp.progress as { processados: number; total: number };
    let acumulado = imp.applyResult as ResultadoGravado;
    const referencia = acumulado.referencia;
    const bytes = await this.lerArquivo(ctx.db, id);
    const tabela = this.lerTabelaOuRecusar(bytes, imp.encoding);
    const hoje = localDateString(new Date(), ctx.tenant.timeZone);
    const impl = this.implementacao(imp.entity);
    const classificador = impl.classificador({ hoje, planilha: tabela.formato === 'XLSX' }, referencia);
    const reivindicados = new Map<string, string>();
    const quem: QuemImporta = {
      userId: ctx.session.userId,
      papel: ctx.session.role,
      unidadeId: ctx.session.unitId,
      agora: new Date(),
      sistema: imp.source,
      rotuloSistema: SISTEMA_LEGADO[imp.source as keyof typeof SISTEMA_LEGADO] ?? imp.source,
    };
    const cursor = progresso.processados;
    let lote: { validas: LinhaValida[]; duplicadas: LinhaDuplicada[]; acc: Acumulador } = { validas: [], duplicadas: [], acc: new Acumulador(false) };
    let ordem = 0;
    let numero = acumulado.lotes;

    const gravar = async () => {
      if (!lote.acc.contagens.linhas) return;
      const antes = new Map(reivindicados);
      for (let tentativa = 1; ; tentativa++) {
        const acc = new Acumulador(false);
        Object.assign(acc.contagens, structuredClone(lote.acc.contagens));
        Object.assign(acc.naoAceitos, structuredClone(lote.acc.naoAceitos));
        const recusas: RecusaMigracao[] = [];
        try {
          const novo = await ctx.db.$transaction(
            async (tx) => {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`omnisaude_migracao:${imp.entity}:${imp.source}`}))`;
              const decisoes = await impl.resolverLote(tx, imp.source, lote.validas, reivindicados);
              impl.contarDecisoes(acc, decisoes, referencia, recusas);
              quem.agora = new Date();
              const r = await impl.gravarLote(tx, { importacao: id, sistema: imp.source, quem, fuso: ctx.tenant.timeZone, decisoes, duplicadas: lote.duplicadas });
              if (r.auditoria.length) await this.audit.recordMany(ctx, tx, r.auditoria);
              const soma: ResultadoGravado = {
                ...somarContagens(acumulado, acc.contagens),
                recusadosNaAplicacao: [...acumulado.recusadosNaAplicacao, ...recusas].slice(0, MAX_RECUSAS_APLICACAO),
                lotes: numero + 1,
                naoAceitos: somarNaoAceitos(acumulado.naoAceitos, acc.naoAceitos),
                referencia,
              };
              const { count } = await tx.legacyImport.updateMany({
                where: { id, status: 'APLICANDO', workingStep: 'APLICANDO' },
                data: { applyResult: json(soma), progress: json({ processados: ordem, total: progresso.total }), workingAt: new Date() },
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
          // O CPF ou o CNS cadastrado por outra pessoa ao mesmo tempo: o lote é refeito uma vez com o banco de agora.
          if (tentativa < 2 && violouUnico(e)) {
            reivindicados.clear();
            for (const [k, v] of antes) reivindicados.set(k, v);
            continue;
          }
          throw e;
        }
      }
      lote = { validas: [], duplicadas: [], acc: new Acumulador(false) };
      await MigracaoService.ganchoDeTeste?.('APLICANDO', id, numero);
    };

    try {
      for (const l of tabela.linhas()) {
        const c = classificador.classificar(l.linha, ordem, MigracaoService.valores(l.valores, mapeamento));
        ordem++;
        // Já gravada numa execução anterior (aplicação retomada): só alimenta as chaves da duplicidade do arquivo.
        if (ordem <= cursor) continue;
        lote.acc.linha();
        if (c.tipo === 'RECUSADA') lote.acc.recusada(c.recusas, c.categorias);
        else if (c.tipo === 'DUPLICADA') {
          lote.acc.duplicada(duplicadoDaLinha(c.duplicada), c.duplicada.categorias);
          lote.duplicadas.push(c.duplicada);
        } else lote.validas.push(c.valida);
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
    });
    await ctx.db.$transaction(async (tx) => {
      const { count } = await tx.legacyImport.updateMany({
        where: { id, status: 'APLICANDO', workingStep: 'APLICANDO' },
        data: {
          status: 'APLICADA',
          finishedAt: new Date(),
          file: null,
          conference: json(conferencia),
          progress: json({ processados: ordem, total: progresso.total }),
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
          resultado: { ...acumulado, naoAceitos: undefined, recusadosNaAplicacao: acumulado.recusadosNaAplicacao.length, motivosRecusa: undefined, motivosAviso: undefined },
          conferencia: conferencia.totais,
        },
      });
    });
  }

  // ───────────────────────────── descarte e conferência ─────────────────────────────

  /**
   * POST /migracao/importacoes/:id/descartar. A importação recebida ou com a prévia pronta é descartada (o arquivo e a
   * prévia são apagados). A aplicação parada no meio (por erro ou queda, sem trabalho em andamento) é encerrada: a saída
   * para o erro que volta a cada retomada, que senão seguraria a vez das outras importações da entidade e do sistema.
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
        data: { status: 'DESCARTADA', file: null, preview: TenantPrisma.DbNull, discardedAt: new Date(), discardedBy: ctx.session.userId },
      });
      if (count !== 1) throw conflict('A importação mudou: abra de novo.');
      await this.audit.record(ctx, tx, { action: 'migracao.descartar', entityType: 'LegacyImport', entityId: id, payload: { arquivo: imp.fileName, sha256: imp.sha256 } });
    });
    return this.detalhe(ctx, id, { auditar: false });
  }

  /**
   * Encerra a aplicação parada no meio: o que já foi gravado fica (cadastros, vínculos e a trilha de cada pessoa), o resto
   * do arquivo não entra, o arquivo e a prévia são apagados e a importação passa a DESCARTADA com o resultado parcial,
   * soltando a vez (legacy_imports_uma_aplicando). O erro que a parou vai para a trilha, com o quanto foi gravado; sem
   * conferência (o arquivo não foi até o fim). Para terminar a carga, envie de novo: reaplicar não duplica.
   */
  private async encerrar(ctx: RequestContext, imp: Importacao): Promise<DetalheMigracao> {
    const r = imp.applyResult as ResultadoGravado | null;
    const progresso = imp.progress as { processados: number; total: number } | null;
    await ctx.db.$transaction(async (tx) => {
      const { count } = await tx.legacyImport.updateMany({
        where: { id: imp.id, status: 'APLICANDO', workingStep: null },
        data: { status: 'DESCARTADA', file: null, preview: TenantPrisma.DbNull, error: TenantPrisma.DbNull, discardedAt: new Date(), discardedBy: ctx.session.userId },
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
    const rotulos = this.implementacao(imp.entity).rotulosDosCampos;
    const rotulo = (c: string | null) => (c ? (rotulos[c] ?? c) : '');
    // Depois de começar a aplicação, as recusas decididas contra o banco valem as da aplicação (o banco pode ter mudado).
    const recusas = [...(p?.recusados ?? []).filter((x) => !r || !MOTIVOS_DO_BANCO.has(x.motivo)), ...(r?.recusadosNaAplicacao ?? [])].sort((a, b) => a.linha - b.linha);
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
    for (const x of p?.avisos ?? []) linhas.push(linhaCsv(['Aviso', x.linha, x.codigo, x.motivo, rotulo(x.campo), x.valor ?? '', '']));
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
    return rows.map((r) => this.resumo(r, nomes));
  }

  /**
   * GET /migracao/importacoes/:id. A prévia (lista nominal) vai para a trilha a cada leitura; com `?acompanhar=1` (a tela
   * acompanhando a prévia ou a aplicação em segundo plano), vem sem a prévia e sem trilha.
   */
  async detalhe(ctx: RequestContext, id: string, opts: { auditar?: boolean; acompanhar?: boolean } = {}): Promise<DetalheMigracao> {
    await this.manutencao(ctx.db, id);
    const imp = await this.ler(ctx.db, id);
    const comPrevia = !opts.acompanhar && ['PREVIA', 'APLICANDO', 'APLICADA'].includes(imp.status);
    const previa = comPrevia ? (((await ctx.db.legacyImport.findUnique({ where: { id }, select: { preview: true } }))?.preview as PreviaMigracao | null) ?? null) : null;
    const nomes = await this.nomes(ctx, [imp.createdBy, imp.applyStartedBy, imp.discardedBy]);
    if (previa && opts.auditar !== false)
      await this.audit.recordStandalone(ctx, {
        action: 'migracao.ver_previa',
        entityType: 'LegacyImport',
        entityId: id,
        payload: { novos: previa.novos.length, alterados: previa.alterados.length, vinculados: previa.vinculados.length, recusados: previa.recusados.length },
      });
    const base = imp.previewedAt ?? imp.createdAt;
    return {
      ...this.resumo(imp, nomes),
      estrutura: (imp.structure as EstruturaArquivo | null) ?? null,
      mapeamento: (imp.mapping as MapeamentoColunas | null) ?? null,
      origemMapeamento: (imp.mappingOrigin as OrigemMapeamento | null) ?? null,
      previa,
      avisos: (imp.warnings as string[] | null) ?? [],
      conferencia: (imp.conference as ConferenciaMigracao | null) ?? null,
      expiraEm: ['RECEBIDA', 'PREVIA'].includes(imp.status) ? new Date(base.getTime() + PRAZO_PREVIA_MIGRACAO_DIAS * DIA).toISOString() : null,
      ultimaAplicada: imp.status === 'APLICADA' && (await this.ultimaAplicada(ctx.db, imp)) === id,
    };
  }
}
