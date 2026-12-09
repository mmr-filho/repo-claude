import { HttpStatus, Injectable } from '@nestjs/common';
import type { TenantPrisma } from '@omnisaude/database';
import {
  dataValida,
  ERROS_AGENDA,
  feriadosNacionais,
  instanteLocal,
  LIMITES_GRADE,
  minutosDoHorario,
  pontosFacultativosNacionais,
  somarDias,
  TIPOS_AUSENCIA,
  tipoDoBloqueioValido,
  type BloqueioDto,
  type EscopoBloqueio,
  type EventoDoBloqueio,
  type FeriadoDto,
  type FeriadosDoAno,
  type FiltroBloqueios,
  type ResultadoBloqueio,
  type ResultadoFeriado,
  type TipoBloqueio,
  type TipoFeriado,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { DomainError, notFound } from '../../core/errors';
import { AgendasService, OPCOES_TX } from './agendas.service';
import { bloqueioDto, carregarUsuarios, feriadoDto, INCLUDE_BLOQUEIO, periodoDoBloqueio, profissionaisDosBloqueios, type BloqueioCompleto } from './apresentacao';
import { VagasService, type Db } from './vagas.service';

type Tx = TenantPrisma.TransactionClient;

const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const erro = (codigo: keyof typeof ERROS_AGENDA, details?: unknown, mensagem?: string) =>
  new DomainError(codigo, mensagem ?? ERROS_AGENDA[codigo].mensagem, ERROS_AGENDA[codigo].status as HttpStatus, details);
const invalido = (path: string, message: string) => new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path, message }]);

const INCLUDE_FERIADO = { unit: { select: { id: true, cnes: true, name: true, external: true } } } as const;

/** O período do bloqueio pedido pela tela: do começo no primeiro dia ao fim no último, no fuso da instituição. */
interface PeriodoPedido {
  diaInteiro: boolean;
  de: string;
  ate: string;
  horaInicio?: string | null;
  horaFim?: string | null;
}

/**
 * Manutenção da agenda (etapa AGENDAS): os feriados cadastrados (os nacionais são calculados) e os bloqueios e
 * ausências, com o histórico. Cada mudança recalcula as linhas dos dias de hoje em diante das agendas atingidas, na
 * mesma transação, e devolve os agendados que ela fecha (para remanejar ou cancelar: a agenda não os muda sozinha).
 */
@Injectable()
export class ManutencaoService {
  /** Relógio do serviço (os testes trocam por um instante fixo). */
  agora: () => Date = () => new Date();

  constructor(
    private readonly vagas: VagasService,
    private readonly agendas: AgendasService,
    private readonly audit: AuditService,
  ) {}

  // ─── Feriados ───────────────────────────────────────────────────────────────

  async feriados(ctx: RequestContext, anoPedido?: number): Promise<FeriadosDoAno> {
    const hoje = this.vagas.hoje(ctx.tenant.timeZone, this.agora());
    const ano = anoPedido ?? Number(hoje.slice(0, 4));
    const rows = await ctx.db.holiday.findMany({
      where: {
        removedAt: null,
        OR: [{ unitId: null }, { unitId: ctx.session.unitId }],
        AND: [{ OR: [{ date: { gte: dataDb(`${ano}-01-01`), lte: dataDb(`${ano}-12-31`) } }, { recurring: true, date: { lt: dataDb(`${ano}-01-01`) } }] }],
      },
      include: INCLUDE_FERIADO,
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const usuarios = await carregarUsuarios(
      ctx.db,
      rows.map((r) => r.createdBy),
    );
    const cadastrados = rows
      .map((r) => {
        const data = r.recurring ? `${ano}-${dataTexto(r.date).slice(5)}` : dataTexto(r.date);
        return dataValida(data) ? feriadoDto(r, usuarios, data) : null;
      })
      .filter((f): f is FeriadoDto => !!f)
      .sort((a, b) => a.data.localeCompare(b.data));
    const calculado = (f: { data: string; nome: string; tipo: TipoFeriado; fecha: boolean }): FeriadoDto => ({
      id: null,
      data: f.data,
      nome: f.nome,
      abrangencia: 'NACIONAL',
      tipo: f.tipo,
      fecha: f.fecha,
      unidade: null,
      recorrente: false,
      criadoPor: null,
      criadoEm: null,
    });
    return {
      ano,
      nacionais: feriadosNacionais(ano).map(calculado),
      sugestoes: pontosFacultativosNacionais(ano).map((f) => ({ ...calculado(f), cadastrado: cadastrados.some((c) => c.data === f.data) })),
      cadastrados,
    };
  }

  /** O feriado da unidade da sessão ou de todas as unidades (o de outra unidade: 404, como o removido). */
  private async feriadoVisivel(db: Db, ctx: RequestContext, id: string) {
    const f = await db.holiday.findFirst({ where: { id, removedAt: null, OR: [{ unitId: null }, { unitId: ctx.session.unitId }] }, include: INCLUDE_FERIADO });
    if (!f) throw notFound('Feriado');
    return f;
  }

  /** Os dias de hoje em diante (até o maior horizonte possível) em que o feriado vale: a data, e no recorrente o mesmo dia e mês dos anos seguintes. */
  private datasDoFeriado(data: string, recorrente: boolean, hoje: string): string[] {
    const limite = somarDias(hoje, LIMITES_GRADE.horizonteMax);
    if (!recorrente) return data >= hoje && data <= limite ? [data] : [];
    const out: string[] = [];
    for (let ano = Number(data.slice(0, 4)); ano <= Number(limite.slice(0, 4)); ano++) {
      const d = `${ano}-${data.slice(5)}`;
      if (dataValida(d) && d >= data && d >= hoje && d <= limite) out.push(d);
    }
    return out;
  }

  /** Recalcula os dias do feriado nas agendas atingidas (todas, ou as da unidade) e lista os agendados da unidade da sessão que ele fecha. */
  private async aplicarFeriado(tx: Tx, ctx: RequestContext, feriado: { id: string; unitId: string | null }, datas: readonly string[], agora: Date) {
    const fuso = ctx.tenant.timeZone;
    const agendas = await tx.schedule.findMany({ where: feriado.unitId ? { unitId: feriado.unitId } : {}, select: { id: true, unitId: true } });
    const unicas = [...new Set(datas)].sort();
    const diasRecalculados = unicas.length
      ? await this.vagas.recalcularDias(tx, { agendaIds: agendas.map((a) => a.id), de: unicas[0]!, ate: unicas.at(-1)!, datas: unicas, fuso, agora })
      : 0;
    // Os afetados das outras unidades ficam na lista de afetados de cada uma: a resposta não mostra pessoas de fora da unidade da sessão.
    const afetados = unicas.length
      ? await this.vagas.afetados(tx, { fuso, agora, unidadeId: ctx.session.unitId, agendaIds: agendas.filter((a) => a.unitId === ctx.session.unitId).map((a) => a.id), datas: unicas, origemId: feriado.id })
      : [];
    return { diasRecalculados, afetados, unidades: [...new Set(agendas.map((a) => a.unitId))] };
  }

  async criarFeriado(
    ctx: RequestContext,
    body: { data: string; nome: string; abrangencia: string; tipo: TipoFeriado; fecha?: boolean; unidadeId?: string | null; recorrente?: boolean },
  ): Promise<ResultadoFeriado> {
    if (body.unidadeId && body.unidadeId !== ctx.session.unitId) throw notFound('Unidade');
    const agora = this.agora();
    const hoje = this.vagas.hoje(ctx.tenant.timeZone, agora);
    const unitId = body.unidadeId ?? null;
    const fecha = body.tipo === 'FERIADO' ? true : (body.fecha ?? true);
    const recorrente = body.recorrente ?? false;
    const r = await ctx.db.$transaction(async (tx) => {
      const repetido = await tx.holiday.findFirst({ where: { date: dataDb(body.data), unitId, removedAt: null }, select: { id: true } });
      if (repetido) throw erro('FERIADO_DUPLICADO', [{ path: 'data', message: ERROS_AGENDA.FERIADO_DUPLICADO.mensagem }]);
      const feriado = await tx.holiday.create({
        data: { date: dataDb(body.data), name: body.nome, scope: body.abrangencia, kind: body.tipo, closes: fecha, unitId, recurring: recorrente, createdBy: ctx.session.userId },
        include: INCLUDE_FERIADO,
      });
      const aplicado = await this.aplicarFeriado(tx, ctx, feriado, this.datasDoFeriado(body.data, recorrente, hoje), agora);
      await this.audit.record(ctx, tx, {
        action: 'agenda.feriado',
        entityType: 'Holiday',
        entityId: feriado.id,
        payload: { acao: 'criado', data: body.data, unidadeId: unitId, abrangencia: body.abrangencia, tipo: body.tipo, fecha, recorrente, diasRecalculados: aplicado.diasRecalculados, afetados: aplicado.afetados.length },
      });
      return { feriado, ...aplicado };
    }, OPCOES_TX);
    for (const u of r.unidades) this.agendas.avisar(ctx, u, null, body.data);
    return this.resultadoFeriado(ctx, r);
  }

  async alterarFeriado(ctx: RequestContext, id: string, body: { nome?: string; tipo?: TipoFeriado; fecha?: boolean; recorrente?: boolean }): Promise<ResultadoFeriado> {
    const agora = this.agora();
    const hoje = this.vagas.hoje(ctx.tenant.timeZone, agora);
    const r = await ctx.db.$transaction(async (tx) => {
      const atual = await this.feriadoVisivel(tx, ctx, id);
      const tipo = body.tipo ?? (atual.kind as TipoFeriado);
      const fecha = tipo === 'FERIADO' ? true : (body.fecha ?? atual.closes);
      const recorrente = body.recorrente ?? atual.recurring;
      const feriado = await tx.holiday.update({
        where: { id },
        data: { ...(body.nome !== undefined ? { name: body.nome } : {}), kind: tipo, closes: fecha, recurring: recorrente, updatedBy: ctx.session.userId, updatedAt: agora },
        include: INCLUDE_FERIADO,
      });
      const data = dataTexto(atual.date);
      const datas = [...this.datasDoFeriado(data, atual.recurring, hoje), ...this.datasDoFeriado(data, recorrente, hoje)];
      const aplicado = await this.aplicarFeriado(tx, ctx, feriado, datas, agora);
      await this.audit.record(ctx, tx, {
        action: 'agenda.feriado',
        entityType: 'Holiday',
        entityId: id,
        payload: {
          acao: 'alterado',
          data,
          unidadeId: atual.unitId,
          antes: { tipo: atual.kind, fecha: atual.closes, recorrente: atual.recurring },
          depois: { tipo, fecha, recorrente },
          diasRecalculados: aplicado.diasRecalculados,
          afetados: aplicado.afetados.length,
        },
      });
      return { feriado, ...aplicado };
    }, OPCOES_TX);
    for (const u of r.unidades) this.agendas.avisar(ctx, u, null, dataTexto(r.feriado.date));
    return this.resultadoFeriado(ctx, r);
  }

  /** Remove o feriado (remoção lógica: fica no histórico), com o motivo na trilha; os dias de hoje em diante reabrem. */
  async removerFeriado(ctx: RequestContext, id: string, body: { motivo: string }): Promise<ResultadoFeriado> {
    const agora = this.agora();
    const hoje = this.vagas.hoje(ctx.tenant.timeZone, agora);
    const r = await ctx.db.$transaction(async (tx) => {
      const atual = await this.feriadoVisivel(tx, ctx, id);
      const feriado = await tx.holiday.update({ where: { id }, data: { removedAt: agora, removedBy: ctx.session.userId }, include: INCLUDE_FERIADO });
      const data = dataTexto(atual.date);
      const aplicado = await this.aplicarFeriado(tx, ctx, feriado, this.datasDoFeriado(data, atual.recurring, hoje), agora);
      await this.audit.record(ctx, tx, {
        action: 'agenda.feriado',
        entityType: 'Holiday',
        entityId: id,
        payload: { acao: 'removido', data, unidadeId: atual.unitId, motivo: body.motivo, diasRecalculados: aplicado.diasRecalculados },
      });
      return { feriado, ...aplicado };
    }, OPCOES_TX);
    for (const u of r.unidades) this.agendas.avisar(ctx, u, null, dataTexto(r.feriado.date));
    return this.resultadoFeriado(ctx, r);
  }

  private async resultadoFeriado(
    ctx: RequestContext,
    r: { feriado: Parameters<typeof feriadoDto>[0]; afetados: Parameters<AgendasService['afetadosDto']>[1]; diasRecalculados: number },
  ): Promise<ResultadoFeriado> {
    const usuarios = await carregarUsuarios(ctx.db, [r.feriado.createdBy]);
    return { feriado: feriadoDto(r.feriado, usuarios), afetados: await this.agendas.afetadosDto(ctx, r.afetados), diasRecalculados: r.diasRecalculados };
  }

  // ─── Bloqueios e ausências ──────────────────────────────────────────────────

  async bloqueios(ctx: RequestContext, filtro: FiltroBloqueios): Promise<BloqueioDto[]> {
    const fuso = ctx.tenant.timeZone;
    const hoje = this.vagas.hoje(fuso, this.agora());
    const and: TenantPrisma.ScheduleBlockWhereInput[] = [{ unitId: ctx.session.unitId }];
    if (!filtro.incluirDesfeitos) and.push({ undoneAt: null });
    if (filtro.escopo) and.push({ scope: filtro.escopo });
    if (filtro.agendaId) {
      // Os que valem para a agenda: o dela, a ausência do profissional dela e o da unidade.
      const agenda = await ctx.db.schedule.findFirst({ where: { id: filtro.agendaId, unitId: ctx.session.unitId }, select: { id: true, professionalId: true } });
      if (!agenda) throw notFound('Agenda');
      and.push({ OR: [{ scope: 'AGENDA', scheduleId: agenda.id }, { scope: 'PROFISSIONAL', professionalId: agenda.professionalId }, { scope: 'UNIDADE' }] });
    }
    if (filtro.profissionalId) and.push({ professionalId: filtro.profissionalId });
    if (filtro.de || filtro.ate) {
      if (filtro.ate) and.push({ startsAt: { lt: instanteLocal(filtro.ate, '24:00', fuso) } });
      if (filtro.de) and.push({ endsAt: { gt: instanteLocal(filtro.de, '00:00', fuso) } });
    } else and.push({ endsAt: { gt: instanteLocal(hoje, '00:00', fuso) } });
    const rows = await ctx.db.scheduleBlock.findMany({ where: { AND: and }, include: INCLUDE_BLOQUEIO, orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }], take: 1000 });
    return this.bloqueiosDto(ctx.db, rows, fuso);
  }

  private async bloqueiosDto(db: Db, rows: readonly BloqueioCompleto[], fuso: string): Promise<BloqueioDto[]> {
    const [usuarios, profissionais] = await Promise.all([carregarUsuarios(db, rows.flatMap((b) => [b.createdBy, b.updatedBy, b.undoneBy])), profissionaisDosBloqueios(db, rows)]);
    return rows.map((b) => bloqueioDto(b, fuso, usuarios, profissionais));
  }

  /** O começo e o fim do período pedido (dia inteiro: da meia-noite do primeiro dia à do dia seguinte ao último). */
  private periodo(p: PeriodoPedido, fuso: string): { inicio: Date; fim: Date } {
    if (p.ate < p.de) throw invalido('ate', 'O último dia é antes do primeiro');
    if (p.diaInteiro) return { inicio: instanteLocal(p.de, '00:00', fuso), fim: instanteLocal(p.ate, '24:00', fuso) };
    if (!p.horaInicio || minutosDoHorario(p.horaInicio) === null || minutosDoHorario(p.horaInicio)! >= 24 * 60) throw invalido('horaInicio', 'Informe a hora de início (HH:MM)');
    if (!p.horaFim || minutosDoHorario(p.horaFim) === null) throw invalido('horaFim', 'Informe a hora de fim (HH:MM)');
    const inicio = instanteLocal(p.de, p.horaInicio, fuso);
    const fim = instanteLocal(p.ate, p.horaFim, fuso);
    if (fim <= inicio) throw invalido('horaFim', 'O fim é antes do começo');
    return { inicio, fim };
  }

  /** As agendas em que o bloqueio vale: a dele, as do profissional na unidade ou todas as da unidade. */
  private async agendasDoBloqueio(db: Db, b: { scope: string; scheduleId: string | null; professionalId: string | null; unitId: string }): Promise<string[]> {
    if (b.scope === 'AGENDA') return b.scheduleId ? [b.scheduleId] : [];
    const rows = await db.schedule.findMany({ where: { unitId: b.unitId, ...(b.scope === 'PROFISSIONAL' ? { professionalId: b.professionalId! } : {}) }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** O retrato do bloqueio no histórico e na trilha: ids, instantes, tipo e o motivo (nenhum dado de paciente). */
  private retrato(b: { scope: string; kind: string; scheduleId: string | null; professionalId: string | null; unitId: string; startsAt: Date; endsAt: Date; allDay: boolean; reason: string }) {
    return {
      escopo: b.scope,
      tipo: b.kind,
      agendaId: b.scheduleId,
      profissionalId: b.professionalId,
      unidadeId: b.unitId,
      diaInteiro: b.allDay,
      inicio: b.startsAt.toISOString(),
      fim: b.endsAt.toISOString(),
      motivo: b.reason,
    };
  }

  async criarBloqueio(
    ctx: RequestContext,
    body: PeriodoPedido & { escopo: EscopoBloqueio; tipo?: TipoBloqueio; agendaId?: string | null; profissionalId?: string | null; motivo: string },
  ): Promise<ResultadoBloqueio> {
    const fuso = ctx.tenant.timeZone;
    const agora = this.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const unitId = ctx.session.unitId;
    let scheduleId: string | null = null;
    let professionalId: string | null = null;
    let tipo: TipoBloqueio = body.tipo ?? 'BLOQUEIO';
    if (body.escopo === 'AGENDA') {
      if (!body.agendaId) throw invalido('agendaId', 'Escolha a agenda');
      const agenda = await ctx.db.schedule.findFirst({ where: { id: body.agendaId, unitId }, select: { id: true } });
      if (!agenda) throw notFound('Agenda');
      scheduleId = agenda.id;
    } else if (body.escopo === 'PROFISSIONAL') {
      if (!body.profissionalId) throw invalido('profissionalId', 'Escolha o profissional');
      if (!body.tipo) throw invalido('tipo', 'Escolha o tipo da ausência');
      tipo = body.tipo;
      const lotacao = await ctx.db.userAssignment.findFirst({ where: { userId: body.profissionalId, unitId }, select: { id: true } });
      if (!lotacao) throw erro('PROFISSIONAL_INVALIDO', [{ path: 'profissionalId', message: 'O profissional não é lotado nesta unidade' }]);
      professionalId = body.profissionalId;
    }
    if (!tipoDoBloqueioValido(body.escopo, tipo))
      throw invalido('tipo', body.escopo === 'PROFISSIONAL' ? `A ausência é ${TIPOS_AUSENCIA.map((t) => t.toLowerCase()).join(', ')}` : 'O bloqueio de agenda ou de unidade é do tipo bloqueio');
    const { inicio, fim } = this.periodo(body, fuso);
    if (body.de < hoje) throw erro('DIA_PASSADO', [{ path: 'de', message: 'O bloqueio começa hoje ou depois: o passado da agenda não muda' }]);
    const r = await ctx.db.$transaction(async (tx) => {
      const b = await tx.scheduleBlock.create({
        data: { scope: body.escopo, kind: tipo, scheduleId, professionalId, unitId, startsAt: inicio, endsAt: fim, allDay: body.diaInteiro, reason: body.motivo, createdBy: ctx.session.userId, createdAt: agora },
        include: INCLUDE_BLOQUEIO,
      });
      await tx.scheduleBlockEvent.create({ data: { blockId: b.id, kind: 'CRIADO', at: agora, userId: ctx.session.userId, data: this.retrato(b) } });
      const agendaIds = await this.agendasDoBloqueio(tx, b);
      const diasRecalculados = await this.vagas.recalcularDias(tx, { agendaIds, de: body.de, ate: body.ate, fuso, agora });
      const afetados = await this.vagas.afetados(tx, { fuso, agora, agendaIds, de: body.de, ate: body.ate, origemId: b.id });
      const { motivo: _m, ...semMotivo } = this.retrato(b);
      await this.audit.record(ctx, tx, { action: 'agenda.bloqueio', entityType: 'ScheduleBlock', entityId: b.id, payload: { acao: 'criado', ...semMotivo, diasRecalculados, afetados: afetados.length } });
      return { b, diasRecalculados, afetados };
    }, OPCOES_TX);
    this.agendas.avisar(ctx, unitId, scheduleId, body.de);
    return this.resultadoBloqueio(ctx, r);
  }

  /** O bloqueio da unidade da sessão (o de outra unidade: 404), com a trava da linha (duas alterações ao mesmo tempo se enfileiram). */
  private async bloqueioDaUnidade(tx: Tx, ctx: RequestContext, id: string) {
    const travado = await tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM schedule_blocks WHERE id = ${id}::uuid AND unit_id = ${ctx.session.unitId}::uuid FOR UPDATE`;
    if (!travado.length) throw notFound('Bloqueio');
    return tx.scheduleBlock.findUniqueOrThrow({ where: { id }, include: INCLUDE_BLOQUEIO });
  }

  async alterarBloqueio(
    ctx: RequestContext,
    id: string,
    body: { tipo?: TipoBloqueio; diaInteiro?: boolean; de?: string; ate?: string; horaInicio?: string | null; horaFim?: string | null; motivo?: string },
  ): Promise<ResultadoBloqueio> {
    const fuso = ctx.tenant.timeZone;
    const agora = this.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const r = await ctx.db.$transaction(async (tx) => {
      const atual = await this.bloqueioDaUnidade(tx, ctx, id);
      if (atual.undoneAt) throw erro('BLOQUEIO_DESFEITO');
      if (atual.endsAt <= agora) throw erro('BLOQUEIO_PASSADO');
      const antes = periodoDoBloqueio(atual, fuso);
      const diaInteiro = body.diaInteiro ?? atual.allDay;
      const pedido: PeriodoPedido = {
        diaInteiro,
        de: body.de ?? antes.de,
        ate: body.ate ?? antes.ate,
        horaInicio: body.horaInicio !== undefined ? body.horaInicio : (antes.horaInicio ?? (diaInteiro ? null : '00:00')),
        horaFim: body.horaFim !== undefined ? body.horaFim : (antes.horaFim ?? (diaInteiro ? null : '24:00')),
      };
      const { inicio, fim } = this.periodo(pedido, fuso);
      const tipo = body.tipo ?? (atual.kind as TipoBloqueio);
      if (!tipoDoBloqueioValido(atual.scope as EscopoBloqueio, tipo)) throw invalido('tipo', 'Tipo que não serve para o escopo do bloqueio');
      const comecou = atual.startsAt <= agora;
      if (comecou) {
        // O que já começou só muda o fim (não para antes de hoje) e o motivo.
        if (inicio.getTime() !== atual.startsAt.getTime() || tipo !== atual.kind) throw erro('BLOQUEIO_PASSADO', [{ path: 'de', message: 'O bloqueio já começou: só o fim e o motivo mudam' }]);
        if (fim < instanteLocal(hoje, '00:00', fuso)) throw erro('BLOQUEIO_PASSADO', [{ path: 'ate', message: 'O fim não vai para antes de hoje' }]);
      } else if (pedido.de < hoje) throw erro('DIA_PASSADO', [{ path: 'de', message: 'O bloqueio começa hoje ou depois: o passado da agenda não muda' }]);
      const b = await tx.scheduleBlock.update({
        where: { id },
        data: { kind: tipo, startsAt: inicio, endsAt: fim, allDay: diaInteiro, reason: body.motivo ?? atual.reason, updatedBy: ctx.session.userId, updatedAt: agora },
        include: INCLUDE_BLOQUEIO,
      });
      const retratoAntes = this.retrato(atual);
      const retratoDepois = this.retrato(b);
      await tx.scheduleBlockEvent.create({ data: { blockId: id, kind: 'ALTERADO', at: agora, userId: ctx.session.userId, data: { antes: retratoAntes, depois: retratoDepois } } });
      const agendaIds = await this.agendasDoBloqueio(tx, b);
      const depois = periodoDoBloqueio(b, fuso);
      const de = antes.de < depois.de ? antes.de : depois.de;
      const ate = antes.ate > depois.ate ? antes.ate : depois.ate;
      const diasRecalculados = await this.vagas.recalcularDias(tx, { agendaIds, de, ate, fuso, agora });
      const afetados = await this.vagas.afetados(tx, { fuso, agora, agendaIds, de: depois.de, ate: depois.ate, origemId: id });
      await this.audit.record(ctx, tx, {
        action: 'agenda.bloqueio',
        entityType: 'ScheduleBlock',
        entityId: id,
        payload: {
          acao: 'alterado',
          antes: { tipo: retratoAntes.tipo, inicio: retratoAntes.inicio, fim: retratoAntes.fim, diaInteiro: retratoAntes.diaInteiro },
          depois: { tipo: retratoDepois.tipo, inicio: retratoDepois.inicio, fim: retratoDepois.fim, diaInteiro: retratoDepois.diaInteiro },
          diasRecalculados,
          afetados: afetados.length,
        },
      });
      return { b, diasRecalculados, afetados, de };
    }, OPCOES_TX);
    this.agendas.avisar(ctx, ctx.session.unitId, r.b.scheduleId, r.de);
    return this.resultadoBloqueio(ctx, r);
  }

  /** Desfaz o bloqueio (fica no histórico): os dias de hoje em diante reabrem; os que passaram ficam como estavam. */
  async desfazerBloqueio(ctx: RequestContext, id: string, body: { motivo: string }): Promise<ResultadoBloqueio> {
    const fuso = ctx.tenant.timeZone;
    const agora = this.agora();
    const r = await ctx.db.$transaction(async (tx) => {
      const atual = await this.bloqueioDaUnidade(tx, ctx, id);
      if (atual.undoneAt) throw erro('BLOQUEIO_DESFEITO');
      if (atual.endsAt <= agora) throw erro('BLOQUEIO_PASSADO');
      const b = await tx.scheduleBlock.update({ where: { id }, data: { undoneAt: agora, undoneBy: ctx.session.userId, undoReason: body.motivo }, include: INCLUDE_BLOQUEIO });
      await tx.scheduleBlockEvent.create({ data: { blockId: id, kind: 'DESFEITO', at: agora, userId: ctx.session.userId, data: { motivo: body.motivo } } });
      const agendaIds = await this.agendasDoBloqueio(tx, b);
      const periodo = periodoDoBloqueio(b, fuso);
      const diasRecalculados = await this.vagas.recalcularDias(tx, { agendaIds, de: periodo.de, ate: periodo.ate, fuso, agora });
      const afetados = await this.vagas.afetados(tx, { fuso, agora, agendaIds, de: periodo.de, ate: periodo.ate, origemId: id });
      await this.audit.record(ctx, tx, {
        action: 'agenda.bloqueio',
        entityType: 'ScheduleBlock',
        entityId: id,
        payload: { acao: 'desfeito', inicio: b.startsAt.toISOString(), fim: b.endsAt.toISOString(), motivo: body.motivo, diasRecalculados },
      });
      return { b, diasRecalculados, afetados, de: periodo.de };
    }, OPCOES_TX);
    this.agendas.avisar(ctx, ctx.session.unitId, r.b.scheduleId, r.de);
    return this.resultadoBloqueio(ctx, r);
  }

  private async resultadoBloqueio(ctx: RequestContext, r: { b: BloqueioCompleto; diasRecalculados: number; afetados: Parameters<AgendasService['afetadosDto']>[1] }): Promise<ResultadoBloqueio> {
    const [bloqueio] = await this.bloqueiosDto(ctx.db, [r.b], ctx.tenant.timeZone);
    return { bloqueio: bloqueio!, afetados: await this.agendas.afetadosDto(ctx, r.afetados), diasRecalculados: r.diasRecalculados };
  }

  async historicoDoBloqueio(ctx: RequestContext, id: string): Promise<EventoDoBloqueio[]> {
    const b = await ctx.db.scheduleBlock.findFirst({ where: { id, unitId: ctx.session.unitId }, select: { id: true } });
    if (!b) throw notFound('Bloqueio');
    const eventos = await ctx.db.scheduleBlockEvent.findMany({ where: { blockId: id }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
    const usuarios = await carregarUsuarios(
      ctx.db,
      eventos.map((e) => e.userId),
    );
    return eventos.map((e) => ({
      tipo: e.kind as EventoDoBloqueio['tipo'],
      em: e.at.toISOString(),
      usuario: e.userId ? (usuarios.get(e.userId) ?? { id: e.userId, nome: '' }) : null,
      dados: (e.data ?? {}) as Record<string, unknown>,
    }));
  }
}
