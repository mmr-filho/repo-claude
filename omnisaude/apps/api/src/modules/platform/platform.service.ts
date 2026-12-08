import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  appendAudit,
  envCredentials,
  generateProvisionalPassword,
  hashPassword,
  preferenciasDaInstituicaoNova,
  provisionTenant,
  ProvisionamentoRecusado,
  tenantSettings,
  verifyPassword,
  type AcessoInicial,
  type MasterClient,
  type NewTenant,
  type TenantSettings,
} from '@omnisaude/database';
import { modulosAtivos, onlyDigits, type Modulo } from '@omnisaude/shared';
import { jwtVerify, SignJWT } from 'jose';
import { APP_CONFIG, type AppConfig } from '../../core/config';
import { MASTER_DB, TenantsService } from '../../core/database';
import { DomainError } from '../../core/errors';

/**
 * Operação da plataforma (master_auth_db): provisionamento e parametrização de tenants.
 * Os operadores da plataforma não têm acesso aos dados assistenciais dos tenants.
 */
@Injectable()
export class PlatformService {
  private readonly key: Uint8Array;

  constructor(
    @Inject(MASTER_DB) private readonly master: MasterClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly tenants: TenantsService,
  ) {
    this.key = new TextEncoder().encode(`${config.JWT_SECRET}:plataforma`);
  }

  async login(email: string, password: string, ip: string) {
    const user = await this.master.platformUser.findUnique({ where: { email: email.toLowerCase() } });
    if (!user || !user.active || !(await verifyPassword(password, user.passwordHash))) {
      await this.master.platformAudit.create({ data: { action: 'plataforma.login_falha', details: { email }, ip } });
      throw new DomainError('LOGIN_INVALIDO', 'E-mail ou senha incorretos', HttpStatus.UNAUTHORIZED);
    }
    await this.master.platformAudit.create({ data: { action: 'plataforma.login', actorId: user.id, ip } });
    const token = await new SignJWT({ scope: 'platform' }).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setIssuedAt().setExpirationTime('4h').sign(this.key);
    return { token, name: user.name };
  }

  async verify(authz: string | undefined): Promise<string> {
    const token = authz?.startsWith('Bearer ') ? authz.slice(7) : '';
    try {
      const { payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'] });
      if (payload.scope !== 'platform' || !payload.sub) throw new Error();
      return payload.sub;
    } catch {
      throw new DomainError('PLATAFORMA_SESSAO', 'Sessão da plataforma inválida', HttpStatus.UNAUTHORIZED);
    }
  }

  async list() {
    const rows = await this.master.tenant.findMany({ include: { database: true, licenses: true }, orderBy: { name: 'asc' } });
    return rows.map((t) => ({
      id: t.id,
      slug: t.slug,
      name: t.name,
      kind: t.kind,
      uf: t.uf,
      status: t.status,
      timeZone: t.timeZone,
      settings: tenantSettings(t.settings),
      database: t.database ? { name: t.database.dbName, host: t.database.primaryHost, replica: t.database.replicaHost, schemaVersion: t.database.schemaVersion } : null,
      licenses: t.licenses,
    }));
  }

  /**
   * Cria a instituição já utilizável: banco, unidade inicial e primeiro gestor (GESTOR lotado na unidade, com senha
   * provisória que obriga a troca no primeiro acesso), com o simulador e a IA desligados e os módulos pedidos (sem a
   * lista, todos). A senha provisória vem só nesta resposta. Repetir a chamada com a mesma sigla e o mesmo CNPJ termina
   * a criação interrompida e, enquanto o gestor não entrou, gera uma nova senha provisória (a resposta anterior se
   * perdeu); a instituição em uso, a sigla de outra instituição e o CNPJ de outra instituição são recusados (409).
   */
  async create(
    actorId: string,
    input: Omit<NewTenant, 'primaryHost' | 'primaryPort' | 'replicaHost' | 'replicaPort' | 'settings' | 'acessoInicial'> & {
      unidade: AcessoInicial['unidade'];
      gestor: Omit<AcessoInicial['gestor'], 'cbo'>;
      modulos?: Modulo[];
    },
    ip?: string,
  ) {
    const { unidade, gestor, modulos, ...tenant } = input;
    let result: Awaited<ReturnType<typeof provisionTenant>>;
    try {
      result = await provisionTenant(this.master, envCredentials(), {
        ...tenant,
        settings: preferenciasDaInstituicaoNova(modulos ?? null),
        acessoInicial: { unidade, gestor },
        primaryHost: process.env.TENANT_DB_HOST ?? 'localhost',
        primaryPort: Number(process.env.TENANT_DB_PORT ?? 5432),
        replicaHost: process.env.TENANT_REPLICA_HOST || undefined,
        replicaPort: process.env.TENANT_REPLICA_PORT ? Number(process.env.TENANT_REPLICA_PORT) : undefined,
      });
    } catch (err) {
      if (err instanceof ProvisionamentoRecusado) {
        await this.master.platformAudit.create({ data: { action: 'tenant.criar_recusado', actorId, ip, details: { slug: input.slug, motivo: err.code } } });
        throw new DomainError(err.code, err.message, err.code === 'DADOS_INVALIDOS' ? HttpStatus.UNPROCESSABLE_ENTITY : HttpStatus.CONFLICT);
      }
      throw err;
    }
    const acesso = result.acessoInicial!;
    // Na trilha da plataforma, o CPF do gestor vai mascarado (o registro completo fica na trilha da instituição) e a
    // senha provisória não vai.
    await this.master.platformAudit.create({
      data: {
        action: 'tenant.criar',
        actorId,
        ip,
        tenantId: result.tenantId,
        details: {
          slug: input.slug,
          unidade: { id: acesso.unidade.id, nome: acesso.unidade.nome, tipo: acesso.unidade.tipo, cnes: acesso.unidade.cnes },
          gestor: { id: acesso.gestor.id, nome: acesso.gestor.nome, cpf: mascararCpf(acesso.gestor.cpf) },
          modulos: modulos ? modulosAtivos(modulos) : null,
          acessoInicial: acesso.situacao,
        },
      },
    });
    // Uma instituição criada antes (vazia, ou que já estava no cache) é relida pelo roteamento.
    this.tenants.connections.invalidate(input.slug);
    this.tenants.connections.invalidate(result.tenantId);
    return {
      tenantId: result.tenantId,
      dbName: result.dbName,
      unidade: acesso.unidade,
      gestor: acesso.gestor,
      senhaProvisoria: acesso.senhaProvisoria,
      situacao: acesso.situacao,
    };
  }

  /**
   * Status e preferências do tenant. As preferências enviadas se mesclam sobre as gravadas, lidas e gravadas numa
   * transação com a linha do tenant travada (FOR UPDATE), como fazem os outros escritores das configurações (a
   * vigilância, o MFA do cadastro): o salvamento simultâneo de outro bloco não se perde, entra em fila.
   */
  async update(actorId: string, id: string, input: { status?: 'ATIVO' | 'SUSPENSO' | 'ENCERRADO'; settings?: Partial<TenantSettings> }, ip?: string) {
    const { slug, updated } = await this.master.$transaction(async (tx) => {
      const [linha] = await tx.$queryRaw<{ slug: string; settings: unknown }[]>`SELECT slug, settings FROM tenants WHERE id = ${id}::uuid FOR UPDATE`;
      if (!linha) throw new DomainError('NAO_ENCONTRADO', 'Tenant não encontrado', HttpStatus.NOT_FOUND);
      // A lista de módulos é gravada sem repetição e na ordem de MODULOS; null volta a "todos".
      const mudanca = input.settings?.modulos ? { ...input.settings, modulos: modulosAtivos(input.settings.modulos) } : input.settings;
      const settings = mudanca ? { ...tenantSettings(linha.settings), ...mudanca } : undefined;
      const updated = await tx.tenant.update({ where: { id }, data: { ...(input.status ? { status: input.status } : {}), ...(settings ? { settings: settings as object } : {}) } });
      await tx.platformAudit.create({ data: { action: 'tenant.atualizar', actorId, ip, tenantId: id, details: input as object } });
      return { slug: linha.slug, updated };
    });
    // O roteamento é cacheado por instância: invalida para a mudança valer já nesta.
    this.tenants.connections.invalidate(slug);
    this.tenants.connections.invalidate(id);
    return { id: updated.id, status: updated.status, settings: tenantSettings(updated.settings) };
  }

  /**
   * Recuperação do acesso da instituição que perdeu a senha do gestor: o usuário ativo com o papel GESTOR (lotação
   * ativa) e esse CPF recebe uma nova senha provisória, com a mesma regra da criação e da Administração. A troca fica
   * obrigatória no acesso seguinte, as sessões abertas dele são encerradas (os tokens emitidos antes não valem mais) e
   * o bloqueio por senhas erradas é zerado. A senha vem só nesta resposta: na trilha da plataforma ficam o IP e o CPF
   * mascarado, e na trilha encadeada da instituição, o registro sem operador (é a plataforma). Instituição ou gestor
   * inexistente: 404, sem dizer qual dos dois falta; a instituição suspensa ou encerrada responde como nas outras
   * rotas (indisponível).
   */
  async novaSenhaDoGestor(actorId: string, slug: string, cpfInformado: string, ip?: string) {
    const cpf = onlyDigits(cpfInformado);
    const tenant = await this.master.tenant.findUnique({ where: { slug: slug.trim().toLowerCase() }, select: { id: true, slug: true } });
    const naoEncontrado = async () => {
      await this.master.platformAudit.create({ data: { action: 'tenant.gestor_senha_recusada', actorId, ip, tenantId: tenant?.id ?? null, details: { slug, cpf: mascararCpf(cpf) } } });
      return new DomainError('NAO_ENCONTRADO', 'Instituição ou gestor não encontrado', HttpStatus.NOT_FOUND);
    };
    if (!tenant) throw await naoEncontrado();
    const db = await this.tenants.client(tenant.id);
    const senhaProvisoria = generateProvisionalPassword();
    const passwordHash = await hashPassword(senhaProvisoria);
    // O token guarda o segundo da emissão: os emitidos antes deste segundo deixam de valer.
    const sessoesDesde = new Date(Math.floor(Date.now() / 1000) * 1000);
    const gestor = await db.$transaction(async (tx) => {
      const u = await tx.user.findFirst({ where: { cpf, active: true, assignments: { some: { role: 'GESTOR', active: true } } }, select: { id: true, name: true, cpf: true, email: true } });
      if (!u) return null;
      await tx.user.update({ where: { id: u.id }, data: { passwordHash, mustChangePassword: true, failedLogins: 0, lockedUntil: null, sessionsValidFrom: sessoesDesde } });
      await appendAudit(tx, { mfa: false, ip, action: 'plataforma.gestor_senha', entityType: 'User', entityId: u.id, payload: { sessoesEncerradasEm: sessoesDesde.toISOString() } });
      return u;
    });
    if (!gestor) throw await naoEncontrado();
    await this.master.platformAudit.create({
      data: { action: 'tenant.gestor_senha', actorId, ip, tenantId: tenant.id, details: { slug: tenant.slug, gestor: { id: gestor.id, nome: gestor.name, cpf: mascararCpf(gestor.cpf) } } },
    });
    return { gestor: { id: gestor.id, nome: gestor.name, cpf: gestor.cpf, email: gestor.email }, senhaProvisoria };
  }
}

/** CPF mascarado para a trilha da plataforma: só os dígitos do meio (***.982.247-**). */
function mascararCpf(cpf: string): string {
  return cpf.length === 11 ? `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` : '***';
}
