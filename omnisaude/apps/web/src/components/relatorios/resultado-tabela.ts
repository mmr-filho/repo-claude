import {
  chaveDaParte,
  formatarValor,
  type ColunaResultado,
  type EspecificacaoNormalizada,
  type FormatoValor,
  type GrupoResultado,
  type LayoutColuna,
  type ParteTexto,
  type ResultadoRelatorio,
  type ValorCelula,
} from '@omnisaude/shared/relatorios';

/*
 * A tabela do resultado na tela, montada só com o que a API devolve e o layout (o mesmo do PDF): os cabeçalhos de
 * grupo e os subtotais na ordem dos grupos (em pré-ordem), as linhas da página no meio e o total geral, com os rótulos
 * da definição ("Total por Unidade Realizadora: 15"), como nos relatórios do legado. As chaves dos valores saem de
 * `chaveDaParte` (contrato), e o formato, das `colunas` e dos `totalizadores` do resultado.
 */

type Formato = FormatoValor & { unidadeMedida?: string };

/** Valor da célula: como a tela mostra (`formatarValor`), com o "%" do percentual. */
export function formatarCelula(valor: ValorCelula, coluna: Formato | undefined): string {
  const texto = formatarValor(valor, coluna ?? { tipo: 'texto' });
  return texto && coluna?.unidadeMedida === '%' && typeof valor === 'number' ? `${texto}%` : texto;
}

/** Valor de total (subtotal e total geral), com a unidade: "1.234", "12,50%", "35,40 anos". */
export function formatarTotal(valor: ValorCelula, coluna: Formato | undefined): string {
  const texto = formatarValor(valor, coluna ?? { tipo: 'numero' });
  if (!texto) return '—';
  const unidade = coluna?.unidadeMedida;
  if (!unidade || typeof valor !== 'number') return texto;
  return unidade === '%' ? `${texto}%` : `${texto} ${unidade}`;
}

/** Título da coluna com a unidade do número ("Idade (anos)"); o percentual leva o "%" no valor. */
export function tituloComUnidade(titulo: string, coluna: Formato | undefined): string {
  const unidade = coluna?.unidadeMedida;
  if (!unidade || unidade === '%' || coluna?.tipo !== 'numero' || titulo.includes(`(${unidade})`)) return titulo;
  return `${titulo} (${unidade})`;
}

/**
 * Texto das partes do layout: texto fixo, valor do campo (prefixo e sufixo só com valor; `formato: 'valor'` mostra o
 * código da enumeração) ou valor do totalizador. `nivel` como em `chaveDaParte`: null no detalhe, 1 a 4 no grupo.
 */
export function textoDasPartes(
  partes: readonly ParteTexto[],
  spec: EspecificacaoNormalizada,
  nivel: number | null,
  ler: (chave: string) => ValorCelula | undefined,
  formato: (chave: string) => Formato | undefined,
): { texto: string; temValor: boolean } {
  let temValor = false;
  const texto = partes
    .map((p) => {
      if ('texto' in p) return p.texto;
      const chave = chaveDaParte(p, spec, nivel);
      if (!chave) return '';
      const valor = ler(chave);
      if (valor === undefined || valor === null || valor === '') return '';
      const col = formato(chave);
      const comoValor = 'campo' in p && p.formato === 'valor';
      const textoValor = 'totalizador' in p ? formatarCelula(valor, col) : formatarValor(valor, col ?? { tipo: 'texto' }, { comoValor });
      if (!textoValor) return '';
      temValor = true;
      return `${p.prefixo ?? ''}${textoValor}${p.sufixo ?? ''}`;
    })
    .join('');
  return { texto, temValor };
}

export type Alinhamento = 'esquerda' | 'centro' | 'direita';

export interface CabecalhoTabela {
  titulo: string;
  alinhamento: Alinhamento;
}

export interface ItemTotal {
  /** O id do totalizador (a chave na lista: dois totais podem ter o mesmo rótulo dado pela pessoa). */
  chave: string;
  rotulo: string;
  valor: string;
}

export type LinhaTabela =
  | { tipo: 'grupo'; chave: string; nivel: number; texto: string; continuacao: boolean }
  | { tipo: 'detalhe'; chave: string; celulas: string[] }
  | { tipo: 'texto'; chave: string; linhas: string[] }
  | { tipo: 'subtotal'; chave: string; nivel: number; itens: ItemTotal[] };

export interface TabelaRelatorio {
  cabecalhos: CabecalhoTabela[];
  linhas: LinhaTabela[];
  totalGeral: ItemTotal[];
}

/** Alinhamento da coluna: o do layout ou, sem ele, à direita nos números. */
function alinhamentoDa(c: LayoutColuna, formato: (chave: string) => Formato | undefined, spec: EspecificacaoNormalizada, nivel: number | null): Alinhamento {
  if (c.alinhamento) return c.alinhamento;
  const unica = c.partes.length === 1 ? c.partes[0] : undefined;
  const chave = unica ? chaveDaParte(unica, spec, nivel) : null;
  return chave && formato(chave)?.tipo === 'numero' ? 'direita' : 'esquerda';
}

/** Título da coluna do layout, com a unidade quando a coluna é um só valor numérico. */
function tituloDa(c: LayoutColuna, formato: (chave: string) => Formato | undefined, spec: EspecificacaoNormalizada, nivel: number | null): string {
  const unica = c.partes.length === 1 ? c.partes[0] : undefined;
  const chave = unica ? chaveDaParte(unica, spec, nivel) : null;
  return chave ? tituloComUnidade(c.titulo, formato(chave)) : c.titulo;
}

/** Colunas da linha quando o layout não traz (resultado sem layout de detalhe): as do resultado, em ordem. */
const colunasDoResultado = (colunas: readonly ColunaResultado[]): LayoutColuna[] =>
  colunas.map((c) => ({ titulo: c.rotulo, partes: [c.origem === 'totalizador' ? { totalizador: c.chave } : { campo: c.chave }], largura: 1 }));

/**
 * Monta a tabela da página: percorre os grupos em pré-ordem, abrindo o cabeçalho de cada um, pondo as linhas da página
 * e fechando com o rodapé quando o grupo termina nesta página (ou na última página, quando a tela foi truncada). O
 * grupo que começou na página anterior aparece com "(continuação)".
 */
export function montarTabela(r: Pick<ResultadoRelatorio, 'especificacao' | 'layout' | 'colunas' | 'totalizadores' | 'linhas' | 'grupos' | 'pagina' | 'paginas' | 'tamanhoPagina' | 'totalGeral'>): TabelaRelatorio {
  const spec = r.especificacao;
  const formatos = new Map<string, Formato>([...r.colunas, ...r.totalizadores].map((c) => [c.chave, c]));
  const formato = (chave: string) => formatos.get(chave);
  const niveis = spec.agrupamentos.length;
  const sintetico = spec.modo === 'sintetico';
  const detalhe = r.layout.detalhe;
  // Colunas da linha: as do detalhe (analítico), a linha do último nível (sintético) ou as do próprio resultado.
  const nivelDaLinha = sintetico ? niveis : null;
  const colunasDaLinha: LayoutColuna[] | null =
    detalhe.modo === 'colunas'
      ? detalhe.colunas
      : detalhe.modo === 'linhas'
        ? null
        : sintetico && niveis > 0
          ? (r.layout.grupos[niveis - 1]?.linha ?? colunasDoResultado(r.colunas))
          : sintetico
            ? []
            : colunasDoResultado(r.colunas);
  const cabecalhos: CabecalhoTabela[] = colunasDaLinha
    ? colunasDaLinha.map((c) => ({ titulo: tituloDa(c, formato, spec, nivelDaLinha), alinhamento: alinhamentoDa(c, formato, spec, nivelDaLinha) }))
    : [{ titulo: 'Registro', alinhamento: 'esquerda' }];

  const inicioPagina = (r.pagina - 1) * r.tamanhoPagina;
  const fimPagina = inicioPagina + r.linhas.length;
  const ultimaPagina = r.pagina >= r.paginas;
  const linhas: LinhaTabela[] = [];

  const linhaDeDetalhe = (indice: number): LinhaTabela => {
    const valores = r.linhas[indice - inicioPagina] ?? {};
    const ler = (chave: string) => valores[chave];
    if (detalhe.modo === 'linhas') return { tipo: 'texto', chave: `l${indice}`, linhas: detalhe.linhas.map((l) => textoDasPartes(l, spec, null, ler, formato).texto).filter(Boolean) };
    return { tipo: 'detalhe', chave: `l${indice}`, celulas: (colunasDaLinha ?? []).map((c) => textoDasPartes(c.partes, spec, nivelDaLinha, ler, formato).texto) };
  };

  let cursor = inicioPagina;
  const pilha: { grupo: GrupoResultado; chave: string; texto: string | null; linhaDoCabecalho: number }[] = [];
  const porLinhas = (ate: number) => {
    for (; cursor < Math.min(ate, fimPagina); cursor++) linhas.push(linhaDeDetalhe(cursor));
  };
  const fechar = () => {
    const topo = pilha.pop();
    if (!topo) return;
    const { grupo } = topo;
    const rodape = r.layout.grupos[grupo.nivel - 1]?.rodape ?? [];
    if (!rodape.length || (grupo.inicio + grupo.linhas > fimPagina && !ultimaPagina)) return;
    linhas.push({
      tipo: 'subtotal',
      chave: `${topo.chave}-rodape`,
      nivel: grupo.nivel,
      itens: rodape.map((t) => ({ chave: t.totalizador, rotulo: t.rotulo, valor: formatarTotal(grupo.totais[t.totalizador] ?? null, formato(t.totalizador)) })),
    });
  };
  const abrir = (grupo: GrupoResultado, indice: number) => {
    const chave = `g${indice}-${grupo.nivel}-${grupo.inicio}`;
    const layout = r.layout.grupos[grupo.nivel - 1];
    let texto: string | null = null;
    if (layout?.cabecalho) {
      const partes = textoDasPartes(layout.cabecalho, spec, grupo.nivel, (k) => grupo.valores[k], formato);
      texto = partes.temValor ? partes.texto : `${partes.texto}Não informado`;
    }
    const pai = pilha[pilha.length - 1];
    let linhaDoCabecalho = -1;
    if (texto !== null) {
      const continuacao = grupo.inicio < inicioPagina;
      // "Junto ao anterior": o cabeçalho sai na mesma linha do grupo de fora (na primeira vez, no lugar da linha dele).
      if (layout?.juntoAoAnterior && pai?.texto) {
        const combinado = `${pai.texto}  ·  ${texto}`;
        if (pai.linhaDoCabecalho >= 0 && pai.linhaDoCabecalho === linhas.length - 1) {
          linhas.splice(pai.linhaDoCabecalho, 1);
          pai.linhaDoCabecalho = -1;
        }
        linhas.push({ tipo: 'grupo', chave, nivel: grupo.nivel, texto: combinado, continuacao });
      } else linhas.push({ tipo: 'grupo', chave, nivel: grupo.nivel, texto, continuacao });
      linhaDoCabecalho = linhas.length - 1;
    }
    pilha.push({ grupo, chave, texto, linhaDoCabecalho });
  };

  r.grupos.forEach((grupo, indice) => {
    porLinhas(grupo.inicio);
    while (pilha.length && (pilha[pilha.length - 1]?.grupo.nivel ?? 0) >= grupo.nivel) fechar();
    abrir(grupo, indice);
  });
  porLinhas(fimPagina);
  while (pilha.length) fechar();

  const totalGeral = r.totalGeral ? r.layout.totaisGerais.map((t) => ({ chave: t.totalizador, rotulo: t.rotulo, valor: formatarTotal(r.totalGeral?.[t.totalizador] ?? null, formato(t.totalizador)) })) : [];
  return { cabecalhos: colunasDaLinha && colunasDaLinha.length === 0 ? [] : cabecalhos, linhas, totalGeral };
}
