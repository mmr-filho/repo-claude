import { Module } from '@nestjs/common';
import { ValidacaoRelatorios } from './acesso';
import { ExecucaoRelatorios } from './execucao';
import { RegistroRelatoriosFixos } from './fixos';
import { ModelosRelatorios } from './modelos.service';
import { MotorRelatorios } from './motor';
import { RelatoriosController } from './relatorios.controller';
import { RelatoriosService } from './relatorios.service';

/** Motor de relatórios da Fase 1 (critérios C4, C5 e C6): docs/RELATORIOS.md. */
@Module({
  controllers: [RelatoriosController],
  providers: [ExecucaoRelatorios, MotorRelatorios, ValidacaoRelatorios, ModelosRelatorios, RegistroRelatoriosFixos, RelatoriosService],
  exports: [RegistroRelatoriosFixos],
})
export class RelatoriosModule {}
