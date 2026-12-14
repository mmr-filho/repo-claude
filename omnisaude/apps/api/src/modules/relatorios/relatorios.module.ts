import { Module } from '@nestjs/common';
import { ValidacaoRelatorios } from './acesso';
import { ExecucaoRelatorios } from './execucao';
import { RegistroRelatoriosFixos } from './fixos';
import { IaRelatoriosService } from './ia/ia.service';
import { ProvedorIaRelatorios } from './ia/provedor';
import { ModelosRelatorios } from './modelos.service';
import { MotorRelatorios } from './motor';
import { RelatoriosController } from './relatorios.controller';
import { RelatoriosService } from './relatorios.service';

/** Motor de relatórios da Fase 1 (critérios C4, C5 e C6) e a IA que monta a especificação (entrega 6): docs/RELATORIOS.md. */
@Module({
  controllers: [RelatoriosController],
  providers: [ExecucaoRelatorios, MotorRelatorios, ValidacaoRelatorios, ModelosRelatorios, RegistroRelatoriosFixos, RelatoriosService, ProvedorIaRelatorios, IaRelatoriosService],
  exports: [RegistroRelatoriosFixos],
})
export class RelatoriosModule {}
