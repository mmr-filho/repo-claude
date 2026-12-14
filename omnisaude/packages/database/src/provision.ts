import { CNES_PENDENTE, fusoHorarioValido, isModulo, isValidCnes, isValidCpf, MODULOS, MODULOS_FASE_1, onlyDigits, UNIT_TYPES, type Modulo, type UnitType } from '@omnisaude/shared';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { appendAudit } from './audit';
import type { PrismaClient as MasterClient } from './generated/master/client';
import { PrismaClient as TenantClient } from './generated/tenant/client';
import { applyMigrations, latestMigration } from './migrate';
import { generateProvisionalPassword, hashPassword } from './passwords';
import type { TenantSettings } from './settings';
import { connectionUrl, dbSslEnabled, roleName, type CredentialsResolver } from './tenancy';

export interface NewTenant {
  slug: string;
  name: string;
  kind: 'PREFEITURA' | 'CONSORCIO' | 'ESTADO' | 'OUTRO';
  cnpj: string;
  ibgeCode: string;
  uf: string;
  timeZone?: string;
  settings?: Partial<TenantSettings>;
  primaryHost: string;
  primaryPort?: number;
  replicaHost?: string;
  replicaPort?: number;
  credentialsRef?: string;
  /**
   * Unidade inicial e primeiro gestor, criados na mesma operação (a plataforma e o tenant:create sempre mandam): sem
   * eles a instituição nasce vazia e ninguém entra. A demonstração não manda (a carga cria as unidades e a equipe).
   */
  acessoInicial?: AcessoInicial;
}

export interface AcessoInicial {
  unidade: {
    nome: string;
    tipo: UnitType;
    /** CNES (7 dígitos). Sem ele, a unidade nasce com CNES_PENDENTE, que a Administração troca pelo número oficial. */
    cnes?: string | null;
  };
  gestor: {
    nome: string;
    cpf: string;
    email?: string | null;
    /** Ocupação da lotação (CBO 2002); padrão 131205, gerente de serviços de saúde. */
    cbo?: string | null;
  };
}

/** Resultado do acesso inicial: a senha provisória sai só aqui, uma única vez, e não fica guardada em lugar nenhum. */
export interface AcessoInicialCriado {
  unidade: { id: string; nome: string; tipo: UnitType; cnes: string; cnesPendente: boolean };
  gestor: { id: string; nome: string; cpf: string; email: string | null };
  senhaProvisoria: string;
  /** "senha_refeita": a criação foi repetida antes do primeiro acesso do gestor (a resposta anterior se perdeu). */
  situacao: 'criado' | 'senha_refeita';
}

/** CBO padrão do primeiro gestor: 131205, gerente de serviços de saúde (o mesmo da gestora da demonstração). */
export const CBO_GESTOR_PADRAO = '131205';

/** Recusa do provisionamento por dado inválido (DADOS_INVALIDOS) ou por conflito com o que já existe (409 na API). */
export class ProvisionamentoRecusado extends Error {
  constructor(
    public readonly code: 'DADOS_INVALIDOS' | 'SIGLA_EM_USO' | 'CNPJ_EM_USO' | 'INSTITUICAO_EM_USO' | 'GESTOR_DIFERENTE',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Preferências da instituição nova criada pela plataforma ou pelo tenant:create: simulador, IA (OCR, ditado
 * estruturado pela IA e assistente do WhatsApp), IA dos relatórios e ditado clínico por voz desligados e, se
 * informados, só os módulos escolhidos (sem a lista, todos). A plataforma liga o resto depois, por PATCH.
 */
export function preferenciasDaInstituicaoNova(modulos?: readonly string[] | null): Partial<TenantSettings> {
  return { aiEnabled: false, assistantEnabled: false, simulador: false, ditadoEnabled: false, iaRelatoriosEnabled: false, ...(modulos ? { modulos: MODULOS.filter((m) => modulos.includes(m)) } : {}) };
}

/** Lista de módulos digitada (tenant:create): chaves separadas por vírgula, ou "fase1" para o conjunto da Fase 1. */
export function lerModulos(texto: string): Modulo[] {
  const chaves = texto
    .split(',')
    .map((m) => m.trim().toLowerCase())
    .filter(Boolean);
  if (chaves.length === 1 && chaves[0]!.replace(/[^a-z0-9]/g, '') === 'fase1') return [...MODULOS_FASE_1];
  const desconhecidas = chaves.filter((m) => !isModulo(m));
  if (desconhecidas.length) throw new ProvisionamentoRecusado('DADOS_INVALIDOS', `Módulo desconhecido: ${desconhecidas.join(', ')} (válidos: ${MODULOS.join(', ')})`);
  return MODULOS.filter((m) => chaves.includes(m));
}

/** Problemas da unidade inicial e do primeiro gestor (a API confere antes, campo a campo; o tenant:create usa isto). */
export function problemasDoAcessoInicial(a: AcessoInicial): string[] {
  const p: string[] = [];
  const nomeUnidade = a.unidade.nome?.trim() ?? '';
  if (nomeUnidade.length < 3 || nomeUnidade.length > 120) p.push('Nome da unidade: de 3 a 120 caracteres');
  if (!(UNIT_TYPES as readonly string[]).includes(a.unidade.tipo)) p.push(`Tipo da unidade: um de ${UNIT_TYPES.join(', ')}`);
  if (a.unidade.cnes != null && a.unidade.cnes.trim() !== '' && !isValidCnes(a.unidade.cnes)) p.push('CNES: 7 dígitos (ou deixe em branco)');
  const nomeGestor = a.gestor.nome?.trim() ?? '';
  if (nomeGestor.length < 5 || nomeGestor.length > 120) p.push('Nome do gestor: de 5 a 120 caracteres');
  if (!isValidCpf(a.gestor.cpf ?? '')) p.push('CPF do gestor inválido');
  if (a.gestor.email != null && a.gestor.email.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.gestor.email.trim())) p.push('E-mail do gestor inválido');
  if (a.gestor.cbo != null && a.gestor.cbo.trim() !== '' && !/^\d{6}$/.test(onlyDigits(a.gestor.cbo))) p.push('CBO do gestor: 6 dígitos');
  return p;
}

export function tenantDbName(slug: string): string {
  return `tenant_db_${slug.replace(/-/g, '_')}`;
}

/**
 * Cria o banco dedicado do tenant, aplica as migrações, cria a unidade inicial e o primeiro gestor (acessoInicial) e
 * registra o roteamento no master. Idempotente: pode ser executado de novo para terminar um provisionamento
 * interrompido; só libera (ATIVO) a instituição que estava sendo criada, sem reativar a suspensa ou encerrada.
 */
export async function provisionTenant(master: MasterClient, credentials: CredentialsResolver, input: NewTenant): Promise<{ tenantId: string; dbName: string; acessoInicial?: AcessoInicialCriado }> {
  if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(input.slug)) throw new Error('Slug deve ter de 3 a 40 caracteres: letras minúsculas, números e hífen');
  if (input.timeZone != null && !fusoHorarioValido(input.timeZone)) throw new ProvisionamentoRecusado('DADOS_INVALIDOS', `Fuso horário desconhecido: ${input.timeZone} (use o nome IANA, como America/Araguaina)`);
  const dbName = tenantDbName(input.slug);
  const credentialsRef = input.credentialsRef ?? 'default';
  const port = input.primaryPort ?? 5432;

  if (input.acessoInicial) {
    const problemas = problemasDoAcessoInicial(input.acessoInicial);
    if (problemas.length) throw new ProvisionamentoRecusado('DADOS_INVALIDOS', problemas.join('; '));
    // Na criação (plataforma e tenant:create), repetir com os mesmos dados termina a que foi interrompida; a sigla ou o
    // CNPJ de outra instituição é recusado antes de tudo. A carga da demonstração segue sem essa conferência.
    const [mesmaSigla, mesmoCnpj] = await Promise.all([
      master.tenant.findUnique({ where: { slug: input.slug }, select: { cnpj: true } }),
      master.tenant.findUnique({ where: { cnpj: input.cnpj }, select: { slug: true } }),
    ]);
    if (mesmaSigla && mesmaSigla.cnpj !== input.cnpj) throw new ProvisionamentoRecusado('SIGLA_EM_USO', `A sigla ${input.slug} já é de outra instituição (outro CNPJ)`);
    if (mesmoCnpj && mesmoCnpj.slug !== input.slug) throw new ProvisionamentoRecusado('CNPJ_EM_USO', `O CNPJ ${input.cnpj} já é da instituição ${mesmoCnpj.slug}`);
  }

  const tenant = await master.tenant.upsert({
    where: { slug: input.slug },
    update: {},
    create: {
      slug: input.slug,
      name: input.name,
      kind: input.kind,
      cnpj: input.cnpj,
      ibgeCode: input.ibgeCode,
      uf: input.uf,
      timeZone: input.timeZone ?? 'America/Sao_Paulo',
      settings: (input.settings ?? {}) as object,
      status: 'PROVISIONANDO',
      database: {
        create: {
          dbName,
          primaryHost: input.primaryHost,
          primaryPort: port,
          replicaHost: input.replicaHost ?? null,
          replicaPort: input.replicaPort ?? null,
          credentialsRef,
        },
      },
    },
  });

  const admin = credentials(credentialsRef, 'admin');
  const owner = credentials(credentialsRef, 'oltp');
  const adminClient = new Client({
    host: input.primaryHost,
    port,
    database: process.env.PG_ADMIN_DATABASE ?? 'postgres',
    user: admin.user,
    password: admin.password,
    ssl: dbSslEnabled() ? { rejectUnauthorized: true } : undefined,
  });
  await adminClient.connect();
  try {
    const exists = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (exists.rowCount === 0) {
      // Identificadores não aceitam parâmetros; o nome já foi validado pelo padrão do slug.
      await adminClient.query(`CREATE DATABASE "${dbName}" OWNER "${roleName(owner.user).replace(/"/g, '')}"`);
    }
  } finally {
    await adminClient.end();
  }

  const url = connectionUrl(input.primaryHost, port, dbName, owner);
  await applyMigrations(url, 'tenant', { fuso: tenant.timeZone });
  // A unidade e o gestor vêm antes do ATIVO: a instituição liberada já tem quem entre.
  const acessoInicial = input.acessoInicial ? await criarAcessoInicial(url, input.ibgeCode, input.acessoInicial) : undefined;
  await master.tenant.update({
    where: { id: tenant.id },
    // Só a criação (ou a retomada dela) libera a instituição: repetir o provisionamento não reativa a suspensa.
    data: { ...(tenant.status === 'PROVISIONANDO' ? { status: 'ATIVO' as const } : {}), database: { update: { schemaVersion: latestMigration('tenant'), migratedAt: new Date() } } },
  });
  await master.platformAudit.create({ data: { action: 'tenant.provisionado', tenantId: tenant.id, details: { dbName } } });
  return { tenantId: tenant.id, dbName, ...(acessoInicial ? { acessoInicial } : {}) };
}

/**
 * Unidade inicial e primeiro gestor (papel GESTOR lotado nela, senha provisória com troca obrigatória no primeiro
 * acesso), numa transação do banco da instituição, com a trilha de auditoria dela (sem operador: é a plataforma).
 * Na instituição vazia, cria os dois. Repetida antes de alguém entrar, com o mesmo CPF de gestor (a resposta da
 * primeira vez se perdeu), só gera uma nova senha provisória. Com outro CPF, ou depois do primeiro acesso, recusa:
 * daí em diante o acesso é da Administração da instituição.
 */
async function criarAcessoInicial(connectionString: string, ibgeCode: string, a: AcessoInicial): Promise<AcessoInicialCriado> {
  const cpf = onlyDigits(a.gestor.cpf);
  const cnesInformado = a.unidade.cnes ? onlyDigits(a.unidade.cnes) : '';
  const cnes = cnesInformado || CNES_PENDENTE;
  const cbo = a.gestor.cbo ? onlyDigits(a.gestor.cbo) : CBO_GESTOR_PADRAO;
  const email = a.gestor.email?.trim().toLowerCase() || null;
  const senhaProvisoria = generateProvisionalPassword();
  const passwordHash = await hashPassword(senhaProvisoria);
  const db = new TenantClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    return await db.$transaction(async (tx) => {
      // Uma criação por vez na mesma instituição (duas chamadas repetidas ao mesmo tempo não criam dois gestores).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('omnisaude_acesso_inicial'))`;
      const jaEntrou = await tx.user.findFirst({ where: { lastLoginAt: { not: null } }, select: { id: true } });
      if (jaEntrou) throw new ProvisionamentoRecusado('INSTITUICAO_EM_USO', 'A instituição já existe e está em uso: o acesso dos profissionais é feito pela Administração dela');
      const existentes = await tx.user.findMany({ select: { id: true, cpf: true, name: true, email: true } });
      if (existentes.length) {
        const mesmo = existentes.find((u) => u.cpf === cpf);
        if (!mesmo || existentes.length > 1) throw new ProvisionamentoRecusado('GESTOR_DIFERENTE', 'A instituição já tem um primeiro gestor, com outro CPF: repita a criação com os mesmos dados');
        const lotacao = await tx.userAssignment.findFirst({ where: { userId: mesmo.id, role: 'GESTOR' }, include: { unit: true }, orderBy: { unit: { createdAt: 'asc' } } });
        if (!lotacao) throw new ProvisionamentoRecusado('GESTOR_DIFERENTE', 'O CPF informado já está na instituição sem o papel de gestor');
        await tx.user.update({ where: { id: mesmo.id }, data: { passwordHash, mustChangePassword: true, failedLogins: 0, lockedUntil: null, active: true } });
        await appendAudit(tx, { mfa: false, action: 'plataforma.gestor_inicial_senha', entityType: 'User', entityId: mesmo.id, payload: {} });
        const u = lotacao.unit;
        return {
          unidade: { id: u.id, nome: u.name, tipo: u.type, cnes: u.cnes, cnesPendente: u.cnes === CNES_PENDENTE },
          gestor: { id: mesmo.id, nome: mesmo.name, cpf: mesmo.cpf, email: mesmo.email },
          senhaProvisoria,
          situacao: 'senha_refeita' as const,
        };
      }
      const unit = (await tx.unit.findUnique({ where: { cnes } })) ?? (await tx.unit.create({ data: { name: a.unidade.nome.trim(), type: a.unidade.tipo, cnes, ibgeCode: onlyDigits(ibgeCode) } }));
      await appendAudit(tx, { mfa: false, action: 'plataforma.unidade_inicial', entityType: 'Unit', entityId: unit.id, payload: { cnes: unit.cnes, name: unit.name, type: unit.type } });
      const user = await tx.user.create({
        data: { cpf, name: a.gestor.nome.trim(), email, passwordHash, mustChangePassword: true, assignments: { create: [{ unitId: unit.id, role: 'GESTOR', cbo }] } },
      });
      await appendAudit(tx, { mfa: false, action: 'plataforma.gestor_inicial', entityType: 'User', entityId: user.id, payload: { cpf, name: user.name, unitId: unit.id, role: 'GESTOR', cbo } });
      return {
        unidade: { id: unit.id, nome: unit.name, tipo: unit.type, cnes: unit.cnes, cnesPendente: unit.cnes === CNES_PENDENTE },
        gestor: { id: user.id, nome: user.name, cpf: user.cpf, email: user.email },
        senhaProvisoria,
        situacao: 'criado' as const,
      };
    });
  } finally {
    await db.$disconnect();
  }
}

/** Aplica migrações pendentes em todos os bancos de tenant ativos (usado em cada deploy). */
export async function migrateAllTenants(master: MasterClient, credentials: CredentialsResolver) {
  const tenants = await master.tenant.findMany({ where: { status: { in: ['ATIVO', 'PROVISIONANDO'] } }, include: { database: true } });
  const results: { slug: string; applied: string[]; error?: string }[] = [];
  for (const t of tenants) {
    if (!t.database) continue;
    try {
      const cred = credentials(t.database.credentialsRef, 'oltp');
      const url = connectionUrl(t.database.primaryHost, t.database.primaryPort, t.database.dbName, cred);
      const applied = await applyMigrations(url, 'tenant', { fuso: t.timeZone });
      if (applied.length) {
        await master.tenantDatabase.update({
          where: { tenantId: t.id },
          data: { schemaVersion: latestMigration('tenant'), migratedAt: new Date() },
        });
      }
      results.push({ slug: t.slug, applied });
    } catch (err) {
      results.push({ slug: t.slug, applied: [], error: (err as Error).message });
    }
  }
  return results;
}
