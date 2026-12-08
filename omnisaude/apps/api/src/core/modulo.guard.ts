import { applyDecorators, HttpStatus, Injectable, SetMetadata, UseGuards, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MODULO_INFO, modulosAtivos, type Modulo } from '@omnisaude/shared';
import type { ContextRequest } from './context';
import { DomainError } from './errors';

export const MODULO_KEY = 'omni:modulo';

/**
 * Recusa as rotas de um módulo desligado na instituição (tenants.settings.modulos): 403 MODULO_DESLIGADO. Roda depois
 * da guarda global (AuthGuard), que já montou o contexto da sessão com as preferências da instituição; a permissão do
 * papel é conferida antes, por ela.
 */
@Injectable()
export class ModuloGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const modulo = this.reflector.getAllAndOverride<Modulo | undefined>(MODULO_KEY, [context.getHandler(), context.getClass()]);
    if (!modulo) return true;
    const req = context.switchToHttp().getRequest<ContextRequest>();
    // Sem a sessão não há como saber a instituição: fecha (as rotas dos módulos exigem permissão, então a sessão existe).
    const settings = req.ctx?.tenant.settings;
    if (!settings || !modulosAtivos(settings.modulos).includes(modulo)) {
      throw new DomainError('MODULO_DESLIGADO', `O módulo ${MODULO_INFO[modulo].rotulo} está desligado para esta instituição`, HttpStatus.FORBIDDEN, { modulo });
    }
    return true;
  }
}

/** As rotas do controlador (ou do método) só respondem com o módulo ligado na instituição. */
export const ModuloAtivo = (modulo: Modulo) => applyDecorators(SetMetadata(MODULO_KEY, modulo), UseGuards(ModuloGuard));
