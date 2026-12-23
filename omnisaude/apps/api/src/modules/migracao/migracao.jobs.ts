import { Injectable, type OnModuleInit } from '@nestjs/common';
import { JobsService } from '../integrations/jobs.service';
import type { SystemContext } from '../integrations/messaging.service';
import { MigracaoService } from './migracao.service';

/**
 * Tarefa `migracao`, de hora em hora, por instituição (no mesmo tick da tarefa `agenda`: Cron Trigger da Cloudflare ou
 * BullMQ): a manutenção das importações sem depender de alguém abrir a tela. Expira a importação RECEBIDA ou PREVIA
 * parada há mais de PRAZO_PREVIA_MIGRACAO_DIAS (o arquivo, a prévia nominal e os exemplos são apagados), solta o
 * trabalho interrompido (a prévia volta a RECEBIDA e expira depois) e apaga os exemplos que ficaram nas importações
 * terminadas antes de eles irem com o arquivo. As ações e as leituras da migração continuam fazendo a mesma
 * manutenção. O erro de uma instituição não para as outras (JobsService.runForAllTenants).
 *
 * O prazo de guarda das importações terminadas (a prévia e as listas da aplicada, a aplicação parada em APLICANDO, os
 * cabeçalhos do mapeamento salvo) entra aqui quando o encarregado de dados decidir: até lá, nada é apagado
 * (docs/MIGRACAO.md, "Estados, prazos e trabalho em segundo plano").
 */
@Injectable()
export class MigracaoJobs implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly migracao: MigracaoService,
  ) {}

  onModuleInit() {
    this.jobs.register('migracao', (sys) => this.tarefa(sys));
  }

  tarefa(sys: SystemContext, agora = new Date()) {
    return this.migracao.manutencaoPeriodica(sys.db, agora);
  }
}
