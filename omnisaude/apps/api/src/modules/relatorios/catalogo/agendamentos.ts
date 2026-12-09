import { camposPacienteSql, camposUnidadeSql, type FonteSql } from './tipos';

/**
 * Fonte agendamentos (bi.rel_agendamentos). Data, horas e dia da semana saem do início e do fim no fuso da instituição;
 * a idade do paciente é a da data agendada.
 */
export const AGENDAMENTOS_SQL: FonteSql = {
  chave: 'agendamentos',
  de: 'bi.rel_agendamentos r',
  relacoes: ['bi.rel_agendamentos'],
  id: ['id'],
  campos: {
    data_agendada: { valor: 'inicio', data: 'instante' },
    hora_inicial: { valor: 'inicio', data: 'instante' },
    hora_final: { valor: 'fim', data: 'instante' },
    data_hora_agendada: { valor: 'inicio', data: 'instante' },
    dia_semana: { derivado: { tipo: 'dia_semana', instante: 'inicio' } },
    situacao: { valor: 'situacao' },
    tipo: { valor: 'tipo' },
    ...camposUnidadeSql('unidade_realizadora', 'unidade'),
    profissional: { valor: 'profissional_nome', id: 'profissional_id' },
    especialidade: { valor: 'cbo' },
    cbo: { valor: 'cbo' },
    agenda: { valor: 'agenda_nome', id: 'agenda_id' },
    ...camposPacienteSql('inicio', { contato: true }),
    marcado_por: { valor: 'marcado_por_nome', id: 'marcado_por_id' },
    marcado_por_cpf: { valor: 'marcado_por_cpf' },
    marcado_em: { valor: 'marcado_em', data: 'instante' },
    confirmado_em: { valor: 'confirmado_em', data: 'instante' },
    canal_confirmacao: { valor: 'canal_confirmacao' },
    cancelado_em: { valor: 'cancelado_em', data: 'instante' },
    motivo_cancelamento: { valor: 'motivo_cancelamento', chave: ['motivo_cancelamento_chave'] },
    remarcacao: { valor: 'remarcacao' },
    remarcado_de: { valor: 'remarcado_de', data: 'instante' },
    chegada_registrada: { valor: 'chegada_registrada' },
    atendimento_situacao: { valor: 'atendimento_situacao' },
    executado: { valor: 'executado' },
    nao_compareceu: { valor: 'nao_compareceu' },
    veio_da_regulacao: { valor: 'veio_da_regulacao' },
    protocolo_regulacao: { valor: 'protocolo_regulacao' },
  },
};
