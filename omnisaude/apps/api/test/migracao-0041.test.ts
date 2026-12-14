import { createHash, randomUUID } from 'node:crypto';
import { applyMigrations, loadMigrations } from '@omnisaude/database';
import { completeCpf } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, TEST_PG } from './harness';

/**
 * A migração 0041 (Fase 1, entrega 6: a IA que monta a especificação do construtor) aplicada como na instituição que já
 * está na 0040 com dados: cria só a tabela dos pedidos à IA (report_ai_requests) e os dois índices dela; nenhuma tabela,
 * coluna, índice, restrição, view, grant ou linha que já existe muda, e o papel do BI não lê a tabela nova. E do zero,
 * num banco vazio, com todas as migrações.
 */
const enabled = await pgAvailable();

const MIGRACAO = '0041_relatorios_ia';
const FUSO = 'America/Araguaina';
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BANCO = `omni_test_mig0041${SUFIXO}`;
const BANCO_ZERO = `omni_test_mig0041zero${SUFIXO}`;
const DA_0041_EM_DIANTE = loadMigrations('tenant')
  .filter((x) => x.name >= MIGRACAO)
  .map((x) => x.name);
const TABELA = 'report_ai_requests';

const id = () => randomUUID();
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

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

/** Retrato das tabelas que o motor de relatórios e a trilha usam (a 0041 não muda nenhuma linha). */
const RETRATO = `SELECT
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM units t) AS unidades,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM users t) AS usuarios,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM patients t) AS pessoas,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM report_models t) AS modelos,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM report_runs t) AS execucoes,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.seq)) FROM audit_entries t) AS trilha`;

/** As tabelas, as colunas, os índices, as restrições, as views do BI e os grants, fora a tabela nova. */
const ESTRUTURA = `SELECT
  (SELECT md5(string_agg(table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, ''), '|' ORDER BY table_name, ordinal_position))
     FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> '${TABELA}') AS colunas,
  (SELECT md5(string_agg(indexname || ' ' || indexdef, '|' ORDER BY indexname)) FROM pg_indexes WHERE schemaname IN ('public', 'bi') AND tablename <> '${TABELA}') AS indices,
  (SELECT md5(string_agg(conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid), '|' ORDER BY conrelid::regclass::text, conname))
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conrelid <> 'public.${TABELA}'::regclass::oid) AS restricoes,
  (SELECT md5(string_agg(c.relname || ' ' || pg_get_viewdef(c.oid), '|' ORDER BY c.relname)) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'bi' AND c.relkind = 'v') AS views,
  (SELECT md5(string_agg(grantee || ' ' || table_schema || '.' || table_name || ' ' || privilege_type, '|' ORDER BY grantee, table_schema, table_name, privilege_type))
     FROM information_schema.role_table_grants WHERE grantee = 'omni_bi') AS grants`;

/** A mesma estrutura antes da 0041, quando a tabela nova ainda não existe (o regclass falharia). */
const ESTRUTURA_ANTES = ESTRUTURA.replace(`AND conrelid <> 'public.${TABELA}'::regclass::oid`, '');

/** As colunas da tabela nova, na ordem: o nome, o tipo, o NOT NULL e o default. */
const COLUNAS = `SELECT a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END || coalesce(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '') AS coluna
  FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attrelid = 'public.${TABELA}'::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`;

describe.runIf(enabled)('Migração 0041: os pedidos à IA dos relatórios sobre a instituição que já está na 0040 com dados', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO}`;
  let db: Client;
  const U1 = id();
  const GESTOR = id();
  let antes: { retrato: Record<string, string>; estrutura: Record<string, string> };
  let depois: { retrato: Record<string, string>; estrutura: Record<string, string> };
  let aplicadas: string[];

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO} OWNER omni_app`);
    db = new Client({ connectionString: conexao });
    await db.connect();
    await db.query(`CREATE TABLE IF NOT EXISTS _omni_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    // Até a 0040, como o executor aplica (cada uma na sua transação, com o fuso da instituição).
    const aplicar = async (m: { name: string; sql: string; checksum: string }) => {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('omni.fuso', $1, true)`, [FUSO]);
      await db.query(m.sql);
      await db.query('INSERT INTO _omni_migrations (name, checksum) VALUES ($1, $2)', [m.name, m.checksum]);
      await db.query('COMMIT');
    };
    for (const m of loadMigrations('tenant').filter((x) => x.name < MIGRACAO)) await aplicar(m);

    // ── Dados sintéticos no modelo da 0040: a unidade, o gestor, pessoas, um modelo salvo, uma execução e a trilha ──
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code) VALUES ($1, '9000051', 'UBS Centro', 'UBS', '1709500')`, [U1]);
    await db.query(`INSERT INTO users (id, cpf, name, password_hash) VALUES ($1, $2, 'Gestora Teste Relatórios', 'x')`, [GESTOR, completeCpf('478705001')]);
    for (const n of [1, 2])
      await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at) VALUES ($1, $2, $3, '1980-01-01', 'F', now())`, [id(), `Pessoa ${n} Sintética`, `PESSOA ${n} SINTETICA`]);
    const spec = { v: 1, fonte: 'agendamentos', modo: 'analitico', colunas: [{ campo: 'data' }] };
    await db.query(`INSERT INTO report_models (id, owner_id, name, name_key, source, spec) VALUES ($1, $2, 'Agendamentos do mês', 'agendamentos do mes', 'agendamentos', $3)`, [id(), GESTOR, JSON.stringify(spec)]);
    await db.query(
      `INSERT INTO report_runs (id, user_id, unit_id, role, action, origin, title, title_key, source, spec, spec_hash, scope, ok, ms, audit_payload)
       VALUES ($1, $2, $3, 'GESTOR', 'EXECUTAR', 'AVULSO', 'Agendamentos', 'agendamentos', 'agendamentos', $4, $5, 'REDE', true, 12, '{}')`,
      [id(), GESTOR, U1, JSON.stringify(spec), sha256(JSON.stringify(spec))],
    );
    await db.query(`INSERT INTO audit_entries (user_id, unit_id, role, action, entity_type, entity_id, payload_hash, prev_hash, hash) VALUES ($1, $2, 'GESTOR', 'relatorio.executar', 'ReportRun', $3, $4, $5, $6)`, [
      GESTOR,
      U1,
      id(),
      sha256('a'),
      '0'.repeat(64),
      sha256('b'),
    ]);

    antes = { retrato: (await db.query(RETRATO)).rows[0], estrutura: (await db.query(ESTRUTURA_ANTES)).rows[0] };
    // A 0041 sozinha (o retrato de depois é o dela); as posteriores, quando houver, vêm em seguida, como na publicação.
    await aplicar(loadMigrations('tenant').find((x) => x.name === MIGRACAO)!);
    depois = { retrato: (await db.query(RETRATO)).rows[0], estrutura: (await db.query(ESTRUTURA)).rows[0] };
    aplicadas = [MIGRACAO, ...(await applyMigrations(conexao, 'tenant', { fuso: FUSO }))];
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
  });

  it('aplica a 0041 e não muda tabela, coluna, índice, restrição, view, grant nem linha que já existia', () => {
    expect(aplicadas).toEqual(DA_0041_EM_DIANTE);
    expect(depois.retrato).toEqual(antes.retrato);
    expect(depois.estrutura).toEqual(antes.estrutura);
    expect(Object.values(antes.retrato).every((x) => typeof x === 'string')).toBe(true);
  });

  it('cria report_ai_requests com as colunas, a chave e os dois índices (sem chave estrangeira)', async () => {
    expect((await db.query(COLUNAS)).rows.map((r) => r.coluna)).toEqual([
      'id uuid NOT NULL',
      'user_id uuid NOT NULL',
      'unit_id uuid NOT NULL',
      'role character varying(40) NOT NULL',
      'request_text text NOT NULL',
      'request_hash character(64) NOT NULL',
      'masks jsonb NOT NULL',
      'status character varying(20) NOT NULL',
      'attempts integer NOT NULL DEFAULT 0',
      'model character varying(100)',
      'input_tokens integer',
      'output_tokens integer',
      'source character varying(30)',
      'spec jsonb',
      'spec_hash character(64)',
      'error character varying(40)',
      'error_detail character varying(500)',
      'ms integer',
      'audit_payload jsonb',
      'created_at timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP',
      'finished_at timestamp(3) without time zone',
    ]);
    expect((await db.query(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = $1 ORDER BY indexname`, [TABELA])).rows).toEqual([
      { indexname: 'report_ai_requests_created', indexdef: 'CREATE INDEX report_ai_requests_created ON public.report_ai_requests USING btree (created_at)' },
      { indexname: 'report_ai_requests_pkey', indexdef: 'CREATE UNIQUE INDEX report_ai_requests_pkey ON public.report_ai_requests USING btree (id)' },
      { indexname: 'report_ai_requests_user', indexdef: 'CREATE INDEX report_ai_requests_user ON public.report_ai_requests USING btree (user_id, created_at DESC)' },
    ]);
    expect((await db.query(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'public.${TABELA}'::regclass`)).rows).toEqual([
      { conname: 'report_ai_requests_pkey', def: 'PRIMARY KEY (id)' },
    ]);
    expect((await db.query(`SELECT count(*)::int AS n FROM ${TABELA}`)).rows[0].n).toBe(0);
  });

  it('a API grava a reserva (EM_ANDAMENTO) com os defaults e fecha o pedido', async () => {
    const pedido = id();
    await db.query(`INSERT INTO ${TABELA} (id, user_id, unit_id, role, request_text, request_hash, masks, status) VALUES ($1, $2, $3, 'GESTOR', $4, $5, $6, 'EM_ANDAMENTO')`, [
      pedido,
      GESTOR,
      U1,
      'agendamentos do paciente de CPF [CPF_1]',
      sha256('agendamentos do paciente de CPF [CPF_1]'),
      JSON.stringify({ cpf: 1, cns: 0, telefone: 0, email: 0 }),
    ]);
    const reservado = (await db.query(`SELECT attempts, created_at IS NOT NULL AS criado, finished_at FROM ${TABELA} WHERE id = $1`, [pedido])).rows[0];
    expect(reservado).toEqual({ attempts: 0, criado: true, finished_at: null });
    await db.query(
      `UPDATE ${TABELA} SET status = 'MONTADO', attempts = 1, model = 'claude-opus-5-5', input_tokens = 100, output_tokens = 50, source = 'agendamentos', spec = '{}', spec_hash = $2, ms = 900, audit_payload = '{}', finished_at = now() WHERE id = $1`,
      [pedido, sha256('{}')],
    );
    expect((await db.query(`SELECT status, attempts FROM ${TABELA} WHERE id = $1`, [pedido])).rows[0]).toEqual({ status: 'MONTADO', attempts: 1 });
    await db.query(`DELETE FROM ${TABELA} WHERE id = $1`, [pedido]);
  });

  it('o papel do BI não lê a tabela nova (só as views de leitura)', async () => {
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
      expect(await tentar(`SELECT * FROM ${TABELA}`)).toEqual({ ok: false, code: '42501' });
      expect(await tentar(`SELECT count(*) FROM bi.rel_agendamentos`)).toEqual({ ok: true, n: 1 });
    } finally {
      await c.end();
    }
  });
});

describe.runIf(enabled)('Migração 0041 do zero: todas as migrações num banco vazio', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO_ZERO}`;

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO_ZERO} OWNER omni_app`);
  });
  afterAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
  });

  it('aplica da 0001 à última, com a 0041 depois da 0040 e a tabela vazia', async () => {
    const todas = loadMigrations('tenant').map((m) => m.name);
    expect(await applyMigrations(conexao, 'tenant', { fuso: FUSO })).toEqual(todas);
    expect(todas.indexOf(MIGRACAO)).toBe(todas.indexOf('0040_construtor') + 1);
    expect((await comoSuperusuario(`SELECT count(*)::int AS n FROM ${TABELA}`, BANCO_ZERO)).rows[0].n).toBe(0);
    // De novo: nada a aplicar.
    expect(await applyMigrations(conexao, 'tenant', { fuso: FUSO })).toEqual([]);
  });
});
