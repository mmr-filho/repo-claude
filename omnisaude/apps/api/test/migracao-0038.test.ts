import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyMigrations, loadMigrations, migrationsDir } from '@omnisaude/database';
import { chaveDeBusca, completeCpf, ESPECIALIDADES } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, TEST_PG } from './harness';

/**
 * A migração 0038 (Fase 1, entrega 3: atendimento), pelo roteiro da conferência do desenho (docs/ATENDIMENTO.md, seção
 * 3.12). Aplicada como numa instituição que estava na 0036, com dados sintéticos e os casos de borda gravados antes (o
 * cancelado sem data, a evasão com registro assinado, o encerrado só com o atestado, a assinatura depois do encerramento
 * com um rascunho ao lado, o encerrado sem ended_at, dois inícios no mesmo instante, a produção com atendimento
 * inexistente e a de quantidade zero): nada se perde, o código sai pela ordem de início, o realizado e o cancelado da
 * conversão, os destinos e a chave de busca da SIGTAP. No mesmo banco, depois: os gatilhos do realizado, os CHECK, a
 * paridade de omni_chave_busca com chaveDeBusca e a concorrência com transações de verdade, em conexões separadas. E do
 * zero, com os nomes dos índices.
 */
const enabled = await pgAvailable();

const MIGRACAO = '0038_atendimento';
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BANCO = `omni_test_mig0038${SUFIXO}`;
const BANCO_ZERO = `omni_test_mig0038zero${SUFIXO}`;
/** A migração não depende do fuso: aplicada num fuso que não é o padrão, nada muda. */
const FUSO = 'America/Araguaina';
const MOTIVO_GENERICO = 'Cancelado antes da migração 0038 (sem motivo registrado)';
/** O CBO de nefrologia e o de dermatologia saem corrigidos (em ESPECIALIDADES estão 225135 e 225140). */
const CBO_CORRIGIDO: Record<string, string> = { NEFROLOGIA: '225109', DERMATOLOGIA: '225135' };

const id = () => randomUUID();
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

function conexaoDe(banco: string): string {
  const url = new URL(TEST_PG);
  return `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${banco}`;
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

async function conectar(banco: string): Promise<Client> {
  const c = new Client({ connectionString: conexaoDe(banco) });
  await c.connect();
  return c;
}

/** Tenta um comando dentro da transação aberta e o desfaz (ponto de salvamento); devolve a restrição violada (ou a mensagem do erro) ou null. */
async function tenta(c: Client, sql: string, params: unknown[] = []): Promise<string | null> {
  await c.query('SAVEPOINT tenta');
  try {
    await c.query(sql, params);
    return null;
  } catch (e) {
    const erro = e as { constraint?: string; message: string };
    return erro.constraint ?? erro.message;
  } finally {
    await c.query('ROLLBACK TO SAVEPOINT tenta');
  }
}

const CONTAGENS = `SELECT (SELECT count(*) FROM encounters)::int AS atendimentos, (SELECT count(*) FROM clinical_notes)::int AS notas,
  (SELECT count(*) FROM triages)::int AS triagens, (SELECT count(*) FROM prescriptions)::int AS prescricoes, (SELECT count(*) FROM exam_requests)::int AS exames,
  (SELECT count(*) FROM production_records)::int AS producao, (SELECT count(*) FROM regulation_requests)::int AS regulacao, (SELECT count(*) FROM appointments)::int AS agendamentos,
  (SELECT count(*) FROM appointment_events)::int AS eventos, (SELECT count(*) FROM user_assignments)::int AS lotacoes,
  (SELECT string_agg(status::text || '=' || n, ',' ORDER BY status) FROM (SELECT status, count(*) n FROM encounters GROUP BY status) s) AS situacoes`;
/** Impressão digital do conteúdo (nada reescrito): registros clínicos, triagens, prescrições, exames, agendamentos, atendimentos, produção (fora o vínculo), regulação e lotações. */
const DIGITAL = `SELECT
  (SELECT md5(string_agg(row(n.id, n.encounter_id, n.author_id, n.role, n.cbo, n.kind, n.status, n.data, n.codes, n.signed_at, n.signature, n.created_at, n.updated_at)::text, '|' ORDER BY n.id)) FROM clinical_notes n) AS notas,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM triages t) AS triagens,
  (SELECT md5(string_agg(p::text, '|' ORDER BY p.id)) FROM prescriptions p) AS prescricoes,
  (SELECT md5(string_agg(x::text, '|' ORDER BY x.id)) FROM exam_requests x) AS exames,
  (SELECT md5(string_agg(row(a.id, a.status, a.channel, a.cancel_channel, a.starts_at, a.date, a.seat, a.patient_id)::text, '|' ORDER BY a.id)) FROM appointments a) AS agendamentos,
  (SELECT md5(string_agg(row(e.id, e.patient_id, e.unit_id, e.status, e.kind, e.started_at, e.ended_at, e.outcome, e.appointment_id, e.responsible_id)::text, '|' ORDER BY e.id)) FROM encounters e) AS atendimentos,
  (SELECT md5(string_agg(row(p.id, p.unit_id, p.competencia, p.procedure_code, p.instrument, p.professional_id, p.cbo, p.patient_id, p.quantity, p.performed_at, p.status)::text, '|' ORDER BY p.id)) FROM production_records p) AS producao,
  (SELECT md5(string_agg(r::text, '|' ORDER BY r.id)) FROM regulation_requests r) AS regulacao,
  (SELECT md5(string_agg(row(u.id, u.user_id, u.unit_id, u.role, u.cbo, u.active)::text, '|' ORDER BY u.id)) FROM user_assignments u) AS lotacoes`;

const NOVO_ATENDIMENTO = `INSERT INTO encounters (id, unit_id, patient_id, kind, status, started_at, created_by) VALUES (gen_random_uuid(), $1, $2, 'AMBULATORIAL', 'EM_ATENDIMENTO', $4, $3) RETURNING id`;
const NOTA_ASSINADA = `INSERT INTO clinical_notes (id, encounter_id, author_id, role, cbo, kind, status, data, codes, updated_at, signed_at) VALUES (gen_random_uuid(), $1, $2, 'MEDICO', '225125', $3, 'ASSINADO', '{}', '{}', now(), $4) RETURNING id`;
const NOTA_RASCUNHO = `INSERT INTO clinical_notes (id, encounter_id, author_id, role, cbo, kind, status, data, codes, updated_at) VALUES (gen_random_uuid(), $1, $2, 'MEDICO', '225125', $3, 'RASCUNHO', '{}', '{}', now()) RETURNING id`;
/** Registro do acadêmico ($2) enviado ao preceptor em $3: o autor é o próprio acadêmico até a validação. */
const NOTA_DO_ACADEMICO = `INSERT INTO clinical_notes (id, encounter_id, author_id, academic_id, role, cbo, kind, status, data, codes, updated_at, submitted_at) VALUES (gen_random_uuid(), $1, $2, $2, 'ACADEMICO', '225125', 'EVOLUCAO', 'RASCUNHO', '{}', '{}', now(), $3) RETURNING id`;
/** A validação: o registro passa a ser do preceptor ($2), com academic_id guardando quem escreveu. */
const VALIDAR = `UPDATE clinical_notes SET status = 'ASSINADO', signed_at = $3, validated_by = $2, author_id = $2, role = 'MEDICO', cbo = '225125' WHERE id = $1 AND status = 'RASCUNHO' AND submitted_at IS NOT NULL`;
const ENCERRAR = `UPDATE encounters SET status = 'ENCERRADO', ended_at = $3, ended_by = $2 WHERE id = $1`;
const realizadoEm = async (c: Client, atendimento: string) => (await c.query(`SELECT to_char(realized_at, 'YYYY-MM-DD HH24:MI') AS em FROM encounters WHERE id = $1`, [atendimento])).rows[0].em as string | null;

/** Os nomes que o Prisma daria aos índices declarados no schema.prisma. */
function indicesDoSchema(schema: string): Set<string> {
  const nomes = new Set<string>();
  for (const bloco of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const corpo = bloco[2]!;
    const tabela = /@@map\("(\w+)"\)/.exec(corpo)?.[1];
    if (!tabela) continue;
    const colunas = new Map<string, string>();
    for (const linha of corpo.split('\n')) {
      const m = /^\s+(\w+)\s+\S+/.exec(linha);
      if (!m || m[1]!.startsWith('@@')) continue;
      colunas.set(m[1]!, /@map\("(\w+)"\)/.exec(linha)?.[1] ?? m[1]!);
      if (/\s@unique\b/.test(linha)) nomes.add(`${tabela}_${colunas.get(m[1]!)}_key`);
    }
    for (const m of corpo.matchAll(/@@(index|unique)\(\[([^\]]+)\]/g)) {
      const cols = m[2]!.split(',').map((x) => colunas.get(x.trim().replace(/\(.*$/, '')) ?? x.trim());
      nomes.add(`${tabela}_${cols.join('_')}_${m[1] === 'unique' ? 'key' : 'idx'}`);
    }
  }
  return nomes;
}

/** Os destinos que a migração grava: as especialidades do protocolo de encaminhamento, na mesma ordem, como externos. */
const destinosEsperados = () =>
  ESPECIALIDADES.map((e, i) => ({
    code: e.codigo,
    name: e.nome,
    kind: 'ESPECIALIDADE',
    route: 'EXTERNO',
    cbo: CBO_CORRIGIDO[e.codigo] ?? e.cbos[0],
    protocol: e.codigo,
    sort_order: (i + 1) * 10,
    active: true,
  }));

describe.runIf(enabled)('Migração 0038: atendimento convertido sem perda, regras do banco e concorrência real', () => {
  let db: Client;
  const U1 = id();
  const U2 = id();
  // A médica (preceptora nas regras), a futura acadêmica, o outro médico, a enfermeira e a recepcionista.
  const P1 = id();
  const A1 = id();
  const P3 = id();
  const N1 = id();
  const R1 = id();
  const pac: Record<string, string> = Object.fromEntries('ABCD'.split('').map((l) => [l, id()]));
  const S1 = id();
  const AP = { atendido: id(), faltou: id(), agendado: id() };
  const PR = { consulta: id(), solta: id(), zero: id(), semAtendimento: id() };
  const E: Record<string, string> = {};
  let aplicadas: string[] = [];
  let antes: { contagens: Record<string, unknown>; digital: Record<string, unknown>; ordem: string[] };

  /** Conferências numa transação desfeita no fim: o banco fica como estava para as seguintes. */
  async function desfeito(f: () => Promise<void>) {
    await db.query('BEGIN');
    try {
      await f();
    } finally {
      await db.query('ROLLBACK');
    }
  }

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO} OWNER omni_app`);
    db = await conectar(BANCO);
    await db.query(`CREATE TABLE IF NOT EXISTS _omni_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const m of loadMigrations('tenant').filter((x) => x.name < MIGRACAO)) {
      await db.query('BEGIN');
      await db.query(m.sql);
      await db.query('INSERT INTO _omni_migrations (name, checksum) VALUES ($1, $2)', [m.name, m.checksum]);
      await db.query('COMMIT');
    }

    // ── A instituição antes da 0038 (dados sintéticos) ──
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code) VALUES ($1, '9000011', 'UBS Centro', 'UBS', '3550308'), ($2, '9000038', 'UPA Norte', 'UPA', '3550308')`, [U1, U2]);
    const usuarios: [string, string, string][] = [
      [P1, 'Carla Teste Médica', '2026-01-01 12:00'],
      [A1, 'Bruna Teste Acadêmica', '2026-01-01 12:01'],
      [P3, 'Lúcio Teste Médico', '2026-01-01 12:02'],
      [N1, 'Nair Teste Enfermeira', '2026-01-01 12:03'],
      [R1, 'Ana Teste Recepção', '2026-01-01 12:04'],
    ];
    for (const [i, [uid, nome, criado]] of usuarios.entries())
      await db.query(`INSERT INTO users (id, cpf, name, password_hash, created_at) VALUES ($1, $2, $3, 'x', $4)`, [uid, completeCpf(`4787000${String(i).padStart(2, '0')}`), nome, criado]);
    await db.query(
      `INSERT INTO user_assignments (id, user_id, unit_id, role, cbo) VALUES (gen_random_uuid(), $1, $5, 'MEDICO', '225125'), (gen_random_uuid(), $2, $6, 'MEDICO', '225125'),
        (gen_random_uuid(), $3, $5, 'ENFERMAGEM', '223505'), (gen_random_uuid(), $4, $5, 'RECEPCAO', '422110')`,
      [P1, P3, N1, R1, U1, U2],
    );
    for (const [letra, pid] of Object.entries(pac))
      await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at) VALUES ($1, $2, $3, '1980-01-01', 'F', now())`, [pid, `Pessoa ${letra} Sintética`, `PESSOA ${letra} SINTETICA`]);
    await db.query(
      `INSERT INTO sigtap_procedures (code, name, sex, min_age_months, max_age_months, max_quantity, competencia, instruments) VALUES
        ('0301010072', 'CONSULTA MEDICA EM ATENÇÃO ESPECIALIZADA', 'I', 0, 1560, 1, '202611', '{BPA_I}'), ('0301100039', 'AFERIÇÃO DE PRESSÃO ARTERIAL', 'I', 0, 1560, 1, '202611', '{BPA_C}')`,
    );

    // A agenda e três agendamentos: o atendido (com a chegada que abriu o atendimento), a falta e o marcado.
    await db.query(`INSERT INTO schedules (id, unit_id, professional_id, name, cbo) VALUES ($1, $2, $3, 'Clínica médica - Dra. Carla', '225125')`, [S1, U1, P1]);
    for (const data of ['2026-11-30', '2026-12-01']) await db.query(`INSERT INTO schedule_days (id, schedule_id, date, capacity, blocked, offered) VALUES ($1, $2, $3, 12, 0, 12)`, [id(), S1, data]);
    const agendamento = `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, date, seat, requesting_unit_id, channel)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $3, $12)`;
    await db.query(agendamento, [AP.atendido, S1, U1, pac.A, P1, '2026-11-30 13:00', '2026-11-30 13:20', 'PRIMEIRA_CONSULTA', 'ATENDIDO', R1, '2026-11-30', 'RECEPCAO']);
    await db.query(agendamento, [AP.faltou, S1, U1, pac.C, P1, '2026-11-30 13:20', '2026-11-30 13:40', 'RETORNO', 'FALTOU', R1, '2026-11-30', 'RECEPCAO']);
    await db.query(agendamento, [AP.agendado, S1, U1, pac.B, P1, '2026-12-01 13:00', '2026-12-01 13:20', 'PRIMEIRA_CONSULTA', 'AGENDADO', R1, '2026-12-01', 'TELEFONE']);
    await db.query(
      `INSERT INTO appointment_events (id, appointment_id, kind, at, user_id, channel) VALUES
        (gen_random_uuid(), $1, 'MARCADO', '2026-11-20 12:00', $4, 'RECEPCAO'), (gen_random_uuid(), $1, 'CHEGADA', '2026-11-30 12:55', $4, 'RECEPCAO'),
        (gen_random_uuid(), $2, 'MARCADO', '2026-11-20 12:05', $4, 'RECEPCAO'), (gen_random_uuid(), $2, 'FALTA', '2026-11-30 21:00', NULL, 'SISTEMA'),
        (gen_random_uuid(), $3, 'MARCADO', '2026-11-21 12:00', $4, 'TELEFONE')`,
      [AP.atendido, AP.faltou, AP.agendado, R1],
    );

    // Os atendimentos: [chave, unidade, pessoa, tipo, situação, início, fim, agendamento, desfecho]. Os casos de borda:
    // o cancelado sem fim e o com fim, a evasão com registro assinado, o encerrado só com o atestado, a assinatura
    // depois do encerramento com um rascunho ao lado, o encerrado sem ended_at, o encerrado sem registro e dois inícios
    // no mesmo instante.
    const atendimentos: [string, string, string, string, string, string, string | null, string | null, string | null][] = [
      ['canceladoSemFim', U1, pac.C!, 'AMBULATORIAL', 'CANCELADO', '2026-11-30 11:00', null, null, null],
      ['canceladoComFim', U1, pac.C!, 'AMBULATORIAL', 'CANCELADO', '2026-11-30 11:30', '2026-11-30 11:45', null, null],
      ['evadiu', U2, pac.D!, 'URGENCIA', 'EVADIU', '2026-11-30 12:00', '2026-11-30 12:30', null, 'EVASAO'],
      ['consulta', U1, pac.A!, 'AMBULATORIAL', 'ENCERRADO', '2026-11-30 13:00', '2026-11-30 13:40', AP.atendido, 'ALTA'],
      ['atestado', U1, pac.B!, 'AMBULATORIAL', 'ENCERRADO', '2026-11-30 13:50', '2026-11-30 14:10', null, 'ALTA'],
      ['tarde', U1, pac.B!, 'AMBULATORIAL', 'ENCERRADO', '2026-11-30 14:00', '2026-11-30 14:30', null, 'ALTA'],
      ['semFim', U1, pac.C!, 'AMBULATORIAL', 'ENCERRADO', '2026-11-30 15:00', null, null, null],
      ['semRegistro', U1, pac.D!, 'AMBULATORIAL', 'ENCERRADO', '2026-11-30 15:30', '2026-11-30 15:50', null, 'ALTA'],
      ['mesmoInicio1', U1, pac.A!, 'AMBULATORIAL', 'ABERTO', '2026-11-30 16:00', null, null, null],
      ['mesmoInicio2', U1, pac.B!, 'AMBULATORIAL', 'ABERTO', '2026-11-30 16:00', null, null, null],
      ['aberto', U1, pac.C!, 'AMBULATORIAL', 'EM_ATENDIMENTO', '2026-11-30 17:00', null, null, null],
      ['urgencia', U2, pac.D!, 'URGENCIA', 'ENCERRADO', '2026-11-30 18:00', '2026-11-30 18:30', null, 'ALTA'],
    ];
    for (const [chave, unidade, pessoa, tipo, situacao, inicio, fim, ag, desfecho] of atendimentos) {
      E[chave] = id();
      await db.query(`INSERT INTO encounters (id, unit_id, patient_id, kind, status, started_at, ended_at, appointment_id, outcome, responsible_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`, [
        E[chave],
        unidade,
        pessoa,
        tipo,
        situacao,
        inicio,
        fim,
        ag,
        desfecho,
        unidade === U1 ? P1 : P3,
        R1,
      ]);
    }
    for (const [chave, autor, tipo, em] of [
      ['evadiu', P3, 'SOAP', '2026-11-30 12:20'],
      ['consulta', P1, 'SOAP', '2026-11-30 13:35'],
      ['atestado', P1, 'ATESTADO', '2026-11-30 14:05'],
      ['tarde', P1, 'SOAP', '2026-11-30 18:45'],
      ['semFim', P1, 'SOAP', '2026-11-30 15:20'],
      ['aberto', P1, 'SOAP', '2026-11-30 17:10'],
      ['urgencia', P3, 'SOAP', '2026-11-30 18:20'],
    ] as const)
      await db.query(NOTA_ASSINADA, [E[chave], autor, tipo, em]);
    await db.query(NOTA_RASCUNHO, [E.tarde, P1, 'EVOLUCAO']);
    await db.query(`INSERT INTO triages (id, encounter_id, nurse_id, complaint, suggested_color, risk_color, classified_at) VALUES ($1, $2, $3, 'Cefaleia há dois dias', 'VERDE', 'VERDE', '2026-11-30 13:05')`, [
      id(),
      E.consulta,
      N1,
    ]);
    await db.query(`INSERT INTO prescriptions (id, encounter_id, patient_id, prescriber_id, kind, signed_at) VALUES ($1, $2, $3, $4, 'AMBULATORIAL', '2026-11-30 13:36')`, [id(), E.consulta, pac.A, P1]);
    await db.query(`INSERT INTO exam_requests (id, encounter_id, patient_id, requester_id, sigtap_code, name) VALUES ($1, $2, $3, $4, '0202020380', 'Hemograma completo')`, [id(), E.consulta, pac.A, P1]);
    await db.query(
      `INSERT INTO regulation_requests (id, protocol, kind, specialty, procedure_code, procedure_name, patient_id, encounter_id, unit_id, requester_id, requester_cbo, priority, clinical_summary, requested_priority, updated_at, created_at)
       VALUES ($1, 'REG-2026-000001', 'CONSULTA', 'Cardiologia', '0301010072', 'Consulta médica em atenção especializada', $2, $3, $4, $5, '225125', 'VERDE', 'Resumo sintético', 'VERDE', now(), '2026-11-30 13:38')`,
      [id(), pac.A, E.consulta, U1, P1],
    );
    // A produção: a da consulta, a que aponta para um atendimento que não existe, a de quantidade zero e a sem atendimento.
    const producao = `INSERT INTO production_records (id, unit_id, competencia, procedure_code, instrument, professional_id, cbo, patient_id, encounter_id, quantity, performed_at) VALUES ($1, $2, '202611', $3, $4, $5, '225125', $6, $7, $8, $9)`;
    await db.query(producao, [PR.consulta, U1, '0301010072', 'BPA_I', P1, pac.A, E.consulta, 1, '2026-11-30 13:40']);
    await db.query(producao, [PR.solta, U1, '0301010072', 'BPA_I', P1, pac.C, id(), 1, '2026-11-30 10:00']);
    await db.query(producao, [PR.zero, U1, '0301010072', 'BPA_I', P1, pac.B, E.atestado, 0, '2026-11-30 14:10']);
    await db.query(producao, [PR.semAtendimento, U2, '0301100039', 'BPA_C', P3, null, null, 3, '2026-11-30 18:30']);

    antes = {
      contagens: (await db.query(CONTAGENS)).rows[0],
      digital: (await db.query(DIGITAL)).rows[0],
      ordem: (await db.query(`SELECT id FROM encounters ORDER BY started_at, id`)).rows.map((r) => r.id as string),
    };
    // A 0038 é a pendente (as posteriores, quando houver, vêm junto, como na publicação).
    aplicadas = await applyMigrations(conexaoDe(BANCO), 'tenant', { fuso: FUSO });
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
  });

  it('aplica a 0038 sem perda: as contagens e o conteúdo dos registros, triagens, prescrições, exames, agendamentos, atendimentos, produção, regulação e lotações iguais', async () => {
    expect(aplicadas[0]).toBe(MIGRACAO);
    expect(antes.contagens).toEqual({
      atendimentos: 12,
      notas: 8,
      triagens: 1,
      prescricoes: 1,
      exames: 1,
      producao: 4,
      regulacao: 1,
      agendamentos: 3,
      eventos: 5,
      lotacoes: 4,
      situacoes: 'ABERTO=2,EM_ATENDIMENTO=1,ENCERRADO=6,CANCELADO=2,EVADIU=1',
    });
    expect((await db.query(CONTAGENS)).rows[0]).toEqual(antes.contagens);
    expect((await db.query(DIGITAL)).rows[0]).toEqual(antes.digital);
  });

  it('o código sai pela ordem de início (o empate pelo id) e a sequência continua dali; created_at = started_at', async () => {
    const enc = (await db.query(`SELECT id, code, created_at = started_at AS criado FROM encounters ORDER BY code`)).rows;
    expect(enc.map((e) => e.code)).toEqual(antes.ordem.map((_, i) => i + 1));
    expect(enc.map((e) => e.id)).toEqual(antes.ordem);
    expect(enc.every((e) => e.criado)).toBe(true);
    const empate = [E.mesmoInicio1!, E.mesmoInicio2!].sort();
    expect(enc.filter((e) => empate.includes(e.id)).map((e) => e.id)).toEqual(empate);
    expect((await db.query(`SELECT last_value::int AS valor, is_called FROM encounters_code_seq`)).rows[0]).toEqual({ valor: 13, is_called: false });
  });

  it('realizado da conversão: o encerrado com registro assinado (fora o atestado sozinho), na data mais tarde entre o encerramento e a assinatura; o cancelado ganha a data e o motivo genérico', async () => {
    const linhas = (
      await db.query(
        `SELECT id, status::text AS status, to_char(realized_at, 'YYYY-MM-DD HH24:MI') AS realizado, to_char(cancelled_at, 'YYYY-MM-DD HH24:MI') AS cancelado, cancel_reason, ended_by, academic_id, former_appointment_id, late_entry_reason, legacy_source
         FROM encounters`,
      )
    ).rows;
    const de = (chave: string) => linhas.find((l) => l.id === E[chave])!;
    expect(Object.fromEntries(Object.keys(E).map((k) => [k, de(k).realizado]))).toEqual({
      canceladoSemFim: null,
      canceladoComFim: null,
      evadiu: null,
      consulta: '2026-11-30 13:40',
      atestado: null,
      tarde: '2026-11-30 18:45',
      semFim: '2026-11-30 15:20',
      semRegistro: null,
      mesmoInicio1: null,
      mesmoInicio2: null,
      aberto: null,
      urgencia: '2026-11-30 18:30',
    });
    // O cancelado ganha o fim ou, sem ele, o início.
    expect(de('canceladoSemFim')).toMatchObject({ cancelado: '2026-11-30 11:00', cancel_reason: MOTIVO_GENERICO });
    expect(de('canceladoComFim')).toMatchObject({ cancelado: '2026-11-30 11:45', cancel_reason: MOTIVO_GENERICO });
    expect(linhas.filter((l) => l.status !== 'CANCELADO').every((l) => l.cancelado == null && l.cancel_reason == null)).toBe(true);
    expect(linhas.every((l) => l.ended_by == null && l.academic_id == null && l.former_appointment_id == null && l.late_entry_reason == null && l.legacy_source == null)).toBe(true);
    // A mesma regra da função que os gatilhos usam.
    expect((await db.query(`SELECT count(*)::int AS n FROM encounters WHERE realized_at IS DISTINCT FROM omni_realizado_em(id, status::text, ended_at, started_at)`)).rows[0].n).toBe(0);
  });

  it('a produção de antes fica com a origem SISTEMA; a de quantidade zero continua (CHECK NOT VALID); a com atendimento inexistente perde só o vínculo', async () => {
    const linhas = (await db.query(`SELECT id, origin, quantity, encounter_id, note_id FROM production_records`)).rows;
    expect(linhas.every((l) => l.origin === 'SISTEMA' && l.note_id == null)).toBe(true);
    const de = (chave: keyof typeof PR) => linhas.find((l) => l.id === PR[chave]);
    expect(de('consulta')).toMatchObject({ quantity: 1, encounter_id: E.consulta });
    expect(de('solta')).toMatchObject({ quantity: 1, encounter_id: null });
    expect(de('zero')).toMatchObject({ quantity: 0, encounter_id: E.atestado });
    expect(de('semAtendimento')).toMatchObject({ quantity: 3, encounter_id: null });
    expect((await db.query(`SELECT convalidated FROM pg_constraint WHERE conname = 'production_records_quantidade'`)).rows[0].convalidated).toBe(false);
  });

  it('os destinos são as especialidades do protocolo (com o CBO certo); a SIGTAP ganha a chave de busca; lotações e registros sem preceptoria; CID-10 e encaminhamentos vazios', async () => {
    const destinos = (await db.query(`SELECT code, name, kind, route, cbo, protocol, sort_order, active FROM referral_destinations ORDER BY sort_order`)).rows;
    expect(destinos).toHaveLength(13);
    expect(destinos).toEqual(destinosEsperados());
    expect((await db.query(`SELECT code, search_key FROM sigtap_procedures ORDER BY code`)).rows).toEqual([
      { code: '0301010072', search_key: '0301010072 CONSULTA MEDICA EM ATENCAO ESPECIALIZADA' },
      { code: '0301100039', search_key: '0301100039 AFERICAO DE PRESSAO ARTERIAL' },
    ]);
    expect((await db.query(`SELECT count(*) FILTER (WHERE preceptor OR default_preceptor_id IS NOT NULL)::int AS n FROM user_assignments`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT count(*) FILTER (WHERE academic_id IS NOT NULL OR submitted_at IS NOT NULL OR returned_at IS NOT NULL OR validated_by IS NOT NULL)::int AS n FROM clinical_notes`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT (SELECT count(*) FROM cid10)::int AS cid, (SELECT count(*) FROM referrals)::int AS encaminhamentos, (SELECT count(*) FROM day_closings)::int AS fechamentos`)).rows[0]).toEqual({
      cid: 0,
      encaminhamentos: 0,
      fechamentos: 0,
    });
  });

  it('gatilhos do realizado: o encerramento realiza; o registro enviado ao preceptor tira o realizado até a validação, que realiza na data dela; a evasão nunca; os CHECK do acadêmico e do atendimento', () =>
    desfeito(async () => {
      const novo = (
        await db.query(
          `INSERT INTO encounters (id, unit_id, patient_id, kind, status, started_at, created_by) VALUES (gen_random_uuid(), $1, $2, 'AMBULATORIAL', 'EM_ATENDIMENTO', '2026-12-09 12:00', $3) RETURNING id, code, created_at, realized_at`,
          [U1, pac.A, P1],
        )
      ).rows[0];
      expect(novo.code).toBeGreaterThan(12);
      expect(novo.created_at).not.toBeNull();
      expect(novo.realized_at).toBeNull();
      const e = novo.id as string;
      const n1 = (await db.query(NOTA_RASCUNHO, [e, P1, 'SOAP'])).rows[0].id;
      await db.query(`UPDATE clinical_notes SET status = 'ASSINADO', signed_at = '2026-12-09 12:20' WHERE id = $1`, [n1]);
      expect(await realizadoEm(db, e)).toBeNull(); // aberto com registro assinado: não realizado
      await db.query(ENCERRAR, [e, P1, '2026-12-09 12:30']);
      expect(await realizadoEm(db, e)).toBe('2026-12-09 12:30');

      // O registro do acadêmico: só ele vai ao preceptor, o rascunho é dele, ele não assina nem valida.
      const semAcademico = `INSERT INTO clinical_notes (id, encounter_id, author_id, role, cbo, kind, status, data, codes, updated_at, submitted_at) VALUES (gen_random_uuid(), $1, $2, 'MEDICO', '225125', 'EVOLUCAO', 'RASCUNHO', '{}', '{}', now(), now())`;
      expect(await tenta(db, semAcademico, [e, P1])).toBe('clinical_notes_academico');
      const autorOutro = `INSERT INTO clinical_notes (id, encounter_id, author_id, academic_id, role, cbo, kind, status, data, codes, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'ACADEMICO', '225125', 'EVOLUCAO', 'RASCUNHO', '{}', '{}', now())`;
      expect(await tenta(db, autorOutro, [e, P1, A1])).toBe('clinical_notes_academico');
      const n2 = (await db.query(NOTA_DO_ACADEMICO, [e, A1, '2026-12-09 12:40'])).rows[0].id as string;
      expect(await realizadoEm(db, e)).toBeNull(); // aguardando o preceptor: deixa de ser realizado
      expect(await tenta(db, `UPDATE clinical_notes SET returned_at = now(), returned_by = $2 WHERE id = $1`, [n2, P1])).toBe('clinical_notes_devolucao');
      expect(await tenta(db, `UPDATE clinical_notes SET status = 'ASSINADO', signed_at = now() WHERE id = $1`, [n2])).toBe('clinical_notes_academico');
      expect(await tenta(db, `UPDATE clinical_notes SET status = 'ASSINADO', signed_at = now(), validated_by = $2 WHERE id = $1`, [n2, A1])).toBe('clinical_notes_validacao');
      expect(await tenta(db, `UPDATE clinical_notes SET status = 'ASSINADO', signed_at = now(), validated_by = $2 WHERE id = $1`, [n2, P1])).toBe('clinical_notes_validacao');
      await db.query(`UPDATE clinical_notes SET returned_at = '2026-12-09 12:50', returned_by = $2, return_comment = 'Faltou o exame físico' WHERE id = $1`, [n2, P1]);
      expect(await realizadoEm(db, e)).toBeNull(); // devolvido: continua não realizado
      await db.query(`UPDATE clinical_notes SET submitted_at = '2026-12-09 13:00' WHERE id = $1`, [n2]);
      expect((await db.query(VALIDAR, [n2, P1, '2026-12-10 09:00'])).rowCount).toBe(1);
      expect((await db.query(`SELECT author_id, academic_id, validated_by, role::text AS role FROM clinical_notes WHERE id = $1`, [n2])).rows[0]).toEqual({
        author_id: P1,
        academic_id: A1,
        validated_by: P1,
        role: 'MEDICO',
      });
      expect(await realizadoEm(db, e)).toBe('2026-12-10 09:00'); // validado depois do encerramento: realizado na validação
      expect(await tenta(db, `UPDATE clinical_notes SET author_id = $2 WHERE id = $1`, [n2, A1])).toMatch(/assinado/);
      expect((await db.query(VALIDAR, [n2, P3, '2026-12-10 09:05'])).rowCount).toBe(0); // a segunda validação não acha o registro

      // Evasão, cancelamento, realizado fora do encerrado, recálculo, legado, data passada e chegada desfeita.
      expect((await db.query(`UPDATE encounters SET status = 'EVADIU' WHERE id = $1 RETURNING realized_at`, [e])).rows[0].realized_at).toBeNull();
      expect(await tenta(db, `UPDATE encounters SET status = 'CANCELADO' WHERE id = $1`, [e])).toBe('encounters_cancelamento');
      expect(await tenta(db, `UPDATE encounters SET status = 'CANCELADO', cancelled_at = now(), cancel_reason = '  ' WHERE id = $1`, [e])).toBe('encounters_cancelamento');
      expect(await tenta(db, `UPDATE encounters SET realized_at = now() WHERE id = $1`, [e])).toBe('encounters_realizado');
      const reaberto = await db.query(`UPDATE encounters SET status = 'ENCERRADO', ended_at = '2026-12-09 12:30' WHERE id = $1 RETURNING to_char(realized_at, 'YYYY-MM-DD HH24:MI') AS em`, [e]);
      expect(reaberto.rows[0].em).toBe('2026-12-10 09:00'); // o gatilho recalcula ao mudar a situação
      expect(await tenta(db, `UPDATE encounters SET legacy_code = '123' WHERE id = $1`, [e])).toBe('encounters_legado_com_origem');
      expect(await tenta(db, `UPDATE encounters SET late_entry_reason = '   ' WHERE id = $1`, [e])).toBe('encounters_data_passada');
      expect(await tenta(db, `UPDATE encounters SET former_appointment_id = appointment_id WHERE id = $1`, [E.consulta])).toBe('encounters_chegada_desfeita');
      expect(await tenta(db, `UPDATE encounters SET status = 'CANCELADO', cancelled_at = now(), cancelled_by = $2, cancel_reason = 'Aberto na pessoa errada' WHERE id = $1`, [e, P1])).toBeNull();
    }));

  it('o atestado sozinho não realiza; o rascunho que ninguém enviou não tira o realizado e descartá-lo não muda nada; o enviado que passa a outro atendimento recalcula os dois; o assinado não se apaga', () =>
    desfeito(async () => {
      const id2 = (await db.query(NOVO_ATENDIMENTO, [U1, pac.B, P1, '2026-12-09 14:00'])).rows[0].id as string;
      await db.query(NOTA_ASSINADA, [id2, P1, 'ATESTADO', '2026-12-09 14:10']);
      await db.query(ENCERRAR, [id2, P1, '2026-12-09 14:15']);
      expect(await realizadoEm(db, id2)).toBeNull();
      await db.query(NOTA_RASCUNHO, [id2, P1, 'EVOLUCAO']);
      const n3 = (await db.query(NOTA_ASSINADA, [id2, P1, 'SOAP', '2026-12-09 14:12'])).rows[0].id as string;
      expect(await realizadoEm(db, id2)).toBe('2026-12-09 14:15');
      const devolverSemEnvio = `UPDATE clinical_notes SET returned_at = now(), returned_by = $2, return_comment = 'Refaça a anamnese' WHERE encounter_id = $1 AND kind = 'EVOLUCAO'`;
      expect(await tenta(db, devolverSemEnvio, [id2, P3])).toBe('clinical_notes_devolucao');
      await db.query(`DELETE FROM clinical_notes WHERE encounter_id = $1 AND status = 'RASCUNHO'`, [id2]);
      expect(await realizadoEm(db, id2)).toBe('2026-12-09 14:15');

      const id3 = (await db.query(NOVO_ATENDIMENTO, [U1, pac.B, P1, '2026-12-09 15:00'])).rows[0].id as string;
      await db.query(NOTA_ASSINADA, [id3, P1, 'SOAP', '2026-12-09 15:10']);
      await db.query(ENCERRAR, [id3, P1, '2026-12-09 15:15']);
      const enviado = (await db.query(NOTA_DO_ACADEMICO, [id2, A1, '2026-12-09 15:20'])).rows[0].id as string;
      expect(await realizadoEm(db, id2)).toBeNull(); // enviado ao preceptor no encerrado: deixa de ser realizado
      await db.query(`UPDATE clinical_notes SET encounter_id = $2 WHERE id = $1`, [enviado, id3]);
      expect([await realizadoEm(db, id2), await realizadoEm(db, id3)]).toEqual(['2026-12-09 14:15', null]);
      expect(await tenta(db, `DELETE FROM clinical_notes WHERE id = $1`, [n3])).toMatch(/assinado/);
      expect(await tenta(db, `UPDATE clinical_notes SET encounter_id = $2 WHERE id = $1`, [n3, id3])).toMatch(/assinado/);
    }));

  it('produção: ligada ao registro só com a origem REGISTRO; quantidade zero, atendimento inexistente e origem desconhecida recusados', () =>
    desfeito(async () => {
      const nota = (await db.query(`SELECT id FROM clinical_notes WHERE encounter_id = $1`, [E.consulta])).rows[0].id as string;
      const lancar = `INSERT INTO production_records (id, unit_id, competencia, procedure_code, instrument, professional_id, cbo, patient_id, encounter_id, note_id, quantity, performed_at, origin)
        VALUES (gen_random_uuid(), $1, '202611', '0301010072', 'BPA_I', $2, '225125', $3, $4, $5, $6, '2026-11-30 13:40', $7)`;
      expect(await tenta(db, lancar, [U1, P1, pac.A, E.consulta, nota, 1, 'SISTEMA'])).toBe('production_records_registro');
      expect(await tenta(db, lancar, [U1, P1, pac.A, E.consulta, nota, 1, 'REGISTRO'])).toBeNull();
      expect(await tenta(db, lancar, [U1, P1, pac.A, E.consulta, null, 0, 'SISTEMA'])).toBe('production_records_quantidade');
      expect(await tenta(db, lancar, [U1, P1, pac.A, id(), null, 1, 'SISTEMA'])).toBe('production_records_encounter_id_fkey');
      expect(await tenta(db, lancar, [U1, P1, pac.A, E.consulta, null, 1, 'MANUAL'])).toBe('production_records_origem');
    }));

  it('preceptoria na lotação: o papel ACADEMICO vale; o preceptor padrão não é a própria pessoa e a lotação de preceptor não tem preceptor padrão', () =>
    desfeito(async () => {
      const lotacao = (await db.query(`SELECT id FROM user_assignments WHERE user_id = $1`, [P1])).rows[0].id as string;
      expect(await tenta(db, `UPDATE user_assignments SET default_preceptor_id = user_id WHERE id = $1`, [lotacao])).toBe('user_assignments_preceptor_padrao');
      expect(await tenta(db, `UPDATE user_assignments SET preceptor = true, default_preceptor_id = $2 WHERE id = $1`, [lotacao, P3])).toBe('user_assignments_preceptor_padrao');
      expect(await tenta(db, `UPDATE user_assignments SET preceptor = true WHERE id = $1`, [lotacao])).toBeNull();
      expect(await tenta(db, `INSERT INTO user_assignments (id, user_id, unit_id, role, cbo, default_preceptor_id) VALUES (gen_random_uuid(), $1, $2, 'ACADEMICO', '225125', $3)`, [A1, U1, P1])).toBeNull();
    }));

  it('encaminhamentos: a situação da via, o interno agendado com o agendamento, o protocolo ENC, o cancelamento, o código da sequência e o histórico', () =>
    desfeito(async () => {
      const destino = (await db.query(`SELECT id FROM referral_destinations WHERE code = 'CARDIOLOGIA'`)).rows[0].id as string;
      const emitir = `INSERT INTO referrals (id, protocol, patient_id, encounter_id, unit_id, destination_id, destination_name, route, requester_id, reason, status)
        VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'Cardiologia', $6, $7, 'Dor torácica aos esforços', $8)`;
      const p = [pac.A, E.consulta, U1, destino];
      expect(await tenta(db, emitir, ['ENC-2026-000001', ...p, 'EXTERNO', P1, 'EMITIDO'])).toBeNull();
      expect(await tenta(db, emitir, ['ENC-2026-000001', ...p, 'EXTERNO', P1, 'AGUARDANDO_VAGA'])).toBe('referrals_situacao_da_via');
      expect(await tenta(db, emitir, ['ENC-2026-000001', ...p, 'INTERNO', P1, 'AGENDADO'])).toBe('referrals_interno_agendado');
      expect(await tenta(db, emitir, ['REG-2026-000001', ...p, 'EXTERNO', P1, 'EMITIDO'])).toBe('referrals_protocolo');
      expect(await tenta(db, emitir, ['ENC-2026-000001', ...p, 'EXTERNO', P1, 'CANCELADO'])).toBe('referrals_cancelamento');
      const comAgendamento = `INSERT INTO referrals (id, protocol, patient_id, encounter_id, unit_id, destination_id, destination_name, route, requester_id, reason, status, appointment_id)
        VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'Cardiologia', $6, $7, 'Dor torácica aos esforços', 'AGENDADO', $8)`;
      expect(await tenta(db, comAgendamento, ['ENC-2026-000002', ...p, 'EXTERNO', P1, AP.agendado])).toBe('referrals_agendamento_do_interno');
      await db.query(comAgendamento, ['ENC-2026-000002', ...p, 'INTERNO', P1, AP.agendado]);
      expect(await tenta(db, comAgendamento, ['ENC-2026-000003', ...p, 'INTERNO', P1, AP.agendado])).toBe('referrals_appointment_id_key');

      const ref = (await db.query(`${emitir} RETURNING id, code`, ['ENC-2026-000004', ...p, 'EXTERNO', P1, 'EMITIDO'])).rows[0];
      expect(ref.code).toBeGreaterThan(0);
      const evento = `INSERT INTO referral_events (id, referral_id, kind, user_id, notes) VALUES (gen_random_uuid(), $1, $2, $3, $4)`;
      expect(await tenta(db, evento, [ref.id, 'DESMARCADO_FORA', P1, null])).toBe('referral_events_motivo');
      expect(await tenta(db, evento, [ref.id, 'DESMARCADO_FORA', P1, 'A regulação desmarcou: agenda do especialista suspensa'])).toBeNull();
      expect(await tenta(db, evento, [ref.id, 'MARCADO_FORA', P1, null])).toBeNull();
      expect(await tenta(db, evento, [ref.id, 'CANCELADO', null, null])).toBeNull(); // o do sistema, sem usuário
      expect(await tenta(db, evento, [ref.id, 'DESMARCADO', P1, 'x'])).toBe('referral_events_tipo');

      // O catálogo: o interno tem CBO e tipo de vaga; o externo não tem tipo de vaga.
      expect(await tenta(db, `INSERT INTO referral_destinations (id, code, name, kind, route) VALUES (gen_random_uuid(), 'PSICOLOGIA', 'Psicologia', 'SERVICO', 'INTERNO')`)).toBe('referral_destinations_interno');
      expect(
        await tenta(db, `INSERT INTO referral_destinations (id, code, name, kind, route, cbo, slot_type) VALUES (gen_random_uuid(), 'PSICOLOGIA', 'Psicologia', 'SERVICO', 'INTERNO', '251510', 'PRIMEIRA_CONSULTA')`),
      ).toBeNull();
      expect(await tenta(db, `INSERT INTO referral_destinations (id, code, name, kind, route, slot_type) VALUES (gen_random_uuid(), 'PSICO_EXT', 'Psicologia', 'SERVICO', 'EXTERNO', 'RETORNO')`)).toBe(
        'referral_destinations_externo',
      );
    }));

  it('CID-10 sem o ponto (a categoria com 3 caracteres) e com a chave de busca sem acento e com o código; histórico do agendamento com CHEGADA_ANULADA e o canal ENCAMINHADO', () =>
    desfeito(async () => {
      expect(await tenta(db, `INSERT INTO cid10 (code, description, category) VALUES ('A0.0', 'Cólera', false)`)).toBe('cid10_codigo');
      expect(await tenta(db, `INSERT INTO cid10 (code, description, category) VALUES ('A000', 'Cólera', true)`)).toBe('cid10_codigo');
      await db.query(`INSERT INTO cid10 (code, description, category) VALUES ('E11', 'Diabetes mellitus não-insulino-dependente', true), ('E119', 'Diabetes mellitus não-insulino-dependente - sem complicações', false)`);
      expect((await db.query(`SELECT code, search_key FROM cid10 ORDER BY code`)).rows).toEqual([
        { code: 'E11', search_key: 'E11 DIABETES MELLITUS NAO INSULINO DEPENDENTE' },
        { code: 'E119', search_key: 'E119 DIABETES MELLITUS NAO INSULINO DEPENDENTE SEM COMPLICACOES' },
      ]);

      const evento = `INSERT INTO appointment_events (id, appointment_id, kind, user_id, channel, reason) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`;
      expect(await tenta(db, evento, [AP.atendido, 'CHEGADA_ANULADA', R1, 'RECEPCAO', 'Chegada registrada na pessoa errada'])).toBeNull();
      expect(await tenta(db, evento, [AP.atendido, 'CHEGADA_ANULADA', R1, 'RECEPCAO', null])).toBe('appointment_events_motivo');
      expect(await tenta(db, evento, [AP.agendado, 'MARCADO', R1, 'ENCAMINHADO', null])).toBeNull();
      expect(await tenta(db, evento, [AP.agendado, 'ANULADO', R1, 'RECEPCAO', 'x'])).toBe('appointment_events_tipo');
      expect(await tenta(db, `UPDATE appointments SET channel = 'ENCAMINHADO' WHERE id = $1`, [AP.agendado])).toBeNull();
      expect(await tenta(db, `UPDATE appointments SET cancel_channel = 'ENCAMINHADO' WHERE id = $1`, [AP.agendado])).toBeNull();
      expect(await tenta(db, `UPDATE appointments SET cancel_channel = 'BALCAO' WHERE id = $1`, [AP.agendado])).toBe('appointments_canal_cancelamento');
    }));

  it('omni_chave_busca dá a mesma chave que chaveDeBusca (@omnisaude/shared)', async () => {
    const AMOSTRAS = [
      'Diabetes mellitus não-insulino-dependente',
      'E11 – Diabetes',
      'Saúde da criança',
      '  AÇÃO   de   saúde  ',
      'COVID-19, tipo 2',
      '   ',
      '',
      '1ª consulta de nutrição',
      'Ñandú, ÿ e Ý',
      'Crianças (0 a 12 anos) / “aspas”',
      'tab\tnova\nlinha',
      'Consulta médica em atenção especializada',
      '0301010072',
      'Pé diabético: avaliação',
      'ÀÈÌÒÙ àèìòù ÄËÏÖÜ äëïöü Å å',
      'Ação decomposta (NFD)',
      null,
    ];
    const doBanco: (string | null)[] = [];
    for (const a of AMOSTRAS) doBanco.push((await db.query('SELECT omni_chave_busca($1::text) AS k', [a])).rows[0].k);
    expect(doBanco).toEqual(AMOSTRAS.map((a) => chaveDeBusca(a)));
  });

  describe('concorrência com transações de verdade, em conexões separadas', () => {
    const pids = new WeakMap<Client, number>();

    async function conectarComPid(): Promise<Client> {
      const c = await conectar(BANCO);
      pids.set(c, (await c.query('SELECT pg_backend_pid() AS p')).rows[0].p);
      return c;
    }

    /** Três conexões: a que observa (pg_stat_activity) e as duas transações. */
    async function comConexoes<T>(f: (obs: Client, a: Client, b: Client) => Promise<T>): Promise<T> {
      const obs = await conectarComPid();
      const a = await conectarComPid();
      const b = await conectarComPid();
      try {
        return await f(obs, a, b);
      } finally {
        for (const c of [a, b, obs]) await c.end().catch(() => undefined);
      }
    }

    /** Espera o comando da outra conexão ficar parado numa trava (até `ms`); devolve se ficou. */
    async function bloqueado(obs: Client, c: Client, ms = 3000): Promise<boolean> {
      for (let t = 0; t < ms; t += 50) {
        const r = await obs.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`, [pids.get(c)]);
        if (r.rows[0]?.wait_event_type === 'Lock') return true;
        await espera(50);
      }
      return false;
    }

    /** Atendimento aberto com um registro da acadêmica aguardando o preceptor, gravados. */
    async function aguardandoOPreceptor(c: Client) {
      const e = (await c.query(NOVO_ATENDIMENTO, [U1, pac.A, P1, '2026-12-09 12:00'])).rows[0].id as string;
      await c.query(`UPDATE encounters SET academic_id = $2, responsible_id = $3 WHERE id = $1`, [e, A1, P1]);
      const n = (await c.query(NOTA_DO_ACADEMICO, [e, A1, '2026-12-09 12:20'])).rows[0].id as string;
      return { e, n };
    }

    /** A validação e o encerramento ao mesmo tempo: o primeiro grava e segura a transação; o segundo começa. */
    function corrida(primeiro: 'encerramento' | 'validacao', esperaTrava: boolean) {
      return comConexoes(async (obs, c1, c2) => {
        const { e, n } = await aguardandoOPreceptor(obs);
        await c1.query('BEGIN');
        await c2.query('BEGIN');
        if (primeiro === 'encerramento') await c1.query(ENCERRAR, [e, P1, '2026-12-09 12:30']);
        else await c1.query(VALIDAR, [n, P1, '2026-12-09 12:40']);
        const segundo = primeiro === 'encerramento' ? c2.query(VALIDAR, [n, P1, '2026-12-09 12:40']) : c2.query(ENCERRAR, [e, P1, '2026-12-09 12:30']);
        const parou = await bloqueado(obs, c2, esperaTrava ? 3000 : 600);
        await c1.query('COMMIT');
        await segundo;
        await c2.query('COMMIT');
        return { parou, em: await realizadoEm(obs, e) };
      });
    }

    it('validação e encerramento ao mesmo tempo, nas duas ordens: quem chega depois espera a trava do gatilho e o realizado sai certo', async () => {
      for (const ordem of ['encerramento', 'validacao'] as const) expect({ ordem, ...(await corrida(ordem, true)) }).toEqual({ ordem, parou: true, em: '2026-12-09 12:40' });
    });

    it('controle: com o gatilho sem a trava (o da primeira versão do desenho), a mesma corrida deixa o atendimento encerrado e validado sem o realizado', async () => {
      const c = await conectar(BANCO);
      try {
        const def = (await c.query(`SELECT pg_get_functiondef('omni_clinical_notes_realizado'::regproc) AS d`)).rows[0].d as string;
        const semTrava = def.replace('omni_clinical_notes_realizado()', 'omni_clinical_notes_realizado_sem_trava()').replace(/\n\s*PERFORM 1 FROM encounters[^;]*;/, '');
        expect(semTrava).toContain('omni_clinical_notes_realizado_sem_trava()');
        expect(semTrava).not.toContain('PERFORM');
        await c.query(semTrava);
        const gatilho = (funcao: string) =>
          `CREATE TRIGGER clinical_notes_calcula_realizado AFTER INSERT OR DELETE OR UPDATE OF status, signed_at, submitted_at, encounter_id ON clinical_notes FOR EACH ROW EXECUTE FUNCTION ${funcao}()`;
        await c.query(`DROP TRIGGER clinical_notes_calcula_realizado ON clinical_notes`);
        await c.query(gatilho('omni_clinical_notes_realizado_sem_trava'));
        try {
          for (const ordem of ['encerramento', 'validacao'] as const) expect({ ordem, ...(await corrida(ordem, false)) }).toEqual({ ordem, parou: false, em: null });
        } finally {
          await c.query(`DROP TRIGGER clinical_notes_calcula_realizado ON clinical_notes`);
          await c.query(gatilho('omni_clinical_notes_realizado'));
          await c.query(`DROP FUNCTION omni_clinical_notes_realizado_sem_trava()`);
        }
      } finally {
        await c.end();
      }
    });

    it('dois preceptores validando o mesmo registro ao mesmo tempo: o segundo espera, não acha mais o registro aguardando e nada muda; o validado não se reescreve', () =>
      comConexoes(async (obs, a, b) => {
        const { n } = await aguardandoOPreceptor(obs);
        await a.query('BEGIN');
        await b.query('BEGIN');
        const ra = await a.query(VALIDAR, [n, P1, '2026-12-09 12:40']);
        const pb = b.query(VALIDAR, [n, P3, '2026-12-09 12:41']);
        const parou = await bloqueado(obs, b);
        await a.query('COMMIT');
        const rb = await pb;
        await b.query('COMMIT');
        expect({ parou, primeira: ra.rowCount, segunda: rb.rowCount }).toEqual({ parou: true, primeira: 1, segunda: 0 });
        expect((await obs.query(`SELECT validated_by, author_id, academic_id, to_char(signed_at, 'HH24:MI') AS em FROM clinical_notes WHERE id = $1`, [n])).rows[0]).toEqual({
          validated_by: P1,
          author_id: P1,
          academic_id: A1,
          em: '12:40',
        });
        await obs.query('BEGIN');
        try {
          expect(await tenta(obs, `UPDATE clinical_notes SET validated_by = $2, author_id = $2 WHERE id = $1`, [n, P3])).toMatch(/assinado/);
        } finally {
          await obs.query('ROLLBACK');
        }
      }));

    it('dois fechamentos do mesmo dia ao mesmo tempo: uma linha, runs = 2 e o último horário não volta (GREATEST); sem o GREATEST, o segundo esbarra no CHECK day_closings_ordem', async () => {
      for (const variante of ['GREATEST', 'ingênuo'] as const)
        await comConexoes(async (obs, a, b) => {
          const data = variante === 'GREATEST' ? '2026-12-08' : '2026-12-07';
          const fechar = `INSERT INTO day_closings (unit_id, date, first_closed_at, first_closed_by, closed_at, closed_by, summary) VALUES ($1, $2, $3, $4, $3, $4, $5)
            ON CONFLICT (unit_id, date) DO UPDATE SET runs = day_closings.runs + 1, closed_by = EXCLUDED.closed_by, summary = EXCLUDED.summary,
            closed_at = ${variante === 'GREATEST' ? 'GREATEST(day_closings.closed_at, EXCLUDED.closed_at)' : 'EXCLUDED.closed_at'}`;
          await a.query('BEGIN');
          await b.query('BEGIN');
          // O primeiro a gravar começou depois (21:00:00.100); o segundo começou antes (21:00:00.050) e esperou.
          await a.query(fechar, [U1, data, '2026-12-08 21:00:00.100', P1, '{"faltasLancadas":2}']);
          const pb = b.query(fechar, [U1, data, '2026-12-08 21:00:00.050', R1, '{"faltasLancadas":0}']).then(
            () => null,
            (e: { constraint?: string; message: string }) => e.constraint ?? e.message,
          );
          const parou = await bloqueado(obs, b);
          await a.query('COMMIT');
          const erro = await pb;
          await b.query(erro ? 'ROLLBACK' : 'COMMIT');
          const linhas = (
            await obs.query(`SELECT runs, to_char(first_closed_at, 'HH24:MI:SS.MS') AS primeiro, to_char(closed_at, 'HH24:MI:SS.MS') AS ultimo, closed_by, summary FROM day_closings WHERE unit_id = $1 AND date = $2`, [
              U1,
              data,
            ])
          ).rows;
          expect(parou).toBe(true);
          if (variante === 'GREATEST') {
            expect(erro).toBeNull();
            expect(linhas).toEqual([{ runs: 2, primeiro: '21:00:00.100', ultimo: '21:00:00.100', closed_by: R1, summary: { faltasLancadas: 0 } }]);
          } else {
            expect(erro).toBe('day_closings_ordem');
            expect(linhas).toEqual([{ runs: 1, primeiro: '21:00:00.100', ultimo: '21:00:00.100', closed_by: P1, summary: { faltasLancadas: 2 } }]);
          }
        });
    });

    it('cancelamento e pedido de exame ao mesmo tempo: com a trava do atendimento, o pedido espera e vê o cancelado; sem ela, ficaria pendente no cancelado', async () => {
      for (const comTrava of [true, false])
        await comConexoes(async (obs, a, b) => {
          const e = (await obs.query(NOVO_ATENDIMENTO, [U1, pac.B, P1, '2026-12-09 12:00'])).rows[0].id as string;
          const pedir = `INSERT INTO exam_requests (id, encounter_id, patient_id, requester_id, sigtap_code, name) VALUES (gen_random_uuid(), $1, $2, $3, '0202010473', 'Hemoglobina glicada')`;
          await a.query('BEGIN');
          await b.query('BEGIN');
          // O cancelamento: trava o atendimento, cancela os pedidos pendentes (nenhum ainda) e grava.
          await a.query(`SELECT 1 FROM encounters WHERE id = $1 FOR NO KEY UPDATE`, [e]);
          await a.query(`UPDATE exam_requests SET status = 'CANCELADO' WHERE encounter_id = $1 AND status = 'SOLICITADO'`, [e]);
          await a.query(`UPDATE encounters SET status = 'CANCELADO', cancelled_at = now(), cancelled_by = $2, cancel_reason = 'Aberto na pessoa errada' WHERE id = $1`, [e, P1]);
          // O pedido de exame no meio: com a trava, relê a situação do atendimento travado antes de gravar.
          const pedido = comTrava
            ? (async () => {
                const s = (await b.query(`SELECT status::text FROM encounters WHERE id = $1 FOR NO KEY UPDATE`, [e])).rows[0].status as string;
                if (!['ABERTO', 'TRIADO', 'EM_ATENDIMENTO'].includes(s)) return `recusado: ${s}`;
                await b.query(pedir, [e, pac.B, P1]);
                return 'gravado';
              })()
            : b.query(pedir, [e, pac.B, P1]).then(() => 'gravado');
          const parou = await bloqueado(obs, b, comTrava ? 3000 : 600);
          await a.query('COMMIT');
          const r = await pedido;
          await b.query('COMMIT');
          const pendentes = (await obs.query(`SELECT count(*)::int AS n FROM exam_requests WHERE encounter_id = $1 AND status = 'SOLICITADO'`, [e])).rows[0].n;
          if (comTrava) expect({ parou, r, pendentes }).toEqual({ parou: true, r: 'recusado: CANCELADO', pendentes: 0 });
          else expect({ parou, r, pendentes }).toEqual({ parou: false, r: 'gravado', pendentes: 1 });
        });
    });
  });
});

describe.runIf(enabled)('Migração 0038 do zero', () => {
  let db: Client;
  let aplicadas: string[] = [];

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO_ZERO} OWNER omni_app`);
    aplicadas = await applyMigrations(conexaoDe(BANCO_ZERO), 'tenant', { fuso: FUSO });
    db = await conectar(BANCO_ZERO);
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
  });

  it('aplica todas (a 0035 fica sem uso); o papel ACADEMICO, os 13 destinos e as tabelas novas vazias', async () => {
    expect(aplicadas).toEqual(loadMigrations('tenant').map((m) => m.name));
    expect(aplicadas).toContain(MIGRACAO);
    expect(aplicadas.some((m) => m.startsWith('0035'))).toBe(false);
    expect((await db.query(`SELECT 'ACADEMICO' = ANY(enum_range(NULL::"Role")::text[]) AS tem`)).rows[0].tem).toBe(true);
    expect((await db.query(`SELECT code, name, kind, route, cbo, protocol, sort_order, active FROM referral_destinations ORDER BY sort_order`)).rows).toEqual(destinosEsperados());
    expect((await db.query(`SELECT (SELECT count(*) FROM encounters)::int AS atendimentos, (SELECT count(*) FROM cid10)::int AS cid, (SELECT nextval('encounters_code_seq'))::int AS proximo`)).rows[0]).toEqual({
      atendimentos: 0,
      cid: 0,
      proximo: 1,
    });
  });

  it('os índices da 0038 têm o nome que o Prisma daria ao declarado no schema.prisma (fora o parcial da fila do preceptor), e todo índice declarado nas tabelas dela existe', async () => {
    const sql = readFileSync(join(migrationsDir('tenant'), MIGRACAO, 'migration.sql'), 'utf8');
    const criados = [...sql.matchAll(/CREATE (?:UNIQUE )?INDEX (\w+) ON (\w+)/g)].map((m) => ({ nome: m[1]!, tabela: m[2]! }));
    expect(criados.length).toBeGreaterThan(15);
    const existentes = new Set((await db.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`)).rows.map((r) => r.indexname as string));
    const doSchema = indicesDoSchema(readFileSync(join(migrationsDir('tenant'), '..', 'schema.prisma'), 'utf8'));
    const SO_DO_SQL = new Set(['clinical_notes_aguardando_preceptor_idx']);
    expect(criados.filter((i) => !existentes.has(i.nome) || !i.nome.startsWith(`${i.tabela}_`) || (!doSchema.has(i.nome) && !SO_DO_SQL.has(i.nome))).map((i) => i.nome)).toEqual([]);
    const tabelas = [...new Set(criados.map((i) => i.tabela))];
    expect([...doSchema].filter((nome) => tabelas.some((t) => nome.startsWith(`${t}_`)) && !existentes.has(nome))).toEqual([]);
  });
});
