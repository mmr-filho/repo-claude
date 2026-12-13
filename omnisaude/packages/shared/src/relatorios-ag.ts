/**
 * Os relatórios fixos da agenda que a UNIRG usa no "Gestão da Saúde" (Fase 1, entrega 4): AG02, AG03, AG04, AG05, AG07,
 * AG08 e AG09, com os filtros (os rótulos do PDF do legado), os grupos, as colunas, os totais (os rótulos e a ordem do
 * legado; o rótulo do totalizador é o título da coluna no XLSX e no CSV), a orientação, as quebras de página e a ordem
 * de docs/RELATORIOS.md ("Os AG do legado"). Entram em
 * `RELATORIOS_FIXOS` (relatorios.ts) e ficam no subcaminho '@omnisaude/shared/relatorios', fora do barril.
 *
 * Regras de contagem (decisões da entrega 4, docs/DECISOES-FASE-1.md): o remarcado conta só na data nova (remarcar cria
 * outro agendamento e o anterior passa a Remarcado: as definições tiram a situação Remarcado; a remarcação depois da
 * falta deixa a falta na data antiga, onde conta como falta); o AG05 e a "Qtde Agendamentos" do AG07 contam o cancelado,
 * como o legado, e as "Utilizadas" do AG04 e o AG09, não; executado é o atendimento realizado (o do acadêmico, só
 * depois da validação do preceptor); o atendimento cancelado (aberto por engano) não conta em nada. Os campos e as
 * regras de cada um estão no catálogo (CATALOGO_RELATORIOS) e nas views da 0039.
 *
 * Só tipos de relatorios.ts: este arquivo não tem dependência em tempo de execução (relatorios.ts importa daqui).
 */
import type { CampoFormulario, DefinicaoRelatorioFixo, LayoutColuna, ParteTexto } from './relatorios';

const periodo = (campo: string, rotulo: string, padrao: string, ajuda?: string): CampoFormulario => ({
  chave: 'periodo',
  rotulo,
  tipo: 'periodo',
  campo,
  obrigatorio: true,
  padrao,
  ...(ajuda ? { ajuda } : {}),
});

/**
 * A situação do AG02 e do AG03 ("Filtro de situação, padrão pendentes"): lista de vários valores que abre com os
 * pendentes, o agendado e o confirmado (sem chegada: "Chegou" é a chegada registrada); o escolhido sai no cabeçalho
 * ("Situação: Agendado ou Confirmado") e, sem escolha, vêm todas as situações.
 */
const SITUACAO_PENDENTES: CampoFormulario = {
  chave: 'situacao',
  rotulo: 'Situação',
  tipo: 'lista',
  campo: 'situacao',
  obrigatorio: false,
  multiplo: true,
  padrao: ['AGENDADO', 'CONFIRMADO'],
  ajuda: 'Abre com os pendentes (agendado e confirmado, sem chegada). Escolha outras situações ou limpe para ver todas.',
};

const colunas = (...campos: string[]) => campos.map((campo) => ({ campo }));
const coluna = (titulo: string, partes: ParteTexto[], largura: number, alinhamento?: LayoutColuna['alinhamento']): LayoutColuna => ({ titulo, partes, largura, ...(alinhamento ? { alinhamento } : {}) });
const total = (rotulo: string, totalizador: string) => ({ rotulo, totalizador });

/** "<código>-<nome>" (o separador só sai entre os dois: sem o código ou sem o nome, fica o outro): unidade e profissional do AG02, do AG03 e do AG08. */
const codigoNome = (codigo: string, nome: string, separador = '-'): ParteTexto[] => [{ campo: codigo, separador }, { campo: nome }];

/** Remarcado só na data nova: o anterior (situação Remarcado) sai; o novo, na data dele, fica. */
const SEM_REMARCADO = { campo: 'situacao', operador: 'diferente' as const, valores: ['REMARCADO'] };

const AGENDA = 'Agenda';

export const AG02: DefinicaoRelatorioFixo = {
  id: 'AG02',
  codigo: 'AG02',
  titulo: 'Relatório de Agendamentos por Unidade - Analítico',
  descricao:
    'Agendamentos por unidade realizadora, profissional, agenda e unidade solicitante, com prontuário, telefone e quem marcou. Abre com os pendentes (agendado e confirmado, sem chegada); a Situação mostra os outros.',
  categoria: AGENDA,
  palavrasChave: ['por unidade', 'unidade realizadora', 'pendentes', 'prontuário', 'telefone', 'digitação', 'quem marcou'],
  permissoes: [],
  // A recepção não vê o CPF de quem marcou: a coluna Usuário sai só com o nome.
  camposOpcionais: ['marcado_por_cpf'],
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas(
      'prontuario',
      'hora_inicial',
      'paciente_codigo',
      'paciente',
      'data_agendada',
      'paciente_sexo',
      'paciente_data_nascimento',
      'paciente_telefone_fixo',
      'paciente_telefone',
      'paciente_municipio',
      'paciente_uf',
      'marcado_por_cpf',
      'marcado_por',
    ),
    agrupamentos: [
      { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] },
      { campo: 'profissional', exibir: ['profissional_codigo', 'cbo', 'especialidade'] },
      { campo: 'agenda', exibir: ['agenda_codigo'] },
      { campo: 'unidade_solicitante', exibir: ['unidade_solicitante_codigo'] },
    ],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem', rotulo: 'Agendamentos' }],
    totalGeral: false,
    // No grupo, a data e a hora (o período pode ter mais de um dia).
    ordenacao: [{ campo: 'data_agendada' }, { campo: 'hora_inicial' }],
  },
  formulario: [
    periodo('data_agendada', 'Dt. Agendamento', 'hoje'),
    { chave: 'digitacao', rotulo: 'Dt. Digitação', tipo: 'datas', campo: 'marcado_em', obrigatorio: false, ajuda: 'Data em que o agendamento foi registrado.' },
    SITUACAO_PENDENTES,
  ],
  layout: {
    orientacao: 'paisagem',
    titulo: 'Relatório de Agendamentos por Unidade - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      {
        cabecalho: [{ texto: 'Unidade Realizadora: ' }, ...codigoNome('unidade_realizadora_codigo', 'unidade_realizadora')],
        rodape: [total('Total por Unidade Realizadora', 'agendamentos')],
      },
      {
        cabecalho: [{ texto: 'Profissional: ' }, ...codigoNome('profissional_codigo', 'profissional'), { texto: '    Especialidade: ' }, ...codigoNome('cbo', 'especialidade')],
        rodape: [total('Agendamentos por Profissional', 'agendamentos')],
      },
      { cabecalho: [{ texto: 'Agenda: ' }, { campo: 'agenda_codigo' }], rodape: [] },
      { cabecalho: [{ texto: 'Unid. Solicitante: ' }, ...codigoNome('unidade_solicitante_codigo', 'unidade_solicitante')], rodape: [] },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        coluna('Prontuário', [{ campo: 'prontuario' }], 1.3),
        coluna('Horário', [{ campo: 'hora_inicial' }], 1),
        coluna('Paciente', codigoNome('paciente_codigo', 'paciente'), 3),
        coluna('Dt. Agendada', [{ campo: 'data_agendada' }], 1.4),
        coluna('Sexo', [{ campo: 'paciente_sexo', formato: 'valor' }], 0.6),
        coluna('Dt. Nasc.', [{ campo: 'paciente_data_nascimento' }], 1.4),
        coluna('Telefone/Cel', [{ campo: 'paciente_telefone_fixo', separador: ' / ' }, { campo: 'paciente_telefone' }], 3),
        coluna('Município', [{ campo: 'paciente_municipio' }, { campo: 'paciente_uf', prefixo: ' - ' }], 1.9),
        coluna('Usuário', codigoNome('marcado_por_cpf', 'marcado_por'), 3.5),
      ],
    },
    totaisGerais: [],
  },
};

export const AG03: DefinicaoRelatorioFixo = {
  id: 'AG03',
  codigo: 'AG03',
  titulo: 'Relatório de Agendamentos por Data - Analítico',
  descricao:
    'Agendamentos de cada dia por profissional e unidade realizadora, com o código do agendamento e a unidade solicitante. Abre com os pendentes (agendado e confirmado, sem chegada); a Situação mostra os outros.',
  categoria: AGENDA,
  palavrasChave: ['por data', 'por dia', 'pendentes', 'agendamentos do dia'],
  permissoes: [],
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas('agendamento_codigo', 'unidade_solicitante', 'paciente_codigo', 'paciente', 'paciente_sexo', 'paciente_data_nascimento'),
    agrupamentos: [{ campo: 'data_agendada' }, { campo: 'profissional', exibir: ['profissional_codigo'] }, { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] }],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem', rotulo: 'Agendamentos' }],
    totalGeral: false,
    ordenacao: [{ campo: 'hora_inicial' }],
  },
  formulario: [periodo('data_agendada', 'Período', 'este_mes'), SITUACAO_PENDENTES],
  layout: {
    orientacao: 'paisagem',
    titulo: 'Relatório de Agendamentos por Data - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Data: ' }, { campo: 'data_agendada' }], rodape: [total('Total por Data', 'agendamentos')] },
      { cabecalho: [{ texto: 'Profissional: ' }, ...codigoNome('profissional_codigo', 'profissional')], rodape: [] },
      {
        cabecalho: [{ texto: 'Unidade Realizadora: ' }, ...codigoNome('unidade_realizadora_codigo', 'unidade_realizadora')],
        rodape: [total('Total por Unidade', 'agendamentos')],
      },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        coluna('Agendamento', [{ campo: 'agendamento_codigo' }], 1),
        coluna('Unidade Solicitante', [{ campo: 'unidade_solicitante' }], 3),
        coluna('Paciente', codigoNome('paciente_codigo', 'paciente'), 4),
        coluna('Sexo', [{ campo: 'paciente_sexo', formato: 'valor' }], 0.6),
        coluna('Data de Nascimento', [{ campo: 'paciente_data_nascimento' }], 1.5),
      ],
    },
    totaisGerais: [],
  },
};

/**
 * Cotas: as vagas oferecidas no dia (a grade menos as fechadas). Utilizadas: os agendamentos que ocupam vaga (agendado,
 * confirmado, chegou e faltou), sem o cancelado e o remarcado; o encaixe não ocupa cota e não entra (sem coluna nova:
 * as colunas são as do legado, e a descrição diz). Restante = cotas − utilizadas, que fica negativo no dia que fechou
 * com agendados. Só os dias de agenda (turno na grade, mesmo fechado, ou agendado que ocupa vaga): a agenda guarda uma
 * linha para todo dia, e o legado não lista o fim de semana nem o dia fora da grade.
 */
export const AG04: DefinicaoRelatorioFixo = {
  id: 'AG04',
  codigo: 'AG04',
  titulo: 'Relatório de Cotas para Agendamentos - Analítico',
  descricao:
    'Cotas (vagas oferecidas) de cada agenda por dia de agenda (sem o fim de semana e o dia fora da grade), utilizadas e restante. Utilizadas: os agendamentos que ocupam vaga, sem cancelado e remarcado; o encaixe não ocupa cota. O restante pode ficar negativo.',
  categoria: AGENDA,
  palavrasChave: ['cotas', 'vagas', 'utilizadas', 'restante', 'oferta', 'encaixe'],
  permissoes: [],
  especificacao: {
    v: 1,
    fonte: 'vagas',
    modo: 'sintetico',
    // A agenda guarda uma linha para todo dia do horizonte (0 vaga fora do turno): só o dia de agenda entra.
    filtros: [{ campo: 'dia_de_agenda', operador: 'igual', valores: [true] }],
    agrupamentos: [{ campo: 'unidade', exibir: ['unidade_codigo'] }, { campo: 'data' }, { campo: 'agenda', exibir: ['agenda_codigo', 'profissional_codigo', 'profissional', 'unidades_solicitantes'] }],
    totalizadores: [
      { id: 'total_cotas', funcao: 'soma', campo: 'cotas', rotulo: 'Cotas' },
      { id: 'total_utilizadas', funcao: 'soma', campo: 'utilizadas', rotulo: 'Utilizadas' },
      { id: 'total_restante', funcao: 'derivado', operacao: 'subtracao', operandos: ['total_cotas', 'total_utilizadas'], rotulo: 'Restante' },
    ],
    totalGeral: false,
  },
  formulario: [periodo('data', 'Período Solicitado', 'este_mes')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Relatório de Cotas para Agendamentos - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      {
        cabecalho: [{ texto: 'Unidade Realizadora  ' }, ...codigoNome('unidade_codigo', 'unidade', ' - ')],
        rodape: [total('Total Cotas', 'total_cotas'), total('Total Cotas Utilizadas', 'total_utilizadas'), total('Total por Unidade Restante', 'total_restante')],
      },
      { cabecalho: null, rodape: [total('Total Diário Restante', 'total_restante')] },
      {
        cabecalho: null,
        rodape: [],
        // A linha da agenda no dia, com as unidades solicitantes (as reservas do dia) na mesma linha.
        linha: [
          coluna('Data', [{ campo: 'data' }], 1.2),
          coluna('Agenda', [{ campo: 'agenda_codigo' }], 0.8),
          coluna('Profissional', codigoNome('profissional_codigo', 'profissional'), 3),
          coluna('Cotas', [{ totalizador: 'total_cotas' }], 0.8, 'direita'),
          coluna('Utilizadas', [{ totalizador: 'total_utilizadas' }], 0.8, 'direita'),
          coluna('Unidades Solicitantes', [{ campo: 'unidades_solicitantes' }], 3),
        ],
      },
    ],
    detalhe: { modo: 'nenhum' },
    totaisGerais: [],
  },
};

/** Todos os agendamentos do dia, com o cancelado (como o legado); o remarcado só na data nova. */
export const AG05: DefinicaoRelatorioFixo = {
  id: 'AG05',
  codigo: 'AG05',
  titulo: 'Relatório de Agendamentos por Data e Hora',
  descricao: 'Todos os agendamentos de cada dia por unidade realizadora e solicitante, agenda por agenda, com a hora inicial e a final. Conta o cancelado, como o sistema anterior; o remarcado conta só na data nova.',
  categoria: AGENDA,
  palavrasChave: ['por data', 'por hora', 'data e hora', 'horários', 'agenda do dia', 'cancelados'],
  permissoes: [],
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas('hora_inicial', 'hora_final', 'paciente_codigo', 'paciente', 'paciente_sexo', 'paciente_data_nascimento'),
    filtros: [SEM_REMARCADO],
    agrupamentos: [{ campo: 'data_agendada' }, { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] }, { campo: 'unidade_solicitante', exibir: ['unidade_solicitante_codigo'] }],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem', rotulo: 'Agendamentos' }],
    totalGeral: false,
    // Agenda por agenda (pelo código, que não aparece), com os horários em sequência, como o legado.
    ordenacao: [{ campo: 'agenda_codigo' }, { campo: 'hora_inicial' }],
  },
  formulario: [periodo('data_agendada', 'Período Solicitado', 'este_mes')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Relatório de Agendamentos por Data e Hora',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Data: ' }, { campo: 'data_agendada' }], quebraPagina: true, rodape: [total('Total por Data', 'agendamentos')] },
      {
        cabecalho: [{ texto: 'Unidade Realizadora: ' }, ...codigoNome('unidade_realizadora_codigo', 'unidade_realizadora', ' ')],
        juntoAoAnterior: true,
        rodape: [total('Total por Realizadora', 'agendamentos')],
      },
      {
        cabecalho: [{ texto: 'Unidade Solicitante: ' }, ...codigoNome('unidade_solicitante_codigo', 'unidade_solicitante', ' ')],
        rodape: [total('Total por Solicitante', 'agendamentos')],
      },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        coluna('Hora Inicial', [{ campo: 'hora_inicial' }], 1),
        coluna('Hora Final', [{ campo: 'hora_final' }], 1),
        coluna('Paciente', codigoNome('paciente_codigo', 'paciente', ' '), 5),
        coluna('Sexo', [{ campo: 'paciente_sexo', formato: 'valor' }], 0.6),
        coluna('Dt. Nasc.', [{ campo: 'paciente_data_nascimento' }], 1.5),
      ],
    },
    totaisGerais: [],
  },
};

/**
 * Qtde Agendamentos: todos, com o cancelado (como o legado; o remarcado só na data nova). Não Executados: a falta
 * lançada. Executados: o agendamento com atendimento realizado. A quantidade não é a soma dos outros dois.
 */
export const AG07: DefinicaoRelatorioFixo = {
  id: 'AG07',
  codigo: 'AG07',
  titulo: 'Relatório de Agendas Marcadas x Realizadas - Analítico',
  descricao:
    'Agendamentos de cada dia por unidade solicitante e especialidade. Qtde conta o cancelado, como o sistema anterior (o remarcado só na data nova); Não Executados: falta lançada; Executados: atendimento realizado.',
  categoria: AGENDA,
  palavrasChave: ['marcadas x realizadas', 'marcadas', 'realizadas', 'executados', 'não executados', 'faltas', 'faltosos', 'especialidade', 'unidade solicitante'],
  permissoes: [],
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    modo: 'sintetico',
    filtros: [SEM_REMARCADO],
    // A data com o título do legado, como a coluna do PDF (é o título da coluna no XLSX e no CSV).
    agrupamentos: [
      { campo: 'unidade_solicitante', exibir: ['unidade_solicitante_codigo'] },
      { campo: 'especialidade', exibir: ['cbo'] },
      { campo: 'data_agendada', rotulo: 'Data Agendada' },
    ],
    totalizadores: [
      { id: 'agendamentos', funcao: 'contagem', rotulo: 'Qtde Agendamentos' },
      { id: 'nao_executados', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }], rotulo: 'Não Executados' },
      { id: 'executados', funcao: 'contagem', condicoes: [{ campo: 'executado', operador: 'igual', valores: [true] }], rotulo: 'Executados' },
    ],
  },
  formulario: [periodo('data_agendada', 'Período', 'este_mes')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Relatório de Agendas Marcadas x Realizadas - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Unidade Solicitante: ' }, ...codigoNome('unidade_solicitante_codigo', 'unidade_solicitante', ' ')], rodape: [] },
      {
        cabecalho: [{ texto: 'Especialidade: ' }, ...codigoNome('cbo', 'especialidade', ' ')],
        rodape: [total('Total de Agendamentos por Especialidade', 'agendamentos'), total('Total Não Executados', 'nao_executados'), total('Total Executados', 'executados')],
      },
      {
        cabecalho: null,
        rodape: [],
        linha: [
          coluna('Data Agendada', [{ campo: 'data_agendada' }], 1),
          coluna('Qtde Agendamentos', [{ totalizador: 'agendamentos' }], 1, 'direita'),
          coluna('Não Executados', [{ totalizador: 'nao_executados' }], 1, 'direita'),
          coluna('Executados', [{ totalizador: 'executados' }], 1, 'direita'),
        ],
      },
    ],
    detalhe: { modo: 'nenhum' },
    totaisGerais: [total('Total Geral por Especialidade', 'agendamentos'), total('Total Geral não Executados', 'nao_executados'), total('Total Geral Executados', 'executados')],
  },
};

/**
 * Desenhado na Fase 1 (o legado não tem dado de remarcação; o usuário liberou o desenho e ajusta com o sistema em
 * produção): a fonte Remarcações, uma linha por remarcação ou remanejamento em lote do histórico do agendamento,
 * inclusive a remarcação depois da falta (a falta continua na data antiga).
 */
export const AG08: DefinicaoRelatorioFixo = {
  id: 'AG08',
  codigo: 'AG08',
  titulo: 'Relatório de Reagendamento de Pacientes',
  descricao: 'Remarcações e remanejamentos em lote feitos no período, por unidade realizadora e profissional: data e hora anteriores e novas, motivo, canal e quem reagendou. Inclui a remarcação depois da falta.',
  categoria: AGENDA,
  palavrasChave: ['reagendamento', 'reagendados', 'remarcação', 'remarcados', 'remanejamento', 'motivo'],
  permissoes: [],
  especificacao: {
    v: 1,
    fonte: 'remarcacoes',
    colunas: colunas('remarcado_em', 'paciente_codigo', 'paciente', 'data_hora_anterior', 'nova_data_hora', 'tipo', 'motivo', 'canal', 'remarcado_por'),
    agrupamentos: [
      { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] },
      { campo: 'profissional', exibir: ['profissional_codigo', 'especialidade'] },
    ],
    totalizadores: [{ id: 'reagendamentos', funcao: 'contagem', rotulo: 'Reagendamentos' }],
    ordenacao: [{ campo: 'remarcado_em' }],
  },
  formulario: [
    // O rótulo do PDF do legado ("Período"); o período é a data em que o reagendamento foi feito.
    periodo('remarcado_em', 'Período', 'este_mes', 'Data em que o reagendamento foi feito.'),
    { chave: 'unidade', rotulo: 'Unidade Realizadora', tipo: 'lista', campo: 'unidade_realizadora', obrigatorio: false, multiplo: true },
    { chave: 'profissional', rotulo: 'Profissional', tipo: 'lista', campo: 'profissional', obrigatorio: false, multiplo: true },
    { chave: 'especialidade', rotulo: 'Especialidade', tipo: 'lista', campo: 'especialidade', obrigatorio: false, multiplo: true },
  ],
  layout: {
    orientacao: 'paisagem',
    titulo: 'Relatório de Reagendamento de Pacientes',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Unidade Realizadora: ' }, ...codigoNome('unidade_realizadora_codigo', 'unidade_realizadora')], rodape: [] },
      {
        cabecalho: [{ texto: 'Profissional: ' }, ...codigoNome('profissional_codigo', 'profissional'), { campo: 'especialidade', prefixo: '    Especialidade: ' }],
        rodape: [total('Reagendamentos por Profissional', 'reagendamentos')],
      },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        coluna('Data do reagendamento', [{ campo: 'remarcado_em' }], 2.4),
        coluna('Paciente', codigoNome('paciente_codigo', 'paciente'), 2.8),
        coluna('Data e hora anteriores', [{ campo: 'data_hora_anterior' }], 2.4),
        coluna('Nova data e hora', [{ campo: 'nova_data_hora' }], 2),
        coluna('Tipo', [{ campo: 'tipo' }], 2.4),
        coluna('Motivo', [{ campo: 'motivo' }], 3),
        coluna('Canal', [{ campo: 'canal' }], 1.1),
        coluna('Usuário', [{ campo: 'remarcado_por' }], 2.3),
      ],
    },
    totaisGerais: [total('Total Geral', 'reagendamentos')],
  },
};

/**
 * Conferência por profissional e dia. O detalhe lista só os agendados (sem o cancelado e o remarcado); o atendimento
 * sem agendamento (de todo tipo, fora o cancelado) conta só no "Total Sem Agenda", e o dia de agenda com vaga oferecida
 * só faz o grupo do profissional no dia aparecer (com os totais 0). "Não Compareceram" ("Agendado que não virou
 * atendimento"): o agendado sem atendimento realizado, com a falta lançada ou não. A Situação: "Atendido", "Não Atendido"
 * (o atendimento existe e não foi realizado) ou vazia (sem atendimento, e o código do atendimento também vazio).
 */
export const AG09: DefinicaoRelatorioFixo = {
  id: 'AG09',
  codigo: 'AG09',
  titulo: 'Relatório de Conferência de Agendamentos e Atendimentos - Analítico',
  descricao:
    'Agendados de cada profissional por dia, com o código e a situação do atendimento, e os atendimentos sem agenda. Não Compareceram: o agendado que não virou atendimento realizado (sem atendimento ou não realizado), com falta lançada ou não. Sem o cancelado.',
  categoria: AGENDA,
  palavrasChave: ['conferência', 'faltosos', 'faltas', 'não compareceram', 'sem agenda', 'atendimentos', 'atendidos'],
  permissoes: [],
  especificacao: {
    v: 1,
    fonte: 'conferencia',
    colunas: colunas('paciente_codigo', 'paciente', 'hora', 'agenda_codigo', 'atendimento_codigo', 'resultado_atendimento'),
    // Sem o cancelado e o remarcado; o atendimento sem agendamento e o dia de agenda ficam (a situação vazia não é
    // "diferente" de nada). O dia de agenda só entra a pedido (a conferência sem o filtro do registro não o traz).
    filtros: [
      { campo: 'situacao_agendamento', operador: 'diferente', valores: ['CANCELADO', 'REMARCADO'] },
      { campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO', 'SEM_AGENDAMENTO', 'DIA_AGENDA'] },
    ],
    filtrosDoDetalhe: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }],
    agrupamentos: [{ campo: 'unidade', exibir: ['unidade_codigo'] }, { campo: 'profissional', exibir: ['profissional_codigo'] }, { campo: 'data' }],
    totalizadores: [
      { id: 'agendados', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }], rotulo: 'Total de Agendados' },
      { id: 'nao_compareceram', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu_sem_atendimento', operador: 'igual', valores: [true] }], rotulo: 'Total Não Compareceram' },
      { id: 'sem_agenda', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['SEM_AGENDAMENTO'] }], rotulo: 'Total Sem Agenda' },
    ],
    totalGeral: false,
    ordenacao: [{ campo: 'hora' }],
  },
  formulario: [periodo('data', 'Período', 'este_mes')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Relatório de Conferência de Agendamentos e Atendimentos - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Unidade Realizadora: ' }, ...codigoNome('unidade_codigo', 'unidade', ' ')], rodape: [] },
      {
        cabecalho: [{ texto: 'Profissional: ' }, ...codigoNome('profissional_codigo', 'profissional', ' ')],
        // O atendimento sem responsável.
        semValor: 'Profissional: Sem profissional',
        quebraPagina: true,
        rodape: [],
      },
      {
        cabecalho: [{ texto: 'Data Agendamento: ' }, { campo: 'data' }],
        quebraPagina: true,
        rodape: [total('Total de Agendados', 'agendados'), total('Total Não Compareceram', 'nao_compareceram'), total('Total Sem Agenda', 'sem_agenda')],
      },
    ],
    detalhe: {
      modo: 'linhas',
      linhas: [
        [{ texto: 'Paciente: ' }, ...codigoNome('paciente_codigo', 'paciente', ' ')],
        [
          { campo: 'hora', prefixo: 'Hora Agendamento: ' },
          { campo: 'agenda_codigo', prefixo: '   Código da Agenda: ' },
          { texto: '   Código do Atendimento: ' },
          { campo: 'atendimento_codigo' },
          { texto: '   Situação: ' },
          { campo: 'resultado_atendimento' },
        ],
      ],
    },
    totaisGerais: [],
  },
};

/** Os sete, na ordem do código (a lista da tela ordena pela categoria e pelo código). */
export const RELATORIOS_AG: readonly DefinicaoRelatorioFixo[] = [AG02, AG03, AG04, AG05, AG07, AG08, AG09];
