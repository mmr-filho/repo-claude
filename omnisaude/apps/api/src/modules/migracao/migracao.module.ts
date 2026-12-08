import { Module } from '@nestjs/common';
import { MigracaoController } from './migracao.controller';
import { MigracaoService } from './migracao.service';

/**
 * Migração do legado (Fase 1, entrega 1): importador com modelo por entidade, prévia, aplicação em lotes idempotente e
 * retomável, vínculo origem → destino e conferência de totais. Pessoas nesta entrega; agendas, agendamentos,
 * atendimentos e encaminhamentos entram nas próximas (ENTIDADES_MIGRACAO, em @omnisaude/shared).
 */
@Module({
  controllers: [MigracaoController],
  providers: [MigracaoService],
})
export class MigracaoModule {}
