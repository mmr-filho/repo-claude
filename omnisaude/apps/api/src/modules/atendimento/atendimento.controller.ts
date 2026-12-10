import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type {
  AgendamentoParaDataPassada,
  DocumentosDoAtendimento,
  ListaAtendimentos,
  PainelAtendimento,
  PedidoDocumento,
  ProcedimentosDoRegistro,
  RespostaCid,
  RespostaCritica,
  RespostaSigtap,
  ResultadoCancelamentoAtendimento,
  ResultadoCargaCid,
  ResultadoChegadaTardia,
  SituacaoTabelaCid,
} from '@omnisaude/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { PermiteAcademico } from '../../core/academico';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { DomainError } from '../../core/errors';
import { CargasDoProcesso, conferirTamanhoDeclarado, rawBody } from '../../core/raw-body';
import { zv } from '../../core/zod';
import {
  alterarProcedimentosSchema,
  cargaCidJsonSchema,
  dataPassadaSchema,
  filtroAtendimentosSchema,
  filtroCidSchema,
  filtroDataPassadaSchema,
  filtroSigtapSchema,
  motivoSchema,
  pedidoCriticaSchema,
  pedidoDocumentoSchema,
  type AlterarProcedimentosEntrada,
  type DataPassadaEntrada,
  type FiltroAtendimentosEntrada,
  type MotivoEntrada,
} from './atendimento.schemas';
import { AtendimentoService } from './atendimento.service';
import { CidService, LIMITE_CID_BYTES, nomeDoArquivo } from './cid.service';
import { DocumentosService } from './documentos.service';
import { ProcedimentosService } from './procedimentos.service';

/** O nome do arquivo no Content-Disposition do zip cru (filename* em UTF-8 ou filename), se houver. */
function arquivoDoCabecalho(valor: string | undefined): string | null {
  if (!valor) return null;
  const estendido = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(valor);
  if (estendido) {
    try {
      return decodeURIComponent(estendido[1]!.trim());
    } catch {
      return null;
    }
  }
  const simples = /filename\s*=\s*"?([^";]+)"?/i.exec(valor);
  return simples ? simples[1]!.trim() : null;
}

/**
 * O atendimento (Fase 1, entrega 3; docs/ATENDIMENTO.md, seção 5.1): a lista e o painel, cancelar e desfazer a chegada,
 * a chegada tardia, os procedimentos com a crítica, a SIGTAP e a CID-10, os documentos impressos e o registro com data
 * passada (a preceptoria fica em PreceptoriaController). Tudo na unidade da sessão: o de outra unidade responde 404. O
 * acadêmico só entra nas rotas com @PermiteAcademico, no atendimento que conduz.
 */
@Controller('atendimento')
export class AtendimentoController {
  constructor(
    private readonly atendimento: AtendimentoService,
    private readonly procedimentos: ProcedimentosService,
    private readonly cid: CidService,
    private readonly documentos: DocumentosService,
  ) {}

  @Get('lista')
  @RequirePermission('prontuario.ler', 'prontuario.evoluir', 'atendimento.gerar')
  @PermiteAcademico()
  lista(@Ctx() ctx: RequestContext, @Query(zv(filtroAtendimentosSchema)) f: FiltroAtendimentosEntrada): Promise<ListaAtendimentos> {
    return this.atendimento.lista(ctx, f);
  }

  @Get('encounters/:id')
  @RequirePermission('prontuario.ler', 'prontuario.evoluir')
  @PermiteAcademico()
  painel(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string): Promise<PainelAtendimento> {
    return this.atendimento.painel(ctx, id);
  }

  @Post('encounters/:id/cancelar')
  @HttpCode(200)
  @RequirePermission('atendimento.cancelar')
  cancelar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(motivoSchema)) b: MotivoEntrada): Promise<ResultadoCancelamentoAtendimento> {
    return this.atendimento.cancelar(ctx, id, b.motivo);
  }

  @Post('agendamentos/:id/desfazer-chegada')
  @HttpCode(200)
  @RequirePermission('atendimento.cancelar')
  desfazerChegada(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(motivoSchema)) b: MotivoEntrada): Promise<ResultadoCancelamentoAtendimento> {
    return this.atendimento.desfazerChegada(ctx, id, b.motivo);
  }

  @Post('agendamentos/:id/chegada-tardia')
  @HttpCode(200)
  @RequirePermission('atendimento.gerar', 'agenda.marcar')
  chegadaTardia(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(motivoSchema)) b: MotivoEntrada): Promise<ResultadoChegadaTardia> {
    return this.atendimento.chegadaTardia(ctx, id, b.motivo);
  }

  // ─── Procedimentos, SIGTAP e CID-10 ─────────────────────────────────────────

  @Patch('notes/:id/procedimentos')
  @RequirePermission('prontuario.evoluir')
  @PermiteAcademico()
  alterarProcedimentos(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(alterarProcedimentosSchema)) b: AlterarProcedimentosEntrada): Promise<ProcedimentosDoRegistro> {
    return this.procedimentos.alterar(ctx, id, b);
  }

  @Post('procedimentos/critica')
  @HttpCode(200)
  @RequirePermission('prontuario.evoluir', 'prontuario.validar')
  @PermiteAcademico()
  critica(@Ctx() ctx: RequestContext, @Body(zv(pedidoCriticaSchema)) b: z.infer<typeof pedidoCriticaSchema>): Promise<RespostaCritica> {
    return this.procedimentos.critica(ctx, b);
  }

  @Get('sigtap')
  @RequirePermission('prontuario.evoluir', 'prontuario.validar')
  @PermiteAcademico()
  sigtap(@Ctx() ctx: RequestContext, @Query(zv(filtroSigtapSchema)) f: z.infer<typeof filtroSigtapSchema>): Promise<RespostaSigtap> {
    return this.procedimentos.buscarSigtap(ctx, f);
  }

  @Get('cid')
  @RequirePermission('prontuario.ler', 'prontuario.evoluir', 'encaminhamento.registrar', 'faturamento.criticar')
  @PermiteAcademico()
  buscarCid(@Ctx() ctx: RequestContext, @Query(zv(filtroCidSchema)) f: z.infer<typeof filtroCidSchema>): Promise<RespostaCid> {
    return this.cid.buscar(ctx, f);
  }

  @Get('cid/situacao')
  @RequirePermission('parametros.gerir')
  situacaoCid(@Ctx() ctx: RequestContext): Promise<SituacaoTabelaCid> {
    return this.cid.situacao(ctx);
  }

  /**
   * A carga da CID-10 oficial do DATASUS (CID10CSV.ZIP): o zip cru (application/zip, até 10 MB, com o nome no
   * Content-Disposition, se quiser) ou JSON { fileBase64, arquivo? }. O arquivo fica na memória até a carga acabar: a
   * carga do processo é reservada antes de ler o corpo, como a da SIGTAP.
   */
  @Post('cid/carga')
  @HttpCode(200)
  @RequirePermission('parametros.gerir')
  async cargaCid(@Ctx() ctx: RequestContext, @Req() req: Request): Promise<ResultadoCargaCid> {
    const json = (req.headers['content-type'] ?? '').includes('application/json');
    if (!json) conferirTamanhoDeclarado(req, LIMITE_CID_BYTES);
    const soltarCarga = CargasDoProcesso.atual.reservar(ctx.tenant.id);
    try {
      let zip: Buffer;
      let arquivo: string | null;
      if (json) {
        const body = cargaCidJsonSchema.safeParse(req.body);
        if (!body.success) throw new DomainError('VALIDACAO', 'Envie { fileBase64 } com o zip da CID-10 do DATASUS', 400, [{ path: 'fileBase64', message: 'Envie o zip da CID-10 do DATASUS' }]);
        zip = Buffer.from(body.data.fileBase64, 'base64');
        if (zip.length > LIMITE_CID_BYTES) throw new DomainError('ARQUIVO_GRANDE', 'O arquivo da CID-10 tem até 10 MB', 413);
        arquivo = nomeDoArquivo(body.data.arquivo);
      } else {
        zip = await rawBody(req, LIMITE_CID_BYTES);
        arquivo = nomeDoArquivo(arquivoDoCabecalho(req.headers['content-disposition']));
      }
      if (zip.length < 22) throw new DomainError('VALIDACAO', 'Arquivo zip vazio', 400, [{ path: 'arquivo', message: 'Arquivo zip vazio' }]);
      return await this.cid.carga(ctx, zip, arquivo);
    } finally {
      soltarCarga();
    }
  }

  // ─── Documentos impressos ───────────────────────────────────────────────────

  @Get('encounters/:id/documentos')
  @RequirePermission('prontuario.ler', 'prontuario.evoluir', 'fila.emitir')
  documentosDoAtendimento(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string): Promise<DocumentosDoAtendimento> {
    return this.documentos.listar(ctx, id);
  }

  /** O PDF (inline), com o sha256 no cabeçalho X-Documento-Sha256 (a tela mostra; a trilha documento.imprimir guarda). */
  @Post('encounters/:id/documentos')
  @HttpCode(200)
  @RequirePermission('prescricao.emitir', 'exame.solicitar', 'prontuario.encerrar', 'prontuario.evoluir', 'fila.emitir')
  async imprimir(
    @Ctx() ctx: RequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zv(pedidoDocumentoSchema)) b: z.infer<typeof pedidoDocumentoSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const d = await this.documentos.imprimir(ctx, id, b as PedidoDocumento);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${d.arquivo}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Documento-Sha256', d.sha256);
    return new StreamableFile(d.pdf);
  }

  // ─── Registro com data passada ──────────────────────────────────────────────

  @Get('data-passada/agendamentos')
  @RequirePermission('atendimento.data_passada')
  agendamentosParaDataPassada(@Ctx() ctx: RequestContext, @Query(zv(filtroDataPassadaSchema)) f: z.infer<typeof filtroDataPassadaSchema>): Promise<AgendamentoParaDataPassada[]> {
    return this.atendimento.agendamentosParaDataPassada(ctx, f);
  }

  @Post('data-passada')
  @RequirePermission('atendimento.data_passada')
  registrarDataPassada(@Ctx() ctx: RequestContext, @Body(zv(dataPassadaSchema)) b: DataPassadaEntrada): Promise<PainelAtendimento> {
    return this.atendimento.registrarDataPassada(ctx, b);
  }
}
