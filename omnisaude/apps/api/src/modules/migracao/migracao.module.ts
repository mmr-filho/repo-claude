import { Module } from '@nestjs/common';
import { AgendaModule } from '../agenda/agenda.module';
import { MigracaoController } from './migracao.controller';
import { MigracaoJobs } from './migracao.jobs';
import { MigracaoService } from './migracao.service';

/**
 * Migração do legado (Fase 1): importador com modelo por entidade, prévia, aplicação em lotes idempotente e retomável,
 * vínculo origem → destino e conferência de totais. Pessoas na entrega 1; agendas, cotas do dia e agendamentos na 2
 * (com as vagas da agenda: AgendaModule); atendimentos e encaminhamentos nas próximas (ENTIDADES_MIGRACAO, em
 * @omnisaude/shared). A tarefa periódica `migracao` (MigracaoJobs) expira as importações paradas.
 */
@Module({
  imports: [AgendaModule],
  controllers: [MigracaoController],
  providers: [MigracaoService, MigracaoJobs],
})
export class MigracaoModule {}
