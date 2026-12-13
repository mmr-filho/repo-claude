import { randomUUID } from 'node:crypto';
import { applyMigrations, loadMigrations } from '@omnisaude/database';
import { completeCpf } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, TEST_PG } from './harness';

/**
 * A migração 0039 (Fase 1, entrega 4: os relatórios fixos AG) aplicada como na instituição que já está na 0038 com
 * dados: troca só as views bi.rel_agenda_dias, bi.rel_agendamentos, bi.rel_atendimentos e bi.rel_conferencia (CREATE OR
 * REPLACE, com as colunas novas no fim) e refaz o GRANT; nenhuma tabela, índice ou linha muda. O executado passa a ser
 * o atendimento realizado; "não compareceu" é o agendado sem atendimento realizado (fora o cancelado e o remarcado); o
 * atendimento cancelado sai de tudo; a conferência ganha o dia de agenda; a linha do dia da agenda diz se é dia de
 * agenda (o AG04 deixa de fora o fim de semana e o dia fora da grade). E do zero, num banco vazio, com todas as
 * migrações.
 */
const enabled = await pgAvailable();

const MIGRACAO = '0039_relatorios_ag';
const FUSO = 'America/Sao_Paulo';
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BANCO = `omni_test_mig0039${SUFIXO}`;
const BANCO_ZERO = `omni_test_mig0039zero${SUFIXO}`;
const DA_0039_EM_DIANTE = loadMigrations('tenant')
  .filter((x) => x.name >= MIGRACAO)
  .map((x) => x.name);
const MUDAM = ['rel_agenda_dias', 'rel_agendamentos', 'rel_atendimentos', 'rel_conferencia'];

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

/** Retrato das tabelas que as views leem (a 0039 não muda nenhuma linha). */
const RETRATO = `SELECT
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM appointments t) AS agendamentos,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM encounters t) AS atendimentos,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM clinical_notes t) AS registros,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM schedules t) AS agendas,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM schedule_days t) AS dias,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM appointment_events t) AS historico`;

/** As tabelas, as colunas e os índices do esquema public (a 0039 não cria nem muda nenhum). */
const ESTRUTURA = `SELECT
  (SELECT md5(string_agg(table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, ''), '|' ORDER BY table_name, ordinal_position))
     FROM information_schema.columns WHERE table_schema = 'public') AS colunas,
  (SELECT md5(string_agg(indexname || ' ' || indexdef, '|' ORDER BY indexname)) FROM pg_indexes WHERE schemaname IN ('public', 'bi')) AS indices,
  (SELECT md5(string_agg(conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid), '|' ORDER BY conrelid::regclass::text, conname))
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace) AS restricoes`;

/** Cada view do esquema bi: a definição (md5) e as colunas, na ordem, com o tipo. */
const VIEWS = `SELECT c.relname AS nome, md5(pg_get_viewdef(c.oid)) AS definicao,
  array(SELECT a.attname || ' ' || format_type(a.atttypid, a.atttypmod) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum) AS colunas
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'bi' AND c.relkind = 'v' ORDER BY c.relname`;

type View = { nome: string; definicao: string; colunas: string[] };

describe.runIf(enabled)('Migração 0039: as views dos AG sobre a instituição que já está na 0038 com dados', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO}`;
  let db: Client;
  const U1 = id();
  const P1 = id();
  const R1 = id();
  const S1 = id();
  const pac = Array.from({ length: 13 }, () => id());
  /** Os agendamentos de 01/03/2027, pelo código (1 a 9). */
  const A = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i + 1, id()])) as Record<number, string>;
  /** Os atendimentos: os ligados aos agendamentos 1, 2, 3, 8 e 9; e os sem agendamento 10 a 13. */
  const E = Object.fromEntries([1, 2, 3, 8, 9, 10, 11, 12, 13].map((n) => [n, id()])) as Record<number, string>;
  const DIA1 = id();
  const DIA2 = id();
  const DIA3 = id();
  const DIA4 = id();
  let antes: { retrato: Record<string, string>; estrutura: Record<string, string>; views: View[] };
  let depois: { retrato: Record<string, string>; estrutura: Record<string, string>; views: View[] };
  let aplicadas: string[];
  let codigo: Record<number, string>;
  let agendamentosAntes: Record<string, unknown>[];
  let conferenciaAntes: Record<string, unknown>[];
  let agendaDiasAntes: Record<string, unknown>[];
  let atendimentosAntes: number;

  const retrato = async () => ({
    retrato: (await db.query(RETRATO)).rows[0],
    estrutura: (await db.query(ESTRUTURA)).rows[0],
    views: (await db.query(VIEWS)).rows as View[],
  });
  const agendamentos = () =>
    db.query(`SELECT codigo, situacao, executado, nao_compareceu, nao_compareceu_sem_atendimento FROM bi.rel_agendamentos ORDER BY codigo_numero`).then((r) => r.rows as Record<string, unknown>[]);
  const conferencia = () =>
    db
      .query(`SELECT registro, agendamento_codigo, atendimento_tipo, executado, nao_compareceu_sem_atendimento FROM bi.rel_conferencia ORDER BY registro, agendamento_numero NULLS LAST, atendimento_tipo NULLS LAST, id`)
      .then((r) => r.rows as Record<string, unknown>[]);

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO} OWNER omni_app`);
    db = new Client({ connectionString: conexao });
    await db.connect();
    await db.query(`CREATE TABLE IF NOT EXISTS _omni_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    // Até a 0038, como o executor aplica (cada uma na sua transação, com o fuso da instituição).
    for (const m of loadMigrations('tenant').filter((x) => x.name < MIGRACAO)) {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('omni.fuso', $1, true)`, [FUSO]);
      await db.query(m.sql);
      await db.query('INSERT INTO _omni_migrations (name, checksum) VALUES ($1, $2)', [m.name, m.checksum]);
      await db.query('COMMIT');
    }

    // ── Dados sintéticos no modelo da 0038 ──
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code) VALUES ($1, '9000011', 'UBS Centro', 'UBS', '3550308')`, [U1]);
    for (const [uid, base, nome] of [
      [P1, '478703901', 'Carla Teste Médica'],
      [R1, '478703902', 'Ana Teste Recepção'],
    ])
      await db.query(`INSERT INTO users (id, cpf, name, password_hash) VALUES ($1, $2, $3, 'x')`, [uid, completeCpf(base!), nome]);
    for (const [i, pid] of pac.entries())
      await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at) VALUES ($1, $2, $3, '1980-01-01', 'F', now())`, [pid, `Pessoa ${i + 1} Sintética`, `PESSOA ${i + 1} SINTETICA`]);
    await db.query(`INSERT INTO schedules (id, unit_id, professional_id, name, cbo, code) VALUES ($1, $2, $3, 'Clínica médica', '225125', 501)`, [S1, U1, P1]);
    // O dia 1 com os agendamentos; o dia 2 fechado (feriado: nenhuma vaga oferecida); o dia 3 com vaga e ninguém marcado;
    // o sábado 6, fora da grade (a agenda grava a linha de todo dia do horizonte, com 0 vaga fora do turno).
    await db.query(
      `INSERT INTO schedule_days (id, schedule_id, date, capacity, blocked, offered, closed_reason) VALUES
         ($1, $5, '2027-03-01', 12, 0, 12, NULL), ($2, $5, '2027-03-02', 12, 12, 0, 'FERIADO'), ($3, $5, '2027-03-03', 12, 0, 12, NULL),
         ($4, $5, '2027-03-06', 0, 0, 0, NULL)`,
      [DIA1, DIA2, DIA3, DIA4, S1],
    );
    // [código, situação]: um por posição da vaga, das 08:00 em diante (11:00 UTC).
    const situacoes: [number, string][] = [
      [1, 'ATENDIDO'],
      [2, 'ATENDIDO'],
      [3, 'ATENDIDO'],
      [4, 'FALTOU'],
      [5, 'AGENDADO'],
      [6, 'CANCELADO'],
      [7, 'REMARCADO'],
      [8, 'ATENDIDO'],
      [9, 'ATENDIDO'],
    ];
    for (const [n, situacao] of situacoes)
      await db.query(
        `INSERT INTO appointments (id, code, schedule_id, unit_id, requesting_unit_id, patient_id, professional_id, date, starts_at, ends_at, seat, kind, status, channel, created_by)
         VALUES ($1, $2, $3, $4, $4, $5, $6, '2027-03-01', timestamp '2027-03-01 11:00' + $7 * interval '20 minutes', timestamp '2027-03-01 11:20' + $7 * interval '20 minutes', 1, 'PRIMEIRA_CONSULTA', $8, 'RECEPCAO', $9)`,
        [A[n], n, S1, U1, pac[n - 1], P1, n - 1, situacao, R1],
      );
    const atendimento = (e: string, paciente: string, agendamento: string | null, status: string, tipo = 'AMBULATORIAL', cancelado = false) =>
      db.query(
        `INSERT INTO encounters (id, unit_id, patient_id, kind, status, appointment_id, responsible_id, started_at, ended_at, created_by, cancelled_at, cancelled_by, cancel_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, '2027-03-01 13:00', $9, $8, $10, $11, $12)`,
        [e, U1, paciente, tipo, status, agendamento, P1, R1, status === 'ABERTO' ? null : '2027-03-01 13:20', ...(cancelado ? ['2027-03-01 13:05', R1, 'Aberto por engano'] : [null, null, null])],
      );
    const assinado = (e: string, tipo = 'SOAP') =>
      db.query(`INSERT INTO clinical_notes (id, encounter_id, author_id, role, cbo, kind, status, signed_at, updated_at) VALUES ($1, $2, $3, 'MEDICO', '225125', $4, 'ASSINADO', '2027-03-01 13:30', now())`, [
        id(),
        e,
        P1,
        tipo,
      ]);
    // 1: encerrado com registro assinado (realizado). 2: aberto. 3: encerrado só com o atestado (não realizado).
    await atendimento(E[1]!, pac[0]!, A[1]!, 'ENCERRADO');
    await assinado(E[1]!);
    await atendimento(E[2]!, pac[1]!, A[2]!, 'ABERTO');
    await atendimento(E[3]!, pac[2]!, A[3]!, 'ENCERRADO');
    await assinado(E[3]!, 'ATESTADO');
    // 8: cancelado antes da 0038 (a conversão marcou o cancelamento e manteve o vínculo com o agendamento).
    await atendimento(E[8]!, pac[7]!, A[8]!, 'CANCELADO', 'AMBULATORIAL', true);
    // 9: importado do sistema anterior, com o realizado de lá (o banco não recalcula o do importado).
    await db.query(
      `INSERT INTO encounters (id, unit_id, patient_id, kind, status, appointment_id, responsible_id, started_at, ended_at, realized_at, created_by, legacy_source, legacy_code)
       VALUES ($1, $2, $3, 'AMBULATORIAL', 'ENCERRADO', $4, $5, '2027-03-01 14:00', '2027-03-01 14:20', '2027-03-01 14:20', $6, 'TESTE', 'AT-9')`,
      [E[9], U1, pac[8], A[9], P1, R1],
    );
    // Sem agendamento: 10 odontológico realizado; 11 urgência que evadiu; 12 cancelado; 13 encerrado sem registro assinado.
    await atendimento(E[10]!, pac[9]!, null, 'ENCERRADO', 'ODONTOLOGICO');
    await assinado(E[10]!);
    await atendimento(E[11]!, pac[10]!, null, 'EVADIU', 'URGENCIA');
    await atendimento(E[12]!, pac[11]!, null, 'CANCELADO', 'AMBULATORIAL', true);
    await atendimento(E[13]!, pac[12]!, null, 'ENCERRADO', 'DOMICILIAR');
    codigo = Object.fromEntries((await db.query(`SELECT id, code FROM encounters`)).rows.map((r) => [Object.entries(E).find(([, v]) => v === r.id)![0], String(r.code)]));

    antes = await retrato();
    agendamentosAntes = await agendamentos();
    conferenciaAntes = await conferencia();
    agendaDiasAntes = (await db.query(`SELECT * FROM bi.rel_agenda_dias ORDER BY data`)).rows;
    atendimentosAntes = (await db.query(`SELECT count(*)::int AS n FROM bi.rel_atendimentos`)).rows[0].n;
    // A 0039 sozinha (o retrato de depois é o dela); as posteriores, quando houver, vêm em seguida, como na publicação.
    const m = loadMigrations('tenant').find((x) => x.name === MIGRACAO)!;
    await db.query('BEGIN');
    await db.query(`SELECT set_config('omni.fuso', $1, true)`, [FUSO]);
    await db.query(m.sql);
    await db.query('INSERT INTO _omni_migrations (name, checksum) VALUES ($1, $2)', [m.name, m.checksum]);
    await db.query('COMMIT');
    depois = await retrato();
    aplicadas = [MIGRACAO, ...(await applyMigrations(conexao, 'tenant', { fuso: FUSO }))];
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
  });

  it('aplica só a 0039 e não muda tabela, coluna, índice, restrição nem linha', () => {
    expect(aplicadas).toEqual(DA_0039_EM_DIANTE);
    expect(aplicadas[0]).toBe(MIGRACAO);
    expect(depois.retrato).toEqual(antes.retrato);
    expect(depois.estrutura).toEqual(antes.estrutura);
  });

  it('só as quatro views dos AG mudam, com as colunas de antes na mesma ordem e as novas no fim', () => {
    const porNome = (vs: View[]) => Object.fromEntries(vs.map((v) => [v.nome, v]));
    const a = porNome(antes.views);
    const d = porNome(depois.views);
    expect(Object.keys(d)).toEqual(Object.keys(a));
    expect(Object.keys(d).filter((n) => d[n]!.definicao !== a[n]!.definicao)).toEqual(MUDAM);
    const novas = Object.fromEntries(MUDAM.map((n) => [n, d[n]!.colunas.slice(a[n]!.colunas.length)]));
    for (const n of MUDAM) expect(d[n]!.colunas.slice(0, a[n]!.colunas.length), n).toEqual(a[n]!.colunas);
    expect(novas).toEqual({
      rel_agenda_dias: ['dia_de_agenda boolean'],
      rel_agendamentos: ['atendimento_numero integer', 'atendimento_codigo text', 'resultado_atendimento text'],
      rel_atendimentos: ['codigo_numero integer', 'codigo text', 'realizado boolean'],
      rel_conferencia: ['atendimento_numero integer', 'atendimento_codigo text', 'resultado_atendimento text', 'dia_agenda date', 'sem_horario boolean'],
    });
  });

  it('agendamentos: executado é o realizado; "não compareceu" é o agendado sem atendimento realizado; o cancelado não liga', async () => {
    // Antes (0037): executado era o atendimento encerrado; a segunda leitura, a falta ou o agendado sem atendimento ligado.
    expect(agendamentosAntes.map((r) => `${r.codigo} ${r.situacao} ${r.executado}/${r.nao_compareceu}/${r.nao_compareceu_sem_atendimento}`)).toEqual([
      '1 ATENDIDO true/false/false',
      '2 ATENDIDO false/false/false',
      '3 ATENDIDO true/false/false',
      '4 FALTOU false/true/true',
      '5 AGENDADO false/false/true',
      '6 CANCELADO false/false/false',
      '7 REMARCADO false/false/false',
      '8 ATENDIDO false/false/false',
      '9 ATENDIDO true/false/false',
    ]);
    expect((await agendamentos()).map((r) => `${r.codigo} ${r.situacao} ${r.executado}/${r.nao_compareceu}/${r.nao_compareceu_sem_atendimento}`)).toEqual([
      '1 ATENDIDO true/false/false',
      // O aberto e o encerrado só com o atestado não foram realizados: não executados, e "não compareceram".
      '2 ATENDIDO false/false/true',
      '3 ATENDIDO false/false/true',
      '4 FALTOU false/true/true',
      '5 AGENDADO false/false/true',
      '6 CANCELADO false/false/false',
      '7 REMARCADO false/false/false',
      // O atendimento cancelado não conta: o agendamento fica sem atendimento realizado.
      '8 ATENDIDO false/false/true',
      // O importado traz o realizado do sistema anterior.
      '9 ATENDIDO true/false/false',
    ]);
    const r = await db.query(`SELECT codigo, atendimento_numero, atendimento_codigo, resultado_atendimento FROM bi.rel_agendamentos ORDER BY codigo_numero`);
    expect(r.rows.map((x) => [x.codigo, x.atendimento_codigo, x.resultado_atendimento])).toEqual([
      ['1', codigo[1], 'ATENDIDO'],
      ['2', codigo[2], 'NAO_ATENDIDO'],
      ['3', codigo[3], 'NAO_ATENDIDO'],
      ['4', null, null],
      ['5', null, null],
      ['6', null, null],
      ['7', null, null],
      ['8', null, null],
      ['9', codigo[9], 'ATENDIDO'],
    ]);
    expect(r.rows.every((x) => (x.atendimento_numero === null ? x.atendimento_codigo === null : String(x.atendimento_numero) === x.atendimento_codigo))).toBe(true);
  });

  it('atendimentos: sem o cancelado, com o código e o realizado', async () => {
    expect(atendimentosAntes).toBe(9);
    const r = await db.query(`SELECT codigo, codigo_numero, situacao, realizado FROM bi.rel_atendimentos ORDER BY codigo_numero`);
    const esperado = [1, 2, 3, 9, 10, 11, 13].map((n) => codigo[n]!).sort((x, y) => Number(x) - Number(y));
    expect(r.rows.map((x) => x.codigo)).toEqual(esperado);
    const realizado = Object.fromEntries(r.rows.map((x) => [x.codigo, x.realizado]));
    expect([1, 2, 3, 9, 10, 11, 13].map((n) => realizado[codigo[n]!])).toEqual([true, false, false, true, true, false, false]);
    expect(r.rows.map((x) => x.situacao)).not.toContain('CANCELADO');
  });

  it('conferência: o dia de agenda (com vaga oferecida), o executado pelo realizado e o cancelado fora', async () => {
    const linha = (r: Record<string, unknown>) => `${r.registro} ${r.agendamento_codigo ?? '-'} ${r.atendimento_tipo ?? '-'} ${r.executado}/${r.nao_compareceu_sem_atendimento}`;
    expect(conferenciaAntes.map(linha)).toEqual([
      'AGENDAMENTO 1 AMBULATORIAL true/false',
      'AGENDAMENTO 2 AMBULATORIAL false/false',
      'AGENDAMENTO 3 AMBULATORIAL true/false',
      'AGENDAMENTO 4 - false/true',
      'AGENDAMENTO 5 - false/true',
      'AGENDAMENTO 6 - false/false',
      'AGENDAMENTO 7 - false/false',
      // O agendamento 8 ligava o atendimento cancelado (o tipo dele aparecia na linha).
      'AGENDAMENTO 8 AMBULATORIAL false/false',
      'AGENDAMENTO 9 AMBULATORIAL true/false',
      'SEM_AGENDAMENTO - DOMICILIAR true/false',
      'SEM_AGENDAMENTO - ODONTOLOGICO true/false',
      'SEM_AGENDAMENTO - URGENCIA false/false',
    ]);
    expect((await conferencia()).map(linha)).toEqual([
      'AGENDAMENTO 1 AMBULATORIAL true/false',
      'AGENDAMENTO 2 AMBULATORIAL false/true',
      'AGENDAMENTO 3 AMBULATORIAL false/true',
      'AGENDAMENTO 4 - false/true',
      'AGENDAMENTO 5 - false/true',
      'AGENDAMENTO 6 - false/false',
      'AGENDAMENTO 7 - false/false',
      'AGENDAMENTO 8 - false/true',
      'AGENDAMENTO 9 AMBULATORIAL true/false',
      // Os dias 1 e 3 da agenda (o dia 2 fechou: nenhuma vaga oferecida).
      'DIA_AGENDA - - null/null',
      'DIA_AGENDA - - null/null',
      // O domiciliar encerrado sem registro assinado não foi realizado (antes, o encerrado contava como executado).
      'SEM_AGENDAMENTO - DOMICILIAR false/false',
      'SEM_AGENDAMENTO - ODONTOLOGICO true/false',
      'SEM_AGENDAMENTO - URGENCIA false/false',
    ]);
    const dias = await db.query(
      `SELECT id, inicio, to_char(dia_agenda, 'YYYY-MM-DD') AS dia, sem_horario, unidade_id, profissional_id, profissional_nome, cbo, agenda_id, agenda_numero, agenda_codigo, paciente_id, agendamento_numero, atendimento_id, atendimento_codigo, resultado_atendimento, encaixe
       FROM bi.rel_conferencia WHERE registro = 'DIA_AGENDA' ORDER BY dia_agenda`,
    );
    expect(dias.rows).toEqual(
      [
        [DIA1, '2027-03-01'],
        [DIA3, '2027-03-03'],
      ].map(([dia, data]) => ({
        id: dia,
        inicio: null,
        dia: data,
        sem_horario: true,
        unidade_id: U1,
        profissional_id: P1,
        profissional_nome: 'Carla Teste Médica',
        cbo: '225125',
        agenda_id: S1,
        agenda_numero: 501,
        agenda_codigo: '501',
        paciente_id: null,
        agendamento_numero: null,
        atendimento_id: null,
        atendimento_codigo: null,
        resultado_atendimento: null,
        encaixe: null,
      })),
    );
    // As outras linhas têm o instante (inicio) e sem_horario falso; o dia de agenda, só a data.
    const marcador = await db.query(
      `SELECT registro, bool_and(sem_horario) AS sem, bool_and(inicio IS NULL) AS sem_inicio, bool_and(dia_agenda IS NULL) AS sem_dia FROM bi.rel_conferencia GROUP BY registro ORDER BY registro`,
    );
    expect(marcador.rows).toEqual([
      { registro: 'AGENDAMENTO', sem: false, sem_inicio: false, sem_dia: true },
      { registro: 'DIA_AGENDA', sem: true, sem_inicio: true, sem_dia: false },
      { registro: 'SEM_AGENDAMENTO', sem: false, sem_inicio: false, sem_dia: true },
    ]);
    const resultado = await db.query(`SELECT atendimento_tipo, atendimento_codigo, resultado_atendimento FROM bi.rel_conferencia WHERE registro = 'SEM_AGENDAMENTO' ORDER BY atendimento_tipo`);
    expect(resultado.rows).toEqual([
      { atendimento_tipo: 'DOMICILIAR', atendimento_codigo: codigo[13], resultado_atendimento: 'NAO_ATENDIDO' },
      { atendimento_tipo: 'ODONTOLOGICO', atendimento_codigo: codigo[10], resultado_atendimento: 'ATENDIDO' },
      { atendimento_tipo: 'URGENCIA', atendimento_codigo: codigo[11], resultado_atendimento: 'NAO_ATENDIDO' },
    ]);
  });

  it('dias de agenda: as colunas de antes iguais; dia de agenda é o dia com turno na grade (o fechado também) ou com agendado que ocupa vaga', async () => {
    const r = await db.query(`SELECT * FROM bi.rel_agenda_dias ORDER BY data`);
    expect(r.rows.map(({ dia_de_agenda: _dia, ...antes }) => antes)).toEqual(agendaDiasAntes);
    // O feriado tem turno na grade (vagas 12, cotas 0): continua no AG04, com o restante; o sábado, sem turno, fica fora.
    expect(r.rows.map((x) => [x.id, x.vagas, x.cotas, x.utilizadas, x.dia_de_agenda])).toEqual([
      [DIA1, 12, 12, 7, true],
      [DIA2, 12, 0, 0, true],
      [DIA3, 12, 12, 0, true],
      [DIA4, 0, 0, 0, false],
    ]);
    // A grade mudou depois da marcação (o dia 1 sem turno): os agendados que ocupam vaga mantêm o dia no AG04 (restante
    // negativo). Numa transação desfeita, para não mudar os outros testes.
    await db.query('BEGIN');
    try {
      await db.query(`UPDATE schedule_days SET capacity = 0, offered = 0 WHERE id = $1`, [DIA1]);
      expect((await db.query(`SELECT cotas, utilizadas, restante, dia_de_agenda FROM bi.rel_agenda_dias WHERE id = $1`, [DIA1])).rows).toEqual([{ cotas: 0, utilizadas: 7, restante: -7, dia_de_agenda: true }]);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('o papel do BI lê as quatro views (com as colunas novas) e continua sem ler as tabelas', async () => {
    const destino = new URL(TEST_PG);
    destino.pathname = `/${BANCO}`;
    const c = new Client({ connectionString: destino.toString() });
    await c.connect();
    const tentar = (sql: string) =>
      c.query(sql).then(
        (x) => ({ ok: true as const, n: x.rowCount }),
        (e: { code: string }) => ({ ok: false as const, code: e.code }),
      );
    try {
      await c.query('SET ROLE omni_bi');
      expect(await tentar(`SELECT atendimento_codigo, resultado_atendimento, nao_compareceu_sem_atendimento FROM bi.rel_agendamentos`)).toEqual({ ok: true, n: 9 });
      expect(await tentar(`SELECT codigo, realizado FROM bi.rel_atendimentos`)).toEqual({ ok: true, n: 7 });
      expect(await tentar(`SELECT dia_agenda, sem_horario, resultado_atendimento FROM bi.rel_conferencia`)).toEqual({ ok: true, n: 14 });
      expect(await tentar(`SELECT dia_de_agenda, utilizadas FROM bi.rel_agenda_dias`)).toEqual({ ok: true, n: 4 });
      expect(await tentar(`SELECT * FROM schedule_days`)).toEqual({ ok: false, code: '42501' });
      expect(await tentar(`SELECT * FROM encounters`)).toEqual({ ok: false, code: '42501' });
    } finally {
      await c.end();
    }
  });
});

describe.runIf(enabled)('Migração 0039 do zero: todas as migrações num banco vazio', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO_ZERO}`;

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO_ZERO} OWNER omni_app`);
  });
  afterAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
  });

  it('aplica da 0001 à última, com a 0039 depois da 0038 e as quatro views prontas (vazias)', async () => {
    const todas = loadMigrations('tenant').map((m) => m.name);
    expect(await applyMigrations(conexao, 'tenant', { fuso: FUSO })).toEqual(todas);
    expect(todas.indexOf(MIGRACAO)).toBe(todas.indexOf('0038_atendimento') + 1);
    for (const v of MUDAM) expect((await comoSuperusuario(`SELECT count(*)::int AS n FROM bi.${v}`, BANCO_ZERO)).rows[0].n, v).toBe(0);
    // De novo: nada a aplicar.
    expect(await applyMigrations(conexao, 'tenant', { fuso: FUSO })).toEqual([]);
  });
});
