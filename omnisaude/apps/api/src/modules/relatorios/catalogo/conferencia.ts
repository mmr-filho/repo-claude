import { camposAgendaSql, camposPacienteSql, camposProfissionalSql, camposUnidadeSql, type FonteSql } from './tipos';

/**
 * Fonte conferência (bi.rel_conferencia): os agendamentos e os atendimentos abertos sem agendamento, lado a lado. A
 * identificação da linha leva o registro, porque o id é do agendamento ou do atendimento. A data e a hora saem do início
 * no fuso (o atendimento sem agendamento não tem data civil gravada).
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
    ...camposProfissionalSql('profissional', 'profissional'),
    especialidade: { valor: 'cbo' },
    cbo: { valor: 'cbo' },
    ...camposAgendaSql(),
    agendamento_codigo: { valor: 'agendamento_codigo', ordem: ['agendamento_numero'] },
    ...camposPacienteSql('inicio'),
    situacao_agendamento: { valor: 'situacao_agendamento' },
    encaixe: { valor: 'encaixe' },
    atendimento_situacao: { valor: 'atendimento_situacao' },
    atendimento_tipo: { valor: 'atendimento_tipo' },
    chegada_registrada: { valor: 'chegada_registrada' },
    executado: { valor: 'executado' },
    nao_compareceu: { valor: 'nao_compareceu' },
    nao_compareceu_sem_atendimento: { valor: 'nao_compareceu_sem_atendimento' },
  },
};
