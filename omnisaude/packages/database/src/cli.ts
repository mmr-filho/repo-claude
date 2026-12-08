#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { bootstrapCluster } from './bootstrap';
import type { PrismaClient as MasterClient } from './generated/master/client';
import { applyMigrations } from './migrate';
import { hashPassword, passwordProblems } from './passwords';
import { registrarFalhaDePartida } from './partida';
import { lerModulos, migrateAllTenants, preferenciasDaInstituicaoNova, provisionTenant, ProvisionamentoRecusado } from './provision';
import { completarDemoNoBanco } from './seed/completar';
import { DEMO_PLATFORM_EMAIL, seedDemo } from './seed/demo';
import { connectionUrl, createMasterClient, envCredentials } from './tenancy';

/**
 * Operação da base de dados:
 *   migrate                aplica migrações no master_auth_db e em todos os tenants
 *   tenant:create          provisiona um novo tenant (banco dedicado + roteamento) com a unidade inicial e o primeiro
 *                          gestor, que recebe uma senha provisória (mostrada uma única vez)
 *   seed                   cria o tenant de demonstração "demo" (somente desenvolvimento)
 *   bootstrap              cria papéis e o banco master num PostgreSQL gerenciado (usa TENANT_ADMIN_*)
 *   boot                   partida do container: bootstrap (BOOTSTRAP=true), demo (SEED_DEMO=true) e migrate
 *                          (falha de um tenant fica no log, sem impedir a API de subir)
 *
 * Variáveis: MASTER_DATABASE_URL, TENANT_DB_HOST, TENANT_DB_PORT, TENANT_REPLICA_HOST, TENANT_REPLICA_PORT,
 * TENANT_DB_USER/PASSWORD, TENANT_ADMIN_USER/PASSWORD, TENANT_BI_USER/PASSWORD e, em seed/boot,
 * PLATFORM_ADMIN_EMAIL/PASSWORD (conta de operação da plataforma).
 */
/** Passo em que a partida (`boot`) está: vai para a mensagem de diagnóstico se ela falhar. */
let etapa = 'configuração';

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const masterUrl = required('MASTER_DATABASE_URL');
  const masterDb = decodeURIComponent(new URL(masterUrl).pathname.slice(1));
  const credentials = envCredentials();
  const host = process.env.TENANT_DB_HOST ?? 'localhost';
  const port = Number(process.env.TENANT_DB_PORT ?? 5432);
  const replicaHost = process.env.TENANT_REPLICA_HOST || undefined;
  const replicaPort = process.env.TENANT_REPLICA_PORT ? Number(process.env.TENANT_REPLICA_PORT) : undefined;

  if (command === 'bootstrap' || command === 'boot') {
    if (command === 'bootstrap' || process.env.BOOTSTRAP === 'true') {
      etapa = 'papéis e banco master (conexão com PG_ADMIN_USER)';
      await bootstrapCluster({ host, port, masterDb, credentials, log: console.log });
    }
    if (command === 'bootstrap') return;
    etapa = 'migrações do banco master (conexão com o usuário da aplicação)';
    await applyMigrations(masterUrl, 'master');
    const master = createMasterClient(masterUrl);
    try {
      if (process.env.SEED_DEMO === 'true') {
        etapa = 'instituição de demonstração';
        const result = await seedDemo({ master, credentials, primaryHost: host, primaryPort: port, replicaHost, replicaPort, platformUser: !process.env.PLATFORM_ADMIN_PASSWORD, territorioDemo: true });
        console.log(result.skipped ? `Tenant demo já existe (${result.dbName})` : `Tenant demo criado em ${result.dbName}`);
        // A carga só roda em instituição vazia: a demonstração já existente recebe as unidades, os acessos e as lotações
        // que a carga atual cria e que faltam nela. Falha aqui não impede a API de subir.
        if (result.skipped) {
          try {
            const feito = await completarDemoNoBanco(connectionUrl(host, port, result.dbName, credentials('default', 'oltp')));
            const partes = [
              feito.unidades.length ? `unidades: ${feito.unidades.join(', ')}` : '',
              feito.profissionais.length ? `profissionais: ${feito.profissionais.join(', ')}` : '',
              feito.lotacoes.length ? `lotações: ${feito.lotacoes.join(', ')}` : '',
            ].filter(Boolean);
            console.log(partes.length ? `Demonstração completada (${partes.join('; ')})` : 'Demonstração completa');
          } catch (err) {
            console.error(`Demonstração não completada (a API sobe assim mesmo): ${err instanceof Error ? err.message : err}`);
          }
        }
      }
      etapa = 'conta da plataforma (PLATFORM_ADMIN_PASSWORD)';
      await ensurePlatformAdmin(master);
      etapa = 'migrações das instituições';
      // Na partida, um tenant com migração falhando não derruba a API dos demais: o erro fica no log.
      for (const r of await migrateAllTenants(master, credentials)) {
        if (r.error) console.error(`${r.slug}: ERRO na migração (o tenant segue na versão anterior): ${r.error}`);
        else console.log(`${r.slug}: ${r.applied.length ? r.applied.join(', ') : 'em dia'}`);
      }
    } finally {
      await master.$disconnect();
    }
    return;
  }

  if (command === 'migrate') {
    const applied = await applyMigrations(masterUrl, 'master');
    console.log(`master_auth_db: ${applied.length ? applied.join(', ') : 'em dia'}`);
    const master = createMasterClient(masterUrl);
    try {
      for (const r of await migrateAllTenants(master, credentials)) {
        console.log(`${r.slug}: ${r.error ? `ERRO ${r.error}` : r.applied.length ? r.applied.join(', ') : 'em dia'}`);
        if (r.error) process.exitCode = 1;
      }
    } finally {
      await master.$disconnect();
    }
    return;
  }

  if (command === 'tenant:create') {
    const { values } = parseArgs({
      args: rest,
      options: {
        slug: { type: 'string' },
        name: { type: 'string' },
        kind: { type: 'string', default: 'PREFEITURA' },
        cnpj: { type: 'string' },
        ibge: { type: 'string' },
        uf: { type: 'string' },
        tz: { type: 'string', default: 'America/Sao_Paulo' },
        'unit-name': { type: 'string' },
        'unit-type': { type: 'string' },
        'unit-cnes': { type: 'string' },
        'manager-name': { type: 'string' },
        'manager-cpf': { type: 'string' },
        'manager-email': { type: 'string' },
        modules: { type: 'string' },
      },
    });
    if (!values.slug || !values.name || !values.cnpj || !values.ibge || !values.uf || !values['unit-name'] || !values['unit-type'] || !values['manager-name'] || !values['manager-cpf']) {
      throw new Error(
        'Uso: tenant:create --slug <slug> --name <nome> --cnpj <cnpj> --ibge <código IBGE> --uf <UF> --unit-name <unidade inicial> --unit-type <UBS|POLICLINICA|...> ' +
          '--manager-name <nome do gestor> --manager-cpf <CPF> [--unit-cnes <CNES>] [--manager-email <e-mail>] [--modules fase1 | pessoas,agenda,...] [--kind CONSORCIO] [--tz America/Manaus]',
      );
    }
    await applyMigrations(masterUrl, 'master');
    const master = createMasterClient(masterUrl);
    try {
      const result = await provisionTenant(master, credentials, {
        slug: values.slug,
        name: values.name,
        kind: values.kind as 'PREFEITURA',
        cnpj: values.cnpj.replace(/\D/g, ''),
        ibgeCode: values.ibge,
        uf: values.uf.toUpperCase(),
        timeZone: values.tz,
        settings: preferenciasDaInstituicaoNova(values.modules ? lerModulos(values.modules) : null),
        primaryHost: host,
        primaryPort: port,
        replicaHost,
        replicaPort,
        acessoInicial: {
          unidade: { nome: values['unit-name'], tipo: values['unit-type'].toUpperCase() as 'UBS', cnes: values['unit-cnes'] ?? null },
          gestor: { nome: values['manager-name'], cpf: values['manager-cpf'], email: values['manager-email'] ?? null },
        },
      });
      console.log(`Tenant provisionado: ${result.dbName} (${result.tenantId})`);
      const a = result.acessoInicial!;
      console.log(`Unidade inicial: ${a.unidade.nome} (CNES ${a.unidade.cnesPendente ? 'pendente: informe em Administração > Unidades' : a.unidade.cnes})`);
      console.log(`Gestor: ${a.gestor.nome} (CPF ${a.gestor.cpf})${a.situacao === 'senha_refeita' ? ', criado antes: nova senha provisória' : ''}`);
      // A senha não fica guardada em lugar nenhum: some quando este terminal for fechado.
      console.log(`Senha provisória (aparece só agora; a troca é obrigatória no primeiro acesso): ${a.senhaProvisoria}`);
    } catch (err) {
      if (err instanceof ProvisionamentoRecusado) throw new Error(`Criação recusada (${err.code}): ${err.message}`);
      throw err;
    } finally {
      await master.$disconnect();
    }
    return;
  }

  if (command === 'seed') {
    await applyMigrations(masterUrl, 'master');
    const master = createMasterClient(masterUrl);
    try {
      const result = await seedDemo({ master, credentials, primaryHost: host, primaryPort: port, replicaHost, replicaPort, platformUser: !process.env.PLATFORM_ADMIN_PASSWORD, territorioDemo: true });
      console.log(result.skipped ? `Tenant demo já populado (${result.dbName})` : `Tenant demo criado em ${result.dbName}`);
      await ensurePlatformAdmin(master);
    } finally {
      await master.$disconnect();
    }
    return;
  }

  throw new Error('Comandos: migrate | tenant:create | seed | bootstrap | boot');
}

/**
 * Com PLATFORM_ADMIN_PASSWORD, a conta de operação da plataforma (que cria e suspende tenants) usa essa senha,
 * e a conta da demonstração, de senha pública, fica desativada. Num endereço público isso é obrigatório.
 */
async function ensurePlatformAdmin(master: MasterClient) {
  const password = process.env.PLATFORM_ADMIN_PASSWORD;
  if (!password) return;
  const problems = passwordProblems(password);
  if (problems.length) throw new Error(`PLATFORM_ADMIN_PASSWORD: ${problems.join('; ')}`);
  const email = (process.env.PLATFORM_ADMIN_EMAIL || DEMO_PLATFORM_EMAIL).toLowerCase();
  const passwordHash = await hashPassword(password);
  await master.platformUser.upsert({
    where: { email },
    update: { passwordHash, active: true },
    create: { email, name: 'Operação da Plataforma', passwordHash },
  });
  if (email !== DEMO_PLATFORM_EMAIL) await master.platformUser.updateMany({ where: { email: DEMO_PLATFORM_EMAIL }, data: { active: false } });
  console.log(`Conta da plataforma conferida (${email})`);
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Defina ${name}`);
  return v;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  // Na partida do container, o servidor de diagnóstico (partida-falhou.js) mostra a etapa e o motivo, sem segredos.
  if (process.argv[2] === 'boot') registrarFalhaDePartida(etapa, err);
  process.exit(1);
});
