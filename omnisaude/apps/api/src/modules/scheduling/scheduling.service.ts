import { HttpStatus, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  conferirMarcacao,
  dentroDoHorizonte,
  ERROS_AGENDA,
  fromZonedParts,
  localDateString,
  ocuparVagas,
  usoDosTurnos,
  vagasDoTurno,
  versaoVigente,
  zonedParts,
  type CanalAgendamento,
  type CodigoErroAgenda,
  type TurnoDaGrade,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { DomainError, notFound } from '../../core/errors';
import { RealtimeService } from '../../core/realtime.service';
import { OPCOES_TX } from '../agenda/agendas.service';
import { esbarrouNaVaga, VagasService, type AgendaCarregada, type Db } from '../agenda/vagas.service';
import { MessagingService, type AppointmentReply, type SystemContext } from '../integrations/messaging.service';

export interface Slot {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: 'LIVRE' | 'OCUPADO' | 'BLOQUEADO' | 'PASSADO';
  ruleId: string;
  /** Na ordem de chegada, o número da ficha (a posição de 1 minuto não é a hora de chegar: horarioParaPaciente). */
  ficha: number | null;
  appointmentId?: string;
}

type Sys = SystemContext & Partial<Pick<RequestContext, 'session'>>;

/** Quem marca pela rota antiga: o canal e a unidade solicitante (padrão: a recepção e a unidade da sessão, ou a da agenda). */
export interface OrigemDaMarcacao {
  canal?: CanalAgendamento;
  solicitanteId?: string | null;
}

const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);
const erroAgenda = (codigo: CodigoErroAgenda, mensagem?: string) => {
  const e = ERROS_AGENDA[codigo];
  return new DomainError(codigo, mensagem ?? e.mensagem, e.status);
};

/** Identificador curto e estável de um horário (aceito nos botões do WhatsApp). */
const slotId = (d: Date) => Math.floor(d.getTime() / 60_000).toString(36);
const slotFromId = (id: string) => new Date(parseInt(id, 36) * 60_000);

@Injectable()
export class SchedulingService implements OnModuleInit {
  constructor(
    private readonly audit: AuditService,
    private readonly messaging: MessagingService,
    private readonly realtime: RealtimeService,
    private readonly vagas: VagasService,
  ) {}

  onModuleInit() {
    this.messaging.onAppointmentReply((sys, reply) => this.handleWhatsAppReply(sys, reply));
  }

  /**
   * As agendas ativas da unidade no formato antigo (até a etapa AGENDAMENTOS tirar o módulo): `slotMinutes` é a duração
   * do primeiro turno de hora marcada da versão em vigor (ou da próxima; nulo só com fichas) e `rules` são os turnos dela,
   * com as cotas de primeira consulta e retorno (a cota nula vira as vagas do turno; o tipo que o turno não aceita, 0).
   */
  async listSchedules(ctx: RequestContext, unitId?: string) {
    const fuso = ctx.tenant.timeZone;
    const hoje = this.vagas.hoje(fuso);
    const agendas = await this.vagas.carregarAgendas(ctx.db, { unitId: unitId ?? ctx.session.unitId, active: true }, fuso);
    return agendas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map((a) => this.agendaAntiga(a, hoje));
  }

  private agendaAntiga(a: AgendaCarregada, hoje: string) {
    const v =
      versaoVigente(a.versoes, hoje) ??
      a.versoes.filter((x) => !x.descartada && x.vigenciaDe > hoje).sort((x, y) => x.vigenciaDe.localeCompare(y.vigenciaDe))[0] ??
      null;
    const turnos = [...(v?.turnos ?? [])].sort((x, y) => x.diaSemana - y.diaSemana || x.inicio.localeCompare(y.inicio));
    return {
      id: a.id,
      code: a.codigo,
      unitId: a.unidadeId,
      professionalId: a.profissionalId,
      name: a.nome,
      cbo: a.cbo,
      active: a.ativa,
      createdAt: a.criadaEm,
      slotMinutes: turnos.find((t) => t.modo === 'HORA_MARCADA')?.duracaoMin ?? null,
      rules: turnos.map((t) => ({
        id: t.id,
        scheduleId: a.id,
        versionId: v!.id,
        weekday: t.diaSemana,
        startTime: t.inicio,
        endTime: t.fim,
        slotMinutes: t.duracaoMin,
        tickets: t.fichas,
        firstVisitQuota: cotaAntiga(t, 'PRIMEIRA_CONSULTA'),
        returnQuota: cotaAntiga(t, 'RETORNO'),
      })),
    };
  }

  /**
   * Um horário por vaga do dia (gerarDia, com feriados, ausências e bloqueios), LIVRE se há posição livre; na ordem de
   * chegada, a ficha é o horário dela. As cotas de primeira consulta e retorno de cada turno, com o uso.
   */
  async slots(sys: Sys, scheduleId: string, date: string, now = new Date()) {
    const fuso = sys.tenant.timeZone;
    const agenda = await this.vagas.carregarAgenda(sys.db, scheduleId, fuso);
    const dia = await this.vagas.diaGerado(sys.db, agenda, date, fuso);
    const ags = await this.vagas.agendamentosDoDia(sys.db, scheduleId, date);
    const { vagas } = ocuparVagas(dia, ags, now);
    const slots: Slot[] = vagas.map((v) => ({
      id: slotId(v.inicio),
      startsAt: v.inicio,
      endsAt: v.fim,
      ruleId: v.turnoId ?? '',
      // Como antes: o horário com marcação aparece ocupado, mesmo fechado ou passado.
      status: v.situacao === 'LIVRE' ? 'LIVRE' : v.agendamentos.length ? 'OCUPADO' : v.situacao === 'FECHADA' ? 'BLOQUEADO' : v.situacao === 'PASSADA' ? 'PASSADO' : 'OCUPADO',
      ficha: v.ficha,
      ...(v.agendamentos[0] ? { appointmentId: v.agendamentos[0] } : {}),
    }));
    const quotas = usoDosTurnos(dia, ags, fuso).map((u) => {
      const t = dia.versao!.turnos[u.turno]!;
      const uso = (tipo: string) => {
        const p = u.porTipo.find((x) => x.tipo === tipo);
        return { quota: cotaAntiga(t, tipo), used: p?.usadas ?? 0 };
      };
      return { ruleId: u.turnoId ?? '', window: `${t.inicio}-${t.fim}`, firstVisit: uso('PRIMEIRA_CONSULTA'), return: uso('RETORNO') };
    });
    const slotMinutes = dia.versao?.turnos.find((t) => t.modo === 'HORA_MARCADA')?.duracaoMin ?? null;
    return { scheduleId, date, slotMinutes, slots, quotas };
  }

  /**
   * Marcação pela rota antiga, pela regulação, pelo assistente e pela remarcação: trava a pessoa (relê o óbito e a
   * unificação), garante e trava a linha do dia e confere com `conferirMarcacao` (na ordem de chegada, leva a menor ficha
   * livre do turno). Grava a data, a posição, a ficha, o canal, a solicitante, o autor (nulo no WhatsApp e no
   * aplicativo) e o evento MARCADO; agenda a confirmação pelo WhatsApp depois de gravar.
   */
  async book(
    sys: Sys,
    input: { scheduleId: string; patientId: string; startsAt: string | Date; kind: string; notes?: string; rescheduledFromId?: string } & OrigemDaMarcacao,
    createdBy: string | null,
    now = new Date(),
  ) {
    const appt = await this.emTransacao(sys, (tx) => this.marcar(tx, sys, input, createdBy, now));
    await this.messaging.scheduleAppointmentConfirmation(sys, appt.id, now);
    return appt;
  }

  private async emTransacao<T>(sys: Sys, fn: (tx: Db) => Promise<T>): Promise<T> {
    try {
      return await sys.db.$transaction(fn, OPCOES_TX);
    } catch (err) {
      if (esbarrouNaVaga(err)) throw erroAgenda('VAGA_OCUPADA');
      throw err;
    }
  }

  private async marcar(
    tx: Db,
    sys: Sys,
    input: { scheduleId: string; patientId: string; startsAt: string | Date; kind: string; notes?: string; rescheduledFromId?: string } & OrigemDaMarcacao,
    createdBy: string | null,
    now: Date,
  ) {
    const fuso = sys.tenant.timeZone;
    const inicio = new Date(input.startsAt);
    if (Number.isNaN(inicio.getTime())) throw new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path: 'startsAt', message: 'Horário inválido' }]);
    const data = localDateString(inicio, fuso);
    const canal = input.canal ?? 'RECEPCAO';
    await this.vagas.travarPessoa(tx, input.patientId);
    const agenda = await this.vagas.carregarAgenda(tx, input.scheduleId, fuso);
    if (!agenda.ativa) throw erroAgenda('AGENDA_ENCERRADA');
    const hoje = this.vagas.hoje(fuso, now);
    if (data < hoje) throw erroAgenda('DIA_PASSADO');
    if (!dentroDoHorizonte(data, hoje, agenda.horizonteDias)) throw erroAgenda('FORA_DO_HORIZONTE');
    const tipo = await tx.slotType.findUnique({ where: { code: input.kind }, select: { active: true } });
    if (!tipo) throw new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path: 'kind', message: 'Tipo de vaga inexistente' }]);
    if (!tipo.active) throw erroAgenda('TIPO_VAGA_INATIVO');
    const solicitanteId = input.solicitanteId ?? sys.session?.unitId ?? agenda.unidadeId;
    const solicitante = await tx.unit.findUnique({ where: { id: solicitanteId }, select: { active: true } });
    if (!solicitante?.active) throw new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path: 'solicitanteId', message: 'Unidade solicitante inativa ou inexistente' }]);

    await this.vagas.garantirDia(tx, agenda, data, fuso);
    const linha = await this.vagas.travarDia(tx, agenda.id, data);
    const dia = await this.vagas.diaGerado(tx, agenda, data, fuso);
    const ags = await this.vagas.agendamentosDoDia(tx, agenda.id, data);
    const r = conferirMarcacao({ dia, agendamentos: ags, inicio, tipo: input.kind, solicitanteId, pacienteId: input.patientId, agora: now, fuso, ignorar: input.rescheduledFromId ?? null });
    if (!r.ok) throw erroAgenda(r.recusa, r.mensagem);
    const appt = await tx.appointment.create({
      data: {
        scheduleId: agenda.id,
        unitId: agenda.unidadeId,
        requestingUnitId: solicitanteId,
        patientId: input.patientId,
        professionalId: agenda.profissionalId,
        date: dataDb(data),
        startsAt: r.vaga.inicio,
        endsAt: r.vaga.fim,
        seat: r.posicao,
        ticket: r.ficha,
        kind: input.kind,
        channel: canal,
        notes: input.notes,
        createdBy,
        rescheduledFromId: input.rescheduledFromId ?? null,
      },
    });
    await tx.appointmentEvent.create({
      data: {
        appointmentId: appt.id,
        kind: 'MARCADO',
        userId: createdBy && sys.session ? sys.session.userId : null,
        role: createdBy && sys.session ? sys.session.role : null,
        unitId: createdBy && sys.session ? sys.session.unitId : null,
        channel: canal,
        data: { inicio: r.vaga.inicio.toISOString(), posicao: r.posicao, ficha: r.ficha, solicitanteId, listaEsperaId: null, remarcacaoDe: input.rescheduledFromId ?? null },
      },
    });
    if (linha) await this.vagas.atualizarTotaisDoDia(tx, linha, dia, now);
    return appt;
  }

  list(ctx: RequestContext, q: { date?: string; scheduleId?: string; status?: string; patientId?: string }) {
    const where: Record<string, unknown> = { unitId: ctx.session.unitId };
    if (q.scheduleId) where.scheduleId = q.scheduleId;
    if (q.status) where.status = q.status;
    if (q.patientId) where.patientId = q.patientId;
    if (q.date) {
      const [y, m, d] = q.date.split('-').map(Number) as [number, number, number];
      const start = fromZonedParts({ year: y, month: m, day: d, hour: 0, minute: 0, second: 0 }, ctx.tenant.timeZone);
      where.startsAt = { gte: start, lt: new Date(start.getTime() + 86_400_000) };
    }
    return ctx.db.appointment.findMany({
      where,
      orderBy: { startsAt: 'asc' },
      include: { patient: { select: { id: true, name: true, socialName: true, cns: true, phone: true, birthDate: true } }, schedule: { select: { name: true } } },
    });
  }

  /** A pessoa com óbito registrado não recebe agendamento (marcação, remarcação, WhatsApp, regulação) nem entra na lista de espera. */
  private async semObito(sys: Pick<SystemContext, 'db'>, patientId: string) {
    const p = await sys.db.patient.findUnique({ where: { id: patientId }, select: { deceasedAt: true } });
    if (!p) throw notFound('Paciente');
    if (p.deceasedAt) {
      const data = p.deceasedAt.toISOString().slice(0, 10).split('-').reverse().join('/');
      throw new DomainError('PACIENTE_FALECIDO', `Óbito registrado em ${data}: a pessoa não recebe agendamento`);
    }
  }

  private async appointment(sys: SystemContext, id: string) {
    const a = await sys.db.appointment.findUnique({ where: { id } });
    if (!a) throw notFound('Agendamento');
    return a;
  }

  async confirm(sys: SystemContext, id: string, channel: string) {
    const a = await this.appointment(sys, id);
    if (a.status !== 'AGENDADO' && a.status !== 'CONFIRMADO') throw new DomainError('STATUS_INVALIDO', `Agendamento ${a.status.toLowerCase()}`);
    return sys.db.appointment.update({ where: { id }, data: { status: 'CONFIRMADO', confirmedAt: new Date(), confirmationChannel: channel } });
  }

  /** Cancela, libera a vaga e oferece à lista de espera da mesma especialidade (CBO) na unidade. */
  async cancel(sys: SystemContext, id: string, reason: string) {
    const a = await this.appointment(sys, id);
    if (a.status !== 'AGENDADO' && a.status !== 'CONFIRMADO') throw new DomainError('STATUS_INVALIDO', `Agendamento ${a.status.toLowerCase()}`);
    const updated = await sys.db.appointment.update({ where: { id }, data: { status: 'CANCELADO', cancelledAt: new Date(), cancelReason: reason } });
    await this.messaging.cancelScheduled(sys, id);
    const schedule = await sys.db.schedule.findUniqueOrThrow({ where: { id: a.scheduleId } });
    // A vaga vai para o primeiro da fila que não tenha óbito registrado (o registro do óbito já tira a pessoa da fila;
    // aqui cobre o óbito que chegou pela unificação de cadastros).
    const fila = await sys.db.waitlistEntry.findMany({
      where: { unitId: a.unitId, cbo: schedule.cbo, status: 'AGUARDANDO' },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      take: 20,
    });
    const falecidos = new Set(fila.length ? (await sys.db.patient.findMany({ where: { id: { in: fila.map((e) => e.patientId) }, deceasedAt: { not: null } }, select: { id: true } })).map((p) => p.id) : []);
    const next = fila.find((e) => !falecidos.has(e.patientId)) ?? null;
    if (next) {
      await sys.db.waitlistEntry.update({ where: { id: next.id }, data: { status: 'OFERTADO', offeredAppointmentId: id } });
      this.realtime.emitToUnit(sys.tenant.id, a.unitId, 'agenda.vaga_liberada', { appointmentId: id, startsAt: a.startsAt, waitlistEntryId: next.id });
    }
    return { appointment: updated, offeredTo: next?.id ?? null };
  }

  async noShow(ctx: RequestContext, id: string) {
    const a = await this.appointment(ctx, id);
    if (a.startsAt > new Date()) throw new DomainError('AINDA_NAO_OCORREU', 'Só é possível registrar falta após o horário');
    if (a.status !== 'AGENDADO' && a.status !== 'CONFIRMADO') throw new DomainError('STATUS_INVALIDO', `Agendamento ${a.status.toLowerCase()}`);
    return ctx.db.appointment.update({ where: { id }, data: { status: 'FALTOU' } });
  }

  /** Chegada do paciente agendado: abre o atendimento ambulatorial na unidade. */
  async checkIn(ctx: RequestContext, id: string) {
    const a = await this.appointment(ctx, id);
    if (a.status !== 'AGENDADO' && a.status !== 'CONFIRMADO') throw new DomainError('STATUS_INVALIDO', `Agendamento ${a.status.toLowerCase()}`);
    return ctx.db.$transaction(async (tx) => {
      await tx.appointment.update({ where: { id }, data: { status: 'ATENDIDO' } });
      const enc = await tx.encounter.create({
        data: { unitId: a.unitId, patientId: a.patientId, kind: 'AMBULATORIAL', appointmentId: a.id, responsibleId: a.professionalId, createdBy: ctx.session.userId },
      });
      await this.audit.record(ctx, tx, { action: 'agenda.chegada', entityType: 'Encounter', entityId: enc.id, payload: { appointmentId: a.id } });
      return enc;
    });
  }

  /**
   * Remarca no mesmo agendamento da agenda: trava a pessoa e o agendamento (relê a situação), grava o anterior como
   * REMARCADO (com o evento) antes de marcar o novo, na mesma transação, para o índice único deixar o novo no mesmo
   * horário; o novo herda o tipo e a solicitante, aponta para o anterior e refaz a confirmação do WhatsApp.
   */
  async reschedule(sys: Sys, id: string, startsAt: string | Date, by: string | null, opts: { canal?: CanalAgendamento; motivo?: string } = {}, now = new Date()) {
    const canal = opts.canal ?? 'RECEPCAO';
    const created = await this.emTransacao(sys, async (tx) => {
      const atual = await this.appointment(sys, id);
      await this.vagas.travarPessoa(tx, atual.patientId);
      const [a] = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM appointments WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      if (!a) throw notFound('Agendamento');
      if (a.status !== 'AGENDADO' && a.status !== 'CONFIRMADO') throw new DomainError('STATUS_INVALIDO', `Agendamento ${a.status.toLowerCase()}`);
      await tx.appointment.update({ where: { id }, data: { status: 'REMARCADO' } });
      const novo = await this.marcar(
        tx,
        sys,
        { scheduleId: atual.scheduleId, patientId: atual.patientId, startsAt, kind: atual.kind, notes: atual.notes ?? undefined, rescheduledFromId: atual.id, canal, solicitanteId: atual.requestingUnitId },
        by,
        now,
      );
      const comUsuario = by && sys.session;
      await tx.appointmentEvent.create({
        data: {
          appointmentId: id,
          kind: 'REMARCADO',
          userId: comUsuario ? sys.session!.userId : null,
          role: comUsuario ? sys.session!.role : null,
          unitId: comUsuario ? sys.session!.unitId : null,
          channel: canal,
          reason: opts.motivo ?? 'Remarcação sem motivo informado',
          data: { de: id, para: novo.id, novoInicio: novo.startsAt.toISOString(), novaAgendaId: novo.scheduleId },
        },
      });
      return novo;
    });
    await this.messaging.cancelScheduled(sys, id);
    await this.messaging.scheduleAppointmentConfirmation(sys, created.id, now);
    return created;
  }

  /**
   * Próximos horários livres da agenda para o tipo (padrão primeira consulta) a partir de `aPartirDe`: a ficha entra uma
   * vez por turno (a menor livre), e os dias em que a pessoa já tem horário nela ficam de fora.
   */
  async nextFreeSlots(
    sys: Sys,
    scheduleId: string,
    count = 3,
    aPartirDe = new Date(),
    opts: { tipo?: string; pacienteId?: string | null; solicitanteId?: string | null } = {},
  ): Promise<Slot[]> {
    const fuso = sys.tenant.timeZone;
    const agenda = await this.vagas.carregarAgenda(sys.db, scheduleId, fuso);
    const livres = await this.vagas.vagasLivres(sys.db, {
      agendas: [agenda],
      tipo: opts.tipo ?? 'PRIMEIRA_CONSULTA',
      solicitanteId: opts.solicitanteId ?? sys.session?.unitId ?? agenda.unidadeId,
      pacienteId: opts.pacienteId ?? null,
      aPartirDe,
      limite: count,
      fuso,
      agora: new Date(),
    });
    return livres.map((v) => ({ id: slotId(v.inicioData), startsAt: v.inicioData, endsAt: v.fimData, status: 'LIVRE' as const, ruleId: v.turnoId ?? '', ficha: v.ficha }));
  }

  private async handleWhatsAppReply(sys: SystemContext, reply: AppointmentReply) {
    const a = await sys.db.appointment.findUnique({ where: { id: reply.appointmentId }, include: { patient: true } });
    if (!a || (a.status !== 'AGENDADO' && a.status !== 'CONFIRMADO')) return;
    // Só aceita resposta vinda do telefone do próprio paciente.
    if (a.patient.phone && !reply.from.endsWith(a.patient.phone.replace(/\D/g, '').slice(-8))) return;
    if (reply.action === 'CONFIRM') await this.confirm(sys, a.id, 'WHATSAPP');
    else if (reply.action === 'CANCEL') await this.cancel(sys, a.id, 'Cancelado pelo paciente via WhatsApp');
    else if (reply.action === 'RESCHEDULE') {
      const slots = await this.nextFreeSlots(sys, a.scheduleId, 3, new Date(), { tipo: a.kind, solicitanteId: a.requestingUnitId });
      if (slots.length) {
        const unit = await sys.db.unit.findUniqueOrThrow({ where: { id: a.unitId } });
        const message = this.messaging.buildRescheduleMessage(a.id, slots, unit.name, sys.tenant.timeZone);
        await this.messaging.sendInteractiveNow(sys, a.patientId, reply.from, message, a.id);
      }
      this.realtime.emitToUnit(sys.tenant.id, a.unitId, 'agenda.remarcacao_solicitada', { appointmentId: a.id });
    } else if (reply.action === 'SLOT' && reply.slotId) {
      // O cidadão escolheu pelo WhatsApp: sem autor, canal WHATSAPP.
      await this.reschedule(sys, a.id, slotFromId(reply.slotId), null, { canal: 'WHATSAPP', motivo: 'Remarcado pelo cidadão pelo WhatsApp' });
    }
  }

  async waitlist(ctx: RequestContext, status = 'AGUARDANDO') {
    const rows = await ctx.db.waitlistEntry.findMany({ where: { unitId: ctx.session.unitId, status: status as never }, orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }] });
    const patients = new Map((await ctx.db.patient.findMany({ where: { id: { in: rows.map((r) => r.patientId) } }, select: { id: true, name: true, socialName: true, phone: true } })).map((p) => [p.id, p]));
    return rows.map((r) => {
      const p = patients.get(r.patientId);
      return { ...r, patient: p ? { id: p.id, name: p.socialName ?? p.name, phone: p.phone } : null };
    });
  }

  async addToWaitlist(ctx: RequestContext, input: { patientId: string; cbo: string; priority?: number; reason?: string }) {
    await this.semObito(ctx, input.patientId);
    return ctx.db.waitlistEntry.create({ data: { unitId: ctx.session.unitId, patientId: input.patientId, cbo: input.cbo, priority: input.priority ?? 0, reason: input.reason } });
  }

  /** Absenteísmo (no-show) por agenda no período. */
  async absenteeism(ctx: RequestContext, from: string, to: string) {
    const rows = await ctx.db.appointment.groupBy({
      by: ['scheduleId', 'status'],
      where: { unitId: ctx.session.unitId, startsAt: { gte: new Date(from), lt: new Date(to) } },
      _count: { _all: true },
    });
    const schedules = new Map((await ctx.db.schedule.findMany({ where: { unitId: ctx.session.unitId } })).map((s) => [s.id, s.name]));
    const by = new Map<string, { scheduleId: string; schedule: string; total: number; noShow: number; attended: number }>();
    for (const r of rows) {
      const e = by.get(r.scheduleId) ?? { scheduleId: r.scheduleId, schedule: schedules.get(r.scheduleId) ?? '', total: 0, noShow: 0, attended: 0 };
      if (r.status !== 'CANCELADO' && r.status !== 'REMARCADO') e.total += r._count._all;
      if (r.status === 'FALTOU') e.noShow += r._count._all;
      if (r.status === 'ATENDIDO') e.attended += r._count._all;
      by.set(r.scheduleId, e);
    }
    return [...by.values()].map((e) => ({ ...e, noShowRate: e.total ? Math.round((e.noShow / e.total) * 1000) / 10 : 0 }));
  }

  /** Data local de hoje no fuso do tenant (padrão das telas). */
  today(ctx: RequestContext) {
    const p = zonedParts(new Date(), ctx.tenant.timeZone);
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  }
}

/** A cota antiga de um tipo no turno: a cota nula vira as vagas do turno; o tipo que o turno não aceita, 0. */
function cotaAntiga(t: TurnoDaGrade, tipo: string): number {
  const c = t.cotas.find((x) => x.tipo === tipo);
  return c ? (c.cota ?? vagasDoTurno(t)) : 0;
}
