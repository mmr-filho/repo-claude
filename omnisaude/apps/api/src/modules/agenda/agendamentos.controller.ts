import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type {
  AgendamentosDoPaciente,
  ComprovanteAgendamento,
  DetalheAgendamento,
  EventoDoAgendamento,
  ItemListaEspera,
  LinhaAbsenteismo,
  ListaAgendamentos,
  ResultadoBaixaDeFaltas,
  ResultadoCancelamento,
  ResultadoChegada,
  ResultadoLote,
  ResultadoRemarcacao,
} from '@omnisaude/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { zv } from '../../core/zod';
import {
  absenteismoSchema,
  baixaDeFaltasSchema,
  cancelarLoteSchema,
  cancelarSchema,
  comprovanteSchema,
  confirmarSchema,
  desfazerFaltaSchema,
  encaixeSchema,
  filtroAgendamentosSchema,
  listaEsperaFiltroSchema,
  marcarSchema,
  novoItemListaEsperaSchema,
  remanejarLoteSchema,
  remarcarSchema,
  type EncaixeEntrada,
  type FiltroAgendamentosEntrada,
  type MarcarEntrada,
  type RemarcarEntrada,
} from './agendamentos.schemas';
import { AgendamentosService } from './agendamentos.service';
import { ListaEsperaService } from './lista-espera.service';
import { LotesService } from './lotes.service';

/**
 * Os agendamentos (docs/AGENDA.md, seção 8.2): a lista, marcar, as ações (confirmar, cancelar, falta, desfazer a falta,
 * chegada, remarcar), o histórico, o comprovante, a baixa de faltas, o encaixe, os lotes, os da pessoa, a lista de espera
 * e o absenteísmo. Tudo na unidade da sessão: o agendamento ou a agenda de outra unidade responde 404.
 */
@Controller('agenda')
export class AgendamentosController {
  constructor(
    private readonly agendamentos: AgendamentosService,
    private readonly lotes: LotesService,
    private readonly listaEspera: ListaEsperaService,
  ) {}

  @Get('agendamentos')
  @RequirePermission('agenda.ler')
  lista(@Ctx() ctx: RequestContext, @Query(zv(filtroAgendamentosSchema)) q: FiltroAgendamentosEntrada): Promise<ListaAgendamentos> {
    return this.agendamentos.lista(ctx, q);
  }

  @Post('agendamentos')
  @RequirePermission('agenda.marcar')
  async marcar(@Ctx() ctx: RequestContext, @Body(zv(marcarSchema)) b: MarcarEntrada): Promise<DetalheAgendamento> {
    const g = await this.agendamentos.marcar(
      ctx,
      { agendaId: b.agendaId, pacienteId: b.pacienteId, inicio: b.inicio, tipo: b.tipo, solicitanteId: b.solicitanteId, canal: b.canal ?? 'RECEPCAO', observacao: b.observacao, listaEsperaId: b.listaEsperaId },
      { unidadeId: ctx.session.unitId },
    );
    return this.agendamentos.detalhe(ctx, g.id);
  }

  @Get('agendamentos/:id')
  @RequirePermission('agenda.ler')
  detalhe(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string): Promise<DetalheAgendamento> {
    return this.agendamentos.detalhe(ctx, id);
  }

  @Post('agendamentos/:id/confirmar')
  @HttpCode(200)
  @RequirePermission('agenda.marcar')
  async confirmar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(confirmarSchema)) b: z.infer<typeof confirmarSchema>): Promise<DetalheAgendamento> {
    await this.agendamentos.confirmar(ctx, id, b.canal ?? 'RECEPCAO', { unidadeId: ctx.session.unitId });
    return this.agendamentos.detalhe(ctx, id);
  }

  @Post('agendamentos/:id/cancelar')
  @HttpCode(200)
  @RequirePermission('agenda.marcar')
  async cancelar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(cancelarSchema)) b: z.infer<typeof cancelarSchema>): Promise<ResultadoCancelamento> {
    const r = await this.agendamentos.cancelar(ctx, id, { motivo: b.motivo, canal: b.canal }, { unidadeId: ctx.session.unitId });
    return { agendamento: await this.agendamentos.detalhe(ctx, id), ofertadaA: await this.agendamentos.itemListaEspera(ctx, r.ofertadaA) };
  }

  @Post('agendamentos/:id/falta')
  @HttpCode(200)
  @RequirePermission('agenda.marcar')
  async falta(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string): Promise<DetalheAgendamento> {
    await this.agendamentos.falta(ctx, id, { unidadeId: ctx.session.unitId });
    return this.agendamentos.detalhe(ctx, id);
  }

  @Post('agendamentos/:id/desfazer-falta')
  @HttpCode(200)
  @RequirePermission('agenda.marcar')
  async desfazerFalta(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(desfazerFaltaSchema)) b: z.infer<typeof desfazerFaltaSchema>): Promise<DetalheAgendamento> {
    await this.agendamentos.desfazerFalta(ctx, id, b.motivo);
    return this.agendamentos.detalhe(ctx, id);
  }

  @Post('agendamentos/:id/chegada')
  @HttpCode(200)
  @RequirePermission('agenda.marcar')
  async chegada(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string): Promise<ResultadoChegada> {
    const r = await this.agendamentos.chegada(ctx, id);
    return { agendamento: await this.agendamentos.detalhe(ctx, id), atendimentoId: r.atendimentoId, jaRegistrada: r.jaRegistrada };
  }

  @Post('agendamentos/:id/remarcar')
  @RequirePermission('agenda.marcar')
  async remarcar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(remarcarSchema)) b: RemarcarEntrada): Promise<ResultadoRemarcacao> {
    const r = await this.agendamentos.remarcar(
      ctx,
      id,
      { agendaId: b.agendaId, inicio: b.inicio, tipo: b.tipo, solicitanteId: b.solicitanteId, motivo: b.motivo, canal: b.canal, observacao: b.observacao === undefined ? undefined : b.observacao || null },
      { unidadeId: ctx.session.unitId },
    );
    const [anterior, novo] = await this.agendamentos.detalhes(ctx, [r.anteriorId, r.novo.id]);
    return { anterior: anterior!, novo: novo! };
  }

  @Get('agendamentos/:id/historico')
  @RequirePermission('agenda.ler')
  historico(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string): Promise<EventoDoAgendamento[]> {
    return this.agendamentos.historico(ctx, id);
  }

  /** Os dados da página de impressão; com `formato=pdf`, o PDF pronto (o mesmo conteúdo). */
  @Get('agendamentos/:id/comprovante')
  @RequirePermission('agenda.ler')
  async comprovante(
    @Ctx() ctx: RequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(zv(comprovanteSchema)) q: z.infer<typeof comprovanteSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ComprovanteAgendamento | StreamableFile> {
    const { dados, pdf } = await this.agendamentos.comprovante(ctx, id, q.formato);
    if (!pdf) return dados;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="comprovante-${dados.codigo}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(pdf);
  }

  @Post('faltas')
  @HttpCode(200)
  @RequirePermission('agenda.marcar')
  baixaDeFaltas(@Ctx() ctx: RequestContext, @Body(zv(baixaDeFaltasSchema)) b: z.infer<typeof baixaDeFaltasSchema>): Promise<ResultadoBaixaDeFaltas> {
    return this.agendamentos.baixaDeFaltas(ctx, b);
  }

  @Post('encaixes')
  @RequirePermission('agenda.encaixar')
  async encaixe(@Ctx() ctx: RequestContext, @Body(zv(encaixeSchema)) b: EncaixeEntrada): Promise<DetalheAgendamento> {
    const g = await this.agendamentos.encaixar(ctx, b);
    return this.agendamentos.detalhe(ctx, g.id);
  }

  @Post('lotes/remanejar')
  @HttpCode(200)
  @RequirePermission('agenda.gerir', 'agenda.marcar')
  remanejar(@Ctx() ctx: RequestContext, @Body(zv(remanejarLoteSchema)) b: z.infer<typeof remanejarLoteSchema>): Promise<ResultadoLote> {
    return this.lotes.remanejar(ctx, b);
  }

  @Post('lotes/cancelar')
  @HttpCode(200)
  @RequirePermission('agenda.gerir', 'agenda.marcar')
  cancelarLote(@Ctx() ctx: RequestContext, @Body(zv(cancelarLoteSchema)) b: z.infer<typeof cancelarLoteSchema>): Promise<ResultadoLote> {
    return this.lotes.cancelar(ctx, b);
  }

  @Get('pacientes/:pacienteId/agendamentos')
  @RequirePermission('agenda.ler')
  doPaciente(@Ctx() ctx: RequestContext, @Param('pacienteId', ParseUUIDPipe) pacienteId: string): Promise<AgendamentosDoPaciente> {
    return this.agendamentos.doPaciente(ctx, pacienteId);
  }

  @Get('lista-espera')
  @RequirePermission('agenda.ler')
  listaEsperaDaUnidade(@Ctx() ctx: RequestContext, @Query(zv(listaEsperaFiltroSchema)) q: z.infer<typeof listaEsperaFiltroSchema>): Promise<ItemListaEspera[]> {
    return this.listaEspera.listar(ctx, q.situacao);
  }

  @Post('lista-espera')
  @RequirePermission('agenda.marcar')
  incluirNaListaEspera(@Ctx() ctx: RequestContext, @Body(zv(novoItemListaEsperaSchema)) b: z.infer<typeof novoItemListaEsperaSchema>): Promise<ItemListaEspera> {
    return this.listaEspera.incluir(ctx, b);
  }

  @Post('lista-espera/:id/desistir')
  @HttpCode(200)
  @RequirePermission('agenda.marcar')
  desistir(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string): Promise<ItemListaEspera> {
    return this.listaEspera.desistir(ctx, id);
  }

  @Get('absenteismo')
  @RequirePermission('agenda.ler')
  absenteismo(@Ctx() ctx: RequestContext, @Query(zv(absenteismoSchema)) q: z.infer<typeof absenteismoSchema>): Promise<LinhaAbsenteismo[]> {
    return this.agendamentos.absenteismo(ctx, q.de, q.ate);
  }
}
