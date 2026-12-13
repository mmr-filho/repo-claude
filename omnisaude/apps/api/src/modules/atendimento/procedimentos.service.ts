import { Injectable } from '@nestjs/common';
import { TenantPrisma } from '@omnisaude/database';
import {
  competencia as competenciaDe,
  competenciaDoLancamento,
  consultaAutomatica,
  consultaDaSigtap,
  instrumentoDoProcedimento,
  normalizarCid,
  procedimentosParaProducao,
  REGRAS_QUE_BLOQUEIAM,
  validarProcedimentos,
  type AlterarProcedimentos,
  type CriticaDoProcedimento,
  type ErroDeCampo,
  type ItemSigtap,
  type PedidoCritica,
  type ProcedimentoDoRegistro,
  type ProcedimentoInformado,
  type ProcedimentosDoRegistro,
  type RegraPreGlosa,
  type RespostaCritica,
  type RespostaSigtap,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { DomainError, forbidden, notFound } from '../../core/errors';
import { OutboxService } from '../../core/outbox.service';
import { recordProduction } from '../../core/production';
import { evaluateRecord, type ProcedureRules } from '../billing/pre-glosa';
import { NotificacaoService } from '../vigilancia/notificacao.service';
import { procedimentosDe } from './apresentacao';
import { dadosInvalidos, erroAtendimento, travarRegistro } from './travas';

type Db = TenantPrisma.TransactionClient;

/** Quem assina (ou valida) o registro: a produção sai em nome dele, com o CBO da lotação e o CNS (BPA-I). */
export interface Assinante {
  usuarioId: string;
  cbo: string;
  cns: string | null;
}

/** A pessoa do atendimento como a crítica a vê. */
interface PessoaDaCritica {
  sex: string;
  birthDate: Date;
  cns: string | null;
  cpf: string | null;
}

/** O atendimento como a crítica e a produção o veem. */
interface AtendimentoDaCritica {
  id: string;
  unitId: string;
  kind: string;
  startedAt: Date;
  patientId: string;
}

const LIMITE_SIGTAP = { padrao: 20, maximo: 50 } as const;
const semLimite = (v: number) => v <= 0 || v >= 9999;
/** O CID principal do registro: o primeiro código da CID-10 (os da CIAP-2 ficam de fora). */
export const cidPrincipalDe = (codes: readonly string[]) => normalizarCid(codes.find((c) => !c.startsWith('CIAP2:')) ?? null);

/**
 * Os procedimentos do registro clínico (docs/ATENDIMENTO.md, decisão (e)): a busca da SIGTAP sem acento, a crítica
 * pré-glosa enquanto digita (evaluateRecord do faturamento: só bloqueia o que não está na SIGTAP ou não é de BPA), os
 * procedimentos do rascunho e os efeitos da assinatura, uma função só para a assinatura do profissional e a validação
 * do preceptor: a produção (a consulta automática pelo CBO de quem assina e os procedimentos informados, com note_id,
 * origem REGISTRO, performed_at = o início do atendimento e a competência do lançamento), o RAC da RNDS e, depois do
 * commit, a notificação compulsória.
 */
@Injectable()
export class ProcedimentosService {
  constructor(
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly vigilancia: NotificacaoService,
  ) {}

  // ─── SIGTAP ─────────────────────────────────────────────────────────────────

  /** GET /atendimento/sigtap: por código (o começo) ou pelas palavras do nome (o começo de cada uma), sem acento. */
  async buscarSigtap(ctx: RequestContext, f: { q: string; cbo?: string; limite?: number }): Promise<RespostaSigtap> {
    const [estado] = await ctx.db.$queryRaw<{ n: number; competencia: string | null }[]>`SELECT count(*)::int AS n, max(competencia) AS competencia FROM sigtap_procedures`;
    const tabelaCarregada = (estado?.n ?? 0) > 0;
    const consulta = consultaDaSigtap(f.q);
    if (!tabelaCarregada || consulta.tipo === 'VAZIA') return { itens: [], tabelaCarregada, competencia: estado?.competencia ?? null };
    const limite = Math.min(Math.max(f.limite ?? LIMITE_SIGTAP.padrao, 1), LIMITE_SIGTAP.maximo);
    const cbo = f.cbo ?? ctx.cbo;
    const onde =
      consulta.tipo === 'CODIGO'
        ? TenantPrisma.sql`p.code LIKE ${`${consulta.prefixo}%`}`
        : TenantPrisma.join(
            consulta.termos.map((t) => TenantPrisma.sql`(' ' || p.search_key) LIKE ${`% ${t}%`}`),
            ' AND ',
          );
    const rows = await ctx.db.$queryRaw<{ code: string; name: string; instruments: string[]; sex: string; max_quantity: number; cbos: number; do_cbo: boolean; cids: number }[]>`
      SELECT p.code, p.name, p.instruments, p.sex, p.max_quantity,
             (SELECT count(*)::int FROM sigtap_procedure_cbo b WHERE b.procedure_code = p.code) AS cbos,
             EXISTS (SELECT 1 FROM sigtap_procedure_cbo b WHERE b.procedure_code = p.code AND b.cbo = ${cbo}) AS do_cbo,
             (SELECT count(*)::int FROM sigtap_procedure_cid c WHERE c.procedure_code = p.code) AS cids
        FROM sigtap_procedures p
       WHERE ${onde}
       ORDER BY p.code
       LIMIT ${limite}`;
    const itens: ItemSigtap[] = rows.map((r) => ({
      codigo: r.code,
      nome: r.name,
      instrumentos: r.instruments,
      instrumento: instrumentoDoProcedimento(r.instruments),
      compativelComCbo: r.cbos > 0 ? r.do_cbo : null,
      exigeCid: r.cids > 0,
      sexo: r.sex === 'M' || r.sex === 'F' ? r.sex : null,
      quantidadeMaxima: semLimite(r.max_quantity) ? null : r.max_quantity,
    }));
    return { itens, tabelaCarregada, competencia: estado?.competencia ?? null };
  }

  /** As regras da SIGTAP carregada para os códigos (o procedimento, os CBOs e os CIDs compatíveis). */
  async regras(db: Db, codigos: readonly string[]): Promise<Map<string, ProcedureRules>> {
    const unicos = [...new Set(codigos)];
    if (!unicos.length) return new Map();
    const [procs, cbos, cids] = await Promise.all([
      db.sigtapProcedure.findMany({ where: { code: { in: unicos } } }),
      db.sigtapProcedureCbo.findMany({ where: { procedureCode: { in: unicos } } }),
      db.sigtapProcedureCid.findMany({ where: { procedureCode: { in: unicos } } }),
    ]);
    const regras = new Map<string, ProcedureRules>(procs.map((p) => [p.code, { ...p, cbos: new Set<string>(), cids: new Set<string>() }]));
    for (const c of cbos) regras.get(c.procedureCode)?.cbos.add(c.cbo);
    for (const c of cids) regras.get(c.procedureCode)?.cids.add(c.cid);
    return regras;
  }

  /** As competências já exportadas da unidade no instrumento (a produção de depois vai para a próxima aberta). */
  async competenciasFechadas(db: Db, unidadeId: string, instrumento: 'BPA_I' | 'BPA_C'): Promise<string[]> {
    const rows = await db.billingExport.findMany({ where: { unitId: unidadeId, instrument: instrumento }, select: { competencia: true }, distinct: ['competencia'] });
    return rows.map((r) => r.competencia);
  }

  /** A competência do lançamento: a do início do atendimento no fuso, ou a próxima ainda não exportada. */
  async competenciaDoLancamento(db: Db, ctx: RequestContext, atendimento: { unitId: string; startedAt: Date }, instrumento: 'BPA_I' | 'BPA_C'): Promise<string> {
    return competenciaDoLancamento(competenciaDe(atendimento.startedAt, ctx.tenant.timeZone), await this.competenciasFechadas(db, atendimento.unitId, instrumento));
  }

  // ─── Crítica ────────────────────────────────────────────────────────────────

  /**
   * A crítica pré-glosa de cada procedimento como ele seria lançado: o CBO e o CNS de quem assina, o CID do item (ou o
   * principal do registro), o instrumento pela SIGTAP (o que não é de BPA é criticado como BPA-I, e a regra
   * INSTRUMENTO_INCOMPATIVEL bloqueia), a pessoa na data do atendimento e a quantidade da pessoa na competência (a já
   * lançada por outros registros mais a do item).
   */
  async criticar(
    db: Db,
    ctx: RequestContext,
    a: { atendimento: AtendimentoDaCritica; pessoa: PessoaDaCritica; assinante: Assinante; itens: readonly ProcedimentoInformado[]; cidPrincipal: string | null; registroId?: string | null },
  ): Promise<ProcedimentoDoRegistro[]> {
    if (!a.itens.length) return [];
    const codigos = a.itens.map((i) => i.codigo);
    const regras = await this.regras(db, codigos);
    const lancados = a.registroId ? await db.productionRecord.findMany({ where: { noteId: a.registroId }, select: { procedureCode: true } }) : [];
    const instrumentos = new Set(a.itens.map((i) => instrumentoDoProcedimento(regras.get(i.codigo)?.instruments ?? []) ?? 'BPA_I'));
    const competencias = new Map<string, string>();
    for (const ins of instrumentos) competencias.set(ins, await this.competenciaDoLancamento(db, ctx, a.atendimento, ins));
    const ja = await db.productionRecord.groupBy({
      by: ['procedureCode', 'competencia'],
      where: { patientId: a.atendimento.patientId, procedureCode: { in: codigos }, competencia: { in: [...competencias.values()] }, ...(a.registroId ? { NOT: { noteId: a.registroId } } : {}) },
      _sum: { quantity: true },
    });
    const quantidade = new Map(ja.map((q) => [`${q.procedureCode}|${q.competencia}`, q._sum.quantity ?? 0]));
    return a.itens.map((item) => {
      const regra = regras.get(item.codigo);
      const instrumento = regra ? instrumentoDoProcedimento(regra.instruments) : null;
      const criticado = instrumento ?? 'BPA_I';
      const comp = competencias.get(criticado)!;
      const issues = evaluateRecord(
        {
          procedureCode: item.codigo,
          cbo: a.assinante.cbo,
          cid: normalizarCid(item.cid) ?? a.cidPrincipal,
          instrument: criticado,
          performedAt: a.atendimento.startedAt,
          patient: a.pessoa,
          professionalCns: a.assinante.cns,
          patientQuantityInCompetencia: (quantidade.get(`${item.codigo}|${comp}`) ?? 0) + item.quantidade,
        },
        regra,
      );
      const critica: CriticaDoProcedimento[] = issues.map((i) => ({ regra: i.rule as RegraPreGlosa, mensagem: i.message, bloqueia: REGRAS_QUE_BLOQUEIAM.includes(i.rule as RegraPreGlosa) }));
      return {
        codigo: item.codigo,
        quantidade: item.quantidade,
        cid: item.cid ?? null,
        nome: regra?.name ?? null,
        instrumento,
        critica,
        lancado: lancados.some((l) => l.procedureCode === item.codigo),
      };
    });
  }

  /**
   * Quem vai assinar o registro: o profissional da sessão (com o CBO do contexto); no registro do acadêmico, o
   * preceptor responsável pelo atendimento, com o CBO da lotação dele na unidade.
   */
  async assinante(db: Db, ctx: RequestContext, atendimento: { unitId: string; responsibleId: string | null }, doAcademico: boolean): Promise<Assinante> {
    if (doAcademico && atendimento.responsibleId && atendimento.responsibleId !== ctx.session.userId) {
      const preceptor = await db.user.findUnique({
        where: { id: atendimento.responsibleId },
        select: { cns: true, assignments: { where: { unitId: atendimento.unitId, active: true }, select: { cbo: true, role: true, preceptor: true } } },
      });
      const lotacao = preceptor?.assignments.find((l) => l.preceptor) ?? preceptor?.assignments.find((l) => l.role !== 'ACADEMICO');
      return { usuarioId: atendimento.responsibleId, cbo: lotacao?.cbo ?? ctx.cbo, cns: preceptor?.cns ?? null };
    }
    const eu = await db.user.findUnique({ where: { id: ctx.session.userId }, select: { cns: true } });
    return { usuarioId: ctx.session.userId, cbo: ctx.cbo, cns: eu?.cns ?? null };
  }

  /**
   * Quem assina cada registro (a crítica do painel e da fila do preceptor): no registro do acadêmico ainda não validado,
   * o preceptor responsável (o CBO da lotação de preceptor na unidade); nos outros, o autor com o CBO do registro.
   */
  async assinantesDosRegistros(
    db: Db,
    atendimento: { unitId: string; responsibleId: string | null },
    registros: readonly { id: string; authorId: string; cbo: string; academicId: string | null; status: string }[],
  ): Promise<Map<string, Assinante>> {
    const out = new Map<string, Assinante>();
    if (!registros.length) return out;
    const doPreceptor = (r: (typeof registros)[number]) => r.academicId !== null && r.status !== 'ASSINADO' && atendimento.responsibleId !== null;
    const ids = new Set(registros.map((r) => (doPreceptor(r) ? atendimento.responsibleId! : r.authorId)));
    const usuarios = await db.user.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, cns: true, assignments: { where: { unitId: atendimento.unitId, active: true }, select: { cbo: true, role: true, preceptor: true } } },
    });
    const porId = new Map(usuarios.map((u) => [u.id, u]));
    for (const r of registros) {
      if (doPreceptor(r)) {
        const u = porId.get(atendimento.responsibleId!);
        const lotacao = u?.assignments.find((l) => l.preceptor) ?? u?.assignments.find((l) => l.role !== 'ACADEMICO');
        out.set(r.id, { usuarioId: atendimento.responsibleId!, cbo: lotacao?.cbo ?? r.cbo, cns: u?.cns ?? null });
      } else {
        out.set(r.id, { usuarioId: r.authorId, cbo: r.cbo, cns: porId.get(r.authorId)?.cns ?? null });
      }
    }
    return out;
  }

  /** POST /atendimento/procedimentos/critica: a crítica enquanto digita, sem gravar. */
  async critica(ctx: RequestContext, p: PedidoCritica): Promise<RespostaCritica> {
    const erros = validarProcedimentos(p.procedimentos);
    if (p.cid && !normalizarCid(p.cid)) erros.push({ campo: 'cid', mensagem: 'CID inválido (letra e 2 ou 3 números, como J18 ou J189)' });
    if (erros.length) throw dadosInvalidos(erros);
    const e = await ctx.db.encounter.findUnique({ where: { id: p.atendimentoId }, include: { patient: { select: { sex: true, birthDate: true, cns: true, cpf: true } } } });
    if (!e || e.unitId !== ctx.session.unitId) throw notFound('Atendimento');
    const academico = ctx.session.role === 'ACADEMICO';
    if (academico && e.academicId !== ctx.session.userId) throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
    const assinante = await this.assinante(ctx.db, ctx, e, academico);
    const itens = await this.criticar(ctx.db, ctx, { atendimento: e, pessoa: e.patient, assinante, itens: p.procedimentos, cidPrincipal: normalizarCid(p.cid) });
    return { itens, bloqueado: itens.some((i) => i.critica.some((c) => c.bloqueia)) };
  }

  /**
   * PATCH /atendimento/notes/:id/procedimentos: os procedimentos do rascunho, pelo autor (o acadêmico também, no que
   * conduz, e no devolvido mesmo com o atendimento encerrado). Trava o atendimento e o registro.
   */
  async alterar(ctx: RequestContext, id: string, body: AlterarProcedimentos): Promise<ProcedimentosDoRegistro> {
    const erros = validarProcedimentos(body.procedimentos);
    if (erros.length) throw dadosInvalidos(erros);
    const procedimentos = body.procedimentos.map((p) => ({ codigo: p.codigo, quantidade: p.quantidade, cid: normalizarCid(p.cid) }));
    const r = await ctx.db.$transaction(async (tx) => {
      const { atendimento, registro } = await travarRegistro(tx, id, ctx.session.unitId);
      conferirRascunhoDoAutor(ctx, atendimento, registro);
      const data = { ...((registro.data ?? {}) as Record<string, unknown>), procedimentos };
      await tx.clinicalNote.update({ where: { id }, data: { data: data as TenantPrisma.InputJsonObject } });
      await this.audit.record(ctx, tx, {
        action: 'prontuario.procedimentos',
        entityType: 'ClinicalNote',
        entityId: id,
        payload: { registroId: id, atendimentoId: atendimento.id, procedimentos: procedimentos.map((p) => ({ codigo: p.codigo, quantidade: p.quantidade })) },
      });
      return { atendimento, registro };
    });
    const pessoa = await ctx.db.patient.findUniqueOrThrow({ where: { id: r.atendimento.patientId }, select: { sex: true, birthDate: true, cns: true, cpf: true } });
    const assinante = await this.assinante(ctx.db, ctx, r.atendimento, !!r.registro.academicId);
    const itens = await this.criticar(ctx.db, ctx, { atendimento: r.atendimento, pessoa, assinante, itens: procedimentos, cidPrincipal: cidPrincipalDe(r.registro.codes), registroId: id });
    return { registroId: id, procedimentos: itens, bloqueado: itens.some((i) => i.critica.some((c) => c.bloqueia)) };
  }

  // ─── A assinatura e a validação ─────────────────────────────────────────────

  /**
   * O que a assinatura, o envio ao preceptor e a validação conferem no conteúdo: no SOAP, a avaliação e o CID; fora da
   * atenção básica, os procedimentos sem crítica que bloqueia (422 PROCEDIMENTO_BLOQUEADO, com os itens).
   */
  async conferirParaAssinar(
    db: Db,
    ctx: RequestContext,
    a: {
      atendimento: AtendimentoDaCritica & { responsibleId: string | null };
      tipoDaUnidade: string;
      registro: { id: string; kind: string; assessment: string | null; codes: string[]; data: unknown };
      assinante: Assinante;
    },
  ): Promise<void> {
    if (a.registro.kind === 'SOAP' && !a.registro.assessment?.trim()) throw new DomainError('AVALIACAO_OBRIGATORIA', 'Preencha a avaliação antes de assinar');
    if (a.registro.kind === 'SOAP' && a.registro.codes.length === 0) throw new DomainError('CID_OBRIGATORIO', 'Informe ao menos um CID-10 ou CIAP-2');
    if (a.tipoDaUnidade === 'UBS') return;
    const itens = procedimentosDe(a.registro.data);
    if (!itens.length) return;
    const pessoa = await db.patient.findUniqueOrThrow({ where: { id: a.atendimento.patientId }, select: { sex: true, birthDate: true, cns: true, cpf: true } });
    const criticados = await this.criticar(db, ctx, { atendimento: a.atendimento, pessoa, assinante: a.assinante, itens, cidPrincipal: cidPrincipalDe(a.registro.codes), registroId: a.registro.id });
    const bloqueados = criticados.filter((i) => i.critica.some((c) => c.bloqueia));
    if (bloqueados.length) throw erroAtendimento('PROCEDIMENTO_BLOQUEADO', undefined, { procedimentos: bloqueados.map((i) => ({ codigo: i.codigo, critica: i.critica.filter((c) => c.bloqueia) })) });
  }

  /**
   * Os efeitos da assinatura (o profissional) e da validação (o preceptor), na transação dela, com a sessão de quem
   * assina: fora da atenção básica, a consulta automática do SOAP pelo CBO da sessão e os procedimentos informados
   * (sem repetir a consulta), cada um com o instrumento pela SIGTAP e a competência do lançamento; no SOAP, o RAC da
   * RNDS pelo outbox, se ligado. Na atenção básica, a produção segue pelo e-SUS APS.
   */
  async efeitosDaAssinatura(tx: Db, ctx: RequestContext, a: { atendimento: AtendimentoDaCritica; tipoDaUnidade: string; registro: { id: string; kind: string; codes: string[]; data: unknown } }): Promise<void> {
    if (a.tipoDaUnidade !== 'UBS') {
      const cid = cidPrincipalDe(a.registro.codes);
      const consulta = a.registro.kind === 'SOAP' ? consultaAutomatica(ctx.cbo, a.atendimento.kind === 'URGENCIA') : null;
      const base = { encounterId: a.atendimento.id, patientId: a.atendimento.patientId, at: a.atendimento.startedAt, noteId: a.registro.id, origin: 'REGISTRO' as const };
      if (consulta) await recordProduction(tx, ctx, { ...base, procedureCode: consulta, instrument: 'BPA_I', cid, competencia: await this.competenciaDoLancamento(tx, ctx, a.atendimento, 'BPA_I') });
      const itens = procedimentosParaProducao(procedimentosDe(a.registro.data), consulta);
      const regras = await this.regras(
        tx,
        itens.map((i) => i.codigo),
      );
      for (const item of itens) {
        const instrumento = instrumentoDoProcedimento(regras.get(item.codigo)?.instruments ?? []);
        if (!instrumento) continue;
        await recordProduction(tx, ctx, {
          ...base,
          procedureCode: item.codigo,
          instrument: instrumento,
          cid: normalizarCid(item.cid) ?? cid,
          quantity: item.quantidade,
          competencia: await this.competenciaDoLancamento(tx, ctx, a.atendimento, instrumento),
        });
      }
    }
    if (a.registro.kind === 'SOAP' && ctx.tenant.settings.rndsEnabled) await this.outbox.enqueue(tx, 'RNDS_RAC', a.registro.id);
  }

  /** Depois do commit da assinatura ou da validação: a notificação compulsória (VIG-1a), sem bloquear se falhar. */
  async depoisDaAssinatura(ctx: RequestContext, registro: { id: string; encounterId: string; codes: string[]; signedAt: Date | null }) {
    return registro.codes.length ? this.vigilancia.aoAssinarRegistro(ctx, registro) : [];
  }
}

/**
 * O rascunho que o autor altera (os campos, os procedimentos, assinar, descartar): o acadêmico só no atendimento que
 * conduz; só o autor; o assinado não muda; o que está com o preceptor espera a devolução (409 REGISTRO_COM_PRECEPTOR).
 * O devolvido volta a ser editável mesmo com o atendimento encerrado (como o rascunho que a internação deixou ao lado).
 */
export function conferirRascunhoDoAutor(ctx: RequestContext, atendimento: { academicId: string | null }, registro: { authorId: string; status: string; submittedAt: Date | null; returnedAt: Date | null }): void {
  if (ctx.session.role === 'ACADEMICO' && atendimento.academicId !== ctx.session.userId) throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
  if (registro.authorId !== ctx.session.userId) throw forbidden('Somente o autor altera ou assina o registro');
  if (registro.status === 'ASSINADO') throw new DomainError('REGISTRO_ASSINADO', 'Registro já assinado: registre uma nova evolução');
  if (registro.submittedAt !== null && (registro.returnedAt === null || registro.submittedAt > registro.returnedAt)) throw erroAtendimento('REGISTRO_COM_PRECEPTOR');
}

/**
 * O data do registro que o clínico grava (POST /clinical/encounters/:id/notes e PATCH /clinical/notes/:id): os
 * procedimentos (data.procedimentos), quando vêm, conferidos como em PATCH /atendimento/notes/:id/procedimentos
 * (validarProcedimentos; 400 com os campos em data.procedimentos.N) e gravados como lá (o CID sem ponto).
 */
export function dataDoRegistro(data: Record<string, unknown>): Record<string, unknown> {
  if (!('procedimentos' in data)) return data;
  const lista = data.procedimentos;
  if (!Array.isArray(lista)) throw dadosInvalidos([{ campo: 'procedimentos', mensagem: 'Informe os procedimentos' }], 'data');
  const erros: ErroDeCampo[] = [];
  const itens = lista.map((p: unknown, i): ProcedimentoInformado => {
    const o = p !== null && typeof p === 'object' ? (p as Record<string, unknown>) : {};
    if (o.cid !== undefined && o.cid !== null && typeof o.cid !== 'string') erros.push({ campo: `procedimentos.${i}.cid`, mensagem: 'CID inválido (letra e 2 ou 3 números, como J18 ou J189)' });
    return {
      codigo: typeof o.codigo === 'string' ? o.codigo.trim() : '',
      quantidade: typeof o.quantidade === 'number' ? o.quantidade : Number.NaN,
      cid: typeof o.cid === 'string' ? o.cid.trim() || null : null,
    };
  });
  erros.push(...validarProcedimentos(itens));
  if (erros.length) throw dadosInvalidos(erros, 'data');
  return { ...data, procedimentos: itens.map((p) => ({ codigo: p.codigo, quantidade: p.quantidade, cid: normalizarCid(p.cid) })) };
}
