import { createHash, randomUUID } from 'node:crypto';
import { applyMigrations, loadMigrations, TenantClient } from '@omnisaude/database';
import { completeCpf } from '@omnisaude/shared';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, TEST_PG } from './harness';

/**
 * A migração 0042 (Fase 1, entrega 7: as pendências da equipe) aplicada como na instituição que já está na 0041 com
 * dados: cria só as duas tabelas novas, o histórico do atendimento (encounter_events, PENDENCIAS-152) e o logotipo da
 * instituição (institution_logo, PENDENCIAS-116), com as chaves, as restrições e o índice delas; nenhuma tabela,
 * coluna, índice, restrição, view, função, gatilho, grant ou linha que já existe muda, e o papel do BI não lê as
 * tabelas novas. Sem lock_timeout, ela espera a transação que grava em encounters (a trava da chave estrangeira), e as
 * gravações novas em encounters esperam atrás dela. O cliente Prisma gerado do schema.prisma (EncounterEvent,
 * InstitutionLogo e a relação events do Encounter) grava e lê as duas. E do zero, num banco vazio, com todas as
 * migrações.
 */
const enabled = await pgAvailable();

const MIGRACAO = '0042_pendencias_da_equipe';
const FUSO = 'America/Araguaina';
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BANCO = `omni_test_mig0042${SUFIXO}`;
const BANCO_ZERO = `omni_test_mig0042zero${SUFIXO}`;
const DA_0042_EM_DIANTE = loadMigrations('tenant')
  .filter((x) => x.name >= MIGRACAO)
  .map((x) => x.name);
const NOVAS = `('encounter_events', 'institution_logo')`;
const A_0042 = loadMigrations('tenant').find((x) => x.name === MIGRACAO)!;

const id = () => randomUUID();
const sha256 = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const MOTIVO = 'A preceptora foi chamada para a sala de urgência';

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

type Trava = { tipo: string; tabela: string | null; modo: string; concedida: boolean };

/** As travas da sessão (pid) quando ela passa a esperar uma: o observador lê pg_locks a cada 10 ms, por até 10 s. */
async function travasAoEsperar(observador: Client, pid: number): Promise<Trava[]> {
  const limite = Date.now() + 10_000;
  while (Date.now() < limite) {
    const { rows } = await observador.query<Trava>(`SELECT locktype AS tipo, relation::regclass::text AS tabela, mode AS modo, granted AS concedida FROM pg_locks WHERE pid = $1 ORDER BY locktype, mode`, [pid]);
    if (rows.some((t) => !t.concedida)) return rows;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`A sessão ${pid} não passou a esperar uma trava em 10 s`);
}

/** Retrato das tabelas que a 0042 toca (encounters, pela chave estrangeira) ou que estão perto: nenhuma linha muda. */
const RETRATO = `SELECT
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM units t) AS unidades,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM users t) AS usuarios,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM patients t) AS pessoas,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM encounters t) AS atendimentos,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.seq)) FROM audit_entries t) AS trilha`;

/**
 * As tabelas, as colunas, os índices, as restrições, as views do BI, as funções, os gatilhos e os grants, fora as duas
 * tabelas novas (o filtro pelo nome vale antes e depois da 0042, sem o regclass de uma tabela que ainda não existe).
 */
const ESTRUTURA = `SELECT
  (SELECT md5(string_agg(table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, ''), '|' ORDER BY table_name, ordinal_position))
     FROM information_schema.columns WHERE table_schema = 'public' AND table_name NOT IN ${NOVAS}) AS colunas,
  (SELECT md5(string_agg(indexname || ' ' || indexdef, '|' ORDER BY indexname)) FROM pg_indexes WHERE schemaname IN ('public', 'bi') AND tablename NOT IN ${NOVAS}) AS indices,
  (SELECT md5(string_agg(conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid), '|' ORDER BY conrelid::regclass::text, conname))
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conrelid::regclass::text NOT IN ${NOVAS}) AS restricoes,
  (SELECT md5(string_agg(c.relname || ' ' || pg_get_viewdef(c.oid), '|' ORDER BY c.relname)) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'bi' AND c.relkind = 'v') AS views,
  (SELECT md5(string_agg(p.oid::regprocedure::text || ' ' || pg_get_functiondef(p.oid), '|' ORDER BY p.oid::regprocedure::text))
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f') AS funcoes,
  (SELECT md5(string_agg(pg_get_triggerdef(g.oid), '|' ORDER BY g.tgrelid::regclass::text, g.tgname)) FROM pg_trigger g WHERE NOT g.tgisinternal) AS gatilhos,
  (SELECT md5(string_agg(grantee || ' ' || table_schema || '.' || table_name || ' ' || privilege_type, '|' ORDER BY grantee, table_schema, table_name, privilege_type))
     FROM information_schema.role_table_grants WHERE grantee = 'omni_bi') AS grants,
  (SELECT string_agg(c.relname, ',' ORDER BY c.relname) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname <> '_omni_migrations') AS tabelas`;

/** As colunas de uma tabela, na ordem: o nome, o tipo, o NOT NULL e o default. */
const colunas = (
  tabela: string,
) => `SELECT a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END || coalesce(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '') AS coluna
  FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attrelid = 'public.${tabela}'::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`;
const restricoes = (tabela: string) => `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'public.${tabela}'::regclass ORDER BY conname`;
const indices = (tabela: string) => `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = '${tabela}' ORDER BY indexname`;

describe.runIf(enabled)('Migração 0042: o histórico do atendimento e o logotipo sobre a instituição que já está na 0041 com dados', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO}`;
  let db: Client;
  const U1 = id();
  const ACADEMICA = id();
  const PRECEPTORA = id();
  const CARDIOLOGISTA = id();
  const PESSOA = id();
  const ATENDIMENTO = id();
  let antes: { retrato: Record<string, string>; estrutura: Record<string, string> };
  let depois: { retrato: Record<string, string>; estrutura: Record<string, string> };
  let espera: { travasDaMigracao: Trava[]; travasDaChegada: Trava[]; aindaEsperava: Trava[]; lidos: number; aplicacao: string; chegada: string };
  let aplicadas: string[];

  /** O código do erro do banco (e a restrição), ou ok. */
  const tentar = (sql: string, params: unknown[] = []) =>
    db.query(sql, params).then(
      () => ({ ok: true as const }),
      (e: { code: string; constraint?: string }) => ({ ok: false as const, code: e.code, restricao: e.constraint }),
    );

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO} OWNER omni_app`);
    db = new Client({ connectionString: conexao });
    await db.connect();
    await db.query(`CREATE TABLE IF NOT EXISTS _omni_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    // Até a 0041, como o executor aplica (cada uma na sua transação, com o fuso da instituição).
    const aplicar = async (m: { name: string; sql: string; checksum: string }) => {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('omni.fuso', $1, true)`, [FUSO]);
      await db.query(m.sql);
      await db.query('INSERT INTO _omni_migrations (name, checksum) VALUES ($1, $2)', [m.name, m.checksum]);
      await db.query('COMMIT');
    };
    for (const m of loadMigrations('tenant').filter((x) => x.name < MIGRACAO)) await aplicar(m);

    // Dados sintéticos no modelo da 0041: a unidade, a acadêmica, dois preceptores, a pessoa, o atendimento e a trilha.
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code) VALUES ($1, '9000052', 'UBS Centro', 'UBS', '1709500')`, [U1]);
    for (const [uid, base, nome] of [
      [ACADEMICA, '478705002', 'Ana Estudante Sintética'],
      [PRECEPTORA, '478705003', 'Clara Inventada Sintética'],
      [CARDIOLOGISTA, '478705004', 'Paulo Fictício Sintético'],
    ] as const)
      await db.query(`INSERT INTO users (id, cpf, name, password_hash) VALUES ($1, $2, $3, 'x')`, [uid, completeCpf(base), nome]);
    await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at) VALUES ($1, 'Pessoa Sintética', 'PESSOA SINTETICA', '1980-01-01', 'F', now())`, [PESSOA]);
    await db.query(`INSERT INTO encounters (id, unit_id, patient_id, kind, status, responsible_id, academic_id, created_by, started_at) VALUES ($1, $2, $3, 'AMBULATORIAL', 'EM_ATENDIMENTO', $4, $5, $5, now())`, [
      ATENDIMENTO,
      U1,
      PESSOA,
      PRECEPTORA,
      ACADEMICA,
    ]);
    await db.query(`INSERT INTO audit_entries (user_id, unit_id, role, action, entity_type, entity_id, payload_hash, prev_hash, hash) VALUES ($1, $2, 'ACADEMICO', 'atendimento.preceptor', 'Encounter', $3, $4, $5, $6)`, [
      ACADEMICA,
      U1,
      ATENDIMENTO,
      sha256('a'),
      '0'.repeat(64),
      sha256('b'),
    ]);

    antes = { retrato: (await db.query(RETRATO)).rows[0], estrutura: (await db.query(ESTRUTURA)).rows[0] };
    // A 0042 sozinha (o retrato de depois é o dela), com o SQL do arquivo, enquanto um lote da importação de
    // atendimentos grava em encounters: sem lock_timeout, ela espera o lote, e a gravação nova em encounters (a
    // chegada, que não conflita com o lote) espera atrás dela, na fila da trava. Desfeito o lote, a 0042 entra, e
    // depois a chegada, que também é desfeita (as linhas ficam como estavam). As posteriores vêm em seguida, como na
    // publicação.
    const pidDaMigracao = (await db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
    const lote = new Client({ connectionString: conexao });
    const chegada = new Client({ connectionString: conexao });
    const observador = new Client({ connectionString: conexao });
    for (const c of [lote, chegada, observador]) await c.connect();
    try {
      await lote.query('BEGIN');
      await lote.query(`INSERT INTO encounters (id, unit_id, patient_id, kind, status, created_by) VALUES ($1, $2, $3, 'AMBULATORIAL', 'ABERTO', $4)`, [id(), U1, PESSOA, ACADEMICA]);
      const aplicacao = aplicar(A_0042).then(
        () => 'aplicou',
        async (e: Error) => {
          await db.query('ROLLBACK').catch(() => {});
          return `falhou: ${e.message}`;
        },
      );
      const travasDaMigracao = await travasAoEsperar(observador, pidDaMigracao);
      const pidDaChegada = (await chegada.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
      await chegada.query('BEGIN');
      const gravacao = chegada.query(`UPDATE encounters SET status = status WHERE id = $1`, [ATENDIMENTO]).then(
        () => 'gravou',
        (e: { code?: string }) => `falhou: ${e.code}`,
      );
      const travasDaChegada = await travasAoEsperar(observador, pidDaChegada);
      const aindaEsperava = await travasAoEsperar(observador, pidDaMigracao);
      // A leitura não entra na fila: só o atendimento que já existia (o do lote não foi gravado).
      const lidos = (await observador.query<{ n: number }>('SELECT count(*)::int AS n FROM encounters')).rows[0]!.n;
      await lote.query('ROLLBACK');
      espera = { travasDaMigracao, travasDaChegada, aindaEsperava, lidos, aplicacao: await aplicacao, chegada: await gravacao };
    } finally {
      for (const c of [lote, chegada]) await c.query('ROLLBACK').catch(() => {});
      for (const c of [lote, chegada, observador]) await c.end();
    }
    depois = { retrato: (await db.query(RETRATO)).rows[0], estrutura: (await db.query(ESTRUTURA)).rows[0] };
    aplicadas = [MIGRACAO, ...(await applyMigrations(conexao, 'tenant', { fuso: FUSO }))];
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
  });

  it('aplica a 0042 e não muda tabela, coluna, índice, restrição, view, função, gatilho, grant nem linha que já existia', () => {
    expect(aplicadas).toEqual(DA_0042_EM_DIANTE);
    expect(depois.retrato).toEqual(antes.retrato);
    // As tabelas de antes, mais as duas novas (nenhuma outra).
    const tabelasAntes = antes.estrutura.tabelas!.split(',');
    expect(depois.estrutura.tabelas!.split(',')).toEqual([...tabelasAntes, 'encounter_events', 'institution_logo'].sort());
    expect({ ...depois.estrutura, tabelas: '' }).toEqual({ ...antes.estrutura, tabelas: '' });
    expect(Object.values(antes.retrato).every((x) => typeof x === 'string')).toBe(true);
  });

  it('sem lock_timeout: espera a transação que grava em encounters, e a gravação nova em encounters espera atrás dela', () => {
    expect(A_0042.sql).not.toMatch(/^\s*SET\s+(LOCAL\s+)?lock_timeout/im);
    // A 0042 esperava a trava da chave estrangeira (SHARE ROW EXCLUSIVE em encounters), que o lote (ROW EXCLUSIVE)
    // segurava.
    const esperando = [{ tipo: 'relation', tabela: 'encounters', modo: 'ShareRowExclusiveLock', concedida: false }];
    expect(espera.travasDaMigracao.filter((t) => !t.concedida)).toEqual(esperando);
    // A chegada (ROW EXCLUSIVE, que não conflita com a do lote) esperava atrás da 0042, na fila da trava, e a 0042
    // seguia esperando o lote.
    expect(espera.travasDaChegada.filter((t) => !t.concedida)).toEqual([{ tipo: 'relation', tabela: 'encounters', modo: 'RowExclusiveLock', concedida: false }]);
    expect(espera.aindaEsperava.filter((t) => !t.concedida)).toEqual(esperando);
    // A leitura de encounters seguiu durante a espera. Desfeito o lote, a 0042 entrou, e a chegada gravou.
    expect(espera).toMatchObject({ lidos: 1, aplicacao: 'aplicou', chegada: 'gravou' });
  });

  it('cria encounter_events com as colunas, a chave, a chave estrangeira em cascata, os dois CHECKs e o índice do Prisma', async () => {
    expect((await db.query(colunas('encounter_events'))).rows.map((r) => r.coluna)).toEqual([
      'id uuid NOT NULL',
      'encounter_id uuid NOT NULL',
      'kind character varying(20) NOT NULL',
      'at timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP',
      'user_id uuid',
      'role character varying(30)',
      'unit_id uuid',
      'reason text',
      "data jsonb NOT NULL DEFAULT '{}'::jsonb",
    ]);
    expect((await db.query(restricoes('encounter_events'))).rows).toEqual([
      { conname: 'encounter_events_encounter_id_fkey', def: 'FOREIGN KEY (encounter_id) REFERENCES encounters(id) ON UPDATE CASCADE ON DELETE CASCADE' },
      {
        conname: 'encounter_events_motivo',
        def: "CHECK ((((kind)::text <> 'PRECEPTOR_TROCADO'::text) OR ((user_id IS NOT NULL) AND (NULLIF(btrim(reason), ''::text) IS NOT NULL))))",
      },
      { conname: 'encounter_events_pkey', def: 'PRIMARY KEY (id)' },
      { conname: 'encounter_events_tipo', def: "CHECK (((kind)::text = 'PRECEPTOR_TROCADO'::text))" },
    ]);
    // encounter_events_encounter_id_at_idx é o nome que o Prisma dá a @@index([encounterId, at]).
    expect((await db.query(indices('encounter_events'))).rows).toEqual([
      { indexname: 'encounter_events_encounter_id_at_idx', indexdef: 'CREATE INDEX encounter_events_encounter_id_at_idx ON public.encounter_events USING btree (encounter_id, at)' },
      { indexname: 'encounter_events_pkey', indexdef: 'CREATE UNIQUE INDEX encounter_events_pkey ON public.encounter_events USING btree (id)' },
    ]);
    expect((await db.query(`SELECT count(*)::int AS n FROM encounter_events`)).rows[0].n).toBe(0);
  });

  it('encounter_events: a troca com usuário e motivo entra com os defaults; tipo fora da lista, sem motivo ou sem usuário, não', async () => {
    const dados = JSON.stringify({ academicoId: ACADEMICA, anteriorId: PRECEPTORA, preceptorId: CARDIOLOGISTA });
    const evento = id();
    await db.query(`INSERT INTO encounter_events (id, encounter_id, kind, user_id, role, unit_id, reason, data) VALUES ($1, $2, 'PRECEPTOR_TROCADO', $3, 'ACADEMICO', $4, $5, $6)`, [
      evento,
      ATENDIMENTO,
      ACADEMICA,
      U1,
      MOTIVO,
      dados,
    ]);
    const gravado = (await db.query(`SELECT kind, at IS NOT NULL AS com_instante, reason, data FROM encounter_events WHERE id = $1`, [evento])).rows[0];
    expect(gravado).toEqual({ kind: 'PRECEPTOR_TROCADO', com_instante: true, reason: MOTIVO, data: { academicoId: ACADEMICA, anteriorId: PRECEPTORA, preceptorId: CARDIOLOGISTA } });

    const inserir = (kind: string, usuario: string | null, motivo: string | null) =>
      tentar(`INSERT INTO encounter_events (id, encounter_id, kind, user_id, reason) VALUES ($1, $2, $3, $4, $5)`, [id(), ATENDIMENTO, kind, usuario, motivo]);
    expect(await inserir('CANCELADO', ACADEMICA, MOTIVO)).toEqual({ ok: false, code: '23514', restricao: 'encounter_events_tipo' });
    expect(await inserir('PRECEPTOR_TROCADO', ACADEMICA, null)).toEqual({ ok: false, code: '23514', restricao: 'encounter_events_motivo' });
    expect(await inserir('PRECEPTOR_TROCADO', ACADEMICA, '   ')).toEqual({ ok: false, code: '23514', restricao: 'encounter_events_motivo' });
    expect(await inserir('PRECEPTOR_TROCADO', null, MOTIVO)).toEqual({ ok: false, code: '23514', restricao: 'encounter_events_motivo' });
    // Sem o atendimento, a chave estrangeira recusa; o data vazio é o default.
    expect(await tentar(`INSERT INTO encounter_events (id, encounter_id, kind, user_id, reason) VALUES ($1, $2, 'PRECEPTOR_TROCADO', $3, $4)`, [id(), id(), ACADEMICA, MOTIVO])).toEqual({
      ok: false,
      code: '23503',
      restricao: 'encounter_events_encounter_id_fkey',
    });
    const semDados = id();
    await db.query(`INSERT INTO encounter_events (id, encounter_id, kind, user_id, reason) VALUES ($1, $2, 'PRECEPTOR_TROCADO', $3, $4)`, [semDados, ATENDIMENTO, ACADEMICA, MOTIVO]);
    expect((await db.query(`SELECT data FROM encounter_events WHERE id = $1`, [semDados])).rows[0].data).toEqual({});
    expect((await db.query(`SELECT count(*)::int AS n FROM encounter_events WHERE encounter_id = $1`, [ATENDIMENTO])).rows[0].n).toBe(2);
    await db.query(`DELETE FROM encounter_events WHERE encounter_id = $1`, [ATENDIMENTO]);
  });

  it('encounter_events: apagar o atendimento apaga o histórico dele (ON DELETE CASCADE)', async () => {
    const outro = id();
    await db.query(`INSERT INTO encounters (id, unit_id, patient_id, kind, status, created_by) VALUES ($1, $2, $3, 'AMBULATORIAL', 'ABERTO', $4)`, [outro, U1, PESSOA, ACADEMICA]);
    await db.query(`INSERT INTO encounter_events (id, encounter_id, kind, user_id, reason) VALUES ($1, $2, 'PRECEPTOR_TROCADO', $3, $4)`, [id(), outro, ACADEMICA, MOTIVO]);
    await db.query(`DELETE FROM encounters WHERE id = $1`, [outro]);
    expect((await db.query(`SELECT count(*)::int AS n FROM encounter_events WHERE encounter_id = $1`, [outro])).rows[0].n).toBe(0);
  });

  it('cria institution_logo com uma linha só, os CHECKs de tipo, tamanho e pixels, e updated_by anulável', async () => {
    expect((await db.query(colunas('institution_logo'))).rows.map((r) => r.coluna)).toEqual([
      'id smallint NOT NULL DEFAULT 1',
      'mime_type character varying(20) NOT NULL',
      'content bytea NOT NULL',
      'width integer NOT NULL',
      'height integer NOT NULL',
      'sha256 character(64) NOT NULL',
      'updated_by uuid',
      'updated_at timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP',
    ]);
    expect((await db.query(restricoes('institution_logo'))).rows).toEqual([
      { conname: 'institution_logo_content_check', def: 'CHECK (((octet_length(content) >= 1) AND (octet_length(content) <= 307200)))' },
      { conname: 'institution_logo_height_check', def: 'CHECK ((height > 0))' },
      { conname: 'institution_logo_id_check', def: 'CHECK ((id = 1))' },
      {
        conname: 'institution_logo_mime_type_check',
        def: "CHECK (((mime_type)::text = ANY ((ARRAY['image/png'::character varying, 'image/jpeg'::character varying])::text[])))",
      },
      { conname: 'institution_logo_pkey', def: 'PRIMARY KEY (id)' },
      { conname: 'institution_logo_width_check', def: 'CHECK ((width > 0))' },
    ]);
    expect((await db.query(indices('institution_logo'))).rows).toEqual([{ indexname: 'institution_logo_pkey', indexdef: 'CREATE UNIQUE INDEX institution_logo_pkey ON public.institution_logo USING btree (id)' }]);
    expect((await db.query(`SELECT count(*)::int AS n FROM institution_logo`)).rows[0].n).toBe(0);

    const inserir = (campos: { id?: number; tipo?: string; bytes?: number; largura?: number; altura?: number }) => {
      const conteudo = Buffer.alloc(campos.bytes ?? 64, 1);
      return tentar(`INSERT INTO institution_logo (id, mime_type, content, width, height, sha256) VALUES (COALESCE($1::smallint, 1), $2, $3, $4, $5, $6) ON CONFLICT (id) DO UPDATE SET mime_type = EXCLUDED.mime_type`, [
        campos.id ?? null,
        campos.tipo ?? 'image/png',
        conteudo,
        campos.largura ?? 120,
        campos.altura ?? 40,
        sha256(conteudo),
      ]);
    };
    expect(await inserir({ id: 2 })).toEqual({ ok: false, code: '23514', restricao: 'institution_logo_id_check' });
    expect(await inserir({ tipo: 'image/gif' })).toEqual({ ok: false, code: '23514', restricao: 'institution_logo_mime_type_check' });
    expect(await inserir({ bytes: 0 })).toEqual({ ok: false, code: '23514', restricao: 'institution_logo_content_check' });
    expect(await inserir({ bytes: 307_201 })).toEqual({ ok: false, code: '23514', restricao: 'institution_logo_content_check' });
    expect(await inserir({ largura: 0 })).toEqual({ ok: false, code: '23514', restricao: 'institution_logo_width_check' });
    expect(await inserir({ altura: 0 })).toEqual({ ok: false, code: '23514', restricao: 'institution_logo_height_check' });
    // No limite (307.200 bytes), sem quem enviou (a plataforma), com o id e o instante pelos defaults.
    expect(await inserir({ bytes: 307_200, tipo: 'image/jpeg' })).toEqual({ ok: true });
    expect((await db.query(`SELECT id, mime_type, octet_length(content) AS bytes, updated_by, updated_at IS NOT NULL AS com_instante FROM institution_logo`)).rows).toEqual([
      { id: 1, mime_type: 'image/jpeg', bytes: 307_200, updated_by: null, com_instante: true },
    ]);
    // Uma linha só: a segunda gravação sem o upsert esbarra na chave.
    expect(await tentar(`INSERT INTO institution_logo (mime_type, content, width, height, sha256) VALUES ('image/png', '\\x01', 1, 1, $1)`, [sha256('x')])).toEqual({
      ok: false,
      code: '23505',
      restricao: 'institution_logo_pkey',
    });
    await db.query(`DELETE FROM institution_logo`);
  });

  it('o cliente Prisma gerado grava e lê as duas tabelas (EncounterEvent com a relação events, InstitutionLogo)', async () => {
    const prisma = new TenantClient({ adapter: new PrismaPg({ connectionString: conexao }) });
    try {
      const primeiro = await prisma.encounterEvent.create({
        data: {
          encounterId: ATENDIMENTO,
          kind: 'PRECEPTOR_TROCADO',
          userId: ACADEMICA,
          role: 'ACADEMICO',
          unitId: U1,
          reason: MOTIVO,
          data: { academicoId: ACADEMICA, anteriorId: PRECEPTORA, preceptorId: CARDIOLOGISTA },
        },
      });
      // O id é o uuid v7 do Prisma, e o instante vem preenchido.
      expect(primeiro.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(primeiro.at).toBeInstanceOf(Date);
      const segundo = await prisma.encounterEvent.create({
        data: { encounterId: ATENDIMENTO, kind: 'PRECEPTOR_TROCADO', userId: PRECEPTORA, role: 'MEDICO', unitId: U1, reason: 'Fim do turno da preceptora' },
      });
      expect(segundo.data).toEqual({});
      const atendimento = await prisma.encounter.findUniqueOrThrow({ where: { id: ATENDIMENTO }, include: { events: { orderBy: [{ at: 'asc' }, { id: 'asc' }] } } });
      expect(atendimento.events.map((e) => [e.id, e.reason])).toEqual([
        [primeiro.id, MOTIVO],
        [segundo.id, 'Fim do turno da preceptora'],
      ]);
      // As colunas certas no banco (os @map do schema.prisma).
      expect((await db.query(`SELECT encounter_id, user_id, role, unit_id FROM encounter_events WHERE id = $1`, [primeiro.id])).rows[0]).toEqual({
        encounter_id: ATENDIMENTO,
        user_id: ACADEMICA,
        role: 'ACADEMICO',
        unit_id: U1,
      });

      const conteudo = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
      const logo = { mimeType: 'image/png', content: conteudo, width: 120, height: 40, sha256: sha256(conteudo) };
      const salvo = await prisma.institutionLogo.upsert({ where: { id: 1 }, create: { ...logo, updatedBy: ACADEMICA }, update: { ...logo, updatedBy: ACADEMICA } });
      expect(salvo).toMatchObject({ id: 1, mimeType: 'image/png', width: 120, height: 40, updatedBy: ACADEMICA });
      // De novo, pela plataforma (sem usuário): a mesma linha.
      await prisma.institutionLogo.upsert({ where: { id: 1 }, create: { ...logo, height: 60 }, update: { height: 60, updatedBy: null } });
      const lido = await prisma.institutionLogo.findUniqueOrThrow({ where: { id: 1 } });
      expect({ ...lido, content: Array.from(lido.content) }).toMatchObject({ height: 60, updatedBy: null, content: Array.from(conteudo), sha256: sha256(conteudo) });
      expect((await db.query(`SELECT count(*)::int AS n, encode(content, 'hex') AS hex FROM institution_logo GROUP BY content`)).rows).toEqual([{ n: 1, hex: Buffer.from(conteudo).toString('hex') }]);
      await prisma.institutionLogo.deleteMany({});
      await prisma.encounterEvent.deleteMany({ where: { encounterId: ATENDIMENTO } });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('o papel do BI não lê as tabelas novas (só as views de leitura)', async () => {
    const destino = new URL(TEST_PG);
    destino.pathname = `/${BANCO}`;
    const c = new Client({ connectionString: destino.toString() });
    await c.connect();
    const ler = (sql: string) =>
      c.query(sql).then(
        (x) => ({ ok: true as const, n: x.rowCount }),
        (e: { code: string }) => ({ ok: false as const, code: e.code }),
      );
    try {
      await c.query('SET ROLE omni_bi');
      expect(await ler(`SELECT * FROM encounter_events`)).toEqual({ ok: false, code: '42501' });
      expect(await ler(`SELECT * FROM institution_logo`)).toEqual({ ok: false, code: '42501' });
      expect(await ler(`SELECT count(*) FROM bi.rel_atendimentos`)).toEqual({ ok: true, n: 1 });
    } finally {
      await c.end();
    }
  });
});

describe.runIf(enabled)('Migração 0042 do zero: todas as migrações num banco vazio', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO_ZERO}`;

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO_ZERO} OWNER omni_app`);
  });
  afterAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
  });

  it('aplica da 0001 à última, com a 0042 depois da 0041 e as duas tabelas vazias', async () => {
    const todas = loadMigrations('tenant').map((m) => m.name);
    expect(await applyMigrations(conexao, 'tenant', { fuso: FUSO })).toEqual(todas);
    expect(todas.indexOf(MIGRACAO)).toBe(todas.indexOf('0041_relatorios_ia') + 1);
    expect((await comoSuperusuario(`SELECT (SELECT count(*) FROM encounter_events)::int AS eventos, (SELECT count(*) FROM institution_logo)::int AS logos`, BANCO_ZERO)).rows[0]).toEqual({
      eventos: 0,
      logos: 0,
    });
    // De novo: nada a aplicar.
    expect(await applyMigrations(conexao, 'tenant', { fuso: FUSO })).toEqual([]);
  });
});
