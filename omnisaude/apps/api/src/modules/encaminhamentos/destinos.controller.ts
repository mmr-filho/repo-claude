import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { DestinoDto, VagasDoDestino } from '@omnisaude/shared';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { zv } from '../../core/zod';
import { DestinosService } from './destinos.service';
import {
  alterarDestinoSchema,
  filtroDestinosSchema,
  filtroVagasDoDestinoSchema,
  novoDestinoSchema,
  type AlterarDestinoEntrada,
  type FiltroDestinosEntrada,
  type FiltroVagasDoDestinoEntrada,
  type NovoDestinoEntrada,
} from './encaminhamentos.schemas';

/**
 * O catálogo de destinos de encaminhamento (docs/ATENDIMENTO.md, seção 5.2). Registrado no módulo antes do
 * EncaminhamentosController: `/encaminhamentos/destinos` não cai no `/encaminhamentos/:id`. Sem o acadêmico.
 */
@Controller('encaminhamentos/destinos')
export class DestinosController {
  constructor(private readonly destinos: DestinosService) {}

  @Get()
  @RequirePermission('encaminhamento.ler', 'encaminhamento.registrar', 'encaminhamento.destinos')
  listar(@Ctx() ctx: RequestContext, @Query(zv(filtroDestinosSchema)) f: FiltroDestinosEntrada): Promise<DestinoDto[]> {
    return this.destinos.listar(ctx, f);
  }

  @Post()
  @RequirePermission('encaminhamento.destinos')
  criar(@Ctx() ctx: RequestContext, @Body(zv(novoDestinoSchema)) b: NovoDestinoEntrada): Promise<DestinoDto> {
    return this.destinos.criar(ctx, b);
  }

  @Patch(':id')
  @RequirePermission('encaminhamento.destinos')
  alterar(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(alterarDestinoSchema)) b: AlterarDestinoEntrada): Promise<DestinoDto> {
    return this.destinos.alterar(ctx, id, b);
  }

  @Get(':id/vagas')
  @RequirePermission('encaminhamento.registrar', 'agenda.marcar')
  vagas(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query(zv(filtroVagasDoDestinoSchema)) f: FiltroVagasDoDestinoEntrada): Promise<VagasDoDestino> {
    return this.destinos.vagasDoDestino(ctx, id, f);
  }
}
