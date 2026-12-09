import type { ContextoFrom, FonteSql } from './tipos';

/** Situações que ocupam a cota, como na grade da agenda (slots do agendamento): o cancelado e o remarcado liberam. */
const SITUACOES_ATIVAS = ['AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU'] as const;

/**
 * Uma linha por agenda, data e turno da grade semanal: as datas do período (generate_series) cruzadas com os turnos do
 * dia da semana (bi.rel_agenda_turnos), com as utilizadas contadas em bi.rel_agendamentos pela regra da agenda (situação
 * ativa, início dentro do turno no fuso da instituição, por tipo) e o bloqueio que cruza o turno (que não desconta cota).
 */
function deVagas(ctx: ContextoFrom): string {
  if (!ctx.periodo) throw new Error('A fonte vagas pede o período.');
  const de = ctx.param(ctx.periodo.de, 'timestamp');
  const ate = ctx.param(ctx.periodo.ate, 'timestamp');
  const fuso = ctx.param(ctx.fuso, 'text');
  const ativas = SITUACOES_ATIVAS.map((s) => `'${s}'`).join(', ');
  return `(SELECT t.turno_id, t.agenda_id, t.agenda_nome, t.agenda_ativa, t.unidade_id, t.unidade_nome, t.unidade_cnes, t.profissional_id, t.profissional_nome, t.cbo,
    t.dia_semana::text AS dia_semana, t.hora_inicial, t.hora_final, t.hora_inicial || ' às ' || t.hora_final AS turno,
    t.cotas_primeira, t.cotas_retorno, t.cotas_primeira + t.cotas_retorno AS cotas, t.horarios, d.data,
    coalesce(u.primeira, 0) AS utilizadas_primeira, coalesce(u.retorno, 0) AS utilizadas_retorno, coalesce(u.primeira, 0) + coalesce(u.retorno, 0) AS utilizadas,
    t.cotas_primeira + t.cotas_retorno - coalesce(u.primeira, 0) - coalesce(u.retorno, 0) AS restante,
    EXISTS (SELECT 1 FROM bi.rel_agenda_bloqueios k WHERE k.agenda_id = t.agenda_id AND k.inicio < x.fim AND k.fim > x.ini) AS bloqueado
  FROM bi.rel_agenda_turnos t
  JOIN (SELECT g::date AS data FROM generate_series(${de}, ${ate}, interval '1 day') AS g) d ON extract(dow FROM d.data) = t.dia_semana
  CROSS JOIN LATERAL (SELECT timezone('UTC', timezone(${fuso}, d.data + t.hora_inicial::time)) AS ini, timezone('UTC', timezone(${fuso}, d.data + t.hora_final::time)) AS fim) x
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE a.tipo = 'PRIMEIRA_CONSULTA') AS primeira, count(*) FILTER (WHERE a.tipo = 'RETORNO') AS retorno
    FROM bi.rel_agendamentos a
    WHERE a.agenda_id = t.agenda_id AND a.inicio >= x.ini AND a.inicio < x.fim AND a.situacao IN (${ativas})
  ) u ON true) r`;
}

/** Fonte vagas: cotas da grade por agenda, data e turno. Identificação da linha: o turno e a data. */
export const VAGAS_SQL: FonteSql = {
  chave: 'vagas',
  de: deVagas,
  relacoes: ['bi.rel_agenda_turnos', 'bi.rel_agenda_bloqueios', 'bi.rel_agendamentos'],
  id: ['turno_id', 'data'],
  campos: {
    data: { valor: 'data', data: 'civil' },
    dia_semana: { valor: 'dia_semana' },
    turno: { valor: 'turno' },
    hora_inicial: { valor: 'hora_inicial' },
    hora_final: { valor: 'hora_final' },
    unidade: { valor: 'unidade_nome', id: 'unidade_id' },
    unidade_cnes: { valor: 'unidade_cnes' },
    agenda: { valor: 'agenda_nome', id: 'agenda_id' },
    agenda_ativa: { valor: 'agenda_ativa' },
    profissional: { valor: 'profissional_nome', id: 'profissional_id' },
    especialidade: { valor: 'cbo' },
    cbo: { valor: 'cbo' },
    cotas_primeira: { valor: 'cotas_primeira' },
    cotas_retorno: { valor: 'cotas_retorno' },
    cotas: { valor: 'cotas' },
    utilizadas_primeira: { valor: 'utilizadas_primeira' },
    utilizadas_retorno: { valor: 'utilizadas_retorno' },
    utilizadas: { valor: 'utilizadas' },
    restante: { valor: 'restante' },
    horarios: { valor: 'horarios' },
    bloqueado: { valor: 'bloqueado' },
  },
};

/** Colunas do FROM da fonte vagas (o teste confere com o catálogo, já que não é uma view). */
export const COLUNAS_VAGAS = [
  'turno_id',
  'agenda_id',
  'agenda_nome',
  'agenda_ativa',
  'unidade_id',
  'unidade_nome',
  'unidade_cnes',
  'profissional_id',
  'profissional_nome',
  'cbo',
  'dia_semana',
  'hora_inicial',
  'hora_final',
  'turno',
  'cotas_primeira',
  'cotas_retorno',
  'cotas',
  'horarios',
  'data',
  'utilizadas_primeira',
  'utilizadas_retorno',
  'utilizadas',
  'restante',
  'bloqueado',
] as const;
