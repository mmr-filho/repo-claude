import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { LIMITE_ARQUIVO_MIGRACAO_BYTES, migracaoEmAndamento, SISTEMA_LEGADO, codeIn } from '@omnisaude/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { DomainError } from '../../core/errors';
import { conferirTamanhoDeclarado, rawBody } from '../../core/raw-body';
import { textoSemControle, zv } from '../../core/zod';
import { MigracaoService } from './migracao.service';

const sistema = z.enum(codeIn(SISTEMA_LEGADO) as [string, ...string[]]).default('ASSESSOR_PUBLICO');
const envioSchema = z.object({
  entidade: z.string().trim().min(1).max(20),
  nome: textoSemControle(255, { min: 1, mensagem: 'Nome do arquivo com caractere inválido (de controle)' }),
  sistema,
  codificacao: z.enum(['UTF8', 'LATIN1', 'UTF16']).optional(),
});
const modeloSchema = z.object({ formato: z.enum(['csv', 'xlsx']).default('xlsx') });
const sistemaSchema = z.object({ sistema });
const previaSchema = z.object({
  mapeamento: z.record(z.string().max(60), z.number().int().min(0).max(1000).nullable()),
  salvarMapeamento: z.boolean().optional(),
  /** O de-para dos valores (campo → valor do arquivo → código do OmniSaúde; null: sem correspondência). */
  dePara: z.record(z.string().max(60), z.record(z.string().max(200), z.string().max(60).nullable())).optional(),
});
const detalheSchema = z.object({ acompanhar: z.enum(['0', '1']).optional() });

/**
 * Migração do legado (Fase 1, critério 3 "mesmos dados"): modelo por entidade, envio do arquivo (CSV ou XLSX),
 * mapeamento das colunas, prévia, aplicação em lotes (retomável), conferência de totais e o histórico. Permissão
 * própria, `migracao.importar`, só da gestão.
 */
@Controller('migracao')
export class MigracaoController {
  constructor(private readonly migracao: MigracaoService) {}

  @Get('entidades')
  @RequirePermission('migracao.importar')
  entidades(@Ctx() ctx: RequestContext) {
    return this.migracao.entidades(ctx);
  }

  /** Modelo para baixar: `?formato=csv` ou `xlsx` (padrão), com os cabeçalhos, a explicação e a linha de exemplo. */
  @Get('entidades/:entidade/modelo')
  @RequirePermission('migracao.importar')
  modelo(@Param('entidade') entidade: string, @Query(zv(modeloSchema)) q: z.infer<typeof modeloSchema>, @Res({ passthrough: true }) res: Response) {
    const m = this.migracao.modelo(entidade, q.formato);
    res.setHeader('Content-Type', m.tipo);
    res.setHeader('Content-Disposition', `attachment; filename="${m.nome}"`);
    return new StreamableFile(m.conteudo);
  }

  /** O mapeamento de colunas guardado da instituição para a entidade (null: nenhum ainda), com a leitura na trilha. */
  @Get('entidades/:entidade/mapeamento')
  @RequirePermission('migracao.importar')
  mapeamento(@Ctx() ctx: RequestContext, @Param('entidade') entidade: string, @Query(zv(sistemaSchema)) q: z.infer<typeof sistemaSchema>) {
    return this.migracao.mapeamentoSalvo(ctx, entidade, q.sistema);
  }

  /**
   * Envio do arquivo cru (CSV ou XLSX, até 60 MB) com `?entidade=PESSOAS&nome=&sistema=&codificacao=`. Lê a estrutura e
   * guarda o arquivo: 201 com a importação RECEBIDA e o mapeamento sugerido. 413 acima do teto (antes de ler); 409 com
   * o processo ocupado com outros envios; 422 ARQUIVO_RECUSADO no arquivo que não dá para ler (com o motivo).
   */
  @Post('importacoes')
  @RequirePermission('migracao.importar')
  receber(@Ctx() ctx: RequestContext, @Req() req: Request, @Query(zv(envioSchema)) q: z.infer<typeof envioSchema>) {
    const tipo = (req.headers['content-type'] ?? '').toLowerCase();
    if (/json|xml|form/.test(tipo)) throw new DomainError('FORMATO', 'Envie o arquivo cru (application/octet-stream, CSV ou XLSX)', 415);
    conferirTamanhoDeclarado(req, LIMITE_ARQUIVO_MIGRACAO_BYTES);
    return this.migracao.receber(ctx, () => rawBody(req, LIMITE_ARQUIVO_MIGRACAO_BYTES), q);
  }

  @Get('importacoes')
  @RequirePermission('migracao.importar')
  listar(@Ctx() ctx: RequestContext) {
    return this.migracao.listar(ctx);
  }

  /**
   * Detalhe (a leitura vai para a trilha); `?acompanhar=1` (a tela acompanhando o segundo plano): sem dado nominal (a
   * prévia, os exemplos, os cabeçalhos e as listas da aplicação) e sem ir para a trilha.
   */
  @Get('importacoes/:id')
  @RequirePermission('migracao.importar')
  detalhe(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query(zv(detalheSchema)) q: z.infer<typeof detalheSchema>) {
    return this.migracao.detalhe(ctx, id, { acompanhar: q.acompanhar === '1' });
  }

  /** Gera a prévia com o mapeamento: pronta dentro da espera, 200 com o detalhe; senão, 202 `{ id, status: 'PROCESSANDO' }`. */
  @Post('importacoes/:id/previa')
  @HttpCode(200)
  @RequirePermission('migracao.importar')
  async previa(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(previaSchema)) body: z.infer<typeof previaSchema>, @Res({ passthrough: true }) res: Response) {
    const r = await this.migracao.previa(ctx, id, body);
    if (migracaoEmAndamento(r)) res.status(202);
    return r;
  }

  /** Aplica (ou retoma) em segundo plano: terminou dentro da espera, 200 com o detalhe; senão, 202 `{ id, status: 'APLICANDO' }`. */
  @Post('importacoes/:id/aplicar')
  @HttpCode(200)
  @RequirePermission('migracao.importar')
  async aplicar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.migracao.aplicar(ctx, id);
    if (migracaoEmAndamento(r)) res.status(202);
    return r;
  }

  @Post('importacoes/:id/descartar')
  @HttpCode(200)
  @RequirePermission('migracao.importar')
  descartar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.migracao.descartar(ctx, id);
  }

  /** Refaz a conferência (o destino de agora, depois de unificações e correções). */
  @Post('importacoes/:id/conferencia')
  @HttpCode(200)
  @RequirePermission('migracao.importar')
  conferencia(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.migracao.refazerConferencia(ctx, id);
  }

  @Get('importacoes/:id/conferencia.csv')
  @RequirePermission('migracao.importar')
  async conferenciaCsv(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const r = await this.migracao.conferenciaCsv(ctx, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${r.nome}"`);
    res.send(r.conteudo);
  }

  @Get('importacoes/:id/pendencias.csv')
  @RequirePermission('migracao.importar')
  async pendenciasCsv(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const r = await this.migracao.pendenciasCsv(ctx, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${r.nome}"`);
    res.send(r.conteudo);
  }
}
