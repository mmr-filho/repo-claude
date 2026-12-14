import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import {
  CABECALHOS_EXPORTACAO,
  consultaFixosSchema,
  consultaHistoricoSchema,
  consultaModelosSchema,
  consultaOpcoesSchema,
  LISTAS_OPCOES,
  pedidoAlterarModeloSchema,
  pedidoCompartilharModeloSchema,
  pedidoCriarModeloSchema,
  pedidoDuplicarModeloSchema,
  pedidoExecutarFixoSchema,
  pedidoExecutarModeloSchema,
  pedidoExecutarSchema,
  pedidoExportarFixoSchema,
  pedidoExportarModeloSchema,
  pedidoExportarSchema,
  pedidoMontarIaSchema,
  type ListaOpcoes,
  type PedidoAlterarModelo,
  type PedidoCompartilharModelo,
  type PedidoCriarModelo,
  type PedidoDuplicarModelo,
  type PedidoExecutar,
  type PedidoExecutarFixo,
  type PedidoExecutarModelo,
  type PedidoExportar,
  type PedidoExportarFixo,
  type PedidoExportarModelo,
  type PedidoMontarIa,
} from '@omnisaude/shared/relatorios';
import type { Response } from 'express';
import { z } from 'zod';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { ModuloAtivo } from '../../core/modulo.guard';
import { zv } from '../../core/zod';
import { IaRelatoriosService } from './ia/ia.service';
import { ModelosRelatorios } from './modelos.service';
import { RelatoriosService, type ArquivoRelatorio } from './relatorios.service';

const listaSchema = z.enum(LISTAS_OPCOES);

/** O arquivo da exportação: tipo, nome para baixar, linhas e o id da execução nos cabeçalhos. */
function arquivo(res: Response, a: ArquivoRelatorio): StreamableFile {
  res.setHeader('Content-Type', a.tipo);
  res.setHeader('Content-Disposition', `attachment; filename="${a.nome}"`);
  res.setHeader(CABECALHOS_EXPORTACAO.linhas, String(a.linhas));
  res.setHeader(CABECALHOS_EXPORTACAO.execucao, a.execucaoId);
  return new StreamableFile(a.conteudo);
}

/**
 * Relatórios (docs/RELATORIOS.md, "Rotas da API"; ROTAS_RELATORIOS): todas com o módulo "relatorios" ligado na
 * instituição (403 MODULO_DESLIGADO). A permissão da rota é "qualquer uma"; a conferência a mais da exportação
 * (`exigeTambem`), a fonte, os campos e o escopo ficam no serviço. As ações respondem 200; criar e duplicar, 201;
 * excluir, 204.
 */
@Controller('relatorios')
@ModuloAtivo('relatorios')
export class RelatoriosController {
  constructor(
    private readonly relatorios: RelatoriosService,
    private readonly modelos: ModelosRelatorios,
    private readonly ia: IaRelatoriosService,
  ) {}

  @Get('catalogo')
  @RequirePermission('relatorios.ler', 'relatorios.personalizar')
  catalogo(@Ctx() ctx: RequestContext) {
    return this.relatorios.catalogo(ctx);
  }

  @Get('opcoes/:lista')
  @RequirePermission('relatorios.ler', 'relatorios.personalizar')
  opcoes(@Ctx() ctx: RequestContext, @Param('lista', zv(listaSchema)) lista: ListaOpcoes, @Query(zv(consultaOpcoesSchema)) q: z.infer<typeof consultaOpcoesSchema>) {
    return this.relatorios.opcoes(ctx, lista, q);
  }

  @Post('executar')
  @HttpCode(200)
  @RequirePermission('relatorios.personalizar')
  executar(@Ctx() ctx: RequestContext, @Body(zv(pedidoExecutarSchema)) body: PedidoExecutar) {
    return this.relatorios.executar(ctx, body);
  }

  @Post('exportar')
  @HttpCode(200)
  @RequirePermission('relatorios.exportar')
  async exportar(@Ctx() ctx: RequestContext, @Body(zv(pedidoExportarSchema)) body: PedidoExportar, @Res({ passthrough: true }) res: Response) {
    return arquivo(res, await this.relatorios.exportar(ctx, body));
  }

  /**
   * A IA monta a especificação do pedido em linguagem natural (docs/RELATORIOS.md, "IA que monta a especificação"): só
   * devolve a especificação validada com o catálogo do usuário, para a tela revisar; não executa nada. 403 IA_DESATIVADA
   * (chave da instituição), 503 IA_INDISPONIVEL (sem provedor ou provedor fora), 429 LIMITE_IA, 422 IA_NAO_MONTOU ou
   * IA_RECUSOU, 503 IA_DEMOROU.
   */
  @Post('ia/montar')
  @HttpCode(200)
  @RequirePermission('relatorios.personalizar')
  montarComIa(@Ctx() ctx: RequestContext, @Body(zv(pedidoMontarIaSchema)) body: PedidoMontarIa) {
    return this.ia.montar(ctx, body);
  }

  // ─── Modelos ────────────────────────────────────────────────────────────────

  @Get('modelos')
  @RequirePermission('relatorios.ler', 'relatorios.personalizar')
  listarModelos(@Ctx() ctx: RequestContext, @Query(zv(consultaModelosSchema)) q: z.infer<typeof consultaModelosSchema>) {
    return this.modelos.listar(ctx, q);
  }

  @Post('modelos')
  @RequirePermission('relatorios.personalizar')
  criarModelo(@Ctx() ctx: RequestContext, @Body(zv(pedidoCriarModeloSchema)) body: PedidoCriarModelo) {
    return this.modelos.criar(ctx, body);
  }

  @Get('modelos/:id')
  @RequirePermission('relatorios.ler', 'relatorios.personalizar')
  modelo(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.modelos.ler(ctx, id);
  }

  @Patch('modelos/:id')
  @RequirePermission('relatorios.personalizar')
  alterarModelo(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(zv(pedidoAlterarModeloSchema)) body: PedidoAlterarModelo) {
    return this.modelos.alterar(ctx, id, body);
  }

  @Post('modelos/:id/duplicar')
  @RequirePermission('relatorios.personalizar')
  duplicarModelo(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(zv(pedidoDuplicarModeloSchema)) body: PedidoDuplicarModelo) {
    return this.modelos.duplicar(ctx, id, body);
  }

  @Delete('modelos/:id')
  @HttpCode(204)
  @RequirePermission('relatorios.personalizar', 'relatorios.compartilhar')
  async excluirModelo(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.modelos.excluir(ctx, id);
  }

  @Post('modelos/:id/compartilhar')
  @HttpCode(200)
  @RequirePermission('relatorios.compartilhar')
  compartilharModelo(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(zv(pedidoCompartilharModeloSchema)) body: PedidoCompartilharModelo) {
    return this.modelos.compartilhar(ctx, id, body);
  }

  @Post('modelos/:id/executar')
  @HttpCode(200)
  @RequirePermission('relatorios.ler', 'relatorios.personalizar')
  executarModelo(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(zv(pedidoExecutarModeloSchema)) body: PedidoExecutarModelo) {
    return this.relatorios.executarModelo(ctx, id, body);
  }

  @Post('modelos/:id/exportar')
  @HttpCode(200)
  @RequirePermission('relatorios.exportar')
  async exportarModelo(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(zv(pedidoExportarModeloSchema)) body: PedidoExportarModelo, @Res({ passthrough: true }) res: Response) {
    return arquivo(res, await this.relatorios.exportarModelo(ctx, id, body));
  }

  // ─── Relatórios fixos ───────────────────────────────────────────────────────

  @Get('fixos')
  @RequirePermission('relatorios.ler')
  fixos(@Ctx() ctx: RequestContext, @Query(zv(consultaFixosSchema)) q: z.infer<typeof consultaFixosSchema>) {
    return this.relatorios.listarFixos(ctx, q);
  }

  @Get('fixos/:id')
  @RequirePermission('relatorios.ler')
  fixo(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.relatorios.detalheFixo(ctx, id);
  }

  @Post('fixos/:id/executar')
  @HttpCode(200)
  @RequirePermission('relatorios.ler')
  executarFixo(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(zv(pedidoExecutarFixoSchema)) body: PedidoExecutarFixo) {
    return this.relatorios.executarFixo(ctx, id, body);
  }

  @Post('fixos/:id/exportar')
  @HttpCode(200)
  @RequirePermission('relatorios.exportar')
  async exportarFixo(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body(zv(pedidoExportarFixoSchema)) body: PedidoExportarFixo, @Res({ passthrough: true }) res: Response) {
    return arquivo(res, await this.relatorios.exportarFixo(ctx, id, body));
  }

  // ─── Histórico ──────────────────────────────────────────────────────────────

  @Get('historico')
  @RequirePermission('relatorios.ler', 'relatorios.personalizar')
  historico(@Ctx() ctx: RequestContext, @Query(zv(consultaHistoricoSchema)) q: z.infer<typeof consultaHistoricoSchema>) {
    return this.relatorios.historico(ctx, q);
  }
}
