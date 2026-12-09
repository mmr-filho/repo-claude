import { Module } from '@nestjs/common';
import { AgendaModule } from '../agenda/agenda.module';
import { SchedulingController } from './scheduling.controller';
import { SchedulingService } from './scheduling.service';

@Module({ imports: [AgendaModule], controllers: [SchedulingController], providers: [SchedulingService], exports: [SchedulingService] })
export class SchedulingModule {}
