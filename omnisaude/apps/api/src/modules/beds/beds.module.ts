import { Module } from '@nestjs/common';
import { BedsController } from './beds.controller';
import { BedsService } from './beds.service';
import { AgendaModule } from '../agenda/agenda.module';
import { VigilanciaModule } from '../vigilancia/vigilancia.module';

/** A internação trava a pessoa como quem abre atendimento (VagasService, do AgendaModule: docs/ATENDIMENTO.md, seção 5.8). */
@Module({ imports: [VigilanciaModule, AgendaModule], controllers: [BedsController], providers: [BedsService], exports: [BedsService] })
export class BedsModule {}
