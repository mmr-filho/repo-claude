import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MasterClient, TenantPrisma } from '@omnisaude/database';
import {
  cboLabel,
  cnesProvisorio,
  codigoTipoVaga,
  codigoTipoVagaValido,
  detalhesDaGrade,
  ERROS_AGENDA,
  fechamentosDoDia,
  HORIZONTE_PADRAO_DIAS,
  isCnesProvisorio,
  isValidCnes,
  previaDoPeriodo,
  planejarNovaVersao,
  roleHasPermission,
  somarDias,
  validarGrade,
  versaoVigente,
  type AgendamentoAfetado,
  type DetalheAgenda,
  type ErroDeCampo,
  type FiltroAgendas,
  type PlanoNovaVersao,
  type ResultadoEncerramento,
  type ResultadoNovaVersao,
  type RespostaPrevia,
  type ResumoAgenda,
  type TipoVagaDto,
  type TurnoDaGrade,
  type UnidadeSolicitanteDto,
  type UnitType,
  type VersaoDaGrade,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { MASTER_DB } from '../../core/database';
import { DomainError, notFound } from '../../core/errors';
import { RealtimeService } from '../../core/realtime.service';
import type { GradeEntrada } from './agenda.schemas';
import { autoresDaAgenda, carregarUsuarios, detalheAgenda, itensDeAgendamento, nomeDe, resumoAgenda, unidadeRef, versaoDetalhe } from './apresentacao';
import { VagasService, type AfetadoCalculado, type AgendaCarregada, type Db, type VersaoCarregada } from './vagas.service';

type Tx = TenantPrisma.TransactionClient;

/** As transações que recalculam os dias até o horizonte (até 366 linhas por agenda). */
export const OPCOES_TX = { timeout: 60_000, maxWait: 10_000 } as const;

const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const erro = (codigo: keyof typeof ERROS_AGENDA, details?: unknown, mensagem?: string) =>
  new DomainError(codigo, mensagem ?? ERROS_AGENDA[codigo].mensagem, ERROS_AGENDA[codigo].status as HttpStatus, details);

/**
 * Gerar agenda (etapa AGENDAS): as agendas da unidade da sessão, a grade versionada (versão nova, encerrar, reabrir,
 * copiar), a prévia das vagas, o catálogo dos tipos de vaga e as unidades solicitantes externas. Cada mudança trava a
 * agenda, recalcula as linhas dos dias de hoje em diante na mesma transação, vai para a trilha de auditoria e avisa a
 * unidade (agenda.alterada).
 */
@Injectable()
export class AgendasService {
  /** Relógio do serviço (os testes trocam por um instante fixo). */
  agora: () => Date = () => new Date();

  constructor(
    private readonly vagas: VagasService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    @Inject(MASTER_DB) private readonly master: MasterClient,
  ) {}

  private fuso(ctx: RequestContext) {
    return ctx.tenant.timeZone;
  }

  private podeMarcar(ctx: RequestContext) {
    return roleHasPermission(ctx.session.role, 'agenda.marcar');
  }

  // ─── Agendas ────────────────────────────────────────────────────────────────

  async listar(ctx: RequestContext, filtro: FiltroAgendas): Promise<ResumoAgenda[]> {
    const and: TenantPrisma.ScheduleWhereInput[] = [{ unitId: ctx.session.unitId }];
    const situacao = filtro.situacao ?? 'ATIVA';
    if (situacao !== 'TODAS') and.push({ active: situacao === 'ATIVA' });
    if (filtro.profissionalId) and.push({ professionalId: filtro.profissionalId });
    if (filtro.cbo) and.push({ cbo: filtro.cbo });
    const texto = filtro.texto?.trim();
    if (texto) {
      const profissionais = await ctx.db.user.findMany({
        where: { OR: [{ name: { contains: texto, mode: 'insensitive' } }, { socialName: { contains: texto, mode: 'insensitive' } }] },
        select: { id: true },
        take: 200,
      });
      and.push({
        OR: [
          { name: { contains: texto, mode: 'insensitive' } },
          ...(/^\d{1,9}$/.test(texto) ? [{ code: Number(texto) }] : []),
          ...(profissionais.length ? [{ professionalId: { in: profissionais.map((p) => p.id) } }] : []),
        ],
      });
    }
    const hoje = this.vagas.hoje(this.fuso(ctx), this.agora());
    return (await this.vagas.carregarAgendas(ctx.db, { AND: and }, this.fuso(ctx))).map((a) => resumoAgenda(a, hoje));
  }

  async detalhe(ctx: RequestContext, id: string, db: Db = ctx.db): Promise<DetalheAgenda> {
    const agenda = await this.vagas.carregarAgenda(db, id, this.fuso(ctx), ctx.session.unitId);
    return this.montarDetalhe(db, agenda, this.vagas.hoje(this.fuso(ctx), this.agora()));
  }

  private async montarDetalhe(db: Db, agenda: AgendaCarregada, hoje: string): Promise<DetalheAgenda> {
    return detalheAgenda(agenda, hoje, await carregarUsuarios(db, autoresDaAgenda(agenda)));
  }

  /** O profissional ativo com lotação ativa na unidade e o CBO de uma lotação dele ali (senão 422 PROFISSIONAL_INVALIDO). */
  private async profissionalValido(db: Db, profissionalId: string, unidadeId: string, cbo: string) {
    const u = await db.user.findUnique({
      where: { id: profissionalId },
      select: { id: true, name: true, socialName: true, active: true, assignments: { where: { unitId: unidadeId, active: true }, select: { cbo: true } } },
    });
    if (!u || !u.active || !u.assignments.length) throw erro('PROFISSIONAL_INVALIDO');
    if (!u.assignments.some((a) => a.cbo === cbo)) throw erro('PROFISSIONAL_INVALIDO', [{ path: 'cbo', message: 'O profissional não tem lotação na unidade com este CBO' }]);
    return u;
  }

  /**
   * Confere a grade que vai ser gravada: o formato e as regras (validarGrade: 400 VALIDACAO com o caminho de cada campo),
   * a vigência de hoje em diante (422 DIA_PASSADO) e os tipos de vaga ativos (422 TIPO_VAGA_INATIVO). Devolve os avisos.
   */
  private async conferirGrade(db: Db, grade: GradeEntrada, hoje: string, prefixo: string): Promise<ErroDeCampo[]> {
    const [tipos, solicitantes] = await Promise.all([db.slotType.findMany({ select: { code: true, active: true } }), db.unit.findMany({ where: { active: true }, select: { id: true } })]);
    const { erros, avisos } = validarGrade(grade, {
      hoje,
      tiposAtivos: tipos.map((t) => t.code),
      permitirPassado: true,
      unidadesSolicitantes: solicitantes.map((u) => u.id),
    });
    if (erros.length) throw new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, detalhesDaGrade(erros, prefixo));
    if (grade.vigenciaDe < hoje) throw erro('DIA_PASSADO', detalhesDaGrade([{ campo: 'vigenciaDe', mensagem: 'A vigência começa hoje ou depois: o passado da agenda não muda' }], prefixo));
    const inativo = new Set(tipos.filter((t) => !t.active).map((t) => t.code));
    const inativos = grade.turnos.flatMap((t, i) => t.cotas.flatMap((c, j) => (inativo.has(c.tipo) ? [{ campo: `turnos.${i}.cotas.${j}.tipo`, mensagem: ERROS_AGENDA.TIPO_VAGA_INATIVO.mensagem }] : [])));
    if (inativos.length) throw erro('TIPO_VAGA_INATIVO', detalhesDaGrade(inativos, prefixo));
    return avisos;
  }

  /** Grava a versão com os turnos, as cotas e as reservas. */
  private async gravarVersao(tx: Tx, agendaId: string, v: { numero: number; vigenciaDe: string; vigenciaAte: string | null; motivo: string | null; turnos: readonly TurnoDaGrade[] }, autor: string) {
    const versao = await tx.scheduleVersion.create({
      data: { scheduleId: agendaId, number: v.numero, validFrom: dataDb(v.vigenciaDe), validTo: v.vigenciaAte ? dataDb(v.vigenciaAte) : null, reason: v.motivo, createdBy: autor },
    });
    for (const t of v.turnos) {
      const fichas = t.modo === 'ORDEM_CHEGADA';
      await tx.scheduleRule.create({
        data: {
          scheduleId: agendaId,
          versionId: versao.id,
          weekday: t.diaSemana,
          startTime: t.inicio,
          endTime: t.fim,
          slotMinutes: fichas ? null : t.duracaoMin,
          capacity: fichas ? 1 : t.vagasPorHorario,
          tickets: fichas ? t.fichas : null,
          quotas: { create: t.cotas.map((c) => ({ slotType: c.tipo, quota: c.cota })) },
          requesters: { create: t.reservas.map((r) => ({ requestingUnitId: r.unidadeId, quota: r.vagas })) },
        },
      });
    }
    return versao;
  }

  /** A agenda nova na unidade da sessão (o profissional lotado nela), com a grade como versão 1. */
  async criar(
    ctx: RequestContext,
    body: { profissionalId: string; cbo: string; nome: string | null; horizonteDias?: number; encaixesPorDia?: number | null; orientacoes: string | null; grade: GradeEntrada },
  ): Promise<DetalheAgenda> {
    const agora = this.agora();
    const hoje = this.vagas.hoje(this.fuso(ctx), agora);
    const profissional = await this.profissionalValido(ctx.db, body.profissionalId, ctx.session.unitId, body.cbo);
    await this.conferirGrade(ctx.db, body.grade, hoje, 'grade');
    const id = await ctx.db.$transaction(async (tx) => {
      const agenda = await this.criarComVersao(tx, ctx, {
        profissionalId: body.profissionalId,
        cbo: body.cbo,
        nome: body.nome ?? `${cboLabel(body.cbo) ?? body.cbo} - ${nomeDe(profissional)}`,
        horizonteDias: body.horizonteDias ?? HORIZONTE_PADRAO_DIAS,
        encaixesPorDia: body.encaixesPorDia ?? null,
        orientacoes: body.orientacoes,
        grade: body.grade,
        agora,
      });
      await this.audit.record(ctx, tx, {
        action: 'agenda.criar',
        entityType: 'Schedule',
        entityId: agenda.id,
        payload: { codigo: agenda.code, profissionalId: body.profissionalId, cbo: body.cbo, versao: 1, vigenciaDe: body.grade.vigenciaDe, vigenciaAte: body.grade.vigenciaAte, turnos: body.grade.turnos.length },
      });
      return agenda.id;
    }, OPCOES_TX);
    this.avisar(ctx, ctx.session.unitId, id);
    return this.detalhe(ctx, id);
  }

  private async criarComVersao(
    tx: Tx,
    ctx: RequestContext,
    a: { profissionalId: string; cbo: string; nome: string; horizonteDias: number; encaixesPorDia: number | null; orientacoes: string | null; grade: GradeEntrada; agora: Date; motivo?: string },
  ) {
    const agenda = await tx.schedule.create({
      data: {
        unitId: ctx.session.unitId,
        professionalId: a.profissionalId,
        name: a.nome,
        cbo: a.cbo,
        bookingHorizonDays: a.horizonteDias,
        extrasPerDay: a.encaixesPorDia,
        instructions: a.orientacoes,
        createdBy: ctx.session.userId,
      },
    });
    await this.gravarVersao(tx, agenda.id, { numero: 1, vigenciaDe: a.grade.vigenciaDe, vigenciaAte: a.grade.vigenciaAte, motivo: a.motivo ?? 'Grade inicial', turnos: a.grade.turnos }, ctx.session.userId);
    await this.vagas.recalcularDias(tx, { agendaIds: [agenda.id], de: a.grade.vigenciaDe, ate: null, fuso: this.fuso(ctx), agora: a.agora });
    return agenda;
  }

  /** Confere a unidade e trava a agenda (FOR NO KEY UPDATE) antes de ler as versões. */
  private async travarDaUnidade(tx: Tx, ctx: RequestContext, id: string): Promise<AgendaCarregada> {
    const existe = await tx.schedule.findFirst({ where: { id, unitId: ctx.session.unitId }, select: { id: true } });
    if (!existe) throw notFound('Agenda');
    await this.vagas.travarAgenda(tx, id);
    return this.vagas.carregarAgenda(tx, id, this.fuso(ctx), ctx.session.unitId);
  }

  async alterar(ctx: RequestContext, id: string, body: { nome?: string; horizonteDias?: number; encaixesPorDia?: number | null; orientacoes?: string | null }): Promise<DetalheAgenda> {
    const agora = this.agora();
    await ctx.db.$transaction(async (tx) => {
      const agenda = await this.travarDaUnidade(tx, ctx, id);
      if (!agenda.ativa) throw erro('AGENDA_ENCERRADA');
      const data: TenantPrisma.ScheduleUpdateInput = {};
      if (body.nome !== undefined) data.name = body.nome;
      if (body.horizonteDias !== undefined) data.bookingHorizonDays = body.horizonteDias;
      if (body.encaixesPorDia !== undefined) data.extrasPerDay = body.encaixesPorDia;
      if (body.orientacoes !== undefined) data.instructions = body.orientacoes?.trim() || null;
      await tx.schedule.update({ where: { id }, data });
      // O horizonte maior pede as linhas dos dias novos.
      if (body.horizonteDias !== undefined && body.horizonteDias > agenda.horizonteDias)
        await this.vagas.recalcularDias(tx, { agendaIds: [id], de: this.vagas.hoje(this.fuso(ctx), agora), ate: null, fuso: this.fuso(ctx), agora });
      await this.audit.record(ctx, tx, {
        action: 'agenda.alterar',
        entityType: 'Schedule',
        entityId: id,
        payload: { campos: Object.keys(body).filter((k) => body[k as keyof typeof body] !== undefined), horizonteDias: body.horizonteDias, encaixesPorDia: body.encaixesPorDia },
      });
    }, OPCOES_TX);
    this.avisar(ctx, ctx.session.unitId, id);
    return this.detalhe(ctx, id);
  }

  /** Aplica o plano: encerra (véspera da nova), descarta as futuras e grava a nova e a continuação. */
  private async aplicarPlano(tx: Tx, ctx: RequestContext, agenda: AgendaCarregada, plano: PlanoNovaVersao, nova: { vigenciaDe: string; vigenciaAte: string | null; motivo: string; turnos: readonly TurnoDaGrade[] } | null, agora: Date) {
    const porId = new Map(agenda.versoes.map((v) => [v.id, v]));
    for (const e of plano.encerrar) await tx.scheduleVersion.update({ where: { id: e.id }, data: { validTo: dataDb(e.vigenciaAte) } });
    if (plano.descartar.length) await tx.scheduleVersion.updateMany({ where: { id: { in: plano.descartar } }, data: { discardedAt: agora, discardedBy: ctx.session.userId } });
    const versao = nova ? await this.gravarVersao(tx, agenda.id, { numero: plano.numero, ...nova }, ctx.session.userId) : null;
    if (nova && plano.continuar) {
      const copiada = porId.get(plano.continuar.copiaDe)!;
      await this.gravarVersao(
        tx,
        agenda.id,
        {
          numero: plano.continuar.numero,
          vigenciaDe: plano.continuar.vigenciaDe,
          vigenciaAte: plano.continuar.vigenciaAte,
          motivo: `Continuação da versão ${copiada.numero} depois da versão ${plano.numero}`,
          turnos: copiada.turnos,
        },
        ctx.session.userId,
      );
    }
    return {
      versao,
      encerradas: plano.encerrar.map((e) => ({ numero: porId.get(e.id)!.numero, vigenciaAte: e.vigenciaAte })),
      descartadas: plano.descartar.map((id) => porId.get(id)!.numero),
      continuacao: nova && plano.continuar ? { numero: plano.continuar.numero, vigenciaDe: plano.continuar.vigenciaDe, vigenciaAte: plano.continuar.vigenciaAte } : null,
    };
  }

  /** As versões como ficam depois do plano (a prévia e os afetados da versão nova, sem gravar). */
  private versoesPlanejadas(agenda: AgendaCarregada, plano: PlanoNovaVersao, nova: { vigenciaDe: string; vigenciaAte: string | null; turnos: readonly TurnoDaGrade[] }): VersaoDaGrade[] {
    const encerrar = new Map(plano.encerrar.map((e) => [e.id, e.vigenciaAte]));
    const descartar = new Set(plano.descartar);
    const versoes: VersaoDaGrade[] = agenda.versoes.map((v) => ({
      ...v,
      vigenciaAte: encerrar.get(v.id) ?? v.vigenciaAte,
      descartada: v.descartada || descartar.has(v.id),
    }));
    versoes.push({ numero: plano.numero, vigenciaDe: nova.vigenciaDe, vigenciaAte: nova.vigenciaAte, turnos: nova.turnos });
    if (plano.continuar) {
      const copiada = agenda.versoes.find((v) => v.id === plano.continuar!.copiaDe)!;
      versoes.push({ numero: plano.continuar.numero, vigenciaDe: plano.continuar.vigenciaDe, vigenciaAte: plano.continuar.vigenciaAte, turnos: copiada.turnos });
    }
    return versoes;
  }

  /** O aviso dos dias sem grade antes da versão nova ("De dd/mm a dd/mm a agenda fica sem grade"). */
  private avisoSemGrade(versoes: readonly VersaoDaGrade[], vigenciaDe: string, hoje: string): ErroDeCampo | null {
    const vespera = somarDias(vigenciaDe, -1);
    if (vespera < hoje || versaoVigente(versoes, vespera)) return null;
    const fimAnterior = versoes
      .filter((v) => !v.descartada && v.vigenciaAte !== null && v.vigenciaAte < vigenciaDe)
      .reduce<string | null>((m, v) => (m === null || v.vigenciaAte! > m ? v.vigenciaAte : m), null);
    const inicio = fimAnterior && somarDias(fimAnterior, 1) > hoje ? somarDias(fimAnterior, 1) : hoje;
    if (!fimAnterior && !versoes.some((v) => !v.descartada && v.vigenciaDe < vigenciaDe)) return null;
    return { campo: 'vigenciaDe', mensagem: `De ${ddmm(inicio)} a ${ddmm(vespera)} a agenda fica sem grade` };
  }

  async novaVersao(ctx: RequestContext, id: string, body: GradeEntrada & { motivo: string }): Promise<ResultadoNovaVersao> {
    const agora = this.agora();
    const fuso = this.fuso(ctx);
    const hoje = this.vagas.hoje(fuso, agora);
    const r = await ctx.db.$transaction(async (tx) => {
      const agenda = await this.travarDaUnidade(tx, ctx, id);
      if (!agenda.ativa) throw erro('AGENDA_ENCERRADA');
      const avisos = await this.conferirGrade(tx, body, hoje, '');
      const plano = planejarNovaVersao(agenda.versoes, { vigenciaDe: body.vigenciaDe, vigenciaAte: body.vigenciaAte });
      const semGrade = this.avisoSemGrade(this.versoesPlanejadas(agenda, plano, body), body.vigenciaDe, hoje);
      const aplicado = await this.aplicarPlano(tx, ctx, agenda, plano, { vigenciaDe: body.vigenciaDe, vigenciaAte: body.vigenciaAte, motivo: body.motivo, turnos: body.turnos }, agora);
      await this.vagas.recalcularDias(tx, { agendaIds: [id], de: body.vigenciaDe, ate: null, fuso, agora });
      const afetados = await this.vagas.afetados(tx, { fuso, agora, agendaIds: [id], de: body.vigenciaDe, ate: body.vigenciaAte });
      await this.audit.record(ctx, tx, {
        action: 'agenda.versao',
        entityType: 'Schedule',
        entityId: id,
        payload: {
          versao: plano.numero,
          versaoId: aplicado.versao!.id,
          vigenciaDe: body.vigenciaDe,
          vigenciaAte: body.vigenciaAte,
          encerradas: aplicado.encerradas,
          descartadas: aplicado.descartadas,
          continuacao: aplicado.continuacao,
          afetados: afetados.length,
        },
      });
      return { ...aplicado, versaoId: aplicado.versao!.id, afetados, avisos: semGrade ? [...avisos, semGrade] : avisos };
    }, OPCOES_TX);
    this.avisar(ctx, ctx.session.unitId, id);
    const agenda = await this.detalhe(ctx, id);
    return {
      agenda,
      versao: agenda.versoes.find((v) => v.id === r.versaoId)!,
      encerradas: r.encerradas,
      descartadas: r.descartadas,
      continuacao: r.continuacao,
      afetados: await this.afetadosDto(ctx, r.afetados),
      avisos: r.avisos,
    };
  }

  /** Os afetados calculados com o agendamento como as listas o mostram. */
  async afetadosDto(ctx: RequestContext, afetados: readonly AfetadoCalculado[], db: Db = ctx.db): Promise<AgendamentoAfetado[]> {
    const itens = new Map(
      (
        await itensDeAgendamento(
          db,
          afetados.map((a) => a.id),
          { fuso: this.fuso(ctx), agora: this.agora(), podeMarcar: this.podeMarcar(ctx), fimDoTurno: new Map(afetados.map((a) => [a.id, a.fimDoTurno])) },
        )
      ).map((i) => [i.id, i]),
    );
    return afetados.filter((a) => itens.has(a.id)).map((a) => ({ agendamento: itens.get(a.id)!, motivo: a.motivo, descricao: a.descricao }));
  }

  async encerrar(ctx: RequestContext, id: string, body: { motivo: string; aPartirDe?: string | null }): Promise<ResultadoEncerramento> {
    const agora = this.agora();
    const fuso = this.fuso(ctx);
    const hoje = this.vagas.hoje(fuso, agora);
    const aPartirDe = body.aPartirDe ?? hoje;
    if (aPartirDe < hoje) throw erro('DIA_PASSADO', [{ path: 'aPartirDe', message: 'O encerramento vale de hoje em diante: o passado da agenda não muda' }]);
    const r = await ctx.db.$transaction(async (tx) => {
      const agenda = await this.travarDaUnidade(tx, ctx, id);
      if (!agenda.ativa) throw erro('AGENDA_ENCERRADA');
      const plano = planejarNovaVersao(agenda.versoes, { vigenciaDe: aPartirDe, vigenciaAte: null });
      const aplicado = await this.aplicarPlano(tx, ctx, agenda, plano, null, agora);
      if (aPartirDe === hoje) await tx.schedule.update({ where: { id }, data: { active: false, closedAt: agora, closedBy: ctx.session.userId, closeReason: body.motivo } });
      await this.vagas.recalcularDias(tx, { agendaIds: [id], de: aPartirDe, ate: null, fuso, agora });
      const afetados = await this.vagas.afetados(tx, { fuso, agora, agendaIds: [id], de: aPartirDe });
      await this.audit.record(ctx, tx, {
        action: 'agenda.encerrar',
        entityType: 'Schedule',
        entityId: id,
        payload: { aPartirDe, encerrada: aPartirDe === hoje, encerradas: aplicado.encerradas, descartadas: aplicado.descartadas, afetados: afetados.length, motivo: body.motivo },
      });
      return { ...aplicado, afetados };
    }, OPCOES_TX);
    this.avisar(ctx, ctx.session.unitId, id);
    return { agenda: await this.detalhe(ctx, id), encerradas: r.encerradas, descartadas: r.descartadas, afetados: await this.afetadosDto(ctx, r.afetados) };
  }

  /** Volta a ativa, sem grade: as vagas voltam com uma versão nova. A ativa volta sem mudança. */
  async reabrir(ctx: RequestContext, id: string, body: { motivo: string }): Promise<DetalheAgenda> {
    const agora = this.agora();
    const fuso = this.fuso(ctx);
    const mudou = await ctx.db.$transaction(async (tx) => {
      const agenda = await this.travarDaUnidade(tx, ctx, id);
      if (agenda.ativa) return false;
      await tx.schedule.update({ where: { id }, data: { active: true, closedAt: null, closedBy: null, closeReason: null } });
      await this.vagas.recalcularDias(tx, { agendaIds: [id], de: this.vagas.hoje(fuso, agora), ate: null, fuso, agora });
      await this.audit.record(ctx, tx, {
        action: 'agenda.reabrir',
        entityType: 'Schedule',
        entityId: id,
        payload: { encerradaEm: agenda.encerradaEm?.toISOString() ?? null, motivo: body.motivo },
      });
      return true;
    }, OPCOES_TX);
    if (mudou) this.avisar(ctx, ctx.session.unitId, id);
    return this.detalhe(ctx, id);
  }

  /**
   * Agenda nova (outro profissional ou CBO) com a grade da versão em vigor (ou da próxima) como versão 1, as reservas e
   * os parâmetros. O tipo de vaga desativado e a reserva de unidade desativada saem, com aviso (`avisos`, além do
   * DetalheAgenda; também na trilha); o turno que ficou sem tipo sai.
   */
  async copiar(
    ctx: RequestContext,
    id: string,
    body: { profissionalId: string; cbo?: string; nome: string | null; vigenciaDe: string; vigenciaAte?: string | null },
  ): Promise<DetalheAgenda & { avisos: ErroDeCampo[] }> {
    const agora = this.agora();
    const fuso = this.fuso(ctx);
    const hoje = this.vagas.hoje(fuso, agora);
    const origem = await this.vagas.carregarAgenda(ctx.db, id, fuso, ctx.session.unitId);
    const versao: VersaoCarregada | null =
      versaoVigente(origem.versoes, hoje) ?? origem.versoes.filter((v) => !v.descartada && v.vigenciaDe > hoje).sort((a, b) => a.vigenciaDe.localeCompare(b.vigenciaDe))[0] ?? null;
    if (!versao) throw erro('AGENDA_SEM_VAGAS', undefined, 'A agenda não tem grade em vigor nem futura para copiar');
    const cbo = body.cbo ?? origem.cbo;
    const profissional = await this.profissionalValido(ctx.db, body.profissionalId, ctx.session.unitId, cbo);
    const [tipos, unidades] = await Promise.all([
      ctx.db.slotType.findMany({ where: { active: true }, select: { code: true, label: true } }),
      ctx.db.unit.findMany({ where: { active: true }, select: { id: true } }),
    ]);
    const ativo = new Map(tipos.map((t) => [t.code, t.label]));
    const unidadeAtiva = new Set(unidades.map((u) => u.id));
    const avisos: ErroDeCampo[] = [];
    const retirados = new Set<string>();
    let reservasRetiradas = 0;
    const turnos: TurnoDaGrade[] = [];
    for (const t of versao.turnos) {
      const cotas = t.cotas.filter((c) => ativo.has(c.tipo));
      for (const c of t.cotas) if (!ativo.has(c.tipo)) retirados.add(c.tipo);
      const reservas = t.reservas.filter((r) => unidadeAtiva.has(r.unidadeId));
      reservasRetiradas += t.reservas.length - reservas.length;
      if (cotas.length) turnos.push({ ...t, id: null, cotas, reservas });
    }
    if (retirados.size) avisos.push({ campo: 'turnos', mensagem: `Tipo de vaga desativado retirado da grade copiada: ${[...retirados].join(', ')}` });
    if (reservasRetiradas) avisos.push({ campo: 'turnos', mensagem: `${reservasRetiradas} reserva(s) de unidade solicitante desativada retirada(s) da grade copiada` });
    if (turnos.length < versao.turnos.length) avisos.push({ campo: 'turnos', mensagem: `${versao.turnos.length - turnos.length} turno(s) sem tipo de vaga ativo ficaram fora da cópia` });
    const grade: GradeEntrada = { vigenciaDe: body.vigenciaDe, vigenciaAte: body.vigenciaAte ?? null, turnos };
    avisos.push(...(await this.conferirGrade(ctx.db, grade, hoje, '')));
    const novaId = await ctx.db.$transaction(async (tx) => {
      const agenda = await this.criarComVersao(tx, ctx, {
        profissionalId: body.profissionalId,
        cbo,
        nome: body.nome ?? `${cboLabel(cbo) ?? cbo} - ${nomeDe(profissional)}`,
        horizonteDias: origem.horizonteDias,
        encaixesPorDia: origem.encaixesPorDia,
        orientacoes: origem.orientacoes,
        grade,
        agora,
        motivo: `Cópia da versão ${versao.numero} da agenda ${origem.codigo}`,
      });
      await this.audit.record(ctx, tx, {
        action: 'agenda.copiar',
        entityType: 'Schedule',
        entityId: agenda.id,
        payload: { codigo: agenda.code, origemId: origem.id, versaoCopiada: versao.numero, profissionalId: body.profissionalId, cbo, tiposRetirados: [...retirados], reservasRetiradas },
      });
      return agenda.id;
    }, OPCOES_TX);
    this.avisar(ctx, ctx.session.unitId, novaId);
    return { ...(await this.detalhe(ctx, novaId)), avisos };
  }

  // ─── Prévia ─────────────────────────────────────────────────────────────────

  /**
   * As vagas que a grade daria no período, sem gravar: a mesma conta da linha do dia (gerarDia com os fechamentos). Com a
   * agenda, a grade entra como a versão nova entraria (planejarNovaVersao) e vêm os afetados; com o profissional, as
   * ausências dele. Os erros da grade voltam em `erros`, com 200.
   */
  async previa(ctx: RequestContext, body: { agendaId?: string | null; profissionalId?: string | null; grade: GradeEntrada; de: string; ate: string }): Promise<RespostaPrevia> {
    const agora = this.agora();
    const fuso = this.fuso(ctx);
    const hoje = this.vagas.hoje(fuso, agora);
    const agenda = body.agendaId ? await this.vagas.carregarAgenda(ctx.db, body.agendaId, fuso, ctx.session.unitId) : null;
    const [tipos, solicitantes] = await Promise.all([ctx.db.slotType.findMany({ where: { active: true }, select: { code: true } }), ctx.db.unit.findMany({ where: { active: true }, select: { id: true } })]);
    const { erros, avisos } = validarGrade(body.grade, { hoje, tiposAtivos: tipos.map((t) => t.code), unidadesSolicitantes: solicitantes.map((u) => u.id) });
    const vazia: RespostaPrevia = { dias: [], totais: { dias: 0, diasComVagas: 0, capacidade: 0, bloqueadas: 0, oferecidas: 0 }, erros, avisos, afetados: [] };
    if (erros.length) return vazia;
    const nova = { vigenciaDe: body.grade.vigenciaDe, vigenciaAte: body.grade.vigenciaAte, turnos: body.grade.turnos };
    const plano = agenda ? planejarNovaVersao(agenda.versoes, nova) : null;
    const versoes: VersaoDaGrade[] = agenda && plano ? this.versoesPlanejadas(agenda, plano, nova) : [{ numero: 1, ...nova }];
    if (agenda) {
      const semGrade = this.avisoSemGrade(versoes, nova.vigenciaDe, hoje);
      if (semGrade) avisos.push(semGrade);
    }
    const unidadeId = ctx.session.unitId;
    const profissionalId = agenda?.profissionalId ?? body.profissionalId ?? null;
    const profissionalAtivo = agenda
      ? agenda.profissionalAtivo
      : profissionalId
        ? !!(await ctx.db.userAssignment.findFirst({ where: { userId: profissionalId, unitId: unidadeId, active: true, user: { active: true } }, select: { id: true } }))
        : true;
    const fech = await this.vagas.carregarFechamentos(ctx.db, [unidadeId], body.de, body.ate, fuso);
    const alvo = { id: agenda?.id ?? '', profissionalId: profissionalId ?? '', unidadeId, encerradaAPartirDe: agenda?.encerradaAPartirDe ?? null };
    const dias = previaDoPeriodo({
      de: body.de,
      ate: body.ate,
      fuso,
      unidadeId,
      versoes,
      feriados: fech.feriados,
      fechamentos: (data) => fechamentosDoDia({ data, fuso, agenda: alvo, profissionalAtivo, feriados: fech.feriados, bloqueios: fech.bloqueios }),
    });
    const afetados = agenda
      ? await this.vagas.afetados(ctx.db, { fuso, agora, agendaIds: [agenda.id], de: nova.vigenciaDe, ate: nova.vigenciaAte, versoes: new Map([[agenda.id, versoes]]) })
      : [];
    return {
      dias,
      totais: {
        dias: dias.length,
        diasComVagas: dias.filter((d) => d.oferecidas > 0).length,
        capacidade: dias.reduce((s, d) => s + d.capacidade, 0),
        bloqueadas: dias.reduce((s, d) => s + d.bloqueadas, 0),
        oferecidas: dias.reduce((s, d) => s + d.oferecidas, 0),
      },
      erros,
      avisos,
      afetados: await this.afetadosDto(ctx, afetados),
    };
  }

  // ─── Tipos de vaga ──────────────────────────────────────────────────────────

  async tiposDeVaga(ctx: RequestContext): Promise<TipoVagaDto[]> {
    return (await ctx.db.slotType.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] })).map(tipoVagaDto);
  }

  async criarTipoDeVaga(ctx: RequestContext, body: { rotulo: string; codigo?: string; ordem?: number }): Promise<TipoVagaDto> {
    const codigo = (body.codigo?.trim() || codigoTipoVaga(body.rotulo)).toUpperCase();
    if (!codigoTipoVagaValido(codigo))
      throw new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path: body.codigo ? 'codigo' : 'rotulo', message: 'Código de 2 a 30 letras maiúsculas, números e _, começando por letra' }]);
    return ctx.db.$transaction(async (tx) => {
      if (await tx.slotType.findUnique({ where: { code: codigo } })) throw erro('TIPO_VAGA_DUPLICADO', [{ path: body.codigo ? 'codigo' : 'rotulo', message: `Já existe o tipo ${codigo}` }]);
      const tipo = await tx.slotType.create({ data: { code: codigo, label: body.rotulo, sortOrder: body.ordem ?? 100, createdBy: ctx.session.userId } });
      await this.audit.record(ctx, tx, { action: 'agenda.tipo_vaga', entityType: 'SlotType', entityId: codigo, payload: { acao: 'criado', codigo, ordem: tipo.sortOrder } });
      return tipoVagaDto(tipo);
    });
  }

  async alterarTipoDeVaga(ctx: RequestContext, codigo: string, body: { rotulo?: string; ativo?: boolean; ordem?: number }): Promise<TipoVagaDto> {
    const hoje = this.vagas.hoje(this.fuso(ctx), this.agora());
    return ctx.db.$transaction(async (tx) => {
      const tipo = await tx.slotType.findUnique({ where: { code: codigo } });
      if (!tipo) throw notFound('Tipo de vaga');
      if (body.ativo === false && tipo.active) {
        if (tipo.system) throw erro('TIPO_VAGA_DO_SISTEMA');
        const emUso = await tx.scheduleRuleQuota.count({
          where: { slotType: codigo, rule: { version: { discardedAt: null, OR: [{ validTo: null }, { validTo: { gte: dataDb(hoje) } }] } } },
        });
        if (emUso) throw erro('TIPO_VAGA_EM_USO');
      }
      const novo = await tx.slotType.update({
        where: { code: codigo },
        data: { ...(body.rotulo !== undefined ? { label: body.rotulo } : {}), ...(body.ativo !== undefined ? { active: body.ativo } : {}), ...(body.ordem !== undefined ? { sortOrder: body.ordem } : {}) },
      });
      await this.audit.record(ctx, tx, { action: 'agenda.tipo_vaga', entityType: 'SlotType', entityId: codigo, payload: { acao: 'alterado', codigo, ativo: body.ativo, ordem: body.ordem } });
      return tipoVagaDto(novo);
    });
  }

  // ─── Unidades solicitantes ──────────────────────────────────────────────────

  /** As unidades da rede ativas e as externas (com a situação de cada uma): as da rede primeiro, pelo nome. */
  async unidadesSolicitantes(ctx: RequestContext): Promise<UnidadeSolicitanteDto[]> {
    const rows = await ctx.db.unit.findMany({ where: { OR: [{ external: false, active: true }, { external: true }] }, orderBy: [{ external: 'asc' }, { active: 'desc' }, { name: 'asc' }] });
    return rows.map(unidadeSolicitanteDto);
  }

  /** A unidade externa nova (só solicitante): o CNES válido e único, ou o provisório X + 6 dígitos. */
  async criarUnidadeSolicitante(ctx: RequestContext, body: { nome: string; cnes?: string | null; tipo?: UnitType; ibgeCode?: string }): Promise<UnidadeSolicitanteDto> {
    if (body.cnes && !isValidCnes(body.cnes)) throw new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path: 'cnes', message: 'CNES inválido (dígito verificador)' }]);
    // Padrão: o município da instituição (o cadastro dela na plataforma).
    const ibgeCode = body.ibgeCode ?? (await this.master.tenant.findUniqueOrThrow({ where: { id: ctx.tenant.id }, select: { ibgeCode: true } })).ibgeCode;
    return ctx.db.$transaction(async (tx) => {
      if (body.cnes && (await tx.unit.findUnique({ where: { cnes: body.cnes }, select: { id: true } }))) throw erro('CNES_EM_USO', [{ path: 'cnes', message: ERROS_AGENDA.CNES_EM_USO.mensagem }]);
      let cnes = body.cnes ?? null;
      if (!cnes) {
        const [seq] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('units_provisional_cnes_seq') AS n`;
        cnes = cnesProvisorio(Number(seq!.n));
      }
      const unidade = await tx.unit.create({
        data: { name: body.nome, cnes, type: body.tipo ?? 'UBS', ibgeCode, external: true, source: 'MANUAL' },
      });
      await this.audit.record(ctx, tx, { action: 'agenda.unidade_externa', entityType: 'Unit', entityId: unidade.id, payload: { acao: 'criada', cnes, provisorio: isCnesProvisorio(cnes), tipo: unidade.type } });
      return unidadeSolicitanteDto(unidade);
    });
  }

  /** Altera a unidade externa (a da rede: 404; ela se altera na Administração): troca o CNES provisório, desativa. */
  async alterarUnidadeSolicitante(ctx: RequestContext, id: string, body: { nome?: string; cnes?: string; tipo?: UnitType; ativa?: boolean }): Promise<UnidadeSolicitanteDto> {
    if (body.cnes && !isValidCnes(body.cnes)) throw new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path: 'cnes', message: 'CNES inválido (dígito verificador)' }]);
    return ctx.db.$transaction(async (tx) => {
      const atual = await tx.unit.findFirst({ where: { id, external: true } });
      if (!atual) throw notFound('Unidade solicitante');
      if (body.cnes && body.cnes !== atual.cnes && (await tx.unit.findUnique({ where: { cnes: body.cnes }, select: { id: true } })))
        throw erro('CNES_EM_USO', [{ path: 'cnes', message: ERROS_AGENDA.CNES_EM_USO.mensagem }]);
      const unidade = await tx.unit.update({
        where: { id },
        data: {
          ...(body.nome !== undefined ? { name: body.nome } : {}),
          ...(body.cnes !== undefined ? { cnes: body.cnes } : {}),
          ...(body.tipo !== undefined ? { type: body.tipo } : {}),
          ...(body.ativa !== undefined ? { active: body.ativa } : {}),
        },
      });
      await this.audit.record(ctx, tx, {
        action: 'agenda.unidade_externa',
        entityType: 'Unit',
        entityId: id,
        payload: { acao: 'alterada', cnesAnterior: atual.cnes, cnes: unidade.cnes, ativa: unidade.active, tipo: unidade.type },
      });
      return unidadeSolicitanteDto(unidade);
    });
  }

  /** agenda.alterada no tempo real da unidade (só ids e a data). */
  avisar(ctx: Pick<RequestContext, 'tenant'>, unidadeId: string, agendaId: string | null, data: string | null = null) {
    this.realtime.emitToUnit(ctx.tenant.id, unidadeId, 'agenda.alterada', { agendaId, data });
  }
}

function tipoVagaDto(t: { code: string; label: string; active: boolean; system: boolean; sortOrder: number }): TipoVagaDto {
  return { codigo: t.code, rotulo: t.label, ativo: t.active, sistema: t.system, ordem: t.sortOrder };
}

function unidadeSolicitanteDto(u: { id: string; cnes: string; name: string; external: boolean; type: UnitType; active: boolean; legacyCode: string | null }): UnidadeSolicitanteDto {
  return { ...unidadeRef(u), tipo: u.type, cnesProvisorio: isCnesProvisorio(u.cnes), ativa: u.active, codigoLegado: u.legacyCode };
}
