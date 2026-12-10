import { mkdirSync, writeFileSync } from 'node:fs';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { cnsFromBase, completeCpf, instanteLocal, type DetalheAgenda, type DetalheAgendamento, type TurnoDaGrade } from '@omnisaude/shared';
import type { CampoFormulario, DefinicaoRelatorioFixo } from '@omnisaude/shared/relatorios';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendamentosService } from '../src/modules/agenda/agendamentos.service';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { semSessao } from '../src/modules/agenda/eventos';
import { lerXlsx } from '../src/modules/migracao/leitura/xlsx';
import { MigracaoService } from '../src/modules/migracao/migracao.service';
import { RegistroRelatoriosFixos } from '../src/modules/relatorios/fixos';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';
import { binario, lerCsv } from './helpers/relatorios';

/*
 * Verificação e3v1 (adversarial): os AG02, AG03, AG04, AG05, AG07, AG08 e AG09 montados no motor (relatórios de teste,
 * registrar()) contra as consultas validadas da e2v3 (consultas-ag.sql, copiadas abaixo), nos mesmos dados. Os dados
 * são criados pelos serviços da agenda (relógio da agenda trocado), pelo assistente do WhatsApp (o serviço, sem sessão),
 * pela recepção (acolhimento sem agendamento) e pelo importador do legado. Só os instantes que os serviços gravam com o
 * relógio do banco (o do evento e o da digitação) são acertados por SQL, para cair perto da meia-noite e da virada do
 * mês. CPF e CNS gerados com dígitos válidos; nomes inventados.
 */

const enabled = await pgAvailable();
const DUMP = process.env.E3V1_DUMP ? '/tmp/claude-0/s/065726416307/scratchpad/fase1/relatorios/integracao/verificar-dados/dump' : null;
const dump = (nome: string, v: unknown) => {
  if (!DUMP) return;
  mkdirSync(DUMP, { recursive: true });
  writeFileSync(`${DUMP}/${nome}.json`, JSON.stringify(v, null, 2));
};

type Turno = Omit<TurnoDaGrade, 'id'>;
type Linha = Record<string, unknown>;
type Grupo = { nivel: number; inicio: number; linhas: number; totais: Record<string, unknown>; valores: Record<string, unknown> };

const LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const hm = (diaSemana: number, inicio: string, fim: string, duracaoMin: number, extra: Partial<Turno> = {}): Turno => ({
  diaSemana,
  inicio,
  fim,
  modo: 'HORA_MARCADA',
  duracaoMin,
  vagasPorHorario: 1,
  fichas: null,
  cotas: LIVRES,
  reservas: [],
  ...extra,
});
const fichas = (diaSemana: number, inicio: string, fim: string, n: number): Turno => ({
  diaSemana,
  inicio,
  fim,
  modo: 'ORDEM_CHEGADA',
  duracaoMin: null,
  vagasPorHorario: 1,
  fichas: n,
  cotas: LIVRES,
  reservas: [],
});
const todoDia = (...turnos: ((d: number) => Turno)[]) => [0, 1, 2, 3, 4, 5, 6].flatMap((d) => turnos.map((t) => t(d)));
const endereco = { cep: '77405070', street: 'Rua da Verificação', number: '33', district: 'Setor Sul', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

// Datas do cenário (sem feriado nacional): 26 e 27/01 com marcação, 28/01 feriado municipal, 29/01 bloqueio de uma hora,
// 30/01 bloqueio do dia, 31/01 (domingo) às 23:29 (02:29 UTC de 01/02), 01/02 grade nova, 02/02 férias do dentista.
const D1 = '2027-01-26';
const D2 = '2027-01-27';
const DH = '2027-01-28';
const DB = '2027-01-29';
const DX = '2027-01-30';
const DM = '2027-01-31';
const DF = '2027-02-01';
const DA = '2027-02-02';
const PERIODO = { de: '2026-11-01', ate: '2027-02-28' };

// ─── As consultas validadas (e2v3), sem mudança: $1 de, $2 até, $3 unidade ou NULL, $4 fuso ─────────────────────────
const SQL_AG04 = `SELECT coalesce(u.legacy_code, u.cnes) AS unidade_codigo, u.name AS unidade, d.date::text AS data, s.code AS agenda_codigo, s.name AS agenda,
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
const SQL_AG07 = `SELECT su.name AS unidade_solicitante, s.cbo AS especialidade, a.date::text AS data_agendada,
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
const SQL_AG02 = `SELECT u.name AS unidade_realizadora, coalesce(pr.social_name, pr.name) AS profissional, s.cbo AS especialidade, s.code AS agenda_codigo,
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
const SQL_AG03 = `SELECT a.date::text AS data, coalesce(pr.social_name, pr.name) AS profissional, u.name AS unidade_realizadora, a.code AS agendamento,
       su.name AS unidade_solicitante, coalesce(pa.legacy_code || '-', '') || coalesce(pa.social_name, pa.name) AS paciente, pa.sex::text AS sexo, pa.birth_date::text AS nascimento
  FROM appointments a
  JOIN schedules s ON s.id = a.schedule_id
  JOIN units u ON u.id = a.unit_id
  JOIN units su ON su.id = a.requesting_unit_id
  JOIN users pr ON pr.id = s.professional_id
  JOIN patients pa ON pa.id = a.patient_id
 WHERE a.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR a.unit_id = $3::uuid) AND a.status NOT IN ('CANCELADO', 'REMARCADO') AND $4::text IS NOT NULL
 ORDER BY a.date, profissional, u.name, a.code`;
const SQL_AG05 = `SELECT a.date::text AS data, u.name AS unidade_realizadora, su.name AS unidade_solicitante,
       to_char((a.starts_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'HH24:MI') AS hora_inicial,
       to_char((a.ends_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'HH24:MI') AS hora_final,
       coalesce(pa.legacy_code || ' ', '') || coalesce(pa.social_name, pa.name) AS paciente, pa.sex::text AS sexo, pa.birth_date::text AS dt_nasc, a.extra AS encaixe
  FROM appointments a
  JOIN units u ON u.id = a.unit_id
  JOIN units su ON su.id = a.requesting_unit_id
  JOIN patients pa ON pa.id = a.patient_id
 WHERE a.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR a.unit_id = $3::uuid) AND a.status NOT IN ('CANCELADO', 'REMARCADO')
 ORDER BY a.date, u.name, su.name, a.schedule_id, a.starts_at, a.seat NULLS LAST, a.code`;
const SQL_AG08 = `SELECT u.name AS unidade_realizadora, coalesce(pr.social_name, pr.name) AS profissional, s.cbo AS especialidade,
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
const SQL_AG09 = `SELECT u.name AS unidade_realizadora, coalesce(pr.social_name, pr.name) AS profissional, a.date::text AS data,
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
const SQL_AG09_TOTAIS = `WITH ag AS (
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

// ─── Os AG no motor, fiéis às consultas validadas ─────────────────────────────────────────────────────────────────────
const periodo = (campo: string): CampoFormulario => ({ chave: 'periodo', rotulo: 'Período', tipo: 'periodo', campo, obrigatorio: true, padrao: 'hoje' });
const colunas = (...campos: string[]) => campos.map((campo) => ({ campo }));
const SEM_CANCELADO = { campo: 'situacao', operador: 'diferente', valores: ['CANCELADO', 'REMARCADO'] } as const;
const def = (d: Pick<DefinicaoRelatorioFixo, 'id' | 'especificacao' | 'formulario' | 'camposOpcionais'> & { niveis: number; sintetico?: boolean }): DefinicaoRelatorioFixo => ({
  id: d.id,
  ...(d.camposOpcionais ? { camposOpcionais: d.camposOpcionais } : {}),
  codigo: d.id.replace('VERIF_', 'V'),
  titulo: `${d.id} (verificação)`,
  descricao: 'Verificação e3v1.',
  categoria: 'Teste',
  palavrasChave: [],
  permissoes: [],
  especificacao: d.especificacao,
  formulario: d.formulario,
  layout: {
    orientacao: 'retrato',
    titulo: `${d.id} (verificação)`,
    filtrosNoCabecalho: true,
    grupos: Array.from({ length: d.niveis }, (_, i) =>
      d.sintetico && i === d.niveis - 1 ? { cabecalho: null, rodape: [], linha: [{ titulo: 'Total', partes: [{ totalizador: d.especificacao.totalizadores![0]!.id }], largura: 1 }] } : { cabecalho: null, rodape: [] },
    ),
    detalhe: d.sintetico ? { modo: 'nenhum' } : { modo: 'colunas', colunas: [{ titulo: 'Paciente', partes: [{ campo: 'paciente' }], largura: 1 }] },
    totaisGerais: [],
  },
});

const AG02 = def({
  id: 'VERIF_AG02',
  niveis: 4,
  camposOpcionais: ['marcado_por_cpf'],
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas('agendamento_codigo', 'prontuario', 'hora_inicial', 'ficha', 'paciente_codigo', 'paciente', 'data_agendada', 'paciente_sexo', 'paciente_data_nascimento', 'paciente_telefone', 'paciente_telefone_fixo', 'paciente_municipio', 'paciente_uf', 'marcado_por', 'marcado_por_cpf', 'marcado_em', 'situacao'),
    filtros: [SEM_CANCELADO],
    agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'profissional' }, { campo: 'agenda_codigo' }, { campo: 'unidade_solicitante' }],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }],
    ordenacao: [{ campo: 'data_hora_agendada' }, { campo: 'posicao' }, { campo: 'agendamento_codigo' }],
  },
  formulario: [periodo('data_agendada')],
});
const AG03 = def({
  id: 'VERIF_AG03',
  niveis: 3,
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas('agendamento_codigo', 'unidade_solicitante', 'paciente_codigo', 'paciente', 'paciente_sexo', 'paciente_data_nascimento'),
    filtros: [SEM_CANCELADO],
    agrupamentos: [{ campo: 'data_agendada', granularidade: 'dia' }, { campo: 'profissional' }, { campo: 'unidade_realizadora' }],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }],
    ordenacao: [{ campo: 'agendamento_codigo' }],
  },
  formulario: [periodo('data_agendada')],
});
const AG04 = def({
  id: 'VERIF_AG04',
  niveis: 3,
  sintetico: true,
  especificacao: {
    v: 1,
    fonte: 'vagas',
    modo: 'sintetico',
    agrupamentos: [{ campo: 'unidade', exibir: ['unidade_codigo'] }, { campo: 'data', granularidade: 'dia' }, { campo: 'agenda_codigo', exibir: ['profissional', 'unidades_solicitantes', 'motivo_fechamento'] }],
    totalizadores: [
      { id: 'total_cotas', funcao: 'soma', campo: 'cotas' },
      { id: 'total_utilizadas', funcao: 'soma', campo: 'utilizadas' },
      { id: 'total_restante', funcao: 'derivado', operacao: 'subtracao', operandos: ['total_cotas', 'total_utilizadas'] },
    ],
    totalGeral: true,
  },
  formulario: [periodo('data')],
});
const AG05 = def({
  id: 'VERIF_AG05',
  niveis: 3,
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas('hora_inicial', 'hora_final', 'paciente_codigo', 'paciente', 'paciente_sexo', 'paciente_data_nascimento', 'encaixe', 'agendamento_codigo'),
    filtros: [SEM_CANCELADO],
    agrupamentos: [{ campo: 'data_agendada', granularidade: 'dia' }, { campo: 'unidade_realizadora' }, { campo: 'unidade_solicitante' }],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }],
    ordenacao: [{ campo: 'agenda_codigo' }, { campo: 'data_hora_agendada' }, { campo: 'posicao' }, { campo: 'agendamento_codigo' }],
  },
  formulario: [periodo('data_agendada')],
});
const AG07 = def({
  id: 'VERIF_AG07',
  niveis: 3,
  sintetico: true,
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    modo: 'sintetico',
    agrupamentos: [{ campo: 'unidade_solicitante' }, { campo: 'especialidade', exibir: ['cbo'] }, { campo: 'data_agendada', granularidade: 'dia' }],
    totalizadores: [
      { id: 'qtde', funcao: 'contagem', condicoes: [SEM_CANCELADO] },
      { id: 'nao_executados', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
      // A consulta validada conta o atendimento ligado (qualquer situação); o motor guarda "executado" para o encerrado.
      { id: 'com_atendimento', funcao: 'contagem', condicoes: [SEM_CANCELADO, { campo: 'atendimento_situacao', operador: 'nao_vazio', valores: [] }] },
      { id: 'executados', funcao: 'contagem', condicoes: [{ campo: 'executado', operador: 'igual', valores: [true] }] },
    ],
    totalGeral: true,
  },
  formulario: [periodo('data_agendada')],
});
const AG08 = def({
  id: 'VERIF_AG08',
  niveis: 2,
  especificacao: {
    v: 1,
    fonte: 'remarcacoes',
    colunas: colunas('remarcado_em', 'paciente', 'data_hora_anterior', 'nova_data_hora', 'tipo', 'motivo', 'canal', 'remarcado_por', 'agendamento_codigo', 'novo_agendamento_codigo'),
    agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'profissional' }],
    totalizadores: [{ id: 'reagendamentos', funcao: 'contagem' }],
    totalGeral: true,
    ordenacao: [{ campo: 'remarcado_em' }],
  },
  formulario: [periodo('remarcado_em')],
});
const AG09 = def({
  id: 'VERIF_AG09',
  niveis: 3,
  especificacao: {
    v: 1,
    fonte: 'conferencia',
    colunas: colunas('registro', 'paciente', 'hora', 'agenda_codigo', 'situacao_agendamento', 'agendamento_codigo', 'atendimento_situacao'),
    filtros: [{ campo: 'situacao_agendamento', operador: 'diferente', valores: ['CANCELADO', 'REMARCADO'] }],
    agrupamentos: [{ campo: 'unidade' }, { campo: 'profissional' }, { campo: 'data', granularidade: 'dia' }],
    totalizadores: [
      { id: 'agendados', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }] },
      { id: 'nao_compareceram', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu_sem_atendimento', operador: 'igual', valores: [true] }] },
      { id: 'sem_agenda', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['SEM_AGENDAMENTO'] }] },
    ],
    ordenacao: [{ campo: 'hora' }, { campo: 'agendamento_codigo' }],
  },
  formulario: [periodo('data')],
});
/** O AG09 com os dias vazios do período (o legado imprime a data sem agendamento). */
const AG09_VAZIOS = def({
  id: 'VERIF_AG09V',
  niveis: 3,
  especificacao: {
    ...AG09.especificacao,
    agrupamentos: [{ campo: 'unidade' }, { campo: 'profissional' }, { campo: 'data', granularidade: 'dia', incluirVazios: true }],
  },
  formulario: [periodo('data')],
});

describe.runIf(enabled)('verificação e3v1: os AG no motor contra as consultas validadas, nos mesmos dados', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let pg: Client;
  let fuso = '';
  let seq = 0;
  const tk = { gestora: '', gestoraUpa: '', recepcao: '', recepcaoUpa: '', medica: '' };
  const id = { medica: '', recepcao: '', ubs: '', ubs2: '', upa: '', dentista: '', clinicoUpa: '' };
  const ag: Record<string, string> = {};
  const agenda: Record<string, DetalheAgenda> = {};
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  async function comRelogio<T>(quando: string, fn: () => Promise<T>): Promise<T> {
    const agendas = t.app.get(AgendasService);
    const antes = agendas.agora;
    const fixo = new Date(quando).getTime();
    agendas.agora = () => new Date(fixo);
    try {
      return await fn();
    } finally {
      agendas.agora = antes;
    }
  }
  async function ok<T = Record<string, unknown>>(p: PromiseLike<{ status: number; body: unknown }>, status = [200, 201]): Promise<T> {
    const r = await p;
    expect(status, JSON.stringify(r.body)).toContain(r.status);
    return r.body as T;
  }
  async function profissional(nome: string, cbo: string, unidadeId: string, token: string) {
    seq++;
    const b = await ok<{ user: { id: string } }>(
      t
        .http()
        .post('/api/admin/users')
        .set(auth(token))
        .send({ cpf: completeCpf(`5133${String(seq).padStart(5, '0')}`), name: nome, assignments: [{ unitId: unidadeId, role: 'MULTIPROFISSIONAL', cbo }] }),
    );
    return b.user.id;
  }
  async function pessoa(nome: string, extra: Record<string, unknown> = {}) {
    seq++;
    const b = await ok<{ id: string }>(
      t
        .http()
        .post('/api/patients')
        .set(auth(tk.recepcao))
        .send({
          name: nome,
          birthDate: '1979-04-0' + ((seq % 9) + 1),
          sex: seq % 2 ? 'F' : 'M',
          cpf: completeCpf(`5134${String(seq).padStart(5, '0')}`),
          cns: cnsFromBase(`2513${String(seq).padStart(7, '0')}`),
          motherName: 'Mae Verificacao Teste',
          address: endereco,
          confirmNotDuplicate: true,
          ...extra,
        }),
    );
    return b.id;
  }
  async function criarAgenda(token: string, profissionalId: string, cbo: string, nome: string, turnos: Turno[], vigenciaDe: string) {
    return ok<DetalheAgenda>(
      t
        .http()
        .post('/api/agenda/agendas')
        .set(auth(token))
        .send({ profissionalId, cbo, nome, horizonteDias: 60, grade: { vigenciaDe, vigenciaAte: null, turnos } }),
    );
  }
  const marcar = (agendaId: string, pacienteId: string, inicio: string, o: { canal?: string; solicitanteId?: string; tipo?: string; token?: string } = {}) =>
    ok<DetalheAgendamento>(
      t
        .http()
        .post('/api/agenda/agendamentos')
        .set(auth(o.token ?? tk.recepcao))
        .send({ agendaId, pacienteId, inicio, tipo: o.tipo ?? 'PRIMEIRA_CONSULTA', ...(o.canal ? { canal: o.canal } : {}), ...(o.solicitanteId ? { solicitanteId: o.solicitanteId } : {}) }),
    );
  const acao = <T = Record<string, unknown>>(agendamentoId: string, nome: string, corpo: object = {}, token = tk.recepcao) =>
    ok<T>(t.http().post(`/api/agenda/agendamentos/${agendamentoId}/${nome}`).set(auth(token)).send(corpo));
  const consulta = async (sql: string, de: string, ate: string, unidade: string | null = null) => (await pg.query(sql, [de, ate, unidade, fuso])).rows as Linha[];
  const executar = async (rel: string, de: string, ate: string, token = tk.gestora) => {
    const r = await t.http().post(`/api/relatorios/fixos/${rel}/executar`).set(auth(token)).send({ valores: { periodo: { de, ate } } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.totalLinhas, 'a tela cabe numa página').toBeLessThanOrEqual(200);
    return r.body as { linhas: Linha[]; grupos: Grupo[]; totalLinhas: number; totalGeral: Record<string, unknown> | null; colunas: { chave: string; rotulo: string }[] };
  };
  const exportar = async (rel: string, de: string, ate: string, formato: 'csv' | 'xlsx', token = tk.gestora) => {
    const r = await t.http().post(`/api/relatorios/fixos/${rel}/exportar`).set(auth(token)).send({ valores: { periodo: { de, ate } }, formato }).buffer(true).parse(binario);
    expect(r.status, String(r.body)).toBe(200);
    return r.body as Buffer;
  };

  beforeAll(async () => {
    t = await startTestApp('e3v1ag');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tk.gestoraUpa = await t.login('gestora', 'UPA 24h Norte', 'GESTOR');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    pg = new Client({ connectionString: url.toString() });
    await pg.connect();
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    id.medica = (await db.user.findUniqueOrThrow({ where: { cpf: cpf('medica') } })).id;
    id.recepcao = (await db.user.findUniqueOrThrow({ where: { cpf: cpf('recepcao') } })).id;
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    id.ubs2 = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Jardim das Flores' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
    const registro = t.app.get(RegistroRelatoriosFixos);
    for (const d of [AG02, AG03, AG04, AG05, AG07, AG08, AG09, AG09_VAZIOS]) registro.registrar(d);

    // ── Pela agenda (relógio em 25/01/2027 09:00) ──
    id.dentista = await profissional('Dentista Verificação Teste', '223208', id.ubs, tk.gestora);
    id.clinicoUpa = await profissional('Clínico UPA Verificação', '225125', id.upa, tk.gestoraUpa);
    const p: string[] = [];
    for (let i = 0; i < 20; i++) p.push(await pessoa(`Pessoa ${String.fromCharCode(65 + i)} Verificação Teste`, i === 3 ? { messagePhone: '(63) 98111-0003' } : i === 4 ? { landlinePhone: '(63) 3311-0004' } : { phone: `(63) 98000-00${String(i).padStart(2, '0')}` }));
    const T0 = instanteLocal('2027-01-25', '09:00', fuso).toISOString();
    await comRelogio(T0, async () => {
      agenda.hm = await criarAgenda(
        tk.gestora,
        id.medica,
        '225125',
        'Zeta clínica hora marcada (verif)',
        todoDia(
          (d) => hm(d, '08:00', '10:00', 30, { reservas: [{ unidadeId: id.ubs2, vagas: 1 }] }),
          (d) => hm(d, '23:00', '23:58', 29),
        ),
        '2027-01-25',
      );
      agenda.fi = await criarAgenda(tk.gestora, id.dentista, '223208', 'Alfa odonto fichas (verif)', todoDia((d) => fichas(d, '07:00', '11:00', 4)), '2027-01-25');
      agenda.upa = await criarAgenda(tk.gestoraUpa, id.clinicoUpa, '225125', 'Clínica UPA (verif)', todoDia((d) => hm(d, '08:00', '10:00', 30)), '2027-01-25');
      await ok(t.http().post('/api/agenda/feriados').set(auth(tk.gestora)).send({ data: DH, nome: 'Aniversário da cidade verificação', abrangencia: 'MUNICIPAL', tipo: 'FERIADO', fecha: true }));
      await ok(
        t
          .http()
          .post('/api/agenda/bloqueios')
          .set(auth(tk.gestora))
          .send({ escopo: 'AGENDA', tipo: 'BLOQUEIO', agendaId: agenda.hm.id, diaInteiro: false, de: DB, ate: DB, horaInicio: '08:00', horaFim: '09:00', motivo: 'Manutenção da sala' }),
      );
      await ok(t.http().post('/api/agenda/bloqueios').set(auth(tk.gestora)).send({ escopo: 'AGENDA', tipo: 'BLOQUEIO', agendaId: agenda.hm.id, diaInteiro: true, de: DX, ate: DX, motivo: 'Reforma geral' }));
      await ok(t.http().post('/api/agenda/bloqueios').set(auth(tk.gestora)).send({ escopo: 'PROFISSIONAL', tipo: 'FERIAS', profissionalId: id.dentista, diaInteiro: true, de: DA, ate: DA, motivo: 'Férias programadas' }));
      await ok(
        t
          .http()
          .post(`/api/agenda/agendas/${agenda.hm.id}/versoes`)
          .set(auth(tk.gestora))
          .send({ vigenciaDe: DF, vigenciaAte: null, motivo: 'Ampliação do horário', turnos: todoDia((d) => hm(d, '08:00', '11:00', 30), (d) => hm(d, '23:00', '23:58', 29)) }),
      );

      ag.a1 = (await marcar(agenda.hm.id, p[0]!, instante(D1, '08:00'), { solicitanteId: id.ubs2 })).id;
      ag.a2 = (await marcar(agenda.hm.id, p[1]!, instante(D1, '08:30'), { canal: 'TELEFONE' })).id;
      ag.a3 = (await marcar(agenda.hm.id, p[2]!, instante(D1, '09:00'))).id;
      ag.a4 = (await marcar(agenda.hm.id, p[3]!, instante(D1, '09:30'))).id;
      ag.a5 = (await marcar(agenda.hm.id, p[4]!, instante(D1, '23:29'))).id;
      ag.a6 = (await marcar(agenda.hm.id, p[5]!, instante(DM, '23:29'), { tipo: 'RETORNO' })).id;
      ag.a7 = (await marcar(agenda.hm.id, p[6]!, instante(D2, '08:00'))).id;
      ag.a8 = (await marcar(agenda.hm.id, p[7]!, instante(DB, '09:00'))).id;
      ag.a11 = (await marcar(agenda.hm.id, p[14]!, instante(D2, '09:00'))).id;
      // O assistente do WhatsApp marca sem sessão (como assistant.service): canal WHATSAPP, sem usuário.
      const whats = await t.app.get(AgendamentosService).marcar(semSessao({ tenant, db }), {
        agendaId: agenda.hm.id,
        pacienteId: p[8]!,
        inicio: instante(D2, '08:30'),
        tipo: 'PRIMEIRA_CONSULTA',
        solicitanteId: id.ubs,
        canal: 'WHATSAPP',
        observacao: null,
      });
      ag.a9 = whats.id;
      ag.e1 = (
        await ok<DetalheAgendamento>(
          t.http().post('/api/agenda/encaixes').set(auth(tk.recepcao)).send({ agendaId: agenda.hm.id, pacienteId: p[9]!, data: D1, hora: '09:15', tipo: 'PRIMEIRA_CONSULTA', motivo: 'Dor aguda' }),
        )
      ).id;
      ag.f1 = (await marcar(agenda.fi.id, p[10]!, instante(D1, '07:00'))).id;
      ag.f2 = (await marcar(agenda.fi.id, p[11]!, instante(D1, '07:00'))).id;
      ag.f3 = (await marcar(agenda.fi.id, p[0]!, instante(D2, '07:00'))).id;
      ag.f4 = (await marcar(agenda.fi.id, p[12]!, instante(DF, '07:00'))).id;
      ag.u1 = (await marcar(agenda.upa.id, p[13]!, instante(D1, '08:00'), { token: tk.recepcaoUpa })).id;

      await acao(ag.a3, 'cancelar', { motivo: 'Paciente desistiu', canal: 'TELEFONE' });
      const r7 = await acao<{ novo: DetalheAgendamento }>(ag.a7, 'remarcar', { inicio: instante(DF, '08:30'), motivo: 'Paciente pediu outra data', canal: 'TELEFONE' });
      ag.a7n = r7.novo.id;
      const r7b = await acao<{ novo: DetalheAgendamento }>(ag.a7n, 'remarcar', { inicio: instante(DF, '09:00'), motivo: 'Pediu de novo', canal: 'RECEPCAO' });
      ag.a7m = r7b.novo.id;
      const r2 = await acao<{ novo: DetalheAgendamento }>(ag.a2, 'remarcar', { inicio: instante(D2, '09:30'), motivo: 'Pedido por mensagem', canal: 'WHATSAPP' });
      ag.a2n = r2.novo.id;
      const lote = await ok<{ feitos: { id: string; novoId: string | null }[]; recusados: unknown[] }>(
        t
          .http()
          .post('/api/agenda/lotes/remanejar')
          .set(auth(tk.gestora))
          .send({ agendamentos: [ag.a11], destino: { agendaId: agenda.hm.id, aPartirDe: DF }, motivo: 'Agenda reorganizada', canal: 'TELEFONE' }),
      );
      expect(lote.recusados).toEqual([]);
      ag.a11n = lote.feitos[0]!.novoId!;
    });
    // Chegadas no dia (D1 e D2), faltas depois do horário.
    await comRelogio(instanteLocal(D1, '08:05', fuso).toISOString(), async () => {
      ag.enc_a1 = (await acao<{ atendimentoId: string }>(ag.a1, 'chegada')).atendimentoId;
      ag.enc_f1 = (await acao<{ atendimentoId: string }>(ag.f1, 'chegada')).atendimentoId;
      ag.enc_e1 = (await acao<{ atendimentoId: string }>(ag.e1, 'chegada')).atendimentoId;
      ag.enc_u1 = (await acao<{ atendimentoId: string }>(ag.u1, 'chegada', {}, tk.recepcaoUpa)).atendimentoId;
    });
    await comRelogio(instanteLocal(D2, '07:00', fuso).toISOString(), async () => {
      await acao(ag.a4, 'falta');
      await acao(ag.a5, 'falta');
      await acao(ag.f2, 'falta');
    });
    await comRelogio(instanteLocal(D2, '08:10', fuso).toISOString(), async () => {
      ag.enc_f3 = (await acao<{ atendimentoId: string }>(ag.f3, 'chegada')).atendimentoId;
      ag.enc_a9 = (await acao<{ atendimentoId: string }>(ag.a9, 'chegada')).atendimentoId;
    });
    // Atendimentos sem agendamento (acolhimento da recepção): com e sem responsável, de tipos diferentes.
    const acolher = async (pacienteId: string, kind: string) => (await ok<{ id: string }>(t.http().post('/api/reception/check-in').set(auth(tk.recepcao)).send({ patientId: pacienteId, kind, semAgendamento: true }))).id;
    ag.s1 = await acolher(p[15]!, 'AMBULATORIAL');
    await ok(t.http().post(`/api/clinical/encounters/${ag.s1}/start`).set(auth(tk.medica)));
    ag.s2 = await acolher(p[16]!, 'ODONTOLOGICO');
    await ok(t.http().post(`/api/clinical/encounters/${ag.s2}/start`).set(auth(tk.medica)));
    ag.s3 = await acolher(p[17]!, 'URGENCIA');
    await ok(t.http().post(`/api/clinical/encounters/${ag.s3}/start`).set(auth(tk.medica)));
    ag.s4 = await acolher(p[18]!, 'AMBULATORIAL');

    // Os instantes que o banco grava com o relógio dele (now()): para o cenário (perto da meia-noite e na virada do mês).
    const em = (data: string, hora: string) => instanteLocal(data, hora, fuso);
    const inicioDe = async (encontro: string, quando: Date) => pg.query('UPDATE encounters SET started_at = $2 AT TIME ZONE \'UTC\' WHERE id = $1', [encontro, quando.toISOString()]);
    await inicioDe(ag.s1, em(D1, '10:40'));
    await inicioDe(ag.s2, em(DM, '23:40'));
    await inicioDe(ag.s3, em(D2, '10:00'));
    await inicioDe(ag.s4, em(D1, '23:50'));
    for (const e of [ag.enc_a1, ag.enc_f1, ag.enc_e1, ag.enc_u1, ag.enc_f3, ag.enc_a9]) await pg.query("UPDATE encounters SET started_at = (SELECT a.arrived_at FROM appointments a WHERE a.id = encounters.appointment_id) WHERE id = $1", [e]);
    // O atendimento encerrado (o "executado" do motor): o de a1 e o de f3.
    await pg.query("UPDATE encounters SET status = 'ENCERRADO', ended_at = started_at + interval '20 minutes' WHERE id = ANY($1::uuid[])", [[ag.enc_a1, ag.enc_f3]]);
    const eventoEm = async (agendamento: string, kind: string, quando: Date) =>
      pg.query("UPDATE appointment_events SET at = $3 AT TIME ZONE 'UTC' WHERE appointment_id = $1 AND kind = $2", [agendamento, kind, quando.toISOString()]);
    await eventoEm(ag.a7, 'REMARCADO', em('2027-01-24', '23:50'));
    await eventoEm(ag.a7n, 'REMARCADO', em('2027-01-25', '00:10'));
    await eventoEm(ag.a2, 'REMARCADO', em(DM, '23:59'));
    await eventoEm(ag.a11, 'REMANEJADO', em(DF, '00:01'));
    const digitadoEm = async (agendamento: string, quando: Date) => pg.query("UPDATE appointments SET created_at = $2 AT TIME ZONE 'UTC' WHERE id = $1", [agendamento, quando.toISOString()]);
    for (const [k, v] of Object.entries(ag)) if (/^[aefu]\d+n?m?$/.test(k)) await digitadoEm(v, em('2027-01-25', '09:00'));
    await digitadoEm(ag.a5, em('2027-01-24', '23:30'));

    // ── Pelo importador do legado (passado do relógio real): pessoas, uma agenda e os agendamentos ──
    const gestoraImp = tk.gestora;
    const esperar = async (importacao: string) => {
      for (let i = 0; i < 600; i++) {
        const x = (await t.http().get(`/api/migracao/importacoes/${importacao}?acompanhar=1`).set(auth(gestoraImp)).expect(200)).body;
        if (!x.processamento) return (await t.http().get(`/api/migracao/importacoes/${importacao}`).set(auth(gestoraImp)).expect(200)).body;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('importação parada');
    };
    const importar = async (entidade: string, cabecalho: string, linhas: string[]) => {
      const r = await t
        .http()
        .post(`/api/migracao/importacoes?entidade=${entidade}&nome=${entidade.toLowerCase()}.csv`)
        .set(auth(gestoraImp))
        .set('content-type', 'application/octet-stream')
        .send(Buffer.from(`﻿${[cabecalho, ...linhas].join('\r\n')}\r\n`, 'utf8'));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const pr = await t.http().post(`/api/migracao/importacoes/${r.body.id}/previa`).set(auth(gestoraImp)).send({ mapeamento: r.body.mapeamento });
      expect([200, 202], JSON.stringify(pr.body)).toContain(pr.status);
      const prev = pr.status === 202 ? await esperar(r.body.id) : pr.body;
      expect(prev.status, JSON.stringify(prev.erro)).toBe('PREVIA');
      const ap = await t.http().post(`/api/migracao/importacoes/${r.body.id}/aplicar`).set(auth(gestoraImp));
      expect([200, 202], JSON.stringify(ap.body)).toContain(ap.status);
      const fim = ap.status === 202 ? await esperar(r.body.id) : ap.body;
      expect(fim.status, JSON.stringify(fim.erro)).toBe('APLICADA');
      return fim;
    };
    const cpfImp = (n: number) => completeCpf(String(861_000_000 + n));
    await importar('PESSOAS', 'codigo_legado;nome;data_nascimento;sexo;cpf;data_obito', [
      `P-901;Ivo Importado Verificação;10/01/1970;M;${cpfImp(1)};`,
      `P-902;Iara Importada Verificação;11/02/1971;F;${cpfImp(2)};`,
      `P-903;Ilda Importada Verificação;12/03/1972;F;${cpfImp(3)};`,
    ]);
    const DIAS = ['Domingo', 'Segunda-feira', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
    await importar(
      'AGENDAS',
      'codigo_agenda;unidade;unidade_cnes;cpf_profissional;codigo_profissional;nome_profissional;cbo;nome;situacao;vigencia_de;vigencia_ate;dia_semana;inicio;fim;duracao_min;fichas;vagas_por_horario;cotas;reservas',
      DIAS.map((dia) => `AG-9;U01;9000011;${cpf('medica')};PROF-09;Médica do Sistema Anterior;225125;Beta clínica importada (verif);Ativa;01/10/2026;;${dia};08:00;12:00;30;;1;;`),
    );
    const CAMPOS = 'codigo_agendamento;codigo_agenda;codigo_paciente;data;hora_inicio;hora_fim;ficha;tipo;situacao;encaixe;observacao;prontuario;solicitante;solicitante_cnes;solicitante_nome;data_digitacao;usuario_cpf;usuario_nome;cancelado_em;motivo_cancelamento;remarcado_de';
    const linhaImp = (v: Record<string, string>) => CAMPOS.split(';').map((c) => v[c] ?? '').join(';');
    const base = (codigo: string, pessoaLegado: string, data: string, hora: string, situacao: string, extra: Record<string, string> = {}) =>
      linhaImp({ codigo_agendamento: codigo, codigo_agenda: 'AG-9', codigo_paciente: pessoaLegado, data, hora_inicio: hora, tipo: 'Primeira consulta', situacao, data_digitacao: '05/11/2026 10:00', ...extra });
    await importar('AGENDAMENTOS', CAMPOS, [
      base('I-1', 'P-901', '10/11/2026', '08:00', 'Atendido', { prontuario: 'PR-901' }),
      base('I-2', 'P-902', '10/11/2026', '08:30', 'Faltou', { usuario_cpf: cpfImp(50), usuario_nome: 'Usuária Antiga Verificação' }),
      base('I-3', 'P-903', '11/11/2026', '08:00', 'Remarcado', { cancelado_em: '09/11/2026 23:30', motivo_cancelamento: 'Viagem do paciente' }),
      base('I-4', 'P-903', '12/11/2026', '08:00', 'Atendido', { remarcado_de: 'I-3', usuario_cpf: cpf('recepcao'), usuario_nome: 'Recepção do Sistema Anterior' }),
      base('I-5', 'P-901', '12/11/2026', '08:30', 'Cancelado', { cancelado_em: '10/11/2026 10:00', motivo_cancelamento: 'Desistiu' }),
      base('I-6', 'P-902', '12/11/2026', '09:00', 'Atendido', { encaixe: 'S' }),
      base('I-7', 'P-901', '30/11/2026', '11:30', 'Agendado', { data_digitacao: '30/11/2026 23:45' }),
    ]);
    await MigracaoService.aguardarTrabalhos();
    dump('ids', { ag, id, agendas: Object.fromEntries(Object.entries(agenda).map(([k, v]) => [k, v.id])) });
  }, 600_000);

  afterAll(async () => {
    await pg?.end();
    await t?.close();
  });

  it('cenário: os serviços gravaram o que o teste pede (situações, canais, eventos, sem usuário)', async () => {
    const r = await pg.query(`SELECT a.code, a.status::text AS status, a.channel, a.extra, a.created_by IS NULL AS sem_usuario, a.legacy_code, a.date::text AS data FROM appointments a ORDER BY a.code`);
    dump('agendamentos', r.rows);
    const porStatus = r.rows.reduce<Record<string, number>>((m, x) => ({ ...m, [x.status]: (m[x.status] ?? 0) + 1 }), {});
    expect(porStatus.REMARCADO).toBeGreaterThanOrEqual(4);
    expect(r.rows.some((x) => x.channel === 'WHATSAPP' && x.sem_usuario)).toBe(true);
    expect(r.rows.some((x) => x.channel === 'IMPORTACAO' && x.sem_usuario)).toBe(true);
    const ev = await pg.query(`SELECT kind, channel, count(*)::int AS n FROM appointment_events WHERE kind IN ('REMARCADO', 'REMANEJADO') GROUP BY 1, 2 ORDER BY 1, 2`);
    dump('eventos', ev.rows);
    expect(ev.rows.map((x) => `${x.kind}:${x.channel}`)).toEqual(['REMANEJADO:TELEFONE', 'REMARCADO:IMPORTACAO', 'REMARCADO:RECEPCAO', 'REMARCADO:TELEFONE', 'REMARCADO:WHATSAPP']);
  });

  it('AG04: cotas, utilizadas e restante por unidade, dia e agenda (tela e CSV) iguais à consulta validada', async () => {
    const motor = await executar('VERIF_AG04', '2027-01-24', '2027-02-07');
    const sql = await consulta(SQL_AG04, '2027-01-24', '2027-02-07');
    dump('ag04-motor', motor);
    dump('ag04-sql', sql);
    const m = motor.linhas.map((l) => [l.unidade_codigo, l['data:dia'], String(l.agenda_codigo), l.profissional, l.total_cotas, l.total_utilizadas, l.total_restante, l.unidades_solicitantes ?? null].join('|'));
    const s = sql.map((l) => [l.unidade_codigo, l.data, String(l.agenda_codigo), l.profissional, l.cotas, l.utilizadas, Number(l.cotas) - Number(l.utilizadas), l.unidades_solicitantes ?? null].join('|'));
    expect(m).toEqual(s);
  });

  it('AG07: qtde, não executados e com atendimento por solicitante, especialidade e dia iguais à consulta validada', async () => {
    const motor = await executar('VERIF_AG07', PERIODO.de, PERIODO.ate);
    const sql = await consulta(SQL_AG07, PERIODO.de, PERIODO.ate);
    dump('ag07-motor', motor);
    dump('ag07-sql', sql);
    // A especialidade sai na ordem da lista do catálogo (array_position, docs/RELATORIOS.md), a consulta pelo CBO: só o
    // conteúdo é comparado aqui.
    const m = motor.linhas.map((l) => [l.unidade_solicitante, l.cbo, l['data_agendada:dia'], l.qtde, l.nao_executados, l.com_atendimento].join('|'));
    const s = sql.map((l) => [l.unidade_solicitante, l.especialidade, l.data_agendada, l.qtde, l.nao_executados, l.executados].join('|'));
    expect([...m].sort()).toEqual([...s].sort());
    const soma = (k: string) => sql.reduce((n, l) => n + Number(l[k]), 0);
    expect(motor.totalGeral).toMatchObject({ qtde: soma('qtde'), nao_executados: soma('nao_executados'), com_atendimento: soma('executados') });
    // Subtotais por especialidade (nível 2) iguais à soma da consulta.
    const sub = motor.grupos.filter((g) => g.nivel === 2).map((g) => [g.valores.unidade_solicitante, g.valores.cbo, g.totais.qtde, g.totais.nao_executados, g.totais.com_atendimento].join('|'));
    const subSql = new Map<string, number[]>();
    for (const l of sql) {
      const k = `${l.unidade_solicitante}|${l.especialidade}`;
      const v = subSql.get(k) ?? [0, 0, 0];
      subSql.set(k, [v[0]! + Number(l.qtde), v[1]! + Number(l.nao_executados), v[2]! + Number(l.executados)]);
    }
    expect(sub.sort()).toEqual([...subSql].map(([k, v]) => `${k}|${v.join('|')}`).sort());
  });

  it('AG02: as linhas, a ordem e os grupos de quatro níveis iguais à consulta validada', async () => {
    const motor = await executar('VERIF_AG02', PERIODO.de, PERIODO.ate);
    const sql = await consulta(SQL_AG02, PERIODO.de, PERIODO.ate);
    dump('ag02-motor', motor);
    dump('ag02-sql', sql);
    const usuario = (l: Linha) => (l.marcado_por_cpf ? `${l.marcado_por_cpf}-${l.marcado_por}` : l.marcado_por);
    const m = motor.linhas.map((l) => [l.agendamento_codigo, l.unidade_realizadora, l.profissional, l.agenda_codigo, l.unidade_solicitante, l.prontuario ?? null, l.ficha ? `Ficha ${l.ficha}` : l.hora_inicial, l.data_agendada, usuario(l), String(l.marcado_em).slice(0, 10)].join('|'));
    const rotuloCanal: Record<string, string> = { WHATSAPP: 'WhatsApp', APLICATIVO: 'Aplicativo do cidadão', IMPORTACAO: 'Importação do sistema anterior' };
    const s = sql.map((l) => [l.agendamento_codigo, l.unidade_realizadora, l.profissional, l.agenda_codigo, l.unidade_solicitante, l.prontuario ?? null, l.horario, l.dt_agendada, rotuloCanal[String(l.usuario)] ?? String(l.usuario).replace(/^-/, ''), l.dt_digitacao].join('|'));
    expect(m).toEqual(s);
  });

  it('AG03: a ordem pelo código dentro de data, profissional e unidade, e os subtotais iguais à consulta validada', async () => {
    const motor = await executar('VERIF_AG03', PERIODO.de, PERIODO.ate);
    const sql = await consulta(SQL_AG03, PERIODO.de, PERIODO.ate);
    dump('ag03-motor', motor);
    const m = motor.linhas.map((l) => [l['data_agendada:dia'] ?? l.data_agendada, l.profissional, l.unidade_realizadora, l.agendamento_codigo, l.unidade_solicitante].join('|'));
    const s = sql.map((l) => [l.data, l.profissional, l.unidade_realizadora, l.agendamento, l.unidade_solicitante].join('|'));
    expect(m).toEqual(s);
  });

  it('AG05: as linhas de cada dia, realizadora e solicitante (hora inicial e final) iguais à consulta validada', async () => {
    const motor = await executar('VERIF_AG05', PERIODO.de, PERIODO.ate);
    const sql = await consulta(SQL_AG05, PERIODO.de, PERIODO.ate);
    dump('ag05-motor', motor);
    const chave = (x: unknown[]) => x.join('|');
    const m = motor.linhas.map((l) => chave([l['data_agendada:dia'], l.unidade_realizadora, l.unidade_solicitante, l.hora_inicial, l.hora_final, l.paciente])).sort();
    const s = sql.map((l) => chave([l.data, l.unidade_realizadora, l.unidade_solicitante, l.hora_inicial, l.hora_final, String(l.paciente).replace(/^\S+ (?=Ivo|Iara|Ilda)/, '')])).sort();
    expect(m).toEqual(s);
  });

  it('AG08: as remarcações por data do reagendamento no fuso (perto da meia-noite e na virada do mês) iguais à consulta validada', async () => {
    for (const [de, ate] of [
      [PERIODO.de, PERIODO.ate],
      ['2027-01-25', '2027-01-31'],
      ['2027-02-01', '2027-02-28'],
      ['2026-11-09', '2026-11-09'],
      ['2026-11-10', '2026-11-10'],
    ] as const) {
      const motor = await executar('VERIF_AG08', de, ate);
      const sql = await consulta(SQL_AG08, de, ate);
      dump(`ag08-motor-${de}-${ate}`, motor);
      dump(`ag08-sql-${de}-${ate}`, sql);
      const dh = (v: unknown) => (v == null ? null : String(v).replace('T', ' '));
      const m = motor.linhas.map((l) => [l.unidade_realizadora, l.profissional, String(l.remarcado_em).slice(0, 10), l.paciente, dh(l.data_hora_anterior), dh(l.nova_data_hora), l.tipo, l.motivo, l.canal].join('|'));
      const s = sql.map((l) => [l.unidade_realizadora, l.profissional, l.data_reagendamento, l.paciente, l.anterior, l.nova ?? null, l.tipo, l.motivo, l.canal].join('|'));
      expect(m, `${de} a ${ate}`).toEqual(s);
    }
  });

  it('AG09: o detalhe dos agendados e os totais por unidade, profissional e dia iguais à consulta validada (com a regra do Sem Agenda do motor)', async () => {
    const motor = await executar('VERIF_AG09', PERIODO.de, PERIODO.ate);
    const sql = await consulta(SQL_AG09, PERIODO.de, PERIODO.ate);
    // A regra do motor para "Sem Agenda" (docs/RELATORIOS.md, fonte conferência): só AMBULATORIAL e ODONTOLOGICO, sem o cancelado.
    const tot = await consulta(SQL_AG09_TOTAIS.replace('WHERE e.appointment_id IS NULL AND', "WHERE e.appointment_id IS NULL AND e.kind IN ('AMBULATORIAL', 'ODONTOLOGICO') AND e.status <> 'CANCELADO' AND"), PERIODO.de, PERIODO.ate);
    dump('ag09-motor', motor);
    dump('ag09-sql', sql);
    dump('ag09-totais-sql', tot);
    const m = motor.linhas.filter((l) => l.registro === 'AGENDAMENTO').map((l) => [l.unidade, l.profissional, l['data:dia'], l.paciente, l.hora, l.agenda_codigo, l.situacao_agendamento].join('|'));
    const s = sql.map((l) => [l.unidade_realizadora, l.profissional, l.data, l.paciente, l.hora, l.agenda_codigo, l.situacao].join('|'));
    expect(m.sort()).toEqual(s.sort());
    const grupos = motor.grupos
      .filter((g) => g.nivel === 3)
      .map((g) => [g.valores.unidade, g.valores.profissional ?? '(sem profissional)', g.valores['data:dia'], g.totais.agendados, g.totais.nao_compareceram, g.totais.sem_agenda].join('|'))
      .sort();
    const totais = tot.map((l) => [l.unidade_realizadora, l.profissional, l.data, l.agendados, l.nao_compareceram, l.sem_agenda].join('|')).sort();
    expect(grupos).toEqual(totais);
  });

  it('AG09, Sem Agenda: o motor deixa de fora o atendimento sem agendamento de urgência que a seção 13 do AGENDA.md conta', async () => {
    const motor = await executar('VERIF_AG09', D2, D2);
    const tot = await consulta(SQL_AG09_TOTAIS, D2, D2);
    const g = motor.grupos.find((x) => x.nivel === 3 && x.valores.profissional === 'Carla Menezes Médica')!;
    const s = tot.find((l) => l.profissional === 'Carla Menezes Médica')!;
    expect({ motor: g.totais.sem_agenda, agendaSecao13: s.sem_agenda }).toEqual({ motor: 1, agendaSecao13: 1 });
  });

  it('exportação: o CSV e o XLSX trazem as mesmas linhas e números da tela (AG07, AG09 e AG04)', async () => {
    const [de, ate] = ['2027-01-24', '2027-02-07'];
    for (const rel of ['VERIF_AG07', 'VERIF_AG09', 'VERIF_AG04']) {
      const tela = await executar(rel, de, ate);
      const csv = lerCsv((await exportar(rel, de, ate, 'csv')).toString('utf8'));
      const tabela = lerXlsx(new Uint8Array(await exportar(rel, de, ate, 'xlsx')));
      const xlsx = [...tabela.linhas()].map((l) => l.valores);
      dump(`exp-${rel}`, { tela: tela.linhas, colunas: tela.colunas, csv, cabecalhos: tabela.cabecalhos, xlsx });
      expect(csv.length - 1, `${rel} CSV`).toBe(tela.linhas.length);
      expect(xlsx.length, `${rel} XLSX`).toBe(tela.linhas.length);
      const chaves = tela.colunas.map((c) => c.chave);
      const numeros = chaves.flatMap((k, i) => (typeof tela.linhas[0]?.[k] === 'number' ? [i] : []));
      for (const [i, l] of tela.linhas.entries())
        for (const j of numeros) {
          const v = l[chaves[j]!];
          expect(Number(String(csv[i + 1]![j]).replace(',', '.')), `${rel} CSV linha ${i} ${chaves[j]}`).toBe(v);
          expect(Number(xlsx[i]![j]), `${rel} XLSX linha ${i} ${chaves[j]}`).toBe(v);
        }
    }
  });

  it('AG09 com os dias vazios: todos os dias do período, inclusive a virada do mês, para cada profissional', async () => {
    const motor = await executar('VERIF_AG09V', '2027-01-30', '2027-02-02');
    dump('ag09v-motor', motor);
    const porProfissional = new Map<string, string[]>();
    for (const g of motor.grupos.filter((x) => x.nivel === 3)) {
      const k = String(g.valores.profissional ?? '(sem)');
      porProfissional.set(k, [...(porProfissional.get(k) ?? []), String(g.valores['data:dia'])]);
    }
    for (const [k, dias] of porProfissional) expect(dias, k).toEqual(['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02']);
  });

  it('escopo: a recepção da UBS Centro vê só a realizadora dela, como a consulta com a unidade', async () => {
    for (const [rel, sqlTexto, chave] of [
      ['VERIF_AG02', SQL_AG02, (l: Linha) => String(l.agendamento_codigo)],
      ['VERIF_AG09', SQL_AG09, (l: Linha) => `${l.paciente}|${l.hora}`],
    ] as const) {
      const motor = await executar(rel, PERIODO.de, PERIODO.ate, tk.recepcao);
      const sql = await consulta(sqlTexto, PERIODO.de, PERIODO.ate, id.ubs);
      const m = motor.linhas.filter((l) => rel !== 'VERIF_AG09' || l.registro === 'AGENDAMENTO').map((l) => (rel === 'VERIF_AG02' ? String(l.agendamento_codigo) : `${l.paciente}|${l.hora}`));
      expect(m.sort(), rel).toEqual(sql.map(chave).sort());
    }
  });

  it('mês das datas e horas (fuso): remarcação às 23:59 de 31/01 e atendimento às 23:40 caem em janeiro', async () => {
    const executarSpec = async (especificacao: Record<string, unknown>) => {
      const r = await t.http().post('/api/relatorios/executar').set(auth(tk.gestora)).send({ especificacao });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body as { linhas: Linha[] };
    };
    const rem = await executarSpec({
      v: 1,
      fonte: 'remarcacoes',
      modo: 'sintetico',
      periodo: { tipo: 'absoluto', campo: 'remarcado_em', de: '2027-01-01', ate: '2027-02-28' },
      agrupamentos: [{ campo: 'remarcado_em', granularidade: 'mes' }],
    });
    const remSql = await pg.query(
      `SELECT to_char((ev.at AT TIME ZONE 'UTC') AT TIME ZONE $1, 'YYYY-MM') AS mes, count(*)::int AS n FROM appointment_events ev WHERE ev.kind IN ('REMARCADO', 'REMANEJADO') AND ((ev.at AT TIME ZONE 'UTC') AT TIME ZONE $1)::date BETWEEN '2027-01-01' AND '2027-02-28' GROUP BY 1 ORDER BY 1`,
      [fuso],
    );
    dump('mes-remarcacoes', { motor: rem.linhas, sql: remSql.rows });
    expect(rem.linhas.map((l) => `${l['remarcado_em:mes']}|${l.quantidade}`)).toEqual(remSql.rows.map((l) => `${l.mes}|${l.n}`));
    const conf = await executarSpec({
      v: 1,
      fonte: 'conferencia',
      modo: 'sintetico',
      periodo: { tipo: 'absoluto', campo: 'data', de: '2027-01-01', ate: '2027-02-28' },
      agrupamentos: [{ campo: 'data', granularidade: 'mes' }, { campo: 'registro' }],
    });
    dump('mes-conferencia', conf.linhas);
    const sem = conf.linhas.filter((l) => l.registro === 'SEM_AGENDAMENTO').map((l) => `${l['data:mes']}|${l.quantidade}`);
    expect(sem).toEqual(['2027-01|3']);
  });

  it('data de digitação: o filtro pelo dia de marcado_em usa o dia no fuso (23:30 de 24/01 fica fora de 25/01)', async () => {
    const r = await t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(tk.gestora))
      .send({
        especificacao: {
          v: 1,
          fonte: 'agendamentos',
          colunas: [{ campo: 'agendamento_codigo' }],
          periodo: { tipo: 'absoluto', campo: 'data_agendada', de: D1, ate: D1 },
          filtros: [{ campo: 'marcado_em', operador: 'entre', valores: ['2027-01-25', '2027-01-25'] }],
        },
      });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const sql = await pg.query(
      `SELECT a.code::text AS codigo FROM appointments a WHERE a.date = $1::date AND ((a.created_at AT TIME ZONE 'UTC') AT TIME ZONE $2)::date = '2027-01-25' ORDER BY a.code`,
      [D1, fuso],
    );
    expect((r.body.linhas as Linha[]).map((l) => String(l.agendamento_codigo)).sort()).toEqual(sql.rows.map((l) => l.codigo).sort());
    expect(sql.rows.map((l) => l.codigo)).not.toContain(String((await pg.query('SELECT code FROM appointments WHERE id = $1', [ag.a5])).rows[0].code));
  });
});
