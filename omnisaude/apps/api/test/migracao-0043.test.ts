import { randomUUID } from 'node:crypto';
import { applyMigrations, loadMigrations, type Migration } from '@omnisaude/database';
import { completeCpf, personNameKey } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, TEST_PG } from './harness';

/**
 * A migração 0043 (Fase 1, entrega 7: PENDENCIAS-66, a chave do nome) aplicada como na instituição que já está na 0042
 * com pessoas: omni_chave_nome passa a dar o mesmo que personNameKey (@omnisaude/shared) em toda letra latina (as 663
 * de U+00C0 a U+024F, U+1E00 a U+1EFF e U+FB00 a U+FB06), e o recálculo regrava só as pessoas cuja chave do nome social
 * ou da mãe muda. Nenhuma tabela, coluna, índice, restrição, view, gatilho, grant ou outra função muda; o gatilho da
 * 0032 e as views do BI passam a usar a regra nova. Com uma transação aberta gravando em patients, a 0043 desiste pela
 * espera da trava (lock_timeout, encurtado só aqui) sem mudar nada, e o banco continua na 0042 até a tentativa
 * seguinte; uma leitura aberta não a segura. Com a linha de uma pessoa cuja chave muda travada (FOR SHARE, como a
 * agenda), a 0043 espera a linha já com a trava de patients, e essa espera tem o mesmo limite; com a unificação dessa
 * pessoa (FOR UPDATE e depois UPDATE em patients), as duas se travam (impasse), e o banco desfaz a 0043, sem mudar
 * nada. Num banco SQL_ASCII, ela para na guarda com a mensagem, sem mudar nada. A aplicação do zero, com todas as
 * migrações, está em migracao-0042.test.ts.
 */
const enabled = await pgAvailable();

const MIGRACAO = '0043_chave_do_nome';
const FUSO = 'America/Araguaina';
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BANCO = `omni_test_mig0043${SUFIXO}`;
const BANCO_ASCII = `omni_test_mig0043ascii${SUFIXO}`;
const DA_0043_EM_DIANTE = loadMigrations('tenant')
  .filter((x) => x.name >= MIGRACAO)
  .map((x) => x.name);
const A_0043 = loadMigrations('tenant').find((x) => x.name === MIGRACAO)!;
const TRAVA = "SET LOCAL lock_timeout = '30s';";
const TRAVA_CURTA = "SET LOCAL lock_timeout = '300ms';";

const id = () => randomUUID();
const faixa = (de: number, ate: number) => Array.from({ length: ate - de + 1 }, (_, i) => String.fromCodePoint(de + i));
/** As letras latinas com acento e as especiais: Latin-1, Latin Extended A, B e Additional, e as ligaduras (U+FB00). */
const LETRAS = [...faixa(0x00c0, 0x024f), ...faixa(0x1e00, 0x1eff), ...faixa(0xfb00, 0xfb06)];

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

/** Aplica como o executor (packages/database/src/migrate.ts): numa transação, com o fuso, desfeita se falhar. */
async function aplicarComoOExecutor(c: Client, m: Migration) {
  await c.query('BEGIN');
  try {
    await c.query(`SELECT set_config('omni.fuso', $1, true)`, [FUSO]);
    await c.query(m.sql);
    await c.query('INSERT INTO _omni_migrations (name, checksum) VALUES ($1, $2)', [m.name, m.checksum]);
    await c.query('COMMIT');
  } catch (err) {
    await c.query('ROLLBACK');
    throw Object.assign(new Error(`Falha ao aplicar tenant/${m.name}: ${(err as Error).message}`), { code: (err as { code?: string }).code });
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

/** omni_chave_nome no banco, na ordem dos textos. */
const chavesNoBanco = async (c: Client, textos: (string | null)[]) =>
  (await c.query<{ chave: string | null }>(`SELECT omni_chave_nome(x) AS chave FROM unnest($1::text[]) WITH ORDINALITY AS t(x, i) ORDER BY i`, [textos])).rows.map((r) => r.chave);

/** As letras em que omni_chave_nome('X' + letra + 'Y') difere de personNameKey (vazio vira nulo, como na função). */
async function letrasDiferentes(c: Client) {
  const textos = LETRAS.map((l) => `X${l}Y`);
  const banco = await chavesNoBanco(c, textos);
  return LETRAS.flatMap((l, i) => (banco[i] === (personNameKey(textos[i]!) || null) ? [] : [`${l} banco=${banco[i]} js=${personNameKey(textos[i]!)}`]));
}

/** A função: a linguagem, a volatilidade, o paralelismo, a assinatura, o dono, o acesso e o md5 da definição. */
const FUNCAO = `SELECT p.oid::int AS oid, l.lanname AS linguagem, p.provolatile AS volatil, p.proparallel AS paralelo, pg_get_function_arguments(p.oid) AS argumentos,
    pg_get_function_result(p.oid) AS resultado, pg_get_userbyid(p.proowner) AS dono, p.proacl::text AS acesso, md5(pg_get_functiondef(p.oid)) AS definicao
  FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.proname = 'omni_chave_nome'`;

/**
 * As tabelas, as colunas, os índices, as restrições, as views do BI, as outras funções, os gatilhos e os grants (a 0043
 * só troca omni_chave_nome).
 */
const ESTRUTURA = `SELECT
  (SELECT md5(string_agg(table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, ''), '|' ORDER BY table_name, ordinal_position))
     FROM information_schema.columns WHERE table_schema = 'public') AS colunas,
  (SELECT md5(string_agg(indexname || ' ' || indexdef, '|' ORDER BY indexname)) FROM pg_indexes WHERE schemaname IN ('public', 'bi')) AS indices,
  (SELECT md5(string_agg(conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid), '|' ORDER BY conrelid::regclass::text, conname))
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace) AS restricoes,
  (SELECT md5(string_agg(c.relname || ' ' || pg_get_viewdef(c.oid), '|' ORDER BY c.relname)) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'bi' AND c.relkind = 'v') AS views,
  (SELECT md5(string_agg(p.oid::regprocedure::text || ' ' || pg_get_functiondef(p.oid), '|' ORDER BY p.oid::regprocedure::text))
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname <> 'omni_chave_nome') AS outras_funcoes,
  (SELECT md5(string_agg(pg_get_triggerdef(g.oid), '|' ORDER BY g.tgrelid::regclass::text, g.tgname)) FROM pg_trigger g WHERE NOT g.tgisinternal) AS gatilhos,
  (SELECT md5(string_agg(grantee || ' ' || table_schema || '.' || table_name || ' ' || privilege_type, '|' ORDER BY grantee, table_schema, table_name, privilege_type))
     FROM information_schema.role_table_grants WHERE grantee = 'omni_bi') AS grants,
  (SELECT string_agg(c.relname, ',' ORDER BY c.relname) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r') AS tabelas`;

/** As linhas de patients sem as duas chaves (nada mais pode mudar), as outras tabelas e a última migração aplicada. */
const RETRATO = `SELECT
  (SELECT md5(string_agg((to_jsonb(p) - 'social_name_key' - 'mother_name_key')::text, '|' ORDER BY p.id)) FROM patients p) AS pessoas_sem_chaves,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM patients t) AS pessoas,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM units t) AS unidades,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM users t) AS usuarios,
  (SELECT max(name) FROM _omni_migrations) AS ultima`;

/** As chaves e o xmin de cada pessoa (o xmin muda só na linha regravada). */
const CHAVES = `SELECT id, social_name_key AS social, mother_name_key AS mae, xmin::text AS xmin FROM patients ORDER BY id`;

type Retrato = { retrato: Record<string, string>; estrutura: Record<string, string>; funcao: Record<string, unknown>[]; chaves: { id: string; social: string | null; mae: string | null; xmin: string }[] };

describe.runIf(enabled)('Migração 0043: a chave do nome social e da mãe pela regra de personNameKey, sobre a instituição na 0042 com pessoas', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO}`;
  let db: Client;
  const U1 = id();
  // As pessoas sintéticas: as três primeiras têm letras que a função da 0032 não tratava.
  const MAE_POLONESA = id();
  const SOCIAL_SERVIO = id();
  const MAE_ALEMA = id();
  const SO_PORTUGUES = id();
  const SEM_DECOMPOSICAO = id();
  const SEM_NOMES = id();
  const CIDADE_POLONESA = id();
  let antes: Retrato & { letrasDiferentes: string[]; pessoasNoBi: Record<string, unknown>[] };
  let travada: { erro: { message: string; code?: string } | null; ms: number; depois: Retrato };
  let naLinha: { erro: { message: string; code?: string } | null; ms: number; depois: Retrato };
  let impasse: { ordem: string[]; erro: { message: string; code?: string } | null; travas: Trava[]; travasDaUnificacao: Trava[]; unificacao: string; depois: Retrato };
  let depois: Retrato;
  let aplicadas: string[];

  const retratar = async (): Promise<Retrato> => ({
    retrato: (await db.query(RETRATO)).rows[0],
    estrutura: (await db.query(ESTRUTURA)).rows[0],
    funcao: (await db.query(FUNCAO)).rows,
    chaves: (await db.query(CHAVES)).rows,
  });

  /**
   * bi.rel_pessoas lida pelo papel do BI: as chaves guardadas (nome social e mãe) e as calculadas na hora (município e
   * bairro).
   */
  const pessoasNoBi = async () => {
    const destino = new URL(TEST_PG);
    destino.pathname = `/${BANCO}`;
    const c = new Client({ connectionString: destino.toString() });
    await c.connect();
    try {
      await c.query('SET ROLE omni_bi');
      return (await c.query(`SELECT id, nome_social_chave, nome_mae_chave, municipio_chave, bairro_chave FROM bi.rel_pessoas WHERE id = ANY($1::uuid[]) ORDER BY nome_civil`, [[MAE_POLONESA, CIDADE_POLONESA]])).rows;
    } finally {
      await c.end();
    }
  };

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO} OWNER omni_app`);
    db = new Client({ connectionString: conexao });
    await db.connect();
    await db.query(`CREATE TABLE IF NOT EXISTS _omni_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const m of loadMigrations('tenant').filter((x) => x.name < MIGRACAO)) await aplicarComoOExecutor(db, m);

    // ── Pessoas sintéticas no modelo da 0042 (o gatilho da 0032 calcula as chaves com a função de lá) ──
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code) VALUES ($1, '9000053', 'UBS Centro', 'UBS', '1709500')`, [U1]);
    await db.query(`INSERT INTO users (id, cpf, name, password_hash) VALUES ($1, $2, 'Recepção Sintética', 'x')`, [id(), completeCpf('478705005')]);
    const pessoa = (pid: string, nome: string, campos: { social?: string; mae?: string; cidade?: string; bairro?: string } = {}) =>
      db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at, social_name, mother_name, city, district) VALUES ($1, $2, $3, '1980-01-01', 'F', '2026-12-01T10:00:00Z', $4, $5, $6, $7)`, [
        pid,
        nome,
        personNameKey(nome),
        campos.social ?? null,
        campos.mae ?? null,
        campos.cidade ?? null,
        campos.bairro ?? null,
      ]);
    await pessoa(MAE_POLONESA, 'Agnieszka Teste Sintética', { mae: 'Agnieszka Wiśniewska' });
    await pessoa(SOCIAL_SERVIO, 'Milena Teste Sintética', { social: 'Dušan Ćorić' });
    await pessoa(MAE_ALEMA, 'Anna Teste Sintética', { mae: 'Anna Weiß' });
    await pessoa(SO_PORTUGUES, 'Josefa Teste Sintética', { social: 'Zé Muñoz', mae: 'Maria José da Conceição' });
    await pessoa(SEM_DECOMPOSICAO, 'Lucas Teste Sintético', { social: 'Łukasz Michał' });
    await pessoa(SEM_NOMES, 'Sem Nomes Teste Sintético');
    await pessoa(CIDADE_POLONESA, 'Zofia Teste Sintética', { cidade: 'Kraśnik', bairro: 'Śródmieście' });

    antes = { ...(await retratar()), letrasDiferentes: await letrasDiferentes(db), pessoasNoBi: await pessoasNoBi() };
    const falha = (e: Error & { code?: string }) => ({ message: e.message, code: e.code });

    // 1ª tentativa: uma transação aberta grava em patients (ROW EXCLUSIVE, que a trava da 0043 espera). O SQL é o da
    // 0043 com a espera encurtada de 30 s para 300 ms, só aqui.
    const bloqueio = new Client({ connectionString: conexao });
    await bloqueio.connect();
    try {
      await bloqueio.query('BEGIN');
      await bloqueio.query(`UPDATE patients SET phone = phone WHERE id = $1`, [SO_PORTUGUES]);
      const inicio = Date.now();
      const erro = await aplicarComoOExecutor(db, { ...A_0043, sql: A_0043.sql.replace(TRAVA, TRAVA_CURTA) }).then(() => null, falha);
      travada = { erro, ms: Date.now() - inicio, depois: await retratar() };
    } finally {
      await bloqueio.query('ROLLBACK');
      await bloqueio.end();
    }

    // 2ª tentativa: a linha de uma pessoa cuja chave muda travada com FOR SHARE (a agenda, um lote da importação do
    // legado), que a trava da 0043 não barra: a 0043 pega a trava de patients e espera a linha (a 3ª tentativa mostra
    // as travas dessa espera). A espera da linha tem o mesmo limite, aqui de novo encurtado para 300 ms.
    const agenda = new Client({ connectionString: conexao });
    await agenda.connect();
    try {
      await agenda.query('BEGIN');
      await agenda.query(`SELECT id FROM patients WHERE id = $1 FOR SHARE`, [MAE_POLONESA]);
      const inicio = Date.now();
      const erro = await aplicarComoOExecutor(db, { ...A_0043, sql: A_0043.sql.replace(TRAVA, TRAVA_CURTA) }).then(() => null, falha);
      naLinha = { erro, ms: Date.now() - inicio, depois: await retratar() };
    } finally {
      await agenda.query('ROLLBACK');
      await agenda.end();
    }

    // 3ª tentativa, com o SQL do arquivo: a unificação (FOR UPDATE das duas pessoas e depois UPDATE em patients, como
    // em patients.service.ts) de uma pessoa cuja chave muda (a mãe alemã, com o duplicado só em português). Para não
    // depender de corrida, a 0043 espera antes, já com a trava de patients, uma linha que vem antes na ordem da tabela
    // (a mãe polonesa, travada com FOR SHARE por outra transação); nesse tempo, a unificação grava o duplicado e passa
    // a esperar a trava da 0043. Solta a linha anterior, a 0043 chega à linha da unificação e fecha o impasse, que ela
    // mesma acha depois de 1 s (o deadlock_timeout padrão): o banco a desfaz. A sessão da unificação é do superusuário
    // só para alongar o deadlock_timeout dela (60 s), que assim não acha o impasse antes.
    const pidDaMigracao = (await db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
    const superusuario = new URL(TEST_PG);
    superusuario.pathname = `/${BANCO}`;
    const unificacao = new Client({ connectionString: superusuario.toString() });
    const anterior = new Client({ connectionString: conexao });
    const observador = new Client({ connectionString: conexao });
    for (const c of [unificacao, anterior, observador]) await c.connect();
    let resultado: Omit<typeof impasse, 'depois'>;
    try {
      const pidDaUnificacao = (await unificacao.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
      const ordem = (await db.query<{ id: string }>('SELECT id FROM patients ORDER BY ctid')).rows.map((r) => r.id);
      await anterior.query('BEGIN');
      await anterior.query(`SELECT id FROM patients WHERE id = $1 FOR SHARE`, [MAE_POLONESA]);
      await unificacao.query('BEGIN');
      await unificacao.query(`SET LOCAL deadlock_timeout = '60s'`);
      await unificacao.query(`SELECT id FROM patients WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [[MAE_ALEMA, SO_PORTUGUES]]);
      const tentativa = aplicarComoOExecutor(db, A_0043).then(() => null, falha);
      const travas = await travasAoEsperar(observador, pidDaMigracao);
      const gravacao = unificacao.query(`UPDATE patients SET phone = phone WHERE id = $1`, [SO_PORTUGUES]).then(
        () => 'gravou',
        (e: { code?: string }) => `falhou: ${e.code}`,
      );
      const travasDaUnificacao = await travasAoEsperar(observador, pidDaUnificacao);
      await anterior.query('ROLLBACK');
      const erro = await tentativa;
      resultado = { ordem, erro, travas, travasDaUnificacao, unificacao: await gravacao };
    } finally {
      for (const c of [unificacao, anterior]) await c.query('ROLLBACK').catch(() => {});
      for (const c of [unificacao, anterior, observador]) await c.end();
    }
    impasse = { ...resultado, depois: await retratar() };

    // A tentativa seguinte (a próxima partida), sem quem grave, com uma leitura aberta em patients: a 0043 sozinha (o
    // retrato de depois é o dela), com o SQL do arquivo; as posteriores, quando houver, vêm em seguida.
    const leitura = new Client({ connectionString: conexao });
    await leitura.connect();
    try {
      await leitura.query('BEGIN');
      await leitura.query('SELECT count(*) FROM patients');
      await aplicarComoOExecutor(db, A_0043);
    } finally {
      await leitura.query('COMMIT');
      await leitura.end();
    }
    depois = await retratar();
    aplicadas = [MIGRACAO, ...(await applyMigrations(conexao, 'tenant', { fuso: FUSO }))];
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
  });

  it('com uma transação aberta gravando em patients, desiste pela espera da trava sem mudar nada: o banco fica na 0042', () => {
    // O SQL publicado tem a espera de 30 s uma vez só, antes da trava (a troca acima pegou).
    expect(A_0043.sql.split(TRAVA)).toHaveLength(2);
    expect(A_0043.sql.indexOf(TRAVA)).toBeLessThan(A_0043.sql.indexOf('LOCK TABLE patients IN SHARE ROW EXCLUSIVE MODE;'));
    // 55P03 (lock_not_available): o cancelamento pela espera da trava, seja qual for o idioma das mensagens do banco.
    expect(travada.erro).toMatchObject({ code: '55P03' });
    expect(travada.erro!.message.startsWith(`Falha ao aplicar tenant/${MIGRACAO}: `)).toBe(true);
    // Esperou a trava (os 300 ms) e desistiu nela, sem esperar os 30 s.
    expect(travada.ms).toBeGreaterThanOrEqual(250);
    expect(travada.ms).toBeLessThan(10_000);
    expect(travada.depois).toEqual({ retrato: antes.retrato, estrutura: antes.estrutura, funcao: antes.funcao, chaves: antes.chaves });
    expect(antes.retrato.ultima).toBe('0042_pendencias_da_equipe');
    expect(antes.funcao).toMatchObject([{ linguagem: 'plpgsql' }]);
  });

  it('com a linha de uma pessoa cuja chave muda travada (FOR SHARE), a espera da linha também tem o limite: desiste sem mudar nada', () => {
    expect(naLinha.erro).toMatchObject({ code: '55P03' });
    expect(naLinha.erro!.message.startsWith(`Falha ao aplicar tenant/${MIGRACAO}: `)).toBe(true);
    expect(naLinha.ms).toBeGreaterThanOrEqual(250);
    expect(naLinha.ms).toBeLessThan(10_000);
    expect(naLinha.depois).toEqual({ retrato: antes.retrato, estrutura: antes.estrutura, funcao: antes.funcao, chaves: antes.chaves });
  });

  it('a unificação de uma pessoa cuja chave muda (FOR UPDATE e depois UPDATE em patients) se trava com a 0043: o banco desfaz a 0043, sem mudar nada', () => {
    // O UPDATE da 0043 percorre a tabela na ordem física: a linha anterior vem antes da linha da unificação.
    expect(impasse.ordem.indexOf(MAE_POLONESA)).toBeLessThan(impasse.ordem.indexOf(MAE_ALEMA));
    // A 0043 esperava a linha anterior já com a trava de patients, e a unificação (o FOR UPDATE, que a trava não barra,
    // já tinha passado) esperava essa trava para gravar o duplicado.
    expect(impasse.travas).toEqual(expect.arrayContaining([{ tipo: 'relation', tabela: 'patients', modo: 'ShareRowExclusiveLock', concedida: true }]));
    expect(impasse.travas.filter((t) => !t.concedida)).toEqual([{ tipo: 'transactionid', tabela: null, modo: 'ShareLock', concedida: false }]);
    expect(impasse.travasDaUnificacao.filter((t) => !t.concedida)).toEqual([{ tipo: 'relation', tabela: 'patients', modo: 'RowExclusiveLock', concedida: false }]);
    // 40P01 (deadlock_detected): ao chegar à linha da unificação, a 0043 fechou o impasse, e o banco a desfez; a
    // unificação, que esperava a trava dela, gravou em seguida.
    expect(impasse.erro).toMatchObject({ code: '40P01' });
    expect(impasse.erro!.message.startsWith(`Falha ao aplicar tenant/${MIGRACAO}: `)).toBe(true);
    expect(impasse.unificacao).toBe('gravou');
    expect(impasse.depois).toEqual({ retrato: antes.retrato, estrutura: antes.estrutura, funcao: antes.funcao, chaves: antes.chaves });
  });

  it('na tentativa seguinte (sem quem grave, com uma leitura aberta), aplica a 0043 e as posteriores', () => {
    expect(aplicadas).toEqual(DA_0043_EM_DIANTE);
    expect(depois.retrato.ultima).toBe(MIGRACAO);
  });

  it('troca só omni_chave_nome (o mesmo oid, a mesma assinatura, agora LANGUAGE sql IMMUTABLE PARALLEL SAFE)', () => {
    expect(depois.estrutura).toEqual(antes.estrutura);
    expect(antes.funcao).toHaveLength(1);
    expect(depois.funcao).toHaveLength(1);
    const [deAntes, deDepois] = [antes.funcao[0]!, depois.funcao[0]!];
    expect({ ...deDepois, definicao: '' }).toEqual({ ...deAntes, definicao: '', linguagem: 'sql' });
    expect(deDepois).toMatchObject({ argumentos: 'nome text', resultado: 'text', volatil: 'i', paralelo: 's' });
    expect(deDepois.definicao).not.toBe(deAntes.definicao);
  });

  it('recalcula só as chaves que mudam: as outras pessoas não são regravadas, e nenhuma outra coluna muda', () => {
    expect(depois.retrato.pessoas_sem_chaves).toBe(antes.retrato.pessoas_sem_chaves);
    expect({ unidades: depois.retrato.unidades, usuarios: depois.retrato.usuarios }).toEqual({ unidades: antes.retrato.unidades, usuarios: antes.retrato.usuarios });
    const porId = (r: Retrato) => Object.fromEntries(r.chaves.map((c) => [c.id, c]));
    const [a, d] = [porId(antes), porId(depois)];
    // Antes, com a função da 0032: as letras fora do português e do espanhol viravam espaço (ou sumiam).
    expect([a[MAE_POLONESA]!.mae, a[SOCIAL_SERVIO]!.social, a[MAE_ALEMA]!.mae]).toEqual(['AGNIESZKA WI NIEWSKA', 'DU AN ORI', 'ANNA WEI']);
    expect([d[MAE_POLONESA]!.mae, d[SOCIAL_SERVIO]!.social, d[MAE_ALEMA]!.mae]).toEqual(['AGNIESZKA WISNIEWSKA', 'DUSAN CORIC', 'ANNA WEISS']);
    // Regravadas (xmin novo): só as três.
    const regravadas = Object.keys(d).filter((pid) => d[pid]!.xmin !== a[pid]!.xmin);
    expect(regravadas.sort()).toEqual([MAE_POLONESA, SOCIAL_SERVIO, MAE_ALEMA].sort());
    // As outras, iguais: português e espanhol, ł (sem decomposição: sai, como no nome civil), sem nomes, só a cidade.
    for (const pid of [SO_PORTUGUES, SEM_DECOMPOSICAO, SEM_NOMES, CIDADE_POLONESA]) expect(d[pid]).toEqual(a[pid]);
    expect([d[SO_PORTUGUES]!.social, d[SO_PORTUGUES]!.mae, d[SEM_DECOMPOSICAO]!.social, d[SEM_NOMES]!.mae]).toEqual(['ZE MUNOZ', 'MARIA JOSE DA CONCEICAO', 'UKASZ MICHA', null]);
  });

  it('as 663 letras: omni_chave_nome igual a personNameKey (antes, a função da 0032 diferia em ś, š, ć, ğ, ß...)', async () => {
    expect(LETRAS).toHaveLength(663);
    expect(await letrasDiferentes(db)).toEqual([]);
    // O teste separa as duas regras: antes da 0043 as letras do português e do espanhol já batiam, e estas não.
    const antesDiferia = antes.letrasDiferentes.map((x) => x.split(' ')[0]);
    expect(antesDiferia).toEqual(expect.arrayContaining(['ś', 'Š', 'š', 'ć', 'Ć', 'ğ', 'ß', 'ﬁ', 'ǰ', 'ẚ']));
    for (const l of 'áàâãäåçéèêëíìîïóòôõöúùûüñýÿÁÀÂÃÄÅÇÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÑÝ') expect(antesDiferia).not.toContain(l);
    // Nomes inteiros, o texto já decomposto (NFD), os sinais soltos e o vazio.
    const nomes = ['Agnieszka Wiśniewska', 'Dušan Ćorić', 'Anna Weiß', 'Łukasz Michał', "Ana-Lúcia D'Ávila", '  maria   da   CONCEIÇÃO ', 'Conceic\u0327a\u0303o', 'ſtrauß ıra', '', '   ', null];
    expect(await chavesNoBanco(db, nomes)).toEqual(nomes.map((n) => (n === null ? null : personNameKey(n) || null)));
    expect(await chavesNoBanco(db, nomes.slice(0, 4))).toEqual(['AGNIESZKA WISNIEWSKA', 'DUSAN CORIC', 'ANNA WEISS', 'UKASZ MICHA']);
  });

  it('o gatilho da 0032 e as views do BI passam a usar a regra nova', async () => {
    // Gatilho: a pessoa nova e a mudança do nome social.
    const nova = id();
    await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at, mother_name) VALUES ($1, 'Pessoa Nova Sintética', 'PESSOA NOVA SINTETICA', '1990-01-01', 'F', now(), 'Šárka Nováková')`, [nova]);
    await db.query(`UPDATE patients SET social_name = 'Jiří Dvořák' WHERE id = $1`, [SEM_DECOMPOSICAO]);
    const gravadas = (await db.query(`SELECT id, social_name_key, mother_name_key FROM patients WHERE id = ANY($1::uuid[])`, [[nova, SEM_DECOMPOSICAO]])).rows;
    expect(gravadas).toEqual(
      expect.arrayContaining([
        { id: nova, social_name_key: null, mother_name_key: 'SARKA NOVAKOVA' },
        { id: SEM_DECOMPOSICAO, social_name_key: 'JIRI DVORAK', mother_name_key: null },
      ]),
    );
    // Views (lidas pelo papel do BI): as chaves guardadas e as calculadas na hora; a definição delas não mudou.
    expect(antes.pessoasNoBi).toEqual([
      { id: MAE_POLONESA, nome_social_chave: null, nome_mae_chave: 'AGNIESZKA WI NIEWSKA', municipio_chave: null, bairro_chave: null },
      { id: CIDADE_POLONESA, nome_social_chave: null, nome_mae_chave: null, municipio_chave: 'KRA NIK', bairro_chave: 'RODMIE CIE' },
    ]);
    expect(await pessoasNoBi()).toEqual([
      { id: MAE_POLONESA, nome_social_chave: null, nome_mae_chave: 'AGNIESZKA WISNIEWSKA', municipio_chave: null, bairro_chave: null },
      { id: CIDADE_POLONESA, nome_social_chave: null, nome_mae_chave: null, municipio_chave: 'KRASNIK', bairro_chave: 'SRODMIESCIE' },
    ]);
  });
});

describe.runIf(enabled)('Migração 0043 num banco SQL_ASCII: para na guarda de UTF8, com a mensagem, sem mudar nada', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO_ASCII}`;
  let db: Client;
  let antes: Record<string, unknown>;
  let depois: Record<string, unknown>;
  let erro: string | null;

  const retratar = async () => ({
    retrato: (await db.query(RETRATO)).rows[0],
    funcao: (await db.query(FUNCAO)).rows,
    chaves: (await db.query(`SELECT mother_name_key FROM patients`)).rows,
    codificacao: (await db.query(`SELECT current_setting('server_encoding') AS c`)).rows[0].c,
  });

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ASCII} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO_ASCII} OWNER omni_app ENCODING 'SQL_ASCII' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
    db = new Client({ connectionString: conexao });
    await db.connect();
    await db.query(`CREATE TABLE IF NOT EXISTS _omni_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const m of loadMigrations('tenant').filter((x) => x.name < MIGRACAO)) await aplicarComoOExecutor(db, m);
    await db.query(
      `INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at, mother_name) VALUES ($1, 'Agnieszka Teste Sintética', 'AGNIESZKA TESTE SINTETICA', '1980-01-01', 'F', now(), 'Agnieszka Wiśniewska')`,
      [id()],
    );
    antes = await retratar();
    erro = await applyMigrations(conexao, 'tenant', { fuso: FUSO }).then(
      () => null,
      (e: Error) => e.message,
    );
    depois = await retratar();
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ASCII} WITH (FORCE)`);
  });

  it('falha com a mensagem da guarda, e a função, as chaves e as migrações aplicadas ficam como estavam (na 0042)', () => {
    expect(erro).toBe(`Falha ao aplicar tenant/${MIGRACAO}: A migração 0043 exige o banco em UTF8 (está em SQL_ASCII): a chave do nome usa normalize()`);
    expect(depois).toEqual(antes);
    expect(antes).toMatchObject({ codificacao: 'SQL_ASCII', retrato: { ultima: '0042_pendencias_da_equipe' }, funcao: [{ linguagem: 'plpgsql' }], chaves: [{ mother_name_key: 'AGNIESZKA WI NIEWSKA' }] });
  });
});
