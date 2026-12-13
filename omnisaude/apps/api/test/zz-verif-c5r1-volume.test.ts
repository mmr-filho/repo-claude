import 'reflect-metadata';
import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { completeCpf, localDateString, somarDias } from '@omnisaude/shared';
import { ROTULOS_SITUACAO_ENCAMINHAMENTO } from '@omnisaude/shared/relatorios';
import { writeFileSync } from 'node:fs';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';
import { binario, textoDoPdf } from './helpers/relatorios';

/**
 * Reverificação adversarial (c5r1, depois da correção: os campos novos de pessoas, atendimentos e encaminhamentos): desempenho das fontes novas no volume da UNIRG (um ano de uma unidade: uns 7 mil
 * agendamentos, 5 mil atendimentos com registro e procedimentos, 2 mil encaminhamentos com cadeias de remarcação),
 * gerado por SQL (sintético) sobre a demonstração, medido pela API (execução da tela e exportação).
 */
const enabled = await pgAvailable();
const SAIDA = '/tmp/claude-0/s/065726416307/scratchpad/fase1/construtor/reverificar-1';
const UBS = 'UBS Centro';

describe.runIf(enabled)('reverificação c5r1: desempenho no volume da UNIRG', () => {
  let t: TestApp;
  let db: TenantClient;
  let fuso = '';
  let hoje = '';
  const tk = { gestora: '', recepcao: '' };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const contagens: Record<string, number> = {};

  beforeAll(async () => {
    t = await startTestApp('zzc5r1vol');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    tk.gestora = await t.login('gestora', UBS, 'GESTOR');
    tk.recepcao = await t.login('recepcao', UBS, 'RECEPCAO');
    const staff = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!;
    const medica = (await db.user.findUniqueOrThrow({ where: { cpf: staff('medica').cpf } })).id;
    const academica = (await db.user.findUniqueOrThrow({ where: { cpf: staff('academica').cpf } })).id;
    const ubs = (await db.unit.findFirstOrThrow({ where: { name: UBS } })).id;
    // O destino interno da UBS (pela API) e um externo da 0038.
    const psi = await t
      .http()
      .post('/api/admin/users')
      .set(auth(tk.gestora))
      .send({ cpf: completeCpf('479920001'), name: 'Paula Psicologa Volume Teste', assignments: [{ unitId: ubs, role: 'MULTIPROFISSIONAL', cbo: '251510' }] });
    expect(psi.status, JSON.stringify(psi.body)).toBe(201);
    const ag = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({
        profissionalId: psi.body.user.id,
        cbo: '251510',
        nome: 'Psicologia do volume',
        horizonteDias: 30,
        grade: {
          vigenciaDe: hoje,
          vigenciaAte: null,
          turnos: [0, 1, 2, 3, 4, 5, 6].map((d) => ({
            diaSemana: d,
            inicio: '07:00',
            fim: '18:00',
            modo: 'HORA_MARCADA',
            duracaoMin: 30,
            vagasPorHorario: 1,
            fichas: null,
            cotas: [{ tipo: 'PRIMEIRA_CONSULTA', cota: null }],
            reservas: [],
          })),
        },
      });
    expect(ag.status, JSON.stringify(ag.body)).toBe(201);
    const dest = await t
      .http()
      .post('/api/encaminhamentos/destinos')
      .set(auth(tk.gestora))
      .send({ codigo: 'PSICOLOGIA_VOL', nome: 'Psicologia (volume)', tipo: 'SERVICO', via: 'INTERNO', cbo: '251510', unidadeId: ubs, tipoVaga: 'PRIMEIRA_CONSULTA' });
    expect(dest.status, JSON.stringify(dest.body)).toBe(201);
    const externo = (await db.referralDestination.findUniqueOrThrow({ where: { code: 'CARDIOLOGIA' } })).id;

    const url = new URL(TEST_PG);
    url.pathname = `/tenant_db_${t.slug.replace(/-/g, '_')}`;
    const c = new Client({ connectionString: url.toString() });
    await c.connect();
    try {
      await c.query('BEGIN');
      const v = { ubs, medica, academica, agenda: ag.body.id as string, prof: psi.body.user.id as string, interno: dest.body.id as string, externo };
      // Pessoas: 3 mil sintéticas (CPF nulo, nomes inventados), clonadas de uma da demonstração.
      await c.query(`
        INSERT INTO patients (${await colunas(c, 'patients', ['id', 'cpf', 'cns', 'name', 'name_key', 'legacy_source', 'legacy_code', 'legacy_data', 'merged_into_id'])}, id, name, name_key)
        SELECT ${await colunas(c, 'patients', ['id', 'cpf', 'cns', 'name', 'name_key', 'legacy_source', 'legacy_code', 'legacy_data', 'merged_into_id'], 'p.')}, gen_random_uuid(), 'Pessoa Volume ' || g, 'pessoa volume ' || g
        FROM (SELECT * FROM patients WHERE deceased_at IS NULL AND merged_into_id IS NULL ORDER BY created_at LIMIT 1) p, generate_series(1, 3000) g`);
      await c.query(`CREATE TEMP TABLE pv AS SELECT id, row_number() OVER (ORDER BY id) AS n FROM patients WHERE name LIKE 'Pessoa Volume %'`);
      // Os dias da agenda no ano (a grade só gerou do dia de hoje em diante).
      await c.query(
        `INSERT INTO schedule_days (id, schedule_id, date, capacity, blocked, offered, source)
         SELECT gen_random_uuid(), $1, d::date, 22, 0, 22, 'GRADE' FROM generate_series(current_date - 400, current_date + 60, interval '1 day') d
          WHERE NOT EXISTS (SELECT 1 FROM schedule_days s WHERE s.schedule_id = $1 AND s.date = d::date)`,
        [v.agenda],
      );
      // 7 mil agendamentos no ano (10% desmarcados, 10% faltas, os passados atendidos).
      await c.query(
        `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, created_at, date, seat, extra, requesting_unit_id, channel, updated_at,
                                   cancelled_at, cancel_reason, cancel_channel, cancelled_by, no_show_at, no_show_by, arrived_at, arrived_by)
         SELECT gen_random_uuid(), $1, $2, pv.id, $3, x.ts, x.ts + interval '30 minutes', 'PRIMEIRA_CONSULTA',
                (CASE WHEN g % 10 = 0 THEN 'CANCELADO' WHEN g % 10 = 1 THEN 'FALTOU' ELSE 'ATENDIDO' END)::"AppointmentStatus",
                $4, x.ts - interval '7 days', x.ts::date, 10000 + g, false, $2, 'RECEPCAO', x.ts,
                CASE WHEN g % 10 = 0 THEN x.ts - interval '1 day' END, CASE WHEN g % 10 = 0 THEN 'Desmarcado (volume)' END, CASE WHEN g % 10 = 0 THEN 'TELEFONE' END, CASE WHEN g % 10 = 0 THEN $4::uuid END,
                CASE WHEN g % 10 = 1 THEN x.ts + interval '3 hours' END, CASE WHEN g % 10 = 1 THEN $4::uuid END,
                CASE WHEN g % 10 >= 2 THEN x.ts END, CASE WHEN g % 10 >= 2 THEN $4::uuid END
           FROM generate_series(1, 7000) g
           JOIN pv ON pv.n = 1 + g % 3000
           CROSS JOIN LATERAL (SELECT date_trunc('day', now() AT TIME ZONE 'UTC') - (1 + g % 364) * interval '1 day' + interval '10 hours' + (g % 16) * interval '30 minutes' AS ts) x`,
        [v.agenda, v.ubs, v.prof, v.medica],
      );
      // 5 mil atendimentos encerrados: 4.500 da chegada, 500 avulsos; 10% com a acadêmica; 2% com data passada.
      await c.query(
        `INSERT INTO encounters (id, unit_id, patient_id, kind, status, appointment_id, responsible_id, outcome, started_at, ended_at, created_by, created_at, ended_by, academic_id, late_entry_reason)
         SELECT gen_random_uuid(), $1, a.patient_id, 'AMBULATORIAL', 'ENCERRADO', a.id, $2, 'ALTA', a.starts_at, a.starts_at + interval '20 minutes', $2,
                a.starts_at + CASE WHEN a.n % 50 = 7 THEN interval '2 days' ELSE interval '0' END, $2,
                CASE WHEN a.n % 10 = 3 THEN $3::uuid END, CASE WHEN a.n % 50 = 7 THEN 'Registrado depois (volume)' END
           FROM (SELECT id, patient_id, starts_at, row_number() OVER (ORDER BY starts_at, id) AS n FROM appointments WHERE schedule_id = $4 AND status = 'ATENDIDO') a
          WHERE a.n <= 4500`,
        [v.ubs, v.medica, v.academica, v.agenda],
      );
      await c.query(
        `INSERT INTO encounters (id, unit_id, patient_id, kind, status, responsible_id, outcome, started_at, ended_at, created_by, created_at, ended_by)
         SELECT gen_random_uuid(), $1, pv.id, 'AMBULATORIAL', 'ENCERRADO', $2, 'ALTA', x.ts, x.ts + interval '20 minutes', $2, x.ts, $2
           FROM generate_series(1, 500) g JOIN pv ON pv.n = 1 + (g * 7) % 3000
           CROSS JOIN LATERAL (SELECT date_trunc('day', now() AT TIME ZONE 'UTC') - (1 + g % 364) * interval '1 day' + interval '13 hours' AS ts) x`,
        [v.ubs, v.medica],
      );
      // 2 mil encaminhamentos no ano, de 2 em cada 5 atendimentos: 700 internos (35%) e 1.300 externos, em todas as situações.
      await c.query(
        `CREATE TEMP TABLE rb AS
         SELECT x.encounter_id, x.patient_id, x.started_at, row_number() OVER (ORDER BY x.started_at, x.encounter_id) AS m, gen_random_uuid() AS ag_id
           FROM (SELECT e.id AS encounter_id, e.patient_id, e.started_at, row_number() OVER (ORDER BY e.started_at, e.id) AS n
                   FROM encounters e WHERE e.unit_id = $1 AND e.created_by = $2 AND e.outcome = 'ALTA' AND e.kind = 'AMBULATORIAL') x
          WHERE x.n % 5 IN (1, 3)`,
        [v.ubs, v.medica],
      );
      // O interno agendado (m % 20 de 2 a 6) ganha o agendamento na agenda da psicologia: atendido (com o atendimento), faltou,
      // desmarcado ou agendado; m % 20 = 0 aguarda vaga e m % 20 = 1 foi cancelado.
      await c.query(
        `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, created_at, date, seat, extra, requesting_unit_id, channel, updated_at,
                                   cancelled_at, cancel_reason, cancel_channel, cancelled_by, no_show_at, no_show_by, arrived_at, arrived_by)
         SELECT rb.ag_id, $1, $2, rb.patient_id, $3, x.ts, x.ts + interval '30 minutes', 'PRIMEIRA_CONSULTA',
                (CASE WHEN rb.m % 20 IN (2, 3) THEN 'ATENDIDO' WHEN rb.m % 20 = 4 THEN 'FALTOU' WHEN rb.m % 20 = 5 THEN 'CANCELADO' ELSE 'AGENDADO' END)::"AppointmentStatus",
                $4, rb.started_at, x.ts::date, 20000 + rb.m, false, $2, 'ENCAMINHADO', x.ts,
                CASE WHEN rb.m % 20 = 5 THEN x.ts - interval '1 hour' END, CASE WHEN rb.m % 20 = 5 THEN 'Desmarcado (volume)' END, CASE WHEN rb.m % 20 = 5 THEN 'TELEFONE' END, CASE WHEN rb.m % 20 = 5 THEN $4::uuid END,
                CASE WHEN rb.m % 20 = 4 THEN x.ts + interval '3 hours' END, CASE WHEN rb.m % 20 = 4 THEN $4::uuid END,
                CASE WHEN rb.m % 20 IN (2, 3) THEN x.ts END, CASE WHEN rb.m % 20 IN (2, 3) THEN $4::uuid END
           FROM rb
           CROSS JOIN LATERAL (SELECT CASE WHEN rb.m % 20 = 6 THEN rb.started_at + interval '15 days'
                                           ELSE GREATEST(rb.started_at + interval '1 hour', LEAST(rb.started_at + interval '15 days', date_trunc('day', now() AT TIME ZONE 'UTC') - interval '1 day' + interval '11 hours')) END AS ts) x
          WHERE rb.m % 20 BETWEEN 2 AND 6`,
        [v.agenda, v.ubs, v.prof, v.medica],
      );
      await c.query(
        `INSERT INTO encounters (id, unit_id, patient_id, kind, status, appointment_id, responsible_id, outcome, started_at, ended_at, created_by, created_at, ended_by)
         SELECT gen_random_uuid(), a.unit_id, a.patient_id, 'AMBULATORIAL', 'ENCERRADO', a.id, $1, 'ALTA', a.starts_at, a.starts_at + interval '40 minutes', $1, a.starts_at, $1
           FROM appointments a JOIN rb ON rb.ag_id = a.id WHERE a.status = 'ATENDIDO'`,
        [v.prof],
      );
      // Um registro por atendimento, com 1 a 3 procedimentos: assinado; com a acadêmica, metade validada e metade aguardando.
      await c.query(
        `INSERT INTO clinical_notes (id, encounter_id, author_id, role, cbo, kind, subjective, assessment, data, status, signed_at, created_at, updated_at, academic_id, submitted_at, validated_by)
         SELECT gen_random_uuid(), e.id, e.autor, (CASE WHEN e.autor = $2 THEN 'ACADEMICO' WHEN e.autor = $1 THEN 'MEDICO' ELSE 'MULTIPROFISSIONAL' END)::"Role",
                CASE WHEN e.autor = $3 THEN '251510' ELSE '225125' END, 'SOAP', 'Subjetivo (volume)', 'Avaliação (volume)',
                jsonb_build_object('procedimentos', jsonb_build_array(jsonb_build_object('codigo', '0301100039', 'quantidade', 1 + e.n % 3))),
                (CASE WHEN e.autor = $2 THEN 'RASCUNHO' ELSE 'ASSINADO' END)::"NoteStatus",
                CASE WHEN e.autor = $2 THEN NULL ELSE e.ended_at END, e.started_at, e.ended_at,
                e.academic_id, CASE WHEN e.academic_id IS NOT NULL THEN e.started_at + interval '10 minutes' END,
                CASE WHEN e.academic_id IS NOT NULL AND e.autor = $1 THEN $1::uuid END
           FROM (SELECT id, academic_id, started_at, ended_at, n, CASE WHEN academic_id IS NOT NULL AND n % 2 = 0 THEN $2::uuid ELSE responsible_id END AS autor
                   FROM (SELECT id, academic_id, responsible_id, started_at, ended_at, row_number() OVER (ORDER BY id) AS n
                           FROM encounters WHERE unit_id = $4 AND created_by IN ($1, $3) AND outcome = 'ALTA' AND kind = 'AMBULATORIAL') y) e`,
        [v.medica, v.academica, v.prof, v.ubs],
      );
      await c.query(
        `INSERT INTO referrals (id, code, protocol, patient_id, encounter_id, unit_id, destination_id, destination_name, route, cbo, requester_id, requester_cbo, priority, reason, status, appointment_id,
                               external_scheduled_at, performed_at, counter_referral_at, counter_referral, cancelled_at, cancelled_by, cancel_reason, created_by, created_at, updated_at)
         SELECT gen_random_uuid(), s.code, 'ENC-' || to_char(s.criado, 'YYYY') || '-' || lpad(s.code::text, 6, '0'), s.patient_id, s.encounter_id, $1, s.destino, s.nome, s.via, s.cbo, $2, '225125',
                (ARRAY['VERMELHA','AMARELA','VERDE','AZUL'])[1 + s.m % 4], 'Motivo (volume)', s.situacao, s.agendamento,
                CASE WHEN s.via = 'EXTERNO' AND s.situacao IN ('AGENDADO','REALIZADO','CONTRARREFERENCIA') THEN s.criado + interval '20 days' END,
                CASE WHEN s.via = 'EXTERNO' AND s.situacao IN ('REALIZADO','CONTRARREFERENCIA') THEN s.criado + interval '20 days' END,
                CASE WHEN s.situacao = 'CONTRARREFERENCIA' THEN s.criado + interval '30 days' END, CASE WHEN s.situacao = 'CONTRARREFERENCIA' THEN 'Contrarreferência (volume)' END,
                CASE WHEN s.situacao = 'CANCELADO' THEN s.criado + interval '1 day' END, CASE WHEN s.situacao = 'CANCELADO' THEN $2::uuid END, CASE WHEN s.situacao = 'CANCELADO' THEN 'Cancelado (volume)' END,
                $2, s.criado, s.criado
           FROM (SELECT rb.m, nextval('referrals_code_seq')::int AS code, rb.patient_id, rb.encounter_id, rb.started_at AS criado,
                        CASE WHEN rb.m % 20 < 7 THEN 'INTERNO' ELSE 'EXTERNO' END AS via,
                        CASE WHEN rb.m % 20 < 7 THEN $3::uuid ELSE $4::uuid END AS destino,
                        CASE WHEN rb.m % 20 < 7 THEN 'Psicologia (volume)' ELSE 'Cardiologia' END AS nome,
                        CASE WHEN rb.m % 20 < 7 THEN '251510' ELSE '225120' END AS cbo,
                        CASE WHEN rb.m % 20 = 0 THEN 'AGUARDANDO_VAGA' WHEN rb.m % 20 = 1 THEN 'CANCELADO' WHEN rb.m % 20 < 7 THEN 'AGENDADO'
                             ELSE (ARRAY['EMITIDO','AGENDADO','REALIZADO','CONTRARREFERENCIA','CANCELADO'])[1 + rb.m % 5] END AS situacao,
                        CASE WHEN rb.m % 20 BETWEEN 2 AND 6 THEN rb.ag_id END AS agendamento
                   FROM rb) s`,
        [v.ubs, v.medica, v.interno, v.externo],
      );
      // As cadeias de remarcação: 200 internos remarcados uma vez e, deles, 50 duas vezes (o novo herda a situação final).
      const herdadas = ['status', 'cancelled_at', 'cancel_reason', 'cancel_channel', 'cancelled_by', 'no_show_at', 'no_show_by', 'arrived_at', 'arrived_by'];
      for (const [passo, fim] of [
        [1, `SELECT a.* FROM referrals r JOIN appointments a ON a.id = r.appointment_id WHERE a.status IN ('AGENDADO', 'FALTOU', 'CANCELADO') ORDER BY r.code LIMIT 200`],
        [2, `SELECT a.* FROM referrals r JOIN appointments p ON p.id = r.appointment_id JOIN appointments a ON a.rescheduled_from_id = p.id ORDER BY r.code LIMIT 50`],
      ] as const)
        await c.query(
          `WITH fim AS (${fim}), novos AS (
             INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, created_by, created_at, date, seat, extra, requesting_unit_id, channel, updated_at, rescheduled_from_id, ${herdadas.join(', ')})
             SELECT gen_random_uuid(), schedule_id, unit_id, patient_id, professional_id, starts_at + interval '7 days', ends_at + interval '7 days', kind, created_by, starts_at - interval '1 day', (starts_at + interval '7 days')::date,
                    50000 + ${passo} * 1000 + row_number() OVER (ORDER BY id), false, requesting_unit_id, 'ENCAMINHADO', updated_at, id,
                    status, cancelled_at + interval '7 days', cancel_reason, cancel_channel, cancelled_by, no_show_at + interval '7 days', no_show_by, arrived_at + interval '7 days', arrived_by
               FROM fim RETURNING rescheduled_from_id
           )
           UPDATE appointments SET status = 'REMARCADO', ${herdadas
             .slice(1)
             .map((x) => `${x} = NULL`)
             .join(', ')} WHERE id IN (SELECT rescheduled_from_id FROM novos)`,
        );
      await c.query('COMMIT');
      for (const tbl of ['patients', 'appointments', 'encounters', 'clinical_notes', 'referrals']) await c.query(`ANALYZE ${tbl}`);
      for (const [k, q] of Object.entries({
        agendamentos: `SELECT count(*)::int AS n FROM appointments WHERE unit_id = '${ubs}'`,
        atendimentos: `SELECT count(*)::int AS n FROM encounters WHERE unit_id = '${ubs}'`,
        registros: `SELECT count(*)::int AS n FROM clinical_notes`,
        encaminhamentos: `SELECT count(*)::int AS n FROM referrals`,
        internos: `SELECT count(*)::int AS n FROM referrals WHERE route = 'INTERNO'`,
        remarcados: `SELECT count(*)::int AS n FROM appointments WHERE rescheduled_from_id IS NOT NULL`,
        pessoas: `SELECT count(*)::int AS n FROM patients`,
      }))
        contagens[k] = (await c.query<{ n: number }>(q)).rows[0]!.n;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      await c.end();
    }
  }, 600_000);
  afterAll(async () => {
    await t?.close();
  });

  /** As colunas da tabela, menos as tiradas, como lista para o INSERT (com o prefixo no SELECT). */
  async function colunas(c: Client, tabela: string, menos: string[], prefixo = ''): Promise<string> {
    const r = await c.query<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [tabela]);
    return r.rows
      .map((x) => x.c)
      .filter((x) => !menos.includes(x))
      .map((x) => `${prefixo}"${x}"`)
      .join(', ');
  }

  it('as consultas das fontes novas, no ano, ficam longe dos limites (15 s na tela, 60 s na exportação)', async () => {
    expect(contagens.encaminhamentos).toBeGreaterThanOrEqual(1900);
    expect(contagens.agendamentos).toBeGreaterThanOrEqual(7000);
    expect(contagens.atendimentos).toBeGreaterThanOrEqual(5000);
    const ano = { tipo: 'absoluto', de: somarDias(hoje, -365), ate: hoje };
    const todosNovosRef = [
      'protocolo',
      'encaminhado_em',
      'destino',
      'destino_codigo',
      'tipo_destino',
      'via',
      'especialidade',
      'unidade_destino',
      'prioridade',
      'situacao',
      'unidade_solicitante',
      'profissional_solicitante',
      'cbo_solicitante',
      'paciente',
      'agendado_para',
      'local_externo',
      'codigo_externo',
      'agendamento_codigo',
      'atendimento_origem_codigo',
      'realizado_em',
      'contrarreferencia_em',
      'cancelado_em',
      'cancelado_por',
      'dias_ate_agendamento',
      'dias_ate_realizacao',
      'pendencia_protocolo',
      'importado',
      'registrado_por',
      'agenda',
      'agenda_codigo',
      'profissional_agendamento',
      'profissional_agendamento_codigo',
      'cbo',
    ];
    const padraoRef = ['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'agendado_para'].map((campo) => ({ campo }));
    const novosAte = ['atendimento_codigo', 'data', 'situacao_tela', 'realizado_em', 'encerrado_por', 'academico', 'revisao_preceptor', 'validado_por', 'validado_em', 'lancado_em', 'data_passada', 'procedimentos', 'importado', 'agenda', 'agenda_codigo'];
    const casos: [string, string, object, 'executar' | 'csv' | 'xlsx'][] = [
      ['referencias padrão, rede, página', tk.gestora, { v: 1, fonte: 'referencias', periodo: ano, colunas: padraoRef }, 'executar'],
      ['referencias todos os campos, rede, página', tk.gestora, { v: 1, fonte: 'referencias', periodo: ano, colunas: todosNovosRef.map((campo) => ({ campo })) }, 'executar'],
      [
        'referencias filtro situação, ordem agendado para',
        tk.gestora,
        { v: 1, fonte: 'referencias', periodo: ano, colunas: padraoRef, filtros: [{ campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'NAO_COMPARECEU'] }], ordenacao: [{ campo: 'agendado_para', direcao: 'desc' }] },
        'executar',
      ],
      ['referencias período pelo realizado em', tk.gestora, { v: 1, fonte: 'referencias', periodo: { ...ano, campo: 'realizado_em' }, colunas: padraoRef }, 'executar'],
      [
        'referencias sintético por destino e situação, com média de dias',
        tk.gestora,
        {
          v: 1,
          fonte: 'referencias',
          modo: 'sintetico',
          periodo: ano,
          agrupamentos: [{ campo: 'unidade_destino' }, { campo: 'situacao' }],
          totalizadores: [
            { id: 'n', funcao: 'contagem' },
            { id: 'pessoas', funcao: 'contagem_distinta', campo: 'paciente' },
            { id: 'dias', funcao: 'media', campo: 'dias_ate_agendamento' },
          ],
          totalGeral: true,
        },
        'executar',
      ],
      ['referencias todos os campos, rede, XLSX', tk.gestora, { v: 1, fonte: 'referencias', periodo: ano, colunas: todosNovosRef.map((campo) => ({ campo })) }, 'xlsx'],
      [
        'atendimentos campos novos, rede, página',
        tk.gestora,
        { v: 1, fonte: 'atendimentos', periodo: ano, colunas: novosAte.map((campo) => ({ campo })), ordenacao: [{ campo: 'validado_em', direcao: 'desc' }] },
        'executar',
      ],
      ['atendimentos campos novos, rede, CSV', tk.gestora, { v: 1, fonte: 'atendimentos', periodo: ano, colunas: novosAte.map((campo) => ({ campo })) }, 'csv'],
      [
        'atendimentos sintético por acadêmico e situação da tela, soma dos procedimentos',
        tk.gestora,
        {
          v: 1,
          fonte: 'atendimentos',
          modo: 'sintetico',
          periodo: ano,
          agrupamentos: [{ campo: 'revisao_preceptor' }, { campo: 'situacao_tela' }],
          totalizadores: [
            { id: 'n', funcao: 'contagem' },
            { id: 'proc', funcao: 'soma', campo: 'procedimentos' },
          ],
          totalGeral: true,
        },
        'executar',
      ],
      [
        'atendimentos sintético por agenda (campo novo), contagem e soma dos procedimentos',
        tk.gestora,
        {
          v: 1,
          fonte: 'atendimentos',
          modo: 'sintetico',
          periodo: ano,
          agrupamentos: [{ campo: 'agenda' }],
          totalizadores: [
            { id: 'n', funcao: 'contagem' },
            { id: 'proc', funcao: 'soma', campo: 'procedimentos' },
          ],
          totalGeral: true,
        },
        'executar',
      ],
      [
        'referencias sintético por profissional do agendamento e agenda (campos novos)',
        tk.gestora,
        { v: 1, fonte: 'referencias', modo: 'sintetico', periodo: ano, agrupamentos: [{ campo: 'profissional_agendamento' }, { campo: 'agenda' }], totalizadores: [{ id: 'n', funcao: 'contagem' }], totalGeral: true },
        'executar',
      ],
      [
        'pessoas campos codificados novos, rede',
        tk.gestora,
        { v: 1, fonte: 'pessoas', colunas: ['codigo', 'nome', 'etnia', 'nacionalidade', 'escolaridade', 'situacao_trabalho', 'ocupacao', 'situacao_rua'].map((campo) => ({ campo })) },
        'executar',
      ],
      ['pessoas campos codificados novos, rede, XLSX', tk.gestora, { v: 1, fonte: 'pessoas', colunas: ['codigo', 'nome', 'etnia', 'nacionalidade', 'escolaridade', 'situacao_trabalho', 'ocupacao', 'situacao_rua'].map((campo) => ({ campo })) }, 'xlsx'],
      ['pessoas sintético por escolaridade', tk.gestora, { v: 1, fonte: 'pessoas', modo: 'sintetico', agrupamentos: [{ campo: 'escolaridade' }], totalizadores: [{ id: 'n', funcao: 'contagem' }], totalGeral: true }, 'executar'],
    ];
    const tempos: Record<string, unknown>[] = [];
    for (const [nome, token, especificacao, como] of casos) {
      const inicio = performance.now();
      const r =
        como === 'executar'
          ? await t.http().post('/api/relatorios/executar').set(auth(token)).send({ especificacao })
          : await t.http().post('/api/relatorios/exportar').set(auth(token)).send({ especificacao, formato: como }).buffer(true).parse(binario);
      const ms = Math.round(performance.now() - inicio);
      tempos.push({ nome, status: r.status, ms, linhas: como === 'executar' ? r.body.totalLinhas : r.headers['x-total-rows'], erro: r.status === 200 ? null : r.body?.message ?? String(r.body).slice(0, 200) });
    }
    // A recepção pelo modelo compartilhado (escopo da unidade: a solicitante ou a do agendamento).
    const modelo = await t
      .http()
      .post('/api/relatorios/modelos')
      .set(auth(tk.gestora))
      .send({ nome: 'Volume c5r1', especificacao: { v: 1, fonte: 'referencias', periodo: ano, colunas: todosNovosRef.map((campo) => ({ campo })) }, compartilhado: true });
    expect(modelo.status, JSON.stringify(modelo.body)).toBe(201);
    {
      const inicio = performance.now();
      const r = await t.http().post(`/api/relatorios/modelos/${modelo.body.id}/executar`).set(auth(tk.recepcao)).send({});
      tempos.push({ nome: 'referencias todos os campos, unidade (recepção, modelo)', status: r.status, ms: Math.round(performance.now() - inicio), linhas: r.body.totalLinhas });
    }
    writeFileSync(`${SAIDA}/volume.json`, JSON.stringify({ contagens, tempos }, null, 1));
    expect(tempos.filter((x) => x.status !== 200)).toEqual([]);
    expect(tempos.filter((x) => (x.ms as number) > (String(x.nome).match(/XLSX|CSV/) ? 60_000 : 15_000))).toEqual([]);
  }, 600_000);
  it('no volume, a contagem por situação e a soma dos procedimentos batem com as tabelas', async () => {
    const ano = { tipo: 'absoluto', de: somarDias(hoje, -365), ate: hoje };
    const url = new URL(TEST_PG);
    url.pathname = `/tenant_db_${t.slug.replace(/-/g, '_')}`;
    const c = new Client({ connectionString: url.toString() });
    await c.connect();
    let porSituacao: Record<string, number> = {};
    let procedimentos = 0;
    let atendimentos = 0;
    try {
      // A situação da tela, das tabelas: o interno agendado segue o fim da cadeia das remarcações (o filho mais novo).
      const r = await c.query<{ situacao: string; n: number }>(
        `WITH RECURSIVE cad AS (
           SELECT r.id AS ref, r.appointment_id AS ag, 0 AS passo FROM referrals r WHERE r.route = 'INTERNO' AND r.status = 'AGENDADO' AND r.appointment_id IS NOT NULL
           UNION ALL
           SELECT cad.ref, (SELECT y.id FROM appointments y WHERE y.rescheduled_from_id = cad.ag ORDER BY y.created_at DESC, y.id DESC LIMIT 1), cad.passo + 1
             FROM cad WHERE cad.passo < 50 AND EXISTS (SELECT 1 FROM appointments y WHERE y.rescheduled_from_id = cad.ag)
         ), fim AS (SELECT DISTINCT ON (ref) ref, ag FROM cad ORDER BY ref, passo DESC)
         SELECT CASE WHEN f.ag IS NULL THEN r.status
                     WHEN a.status = 'ATENDIDO' THEN CASE WHEN e.realized_at IS NOT NULL THEN 'REALIZADO' ELSE 'AGENDADO' END
                     WHEN a.status = 'FALTOU' THEN 'NAO_COMPARECEU'
                     WHEN a.status = 'CANCELADO' THEN 'AGENDAMENTO_CANCELADO'
                     ELSE 'AGENDADO' END AS situacao, count(*)::int AS n
           FROM referrals r LEFT JOIN fim f ON f.ref = r.id LEFT JOIN appointments a ON a.id = f.ag LEFT JOIN encounters e ON e.appointment_id = a.id
          WHERE (r.created_at AT TIME ZONE 'UTC' AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date
          GROUP BY 1`,
        [fuso, ano.de, ano.ate],
      );
      porSituacao = Object.fromEntries(r.rows.map((x) => [x.situacao, x.n]));
      // Os procedimentos dos registros assinados dos atendimentos (sem o cancelado) com a data no período.
      const p = await c.query<{ soma: number; n: number }>(
        `SELECT coalesce(sum((SELECT coalesce(sum(CASE WHEN pr->>'quantidade' ~ '^[0-9]+$' AND (pr->>'quantidade')::int BETWEEN 1 AND 999 THEN (pr->>'quantidade')::int ELSE 1 END), 0)
                                FROM clinical_notes cn, jsonb_array_elements(CASE WHEN jsonb_typeof(cn.data->'procedimentos') = 'array' THEN cn.data->'procedimentos' ELSE '[]'::jsonb END) pr
                               WHERE cn.encounter_id = e.id AND cn.status = 'ASSINADO' AND jsonb_typeof(pr->'codigo') = 'string')), 0)::int AS soma, count(*)::int AS n
           FROM encounters e WHERE e.status <> 'CANCELADO' AND (e.started_at AT TIME ZONE 'UTC' AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date`,
        [fuso, ano.de, ano.ate],
      );
      procedimentos = p.rows[0]!.soma;
      atendimentos = p.rows[0]!.n;
    } finally {
      await c.end();
    }
    const sit = await t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(tk.gestora))
      .send({ especificacao: { v: 1, fonte: 'referencias', modo: 'sintetico', periodo: ano, agrupamentos: [{ campo: 'situacao' }], totalizadores: [{ id: 'n', funcao: 'contagem' }], totalGeral: true } });
    expect(sit.status, JSON.stringify(sit.body)).toBe(200);
    const daApi = Object.fromEntries((sit.body.linhas as { situacao: string; n: number }[]).map((x) => [x.situacao, x.n]));
    const proc = await t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(tk.gestora))
      .send({ especificacao: { v: 1, fonte: 'atendimentos', modo: 'sintetico', periodo: ano, totalizadores: [{ id: 'n', funcao: 'contagem' }, { id: 'proc', funcao: 'soma', campo: 'procedimentos' }], totalGeral: true } });
    expect(proc.status, JSON.stringify(proc.body)).toBe(200);
    const c2 = new Client({ connectionString: url.toString() });
    await c2.connect();
    let porAgenda: Record<string, number> = {};
    try {
      const r = await c2.query<{ agenda: string | null; n: number }>(
        `SELECT s.name AS agenda, count(*)::int AS n FROM encounters e LEFT JOIN appointments a ON a.id = e.appointment_id LEFT JOIN schedules s ON s.id = a.schedule_id
          WHERE e.status <> 'CANCELADO' AND (e.started_at AT TIME ZONE 'UTC' AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date GROUP BY 1`,
        [fuso, ano.de, ano.ate],
      );
      porAgenda = Object.fromEntries(r.rows.map((x) => [x.agenda ?? '(vazio)', x.n]));
    } finally {
      await c2.end();
    }
    const ag = await t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(tk.gestora))
      .send({ especificacao: { v: 1, fonte: 'atendimentos', modo: 'sintetico', periodo: ano, agrupamentos: [{ campo: 'agenda' }], totalizadores: [{ id: 'n', funcao: 'contagem' }], totalGeral: true } });
    expect(ag.status, JSON.stringify(ag.body)).toBe(200);
    const agApi = Object.fromEntries((ag.body.linhas as { agenda: string | null; n: number }[]).map((x) => [x.agenda ?? '(vazio)', x.n]));
    writeFileSync(`${SAIDA}/volume-exatidao.json`, JSON.stringify({ porSituacao, daApi, procedimentos, atendimentos, totalApi: proc.body.totalGeral, porAgenda, agApi }, null, 1));
    expect(agApi).toEqual(porAgenda);
    expect(daApi).toEqual(porSituacao);
    expect(proc.body.totalGeral).toEqual({ n: atendimentos, proc: procedimentos });
  }, 600_000);
});
