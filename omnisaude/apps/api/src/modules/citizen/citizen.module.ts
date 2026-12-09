import { Module } from '@nestjs/common';
import { AgendaModule } from '../agenda/agenda.module';
import { CitizenAuthService } from './citizen-auth.service';
import { CitizenController } from './citizen.controller';
import { CitizenService } from './citizen.service';

@Module({ imports: [AgendaModule], controllers: [CitizenController], providers: [CitizenAuthService, CitizenService], exports: [CitizenService] })
export class CitizenModule {}
