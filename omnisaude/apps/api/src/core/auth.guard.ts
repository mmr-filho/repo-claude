import { HttpStatus, Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { roleHasPermission, type Permission } from '@omnisaude/shared';
import { MSG_ACADEMICO_FORA, PERMITE_ACADEMICO_KEY } from './academico';
import { AUTHENTICATED_KEY, CITIZEN_KEY, clientIp, PERMISSION_KEY, PROVISIONAL_OK_KEY, PUBLIC_KEY, type ContextRequest } from './context';
import { TenantsService } from './database';
import { DomainError, forbidden } from './errors';
import { sessaoEncerrada, TokenService } from './tokens';

/**
 * Guarda global. Negação por padrão: toda rota precisa declarar @Public, @Authenticated ou @RequirePermission.
 * O tenant vem do token, nunca do cliente, e o banco aberto é sempre o daquele tenant.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly tenants: TenantsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;
    const permissions = this.reflector.getAllAndOverride<Permission[]>(PERMISSION_KEY, targets);
    const authenticated = this.reflector.getAllAndOverride<boolean>(AUTHENTICATED_KEY, targets);
    const citizen = this.reflector.getAllAndOverride<boolean>(CITIZEN_KEY, targets);
    if (!permissions && !authenticated && !citizen) throw forbidden('Rota sem política de acesso declarada');

    const req = context.switchToHttp().getRequest<ContextRequest>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : undefined;
    const claims = token ? await this.tokens.verify(token) : null;
    if (citizen) {
      if (!claims || claims.stage !== 'citizen') throw new UnauthorizedException('Sessão do cidadão inválida ou expirada');
      const tenant = await this.tenants.resolve(claims.tid);
      const db = await this.tenants.client(tenant.id);
      const patient = await db.patient.findUnique({ where: { id: claims.sub }, select: { id: true, mergedIntoId: true } });
      if (!patient || patient.mergedIntoId) throw new UnauthorizedException('Cadastro indisponível');
      req.citizen = { tenant, db, patientId: patient.id, ip: clientIp(req) };
      return true;
    }
    if (!claims || claims.stage !== 'access') throw new UnauthorizedException('Sessão inválida ou expirada');

    const tenant = await this.tenants.resolve(claims.tid);
    const db = await this.tenants.client(tenant.id);
    // Conferido a cada requisição: desativar um profissional, redefinir sua senha ou encerrar suas sessões (nova
    // senha do gestor pela plataforma) vale na hora, mesmo com um token ainda válido.
    const user = await db.user.findUnique({ where: { id: claims.sub }, select: { active: true, mustChangePassword: true, sessionsValidFrom: true } });
    if (!user || !user.active) throw new UnauthorizedException('Conta desativada');
    if (sessaoEncerrada(claims, user.sessionsValidFrom)) throw new UnauthorizedException('Sessão encerrada: entre de novo');
    if (user.mustChangePassword && !this.reflector.getAllAndOverride<boolean>(PROVISIONAL_OK_KEY, targets)) {
      throw new DomainError('SENHA_PROVISORIA', 'Troque a senha provisória antes de continuar', HttpStatus.FORBIDDEN);
    }
    req.ctx = {
      session: {
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        userId: claims.sub,
        unitId: claims.unit!,
        role: claims.role!,
        mfa: claims.mfa,
      },
      tenant,
      db,
      ip: clientIp(req),
      cbo: claims.cbo ?? '',
    };

    // O acadêmico só passa nas rotas marcadas (o atendimento que conduz, as da sessão e os POPs), mesmo que o papel
    // tenha a permissão da rota (docs/ATENDIMENTO.md, seção 5).
    if (claims.role === 'ACADEMICO' && !this.reflector.getAllAndOverride<boolean>(PERMITE_ACADEMICO_KEY, targets)) throw forbidden(MSG_ACADEMICO_FORA);
    if (permissions && !permissions.some((p) => roleHasPermission(claims.role!, p))) {
      throw forbidden(`O papel ${claims.role} não tem permissão para esta ação`);
    }
    return true;
  }
}
