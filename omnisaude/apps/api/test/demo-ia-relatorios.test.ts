import { createMasterClient, demoNaPartida, envCredentials, type MasterClient } from '@omnisaude/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MASTER_DB, TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

/**
 * A IA dos relatórios na demonstração (decisão 3 da entrega 6): a carga do zero grava iaRelatoriosEnabled = true; na
 * demonstração já publicada, a partida (o passo da demonstração do `cli.js boot`) liga a chave só quando ela nunca foi
 * gravada, uma vez só, e o valor gravado (inclusive o false da plataforma) fica como está.
 */
const enabled = await pgAvailable();

describe.runIf(enabled)('IA dos relatórios na demonstração: carga do zero e partida', () => {
  let t: TestApp;
  let master: MasterClient;
  let tenantId: string;
  let banco: string;
  let gestora: string;
  let plataforma: { authorization: string };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const disponibilidade = async () => (await t.http().get('/api/relatorios/catalogo').set(auth(gestora)).expect(200)).body.ia;
  const montar = () => t.http().post('/api/relatorios/ia/montar').set(auth(gestora)).send({ pedido: 'agendamentos do mês passado por profissional, com as faltas' });
  /** As preferências como estão gravadas no master (sem a normalização da API). */
  const gravado = async () => ((await master.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { settings: true } })).settings ?? {}) as Record<string, unknown>;
  const mudouNoMaster = () => t.app.get(TenantsService).connections.invalidate();

  /** O passo da demonstração da partida da produção, com o master próprio dela, como o boot faz. */
  async function partida() {
    const url = new URL(TEST_PG);
    const logs: string[] = [];
    const erros: string[] = [];
    const masterDaPartida = createMasterClient(process.env.MASTER_DATABASE_URL!);
    try {
      await demoNaPartida({
        master: masterDaPartida,
        credentials: envCredentials(),
        primaryHost: url.hostname,
        primaryPort: Number(url.port),
        platformUser: true,
        slug: t.slug,
        log: (m) => logs.push(m),
        erro: (m) => erros.push(m),
      });
    } finally {
      await masterDaPartida.$disconnect();
    }
    expect(erros).toEqual([]);
    expect(logs[0]).toBe(`Tenant demo já existe (${banco})`);
    mudouNoMaster();
  }

  beforeAll(async () => {
    t = await startTestApp('demoia', { OMNI_AI_SIMULADO: '1', ANTHROPIC_API_KEY: '' });
    master = t.app.get<MasterClient>(MASTER_DB);
    tenantId = (await t.app.get(TenantsService).resolve(t.slug)).id;
    banco = `tenant_db_${t.slug.replace(/-/g, '_')}`;
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    plataforma = auth((await t.http().post('/api/platform/login').send({ email: 'plataforma@omnisaude.dev', password: 'OmniSaude2026' }).expect(200)).body.token);
  }, 240_000);

  afterAll(async () => {
    delete process.env.OMNI_AI_SIMULADO;
    await t?.close();
  });

  it('a carga do zero grava a chave ligada, com o simulador e o ditado, e a gestão monta com a IA (modelo simulado)', async () => {
    expect(await gravado()).toMatchObject({ iaRelatoriosEnabled: true, simulador: true, ditadoEnabled: true, aiEnabled: true });
    expect(await disponibilidade()).toMatchObject({ disponivel: true, motivo: null });
    const r = await montar().expect(200);
    expect(r.body).toMatchObject({ situacao: 'montado', modelo: 'fake', especificacao: { fonte: 'agendamentos', modo: 'sintetico' } });
  });

  it('na demonstração já povoada sem a chave, a partida liga só ela, sem mexer no resto; a partida seguinte não muda nada', async () => {
    await master.$executeRaw`UPDATE tenants SET settings = settings - 'iaRelatoriosEnabled' WHERE id = ${tenantId}::uuid`;
    mudouNoMaster();
    const antes = await gravado();
    expect(antes).not.toHaveProperty('iaRelatoriosEnabled');
    expect(await disponibilidade()).toMatchObject({ disponivel: false, motivo: 'DESLIGADA' });

    await partida();
    const depois = await gravado();
    expect(depois).toEqual({ ...antes, iaRelatoriosEnabled: true });
    expect(await disponibilidade()).toMatchObject({ disponivel: true, motivo: null });

    await partida();
    expect(await gravado()).toEqual(depois);
  }, 600_000);

  it('com a chave gravada false (a plataforma desligou a IA da demonstração), a partida não muda o valor', async () => {
    try {
      const desligada = await t
        .http()
        .patch(`/api/platform/tenants/${tenantId}`)
        .set(plataforma)
        .send({ settings: { iaRelatoriosEnabled: false } })
        .expect(200);
      expect(desligada.body.settings.iaRelatoriosEnabled).toBe(false);
      mudouNoMaster();
      const antes = await gravado();
      expect(antes.iaRelatoriosEnabled).toBe(false);

      await partida();
      await partida();
      expect(await gravado()).toEqual(antes);
      expect(await disponibilidade()).toMatchObject({ disponivel: false, motivo: 'DESLIGADA' });
      expect((await montar().expect(403)).body.code).toBe('IA_DESATIVADA');
    } finally {
      await t
        .http()
        .patch(`/api/platform/tenants/${tenantId}`)
        .set(plataforma)
        .send({ settings: { iaRelatoriosEnabled: true } })
        .expect(200);
      mudouNoMaster();
    }
  }, 600_000);
});
