import { Module } from '@nestjs/common';
import { AgendaModule } from '../agenda/agenda.module';
import { ReceptionController } from './reception.controller';
import { ReceptionService } from './reception.service';

/** O acolhimento registra a chegada do agendamento de hoje (AgendaModule). */
@Module({ imports: [AgendaModule], controllers: [ReceptionController], providers: [ReceptionService], exports: [ReceptionService] })
export class ReceptionModule {}
