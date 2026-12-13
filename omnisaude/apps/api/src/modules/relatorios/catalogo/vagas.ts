import { camposAgendaSql, camposProfissionalSql, camposUnidadeSql, type FonteSql } from './tipos';

/**
 * Fonte vagas (bi.rel_agenda_dias): uma linha por agenda e dia, da linha do dia que a agenda grava (schedule_days), com
 * as utilizadas contadas pela regra da agenda (as situações que ocupam a vaga, sem os encaixes). A ordem padrão, dentro
 * do dia, segue o código da agenda.
 */
export const VAGAS_SQL: FonteSql = {
  chave: 'vagas',
  de: 'bi.rel_agenda_dias r',
  relacoes: ['bi.rel_agenda_dias'],
  id: ['agenda_numero', 'id'],
  campos: {
    data: { valor: 'data', data: 'civil' },
    dia_semana: { valor: 'dia_semana' },
    ...camposUnidadeSql('unidade', 'unidade'),
    ...camposAgendaSql(),
    agenda_ativa: { valor: 'agenda_ativa' },
    ...camposProfissionalSql('profissional', 'profissional'),
    especialidade: { valor: 'cbo' },
    cbo: { valor: 'cbo' },
    vagas: { valor: 'vagas' },
    vagas_fechadas: { valor: 'vagas_fechadas' },
    cotas: { valor: 'cotas' },
    utilizadas: { valor: 'utilizadas' },
    encaixes: { valor: 'encaixes' },
    restante: { valor: 'restante' },
    dia_fechado: { valor: 'dia_fechado' },
    dia_de_agenda: { valor: 'dia_de_agenda' },
    motivo_fechamento: { valor: 'motivo_fechamento' },
    unidades_solicitantes: { valor: 'unidades_solicitantes' },
    vagas_reservadas: { valor: 'vagas_reservadas' },
    origem: { valor: 'origem' },
  },
};
