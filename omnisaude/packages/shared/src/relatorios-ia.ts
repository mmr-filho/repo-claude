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
import { isValidCpf, onlyDigits } from './documents';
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
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** CNS formatado (3-4-4-4, com espaço ou ponto). */
const CNS_FORMATADO = /(?<![\d.])\d{3}[ .]\d{4}[ .]\d{4}[ .]\d{4}(?![\d]|[.\-]\d)/g;
/** CPF formatado (000.000.000-00 ou 000000000-00). */
const CPF_FORMATADO = /(?<![\d.\-])(?:\d{3}\.\d{3}\.\d{3}|\d{9})-\d{2}(?![\d]|[.\-]\d)/g;
/** Telefone com o DDD entre parênteses ((63) 98765-4321, (63) 3212-3456), com ou sem +55. */
const TELEFONE_PARENTESES = /(?<![\d])(?:\+?55\s?)?\(\d{2}\)\s?(?:9\s?)?\d{4}[\s.\-]?\d{4}(?![\d])/g;
/** Celular com o DDD separado por espaço (63 98765-4321), com ou sem +55. */
const CELULAR_DDD = /(?<![\d.\-/])(?:\+?55\s)?\d{2}\s9\d{4}[\s.\-]?\d{4}(?![\d]|[.\-]\d)/g;
/** Celular sem DDD (98765-4321). */
const CELULAR = /(?<![\d.\-/])9\d{4}-\d{4}(?![\d]|[.\-]\d)/g;
/** O número logo depois de "CPF", "CNS", "cartão do SUS", "telefone", "celular"... (com pontuação, espaço e "nº" no meio). */
const COM_ROTULO =
  /(?<![A-Za-z])(cpf|cns|cart[aã]o\s+(?:do\s+|da\s+)?sus|cart[aã]o\s+nacional\s+de\s+sa[uú]de|telefone|tel|fone|celular|cel|whatsapp|whats|zap|contato)(?![A-Za-z])((?:\s*(?:n[ºo°.]?|n[uú]mero|[:=#.,-]|[ée]|do|da|de))*\s*)(\+?\(?\d[\d\s().\-]{6,24}\d)/gi;
/** Sequência só de dígitos, com o tamanho de CPF, CNS ou telefone com o código do país. */
const SO_DIGITOS = /(?<![\d])\d{11,15}(?![\d])/g;

const ehCelularComDdd = (d: string) => /^\d{2}9\d{8}$/.test(d);
/** O telefone sem o código do país: "+55 63 98765-4321" e "(63) 98765-4321" ganham o mesmo marcador. */
const semPais = (d: string) => ((d.length === 12 || d.length === 13) && d.startsWith('55') ? d.slice(2) : d);

/**
 * Troca CPF, CNS, telefone e e-mail por marcadores ([CPF_1], [CNS_1], [TELEFONE_1], [EMAIL_1]) antes de o pedido sair do
 * servidor; o mesmo valor ganha sempre o mesmo marcador. Não mexe em data, hora, quantidade, idade, código de agenda
 * (4 ou 5 dígitos), CBO (6), CNES (7), CEP, CID, código SIGTAP (10) nem intervalo de anos ("2025-2026"). Um texto que
 * já pareça marcador vira parênteses, para não se confundir com os de verdade. Função pura: a tela também usa, para
 * mostrar o que vai sair mascarado.
 */
export function mascararPedido(entrada: string): PedidoMascarado {
  const substituicoes: SubstituicaoIa[] = [];
  const porValor = new Map<string, string>();
  const marcar = (tipo: TipoMascaraIa, valor: string): string => {
    const chave = `${tipo}:${valor}`;
    const existente = porValor.get(chave);
    if (existente) return existente;
    const marcador = `[${PREFIXO_MARCADOR[tipo]}_${substituicoes.filter((s) => s.tipo === tipo).length + 1}]`;
    porValor.set(chave, marcador);
    substituicoes.push({ marcador, tipo, valor });
    return marcador;
  };
  let texto = entrada.replace(new RegExp(fonteMarcador, 'gi'), '($1_$2)');
  texto = texto.replace(EMAIL, (m) => marcar('email', m));
  texto = texto.replace(CNS_FORMATADO, (m) => marcar('cns', onlyDigits(m)));
  texto = texto.replace(CPF_FORMATADO, (m) => marcar('cpf', onlyDigits(m)));
  texto = texto.replace(TELEFONE_PARENTESES, (m) => marcar('telefone', semPais(onlyDigits(m))));
  texto = texto.replace(CELULAR_DDD, (m) => marcar('telefone', semPais(onlyDigits(m))));
  texto = texto.replace(CELULAR, (m) => marcar('telefone', onlyDigits(m)));
  texto = texto.replace(COM_ROTULO, (m, rotulo: string, meio: string, numero: string) => {
    const digitos = onlyDigits(numero);
    const r = rotulo.toLowerCase();
    let tipo: TipoMascaraIa | null = null;
    if (r === 'cpf') tipo = digitos.length === 11 ? 'cpf' : null;
    else if (r === 'cns' || r.startsWith('cart')) tipo = digitos.length === 15 ? 'cns' : null;
    else tipo = digitos.length >= 8 && digitos.length <= 13 ? 'telefone' : null;
    return tipo ? `${rotulo}${meio}${marcar(tipo, tipo === 'telefone' ? semPais(digitos) : digitos)}` : m;
  });
  texto = texto.replace(SO_DIGITOS, (m) => {
    if (m.length === 15) return marcar('cns', m);
    if (m.length === 11) return marcar(isValidCpf(m) || !ehCelularComDdd(m) ? 'cpf' : 'telefone', m);
    if ((m.length === 12 || m.length === 13) && m.startsWith('55')) return marcar('telefone', semPais(m));
    return m;
  });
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
