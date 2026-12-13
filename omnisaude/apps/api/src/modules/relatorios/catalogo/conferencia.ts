import { camposAgendaSql, camposPacienteSql, camposProfissionalSql, camposUnidadeSql, type FonteSql } from './tipos';

/**
 * Fonte conferência (bi.rel_conferencia): os agendamentos, os atendimentos abertos sem agendamento e os dias de agenda
 * aberta. A identificação da linha leva o registro, porque o id é do agendamento, do atendimento ou do dia. A data e a
 * hora saem do início no fuso (o atendimento sem agendamento não tem data civil gravada); o dia de agenda não tem
 * início: a data dele é a data civil do dia (semHorario), e a hora fica vazia. O dia de agenda só entra a pedido (o
 * filtro do registro com ele, como no AG09): a lista de antes da 0039 continua sem ele.
 */
export const CONFERENCIA_SQL: FonteSql = {
  chave: 'conferencia',
  de: 'bi.rel_conferencia r',
  relacoes: ['bi.rel_conferencia'],
  id: ['registro', 'id'],
  sobPedido: { campo: 'registro', valores: ['DIA_AGENDA'] },
  campos: {
    registro: { valor: 'registro' },
    data: { valor: 'inicio', data: 'instante', semHorario: { dia: 'dia_agenda', marcador: 'sem_horario' } },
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
    atendimento_codigo: { valor: 'atendimento_codigo', ordem: ['atendimento_numero'] },
    resultado_atendimento: { valor: 'resultado_atendimento' },
    executado: { valor: 'executado' },
    nao_compareceu: { valor: 'nao_compareceu' },
    nao_compareceu_sem_atendimento: { valor: 'nao_compareceu_sem_atendimento' },
  },
};
