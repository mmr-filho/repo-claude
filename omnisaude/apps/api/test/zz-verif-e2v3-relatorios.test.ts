import { mkdirSync, writeFileSync } from 'node:fs';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { cnsFromBase, completeCpf, diaDaSemana, feriadoNacional, instanteLocal, localDateString, somarDias, type DetalheAgenda, type DetalheAgendamento, type TurnoDaGrade } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendamentosService } from '../src/modules/agenda/agendamentos.service';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { semSessao } from '../src/modules/agenda/eventos';
import { ManutencaoService } from '../src/modules/agenda/manutencao.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

/*
 * Verificação adversarial (e2v3, paridade com o legado e prontidão para os relatórios AG). Monta pela API uma massa
 * sintética no passado (o relógio da agenda simulado), roda as consultas de leitura dos AG02, AG03, AG04, AG05, AG07,
 * AG08 e AG09 sobre o modelo novo e confere os totais. Nomes inventados; CPF e CNS gerados com dígitos válidos.
 */

const enabled = await pgAvailable();
const SAIDA = process.env.ZZ_E2V3_SAIDA ?? '';
type Turno = Omit<TurnoDaGrade, 'id'>;
const SEMANA = [0, 1, 2, 3, 4, 5, 6];
const endereco = { cep: '77405070', street: 'Rua dos Relatorios', number: '33', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

// ─── As consultas de leitura dos AG ($1 de, $2 até, $3 unidade realizadora ou nulo, $4 fuso da instituição) ───────────

const AG04 = `
SELECT coalesce(u.legacy_code, u.cnes) AS unidade_codigo, u.name AS unidade, d.date::text AS data, s.code AS agenda_codigo, s.name AS agenda,
       coalesce(p.social_name, p.name) AS profissional, d.offered AS cotas,
       (SELECT count(*)::int FROM appointments a WHERE a.schedule_id = d.schedule_id AND a.date = d.date AND NOT a.extra
           AND a.status IN ('AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU')) AS utilizadas,
       (SELECT string_agg(coalesce(ru.legacy_code, ru.cnes) || '-' || ru.name || ' (' || r.quota || ')', ', ' ORDER BY ru.name)
          FROM schedule_day_requesters r JOIN units ru ON ru.id = r.requesting_unit_id WHERE r.day_id = d.id) AS unidades_solicitantes,
       d.closed_reason AS fechamento, d.source AS origem
  FROM schedule_days d
  JOIN schedules s ON s.id = d.schedule_id
  JOIN units u ON u.id = s.unit_id
  JOIN users p ON p.id = s.professional_id
 WHERE d.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR s.unit_id = $3::uuid) AND $4::text IS NOT NULL
 ORDER BY u.name, d.date, s.code`;

const AG07 = `
SELECT su.name AS unidade_solicitante, s.cbo AS especialidade, a.date::text AS data_agendada,
       count(*) FILTER (WHERE a.status NOT IN ('CANCELADO', 'REMARCADO'))::int AS qtde,
       count(*) FILTER (WHERE a.status = 'FALTOU')::int AS nao_executados,
       count(e.id) FILTER (WHERE a.status NOT IN ('CANCELADO', 'REMARCADO'))::int AS executados
  FROM appointments a
  JOIN schedules s ON s.id = a.schedule_id
  JOIN units su ON su.id = a.requesting_unit_id
  LEFT JOIN encounters e ON e.appointment_id = a.id
 WHERE a.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR a.unit_id = $3::uuid) AND $4::text IS NOT NULL
 GROUP BY su.name, s.cbo, a.date
 ORDER BY su.name, s.cbo, a.date`;

const AG02 = `
SELECT u.name AS unidade_realizadora, coalesce(pr.social_name, pr.name) AS profissional, s.cbo AS especialidade, s.code AS agenda_codigo,
       su.name AS unidade_solicitante,
       (SELECT r.number FROM patient_records r WHERE r.patient_id = a.patient_id AND r.unit_id = a.unit_id ORDER BY r.created_at, r.number LIMIT 1) AS prontuario,
       CASE WHEN a.ticket IS NULL THEN to_char((a.starts_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'HH24:MI') ELSE 'Ficha ' || a.ticket END AS horario,
       coalesce(pa.legacy_code || '-', '') || coalesce(pa.social_name, pa.name) AS paciente, a.date::text AS dt_agendada, pa.sex::text AS sexo,
       pa.birth_date::text AS dt_nasc, coalesce(pa.phone, pa.message_phone, pa.landline_phone) AS telefone,
       pa.city || ' - ' || pa.uf AS municipio,
       CASE WHEN cb.id IS NOT NULL THEN cb.cpf || '-' || coalesce(cb.social_name, cb.name)
            WHEN a.legacy_data ? 'usuario' THEN coalesce(a.legacy_data #>> '{usuario,cpf}', '') || '-' || coalesce(a.legacy_data #>> '{usuario,nome}', '')
            ELSE a.channel END AS usuario,
       to_char((a.created_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'YYYY-MM-DD') AS dt_digitacao, a.status::text AS situacao, a.code AS agendamento_codigo
  FROM appointments a
  JOIN schedules s ON s.id = a.schedule_id
  JOIN units u ON u.id = a.unit_id
  JOIN units su ON su.id = a.requesting_unit_id
  JOIN users pr ON pr.id = s.professional_id
  JOIN patients pa ON pa.id = a.patient_id
  LEFT JOIN users cb ON cb.id = a.created_by
 WHERE a.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR a.unit_id = $3::uuid) AND a.status NOT IN ('CANCELADO', 'REMARCADO')
 ORDER BY u.name, profissional, s.code, su.name, a.starts_at, a.seat NULLS LAST, a.code`;

const AG03 = `
SELECT a.date::text AS data, coalesce(pr.social_name, pr.name) AS profissional, u.name AS unidade_realizadora, a.code AS agendamento,
       su.name AS unidade_solicitante, coalesce(pa.legacy_code || '-', '') || coalesce(pa.social_name, pa.name) AS paciente, pa.sex::text AS sexo, pa.birth_date::text AS nascimento
  FROM appointments a
  JOIN schedules s ON s.id = a.schedule_id
  JOIN units u ON u.id = a.unit_id
  JOIN units su ON su.id = a.requesting_unit_id
  JOIN users pr ON pr.id = s.professional_id
  JOIN patients pa ON pa.id = a.patient_id
 WHERE a.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR a.unit_id = $3::uuid) AND a.status NOT IN ('CANCELADO', 'REMARCADO') AND $4::text IS NOT NULL
 ORDER BY a.date, profissional, u.name, a.code`;

const AG05 = `
SELECT a.date::text AS data, u.name AS unidade_realizadora, su.name AS unidade_solicitante,
       to_char((a.starts_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'HH24:MI') AS hora_inicial,
       to_char((a.ends_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'HH24:MI') AS hora_final,
       coalesce(pa.legacy_code || ' ', '') || coalesce(pa.social_name, pa.name) AS paciente, pa.sex::text AS sexo, pa.birth_date::text AS dt_nasc, a.extra AS encaixe
  FROM appointments a
  JOIN units u ON u.id = a.unit_id
  JOIN units su ON su.id = a.requesting_unit_id
  JOIN patients pa ON pa.id = a.patient_id
 WHERE a.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR a.unit_id = $3::uuid) AND a.status NOT IN ('CANCELADO', 'REMARCADO')
 ORDER BY a.date, u.name, su.name, a.schedule_id, a.starts_at, a.seat NULLS LAST, a.code`;

const AG08 = `
SELECT u.name AS unidade_realizadora, coalesce(pr.social_name, pr.name) AS profissional, s.cbo AS especialidade,
       to_char((ev.at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'YYYY-MM-DD') AS data_reagendamento, coalesce(pa.social_name, pa.name) AS paciente,
       to_char((a.starts_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'YYYY-MM-DD HH24:MI') AS anterior,
       to_char((n.starts_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'YYYY-MM-DD HH24:MI') AS nova,
       ev.kind AS tipo, ev.reason AS motivo, ev.channel AS canal,
       CASE WHEN us.id IS NOT NULL THEN us.cpf || '-' || coalesce(us.social_name, us.name) ELSE ev.channel END AS usuario
  FROM appointment_events ev
  JOIN appointments a ON a.id = ev.appointment_id
  LEFT JOIN appointments n ON n.id = (ev.data ->> 'para')::uuid
  JOIN schedules s ON s.id = a.schedule_id
  JOIN units u ON u.id = a.unit_id
  JOIN users pr ON pr.id = s.professional_id
  JOIN patients pa ON pa.id = a.patient_id
  LEFT JOIN users us ON us.id = ev.user_id
 WHERE ev.kind IN ('REMARCADO', 'REMANEJADO') AND ((ev.at AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $1::date AND $2::date
   AND ($3::uuid IS NULL OR a.unit_id = $3::uuid)
 ORDER BY u.name, profissional, ev.at`;

const AG09_DETALHE = `
SELECT u.name AS unidade_realizadora, coalesce(pr.social_name, pr.name) AS profissional, a.date::text AS data,
       coalesce(pa.social_name, pa.name) AS paciente, to_char((a.starts_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'HH24:MI') AS hora,
       s.code AS agenda_codigo, e.id AS atendimento, a.status::text AS situacao
  FROM appointments a
  JOIN schedules s ON s.id = a.schedule_id
  JOIN units u ON u.id = a.unit_id
  JOIN users pr ON pr.id = s.professional_id
  JOIN patients pa ON pa.id = a.patient_id
  LEFT JOIN encounters e ON e.appointment_id = a.id
 WHERE a.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR a.unit_id = $3::uuid) AND a.status NOT IN ('CANCELADO', 'REMARCADO')
 ORDER BY u.name, profissional, a.date, a.starts_at, a.code`;

const AG09_TOTAIS = `
WITH ag AS (
  SELECT a.unit_id, s.professional_id, a.date, count(*)::int AS agendados,
         count(*) FILTER (WHERE a.status = 'FALTOU' OR e.id IS NULL)::int AS nao_compareceram
    FROM appointments a JOIN schedules s ON s.id = a.schedule_id LEFT JOIN encounters e ON e.appointment_id = a.id
   WHERE a.date BETWEEN $1::date AND $2::date AND a.status NOT IN ('CANCELADO', 'REMARCADO') GROUP BY 1, 2, 3
), sem AS (
  SELECT e.unit_id, e.responsible_id AS professional_id, ((e.started_at AT TIME ZONE 'UTC') AT TIME ZONE $4)::date AS date, count(*)::int AS sem_agenda
    FROM encounters e
   WHERE e.appointment_id IS NULL AND ((e.started_at AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $1::date AND $2::date GROUP BY 1, 2, 3
)
SELECT u.name AS unidade_realizadora, coalesce(pr.social_name, pr.name, '(sem profissional)') AS profissional, coalesce(ag.date, sem.date)::text AS data,
       coalesce(ag.agendados, 0) AS agendados, coalesce(ag.nao_compareceram, 0) AS nao_compareceram, coalesce(sem.sem_agenda, 0) AS sem_agenda
  FROM ag FULL JOIN sem ON sem.unit_id = ag.unit_id AND sem.professional_id IS NOT DISTINCT FROM ag.professional_id AND sem.date = ag.date
  JOIN units u ON u.id = coalesce(ag.unit_id, sem.unit_id)
  LEFT JOIN users pr ON pr.id = coalesce(ag.professional_id, sem.professional_id)
 WHERE ($3::uuid IS NULL OR u.id = $3::uuid)
 ORDER BY u.name, profissional, data`;

describe.runIf(enabled)('verificação e2v3: os AG do legado sobre o modelo novo da agenda', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let pg: Client;
  let fuso = '';
  let hoje = '';
  const tk = { recepcao: '', gestora: '', medica: '', nir: '' };
  const id = { medica: '', ubs: '', ubs2: '', upa: '', poli: '' };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();
  const resultados: Record<string, unknown> = {};
  let seq = 0;

  beforeAll(async () => {
    t = await startTestApp('relatlegado');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    tk.nir = await t.login('nir', 'Policlínica Municipal', 'NIR');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    id.medica = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'medica')!.cpf } })).id;
    const unidade = async (nome: string) => (await db.unit.findFirstOrThrow({ where: { name: nome } })).id;
    id.ubs = await unidade('UBS Centro');
    id.ubs2 = await unidade('UBS Jardim das Flores');
    id.upa = await unidade('UPA 24h Norte');
    id.poli = await unidade('Policlínica Municipal');
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    pg = new Client({ connectionString: url.toString() });
    await pg.connect();
  }, 180_000);
  afterAll(async () => {
    if (SAIDA) {
      mkdirSync(SAIDA, { recursive: true });
      writeFileSync(`${SAIDA}/ag-resultados.json`, JSON.stringify(resultados, null, 2));
    }
    await pg?.end();
    await t?.close();
  });

  /** Troca o relógio da agenda (AgendasService, o dos agendamentos e lotes) e o da manutenção (feriados e bloqueios). */
  async function comRelogio<T>(quando: string, fn: () => Promise<T>): Promise<T> {
    const agendas = t.app.get(AgendasService);
    const manutencao = t.app.get(ManutencaoService);
    const antes = [agendas.agora, manutencao.agora] as const;
    const fixo = new Date(quando).getTime();
    agendas.agora = () => new Date(fixo);
    manutencao.agora = () => new Date(fixo);
    try {
      return await fn();
    } finally {
      [agendas.agora, manutencao.agora] = antes;
    }
  }
  const em = <T>(data: string, hora: string, fn: () => Promise<T>) => comRelogio(instante(data, hora), fn);

  function diaLivre(de: string) {
    let d = de;
    while (feriadoNacional(d)) d = somarDias(d, 1);
    return d;
  }
  function diaUtilAntes(ate: string) {
    let d = ate;
    while (feriadoNacional(d) || diaDaSemana(d) === 0 || diaDaSemana(d) === 6) d = somarDias(d, -1);
    return d;
  }

  const ok = <T>(r: { status: number; body: unknown }, status: number): T => {
    expect(r.status, JSON.stringify(r.body)).toBe(status);
    return r.body as T;
  };

  async function pessoa(nome: string) {
    seq++;
    const r = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: nome,
        birthDate: '1979-04-04',
        sex: 'F',
        cpf: completeCpf(`4796${String(seq).padStart(5, '0')}`),
        cns: cnsFromBase(`2796${String(seq).padStart(7, '0')}`),
        motherName: 'Mae Relatorio Teste',
        phone: `(63) 98888-${String(1000 + seq)}`,
        address: endereco,
        confirmNotDuplicate: true,
      });
    return ok<{ id: string }>(r, 201).id;
  }

  async function profissional(nome: string, cbo: string) {
    seq++;
    const r = await t
      .http()
      .post('/api/admin/users')
      .set(auth(tk.gestora))
      .send({ cpf: completeCpf(`4797${String(seq).padStart(5, '0')}`), name: nome, assignments: [{ unitId: id.ubs, role: 'MULTIPROFISSIONAL', cbo }] });
    return ok<{ user: { id: string } }>(r, 201).user.id;
  }

  const marcar = (agendaId: string, pacienteId: string, inicio: string, o: { tipo?: string; canal?: string; solicitanteId?: string } = {}) =>
    t
      .http()
      .post('/api/agenda/agendamentos')
      .set(auth(tk.recepcao))
      .send({ agendaId, pacienteId, inicio, tipo: o.tipo ?? 'PRIMEIRA_CONSULTA', ...(o.canal ? { canal: o.canal } : {}), ...(o.solicitanteId ? { solicitanteId: o.solicitanteId } : {}) })
      .then((r) => ok<DetalheAgendamento>(r, 201));
  const acao = (agendamentoId: string, nome: string, corpo: object = {}, token = tk.recepcao) => t.http().post(`/api/agenda/agendamentos/${agendamentoId}/${nome}`).set(auth(token)).send(corpo);
  const consulta = async (sql: string, de: string, ate: string, unidade: string | null = null) => (await pg.query(sql, [de, ate, unidade, fuso])).rows as Record<string, unknown>[];
  const situacao = async (agendamentoId: string) => (await db.appointment.findUniqueOrThrow({ where: { id: agendamentoId }, select: { status: true } })).status;

  // A linha do tempo (todos os dias no passado de hoje; os nacionais pulados).
  let P = '';
  let D1 = '';
  let D2 = '';
  let D3 = '';
  let F = '';
  let BL = '';
  let AU = '';
  let V = '';
  const ag = { a: '', b: '' };
  const ap: Record<string, string> = {};
  const gente: Record<string, string> = {};
  let profB = '';
  let novoDiaC1 = '';

  it('monta a massa no passado pela API: duas agendas, feriado, bloqueio, ausência, versão, encaixe, chegadas, faltas, remarcações e remanejamento', async () => {
    P = somarDias(hoje, -20);
    D1 = diaLivre(somarDias(hoje, -12));
    D2 = diaLivre(somarDias(D1, 1));
    D3 = diaLivre(somarDias(D2, 1));
    F = diaLivre(somarDias(D3, 1));
    BL = diaLivre(somarDias(F, 1));
    AU = diaLivre(somarDias(BL, 1));
    V = diaLivre(somarDias(AU, 1));
    expect(V < hoje).toBe(true);
    for (const n of ['Alice', 'Bruna', 'Carmem', 'Denise', 'Elaine', 'Fatima', 'Gisele', 'Irene', 'Joana', 'Karina', 'Lucia', 'Marta', 'Nadia', 'Olga']) gente[n] = await pessoa(`${n} Relatorio Teste`);
    profB = await profissional('Paulo Fichas Verificacao', '225142');

    // Agenda A: hora marcada 08:00-10:00, 30 min, 2 por horário (8 vagas), primeira consulta com cota 4, 2 vagas reservadas à UBS Jardim das Flores.
    const turnoA = (diaSemana: number, fim: string): Turno => ({
      diaSemana,
      inicio: '08:00',
      fim,
      modo: 'HORA_MARCADA',
      duracaoMin: 30,
      vagasPorHorario: 2,
      fichas: null,
      cotas: [
        { tipo: 'PRIMEIRA_CONSULTA', cota: 4 },
        { tipo: 'RETORNO', cota: null },
      ],
      reservas: [{ unidadeId: id.ubs2, vagas: 2 }],
    });
    const turnoB = (diaSemana: number): Turno => ({
      diaSemana,
      inicio: '13:00',
      fim: '17:00',
      modo: 'ORDEM_CHEGADA',
      duracaoMin: null,
      vagasPorHorario: 1,
      fichas: 6,
      cotas: [
        { tipo: 'PRIMEIRA_CONSULTA', cota: null },
        { tipo: 'RETORNO', cota: null },
      ],
      reservas: [],
    });
    await em(P, '06:00', async () => {
      const a = ok<DetalheAgenda>(
        await t
          .http()
          .post('/api/agenda/agendas')
          .set(auth(tk.gestora))
          .send({ profissionalId: id.medica, cbo: '225125', nome: 'Clinica geral e2v3', horizonteDias: 60, encaixesPorDia: 2, grade: { vigenciaDe: P, vigenciaAte: null, turnos: SEMANA.map((d) => turnoA(d, '10:00')) } }),
        201,
      );
      ag.a = a.id;
      const b = ok<DetalheAgenda>(
        await t
          .http()
          .post('/api/agenda/agendas')
          .set(auth(tk.gestora))
          .send({ profissionalId: profB, cbo: '225142', nome: 'Fichas e2v3', horizonteDias: 60, grade: { vigenciaDe: P, vigenciaAte: null, turnos: SEMANA.map(turnoB) } }),
        201,
      );
      ag.b = b.id;
      ok(await t.http().post('/api/agenda/feriados').set(auth(tk.gestora)).send({ data: F, nome: 'Aniversario da cidade (teste)', abrangencia: 'MUNICIPAL', tipo: 'FERIADO' }), 201);
    });

    const servico = t.app.get(AgendamentosService);
    await em(somarDias(P, 1), '10:00', async () => {
      ap.a1 = (await marcar(ag.a, gente.Alice!, instante(D1, '08:00'))).id;
      ap.a2 = (await marcar(ag.a, gente.Bruna!, instante(D1, '08:00'), { tipo: 'RETORNO', canal: 'TELEFONE' })).id;
      ap.a3 = (await marcar(ag.a, gente.Carmem!, instante(D1, '08:30'), { solicitanteId: id.ubs2 })).id;
      // O cidadão pelo WhatsApp (como o assistente chama: sem sessão, a unidade da agenda como solicitante).
      ap.a4 = (await servico.marcar(semSessao({ tenant, db }), { agendaId: ag.a, pacienteId: gente.Denise!, inicio: instante(D1, '09:00'), tipo: 'PRIMEIRA_CONSULTA', solicitanteId: id.ubs, canal: 'WHATSAPP' })).id;
      ap.a5 = (await marcar(ag.a, gente.Elaine!, instante(D1, '09:00'), { tipo: 'RETORNO', solicitanteId: id.upa })).id;
      ap.a6 = (await marcar(ag.a, gente.Fatima!, instante(D1, '09:30'), { tipo: 'RETORNO' })).id;
      ap.a7 = (await marcar(ag.a, gente.Gisele!, instante(D1, '09:30'), { tipo: 'RETORNO' })).id;
      ap.b1 = (await marcar(ag.b, gente.Irene!, instante(D1, '13:00'))).id;
      ap.b2 = (await marcar(ag.b, gente.Joana!, instante(D1, '13:00'), { tipo: 'RETORNO' })).id;
      ap.b3 = (await marcar(ag.b, gente.Karina!, instante(D1, '13:00'), { tipo: 'RETORNO', canal: 'TELEFONE' })).id;
      ap.c1 = (await marcar(ag.a, gente.Lucia!, instante(BL, '08:00'), { tipo: 'RETORNO' })).id;
    });
    await em(somarDias(P, 2), '10:00', async () => {
      ok(await acao(ap.a6!, 'cancelar', { motivo: 'Paciente desistiu da consulta', canal: 'RECEPCAO' }), 200);
      ap.a7n = ok<{ novo: DetalheAgendamento }>(await acao(ap.a7!, 'remarcar', { inicio: instante(D2, '08:00'), motivo: 'Paciente pediu outro dia', canal: 'TELEFONE' }), 201).novo.id;
      ap.e1 = ok<DetalheAgendamento>(
        await t.http().post('/api/agenda/encaixes').set(auth(tk.recepcao)).send({ agendaId: ag.a, pacienteId: gente.Marta!, data: D1, hora: '09:45', tipo: 'RETORNO', motivo: 'Encaixe autorizado pela coordenacao' }),
        201,
      ).id;
    });
    await em(somarDias(P, 3), '09:00', async () => {
      ok(
        await t
          .http()
          .post('/api/agenda/bloqueios')
          .set(auth(tk.gestora))
          .send({ escopo: 'AGENDA', agendaId: ag.a, tipo: 'BLOQUEIO', diaInteiro: false, de: BL, ate: BL, horaInicio: '08:00', horaFim: '09:00', motivo: 'Reuniao da equipe' }),
        201,
      );
      const lote = ok<{ feitos: { id: string; novoId: string | null; inicio: string | null }[] }>(
        await t
          .http()
          .post('/api/agenda/lotes/remanejar')
          .set(auth(tk.gestora))
          .send({ agendamentos: [ap.c1], destino: { agendaId: ag.a, aPartirDe: instante(BL, '09:00') }, motivo: 'Reuniao da equipe: horario trocado', canal: 'TELEFONE' }),
        200,
      );
      ap.c1n = lote.feitos[0]!.novoId!;
      // O lote não usa o resto do mesmo dia (a pessoa já está marcada nele: achado e2v1 F); vai ao próximo dia livre.
      novoDiaC1 = localDateString(new Date(lote.feitos[0]!.inicio!), fuso);
      ok(
        await t.http().post('/api/agenda/bloqueios').set(auth(tk.gestora)).send({ escopo: 'PROFISSIONAL', profissionalId: profB, tipo: 'FERIAS', diaInteiro: true, de: AU, ate: AU, motivo: 'Ferias do profissional' }),
        201,
      );
      ok(
        await t
          .http()
          .post(`/api/agenda/agendas/${ag.a}/versoes`)
          .set(auth(tk.gestora))
          .send({ motivo: 'Turno ate as 11h', vigenciaDe: V, vigenciaAte: null, turnos: SEMANA.map((d) => turnoA(d, '11:00')) }),
        201,
      );
    });
    await em(somarDias(P, 4), '10:00', async () => {
      ap.v1 = (await marcar(ag.a, gente.Nadia!, instante(V, '10:30'))).id;
      ap.v2 = (await marcar(ag.a, gente.Olga!, instante(V, '08:00'), { tipo: 'RETORNO' })).id;
    });
    // O dia D1.
    await em(D1, '07:30', async () => ok(await acao(ap.a1!, 'confirmar', { canal: 'TELEFONE' }), 200));
    await em(D1, '08:05', async () => ok(await acao(ap.a1!, 'chegada'), 200));
    await em(D1, '08:35', async () => ok(await acao(ap.a3!, 'chegada'), 200));
    await em(D1, '10:05', async () => ok(await acao(ap.e1!, 'chegada'), 200));
    await em(D1, '11:00', async () => ok(await acao(ap.a2!, 'falta'), 200));
    await em(D1, '13:05', async () => ok(await acao(ap.b1!, 'chegada'), 200));
    await em(D1, '18:00', async () => {
      const r = ok<{ lancadas: number }>(await t.http().post('/api/agenda/faltas').set(auth(tk.recepcao)).send({ data: D1, agendaId: ag.b }), 200);
      expect(r.lancadas).toBe(2);
    });
    // A que faltou remarca pelo WhatsApp (o cidadão, sem sessão) no dia seguinte.
    await em(D2, '07:00', async () => {
      const r = await servico.remarcar(semSessao({ tenant, db }), ap.a2!, { inicio: instante(D3, '08:30'), motivo: 'Remarcado pelo cidadao pelo WhatsApp', canal: 'WHATSAPP' });
      ap.a2n = r.novo.id;
    });
    await em(D2, '08:10', async () => ok(await acao(ap.a7n!, 'chegada'), 200));
    await em(novoDiaC1, '08:05', async () => ok(await acao(ap.c1n!, 'chegada'), 200));
  }, 300_000);

  it('AG04: cotas, utilizadas, restante e unidades solicitantes por agenda e data (o passado como foi)', async () => {
    const linhas = await consulta(AG04, P, somarDias(hoje, -1), id.ubs);
    resultados.AG04 = linhas;
    const da = (agenda: string, data: string) => linhas.find((l) => l.agenda === agenda && l.data === data);
    // D1: 8 vagas; ocupam a1 (atendida), a2 (faltou, remarcada depois), a3 (atendida), a4 e a5 (agendadas sem falta); a6 cancelada, a7 remarcada e o encaixe não contam.
    expect(da('Clinica geral e2v3', D1)).toMatchObject({ cotas: 8, utilizadas: 5, unidades_solicitantes: expect.stringContaining('UBS Jardim das Flores (2)') });
    expect(da('Fichas e2v3', D1)).toMatchObject({ cotas: 6, utilizadas: 3, unidades_solicitantes: null });
    expect(da('Clinica geral e2v3', F)).toMatchObject({ cotas: 0, utilizadas: 0, fechamento: expect.stringContaining('Aniversario da cidade') });
    expect(da('Clinica geral e2v3', BL)).toMatchObject({ cotas: 4, utilizadas: 0 });
    expect(da('Clinica geral e2v3', novoDiaC1)).toMatchObject({ cotas: 8, utilizadas: 1 });
    expect(da('Fichas e2v3', AU)).toMatchObject({ cotas: 0 });
    expect(da('Clinica geral e2v3', V)).toMatchObject({ cotas: 12, utilizadas: 2 });
    expect(linhas.every((l) => Number.isInteger(l.agenda_codigo))).toBe(true);

    // O passado não muda com o que se faz hoje: versão nova, encerramento, feriado lançado depois.
    ok(
      await t
        .http()
        .post(`/api/agenda/agendas/${ag.a}/versoes`)
        .set(auth(tk.gestora))
        .send({
          motivo: 'Grade menor',
          vigenciaDe: somarDias(hoje, 1),
          vigenciaAte: null,
          turnos: SEMANA.map((d) => ({
            diaSemana: d,
            inicio: '08:00',
            fim: '09:00',
            modo: 'HORA_MARCADA',
            duracaoMin: 30,
            vagasPorHorario: 1,
            fichas: null,
            cotas: [
              { tipo: 'PRIMEIRA_CONSULTA', cota: null },
              { tipo: 'RETORNO', cota: null },
            ],
            reservas: [],
          })),
        }),
      201,
    );
    ok(await t.http().post(`/api/agenda/agendas/${ag.b}/encerrar`).set(auth(tk.gestora)).send({ motivo: 'Profissional saiu da unidade' }), 200);
    ok(await t.http().post('/api/agenda/feriados').set(auth(tk.gestora)).send({ data: D2, nome: 'Feriado lancado depois (teste)', abrangencia: 'MUNICIPAL', tipo: 'FERIADO' }), 201);
    expect(await consulta(AG04, P, somarDias(hoje, -1), id.ubs)).toEqual(linhas);
  });

  it('AG07: marcadas x realizadas por unidade solicitante e especialidade', async () => {
    const linhas = await consulta(AG07, D1, D1, id.ubs);
    resultados.AG07 = linhas;
    expect(linhas.map((l) => [l.unidade_solicitante, l.especialidade, l.qtde, l.nao_executados, l.executados])).toEqual([
      ['UBS Centro', '225125', 4, 1, 2],
      ['UBS Centro', '225142', 3, 2, 1],
      ['UBS Jardim das Flores', '225125', 1, 0, 1],
      ['UPA 24h Norte', '225125', 1, 0, 0],
    ]);
  });

  it('AG02, AG03 e AG05: listas por unidade, data e hora com usuário, digitação, códigos e prontuário', async () => {
    const ag02 = await consulta(AG02, D1, D3, id.ubs);
    const ag03 = await consulta(AG03, D1, D3, id.ubs);
    const ag05 = await consulta(AG05, D1, D3, id.ubs);
    resultados.AG02 = ag02;
    resultados.AG03 = ag03;
    resultados.AG05 = ag05;
    const linha = (nome: string, data: string) => ag02.find((l) => String(l.paciente).startsWith(nome) && l.dt_agendada === data)!;
    const recepcao = demoFixtures.STAFF.find((s) => s.key === 'recepcao')!;
    expect(linha('Alice', D1)).toMatchObject({ usuario: `${recepcao.cpf}-${recepcao.name}`, horario: '08:00', municipio: 'Gurupi - TO' });
    expect(linha('Denise', D1).usuario).toBe('WHATSAPP');
    expect(linha('Bruna', D3).usuario).toBe('WHATSAPP');
    expect(linha('Irene', D1).horario).toBe('Ficha 1');
    expect(ag02.every((l) => Number.isInteger(l.agendamento_codigo))).toBe(true);
    // As fichas em posições de 1 minuto, como no legado (13:00-13:01, 13:01-13:02, ...).
    expect(ag05.filter((l) => l.data === D1 && String(l.hora_inicial) >= '13:00').map((l) => [l.hora_inicial, l.hora_final])).toEqual([
      ['13:00', '13:01'],
      ['13:01', '13:02'],
      ['13:02', '13:03'],
    ]);
    expect(ag03.filter((l) => l.data === D1).length).toBe(9);
  });

  it('AG08: reagendamentos com a data e hora anteriores, a nova, o motivo, o canal e quem reagendou', async () => {
    const linhas = await consulta(AG08, somarDias(hoje, -1), hoje, id.ubs);
    resultados.AG08 = linhas;
    const gestora = demoFixtures.STAFF.find((s) => s.key === 'gestora')!;
    const recepcao = demoFixtures.STAFF.find((s) => s.key === 'recepcao')!;
    expect(linhas.map((l) => [l.paciente, l.tipo, l.anterior, l.nova, l.canal, l.usuario])).toEqual(
      expect.arrayContaining([
        ['Gisele Relatorio Teste', 'REMARCADO', `${D1} 09:30`, `${D2} 08:00`, 'TELEFONE', `${recepcao.cpf}-${recepcao.name}`],
        ['Bruna Relatorio Teste', 'REMARCADO', `${D1} 08:00`, `${D3} 08:30`, 'WHATSAPP', 'WHATSAPP'],
        ['Lucia Relatorio Teste', 'REMANEJADO', `${BL} 08:00`, `${novoDiaC1} 08:00`, 'TELEFONE', `${gestora.cpf}-${gestora.name}`],
      ]),
    );
  });

  it('AG09: conferência de agendados x atendidos e os atendimentos sem agenda', async () => {
    const detalhe = await consulta(AG09_DETALHE, D1, D1, id.ubs);
    const totais = await consulta(AG09_TOTAIS, D1, D1, id.ubs);
    resultados.AG09_DETALHE = detalhe;
    resultados.AG09_TOTAIS = totais;
    const codigos = await pg.query<{ id: string; code: number }>('SELECT id::text, code FROM schedules WHERE id = ANY($1::uuid[])', [[ag.a, ag.b]]);
    const codigoDe = new Map(codigos.rows.map((r) => [r.id, r.code]));
    const daAgenda = (agendaId: string) => detalhe.filter((l) => l.agenda_codigo === codigoDe.get(agendaId));
    const resumo = (ls: Record<string, unknown>[]) => [ls.length, ls.filter((l) => l.situacao === 'FALTOU' || l.atendimento === null).length];
    expect(resumo(daAgenda(ag.a))).toEqual([6, 3]);
    expect(resumo(daAgenda(ag.b))).toEqual([3, 2]);
  });

  it('o acolhimento da recepção não liga ao agendamento do dia e a baixa de faltas lança falta em quem foi atendido (AG07 e AG09)', async () => {
    const q = await pessoa('Quiteria Relatorio Teste');
    const qa = await em(hoje, '06:00', () => marcar(ag.a, q, instante(hoje, '08:00'), { tipo: 'RETORNO' }));
    // A pessoa chega e a recepção acolhe pela aba Acolhimento (a senha do dia, a tela padrão da recepção).
    const enc = ok<{ id: string; appointmentId: string | null }>(await t.http().post('/api/reception/check-in').set(auth(tk.recepcao)).send({ patientId: q, kind: 'AMBULATORIAL' }), 201);
    // No fim do dia, a baixa de faltas da agenda.
    await em(hoje, '23:00', async () => ok(await t.http().post('/api/agenda/faltas').set(auth(tk.recepcao)).send({ data: hoje, agendaId: ag.a }), 200));
    const totais = await consulta(AG09_TOTAIS, hoje, hoje, id.ubs);
    resultados.AG09_ACOLHIMENTO = { atendimento: enc, situacao: await situacao(qa.id), totais };
    expect.soft(enc.appointmentId, 'o atendimento aberto no acolhimento ficou sem o agendamento do dia').toBe(qa.id);
    expect.soft(await situacao(qa.id), 'a baixa de faltas lançou falta em quem chegou e foi acolhido').not.toBe('FALTOU');
  });

  it('regulação desmarca o agendamento de um dia que passou: o AG04 e o AG07 daquele dia mudam e a vaga passada vai para a lista de espera', async () => {
    const R1 = diaUtilAntes(somarDias(hoje, -2));
    const rosa = await pessoa('Rosa Regulada Teste');
    const sonia = await pessoa('Sonia Espera Teste');
    const pedido = ok<{ id: string }>(
      await t
        .http()
        .post('/api/regulacao/solicitacoes')
        .set(auth(tk.medica))
        .send({ patientId: rosa, kind: 'CONSULTA', specialty: 'OFTALMOLOGIA', priority: 'VERDE', clinicalSummary: 'Diabetes ha 8 anos sem fundoscopia; baixa acuidade visual.', criteria: ['RETINOPATIA_DM'] }),
      201,
    );
    const competencia = hoje.slice(0, 7);
    const prestadores = ok<{ id: string; name: string }[]>(await t.http().get(`/api/regulacao/prestadores?competencia=${competencia}`).set(auth(tk.nir)), 200);
    const poli = prestadores.find((p) => p.name === 'Policlínica Municipal')!;
    ok(await t.http().post(`/api/regulacao/solicitacoes/${pedido.id}/autorizar`).set(auth(tk.nir)).send({ providerId: poli.id }), 200);
    const agendas = ok<{ agendas: { id: string; name: string }[] }>(await t.http().get(`/api/regulacao/prestadores/${poli.id}/agendas`).set(auth(tk.nir)), 200);
    const oftalmo = agendas.agendas.find((a) => a.name.startsWith('Oftalmologia'))!;
    const agendada = await em(R1, '07:00', async () =>
      ok<{ agendamento: { id: string } }>(
        await t
          .http()
          .post(`/api/regulacao/solicitacoes/${pedido.id}/agendar`)
          .set(auth(tk.nir))
          .send({ scheduleId: oftalmo.id, startsAt: instante(R1, '09:00') }),
        200,
      ),
    );
    // Uma pessoa aguardando na lista de espera da Policlínica para o mesmo CBO.
    const espera = await db.waitlistEntry.create({ data: { unitId: id.poli, patientId: sonia, cbo: '225265', priority: 0, reason: 'Aguardando oftalmologia' } });
    const cotasDoDia = async () => (await consulta(AG04, R1, R1, id.poli)).find((l) => String(l.agenda).startsWith('Oftalmologia'));
    const qtdeDoDia = async () => (await consulta(AG07, R1, R1, id.poli)).find((l) => l.especialidade === '225265');
    const ag04Antes = await cotasDoDia();
    const ag07Antes = await qtdeDoDia();
    const comprovante = ok<{ profissional: { ocupacao: string | null } }>(await t.http().get(`/api/agenda/agendamentos/${agendada.agendamento.id}/comprovante`).set(auth(tk.nir)), 200);

    const r = await t.http().post(`/api/regulacao/solicitacoes/${pedido.id}/desmarcar`).set(auth(tk.nir)).send({ reason: 'Paciente pediu outra data por telefone.' });
    const ag04Depois = await cotasDoDia();
    const ag07Depois = await qtdeDoDia();
    const item = await db.waitlistEntry.findUniqueOrThrow({ where: { id: espera.id } });
    resultados.REGULACAO_PASSADO = {
      R1,
      status: r.status,
      ag04Antes,
      ag04Depois,
      ag07Antes,
      ag07Depois,
      situacao: await situacao(agendada.agendamento.id),
      listaEspera: { situacao: item.status, ofertado: item.offeredAppointmentId },
      comprovante,
    };
    expect.soft(r.status, 'a regulação desmarcou um agendamento de um dia que passou').not.toBe(200);
    expect.soft(ag04Depois, 'o AG04 de um dia que passou mudou').toEqual(ag04Antes);
    expect.soft(ag07Depois, 'o AG07 de um dia que passou mudou').toEqual(ag07Antes);
    expect.soft(item.status, 'a vaga de um dia que passou foi ofertada à lista de espera').toBe('AGUARDANDO');
    // A ocupação do CBO 225265 (a oftalmologia na regulação) no comprovante e na agenda.
    expect.soft(comprovante.profissional.ocupacao, 'a ocupação do CBO 225265 no comprovante').toBe('Médico oftalmologista');
  });
});
