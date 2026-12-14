/**
 * IA que monta a especificação do construtor (entrega 6; docs/RELATORIOS.md, "IA que monta a especificação"). É o
 * contrato entre a API, a tela e o script de avaliação: o formato da resposta do modelo (saída estruturada), a máscara
 * do pedido (CPF, CNS, telefone e e-mail viram marcadores antes de sair do servidor), a conversão da resposta para a
 * especificação v1 e a volta dos valores mascarados, só nos valores de filtro. A IA nunca executa nada nem vê linha de
 * dado: a especificação montada passa por `validarEspecificacao` com o catálogo do usuário, como a do construtor.
 *
 * Daqui só se importam tipos de ./relatorios (que reexporta este arquivo): importar valores de lá criaria um ciclo na
 * carga dos módulos. As listas que o esquema usa são cópias conferidas na compilação (`lista`).
 */
import { z } from 'zod';
import { isValidCns, isValidCpf, onlyDigits } from './documents';
import type {
  CampoCatalogo,
  DirecaoOrdenacao,
  EspecificacaoNormalizada,
  EspecificacaoRelatorio,
  ErroEspecificacao,
  FiltroRelatorio,
  FonteCatalogo,
  FonteRelatorio,
  FuncaoTotalizador,
  Granularidade,
  ModoRelatorio,
  OperacaoDerivada,
  Operador,
  PeriodoRelatorio,
  UnidadePeriodo,
  ValorFiltro,
  VERSAO_ESPECIFICACAO,
} from './relatorios';

// ─── Resposta do modelo (saída estruturada) ───────────────────────────────────

/**
 * Cópia de uma lista do contrato: a compilação confere que tem exatamente os valores do tipo (nem a mais, nem a menos).
 * O esquema é montado na carga do módulo, antes de ./relatorios terminar a dele; por isso a cópia.
 */
const lista =
  <T extends string>() =>
  <const L extends readonly T[]>(valores: L & ([T] extends [L[number]] ? unknown : never)) =>
    valores;

const OPERADORES_IA = lista<Operador>()(['igual', 'diferente', 'contem', 'nao_contem', 'comeca_com', 'maior', 'maior_igual', 'menor', 'menor_igual', 'entre', 'vazio', 'nao_vazio']);
const FUNCOES_IA = lista<FuncaoTotalizador>()(['contagem', 'contagem_distinta', 'soma', 'media', 'minimo', 'maximo', 'derivado']);
const OPERACOES_IA = lista<OperacaoDerivada | ''>()(['', 'subtracao', 'adicao', 'divisao', 'percentual']);
const MODOS_IA = lista<ModoRelatorio>()(['analitico', 'sintetico']);
const GRANULARIDADES_IA = lista<Granularidade | ''>()(['', 'dia', 'mes', 'ano']);
const UNIDADES_PERIODO_IA = lista<UnidadePeriodo | ''>()(['', 'dia', 'semana', 'mes', 'ano']);
const DIRECOES_IA = lista<DirecaoOrdenacao>()(['asc', 'desc']);

/** O que o modelo fez com o pedido: montou a especificação, recusou por estar fora do escopo ou pediu esclarecimento. */
export const SITUACOES_RESPOSTA_IA = ['montado', 'fora_do_escopo', 'esclarecer'] as const;
export type SituacaoRespostaIa = (typeof SITUACOES_RESPOSTA_IA)[number];

/** Tipo do período na resposta: "nenhum" quando a fonte não pede período e o pedido não fala de um. */
export const TIPOS_PERIODO_IA = ['nenhum', 'relativo', 'absoluto'] as const;

const filtroIaSchema = z.strictObject({
  campo: z.string().describe('Chave do campo da fonte.'),
  operador: z.enum(OPERADORES_IA),
  valores: z
    .array(z.string())
    .describe(
      'Valores como texto, conforme o operador: vários (OU) em igual, diferente, contem, nao_contem e comeca_com; um em maior, maior_igual, menor e menor_igual; dois (inicial e final) em entre; nenhum em vazio e nao_vazio.',
    ),
});

const periodoIaSchema = z.strictObject({
  tipo: z.enum(TIPOS_PERIODO_IA),
  campo: z.string().describe('Campo de data do período; vazio usa o campo padrão da fonte.'),
  unidade: z.enum(UNIDADES_PERIODO_IA).describe('Só no relativo: dia, semana, mes ou ano; vazio nos outros tipos.'),
  de: z.number().int().describe('Só no relativo: deslocamento inicial a partir da unidade atual (0 = atual, -1 = anterior); 0 nos outros tipos.'),
  ate: z.number().int().describe('Só no relativo: deslocamento final, inclusive; 0 nos outros tipos.'),
  dataInicial: z.string().describe('Só no absoluto: AAAA-MM-DD; vazio nos outros tipos.'),
  dataFinal: z.string().describe('Só no absoluto: AAAA-MM-DD, inclusive; vazio nos outros tipos.'),
});

const colunaIaSchema = z.strictObject({ campo: z.string(), rotulo: z.string().describe('Vazio usa o rótulo do catálogo.') });

const agrupamentoIaSchema = z.strictObject({
  campo: z.string(),
  granularidade: z.enum(GRANULARIDADES_IA).describe('Só em campo de data: dia, mes ou ano; vazio nos outros.'),
  exibir: z.array(z.string()).describe('Campos mostrados junto ao do grupo no cabeçalho (código, CNES); pode ser vazio.'),
  rotulo: z.string().describe('Vazio usa o rótulo do catálogo.'),
  incluirVazios: z.boolean().describe('Só no agrupamento pela data do período: mostra também os dias, meses ou anos sem linha.'),
});

const totalizadorIaSchema = z.strictObject({
  id: z.string().describe('Identificador: letras minúsculas sem acento, números e _, começando por letra.'),
  funcao: z.enum(FUNCOES_IA),
  campo: z.string().describe('Campo do total; vazio na contagem e no derivado.'),
  condicoes: z.array(filtroIaSchema).describe('Condições da contagem condicional (E entre elas); vazio no derivado.'),
  operacao: z.enum(OPERACOES_IA).describe('Só no derivado; vazio nos outros.'),
  operandos: z.array(z.string()).describe('Só no derivado: os ids de dois totalizadores simples.'),
  rotulo: z.string().describe('Título da coluna do total.'),
  casasDecimais: z.number().int().describe('De 0 a 4; -1 usa o padrão.'),
});

const ordenacaoIaSchema = z.strictObject({ campo: z.string().describe('Campo; no sintético, campo de grupo ou id de totalizador.'), direcao: z.enum(DIRECOES_IA) });

/**
 * A especificação no formato da resposta do modelo. É a v1 com todas as propriedades presentes e sem null: o vazio é o
 * texto vazio, a lista vazia, o período "nenhum", as casas decimais -1 e o limite 0. A saída estruturada aceita no
 * máximo 16 propriedades com união de tipos (o "string ou null" conta) por pedido, e a v1 com os opcionais em null
 * passaria disso; aqui só `motivo` e `especificacao` aceitam null. `converterRespostaIa` leva para a v1.
 */
export const especificacaoIaSchema = z.strictObject({
  fonte: z.string().describe('Chave da fonte do catálogo.'),
  modo: z.enum(MODOS_IA),
  colunas: z.array(colunaIaSchema).describe('Colunas do analítico; vazio no sintético.'),
  filtros: z.array(filtroIaSchema).describe('Filtros (E entre eles).'),
  filtrosDoDetalhe: z.array(filtroIaSchema).describe('Só no analítico sem limite: as linhas que aparecem no detalhe; quase sempre vazio.'),
  periodo: periodoIaSchema,
  agrupamentos: z.array(agrupamentoIaSchema).describe('Até 4 níveis; no sintético, as linhas do resultado.'),
  totalizadores: z.array(totalizadorIaSchema),
  subtotais: z.boolean(),
  totalGeral: z.boolean(),
  ordenacao: z.array(ordenacaoIaSchema),
  limite: z.number().int().describe('Máximo de linhas; 0 sem limite.'),
});

/**
 * Resposta do modelo (decisão 6 da entrega 6): objeto sem recursão, todas as propriedades presentes, additionalProperties
 * false em todo objeto. `motivo`: em fora_do_escopo, por que não montou e uma sugestão; em esclarecer, a pergunta; null
 * em montado. `especificacao`: só em montado.
 */
export const respostaIaSchema = z.strictObject({
  situacao: z.enum(SITUACOES_RESPOSTA_IA),
  titulo: z.string().describe('Título curto do relatório, em português.'),
  explicacao: z.string().describe('Explicação curta, em português, do que o relatório mostra e das suposições feitas.'),
  pendencias: z
    .array(z.strictObject({ campo: z.string().describe('Chave do campo; vazio quando não é de um campo.'), mensagem: z.string() }))
    .describe('O que a pessoa precisa completar no construtor (por exemplo, escolher o profissional citado pelo nome).'),
  motivo: z.string().nullable(),
  especificacao: especificacaoIaSchema.nullable(),
});

export type RespostaIa = z.infer<typeof respostaIaSchema>;
export type EspecificacaoIa = z.infer<typeof especificacaoIaSchema>;
export type FiltroIa = z.infer<typeof filtroIaSchema>;
export type PeriodoIa = z.infer<typeof periodoIaSchema>;

// ─── Máscara do pedido ────────────────────────────────────────────────────────

export const TIPOS_MASCARA_IA = ['cpf', 'cns', 'telefone', 'email'] as const;
export type TipoMascaraIa = (typeof TIPOS_MASCARA_IA)[number];
export type MascarasIa = Record<TipoMascaraIa, number>;

const PREFIXO_MARCADOR: Record<TipoMascaraIa, string> = { cpf: 'CPF', cns: 'CNS', telefone: 'TELEFONE', email: 'EMAIL' };
const TIPO_DO_PREFIXO: Record<string, TipoMascaraIa> = { CPF: 'cpf', CNS: 'cns', TELEFONE: 'telefone', EMAIL: 'email' };
const ROTULO_MASCARA: Record<TipoMascaraIa, string> = { cpf: 'CPF', cns: 'CNS', telefone: 'telefone', email: 'e-mail' };

/** O valor trocado por um marcador: os números (CPF, CNS e telefone) ou o e-mail como veio. */
export interface SubstituicaoIa {
  marcador: string;
  tipo: TipoMascaraIa;
  valor: string;
}

/** O pedido como vai ao modelo: o texto com os marcadores, o que cada um esconde (fica no servidor) e quantos de cada. */
export interface PedidoMascarado {
  texto: string;
  substituicoes: SubstituicaoIa[];
  mascaras: MascarasIa;
}

const fonteMarcador = String.raw`\[(CPF|CNS|TELEFONE|EMAIL)_(\d{1,3})\]`;
const novoMarcador = () => new RegExp(fonteMarcador, 'g');

/**
 * O pedido normalizado, antes da máscara: é este o texto que vai ao modelo e ao registro. A letra com o acento combinado
 * vira a letra acentuada (NFC), as formas de largura total (U+FF01 a U+FF5E: os algarismos, o arroba U+FF20, a
 * pontuação) viram as comuns, o ponto do meio (U+00B7, U+2027, U+22C5, U+30FB, U+FF65) e os pontos parecidos (U+2024,
 * U+2219, U+2E31, U+FE52) viram o ponto, o arroba pequeno (U+FE6B) vira o "@", os caracteres invisíveis de formatação
 * saem (o espaço de largura zero, o hífen suave), todo hífen, travessão e sinal de menos vira o hífen (U+2010 a U+2015,
 * U+2212...), a barra de fração vira a barra, as quebras de linha viram "\n" e os outros espaços (o não separável, o
 * fino, a tabulação), um ou vários, um espaço só. Assim o número colado de um PDF, do Word ou de uma página se lê como o
 * digitado.
 */
export function normalizarPedido(entrada: string): string {
  return entrada
    .normalize('NFC')
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\u00b7\u2024\u2027\u2219\u22c5\u2e31\u30fb\ufe52\uff65]/g, '.')
    .replace(/\ufe6b/g, '@')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\p{Pd}\u2212\u2796]/gu, '-')
    .replace(/[\u2044\u2215]/g, '/')
    .replace(/\r\n?|[\u000b\u000c\u0085\u2028\u2029]/g, '\n')
    .replace(/[^\S\n]+/g, ' ');
}

/**
 * E-mail: a parte local aceita as letras com acento ("maria.joão@exemplo.com") e os sinais que o padrão do e-mail admite
 * ("maria.d'avila@", "maria!silva#x@"); o domínio, letras com acento, números e o hífen.
 */
const EMAIL = /[\p{L}\p{M}\p{N}.!#$%&'*+\/=?^_`{|}~-]+@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*\.\p{L}{2,}/gu;

/**
 * As datas, que nunca são documento nem telefone: dd/mm/aaaa, dd-mm-aaaa e dd.mm.aaaa (também com o ano de dois
 * dígitos), aaaa-mm-dd, aaaa/mm/dd e aaaa.mm.dd, com os dois separadores colados ou os dois com um espaço de cada lado
 * ("13 / 12 / 2026", este só com o ano de quatro dígitos: "01 / 01/03" não é data), dd/mm, mm/aaaa, mm/aa (com o mês de
 * dois dígitos: "03/26"), aaaa-mm e aaaa/mm, com o dia de 1 a 31, o mês de 1 a 12 e o ano de 1900 a 2099, e os
 * intervalos entre elas ligados por hífen ou barra, com ou sem espaços ("01/03/2026 - 31/03/2026"; com "a", "até" ou
 * "e", cada data já fica sozinha). A data ao lado de um número, mesmo colada a ele, é data ("CNES 2345678 -
 * 01/03/2026", "987654321-01/12/2026"): o número termina antes dela (o CPF colado à data, em `foraDasDatas`). O dd/mm
 * seguido de barra e dígito só é data completa ("01/03/2026-11" é a data e o DDD, não um intervalo até novembro).
 * Nenhum documento nem telefone começa como a data completa ou como duas datas seguidas, e o número que vem depois delas
 * fica de fora ("01/03/2026 - 31/03/2026 - 100 pacientes"); a data curta ligada a um grupo de quatro dígitos é o começo
 * dele ("11/2012-3456", o DDD e o fixo), sozinha também com espaços ("11/2012 - 3456") e depois de outra data só quando
 * colada a ele ("01/03/2026 - 12/2034-5678"); ligada a um número de outro tamanho, é data ("03/2026 - 100 pacientes",
 * "01/03 - 31/03-100 pacientes"). O par de anos ("2025-2026") não entra aqui, porque é também o jeito de escrever um
 * fixo ("(11) 2012-2034"). A data curta colada ao número de antes por hífen, barra ou ponto e seguida de espaço e outro
 * número continua o número ("2025-2026-12 9 4502-3045": o DDD do celular, não dezembro; "CNES 2345678-01/03 por
 * profissional" é o código e a data), e o mm/aaaa cujo ano começa uma data completa não é data ("01/2026-03-01": o fim
 * de um número e a data 2026-03-01).
 */
const DIA = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
const MES = String.raw`(?:0?[1-9]|1[0-2])`;
const ANO = String.raw`(?:19|20)\d{2}`;
const DATA_COMPLETA = `(?:${[String.raw`\/`, '-', String.raw`\.`]
  .flatMap((s) => [String.raw`${DIA}${s}${MES}${s}(?:${ANO}|\d{2})`, String.raw`${ANO}${s}${MES}${s}${DIA}`, String.raw`${DIA} ${s} ${MES} ${s} ${ANO}`, String.raw`${ANO} ${s} ${MES} ${s} ${DIA}`])
  .join('|')})`;
const FORMAS_DA_DATA_CURTA = [String.raw`${DIA}\/${MES}(?!\/\d)`, String.raw`${MES}\/${ANO}(?![\-\/.]${MES}[\-\/.]${DIA}(?!\d))`, String.raw`(?:0[1-9]|1[0-2])\/\d{2}(?!\/\d)`, String.raw`${ANO}[\-\/]${MES}`].join('|');
const DATA_CURTA = String.raw`(?:(?<!\d[\-\/.])(?:${FORMAS_DA_DATA_CURTA})|(?:${FORMAS_DA_DATA_CURTA})(?!\d)(?!\s\d))`;
const DATA = `(?:${DATA_COMPLETA}|${DATA_CURTA})`;
/** O grupo de quatro dígitos que a data curta começa (o fixo depois do DDD e do começo do número: "11/2012-3456"). */
const QUATRO_DIGITOS = String.raw`\d{4}(?!\d)`;
const DATAS = String.raw`(?<!\d)(?:(?:${DATA} ?[\-\/] ?)+(?:${DATA_COMPLETA}(?!\d)|${DATA_CURTA}(?!\d)(?![\-\/.]${QUATRO_DIGITOS}))|${DATA_COMPLETA}(?!\d)|${DATA_CURTA}(?!\d)(?! ?[\-\/] ?${QUATRO_DIGITOS})(?!\.\d))`;
/** A hora ("08:00", "8:30", "18:00:00"). */
const HORA = String.raw`(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?![\d:])`;
/** O código da CID-10 ("J45.9", "Z00", "A00-B99"): a letra sozinha e dois dígitos, com ou sem a subcategoria. */
const CID = String.raw`(?<![\p{L}\p{N}_])[A-Za-z]\d{2}(?:\.\d{1,2})?(?![\p{L}\p{N}])`;
/** O que fica fora da leitura dos números: as datas, as horas e os códigos da CID. */
const PROTEGIDOS = new RegExp(`${DATAS}|${HORA}|${CID}`, 'gu');

/**
 * Os nove primeiros dígitos de um CPF no formato (3.3.3, 3-3-3, 3/3/3 ou 9, este sem começar por 9, que seria o
 * celular), logo antes da data e colados a ela por ponto, hífen ou barra.
 */
const CPF_ANTES_DA_DATA = /(?<![\d.\-\/])(?:\d{3}\.\d{3}\.\d{3}[.\-\/]|\d{3}([\-\/])\d{3}\1\d{3}\1|(?!9)\d{9}[.\-\/])$/;

/**
 * Aplica `mascarar` ao texto fora das datas, das horas e dos códigos da CID: eles ficam como vieram e nunca entram na
 * leitura de um número. Só o dia ou o mês do começo da data que fecha, com os grupos de antes, um CPF ou um CNS válido
 * vai com o número, como na rede de segurança ("529 982 247 25/03/2026", "529,982,247,25/03/2026": o documento colado à
 * data); e também os dois dígitos que fecham um CPF no formato, mesmo de dígito errado, colados à data
 * ("529.982.248-26/03/2026", "529982248-26/03/2026"; separados dela por espaço, a data fica inteira: "CPF 384.127.905
 * 01/03/2026"). O celular não leva o dia ("987654321-01/12/2026") nem o código ("CNES 2345678-01/03/2026"): a data fica
 * inteira.
 */
function foraDasDatas(texto: string, mascarar: (trecho: string) => string): string {
  let saida = '';
  let pos = 0;
  const protegidos = new RegExp(PROTEGIDOS.source, 'gu');
  for (let m = protegidos.exec(texto); m; m = protegidos.exec(texto)) {
    const antes = texto.slice(pos, m.index);
    // O ano que fecha o telefone de antes vai com ele, e a data ou a hora começa depois dele.
    const resto = restoDaDataDepoisDoTelefone(texto, m, antes);
    if (resto !== null) {
      protegidos.lastIndex = resto;
      continue;
    }
    const primeiro = /^\d{1,2}(?!\d)/.exec(m[0])?.[0] ?? '';
    const leva = primeiro !== '' && (terminaEmDocumentoValido(antes + primeiro) || (primeiro.length === 2 && CPF_ANTES_DA_DATA.test(antes)));
    const inicio = leva ? m.index + primeiro.length : m.index;
    saida += mascarar(texto.slice(pos, inicio)) + texto.slice(inicio, m.index + m[0].length);
    pos = m.index + m[0].length;
  }
  return saida + mascarar(texto.slice(pos));
}

/**
 * A data que começa pelo último grupo de um telefone ("(47) 94053-2015-01/03/2026": o celular e a data 01/03/2026;
 * "telefone 4829-1983/06/01": o fixo e 06/01; "47 99605-2037-05:43": o celular e a hora): o grupo com cara de ano é o
 * fim do telefone quando o número de antes fecha com ele um telefone de metades separadas, ligado a ele pelo menos tão
 * forte quanto ao grupo anterior, e o que vem depois do ano é, sozinho, uma data ou uma hora. O fixo de 8 dígitos sem o
 * DDD só com o rótulo do telefone logo antes: sem ele, "3212-2010-01/03" se escreve como "vagas 2781-2019-03/08", a
 * quantidade colada à data. Devolve onde esse resto começa; senão, null (a data fica inteira: "987654321-2026-03-01",
 * "3456-2026-03-01", "agendas 3001-3010 2026-01/03").
 */
function restoDaDataDepoisDoTelefone(texto: string, m: RegExpExecArray, antes: string): number | null {
  const ano = /^((?:19|20)\d{2}) ?[\-\/.] ?/.exec(m[0]);
  const numero = ano && NUMERO_ANTES_DO_ANO.exec(antes.slice(-60));
  if (!ano || !numero) return null;
  const comeco = m.index - numero[0].length;
  const comRotulo = ROTULO_DO_TELEFONE_NO_FIM.test(texto.slice(Math.max(0, comeco - 80), comeco));
  if (!telefoneQueTerminaNoAno(numero[1]!, forcaDoSeparador(numero[2]!), ano[1]!, comRotulo)) return null;
  const inicio = m.index + ano[0].length;
  const depois = new RegExp(PROTEGIDOS.source, 'uy');
  depois.lastIndex = inicio;
  return depois.test(texto) ? inicio : null;
}

/**
 * Os últimos grupos do número fecham, com o ano, um telefone de metades separadas (94053-1999, 47 9 4053-2026, (71)
 * 5824-1918) de mais de 8 dígitos, com o DDD marcado ou depois do rótulo do telefone (este, também o fixo: 4829-1983).
 */
function telefoneQueTerminaNoAno(numero: string, forcaAteOAno: number, ano: string, comRotulo: boolean): boolean {
  const grupos = gruposDoNumero(numero);
  const digitos = grupos.map((x) => x.digitos);
  if (![4, 5].includes(digitos[digitos.length - 1]!.length)) return false;
  const forcas = [...grupos.slice(1).map((x, k) => forcaDoSeparador(numero.slice(grupos[k]!.fim, x.inicio + (numero[x.inicio] === '(' ? 1 : 0)))), forcaAteOAno];
  for (let de = grupos.length - 1; de >= Math.max(0, grupos.length - 4); de--) {
    const fora = de > 0 ? forcas[de - 1]! : 0;
    const marcado = grupos.slice(de).some((x) => numero[x.inicio] === '(') || (de === 0 && numero.startsWith('+'));
    const telefone = [...digitos.slice(de), ano];
    if (fora <= Math.min(...forcas.slice(de)) && (comRotulo || marcado || telefone.join('').length > 8) && ehTelefone(telefone, marcado)) return true;
  }
  return false;
}

/**
 * O texto termina num CPF (11 dígitos) ou num CNS (15) válido, em grupos ligados por até três caracteres que não sejam
 * letra, como os que a rede de segurança junta (`CADEIA_DE_GRUPOS`). O código do país ("+55") não entra no documento.
 */
function terminaEmDocumentoValido(texto: string): boolean {
  let digitos = '';
  let fim = texto.length;
  for (;;) {
    let comeco = fim;
    while (comeco > 0 && /\d/.test(texto[comeco - 1]!)) comeco--;
    if (comeco === fim || /\+ ?$/.test(texto.slice(Math.max(0, comeco - 2), comeco))) return false;
    digitos = texto.slice(comeco, fim) + digitos;
    if (digitos.length > 15) return false;
    if ((digitos.length === 11 && isValidCpf(digitos)) || (digitos.length === 15 && isValidCns(digitos))) return true;
    let antes = comeco;
    while (antes > 0 && comeco - antes < 3 && /[^\p{L}\p{M}\p{N}\[\]@]/u.test(texto[antes - 1]!)) antes--;
    if (antes === comeco || antes === 0 || !/\d/.test(texto[antes - 1]!)) return false;
    fim = antes;
  }
}

/**
 * Um número escrito no pedido (já normalizado): grupos de dígitos separados por espaços (também a quebra de linha), por
 * um ponto ou por um hífen ou uma barra, estes com ou sem espaços em volta (o ponto, com um espaço de cada lado ou sem
 * nenhum), com o DDD entre parênteses e o "+" do código do país ("+55 (63) 9 8765-4321", "529 982 247 25", "529.982.247 -
 * 25", "384 . 127 . 905 - 98", "164-8598-7320-0008"). A vírgula, o ponto seguido de espaço (o fim da frase) e as
 * palavras ("a", "e") começam outro número.
 */
const GRUPO = String.raw`(?:\(\d{2,3}\)|\d+)`;
const SEPARADOR = String.raw`(?:\.|[ \n]*[\-\/][ \n]*|[ \n]+\.[ \n]+|[ \n]+)`;
const CORRIDA = String.raw`(?:\+ ?)?${GRUPO}(?:(?:${SEPARADOR}|(?<=\))|(?=\())${GRUPO})*`;
/** O número no fim do texto, com o separador que o liga ao que vem depois (o ano da data, em `restoDaDataDepoisDoTelefone`). */
const NUMERO_ANTES_DO_ANO = new RegExp(String.raw`(${CORRIDA})(${SEPARADOR})$`, 'u');
/**
 * Depois do rótulo do documento, os grupos ligados por qualquer coisa que não seja letra, até quatro caracteres
 * ("529,982,247 - 25", "164 / 8598 / 7320 / 0008"): o documento escrito de qualquer jeito.
 */
const CORRIDA_DO_DOCUMENTO = String.raw`${GRUPO}(?:[^\p{L}\p{M}\p{N}\[\]@]{1,4}${GRUPO})*`;
/**
 * Depois do rótulo do telefone, também os grupos ligados por até quatro caracteres que não sejam letra ("63 98765_4321",
 * "63 * 98765 * 4321"), menos a vírgula, o ponto e vírgula, os dois-pontos, o sinal de porcentagem e o fim da frase (o
 * ponto, a exclamação ou a interrogação seguidos de espaço), que separam listas, horários e quantidades ("whatsapp: 100,
 * 200, 300", "contato de 08:00 - 12:00").
 */
const SEPARADOR_DO_TELEFONE = String.raw`(?:(?![.!?]\s)[^\p{L}\p{M}\p{N}\[\]@,;:%]){1,4}`;
const CORRIDA_DO_TELEFONE = String.raw`(?:\+ ?)?${GRUPO}(?:(?:${SEPARADOR_DO_TELEFONE}|(?<=\))|(?=\())${GRUPO})*`;
/** Depois do rótulo do telefone, os outros itens da lista também são telefone ("telefones 3212-3456, 3212-3457 e 32123458"). */
const LISTA_DO_TELEFONE = /(,? e |, | ou )/;
/** Palavras que dizem que o número logo depois é um documento (CPF ou CNS)... */
const ROTULO_DO_DOCUMENTO = String.raw`cpf|c\.p\.f\.?|cns|c\.n\.s\.?|cart[aã]o|carteirinha`;
/** ... um telefone... */
const ROTULO_DO_TELEFONE = String.raw`telefones?|tel|fones?|celular(?:es)?|cel|whatsapp|whats|wpp|zap|contatos?|fixos?|recados?`;
/** ... ou um código (do sistema, do estabelecimento, da ocupação, da agenda, da sala), que nunca é telefone. */
const ROTULO_DO_CODIGO = String.raw`c[oó]digo|c[oó]d|protocolo|prontu[aá]rio|cnes|cbo|agendas?|salas?`;
/**
 * O que pode vir entre o rótulo e o número: pontuação, "nº", "número" e qualificadores ("telefone fixo de recado 63
 * 3212-3456", "CPF do paciente", "código no sistema anterior").
 */
const meioDoRotulo = (qualificadores: string) => String.raw`(?:\s*(?:n[ºo°]\.?|n\.|n[uú]mero|num\.?|[:=#.,\-]|[ée]|do|da|de|dos|das|para|${qualificadores})(?![\p{L}]))*\s*`;
const QUALIFICADORES = String.raw`reserva|principal|alternativo|pessoal|sus|nacional|sa[uú]de|externo|legado|anterior|antigo|sistema`;
/** Depois do rótulo do documento e do telefone, também os que dizem de quem é o número e de que telefone ("CPF do paciente", "telefone fixo"). */
const MEIO_DO_ROTULO = meioDoRotulo(String.raw`fixo|residencial|comercial|recado|${QUALIFICADORES}|paciente|pessoa|usu[aá]ri[oa]|cidad[aã]o`);
/**
 * Depois do rótulo do código, não: o rótulo alcança só o código dele, e o qualificador do paciente ou do telefone
 * encerra o alcance ("agenda do paciente 98765-4321", "agenda, paciente: 98765-4321", "agenda do fixo 3212-3456"): o
 * número que vem depois se lê como qualquer outro, com o rótulo dele ou sem nenhum.
 */
const MEIO_DO_CODIGO = meioDoRotulo(QUALIFICADORES);
/** O texto termina no rótulo do telefone (com o que pode vir entre ele e o número): o número que vem depois é dele. */
const ROTULO_DO_TELEFONE_NO_FIM = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${ROTULO_DO_TELEFONE})(?![\p{L}])${MEIO_DO_ROTULO}$`, 'iu');
/** O número com o rótulo do documento, do telefone ou do código ou sozinho (os grupos com nome dizem qual). */
const NUMERO_NO_PEDIDO = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}_])(?<documento>${ROTULO_DO_DOCUMENTO})(?![\p{L}])(?<meioDoDocumento>${MEIO_DO_ROTULO})(?<corridaDoDocumento>${CORRIDA_DO_DOCUMENTO})`,
    String.raw`(?<![\p{L}\p{N}_])(?<telefone>${ROTULO_DO_TELEFONE})(?![\p{L}])(?<meioDoTelefone>${MEIO_DO_ROTULO})(?<corridaDoTelefone>${CORRIDA_DO_TELEFONE}(?:${LISTA_DO_TELEFONE.source}${CORRIDA_DO_TELEFONE})*)`,
    String.raw`(?<![\p{L}\p{N}_])(?<codigo>${ROTULO_DO_CODIGO})(?![\p{L}])(?<meioDoCodigo>${MEIO_DO_CODIGO})(?<corridaDoCodigo>${CORRIDA})`,
    // Sozinho, o número não começa no meio de outro nem no número de um marcador ("[EMAIL_1]", "(CPF_1)").
    String.raw`(?<!\d)(?!(?<=_)\d{1,3}[\])])(?<sozinho>${CORRIDA})`,
  ].join('|'),
  'giu',
);
type GruposDoNumeroNoPedido = Partial<
  Record<'documento' | 'meioDoDocumento' | 'corridaDoDocumento' | 'telefone' | 'meioDoTelefone' | 'corridaDoTelefone' | 'codigo' | 'meioDoCodigo' | 'corridaDoCodigo' | 'sozinho', string>
>;

type RotuloDoNumero = 'telefone' | 'codigo';
const tipoDoDocumento = (rotulo: string): 'cpf' | 'cns' => (rotulo.replace(/\./g, '').toLowerCase() === 'cpf' ? 'cpf' : 'cns');

/**
 * Um número do pedido: os grupos de dígitos, a força do separador entre cada dois (3 colado: ponto, hífen, barra ou
 * parêntese; 2 um espaço; 1 o espaço com sinal, " - " ou " / ", e a quebra de linha) e os grupos marcados como DDD ou
 * código do país (entre parênteses, "(11)", ou logo depois do "+", "+55").
 */
interface NumeroLido {
  grupos: readonly string[];
  forcas: readonly number[];
  marcados: readonly boolean[];
}
const forcaDoSeparador = (s: string) => (!/\s/.test(s) ? 3 : s === ' ' ? 2 : 1);

/** Os DDDs do país (Anatel): o telefone começa por um deles. */
const DDDS = new Set(
  '11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99'.split(' '),
);
const formato = (g: readonly string[]) => g.map((x) => x.length).join(',');
const ehAno = (g: string | undefined) => !!g && g.length === 4 && Number(g) >= 1900 && Number(g) <= 2099;

/**
 * O número local, sem o DDD: o celular (9 dígitos começando por 9: 98765-4321, 9 8765-4321, 98765 4321, 987654321) ou o
 * fixo (8 começando por 2 a 5: 3212-3456; colado, só depois do DDD). Dois anos ("2025-2026") não são telefone, a não
 * ser depois do DDD marcado (entre parênteses ou depois do +55: "(11) 2012-2034").
 */
function telefoneLocal(g: readonly string[], comDdd: boolean, dddMarcado = false): boolean {
  const d = g.join('');
  const f = formato(g);
  if (d.length === 9 && d[0] === '9') return ['9', '5,4', '1,4,4', '1,8'].includes(f);
  if (d.length === 8 && /^[2-5]/.test(d)) return f === '4,4' ? dddMarcado || !(ehAno(g[0]) && ehAno(g[1])) : comDdd && f === '8';
  return false;
}

/** O telefone com o DDD: separado ("63 98765-4321", "(63) 3212-3456") ou junto ("63987654321", "6332123456", "639 8765-4321"). */
function telefoneComDdd(g: readonly string[], dddMarcado = false): boolean {
  const [p, ...resto] = g;
  if (!p) return false;
  if (p.length === 2) return DDDS.has(p) && resto.length > 0 && telefoneLocal(resto, true, dddMarcado);
  return DDDS.has(p.slice(0, 2)) && telefoneLocal([p.slice(2), ...resto], true);
}

/** O telefone, também com o código do país ("+55 63 3212-3456", "5563987654321") ou o 0 da discagem ("063987654321"). */
function ehTelefone(g: readonly string[], dddMarcado = false): boolean {
  if (telefoneLocal(g, false) || telefoneComDdd(g, dddMarcado)) return true;
  const [p, ...resto] = g;
  if (!p) return false;
  if (p === '55' || p === '0') return telefoneComDdd(resto, dddMarcado);
  if (p.length > 2 && p.startsWith('55') && telefoneComDdd([p.slice(2), ...resto], dddMarcado)) return true;
  return p.length > 1 && p.startsWith('0') && telefoneComDdd([p.slice(1), ...resto], dddMarcado);
}

/** O telefone sem o código do país e sem o 0 da discagem: "+55 63 98765-4321", "(63) 98765-4321" e "063987654321" ganham o mesmo marcador. */
function valorDoTelefone(d: string): string {
  if (d.length >= 12 && d.startsWith('55')) return d.slice(2);
  return d.length >= 11 && d.startsWith('0') ? d.slice(1) : d;
}

/** Os jeitos de escrever o CPF e o CNS (tamanhos dos grupos de dígitos). */
const FORMATOS_CPF = ['11', '3,3,3,2', '3,3,5', '9,2'];
const FORMATOS_CNS = ['15', '3,4,4,4', '4,4,4,3', '5,5,5'];

/** O celular com o DDD, colado: 11 dígitos, o DDD, o 9 e mais 8 ("97993521939"). */
const celularComDdd = (d: string) => /^\d{2}9\d{8}$/.test(d) && DDDS.has(d.slice(0, 2));

/**
 * O que é o trecho (grupos seguidos de um número escrito): CNS, CPF, telefone ou nada. Os 11 dígitos colados que formam
 * um telefone (o celular com o DDD, o fixo com o 0 da discagem) são telefone quando o dígito do CPF não confere; com o
 * dígito certo, são CPF, menos o celular com o DDD depois do rótulo do telefone ("telefone 97993521939": o rótulo
 * desempata). O fixo com o 0 da discagem que fecha um CPF válido continua CPF, com o rótulo ou sem ele.
 */
function classificarTrecho(g: readonly string[], comTelefone: boolean, dddMarcado: boolean, rotuloDoTelefone = false): TipoMascaraIa | null {
  const f = formato(g);
  if (FORMATOS_CNS.includes(f)) return 'cns';
  if (FORMATOS_CPF.includes(f)) {
    if (f === '11' && comTelefone && ((rotuloDoTelefone && celularComDdd(g[0]!)) || (!isValidCpf(g[0]!) && ehTelefone(g)))) return 'telefone';
    return 'cpf';
  }
  return comTelefone && ehTelefone(g, dddMarcado) ? 'telefone' : null;
}

/**
 * Os grupos de antes do ano são só o DDD, num grupo dele (com o +55 ou o 0 da discagem antes, ou o 0 colado: "021"): o
 * ano logo depois pode ser a primeira metade do número ("(21) 2063-2918", "91 2051-4562"). "5534-2015" não é o DDD 34 e
 * um ano.
 */
function soDdd(g: readonly string[]): boolean {
  const ddd = g[g.length - 1]!;
  const local = ddd.length === 3 && ddd[0] === '0' ? ddd.slice(1) : ddd;
  return local.length === 2 && DDDS.has(local) && /^(?:55|0)?$/.test(g.slice(0, -1).join(''));
}

/** Um pedaço do número que vira marcador: os grupos [de, ate). */
interface TrechoMascarado {
  de: number;
  ate: number;
  tipo: TipoMascaraIa;
}

/**
 * A reserva: 11 ou 15 dígitos em até 5 grupos (de 2 dígitos ou mais) são CPF ou CNS, mesmo sem formato conhecido (na
 * dúvida, mascara; também com o DDD entre parênteses ou o "+" do país: "(63) 987-654-321" não sai como veio). O grupo que
 * é um ano (1900 a 2099) não entra: o código com o ano ("CNES 2345678 - 2026", "agenda 101 2025-2026",
 * "ENC-2026-1234567") não é documento (com `comAnos`, entra).
 */
function reservaDoDocumento(g: readonly string[], comAnos = false): TrechoMascarado | null {
  const total = g.join('').length;
  if (g.length > 5 || g.some((x) => x.length < 2 || (!comAnos && ehAno(x))) || (total !== 11 && total !== 15)) return null;
  return { de: 0, ate: g.length, tipo: total === 15 ? 'cns' : 'cpf' };
}

/**
 * A divisão dos grupos de um número em trechos: quantos dígitos mascara em trechos coerentes, quantos ao todo, quantos
 * anos entram nos telefones, quantos dígitos mascara em trechos de grupos ligados mais forte entre si que aos vizinhos e
 * os trechos (nesta ordem, os critérios de `trechosPorFormato`).
 */
interface Divisao {
  coerentes: number;
  digitos: number;
  anos: number;
  naturais: number;
  trechos: TrechoMascarado[];
}

/**
 * Os trechos que viram marcador, pelos formatos. Ganha a divisão dos grupos que mascara mais dígitos em trechos
 * coerentes com os separadores (o trecho que junta grupos por um hífen ou uma barra com espaços, " - " ou " / ", ou
 * pela quebra de linha não se liga mais forte aos vizinhos: em "3212-3456 - 2026", o fixo é "3212-3456", não "3456 -
 * 2026"; em "801 2413 2911 4660 - 2026", é o CNS, não dois fixos), depois a que mascara mais dígitos, a que põe menos
 * anos nos telefones ("969 1234 5678 3268-2026": o CNS e o ano, não um celular com o DDD e um fixo com o ano), a que
 * mascara mais dígitos em trechos de grupos ligados mais forte entre si que aos vizinhos ("3212 3456-3457": o fixo é
 * "3456-3457"), a de menos trechos e a que começa antes. O ano que entra num telefone não conta como dígito mascarado
 * ("801 2413 2911 4660 2026": o CNS e o ano, não dois fixos; "2026-3408-2845": o ano e o fixo). Assim "529 982 247 25
 * 2026" mascara o CPF e deixa o ano, e dois telefones separados por espaço saem dois marcadores. Depois do rótulo do
 * código, o primeiro grupo (o código) não começa telefone, a não ser marcado como DDD ("agenda (63) 98765-4321").
 */
function trechosPorFormato(n: NumeroLido, rotulo: RotuloDoNumero | null): TrechoMascarado[] {
  const g = n.grupos;
  const ligacao = (de: number, ate: number) => ({
    dentro: Math.min(...n.forcas.slice(de, ate - 1)),
    fora: Math.max(de > 0 ? n.forcas[de - 1]! : 0, ate < g.length ? n.forcas[ate - 1]! : 0),
  });
  const ganha = (a: Divisao, b: Divisao) => {
    for (const k of ['coerentes', 'digitos'] as const) if (a[k] !== b[k]) return a[k] > b[k];
    if (a.anos !== b.anos) return a.anos < b.anos;
    if (a.naturais !== b.naturais) return a.naturais > b.naturais;
    if (a.trechos.length !== b.trechos.length) return a.trechos.length < b.trechos.length;
    return (a.trechos[0]?.de ?? g.length) < (b.trechos[0]?.de ?? g.length);
  };
  const melhor: Divisao[] = [];
  melhor[g.length] = { coerentes: 0, digitos: 0, anos: 0, naturais: 0, trechos: [] };
  for (let i = g.length - 1; i >= 0; i--) {
    let m = melhor[i + 1]!;
    for (let k = 1; k <= Math.min(6, g.length - i); k++) {
      const pedaco = g.slice(i, i + k);
      const marcado = n.marcados.slice(i, i + k).some(Boolean);
      // Depois do rótulo do código, o primeiro grupo (o código) só começa o telefone marcado como DDD ("agenda (63) 98765-4321").
      const comTelefone = rotulo !== 'codigo' || i > 0 || n.marcados[0]!;
      const tipo = classificarTrecho(pedaco, comTelefone, marcado, rotulo === 'telefone');
      if (!tipo) continue;
      const seguinte = melhor[i + k]!;
      // O ano dentro do telefone não conta como dígito mascarado: a leitura que põe o ano no telefone vale menos. O ano
      // logo depois do DDD, marcado ou separado dele por espaço, é a primeira metade do número ("(21) 2063-2918", "91
      // 2051-4562") e conta; colado por barra ou hífen, não ("11/2024-3832-6803": o mês, o ano e o fixo).
      const depoisDoDdd = (j: number) => j > 0 && soDdd(pedaco.slice(0, j)) && (n.marcados[i + j - 1]! || n.forcas[i + j - 1]! < 3);
      const anos = tipo === 'telefone' ? pedaco.filter((x, j) => ehAno(x) && !depoisDoDdd(j)).length : 0;
      const digitos = pedaco.join('').length - 4 * anos;
      const { dentro, fora } = ligacao(i, i + k);
      const candidata: Divisao = {
        coerentes: seguinte.coerentes + (dentro > 1 || fora <= dentro ? digitos : 0),
        digitos: seguinte.digitos + digitos,
        anos: seguinte.anos + anos,
        naturais: seguinte.naturais + (fora < dentro ? digitos : 0),
        trechos: [{ de: i, ate: i + k, tipo }, ...seguinte.trechos],
      };
      if (ganha(candidata, m)) m = candidata;
    }
    melhor[i] = m;
  }
  return melhor[0]!.trechos;
}

/**
 * Os trechos de um número do pedido, com o rótulo que vem antes dele (o do documento, "CPF" ou "cartão", tem a leitura
 * própria, em `mascararDocumento`): depois de "telefone", "celular", "fixo"... (com os grupos ligados também por outros
 * sinais, `CORRIDA_DO_TELEFONE`), o número de 8 a 13 dígitos que nenhum formato reconheceu também é telefone, menos os
 * anos ("sem telefone de 2025-2026", "2024 2025 2026"), o horário sem os dois-pontos ("contato de 0700-1300") e a faixa
 * de quantidades redondas ("contatos 12000 - 15000"); depois de "código", "protocolo", "prontuário", "CNES", "CBO",
 * "agenda" ou "sala", o código não é telefone (o telefone escrito depois dele, sim: "CNES 2345678 (63) 3212-3456", e o
 * que começa pelo DDD marcado: "agenda (63) 98765-4321"), e o número colado só vira marcador quando é um CPF ou um CNS
 * válido (o código de 11 dígitos não se perde como [CPF_1]; a reserva também não vale depois dele: "CNES
 * 2345678-01/03"). Sem nenhum formato conhecido, vale a reserva; sem rótulo, ela também ganha da divisão que só achou
 * telefone e mascara menos dígitos ("5299 8224 725" é um CPF, não um telefone e um resto; "2015 3344 725" também), menos
 * do telefone com o DDD marcado, que fica com o vizinho de fora ("+55 91 99160-4791 08").
 */
function trechosDoNumero(n: NumeroLido, rotulo: RotuloDoNumero | null): TrechoMascarado[] {
  const g = n.grupos;
  const d = g.join('');
  if (rotulo === 'codigo') {
    const achados = g.length > 1 ? trechosPorFormato(n, 'codigo') : [];
    if (achados.length > 0) return achados;
    if (d.length === 11 && isValidCpf(d)) return [{ de: 0, ate: g.length, tipo: 'cpf' }];
    if (d.length === 15 && isValidCns(d)) return [{ de: 0, ate: g.length, tipo: 'cns' }];
    return [];
  }
  const reserva = reservaDoDocumento(g);
  const formatos = trechosPorFormato(n, rotulo);
  const achados = formatos.length > 0 ? formatos : reserva ? [reserva] : [];
  const total = d.length;
  if (rotulo === 'telefone') {
    const anos = g.length > 1 && g.every((x) => ehAno(x));
    const horario = g.length === 2 && g.every((x) => /^(?:[01]\d|2[0-3])[0-5]\d$/.test(x));
    // A faixa de quantidades redondas ("contatos 12000 - 15000", "recados 1000 2000") também não.
    const faixa = g.length === 2 && g[0]!.length === g[1]!.length && g.every((x) => x.length >= 4 && x.endsWith('00'));
    if (achados.some((t) => t.de === 0) || total < 8 || total > 13 || anos || horario || faixa) return achados;
    return [{ de: 0, ate: g.length, tipo: 'telefone' }];
  }
  const mascarados = achados.reduce((soma, t) => soma + g.slice(t.de, t.ate).join('').length, 0);
  if (achados.length === 0 || mascarados >= total || !achados.every((t) => t.tipo === 'telefone')) return achados;
  // O telefone com o DDD marcado (entre parênteses ou depois do "+") não é documento: o resto é o vizinho.
  if (achados.some((t) => n.marcados.slice(t.de, t.ate).some(Boolean))) return achados;
  // A reserva do CPF aceita aqui o grupo de ano quando o telefone achado começa no primeiro grupo e só sobra o fim
  // ("2015 3344 725": o telefone e um resto não fecham; em "901.2068-6704", o que sobra é o começo, o vizinho).
  const sobraOFim = achados[0]!.de === 0 && achados.every((t, k) => k === 0 || t.de === achados[k - 1]!.ate);
  const doDocumento = reserva ?? (total === 11 && sobraOFim ? reservaDoDocumento(g, true) : null);
  return doDocumento ? [doDocumento] : achados;
}

/** A função que troca um valor pelo marcador dele (o mesmo valor, o mesmo marcador). */
type Marcar = (tipo: TipoMascaraIa, valor: string) => string;

/** Os grupos de dígitos de um número, com onde começam e terminam (o parêntese do DDD vai junto). */
const gruposDoNumero = (numero: string) => [...numero.matchAll(/\(?(\d+)\)?/g)].map((m) => ({ digitos: m[1]!, inicio: m.index, fim: m.index + m[0].length }));

/** O número com os trechos trocados pelos marcadores (o que não é dado pessoal fica como veio). */
function mascararCorrida(corrida: string, rotulo: RotuloDoNumero | null, marcar: Marcar): string {
  const grupos = gruposDoNumero(corrida);
  const trechos = trechosDoNumero(
    {
      grupos: grupos.map((x) => x.digitos),
      // O parêntese que abre o grupo seguinte faz parte do separador: " (100" liga fraco, como " - ".
      forcas: grupos.slice(1).map((x, k) => forcaDoSeparador(corrida.slice(grupos[k]!.fim, x.inicio + (corrida[x.inicio] === '(' ? 1 : 0)))),
      marcados: grupos.map((x, k) => corrida[x.inicio] === '(' || (k === 0 && corrida.startsWith('+'))),
    },
    rotulo,
  );
  let saida = '';
  let pos = 0;
  for (const t of trechos) {
    // O "+" do código do país vai junto do primeiro trecho.
    const inicio = t.de === 0 ? 0 : grupos[t.de]!.inicio;
    const digitos = grupos
      .slice(t.de, t.ate)
      .map((x) => x.digitos)
      .join('');
    saida += corrida.slice(pos, inicio) + marcar(t.tipo, t.tipo === 'telefone' ? valorDoTelefone(digitos) : digitos);
    pos = grupos[t.ate - 1]!.fim;
  }
  return saida + corrida.slice(pos);
}

/**
 * O número depois do rótulo do documento: depois de "CPF", os 11 primeiros dígitos, escritos de qualquer jeito, são o
 * CPF; depois de "CNS", "cartão" ou "carteirinha", os 15 primeiros, o CNS (o grupo que passa do total vai junto), e o
 * resto se lê como um número qualquer. Com menos dígitos, o número se lê como qualquer outro (o telefone depois de "CPF"
 * continua telefone), e o que nenhum formato reconheceu ainda é o documento a partir de 9 dígitos no CPF (o CPF sem os
 * dígitos verificadores) e de 11 no CNS. Os anos ("sem CPF 2024 2025 2026") não são documento.
 */
function mascararDocumento(corrida: string, tipo: 'cpf' | 'cns', marcar: Marcar): string {
  const grupos = gruposDoNumero(corrida);
  if (grupos.length > 1 && grupos.every((x) => ehAno(x.digitos))) return mascararNumeros(corrida, marcar);
  const [minimo, total] = tipo === 'cpf' ? [9, 11] : [11, 15];
  let soma = 0;
  for (let k = 0; k < grupos.length; k++) {
    soma += grupos[k]!.digitos.length;
    if (soma < total) continue;
    const digitos = grupos
      .slice(0, k + 1)
      .map((x) => x.digitos)
      .join('');
    return marcar(tipo, digitos) + mascararNumeros(corrida.slice(grupos[k]!.fim), marcar);
  }
  const comum = mascararNumeros(corrida, marcar);
  return comum === corrida && soma >= minimo ? marcar(tipo, grupos.map((x) => x.digitos).join('')) : comum;
}

/**
 * Troca os números do texto (o e-mail já trocado, as datas fora) pelos marcadores: o do documento, o do telefone, o do
 * código e o sozinho.
 */
function mascararNumeros(texto: string, marcar: Marcar): string {
  return texto.replace(NUMERO_NO_PEDIDO, (...args: unknown[]) => {
    const g = args[args.length - 1] as GruposDoNumeroNoPedido;
    if (g.documento !== undefined) return `${g.documento}${g.meioDoDocumento ?? ''}${mascararDocumento(g.corridaDoDocumento!, tipoDoDocumento(g.documento), marcar)}`;
    if (g.telefone !== undefined) {
      const lista = g.corridaDoTelefone!.split(LISTA_DO_TELEFONE).map((parte, i) => (i % 2 ? parte : mascararCorrida(parte, 'telefone', marcar)));
      return `${g.telefone}${g.meioDoTelefone ?? ''}${lista.join('')}`;
    }
    if (g.codigo !== undefined) return `${g.codigo}${g.meioDoCodigo ?? ''}${mascararCorrida(g.corridaDoCodigo!, 'codigo', marcar)}`;
    return mascararCorrida(g.sozinho!, null, marcar);
  });
}

/**
 * Os grupos de dígitos seguidos (dois ou mais), ligados por até três caracteres que não são letra: a rede de segurança
 * do fim da máscara procura neles o CPF e o CNS válidos.
 */
const CADEIA_DE_GRUPOS = /(?<![\p{L}\p{M}\d])(?!(?<=_)\d{1,3}[\])])\d+(?:[^\p{L}\p{M}\p{N}\[\]@]{1,3}\d+)+(?![\p{L}\p{M}\d])/gu;

/** O CNS (15 dígitos) ou o CPF (11) válido que os primeiros grupos formam, com quantos grupos usa, ou null. */
function documentoValidoNoComeco(g: readonly string[]): { tipo: 'cpf' | 'cns'; digitos: string; grupos: number } | null {
  let digitos = '';
  let cpf: { tipo: 'cpf'; digitos: string; grupos: number } | null = null;
  for (let k = 0; k < g.length && digitos.length < 15; k++) {
    digitos += g[k];
    if (digitos.length === 15 && isValidCns(digitos)) return { tipo: 'cns', digitos, grupos: k + 1 };
    if (digitos.length === 11 && isValidCpf(digitos)) cpf = { tipo: 'cpf', digitos, grupos: k + 1 };
  }
  return cpf;
}

/**
 * Rede de segurança, no texto já mascarado: o CPF e o CNS válidos (os dígitos verificadores conferem) escritos com um
 * separador que a leitura dos números não junta ("529,982,247,25", "164;8598;7320;0008", "529|982|247|25") viram
 * marcador. Com o dígito errado, não: a lista de números ("101, 102, 103, 104") continua como veio.
 */
function mascararDocumentosValidos(texto: string, marcar: Marcar): string {
  return texto.replace(CADEIA_DE_GRUPOS, (cadeia) => {
    const grupos = [...cadeia.matchAll(/\d+/g)].map((m) => ({ digitos: m[0], inicio: m.index, fim: m.index + m[0].length }));
    let saida = '';
    let pos = 0;
    for (let i = 0; i < grupos.length; ) {
      const achado = documentoValidoNoComeco(grupos.slice(i).map((x) => x.digitos));
      if (!achado) {
        i++;
        continue;
      }
      saida += cadeia.slice(pos, grupos[i]!.inicio) + marcar(achado.tipo, achado.digitos);
      pos = grupos[i + achado.grupos - 1]!.fim;
      i += achado.grupos;
    }
    return saida + cadeia.slice(pos);
  });
}

/**
 * Troca CPF, CNS, telefone e e-mail por marcadores ([CPF_1], [CNS_1], [TELEFONE_1], [EMAIL_1]) antes de o pedido sair do
 * servidor; o mesmo valor ganha sempre o mesmo marcador. O texto sai normalizado (`normalizarPedido`: o hífen
 * tipográfico, o travessão, o ponto do meio, o arroba pequeno, o espaço fino e o caractere invisível de um texto colado
 * se leem como o hífen, o ponto, o "@" e o espaço). A data e o intervalo de datas (01/03/2026 - 31/03/2026, 2026-03-01,
 * 03/2026, 03/26), a hora (08:00) e o código da CID (J45.9) ficam fora de toda leitura de número: nunca são documento
 * nem telefone, nem logo depois de "CPF" ou de "celular", e o número ao lado da data termina antes dela ("CNES 2345678 -
 * 01/03/2026", "celular 987654321 - 01/12/2026"). Cada número do pedido (os grupos de dígitos separados por espaços,
 * ponto, hífen, barra ou parênteses) é classificado pelo formato: CPF (529.982.247-25, 529 982 247 25, 529.982.247 - 25,
 * 52998224725), CNS (164 8598 7320 0008, 1648 5987 3200 008, 16485 98732 00008), celular e fixo com ou sem DDD, +55 ou o
 * 0 da discagem (63 9 8765-4321, 63 3212-3456, 6332123456, 9 8765-4321, 98765 4321, 3212-3456), com os trechos que
 * respeitam os separadores ("3212-3456 - 2026": o fixo e o ano), e pelo rótulo que vem antes ("CPF", "cartão do SUS",
 * "telefone fixo", "código", "CNES", "agenda"...). Por fim, o CPF e o CNS válidos com outro separador que não seja
 * letra ("529,982,247,25") também viram marcador. Não mexe em data, hora, quantidade, idade, código de agenda (4 ou 5
 * dígitos), CBO (6), CNES (7), CEP, CID, CNPJ, código SIGTAP (10) nem intervalo de anos ("2025-2026"). Um texto que já
 * pareça marcador vira parênteses, para não se confundir com os de verdade. Função pura: a tela também usa, para mostrar
 * o que vai sair mascarado.
 */
export function mascararPedido(entrada: string): PedidoMascarado {
  const substituicoes: SubstituicaoIa[] = [];
  const porValor = new Map<string, string>();
  const marcar: Marcar = (tipo, valor) => {
    const chave = `${tipo}:${valor}`;
    const existente = porValor.get(chave);
    if (existente) return existente;
    const marcador = `[${PREFIXO_MARCADOR[tipo]}_${substituicoes.filter((s) => s.tipo === tipo).length + 1}]`;
    porValor.set(chave, marcador);
    substituicoes.push({ marcador, tipo, valor });
    return marcador;
  };
  let texto = normalizarPedido(entrada).replace(new RegExp(fonteMarcador, 'gi'), '($1_$2)');
  texto = texto.replace(EMAIL, (m) => {
    // O rótulo colado ("e-mail=ana@exemplo.com", "contato/ana@exemplo.com") e a aspa antes do e-mail ("'ana@exemplo.com'")
    // ficam no texto.
    const antes = /^(?:(?:e-?mails?|contatos?)[=\/](?!@))?['`]*/i.exec(m)![0];
    return antes + marcar('email', m.slice(antes.length));
  });
  // As datas ficam como vieram; o resto passa pela leitura dos números e, no fim, pela rede de segurança.
  texto = foraDasDatas(texto, (trecho) => mascararDocumentosValidos(mascararNumeros(trecho, marcar), marcar));
  // Os marcadores saem numerados pela ordem em que aparecem no texto (cada tipo conta a partir de 1), não pela ordem das
  // trocas acima: o primeiro telefone do pedido é sempre o [TELEFONE_1].
  const porMarcador = new Map(substituicoes.map((s) => [s.marcador, s]));
  const renumerado = new Map<string, string>();
  const contagem: MascarasIa = { cpf: 0, cns: 0, telefone: 0, email: 0 };
  texto = texto.replace(novoMarcador(), (m) => {
    const s = porMarcador.get(m);
    if (!s) return m;
    let novo = renumerado.get(m);
    if (!novo) {
      novo = `[${PREFIXO_MARCADOR[s.tipo]}_${++contagem[s.tipo]}]`;
      renumerado.set(m, novo);
    }
    return novo;
  });
  const ordem = [...renumerado.keys()];
  const finais = ordem.map((m) => ({ ...porMarcador.get(m)!, marcador: renumerado.get(m)! }));
  return { texto, substituicoes: finais, mascaras: contagem };
}

/** Os marcadores que aparecem no texto, na ordem e sem repetir. */
export function marcadoresDoTexto(texto: string): string[] {
  return [...new Set([...texto.matchAll(novoMarcador())].map((m) => m[0]))];
}

/**
 * Tira os marcadores de um texto que volta para a tela fora dos valores de filtro (título, explicação, pendências,
 * motivo, rótulos): o marcador vira o nome do dado ("[CPF]"), e o valor nunca volta por ali.
 */
export function retirarMarcadores(texto: string): string {
  return texto.replace(novoMarcador(), (_m, prefixo: string) => `[${ROTULO_MASCARA[TIPO_DO_PREFIXO[prefixo]!].toUpperCase()}]`);
}

/** O campo recebe o valor daquele tipo de marcador: o campo com a mesma máscara (o e-mail, um campo de e-mail). */
function campoAceita(campo: Pick<CampoCatalogo, 'chave' | 'mascara' | 'tipo'> | undefined, tipo: TipoMascaraIa): boolean {
  if (!campo) return false;
  if (tipo === 'email') return campo.tipo === 'texto' && campo.chave.includes('email');
  return campo.mascara === tipo;
}

export interface ResultadoRecolocar {
  especificacao: EspecificacaoRelatorio;
  /** Marcador fora do lugar (desconhecido, no campo errado ou no meio de um texto), com o caminho da v1. */
  erros: ErroEspecificacao[];
}

/**
 * Recoloca os valores mascarados, só nos valores de filtro (filtros, filtros do detalhe e condições dos totalizadores):
 * o valor que é só o marcador, num campo da mesma máscara, volta a ser o número (ou o e-mail). O marcador desconhecido,
 * em campo de outro tipo ou no meio de um texto vira erro (VALOR_INVALIDO, com o caminho), que vai ao laço de correção;
 * nos rótulos, sai (`retirarMarcadores`). Os outros lugares (campo, id, data) a validação já recusa.
 */
export function recolocarValores(especificacao: EspecificacaoRelatorio, substituicoes: readonly SubstituicaoIa[], fonte: Pick<FonteCatalogo, 'campos'> | undefined): ResultadoRecolocar {
  const erros: ErroEspecificacao[] = [];
  const porMarcador = new Map(substituicoes.map((s) => [s.marcador, s]));
  const campoDe = (chave: string) => fonte?.campos.find((c) => c.chave === chave);
  const aceitos = (tipo: TipoMascaraIa) => (fonte?.campos ?? []).filter((c) => campoAceita(c, tipo)).map((c) => c.chave);
  const valor = (campo: string, v: ValorFiltro, caminho: string): ValorFiltro => {
    if (typeof v !== 'string') return v;
    const achados = marcadoresDoTexto(v);
    if (achados.length === 0) return v;
    const marcador = achados[0]!;
    const s = porMarcador.get(v.trim());
    if (achados.length > 1 || v.trim() !== marcador) erros.push({ codigo: 'VALOR_INVALIDO', caminho, mensagem: `Use o marcador sozinho no valor (${marcador}).` });
    else if (!s) erros.push({ codigo: 'VALOR_INVALIDO', caminho, mensagem: `O marcador ${marcador} não existe no pedido.` });
    else if (!campoAceita(campoDe(campo), s.tipo)) {
      const campos = aceitos(s.tipo);
      erros.push({
        codigo: 'VALOR_INVALIDO',
        caminho,
        mensagem: campos.length
          ? `${marcador} só pode ser valor de um campo de ${ROTULO_MASCARA[s.tipo]} (${campos.join(', ')}).`
          : `${marcador}: nenhum campo desta fonte recebe ${ROTULO_MASCARA[s.tipo]}; tire esse filtro e explique nas pendências.`,
      });
    } else return s.valor;
    return v;
  };
  const filtros = (lista: readonly FiltroRelatorio[] | null | undefined, base: string) => lista?.map((f, i) => ({ ...f, valores: f.valores?.map((v, j) => valor(f.campo, v, `${base}.${i}.valores.${j}`)) ?? f.valores }));
  const rotulo = (r: string | null | undefined) => (typeof r === 'string' ? retirarMarcadores(r) : r);
  const e = especificacao;
  const saida: EspecificacaoRelatorio = {
    ...e,
    ...(e.colunas ? { colunas: e.colunas.map((c) => ({ ...c, rotulo: rotulo(c.rotulo) })) } : {}),
    ...(e.filtros ? { filtros: filtros(e.filtros, 'filtros') } : {}),
    ...(e.filtrosDoDetalhe ? { filtrosDoDetalhe: filtros(e.filtrosDoDetalhe, 'filtrosDoDetalhe') } : {}),
    ...(e.agrupamentos ? { agrupamentos: e.agrupamentos.map((g) => ({ ...g, rotulo: rotulo(g.rotulo) })) } : {}),
    ...(e.totalizadores ? { totalizadores: e.totalizadores.map((t, i) => ({ ...t, rotulo: rotulo(t.rotulo), ...(t.condicoes ? { condicoes: filtros(t.condicoes, `totalizadores.${i}.condicoes`) } : {}) })) } : {}),
  };
  return { especificacao: saida, erros };
}

// ─── Conversão para a v1 ──────────────────────────────────────────────────────

const VERSAO_V1: typeof VERSAO_ESPECIFICACAO = 1;
const BOOLEANOS: Record<string, boolean> = { true: true, sim: true, verdadeiro: true, false: false, nao: false, falso: false };
const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');

/** O valor de filtro (texto na resposta) no tipo do campo: sim/não vira booleano e o número vira número. */
function valorDoTexto(campo: Pick<CampoCatalogo, 'tipo'> | undefined, texto: string): ValorFiltro {
  const t = texto.trim();
  if (campo?.tipo === 'booleano') return BOOLEANOS[semAcento(t.toLowerCase())] ?? t;
  if (campo?.tipo === 'numero' && /^-?\d+(?:[.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  return t;
}

/**
 * A especificação da resposta do modelo na v1, pronta para `recolocarValores` e `validarEspecificacao`: o texto vazio,
 * a lista vazia do detalhe, o período "nenhum", as casas decimais negativas e o limite 0 viram ausência (null), e os
 * valores de filtro vão para o tipo do campo da fonte (sim/não e número). Não valida nada: a fonte e os campos fora do
 * catálogo do usuário ficam como vieram, e a validação recusa. No período relativo sem unidade a unidade fica de fora,
 * e o esquema recusa o período.
 */
export function converterRespostaIa(e: EspecificacaoIa, fontes: readonly Pick<FonteCatalogo, 'chave' | 'campos'>[]): EspecificacaoRelatorio {
  const chaveFonte = e.fonte.trim();
  const fonte = fontes.find((f) => f.chave === chaveFonte);
  const campoDe = (chave: string) => fonte?.campos.find((c) => c.chave === chave);
  const texto = (t: string) => t.trim() || null;
  const filtro = (f: FiltroIa): FiltroRelatorio => {
    const campo = f.campo.trim();
    return { campo, operador: f.operador, valores: f.valores.map((v) => valorDoTexto(campoDe(campo), v)) };
  };
  const p = e.periodo;
  let periodo: PeriodoRelatorio | null;
  if (p.tipo === 'absoluto') periodo = { tipo: 'absoluto', campo: texto(p.campo), de: p.dataInicial.trim(), ate: p.dataFinal.trim() };
  else if (p.tipo === 'relativo')
    periodo = (p.unidade ? { tipo: 'relativo', campo: texto(p.campo), unidade: p.unidade, de: p.de, ate: p.ate } : { tipo: 'relativo', campo: texto(p.campo), de: p.de, ate: p.ate }) as PeriodoRelatorio;
  else periodo = null;
  return {
    v: VERSAO_V1,
    fonte: chaveFonte,
    modo: e.modo,
    colunas: e.colunas.map((c) => ({ campo: c.campo.trim(), rotulo: texto(c.rotulo) })),
    filtros: e.filtros.map(filtro),
    filtrosDoDetalhe: e.filtrosDoDetalhe.length ? e.filtrosDoDetalhe.map(filtro) : null,
    periodo,
    agrupamentos: e.agrupamentos.map((g) => ({ campo: g.campo.trim(), granularidade: g.granularidade || null, exibir: g.exibir.map((x) => x.trim()), rotulo: texto(g.rotulo), incluirVazios: g.incluirVazios })),
    totalizadores: e.totalizadores.map((t) => ({
      id: t.id.trim(),
      funcao: t.funcao,
      campo: texto(t.campo),
      condicoes: t.condicoes.map(filtro),
      operacao: t.operacao || null,
      operandos: t.operandos.map((o) => o.trim()),
      rotulo: texto(t.rotulo),
      casasDecimais: t.casasDecimais < 0 ? null : t.casasDecimais,
    })),
    subtotais: e.subtotais,
    totalGeral: e.totalGeral,
    ordenacao: e.ordenacao.map((o) => ({ campo: o.campo.trim(), direcao: o.direcao })),
    limite: e.limite > 0 ? e.limite : null,
  };
}

/**
 * O caminho de um erro da validação (da v1: "filtros.0.valores.1") no formato da resposta do modelo
 * ("especificacao.filtros.0.valores.1"), para o laço de correção. Só o período absoluto muda de nome: de e ate da v1
 * são dataInicial e dataFinal na resposta.
 */
export function caminhoNaRespostaIa(caminho: string, especificacao: Pick<EspecificacaoIa, 'periodo'> | null): string {
  let c = caminho;
  if (especificacao?.periodo.tipo === 'absoluto') c = c === 'periodo.de' ? 'periodo.dataInicial' : c === 'periodo.ate' ? 'periodo.dataFinal' : c;
  return c ? `especificacao.${c}` : 'especificacao';
}

// ─── Pedido, resposta da rota, registro e disponibilidade ─────────────────────

/** Pendência devolvida à tela: o campo (chave), o rótulo dele no catálogo (vazio quando não é de um campo) e a mensagem. */
export interface PendenciaRespostaIa {
  campo: string;
  rotulo: string;
  mensagem: string;
}

/**
 * Resposta 200 de POST /relatorios/ia/montar (montado, fora do escopo ou esclarecer). Em `montado`, `especificacao` é a
 * normalizada que passou por `validarEspecificacao` com o catálogo do usuário (a tela preenche o construtor com ela e
 * executa com origem IA e `pedidoIa`); nos outros, null, e `motivo` traz o porquê com uma sugestão (fora do escopo) ou a
 * pergunta (esclarecer). Título, explicação, pendências e motivo voltam sem os valores mascarados.
 */
export interface RespostaMontarIa {
  /** Id do pedido em report_ai_requests (vai em `pedidoIa` ao executar e exportar). */
  pedidoId: string;
  situacao: SituacaoRespostaIa;
  titulo: string;
  explicacao: string;
  pendencias: PendenciaRespostaIa[];
  motivo: string | null;
  especificacao: EspecificacaoNormalizada | null;
  /** Avisos da validação (os mesmos da execução). */
  avisos: string[];
  /** Quantos valores de cada tipo foram mascarados. */
  mascaras: MascarasIa;
  /** O pedido exatamente como foi ao modelo (com os marcadores). */
  pedidoEnviado: string;
  tentativas: number;
  /** Modelo que respondeu ("fake" no modelo simulado). */
  modelo: string;
}

/**
 * Situação do pedido em report_ai_requests e na trilha (relatorio.ia_montar). EM_ANDAMENTO: reservado na entrada (conta
 * no limite) e trocado no fim; LIMITE: recusado pelo limite (429); FALHOU: erro interno inesperado.
 */
export const SITUACOES_PEDIDO_IA = ['EM_ANDAMENTO', 'MONTADO', 'FORA_DO_ESCOPO', 'ESCLARECER', 'NAO_MONTOU', 'RECUSADO', 'INDISPONIVEL', 'DEMOROU', 'LIMITE', 'FALHOU'] as const;
export type SituacaoPedidoIa = (typeof SITUACOES_PEDIDO_IA)[number];

/**
 * Conteúdo (payload) de relatorio.ia_montar na trilha encadeada (entityType "ReportAiRequest", entityId = id do pedido),
 * gravado na mesma transação que fecha a linha de report_ai_requests. Nunca leva o texto do pedido: só o sha256 dele (o
 * texto mascarado fica na tabela). Quem pediu (usuário, papel, unidade), o IP e o 2FA a trilha grava em colunas próprias.
 */
export interface PedidoIaAuditoria {
  pedidoId: string;
  situacao: Exclude<SituacaoPedidoIa, 'EM_ANDAMENTO'>;
  /** sha256 (hex) do pedido mascarado, o texto exato enviado ao modelo. */
  pedidoHash: string;
  /** Caracteres do pedido mascarado. */
  tamanho: number;
  mascaras: MascarasIa;
  tentativas: number;
  modelo: string | null;
  tokensEntrada: number | null;
  tokensSaida: number | null;
  /** Fonte da especificação montada. */
  fonte: FonteRelatorio | null;
  /** sha256 (hex) da especificação normalizada montada (a mesma conta de report_runs). */
  especificacaoHash: string | null;
  /** Código do erro (ERROS_RELATORIO), quando não montou. */
  erro: string | null;
  ms: number;
}

/** Por que o painel "Montar com a IA" não está disponível (GET /relatorios/catalogo, `ia`). */
export type MotivoIaIndisponivel = 'SEM_PERMISSAO' | 'DESLIGADA' | 'SEM_PROVEDOR';

/**
 * Disponibilidade da IA para quem pede (GET /relatorios/catalogo, `ia`). Sem relatorios.personalizar (SEM_PERMISSAO) e
 * com a IA desligada na instituição (DESLIGADA), o painel some; sem provedor configurado no servidor (SEM_PROVEDOR), o
 * painel aparece desativado, com a mensagem.
 */
export interface DisponibilidadeIa {
  disponivel: boolean;
  motivo: MotivoIaIndisponivel | null;
  mensagem: string | null;
  limites: { pedidoMinimo: number; pedido: number; porUsuarioPorHora: number; porInstituicaoPorDia: number };
}

export const MENSAGENS_IA_INDISPONIVEL: Record<MotivoIaIndisponivel, string> = {
  SEM_PERMISSAO: 'Montar com a IA pede a permissão de personalizar relatórios.',
  DESLIGADA: 'A IA de relatórios está desligada nesta instituição.',
  SEM_PROVEDOR: 'A IA de relatórios não está configurada neste servidor. Monte o relatório pelos campos.',
};

/** Aviso que a tela mostra sempre junto do campo do pedido. */
export const AVISO_PRIVACIDADE_IA = 'Não escreva nomes de pacientes. A IA recebe só o seu pedido e a lista de campos dos relatórios, nunca os dados; CPF, CNS, telefone e e-mail são mascarados antes de sair do servidor.';
