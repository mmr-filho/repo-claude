import { completarDemoNoBanco, createMasterClient, demoFixtures, demoNaPartida, envCredentials, migrateAllTenants, verifyAuditChain } from '@omnisaude/database';
import { completeCpf, localDateString, protocoloEncaminhamento, SITUACOES_EXIBIDAS_ENCAMINHAMENTO } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

/**
 * Os encaminhamentos da demonstração (decisão 7 da entrega 5): a carga do zero (pela partida da produção, o caminho do
 * `cli.js boot`) cria os destinos e os encaminhamentos sintéticos em todas as situações; a complementação da partida cria
 * o mesmo na demonstração já populada sem nenhum encaminhamento nem destino da gestão, uma vez só, sem mudar o que existe;
 * com um destino da gestão (cadastrado, alterado ou desativado), não cria nada. Os dados seguem os invariantes do serviço
 * de encaminhamentos (protocolo e sequência, histórico, prioridade, CBO, o interno marcado ocupando a vaga) e a fonte
 * Encaminhamentos do construtor e a tela de Encaminhamentos os leem pela API.
 */
const enabled = await pgAvailable();
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// A instituição da partida, no mesmo master da do teste: o tamanho da sigla é outro (o CNPJ da carga sai dele).
const PARTIDA = `t-demopartida${SUFIXO}`.slice(0, 40);
const BANCO_PARTIDA = `tenant_db_${PARTIDA.replace(/-/g, '_')}`;
const { DEMO_TENANT, DESTINOS_DEMO, ENCAMINHAMENTOS_DEMO, PATIENTS, STAFF, UNITS } = demoFixtures;
const FUSO = DEMO_TENANT.timeZone;
const DIA = 86_400_000;

const N = ENCAMINHAMENTOS_DEMO.length;
const MARCADOS = ENCAMINHAMENTOS_DEMO.filter((e) => e.marcarAPartirDe).length;
const PASSOS = ENCAMINHAMENTOS_DEMO.flatMap((e) => e.passos ?? []);
const DO_AGENDAMENTO = PASSOS.filter((p) => p.acao === 'CHEGADA' || p.acao === 'FALTA' || p.acao === 'CANCELADO_PELO_PACIENTE').length;
const CHEGADAS = PASSOS.filter((p) => p.acao === 'CHEGADA').length;
/** O que a carga grava em cada tabela (as linhas do dia, só as que faltavam). */
const NOVAS = {
  referral_destinations: DESTINOS_DEMO.length,
  referrals: N,
  // CRIADO, AGENDADO do interno marcado e o acompanhamento e o cancelamento (a chegada, a falta e a desmarcação são do agendamento).
  referral_events: N + MARCADOS + PASSOS.length - DO_AGENDAMENTO,
  // O atendimento de origem de cada um e o da chegada, cada um com o registro assinado (e a assinatura na trilha).
  encounters: N + CHEGADAS,
  clinical_notes: N + CHEGADAS,
  audit_entries: N + CHEGADAS,
  appointments: MARCADOS,
  // MARCADO, a chegada, a falta, a desmarcação pela pessoa e o cancelamento do interno com o encaminhamento.
  appointment_events: MARCADOS + DO_AGENDAMENTO + ENCAMINHAMENTOS_DEMO.filter((e) => e.marcarAPartirDe && e.passos?.some((p) => p.acao === 'CANCELADO')).length,
};
const PODEM_MUDAR = new Set([...Object.keys(NOVAS), 'schedule_days', 'schedule_day_requesters']);

const cpfDe = (key: string) => completeCpf(PATIENTS.find((p) => p.key === key)!.cpfBase);
const cnesDe = (key: string) => UNITS.find((u) => u.key === key)!.cnes;
/** O roteiro do encaminhamento pela pessoa e pelo destino (cada par é de um só). */
const roteiro = (cpf: string, destino: string) => ENCAMINHAMENTOS_DEMO.find((e) => cpfDe(e.paciente) === cpf && e.destino === destino)!;

function urlDoBanco(banco: string) {
  const url = new URL(TEST_PG);
  url.pathname = `/${banco}`;
  return url.toString();
}

async function conectar(banco: string) {
  const c = new Client({ connectionString: urlDoBanco(banco) });
  await c.connect();
  return c;
}

async function comoSuperusuario(sql: string) {
  const c = new Client({ connectionString: TEST_PG });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

/** Cada tabela do banco com o hash de cada linha inteira, em ordem: o retrato do que existe. */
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

/** As tabelas em que alguma linha de antes mudou ou sumiu, e quantas linhas novas cada tabela ganhou. */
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

/**
 * Os destinos e os encaminhamentos gravados conferidos com o roteiro (todas as situações, as prioridades, mais de uma
 * unidade) e com as regras do serviço de encaminhamentos.
 */
async function conferirEncaminhamentos(banco: string) {
  const c = await conectar(banco);
  try {
    const gestora = (await c.query<{ id: string }>('SELECT id FROM users WHERE cpf = $1', [STAFF.find((s) => s.key === 'gestora')!.cpf])).rows[0]!.id;

    // Os destinos da gestão da demonstração: os internos ligados às agendas da UBS Centro e da Policlínica.
    const destinos = (
      await c.query(
        `SELECT d.code, d.route, d.cbo, u.cnes, d.slot_type, d.protocol, d.active, d.created_by, d.created_at, d.updated_at
           FROM referral_destinations d LEFT JOIN units u ON u.id = d.unit_id WHERE d.code = ANY($1) ORDER BY d.sort_order`,
        [DESTINOS_DEMO.map((d) => d.code)],
      )
    ).rows;
    expect(destinos.map((d) => [d.code, d.route, d.cbo, d.cnes, d.slot_type, d.protocol, d.active])).toEqual(
      DESTINOS_DEMO.map((d) => [d.code, d.route, d.cbo, d.unit ? cnesDe(d.unit) : null, d.slotType ?? null, d.protocol ?? null, true]),
    );
    expect(destinos.every((d) => d.created_by === gestora && d.created_at.getTime() === d.updated_at.getTime())).toBe(true);

    const rows = (
      await c.query(
        `SELECT r.id, r.code, r.protocol, r.status, r.route, r.priority, r.cbo, r.requester_cbo, r.unit_id, r.patient_id, r.encounter_id,
                r.appointment_id, r.destination_id, r.requester_id, r.created_by, r.created_at,
                d.code AS destino, d.route AS destino_via, d.cbo AS destino_cbo, d.unit_id AS destino_unidade, d.slot_type AS tipo_vaga,
                p.cpf AS paciente, us.cnes AS unidade, v.situacao
           FROM referrals r
           JOIN referral_destinations d ON d.id = r.destination_id
           JOIN patients p ON p.id = r.patient_id
           JOIN units us ON us.id = r.unit_id
           JOIN bi.rel_referencias v ON v.id = r.id
          ORDER BY r.code`,
      )
    ).rows;
    // Um de cada roteiro, na situação que a tela mostra, com a prioridade dele: todas as situações, as quatro prioridades,
    // da UBS Centro e da UPA.
    expect(rows.map((r) => [r.paciente, r.destino, r.situacao, r.priority].join(' ')).sort()).toEqual(
      ENCAMINHAMENTOS_DEMO.map((e) => [cpfDe(e.paciente), e.destino, e.situacao, e.prioridade].join(' ')).sort(),
    );
    expect(new Set(rows.map((r) => r.situacao))).toEqual(new Set(Object.keys(SITUACOES_EXIBIDAS_ENCAMINHAMENTO)));
    expect(new Set(rows.map((r) => r.priority))).toEqual(new Set(['VERMELHA', 'AMARELA', 'VERDE', 'AZUL']));
    expect(new Set(rows.map((r) => r.unidade))).toEqual(new Set([cnesDe('ubs'), cnesDe('upa')]));

    // O protocolo do ano da emissão com o código da sequência, que cresce com a emissão; a via e o CBO do destino; o CBO de
    // quem encaminha é o da lotação dele na unidade.
    const lotacoes = (await c.query<{ user_id: string; unit_id: string; cbo: string }>('SELECT user_id, unit_id, cbo FROM user_assignments WHERE active')).rows;
    for (const [i, r] of rows.entries()) {
      expect(r.protocol).toBe(protocoloEncaminhamento(Number(localDateString(r.created_at, FUSO).slice(0, 4)), r.code));
      if (i) expect([r.code - rows[i - 1]!.code, r.created_at > rows[i - 1]!.created_at]).toEqual([1, true]);
      expect([r.route, r.cbo, r.created_by]).toEqual([r.destino_via, r.destino_cbo, r.requester_id]);
      expect(lotacoes.some((l) => l.user_id === r.requester_id && l.unit_id === r.unit_id && l.cbo === r.requester_cbo)).toBe(true);
      expect(r.created_at.getTime()).toBeLessThan(Date.now());
    }
    expect(Number((await c.query('SELECT last_value FROM referrals_code_seq')).rows[0]!.last_value)).toBe(rows.at(-1)!.code);

    // O histórico: CRIADO com a situação inicial da via e os dados do serviço; as mudanças encadeadas até a situação atual.
    const eventos = (await c.query('SELECT referral_id, kind, at, user_id, unit_id, from_status, to_status, data FROM referral_events ORDER BY referral_id, at')).rows;
    for (const r of rows) {
      const ev = eventos.filter((e) => e.referral_id === r.id);
      expect(ev[0]).toMatchObject({ kind: 'CRIADO', from_status: null, to_status: r.route === 'EXTERNO' ? 'EMITIDO' : 'AGUARDANDO_VAGA', user_id: r.requester_id, unit_id: r.unit_id });
      expect(ev[0]!.data).toEqual({ atendimentoId: r.encounter_id, destinoId: r.destination_id, via: r.route, prioridade: r.priority });
      let atual: string | null = null;
      for (const e of ev.filter((x) => x.to_status)) {
        expect(e.from_status).toBe(atual);
        atual = e.to_status;
      }
      expect(atual).toBe(r.status);
    }

    // O atendimento de origem: encerrado com o encaminhamento, na unidade e com a pessoa do encaminhamento, realizado.
    const origens = (await c.query('SELECT id, status, outcome, unit_id, patient_id, responsible_id, realized_at FROM encounters WHERE id = ANY($1)', [rows.map((r) => r.encounter_id)])).rows;
    for (const r of rows) {
      const o = origens.find((x) => x.id === r.encounter_id);
      expect(o).toMatchObject({ status: 'ENCERRADO', outcome: 'ENCAMINHAMENTO', unit_id: r.unit_id, patient_id: r.patient_id, responsible_id: r.requester_id });
      expect(o.realized_at).not.toBeNull();
    }

    // O interno marcado como a marcação faz: o canal ENCAMINHADO, a unidade de quem encaminha como solicitante, o tipo de
    // vaga e a unidade do destino, a agenda do CBO, a linha do dia e o evento MARCADO com o protocolo.
    const agendamentos = (
      await c.query(
        `SELECT a.id, a.channel, a.requesting_unit_id, a.unit_id, a.kind, a.created_by, a.starts_at, a.schedule_id, s.cbo AS agenda_cbo,
                EXISTS (SELECT 1 FROM schedule_days sd WHERE sd.schedule_id = a.schedule_id AND sd.date = a.date) AS dia,
                (SELECT e.data FROM appointment_events e WHERE e.appointment_id = a.id AND e.kind = 'MARCADO') AS marcado
           FROM appointments a JOIN schedules s ON s.id = a.schedule_id WHERE a.channel = 'ENCAMINHADO'`,
      )
    ).rows;
    const internos = rows.filter((r) => r.appointment_id);
    expect(internos).toHaveLength(MARCADOS);
    for (const r of internos) {
      const a = agendamentos.find((x) => x.id === r.appointment_id);
      expect(a).toMatchObject({ requesting_unit_id: r.unit_id, unit_id: r.destino_unidade, kind: r.tipo_vaga, created_by: r.requester_id, agenda_cbo: r.cbo, dia: true });
      expect(a.marcado).toMatchObject({ encaminhamentoId: r.id, protocolo: r.protocol, solicitanteId: r.unit_id, inicio: a.starts_at.toISOString() });
      expect(eventos.find((e) => e.referral_id === r.id && e.kind === 'AGENDADO')?.data).toEqual({ agendamentoId: a.id, agendaId: a.schedule_id, inicio: a.starts_at.toISOString() });
    }
    return rows;
  } finally {
    await c.end();
  }
}

describe.runIf(enabled)('Encaminhamentos da demonstração: carga, complementação, partida e a fonte nova', () => {
  let t: TestApp;
  /** O banco da instituição do teste (a demonstração já populada, sem encaminhamentos), como a aplicação o abre. */
  let conexao: string;
  let banco: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_PARTIDA} WITH (FORCE)`);
    t = await startTestApp('demoenc');
    banco = `tenant_db_${t.slug.replace(/-/g, '_')}`;
    const url = new URL(TEST_PG);
    conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${banco}`;
  }, 240_000);

  afterAll(async () => {
    await t?.close();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_PARTIDA} WITH (FORCE)`);
  });

  it('a partida da produção (cli boot) cria a demonstração do zero com os destinos e os encaminhamentos; a seguinte não muda nada', async () => {
    const url = new URL(TEST_PG);
    const credentials = envCredentials();
    const master = createMasterClient(process.env.MASTER_DATABASE_URL!);
    const logs: string[] = [];
    const erros: string[] = [];
    // O passo da demonstração do boot e, depois dele, as migrações das instituições, como a partida faz.
    const partida = async () => {
      await demoNaPartida({ master, credentials, primaryHost: url.hostname, primaryPort: Number(url.port), platformUser: true, slug: PARTIDA, log: (m) => logs.push(m), erro: (m) => erros.push(m) });
      expect((await migrateAllTenants(master, credentials)).filter((r) => r.error)).toEqual([]);
    };
    try {
      await partida();
      expect(logs).toEqual([`Tenant demo criado em ${BANCO_PARTIDA}`]);
      expect(erros).toEqual([]);
      await conferirEncaminhamentos(BANCO_PARTIDA);
      const tenants = t.app.get(TenantsService);
      expect(await verifyAuditChain(await tenants.client((await tenants.resolve(PARTIDA)).id))).toMatchObject({ ok: true });

      const antes = await retrato(BANCO_PARTIDA);
      await partida();
      expect(logs.slice(1)).toEqual([`Tenant demo já existe (${BANCO_PARTIDA})`, 'Demonstração completa']);
      expect(erros).toEqual([]);
      expect(comparar(antes, await retrato(BANCO_PARTIDA))).toEqual({ mudaram: [], novas: {} });
    } finally {
      await master.$disconnect();
    }
  }, 600_000);

  it('a complementação não cria nada na instituição com destino da gestão (cadastrado, ou alterado e desativado)', async () => {
    const gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    const c = await conectar(banco);
    try {
      const contar = async () => (await c.query<{ d: number; r: number }>('SELECT (SELECT count(*) FROM referral_destinations)::int AS d, (SELECT count(*) FROM referrals)::int AS r')).rows[0]!;
      const inicio = await contar();
      expect(inicio.r).toBe(0);

      // A gestão cadastrou um destino.
      const novo = await t
        .http()
        .post('/api/encaminhamentos/destinos')
        .set(auth(gestora))
        .send({ codigo: 'PSICOLOGIA_CAPS', nome: 'Psicologia (CAPS)', tipo: 'SERVICO', via: 'EXTERNO', cbo: '251510', orientacoes: 'Levar a guia ao CAPS.' })
        .expect(201);
      const antes = await retrato(banco);
      expect(await completarDemoNoBanco(conexao)).toEqual({ unidades: [], profissionais: [], lotacoes: [], destinos: [], encaminhamentos: [] });
      expect(comparar(antes, await retrato(banco))).toEqual({ mudaram: [], novas: {} });
      await c.query('DELETE FROM referral_destinations WHERE id = $1', [novo.body.id]);

      // A gestão desativou um destino do catálogo da migração (a alteração muda updated_at).
      const cardiologia = (await c.query<{ id: string }>(`SELECT id FROM referral_destinations WHERE code = 'CARDIOLOGIA'`)).rows[0]!.id;
      await t.http().patch(`/api/encaminhamentos/destinos/${cardiologia}`).set(auth(gestora)).send({ ativo: false }).expect(200);
      const antes2 = await retrato(banco);
      expect(await completarDemoNoBanco(conexao)).toEqual({ unidades: [], profissionais: [], lotacoes: [], destinos: [], encaminhamentos: [] });
      expect(comparar(antes2, await retrato(banco))).toEqual({ mudaram: [], novas: {} });
      expect((await c.query(`SELECT active FROM referral_destinations WHERE id = $1`, [cardiologia])).rows[0]).toEqual({ active: false });

      // Volta a ser a demonstração sem destino da gestão (o catálogo da migração intocado) para os testes seguintes.
      await c.query('UPDATE referral_destinations SET active = true, updated_at = created_at WHERE id = $1', [cardiologia]);
      expect(await contar()).toEqual(inicio);
    } finally {
      await c.end();
    }
  }, 120_000);

  it('a complementação na demonstração já populada sem encaminhamentos cria tudo uma vez, sem mudar o que existe; a segunda rodada não faz nada', async () => {
    const antes = await retrato(banco);
    const feito = await completarDemoNoBanco(conexao);
    expect(feito).toMatchObject({ unidades: [], profissionais: [], lotacoes: [], destinos: DESTINOS_DEMO.map((d) => d.code) });
    expect(feito.encaminhamentos).toHaveLength(N);
    const depois = await retrato(banco);
    const { mudaram, novas } = comparar(antes, depois);
    // Nada do que existia mudou; só as tabelas dos encaminhamentos ganharam linhas.
    expect(mudaram).toEqual([]);
    expect(Object.keys(novas).filter((x) => !PODEM_MUDAR.has(x))).toEqual([]);
    expect(Object.fromEntries(Object.keys(NOVAS).map((x) => [x, novas[x] ?? 0]))).toEqual(NOVAS);
    expect(novas.schedule_days ?? 0).toBeLessThanOrEqual(MARCADOS);

    const rows = await conferirEncaminhamentos(banco);
    expect(rows.map((r) => r.protocol)).toEqual(feito.encaminhamentos);
    const tenants = t.app.get(TenantsService);
    expect(await verifyAuditChain(await tenants.client((await tenants.resolve(t.slug)).id))).toMatchObject({ ok: true });

    // A segunda rodada (a partida seguinte): nada a fazer, nada muda.
    expect(await completarDemoNoBanco(conexao)).toEqual({ unidades: [], profissionais: [], lotacoes: [], destinos: [], encaminhamentos: [] });
    expect(comparar(depois, await retrato(banco))).toEqual({ mudaram: [], novas: {} });
  }, 180_000);

  it('a fonte Encaminhamentos do construtor e a tela de Encaminhamentos leem os dados da demonstração', async () => {
    const c = await conectar(banco);
    const lidos = (
      await c.query(`SELECT r.id, r.protocol, p.cpf, d.code, d.route FROM referrals r JOIN patients p ON p.id = r.patient_id JOIN referral_destinations d ON d.id = r.destination_id ORDER BY r.protocol`)
    ).rows;
    const eventos = (await c.query<{ referral_id: string; n: number }>('SELECT referral_id, count(*)::int AS n FROM referral_events GROUP BY referral_id')).rows;
    const agendado = (
      await c.query(
        `SELECT a.starts_at, a.date, a.schedule_id, r.destination_id FROM referrals r JOIN appointments a ON a.id = r.appointment_id JOIN referral_destinations d ON d.id = r.destination_id
          WHERE d.code = 'CARDIOLOGIA_POLI' AND a.status = 'AGENDADO'`,
      )
    ).rows;
    await c.end();
    const esperado = lidos.map((r) => ({ protocolo: r.protocol, situacao: roteiro(r.cpf, r.code).situacao, prioridade: roteiro(r.cpf, r.code).prioridade, via: r.route }));

    // A gestão (a rede): os encaminhamentos da demonstração, na situação da tela.
    const gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    const periodo = { tipo: 'absoluto', de: localDateString(new Date(Date.now() - 45 * DIA), FUSO), ate: localDateString(new Date(), FUSO) };
    const especificacao = {
      v: 1,
      fonte: 'referencias',
      periodo,
      colunas: ['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'unidade_solicitante', 'unidade_destino', 'agendado_para'].map((campo) => ({ campo })),
      ordenacao: [{ campo: 'protocolo' }],
    };
    const rede = await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao }).expect(200);
    expect(rede.body.escopo).toEqual({ tipo: 'rede', unidade: null });
    expect(rede.body.linhas.map((l: Record<string, unknown>) => ({ protocolo: l.protocolo, situacao: l.situacao, prioridade: l.prioridade, via: l.via }))).toEqual(esperado);

    // A tela de Encaminhamentos da recepção da UBS Centro: os enviados por ela e os recebidos nela (da UPA), com a mesma
    // situação do relatório (o escopo do relatório na unidade é o do teste ponta a ponta, relatorios-referencias).
    const recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    const daUbs = rede.body.linhas.filter((l: Record<string, unknown>) => l.unidade_solicitante === 'UBS Centro' || l.unidade_destino === 'UBS Centro');
    expect(daUbs.some((l: Record<string, unknown>) => l.unidade_solicitante === 'UPA 24h Norte')).toBe(true);
    const naTela: [string, string][] = [];
    for (const lado of ['ENVIADOS', 'RECEBIDOS']) {
      const lista = await t.http().get(`/api/encaminhamentos?lado=${lado}&de=${periodo.de}&ate=${periodo.ate}&porPagina=200`).set(auth(recepcao)).expect(200);
      naTela.push(...lista.body.itens.map((i: { protocolo: string; exibida: string }) => [i.protocolo, i.exibida] as [string, string]));
    }
    expect(naTela.sort()).toEqual(daUbs.map((l: Record<string, string>) => [l.protocolo, l.situacao]).sort());

    // O detalhe de cada um abre na unidade que encaminhou, com a situação e o histórico inteiro.
    const recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    for (const r of lidos) {
      const token = rede.body.linhas.find((l: Record<string, unknown>) => l.protocolo === r.protocol).unidade_solicitante === 'UBS Centro' ? recepcao : recepcaoUpa;
      const detalhe = await t.http().get(`/api/encaminhamentos/${r.id}`).set(auth(token)).expect(200);
      expect([detalhe.body.protocolo, detalhe.body.exibida, detalhe.body.eventos.length]).toEqual([r.protocol, roteiro(r.cpf, r.code).situacao, eventos.find((e) => e.referral_id === r.id)!.n]);
    }

    // O interno agendado ocupa a vaga: a busca de horários do destino não a oferece, e o primeiro livre do dia vem depois.
    expect(agendado).toHaveLength(1);
    const medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    const dia = agendado[0].date.toISOString().slice(0, 10);
    const vagas = await t.http().get(`/api/encaminhamentos/destinos/${agendado[0].destination_id}/vagas?aPartirDe=${dia}&limite=50`).set(auth(medica)).expect(200);
    const doDia = vagas.body.vagas.filter((v: { data: string; agenda: { id: string } }) => v.data === dia && v.agenda.id === agendado[0].schedule_id);
    expect(doDia.length).toBeGreaterThan(0);
    expect(doDia.every((v: { inicio: string }) => new Date(v.inicio) > agendado[0].starts_at)).toBe(true);
  }, 120_000);
});
