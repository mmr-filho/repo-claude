import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Ctx, RequirePermission, type RequestContext } from '../../core/context';
import { zv } from '../../core/zod';
import {
  allergySchema,
  conditionSchema,
  conditionUpdateSchema,
  desfazerObitoSchema,
  duplicatesSchema,
  listaSchema,
  obitoSchema,
  patientSchema,
  situacaoSchema,
  type DuplicatesInput,
  type ListaInput,
  type ObitoInput,
  type PatientInput,
  type SituacaoInput,
} from './patients.schemas';
import { resumoMeuSusDigital } from '../integrations/meu-sus-digital';
import { PatientsService } from './patients.service';

@Controller('patients')
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get()
  @RequirePermission('paciente.ler')
  search(@Ctx() ctx: RequestContext, @Query('q') q = '') {
    return q.trim().length < 2 ? [] : this.patients.search(ctx, q);
  }

  /**
   * Lista do módulo Pessoas, paginada: `?busca=` (nome sem acento, CPF, CNS, nascimento, telefone ou código antigo),
   * `mae=`, `nascimento=` (dd/mm/aaaa), `telefone=`, `codigoLegado=`, `situacao=ATIVO|INATIVO`,
   * `falecidos=incluir|excluir|somente`, `ordem=nome|recentes`, `pagina=` e `porPagina=` (5 a 100; padrão 25).
   * A lista inteira (sem busca) é só de quem cadastra, unifica ou lê o prontuário, como o item Pessoas do menu; os
   * demais papéis com leitura de pessoa usam a busca rápida, que devolve no máximo 20.
   */
  @Get('lista')
  @RequirePermission('paciente.cadastrar', 'paciente.unificar', 'prontuario.ler')
  lista(@Ctx() ctx: RequestContext, @Query(zv(listaSchema)) q: ListaInput) {
    return this.patients.lista(ctx, q);
  }

  @Post()
  @RequirePermission('paciente.cadastrar')
  create(@Ctx() ctx: RequestContext, @Body(zv(patientSchema)) body: PatientInput) {
    return this.patients.create(ctx, body);
  }

  /** Conferência de duplicidade enquanto digita: CPF ou CNS completos, ou nome com nascimento; `excludeId` na edição. */
  @Post('duplicates')
  @RequirePermission('paciente.cadastrar')
  duplicates(@Ctx() ctx: RequestContext, @Body(zv(duplicatesSchema)) body: DuplicatesInput) {
    return this.patients.findDuplicates(ctx, body, body.excludeId);
  }

  @Get('cep/:cep')
  @RequirePermission('paciente.cadastrar')
  cep(@Param('cep') cep: string) {
    return this.patients.lookupCep(cep);
  }

  @Get('duplicates/candidates')
  @RequirePermission('paciente.unificar')
  candidates(@Ctx() ctx: RequestContext) {
    return this.patients.duplicateCandidates(ctx);
  }

  @Post(':id/merge')
  @RequirePermission('paciente.unificar')
  merge(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(z.object({ duplicateId: z.string().uuid() }))) body: { duplicateId: string }) {
    return this.patients.merge(ctx, id, body.duplicateId);
  }

  @Get(':id')
  @RequirePermission('paciente.ler')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.patients.get(ctx, id);
  }

  @Patch(':id')
  @RequirePermission('paciente.cadastrar')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(patientSchema.partial())) body: Partial<PatientInput>) {
    return this.patients.update(ctx, id, body);
  }

  /** Registra o óbito: data, fonte e observação. Cancela os agendamentos a partir da data e suspende as mensagens. */
  @Post(':id/obito')
  @RequirePermission('paciente.cadastrar')
  obito(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(obitoSchema)) body: ObitoInput) {
    return this.patients.registrarObito(ctx, id, body);
  }

  /** Desfaz o óbito registrado por engano (motivo obrigatório, na trilha). */
  @Post(':id/obito/desfazer')
  @RequirePermission('paciente.cadastrar')
  desfazerObito(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(desfazerObitoSchema)) body: { motivo: string }) {
    return this.patients.desfazerObito(ctx, id, body.motivo);
  }

  /** Situação do cadastro: ATIVO ou INATIVO (motivo obrigatório para inativar). */
  @Post(':id/situacao')
  @RequirePermission('paciente.cadastrar')
  situacao(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(situacaoSchema)) body: SituacaoInput) {
    return this.patients.mudarSituacao(ctx, id, body);
  }

  @Get(':id/timeline')
  @RequirePermission('prontuario.ler')
  timeline(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.patients.timeline(ctx, id);
  }

  /** Registros do paciente enviados à RNDS e prontidão para o Meu SUS Digital (CID-4). */
  @Get(':id/meu-sus-digital')
  @RequirePermission('paciente.ler')
  meuSusDigital(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return resumoMeuSusDigital(ctx.db, ctx.tenant, id);
  }

  @Get(':id/wristband')
  @RequirePermission('pulseira.emitir')
  wristband(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.patients.wristband(ctx, id);
  }

  @Post(':id/allergies')
  @RequirePermission('prontuario.evoluir', 'triagem.registrar')
  allergy(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(allergySchema)) body: z.infer<typeof allergySchema>) {
    return this.patients.addAllergy(ctx, id, body);
  }

  @Post(':id/conditions')
  @RequirePermission('prontuario.evoluir')
  condition(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body(zv(conditionSchema)) body: z.infer<typeof conditionSchema>) {
    return this.patients.addCondition(ctx, id, body);
  }

  @Patch(':id/conditions/:conditionId')
  @RequirePermission('prontuario.evoluir')
  updateCondition(
    @Ctx() ctx: RequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('conditionId', ParseUUIDPipe) conditionId: string,
    @Body(zv(conditionUpdateSchema)) body: z.infer<typeof conditionUpdateSchema>,
  ) {
    return this.patients.updateCondition(ctx, id, conditionId, body);
  }
}
