import { Module } from '@nestjs/common';
import { AgendaModule } from '../agenda/agenda.module';
import { VigilanciaModule } from '../vigilancia/vigilancia.module';
import { AtendimentoController } from './atendimento.controller';
import { AtendimentoService } from './atendimento.service';
import { CidService } from './cid.service';
import { DocumentosService } from './documentos.service';
import { PreceptoriaController } from './preceptoria.controller';
import { PreceptoriaService } from './preceptoria.service';
import { ProcedimentosService } from './procedimentos.service';

/**
 * O atendimento (Fase 1, entrega 3, docs/ATENDIMENTO.md, seção 9.1): a lista e o painel, cancelar e desfazer a chegada,
 * a chegada tardia, o registro com data passada, os procedimentos com a crítica, a CID-10, os documentos impressos e a
 * preceptoria. Exporta o ProcedimentosService (a assinatura do clínico e a validação do preceptor têm os mesmos efeitos:
 * a produção, a RNDS e a vigilância) e o AtendimentoService (o painel e a lista, para os módulos da API-FLUXOS).
 */
@Module({
  imports: [AgendaModule, VigilanciaModule],
  controllers: [AtendimentoController, PreceptoriaController],
  providers: [AtendimentoService, ProcedimentosService, CidService, DocumentosService, PreceptoriaService],
  exports: [AtendimentoService, ProcedimentosService],
})
export class AtendimentoModule {}
