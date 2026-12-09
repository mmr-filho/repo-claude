import { Module } from '@nestjs/common';
import { AgendaJobs } from './agenda.jobs';
import { AgendamentosController } from './agendamentos.controller';
import { AgendamentosService } from './agendamentos.service';
import { AgendasController } from './agendas.controller';
import { AgendasService } from './agendas.service';
import { ListaEsperaService } from './lista-espera.service';
import { LotesService } from './lotes.service';
import { ManutencaoController } from './manutencao.controller';
import { ManutencaoService } from './manutencao.service';
import { VagasController } from './vagas.controller';
import { VagasService } from './vagas.service';

/**
 * Agenda (entrega 2): Gerar agenda, Manutenção, as vagas e os agendamentos. A regulação, o assistente do WhatsApp e o
 * aplicativo do cidadão marcam, confirmam, cancelam e remarcam por AgendamentosService (o mesmo caminho da recepção).
 */
@Module({
  controllers: [AgendasController, VagasController, ManutencaoController, AgendamentosController],
  providers: [VagasService, AgendasService, ManutencaoService, AgendaJobs, AgendamentosService, ListaEsperaService, LotesService],
  exports: [VagasService, AgendamentosService],
})
export class AgendaModule {}
