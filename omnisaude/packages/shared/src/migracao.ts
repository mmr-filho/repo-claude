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
 * importações e nos vínculos (legacy_imports.entity, legacy_links.entity): não se renomeiam.
 */
export const ENTIDADES_MIGRACAO = {
  PESSOAS: { rotulo: 'Pessoas', descricao: 'Cadastro das pessoas atendidas: identificação, documentos, contato, endereço, situação e óbito.', disponivel: true, entrega: 1 },
  AGENDAS: { rotulo: 'Agendas', descricao: 'Grades de horário dos profissionais, com vigência e vagas.', disponivel: false, entrega: 2 },
  AGENDAMENTOS: { rotulo: 'Agendamentos', descricao: 'Consultas marcadas, confirmadas, canceladas, faltas e remarcações.', disponivel: false, entrega: 2 },
  ATENDIMENTOS: { rotulo: 'Atendimentos', descricao: 'Histórico dos atendimentos do Ambulatório.', disponivel: false, entrega: 3 },
  ENCAMINHAMENTOS: { rotulo: 'Encaminhamentos', descricao: 'Encaminhamentos e guias emitidos.', disponivel: false, entrega: 3 },
} as const;
export type EntidadeMigracao = keyof typeof ENTIDADES_MIGRACAO;
export const ENTIDADES_DISPONIVEIS = (Object.keys(ENTIDADES_MIGRACAO) as EntidadeMigracao[]).filter((e) => ENTIDADES_MIGRACAO[e].disponivel);

export function isEntidadeMigracao(value: unknown): value is EntidadeMigracao {
  return typeof value === 'string' && Object.hasOwn(ENTIDADES_MIGRACAO, value);
}

// ─── Colunas do modelo ────────────────────────────────────────────────────────

export type GrupoColuna = 'Identificação' | 'Documentos' | 'Contato' | 'Endereço' | 'Situação' | 'Responsável legal';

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

/** CPF e CNS sintéticos da linha de exemplo do modelo. */
export const EXEMPLO_DOCUMENTOS = { cpf: CPF_EXEMPLO, cns: CNS_EXEMPLO } as const;

/** Colunas do modelo de cada entidade disponível (as outras ganham as colunas na entrega delas). */
export const COLUNAS_DA_ENTIDADE: Partial<Record<EntidadeMigracao, readonly ColunaModelo[]>> = { PESSOAS: COLUNAS_PESSOAS };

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
  dimensao: DimensaoConferencia;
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
  /** Todas as pessoas no OmniSaúde (sem os cadastros unificados), para comparar com o total do legado. */
  pessoasNaBase: number;
}

export interface ConferenciaMigracao {
  geradaEm: string;
  /** Data de referência da idade (AAAA-MM-DD, no fuso da instituição). */
  referencia: string;
  totais: TotaisConferencia;
  quebras: QuebraConferencia[];
}

// ─── Arquivo e importação ─────────────────────────────────────────────────────

export type FormatoArquivoMigracao = 'CSV' | 'XLSX';
export type CodificacaoMigracao = 'UTF8' | 'LATIN1' | 'UTF16';
export const ROTULO_CODIFICACAO_MIGRACAO: Record<CodificacaoMigracao, string> = { UTF8: 'UTF-8', LATIN1: 'Latin-1 (Windows-1252)', UTF16: 'UTF-16' };
export const ROTULO_SEPARADOR: Record<string, string> = { ';': 'ponto e vírgula', ',': 'vírgula', '\t': 'tabulação', '|': 'barra vertical' };

export interface ColunaArquivo {
  indice: number;
  cabecalho: string;
  /** Até 3 valores não vazios das primeiras linhas, para reconhecer a coluna. */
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
   * banco pode ter mudado entre as duas (até 1.000).
   */
  recusadosNaAplicacao: RecusaMigracao[];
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
  colunas: ColunaModelo[];
}

/** Prazo da prévia e do arquivo recebido: depois disso, a importação é descartada e o arquivo apagado. */
export const PRAZO_PREVIA_MIGRACAO_DIAS = 7;
/** Teto do arquivo enviado (CSV ou XLSX). */
export const LIMITE_ARQUIVO_MIGRACAO_BYTES = 60 * 1024 * 1024;
/** Teto de linhas de dados por arquivo. */
export const LIMITE_LINHAS_MIGRACAO = 400_000;
