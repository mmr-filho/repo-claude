import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { AccessibilityModule } from './modules/accessibility/accessibility.module';
import { AcsModule } from './modules/acs/acs.module';
import { AdminModule } from './modules/admin/admin.module';
import { AgendaModule } from './modules/agenda/agenda.module';
import { AuthModule } from './modules/auth/auth.module';
import { BedsModule } from './modules/beds/beds.module';
import { BiModule } from './modules/bi/bi.module';
import { BillingModule } from './modules/billing/billing.module';
import { ClinicalModule } from './modules/clinical/clinical.module';
import { EsusModule } from './modules/esus/esus.module';
import { IndicatorsModule } from './modules/indicators/indicators.module';
import { ProgramsModule } from './modules/programs/programs.module';
import { VaccinesModule } from './modules/vaccines/vaccines.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { ManagementModule } from './modules/management/management.module';
import { MigracaoModule } from './modules/migracao/migracao.module';
import { PatientsModule } from './modules/patients/patients.module';
import { PharmacyModule } from './modules/pharmacy/pharmacy.module';
import { PlatformModule } from './modules/platform/platform.module';
import { PopsModule } from './modules/pops/pops.module';
import { ReceptionModule } from './modules/reception/reception.module';
import { RegulationModule } from './modules/regulation/regulation.module';
import { RelatoriosModule } from './modules/relatorios/relatorios.module';
import { SignaturesModule } from './modules/signatures/signatures.module';
import { BedRegulationModule } from './modules/bed-regulation/bed-regulation.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { OmbudsmanModule } from './modules/ombudsman/ombudsman.module';
import { TerritorioModule } from './modules/territorio/territorio.module';
import { VigilanciaModule } from './modules/vigilancia/vigilancia.module';
import { EndemiasModule } from './modules/endemias/endemias.module';
import { CitizenModule } from './modules/citizen/citizen.module';
import { TfdModule } from './modules/tfd/tfd.module';
import { TransportModule } from './modules/transport/transport.module';
import { SocialModule } from './modules/social/social.module';
import { TriageModule } from './modules/triage/triage.module';
import { AtendimentoModule } from './modules/atendimento/atendimento.module';
import { GerarAtendimentosModule } from './modules/gerar-atendimentos/gerar-atendimentos.module';
import { EncaminhamentosModule } from './modules/encaminhamentos/encaminhamentos.module';

@Module({
  imports: [
    CoreModule,
    AuthModule,
    AdminModule,
    IntegrationsModule,
    PatientsModule,
    AgendaModule,
    ReceptionModule,
    TriageModule,
    ClinicalModule,
    SignaturesModule,
    EsusModule,
    IndicatorsModule,
    ProgramsModule,
    VaccinesModule,
    AcsModule,
    RegulationModule,
    TransportModule,
    TfdModule,
    BedRegulationModule,
    CitizenModule,
    AssistantModule,
    OmbudsmanModule,
    VigilanciaModule,
    TerritorioModule,
    EndemiasModule,
    PharmacyModule,
    BedsModule,
    PopsModule,
    BillingModule,
    BiModule,
    ManagementModule,
    SocialModule,
    AccessibilityModule,
    PlatformModule,
    MigracaoModule,
    RelatoriosModule,
    // Fase 1, entrega 3 (docs/ATENDIMENTO.md, seção 9): os módulos são das etapas; esta lista não muda nelas.
    AtendimentoModule,
    GerarAtendimentosModule,
    EncaminhamentosModule,
  ],
})
export class AppModule {}
