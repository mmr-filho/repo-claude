import { camposAgendaSql, camposPacienteSql, camposProfissionalSql, camposUnidadeSql, type FonteSql } from './tipos';

/**
 * Fonte referencias, "Encaminhamentos" no catálogo (bi.rel_referencias, 0040): os encaminhamentos do atendimento
 * (entrega 3), com a situação da tela (o interno agendado pelo fim da cadeia das remarcações), sem o motivo, os
 * critérios e os textos. O escopo da unidade é a solicitante ou a de destino (a do agendamento do interno), como a tela.
 * A idade é a da data do encaminhamento.
 */
export const REFERENCIAS_SQL: FonteSql = {
  chave: 'referencias',
  de: 'bi.rel_referencias r',
  relacoes: ['bi.rel_referencias'],
  id: ['id'],
  campos: {
    protocolo: { valor: 'protocolo', ordem: ['codigo_numero'] },
    encaminhado_em: { valor: 'encaminhado_em', data: 'instante' },
    destino: { valor: 'destino', chave: ['destino_chave'] },
    destino_codigo: { valor: 'destino_codigo' },
    tipo_destino: { valor: 'tipo_destino' },
    via: { valor: 'via' },
    especialidade: { valor: 'cbo' },
    cbo: { valor: 'cbo' },
    ...camposUnidadeSql('unidade_destino', 'unidade_destino'),
    prioridade: { valor: 'prioridade' },
    situacao: { valor: 'situacao' },
    ...camposUnidadeSql('unidade_solicitante', 'unidade_solicitante'),
    ...camposProfissionalSql('profissional_solicitante', 'profissional_solicitante'),
    cbo_solicitante: { valor: 'cbo_solicitante' },
    ...camposPacienteSql('encaminhado_em'),
    cid: { valor: 'cid' },
    agendado_para: { valor: 'agendado_para', data: 'instante' },
    local_externo: { valor: 'local_externo', chave: ['local_externo_chave'] },
    codigo_externo: { valor: 'codigo_externo' },
    agendamento_codigo: { valor: 'agendamento_codigo', ordem: ['agendamento_numero'] },
    ...camposAgendaSql(),
    ...camposProfissionalSql('profissional_agendamento', 'profissional_agendamento'),
    atendimento_origem_codigo: { valor: 'atendimento_origem_codigo', ordem: ['atendimento_origem_numero'] },
    realizado_em: { valor: 'realizado_em', data: 'instante' },
    contrarreferencia_em: { valor: 'contrarreferencia_em', data: 'instante' },
    cancelado_em: { valor: 'cancelado_em', data: 'instante' },
    cancelado_por: { valor: 'cancelado_por_nome', id: 'cancelado_por_id' },
    dias_ate_agendamento: { derivado: { tipo: 'dias_entre', de: 'encaminhado_em', ate: 'agendado_para' } },
    dias_ate_realizacao: { derivado: { tipo: 'dias_entre', de: 'encaminhado_em', ate: 'realizado_em' } },
    pendencia_protocolo: { valor: 'pendencia_protocolo' },
    importado: { valor: 'importado' },
    registrado_por: { valor: 'registrado_por_nome', id: 'registrado_por_id' },
  },
};
