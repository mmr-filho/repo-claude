import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { FiltroAgendas } from '@omnisaude/shared';
import type { z } from 'zod';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { zv } from '../../core/zod';
import {
  alterarAgendaSchema,
  alterarTipoVagaSchema,
  alterarUnidadeSolicitanteSchema,
  copiarSchema,
  encerrarSchema,
  filtroAgendasSchema,
  novaAgendaSchema,
  novaUnidadeSolicitanteSchema,
  novaVersaoSchema,
  novoTipoVagaSchema,
  previaSchema,
  reabrirSchema,
} from './agenda.schemas';
import { AgendasService } from './agendas.service';

/** Gerar agenda: agendas, versões da grade, prévia, tipos de vaga e unidades solicitantes (docs/AGENDA.md, seção 8.1). */
@Controller('agenda')
export class AgendasController {
  constructor(private readonly agendas: AgendasService) {}

  @Get('agendas')
  @RequirePermission('agenda.ler')
  listar(@Ctx() ctx: RequestContext, @Query(zv(filtroAgendasSchema)) q: z.infer<typeof filtroAgendasSchema>) {
    return this.agendas.listar(ctx, q as FiltroAgendas);
  }

  @Post('agendas')
  @RequirePermission('agenda.gerir')
  criar(@Ctx() ctx: RequestContext, @Body(zv(novaAgendaSchema)) body: z.infer<typeof novaAgendaSchema>) {
    return this.agendas.criar(ctx, body);
  }

  @Get('agendas/:id')
  @RequirePermission('agenda.ler')
  detalhe(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.agendas.detalhe(ctx, id);
  }

  @Patch('agendas/:id')
  @RequirePermission('agenda.gerir')
  alterar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(alterarAgendaSchema)) body: z.infer<typeof alterarAgendaSchema>) {
    return this.agendas.alterar(ctx, id, body);
  }

  @Post('agendas/:id/versoes')
  @RequirePermission('agenda.gerir')
  novaVersao(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(novaVersaoSchema)) body: z.infer<typeof novaVersaoSchema>) {
    return this.agendas.novaVersao(ctx, id, body);
  }

  @Post('agendas/:id/encerrar')
  @HttpCode(200)
  @RequirePermission('agenda.gerir')
  encerrar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(encerrarSchema)) body: z.infer<typeof encerrarSchema>) {
    return this.agendas.encerrar(ctx, id, body);
  }

  @Post('agendas/:id/reabrir')
  @HttpCode(200)
  @RequirePermission('agenda.gerir')
  reabrir(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(reabrirSchema)) body: z.infer<typeof reabrirSchema>) {
    return this.agendas.reabrir(ctx, id, body);
  }

  @Post('agendas/:id/copiar')
  @RequirePermission('agenda.gerir')
  copiar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(copiarSchema)) body: z.infer<typeof copiarSchema>) {
    return this.agendas.copiar(ctx, id, body);
  }

  @Post('previa')
  @HttpCode(200)
  @RequirePermission('agenda.gerir')
  previa(@Ctx() ctx: RequestContext, @Body(zv(previaSchema)) body: z.infer<typeof previaSchema>) {
    return this.agendas.previa(ctx, body);
  }

  @Get('tipos-vaga')
  @RequirePermission('agenda.ler')
  tiposDeVaga(@Ctx() ctx: RequestContext) {
    return this.agendas.tiposDeVaga(ctx);
  }

  @Post('tipos-vaga')
  @RequirePermission('agenda.gerir')
  criarTipoDeVaga(@Ctx() ctx: RequestContext, @Body(zv(novoTipoVagaSchema)) body: z.infer<typeof novoTipoVagaSchema>) {
    return this.agendas.criarTipoDeVaga(ctx, body);
  }

  @Patch('tipos-vaga/:codigo')
  @RequirePermission('agenda.gerir')
  alterarTipoDeVaga(@Ctx() ctx: RequestContext, @Param('codigo') codigo: string, @Body(zv(alterarTipoVagaSchema)) body: z.infer<typeof alterarTipoVagaSchema>) {
    return this.agendas.alterarTipoDeVaga(ctx, codigo.toUpperCase().slice(0, 30), body);
  }

  @Get('unidades-solicitantes')
  @RequirePermission('agenda.ler')
  unidadesSolicitantes(@Ctx() ctx: RequestContext) {
    return this.agendas.unidadesSolicitantes(ctx);
  }

  @Post('unidades-solicitantes')
  @RequirePermission('agenda.gerir')
  criarUnidadeSolicitante(@Ctx() ctx: RequestContext, @Body(zv(novaUnidadeSolicitanteSchema)) body: z.infer<typeof novaUnidadeSolicitanteSchema>) {
    return this.agendas.criarUnidadeSolicitante(ctx, body);
  }

  @Patch('unidades-solicitantes/:id')
  @RequirePermission('agenda.gerir')
  alterarUnidadeSolicitante(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(alterarUnidadeSolicitanteSchema)) body: z.infer<typeof alterarUnidadeSolicitanteSchema>) {
    return this.agendas.alterarUnidadeSolicitante(ctx, id, body);
  }
}
