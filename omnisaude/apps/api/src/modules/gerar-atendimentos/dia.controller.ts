import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import type { DiaDeAtendimentos, PreviaFechamento, ResultadoChegadaEmLote, ResultadoFechamento } from '@omnisaude/shared';
import type { z } from 'zod';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { zv } from '../../core/zod';
import { chegadaEmLoteSchema, fecharDiaSchema, filtroDiaSchema, filtroFechamentoSchema, type ChegadaEmLoteEntrada, type FecharDiaEntrada, type FiltroDiaEntrada } from './dia.schemas';
import { DiaService } from './dia.service';

/**
 * Gerar Atendimentos (Fase 1, entrega 3; docs/ATENDIMENTO.md, seção 5.2): o dia, a chegada em lote e o fechamento do
 * dia, na unidade da sessão. Convive com o AtendimentoController no prefixo `atendimento` (nenhum dos dois tem rota
 * `/atendimento/:id` de um segmento só). Sem o acadêmico.
 */
@Controller('atendimento')
export class DiaController {
  constructor(private readonly dia: DiaService) {}

  @Get('dia')
  @RequirePermission('atendimento.gerar')
  doDia(@Ctx() ctx: RequestContext, @Query(zv(filtroDiaSchema)) f: FiltroDiaEntrada): Promise<DiaDeAtendimentos> {
    return this.dia.dia(ctx, f);
  }

  @Post('dia/chegadas')
  @HttpCode(200)
  @RequirePermission('atendimento.gerar')
  chegadas(@Ctx() ctx: RequestContext, @Body(zv(chegadaEmLoteSchema)) b: ChegadaEmLoteEntrada): Promise<ResultadoChegadaEmLote> {
    return this.dia.chegadas(ctx, b.agendamentoIds);
  }

  @Get('dia/fechamento')
  @RequirePermission('atendimento.gerar')
  previa(@Ctx() ctx: RequestContext, @Query(zv(filtroFechamentoSchema)) f: z.infer<typeof filtroFechamentoSchema>): Promise<PreviaFechamento> {
    return this.dia.previa(ctx, f.data);
  }

  @Post('dia/fechamento')
  @HttpCode(200)
  @RequirePermission('atendimento.gerar')
  fechar(@Ctx() ctx: RequestContext, @Body(zv(fecharDiaSchema)) b: FecharDiaEntrada): Promise<ResultadoFechamento> {
    return this.dia.fechar(ctx, b.data);
  }
}
