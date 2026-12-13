import type { FonteRelatorio } from '@omnisaude/shared/relatorios';

/**
 * SQL fixo de cada campo do catálogo (docs/RELATORIOS.md, "Compilador"). A especificação só escolhe chaves; os nomes de
 * coluna vêm daqui, e o teste da API confere que cada mapa cobre exatamente os campos não pendentes da fonte e que cada
 * coluna existe na view.
 */

/** Campo calculado no compilador (não é coluna da view). As colunas citadas são da view (alias `r`). */
export type DerivadoSql =
  /** Dia da semana (0 = domingo) do instante, no fuso da instituição. */
  | { tipo: 'dia_semana'; instante: string }
  /** Idade completa na data local do `referencia` (instante do registro) ou hoje (`referencia` null). */
  | { tipo: 'idade'; nascimento: string; referencia: string | null }
  /** Faixa etária (FAIXAS_ETARIAS) da mesma idade. */
  | { tipo: 'faixa_etaria'; nascimento: string; referencia: string | null }
  /** Dias entre as datas locais de dois instantes (`ate` menos `de`). */
  | { tipo: 'dias_entre'; de: string; ate: string };

export interface CampoSql {
  /** Coluna mostrada (na referência, o nome; nas datas, a coluna do instante ou da data civil). */
  valor?: string;
  /** Na referência: a coluna do id (filtro, grupo, contagem distinta e desempate). */
  id?: string;
  /** No texto: as colunas sem acento e sem caixa da comparação (o valor do filtro passa por personNameKey). */
  chave?: readonly string[];
  /**
   * No texto: as colunas de chave da ordem, na ordem do coalesce (padrão: a primeira de `chave`). No código: a coluna do
   * número, que ordena antes do texto (o código da agenda e o do agendamento).
   */
  ordem?: readonly string[];
  /** Coluna da contagem distinta (o paciente pelo id, não pelo nome). */
  distinto?: string;
  /** `instante`: timestamp em UTC, convertido com o fuso; `civil`: date, sem fuso. Sem isto, a coluna já está pronta. */
  data?: 'instante' | 'civil';
  /** Na data civil: o instante da mesma linha, que desempata a ordem padrão (a data agendada e, no dia, a hora). */
  instante?: string;
  /**
   * Na data pelo instante: as linhas sem instante (o dia de agenda da conferência) têm só a data civil. `dia` é a coluna
   * dessa data e `marcador` a coluna booleana que separa essas linhas (constante em cada parte da view: o período de
   * cada parte fica com o índice dela, o do instante ou o da data).
   */
  semHorario?: { dia: string; marcador: string };
  derivado?: DerivadoSql;
}

/** O que o FROM da fonte recebe para montar SQL fixo com parâmetros (as fontes de hoje leem só views). */
export interface ContextoFrom {
  /** Acrescenta um valor como parâmetro e devolve `$n::tipo`. */
  param: (valor: unknown, tipo: string) => string;
  /** Período resolvido (AAAA-MM-DD, inclusive). */
  periodo: { de: string; ate: string } | null;
  fuso: string;
}

export interface FonteSql {
  chave: FonteRelatorio;
  /** O FROM da fonte, sempre com o alias `r`: a view ou um SQL fixo da API. */
  de: string | ((ctx: ContextoFrom) => string);
  /** Relações lidas (a lista de `allowedRelations` do validador vem da união destas). */
  relacoes: readonly string[];
  /** Identificação da linha: o desempate final da ordem estável. */
  id: readonly string[];
  /** Um item por campo não pendente da fonte. */
  campos: Readonly<Record<string, CampoSql>>;
  /**
   * Linhas que a view ganhou depois e que só entram quando a especificação pede: um filtro `igual` do campo com o valor.
   * A especificação salva antes não tinha como pedir (o valor não existia), e a v: 1 nunca muda de sentido. A
   * conferência: o dia de agenda (0039), que o AG09 pede.
   */
  sobPedido?: { campo: string; valores: readonly string[] };
}

/** Os campos do paciente, iguais nas fontes de agenda, atendimento e encaminhamento (a idade na data do registro). */
export function camposPacienteSql(referencia: string, opcoes: { contato?: boolean; prontuario?: boolean } = {}): Record<string, CampoSql> {
  return {
    paciente: { valor: 'paciente_nome', chave: ['paciente_nome_chave', 'paciente_nome_social_chave'], ordem: ['paciente_nome_social_chave', 'paciente_nome_chave'], distinto: 'paciente_id' },
    paciente_codigo: { valor: 'paciente_codigo' },
    ...(opcoes.prontuario ? { prontuario: { valor: 'prontuario' } } : {}),
    paciente_cpf: { valor: 'paciente_cpf' },
    paciente_cns: { valor: 'paciente_cns' },
    paciente_sexo: { valor: 'paciente_sexo' },
    paciente_data_nascimento: { valor: 'paciente_data_nascimento', data: 'civil' },
    paciente_idade: { derivado: { tipo: 'idade', nascimento: 'paciente_data_nascimento', referencia } },
    paciente_faixa_etaria: { derivado: { tipo: 'faixa_etaria', nascimento: 'paciente_data_nascimento', referencia } },
    ...(opcoes.contato ? { paciente_telefone: { valor: 'paciente_telefone' }, paciente_telefone_fixo: { valor: 'paciente_telefone_fixo' } } : {}),
    paciente_municipio: { valor: 'paciente_municipio', chave: ['paciente_municipio_chave'] },
    paciente_uf: { valor: 'paciente_uf' },
  };
}

/** Unidade (referência), o CNES e o código de exibição, com o prefixo das colunas na view ("unidade", "unidade_solicitante"...). */
export function camposUnidadeSql(campo: string, coluna: string): Record<string, CampoSql> {
  return { [campo]: { valor: `${coluna}_nome`, id: `${coluna}_id` }, [`${campo}_cnes`]: { valor: `${coluna}_cnes` }, [`${campo}_codigo`]: { valor: `${coluna}_codigo` } };
}

/** Profissional (referência) e o código no sistema anterior, com o prefixo das colunas na view. */
export function camposProfissionalSql(campo: string, coluna: string): Record<string, CampoSql> {
  return { [campo]: { valor: `${coluna}_nome`, id: `${coluna}_id` }, [`${campo}_codigo`]: { valor: `${coluna}_codigo` } };
}

/** Agenda (referência) e o código, que ordena pelo número. */
export function camposAgendaSql(): Record<string, CampoSql> {
  return { agenda: { valor: 'agenda_nome', id: 'agenda_id' }, agenda_codigo: { valor: 'agenda_codigo', ordem: ['agenda_numero'] } };
}

/** Colunas de cada campo (para o teste conferir na view). */
export function colunasDoCampo(c: CampoSql): string[] {
  const d = c.derivado;
  const derivadas = !d ? [] : d.tipo === 'dia_semana' ? [d.instante] : d.tipo === 'dias_entre' ? [d.de, d.ate] : [d.nascimento, ...(d.referencia ? [d.referencia] : [])];
  return [...new Set([c.valor, c.id, ...(c.chave ?? []), ...(c.ordem ?? []), c.distinto, c.instante, c.semHorario?.dia, c.semHorario?.marcador, ...derivadas].filter((x): x is string => !!x))];
}
