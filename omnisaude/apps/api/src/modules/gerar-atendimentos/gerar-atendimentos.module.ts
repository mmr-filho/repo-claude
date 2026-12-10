import { Module } from '@nestjs/common';
import { AgendaModule } from '../agenda/agenda.module';
import { DiaController } from './dia.controller';
import { DiaService } from './dia.service';

/**
 * Gerar Atendimentos (Fase 1, entrega 3, docs/ATENDIMENTO.md, seção 9.2): o dia, a chegada em lote e o fechamento do
 * dia. A chegada é a da agenda (AgendamentosService.chegada, com a trava e a regra dela) e o fechamento lança as faltas
 * pela baixa de faltas da agenda (AgendamentosService.baixaDeFaltas); o AuditService vem do CoreModule.
 */
@Module({
  imports: [AgendaModule],
  controllers: [DiaController],
  providers: [DiaService],
})
export class GerarAtendimentosModule {}
