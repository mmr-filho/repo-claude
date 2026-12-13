import { camposPacienteSql, camposProfissionalSql, camposUnidadeSql, type FonteSql } from './tipos';

/**
 * Fonte atendimentos (bi.rel_atendimentos, sem o cancelado). O desfecho, o CID e a cor de risco são clínicos (o catálogo
 * pede prontuario.ler).
 */
export const ATENDIMENTOS_SQL: FonteSql = {
  chave: 'atendimentos',
  de: 'bi.rel_atendimentos r',
  relacoes: ['bi.rel_atendimentos'],
  id: ['id'],
  campos: {
    data: { valor: 'inicio', data: 'instante' },
    hora: { valor: 'inicio', data: 'instante' },
    inicio: { valor: 'inicio', data: 'instante' },
    fim: { valor: 'fim', data: 'instante' },
    duracao_min: { valor: 'duracao_min' },
    ...camposUnidadeSql('unidade', 'unidade'),
    tipo: { valor: 'tipo' },
    situacao: { valor: 'situacao' },
    realizado: { valor: 'realizado' },
    ...camposProfissionalSql('profissional', 'profissional'),
    especialidade: { valor: 'cbo' },
    cbo: { valor: 'cbo' },
    agendado: { valor: 'agendado' },
    agendamento_data_hora: { valor: 'agendamento_inicio', data: 'instante' },
    agendamento_codigo: { valor: 'agendamento_codigo', ordem: ['agendamento_numero'] },
    ...camposPacienteSql('inicio'),
    registrado_por: { valor: 'registrado_por_nome', id: 'registrado_por_id' },
    atendimento_codigo: { valor: 'codigo', ordem: ['codigo_numero'] },
    desfecho: { valor: 'desfecho' },
    cid_principal: { valor: 'cid_principal' },
    classificacao_risco: { valor: 'classificacao_risco' },
  },
};
