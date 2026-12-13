import { randomUUID } from 'node:crypto';
import { applyMigrations, createMasterClient, envCredentials, loadMigrations, seedDemo } from '@omnisaude/database';
import { conferirMarcacao, gerarDia, primeiraVagaLivre, type AgendamentoDoDia, type ConferenciaMarcacao, type VersaoDaGrade } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, TEST_PG } from './harness';

/**
 * A migração 0036 (Fase 1, entrega 2: agenda) converte as agendas, os turnos, os bloqueios e os agendamentos que
 * existem (inclusive os remarcados, os da regulação e os do assistente do WhatsApp) para o modelo novo, sem perda; e
 * a trava da marcação aguenta a concorrência de verdade: a linha do dia (schedule_days) travada com FOR UPDATE segura
 * as cotas, e o índice único appointments_vaga_ocupada segura a vaga. Aplicada pelo pacote de banco como numa
 * instituição que estava na 0034 (no fuso padrão e, numa cópia, no fuso que o executor passa em omni.fuso), e do zero
 * na instituição criada pela carga de demonstração.
 */
const enabled = await pgAvailable();

const MIGRACAO = '0036_agenda';
/** A 0036 e as que vieram depois dela (a 0037 dos relatórios só acrescenta leituras): o executor aplica todas. */
const DA_0036_EM_DIANTE = loadMigrations('tenant')
  .filter((x) => x.name >= MIGRACAO)
  .map((x) => x.name);
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BANCO = `omni_test_mig0036${SUFIXO}`;
/** Cópia do banco antes da 0036, para aplicá-la noutro fuso. */
const BANCO_FUSO = `omni_test_mig0036fuso${SUFIXO}`;
const FUSO = 'America/Sao_Paulo';
/** "Agora" das conferências de marcação: quarta, 09/12/2026, 10h de Brasília. */
const AGORA = new Date('2026-12-09T13:00:00Z');

const id = () => randomUUID();
/** Instante gravado numa coluna timestamp (sem fuso: UTC), como o Prisma grava. */
const ts = (d: Date) => d.toISOString().replace('T', ' ').replace('Z', '');

async function comoSuperusuario(sql: string) {
  const c = new Client({ connectionString: TEST_PG });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

type Falha = { code: string; constraint?: string } | null;

describe.runIf(enabled)('Migração 0036: agenda convertida sem perda, restrições e trava com concorrência real', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO}`;
  const conexaoFuso = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO_FUSO}`;
  let db: Client;
  const U1 = id();
  const U2 = id();
  const P1 = id();
  const R1 = id();
  const N1 = id();
  const S1 = id();
  const S2 = id();
  const pac: Record<string, string> = Object.fromEntries('ABCDEFGHIJ'.split('').map((l) => [l, id()]));
  const A: Record<number, string> = Object.fromEntries(Array.from({ length: 22 }, (_, i) => [i, id()]));
  const E1 = id();
  const E2 = id();
  const E3 = id();

  const falha = (sql: string, params: unknown[] = []): Promise<Falha> =>
    db.query(sql, params).then(
      () => null,
      (e: { code: string; constraint?: string }) => ({ code: e.code, constraint: e.constraint }),
    );

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO} OWNER omni_app`);
    db = new Client({ connectionString: conexao });
    await db.connect();
    await db.query(`CREATE TABLE IF NOT EXISTS _omni_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const m of loadMigrations('tenant').filter((x) => x.name < MIGRACAO)) {
      await db.query('BEGIN');
      await db.query(m.sql);
      await db.query('INSERT INTO _omni_migrations (name, checksum) VALUES ($1, $2)', [m.name, m.checksum]);
      await db.query('COMMIT');
    }

    // ── A instituição antes da 0036 (dados sintéticos) ──
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code) VALUES ($1, '9000011', 'UBS Centro', 'UBS', '3550308'), ($2, '9000028', 'Policlínica', 'POLICLINICA', '3550308')`, [U1, U2]);
    for (const [uid, cpf, nome] of [
      [P1, '10000000019', 'Carla Teste Médica'],
      [R1, '10000000027', 'Ana Teste Recepção'],
      [N1, '10000000035', 'Nair Teste Regulação'],
    ])
      await db.query(`INSERT INTO users (id, cpf, name, password_hash) VALUES ($1, $2, $3, 'x')`, [uid, cpf, nome]);
    for (const [letra, pid] of Object.entries(pac))
      await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at) VALUES ($1, $2, $3, '1980-01-01', 'F', now())`, [pid, `Pessoa ${letra} Sintética`, `PESSOA ${letra} SINTETICA`]);
    await db.query(
      `INSERT INTO schedules (id, unit_id, professional_id, name, cbo, slot_minutes, active, created_at) VALUES
        ($1, $3, $5, 'Clínica médica - Dra. Carla', '225125', 20, true, '2026-11-01 12:00'),
        ($2, $4, $5, 'Clínica médica - policlínica (desativada)', '225125', 30, false, '2026-12-10 12:00')`,
      [S1, S2, U1, U2, P1],
    );
    for (const weekday of [1, 2, 3, 4, 5])
      await db.query(`INSERT INTO schedule_rules (id, schedule_id, weekday, start_time, end_time, first_visit_quota, return_quota) VALUES ($1, $2, $3, '07:00', '11:00', 6, 6)`, [id(), S1, weekday]);
    await db.query(`INSERT INTO schedule_rules (id, schedule_id, weekday, start_time, end_time, first_visit_quota, return_quota) VALUES ($1, $2, 2, '08:00', '12:00', 8, 4)`, [id(), S2]);
    await db.query(`INSERT INTO schedule_blocks (id, schedule_id, starts_at, ends_at, reason, created_by) VALUES ($1, $2, '2026-12-21 13:00', '2026-12-21 17:00', 'Reunião de equipe', $3)`, [id(), S1, R1]);

    // Os agendamentos: [n, paciente, agenda, início (UTC), situação, criado em, autor, extras]
    const WHATS = 'Agendado pelo cidadão pelo assistente do WhatsApp';
    const linhas: [number, string, string, string, string, string, string, Record<string, unknown>?][] = [
      [1, 'A', S1, '2026-12-14 10:00', 'AGENDADO', '2026-12-01 13:00', R1],
      [2, 'B', S1, '2026-12-14 10:20', 'CONFIRMADO', '2026-12-01 13:05', R1, { confirmation_channel: 'APP', confirmed_at: '2026-12-10 12:00' }],
      [3, 'C', S1, '2026-12-14 10:20', 'AGENDADO', '2026-12-01 13:06', R1],
      [4, 'D', S1, '2026-12-15 10:00', 'REMARCADO', '2026-12-01 13:10', R1],
      [5, 'D', S1, '2026-12-16 10:00', 'AGENDADO', '2026-12-02 09:00', R1, { rescheduled_from_id: 4 }],
      [6, 'E', S1, '2026-12-15 10:20', 'REMARCADO', '2026-12-01 14:00', P1, { notes: WHATS }],
      [7, 'E', S1, '2026-12-16 10:20', 'AGENDADO', '2026-12-03 10:00', P1, { rescheduled_from_id: 6 }],
      [8, 'F', S1, '2026-12-15 10:40', 'REMARCADO', '2026-12-01 14:10', P1, { notes: WHATS }],
      [9, 'F', S1, '2026-12-16 10:40', 'AGENDADO', '2026-12-03 11:00', R1, { rescheduled_from_id: 8 }],
      [10, 'G', S1, '2026-12-17 10:00', 'AGENDADO', '2026-12-02 12:05', N1, { notes: 'Regulação REG-2026-000001 · Consulta médica em atenção especializada' }],
      [11, 'H', S1, '2026-12-17 10:20', 'REMARCADO', '2026-12-03 12:05', N1, { notes: 'Regulação REG-2026-000002 · Consulta médica em atenção especializada' }],
      [12, 'H', S1, '2026-12-18 10:00', 'AGENDADO', '2026-12-04 09:00', N1, { rescheduled_from_id: 11 }],
      [13, 'I', S1, '2026-12-14 10:40', 'CANCELADO', '2026-12-04 10:00', R1, { cancel_reason: 'Cancelado pelo cidadão no app (viagem)', cancelled_at: '2026-12-05 12:00' }],
      [14, 'J', S1, '2026-12-14 11:00', 'CANCELADO', '2026-12-04 10:05', R1, { cancel_reason: 'Óbito registrado no cadastro', cancelled_at: '2026-12-06 12:00' }],
      [15, 'A', S1, '2026-12-17 10:40', 'CANCELADO', '2026-12-04 10:10', R1],
      [16, 'B', S1, '2026-12-07 10:00', 'FALTOU', '2026-11-30 12:00', R1],
      [17, 'C', S1, '2026-12-07 10:20', 'ATENDIDO', '2026-11-30 12:05', R1],
      [18, 'D', S1, '2026-12-14 10:10', 'AGENDADO', '2026-12-01 15:00', R1],
      [19, 'E', S1, '2026-12-19 10:00', 'AGENDADO', '2026-12-01 15:05', R1],
      [20, 'F', S2, '2026-12-08 11:00', 'CANCELADO', '2026-12-01 15:10', R1, { cancel_reason: 'Paciente desistiu' }],
      [21, 'G', S1, '2026-12-15 01:30', 'CONFIRMADO', '2026-12-04 10:15', R1, { confirmation_channel: 'SMS', confirmed_at: '2026-12-10 12:00' }],
    ];
    for (const [n, letra, agenda, inicio, status, criado, autor, extras = {}] of linhas) {
      const unidade = agenda === S1 ? U1 : U2;
      const minutos = agenda === S1 ? 20 : 30;
      const fim = ts(new Date(new Date(`${inicio.replace(' ', 'T')}:00Z`).getTime() + minutos * 60_000));
      const kind = n % 2 ? 'PRIMEIRA_CONSULTA' : 'RETORNO';
      const de = extras.rescheduled_from_id ? A[extras.rescheduled_from_id as number] : null;
      await db.query(
        `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, created_at, notes,
           confirmation_channel, confirmed_at, cancel_reason, cancelled_at, rescheduled_from_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [
          A[n],
          agenda,
          unidade,
          pac[letra],
          P1,
          inicio,
          fim,
          kind,
          status,
          autor,
          criado,
          extras.notes ?? null,
          extras.confirmation_channel ?? null,
          extras.confirmed_at ?? null,
          extras.cancel_reason ?? null,
          extras.cancelled_at ?? null,
          de,
        ],
      );
    }
    const regulacao = `INSERT INTO regulation_requests (id, protocol, kind, specialty, procedure_code, procedure_name, patient_id, unit_id, requester_id, requester_cbo, priority,
        clinical_summary, requested_priority, updated_at, created_at, status, appointment_id)
      VALUES ($1, $2, 'CONSULTA', 'Clínica médica', '0301010072', 'Consulta médica em atenção especializada', $3, $4, $5, '225125', 'VERDE', 'Resumo sintético', 'VERDE', now(), $6, 'AGENDADA', $7)`;
    await db.query(regulacao, [id(), 'REG-2026-000001', pac.G, U2, N1, '2026-12-02 12:00', A[10]]);
    await db.query(regulacao, [id(), 'REG-2026-000002', pac.H, U2, N1, '2026-12-03 12:00', A[12]]);
    // A chegada abriu o atendimento; a chegada repetida abriu outro (fica sem o vínculo); um vínculo aponta para o nada.
    const atendimento = `INSERT INTO encounters (id, unit_id, patient_id, kind, created_by, started_at, appointment_id) VALUES ($1, $2, $3, 'AMBULATORIAL', $4, $5, $6)`;
    await db.query(atendimento, [E1, U1, pac.C, R1, '2026-12-07 10:25', A[17]]);
    await db.query(atendimento, [E2, U1, pac.C, R1, '2026-12-07 10:30', A[17]]);
    await db.query(atendimento, [E3, U1, pac.A, R1, '2026-12-07 11:00', id()]);

    // A cópia da instituição antes da 0036, para o teste do fuso.
    await db.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_FUSO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO_FUSO} TEMPLATE ${BANCO} OWNER omni_app`);
    db = new Client({ connectionString: conexao });
    await db.connect();

    // A 0036 é a primeira pendente; as migrações posteriores (0037 em diante) vêm junto, como na publicação.
    const aplicadas = await applyMigrations(conexao, 'tenant');
    expect(aplicadas).toEqual(DA_0036_EM_DIANTE);
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_FUSO} WITH (FORCE)`);
  });

  it('agendas ganham código, situação e a versão 1 da grade; os turnos, as cotas por tipo', async () => {
    const agendas = await db.query(`SELECT id, code, active, closed_at IS NOT NULL AS encerrada, close_reason, booking_horizon_days AS horizonte FROM schedules ORDER BY code`);
    expect(agendas.rows).toEqual([
      { id: S1, code: 1, active: true, encerrada: false, close_reason: null, horizonte: 90 },
      { id: S2, code: 2, active: false, encerrada: true, close_reason: 'Desativada antes da agenda com vigência (migração 0036)', horizonte: 90 },
    ]);
    const versoes = await db.query(`SELECT schedule_id, number, to_char(valid_from, 'YYYY-MM-DD') AS de, valid_to FROM schedule_versions ORDER BY schedule_id = $1 DESC`, [S1]);
    // S1: criada em 01/11, antes do primeiro agendamento; S2: criada em 10/12, depois do agendamento de 08/12.
    expect(versoes.rows).toEqual([
      { schedule_id: S1, number: 1, de: '2026-11-01', valid_to: null },
      { schedule_id: S2, number: 1, de: '2026-12-08', valid_to: null },
    ]);
    const turnos = await db.query(
      `SELECT r.schedule_id, count(*)::int AS turnos, min(r.slot_minutes) AS duracao, bool_and(r.capacity = 1 AND r.tickets IS NULL) AS hora_marcada,
              bool_and(r.version_id = v.id) AS da_versao
       FROM schedule_rules r JOIN schedule_versions v ON v.schedule_id = r.schedule_id GROUP BY r.schedule_id ORDER BY r.schedule_id = $1 DESC`,
      [S1],
    );
    expect(turnos.rows).toEqual([
      { schedule_id: S1, turnos: 5, duracao: 20, hora_marcada: true, da_versao: true },
      { schedule_id: S2, turnos: 1, duracao: 30, hora_marcada: true, da_versao: true },
    ]);
    const cotas = await db.query(`SELECT q.slot_type, q.quota, count(*)::int AS n FROM schedule_rule_quotas q GROUP BY 1, 2 ORDER BY 1, 2`);
    expect(cotas.rows).toEqual([
      { slot_type: 'PRIMEIRA_CONSULTA', quota: 6, n: 5 },
      { slot_type: 'PRIMEIRA_CONSULTA', quota: 8, n: 1 },
      { slot_type: 'RETORNO', quota: 4, n: 1 },
      { slot_type: 'RETORNO', quota: 6, n: 5 },
    ]);
    const colunas = await db.query(
      `SELECT table_name || '.' || column_name AS c FROM information_schema.columns
       WHERE (table_name, column_name) IN (('schedules', 'slot_minutes'), ('schedule_rules', 'first_visit_quota'), ('schedule_rules', 'return_quota'), ('schedule_versions', 'mode'))`,
    );
    expect(colunas.rows).toEqual([]);
    expect((await db.query(`SELECT code, system FROM slot_types ORDER BY sort_order`)).rows).toEqual([
      { code: 'PRIMEIRA_CONSULTA', system: true },
      { code: 'RETORNO', system: true },
    ]);
  });

  it('cada agendamento ganha a data local, a linha do dia, a posição, o código, o canal e a solicitante', async () => {
    const { rows } = await db.query<{ id: string; code: number; data: string; seat: number; channel: string; requesting_unit_id: string; created_by: string | null }>(
      `SELECT id, code, to_char(date, 'YYYY-MM-DD') AS data, seat, channel, requesting_unit_id, created_by FROM appointments`,
    );
    const por = new Map(rows.map((r) => [r.id, r]));
    expect(rows).toHaveLength(21);
    // O código segue a ordem de digitação.
    const ordem = (await db.query(`SELECT id FROM appointments ORDER BY created_at, id`)).rows.map((r) => r.id);
    expect(ordem.map((x) => por.get(x)!.code)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
    // A data local (-03): 01:30 UTC do dia 15 é 22:30 do dia 14.
    expect(por.get(A[21]!)!.data).toBe('2026-12-14');
    expect(por.get(A[1]!)!.data).toBe('2026-12-14');
    // A marcação dupla vira posições seguidas na mesma vaga.
    expect([por.get(A[2]!)!.seat, por.get(A[3]!)!.seat, por.get(A[1]!)!.seat]).toEqual([1, 2, 1]);
    // Canal e solicitante: a cadeia herda da raiz.
    const canal = (n: number) => [por.get(A[n]!)!.channel, por.get(A[n]!)!.requesting_unit_id, por.get(A[n]!)!.created_by];
    expect(canal(1)).toEqual(['RECEPCAO', U1, R1]);
    expect(canal(5)).toEqual(['RECEPCAO', U1, R1]);
    expect(canal(6)).toEqual(['WHATSAPP', U1, null]);
    expect(canal(7)).toEqual(['WHATSAPP', U1, null]);
    expect(canal(9)).toEqual(['RECEPCAO', U1, R1]);
    expect(canal(10)).toEqual(['REGULACAO', U2, N1]);
    expect(canal(11)).toEqual(['REGULACAO', U2, N1]);
    expect(canal(12)).toEqual(['REGULACAO', U2, N1]);
    expect(canal(20)).toEqual(['RECEPCAO', U2, R1]);

    const outros = await db.query(`SELECT id, confirmation_channel, cancel_channel, to_char(arrived_at, 'YYYY-MM-DD HH24:MI') AS chegada, arrived_by FROM appointments WHERE id = ANY($1) ORDER BY code`, [
      [A[2], A[13], A[14], A[15], A[17], A[20], A[21]],
    ]);
    expect(outros.rows).toEqual([
      { id: A[17], confirmation_channel: null, cancel_channel: null, chegada: '2026-12-07 10:25', arrived_by: R1 },
      { id: A[2], confirmation_channel: 'APLICATIVO', cancel_channel: null, chegada: null, arrived_by: null },
      { id: A[20], confirmation_channel: null, cancel_channel: 'RECEPCAO', chegada: null, arrived_by: null },
      { id: A[13], confirmation_channel: null, cancel_channel: 'APLICATIVO', chegada: null, arrived_by: null },
      { id: A[14], confirmation_channel: null, cancel_channel: 'SISTEMA', chegada: null, arrived_by: null },
      { id: A[15], confirmation_channel: null, cancel_channel: 'RECEPCAO', chegada: null, arrived_by: null },
      { id: A[21], confirmation_channel: 'RECEPCAO', cancel_channel: null, chegada: null, arrived_by: null },
    ]);

    // A linha do dia de cada data com agendamento, com as vagas da grade naquele dia da semana (sábado: 0).
    const dias = await db.query(
      `SELECT s.code, to_char(d.date, 'YYYY-MM-DD') AS data, d.capacity, d.blocked, d.offered, d.source, d.version_id IS NOT NULL AS com_versao
       FROM schedule_days d JOIN schedules s ON s.id = d.schedule_id ORDER BY s.code, d.date`,
    );
    expect(dias.rows.map((d) => [d.code, d.data, d.capacity, d.offered, d.source, d.com_versao])).toEqual([
      [1, '2026-12-07', 12, 12, 'MIGRACAO', true],
      [1, '2026-12-14', 12, 12, 'MIGRACAO', true],
      [1, '2026-12-15', 12, 12, 'MIGRACAO', true],
      [1, '2026-12-16', 12, 12, 'MIGRACAO', true],
      [1, '2026-12-17', 12, 12, 'MIGRACAO', true],
      [1, '2026-12-18', 12, 12, 'MIGRACAO', true],
      [1, '2026-12-19', 0, 0, 'MIGRACAO', true],
      [2, '2026-12-08', 8, 8, 'MIGRACAO', true],
    ]);
    // O BI continua lendo a visão de agendamentos como antes.
    expect((await db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE tipo = 'RETORNO')::int AS retornos FROM bi.agendamentos`)).rows[0]).toEqual({ n: 21, retornos: 10 });
  });

  it('reconstrói o histórico de cada agendamento (base do AG08) e o bloqueio vira bloqueio da agenda com histórico', async () => {
    const eventos = await db.query<{ appointment_id: string; kind: string; channel: string; user_id: string | null; reason: string | null; data: Record<string, unknown> }>(
      `SELECT appointment_id, kind, channel, user_id, reason, data FROM appointment_events ORDER BY at, kind`,
    );
    const contagem = Object.fromEntries(['MARCADO', 'CONFIRMADO', 'CANCELADO', 'FALTA', 'CHEGADA', 'REMARCADO'].map((k) => [k, eventos.rows.filter((e) => e.kind === k).length]));
    expect(contagem).toEqual({ MARCADO: 21, CONFIRMADO: 2, CANCELADO: 4, FALTA: 1, CHEGADA: 1, REMARCADO: 4 });
    expect(eventos.rows.every((e) => e.data.migrado === true)).toBe(true);
    const de = (n: number, kind: string) => eventos.rows.find((e) => e.appointment_id === A[n] && e.kind === kind)!;
    expect(de(5, 'MARCADO').data.remarcacaoDe).toBe(A[4]);
    // Os instantes em UTC no formato que a API grava (toISOString): o AG08 lê um formato só.
    expect(de(5, 'MARCADO').data.inicio).toBe('2026-12-16T10:00:00.000Z');
    expect(de(4, 'REMARCADO').data).toEqual({ migrado: true, de: '2026-12-15T10:00:00.000Z', para: A[5], novoInicio: '2026-12-16T10:00:00.000Z' });
    expect(de(4, 'REMARCADO')).toMatchObject({ channel: 'RECEPCAO', user_id: R1, reason: 'Remarcado antes da migração 0036 (sem motivo registrado)', data: { para: A[5] } });
    expect(de(6, 'REMARCADO')).toMatchObject({ channel: 'WHATSAPP', user_id: null, data: { para: A[7] } });
    expect(de(11, 'REMARCADO')).toMatchObject({ channel: 'REGULACAO', user_id: N1, data: { para: A[12] } });
    expect(de(13, 'CANCELADO')).toMatchObject({ channel: 'APLICATIVO', reason: 'Cancelado pelo cidadão no app (viagem)' });
    expect(de(14, 'CANCELADO')).toMatchObject({ channel: 'SISTEMA', reason: 'Óbito registrado no cadastro' });
    expect(de(15, 'CANCELADO')).toMatchObject({ channel: 'RECEPCAO', reason: 'Cancelado antes da migração 0036 (sem motivo registrado)' });
    expect(de(17, 'CHEGADA')).toMatchObject({ channel: 'RECEPCAO', user_id: R1 });
    expect(de(2, 'CONFIRMADO')).toMatchObject({ channel: 'APLICATIVO' });

    const bloqueio = await db.query(`SELECT b.unit_id, b.scope, b.kind, b.all_day, e.kind AS evento, e.user_id, e.data->>'motivo' AS motivo FROM schedule_blocks b JOIN schedule_block_events e ON e.block_id = b.id`);
    expect(bloqueio.rows).toEqual([{ unit_id: U1, scope: 'AGENDA', kind: 'BLOQUEIO', all_day: false, evento: 'CRIADO', user_id: R1, motivo: 'Reunião de equipe' }]);
  });

  it('um atendimento por agendamento: o repetido e o solto perdem o vínculo; o primeiro fica', async () => {
    const { rows } = await db.query(`SELECT id, appointment_id FROM encounters ORDER BY started_at`);
    expect(rows).toEqual([
      { id: E1, appointment_id: A[17] },
      { id: E2, appointment_id: null },
      { id: E3, appointment_id: null },
    ]);
    expect(await falha(`UPDATE encounters SET appointment_id = $1 WHERE id = $2`, [A[17], E2])).toEqual({ code: '23505', constraint: 'encounters_appointment_id_key' });
    expect(await falha(`UPDATE encounters SET appointment_id = $1 WHERE id = $2`, [id(), E2])).toEqual({ code: '23503', constraint: 'encounters_appointment_id_fkey' });
  });

  it('recusa o que o desenho proíbe', async () => {
    const agendamento = (extra: Record<string, unknown>) => {
      const base: Record<string, unknown> = {
        id: id(),
        schedule_id: S1,
        unit_id: U1,
        patient_id: pac.A,
        professional_id: P1,
        starts_at: '2026-12-14 10:00',
        ends_at: '2026-12-14 10:20',
        kind: 'RETORNO',
        status: 'AGENDADO',
        created_by: R1,
        date: '2026-12-14',
        seat: 1,
        requesting_unit_id: U1,
        channel: 'RECEPCAO',
        ...extra,
      };
      const cols = Object.keys(base);
      return falha(`INSERT INTO appointments (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(base));
    };
    // A vaga ocupada (mesma agenda, horário e posição) não aceita outro; o cancelado e o encaixe não ocupam.
    expect(await agendamento({})).toEqual({ code: '23505', constraint: 'appointments_vaga_ocupada' });
    expect(await agendamento({ status: 'CANCELADO' })).toBeNull();
    expect(await agendamento({ seat: null, extra: true, extra_authorized_by: R1, extra_reason: 'Dor aguda' })).toBeNull();
    expect(await agendamento({ seat: null, extra: true, extra_authorized_by: R1 })).toEqual({ code: '23514', constraint: 'appointments_encaixe' });
    expect(await agendamento({ seat: 0, starts_at: '2026-12-14 12:00', ends_at: '2026-12-14 12:20' })).toEqual({ code: '23514', constraint: 'appointments_encaixe' });
    // A linha do dia é obrigatória (é a trava); o tipo vem do catálogo; o canal e o autor são conferidos.
    expect(await agendamento({ date: '2026-12-21', starts_at: '2026-12-21 10:00', ends_at: '2026-12-21 10:20' })).toEqual({ code: '23503', constraint: 'appointments_schedule_id_date_fkey' });
    expect(await agendamento({ kind: 'EXAME', seat: 3 })).toEqual({ code: '23503', constraint: 'appointments_kind_fkey' });
    expect(await agendamento({ channel: 'FAX', seat: 3 })).toEqual({ code: '23514', constraint: 'appointments_canal' });
    expect(await agendamento({ created_by: null, seat: 3 })).toEqual({ code: '23514', constraint: 'appointments_autor' });
    expect(await agendamento({ created_by: null, channel: 'APLICATIVO', seat: 3 })).toBeNull();

    // O motivo é obrigatório quando é a equipe (usuário) que cancela, remarca, remaneja, encaixa ou desfaz a falta.
    const evento = `INSERT INTO appointment_events (id, appointment_id, kind, user_id, channel, reason) VALUES ($1, $2, $3, $4, $5, $6)`;
    expect(await falha(evento, [id(), A[1], 'CANCELADO', R1, 'WHATSAPP', ' '])).toEqual({ code: '23514', constraint: 'appointment_events_motivo' });
    expect(await falha(evento, [id(), A[1], 'CANCELADO', R1, 'TELEFONE', 'Pediu por telefone'])).toBeNull();
    expect(await falha(evento, [id(), A[1], 'CANCELADO', null, 'WHATSAPP', null])).toBeNull();
    expect(await falha(evento, [id(), A[1], 'MARCADO', R1, 'RECEPCAO', null])).toBeNull();

    // Versões: sem sobreposição entre as que valem (a descartada não conta); turno com duração ou fichas (o modo é do turno).
    const versao = `INSERT INTO schedule_versions (id, schedule_id, number, valid_from, valid_to, discarded_at) VALUES ($1, $2, $3, $4, $5, $6)`;
    expect(await falha(versao, [id(), S1, 2, '2027-01-01', null, null])).toEqual({ code: '23P01', constraint: 'schedule_versions_sem_sobreposicao' });
    expect(await falha(versao, [id(), S1, 3, '2027-01-01', null, '2026-12-09 12:00'])).toBeNull();
    const v1 = (await db.query(`SELECT id FROM schedule_versions WHERE schedule_id = $1`, [S1])).rows[0].id as string;
    const turno = `INSERT INTO schedule_rules (id, schedule_id, version_id, weekday, start_time, end_time, slot_minutes, capacity, tickets) VALUES ($1, $2, $3, 6, '07:00', '08:00', $4, $5, $6)`;
    expect(await falha(turno, [id(), S1, v1, 20, 1, 10])).toEqual({ code: '23514', constraint: 'schedule_rules_modo' });
    expect(await falha(turno, [id(), S1, v1, null, 2, 10])).toEqual({ code: '23514', constraint: 'schedule_rules_vagas' });
    expect(await falha(turno, [id(), S2, v1, 20, 1, null])).toEqual({ code: '23503', constraint: 'schedule_rules_version_id_schedule_id_fkey' });

    // Unidade: o CNES provisório só na externa.
    const unidade = `INSERT INTO units (id, cnes, name, type, ibge_code, external) VALUES ($1, $2, 'Unidade externa sintética', 'UBS', '3550308', $3)`;
    expect(await falha(unidade, [id(), 'X000001', false])).toEqual({ code: '23514', constraint: 'units_cnes_provisorio' });
    expect(await falha(unidade, [id(), 'X00001A', true])).toEqual({ code: '23514', constraint: 'units_cnes_provisorio' });
    expect(await falha(unidade, [id(), 'X000001', true])).toBeNull();
    expect((await db.query(`SELECT nextval('units_provisional_cnes_seq')::int AS n`)).rows[0].n).toBe(1);

    // Feriado: um por dia e unidade entre os que valem; o feriado sempre fecha; bloqueio com escopo coerente.
    const feriado = `INSERT INTO holidays (id, date, name, scope, kind, closes, unit_id, created_by, removed_at, removed_by) VALUES ($1, '2026-12-08', 'Imaculada Conceição', 'MUNICIPAL', $2, $3, $4, $5, $6, $7)`;
    expect(await falha(feriado, [id(), 'FERIADO', true, null, R1, null, null])).toBeNull();
    expect(await falha(feriado, [id(), 'FERIADO', true, null, R1, null, null])).toEqual({ code: '23505', constraint: 'holidays_dia' });
    expect(await falha(feriado, [id(), 'FERIADO', true, null, R1, '2026-12-01 12:00', R1])).toBeNull();
    expect(await falha(feriado, [id(), 'FERIADO', true, U1, R1, null, null])).toBeNull();
    expect(await falha(feriado, [id(), 'FERIADO', false, U2, R1, null, null])).toEqual({ code: '23514', constraint: 'holidays_feriado_fecha' });
    const bloqueio = `INSERT INTO schedule_blocks (id, schedule_id, unit_id, professional_id, scope, kind, starts_at, ends_at, reason, created_by) VALUES ($1, $2, $3, $4, $5, $6, '2026-12-22 10:00', '2026-12-22 14:00', 'Teste', $7)`;
    expect(await falha(bloqueio, [id(), null, U1, P1, 'PROFISSIONAL', 'FERIAS', R1])).toBeNull();
    expect(await falha(bloqueio, [id(), S1, U1, P1, 'PROFISSIONAL', 'FERIAS', R1])).toEqual({ code: '23514', constraint: 'schedule_blocks_escopo' });
    expect(await falha(bloqueio, [id(), null, U1, null, 'UNIDADE', 'FERIAS', R1])).toEqual({ code: '23514', constraint: 'schedule_blocks_tipo' });
  });

  describe('trava da marcação com transações simultâneas de verdade', () => {
    // Agenda nova (depois da 0036): quarta, 07:00 às 08:00, horários de 20 minutos com 2 vagas cada (6 posições), e a
    // primeira consulta com cota 3 no turno. As conferências usam as regras de @omnisaude/shared, como a API.
    const S3 = id();
    const V3 = id();
    const T3 = id();
    const versao: VersaoDaGrade = {
      id: V3,
      numero: 1,
      vigenciaDe: '2026-12-01',
      vigenciaAte: null,
      turnos: [
        {
          id: T3,
          diaSemana: 3,
          inicio: '07:00',
          fim: '08:00',
          modo: 'HORA_MARCADA',
          duracaoMin: 20,
          vagasPorHorario: 2,
          fichas: null,
          cotas: [
            { tipo: 'PRIMEIRA_CONSULTA', cota: 3 },
            { tipo: 'RETORNO', cota: null },
          ],
          reservas: [],
        },
      ],
    };
    const clientes: Client[] = [];
    const novoCliente = async () => {
      const c = new Client({ connectionString: conexao });
      await c.connect();
      clientes.push(c);
      return c;
    };
    const pacientes: string[] = [];

    beforeAll(async () => {
      await db.query(`INSERT INTO schedules (id, unit_id, professional_id, name, cbo) VALUES ($1, $2, $3, 'Clínica médica - trava', '225125')`, [S3, U1, P1]);
      await db.query(`INSERT INTO schedule_versions (id, schedule_id, number, valid_from) VALUES ($1, $2, 1, '2026-12-01')`, [V3, S3]);
      await db.query(`INSERT INTO schedule_rules (id, schedule_id, version_id, weekday, start_time, end_time, slot_minutes, capacity) VALUES ($1, $2, $3, 3, '07:00', '08:00', 20, 2)`, [T3, S3, V3]);
      await db.query(`INSERT INTO schedule_rule_quotas (rule_id, slot_type, quota) VALUES ($1, 'PRIMEIRA_CONSULTA', 3), ($1, 'RETORNO', NULL)`, [T3]);
      for (const data of ['2026-12-23', '2026-12-30', '2027-01-06'])
        await db.query(`INSERT INTO schedule_days (id, schedule_id, date, version_id, capacity, blocked, offered) VALUES ($1, $2, $3, $4, 6, 0, 6)`, [id(), S3, data, V3]);
      for (let i = 0; i < 8; i++) {
        const p = id();
        pacientes.push(p);
        await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at) VALUES ($1, $2, $3, '1990-05-05', 'M', now())`, [p, `Paciente Trava ${i}`, `PACIENTE TRAVA ${i}`]);
      }
    });

    afterAll(async () => {
      await Promise.all(clientes.map((c) => c.end().catch(() => undefined)));
    });

    /**
     * Uma marcação como a API faz: abre a transação, trava a linha do dia (se `travar`), lê os agendamentos do dia,
     * confere com as regras e grava na posição que a conferência deu (ou na `posicao` pedida). Devolve OK, o motivo da
     * recusa ou o SQLSTATE do erro.
     */
    async function marcar(c: Client, a: { data: string; paciente: string; travar: boolean; inicio?: Date; posicao?: number; depoisDeTravar?: () => Promise<void>; depoisDeLer?: () => Promise<void> }): Promise<string> {
      await c.query('BEGIN');
      try {
        if (a.travar) await c.query('SELECT id FROM schedule_days WHERE schedule_id = $1 AND date = $2 FOR UPDATE', [S3, a.data]);
        await a.depoisDeTravar?.();
        const { rows } = await c.query(
          `SELECT id, to_char(starts_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS inicio, seat, ticket, kind, requesting_unit_id, patient_id, extra, status::text AS status
           FROM appointments WHERE schedule_id = $1 AND date = $2`,
          [S3, a.data],
        );
        const agendamentos: AgendamentoDoDia[] = rows.map((r) => ({
          id: r.id,
          inicio: new Date(r.inicio),
          posicao: r.seat,
          ficha: r.ticket,
          tipo: r.kind,
          solicitanteId: r.requesting_unit_id,
          pacienteId: r.patient_id,
          encaixe: r.extra,
          situacao: r.status,
        }));
        const dia = gerarDia({ data: a.data, fuso: FUSO, versoes: [versao], fechamentos: [] });
        const base = { dia, agendamentos, tipo: 'PRIMEIRA_CONSULTA', solicitanteId: U1, pacienteId: a.paciente, agora: AGORA, fuso: FUSO };
        let conf: ConferenciaMarcacao;
        if (a.inicio) conf = conferirMarcacao({ ...base, inicio: a.inicio });
        else {
          const livre = primeiraVagaLivre(base);
          conf = livre ? { ok: true, vaga: livre.vaga, posicao: livre.posicao, ficha: null } : { ok: false, recusa: 'COTA_ESGOTADA', mensagem: '' };
        }
        await a.depoisDeLer?.();
        if (!conf.ok) {
          await c.query('ROLLBACK');
          return conf.recusa;
        }
        await c.query(
          `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, date, seat, requesting_unit_id, channel)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'PRIMEIRA_CONSULTA', 'AGENDADO', $8, $9, $10, $3, 'RECEPCAO')`,
          [id(), S3, U1, a.paciente, P1, ts(conf.vaga.inicio), ts(conf.vaga.fim), R1, a.data, a.posicao ?? conf.posicao],
        );
        await c.query('COMMIT');
        return 'OK';
      } catch (e) {
        await c.query('ROLLBACK').catch(() => undefined);
        return (e as { code?: string }).code ?? 'ERRO';
      }
    }

    /** Espera até `n` conexões do banco estarem paradas esperando uma trava (pg_stat_activity). */
    async function esperarTravados(n: number) {
      for (let i = 0; i < 200; i++) {
        const { rows } = await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'`, [BANCO]);
        if (rows[0].n >= n) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`Menos de ${n} conexões esperando a trava`);
    }

    const primeiras = async (data: string) =>
      (await db.query(`SELECT count(*)::int AS n FROM appointments WHERE schedule_id = $1 AND date = $2 AND kind = 'PRIMEIRA_CONSULTA' AND status = 'AGENDADO'`, [S3, data])).rows[0].n as number;

    it('sem a trava do dia, leituras simultâneas passam da cota (o índice único só protege a vaga)', async () => {
      const data = '2026-12-30';
      const cs = await Promise.all(Array.from({ length: 6 }, novoCliente));
      // Todas leem antes de qualquer uma gravar (barreira): cada uma vê a cota livre e grava numa posição diferente.
      let lidas = 0;
      let liberar!: () => void;
      const todasLeram = new Promise<void>((r) => (liberar = r));
      const barreira = async () => {
        if (++lidas === cs.length) liberar();
        await todasLeram;
      };
      const horarios = ['07:00', '07:00', '07:20', '07:20', '07:40', '07:40'];
      const resultados = await Promise.all(cs.map((c, i) => marcar(c, { data, paciente: pacientes[i]!, travar: false, inicio: new Date(`${data}T${horarios[i]}:00-03:00`), posicao: (i % 2) + 1, depoisDeLer: barreira })));
      expect(resultados).toEqual(['OK', 'OK', 'OK', 'OK', 'OK', 'OK']);
      expect(await primeiras(data)).toBe(6);
    });

    it('com a trava do dia (SELECT ... FOR UPDATE), as transações esperam e a cota fica exata', async () => {
      const data = '2026-12-23';
      const [primeira, ...outras] = await Promise.all(Array.from({ length: 6 }, novoCliente));
      // A primeira trava o dia e só segue quando as outras 5 estão de fato paradas esperando a trava dela.
      const resultadoPrimeira = marcar(primeira!, { data, paciente: pacientes[0]!, travar: true, depoisDeTravar: () => esperarTravados(5) });
      await new Promise((r) => setTimeout(r, 100));
      const resultadosOutras = outras.map((c, i) => marcar(c, { data, paciente: pacientes[i + 1]!, travar: true }));
      const resultados = await Promise.all([resultadoPrimeira, ...resultadosOutras]);
      expect(resultados.filter((r) => r === 'OK')).toHaveLength(3);
      expect(resultados.filter((r) => r === 'COTA_ESGOTADA')).toHaveLength(3);
      expect(resultados[0]).toBe('OK');
      expect(await primeiras(data)).toBe(3);
      // As três ficaram em posições diferentes, na ordem das vagas: 07:00 (1 e 2) e 07:20 (1).
      const { rows } = await db.query(`SELECT to_char(starts_at, 'HH24:MI') AS h, seat FROM appointments WHERE schedule_id = $1 AND date = $2 ORDER BY starts_at, seat`, [S3, data]);
      expect(rows).toEqual([
        { h: '10:00', seat: 1 },
        { h: '10:00', seat: 2 },
        { h: '10:20', seat: 1 },
      ]);
    });

    it('a mesma posição gravada ao mesmo tempo por duas transações: a segunda espera e recebe 23505', async () => {
      const data = '2027-01-06';
      const [c1, c2] = await Promise.all([novoCliente(), novoCliente()]);
      const inserir = (c: Client, paciente: string) =>
        c.query(
          `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, date, seat, requesting_unit_id, channel)
           VALUES ($1, $2, $3, $4, $5, '2027-01-06 10:00', '2027-01-06 10:20', 'RETORNO', 'AGENDADO', $6, $7, 1, $3, 'RECEPCAO')`,
          [id(), S3, U1, paciente, P1, R1, data],
        );
      await c1!.query('BEGIN');
      await inserir(c1!, pacientes[6]!);
      const segunda = inserir(c2!, pacientes[7]!).then(
        () => null,
        (e: { code: string; constraint: string }) => ({ code: e.code, constraint: e.constraint }),
      );
      await esperarTravados(1);
      await c1!.query('COMMIT');
      expect(await segunda).toEqual({ code: '23505', constraint: 'appointments_vaga_ocupada' });
    });

    it('duas versões sobrepostas gravadas ao mesmo tempo: o gatilho trava a agenda e a segunda recebe 23P01; a marcação não espera', async () => {
      const S4 = id();
      const V4 = id();
      await db.query(`INSERT INTO schedules (id, unit_id, professional_id, name, cbo) VALUES ($1, $2, $3, 'Clínica médica - versões', '225125')`, [S4, U1, P1]);
      await db.query(`INSERT INTO schedule_versions (id, schedule_id, number, valid_from, valid_to) VALUES ($1, $2, 1, '2027-01-01', '2027-02-28')`, [V4, S4]);
      const [c1, c2, c3] = await Promise.all([novoCliente(), novoCliente(), novoCliente()]);
      const inserir = (c: Client, numero: number, de: string) => c.query(`INSERT INTO schedule_versions (id, schedule_id, number, valid_from) VALUES ($1, $2, $3, $4)`, [id(), S4, numero, de]);
      await c1!.query('BEGIN');
      await inserir(c1!, 2, '2027-03-01');
      // Enquanto a versão nova não termina, a marcação na mesma agenda segue: a linha do dia e o agendamento só pedem
      // FOR KEY SHARE na agenda, que a trava do gatilho (FOR NO KEY UPDATE) não segura. Esperar aqui seria o impasse
      // com a versão nova, que depois trava as linhas dos dias.
      await c3!.query(`SET lock_timeout = '2s'`);
      await c3!.query('BEGIN');
      await c3!.query(`INSERT INTO schedule_days (id, schedule_id, date, version_id, capacity, blocked, offered) VALUES ($1, $2, '2027-01-06', $3, 3, 0, 3)`, [id(), S4, V4]);
      await c3!.query(`SELECT id FROM schedule_days WHERE schedule_id = $1 AND date = '2027-01-06' FOR UPDATE`, [S4]);
      await c3!.query(
        `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, date, seat, requesting_unit_id, channel)
         VALUES ($1, $2, $3, $4, $5, '2027-01-06 10:00', '2027-01-06 10:20', 'RETORNO', 'AGENDADO', $6, '2027-01-06', 1, $3, 'RECEPCAO')`,
        [id(), S4, U1, pacientes[0], P1, R1],
      );
      await c3!.query('COMMIT');
      // Sem a trava no gatilho, a segunda não veria a primeira (ainda não gravada) e as duas ficariam valendo.
      const segunda = inserir(c2!, 3, '2027-04-01').then(
        () => null,
        (e: { code: string; constraint: string }) => ({ code: e.code, constraint: e.constraint }),
      );
      await esperarTravados(1);
      await c1!.query('COMMIT');
      expect(await segunda).toEqual({ code: '23P01', constraint: 'schedule_versions_sem_sobreposicao' });
      expect((await db.query(`SELECT count(*)::int AS n FROM schedule_versions WHERE schedule_id = $1`, [S4])).rows[0].n).toBe(2);
      expect((await db.query(`SELECT count(*)::int AS n FROM appointments WHERE schedule_id = $1`, [S4])).rows[0].n).toBe(1);
    });

    it('marcação e óbito ao mesmo tempo: sem a trava da pessoa fica o agendamento de quem morreu; com FOR SHARE, um vê o outro', async () => {
      const data = '2027-01-13';
      await db.query(`INSERT INTO schedule_days (id, schedule_id, date, version_id, capacity, blocked, offered) VALUES ($1, $2, $3, $4, 6, 0, 6)`, [id(), S3, data, V3]);
      const [semTrava, marcaAntes, obitoAntes] = [id(), id(), id()];
      for (const [i, p] of [semTrava, marcaAntes, obitoAntes].entries())
        await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at) VALUES ($1, $2, $3, '1950-03-03', 'F', now())`, [p, `Paciente Obito ${i}`, `PACIENTE OBITO ${i}`]);
      const [c1, c2] = await Promise.all([novoCliente(), novoCliente()]);
      // A marcação não pode esperar onde o desenho diz que não espera: com o lock_timeout, a espera vira erro.
      await c1!.query(`SET lock_timeout = '2s'`);
      const registrarObito = (c: Client, paciente: string) => c.query(`UPDATE patients SET deceased_at = '2027-01-05' WHERE id = $1 AND deceased_at IS NULL AND merged_into_id IS NULL`, [paciente]);
      // Como o registro do óbito faz depois do UPDATE da pessoa: lê os agendamentos e cancela, conferindo a situação.
      const cancelarPorObito = async (c: Client, paciente: string) => {
        const { rows } = await c.query(`SELECT id FROM appointments WHERE patient_id = $1 AND status IN ('AGENDADO', 'CONFIRMADO') AND date >= '2027-01-05'`, [paciente]);
        if (!rows.length) return 0;
        const r = await c.query(
          `UPDATE appointments SET status = 'CANCELADO', cancelled_at = now(), cancel_reason = 'Óbito registrado no cadastro', cancel_channel = 'SISTEMA', cancelled_by = $2
           WHERE id = ANY($1::uuid[]) AND status IN ('AGENDADO', 'CONFIRMADO')`,
          [rows.map((x) => x.id as string), R1],
        );
        return r.rowCount ?? 0;
      };
      const inserir = (c: Client, paciente: string, hora: string) =>
        c.query(
          `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, date, seat, requesting_unit_id, channel)
           VALUES ($1, $2, $3, $4, $5, $6::timestamp, $6::timestamp + interval '20 minutes', 'PRIMEIRA_CONSULTA', 'AGENDADO', $7, $8, 1, $3, 'RECEPCAO')`,
          [id(), S3, U1, paciente, P1, `${data} ${hora}`, R1, data],
        );
      const travarDia = (c: Client) => c.query(`SELECT id FROM schedule_days WHERE schedule_id = $1 AND date = $2 FOR UPDATE`, [S3, data]);
      const situacoes = async (paciente: string) => (await db.query(`SELECT status::text AS s FROM appointments WHERE patient_id = $1`, [paciente])).rows.map((r) => r.s as string);

      // 1. Sem a trava da pessoa: a marcação conferiu a pessoa (viva) e grava enquanto o óbito não terminou. A chave
      //    estrangeira só pede FOR KEY SHARE, que o UPDATE do óbito não segura: não espera, e o óbito não vê o
      //    agendamento ainda não gravado. Fica um agendamento ativo de quem morreu.
      await c2!.query('BEGIN');
      expect((await registrarObito(c2!, semTrava)).rowCount).toBe(1);
      await c1!.query('BEGIN');
      expect((await c1!.query(`SELECT deceased_at FROM patients WHERE id = $1`, [semTrava])).rows[0].deceased_at).toBeNull();
      await travarDia(c1!);
      await inserir(c1!, semTrava, '10:00');
      expect(await cancelarPorObito(c2!, semTrava)).toBe(0);
      await c2!.query('COMMIT');
      await c1!.query('COMMIT');
      expect(await situacoes(semTrava)).toEqual(['AGENDADO']);

      // 2. Com a trava, a marcação primeiro: o óbito espera a marcação terminar e então a vê e cancela.
      await c1!.query('BEGIN');
      expect((await c1!.query(`SELECT deceased_at, merged_into_id FROM patients WHERE id = $1 FOR SHARE`, [marcaAntes])).rows[0]).toEqual({ deceased_at: null, merged_into_id: null });
      await c2!.query('BEGIN');
      const obito = registrarObito(c2!, marcaAntes);
      await esperarTravados(1);
      await travarDia(c1!);
      await inserir(c1!, marcaAntes, '10:20');
      await c1!.query('COMMIT');
      expect((await obito).rowCount).toBe(1);
      expect(await cancelarPorObito(c2!, marcaAntes)).toBe(1);
      await c2!.query('COMMIT');
      expect(await situacoes(marcaAntes)).toEqual(['CANCELADO']);

      // 3. Com a trava, o óbito primeiro: a marcação espera o óbito terminar, relê a pessoa e recusa (PACIENTE_FALECIDO).
      await c2!.query('BEGIN');
      expect((await registrarObito(c2!, obitoAntes)).rowCount).toBe(1);
      await c1!.query('BEGIN');
      const pessoa = c1!.query(`SELECT deceased_at, merged_into_id FROM patients WHERE id = $1 FOR SHARE`, [obitoAntes]);
      await esperarTravados(1);
      expect(await cancelarPorObito(c2!, obitoAntes)).toBe(0);
      await c2!.query('COMMIT');
      expect((await pessoa).rows[0].deceased_at).not.toBeNull();
      await c1!.query('ROLLBACK');
      expect(await situacoes(obitoAntes)).toEqual([]);
    });
  });

  it('converte as datas no fuso da instituição que o executor passa (omni.fuso)', async () => {
    const c = new Client({ connectionString: conexaoFuso });
    await c.connect();
    try {
      // 04:30 UTC do dia 15: 01:30 do dia 15 em Brasília, 23:30 do dia 14 em Rio Branco (-05).
      const tarde = id();
      await c.query(
        `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, '2026-12-15 04:30', '2026-12-15 04:50', 'RETORNO', 'AGENDADO', $6, '2026-12-05 12:00')`,
        [tarde, S1, U1, pac.J, P1, R1],
      );
      await expect(applyMigrations(conexaoFuso, 'tenant', { fuso: 'America/Nao_Existe' })).rejects.toThrow(/time zone/);
      expect(await applyMigrations(conexaoFuso, 'tenant', { fuso: 'America/Rio_Branco' })).toEqual(DA_0036_EM_DIANTE);
      const datas = await c.query(`SELECT id, to_char(date, 'YYYY-MM-DD') AS data FROM appointments WHERE id = ANY($1)`, [[tarde, A[21], A[1]]]);
      expect(Object.fromEntries(datas.rows.map((r) => [r.id, r.data]))).toEqual({ [tarde]: '2026-12-14', [A[21]!]: '2026-12-14', [A[1]!]: '2026-12-14' });
      // O fuso vale só na transação da migração.
      expect((await c.query(`SELECT current_setting('omni.fuso', true) AS f`)).rows[0].f).toBeNull();
    } finally {
      await c.end();
    }
  });
});

describe.runIf(enabled)('Migração 0036 do zero: a instituição criada pela carga de demonstração', () => {
  const url = new URL(TEST_PG);
  const MASTER_DB = `omni_test_master_mig0036demo${SUFIXO}`;
  const SLUG = `t-mig0036demo${SUFIXO}`.slice(0, 40);
  const TENANT_DB = `tenant_db_${SLUG.replace(/-/g, '_')}`;
  let db: Client;

  beforeAll(async () => {
    for (const nome of [MASTER_DB, TENANT_DB]) await comoSuperusuario(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${MASTER_DB} OWNER omni_app`);
    Object.assign(process.env, {
      TENANT_DB_USER: 'omni_app',
      TENANT_DB_PASSWORD: 'omni_app',
      TENANT_ADMIN_USER: 'omni_admin',
      TENANT_ADMIN_PASSWORD: 'omni_admin',
      TENANT_BI_USER: 'omni_bi_reader',
      TENANT_BI_PASSWORD: 'omni_bi',
    });
    const masterUrl = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${MASTER_DB}`;
    await applyMigrations(masterUrl, 'master');
    const master = createMasterClient(masterUrl);
    try {
      await seedDemo({ master, credentials: envCredentials(), primaryHost: url.hostname, primaryPort: Number(url.port), slug: SLUG, now: AGORA });
    } finally {
      await master.$disconnect();
    }
    db = new Client({ connectionString: `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${TENANT_DB}` });
    await db.connect();
  }, 240_000);

  afterAll(async () => {
    await db?.end();
    for (const nome of [TENANT_DB, MASTER_DB]) await comoSuperusuario(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
  });

  it('aplica a 0036 e semeia as agendas no modelo novo: versão, turnos com cotas, linha do dia e histórico', async () => {
    expect((await db.query(`SELECT name FROM _omni_migrations WHERE name >= $1 ORDER BY name`, [MIGRACAO])).rows.map((r) => r.name)).toEqual(DA_0036_EM_DIANTE);
    const agendas = await db.query(
      `SELECT s.code, s.name, count(DISTINCT v.id)::int AS versoes, count(DISTINCT r.id)::int AS turnos, count(q.*)::int AS cotas
       FROM schedules s JOIN schedule_versions v ON v.schedule_id = s.id JOIN schedule_rules r ON r.version_id = v.id JOIN schedule_rule_quotas q ON q.rule_id = r.id
       GROUP BY s.id ORDER BY s.code`,
    );
    expect(agendas.rows).toEqual([
      { code: 1, name: 'Clínica médica - Dra. Carla', versoes: 1, turnos: 5, cotas: 10 },
      { code: 2, name: 'Cardiologia - Dr. Lúcio', versoes: 1, turnos: 5, cotas: 10 },
      { code: 3, name: 'Oftalmologia - Dra. Marina', versoes: 1, turnos: 5, cotas: 10 },
    ]);
    const agendamentos = await db.query(
      `SELECT a.code, a.status::text AS status, a.seat, a.channel, a.requesting_unit_id = a.unit_id AS solicitante_propria, d.source, d.capacity, d.offered,
              (SELECT string_agg(e.kind, ',' ORDER BY e.at) FROM appointment_events e WHERE e.appointment_id = a.id) AS eventos
       FROM appointments a JOIN schedule_days d ON d.schedule_id = a.schedule_id AND d.date = a.date ORDER BY a.code`,
    );
    expect(agendamentos.rows).toEqual([
      { code: 1, status: 'AGENDADO', seat: 1, channel: 'RECEPCAO', solicitante_propria: true, source: 'GRADE', capacity: 12, offered: 12, eventos: 'MARCADO' },
      { code: 2, status: 'AGENDADO', seat: 1, channel: 'RECEPCAO', solicitante_propria: true, source: 'GRADE', capacity: 12, offered: 12, eventos: 'MARCADO' },
      { code: 3, status: 'CONFIRMADO', seat: 1, channel: 'RECEPCAO', solicitante_propria: true, source: 'GRADE', capacity: 12, offered: 12, eventos: 'MARCADO,CONFIRMADO' },
      { code: 4, status: 'FALTOU', seat: 1, channel: 'RECEPCAO', solicitante_propria: true, source: 'GRADE', capacity: 12, offered: 12, eventos: 'MARCADO,FALTA' },
    ]);
  });
});
