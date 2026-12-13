import { completarDemoNoBanco, createMasterClient, demoFixtures, envCredentials, seedDemo, verifyAuditChain } from '@omnisaude/database';
import { localDateString, SITUACOES_EXIBIDAS_ENCAMINHAMENTO } from '@omnisaude/shared';
import { writeFileSync } from 'node:fs';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

/**
 * Reverificação adversarial (c5r1): a complementação da demonstração num cenário diferente do teste regular (a
 * demonstração carregada há 40 dias, com a malha e a consolidação, como a da produção; e duas partidas ao mesmo tempo),
 * e o interruptor da regulação e o escopo por amostra, pela API.
 */
const enabled = await pgAvailable();
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const VELHA = `t-zzc5r1velha${SUFIXO}`.slice(0, 40);
const BANCO_VELHA = `tenant_db_${VELHA.replace(/-/g, '_')}`;
const SAIDA = '/tmp/claude-0/s/065726416307/scratchpad/fase1/construtor/reverificar-1';
const { DEMO_TENANT, DESTINOS_DEMO, ENCAMINHAMENTOS_DEMO, STAFF, DEMO_PASSWORD } = demoFixtures;
const FUSO = DEMO_TENANT.timeZone;
const DIA = 86_400_000;
const N = ENCAMINHAMENTOS_DEMO.length;
const PODEM_MUDAR = new Set(['referral_destinations', 'referrals', 'referral_events', 'encounters', 'clinical_notes', 'audit_entries', 'appointments', 'appointment_events', 'schedule_days', 'schedule_day_requesters']);

function urlDoBanco(banco: string, app = false) {
  const url = new URL(TEST_PG);
  if (app) return `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${banco}`;
  url.pathname = `/${banco}`;
  return url.toString();
}

async function conectar(banco: string) {
  const c = new Client({ connectionString: urlDoBanco(banco) });
  await c.connect();
  return c;
}

async function retrato(banco: string): Promise<Record<string, string[]>> {
  const c = await conectar(banco);
  try {
    const tabelas = (await c.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows.map((r) => r.t);
    const r: Record<string, string[]> = {};
    for (const t of tabelas) r[t] = (await c.query<{ h: string }>(`SELECT md5(x::text) AS h FROM "${t}" x ORDER BY 1`)).rows.map((l) => l.h);
    return r;
  } finally {
    await c.end();
  }
}

function comparar(antes: Record<string, string[]>, depois: Record<string, string[]>) {
  const mudaram: string[] = [];
  const novas: Record<string, number> = {};
  for (const [t, linhas] of Object.entries(antes)) {
    const resto = new Map<string, number>();
    for (const h of depois[t] ?? []) resto.set(h, (resto.get(h) ?? 0) + 1);
    for (const h of linhas) {
      const n = resto.get(h) ?? 0;
      if (!n) {
        mudaram.push(t);
        break;
      }
      resto.set(h, n - 1);
    }
    const n = (depois[t]?.length ?? 0) - linhas.length;
    if (n) novas[t] = n;
  }
  return { mudaram, novas };
}

/** Invariantes que valem em qualquer demonstração: a vaga ocupada uma vez só, o agendamento do interno, a situação. */
async function invariantes(banco: string) {
  const c = await conectar(banco);
  try {
    const duplas = (
      await c.query(
        `SELECT a.schedule_id, a.starts_at, a.seat, count(*)::int AS n FROM appointments a
          WHERE a.status IN ('AGENDADO','CONFIRMADO','ATENDIDO','FALTOU') AND NOT a.extra
          GROUP BY 1, 2, 3 HAVING count(*) > 1`,
      )
    ).rows;
    const situacoes = (await c.query<{ situacao: string; n: number }>(`SELECT situacao, count(*)::int AS n FROM bi.rel_referencias GROUP BY 1 ORDER BY 1`)).rows;
    const internosSemAgenda = (await c.query(`SELECT r.protocol FROM referrals r WHERE r.route = 'INTERNO' AND r.status = 'AGENDADO' AND r.appointment_id IS NULL`)).rows;
    const futuros = (await c.query(`SELECT r.protocol FROM referrals r WHERE r.created_at > now()`)).rows;
    const eventosFuturos = (await c.query(`SELECT count(*)::int AS n FROM referral_events WHERE at > now()`)).rows[0].n;
    // O interno agendado ainda no futuro e o realizado: o agendamento numa agenda ativa do CBO na unidade do destino.
    const foraDoDestino = (
      await c.query(
        `SELECT r.protocol FROM referrals r JOIN appointments a ON a.id = r.appointment_id JOIN schedules s ON s.id = a.schedule_id JOIN referral_destinations d ON d.id = r.destination_id
          WHERE s.cbo <> r.cbo OR a.unit_id <> d.unit_id`,
      )
    ).rows;
    return { duplas, situacoes, internosSemAgenda, futuros, eventosFuturos, foraDoDestino };
  } finally {
    await c.end();
  }
}

describe.runIf(enabled)('c5r1: complementação da demonstração (carga antiga, duas vezes, em paralelo) e o interruptor da regulação', () => {
  let t: TestApp;
  let banco: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const registro: Record<string, unknown> = {};

  beforeAll(async () => {
    t = await startTestApp('zzc5r1dm');
    banco = `tenant_db_${t.slug.replace(/-/g, '_')}`;
    const c = new Client({ connectionString: TEST_PG });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS ${BANCO_VELHA} WITH (FORCE)`);
    await c.end();
  }, 300_000);

  afterAll(async () => {
    writeFileSync(`${SAIDA}/zz-demo-registro.json`, JSON.stringify(registro, null, 1));
    await t?.close();
  });

  it('a demonstração carregada há 40 dias (com a malha e a consolidação, como a da produção) é completada uma vez, sem mudar nada; a segunda rodada não faz nada', async () => {
    const url = new URL(TEST_PG);
    const master = createMasterClient(process.env.MASTER_DATABASE_URL!);
    try {
      const r = await seedDemo({ master, credentials: envCredentials(), primaryHost: url.hostname, primaryPort: Number(url.port), slug: VELHA, now: new Date(Date.now() - 40 * DIA), territorioDemo: true, platformUser: true });
      expect(r.skipped).toBeFalsy();
    } finally {
      await master.$disconnect();
    }
    const antes = await retrato(BANCO_VELHA);
    const feito = await completarDemoNoBanco(urlDoBanco(BANCO_VELHA, true));
    registro.velha1 = feito;
    expect(feito).toMatchObject({ unidades: [], profissionais: [], lotacoes: [], destinos: DESTINOS_DEMO.map((d) => d.code) });
    const depois = await retrato(BANCO_VELHA);
    const { mudaram, novas } = comparar(antes, depois);
    registro.velhaNovas = novas;
    expect(mudaram).toEqual([]);
    expect(Object.keys(novas).filter((x) => !PODEM_MUDAR.has(x))).toEqual([]);
    const inv = await invariantes(BANCO_VELHA);
    registro.velhaInvariantes = inv;
    expect(feito.encaminhamentos).toHaveLength(N);
    expect(new Set(inv.situacoes.map((s) => s.situacao))).toEqual(new Set(Object.keys(SITUACOES_EXIBIDAS_ENCAMINHAMENTO)));
    expect(inv.duplas).toEqual([]);
    expect(inv.internosSemAgenda).toEqual([]);
    expect(inv.futuros).toEqual([]);
    expect(inv.eventosFuturos).toBe(0);
    expect(inv.foraDoDestino).toEqual([]);
    const tenants = t.app.get(TenantsService);
    expect(await verifyAuditChain(await tenants.client((await tenants.resolve(VELHA)).id))).toMatchObject({ ok: true });

    // Segunda e terceira partidas: nada.
    expect(await completarDemoNoBanco(urlDoBanco(BANCO_VELHA, true))).toEqual({ unidades: [], profissionais: [], lotacoes: [], destinos: [], encaminhamentos: [] });
    expect(await completarDemoNoBanco(urlDoBanco(BANCO_VELHA, true))).toEqual({ unidades: [], profissionais: [], lotacoes: [], destinos: [], encaminhamentos: [] });
    expect(comparar(depois, await retrato(BANCO_VELHA))).toEqual({ mudaram: [], novas: {} });

    // A fonte nova lê a demonstração antiga pela API (a gestora da instituição antiga).
    const staff = STAFF.find((s) => s.key === 'gestora')!;
    const login = await t.http().post('/api/auth/login').send({ tenant: VELHA, cpf: staff.cpf, password: DEMO_PASSWORD }).expect(200);
    const lot = (login.body.assignments as { unitName: string; unitId: string; role: string }[]).find((a) => a.role === 'GESTOR')!;
    const ctx = await t.http().post('/api/auth/context').set(auth(login.body.token)).send({ unitId: lot.unitId, role: lot.role }).expect(200);
    const hoje = localDateString(new Date(), FUSO);
    const especificacao = {
      v: 1,
      fonte: 'referencias',
      periodo: { tipo: 'absoluto', de: localDateString(new Date(Date.now() - 60 * DIA), FUSO), ate: hoje },
      colunas: ['protocolo', 'situacao', 'agendado_para', 'agenda', 'profissional_agendamento', 'dias_ate_agendamento', 'dias_ate_realizacao'].map((campo) => ({ campo })),
    };
    const rel = await t.http().post('/api/relatorios/executar').set(auth(ctx.body.token)).send({ especificacao });
    expect(rel.status, JSON.stringify(rel.body).slice(0, 500)).toBe(200);
    registro.velhaRelatorio = rel.body.linhas;
    expect(rel.body.totalLinhas).toBe(N);
  }, 900_000);

  it('duas partidas ao mesmo tempo na demonstração sem encaminhamentos: uma cria tudo, a outra nada; sem duplicar', async () => {
    const conexao = urlDoBanco(banco, true);
    const antes = await retrato(banco);
    const [a, b] = await Promise.all([completarDemoNoBanco(conexao), completarDemoNoBanco(conexao)]);
    registro.paralelo = { a, b };
    const criados = [a, b].filter((x) => x.encaminhamentos.length);
    expect(criados).toHaveLength(1);
    expect(criados[0]!.encaminhamentos).toHaveLength(N);
    expect([a, b].find((x) => !x.encaminhamentos.length)).toEqual({ unidades: [], profissionais: [], lotacoes: [], destinos: [], encaminhamentos: [] });
    const { mudaram, novas } = comparar(antes, await retrato(banco));
    expect(mudaram).toEqual([]);
    expect(novas.referrals).toBe(N);
    expect(novas.referral_destinations).toBe(DESTINOS_DEMO.length);
    const inv = await invariantes(banco);
    expect(inv.duplas).toEqual([]);
    const tenants = t.app.get(TenantsService);
    expect(await verifyAuditChain(await tenants.client((await tenants.resolve(t.slug)).id))).toMatchObject({ ok: true });
  }, 300_000);

  it('amostra: escopo da recepção da UPA igual ao SQL; CID recusado; regulação desligada tira a fonte, o modelo e a repetição, religada volta', async () => {
    const UPA = 'UPA 24h Norte';
    const recepcaoUpa = await t.login('recepcao', UPA, 'RECEPCAO');
    const gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    const hoje = localDateString(new Date(), FUSO);
    const periodo = { tipo: 'absoluto', de: localDateString(new Date(Date.now() - 60 * DIA), FUSO), ate: hoje };
    const c = await conectar(banco);
    let esperado: string[];
    let upa: string;
    try {
      upa = (await c.query<{ id: string }>(`SELECT id FROM units WHERE name = $1`, [UPA])).rows[0]!.id;
      esperado = (
        await c.query<{ protocol: string }>(
          `SELECT r.protocol FROM referrals r LEFT JOIN appointments a ON a.id = r.appointment_id
            WHERE (r.unit_id = $1 OR a.unit_id = $1) AND (r.created_at AT TIME ZONE $2)::date BETWEEN $3::date AND $4::date ORDER BY r.protocol`,
          [upa, FUSO, periodo.de, periodo.ate],
        )
      ).rows.map((r) => r.protocol);
    } finally {
      await c.end();
    }
    const spec = { v: 1, fonte: 'referencias', periodo, colunas: ['protocolo', 'situacao', 'unidade_solicitante', 'unidade_destino', 'paciente_cpf'].map((campo) => ({ campo })), ordenacao: [{ campo: 'protocolo' }] };
    // A recepção só roda modelo e fixo (sem relatorios.personalizar): o modelo compartilhado da gestora, no escopo de quem executa.
    const mRef = await t.http().post('/api/relatorios/modelos').set(auth(gestora)).send({ nome: 'Encaminhamentos c5r1', especificacao: spec, compartilhado: true });
    expect(mRef.status, JSON.stringify(mRef.body).slice(0, 300)).toBe(201);
    const r1 = await t.http().post(`/api/relatorios/modelos/${mRef.body.id}/executar`).set(auth(recepcaoUpa)).send({});
    expect(r1.status, JSON.stringify(r1.body).slice(0, 300)).toBe(200);
    expect(r1.body.escopo).toMatchObject({ tipo: 'unidade' });
    expect(r1.body.linhas.map((l: { protocolo: string }) => l.protocolo)).toEqual(esperado);
    expect(esperado.length).toBeGreaterThan(0);
    registro.recepcaoUpa = r1.body.linhas;
    const avulsa = await t.http().post('/api/relatorios/executar').set(auth(recepcaoUpa)).send({ especificacao: spec });
    expect([avulsa.status, avulsa.body.code]).toEqual([403, 'PROIBIDO']);
    const cid = await t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(gestora))
      .send({ especificacao: { ...spec, colunas: [{ campo: 'protocolo' }, { campo: 'cid' }] } });
    expect([cid.status, cid.body.code]).toEqual([403, 'CAMPO_NAO_PERMITIDO']);

    // O modelo da regulação (fonte encaminhamentos), salvo com a regulação ligada, e uma execução no histórico.
    const specReg = { v: 1, fonte: 'encaminhamentos', periodo, colunas: [{ campo: 'protocolo' }] };
    const modelo = await t.http().post('/api/relatorios/modelos').set(auth(gestora)).send({ nome: 'Regulação c5r1', especificacao: specReg, compartilhado: true });
    expect(modelo.status, JSON.stringify(modelo.body).slice(0, 300)).toBe(201);
    expect((await t.http().post(`/api/relatorios/modelos/${modelo.body.id}/executar`).set(auth(gestora)).send({})).status).toBe(200);

    const login = await t.http().post('/api/platform/login').send({ email: 'plataforma@omnisaude.dev', password: 'OmniSaude2026' }).expect(200);
    const plataforma = { authorization: `Bearer ${login.body.token}` };
    const instituicao = ((await t.http().get('/api/platform/tenants').set(plataforma)).body as { id: string; slug: string }[]).find((x) => x.slug === t.slug)!;
    const mudar = (ligada: boolean) => t.http().patch(`/api/platform/tenants/${instituicao.id}`).set(plataforma).send({ settings: { regulacaoEnabled: ligada } }).expect(200);
    await mudar(false);
    try {
      const cat = await t.http().get('/api/relatorios/catalogo').set(auth(gestora)).expect(200);
      expect(cat.body.fontes.map((f: { chave: string }) => f.chave)).not.toContain('encaminhamentos');
      expect(cat.body.fontes.map((f: { chave: string }) => f.chave)).toContain('referencias');
      expect(cat.body.fontesDesligadas).toEqual([{ chave: 'encaminhamentos', rotulo: 'Solicitações à regulação', motivo: 'A fonte Solicitações à regulação não está disponível: a regulação própria está desligada na instituição.' }]);
      const av = await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao: specReg });
      expect([av.status, av.body.code]).toEqual([403, 'FONTE_NAO_PERMITIDA']);
      const exp = await t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao: specReg, formato: 'csv' });
      expect([exp.status, exp.body.code]).toEqual([403, 'FONTE_NAO_PERMITIDA']);
      const lista = await t.http().get('/api/relatorios/modelos').set(auth(gestora)).expect(200);
      const m = lista.body.itens.find((x: { id: string }) => x.id === modelo.body.id);
      registro.modeloDesligado = m;
      expect(m).toMatchObject({ disponivel: false, impedimento: 'acesso' });
      const mx = await t.http().post(`/api/relatorios/modelos/${modelo.body.id}/executar`).set(auth(gestora)).send({});
      expect([mx.status, mx.body.code]).toEqual([403, 'FONTE_NAO_PERMITIDA']);
      const opcoes = await t.http().get('/api/relatorios/opcoes/usuarios').set(auth(gestora));
      registro.opcoesUsuariosDesligada = opcoes.status;
      // Os outros seguem: Encaminhamentos (do atendimento) e um fixo da agenda.
      const ref = await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao: { ...spec, colunas: [{ campo: 'protocolo' }] } });
      expect(ref.status).toBe(200);
    } finally {
      await mudar(true);
    }
    const volta = await t.http().post(`/api/relatorios/modelos/${modelo.body.id}/executar`).set(auth(gestora)).send({});
    expect(volta.status).toBe(200);
  }, 300_000);
});
