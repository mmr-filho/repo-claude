import { envCredentials, seedDemo, verifyAuditChain, type MasterClient } from '@omnisaude/database';
import { MOCK_CITIZENS } from '@omnisaude/mocks';
import { CNES_PENDENTE, completeCpf, MODULOS, MODULOS_FASE_1 } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_CONFIG, type AppConfig } from '../src/core/config';
import type { RequestContext } from '../src/core/context';
import { MASTER_DB, TenantsService } from '../src/core/database';
import { IntegrationConfigService } from '../src/modules/integrations/integration-config.service';
import { NfeService } from '../src/modules/pharmacy/nfe.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';
import { startMocks } from './mocks';

/*
 * Entrega 0 da Fase 1 (base para uso real): a instituição criada pela plataforma já nasce com a unidade inicial e o
 * primeiro gestor (senha provisória com troca obrigatória), com a IA e o simulador desligados e só os módulos pedidos.
 * Os relatórios recusam as rotas com o módulo desligado (o BI conversacional, que fazia o mesmo, saiu da API na entrega
 * 6), e as integrações sem simulador e sem configuração real dizem que não estão configuradas, sem chamar o simulador,
 * que segue valendo para a demonstração.
 */

const enabled = await pgAvailable();
const SUF = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const SLUG_A = `nova-a-${SUF}`.replace(/-$/, '');
const SLUG_B = `nova-b-${SUF}`.replace(/-$/, '');
const SLUG_C = `nova-c-${SUF}`.replace(/-$/, '');
const banco = (slug: string) => `tenant_db_${slug.replace(/-/g, '_')}`;
// O primeiro gestor da UNIRG usa o mesmo CPF da demonstração (rodada 2): cada instituição tem os seus usuários.
const CPF_GESTOR = completeCpf('100000009');
const CPF_RECEPCAO = completeCpf('300000001');

const corpoA = {
  slug: SLUG_A,
  name: 'Fundação de Teste (ambulatório)',
  kind: 'OUTRO',
  cnpj: '33444555000166',
  ibgeCode: '1709500',
  uf: 'TO',
  timeZone: 'America/Araguaina',
  unidade: { nome: 'Ambulatório Escola de Teste', tipo: 'POLICLINICA', cnes: '233.798-3' },
  gestor: { nome: 'Gestor da Instituição de Teste', cpf: CPF_GESTOR, email: ' Gestor@Exemplo.org ' },
  modulos: [...MODULOS_FASE_1],
};
const corpoB = {
  slug: SLUG_B,
  name: 'Prefeitura de Teste B',
  kind: 'PREFEITURA',
  cnpj: '44555666000177',
  ibgeCode: '1709500',
  uf: 'TO',
  unidade: { nome: 'UBS de Teste B', tipo: 'UBS', cnes: '' },
  gestor: { nome: 'Gestora de Teste B', cpf: completeCpf('300000002') },
};

describe.runIf(enabled)('instituição nova já utilizável (entrega 0 da Fase 1)', () => {
  let t: TestApp;
  let mocks: Awaited<ReturnType<typeof startMocks>>;
  let plat: { authorization: string };
  let requisicoesAoSimulador = 0;
  let tenantA = '';
  let unidadeA = '';
  let seedId = '';
  let tokenGestor = '';
  let tokenRecepcao = '';
  const senhasA: string[] = [];
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const criar = (corpo: object) => t.http().post('/api/platform/tenants').set(plat).send(corpo);
  const mudar = (id: string, corpo: object) => t.http().patch(`/api/platform/tenants/${id}`).set(plat).send(corpo).expect(200);
  const entrar = async (slug: string, cpf: string, password: string) => {
    const res = await t.http().post('/api/auth/login').send({ tenant: slug, cpf, password }).expect(200);
    const a = res.body.assignments[0] as { unitId: string; role: string };
    const ctx = await t.http().post('/api/auth/context').set(auth(res.body.token)).send({ unitId: a.unitId, role: a.role }).expect(200);
    return ctx.body.token as string;
  };
  const apagarBancos = async () => {
    const c = new Client({ connectionString: TEST_PG });
    await c.connect();
    for (const slug of [SLUG_A, SLUG_B, SLUG_C]) await c.query(`DROP DATABASE IF EXISTS ${banco(slug)} WITH (FORCE)`);
    await c.end();
  };

  beforeAll(async () => {
    await apagarBancos();
    mocks = await startMocks();
    mocks.server.on('request', () => requisicoesAoSimulador++);
    t = await startTestApp('instnova', { MOCKS_URL: mocks.url, RNDS_REQUESTER_CPF: '52998224725' });
    const login = await t.http().post('/api/platform/login').send({ email: 'plataforma@omnisaude.dev', password: 'OmniSaude2026' }).expect(200);
    plat = auth(login.body.token);
    seedId = (await t.app.get(TenantsService).resolve(t.slug)).id;
  });
  afterAll(async () => {
    await t?.close();
    await mocks?.close();
    await apagarBancos();
  });

  it('cria a instituição com a unidade inicial, o primeiro gestor e a senha provisória, mostrada só na resposta', async () => {
    const res = await criar(corpoA).expect(201);
    expect(res.body).toMatchObject({
      dbName: banco(SLUG_A),
      situacao: 'criado',
      unidade: { nome: 'Ambulatório Escola de Teste', tipo: 'POLICLINICA', cnes: '2337983', cnesPendente: false },
      gestor: { nome: 'Gestor da Instituição de Teste', cpf: CPF_GESTOR, email: 'gestor@exemplo.org' },
    });
    expect(res.body.senhaProvisoria).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
    tenantA = res.body.tenantId;
    unidadeA = res.body.unidade.id;
    senhasA.push(res.body.senhaProvisoria);

    const lista = await t.http().get('/api/platform/tenants').set(plat).expect(200);
    const a = lista.body.find((x: { slug: string }) => x.slug === SLUG_A);
    expect(a.status).toBe('ATIVO');
    // IA (OCR, ditado estruturado, assistente), ditado clínico por voz, WhatsApp, RNDS e simulador desligados; os
    // módulos da Fase 1.
    expect(a.settings).toMatchObject({ aiEnabled: false, assistantEnabled: false, ditadoEnabled: false, whatsappEnabled: false, rndsEnabled: false, simulador: false, modulos: [...MODULOS_FASE_1] });
    expect(JSON.stringify(lista.body)).not.toContain(res.body.senhaProvisoria);
    // A demonstração (a carga) segue com o simulador, o ditado e todos os módulos.
    expect(lista.body.find((x: { slug: string }) => x.slug === t.slug).settings).toMatchObject({ simulador: true, ditadoEnabled: true, modulos: null });
  });

  it('repetida antes do primeiro acesso (a resposta se perdeu), gera outra senha provisória, e a anterior deixa de valer', async () => {
    const res = await criar(corpoA).expect(201);
    expect(res.body).toMatchObject({ tenantId: tenantA, situacao: 'senha_refeita', unidade: { id: unidadeA }, gestor: { cpf: CPF_GESTOR } });
    expect(res.body.senhaProvisoria).not.toBe(senhasA[0]);
    await t.http().post('/api/auth/login').send({ tenant: SLUG_A, cpf: CPF_GESTOR, password: senhasA[0] }).expect(401);
    senhasA.push(res.body.senhaProvisoria);
  });

  it('o gestor entra com a senha provisória, troca a senha (obrigatório) e administra a instituição', async () => {
    tokenGestor = await entrar(SLUG_A, CPF_GESTOR, senhasA[1]!);
    const me = await t.http().get('/api/auth/me').set(auth(tokenGestor)).expect(200);
    expect(me.body.user.mustChangePassword).toBe(true);
    expect(me.body.context).toMatchObject({ role: 'GESTOR', unitName: 'Ambulatório Escola de Teste', cbo: '131205' });
    expect(me.body.modulos).toEqual([...MODULOS_FASE_1]);
    // A regulação própria fica ligada até a plataforma desligar (regulacaoEnabled ausente = ligada; a UNIRG desliga na publicação).
    expect(me.body.features).toEqual({ aiEnabled: false, whatsappEnabled: false, rndsEnabled: false, icpBrasilEnabled: false, ditadoEnabled: false, regulacaoEnabled: true });
    const antes = await t.http().get('/api/admin/units').set(auth(tokenGestor)).expect(403);
    expect(antes.body.code).toBe('SENHA_PROVISORIA');

    await t.http().post('/api/auth/password').set(auth(tokenGestor)).send({ current: senhasA[1], next: 'GestorTeste2026' }).expect(200);
    const unidades = await t.http().get('/api/admin/units').set(auth(tokenGestor)).expect(200);
    expect(unidades.body).toHaveLength(1);
    expect(unidades.body[0]).toMatchObject({ id: unidadeA, cnes: '2337983', type: 'POLICLINICA', ibgeCode: '1709500', active: true });
    // A demonstração continua com todos os módulos.
    const gestoraDemo = await t.login('gestora', 'UBS Centro', 'GESTOR');
    expect((await t.http().get('/api/auth/me').set(auth(gestoraDemo)).expect(200)).body.modulos).toEqual([...MODULOS]);
  });

  it('módulo desligado: as rotas dos relatórios respondem 403 MODULO_DESLIGADO; a chave "bi" segue aceita, sem efeito, e as rotas do BI não existem mais (404)', async () => {
    const semRelatorios = MODULOS_FASE_1.filter((m) => m !== 'relatorios');
    const desligado = await mudar(tenantA, { settings: { modulos: [...semRelatorios, 'bi', 'bi'] } });
    expect(desligado.body.settings.modulos).toEqual([...semRelatorios, 'bi']);
    for (const rota of ['/api/relatorios/catalogo', '/api/relatorios/modelos', '/api/relatorios/historico']) {
      const res = await t.http().get(rota).set(auth(tokenGestor)).expect(403);
      expect(res.body, rota).toMatchObject({ code: 'MODULO_DESLIGADO', message: 'O módulo Relatórios está desligado para esta instituição', details: { modulo: 'relatorios' } });
    }
    // O BI conversacional saiu da API (decisão 8 da entrega 6): com a chave "bi" na lista, as rotas dele não existem.
    const rotasBi: [string, string, object?][] = [
      ['get', '/api/bi/catalog'],
      ['get', '/api/bi/history'],
      ['post', '/api/bi/ask', { question: 'Quantos pacientes há?' }],
      ['post', '/api/bi/run', { sql: 'SELECT 1 AS um FROM pacientes' }],
      ['post', '/api/bi/export', { sql: 'SELECT 1 AS um FROM pacientes' }],
    ];
    for (const [metodo, rota, corpo] of rotasBi) {
      const req =
        metodo === 'get'
          ? t.http().get(rota)
          : t
              .http()
              .post(rota)
              .send(corpo ?? {});
      await req.set(auth(tokenGestor)).expect(404);
    }

    // null volta a "todos"; depois, de novo o conjunto da Fase 1, com os relatórios respondendo.
    await mudar(tenantA, { settings: { modulos: null } });
    expect((await t.http().get('/api/auth/me').set(auth(tokenGestor)).expect(200)).body.modulos).toEqual([...MODULOS]);
    await t.http().get('/api/bi/catalog').set(auth(tokenGestor)).expect(404);
    await mudar(tenantA, { settings: { modulos: [...MODULOS_FASE_1] } });
    await t.http().get('/api/relatorios/catalogo').set(auth(tokenGestor)).expect(200);
    await t
      .http()
      .patch(`/api/platform/tenants/${tenantA}`)
      .set(plat)
      .send({ settings: { modulos: ['agenda', 'relatorio'] } })
      .expect(400);
  });

  it('o gestor cadastra a recepção; sem simulador, o CADSUS diz que não está configurado e o simulador não é chamado', async () => {
    const criado = await t
      .http()
      .post('/api/admin/users')
      .set(auth(tokenGestor))
      .send({ cpf: CPF_RECEPCAO, name: 'Recepcionista de Teste', assignments: [{ unitId: unidadeA, role: 'RECEPCAO', cbo: '422105' }] })
      .expect(201);
    tokenRecepcao = await entrar(SLUG_A, CPF_RECEPCAO, criado.body.provisionalPassword);
    await t.http().post('/api/auth/password').set(auth(tokenRecepcao)).send({ current: criado.body.provisionalPassword, next: 'Recepcao2026x' }).expect(200);

    const antes = requisicoesAoSimulador;
    const cpf = MOCK_CITIZENS[0]!.cpf;
    const res = await t.http().get(`/api/integrations/cadsus?cpf=${cpf}`).set(auth(tokenRecepcao)).expect(503);
    expect(res.body).toMatchObject({ code: 'CADSUS_INDISPONIVEL', message: 'O CADSUS não está configurado para esta instituição' });
    expect(requisicoesAoSimulador).toBe(antes);
    // A demonstração (simulador ligado) consulta o simulador.
    const recepcaoDemo = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    expect((await t.http().get(`/api/integrations/cadsus?cpf=${cpf}`).set(auth(recepcaoDemo)).expect(200)).body.found).toBe(true);
    expect(requisicoesAoSimulador).toBeGreaterThan(antes);
  });

  it('sem simulador e sem configuração real: RNDS, PEC do e-SUS, SEFAZ e WhatsApp respondem que não estão configurados', async () => {
    const antes = requisicoesAoSimulador;
    expect((await t.http().get('/api/integrations/rnds/status').set(auth(tokenGestor)).expect(200)).body).toMatchObject({ configured: false, environment: null });
    expect((await t.http().post('/api/integrations/rnds/test').set(auth(tokenGestor)).expect(422)).body.code).toBe('RNDS_NAO_CONFIGURADA');
    expect((await t.http().get('/api/esus/status').set(auth(tokenGestor)).expect(200)).body.pec).toEqual({ configured: false, url: null, usuario: null, simulado: false });
    const tenants = t.app.get(TenantsService);
    const ctx = { tenant: await tenants.resolve(tenantA), db: await tenants.client(tenantA) } as RequestContext;
    await expect(t.app.get(NfeService).pendingFromSefaz(ctx)).rejects.toMatchObject({ code: 'SEFAZ_NAO_CONFIGURADA', status: 503 });
    const integ = t.app.get(IntegrationConfigService);
    expect(await integ.whatsapp(tenantA)).toBeNull();
    expect(await integ.rnds(tenantA)).toBeNull();
    expect(await integ.pec(tenantA)).toBeNull();
    expect(await integ.sefazUrl(tenantA)).toBeNull();
    // Sem WhatsApp configurado, o webhook da instituição não aceita eventos (nem sem assinatura).
    const evento = { object: 'whatsapp_business_account', entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.x', status: 'read' }] } }] }] };
    expect((await t.http().post(`/api/webhooks/whatsapp/${SLUG_A}`).send(evento).expect(404)).body.code).toBe('WEBHOOK_NAO_CONFIGURADO');
    await t.http().get(`/api/webhooks/whatsapp/${SLUG_A}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`).expect(404);
    expect(requisicoesAoSimulador).toBe(antes);
    // Na demonstração, tudo aponta para o simulador.
    expect(await integ.whatsapp(seedId)).toMatchObject({ baseUrl: `${mocks.url}/whatsapp` });
    expect(await integ.rnds(seedId)).toMatchObject({ environment: 'simulado', authUrl: `${mocks.url}/rnds/auth` });
    expect(await integ.pec(seedId)).toMatchObject({ url: `${mocks.url}/pec`, simulado: true });
    expect(await integ.sefazUrl(seedId)).toBe(`${mocks.url}/sefaz`);
  });

  it('com o simulador ligado, as URLs e credenciais reais do container não valem; desligado, valem as reais e nunca o simulador', async () => {
    const config = t.app.get<AppConfig>(APP_CONFIG);
    const reais = {
      WHATSAPP_BASE_URL: 'https://graph.exemplo.invalid',
      WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
      WHATSAPP_ACCESS_TOKEN: 'token-real',
      RNDS_ENVIRONMENT: 'homologacao' as const,
      PEC_URL: 'https://pec.exemplo.invalid',
      PEC_USUARIO: 'usuario-real',
      PEC_SENHA: 'senha-real',
      SEFAZ_URL: 'https://sefaz.exemplo.invalid/',
    };
    Object.assign(config, reais);
    try {
      const integ = t.app.get(IntegrationConfigService);
      expect(await integ.whatsapp(seedId)).toMatchObject({ baseUrl: `${mocks.url}/whatsapp`, phoneNumberId: '000000000000000', accessToken: 'token-de-desenvolvimento' });
      expect(await integ.rnds(seedId)).toMatchObject({ environment: 'simulado', ehrUrl: `${mocks.url}/rnds/ehr` });
      expect(await integ.pec(seedId)).toMatchObject({ url: `${mocks.url}/pec`, usuario: 'integracao', simulado: true });
      expect(await integ.sefazUrl(seedId)).toBe(`${mocks.url}/sefaz`);

      expect(await integ.whatsapp(tenantA)).toMatchObject({ baseUrl: 'https://graph.exemplo.invalid', phoneNumberId: '123456789012345', accessToken: 'token-real' });
      const rnds = await integ.rnds(tenantA);
      expect(rnds?.environment).toBe('homologacao');
      expect(rnds?.authUrl.startsWith(mocks.url)).toBe(false);
      expect(await integ.pec(tenantA)).toMatchObject({ url: 'https://pec.exemplo.invalid', usuario: 'usuario-real', simulado: false });
      expect(await integ.sefazUrl(tenantA)).toBe('https://sefaz.exemplo.invalid');
    } finally {
      for (const chave of Object.keys(reais)) delete (config as Record<string, unknown>)[chave];
    }
  });

  it('a plataforma liga e desliga o simulador da instituição, e o CADSUS acompanha sem reiniciar a API', async () => {
    const cpf = MOCK_CITIZENS[0]!.cpf;
    expect((await mudar(tenantA, { settings: { simulador: true } })).body.settings.simulador).toBe(true);
    expect((await t.http().get(`/api/integrations/cadsus?cpf=${cpf}`).set(auth(tokenRecepcao)).expect(200)).body.found).toBe(true);
    expect((await mudar(tenantA, { settings: { simulador: false } })).body.settings.simulador).toBe(false);
    const antes = requisicoesAoSimulador;
    await t.http().get(`/api/integrations/cadsus?cpf=${cpf}`).set(auth(tokenRecepcao)).expect(503);
    expect(requisicoesAoSimulador).toBe(antes);
  });

  it('sem CNES, a unidade nasce com o CNES pendente; sem a lista de módulos, todos', async () => {
    const res = await criar(corpoB).expect(201);
    expect(res.body.unidade).toMatchObject({ nome: 'UBS de Teste B', tipo: 'UBS', cnes: CNES_PENDENTE, cnesPendente: true });
    expect(res.body.gestor.email).toBeNull();
    const lista = await t.http().get('/api/platform/tenants').set(plat).expect(200);
    expect(lista.body.find((x: { slug: string }) => x.slug === SLUG_B).settings).toMatchObject({ modulos: null, simulador: false, aiEnabled: false, assistantEnabled: false, ditadoEnabled: false });
    const token = await entrar(SLUG_B, corpoB.gestor.cpf, res.body.senhaProvisoria);
    expect((await t.http().get('/api/auth/me').set(auth(token)).expect(200)).body.modulos).toEqual([...MODULOS]);
  });

  it('recusa campo a campo o dado inválido e, com 409, a sigla ou o CNPJ de outra instituição e a instituição já em uso', async () => {
    const invalido = await criar({ ...corpoA, slug: SLUG_C, cnpj: '55666777000188', unidade: { ...corpoA.unidade, cnes: '123' }, gestor: { ...corpoA.gestor, cpf: '111.111.111-11', email: 'sem-arroba' } }).expect(400);
    expect(invalido.body.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['unidade.cnes', 'gestor.cpf', 'gestor.email']));
    await criar({ ...corpoA, slug: SLUG_C, cnpj: '55666777000188', unidade: undefined }).expect(400);
    await criar({ ...corpoA, slug: SLUG_C, cnpj: '55666777000188', gestor: undefined }).expect(400);
    await criar({ ...corpoA, slug: SLUG_C, cnpj: '55666777000188', modulos: ['agenda', 'relatorio'] }).expect(400);
    await criar({ ...corpoA, slug: SLUG_C, cnpj: '55666777000188', unidade: { ...corpoA.unidade, tipo: 'AMBULATORIO' } }).expect(400);
    // Fuso que não existe (com acento): recusado no campo, antes de criar o banco (as datas da instituição dependem dele).
    const fuso = await criar({ ...corpoA, slug: SLUG_C, cnpj: '55666777000188', timeZone: 'America/Araguaína' }).expect(400);
    expect(fuso.body.details.map((d: { path: string }) => d.path)).toEqual(['timeZone']);

    const sigla = await criar({ ...corpoA, cnpj: '99888777000166' }).expect(409);
    expect(sigla.body).toMatchObject({ code: 'SIGLA_EM_USO' });
    const cnpj = await criar({ ...corpoA, slug: SLUG_C }).expect(409);
    expect(cnpj.body).toMatchObject({ code: 'CNPJ_EM_USO', message: `O CNPJ ${corpoA.cnpj} já é da instituição ${SLUG_A}` });
    const emUso = await criar(corpoA).expect(409);
    expect(emUso.body.code).toBe('INSTITUICAO_EM_USO');
    // A instituição B, cujo gestor já entrou com a senha provisória, também está em uso.
    expect((await criar(corpoB).expect(409)).body.code).toBe('INSTITUICAO_EM_USO');

    const lista = await t.http().get('/api/platform/tenants').set(plat).expect(200);
    expect(lista.body.map((x: { slug: string }) => x.slug)).not.toContain(SLUG_C);
    const c = new Client({ connectionString: TEST_PG });
    await c.connect();
    expect((await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [banco(SLUG_C)])).rowCount).toBe(0);
    await c.end();
  });

  it('a criação fica na trilha da plataforma (com o IP, o CPF mascarado e sem a senha) e na trilha da instituição', async () => {
    const master = t.app.get<MasterClient>(MASTER_DB);
    const registros = await master.platformAudit.findMany({ where: { tenantId: tenantA }, orderBy: { id: 'asc' } });
    const criacoes = registros.filter((r) => r.action === 'tenant.criar');
    expect(criacoes.map((r) => (r.details as { acessoInicial: string }).acessoInicial)).toEqual(['criado', 'senha_refeita']);
    expect(criacoes[0]!.details).toMatchObject({
      slug: SLUG_A,
      unidade: { id: unidadeA, cnes: '2337983', tipo: 'POLICLINICA' },
      gestor: { nome: 'Gestor da Instituição de Teste', cpf: `***.${CPF_GESTOR.slice(3, 6)}.${CPF_GESTOR.slice(6, 9)}-**` },
      modulos: [...MODULOS_FASE_1],
    });
    expect(criacoes[0]!.ip).toBeTruthy();
    expect(registros.some((r) => r.action === 'tenant.atualizar')).toBe(true);
    const tudo = JSON.stringify(await master.platformAudit.findMany({ select: { action: true, details: true, ip: true } }));
    for (const senha of senhasA) expect(tudo).not.toContain(senha);
    expect(tudo).not.toContain(CPF_GESTOR);
    const recusas = await master.platformAudit.findMany({ where: { action: 'tenant.criar_recusado' } });
    expect(recusas.map((r) => (r.details as { motivo: string }).motivo)).toEqual(expect.arrayContaining(['SIGLA_EM_USO', 'CNPJ_EM_USO', 'INSTITUICAO_EM_USO']));

    const db = await t.app.get(TenantsService).client(tenantA);
    const trilha = await db.auditEntry.findMany({ where: { action: { startsWith: 'plataforma.' } }, orderBy: { seq: 'asc' } });
    expect(trilha.map((e) => e.action)).toEqual(['plataforma.unidade_inicial', 'plataforma.gestor_inicial', 'plataforma.gestor_inicial_senha']);
    expect(trilha.every((e) => e.userId === null)).toBe(true);
    expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
  });

  it('a instituição suspensa não volta a ativa por uma nova criação', async () => {
    await mudar(tenantA, { status: 'SUSPENSO' });
    expect((await criar(corpoA).expect(409)).body.code).toBe('INSTITUICAO_EM_USO');
    const lista = await t.http().get('/api/platform/tenants').set(plat).expect(200);
    expect(lista.body.find((x: { slug: string }) => x.slug === SLUG_A).status).toBe('SUSPENSO');
    await mudar(tenantA, { status: 'ATIVO' });
  });

  it('a carga da demonstração liga o simulador e o ditado da demonstração criada antes deles, mantém o valor gravado e não reativa a suspensa', async () => {
    const master = t.app.get<MasterClient>(MASTER_DB);
    const url = new URL(TEST_PG);
    const carga = () => seedDemo({ master, credentials: envCredentials(), primaryHost: url.hostname, primaryPort: Number(url.port), slug: t.slug });
    const gravado = async () => (await master.tenant.findUniqueOrThrow({ where: { id: seedId } })) as { status: string; settings: Record<string, unknown> };
    try {
      await master.$executeRaw`UPDATE tenants SET settings = settings - 'simulador' - 'ditadoEnabled', status = 'SUSPENSO' WHERE id = ${seedId}::uuid`;
      expect((await gravado()).settings).not.toHaveProperty('simulador');
      expect((await gravado()).settings).not.toHaveProperty('ditadoEnabled');
      expect((await carga()).skipped).toBe(true);
      expect(await gravado()).toMatchObject({ status: 'SUSPENSO', settings: { simulador: true, ditadoEnabled: true } });

      // Só falta o ditado: ele é ligado e o simulador gravado fica como está.
      await master.$executeRaw`UPDATE tenants SET settings = jsonb_set(settings - 'ditadoEnabled', '{simulador}', 'false'::jsonb) WHERE id = ${seedId}::uuid`;
      await carga();
      expect((await gravado()).settings).toMatchObject({ simulador: false, ditadoEnabled: true });

      await master.$executeRaw`UPDATE tenants SET settings = jsonb_set(settings, '{ditadoEnabled}', 'false'::jsonb) WHERE id = ${seedId}::uuid`;
      await carga();
      expect((await gravado()).settings).toMatchObject({ simulador: false, ditadoEnabled: false });
    } finally {
      await master.$executeRaw`UPDATE tenants SET settings = settings || '{"simulador": true, "ditadoEnabled": true}'::jsonb, status = 'ATIVO' WHERE id = ${seedId}::uuid`;
      t.app.get(TenantsService).connections.invalidate();
    }
  });

  it('a plataforma gera uma nova senha provisória para o gestor: troca obrigatória, sessões abertas encerradas, bloqueio zerado e as duas trilhas', async () => {
    const master = t.app.get<MasterClient>(MASTER_DB);
    const db = await t.app.get(TenantsService).client(tenantA);
    const novaSenha = (slug: string, corpo: object, cabecalho: object = plat) => t.http().post(`/api/platform/tenants/${slug}/gestores/senha`).set(cabecalho).send(corpo);
    const cpfComPontos = `${CPF_GESTOR.slice(0, 3)}.${CPF_GESTOR.slice(3, 6)}.${CPF_GESTOR.slice(6, 9)}-${CPF_GESTOR.slice(9)}`;
    const login = (password: string) => t.http().post('/api/auth/login').send({ tenant: SLUG_A, cpf: CPF_GESTOR, password });

    // A sessão aberta antes da recuperação (o gestor trocou a senha no começo da suíte).
    const antiga = await entrar(SLUG_A, CPF_GESTOR, 'GestorTeste2026');
    await t.http().get('/api/admin/units').set(auth(antiga)).expect(200);
    // O token guarda só o segundo da emissão: a recuperação vem num segundo seguinte.
    const emitido = (JSON.parse(Buffer.from(antiga.split('.')[1]!, 'base64url').toString()) as { iat: number }).iat;
    const espera = (emitido + 1) * 1000 - Date.now();
    if (espera > 0) await new Promise((r) => setTimeout(r, espera));
    // Quem esqueceu a senha errou até bloquear a conta.
    for (let i = 0; i < 5; i++) await login('SenhaErrada2026').expect(401);
    expect((await login('GestorTeste2026').expect(429)).body.code).toBe('CONTA_BLOQUEADA');

    // Só com o token da plataforma; CPF inválido é 400; instituição ou gestor inexistente, o mesmo 404.
    await novaSenha(SLUG_A, { cpf: CPF_GESTOR }, {}).expect(401);
    await novaSenha(SLUG_A, { cpf: '123.456.789-00' }).expect(400);
    const semInstituicao = await novaSenha(`nao-existe-${SUF}`, { cpf: CPF_GESTOR }).expect(404);
    const naoGestor = await novaSenha(SLUG_A, { cpf: CPF_RECEPCAO }).expect(404);
    const foraDaInstituicao = await novaSenha(SLUG_A, { cpf: completeCpf('300000099') }).expect(404);
    expect(semInstituicao.body).toMatchObject({ code: 'NAO_ENCONTRADO', message: 'Instituição ou gestor não encontrado' });
    expect(naoGestor.body).toEqual(semInstituicao.body);
    expect(foraDaInstituicao.body).toEqual(semInstituicao.body);
    // O gestor desativado não recebe senha nova.
    await db.user.update({ where: { cpf: CPF_GESTOR }, data: { active: false } });
    try {
      expect((await novaSenha(SLUG_A, { cpf: CPF_GESTOR }).expect(404)).body).toEqual(semInstituicao.body);
    } finally {
      await db.user.update({ where: { cpf: CPF_GESTOR }, data: { active: true } });
    }
    // A instituição suspensa responde como nas outras rotas.
    await mudar(tenantA, { status: 'SUSPENSO' });
    try {
      expect((await novaSenha(SLUG_A, { cpf: CPF_GESTOR }).expect(403)).body.code).toBe('TENANT_INDISPONIVEL');
    } finally {
      await mudar(tenantA, { status: 'ATIVO' });
    }

    const res = await novaSenha(SLUG_A.toUpperCase(), { cpf: cpfComPontos }).expect(200);
    expect(res.body).toMatchObject({ gestor: { nome: 'Gestor da Instituição de Teste', cpf: CPF_GESTOR, email: 'gestor@exemplo.org' } });
    const senha = res.body.senhaProvisoria as string;
    expect(senha).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);

    // A sessão aberta antes acabou: nem a API, nem a conta, nem a troca de unidade ou papel (que daria um token novo).
    expect((await t.http().get('/api/admin/units').set(auth(antiga)).expect(401)).body.message).toBe('Sessão encerrada: entre de novo');
    await t.http().get('/api/auth/me').set(auth(antiga)).expect(401);
    expect((await t.http().post('/api/auth/context').set(auth(antiga)).send({ unitId: unidadeA, role: 'GESTOR' }).expect(401)).body.code).toBe('SESSAO_ENCERRADA');
    // A senha anterior não vale; a provisória entra (o bloqueio foi zerado) e obriga a troca.
    await login('GestorTeste2026').expect(401);
    const nova = await entrar(SLUG_A, CPF_GESTOR, senha);
    expect((await t.http().get('/api/auth/me').set(auth(nova)).expect(200)).body.user.mustChangePassword).toBe(true);
    expect((await t.http().get('/api/admin/units').set(auth(nova)).expect(403)).body.code).toBe('SENHA_PROVISORIA');
    await t.http().post('/api/auth/password').set(auth(nova)).send({ current: senha, next: 'GestorNovo2026x' }).expect(200);
    await t.http().get('/api/admin/units').set(auth(nova)).expect(200);
    // Depois da troca, a sessão antiga continua encerrada; a de quem trocou segue.
    await t.http().get('/api/admin/units').set(auth(antiga)).expect(401);
    await t.http().post('/api/auth/context').set(auth(nova)).send({ unitId: unidadeA, role: 'GESTOR' }).expect(200);

    // Trilha da plataforma: a recuperação com o IP e o CPF mascarado, as recusas, e nunca a senha nem o CPF inteiro.
    const registros = await master.platformAudit.findMany({ where: { action: { startsWith: 'tenant.gestor_senha' } }, orderBy: { id: 'asc' } });
    const feitas = registros.filter((r) => r.action === 'tenant.gestor_senha');
    expect(feitas).toHaveLength(1);
    expect(feitas[0]).toMatchObject({ tenantId: tenantA, details: { slug: SLUG_A, gestor: { nome: 'Gestor da Instituição de Teste', cpf: `***.${CPF_GESTOR.slice(3, 6)}.${CPF_GESTOR.slice(6, 9)}-**` } } });
    expect(feitas[0]!.ip).toBeTruthy();
    expect(registros.filter((r) => r.action === 'tenant.gestor_senha_recusada')).toHaveLength(4);
    const tudo = JSON.stringify(registros.map((r) => ({ action: r.action, details: r.details, ip: r.ip })));
    expect(tudo).not.toContain(senha);
    for (const cpf of [CPF_GESTOR, CPF_RECEPCAO]) expect(tudo).not.toContain(cpf);
    // Trilha encadeada da instituição: sem operador (é a plataforma), com o IP.
    const trilha = await db.auditEntry.findMany({ where: { action: 'plataforma.gestor_senha' } });
    expect(trilha).toHaveLength(1);
    expect(trilha[0]).toMatchObject({ userId: null, entityType: 'User', entityId: res.body.gestor.id });
    expect(trilha[0]!.ip).toBeTruthy();
    expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
  });
});
