import { camposAgendaSql, camposPacienteSql, camposProfissionalSql, camposUnidadeSql, type FonteSql } from './tipos';

/**
 * Fonte remarcações (bi.rel_remarcacoes): uma linha por evento REMARCADO ou REMANEJADO do histórico do agendamento
 * (AG08). A data e hora anteriores são as do agendamento que saiu, e as novas, as do agendamento novo (data.para); a idade
 * do paciente é a da data do reagendamento.
 */
export const REMARCACOES_SQL: FonteSql = {
  chave: 'remarcacoes',
  de: 'bi.rel_remarcacoes r',
  relacoes: ['bi.rel_remarcacoes'],
  id: ['id'],
  campos: {
    remarcado_em: { valor: 'remarcado_em', data: 'instante' },
    tipo: { valor: 'tipo' },
    data_hora_anterior: { valor: 'inicio_anterior', data: 'instante' },
    nova_data_hora: { valor: 'novo_inicio', data: 'instante' },
    motivo: { valor: 'motivo', chave: ['motivo_chave'] },
    canal: { valor: 'canal' },
    remarcado_por: { valor: 'remarcado_por_nome', id: 'remarcado_por_id' },
    remarcado_por_papel: { valor: 'remarcado_por_papel' },
    remarcado_na_unidade: { valor: 'unidade_usuario_nome', id: 'unidade_usuario_id' },
    agendamento_codigo: { valor: 'agendamento_codigo', ordem: ['agendamento_numero'] },
    situacao: { valor: 'situacao' },
    novo_agendamento_codigo: { valor: 'novo_agendamento_codigo', ordem: ['novo_agendamento_numero'] },
    nova_situacao: { valor: 'nova_situacao' },
    nova_agenda: { valor: 'nova_agenda_nome', id: 'nova_agenda_id' },
    ...camposUnidadeSql('unidade_realizadora', 'unidade'),
    ...camposUnidadeSql('unidade_solicitante', 'unidade_solicitante'),
    ...camposProfissionalSql('profissional', 'profissional'),
    especialidade: { valor: 'cbo' },
    cbo: { valor: 'cbo' },
    ...camposAgendaSql(),
    ...camposPacienteSql('remarcado_em', { contato: true }),
  },
};
