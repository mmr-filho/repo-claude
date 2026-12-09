import { Module } from '@nestjs/common';
import { AgendaModule } from '../agenda/agenda.module';
import { CitizenModule } from '../citizen/citizen.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { OmbudsmanModule } from '../ombudsman/ombudsman.module';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';

@Module({ imports: [IntegrationsModule, AgendaModule, CitizenModule, OmbudsmanModule], controllers: [AssistantController], providers: [AssistantService], exports: [AssistantService] })
export class AssistantModule {}
