import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { FilaPreceptoria, LotacaoPreceptoria, OpcoesDePreceptor, PainelAtendimento, RegistroResumo } from '@omnisaude/shared';
import type { z } from 'zod';
import { PermiteAcademico } from '../../core/academico';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { zv } from '../../core/zod';
import {
  alterarPreceptoriaSchema,
  assumirComoAcademicoSchema,
  devolverRegistroSchema,
  opcoesPreceptorSchema,
  trocarPreceptorSchema,
  validarRegistroSchema,
  type AlterarPreceptoriaEntrada,
  type ValidarRegistroEntrada,
} from './atendimento.schemas';
import { PreceptoriaService } from './preceptoria.service';

/**
 * O acadêmico e o preceptor (docs/ATENDIMENTO.md, decisão (c)): os preceptores elegíveis, assumir como acadêmico, a troca
 * de preceptor, o envio ao preceptor, a fila do preceptor, devolver e validar, e as lotações que a gestão habilita.
 */
@Controller('atendimento')
export class PreceptoriaController {
  constructor(private readonly preceptoria: PreceptoriaService) {}

  @Get('preceptores')
  @RequirePermission('prontuario.evoluir', 'cadastros.profissionais')
  @PermiteAcademico()
  preceptores(@Ctx() ctx: RequestContext, @Query(zv(opcoesPreceptorSchema)) q: z.infer<typeof opcoesPreceptorSchema>): Promise<OpcoesDePreceptor> {
    return this.preceptoria.opcoes(ctx, q.atendimentoId);
  }

  @Post('encounters/:id/academico')
  @HttpCode(200)
  @RequirePermission('prontuario.evoluir')
  @PermiteAcademico()
  assumir(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(assumirComoAcademicoSchema)) b: z.infer<typeof assumirComoAcademicoSchema>): Promise<PainelAtendimento> {
    return this.preceptoria.assumir(ctx, id, b.preceptorId);
  }

  @Post('encounters/:id/preceptor')
  @HttpCode(200)
  @RequirePermission('prontuario.evoluir', 'cadastros.profissionais')
  @PermiteAcademico()
  trocarPreceptor(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(trocarPreceptorSchema)) b: z.infer<typeof trocarPreceptorSchema>): Promise<PainelAtendimento> {
    return this.preceptoria.trocarPreceptor(ctx, id, b);
  }

  @Post('notes/:id/enviar')
  @HttpCode(200)
  @RequirePermission('prontuario.evoluir')
  @PermiteAcademico()
  enviar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string): Promise<RegistroResumo> {
    return this.preceptoria.enviar(ctx, id);
  }

  @Get('preceptoria/fila')
  @RequirePermission('prontuario.validar')
  fila(@Ctx() ctx: RequestContext): Promise<FilaPreceptoria> {
    return this.preceptoria.fila(ctx);
  }

  @Post('notes/:id/devolver')
  @HttpCode(200)
  @RequirePermission('prontuario.validar')
  devolver(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(devolverRegistroSchema)) b: z.infer<typeof devolverRegistroSchema>): Promise<RegistroResumo> {
    return this.preceptoria.devolver(ctx, id, b.comentario);
  }

  @Post('notes/:id/validar')
  @HttpCode(200)
  @RequirePermission('prontuario.validar')
  validar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(validarRegistroSchema)) b: ValidarRegistroEntrada): Promise<RegistroResumo> {
    return this.preceptoria.validar(ctx, id, b);
  }

  @Get('preceptoria/lotacoes')
  @RequirePermission('cadastros.profissionais')
  lotacoes(@Ctx() ctx: RequestContext): Promise<LotacaoPreceptoria[]> {
    return this.preceptoria.lotacoes(ctx);
  }

  @Patch('preceptoria/lotacoes/:id')
  @RequirePermission('cadastros.profissionais')
  alterarLotacao(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(alterarPreceptoriaSchema)) b: AlterarPreceptoriaEntrada): Promise<LotacaoPreceptoria> {
    return this.preceptoria.alterarLotacao(ctx, id, b);
  }
}
