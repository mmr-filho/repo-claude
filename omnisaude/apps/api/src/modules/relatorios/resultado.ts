import { chaveDoGrupo, type EspecificacaoNormalizada, type GrupoResultado, type TotalizadorNormalizado, type ValorCelula } from '@omnisaude/shared/relatorios';
import { baldesDoPeriodo, type LeituraGrupos } from './compilador';

/**
 * Montagem do resultado a partir das linhas do SQL (docs/RELATORIOS.md, "Execução"): os grupos em pré-ordem, com os
 * vazios, o início e as linhas de cada um, os totais (com os derivados, calculados aqui) e os grupos que tocam a página.
 */

export type Linha = Record<string, unknown>;

/** Um grupo lido do SQL (nível 0: o total geral). */
export interface GrupoLido {
  nivel: number;
  /** Identificação de cada nível até este (JSON dos valores que identificam o grupo). */
  caminho: string[];
  valores: Record<string, ValorCelula>;
  linhas: number | null;
  totais: Record<string, ValorCelula>;
}

/** Grupo montado: o do contrato e a posição dele na árvore (para achar a página). */
export interface GrupoMontado extends GrupoResultado {
  caminho: string;
  /** Linhas do grupo de fora (o início e o fim), para pôr o grupo vazio na página certa. */
  pai: { inicio: number; fim: number };
}

interface No {
  nivel: number;
  caminho: string[];
  valores: Record<string, ValorCelula>;
  linhas: number;
  totais: Record<string, ValorCelula>;
  filhos: No[];
}

export function celula(valor: unknown): ValorCelula {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'string' || typeof valor === 'number' || typeof valor === 'boolean') return valor;
  if (typeof valor === 'bigint') return Number(valor);
  return String(valor);
}

/** Totais simples de uma linha: a contagem e a soma sem linha (ou só com nulos) valem 0; os outros ficam vazios. */
export function totaisDaLinha(spec: EspecificacaoNormalizada, linha: Linha, colunas: readonly { id: string; alias: string }[]): Record<string, ValorCelula> {
  const totais: Record<string, ValorCelula> = {};
  for (const { id, alias } of colunas) totais[id] = celula(linha[alias]);
  for (const t of spec.totalizadores) if (zeraSemLinha(t) && totais[t.id] == null) totais[t.id] = 0;
  return completarDerivados(spec, totais);
}

const zeraSemLinha = (t: TotalizadorNormalizado) => t.funcao === 'contagem' || t.funcao === 'contagem_distinta' || t.funcao === 'soma';

/**
 * Totais derivados (dois totalizadores simples do mesmo grupo ou linha): a subtração e a soma tratam o vazio como 0; a
 * divisão e o percentual dão vazio com divisor 0 ou vazio. Sem arredondar (as casas decimais são da exibição).
 */
export function completarDerivados(spec: EspecificacaoNormalizada, totais: Record<string, ValorCelula>): Record<string, ValorCelula> {
  for (const t of spec.totalizadores) {
    if (t.funcao !== 'derivado') continue;
    const [a, b] = t.operandos.map((id) => (typeof totais[id] === 'number' ? (totais[id] as number) : null));
    switch (t.operacao) {
      case 'subtracao':
        totais[t.id] = (a ?? 0) - (b ?? 0);
        break;
      case 'adicao':
        totais[t.id] = (a ?? 0) + (b ?? 0);
        break;
      case 'divisao':
        totais[t.id] = a == null || !b ? null : a / b;
        break;
      case 'percentual':
        totais[t.id] = a == null || !b ? null : (100 * a) / b;
        break;
      default:
        totais[t.id] = null;
    }
  }
  return totais;
}

/** Lê as linhas de uma consulta com GROUPING SETS: o nível de cada uma (quantos níveis agrupou), os valores e os totais. */
export function lerGrupos(spec: EspecificacaoNormalizada, linhas: readonly Linha[], leitura: LeituraGrupos): GrupoLido[] {
  return linhas.map((linha) => {
    const nivel = leitura.marcadores.filter((g) => Number(linha[g]) === 0).length;
    const caminho: string[] = [];
    const valores: Record<string, ValorCelula> = {};
    for (const n of leitura.niveis.slice(0, nivel)) {
      caminho.push(JSON.stringify(n.identidade.map((a) => celula(linha[a]))));
      for (const v of n.valores) valores[v.chave] = celula(linha[v.alias]);
    }
    return { nivel, caminho, valores, linhas: leitura.linhas ? Number(linha[leitura.linhas] ?? 0) : null, totais: totaisDaLinha(spec, linha, leitura.totais) };
  });
}

/** Totais do grupo vazio: 0 na contagem e na soma, vazio no resto, e os derivados com eles. */
function totaisVazios(spec: EspecificacaoNormalizada): Record<string, ValorCelula> {
  const totais: Record<string, ValorCelula> = {};
  for (const t of spec.totalizadores) if (t.funcao !== 'derivado') totais[t.id] = zeraSemLinha(t) ? 0 : null;
  return completarDerivados(spec, totais);
}

/**
 * Árvore dos grupos (níveis `ate` em diante ficam de fora: no sintético, o último nível são as linhas). `grupos` vem em
 * pré-ordem; `contagens` (o mesmo caminho → linhas) e `totais` (caminho → totais) podem vir de consultas diferentes.
 */
export function montarGrupos(
  spec: EspecificacaoNormalizada,
  opcoes: {
    /** Níveis que viram grupo: todos no analítico; os de fora no sintético. */
    niveis: number;
    /** Grupos com as linhas (pré-ordem; o nível 0 é o total). */
    contagens: readonly GrupoLido[];
    /** Totais por caminho; sem: os das próprias contagens. */
    totais?: readonly GrupoLido[];
    periodo: { de: string; ate: string } | null;
  },
): { grupos: GrupoMontado[]; totalLinhas: number; totalGeral: Record<string, ValorCelula> | null } {
  const raiz: No = { nivel: 0, caminho: [], valores: {}, linhas: 0, totais: {}, filhos: [] };
  const totaisPorCaminho = new Map((opcoes.totais ?? opcoes.contagens).map((g) => [g.caminho.join('|'), g.totais] as const));
  const pilha: No[] = [raiz];
  for (const g of opcoes.contagens) {
    if (g.nivel === 0) {
      raiz.linhas = g.linhas ?? 0;
      continue;
    }
    if (g.nivel > opcoes.niveis) continue;
    const no: No = { nivel: g.nivel, caminho: g.caminho, valores: g.valores, linhas: g.linhas ?? 0, totais: totaisPorCaminho.get(g.caminho.join('|')) ?? totaisVazios(spec), filhos: [] };
    while (pilha.length > 1 && pilha[pilha.length - 1]!.nivel >= no.nivel) pilha.pop();
    pilha[pilha.length - 1]!.filhos.push(no);
    pilha.push(no);
  }
  inserirVazios(spec, raiz, opcoes.niveis, opcoes.periodo);

  const grupos: GrupoMontado[] = [];
  let cursor = 0;
  const visitar = (no: No, pai: { inicio: number; fim: number }) => {
    const inicio = cursor;
    if (no.nivel > 0) grupos.push({ nivel: no.nivel, valores: no.valores, inicio, linhas: no.linhas, totais: spec.subtotais ? no.totais : {}, caminho: no.caminho.join('|'), pai });
    for (const f of no.filhos) visitar(f, { inicio, fim: inicio + no.linhas });
    cursor = inicio + no.linhas;
  };
  visitar(raiz, { inicio: 0, fim: raiz.linhas });

  const total = (opcoes.totais ?? opcoes.contagens).find((g) => g.nivel === 0);
  const totalGeral = spec.totalGeral && spec.totalizadores.length ? (total?.totais ?? totaisVazios(spec)) : null;
  return { grupos, totalLinhas: raiz.linhas, totalGeral };
}

/**
 * Grupos vazios do nível com `incluirVazios` (só a data do período; no máximo um nível): cada dia (mês, ano) do período
 * que falta entra, dentro de cada grupo de fora que aparece, na ordem do nível, com 0 linhas e os totais vazios.
 */
function inserirVazios(spec: EspecificacaoNormalizada, raiz: No, niveis: number, periodo: { de: string; ate: string } | null) {
  const nivel = spec.agrupamentos.findIndex((g) => g.incluirVazios) + 1;
  if (nivel < 1 || nivel > niveis || !periodo) return;
  const g = spec.agrupamentos[nivel - 1]!;
  const chave = chaveDoGrupo(g);
  const desc = spec.ordenacao.find((o) => o.campo === g.campo)?.direcao === 'desc';
  const baldes = baldesDoPeriodo(periodo, g.granularidade ?? 'dia');
  if (desc) baldes.reverse();
  const preencher = (pai: No) => {
    const porBalde = new Map<string, No[]>();
    const semBalde: No[] = [];
    for (const f of pai.filhos) {
      const v = f.valores[chave];
      if (typeof v === 'string') porBalde.set(v, [...(porBalde.get(v) ?? []), f]);
      else semBalde.push(f);
    }
    pai.filhos = [
      ...baldes.flatMap(
        (b) =>
          porBalde.get(b) ?? [
            {
              nivel,
              caminho: [...pai.caminho, JSON.stringify([b])],
              valores: { ...pai.valores, [chave]: b, ...Object.fromEntries(g.exibir.map((x) => [x, null])) },
              linhas: 0,
              totais: totaisVazios(spec),
              filhos: [],
            },
          ],
      ),
      // O valor fora do período (não deveria haver: o período filtra) fica no fim, como os nulos.
      ...[...porBalde].filter(([b]) => !baldes.includes(b)).flatMap(([, nos]) => nos),
      ...semBalde,
    ];
  };
  const descer = (no: No) => {
    if (no.nivel === nivel - 1) preencher(no);
    else for (const f of no.filhos) descer(f);
  };
  descer(raiz);
}

/**
 * Grupos que tocam a página [de, ate) (pré-ordem): o grupo com linhas, se alguma delas está na página; o vazio, na página
 * da linha seguinte, ou na da anterior quando ele fecha o grupo de fora (o rodapé do de fora sai junto); dentro de um
 * grupo também vazio, na página dele (os grupos que só têm linhas escondidas no detalhe, como o "Sem profissional" do
 * AG09 no fim do relatório, com o dia e o "Total Sem Agenda"). Sem linha nenhuma, todos (página 1).
 */
export function gruposDaPagina(grupos: readonly GrupoMontado[], de: number, ate: number, totalLinhas: number): GrupoResultado[] {
  // A linha de referência de cada grupo vazio, por nível: a pré-ordem põe o grupo de fora antes dos de dentro.
  const ancoras: number[] = [];
  return grupos
    .filter((g) => {
      if (totalLinhas === 0) return true;
      if (g.linhas > 0) return g.inicio < ate && g.inicio + g.linhas > de;
      const dentroDeVazio = g.nivel > 1 && g.pai.inicio === g.pai.fim && ancoras[g.nivel - 1] !== undefined;
      const ancora = dentroDeVazio ? ancoras[g.nivel - 1]! : g.inicio === g.pai.fim && g.inicio > g.pai.inicio ? g.inicio - 1 : g.inicio;
      ancoras[g.nivel] = ancora;
      return ancora >= de && ancora < ate;
    })
    .map(({ nivel, valores, inicio, linhas, totais }) => ({ nivel, valores, inicio, linhas, totais }));
}
