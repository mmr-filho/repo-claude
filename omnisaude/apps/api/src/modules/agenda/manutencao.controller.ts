import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { FiltroBloqueios } from '@omnisaude/shared';
import type { z } from 'zod';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { zv } from '../../core/zod';
import { alterarBloqueioSchema, alterarFeriadoSchema, desfazerSchema, feriadosSchema, filtroBloqueiosSchema, novoBloqueioSchema, novoFeriadoSchema, removerSchema } from './agenda.schemas';
import { ManutencaoService } from './manutencao.service';

/** Manutenção da agenda: feriados, bloqueios e ausências, com o histórico (docs/AGENDA.md, seção 8.1). */
@Controller('agenda')
export class ManutencaoController {
  constructor(private readonly manutencao: ManutencaoService) {}

  @Get('feriados')
  @RequirePermission('agenda.ler')
  feriados(@Ctx() ctx: RequestContext, @Query(zv(feriadosSchema)) q: z.infer<typeof feriadosSchema>) {
    return this.manutencao.feriados(ctx, q.ano);
  }

  @Post('feriados')
  @RequirePermission('agenda.gerir')
  criarFeriado(@Ctx() ctx: RequestContext, @Body(zv(novoFeriadoSchema)) body: z.infer<typeof novoFeriadoSchema>) {
    return this.manutencao.criarFeriado(ctx, body as Parameters<ManutencaoService['criarFeriado']>[1]);
  }

  @Patch('feriados/:id')
  @RequirePermission('agenda.gerir')
  alterarFeriado(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(alterarFeriadoSchema)) body: z.infer<typeof alterarFeriadoSchema>) {
    return this.manutencao.alterarFeriado(ctx, id, body as Parameters<ManutencaoService['alterarFeriado']>[2]);
  }

  @Post('feriados/:id/remover')
  @HttpCode(200)
  @RequirePermission('agenda.gerir')
  removerFeriado(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(removerSchema)) body: z.infer<typeof removerSchema>) {
    return this.manutencao.removerFeriado(ctx, id, body);
  }

  @Get('bloqueios')
  @RequirePermission('agenda.ler')
  bloqueios(@Ctx() ctx: RequestContext, @Query(zv(filtroBloqueiosSchema)) q: z.infer<typeof filtroBloqueiosSchema>) {
    return this.manutencao.bloqueios(ctx, q as FiltroBloqueios);
  }

  @Post('bloqueios')
  @RequirePermission('agenda.gerir')
  criarBloqueio(@Ctx() ctx: RequestContext, @Body(zv(novoBloqueioSchema)) body: z.infer<typeof novoBloqueioSchema>) {
    return this.manutencao.criarBloqueio(ctx, body as Parameters<ManutencaoService['criarBloqueio']>[1]);
  }

  @Patch('bloqueios/:id')
  @RequirePermission('agenda.gerir')
  alterarBloqueio(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(alterarBloqueioSchema)) body: z.infer<typeof alterarBloqueioSchema>) {
    return this.manutencao.alterarBloqueio(ctx, id, body as Parameters<ManutencaoService['alterarBloqueio']>[2]);
  }

  @Post('bloqueios/:id/desfazer')
  @HttpCode(200)
  @RequirePermission('agenda.gerir')
  desfazerBloqueio(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(desfazerSchema)) body: z.infer<typeof desfazerSchema>) {
    return this.manutencao.desfazerBloqueio(ctx, id, body);
  }

  @Get('bloqueios/:id/historico')
  @RequirePermission('agenda.ler')
  historico(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.manutencao.historicoDoBloqueio(ctx, id);
  }
}
