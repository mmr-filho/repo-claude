import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { DetalheEncaminhamento, ListaEncaminhamentos, ResultadoEncaminhamento } from '@omnisaude/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { zv } from '../../core/zod';
import {
  acompanhamentoSchema,
  agendarEncaminhamentoSchema,
  cancelarEncaminhamentoSchema,
  filtroEncaminhamentosSchema,
  novoEncaminhamentoSchema,
  type AcompanhamentoEntrada,
  type AgendarEncaminhamentoEntrada,
  type FiltroEncaminhamentosEntrada,
  type NovoEncaminhamentoEntrada,
} from './encaminhamentos.schemas';
import { EncaminhamentosService } from './encaminhamentos.service';

/**
 * Os encaminhamentos (docs/ATENDIMENTO.md, seção 5.2): a lista e a busca, encaminhar no atendimento aberto, o detalhe,
 * agendar o interno, acompanhar o externo, cancelar e a guia de referência. Tudo na unidade da sessão (a que encaminhou
 * ou, no interno, a das agendas); o de outra unidade responde 404. Sem o acadêmico.
 */
@Controller('encaminhamentos')
export class EncaminhamentosController {
  constructor(private readonly encaminhamentos: EncaminhamentosService) {}

  @Get()
  @RequirePermission('encaminhamento.ler', 'encaminhamento.registrar')
  lista(@Ctx() ctx: RequestContext, @Query(zv(filtroEncaminhamentosSchema)) f: FiltroEncaminhamentosEntrada): Promise<ListaEncaminhamentos> {
    return this.encaminhamentos.lista(ctx, f);
  }

  @Post()
  @RequirePermission('encaminhamento.registrar')
  criar(@Ctx() ctx: RequestContext, @Body(zv(novoEncaminhamentoSchema)) b: NovoEncaminhamentoEntrada): Promise<ResultadoEncaminhamento> {
    return this.encaminhamentos.criar(ctx, b);
  }

  @Get(':id')
  @RequirePermission('encaminhamento.ler', 'encaminhamento.registrar')
  detalhe(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string): Promise<DetalheEncaminhamento> {
    return this.encaminhamentos.detalhe(ctx, id);
  }

  @Post(':id/agendar')
  @HttpCode(200)
  @RequirePermission('encaminhamento.registrar', 'agenda.marcar')
  agendar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(agendarEncaminhamentoSchema)) b: AgendarEncaminhamentoEntrada): Promise<ResultadoEncaminhamento> {
    return this.encaminhamentos.agendar(ctx, id, b);
  }

  @Post(':id/acompanhamento')
  @HttpCode(200)
  @RequirePermission('encaminhamento.acompanhar')
  acompanhar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(acompanhamentoSchema)) b: AcompanhamentoEntrada): Promise<DetalheEncaminhamento> {
    return this.encaminhamentos.acompanhar(ctx, id, b);
  }

  @Post(':id/cancelar')
  @HttpCode(200)
  @RequirePermission('encaminhamento.registrar', 'encaminhamento.acompanhar')
  cancelar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(cancelarEncaminhamentoSchema)) b: z.infer<typeof cancelarEncaminhamentoSchema>): Promise<DetalheEncaminhamento> {
    return this.encaminhamentos.cancelar(ctx, id, b.motivo);
  }

  /** O PDF (inline), com o sha256 no cabeçalho X-Documento-Sha256 (o evento GUIA_IMPRESSA e a trilha guardam). */
  @Post(':id/guia')
  @HttpCode(200)
  @RequirePermission('encaminhamento.ler', 'encaminhamento.registrar')
  async guia(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const d = await this.encaminhamentos.guia(ctx, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${d.arquivo}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Documento-Sha256', d.sha256);
    return new StreamableFile(d.pdf);
  }
}
