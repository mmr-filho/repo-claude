import { randomUUID } from 'node:crypto';
import { applyMigrations, loadMigrations } from '@omnisaude/database';
import { completeCpf, situacaoExibidaDoAtendimento, situacaoExibidaDoEncaminhamento, type RegistroDoAtendimento, type SituacaoAgendamento } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, TEST_PG } from './harness';

/**
 * A migração 0040 (Fase 1, entrega 5: o construtor dinâmico) aplicada como na instituição que já está na 0039 com
 * dados: refaz bi.rel_pessoas e bi.rel_atendimentos (CREATE OR REPLACE, com as colunas novas no fim: na pessoa, a fonte do
 * óbito, a mudança da situação e os campos codificados do cadastro; no atendimento, também o importado e a agenda), cria
 * bi.rel_referencias (os encaminhamentos da entrega 3, com a situação que a tela mostra) e dá o GRANT ao papel do BI;
 * nenhuma tabela, índice ou linha muda. As views seguem as regras da tela (situacaoExibidaDoEncaminhamento e a cadeia
 * das remarcações, situacaoExibidaDoAtendimento) e não levam os textos. E do zero, num banco vazio, com todas as
 * migrações.
 */
const enabled = await pgAvailable();

const MIGRACAO = '0040_construtor';
const FUSO = 'America/Araguaina';
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BANCO = `omni_test_mig0040${SUFIXO}`;
const BANCO_ZERO = `omni_test_mig0040zero${SUFIXO}`;
const DA_0040_EM_DIANTE = loadMigrations('tenant')
  .filter((x) => x.name >= MIGRACAO)
  .map((x) => x.name);
const MUDAM = ['rel_atendimentos', 'rel_pessoas'];
/** Os textos gravados que nenhuma view pode mostrar (motivos, critérios, comentários, observações). */
const TEXTOS = [
  'Motivo sintético',
  'Critério sintético',
  'Pendência sintética',
  'Contrarreferência sintética',
  'Cancelamento sintético',
  'Comentário sintético',
  'Data passada sintética',
  'Observação sintética',
  'Inativação sintética',
  'legado sintético',
];

const id = () => randomUUID();
/** O instante (texto, sem fuso) mais 20 minutos: o fim do atendimento. */
const mais20 = (instante: string) => new Date(Date.parse(`${instante.replace(' ', 'T')}:00Z`) + 20 * 60_000).toISOString().slice(0, 16).replace('T', ' ');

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

/** Retrato das tabelas que as views leem (a 0040 não muda nenhuma linha). */
const RETRATO = `SELECT
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM patients t) AS pessoas,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM appointments t) AS agendamentos,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM encounters t) AS atendimentos,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM clinical_notes t) AS registros,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM referrals t) AS encaminhamentos,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM referral_destinations t) AS destinos`;

/** As tabelas, as colunas, os índices e as restrições (a 0040 não cria nem muda nenhum). */
const ESTRUTURA = `SELECT
  (SELECT md5(string_agg(table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, ''), '|' ORDER BY table_name, ordinal_position))
     FROM information_schema.columns WHERE table_schema = 'public') AS colunas,
  (SELECT md5(string_agg(indexname || ' ' || indexdef, '|' ORDER BY indexname)) FROM pg_indexes WHERE schemaname IN ('public', 'bi')) AS indices,
  (SELECT md5(string_agg(conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid), '|' ORDER BY conrelid::regclass::text, conname))
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace) AS restricoes`;

/** Cada view do esquema bi: a definição (md5), as colunas, na ordem, com o tipo, e o comentário. */
const VIEWS = `SELECT c.relname AS nome, md5(pg_get_viewdef(c.oid)) AS definicao, obj_description(c.oid, 'pg_class') AS comentario,
  array(SELECT a.attname || ' ' || format_type(a.atttypid, a.atttypmod) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum) AS colunas
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'bi' AND c.relkind = 'v' ORDER BY c.relname`;

type View = { nome: string; definicao: string; comentario: string | null; colunas: string[] };

describe.runIf(enabled)('Migração 0040: as views do construtor sobre a instituição que já está na 0039 com dados', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO}`;
  let db: Client;
  const U1 = id();
  const U2 = id();
  const MED = id();
  const ACA = id();
  const REC = id();
  const S2 = id();
  const pac = Array.from({ length: 8 }, () => id());
  const DESTINO_INTERNO = id();
  /** Os agendamentos na Policlínica (U2), pelo código. */
  const A = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, id()])) as Record<number, string>;
  /** Os atendimentos: a origem dos encaminhamentos (U1), os dos agendamentos 3 e 7 (U2), os do acadêmico (U1) e o importado. */
  const E = Object.fromEntries(['origem', 'a3', 'a7', 'aguardando', 'devolvido', 'validado', 'conduzindo', 'dataPassada', 'importado'].map((k) => [k, id()])) as Record<string, string>;
  /** Os encaminhamentos, pelo número do protocolo. */
  const RF = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [i + 1, id()])) as Record<number, string>;
  let antes: { retrato: Record<string, string>; estrutura: Record<string, string>; views: View[] };
  let depois: { retrato: Record<string, string>; estrutura: Record<string, string>; views: View[] };
  let aplicadas: string[];
  let pessoasAntes: Record<string, unknown>[];
  let atendimentosAntes: Record<string, unknown>[];

  const retrato = async () => ({
    retrato: (await db.query(RETRATO)).rows[0],
    estrutura: (await db.query(ESTRUTURA)).rows[0],
    views: (await db.query(VIEWS)).rows as View[],
  });

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO} OWNER omni_app`);
    db = new Client({ connectionString: conexao });
    await db.connect();
    await db.query(`CREATE TABLE IF NOT EXISTS _omni_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    // Até a 0039, como o executor aplica (cada uma na sua transação, com o fuso da instituição).
    const aplicar = async (m: { name: string; sql: string; checksum: string }) => {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('omni.fuso', $1, true)`, [FUSO]);
      await db.query(m.sql);
      await db.query('INSERT INTO _omni_migrations (name, checksum) VALUES ($1, $2)', [m.name, m.checksum]);
      await db.query('COMMIT');
    };
    for (const m of loadMigrations('tenant').filter((x) => x.name < MIGRACAO)) await aplicar(m);

    // ── Dados sintéticos no modelo da 0039 ──
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code) VALUES ($1, '9000041', 'UBS Centro', 'UBS', '1709500')`, [U1]);
    await db.query(`INSERT INTO units (id, cnes, name, type, ibge_code, legacy_source, legacy_code) VALUES ($1, '9000042', 'Policlínica Sul', 'POLICLINICA', '1709500', 'TESTE', 'POL')`, [U2]);
    for (const [uid, base, nome] of [
      [MED, '478704001', 'Carla Teste Médica'],
      [ACA, '478704002', 'Bruno Teste Acadêmico'],
      [REC, '478704003', 'Ana Teste Recepção'],
    ])
      await db.query(`INSERT INTO users (id, cpf, name, password_hash) VALUES ($1, $2, $3, 'x')`, [uid, completeCpf(base!), nome]);
    for (const [i, pid] of pac.entries())
      await db.query(`INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at) VALUES ($1, $2, $3, '1980-01-01', 'F', now())`, [pid, `Pessoa ${i + 1} Sintética`, `PESSOA ${i + 1} SINTETICA`]);
    // Pessoas: um óbito informado pelo SIM (com a observação) e uma inativação (com o motivo).
    await db.query(
      `UPDATE patients SET deceased_at = '2027-03-30 00:00', deceased_source = 'SIM', deceased_notes = 'Observação sintética', status = 'INATIVO', status_reason = 'Inativação sintética', status_changed_at = '2027-03-31 12:00' WHERE id = $1`,
      [pac[7]],
    );
    // Os campos codificados do cadastro: indígena com a etnia, estrangeira, escolaridade, trabalho, ocupação e situação de rua.
    await db.query(`UPDATE patients SET raca_cor = '05', etnia = '0105', nationality = '045', education = '10', work_situation = '07', occupation_cbo = '715505', homeless = true WHERE id = $1`, [pac[6]]);

    // A agenda da Policlínica e os dias dos agendamentos.
    await db.query(`INSERT INTO schedules (id, unit_id, professional_id, name, cbo, code) VALUES ($1, $2, $3, 'Cardiologia', '225120', 601)`, [S2, U2, MED]);
    for (const dia of ['2027-04-05', '2027-04-06', '2027-04-07', '2027-04-08'])
      await db.query(`INSERT INTO schedule_days (id, schedule_id, date, capacity, blocked, offered) VALUES ($1, $2, $3, 12, 0, 12)`, [id(), S2, dia]);
    // [código, dia, hora UTC, situação, remarcado de, digitado em]: 1 → 2 → 3 é a cadeia das remarcações (o 4, filho
    // mais antigo do 2 e cancelado, não é o fim); 5 faltou; 6 cancelado; 7 atendido sem atendimento realizado; 8 agendado.
    const agendamentos: [number, string, string, string, number | null, string][] = [
      [1, '2027-04-05', '11:00', 'REMARCADO', null, '2027-04-01 10:00'],
      [2, '2027-04-06', '11:00', 'REMARCADO', 1, '2027-04-02 10:00'],
      [4, '2027-04-06', '12:00', 'CANCELADO', 2, '2027-04-03 09:00'],
      [3, '2027-04-07', '11:00', 'ATENDIDO', 2, '2027-04-03 10:00'],
      [5, '2027-04-05', '12:00', 'FALTOU', null, '2027-04-01 10:00'],
      [6, '2027-04-05', '13:00', 'CANCELADO', null, '2027-04-01 10:00'],
      [7, '2027-04-05', '14:00', 'ATENDIDO', null, '2027-04-01 10:00'],
      [8, '2027-04-08', '11:00', 'AGENDADO', null, '2027-04-01 10:00'],
    ];
    for (const [n, dia, hora, situacao, de, digitado] of agendamentos)
      await db.query(
        `INSERT INTO appointments (id, code, schedule_id, unit_id, requesting_unit_id, patient_id, professional_id, date, starts_at, ends_at, seat, kind, status, channel, created_by, rescheduled_from_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamp, $9::timestamp + interval '20 minutes', 1, 'PRIMEIRA_CONSULTA', $10, 'RECEPCAO', $11, $12, $13)`,
        [A[n], n, S2, U2, U1, pac[n <= 4 ? 0 : n - 4], MED, dia, `${dia} ${hora}`, situacao, REC, de === null ? null : A[de], digitado],
      );

    const atendimento = (
      e: string,
      campos: { unidade: string; paciente: string; situacao: string; agendamento?: string; academico?: string; encerradoPor?: string; dataPassada?: string; inicio?: string; lancado?: string },
    ) =>
      db.query(
        `INSERT INTO encounters (id, unit_id, patient_id, kind, status, appointment_id, responsible_id, academic_id, started_at, ended_at, ended_by, late_entry_reason, created_by, created_at)
         VALUES ($1, $2, $3, 'AMBULATORIAL', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          e,
          campos.unidade,
          campos.paciente,
          campos.situacao,
          campos.agendamento ?? null,
          MED,
          campos.academico ?? null,
          campos.inicio ?? '2027-04-01 13:00',
          campos.situacao === 'ENCERRADO' ? mais20(campos.inicio ?? '2027-04-01 13:00') : null,
          campos.encerradoPor ?? null,
          campos.dataPassada ?? null,
          REC,
          campos.lancado ?? campos.inicio ?? '2027-04-01 13:00',
        ],
      );
    const registro = (
      e: string,
      campos: { autor?: string; tipo?: string; status?: string; academico?: string; enviado?: string; devolvido?: string; validadoPor?: string; assinado?: string; procedimentos?: unknown[] },
    ) =>
      db.query(
        `INSERT INTO clinical_notes (id, encounter_id, author_id, role, cbo, kind, status, signed_at, updated_at, academic_id, submitted_at, returned_at, returned_by, return_comment, validated_by, data)
         VALUES ($1, $2, $3, $4, '225125', $5, $6, $7, now(), $8, $9, $10, $11, $12, $13, $14)`,
        [
          id(),
          e,
          campos.autor ?? MED,
          (campos.autor ?? MED) === ACA ? 'ACADEMICO' : 'MEDICO',
          campos.tipo ?? 'SOAP',
          campos.status ?? 'ASSINADO',
          (campos.status ?? 'ASSINADO') === 'ASSINADO' ? (campos.assinado ?? '2027-04-01 13:30') : null,
          campos.academico ?? null,
          campos.enviado ?? null,
          campos.devolvido ?? null,
          campos.devolvido ? MED : null,
          campos.devolvido ? 'Comentário sintético do preceptor' : null,
          campos.validadoPor ?? null,
          JSON.stringify(campos.procedimentos ? { procedimentos: campos.procedimentos } : {}),
        ],
      );
    // A origem dos encaminhamentos (UBS Centro), realizada.
    await atendimento(E.origem!, { unidade: U1, paciente: pac[0]!, situacao: 'ENCERRADO', encerradoPor: MED });
    await registro(E.origem!, { procedimentos: [{ codigo: '0301010064', quantidade: 1 }] });
    // O agendamento 3 (fim da cadeia) atendido e realizado; o 7, encerrado só com o atestado (não realizado).
    await atendimento(E.a3!, { unidade: U2, paciente: pac[0]!, situacao: 'ENCERRADO', agendamento: A[3], encerradoPor: MED, inicio: '2027-04-07 11:05' });
    await registro(E.a3!, { assinado: '2027-04-07 14:00' });
    await atendimento(E.a7!, { unidade: U2, paciente: pac[3]!, situacao: 'ENCERRADO', agendamento: A[7], inicio: '2027-04-05 14:05' });
    await registro(E.a7!, { tipo: 'ATESTADO' });
    // O acadêmico: enviado ao preceptor (encerrado por ele); devolvido para correção; validado (com os procedimentos:
    // a quantidade 0 conta 1 e o item sem código não conta); e conduzindo, sem registro ainda.
    await atendimento(E.aguardando!, { unidade: U1, paciente: pac[1]!, situacao: 'ENCERRADO', academico: ACA, encerradoPor: ACA });
    await registro(E.aguardando!, { autor: ACA, status: 'RASCUNHO', academico: ACA, enviado: '2027-04-01 13:15' });
    await atendimento(E.devolvido!, { unidade: U1, paciente: pac[2]!, situacao: 'ENCERRADO', academico: ACA, encerradoPor: ACA });
    await registro(E.devolvido!, { autor: ACA, status: 'RASCUNHO', academico: ACA, enviado: '2027-04-01 13:15', devolvido: '2027-04-01 15:00' });
    await atendimento(E.validado!, { unidade: U1, paciente: pac[3]!, situacao: 'ENCERRADO', academico: ACA, encerradoPor: ACA });
    await registro(E.validado!, {
      academico: ACA,
      enviado: '2027-04-01 13:15',
      validadoPor: MED,
      assinado: '2027-04-01 16:00',
      procedimentos: [{ codigo: '0301010064', quantidade: 2 }, { codigo: '0301100039', quantidade: 0 }, { quantidade: 5 }],
    });
    await atendimento(E.conduzindo!, { unidade: U1, paciente: pac[4]!, situacao: 'EM_ATENDIMENTO', academico: ACA });
    // Registrado com data passada (o motivo não entra na view), dois dias depois de acontecer.
    await atendimento(E.dataPassada!, { unidade: U1, paciente: pac[5]!, situacao: 'ENCERRADO', encerradoPor: MED, dataPassada: 'Data passada sintética', inicio: '2027-03-29 13:00', lancado: '2027-03-31 09:00' });
    await registro(E.dataPassada!, { assinado: '2027-03-31 09:10', procedimentos: [{ codigo: '0301010064', quantidade: 3 }] });
    // Importado do sistema anterior (o sistema e o código de lá não entram na view; só o "importado").
    await db.query(
      `INSERT INTO encounters (id, unit_id, patient_id, kind, status, responsible_id, started_at, ended_at, created_by, created_at, legacy_source, legacy_code)
       VALUES ($1, $2, $3, 'AMBULATORIAL', 'ENCERRADO', $4, '2027-03-15 13:00', '2027-03-15 13:20', $5, '2027-03-15 13:00', 'TESTE', 'AT-9')`,
      [E.importado, U1, pac[6], MED, REC],
    );

    // O destino interno (a cardiologia da Policlínica); o externo é a cardiologia do catálogo da 0038.
    await db.query(
      `INSERT INTO referral_destinations (id, code, name, kind, route, cbo, unit_id, slot_type, instructions) VALUES ($1, 'CARDIO_POL', 'Cardiologia da Policlínica', 'ESPECIALIDADE', 'INTERNO', '225120', $2, 'PRIMEIRA_CONSULTA', 'Orientação sintética')`,
      [DESTINO_INTERNO, U2],
    );
    const externo = (await db.query(`SELECT id, code FROM referral_destinations WHERE code = 'CARDIOLOGIA'`)).rows[0] as { id: string; code: string };
    const encaminhar = (n: number, campos: Record<string, unknown>) => {
      const valores = {
        id: RF[n],
        code: n,
        protocol: `ENC-2027-${String(n).padStart(6, '0')}`,
        patient_id: pac[0],
        encounter_id: E.origem,
        unit_id: U1,
        requester_id: MED,
        requester_cbo: '225125',
        priority: 'AMARELA',
        reason: `Motivo sintético ${n}`,
        criteria: [`Critério sintético ${n}`],
        cid: 'I10',
        created_by: MED,
        created_at: `2027-04-01 13:${String(10 + n).padStart(2, '0')}`,
        ...(campos.route === 'INTERNO'
          ? { destination_id: DESTINO_INTERNO, destination_name: 'Cardiologia da Policlínica', cbo: '225120' }
          : { destination_id: externo.id, destination_name: 'Cardiologia', cbo: '225120' }),
        ...campos,
      };
      const colunas = Object.keys(valores);
      return db.query(`INSERT INTO referrals (${colunas.join(', ')}) VALUES (${colunas.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(valores));
    };
    // Internos agendados: 1 (a cadeia 1 → 2 → 3, realizado), 5 (faltou), 6 (cancelado), 7 (atendido sem realizado), 8.
    await encaminhar(1, { route: 'INTERNO', status: 'AGENDADO', appointment_id: A[1], priority: 'VERMELHA' });
    await encaminhar(2, { route: 'INTERNO', status: 'AGENDADO', appointment_id: A[5] });
    await encaminhar(3, { route: 'INTERNO', status: 'AGENDADO', appointment_id: A[6] });
    await encaminhar(4, { route: 'INTERNO', status: 'AGENDADO', appointment_id: A[7] });
    await encaminhar(5, { route: 'INTERNO', status: 'AGENDADO', appointment_id: A[8] });
    await encaminhar(6, { route: 'INTERNO', status: 'AGUARDANDO_VAGA', priority: 'AZUL', protocol_issues: ['Pendência sintética'] });
    // Externos: marcado fora; realizado; com a contrarreferência; cancelado.
    await encaminhar(7, { route: 'EXTERNO', status: 'AGENDADO', external_scheduled_at: '2027-04-20 13:00', external_place: 'Hospital Regional Sintético', external_code: 'REG-123' });
    await encaminhar(8, { route: 'EXTERNO', status: 'REALIZADO', external_scheduled_at: '2027-04-20 13:00', performed_at: '2027-04-21 15:00' });
    await encaminhar(9, { route: 'EXTERNO', status: 'CONTRARREFERENCIA', performed_at: '2027-04-21 15:00', counter_referral_at: '2027-04-25 10:00', counter_referral: 'Contrarreferência sintética' });
    await encaminhar(10, { route: 'EXTERNO', status: 'CANCELADO', cancelled_at: '2027-04-02 10:00', cancelled_by: REC, cancel_reason: 'Cancelamento sintético' });
    // Importado do sistema anterior: sem atendimento de origem nem profissional, interno "agendado" sem o agendamento.
    await encaminhar(11, {
      route: 'INTERNO',
      status: 'AGENDADO',
      encounter_id: null,
      requester_id: null,
      requester_cbo: null,
      created_by: null,
      legacy_source: 'TESTE',
      legacy_code: 'ENC-9',
      legacy_data: JSON.stringify({ observacao: 'legado sintético' }),
    });

    antes = await retrato();
    pessoasAntes = (await db.query(`SELECT * FROM bi.rel_pessoas ORDER BY id`)).rows;
    atendimentosAntes = (await db.query(`SELECT * FROM bi.rel_atendimentos ORDER BY id`)).rows;
    // A 0040 sozinha (o retrato de depois é o dela); as posteriores, quando houver, vêm em seguida, como na publicação.
    await aplicar(loadMigrations('tenant').find((x) => x.name === MIGRACAO)!);
    depois = await retrato();
    aplicadas = [MIGRACAO, ...(await applyMigrations(conexao, 'tenant', { fuso: FUSO }))];
  }, 180_000);

  afterAll(async () => {
    await db?.end();
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
  });

  it('aplica a 0040 e não muda tabela, coluna, índice, restrição nem linha', () => {
    expect(aplicadas).toEqual(DA_0040_EM_DIANTE);
    expect(depois.retrato).toEqual(antes.retrato);
    expect(depois.estrutura).toEqual(antes.estrutura);
  });

  it('refaz só as views de pessoas e atendimentos (as colunas de antes na mesma ordem, as novas no fim) e cria a dos encaminhamentos', () => {
    const porNome = (vs: View[]) => Object.fromEntries(vs.map((v) => [v.nome, v]));
    const a = porNome(antes.views);
    const d = porNome(depois.views);
    expect(Object.keys(d).filter((n) => !a[n])).toEqual(['rel_referencias']);
    expect(Object.keys(a).filter((n) => !d[n])).toEqual([]);
    expect(Object.keys(a).filter((n) => d[n]!.definicao !== a[n]!.definicao)).toEqual(MUDAM);
    for (const n of MUDAM) expect(d[n]!.colunas.slice(0, a[n]!.colunas.length), n).toEqual(a[n]!.colunas);
    expect(Object.fromEntries(MUDAM.map((n) => [n, d[n]!.colunas.slice(a[n]!.colunas.length)]))).toEqual({
      rel_atendimentos: [
        'situacao_tela text',
        'realizado_em timestamp(3) without time zone',
        'encerrado_por_id uuid',
        'encerrado_por_nome text',
        'academico_id uuid',
        'academico_nome text',
        'revisao_preceptor text',
        'validado_por_id uuid',
        'validado_por_nome text',
        'validado_em timestamp(3) without time zone',
        'lancado_em timestamp(3) without time zone',
        'data_passada boolean',
        'procedimentos integer',
        'importado boolean',
        'agenda_id uuid',
        'agenda_nome text',
        'agenda_numero integer',
        'agenda_codigo text',
      ],
      rel_pessoas: [
        'fonte_obito character varying(20)',
        'situacao_alterada_em timestamp(3) without time zone',
        'etnia text',
        'nacionalidade text',
        'escolaridade text',
        'situacao_trabalho text',
        'ocupacao text',
        'situacao_rua boolean',
      ],
    });
    expect(d.rel_referencias!.colunas).toEqual([
      'id uuid',
      'codigo_numero integer',
      'protocolo character varying(20)',
      'encaminhado_em timestamp(3) without time zone',
      'destino_id uuid',
      'destino character varying(80)',
      'destino_chave text',
      'destino_codigo character varying(30)',
      'tipo_destino character varying(13)',
      'via character varying(7)',
      'cbo text',
      'unidade_destino_id uuid',
      'unidade_destino_nome text',
      'unidade_destino_cnes text',
      'unidade_destino_codigo character varying',
      'prioridade character varying(8)',
      'situacao character varying',
      'unidade_solicitante_id uuid',
      'unidade_solicitante_nome text',
      'unidade_solicitante_cnes text',
      'unidade_solicitante_codigo character varying',
      'profissional_solicitante_id uuid',
      'profissional_solicitante_nome text',
      'profissional_solicitante_codigo character varying(60)',
      'cbo_solicitante text',
      'paciente_id uuid',
      'paciente_nome text',
      'paciente_nome_chave text',
      'paciente_nome_social_chave text',
      'paciente_codigo character varying(40)',
      'paciente_cpf text',
      'paciente_cns text',
      'paciente_sexo text',
      'paciente_data_nascimento date',
      'paciente_municipio text',
      'paciente_municipio_chave text',
      'paciente_uf text',
      'cid character varying(5)',
      'agendado_para timestamp(3) without time zone',
      'local_externo text',
      'local_externo_chave text',
      'codigo_externo character varying(40)',
      'agendamento_id uuid',
      'agendamento_numero integer',
      'agendamento_codigo text',
      'atendimento_origem_id uuid',
      'atendimento_origem_numero integer',
      'atendimento_origem_codigo text',
      'realizado_em timestamp without time zone',
      'contrarreferencia_em timestamp(3) without time zone',
      'cancelado_em timestamp(3) without time zone',
      'cancelado_por_id uuid',
      'cancelado_por_nome text',
      'pendencia_protocolo boolean',
      'importado boolean',
      'registrado_por_id uuid',
      'registrado_por_nome text',
      'agenda_id uuid',
      'agenda_nome text',
      'agenda_numero integer',
      'agenda_codigo text',
      'profissional_agendamento_id uuid',
      'profissional_agendamento_nome text',
      'profissional_agendamento_codigo character varying(60)',
    ]);
    // Nenhuma coluna dos textos (motivo, critérios, pendências, contrarreferência, cancelamento, orientações, legado).
    const nomes = d.rel_referencias!.colunas.map((c) => c.split(' ')[0]);
    for (const proibida of ['motivo', 'criterios', 'reason', 'criteria', 'protocol_issues', 'counter_referral', 'cancel_reason', 'legacy_data', 'instructions', 'orientacoes']) expect(nomes).not.toContain(proibida);
    // Os comentários: as três views refeitas ou novas e a da regulação, que no catálogo vira "Solicitações à regulação".
    expect(d.rel_referencias!.comentario).toMatch(/^Relatórios, fonte referencias \(Encaminhamentos da entrega 3\)/);
    expect(d.rel_atendimentos!.comentario).toMatch(/acadêmico, a revisão do preceptor, os procedimentos, o importado e a agenda/);
    expect(d.rel_pessoas!.comentario).toMatch(/fonte do óbito, a mudança da situação e os campos codificados do cadastro/);
    expect(d.rel_encaminhamentos!.comentario).toMatch(/Solicitações à regulação/);
    expect(d.rel_encaminhamentos!.definicao).toBe(a.rel_encaminhamentos!.definicao);
  });

  it('pessoas e atendimentos: as linhas e as colunas de antes iguais', async () => {
    const pessoas = (await db.query(`SELECT * FROM bi.rel_pessoas ORDER BY id`)).rows;
    const novasDaPessoa = ['fonte_obito', 'situacao_alterada_em', 'etnia', 'nacionalidade', 'escolaridade', 'situacao_trabalho', 'ocupacao', 'situacao_rua'];
    expect(pessoas.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !novasDaPessoa.includes(k))))).toEqual(pessoasAntes);
    const novas = [
      'situacao_tela',
      'realizado_em',
      'encerrado_por_id',
      'encerrado_por_nome',
      'academico_id',
      'academico_nome',
      'revisao_preceptor',
      'validado_por_id',
      'validado_por_nome',
      'validado_em',
      'lancado_em',
      'data_passada',
      'procedimentos',
      'importado',
      'agenda_id',
      'agenda_nome',
      'agenda_numero',
      'agenda_codigo',
    ];
    const atendimentos = (await db.query(`SELECT * FROM bi.rel_atendimentos ORDER BY id`)).rows;
    expect(atendimentos.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !novas.includes(k))))).toEqual(atendimentosAntes);
  });

  it('pessoas: a fonte do óbito e quando a situação mudou, sem a observação nem o motivo', async () => {
    const r = await db.query(`SELECT fonte_obito, to_char(situacao_alterada_em, 'YYYY-MM-DD HH24:MI') AS alterada, situacao_cadastro FROM bi.rel_pessoas WHERE id = $1`, [pac[7]]);
    expect(r.rows).toEqual([{ fonte_obito: 'SIM', alterada: '2027-03-31 12:00', situacao_cadastro: 'INATIVO' }]);
    expect((await db.query(`SELECT count(*)::int AS n FROM bi.rel_pessoas WHERE fonte_obito IS NULL AND situacao_alterada_em IS NULL`)).rows[0].n).toBe(7);
  });

  it('pessoas: os campos codificados do cadastro (sem cadastro: brasileira, fora da situação de rua e o resto vazio)', async () => {
    const r = await db.query(`SELECT id, raca_cor, etnia, nacionalidade, escolaridade, situacao_trabalho, ocupacao, situacao_rua FROM bi.rel_pessoas ORDER BY nome`);
    const { id: _id, ...codificada } = r.rows.find((x) => x.id === pac[6])!;
    expect(codificada).toEqual({ raca_cor: '05', etnia: '0105', nacionalidade: '045', escolaridade: '10', situacao_trabalho: '07', ocupacao: '715505', situacao_rua: true });
    const vazio = { etnia: null, nacionalidade: '010', escolaridade: null, situacao_trabalho: null, ocupacao: null, situacao_rua: false };
    for (const x of r.rows.filter((y) => y.id !== pac[6]))
      expect({ etnia: x.etnia, nacionalidade: x.nacionalidade, escolaridade: x.escolaridade, situacao_trabalho: x.situacao_trabalho, ocupacao: x.ocupacao, situacao_rua: x.situacao_rua }).toEqual(vazio);
  });

  it('atendimentos: a situação da tela, o acadêmico, a revisão do preceptor, o lançamento e os procedimentos', async () => {
    const r = await db.query(
      `SELECT id, situacao, situacao_tela, to_char(realizado_em, 'YYYY-MM-DD HH24:MI') AS realizado_em, encerrado_por_nome, academico_nome, revisao_preceptor, validado_por_nome,
              to_char(validado_em, 'YYYY-MM-DD HH24:MI') AS validado_em, to_char(lancado_em, 'YYYY-MM-DD HH24:MI') AS lancado_em, data_passada, procedimentos
       FROM bi.rel_atendimentos`,
    );
    const de = (k: string) => {
      const { id: _id, ...resto } = r.rows.find((x) => x.id === E[k])!;
      return resto;
    };
    const base = { encerrado_por_nome: null, academico_nome: null, validado_por_nome: null, validado_em: null, lancado_em: '2027-04-01 13:00', data_passada: false, procedimentos: 0 };
    expect(de('origem')).toEqual({
      ...base,
      situacao: 'ENCERRADO',
      situacao_tela: 'REALIZADO',
      realizado_em: '2027-04-01 13:30',
      encerrado_por_nome: 'Carla Teste Médica',
      revisao_preceptor: 'SEM_ACADEMICO',
      procedimentos: 1,
    });
    expect(de('a7')).toEqual({ ...base, situacao: 'ENCERRADO', situacao_tela: 'ENCERRADO_SEM_REGISTRO', realizado_em: null, revisao_preceptor: 'SEM_ACADEMICO', lancado_em: '2027-04-05 14:05' });
    expect(de('aguardando')).toEqual({
      ...base,
      situacao: 'ENCERRADO',
      situacao_tela: 'AGUARDANDO_PRECEPTOR',
      realizado_em: null,
      encerrado_por_nome: 'Bruno Teste Acadêmico',
      academico_nome: 'Bruno Teste Acadêmico',
      revisao_preceptor: 'AGUARDANDO_PRECEPTOR',
    });
    expect(de('devolvido')).toMatchObject({ situacao_tela: 'AGUARDANDO_PRECEPTOR', revisao_preceptor: 'DEVOLVIDO', realizado_em: null, validado_por_nome: null });
    expect(de('validado')).toEqual({
      ...base,
      situacao: 'ENCERRADO',
      situacao_tela: 'REALIZADO',
      realizado_em: '2027-04-01 16:00',
      encerrado_por_nome: 'Bruno Teste Acadêmico',
      academico_nome: 'Bruno Teste Acadêmico',
      revisao_preceptor: 'VALIDADO',
      validado_por_nome: 'Carla Teste Médica',
      validado_em: '2027-04-01 16:00',
      procedimentos: 3,
    });
    expect(de('conduzindo')).toMatchObject({ situacao_tela: 'EM_ATENDIMENTO', revisao_preceptor: 'COM_ACADEMICO', academico_nome: 'Bruno Teste Acadêmico', realizado_em: null });
    expect(de('dataPassada')).toMatchObject({ situacao_tela: 'REALIZADO', data_passada: true, lancado_em: '2027-03-31 09:00', procedimentos: 3, revisao_preceptor: 'SEM_ACADEMICO' });

    // O importado (só ele) e a agenda do agendamento (o atendimento sem agendamento fica sem agenda).
    const extras = (await db.query(`SELECT id, importado, agenda_id, agenda_nome, agenda_numero, agenda_codigo FROM bi.rel_atendimentos`)).rows;
    expect(extras.filter((x) => x.importado).map((x) => x.id)).toEqual([E.importado]);
    const comAgenda = extras.filter((x) => x.agenda_id !== null);
    expect(comAgenda.map((x) => x.id).sort()).toEqual([E.a3, E.a7].sort());
    for (const x of comAgenda) expect(x).toMatchObject({ agenda_id: S2, agenda_nome: 'Cardiologia', agenda_numero: 601, agenda_codigo: '601' });
    expect(extras.filter((x) => x.agenda_id === null).every((x) => x.agenda_nome === null && x.agenda_codigo === null)).toBe(true);

    // A situação da tela é a de situacaoExibidaDoAtendimento, com os registros como a tela os lê.
    const notas = (await db.query(`SELECT encounter_id, kind, status::text AS status, submitted_at, returned_at, validated_by FROM clinical_notes`)).rows;
    const encontros = (await db.query(`SELECT id, status::text AS status FROM encounters`)).rows;
    for (const e of encontros) {
      const registros: RegistroDoAtendimento[] = notas
        .filter((n) => n.encounter_id === e.id)
        .map((n) => ({ tipo: n.kind, status: n.status, enviadoEm: n.submitted_at, devolvidoEm: n.returned_at, validadoPor: n.validated_by }));
      expect(r.rows.find((x) => x.id === e.id)!.situacao_tela, e.id).toBe(situacaoExibidaDoAtendimento({ situacao: e.status, registros }));
    }
  });

  it('encaminhamentos: a situação, a data e o agendamento que a tela mostra (o interno segue o fim da cadeia das remarcações)', async () => {
    const r = await db.query(
      `SELECT protocolo, via, tipo_destino, destino, destino_codigo, situacao, prioridade, unidade_destino_nome, unidade_destino_codigo, unidade_solicitante_nome, profissional_solicitante_nome, cbo, cbo_solicitante,
              to_char(agendado_para, 'YYYY-MM-DD HH24:MI') AS agendado_para, agendamento_codigo, atendimento_origem_codigo, to_char(realizado_em, 'YYYY-MM-DD HH24:MI') AS realizado_em,
              to_char(contrarreferencia_em, 'YYYY-MM-DD HH24:MI') AS contrarreferencia_em, to_char(cancelado_em, 'YYYY-MM-DD HH24:MI') AS cancelado_em, cancelado_por_nome,
              local_externo, codigo_externo, pendencia_protocolo, importado, registrado_por_nome, cid, paciente_nome
       FROM bi.rel_referencias ORDER BY codigo_numero`,
    );
    const linha = (x: Record<string, unknown>) =>
      [x.protocolo, x.via, x.situacao, x.unidade_destino_codigo ?? '-', x.agendado_para ?? '-', x.agendamento_codigo ?? '-', x.realizado_em ?? '-', x.contrarreferencia_em ?? '-', x.cancelado_em ?? '-'].join(' ');
    expect(r.rows.map(linha)).toEqual([
      'ENC-2027-000001 INTERNO REALIZADO POL 2027-04-07 11:00 3 2027-04-07 14:00 - -',
      'ENC-2027-000002 INTERNO NAO_COMPARECEU POL 2027-04-05 12:00 5 - - -',
      'ENC-2027-000003 INTERNO AGENDAMENTO_CANCELADO POL 2027-04-05 13:00 6 - - -',
      'ENC-2027-000004 INTERNO AGENDADO POL 2027-04-05 14:00 7 - - -',
      'ENC-2027-000005 INTERNO AGENDADO POL 2027-04-08 11:00 8 - - -',
      'ENC-2027-000006 INTERNO AGUARDANDO_VAGA - - - - - -',
      'ENC-2027-000007 EXTERNO AGENDADO - 2027-04-20 13:00 - - - -',
      'ENC-2027-000008 EXTERNO REALIZADO - 2027-04-20 13:00 - 2027-04-21 15:00 - -',
      'ENC-2027-000009 EXTERNO CONTRARREFERENCIA - - - 2027-04-21 15:00 2027-04-25 10:00 -',
      'ENC-2027-000010 EXTERNO CANCELADO - - - - - 2027-04-02 10:00',
      // O importado "agendado" sem o agendamento fica com a situação gravada (a tela também).
      'ENC-2027-000011 INTERNO AGENDADO - - - - - -',
    ]);
    const [primeiro] = r.rows;
    expect(primeiro).toMatchObject({
      tipo_destino: 'ESPECIALIDADE',
      destino: 'Cardiologia da Policlínica',
      destino_codigo: 'CARDIO_POL',
      prioridade: 'VERMELHA',
      unidade_destino_nome: 'Policlínica Sul',
      unidade_solicitante_nome: 'UBS Centro',
      profissional_solicitante_nome: 'Carla Teste Médica',
      cbo: '225120',
      cbo_solicitante: '225125',
      registrado_por_nome: 'Carla Teste Médica',
      cid: 'I10',
      paciente_nome: 'Pessoa 1 Sintética',
      importado: false,
      pendencia_protocolo: false,
    });
    expect(r.rows.map((x) => x.atendimento_origem_codigo === null)).toEqual([...Array(10).fill(false), true]);
    expect(r.rows[6]).toMatchObject({ destino_codigo: 'CARDIOLOGIA', local_externo: 'Hospital Regional Sintético', codigo_externo: 'REG-123' });
    expect(r.rows[5]).toMatchObject({ pendencia_protocolo: true, prioridade: 'AZUL' });
    expect(r.rows[9]).toMatchObject({ cancelado_por_nome: 'Ana Teste Recepção' });
    expect(r.rows[10]).toMatchObject({ importado: true, profissional_solicitante_nome: null, registrado_por_nome: null });

    // A agenda e o profissional do agendamento do interno (o do fim da cadeia), como a lista e o detalhe da tela mostram.
    const agenda = (await db.query(`SELECT agenda_nome, agenda_codigo, profissional_agendamento_nome FROM bi.rel_referencias ORDER BY codigo_numero`)).rows;
    const marcado = { agenda_nome: 'Cardiologia', agenda_codigo: '601', profissional_agendamento_nome: 'Carla Teste Médica' };
    const sem = { agenda_nome: null, agenda_codigo: null, profissional_agendamento_nome: null };
    expect(agenda).toEqual([...Array(5).fill(marcado), ...Array(6).fill(sem)]);

    // A situação é a de situacaoExibidaDoEncaminhamento, com o agendamento do fim da cadeia (o filho mais novo).
    const ags = (await db.query(`SELECT a.id, a.status::text AS situacao, a.rescheduled_from_id AS de, a.created_at, e.realized_at FROM appointments a LEFT JOIN encounters e ON e.appointment_id = a.id`)).rows;
    const fim = (inicio: string) => {
      let atual = ags.find((a) => a.id === inicio)!;
      for (let passo = 0; passo < 50; passo++) {
        const filhos = ags.filter((a) => a.de === atual.id).sort((x, y) => y.created_at - x.created_at);
        if (!filhos.length) break;
        atual = filhos[0]!;
      }
      return atual;
    };
    const gravados = (await db.query(`SELECT protocol, route, status, appointment_id FROM referrals ORDER BY code`)).rows;
    expect(r.rows.map((x) => x.situacao)).toEqual(
      gravados.map((g) => {
        const a = g.appointment_id ? fim(g.appointment_id) : null;
        return situacaoExibidaDoEncaminhamento({ via: g.route, situacao: g.status }, a ? { situacao: a.situacao as SituacaoAgendamento, realizado: a.realized_at !== null } : null);
      }),
    );
  });

  it('nenhuma view mostra os textos gravados (motivos, critérios, pendências, contrarreferência, cancelamento, comentários, observações)', async () => {
    for (const v of ['rel_referencias', 'rel_atendimentos', 'rel_pessoas']) {
      const texto = (await db.query(`SELECT coalesce(string_agg(row_to_json(r)::text, '|'), '') AS t FROM bi.${v} r`)).rows[0].t as string;
      expect(texto.length, v).toBeGreaterThan(0);
      for (const t of TEXTOS) expect(texto, `${v}: ${t}`).not.toContain(t);
    }
  });

  it('o papel do BI lê as views (com as colunas novas) e continua sem ler as tabelas', async () => {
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
      expect(await tentar(`SELECT protocolo, situacao, agendado_para, realizado_em FROM bi.rel_referencias`)).toEqual({ ok: true, n: 11 });
      expect(await tentar(`SELECT agenda_nome, profissional_agendamento_nome FROM bi.rel_referencias`)).toEqual({ ok: true, n: 11 });
      expect(await tentar(`SELECT situacao_tela, revisao_preceptor, procedimentos, importado, agenda_nome FROM bi.rel_atendimentos`)).toEqual({ ok: true, n: 9 });
      expect(await tentar(`SELECT fonte_obito, situacao_alterada_em, etnia, nacionalidade, escolaridade, situacao_trabalho, ocupacao, situacao_rua FROM bi.rel_pessoas`)).toEqual({ ok: true, n: 8 });
      expect(await tentar(`SELECT * FROM bi.rel_encaminhamentos`)).toEqual({ ok: true, n: 0 });
      for (const tabela of ['referrals', 'referral_destinations', 'clinical_notes', 'encounters', 'appointments']) expect(await tentar(`SELECT * FROM ${tabela}`), tabela).toEqual({ ok: false, code: '42501' });
    } finally {
      await c.end();
    }
  });
});

describe.runIf(enabled)('Migração 0040 do zero: todas as migrações num banco vazio', () => {
  const url = new URL(TEST_PG);
  const conexao = `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO_ZERO}`;

  beforeAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
    await comoSuperusuario(`CREATE DATABASE ${BANCO_ZERO} OWNER omni_app`);
  });
  afterAll(async () => {
    await comoSuperusuario(`DROP DATABASE IF EXISTS ${BANCO_ZERO} WITH (FORCE)`);
  });

  it('aplica da 0001 à última, com a 0040 depois da 0039 e as views prontas (vazias)', async () => {
    const todas = loadMigrations('tenant').map((m) => m.name);
    expect(await applyMigrations(conexao, 'tenant', { fuso: FUSO })).toEqual(todas);
    expect(todas.indexOf(MIGRACAO)).toBe(todas.indexOf('0039_relatorios_ag') + 1);
    for (const v of [...MUDAM, 'rel_referencias']) expect((await comoSuperusuario(`SELECT count(*)::int AS n FROM bi.${v}`, BANCO_ZERO)).rows[0].n, v).toBe(0);
    // De novo: nada a aplicar.
    expect(await applyMigrations(conexao, 'tenant', { fuso: FUSO })).toEqual([]);
  });
});
