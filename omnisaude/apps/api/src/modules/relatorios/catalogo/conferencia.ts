import { camposPacienteSql, camposUnidadeSql, type FonteSql } from './tipos';

/**
 * Fonte conferência (bi.rel_conferencia): os agendamentos e os atendimentos abertos sem agendamento, lado a lado. A
 * identificação da linha leva o registro, porque o id é do agendamento ou do atendimento.
 */
export const CONFERENCIA_SQL: FonteSql = {
  chave: 'conferencia',
  de: 'bi.rel_conferencia r',
  relacoes: ['bi.rel_conferencia'],
  id: ['registro', 'id'],
  campos: {
    registro: { valor: 'registro' },
    data: { valor: 'inicio', data: 'instante' },
    hora: { valor: 'inicio', data: 'instante' },
    ...camposUnidadeSql('unidade', 'unidade'),
    profissional: { valor: 'profissional_nome', id: 'profissional_id' },
    especialidade: { valor: 'cbo' },
    cbo: { valor: 'cbo' },
    agenda: { valor: 'agenda_nome', id: 'agenda_id' },
    ...camposPacienteSql('inicio'),
    situacao_agendamento: { valor: 'situacao_agendamento' },
    atendimento_situacao: { valor: 'atendimento_situacao' },
    chegada_registrada: { valor: 'chegada_registrada' },
    executado: { valor: 'executado' },
    nao_compareceu: { valor: 'nao_compareceu' },
  },
};
