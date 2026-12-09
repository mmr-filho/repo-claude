import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { JobsService } from '../integrations/jobs.service';
import type { SystemContext } from '../integrations/messaging.service';
import { OPCOES_TX } from './agendas.service';
import { VagasService } from './vagas.service';

/**
 * Tarefa `agenda`, de hora em hora: garante a linha de cada dia de hoje até o horizonte das agendas ativas e recalcula
 * os totais de hoje em diante (pega o profissional desativado e a lotação encerrada na Administração). Uma transação
 * por agenda, para não segurar as marcações das outras; rodar em duas instâncias ao mesmo tempo só faz uma esperar a
 * outra. O passado não muda (docs/AGENDA.md, seção 5).
 */
@Injectable()
export class AgendaJobs implements OnModuleInit {
  private readonly logger = new Logger('AgendaJobs');

  constructor(
    private readonly jobs: JobsService,
    private readonly vagas: VagasService,
  ) {}

  onModuleInit() {
    this.jobs.register('agenda', (sys) => this.tarefa(sys));
  }

  async tarefa(sys: SystemContext, agora = new Date()) {
    const fuso = sys.tenant.timeZone;
    const hoje = this.vagas.hoje(fuso, agora);
    const agendas = await sys.db.schedule.findMany({ where: { active: true }, select: { id: true }, orderBy: { id: 'asc' } });
    let dias = 0;
    let falhas = 0;
    for (const { id } of agendas) {
      try {
        dias += await sys.db.$transaction((tx) => this.vagas.recalcularDias(tx, { agendaIds: [id], de: hoje, ate: null, fuso, agora }), OPCOES_TX);
      } catch (err) {
        falhas++;
        this.logger.error(`agenda ${id}: ${(err as Error).message}`);
      }
    }
    return { agendas: agendas.length, dias, falhas };
  }
}
