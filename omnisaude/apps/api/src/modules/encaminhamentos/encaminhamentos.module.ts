import { Module } from '@nestjs/common';
import { AgendaModule } from '../agenda/agenda.module';
import { DestinosController } from './destinos.controller';
import { DestinosService } from './destinos.service';
import { EncaminhamentosController } from './encaminhamentos.controller';
import { EncaminhamentosService } from './encaminhamentos.service';

/**
 * Encaminhamentos (Fase 1, entrega 3, docs/ATENDIMENTO.md, seção 9.2): o catálogo de destinos, o encaminhamento
 * interno (marca na agenda, com a marcação da agenda: AgendamentosService e VagasService do AgendaModule) e o externo
 * (guia de referência), o acompanhamento e a busca. O DestinosController vem antes do EncaminhamentosController (a rota
 * `/encaminhamentos/destinos` antes da `/encaminhamentos/:id`); o AuditService vem do CoreModule.
 */
@Module({
  imports: [AgendaModule],
  controllers: [DestinosController, EncaminhamentosController],
  providers: [DestinosService, EncaminhamentosService],
})
export class EncaminhamentosModule {}
