import { chaveDaParte, formatarValor, type ColunaResultado, type EspecificacaoNormalizada, type FormatoValor, type Granularidade, type ParteTexto, type ValorCelula } from '@omnisaude/shared/relatorios';

/**
 * Texto dos valores no arquivo, como a tela mostra (apps/web/src/components/relatorios/resultado-tabela.ts): a célula
 * com o "%" do percentual, o total com a unidade ("12,50%", "35,40 anos", vazio como "—") e as partes do layout com o
 * prefixo e o sufixo só quando há valor (o sufixo, que separa da parte seguinte, só quando alguma parte depois tem valor).
 */

/** `granularidade`: a do grupo por data ("03/2031" no grupo por mês), que o PDF usa para medir a coluna. */
export type Formato = FormatoValor & { unidadeMedida?: string; granularidade?: Granularidade | null };

/** Formato de cada chave do resultado (colunas e totalizadores). */
export function formatosDoResultado(colunas: readonly ColunaResultado[], totalizadores: readonly ColunaResultado[]): (chave: string) => Formato | undefined {
  const mapa = new Map<string, Formato>([...colunas, ...totalizadores].map((c) => [c.chave, c]));
  return (chave) => mapa.get(chave);
}

export function textoCelula(valor: ValorCelula, coluna: Formato | undefined): string {
  const texto = formatarValor(valor, coluna ?? { tipo: 'texto' });
  return texto && coluna?.unidadeMedida === '%' && typeof valor === 'number' ? `${texto}%` : texto;
}

export function textoTotal(valor: ValorCelula, coluna: Formato | undefined): string {
  const texto = formatarValor(valor, coluna ?? { tipo: 'numero' });
  if (!texto) return '—';
  const unidade = coluna?.unidadeMedida;
  if (!unidade || typeof valor !== 'number') return texto;
  return unidade === '%' ? `${texto}%` : `${texto} ${unidade}`;
}

/** Título com a unidade do número ("Idade (anos)"). `percentual`: também o "(%)" (no arquivo de planilha, o valor sai sem ele). */
export function tituloComUnidade(titulo: string, coluna: Formato | undefined, opcoes: { percentual?: boolean } = {}): string {
  const unidade = coluna?.unidadeMedida;
  if (!unidade || coluna?.tipo !== 'numero' || (unidade === '%' && !opcoes.percentual) || titulo.includes(`(${unidade})`)) return titulo;
  return `${titulo} (${unidade})`;
}

/** As partes do layout como a tela (`textoDasPartes` da web): o sufixo só sai quando alguma parte depois tem valor. */
export function textoDasPartes(
  partes: readonly ParteTexto[],
  spec: EspecificacaoNormalizada,
  nivel: number | null,
  ler: (chave: string) => ValorCelula | undefined,
  formato: (chave: string) => Formato | undefined,
): { texto: string; temValor: boolean } {
  const vazio = { texto: '', sufixo: '', valor: false };
  const pedacos = partes.map((p) => {
    if ('texto' in p) return { ...vazio, texto: p.texto };
    const chave = chaveDaParte(p, spec, nivel);
    if (!chave) return vazio;
    const valor = ler(chave);
    if (valor === undefined || valor === null || valor === '') return vazio;
    const col = formato(chave);
    const comoValor = 'campo' in p && p.formato === 'valor';
    const textoValor = 'totalizador' in p ? textoCelula(valor, col) : formatarValor(valor, col ?? { tipo: 'texto' }, { comoValor });
    if (!textoValor) return vazio;
    return { texto: `${p.prefixo ?? ''}${textoValor}`, sufixo: p.sufixo ?? '', valor: true };
  });
  const texto = pedacos.map((x, i) => (x.sufixo && pedacos.slice(i + 1).some((y) => y.valor) ? x.texto + x.sufixo : x.texto)).join('');
  return { texto, temValor: pedacos.some((x) => x.valor) };
}
