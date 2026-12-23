/**
 * Migração do legado (Fase 1, critério 3 "mesmos dados"): importação dos dados do sistema anterior (o módulo "Gestão da
 * Saúde" do Assessor Público) com modelo por entidade, prévia, aplicação em lotes idempotente e retomável, vínculo
 * origem → destino e conferência de totais. A fonte dos dados do legado ainda não é conhecida (DECISOES-FASE-1.md): o
 * formato padrão é a planilha (CSV ou XLSX) no modelo de cada entidade; outra fonte (cópia do banco, outro layout) entra
 * como um leitor novo na API, que entrega as mesmas linhas com cabeçalho.
 *
 * Aqui ficam o registro das entidades, as colunas do modelo (com a explicação, o exemplo sintético e os cabeçalhos
 * reconhecidos), os motivos de recusa e de aviso, as faixas da conferência e os contratos da API.
 */
import { cnsFromBase, completeCpf } from './documents';

// ─── Entidades ────────────────────────────────────────────────────────────────

/**
 * Entidades do legado, na ordem em que a migração anda (cada entrega importa a parte que cobre). Só as `disponivel`
 * aceitam arquivo; as outras aparecem no assistente com a entrega em que chegam. As chaves ficam gravadas nas
 * importações e nos vínculos (legacy_imports.entity, legacy_links.entity): não se renomeiam. `depende`: a entidade que
 * precisa estar aplicada antes, no mesmo sistema (PESSOAS, AGENDAS, as cotas do dia se houver, AGENDAMENTOS,
 * ATENDIMENTOS e ENCAMINHAMENTOS); `singular` e `plural`: o que cada item da prévia é (a agenda reúne as linhas dos
 * turnos dela).
 */
export const ENTIDADES_MIGRACAO = {
  PESSOAS: {
    rotulo: 'Pessoas',
    descricao: 'Cadastro das pessoas atendidas: identificação, documentos, contato, endereço, situação e óbito.',
    disponivel: true,
    entrega: 1,
    depende: null,
    singular: 'cadastro',
    plural: 'cadastros',
  },
  AGENDAS: {
    rotulo: 'Agendas',
    descricao: 'Grades de horário dos profissionais, com vigência, vagas, cotas por tipo de vaga e reservas por unidade solicitante.',
    disponivel: true,
    entrega: 2,
    depende: 'PESSOAS',
    singular: 'agenda',
    plural: 'agendas',
  },
  COTAS_DIA: {
    rotulo: 'Cotas do dia',
    descricao: 'Opcional: as cotas de cada dia que já passou (o AG04 do sistema anterior), com as unidades solicitantes.',
    disponivel: true,
    entrega: 2,
    depende: 'AGENDAS',
    singular: 'dia',
    plural: 'dias',
  },
  AGENDAMENTOS: {
    rotulo: 'Agendamentos',
    descricao: 'Consultas marcadas, confirmadas, atendidas, faltas, cancelamentos e remarcações, do passado e de hoje em diante.',
    disponivel: true,
    entrega: 2,
    depende: 'AGENDAS',
    singular: 'agendamento',
    plural: 'agendamentos',
  },
  ATENDIMENTOS: {
    rotulo: 'Atendimentos',
    descricao: 'Histórico dos atendimentos: a pessoa, o profissional, a unidade, o início e o fim, a situação (realizado, sem registro, cancelado) e o agendamento de que veio.',
    disponivel: true,
    entrega: 3,
    depende: 'AGENDAMENTOS',
    singular: 'atendimento',
    plural: 'atendimentos',
  },
  ENCAMINHAMENTOS: {
    rotulo: 'Encaminhamentos',
    descricao: 'Encaminhamentos e guias emitidos: o destino, a via, a prioridade, o motivo, a situação e o acompanhamento (marcação, realização, contrarreferência).',
    disponivel: true,
    entrega: 3,
    depende: 'ATENDIMENTOS',
    singular: 'encaminhamento',
    plural: 'encaminhamentos',
  },
} as const satisfies Record<string, { rotulo: string; descricao: string; disponivel: boolean; entrega: number; depende: string | null; singular: string; plural: string }>;
export type EntidadeMigracao = keyof typeof ENTIDADES_MIGRACAO;
export const ENTIDADES_DISPONIVEIS = (Object.keys(ENTIDADES_MIGRACAO) as EntidadeMigracao[]).filter((e) => ENTIDADES_MIGRACAO[e].disponivel);

export function isEntidadeMigracao(value: unknown): value is EntidadeMigracao {
  return typeof value === 'string' && Object.hasOwn(ENTIDADES_MIGRACAO, value);
}

/** A entidade que precisa estar aplicada antes desta, no mesmo sistema (null: nenhuma). */
export function dependenciaDaEntidade(entidade: EntidadeMigracao): EntidadeMigracao | null {
  return ENTIDADES_MIGRACAO[entidade].depende as EntidadeMigracao | null;
}

// ─── Colunas do modelo ────────────────────────────────────────────────────────

export type GrupoColuna =
  | 'Identificação'
  | 'Documentos'
  | 'Contato'
  | 'Endereço'
  | 'Situação'
  | 'Responsável legal'
  | 'Agenda'
  | 'Vigência e turno'
  | 'Cotas e reservas'
  | 'Cotas do dia'
  | 'Agendamento'
  | 'Solicitante e digitação'
  | 'Cancelamento e remarcação'
  | 'Atendimento'
  | 'Profissional e unidade'
  | 'Encaminhamento'
  | 'Acompanhamento';

/** Coluna do modelo de uma entidade: o cabeçalho (`campo`), a explicação, o exemplo e os cabeçalhos reconhecidos. */
export interface ColunaModelo {
  /** Cabeçalho do modelo e chave do campo (estável: fica no mapeamento salvo e nos vínculos). */
  campo: string;
  rotulo: string;
  grupo: GrupoColuna;
  obrigatoria: boolean;
  /** O que a coluna aceita, em poucas palavras. */
  formato: string;
  descricao: string;
  /** Valor da linha de exemplo do modelo (sintético). */
  exemplo: string;
  /** Outros cabeçalhos reconhecidos no mapeamento automático (comparados sem acento, caixa ou pontuação). */
  sinonimos: readonly string[];
}

/** Prefixo do código da linha de exemplo do modelo: a linha que ficou no arquivo é recusada (LINHA_EXEMPLO). */
export const PREFIXO_EXEMPLO = 'EXEMPLO-';

/** Documentos sintéticos da linha de exemplo (dígitos calculados; não são de ninguém). */
const CPF_EXEMPLO = completeCpf('900800700');
const CNS_EXEMPLO = cnsFromBase('29008007006');

/**
 * Colunas do modelo de pessoas. É o modelo genérico: os campos exatos do Assessor Público só virão com os prints da
 * tela Pessoa (FASE-1.md). Ponto de extensão: um campo do legado que faltar entra aqui (com o sinônimo do cabeçalho do
 * legado) e na normalização da API (modules/migracao/pessoas.ts). Campos ainda sem lugar no modelo: mais de um CNS,
 * certidão, título, CTPS, passaporte, escolaridade, ocupação e situação no mercado de trabalho.
 */
export const COLUNAS_PESSOAS: readonly ColunaModelo[] = [
  {
    campo: 'codigo_legado',
    rotulo: 'Código no sistema anterior',
    grupo: 'Identificação',
    obrigatoria: true,
    formato: 'Texto, até 40 caracteres',
    descricao: 'Código ou prontuário da pessoa no sistema anterior. É a chave da migração: o mesmo código atualiza o mesmo cadastro, sem duplicar.',
    exemplo: `${PREFIXO_EXEMPLO}0001`,
    sinonimos: [
      'codigo',
      'cod',
      'cod_pessoa',
      'codigo_pessoa',
      'codigo_da_pessoa',
      'cod_paciente',
      'codigo_paciente',
      'id',
      'id_pessoa',
      'id_paciente',
      'prontuario',
      'numero_prontuario',
      'n_prontuario',
      'no_prontuario',
      'matricula',
      'registro',
    ],
  },
  {
    campo: 'nome',
    rotulo: 'Nome civil',
    grupo: 'Identificação',
    obrigatoria: true,
    formato: 'Texto, de 3 a 150 caracteres',
    descricao: 'Nome completo de registro civil.',
    exemplo: 'Maria Exemplo da Silva',
    sinonimos: ['nome_completo', 'nome_civil', 'nome_pessoa', 'nome_da_pessoa', 'nome_paciente', 'nome_do_paciente', 'paciente', 'pessoa'],
  },
  {
    campo: 'nome_social',
    rotulo: 'Nome social',
    grupo: 'Identificação',
    obrigatoria: false,
    formato: 'Texto, até 150 caracteres',
    descricao: 'Nome pelo qual a pessoa quer ser chamada, quando houver.',
    exemplo: '',
    sinonimos: ['nome_de_preferencia', 'apelido_social'],
  },
  {
    campo: 'data_nascimento',
    rotulo: 'Data de nascimento',
    grupo: 'Identificação',
    obrigatoria: true,
    formato: 'dd/mm/aaaa (também aaaa-mm-dd ou célula de data)',
    descricao: 'Data de nascimento. Não pode ser depois de hoje.',
    exemplo: '15/03/1985',
    sinonimos: ['nascimento', 'data_de_nascimento', 'data_nasc', 'dt_nascimento', 'dt_nasc', 'dtnasc', 'nasc'],
  },
  {
    campo: 'sexo',
    rotulo: 'Sexo',
    grupo: 'Identificação',
    obrigatoria: true,
    formato: 'M ou F (também Masculino ou Feminino)',
    descricao: 'Sexo de registro. Outros valores são recusados até os prints do legado dizerem como tratá-los.',
    exemplo: 'F',
    sinonimos: ['sexo_biologico', 'sx'],
  },
  {
    campo: 'cpf',
    rotulo: 'CPF',
    grupo: 'Documentos',
    obrigatoria: false,
    formato: '11 dígitos, com ou sem pontuação',
    descricao: 'CPF da própria pessoa. O dígito é conferido: CPF inválido recusa a linha.',
    exemplo: CPF_EXEMPLO,
    sinonimos: ['numero_cpf', 'nr_cpf', 'n_cpf', 'no_cpf', 'cpf_paciente', 'cpf_pessoa'],
  },
  {
    campo: 'cns',
    rotulo: 'CNS (Cartão SUS)',
    grupo: 'Documentos',
    obrigatoria: false,
    formato: '15 dígitos, com ou sem espaços',
    descricao: 'Cartão Nacional de Saúde da própria pessoa. O dígito é conferido: CNS inválido recusa a linha.',
    exemplo: CNS_EXEMPLO,
    sinonimos: ['cartao_sus', 'cartao_do_sus', 'carteira_sus', 'cartao_nacional_de_saude', 'numero_cns', 'nr_cns', 'n_cns', 'no_cns', 'cns_paciente', 'numero_cartao_sus'],
  },
  {
    campo: 'nome_mae',
    rotulo: 'Nome da mãe',
    grupo: 'Identificação',
    obrigatoria: false,
    formato: 'Texto, até 150 caracteres',
    descricao: 'Nome completo da mãe. Junto com o nome e o nascimento, identifica a mesma pessoa sem CPF e CNS.',
    exemplo: 'Joana Exemplo da Silva',
    sinonimos: ['mae', 'nome_da_mae', 'filiacao_mae', 'nome_mae_paciente'],
  },
  {
    campo: 'nome_pai',
    rotulo: 'Nome do pai',
    grupo: 'Identificação',
    obrigatoria: false,
    formato: 'Texto, até 150 caracteres',
    descricao: 'Nome completo do pai.',
    exemplo: '',
    sinonimos: ['pai', 'nome_do_pai', 'filiacao_pai'],
  },
  {
    campo: 'raca_cor',
    rotulo: 'Raça/cor',
    grupo: 'Identificação',
    obrigatoria: false,
    formato: '01 a 05 ou 99 (também Branca, Preta, Parda, Amarela ou Indígena)',
    descricao: 'Raça/cor nos códigos do e-SUS. Vazio vira 99 (sem informação).',
    exemplo: '03',
    sinonimos: ['raca', 'cor', 'raca_cor_etnia', 'cor_raca'],
  },
  {
    campo: 'etnia',
    rotulo: 'Etnia indígena',
    grupo: 'Identificação',
    obrigatoria: false,
    formato: 'Código de 4 dígitos',
    descricao: 'Etnia da tabela do SUS. Só é guardada com raça/cor indígena (05).',
    exemplo: '',
    sinonimos: ['cod_etnia', 'codigo_etnia'],
  },
  {
    campo: 'nacionalidade',
    rotulo: 'Nacionalidade',
    grupo: 'Identificação',
    obrigatoria: false,
    formato: 'Código de 3 dígitos (010 = brasileira, também "Brasileira")',
    descricao: 'Vazio vira 010 (brasileira).',
    exemplo: '010',
    sinonimos: ['cod_nacionalidade', 'codigo_nacionalidade'],
  },
  {
    campo: 'telefone_celular',
    rotulo: 'Celular',
    grupo: 'Contato',
    obrigatoria: false,
    formato: 'DDD e número (10 ou 11 dígitos)',
    descricao: 'Celular com DDD. O 55 do país e o 0 da discagem são tirados.',
    exemplo: '(63) 99999-0000',
    sinonimos: ['celular', 'telefone', 'fone', 'tel', 'telefone_1', 'telefone1', 'fone_celular', 'tel_celular', 'whatsapp'],
  },
  {
    campo: 'telefone_fixo',
    rotulo: 'Telefone fixo',
    grupo: 'Contato',
    obrigatoria: false,
    formato: 'DDD e número (10 dígitos)',
    descricao: 'Telefone fixo com DDD.',
    exemplo: '(63) 3311-0000',
    sinonimos: ['fixo', 'fone_fixo', 'tel_fixo', 'telefone_residencial', 'fone_residencial', 'telefone_2', 'telefone2'],
  },
  {
    campo: 'telefone_recado',
    rotulo: 'Telefone de recado',
    grupo: 'Contato',
    obrigatoria: false,
    formato: 'DDD e número (10 ou 11 dígitos)',
    descricao: 'Telefone de outra pessoa para deixar recado.',
    exemplo: '',
    sinonimos: ['recado', 'fone_recado', 'tel_recado', 'telefone_contato', 'telefone_3', 'telefone3'],
  },
  {
    campo: 'contato_recado',
    rotulo: 'Com quem falar no recado',
    grupo: 'Contato',
    obrigatoria: false,
    formato: 'Texto, até 80 caracteres',
    descricao: 'Nome de quem atende o telefone de recado.',
    exemplo: '',
    sinonimos: ['contato', 'nome_contato', 'falar_com', 'nome_recado'],
  },
  {
    campo: 'email',
    rotulo: 'E-mail',
    grupo: 'Contato',
    obrigatoria: false,
    formato: 'Endereço de e-mail',
    descricao: 'E-mail da pessoa.',
    exemplo: 'maria.exemplo@example.com',
    sinonimos: ['e_mail', 'correio_eletronico', 'endereco_eletronico'],
  },
  {
    campo: 'cep',
    rotulo: 'CEP',
    grupo: 'Endereço',
    obrigatoria: false,
    formato: '8 dígitos',
    descricao: 'CEP do endereço.',
    exemplo: '77400-000',
    sinonimos: ['cep_residencia', 'codigo_postal'],
  },
  {
    campo: 'logradouro',
    rotulo: 'Logradouro',
    grupo: 'Endereço',
    obrigatoria: false,
    formato: 'Texto, até 150 caracteres',
    descricao: 'Rua, avenida, travessa.',
    exemplo: 'Rua Exemplo',
    sinonimos: ['endereco', 'rua', 'endereco_logradouro', 'logradouro_residencia'],
  },
  {
    campo: 'numero',
    rotulo: 'Número',
    grupo: 'Endereço',
    obrigatoria: false,
    formato: 'Texto, até 20 caracteres',
    descricao: 'Número do endereço (S/N quando não houver).',
    exemplo: '100',
    sinonimos: ['num', 'nro', 'numero_endereco', 'n_endereco', 'numero_residencia'],
  },
  {
    campo: 'complemento',
    rotulo: 'Complemento',
    grupo: 'Endereço',
    obrigatoria: false,
    formato: 'Texto, até 100 caracteres',
    descricao: 'Quadra, lote, apartamento.',
    exemplo: 'Casa',
    sinonimos: ['compl', 'complemento_endereco'],
  },
  {
    campo: 'bairro',
    rotulo: 'Bairro',
    grupo: 'Endereço',
    obrigatoria: false,
    formato: 'Texto, até 100 caracteres',
    descricao: 'Bairro ou setor.',
    exemplo: 'Setor Central',
    sinonimos: ['setor', 'bairro_residencia', 'nome_bairro'],
  },
  {
    campo: 'municipio',
    rotulo: 'Município',
    grupo: 'Endereço',
    obrigatoria: false,
    formato: 'Texto, até 100 caracteres',
    descricao: 'Nome do município de residência.',
    exemplo: 'Gurupi',
    sinonimos: ['cidade', 'municipio_residencia', 'cidade_residencia', 'nome_municipio'],
  },
  {
    campo: 'uf',
    rotulo: 'UF',
    grupo: 'Endereço',
    obrigatoria: false,
    formato: 'Sigla de 2 letras',
    descricao: 'Estado do endereço.',
    exemplo: 'TO',
    sinonimos: ['estado', 'sigla_uf', 'uf_residencia'],
  },
  {
    campo: 'codigo_ibge_municipio',
    rotulo: 'Código IBGE do município',
    grupo: 'Endereço',
    obrigatoria: false,
    formato: '6 ou 7 dígitos',
    descricao: 'Código do município de residência no IBGE.',
    exemplo: '1709500',
    sinonimos: ['ibge', 'codigo_ibge', 'cod_ibge', 'ibge_municipio', 'cod_municipio', 'codigo_municipio'],
  },
  {
    campo: 'ponto_referencia',
    rotulo: 'Ponto de referência',
    grupo: 'Endereço',
    obrigatoria: false,
    formato: 'Texto, até 200 caracteres',
    descricao: 'Como chegar ao endereço.',
    exemplo: 'Próximo à praça',
    sinonimos: ['referencia', 'ponto_de_referencia'],
  },
  {
    campo: 'rg',
    rotulo: 'RG',
    grupo: 'Documentos',
    obrigatoria: false,
    formato: 'Texto, até 20 caracteres',
    descricao: 'Número da carteira de identidade.',
    exemplo: '1234567',
    sinonimos: ['identidade', 'numero_rg', 'carteira_de_identidade', 'documento_identidade'],
  },
  {
    campo: 'rg_orgao_emissor',
    rotulo: 'Órgão emissor do RG',
    grupo: 'Documentos',
    obrigatoria: false,
    formato: 'Texto, até 20 caracteres',
    descricao: 'Órgão que emitiu o RG (SSP, por exemplo).',
    exemplo: 'SSP',
    sinonimos: ['orgao_emissor', 'orgao_expedidor', 'emissor_rg', 'rg_orgao'],
  },
  {
    campo: 'rg_uf',
    rotulo: 'UF do RG',
    grupo: 'Documentos',
    obrigatoria: false,
    formato: 'Sigla de 2 letras',
    descricao: 'Estado que emitiu o RG.',
    exemplo: 'TO',
    sinonimos: ['uf_rg', 'uf_emissor', 'uf_identidade'],
  },
  {
    campo: 'nis',
    rotulo: 'NIS (PIS/PASEP)',
    grupo: 'Documentos',
    obrigatoria: false,
    formato: '11 dígitos',
    descricao: 'Número de Identificação Social.',
    exemplo: '',
    sinonimos: ['pis', 'nit', 'pis_pasep', 'nis_pis', 'numero_nis'],
  },
  {
    campo: 'situacao',
    rotulo: 'Situação do cadastro',
    grupo: 'Situação',
    obrigatoria: false,
    formato: 'ATIVO ou INATIVO (também S/N)',
    descricao: 'Situação do cadastro no sistema anterior. Vazio vira ativo.',
    exemplo: 'ATIVO',
    sinonimos: ['status', 'ativo', 'situacao_cadastro', 'status_cadastro'],
  },
  {
    campo: 'motivo_inativacao',
    rotulo: 'Motivo da inativação',
    grupo: 'Situação',
    obrigatoria: false,
    formato: 'Texto, até 300 caracteres',
    descricao: 'Por que o cadastro está inativo. Sem ele, fica "Inativo no sistema anterior".',
    exemplo: '',
    sinonimos: ['motivo', 'motivo_situacao', 'motivo_inativo'],
  },
  {
    campo: 'data_obito',
    rotulo: 'Data do óbito',
    grupo: 'Situação',
    obrigatoria: false,
    formato: 'dd/mm/aaaa',
    descricao: 'Data do óbito, quando houver. Data inválida recusa a linha (a pessoa não pode entrar como viva por engano).',
    exemplo: '',
    sinonimos: ['obito', 'dt_obito', 'data_do_obito', 'data_falecimento', 'dt_falecimento', 'falecimento'],
  },
  {
    campo: 'responsavel_nome',
    rotulo: 'Responsável legal: nome',
    grupo: 'Responsável legal',
    obrigatoria: false,
    formato: 'Texto, de 3 a 150 caracteres',
    descricao: 'Responsável legal de menor de idade ou de pessoa incapaz.',
    exemplo: '',
    sinonimos: ['responsavel', 'nome_responsavel', 'responsavel_legal', 'nome_do_responsavel'],
  },
  {
    campo: 'responsavel_cpf',
    rotulo: 'Responsável legal: CPF',
    grupo: 'Responsável legal',
    obrigatoria: false,
    formato: '11 dígitos',
    descricao: 'CPF do responsável legal.',
    exemplo: '',
    sinonimos: ['cpf_responsavel', 'cpf_do_responsavel'],
  },
  {
    campo: 'responsavel_vinculo',
    rotulo: 'Responsável legal: vínculo',
    grupo: 'Responsável legal',
    obrigatoria: false,
    formato: 'Mãe, Pai, Avó/Avô, Irmã/Irmão, Tia/Tio, Tutor, Curador, Guarda judicial ou Outro',
    descricao: 'Vínculo do responsável com a pessoa. Sem ele, o responsável fica com "Outro vínculo".',
    exemplo: '',
    sinonimos: ['vinculo_responsavel', 'parentesco_responsavel', 'grau_parentesco', 'parentesco'],
  },
];

/**
 * Colunas do modelo de agendas: uma linha por turno de uma versão da grade (docs/AGENDA.md, seção 12). As linhas com o
 * mesmo código formam a agenda; com o mesmo começo de vigência, a versão. Os campos exatos do Assessor Público só virão
 * com os prints da tela da agenda: um campo do legado que faltar entra aqui (com o sinônimo) e na leitura da API
 * (modules/migracao/agendas.ts). O dia da semana e os tipos de vaga das cotas passam pelo de-para da prévia.
 */
export const COLUNAS_AGENDAS: readonly ColunaModelo[] = [
  {
    campo: 'codigo_agenda',
    rotulo: 'Código da agenda no sistema anterior',
    grupo: 'Agenda',
    obrigatoria: true,
    formato: 'Texto, até 40 caracteres',
    descricao:
      'A chave da agenda: as linhas com o mesmo código são os turnos da mesma agenda. Reimportar o mesmo código atualiza a mesma agenda, sem duplicar. O número vira o código da agenda no OmniSaúde, se estiver livre.',
    exemplo: `${PREFIXO_EXEMPLO}AG1`,
    sinonimos: ['codigo', 'cod_agenda', 'codigo_da_agenda', 'id_agenda', 'agenda', 'cod'],
  },
  {
    campo: 'unidade',
    rotulo: 'Unidade realizadora',
    grupo: 'Agenda',
    obrigatoria: true,
    formato: 'Código da unidade no sistema anterior ou CNES (7 dígitos)',
    descricao: 'Onde a agenda atende. Procurada pelo código do sistema anterior já gravado na unidade ou pelo CNES. A unidade precisa estar cadastrada na Administração.',
    exemplo: '0001',
    sinonimos: ['unidade_realizadora', 'cod_unidade', 'codigo_unidade', 'unidade_executante', 'estabelecimento', 'local'],
  },
  {
    campo: 'unidade_cnes',
    rotulo: 'CNES da unidade realizadora',
    grupo: 'Agenda',
    obrigatoria: false,
    formato: '7 dígitos',
    descricao: 'Quando a coluna da unidade traz o código do sistema anterior: o CNES acha a unidade na primeira importação, e o código fica gravado nela para as próximas.',
    exemplo: '',
    sinonimos: ['cnes', 'cnes_unidade', 'cnes_realizadora'],
  },
  {
    campo: 'cpf_profissional',
    rotulo: 'CPF do profissional',
    grupo: 'Agenda',
    obrigatoria: true,
    formato: '11 dígitos, com ou sem pontuação',
    descricao: 'O profissional da agenda, procurado pelo CPF entre os usuários do OmniSaúde. Quem não estiver cadastrado entra na Administração (inativo, se já saiu) antes de importar de novo.',
    exemplo: CPF_EXEMPLO,
    sinonimos: ['cpf', 'cpf_medico', 'cpf_do_profissional', 'profissional_cpf'],
  },
  {
    campo: 'codigo_profissional',
    rotulo: 'Código do profissional no sistema anterior',
    grupo: 'Agenda',
    obrigatoria: false,
    formato: 'Texto, até 40 caracteres',
    descricao: 'Fica guardado no vínculo do profissional (os relatórios do legado mostram este código).',
    exemplo: '0042',
    sinonimos: ['cod_profissional', 'id_profissional', 'codigo_medico', 'cod_medico'],
  },
  {
    campo: 'nome_profissional',
    rotulo: 'Nome do profissional',
    grupo: 'Agenda',
    obrigatoria: false,
    formato: 'Texto',
    descricao: 'Só para as pendências: diz quem cadastrar quando o CPF não é de nenhum usuário. O nome que vale é o do cadastro do usuário.',
    exemplo: 'Profissional Exemplo',
    sinonimos: ['profissional', 'nome_medico', 'medico', 'nome_do_profissional'],
  },
  {
    campo: 'cbo',
    rotulo: 'CBO (especialidade)',
    grupo: 'Agenda',
    obrigatoria: true,
    formato: '6 dígitos',
    descricao: 'A ocupação da agenda (Classificação Brasileira de Ocupações).',
    exemplo: '225125',
    sinonimos: ['codigo_cbo', 'cbo_profissional', 'especialidade', 'ocupacao'],
  },
  {
    campo: 'nome',
    rotulo: 'Nome da agenda',
    grupo: 'Agenda',
    obrigatoria: false,
    formato: 'Texto, até 150 caracteres',
    descricao: 'Sem ele, a agenda fica com a especialidade e o nome do profissional.',
    exemplo: 'Clínica médica - manhã',
    sinonimos: ['nome_agenda', 'descricao', 'descricao_agenda'],
  },
  {
    campo: 'situacao',
    rotulo: 'Situação da agenda',
    grupo: 'Agenda',
    obrigatoria: false,
    formato: 'Ativa ou inativa (também A/I, S/N)',
    descricao: 'A agenda inativa no sistema anterior entra encerrada (sem vagas de hoje em diante). Sem a coluna, entra ativa.',
    exemplo: 'Ativa',
    sinonimos: ['situacao_agenda', 'ativa', 'status'],
  },
  {
    campo: 'vigencia_de',
    rotulo: 'Início da vigência',
    grupo: 'Vigência e turno',
    obrigatoria: true,
    formato: 'dd/mm/aaaa (também aaaa-mm-dd ou célula de data)',
    descricao: 'Começo da versão da grade. As linhas da agenda com o mesmo começo formam a mesma versão. O passado entra como estava.',
    exemplo: '02/02/2026',
    sinonimos: ['inicio_vigencia', 'data_inicio', 'vigencia_inicial', 'dt_inicio', 'vigencia'],
  },
  {
    campo: 'vigencia_ate',
    rotulo: 'Fim da vigência',
    grupo: 'Vigência e turno',
    obrigatoria: false,
    formato: 'dd/mm/aaaa ou vazio (sem fim)',
    descricao: 'Último dia da versão. Vazio: vale até a próxima versão da agenda (ou sem fim, na última).',
    exemplo: '',
    sinonimos: ['fim_vigencia', 'data_fim', 'vigencia_final', 'dt_fim'],
  },
  {
    campo: 'dia_semana',
    rotulo: 'Dia da semana',
    grupo: 'Vigência e turno',
    obrigatoria: true,
    formato: 'Nome do dia (segunda, seg...) ou o número do sistema anterior',
    descricao: 'O dia do turno. Os nomes são reconhecidos sozinhos. Os números (1 é domingo ou segunda?) são escolhidos no de-para da prévia.',
    exemplo: 'Segunda',
    sinonimos: ['dia', 'dia_da_semana', 'diasemana', 'dia_atendimento'],
  },
  {
    campo: 'inicio',
    rotulo: 'Início do turno',
    grupo: 'Vigência e turno',
    obrigatoria: true,
    formato: 'HH:MM',
    descricao: 'Hora em que o turno começa.',
    exemplo: '07:00',
    sinonimos: ['hora_inicio', 'hora_inicial', 'horario_inicio', 'inicio_turno'],
  },
  {
    campo: 'fim',
    rotulo: 'Fim do turno',
    grupo: 'Vigência e turno',
    obrigatoria: true,
    formato: 'HH:MM (até 24:00)',
    descricao: 'Hora em que o turno termina.',
    exemplo: '11:00',
    sinonimos: ['hora_fim', 'hora_final', 'horario_fim', 'fim_turno', 'termino'],
  },
  {
    campo: 'duracao_min',
    rotulo: 'Duração do horário (minutos)',
    grupo: 'Vigência e turno',
    obrigatoria: false,
    formato: 'Número de 1 a 240',
    descricao: 'Hora marcada: a duração de cada horário. O turno tem a duração ou as fichas, um dos dois.',
    exemplo: '20',
    sinonimos: ['duracao', 'intervalo', 'tempo_consulta', 'minutos', 'tempo_atendimento'],
  },
  {
    campo: 'fichas',
    rotulo: 'Fichas (ordem de chegada)',
    grupo: 'Vigência e turno',
    obrigatoria: false,
    formato: 'Número de 1 a 500',
    descricao: 'Ordem de chegada: quantas fichas o turno tem. O turno tem a duração ou as fichas, um dos dois.',
    exemplo: '',
    sinonimos: ['qtd_fichas', 'quantidade_fichas', 'numero_fichas'],
  },
  {
    campo: 'vagas_por_horario',
    rotulo: 'Vagas por horário',
    grupo: 'Vigência e turno',
    obrigatoria: false,
    formato: 'Número de 1 a 50 (vazio: 1)',
    descricao: 'Hora marcada: quantas pessoas no mesmo horário.',
    exemplo: '1',
    sinonimos: ['vagas', 'pacientes_por_horario', 'qtd_por_horario'],
  },
  {
    campo: 'cotas',
    rotulo: 'Cotas por tipo de vaga',
    grupo: 'Cotas e reservas',
    obrigatoria: false,
    formato: 'Tipo:quantidade separados por ponto e vírgula (o tipo sem quantidade não tem teto)',
    descricao: 'Os tipos de vaga do turno e a cota de cada um. Vazio: primeira consulta e retorno, sem teto. Os nomes dos tipos passam pelo de-para da prévia.',
    exemplo: 'Primeira consulta:8, Retorno:4',
    sinonimos: ['cota', 'tipos_vaga', 'tipos_de_vaga', 'cotas_tipo'],
  },
  {
    campo: 'reservas',
    rotulo: 'Reservas por unidade solicitante',
    grupo: 'Cotas e reservas',
    obrigatoria: false,
    formato: 'Unidade:vagas separados por ponto e vírgula (a unidade pelo código no sistema anterior ou CNES)',
    descricao: 'Vagas do turno guardadas para unidades solicitantes (o resto fica aberto a todas). A unidade que não existe entra como externa, com um nome provisório.',
    exemplo: '',
    sinonimos: ['reserva', 'unidades_solicitantes', 'solicitantes', 'cotas_solicitantes'],
  },
];

/**
 * Colunas do modelo das cotas do dia (opcional, se o legado exportar o AG04 em planilha): grava a linha do dia dos dias
 * passados com as cotas do sistema anterior, no lugar da que veio da grade.
 */
export const COLUNAS_COTAS_DIA: readonly ColunaModelo[] = [
  {
    campo: 'codigo_agenda',
    rotulo: 'Código da agenda no sistema anterior',
    grupo: 'Cotas do dia',
    obrigatoria: true,
    formato: 'Texto, até 40 caracteres',
    descricao: 'A agenda já importada. A agenda e a data são a chave: reimportar atualiza o mesmo dia.',
    exemplo: `${PREFIXO_EXEMPLO}AG1`,
    sinonimos: ['codigo', 'cod_agenda', 'agenda', 'id_agenda'],
  },
  {
    campo: 'data',
    rotulo: 'Data',
    grupo: 'Cotas do dia',
    obrigatoria: true,
    formato: 'dd/mm/aaaa (antes de hoje)',
    descricao: 'O dia das cotas. Só os dias que já passaram entram: de hoje em diante, as vagas vêm da grade.',
    exemplo: '02/02/2026',
    sinonimos: ['dia', 'data_agenda', 'dt_agenda'],
  },
  {
    campo: 'cotas',
    rotulo: 'Cotas',
    grupo: 'Cotas do dia',
    obrigatoria: true,
    formato: 'Número (0 ou mais)',
    descricao: 'As vagas oferecidas no dia (a coluna "Cotas" do AG04).',
    exemplo: '12',
    sinonimos: ['cota', 'vagas', 'qtd_cotas', 'quantidade'],
  },
  {
    campo: 'solicitantes',
    rotulo: 'Unidades solicitantes',
    grupo: 'Cotas do dia',
    obrigatoria: false,
    formato: 'Unidade:vagas separados por ponto e vírgula (a unidade pelo código no sistema anterior ou CNES)',
    descricao: 'As unidades solicitantes com vagas no dia (a coluna "Unidades Solicitantes" do AG04). Vazio: o dia era aberto a todas.',
    exemplo: '',
    sinonimos: ['unidades_solicitantes', 'reservas', 'solicitante'],
  },
];

/**
 * Colunas do modelo de agendamentos: um por linha, do passado e de hoje em diante (docs/AGENDA.md, seção 12). O tipo de
 * vaga e a situação passam pelo de-para da prévia. Os campos exatos do Assessor Público só virão com os prints.
 */
export const COLUNAS_AGENDAMENTOS: readonly ColunaModelo[] = [
  {
    campo: 'codigo_agendamento',
    rotulo: 'Código do agendamento no sistema anterior',
    grupo: 'Agendamento',
    obrigatoria: true,
    formato: 'Texto, até 40 caracteres',
    descricao: 'A chave do agendamento: reimportar o mesmo código não duplica (a situação que mudou no legado é atualizada). O número vira o código do agendamento no OmniSaúde, se estiver livre.',
    exemplo: `${PREFIXO_EXEMPLO}0001`,
    sinonimos: ['codigo', 'cod_agendamento', 'id_agendamento', 'numero_agendamento', 'agendamento', 'cod'],
  },
  {
    campo: 'codigo_agenda',
    rotulo: 'Código da agenda no sistema anterior',
    grupo: 'Agendamento',
    obrigatoria: true,
    formato: 'Texto, até 40 caracteres',
    descricao: 'A agenda já importada (a importação de agendas vem antes).',
    exemplo: `${PREFIXO_EXEMPLO}AG1`,
    sinonimos: ['cod_agenda', 'agenda', 'id_agenda', 'codigo_da_agenda'],
  },
  {
    campo: 'codigo_paciente',
    rotulo: 'Código da pessoa no sistema anterior',
    grupo: 'Agendamento',
    obrigatoria: true,
    formato: 'Texto, até 40 caracteres',
    descricao: 'A pessoa já importada (pelo código do sistema anterior da importação de pessoas).',
    exemplo: `${PREFIXO_EXEMPLO}0001`,
    sinonimos: ['cod_paciente', 'paciente', 'codigo_pessoa', 'cod_pessoa', 'id_paciente', 'codigo_legado'],
  },
  {
    campo: 'data',
    rotulo: 'Data agendada',
    grupo: 'Agendamento',
    obrigatoria: true,
    formato: 'dd/mm/aaaa (também aaaa-mm-dd ou célula de data)',
    descricao: 'O dia da consulta. Antes de hoje entra como aconteceu. De hoje em diante passa pela trava do dia e confere a vaga.',
    exemplo: '02/02/2026',
    sinonimos: ['data_agendada', 'data_agendamento', 'dt_agendamento', 'data_consulta', 'dia'],
  },
  {
    campo: 'hora_inicio',
    rotulo: 'Hora inicial',
    grupo: 'Agendamento',
    obrigatoria: true,
    formato: 'HH:MM',
    descricao: 'O horário do agendamento (na ordem de chegada, o horário da ficha).',
    exemplo: '07:00',
    sinonimos: ['hora', 'horario', 'hora_inicial', 'hora_agendada', 'inicio'],
  },
  {
    campo: 'hora_fim',
    rotulo: 'Hora final',
    grupo: 'Agendamento',
    obrigatoria: false,
    formato: 'HH:MM',
    descricao: 'Fim do horário. Vazio: a duração do horário na grade (na ficha, 1 minuto).',
    exemplo: '07:20',
    sinonimos: ['hora_final', 'fim', 'horario_fim'],
  },
  {
    campo: 'ficha',
    rotulo: 'Ficha',
    grupo: 'Agendamento',
    obrigatoria: false,
    formato: 'Número (1 ou mais)',
    descricao: 'Ordem de chegada: o número da ficha.',
    exemplo: '',
    sinonimos: ['numero_ficha', 'n_ficha', 'senha', 'ordem'],
  },
  {
    campo: 'tipo',
    rotulo: 'Tipo de vaga',
    grupo: 'Agendamento',
    obrigatoria: false,
    formato: 'O tipo do sistema anterior (de-para na prévia)',
    descricao: 'Primeira consulta, retorno ou outro tipo cadastrado na agenda. Os valores do arquivo são ligados aos tipos do OmniSaúde no de-para da prévia.',
    exemplo: 'Primeira consulta',
    sinonimos: ['tipo_vaga', 'tipo_de_vaga', 'tipo_agendamento', 'tipo_consulta', 'modalidade'],
  },
  {
    campo: 'situacao',
    rotulo: 'Situação',
    grupo: 'Agendamento',
    obrigatoria: true,
    formato: 'A situação do sistema anterior (de-para na prévia)',
    descricao: 'Agendado, confirmado, atendido, faltou, cancelado ou remarcado. Os valores do arquivo são ligados às situações do OmniSaúde no de-para da prévia.',
    exemplo: 'Atendido',
    sinonimos: ['status', 'situacao_agendamento', 'status_agendamento', 'estado'],
  },
  {
    campo: 'encaixe',
    rotulo: 'Encaixe',
    grupo: 'Agendamento',
    obrigatoria: false,
    formato: 'S ou N (também Sim ou Não)',
    descricao: 'Vaga extra, fora das posições e das cotas. Entra com quem importa como autorizador e o motivo "Encaixe importado do sistema anterior".',
    exemplo: 'N',
    sinonimos: ['extra', 'e_encaixe', 'vaga_extra'],
  },
  {
    campo: 'observacao',
    rotulo: 'Observação',
    grupo: 'Agendamento',
    obrigatoria: false,
    formato: 'Texto, até 500 caracteres',
    descricao: 'Observação do agendamento.',
    exemplo: '',
    sinonimos: ['observacoes', 'obs', 'anotacao'],
  },
  {
    campo: 'prontuario',
    rotulo: 'Prontuário',
    grupo: 'Agendamento',
    obrigatoria: false,
    formato: 'Texto, até 30 caracteres',
    descricao: 'O número do prontuário da pessoa na unidade realizadora (o AG02 mostra). Fica no prontuário da pessoa na unidade.',
    exemplo: '12345',
    sinonimos: ['numero_prontuario', 'n_prontuario', 'prontuario_unidade'],
  },
  {
    campo: 'solicitante',
    rotulo: 'Unidade solicitante',
    grupo: 'Solicitante e digitação',
    obrigatoria: false,
    formato: 'Código da unidade no sistema anterior ou CNES',
    descricao: 'Quem mandou a pessoa. A unidade que não existe entra como externa (com o nome e o CNES das colunas seguintes). Vazio: a própria unidade da agenda.',
    exemplo: '0001',
    sinonimos: ['unidade_solicitante', 'cod_solicitante', 'codigo_solicitante', 'origem'],
  },
  {
    campo: 'solicitante_cnes',
    rotulo: 'CNES da unidade solicitante',
    grupo: 'Solicitante e digitação',
    obrigatoria: false,
    formato: '7 dígitos',
    descricao: 'Acha a unidade solicitante pelo CNES (e cria a externa com ele).',
    exemplo: '',
    sinonimos: ['cnes_solicitante'],
  },
  {
    campo: 'solicitante_nome',
    rotulo: 'Nome da unidade solicitante',
    grupo: 'Solicitante e digitação',
    obrigatoria: false,
    formato: 'Texto, até 150 caracteres',
    descricao: 'O nome da unidade externa criada pela importação.',
    exemplo: '',
    sinonimos: ['nome_solicitante', 'unidade_solicitante_nome'],
  },
  {
    campo: 'data_digitacao',
    rotulo: 'Data de digitação',
    grupo: 'Solicitante e digitação',
    obrigatoria: false,
    formato: 'dd/mm/aaaa ou dd/mm/aaaa HH:MM',
    descricao: 'Quando o agendamento foi feito no sistema anterior (o AG02 mostra). Vazio: a data da importação.',
    exemplo: '20/01/2026 09:15',
    sinonimos: ['digitacao', 'data_marcacao', 'data_cadastro', 'dt_digitacao', 'data_inclusao'],
  },
  {
    campo: 'usuario_cpf',
    rotulo: 'CPF de quem marcou',
    grupo: 'Solicitante e digitação',
    obrigatoria: false,
    formato: '11 dígitos',
    descricao: 'O usuário que marcou: com o CPF de um usuário do OmniSaúde, ele fica como autor. Senão, o nome e o CPF ficam guardados no histórico do agendamento.',
    exemplo: '',
    sinonimos: ['cpf_usuario', 'cpf_atendente', 'usuario_cpf_marcacao'],
  },
  {
    campo: 'usuario_nome',
    rotulo: 'Nome de quem marcou',
    grupo: 'Solicitante e digitação',
    obrigatoria: false,
    formato: 'Texto',
    descricao: 'O nome do usuário que marcou no sistema anterior.',
    exemplo: 'Recepção Exemplo',
    sinonimos: ['usuario', 'atendente', 'nome_usuario', 'agendado_por', 'marcado_por'],
  },
  {
    campo: 'cancelado_em',
    rotulo: 'Data do cancelamento',
    grupo: 'Cancelamento e remarcação',
    obrigatoria: false,
    formato: 'dd/mm/aaaa ou dd/mm/aaaa HH:MM',
    descricao: 'Quando foi cancelado (na situação cancelado). Vazio: a data de digitação.',
    exemplo: '',
    sinonimos: ['data_cancelamento', 'dt_cancelamento'],
  },
  {
    campo: 'motivo_cancelamento',
    rotulo: 'Motivo do cancelamento',
    grupo: 'Cancelamento e remarcação',
    obrigatoria: false,
    formato: 'Texto, até 500 caracteres',
    descricao: 'Por que foi cancelado. Vazio: "Cancelado no sistema anterior".',
    exemplo: '',
    sinonimos: ['motivo', 'justificativa_cancelamento'],
  },
  {
    campo: 'remarcado_de',
    rotulo: 'Código do agendamento de origem',
    grupo: 'Cancelamento e remarcação',
    obrigatoria: false,
    formato: 'Texto, até 40 caracteres',
    descricao: 'Na remarcação: o código do agendamento que este substituiu (no mesmo arquivo ou importado antes). Os dois ficam ligados.',
    exemplo: '',
    sinonimos: ['codigo_origem', 'agendamento_origem', 'remarcacao_de', 'cod_agendamento_anterior'],
  },
];

/** A pessoa já importada, nas colunas dos atendimentos e dos encaminhamentos. */
const colunaDaPessoa = (grupo: GrupoColuna): ColunaModelo => ({
  campo: 'codigo_paciente',
  rotulo: 'Código da pessoa no sistema anterior',
  grupo,
  obrigatoria: true,
  formato: 'Texto, até 40 caracteres',
  descricao: 'A pessoa já importada (pelo código do sistema anterior da importação de pessoas).',
  exemplo: `${PREFIXO_EXEMPLO}0001`,
  sinonimos: ['cod_paciente', 'paciente', 'codigo_pessoa', 'cod_pessoa', 'id_paciente', 'codigo_legado', 'codigo_do_paciente'],
});

/** O CNES da unidade, quando a coluna da unidade traz o código do sistema anterior. */
const colunaDoCnes = (grupo: GrupoColuna): ColunaModelo => ({
  campo: 'unidade_cnes',
  rotulo: 'CNES da unidade',
  grupo,
  obrigatoria: false,
  formato: '7 dígitos',
  descricao: 'Quando a coluna da unidade traz o código do sistema anterior: o CNES acha a unidade na primeira importação, e o código fica gravado nela para as próximas.',
  exemplo: '',
  sinonimos: ['cnes', 'cnes_unidade', 'cnes_realizadora'],
});

/** O CID-10 (o diagnóstico principal do atendimento; o do encaminhamento). */
const colunaDoCid = (grupo: GrupoColuna, descricao: string): ColunaModelo => ({
  campo: 'cid',
  rotulo: 'CID-10',
  grupo,
  obrigatoria: false,
  formato: 'Código da CID-10 (A00 ou A00.0)',
  descricao,
  exemplo: 'I10',
  sinonimos: ['cid10', 'cid_10', 'cid_principal', 'codigo_cid', 'diagnostico'],
});

/**
 * Colunas do modelo dos atendimentos (docs/ATENDIMENTO.md, seção 10). É o modelo genérico: não há prints das telas de
 * atendimento do Assessor Público; as colunas vêm do que o OmniSaúde guarda e do AG09 (o código do atendimento, o
 * profissional, a situação). Ponto de extensão: um campo do legado que faltar entra aqui (com o sinônimo do cabeçalho de
 * lá) e na leitura da API (modules/migracao/atendimentos.ts); o que não tem lugar no atendimento fica em legacy_data.
 */
export const COLUNAS_ATENDIMENTOS: readonly ColunaModelo[] = [
  {
    campo: 'codigo_atendimento',
    rotulo: 'Código do atendimento no sistema anterior',
    grupo: 'Atendimento',
    obrigatoria: true,
    formato: 'Texto, até 40 caracteres',
    descricao:
      'A chave do atendimento: reimportar o mesmo código não duplica (o que mudou no sistema anterior é atualizado). O número vira o código do atendimento no OmniSaúde, se estiver livre (o AG09 mostra o "Código do Atendimento").',
    exemplo: `${PREFIXO_EXEMPLO}0001`,
    sinonimos: ['codigo', 'cod_atendimento', 'id_atendimento', 'numero_atendimento', 'codigo_do_atendimento', 'atendimento', 'cod'],
  },
  colunaDaPessoa('Atendimento'),
  {
    campo: 'inicio',
    rotulo: 'Data e hora do início',
    grupo: 'Atendimento',
    obrigatoria: true,
    formato: 'dd/mm/aaaa HH:MM (também aaaa-mm-dd HH:MM ou célula de data)',
    descricao: 'Quando o atendimento começou: é a data do atendimento nos relatórios. Sem a hora (nem a coluna da hora), entra às 00:00 do dia, com aviso. Depois de hoje, a linha é recusada.',
    exemplo: '02/02/2026 07:10',
    sinonimos: ['data', 'data_atendimento', 'dt_atendimento', 'data_hora', 'data_hora_inicio', 'data_inicio', 'data_do_atendimento', 'abertura', 'data_abertura'],
  },
  {
    campo: 'hora_inicio',
    rotulo: 'Hora do início',
    grupo: 'Atendimento',
    obrigatoria: false,
    formato: 'HH:MM',
    descricao: 'Quando o sistema anterior traz a hora em outra coluna: completa a data do início.',
    exemplo: '',
    sinonimos: ['hora', 'horario', 'hora_inicial', 'hora_atendimento', 'hora_abertura'],
  },
  {
    campo: 'fim',
    rotulo: 'Data e hora do fim',
    grupo: 'Atendimento',
    obrigatoria: false,
    formato: 'dd/mm/aaaa HH:MM, ou só HH:MM (no dia do início)',
    descricao: 'Quando o atendimento terminou: no realizado, é a data do realizado. Vazio: vale o início.',
    exemplo: '02/02/2026 07:30',
    sinonimos: ['data_fim', 'data_hora_fim', 'hora_fim', 'termino', 'data_termino', 'encerramento', 'data_encerramento', 'saida'],
  },
  {
    campo: 'situacao',
    rotulo: 'Situação',
    grupo: 'Atendimento',
    obrigatoria: true,
    formato: 'A situação do sistema anterior (de-para na prévia)',
    descricao:
      'Atendido entra encerrado e realizado. Cancelado entra cancelado ("Cancelado no sistema anterior"), e faltou ou não compareceu entra cancelado ("Não compareceu"), sem ligar o agendamento. Evasão entra como evasão. O resto entra encerrado sem registro (não conta como realizado). O de-para da prévia ajusta cada valor, e a situação original fica guardada.',
    exemplo: 'Atendido',
    sinonimos: ['status', 'situacao_atendimento', 'status_atendimento', 'estado'],
  },
  {
    campo: 'tipo',
    rotulo: 'Tipo do atendimento',
    grupo: 'Atendimento',
    obrigatoria: false,
    formato: 'O tipo do sistema anterior (de-para na prévia)',
    descricao: 'Ambulatorial, urgência, internação, domiciliar ou odontológico. Vazio (ou sem a coluna): ambulatorial.',
    exemplo: 'Ambulatorial',
    sinonimos: ['tipo_atendimento', 'tipo_de_atendimento', 'modalidade', 'natureza'],
  },
  colunaDoCid('Atendimento', 'O diagnóstico principal. O código fora da CID-10 entra vazio, com aviso.'),
  {
    campo: 'codigo_agendamento',
    rotulo: 'Código do agendamento no sistema anterior',
    grupo: 'Atendimento',
    obrigatoria: false,
    formato: 'Texto, até 40 caracteres',
    descricao:
      'O agendamento já importado de que o atendimento veio: os dois ficam ligados (um atendimento por agendamento), e o agendado ou confirmado até hoje passa a atendido. O atendimento cancelado só guarda o agendamento. Vazio: atendimento sem agenda.',
    exemplo: `${PREFIXO_EXEMPLO}0001`,
    sinonimos: ['cod_agendamento', 'id_agendamento', 'numero_agendamento', 'codigo_do_agendamento', 'agendamento'],
  },
  {
    campo: 'unidade',
    rotulo: 'Unidade realizadora',
    grupo: 'Profissional e unidade',
    obrigatoria: true,
    formato: 'Código da unidade no sistema anterior ou CNES (7 dígitos)',
    descricao: 'Onde o atendimento aconteceu. Procurada pelo código do sistema anterior já gravado na unidade ou pelo CNES. A unidade precisa estar cadastrada na Administração.',
    exemplo: '0001',
    sinonimos: ['unidade_realizadora', 'cod_unidade', 'codigo_unidade', 'unidade_executante', 'estabelecimento', 'local'],
  },
  colunaDoCnes('Profissional e unidade'),
  {
    campo: 'cpf_profissional',
    rotulo: 'CPF do profissional',
    grupo: 'Profissional e unidade',
    obrigatoria: true,
    formato: '11 dígitos, com ou sem pontuação',
    descricao: 'Quem atendeu, procurado pelo CPF entre os usuários do OmniSaúde (o responsável do atendimento). Quem não estiver cadastrado entra na Administração (inativo, se já saiu) antes de importar de novo.',
    exemplo: CPF_EXEMPLO,
    sinonimos: ['cpf', 'cpf_medico', 'cpf_do_profissional', 'profissional_cpf', 'cpf_responsavel'],
  },
  {
    campo: 'nome_profissional',
    rotulo: 'Nome do profissional',
    grupo: 'Profissional e unidade',
    obrigatoria: false,
    formato: 'Texto',
    descricao: 'Só para as pendências: diz quem cadastrar quando o CPF não é de nenhum usuário. O nome que vale é o do cadastro do usuário.',
    exemplo: 'Profissional Exemplo',
    sinonimos: ['profissional', 'nome_medico', 'medico', 'nome_do_profissional'],
  },
  {
    campo: 'cbo',
    rotulo: 'CBO (ocupação)',
    grupo: 'Profissional e unidade',
    obrigatoria: false,
    formato: '6 dígitos',
    descricao: 'A ocupação de quem atendeu. Fica guardada no atendimento, com os outros dados do sistema anterior (o importado não gera produção). Fora do formato, entra sem ele, com aviso.',
    exemplo: '225125',
    sinonimos: ['codigo_cbo', 'cbo_profissional', 'especialidade', 'ocupacao'],
  },
];

/**
 * Colunas do modelo dos encaminhamentos (docs/ATENDIMENTO.md, seção 10). Modelo genérico, como o dos atendimentos: as
 * colunas são as do encaminhamento do OmniSaúde. O destino e a situação de lá se ligam aos do OmniSaúde no de-para da
 * prévia; um campo do legado que faltar entra aqui e em modules/migracao/encaminhamentos.ts.
 */
export const COLUNAS_ENCAMINHAMENTOS: readonly ColunaModelo[] = [
  {
    campo: 'codigo_encaminhamento',
    rotulo: 'Código do encaminhamento no sistema anterior',
    grupo: 'Encaminhamento',
    obrigatoria: true,
    formato: 'Texto, até 40 caracteres',
    descricao:
      'A chave do encaminhamento: reimportar o mesmo código não duplica (o que mudou no sistema anterior é atualizado). O encaminhamento ganha o protocolo do OmniSaúde (ENC-AAAA-NNNNNN), e o código fica guardado nele.',
    exemplo: `${PREFIXO_EXEMPLO}0001`,
    sinonimos: ['codigo', 'cod_encaminhamento', 'id_encaminhamento', 'numero_encaminhamento', 'codigo_do_encaminhamento', 'encaminhamento', 'numero_guia', 'cod'],
  },
  {
    campo: 'data',
    rotulo: 'Data do encaminhamento',
    grupo: 'Encaminhamento',
    obrigatoria: true,
    formato: 'dd/mm/aaaa (com ou sem a hora)',
    descricao: 'Quando o encaminhamento foi emitido: o ano dá o protocolo, e o mês, a conferência. Depois de hoje, a linha é recusada.',
    exemplo: '02/02/2026 07:30',
    sinonimos: ['data_encaminhamento', 'dt_encaminhamento', 'data_emissao', 'emissao', 'data_solicitacao', 'data_hora', 'data_do_encaminhamento'],
  },
  colunaDaPessoa('Encaminhamento'),
  {
    campo: 'codigo_atendimento',
    rotulo: 'Código do atendimento no sistema anterior',
    grupo: 'Encaminhamento',
    obrigatoria: false,
    formato: 'Texto, até 40 caracteres',
    descricao: 'O atendimento já importado em que a pessoa foi encaminhada (o da mesma pessoa). Vazio: o encaminhamento entra sem o atendimento.',
    exemplo: `${PREFIXO_EXEMPLO}0001`,
    sinonimos: ['cod_atendimento', 'id_atendimento', 'numero_atendimento', 'codigo_do_atendimento', 'atendimento'],
  },
  {
    campo: 'destino',
    rotulo: 'Destino',
    grupo: 'Encaminhamento',
    obrigatoria: true,
    formato: 'A especialidade ou o serviço do sistema anterior (de-para na prévia)',
    descricao:
      'Para onde a pessoa foi encaminhada. Cada valor do arquivo é ligado a um destino do catálogo do OmniSaúde no de-para da prévia (o nome ou o código igual é reconhecido sozinho). O destino que falta é cadastrado antes, no catálogo de destinos dos encaminhamentos.',
    exemplo: 'Cardiologia',
    sinonimos: ['especialidade', 'destino_encaminhamento', 'especialidade_destino', 'servico', 'servico_destino', 'encaminhado_para'],
  },
  {
    campo: 'via',
    rotulo: 'Via',
    grupo: 'Encaminhamento',
    obrigatoria: false,
    formato: 'Interno ou externo (também I ou E)',
    descricao: 'Interno: para outra especialidade da instituição. Externo: a guia de referência para a regulação do município. Vazio (ou sem a coluna): a via do destino no catálogo.',
    exemplo: 'Externo',
    sinonimos: ['tipo_encaminhamento', 'interno_externo', 'tipo_de_encaminhamento'],
  },
  {
    campo: 'prioridade',
    rotulo: 'Prioridade',
    grupo: 'Encaminhamento',
    obrigatoria: false,
    formato: 'A prioridade do sistema anterior (de-para na prévia)',
    descricao: 'Emergência (vermelha), urgência (amarela), prioridade (verde) ou eletivo (azul). Vazio (ou sem a coluna): eletivo.',
    exemplo: 'Eletivo',
    sinonimos: ['classificacao', 'classificacao_de_risco', 'risco', 'cor', 'urgencia'],
  },
  {
    campo: 'motivo',
    rotulo: 'Motivo',
    grupo: 'Encaminhamento',
    obrigatoria: false,
    formato: 'Texto, até 2.000 caracteres',
    descricao: 'Por que a pessoa foi encaminhada (a justificativa da guia). Vazio: "Não informado no sistema anterior".',
    exemplo: 'Avaliação de hipertensão de difícil controle',
    sinonimos: ['justificativa', 'motivo_encaminhamento', 'motivo_do_encaminhamento', 'resumo_clinico', 'historia_clinica'],
  },
  colunaDoCid('Encaminhamento', 'O diagnóstico que motivou o encaminhamento. O código fora da CID-10 entra vazio, com aviso.'),
  {
    campo: 'unidade',
    rotulo: 'Unidade',
    grupo: 'Profissional e unidade',
    obrigatoria: true,
    formato: 'Código da unidade no sistema anterior ou CNES (7 dígitos)',
    descricao: 'A unidade que encaminhou. Procurada pelo código do sistema anterior já gravado na unidade ou pelo CNES. A unidade precisa estar cadastrada na Administração.',
    exemplo: '0001',
    sinonimos: ['unidade_solicitante', 'unidade_origem', 'cod_unidade', 'codigo_unidade', 'estabelecimento', 'local'],
  },
  colunaDoCnes('Profissional e unidade'),
  {
    campo: 'cpf_solicitante',
    rotulo: 'CPF de quem encaminhou',
    grupo: 'Profissional e unidade',
    obrigatoria: false,
    formato: '11 dígitos, com ou sem pontuação',
    descricao: 'O profissional que encaminhou, procurado pelo CPF entre os usuários do OmniSaúde. Vazio: o profissional do atendimento. Sem usuário com o CPF, entra sem ele (o nome e o CPF ficam guardados), com aviso.',
    exemplo: CPF_EXEMPLO,
    sinonimos: ['cpf', 'cpf_profissional', 'cpf_medico', 'profissional_cpf', 'cpf_do_solicitante'],
  },
  {
    campo: 'nome_solicitante',
    rotulo: 'Nome de quem encaminhou',
    grupo: 'Profissional e unidade',
    obrigatoria: false,
    formato: 'Texto',
    descricao: 'Fica guardado no encaminhamento quando o CPF não é de nenhum usuário. O nome que vale é o do cadastro do usuário.',
    exemplo: 'Profissional Exemplo',
    sinonimos: ['solicitante', 'profissional', 'nome_profissional', 'medico', 'nome_medico'],
  },
  {
    campo: 'situacao',
    rotulo: 'Situação',
    grupo: 'Acompanhamento',
    obrigatoria: false,
    formato: 'A situação do sistema anterior (de-para na prévia)',
    descricao:
      'Pendente (guia emitida ou aguardando vaga), agendado, realizado, contrarreferência recebida ou cancelado. Vazio (ou sem a coluna): a da data mais adiantada do acompanhamento ou, sem nenhuma, pendente. A situação original fica guardada.',
    exemplo: 'Realizado',
    sinonimos: ['status', 'situacao_encaminhamento', 'status_encaminhamento', 'estado'],
  },
  {
    campo: 'data_marcada',
    rotulo: 'Data marcada no destino',
    grupo: 'Acompanhamento',
    obrigatoria: false,
    formato: 'dd/mm/aaaa (com ou sem a hora)',
    descricao: 'Quando a consulta ou o exame foi marcado no destino (no externo, pela regulação do município).',
    exemplo: '20/02/2026 08:00',
    sinonimos: ['data_marcacao', 'data_agendamento', 'agendado_para', 'data_consulta'],
  },
  {
    campo: 'data_realizacao',
    rotulo: 'Data da realização',
    grupo: 'Acompanhamento',
    obrigatoria: false,
    formato: 'dd/mm/aaaa (com ou sem a hora)',
    descricao: 'Quando a pessoa foi atendida no destino.',
    exemplo: '20/02/2026',
    sinonimos: ['data_realizado', 'realizado_em', 'data_execucao', 'data_atendimento_destino'],
  },
  {
    campo: 'data_contrarreferencia',
    rotulo: 'Data da contrarreferência',
    grupo: 'Acompanhamento',
    obrigatoria: false,
    formato: 'dd/mm/aaaa (com ou sem a hora)',
    descricao: 'Quando a contrarreferência (a resposta do destino) chegou.',
    exemplo: '',
    sinonimos: ['contrarreferencia', 'data_contra_referencia', 'contrarreferencia_em', 'data_retorno'],
  },
  {
    campo: 'data_cancelamento',
    rotulo: 'Data do cancelamento',
    grupo: 'Acompanhamento',
    obrigatoria: false,
    formato: 'dd/mm/aaaa (com ou sem a hora)',
    descricao: 'Quando foi cancelado (na situação cancelado). Vazio: a data do encaminhamento.',
    exemplo: '',
    sinonimos: ['cancelado_em', 'dt_cancelamento'],
  },
  {
    campo: 'motivo_cancelamento',
    rotulo: 'Motivo do cancelamento',
    grupo: 'Acompanhamento',
    obrigatoria: false,
    formato: 'Texto, até 500 caracteres',
    descricao: 'Por que foi cancelado. Vazio: "Cancelado no sistema anterior".',
    exemplo: '',
    sinonimos: ['justificativa_cancelamento'],
  },
];

/** CPF e CNS sintéticos da linha de exemplo do modelo. */
export const EXEMPLO_DOCUMENTOS = { cpf: CPF_EXEMPLO, cns: CNS_EXEMPLO } as const;

/** Colunas do modelo de cada entidade disponível (as outras ganham as colunas na entrega delas). */
export const COLUNAS_DA_ENTIDADE: Partial<Record<EntidadeMigracao, readonly ColunaModelo[]>> = {
  PESSOAS: COLUNAS_PESSOAS,
  AGENDAS: COLUNAS_AGENDAS,
  COTAS_DIA: COLUNAS_COTAS_DIA,
  AGENDAMENTOS: COLUNAS_AGENDAMENTOS,
  ATENDIMENTOS: COLUNAS_ATENDIMENTOS,
  ENCAMINHAMENTOS: COLUNAS_ENCAMINHAMENTOS,
};

/** Os grupos das colunas da entidade, na ordem em que aparecem no modelo (as telas agrupam o modelo e o mapeamento). */
export function gruposDaEntidade(colunas: readonly ColunaModelo[]): GrupoColuna[] {
  return [...new Set(colunas.map((c) => c.grupo))];
}

export function colunasDaEntidade(entidade: EntidadeMigracao): readonly ColunaModelo[] {
  return COLUNAS_DA_ENTIDADE[entidade] ?? [];
}

// ─── Mapeamento de colunas ────────────────────────────────────────────────────

/** Cabeçalho para comparar: sem acento, minúsculas, cada trecho sem letra ou dígito vira "_" ("Nº do Cartão SUS" → "n_do_cartao_sus"). */
export function normalizarCabecalho(cabecalho: string): string {
  return cabecalho
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/º|ª/g, 'o')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Campo → índice da coluna do arquivo (null: o campo não vem no arquivo). */
export type MapeamentoColunas = Record<string, number | null>;
/** Mapeamento salvo da instituição: campo → cabeçalho normalizado (vale para outros arquivos do mesmo layout). */
export type MapeamentoSalvo = Record<string, string | null>;
/** De onde veio o mapeamento sugerido: o salvo da instituição, o automático pelo cabeçalho, os dois, ou o informado na prévia. */
export type OrigemMapeamento = 'SALVO' | 'AUTOMATICO' | 'MISTO' | 'INFORMADO';

/**
 * Mapeamento sugerido para os cabeçalhos do arquivo. Primeiro o salvo da instituição, para o cabeçalho que ainda existir
 * no arquivo; depois, para os outros campos, o cabeçalho igual ao campo ou a um sinônimo. O "nenhuma coluna" salvo só
 * vale quando o cabeçalho sugerido já estava no arquivo em que o mapeamento foi salvo (quem mapeou viu a coluna e não
 * quis): a coluna nova de outro arquivo é reconhecida. Uma coluna do arquivo vai para um campo só.
 */
export function sugerirMapeamento(
  colunas: readonly ColunaModelo[],
  cabecalhos: readonly string[],
  salvo?: { mapeamento: MapeamentoSalvo; cabecalhos: readonly string[] } | null,
): { mapeamento: MapeamentoColunas; origem: Exclude<OrigemMapeamento, 'INFORMADO'> } {
  const normalizados = cabecalhos.map(normalizarCabecalho);
  const vistos = new Set((salvo?.cabecalhos ?? []).map(normalizarCabecalho));
  const usadas = new Set<number>();
  const mapeamento: MapeamentoColunas = Object.fromEntries(colunas.map((c) => [c.campo, null]));
  let doSalvo = 0;
  let automaticos = 0;
  const livre = (i: number) => i >= 0 && !usadas.has(i);
  const resolvidos = new Set<string>();
  for (const c of colunas) {
    const cab = salvo?.mapeamento[c.campo];
    if (!cab) continue;
    const i = normalizados.indexOf(cab);
    if (!livre(i)) continue;
    mapeamento[c.campo] = i;
    usadas.add(i);
    resolvidos.add(c.campo);
    doSalvo++;
  }
  for (const c of colunas) {
    if (resolvidos.has(c.campo)) continue;
    const aceitos = [c.campo, ...c.sinonimos].map(normalizarCabecalho);
    const i = normalizados.findIndex((h, k) => livre(k) && aceitos.includes(h));
    if (salvo && c.campo in salvo.mapeamento && salvo.mapeamento[c.campo] === null && (i < 0 || vistos.has(normalizados[i]!))) {
      doSalvo++;
      continue;
    }
    if (i >= 0) {
      mapeamento[c.campo] = i;
      usadas.add(i);
      automaticos++;
    }
  }
  return { mapeamento, origem: doSalvo && automaticos ? 'MISTO' : doSalvo ? 'SALVO' : 'AUTOMATICO' };
}

/** Problemas do mapeamento escolhido, por campo (para a mensagem no próprio campo da tela e o 400 da API). */
export function errosDoMapeamento(colunas: readonly ColunaModelo[], mapeamento: MapeamentoColunas, totalColunas: number): Record<string, string> {
  const erros: Record<string, string> = {};
  const dono = new Map<number, string>();
  for (const c of colunas) {
    const i = mapeamento[c.campo];
    if (i === null || i === undefined) {
      if (c.obrigatoria) erros[c.campo] = `Escolha a coluna do arquivo com ${c.rotulo.toLowerCase()} (obrigatória)`;
      continue;
    }
    if (!Number.isInteger(i) || i < 0 || i >= totalColunas) {
      erros[c.campo] = 'Coluna fora do arquivo';
      continue;
    }
    const outro = dono.get(i);
    if (outro) erros[c.campo] = `A mesma coluna já está em "${colunas.find((x) => x.campo === outro)?.rotulo ?? outro}"`;
    else dono.set(i, c.campo);
  }
  return erros;
}

// ─── Recusas e avisos ─────────────────────────────────────────────────────────

/** Por que a linha não entra (nada dela é gravado). */
export const MOTIVOS_RECUSA = {
  LINHA_EXEMPLO: 'Linha de exemplo do modelo: apague-a antes de enviar',
  SEM_CODIGO: 'Sem o código do sistema anterior',
  CODIGO_LONGO: 'Código do sistema anterior com mais de 40 caracteres',
  SEM_NOME: 'Sem o nome',
  NOME_INVALIDO: 'Nome com menos de 3 letras ou mais de 150 caracteres',
  SEM_NASCIMENTO: 'Sem a data de nascimento',
  NASCIMENTO_INVALIDO: 'Data de nascimento inválida',
  NASCIMENTO_FUTURO: 'Data de nascimento depois de hoje',
  SEM_SEXO: 'Sem o sexo',
  SEXO_INVALIDO: 'Sexo diferente de M ou F',
  CPF_INVALIDO: 'CPF inválido',
  CNS_INVALIDO: 'CNS inválido',
  NOTACAO_CIENTIFICA: 'Número em notação científica (a planilha cortou os dígitos): exporte a coluna como texto',
  OBITO_INVALIDO: 'Data do óbito inválida, futura ou antes do nascimento',
  CPF_DE_OUTRA_PESSOA_NO_ARQUIVO: 'CPF igual ao de outra pessoa do arquivo',
  CNS_DE_OUTRA_PESSOA_NO_ARQUIVO: 'CNS igual ao de outra pessoa do arquivo',
  CPF_DE_OUTRA_PESSOA: 'CPF já está no cadastro de outra pessoa no OmniSaúde',
  CNS_DE_OUTRA_PESSOA: 'CNS já está no cadastro de outra pessoa no OmniSaúde',
  // Agendas, cotas do dia e agendamentos (entrega 2).
  CAMPO_OBRIGATORIO: 'Campo obrigatório vazio',
  VALOR_INVALIDO: 'Valor fora do formato da coluna',
  DATA_INVALIDA: 'Data inválida',
  HORARIO_INVALIDO: 'Horário inválido (HH:MM)',
  VALOR_SEM_DE_PARA: 'Valor sem correspondência no de-para: escolha na prévia o que ele é no OmniSaúde',
  UNIDADE_NAO_ENCONTRADA: 'Unidade realizadora não encontrada pelo código do sistema anterior nem pelo CNES: cadastre-a na Administração',
  PROFISSIONAL_NAO_ENCONTRADO: 'Nenhum usuário do OmniSaúde com este CPF: cadastre o profissional na Administração (inativo, se já saiu) e importe de novo',
  CBO_INVALIDO: 'CBO inválido (6 dígitos)',
  MODO_DO_TURNO: 'O turno precisa da duração do horário ou das fichas (um dos dois)',
  GRADE_INVALIDA: 'Grade inválida',
  AGENDA_INCONSISTENTE: 'As linhas da mesma agenda discordam (unidade, profissional, CBO, nome, situação ou fim da vigência)',
  VERSOES_SOBREPOSTAS: 'Vigências que se sobrepõem na mesma agenda',
  AGENDA_COM_ERRO: 'Outra linha da mesma agenda tem erro: a agenda inteira fica de fora',
  AGENDA_COM_OUTRO_DONO: 'A agenda já importada tem outra unidade, outro profissional ou outro CBO: a importação não muda isso',
  SITUACAO_DA_AGENDA_INVALIDA: 'Situação da agenda diferente de ativa ou inativa',
  AGENDA_NAO_IMPORTADA: 'Agenda não importada: o código não está nas agendas importadas deste sistema',
  PESSOA_NAO_IMPORTADA: 'Pessoa não importada: o código não está nas pessoas importadas deste sistema',
  PESSOA_FALECIDA: 'Pessoa com óbito registrado: o agendamento ativo de hoje em diante não entra',
  SITUACAO_FUTURA_INVALIDA: 'Atendido ou falta numa data depois de hoje',
  COTAS_DE_DIA_FUTURO: 'Cotas de hoje em diante: as vagas desses dias vêm da grade (só os dias que passaram entram)',
  // Atendimentos e encaminhamentos (entrega 3).
  DATA_FUTURA: 'Data depois de hoje: o histórico só traz o que já aconteceu',
  AGENDAMENTO_NAO_IMPORTADO: 'Agendamento não importado: o código não está nos agendamentos importados deste sistema (importe os agendamentos antes)',
  AGENDAMENTO_DE_OUTRA_PESSOA: 'O agendamento informado é de outra pessoa',
  ATENDIMENTO_NAO_IMPORTADO: 'Atendimento não importado: o código não está nos atendimentos importados deste sistema (importe os atendimentos antes)',
  ATENDIMENTO_DE_OUTRA_PESSOA: 'O atendimento informado é de outra pessoa',
  REGISTRO_DE_OUTRA_PESSOA: 'O código já foi importado para outra pessoa: a importação não troca a pessoa (confira o código)',
} as const;
export type MotivoRecusa = keyof typeof MOTIVOS_RECUSA;

/** O que não impede a linha de entrar: o campo fica vazio (ou cortado) e a linha vai para a lista de avisos. */
export const MOTIVOS_AVISO = {
  TELEFONE_INVALIDO: 'Telefone inválido: entrou sem o telefone',
  CEP_INVALIDO: 'CEP inválido: entrou sem o CEP',
  NIS_INVALIDO: 'NIS inválido: entrou sem o NIS',
  EMAIL_INVALIDO: 'E-mail inválido: entrou sem o e-mail',
  UF_INVALIDA: 'UF inválida: entrou sem a UF',
  IBGE_INVALIDO: 'Código IBGE inválido: entrou sem o código',
  RACA_COR_INVALIDA: 'Raça/cor fora da tabela: entrou como 99 (sem informação)',
  ETNIA_INVALIDA: 'Etnia inválida ou sem raça/cor indígena: entrou sem a etnia',
  NACIONALIDADE_INVALIDA: 'Nacionalidade inválida: entrou como brasileira (010)',
  SITUACAO_INVALIDA: 'Situação diferente de ativo ou inativo: entrou como ativo',
  RESPONSAVEL_INCOMPLETO: 'Responsável legal sem nome válido: entrou sem o responsável',
  RESPONSAVEL_CPF_INVALIDO: 'CPF do responsável inválido (ou igual ao da pessoa): entrou sem o CPF do responsável',
  RESPONSAVEL_VINCULO_INVALIDO: 'Vínculo do responsável fora da lista: entrou como "Outro vínculo"',
  TEXTO_CORTADO: 'Texto maior que o campo: entrou cortado',
  OUTRO_CODIGO_NO_CADASTRO: 'O cadastro do OmniSaúde já tem outro código do sistema anterior: o código desta linha ficou só no vínculo',
  DOCUMENTO_EM_OUTRO_CADASTRO: 'O CPF ou o CNS desta linha está em outro cadastro do OmniSaúde: o cadastro vinculado ficou sem ele (confira e unifique)',
  // Agendas, cotas do dia e agendamentos (entrega 2).
  VERSAO_PASSADA_MUDOU: 'A versão da grade que já passou mudou no sistema anterior: o passado não muda (só a parte de hoje em diante vira versão nova)',
  UNIDADE_SOLICITANTE_CRIADA: 'Unidade solicitante que não existia: entrou como unidade externa (confira o nome na Administração)',
  FORA_DA_GRADE: 'Horário fora da grade da agenda neste dia: entrou e aparece nos afetados da agenda',
  VAGA_FECHADA: 'Horário fechado (feriado, ausência, bloqueio ou agenda encerrada): entrou e aparece nos afetados da agenda',
  ACIMA_DAS_VAGAS: 'Horário sem vaga livre: entrou numa posição a mais',
  TIPO_NAO_ACEITO: 'O turno não aceita este tipo de vaga: entrou assim mesmo',
  COTA_ESGOTADA: 'Cota do tipo de vaga ou da unidade solicitante esgotada: entrou assim mesmo',
  PACIENTE_JA_MARCADO_NO_DIA: 'A pessoa já tem outro horário nesta agenda neste dia: entrou assim mesmo',
  LIMITE_DE_ENCAIXES: 'A agenda já tem os encaixes permitidos neste dia: o encaixe entrou assim mesmo',
  MUDOU_SEM_EFEITO: 'O agendamento já importado mudou no sistema anterior além da situação: só a situação é atualizada',
  MUDOU_NO_OMNISAUDE:
    'O registro mudou no OmniSaúde depois da última importação (no agendamento: confirmação, cancelamento, falta, chegada, remarcação ou atendimento; no atendimento: registro clínico, validação ou situação; no encaminhamento: acompanhamento): o que mudou no sistema anterior não foi aplicado (confira no OmniSaúde)',
  VOLTA_SEM_VAGA:
    'A situação do sistema anterior faria o agendamento voltar a ocupar um horário de hoje em diante sem vaga (ocupado, fora da grade, fechado ou acima da cota): a situação não foi aplicada (confira na agenda)',
  PRONTUARIO_DE_OUTRA_PESSOA: 'O número do prontuário já é de outra pessoa nesta unidade: entrou sem o prontuário',
  DIGITACAO_DESCONHECIDA: 'Sem a data de digitação (ou inválida): ficou a data da importação',
  PRONTUARIO_INVALIDO: 'Prontuário com mais de 30 caracteres: entrou sem o prontuário',
  PROFISSIONAL_SEM_LOTACAO: 'O profissional está inativo ou sem lotação ativa na unidade: a agenda entra, mas não oferece vagas de hoje em diante até a lotação ser acertada',
  // Atendimentos e encaminhamentos (entrega 3).
  HORA_DESCONHECIDA: 'Sem a hora do início: entrou às 00:00 do dia (a data vale nos relatórios)',
  CID_INVALIDO: 'CID-10 inválido: entrou sem o CID',
  CBO_IGNORADO: 'CBO inválido (6 dígitos): entrou sem o CBO',
  AGENDAMENTO_COM_OUTRO_ATENDIMENTO: 'O agendamento informado já tem outro atendimento (é um por agendamento): o atendimento entrou sem a ligação',
  AGENDAMENTO_EM_OUTRA_SITUACAO: 'O agendamento informado está com falta, cancelado, remarcado ou numa data futura: o atendimento entrou sem a ligação (confira o agendamento)',
  SOLICITANTE_NAO_ENCONTRADO: 'Nenhum usuário do OmniSaúde com o CPF de quem encaminhou: entrou sem o solicitante (o nome e o CPF ficam guardados no encaminhamento)',
} as const;
export type MotivoAviso = keyof typeof MOTIVOS_AVISO;

// ─── Duplicidades e vínculos ──────────────────────────────────────────────────

/** Como a linha foi reconhecida como a mesma pessoa de outra linha do arquivo ou de um cadastro do OmniSaúde. */
export const CRITERIOS_IDENTIDADE = {
  CODIGO: 'Mesmo código do sistema anterior',
  CPF: 'Mesmo CPF (e mesmo nome ou nascimento)',
  CNS: 'Mesmo CNS (e mesmo nome ou nascimento)',
  NOME_NASCIMENTO_MAE: 'Mesmo nome, nascimento e nome da mãe',
  /** O código já tinha entrado como duplicado do cadastro, e a linha continua com o nome e o nascimento dele. */
  DUPLICADO_ANTES: 'Já importado como duplicado do cadastro (mesmo nome e nascimento)',
} as const;
export type CriterioIdentidade = keyof typeof CRITERIOS_IDENTIDADE;

/** Pessoa do OmniSaúde citada na prévia (para abrir a ficha). */
export interface PessoaCitada {
  id: string;
  nome: string;
  nascimento: string;
}

/** Linha recusada, com o motivo e o campo (o valor só quando ajuda a corrigir e não é documento). */
export interface RecusaMigracao {
  linha: number;
  codigo: string | null;
  motivo: MotivoRecusa;
  campo: string | null;
  mensagem: string;
  valor?: string | null;
  /** O cadastro do OmniSaúde com que a linha conflita (CPF ou CNS de outra pessoa). */
  pessoa?: PessoaCitada | null;
  /** A outra linha do arquivo com o mesmo CPF ou CNS. */
  linhaOutra?: number | null;
}

/** Linha que entra com ressalva (o campo ficou vazio ou cortado). */
export interface AvisoMigracao {
  linha: number;
  codigo: string | null;
  motivo: MotivoAviso;
  campo: string | null;
  valor?: string | null;
}

/**
 * Linha que repete uma pessoa: no ARQUIVO (outra linha antes dela é a mesma pessoa) ou na BASE (o cadastro do
 * OmniSaúde que ela encontrou já foi tomado por outra linha do arquivo). Não vira cadastro novo; o código dela fica
 * no vínculo, apontando para o mesmo cadastro da primeira.
 */
export interface DuplicadoMigracao {
  linha: number;
  codigo: string | null;
  criterio: CriterioIdentidade;
  onde: 'ARQUIVO' | 'BASE';
  /** A primeira linha da mesma pessoa. */
  linhaOriginal: number | null;
  codigoOriginal: string | null;
  /** Dados diferentes entre as duas linhas (no código repetido): confira qual vale. */
  dadosDiferentes?: boolean;
}

/** Linha que achou um cadastro que já existia no OmniSaúde (sem vínculo anterior): vincula, sem criar outro. */
export interface VinculoMigracao {
  linha: number;
  codigo: string;
  criterio: CriterioIdentidade;
  pessoa: PessoaCitada;
}

/** Mesmo nome e nascimento, sem a mãe para confirmar: entra como cadastro próprio e fica para a unificação. */
export interface PossivelDuplicidadeMigracao {
  linha: number;
  codigo: string;
  nome: string;
  nascimento: string;
  onde: 'ARQUIVO' | 'BASE';
  linhaOutra: number | null;
  pessoa: PessoaCitada | null;
}

export interface NovoMigracao {
  linha: number;
  codigo: string;
  nome: string;
  nascimento: string;
  sexo: string;
}

export interface CampoAlterado {
  campo: string;
  rotulo: string;
  antes: string | null;
  depois: string | null;
}

/** Linha já importada antes cujo registro mudou no legado: só os campos que mudaram lá são atualizados. */
export interface AlteracaoMigracao {
  linha: number;
  codigo: string;
  pessoa: PessoaCitada;
  campos: CampoAlterado[];
}

/** Contagens da prévia (e do resultado da aplicação). */
export interface ContagensMigracao {
  /** Linhas de dados do arquivo (sem o cabeçalho, as linhas vazias e os comentários do modelo). */
  linhas: number;
  novos: number;
  alterados: number;
  iguais: number;
  /** Já existiam no OmniSaúde sem vínculo: vinculados ao cadastro que existia, sem criar outro. */
  vinculados: number;
  recusados: number;
  /** Repetem uma pessoa de uma linha anterior do arquivo: não viram cadastro (o código fica no vínculo da primeira). */
  duplicadosNoArquivo: number;
  /** Acharam um cadastro do OmniSaúde que já é de outro código do legado: não viram cadastro (o código fica no vínculo). */
  duplicadosNaBase: number;
  possiveisDuplicidades: number;
  /** Linhas que entram com algum aviso. */
  comAviso: number;
  motivosRecusa: Partial<Record<MotivoRecusa, number>>;
  motivosAviso: Partial<Record<MotivoAviso, number>>;
  criteriosDuplicado: Partial<Record<CriterioIdentidade, number>>;
  criteriosVinculo: Partial<Record<CriterioIdentidade, number>>;
  /** Números próprios da entidade (EXTRAS_MIGRACAO): os agendamentos do passado e de hoje em diante, os conflitos... */
  extras?: Partial<Record<ExtraMigracao, number>>;
}

/** Números próprios das entidades da agenda e do atendimento, com o rótulo e a dica da tela. */
export const EXTRAS_MIGRACAO = {
  linhasDeTurno: { rotulo: 'Turnos', dica: 'Linhas das agendas aceitas (uma por turno de cada versão)' },
  versoesNovas: { rotulo: 'Versões novas da grade', dica: 'Grades que entram (as das agendas novas e as que mudaram de hoje em diante)' },
  encerradas: { rotulo: 'Agendas inativas', dica: 'Entram encerradas: sem vagas de hoje em diante' },
  passados: { rotulo: 'Do passado', dica: 'Antes de hoje: entram como aconteceram, sem conferir a vaga' },
  futuros: { rotulo: 'De hoje em diante', dica: 'Passam pela trava do dia e conferem a vaga' },
  conflitos: { rotulo: 'Com conflito', dica: 'Fora da grade, acima das vagas ou da cota: entram e ficam nas pendências' },
  encaixes: { rotulo: 'Encaixes', dica: 'Vagas extras, fora das posições e das cotas' },
  unidadesNovas: { rotulo: 'Unidades externas novas', dica: 'Solicitantes que não existiam: entram como unidade externa' },
  afetados: { rotulo: 'Agendados afetados', dica: 'A grade nova deixou fora: aparecem na Manutenção da agenda' },
  remarcacoesLigadas: { rotulo: 'Remarcações ligadas', dica: 'Ligadas ao agendamento de origem' },
  remarcacoesSemOrigem: { rotulo: 'Remarcações sem origem', dica: 'O agendamento de origem não foi importado: ficaram sem a ligação' },
  diasAtualizados: { rotulo: 'Dias atualizados', dica: 'Dias que já tinham linha (da grade ou de outra importação)' },
  realizados: { rotulo: 'Realizados', dica: 'Encerrados e realizados (ligados a um agendamento, são os "Executados" do AG07)' },
  semRegistro: { rotulo: 'Encerrados sem registro', dica: 'Encerrados que não contam como realizados (e as evasões)' },
  cancelados: { rotulo: 'Cancelados', dica: 'Entram cancelados (também quem não compareceu), com o motivo do sistema anterior' },
  agendamentosLigados: { rotulo: 'Ligados ao agendamento', dica: 'Atendimentos ligados ao agendamento importado (um atendimento por agendamento)' },
  agendamentosAtendidos: { rotulo: 'Agendamentos que passam a atendidos', dica: 'Agendados ou confirmados até hoje: a ligação com o atendimento os marca como atendidos' },
  semLigacao: { rotulo: 'Sem a ligação com o agendamento', dica: 'O agendamento já tinha outro atendimento ou estava em outra situação: veja os avisos' },
  atendimentosLigados: { rotulo: 'Ligados ao atendimento', dica: 'Encaminhamentos ligados ao atendimento importado' },
  paraAcompanhar: { rotulo: 'Para acompanhar', dica: 'Pendentes ou agendados: entram na lista de acompanhamento dos encaminhamentos' },
} as const;
export type ExtraMigracao = keyof typeof EXTRAS_MIGRACAO;

/** Lista própria da entidade na prévia (as agendas novas, as unidades externas que serão criadas...). */
export interface ListaDaPrevia {
  chave: string;
  rotulo: string;
  /** O que a lista mostra (a legenda da tabela). */
  descricao: string;
  colunas: string[];
  itens: { linha: number; codigo: string | null; valores: (string | number | null)[] }[];
  /** Quantos itens a lista teria sem o teto (MAX_AMOSTRAS_MIGRACAO). */
  total: number;
}

/** Um valor do arquivo num campo com de-para: a chave (sem acento nem caixa), um exemplo do texto, quantas linhas e o código escolhido. */
export interface ValorDePara {
  chave: string;
  exemplo: string;
  linhas: number;
  /** O código no OmniSaúde (null: sem correspondência, e a linha é recusada). */
  codigo: string | null;
  /** Reconhecido sozinho (nome inequívoco); o escolhido na prévia ou guardado da instituição: false. */
  automatico: boolean;
}

/** O de-para de um campo na prévia: as opções do OmniSaúde e os valores que o arquivo trouxe. */
export interface CampoDePara {
  campo: string;
  rotulo: string;
  opcoes: { codigo: string; rotulo: string }[];
  valores: ValorDePara[];
}

/** De-para escolhido: campo → chave do valor → código (null: sem correspondência). */
export type DeParaValores = Record<string, Record<string, string | null>>;

/**
 * Chave reservada do mapeamento (o da importação e o guardado da instituição) onde fica o de-para dos valores. O
 * mapeamento sugerido só lê as colunas do modelo: a chave não atrapalha.
 */
export const CHAVE_DE_PARA = '@dePara';

/** A chave de um valor no de-para: sem acento, maiúsculas e espaços simples ("Segunda-feira" → "SEGUNDA-FEIRA"). */
export function chaveDoValor(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Amostras da prévia (até `MAX_AMOSTRAS_MIGRACAO` por lista) e as listas completas de recusas, duplicados e avisos. */
export interface PreviaMigracao {
  novos: NovoMigracao[];
  alterados: AlteracaoMigracao[];
  vinculados: VinculoMigracao[];
  possiveisDuplicidades: PossivelDuplicidadeMigracao[];
  recusados: RecusaMigracao[];
  duplicados: DuplicadoMigracao[];
  avisos: AvisoMigracao[];
  /** Listas cortadas (o CSV de pendências tem até `MAX_PENDENCIAS_MIGRACAO` de cada). */
  cortadas: boolean;
  /** Listas próprias da entidade (agendas, agendamentos, atendimentos...), no lugar das listas de pessoas. */
  listas?: ListaDaPrevia[];
  /** O de-para dos valores (tipo de vaga, situação, dia da semana): o que o arquivo trouxe e o que foi escolhido. */
  dePara?: CampoDePara[];
}

export const MAX_AMOSTRAS_MIGRACAO = 200;
export const MAX_PENDENCIAS_MIGRACAO = 20_000;

// ─── Conferência origem × destino ────────────────────────────────────────────

export const DIMENSOES_CONFERENCIA = { SEXO: 'Sexo', FAIXA_ETARIA: 'Faixa etária', MUNICIPIO: 'Município', BAIRRO: 'Bairro', CPF: 'CPF', CNS: 'CNS' } as const;
export type DimensaoConferencia = keyof typeof DIMENSOES_CONFERENCIA;

/** Faixas etárias da conferência (idade na data de referência). */
export const FAIXAS_ETARIAS: readonly { chave: string; rotulo: string; de: number; ate: number | null }[] = [
  { chave: '00', rotulo: 'Menos de 1 ano', de: 0, ate: 0 },
  { chave: '01-04', rotulo: '1 a 4 anos', de: 1, ate: 4 },
  { chave: '05-09', rotulo: '5 a 9 anos', de: 5, ate: 9 },
  { chave: '10-14', rotulo: '10 a 14 anos', de: 10, ate: 14 },
  { chave: '15-19', rotulo: '15 a 19 anos', de: 15, ate: 19 },
  { chave: '20-29', rotulo: '20 a 29 anos', de: 20, ate: 29 },
  { chave: '30-39', rotulo: '30 a 39 anos', de: 30, ate: 39 },
  { chave: '40-49', rotulo: '40 a 49 anos', de: 40, ate: 49 },
  { chave: '50-59', rotulo: '50 a 59 anos', de: 50, ate: 59 },
  { chave: '60-69', rotulo: '60 a 69 anos', de: 60, ate: 69 },
  { chave: '70-79', rotulo: '70 a 79 anos', de: 70, ate: 79 },
  { chave: '80+', rotulo: '80 anos ou mais', de: 80, ate: null },
];
export const SEM_DATA_VALIDA = 'SEM_DATA';
export const NAO_INFORMADO = 'NAO_INFORMADO';

/** Idade completa em anos de quem nasceu em `nascimento` (AAAA-MM-DD) na data `referencia` (AAAA-MM-DD). */
export function idadeEm(nascimento: string, referencia: string): number {
  const [a, m, d] = nascimento.split('-').map(Number) as [number, number, number];
  const [ra, rm, rd] = referencia.split('-').map(Number) as [number, number, number];
  return ra - a - (rm < m || (rm === m && rd < d) ? 1 : 0);
}

/** Chave da faixa etária (ou SEM_DATA para a data ausente, inválida ou depois da referência). */
export function faixaEtaria(nascimento: string | null | undefined, referencia: string): string {
  if (!nascimento || !/^\d{4}-\d{2}-\d{2}$/.test(nascimento) || nascimento > referencia) return SEM_DATA_VALIDA;
  const idade = idadeEm(nascimento, referencia);
  return FAIXAS_ETARIAS.find((f) => idade >= f.de && (f.ate === null || idade <= f.ate))?.chave ?? SEM_DATA_VALIDA;
}

/** Chave de categoria de um texto livre (município, bairro): sem acento, maiúsculas, letras e dígitos; vazio é NAO_INFORMADO. */
export function chaveDeCategoria(texto: string | null | undefined): string {
  const k = (texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
  return k || NAO_INFORMADO;
}

/**
 * Uma categoria de uma quebra: quantas linhas do arquivo (origem) e quantas pessoas no OmniSaúde (destino), e o que
 * explica a diferença: recusados, duplicados, unificados depois da importação (o mesmo cadastro para duas linhas) e as
 * pessoas cuja categoria no OmniSaúde é outra (dado diferente do arquivo: `saldoOutraCategoria` é quantas saíram desta
 * categoria menos quantas entraram nela). `naoExplicada` é o que sobra: tem de ser zero.
 */
export interface LinhaConferencia {
  categoria: string;
  rotulo: string;
  origem: number;
  recusados: number;
  duplicados: number;
  unificados: number;
  saldoOutraCategoria: number;
  destino: number;
  diferenca: number;
  naoExplicada: number;
}

export interface QuebraConferencia {
  /** DimensaoConferencia nas pessoas; nas outras entidades, a dimensão delas (MES, SITUACAO, UNIDADE, PROFISSIONAL, DESTINO...). */
  dimensao: DimensaoConferencia | string;
  rotulo: string;
  linhas: LinhaConferencia[];
}

export interface TotaisConferencia {
  /** Linhas do arquivo. */
  origem: number;
  recusados: number;
  duplicados: number;
  /** Linhas aceitas (novas, alteradas, iguais e vinculadas). */
  aceitos: number;
  /** Linhas aceitas cujo cadastro foi unificado com o de outra linha depois da importação. */
  unificados: number;
  /** Linhas aceitas sem cadastro no OmniSaúde (vínculo ou cadastro sumido): tem de ser zero. */
  semDestino: number;
  /** Pessoas no OmniSaúde ligadas às linhas do arquivo, sem os cadastros unificados. */
  destino: number;
  diferenca: number;
  naoExplicada: number;
  /** A diferença está toda explicada. */
  confere: boolean;
  /** Todas as pessoas no OmniSaúde (sem os cadastros unificados), para comparar com o total do legado (só nas pessoas). */
  pessoasNaBase?: number;
}

/**
 * Tabela de totais do OmniSaúde para comparar com um relatório do legado (os agendamentos por mês e situação; as cotas
 * e as utilizadas do AG04): a tela tem, ao lado de cada número, o campo para o número do relatório do legado.
 */
export interface TabelaConferencia {
  chave: string;
  titulo: string;
  descricao: string;
  /** Rótulo da coluna das linhas ("Mês"). */
  rotuloLinha: string;
  colunas: { chave: string; rotulo: string; dica?: string }[];
  linhas: { chave: string; rotulo: string; valores: (number | null)[] }[];
  total: (number | null)[];
}

export interface ConferenciaMigracao {
  geradaEm: string;
  /** Data de referência da idade (AAAA-MM-DD, no fuso da instituição). */
  referencia: string;
  totais: TotaisConferencia;
  quebras: QuebraConferencia[];
  /** O que a origem e o destino contam (sem: as linhas do arquivo e as pessoas do OmniSaúde). */
  rotulos?: { origem: string; destino: string };
  /** Totais do OmniSaúde para comparar com os relatórios do legado (agendamentos, cotas, atendimentos e encaminhamentos por mês). */
  tabelas?: TabelaConferencia[];
}

// ─── Arquivo e importação ─────────────────────────────────────────────────────

export type FormatoArquivoMigracao = 'CSV' | 'XLSX';
export type CodificacaoMigracao = 'UTF8' | 'LATIN1' | 'UTF16';
export const ROTULO_CODIFICACAO_MIGRACAO: Record<CodificacaoMigracao, string> = { UTF8: 'UTF-8', LATIN1: 'Latin-1 (Windows-1252)', UTF16: 'UTF-16' };
export const ROTULO_SEPARADOR: Record<string, string> = { ';': 'ponto e vírgula', ',': 'vírgula', '\t': 'tabulação', '|': 'barra vertical' };

export interface ColunaArquivo {
  indice: number;
  /** O cabeçalho (no arquivo sem cabeçalho, a primeira linha de dados), com o CPF e o CNS escondidos. */
  cabecalho: string;
  /**
   * Até 3 valores não vazios das primeiras linhas, para reconhecer a coluna, com o CPF e o CNS escondidos (só os 2
   * últimos dígitos). Vazio no acompanhamento (`?acompanhar=1`) e depois do fim da importação (aplicada, descartada,
   * expirada ou encerrada).
   */
  exemplos: string[];
}

export interface EstruturaArquivo {
  formato: FormatoArquivoMigracao;
  codificacao: CodificacaoMigracao | null;
  separador: string | null;
  planilha: string | null;
  planilhas: string[];
  /** Linha do cabeçalho no arquivo (a primeira depois dos comentários do modelo). */
  linhaCabecalho: number;
  colunas: ColunaArquivo[];
  avisos: string[];
}

export const STATUS_MIGRACAO = {
  RECEBIDA: 'Arquivo recebido',
  PROCESSANDO: 'Gerando a prévia',
  PREVIA: 'Prévia pronta',
  APLICANDO: 'Aplicando',
  APLICADA: 'Aplicada',
  DESCARTADA: 'Descartada',
} as const;
export type StatusMigracao = keyof typeof STATUS_MIGRACAO;
export type EtapaMigracao = 'PREVIA' | 'APLICANDO';

export interface ErroMigracao {
  codigo: string;
  mensagem: string;
}

/** Resultado da aplicação (acumulado lote a lote; vale o que foi gravado, não o da prévia). */
export interface ResultadoMigracao extends ContagensMigracao {
  /**
   * As recusas decididas contra o banco na aplicação (CPF ou CNS de outra pessoa): valem no lugar das da prévia, porque o
   * banco pode ter mudado entre as duas (até 1.000). Vazia na lista e no acompanhamento: vem no detalhe, que vai para a
   * trilha.
   */
  recusadosNaAplicacao: RecusaMigracao[];
  /**
   * Os avisos decididos contra o banco na aplicação (agendas e agendamentos: os conflitos dos futuros com a vaga, a
   * unidade externa criada...): valem no lugar dos da prévia (até 5.000). Fora da lista e do acompanhamento: vêm no
   * detalhe, que vai para a trilha.
   */
  avisosNaAplicacao?: AvisoMigracao[];
  lotes: number;
}

export interface ResumoMigracao {
  id: string;
  entidade: EntidadeMigracao;
  sistema: string;
  status: StatusMigracao;
  arquivo: string;
  formato: FormatoArquivoMigracao;
  tamanhoBytes: number;
  sha256: string;
  criadoEm: string;
  criadoPor: string | null;
  previaEm: string | null;
  aplicacaoIniciadaEm: string | null;
  aplicadoPor: string | null;
  concluidoEm: string | null;
  descartadoEm: string | null;
  descartadoPor: string | null;
  /** Descartada sozinha: a prévia (ou o arquivo recebido) passou do prazo. */
  expirada: boolean;
  contagens: ContagensMigracao | null;
  resultado: ResultadoMigracao | null;
  /** Aplicação: linhas válidas processadas de quantas (retomável a partir daqui). */
  progresso: { processados: number; total: number } | null;
  /** Trabalho em segundo plano agora (null: parado). APLICANDO sem processamento é aplicação interrompida. */
  processamento: { etapa: EtapaMigracao; desde: string; atualizadoEm: string } | null;
  erro: ErroMigracao | null;
  /** A diferença da conferência está toda explicada (null: sem conferência ainda). */
  confere: boolean | null;
}

export interface DetalheMigracao extends ResumoMigracao {
  estrutura: EstruturaArquivo | null;
  mapeamento: MapeamentoColunas | null;
  origemMapeamento: OrigemMapeamento | null;
  previa: PreviaMigracao | null;
  avisos: string[];
  conferencia: ConferenciaMigracao | null;
  /** Até quando a prévia (ou o arquivo recebido) pode ser aplicada antes de expirar. */
  expiraEm: string | null;
  /** A importação aplicada mais recente desta entidade (a única cuja conferência pode ser refeita). */
  ultimaAplicada: boolean;
}

/** Resposta 202: o trabalho continua em segundo plano; a tela acompanha pelo detalhe com ?acompanhar=1. */
export interface MigracaoEmAndamento {
  id: string;
  status: 'PROCESSANDO' | 'APLICANDO';
  emSegundoPlano: true;
}
export type RespostaMigracao = DetalheMigracao | MigracaoEmAndamento;

export function migracaoEmAndamento(r: RespostaMigracao): r is MigracaoEmAndamento {
  return 'emSegundoPlano' in r && r.emSegundoPlano === true;
}

/** Entidade como a API lista para o assistente. */
export interface EntidadeMigracaoInfo {
  entidade: EntidadeMigracao;
  rotulo: string;
  descricao: string;
  disponivel: boolean;
  entrega: number;
  /** A entidade que precisa estar aplicada antes, no mesmo sistema. */
  depende: EntidadeMigracao | null;
  singular: string;
  plural: string;
  colunas: ColunaModelo[];
  /** Sistemas em que a dependência já foi aplicada (a tela avisa antes do envio). */
  dependenciaAplicadaEm?: string[];
}

/** Prazo da prévia e do arquivo recebido: depois disso, a importação é descartada e o arquivo apagado. */
export const PRAZO_PREVIA_MIGRACAO_DIAS = 7;
/** Teto do arquivo enviado (CSV ou XLSX). */
export const LIMITE_ARQUIVO_MIGRACAO_BYTES = 60 * 1024 * 1024;
/** Teto de linhas de dados por arquivo. */
export const LIMITE_LINHAS_MIGRACAO = 400_000;
