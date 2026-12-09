import { Module } from '@nestjs/common';
import { AgendaJobs } from './agenda.jobs';
import { AgendasController } from './agendas.controller';
import { AgendasService } from './agendas.service';
import { ManutencaoController } from './manutencao.controller';
import { ManutencaoService } from './manutencao.service';
import { VagasController } from './vagas.controller';
import { VagasService } from './vagas.service';

/** Agenda (entrega 2): Gerar agenda, Manutenção e as vagas; a etapa AGENDAMENTOS acrescenta a marcação. */
@Module({
  controllers: [AgendasController, VagasController, ManutencaoController],
  providers: [VagasService, AgendasService, ManutencaoService, AgendaJobs],
  exports: [VagasService],
})
export class AgendaModule {}
