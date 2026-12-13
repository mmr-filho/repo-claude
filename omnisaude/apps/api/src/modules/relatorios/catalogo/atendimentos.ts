import { camposPacienteSql, camposProfissionalSql, camposUnidadeSql, type FonteSql } from './tipos';

/**
 * Fonte atendimentos (bi.rel_atendimentos, sem o cancelado; com a situação da tela, o acadêmico, a revisão do preceptor e
 * os procedimentos desde a 0040). O desfecho, o CID e a cor de risco são clínicos (o catálogo pede prontuario.ler).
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
    encerrado_por: { valor: 'encerrado_por_nome', id: 'encerrado_por_id' },
    duracao_min: { valor: 'duracao_min' },
    ...camposUnidadeSql('unidade', 'unidade'),
    tipo: { valor: 'tipo' },
    situacao: { valor: 'situacao' },
    situacao_tela: { valor: 'situacao_tela' },
    realizado: { valor: 'realizado' },
    realizado_em: { valor: 'realizado_em', data: 'instante' },
    ...camposProfissionalSql('profissional', 'profissional'),
    especialidade: { valor: 'cbo' },
    cbo: { valor: 'cbo' },
    academico: { valor: 'academico_nome', id: 'academico_id' },
    revisao_preceptor: { valor: 'revisao_preceptor' },
    validado_por: { valor: 'validado_por_nome', id: 'validado_por_id' },
    validado_em: { valor: 'validado_em', data: 'instante' },
    agendado: { valor: 'agendado' },
    agendamento_data_hora: { valor: 'agendamento_inicio', data: 'instante' },
    agendamento_codigo: { valor: 'agendamento_codigo', ordem: ['agendamento_numero'] },
    ...camposPacienteSql('inicio'),
    registrado_por: { valor: 'registrado_por_nome', id: 'registrado_por_id' },
    lancado_em: { valor: 'lancado_em', data: 'instante' },
    data_passada: { valor: 'data_passada' },
    atendimento_codigo: { valor: 'codigo', ordem: ['codigo_numero'] },
    procedimentos: { valor: 'procedimentos' },
    desfecho: { valor: 'desfecho' },
    cid_principal: { valor: 'cid_principal' },
    classificacao_risco: { valor: 'classificacao_risco' },
  },
};
