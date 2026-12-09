import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { instanteLocal, roleHasPermission, type ListaAfetados, type VagaLivre } from '@omnisaude/shared';
import type { z } from 'zod';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { notFound } from '../../core/errors';
import { zv } from '../../core/zod';
import { diasSchema, filtroAfetadosSchema, vagasDoDiaSchema, vagasLivresSchema } from './agenda.schemas';
import { AgendasService } from './agendas.service';
import { VagasService } from './vagas.service';

/** As vagas: um dia da agenda, o calendário, o próximo horário livre e os agendados afetados (docs/AGENDA.md, seção 8.1). */
@Controller('agenda')
export class VagasController {
  constructor(
    private readonly vagas: VagasService,
    private readonly agendas: AgendasService,
  ) {}

  @Get('agendas/:id/vagas')
  @RequirePermission('agenda.ler')
  vagasDoDia(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query(zv(vagasDoDiaSchema)) q: z.infer<typeof vagasDoDiaSchema>) {
    return this.vagas.vagasDoDia(ctx.db, {
      agendaId: id,
      data: q.data,
      unidadeId: ctx.session.unitId,
      fuso: ctx.tenant.timeZone,
      agora: this.agendas.agora(),
      podeMarcar: roleHasPermission(ctx.session.role, 'agenda.marcar'),
    });
  }

  @Get('agendas/:id/dias')
  @RequirePermission('agenda.ler')
  dias(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query(zv(diasSchema)) q: z.infer<typeof diasSchema>) {
    return this.vagas.diasDaAgenda(ctx.db, { agendaId: id, de: q.de, ate: q.ate, unidadeId: ctx.session.unitId, fuso: ctx.tenant.timeZone, agora: this.agendas.agora() });
  }

  @Get('vagas-livres')
  @RequirePermission('agenda.ler')
  async vagasLivres(@Ctx() ctx: RequestContext, @Query(zv(vagasLivresSchema)) q: z.infer<typeof vagasLivresSchema>): Promise<VagaLivre[]> {
    const fuso = ctx.tenant.timeZone;
    const agendas = q.agendaId
      ? [await this.vagas.carregarAgenda(ctx.db, q.agendaId, fuso, ctx.session.unitId)]
      : await this.vagas.carregarAgendas(
          ctx.db,
          { unitId: ctx.session.unitId, active: true, ...(q.cbo ? { cbo: q.cbo } : {}), ...(q.profissionalId ? { professionalId: q.profissionalId } : {}) },
          fuso,
        );
    const aPartirDe = q.aPartirDe ? (/^\d{4}-\d{2}-\d{2}$/.test(q.aPartirDe) ? instanteLocal(q.aPartirDe, '00:00', fuso) : new Date(q.aPartirDe)) : null;
    const livres = await this.vagas.vagasLivres(ctx.db, {
      agendas,
      tipo: q.tipo,
      solicitanteId: q.solicitanteId ?? ctx.session.unitId,
      pacienteId: q.pacienteId ?? null,
      aPartirDe,
      limite: q.limite ?? 10,
      fuso,
      agora: this.agendas.agora(),
    });
    return livres.map(({ agenda, data, inicio, rotulo, ficha, posicao }) => ({ agenda, data, inicio, rotulo, ficha, posicao }));
  }

  @Get('afetados')
  @RequirePermission('agenda.ler')
  async afetados(@Ctx() ctx: RequestContext, @Query(zv(filtroAfetadosSchema)) q: z.infer<typeof filtroAfetadosSchema>): Promise<ListaAfetados> {
    if (q.agendaId && !(await ctx.db.schedule.findFirst({ where: { id: q.agendaId, unitId: ctx.session.unitId }, select: { id: true } }))) throw notFound('Agenda');
    const calculados = await this.vagas.afetados(ctx.db, {
      fuso: ctx.tenant.timeZone,
      agora: this.agendas.agora(),
      unidadeId: ctx.session.unitId,
      agendaIds: q.agendaId ? [q.agendaId] : undefined,
      profissionalId: q.profissionalId,
      de: q.de,
      ate: q.ate,
    });
    const afetados = await this.agendas.afetadosDto(ctx, calculados);
    return { afetados, total: afetados.length };
  }
}
