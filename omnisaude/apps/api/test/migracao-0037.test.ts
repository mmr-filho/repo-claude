import { randomUUID } from 'node:crypto';
import { applyMigrations, loadMigrations } from '@omnisaude/database';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, TEST_PG } from './harness';

/**
 * A migração 0037 (relatórios: report_models, report_runs, as views bi.rel_* e três índices) aplicada como na
 * instituição que já está na 0036 com dados: os agendamentos de antes, convertidos pela 0036 (a linha do dia MIGRACAO,
 * o histórico migrado, a remarcação sem motivo), e os gravados no modelo novo (encaixe, reservas da solicitante externa,
 * prontuário, código da unidade). A 0037 só acrescenta leituras: nenhuma linha da agenda muda. E do zero, num banco
 * vazio, com todas as migrações.
 */
const enabled = await pgAvailable();

const MIGRACAO = '0037_relatorios';
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BANCO = `omni_test_mig0037${SUFIXO}`;
const BANCO_ZERO = `omni_test_mig0037zero${SUFIXO}`;
const DA_0037_EM_DIANTE = loadMigrations('tenant')
  .filter((x) => x.name >= MIGRACAO)
  .map((x) => x.name);
const VIEWS = ['rel_agenda_bloqueios', 'rel_agenda_dias', 'rel_agendamentos', 'rel_atendimentos', 'rel_conferencia', 'rel_encaminhamentos', 'rel_pessoas', 'rel_remarcacoes'];

const id = () => randomUUID();

async function comoSuperusuario(sql: string, banco?: string) {
  const url = new URL(TEST_PG);
  if (banco) url.pathname = `/${banco}`;
  const c = new Client({ connectionString: url.toString() });
  await c.connect();
  try {
    return await c.query(sql);
  } finally {
    await c.end();
  }
}

/** Aplica uma migração como o executor (numa transação, com o registro em _omni_migrations). */
async function aplicar(db: Client, m: { name: string; sql: string; checksum: string }) {
  await db.query('BEGIN');
  await db.query(m.sql);
  await db.query('INSERT INTO _omni_migrations (name, checksum) VALUES ($1, $2)', [m.name, m.checksum]);
  await db.query('COMMIT');
}

/** Retrato das tabelas da agenda (para conferir que a 0037 não muda nada). */
const RETRATO = `SELECT
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM appointments t) AS agendamentos,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM schedule_days t) AS dias,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM appointment_events t) AS historico,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM schedule_blocks t) AS bloqueios,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM encounters t) AS atendimentos`;

describe.runIf(enabled)('Migração 0037: os relatórios sobre a instituição que já está na 0036 com dados', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO}`;
  let db: Client;
  const U1 = id();
  const U2 = id();
  const P1 = id();
  const R1 = id();
  const S1 = id();
  const pac = { A: id(), B: id(), C: id() };
  const X = { 1: id(), 2: id(), 3: id(), 4: id(), 5: id() };
  let antes: Record<string, string>;
  let depoisDa0037: Record<string, string>;
  let aplicadas: string[];

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO} OWNER omni_app`);
    db = new Client({ connectionString: conexao });
    await db.connect();
    await db.query(`CREATE TABLE IF NOT EXISTS _omni_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const migracoes = loadMigrations('tenant');
    for (const m of migracoes.filter((x) => x.name < '0036_agenda')) await aplicar(db, m);

    // ── Antes da 0036 (o modelo da 0034; dados sintéticos) ──
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code) VALUES ($1, '9000011', 'UBS Centro', 'UBS', '3550308')`, [U1]);
    for (const [uid, cpf, nome] of [
      [P1, '10000000019', 'Carla Teste Médica'],
      [R1, '10000000027', 'Ana Teste Recepção'],
    ])
      await db.query(`INSERT INTO users (id, cpf, name, password_hash) VALUES ($1, $2, $3, 'x')`, [uid, cpf, nome]);
    for (const [letra, pid] of Object.entries(pac))
      await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at) VALUES ($1, $2, $3, '1980-01-01', 'F', now())`, [pid, `Pessoa ${letra} Sintética`, `PESSOA ${letra} SINTETICA`]);
    await db.query(`INSERT INTO schedules (id, unit_id, professional_id, name, cbo, slot_minutes, active, created_at) VALUES ($1, $2, $3, 'Clínica médica - Dra. Carla', '225125', 20, true, '2026-11-01 12:00')`, [
      S1,
      U1,
      P1,
    ]);
    for (const weekday of [1, 2, 3, 4, 5])
      await db.query(`INSERT INTO schedule_rules (id, schedule_id, weekday, start_time, end_time, first_visit_quota, return_quota) VALUES ($1, $2, $3, '07:00', '11:00', 6, 6)`, [id(), S1, weekday]);
    await db.query(`INSERT INTO schedule_blocks (id, schedule_id, starts_at, ends_at, reason, created_by) VALUES ($1, $2, '2026-12-21 13:00', '2026-12-21 17:00', 'Reunião de equipe', $3)`, [id(), S1, R1]);
    // [agendamento, paciente, início (UTC), situação, criado em, tipo, remarcado de]
    const linhas: [string, string, string, string, string, string, string | null][] = [
      [X[1], pac.A, '2026-12-14 10:00', 'AGENDADO', '2026-12-01 13:00', 'PRIMEIRA_CONSULTA', null],
      [X[2], pac.B, '2026-12-14 10:20', 'ATENDIDO', '2026-12-01 13:05', 'RETORNO', null],
      [X[3], pac.C, '2026-12-15 10:00', 'REMARCADO', '2026-12-01 13:10', 'RETORNO', null],
      [X[4], pac.C, '2026-12-16 10:00', 'AGENDADO', '2026-12-02 09:00', 'RETORNO', X[3]],
    ];
    for (const [ag, paciente, inicio, status, criado, kind, de] of linhas)
      await db.query(
        `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, created_at, rescheduled_from_id)
         VALUES ($1, $2, $3, $4, $5, $6, $6::timestamp + interval '20 minutes', $7, $8, $9, $10, $11)`,
        [ag, S1, U1, paciente, P1, inicio, kind, status, R1, criado, de],
      );
    const atendimento = `INSERT INTO encounters (id, unit_id, patient_id, kind, created_by, started_at, appointment_id) VALUES ($1, $2, $3, 'AMBULATORIAL', $4, $5, $6)`;
    await db.query(atendimento, [id(), U1, pac.B, R1, '2026-12-14 10:25', X[2]]);
    await db.query(atendimento, [id(), U1, pac.A, R1, '2026-12-15 11:00', null]);

    // ── A 0036, como foi publicada ──
    await aplicar(db, migracoes.find((x) => x.name === '0036_agenda')!);

    // ── Depois da 0036 (o modelo novo): o código da unidade, a solicitante externa com reserva, o prontuário e o encaixe ──
    await db.query(`UPDATE units SET legacy_source = 'TESTE', legacy_code = '0101' WHERE id = $1`, [U1]);
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code, external) VALUES ($1, '9000044', 'UBS Externa', 'UBS', '3550308', true)`, [U2]);
    await db.query(`INSERT INTO patient_records (id, patient_id, unit_id, number, source) VALUES ($1, $2, $3, '000555', 'OMNISAUDE')`, [id(), pac.A, U1]);
    await db.query(`INSERT INTO schedule_day_requesters (day_id, requesting_unit_id, quota) SELECT id, $2, 2 FROM schedule_days WHERE schedule_id = $1 AND date = '2026-12-14'`, [S1, U2]);
    await db.query(
      `INSERT INTO appointments (id, schedule_id, unit_id, requesting_unit_id, patient_id, professional_id, date, starts_at, ends_at, seat, extra, extra_authorized_by, extra_reason, kind, status, channel, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, '2026-12-14', '2026-12-14 10:00', '2026-12-14 10:20', NULL, true, $6, 'Encaixe de teste', 'PRIMEIRA_CONSULTA', 'AGENDADO', 'RECEPCAO', $7, '2026-12-10 12:00')`,
      [X[5], S1, U1, U2, pac.C, P1, R1],
    );

    antes = (await db.query(RETRATO)).rows[0];
    // O retrato é o da 0037 sozinha; as posteriores (a 0038 em diante, que convertem atendimentos) vêm depois, pelo
    // executor, como na publicação.
    await aplicar(db, migracoes.find((x) => x.name === MIGRACAO)!);
    depoisDa0037 = (await db.query(RETRATO)).rows[0];
    aplicadas = [MIGRACAO, ...(await applyMigrations(conexao, 'tenant'))];
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
  });

  it('aplica só o que falta (a 0037) e não muda nenhuma linha da agenda', async () => {
    expect(aplicadas).toEqual(DA_0037_EM_DIANTE);
    expect(depoisDa0037).toEqual(antes);
    expect((await db.query(`SELECT count(*)::int AS n FROM report_models`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT count(*)::int AS n FROM report_runs`)).rows[0].n).toBe(0);
  });

  it('índices: os três que o EXPLAIN pediu; o do vínculo do atendimento é o único da 0036', async () => {
    const indices = (await db.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('appointments', 'encounters', 'regulation_requests')`)).rows.map((r) => r.indexname);
    expect(indices).toEqual(expect.arrayContaining(['appointments_unit_id_starts_at_idx', 'encounters_unit_id_started_at_idx', 'regulation_requests_appointment_id_idx']));
    expect(indices).not.toContain('encounters_appointment_id_idx');
    const unico = await db.query(
      `SELECT count(*)::int AS n FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
       WHERE i.indrelid = 'encounters'::regclass AND i.indisunique AND a.attname = 'appointment_id'`,
    );
    expect(unico.rows[0].n).toBe(1);
  });

  it('agendamentos convertidos e novos: código, data, canal, solicitante, prontuário, encaixe e a remarcação', async () => {
    const r = await db.query(
      `SELECT codigo, to_char(data, 'YYYY-MM-DD') AS data, situacao, canal, unidade_codigo, unidade_solicitante_codigo, unidade_solicitante_externa, prontuario, encaixe, posicao, remarcacao,
              to_char(remarcado_de, 'YYYY-MM-DD HH24:MI') AS remarcado_de, marcado_por_nome, executado, nao_compareceu_sem_atendimento
       FROM bi.rel_agendamentos ORDER BY codigo_numero`,
    );
    expect(r.rows).toEqual([
      {
        codigo: '1',
        data: '2026-12-14',
        situacao: 'AGENDADO',
        canal: 'RECEPCAO',
        unidade_codigo: '0101',
        unidade_solicitante_codigo: '0101',
        unidade_solicitante_externa: false,
        prontuario: '000555',
        encaixe: false,
        posicao: 1,
        remarcacao: false,
        remarcado_de: null,
        marcado_por_nome: 'Ana Teste Recepção',
        executado: false,
        nao_compareceu_sem_atendimento: true,
      },
      {
        codigo: '2',
        data: '2026-12-14',
        situacao: 'ATENDIDO',
        canal: 'RECEPCAO',
        unidade_codigo: '0101',
        unidade_solicitante_codigo: '0101',
        unidade_solicitante_externa: false,
        prontuario: null,
        encaixe: false,
        posicao: 1,
        remarcacao: false,
        remarcado_de: null,
        marcado_por_nome: 'Ana Teste Recepção',
        // A chegada abriu o atendimento, que não foi realizado (aberto): não executado e, desde a 0039, "não compareceu"
        // (o agendado que não virou atendimento realizado).
        executado: false,
        nao_compareceu_sem_atendimento: true,
      },
      {
        codigo: '3',
        data: '2026-12-15',
        situacao: 'REMARCADO',
        canal: 'RECEPCAO',
        unidade_codigo: '0101',
        unidade_solicitante_codigo: '0101',
        unidade_solicitante_externa: false,
        prontuario: null,
        encaixe: false,
        posicao: 1,
        remarcacao: false,
        remarcado_de: null,
        marcado_por_nome: 'Ana Teste Recepção',
        executado: false,
        nao_compareceu_sem_atendimento: false,
      },
      {
        codigo: '4',
        data: '2026-12-16',
        situacao: 'AGENDADO',
        canal: 'RECEPCAO',
        unidade_codigo: '0101',
        unidade_solicitante_codigo: '0101',
        unidade_solicitante_externa: false,
        prontuario: null,
        encaixe: false,
        posicao: 1,
        remarcacao: true,
        remarcado_de: '2026-12-15 10:00',
        marcado_por_nome: 'Ana Teste Recepção',
        executado: false,
        nao_compareceu_sem_atendimento: true,
      },
      {
        codigo: '5',
        data: '2026-12-14',
        situacao: 'AGENDADO',
        canal: 'RECEPCAO',
        unidade_codigo: '0101',
        unidade_solicitante_codigo: '9000044',
        unidade_solicitante_externa: true,
        prontuario: null,
        encaixe: true,
        posicao: null,
        remarcacao: false,
        remarcado_de: null,
        marcado_por_nome: 'Ana Teste Recepção',
        executado: false,
        nao_compareceu_sem_atendimento: true,
      },
    ]);
  });

  it('a linha do dia convertida (MIGRACAO) dá as vagas; a remarcação migrada aparece sem motivo digitado; a conferência junta o atendimento sem agendamento', async () => {
    const dias = await db.query(
      `SELECT to_char(data, 'YYYY-MM-DD') AS data, agenda_codigo, unidade_codigo, vagas, cotas, utilizadas, encaixes, restante, dia_fechado, unidades_solicitantes, vagas_reservadas, origem
       FROM bi.rel_agenda_dias ORDER BY data`,
    );
    expect(dias.rows).toEqual([
      {
        data: '2026-12-14',
        agenda_codigo: '1',
        unidade_codigo: '0101',
        vagas: 12,
        cotas: 12,
        utilizadas: 2,
        encaixes: 1,
        restante: 10,
        dia_fechado: false,
        unidades_solicitantes: '9000044-UBS Externa (2)',
        vagas_reservadas: 2,
        origem: 'MIGRACAO',
      },
      {
        data: '2026-12-15',
        agenda_codigo: '1',
        unidade_codigo: '0101',
        vagas: 12,
        cotas: 12,
        utilizadas: 0,
        encaixes: 0,
        restante: 12,
        dia_fechado: false,
        unidades_solicitantes: null,
        vagas_reservadas: 0,
        origem: 'MIGRACAO',
      },
      {
        data: '2026-12-16',
        agenda_codigo: '1',
        unidade_codigo: '0101',
        vagas: 12,
        cotas: 12,
        utilizadas: 1,
        encaixes: 0,
        restante: 11,
        dia_fechado: false,
        unidades_solicitantes: null,
        vagas_reservadas: 0,
        origem: 'MIGRACAO',
      },
    ]);
    const remarcacoes = await db.query(
      `SELECT tipo, agendamento_codigo, novo_agendamento_codigo, to_char(inicio_anterior, 'YYYY-MM-DD HH24:MI') AS anterior, to_char(novo_inicio, 'YYYY-MM-DD HH24:MI') AS novo, remarcado_por_nome, remarcado_por_papel, unidade_usuario_id, motivo, canal
       FROM bi.rel_remarcacoes`,
    );
    expect(remarcacoes.rows).toEqual([
      {
        tipo: 'REMARCADO',
        agendamento_codigo: '3',
        novo_agendamento_codigo: '4',
        anterior: '2026-12-15 10:00',
        novo: '2026-12-16 10:00',
        remarcado_por_nome: 'Ana Teste Recepção',
        remarcado_por_papel: null,
        unidade_usuario_id: null,
        motivo: 'Remarcado antes da migração 0036 (sem motivo registrado)',
        canal: 'RECEPCAO',
      },
    ]);
    const conferencia = await db.query(`SELECT registro, agendamento_codigo, situacao_agendamento FROM bi.rel_conferencia ORDER BY registro, agendamento_numero NULLS LAST`);
    // Desde a 0039, também os dias de agenda (as linhas do dia com vaga oferecida: 14, 15 e 16).
    expect(conferencia.rows.map((x) => `${x.registro} ${x.agendamento_codigo ?? '-'} ${x.situacao_agendamento ?? '-'}`)).toEqual([
      'AGENDAMENTO 1 AGENDADO',
      'AGENDAMENTO 2 ATENDIDO',
      'AGENDAMENTO 3 REMARCADO',
      'AGENDAMENTO 4 AGENDADO',
      'AGENDAMENTO 5 AGENDADO',
      'DIA_AGENDA - -',
      'DIA_AGENDA - -',
      'DIA_AGENDA - -',
      'SEM_AGENDAMENTO - -',
    ]);
    // O bloqueio convertido (de agenda) aparece sem o motivo digitado.
    const bloqueios = await db.query(`SELECT * FROM bi.rel_agenda_bloqueios`);
    expect(bloqueios.rows.map(({ escopo, tipo, dia_inteiro, unidade_id, agenda_id }) => ({ escopo, tipo, dia_inteiro, unidade_id, agenda_id }))).toEqual([
      { escopo: 'AGENDA', tipo: 'BLOQUEIO', dia_inteiro: false, unidade_id: U1, agenda_id: S1 },
    ]);
    expect(JSON.stringify(bloqueios.rows)).not.toContain('Reunião');
  });

  it('o papel do BI lê as views novas e não lê os modelos nem as tabelas; o app grava os modelos', async () => {
    const comoBi = async (sql: string) => {
      const destino = new URL(TEST_PG);
      destino.pathname = `/${BANCO}`;
      const c = new Client({ connectionString: destino.toString() });
      await c.connect();
      try {
        await c.query('SET ROLE omni_bi');
        return await c.query(sql).then(
          (x) => ({ ok: true as const, n: x.rowCount }),
          (e: { code: string }) => ({ ok: false as const, code: e.code }),
        );
      } finally {
        await c.end();
      }
    };
    for (const v of VIEWS) expect(await comoBi(`SELECT * FROM bi.${v} LIMIT 1`), v).toMatchObject({ ok: true });
    expect(await comoBi(`SELECT * FROM report_models`)).toEqual({ ok: false, code: '42501' });
    expect(await comoBi(`SELECT * FROM report_runs`)).toEqual({ ok: false, code: '42501' });
    expect(await comoBi(`SELECT * FROM appointments`)).toEqual({ ok: false, code: '42501' });
    const views = (await db.query(`SELECT table_name FROM information_schema.views WHERE table_schema = 'bi' AND table_name LIKE 'rel\\_%' ORDER BY table_name`)).rows.map((r) => r.table_name);
    // Desde a 0040 (construtor), também a dos encaminhamentos da entrega 3.
    expect(views).toEqual([...VIEWS, 'rel_referencias'].sort());
    await db.query(
      `INSERT INTO report_models (id, owner_id, name, name_key, source, spec, shared, version, created_at, updated_at, updated_by) VALUES ($1, $2, 'Teste', 'teste', 'agendamentos', '{}', false, 1, now(), now(), $2)`,
      [id(), R1],
    );
    expect((await db.query(`SELECT count(*)::int AS n FROM report_models`)).rows[0].n).toBe(1);
  });
});

describe.runIf(enabled)('Migração 0037 do zero: todas as migrações num banco vazio', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO_ZERO}`;

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO_ZERO} OWNER omni_app`);
  });
  afterAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
  });

  it('aplica da 0001 à última, com a 0037 depois da 0036 e as views prontas (vazias)', async () => {
    const todas = loadMigrations('tenant').map((m) => m.name);
    expect(await applyMigrations(conexao, 'tenant')).toEqual(todas);
    expect(todas.indexOf(MIGRACAO)).toBe(todas.indexOf('0036_agenda') + 1);
    expect(todas).not.toContain('0035_relatorios');
    for (const v of VIEWS) expect((await comoSuperusuario(`SELECT count(*)::int AS n FROM bi.${v}`, BANCO_ZERO)).rows[0].n, v).toBe(0);
    // De novo: nada a aplicar.
    expect(await applyMigrations(conexao, 'tenant')).toEqual([]);
  });
});
