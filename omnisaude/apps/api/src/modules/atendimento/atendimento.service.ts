import { Injectable } from '@nestjs/common';
import type { TenantPrisma } from '@omnisaude/database';
import {
  acoesDoAtendimento,
  codigoDoCancelamento,
  dataValida,
  DIAS_DATA_PASSADA,
  diasEntre,
  instanteLocal,
  interpretarBusca,
  localDateString,
  papelClinico,
  profissaoDoCbo,
  recusaDoCancelamento,
  SITUACOES_ABERTAS,
  SITUACOES_AGENDAMENTO,
  SITUACOES_EXIBIDAS_ATENDIMENTO,
  SITUACOES_QUE_OCUPAM,
  situacaoAntesDaChegada,
  situacaoDoRegistro,
  somarDias,
  tipoDoAtendimentoDaAgenda,
  validarDataPassada,
  visivelAoAcademico,
  type AgendamentoParaDataPassada,
  type AtorDoAtendimento,
  type DesfechoAtendimento,
  type ItemAtendimento,
  type ListaAtendimentos,
  type PainelAtendimento,
  type RegistroResumo,
  type ResultadoCancelamentoAtendimento,
  type ResultadoChegadaTardia,
  type Role,
  type SituacaoAgendamento,
  type SituacaoExibidaAtendimento,
  type TipoAtendimento,
  type TipoRegistro,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { forbidden, notFound } from '../../core/errors';
import { AgendamentosService, situacaoNaoPermite } from '../agenda/agendamentos.service';
import { carregarUsuarios, foraDasSolicitacoes, unidadeRef } from '../agenda/apresentacao';
import { autorDaSessao, registrarEvento } from '../agenda/eventos';
import { VagasService } from '../agenda/vagas.service';
import { agendamentosDoAtendimento, atendimentoRef, atorDaSessao, carregarParaAcoes, pacienteDoAtendimento, procedimentosDe, prontuarios, registroDaRegra, usuarioDe } from './apresentacao';
import type { DataPassadaEntrada, FiltroAtendimentosEntrada } from './atendimento.schemas';
import { cidPrincipalDe, ProcedimentosService } from './procedimentos.service';
import { aberto, dadosInvalidos, erroAtendimento, operacaoSimultanea, travarAtendimento } from './travas';

type Db = TenantPrisma.TransactionClient;
type EntradaDaTrilha = { action: string; entityType: string; entityId?: string; payload: unknown };
type Encounter = Awaited<ReturnType<typeof travarAtendimento>>;
type Appointment = Awaited<ReturnType<AgendamentosService['travarAgendamento']>>;

const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
/** As transações do atendimento esperam as travas como as da agenda. */
export const OPCOES_TX = { timeout: 60_000, maxWait: 10_000 } as const;

/** O registro clínico como o painel e a fila do preceptor o leem (sem o texto). */
export const SELECT_REGISTRO = {
  id: true,
  encounterId: true,
  kind: true,
  status: true,
  authorId: true,
  role: true,
  cbo: true,
  academicId: true,
  createdAt: true,
  signedAt: true,
  submittedAt: true,
  returnedAt: true,
  returnedBy: true,
  returnComment: true,
  validatedBy: true,
  codes: true,
  data: true,
} satisfies TenantPrisma.ClinicalNoteSelect;
export type RegistroLido = TenantPrisma.ClinicalNoteGetPayload<{ select: typeof SELECT_REGISTRO }>;

/** O atendimento como a crítica dos procedimentos do painel o vê. */
export interface AtendimentoDoResumo {
  id: string;
  unitId: string;
  kind: string;
  startedAt: Date;
  patientId: string;
  responsibleId: string | null;
}

const SELECT_ITEM = {
  id: true,
  code: true,
  kind: true,
  status: true,
  startedAt: true,
  realizedAt: true,
  lateEntryReason: true,
  responsibleId: true,
  academicId: true,
  appointmentId: true,
  patient: { select: { id: true, name: true, socialName: true, cns: true, birthDate: true, sex: true, deceasedAt: true, legacyCode: true } },
  notes: { select: { kind: true, status: true, authorId: true, academicId: true, submittedAt: true, returnedAt: true, validatedBy: true } },
  triages: { orderBy: { classifiedAt: 'desc' }, take: 1, select: { riskColor: true } },
} satisfies TenantPrisma.EncounterSelect;

/** Por que o agendamento não serve ao registro com data passada (o rótulo curto da lista), ou null. */
function motivoInelegivel(a: { status: string }, o: { temAtendimento: boolean; remarcacaoAtiva: boolean; foraDaSolicitacao: boolean }): string | null {
  if (o.temAtendimento) return 'já tem atendimento';
  if (a.status === 'ATENDIDO') return 'a chegada já foi registrada';
  if (a.status !== 'AGENDADO' && a.status !== 'CONFIRMADO' && a.status !== 'FALTOU') return (SITUACOES_AGENDAMENTO[a.status as SituacaoAgendamento] ?? a.status).toLowerCase();
  if (o.remarcacaoAtiva) return 'remarcado depois da falta';
  if (a.status === 'FALTOU' && o.foraDaSolicitacao) return 'a regulação agenda de novo (a falta devolveu à solicitação)';
  return null;
}

/**
 * O atendimento (docs/ATENDIMENTO.md, seção 5.4): a lista e o painel, com a situação exibida (o realizado do banco), as
 * ações da sessão (acoesDoAtendimento) e a visão do acadêmico (visivelAoAcademico); cancelar e desfazer a chegada
 * (recusaDoCancelamento, com as travas pessoa → agendamento → atendimento); a chegada tardia (a da agenda); e o
 * registro com data passada.
 */
@Injectable()
export class AtendimentoService {
  constructor(
    private readonly audit: AuditService,
    private readonly agendamentos: AgendamentosService,
    private readonly vagas: VagasService,
    private readonly procedimentos: ProcedimentosService,
  ) {}

  private hoje(ctx: RequestContext): string {
    return this.vagas.hoje(ctx.tenant.timeZone, this.agendamentos.agora());
  }

  // ─── Lista ──────────────────────────────────────────────────────────────────

  /**
   * GET /atendimento/lista: os do dia (ou do período) da unidade da sessão; com `abertos`, os abertos até o fim do período,
   * também os de antes (abertoDesde); com `semInternacao` (o fechamento do dia), sem os que viraram internação. O
   * acadêmico vê só os dele e os aguardando da profissão dele, e busca só por nome ou código.
   */
  async lista(ctx: RequestContext, f: FiltroAtendimentosEntrada): Promise<ListaAtendimentos> {
    const fuso = ctx.tenant.timeZone;
    const agora = this.agendamentos.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const de = f.data ?? f.de ?? hoje;
    const ate = f.data ?? f.ate ?? de;
    const fim = instanteLocal(somarDias(ate, 1), '00:00', fuso);
    const academico = ctx.session.role === 'ACADEMICO';
    const and: TenantPrisma.EncounterWhereInput[] = [{ unitId: ctx.session.unitId }];
    and.push(f.abertos ? { status: { in: [...SITUACOES_ABERTAS] }, startedAt: { lt: fim } } : { startedAt: { gte: instanteLocal(de, '00:00', fuso), lt: fim } });
    if (f.semInternacao) and.push({ kind: { not: 'INTERNACAO' } });
    if (f.responsavelId) and.push({ responsibleId: f.responsavelId });
    if (f.academicoId) and.push({ academicId: f.academicoId });
    if (f.agendaId) and.push({ appointment: { scheduleId: f.agendaId } });
    if (f.pacienteId) and.push({ patientId: f.pacienteId });
    if (f.dataPassada) and.push({ lateEntryReason: { not: null } });
    const texto = f.texto?.trim();
    if (texto) and.push(ondeTexto(texto, academico));
    if (academico) and.push(await ondeVisivelAoAcademico(ctx));
    const semSituacao: TenantPrisma.EncounterWhereInput = { AND: and };
    const where: TenantPrisma.EncounterWhereInput = f.situacao?.length ? { AND: [...and, { OR: f.situacao.map(ondeExibida) }] } : semSituacao;
    const [total, grupos, realizados, comPreceptor, rows] = await Promise.all([
      ctx.db.encounter.count({ where }),
      ctx.db.encounter.groupBy({ by: ['status'], where: semSituacao, _count: { _all: true } }),
      ctx.db.encounter.count({ where: { AND: [...and, ondeExibida('REALIZADO')] } }),
      ctx.db.encounter.count({ where: { AND: [...and, ondeExibida('AGUARDANDO_PRECEPTOR')] } }),
      ctx.db.encounter.findMany({ where, orderBy: [{ startedAt: 'asc' }, { code: 'asc' }], skip: (f.pagina - 1) * f.porPagina, take: f.porPagina, select: SELECT_ITEM }),
    ]);
    const porSituacao = Object.fromEntries(Object.keys(SITUACOES_EXIBIDAS_ATENDIMENTO).map((s) => [s, 0])) as Record<SituacaoExibidaAtendimento, number>;
    for (const g of grupos) {
      if (g.status === 'ENCERRADO') porSituacao.ENCERRADO_SEM_REGISTRO = g._count._all - realizados - comPreceptor;
      else porSituacao[g.status as SituacaoExibidaAtendimento] = g._count._all;
    }
    porSituacao.REALIZADO = realizados;
    porSituacao.AGUARDANDO_PRECEPTOR = comPreceptor;
    const itens = await this.itens(ctx, rows, { agora, hoje, de, academico });
    return { itens, total, pagina: f.pagina, porPagina: f.porPagina, porSituacao };
  }

  private async itens(ctx: RequestContext, rows: TenantPrisma.EncounterGetPayload<{ select: typeof SELECT_ITEM }>[], o: { agora: Date; hoje: string; de: string; academico: boolean }): Promise<ItemAtendimento[]> {
    if (!rows.length) return [];
    const fuso = ctx.tenant.timeZone;
    const [numeros, agendamentos, usuarios, carregados, ator] = await Promise.all([
      o.academico
        ? new Map<string, string>()
        : prontuarios(
            ctx.db,
            rows.map((r) => r.patient.id),
            ctx.session.unitId,
          ),
      agendamentosDoAtendimento(
        ctx.db,
        rows.map((r) => r.appointmentId),
        fuso,
      ),
      carregarUsuarios(
        ctx.db,
        rows.flatMap((r) => [r.responsibleId, r.academicId]),
      ),
      carregarParaAcoes(
        ctx.db,
        rows.map((r) => r.id),
      ),
      atorDaSessao(ctx),
    ]);
    return rows.map((r) => {
      const dia = localDateString(r.startedAt, fuso);
      const carregado = carregados.get(r.id)!;
      return {
        ...atendimentoRef(r, r.notes.map(registroDaRegra)),
        paciente: pacienteDoAtendimento(r.patient, numeros.get(r.patient.id) ?? null, o.agora, o.academico),
        responsavel: usuarioDe(usuarios, r.responsibleId),
        academico: usuarioDe(usuarios, r.academicId),
        agendamento: r.appointmentId ? (agendamentos.get(r.appointmentId) ?? null) : null,
        classificacao: r.triages[0]?.riskColor ?? null,
        registradoDepois: r.lateEntryReason !== null,
        abertoDesde: aberto(r.status) && dia < o.de ? dia : null,
        acoes: acoesDoAtendimento(carregado.acoes, ator, o.hoje),
      };
    });
  }

  // ─── Painel ─────────────────────────────────────────────────────────────────

  /**
   * GET /atendimento/encounters/:id: o atendimento da unidade da sessão (404 fora dela), com as ações da sessão. O
   * acadêmico vê o que conduz e o aguardando da profissão dele (este sem os registros); fora disso, 403
   * ACADEMICO_FORA_DO_ATENDIMENTO. Audita prontuario.visualizar, como a leitura do atendimento (as ações que devolvem o
   * painel, já auditadas, não repetem). As trocas de preceptor vêm do histórico do atendimento (encounter_events
   * PRECEPTOR_TROCADO), com o motivo.
   */
  async painel(ctx: RequestContext, id: string, o: { auditar?: boolean } = {}): Promise<PainelAtendimento> {
    const db = ctx.db;
    const e = await db.encounter.findUnique({
      where: { id },
      include: {
        unit: { select: { id: true, cnes: true, name: true, external: true } },
        patient: { select: { id: true, name: true, socialName: true, cns: true, birthDate: true, sex: true, deceasedAt: true, legacyCode: true } },
        notes: { select: SELECT_REGISTRO, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        events: { where: { kind: 'PRECEPTOR_TROCADO' }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { at: true, userId: true, reason: true, data: true } },
      },
    });
    if (!e || e.unitId !== ctx.session.unitId) throw notFound('Atendimento');
    const trocas = e.events.map((ev) => ({ ...ev, preceptores: (ev.data ?? {}) as { anteriorId?: string | null; preceptorId?: string | null } }));
    const academico = ctx.session.role === 'ACADEMICO';
    const carregado = (await carregarParaAcoes(db, [id])).get(id)!;
    if (academico && !visivelAoAcademico({ situacao: carregado.acoes.situacao, academicoId: carregado.acoes.academicoId, cboDaAgenda: carregado.cboDaAgenda }, { usuarioId: ctx.session.userId, cbo: ctx.cbo })) {
      throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
    }
    const fuso = ctx.tenant.timeZone;
    const agora = this.agendamentos.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const conduz = !academico || e.academicId === ctx.session.userId;
    const [numeros, agendamentos, usuarios, anterior, encaminhamentosAtivos, ator, registros] = await Promise.all([
      academico ? new Map<string, string>() : prontuarios(db, [e.patientId], e.unitId),
      agendamentosDoAtendimento(db, [e.appointmentId], fuso),
      carregarUsuarios(db, [e.responsibleId, e.academicId, e.endedBy, e.createdBy, e.cancelledBy, ...trocas.flatMap((t) => [t.userId, t.preceptores.anteriorId, t.preceptores.preceptorId])]),
      e.formerAppointmentId ? db.appointment.findUnique({ where: { id: e.formerAppointmentId }, select: { id: true, code: true } }) : null,
      db.referral.count({ where: { encounterId: id, status: { not: 'CANCELADO' } } }),
      atorDaSessao(ctx),
      conduz ? this.registrosResumo(ctx, e, e.notes) : ([] as RegistroResumo[]),
    ]);
    if (o.auditar !== false) await this.audit.recordStandalone(ctx, { action: 'prontuario.visualizar', entityType: 'Encounter', entityId: id, payload: { patientId: e.patientId } });
    return {
      ...atendimentoRef(e, e.notes.map(registroDaRegra)),
      paciente: pacienteDoAtendimento(e.patient, numeros.get(e.patientId) ?? null, agora, academico),
      unidade: unidadeRef(e.unit),
      registradoEm: e.createdAt.toISOString(),
      encerradoEm: e.endedAt?.toISOString() ?? null,
      encerradoPor: usuarioDe(usuarios, e.endedBy),
      desfecho: (e.outcome as DesfechoAtendimento | null) ?? null,
      realizadoEm: e.realizedAt?.toISOString() ?? null,
      responsavel: usuarioDe(usuarios, e.responsibleId),
      academico: usuarioDe(usuarios, e.academicId),
      agendamento: e.appointmentId ? (agendamentos.get(e.appointmentId) ?? null) : null,
      chegadaDesfeitaDe: anterior ? { id: anterior.id, codigo: anterior.code } : null,
      dataPassada: e.lateEntryReason ? { motivo: e.lateEntryReason, registradoPor: usuarioDe(usuarios, e.createdBy) } : null,
      cancelamento: e.cancelledAt ? { em: e.cancelledAt.toISOString(), por: usuarioDe(usuarios, e.cancelledBy), motivo: e.cancelReason ?? '' } : null,
      trocasDePreceptor: trocas.map((t) => ({
        em: t.at.toISOString(),
        por: usuarioDe(usuarios, t.userId),
        de: usuarioDe(usuarios, t.preceptores.anteriorId),
        para: usuarioDe(usuarios, t.preceptores.preceptorId),
        motivo: t.reason ?? '',
      })),
      legado: e.legacySource && e.legacyCode ? { sistema: e.legacySource, codigo: e.legacyCode } : null,
      registros,
      acoes: acoesDoAtendimento(carregado.acoes, ator, hoje),
      encaminhamentosAtivos,
    };
  }

  /**
   * Os registros no painel e na fila do preceptor (sem o texto), com os procedimentos criticados como seriam lançados:
   * pelo preceptor, no registro do acadêmico ainda não validado; pelo autor, nos outros.
   */
  async registrosResumo(ctx: RequestContext, e: AtendimentoDoResumo, notas: readonly RegistroLido[]): Promise<RegistroResumo[]> {
    if (!notas.length) return [];
    const db = ctx.db;
    const comProcedimentos = notas.filter((n) => procedimentosDe(n.data).length > 0);
    const [usuarios, assinantes, pessoa] = await Promise.all([
      carregarUsuarios(
        db,
        notas.flatMap((n) => [n.authorId, n.academicId, n.returnedBy, n.validatedBy]),
      ),
      this.procedimentos.assinantesDosRegistros(db, e, comProcedimentos),
      comProcedimentos.length ? db.patient.findUnique({ where: { id: e.patientId }, select: { sex: true, birthDate: true, cns: true, cpf: true } }) : null,
    ]);
    const criticados = new Map<string, RegistroResumo['procedimentos']>();
    for (const n of comProcedimentos) {
      if (!pessoa) break;
      criticados.set(
        n.id,
        await this.procedimentos.criticar(db, ctx, { atendimento: e, pessoa, assinante: assinantes.get(n.id)!, itens: procedimentosDe(n.data), cidPrincipal: cidPrincipalDe(n.codes), registroId: n.id }),
      );
    }
    return notas.map((n) => ({
      id: n.id,
      tipo: n.kind as TipoRegistro,
      situacao: situacaoDoRegistro({ status: n.status as 'RASCUNHO' | 'ASSINADO', enviadoEm: n.submittedAt, devolvidoEm: n.returnedAt, validadoPor: n.validatedBy }),
      autor: usuarioDe(usuarios, n.authorId)!,
      papel: n.role as Role,
      cbo: n.cbo,
      academico: usuarioDe(usuarios, n.academicId),
      criadoEm: n.createdAt.toISOString(),
      assinadoEm: n.signedAt?.toISOString() ?? null,
      enviadoEm: n.submittedAt?.toISOString() ?? null,
      devolvidoEm: n.returnedAt?.toISOString() ?? null,
      devolvidoPor: usuarioDe(usuarios, n.returnedBy),
      comentarioDevolucao: n.returnComment,
      validadoPor: usuarioDe(usuarios, n.validatedBy),
      procedimentos: criticados.get(n.id) ?? [],
    }));
  }

  /** Um registro resumido (a resposta do envio, da devolução e da validação). */
  async registroResumo(ctx: RequestContext, registroId: string): Promise<RegistroResumo> {
    const n = await ctx.db.clinicalNote.findUniqueOrThrow({ where: { id: registroId }, select: SELECT_REGISTRO });
    const e = await ctx.db.encounter.findUniqueOrThrow({ where: { id: n.encounterId }, select: { id: true, unitId: true, kind: true, startedAt: true, patientId: true, responsibleId: true } });
    const [r] = await this.registrosResumo(ctx, e, [n]);
    return r!;
  }

  // ─── Cancelar e desfazer a chegada ──────────────────────────────────────────

  /**
   * POST /atendimento/encounters/:id/cancelar: o atendimento aberto por engano. Trava a pessoa, o agendamento da chegada e
   * o atendimento, nessa ordem, e relê; recusaDoCancelamento (422 CANCELAMENTO_<RECUSA>); o profissional só cancela o
   * que abriu ou de que é o responsável (403). Descarta os rascunhos de quem cancela, cancela os pedidos de exame só
   * solicitados e, com agendamento, desfaz a chegada (o agendamento volta à situação de antes, com a vaga).
   */
  async cancelar(ctx: RequestContext, id: string, motivo: string): Promise<ResultadoCancelamentoAtendimento> {
    const lido = await ctx.db.encounter.findUnique({ where: { id }, select: { unitId: true, patientId: true, appointmentId: true } });
    if (!lido || lido.unitId !== ctx.session.unitId) throw notFound('Atendimento');
    const ator = await atorDaSessao(ctx);
    const r = await ctx.db.$transaction(async (tx) => {
      await this.vagas.travarPessoaDoAtendimento(tx, lido.patientId, null);
      const a = lido.appointmentId ? await this.agendamentos.travarAgendamento(tx, lido.appointmentId, {}) : null;
      const e = await travarAtendimento(tx, id, ctx.session.unitId);
      if (e.patientId !== lido.patientId || e.appointmentId !== lido.appointmentId) throw operacaoSimultanea();
      return this.desfazer(tx, ctx, ator, { e, a, motivo, manter: false });
    }, OPCOES_TX);
    return this.resultado(ctx, r);
  }

  /**
   * POST /atendimento/agendamentos/:id/desfazer-chegada: a mesma conta, a partir do agendamento. Quando a chegada ligou um
   * atendimento avulso que já existia (o evento CHEGADA com `ligado`), só a ligação se desfaz e o atendimento continua
   * aberto, como antes (atendimentoMantido); senão o atendimento é cancelado.
   */
  async desfazerChegada(ctx: RequestContext, agendamentoId: string, motivo: string): Promise<ResultadoCancelamentoAtendimento> {
    const lido = await ctx.db.appointment.findUnique({ where: { id: agendamentoId }, select: { unitId: true, patientId: true } });
    if (!lido || lido.unitId !== ctx.session.unitId) throw notFound('Agendamento');
    const ator = await atorDaSessao(ctx);
    const r = await ctx.db.$transaction(async (tx) => {
      await this.vagas.travarPessoaDoAtendimento(tx, lido.patientId, null);
      const a = await this.agendamentos.travarAgendamento(tx, agendamentoId, { unidadeId: ctx.session.unitId });
      if (a.patientId !== lido.patientId) throw operacaoSimultanea();
      const ligado = await tx.encounter.findUnique({ where: { appointmentId: agendamentoId }, select: { id: true } });
      if (!ligado || a.status !== 'ATENDIDO') throw situacaoNaoPermite(a);
      const e = await travarAtendimento(tx, ligado.id, ctx.session.unitId);
      if (e.appointmentId !== agendamentoId) throw operacaoSimultanea();
      const chegada = await tx.appointmentEvent.findFirst({ where: { appointmentId: agendamentoId, kind: 'CHEGADA' }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { data: true } });
      const dados = (chegada?.data ?? {}) as { ligado?: unknown; atendimentoId?: unknown };
      return this.desfazer(tx, ctx, ator, { e, a, motivo, manter: dados.ligado === true && dados.atendimentoId === e.id });
    }, OPCOES_TX);
    return this.resultado(ctx, r);
  }

  /** O cancelamento e a chegada desfeita, na transação que já travou a pessoa, o agendamento e o atendimento. */
  private async desfazer(tx: Db, ctx: RequestContext, ator: AtorDoAtendimento, o: { e: Encounter; a: Appointment | null; motivo: string; manter: boolean }) {
    const { e, a } = o;
    const motivo = o.motivo.trim();
    const carregado = (await carregarParaAcoes(tx, [e.id])).get(e.id)!;
    if (papelClinico(ator.papel) && e.createdBy !== ator.usuarioId && e.responsibleId !== ator.usuarioId) throw forbidden('O profissional só cancela o atendimento que abriu ou de que é o responsável');
    const recusa = recusaDoCancelamento(carregado.acoes, this.vagas.hoje(ctx.tenant.timeZone, this.agendamentos.agora()), ator.usuarioId);
    if (recusa) throw erroAtendimento(codigoDoCancelamento(recusa));
    let rascunhosDescartados = 0;
    let examesCancelados = 0;
    if (o.manter) {
      await tx.encounter.update({ where: { id: e.id }, data: { appointmentId: null } });
    } else {
      rascunhosDescartados = (await tx.clinicalNote.deleteMany({ where: { encounterId: e.id, authorId: ator.usuarioId, status: 'RASCUNHO', submittedAt: null } })).count;
      examesCancelados = (await tx.examRequest.updateMany({ where: { encounterId: e.id, status: 'SOLICITADO' }, data: { status: 'CANCELADO' } })).count;
      await tx.encounter.update({
        where: { id: e.id },
        data: { status: 'CANCELADO', cancelledAt: new Date(), cancelledBy: ator.usuarioId, cancelReason: motivo, ...(a ? { appointmentId: null, formerAppointmentId: a.id } : {}) },
      });
    }
    const volta = a && a.status === 'ATENDIDO' ? await this.agendamentos.anularChegadaNaTransacao(tx, ctx, a, { motivo, atendimentoId: e.id, atendimentoMantido: o.manter }) : null;
    const entradas: EntradaDaTrilha[] = [];
    if (!o.manter) entradas.push({ action: 'atendimento.cancelar', entityType: 'Encounter', entityId: e.id, payload: { agendamentoId: a?.id ?? null, rascunhosDescartados, examesCancelados } });
    if (a) entradas.push({ action: 'agenda.chegada_desfeita', entityType: 'Appointment', entityId: a.id, payload: { atendimentoId: e.id, situacao: volta, atendimentoMantido: o.manter } });
    await this.audit.recordMany(ctx, tx, entradas);
    return { atendimentoId: e.id, agendamento: a, atendimentoMantido: o.manter, rascunhosDescartados, examesCancelados };
  }

  private async resultado(
    ctx: RequestContext,
    r: { atendimentoId: string; agendamento: Appointment | null; atendimentoMantido: boolean; rascunhosDescartados: number; examesCancelados: number },
  ): Promise<ResultadoCancelamentoAtendimento> {
    const a = r.agendamento;
    if (a) await this.agendamentos.depois(ctx, { avisar: [{ unidadeId: a.unitId, agendaId: a.scheduleId, data: dataTexto(a.date) }] });
    const e = await ctx.db.encounter.findUniqueOrThrow({
      where: { id: r.atendimentoId },
      select: {
        id: true,
        code: true,
        kind: true,
        status: true,
        startedAt: true,
        realizedAt: true,
        notes: { select: { kind: true, status: true, authorId: true, academicId: true, submittedAt: true, returnedAt: true, validatedBy: true } },
      },
    });
    return {
      atendimento: atendimentoRef(e, e.notes.map(registroDaRegra)),
      agendamento: a ? ((await this.agendamentos.detalhes(ctx, [a.id]))[0] ?? null) : null,
      atendimentoMantido: r.atendimentoMantido,
      rascunhosDescartados: r.rascunhosDescartados,
      examesCancelados: r.examesCancelados,
    };
  }

  // ─── Chegada tardia ─────────────────────────────────────────────────────────

  /** POST /atendimento/agendamentos/:id/chegada-tardia: a falta de hoje se desfaz e a chegada abre o atendimento (a da agenda). */
  async chegadaTardia(ctx: RequestContext, id: string, motivo: string): Promise<ResultadoChegadaTardia> {
    const r = await this.agendamentos.chegadaTardia(ctx, id, motivo);
    return { agendamento: await this.agendamentos.detalhe(ctx, id), atendimentoId: r.atendimentoId, jaRegistrada: r.jaRegistrada };
  }

  // ─── Registro com data passada ──────────────────────────────────────────────

  /** GET /atendimento/data-passada/agendamentos: os agendamentos da pessoa naquele dia, na unidade, com o que serve. */
  async agendamentosParaDataPassada(ctx: RequestContext, f: { pacienteId: string; data: string }): Promise<AgendamentoParaDataPassada[]> {
    const rows = await ctx.db.appointment.findMany({
      where: { patientId: f.pacienteId, unitId: ctx.session.unitId, date: dataDb(f.data) },
      orderBy: [{ startsAt: 'asc' }, { code: 'asc' }],
      select: { id: true, status: true },
    });
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [refs, comAtendimento, remarcados, fora] = await Promise.all([
      agendamentosDoAtendimento(ctx.db, ids, ctx.tenant.timeZone),
      ctx.db.encounter.findMany({ where: { appointmentId: { in: ids } }, select: { appointmentId: true } }),
      ctx.db.appointment.findMany({ where: { rescheduledFromId: { in: ids }, status: { in: [...SITUACOES_QUE_OCUPAM] } }, select: { rescheduledFromId: true } }),
      foraDasSolicitacoes(ctx.db, ids),
    ]);
    const atendidos = new Set(comAtendimento.map((x) => x.appointmentId));
    const remarcadosDe = new Set(remarcados.map((x) => x.rescheduledFromId));
    return rows.map((r) => {
      const motivo = motivoInelegivel(r, { temAtendimento: atendidos.has(r.id), remarcacaoAtiva: remarcadosDe.has(r.id), foraDaSolicitacao: fora.has(r.id) });
      return { ...refs.get(r.id)!, elegivel: motivo === null, motivo };
    });
  }

  /**
   * POST /atendimento/data-passada: abre o atendimento de um dia que passou (até DIAS_DATA_PASSADA dias), em nome de quem
   * registra, já em atendimento, com o motivo (late_entry_reason) e o início no dia e na hora informados (com agendamento,
   * a hora dele). O agendamento daquele dia (agendado, confirmado ou faltou) fica atendido, com a chegada no início do
   * atendimento; a falta se desfaz (FALTA_DESFEITA com o motivo). Trava a pessoa e o agendamento como a chegada.
   */
  async registrarDataPassada(ctx: RequestContext, e: DataPassadaEntrada): Promise<PainelAtendimento> {
    const fuso = ctx.tenant.timeZone;
    const hoje = this.hoje(ctx);
    if (dataValida(e.data) && e.data < hoje && diasEntre(e.data, hoje) > DIAS_DATA_PASSADA) throw erroAtendimento('PRAZO_DATA_PASSADA');
    const erros = validarDataPassada(e, hoje);
    if (erros.length) throw dadosInvalidos(erros);
    const motivo = e.motivo.trim();
    const eu = ctx.session.userId;
    const r = await ctx.db.$transaction(async (tx) => {
      await this.vagas.travarPessoaDoAtendimento(tx, e.pacienteId, e.data);
      const a = e.agendamentoId ? await this.agendamentos.travarAgendamento(tx, e.agendamentoId, { unidadeId: ctx.session.unitId }) : null;
      if (a) {
        const inelegivel =
          a.patientId !== e.pacienteId || dataTexto(a.date) !== e.data
            ? 'é de outra pessoa ou de outro dia'
            : motivoInelegivel(a, {
                temAtendimento: (await tx.encounter.count({ where: { appointmentId: a.id } })) > 0,
                remarcacaoAtiva: await this.agendamentos.remarcacaoAtiva(tx, a.id),
                foraDaSolicitacao: a.status === 'FALTOU' && (await this.agendamentos.foraDaSolicitacao(tx, a)),
              });
        if (inelegivel) throw erroAtendimento('AGENDAMENTO_INELEGIVEL', `Este agendamento não serve ao registro: ${inelegivel}`);
      }
      const inicio = a ? a.startsAt : instanteLocal(e.data, e.horario!, fuso);
      const cboDoTipo = a ? (await tx.schedule.findUniqueOrThrow({ where: { id: a.scheduleId }, select: { cbo: true } })).cbo : ctx.cbo;
      const tipo: TipoAtendimento = e.tipo ?? tipoDoAtendimentoDaAgenda(cboDoTipo);
      const criado = await tx.encounter.create({
        data: {
          unitId: ctx.session.unitId,
          patientId: e.pacienteId,
          kind: tipo,
          status: 'EM_ATENDIMENTO',
          appointmentId: a?.id ?? null,
          responsibleId: eu,
          startedAt: inicio,
          createdBy: eu,
          lateEntryReason: motivo,
        },
        select: { id: true },
      });
      if (a) {
        const autor = autorDaSessao(ctx.session);
        if (a.status === 'FALTOU') {
          await registrarEvento(tx, autor, { agendamentoId: a.id, tipo: 'FALTA_DESFEITA', canal: 'RECEPCAO', motivo, dados: { situacaoAnterior: situacaoAntesDaChegada(a.confirmedAt), dataPassada: true } });
        }
        await tx.appointment.update({ where: { id: a.id }, data: { status: 'ATENDIDO', arrivedAt: inicio, arrivedBy: eu, noShowAt: null, noShowBy: null } });
        await registrarEvento(tx, autor, { agendamentoId: a.id, tipo: 'CHEGADA', canal: 'RECEPCAO', dados: { atendimentoId: criado.id, dataPassada: true } });
      }
      const entradas: EntradaDaTrilha[] = [
        {
          action: 'atendimento.data_passada',
          entityType: 'Encounter',
          entityId: criado.id,
          payload: { pacienteId: e.pacienteId, data: e.data, inicio: inicio.toISOString(), tipo, agendamentoId: a?.id ?? null },
        },
      ];
      if (a?.status === 'FALTOU') entradas.push({ action: 'agenda.falta_desfeita', entityType: 'Appointment', entityId: a.id, payload: { situacao: 'ATENDIDO', dataPassada: true, atendimentoId: criado.id } });
      await this.audit.recordMany(ctx, tx, entradas);
      return { id: criado.id, a };
    }, OPCOES_TX);
    if (r.a) await this.agendamentos.depois(ctx, { avisar: [{ unidadeId: r.a.unitId, agendaId: r.a.scheduleId, data: e.data }] });
    return this.painel(ctx, r.id, { auditar: false });
  }
}

// ─── Filtros da lista ─────────────────────────────────────────────────────────

/** A situação exibida como filtro: o encerrado se separa pelo realized_at e pelo registro com o preceptor. */
function ondeExibida(s: SituacaoExibidaAtendimento): TenantPrisma.EncounterWhereInput {
  const comPreceptor: TenantPrisma.ClinicalNoteWhereInput = { status: 'RASCUNHO', submittedAt: { not: null } };
  switch (s) {
    case 'REALIZADO':
      return { status: 'ENCERRADO', realizedAt: { not: null } };
    case 'AGUARDANDO_PRECEPTOR':
      return { status: 'ENCERRADO', realizedAt: null, notes: { some: comPreceptor } };
    case 'ENCERRADO_SEM_REGISTRO':
      return { status: 'ENCERRADO', realizedAt: null, notes: { none: comPreceptor } };
    default:
      return { status: s };
  }
}

/**
 * O que o acadêmico vê: o que ele conduz e os aguardando (ABERTO, TRIADO) sem acadêmico, sem agenda ou com a agenda da
 * profissão dele (visivelAoAcademico, pela família do CBO das agendas).
 */
async function ondeVisivelAoAcademico(ctx: RequestContext): Promise<TenantPrisma.EncounterWhereInput> {
  const meus: TenantPrisma.EncounterWhereInput = { academicId: ctx.session.userId };
  const profissao = profissaoDoCbo(ctx.cbo);
  if (!profissao) return meus;
  const cbos = (await ctx.db.schedule.findMany({ distinct: ['cbo'], select: { cbo: true } })).map((s) => s.cbo).filter((c) => profissaoDoCbo(c) === profissao);
  return { OR: [meus, { academicId: null, status: { in: ['ABERTO', 'TRIADO'] }, OR: [{ appointmentId: null }, { appointment: { schedule: { cbo: { in: cbos } } } }] }] };
}

/**
 * O texto da lista: o código do atendimento (só dígitos) ou a pessoa pelo nome (cada palavra, no civil ou no social), CPF
 * ou CNS completos, data de nascimento ou código do sistema anterior (interpretarBusca, a busca da ficha). O acadêmico
 * acha só por nome ou código.
 */
function ondeTexto(texto: string, academico: boolean): TenantPrisma.EncounterWhereInput {
  const ou: TenantPrisma.EncounterWhereInput[] = [];
  if (/^\d{1,9}$/.test(texto)) ou.push({ code: Number(texto) });
  const pessoa = ondeBuscaPessoa(texto, academico);
  if (pessoa) ou.push({ patient: pessoa });
  return ou.length ? { OR: ou } : { id: { in: [] } };
}

const ondeNome = (chave: string): TenantPrisma.PatientWhereInput => {
  const todas = chave.split(' ');
  const palavras = todas.length > 1 ? todas.filter((w) => w.length > 1) : todas;
  return { OR: [{ AND: palavras.map((w) => ({ nameKey: { contains: w } })) }, { AND: palavras.map((w) => ({ socialNameKey: { contains: w } })) }] };
};

function ondeBuscaPessoa(q: string, academico: boolean): TenantPrisma.PatientWhereInput | null {
  const b = interpretarBusca(q);
  if (academico) return b.tipo === 'NOME' ? ondeNome(b.chave) : null;
  switch (b.tipo) {
    case 'VAZIA':
      return null;
    case 'NASCIMENTO':
      return { birthDate: dataDb(b.nascimento) };
    case 'DOCUMENTO': {
      const or: TenantPrisma.PatientWhereInput[] = [{ legacyCode: { equals: b.texto, mode: 'insensitive' } }];
      if (b.digitos !== b.texto) or.push({ legacyCode: b.digitos });
      if (b.digitos.length === 11) or.push({ cpf: b.digitos });
      if (b.digitos.length === 15) or.push({ cns: b.digitos });
      return { OR: or };
    }
    case 'CODIGO':
      return { legacyCode: { equals: b.texto, mode: 'insensitive' } };
    case 'NOME': {
      const nome: TenantPrisma.PatientWhereInput = { OR: [ondeNome(b.chave), { legacyCode: { equals: b.texto, mode: 'insensitive' } }] };
      return b.nascimento ? { AND: [nome, { birthDate: dataDb(b.nascimento) }] } : nome;
    }
  }
}
