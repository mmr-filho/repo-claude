import { fromZonedParts, FAIXAS_ETARIAS, personNameKey } from '@omnisaude/shared';
import {
  chaveDoGrupo,
  colunasDoResultado,
  fonteDoCatalogo,
  somarDias,
  type AgrupamentoNormalizado,
  type CampoCatalogo,
  type EscopoRelatorio,
  type EspecificacaoNormalizada,
  type FiltroNormalizado,
  type FonteCatalogo,
  type Operador,
  type TotalizadorNormalizado,
  type ValorFiltro,
} from '@omnisaude/shared/relatorios';
import { CATALOGO_SQL, type CampoSql, type FonteSql } from './catalogo';

/**
 * Compilador dos relatórios (docs/RELATORIOS.md, "Compilador"): da especificação normalizada (já validada com o
 * catálogo do usuário) para SQL parametrizado sobre as views bi.rel_*. Nenhum texto da especificação vai para o SQL: os
 * identificadores vêm só do mapa do catálogo da API (`catalogo/`), os valores vão sempre como parâmetros ($1, $2...) e
 * os aliases são gerados (c1, a0, g1...), voltando às chaves do resultado no TypeScript. Chave fora do mapa é erro de
 * programação, nunca concatenação.
 */

export interface ContextoCompilacao {
  /** Fuso da instituição (ctx.tenant.timeZone). */
  fuso: string;
  /** Hoje (AAAA-MM-DD) no fuso: a idade "hoje" das pessoas. */
  hoje: string;
  /** Escopo do usuário na fonte: na unidade, o filtro da unidade da sessão (nunca um parâmetro do pedido). */
  escopo: { tipo: EscopoRelatorio; unidadeId: string | null };
  /** Período resolvido (AAAA-MM-DD, inclusive). */
  periodo: { de: string; ate: string } | null;
}

/** Uma instrução pronta: o texto fixo e os valores. */
export interface ConsultaSql {
  sql: string;
  valores: unknown[];
}

/** Funções que o SQL do compilador usa (a política do validador recusa qualquer outra). */
export const FUNCOES_RELATORIOS: readonly string[] = ['count', 'sum', 'avg', 'min', 'max', 'to_char', 'timezone', 'extract', 'age', 'array_position', 'width_bucket', 'generate_series', 'unnest'];

const IDENTIFICADOR = /^[a-z_][a-z0-9_]*$/;
const FORMATO_DATA = 'YYYY-MM-DD';
const FORMATO_DATA_HORA = 'YYYY-MM-DD"T"HH24:MI';
const FORMATO_HORA = 'HH24:MI';
const FORMATO_GRANULARIDADE = { dia: 'YYYY-MM-DD', mes: 'YYYY-MM', ano: 'YYYY' } as const;

/** Faixas etárias: o limite inferior de cada faixa depois da primeira (width_bucket) e as chaves, na ordem. */
const LIMITES_FAIXAS = FAIXAS_ETARIAS.slice(1).map((f) => f.de);
const CHAVES_FAIXAS = FAIXAS_ETARIAS.map((f) => f.chave);

/** Texto do LIKE com %, _ e \ escapados por \ (o escape padrão do LIKE, sem a cláusula ESCAPE). */
export function escaparLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Instante UTC do início do dia local, como texto sem deslocamento ($n::timestamp, nunca timestamptz). */
function inicioDoDia(data: string, fuso: string): string {
  const [year, month, day] = data.split('-').map(Number) as [number, number, number];
  return fromZonedParts({ year, month, day, hour: 0, minute: 0, second: 0 }, fuso).toISOString().replace('T', ' ').replace('Z', '');
}

/** Valores do período agrupado por dia, mês ou ano (os grupos vazios). */
export function baldesDoPeriodo(periodo: { de: string; ate: string }, granularidade: 'dia' | 'mes' | 'ano'): string[] {
  const baldes: string[] = [];
  if (granularidade === 'dia') {
    for (let d = periodo.de; d <= periodo.ate; d = somarDias(d, 1)) baldes.push(d);
  } else if (granularidade === 'mes') {
    let [ano, mes] = periodo.de.split('-').map(Number) as [number, number];
    const fim = periodo.ate.slice(0, 7);
    for (let k = `${ano}-${String(mes).padStart(2, '0')}`; k <= fim; k = `${ano}-${String(mes).padStart(2, '0')}`) {
      baldes.push(k);
      if (++mes > 12) ((mes = 1), ano++);
    }
  } else for (let a = Number(periodo.de.slice(0, 4)); a <= Number(periodo.ate.slice(0, 4)); a++) baldes.push(String(a));
  return baldes;
}

class Parametros {
  readonly valores: unknown[] = [];
  private readonly vistos = new Map<string, string>();

  /** `$n::tipo`; o mesmo valor do mesmo tipo reaproveita o parâmetro. */
  add(valor: unknown, tipo: string): string {
    const chave = `${tipo}|${JSON.stringify(valor)}`;
    let ref = this.vistos.get(chave);
    if (!ref) {
      this.valores.push(valor);
      ref = `$${this.valores.length}::${tipo}`;
      this.vistos.set(chave, ref);
    }
    return ref;
  }
}

/** Uma instrução em montagem: os parâmetros e as colunas da base (cada expressão uma vez, com alias gerado). */
class Montagem {
  readonly p = new Parametros();
  private readonly colunas = new Map<string, string>();

  col(expr: string): string {
    let alias = this.colunas.get(expr);
    if (!alias) {
      alias = `c${this.colunas.size + 1}`;
      this.colunas.set(expr, alias);
    }
    return alias;
  }

  lista(): string {
    return [...this.colunas].map(([expr, alias]) => `${expr} AS ${alias}`).join(', ');
  }

  get vazia(): boolean {
    return this.colunas.size === 0;
  }
}

interface ItemOrdem {
  alias: string;
  desc: boolean;
}

/** Colunas de um nível de grupo na base. */
export interface ColunasNivel {
  /** Constante do nível (1 a 4): GROUPING(marcador) separa os níveis, mesmo quando dois níveis agrupam as mesmas colunas. */
  marcador: string;
  /** Chave do resultado (chaveDoGrupo e exibidos) → coluna. */
  valores: { chave: string; alias: string }[];
  /** O que identifica o grupo (o id na referência). */
  identidade: string[];
  ordem: ItemOrdem[];
  /** Tudo o que entra no GROUP BY do nível. */
  todas: string[];
}

/** Como ler as linhas de uma consulta de grupos (GROUPING SETS): o nível de cada linha, os valores e os totais. */
export interface LeituraGrupos {
  /** Nome da coluna de GROUPING de cada nível (g1, g2...). */
  marcadores: string[];
  niveis: ColunasNivel[];
  /** Coluna da contagem de linhas (n), quando a consulta traz. */
  linhas: string | null;
  /** Totalizador (não derivado) → coluna (a0, a1...). */
  totais: { id: string; alias: string }[];
}

export interface ConsultaPagina extends ConsultaSql {
  /** Chave do resultado → coluna. */
  colunas: { chave: string; alias: string }[];
  /** No sintético: totalizador → coluna (os derivados são calculados no TypeScript). */
  totais: { id: string; alias: string }[];
}

export interface ConsultaGrupos extends ConsultaSql {
  leitura: LeituraGrupos;
}

const direcao = (i: ItemOrdem) => `${i.alias} ${i.desc ? 'DESC' : 'ASC'} NULLS LAST`;

function semRepetir(itens: ItemOrdem[]): ItemOrdem[] {
  const vistos = new Set<string>();
  return itens.filter((i) => !vistos.has(i.alias) && vistos.add(i.alias));
}

export class CompiladorRelatorio {
  private readonly fonte: FonteCatalogo;
  private readonly sql: FonteSql;
  /** Totalizadores calculados no SQL (os derivados ficam para o TypeScript). */
  private readonly simples: { t: TotalizadorNormalizado; alias: string }[];

  constructor(
    readonly spec: EspecificacaoNormalizada,
    private readonly ctx: ContextoCompilacao,
  ) {
    const fonte = fonteDoCatalogo(spec.fonte);
    if (!fonte) throw new Error(`Fonte sem catálogo: ${spec.fonte}`);
    this.fonte = fonte;
    this.sql = CATALOGO_SQL[spec.fonte];
    this.simples = spec.totalizadores.flatMap((t, i) => (t.funcao === 'derivado' ? [] : [{ t, alias: `a${i}` }]));
    // A validação barra antes (DETALHE_INVALIDO): chegar aqui é erro de programação.
    if (spec.filtrosDoDetalhe?.length && (spec.modo !== 'analitico' || spec.limite)) throw new Error('Filtros do detalhe só no analítico sem limite.');
  }

  // ─── Campos ─────────────────────────────────────────────────────────────────

  private campo(chave: string): { cat: CampoCatalogo; sql: CampoSql } {
    const cat = this.fonte.campos.find((c) => c.chave === chave);
    const sql = this.sql.campos[chave];
    if (!cat || !sql) throw new Error(`Campo sem SQL no catálogo da API: ${this.spec.fonte}.${chave}`);
    return { cat, sql };
  }

  private r(coluna: string | undefined): string {
    if (!coluna || !IDENTIFICADOR.test(coluna)) throw new Error(`Coluna inválida no catálogo da API: ${String(coluna)}`);
    return `r.${coluna}`;
  }

  /** O instante (UTC) como hora local da instituição. */
  private local(m: Montagem, coluna: string): string {
    return `timezone(${m.p.add(this.ctx.fuso, 'text')}, timezone('UTC', ${this.r(coluna)}))`;
  }

  private idade(m: Montagem, nascimento: string, referencia: string | null): string {
    const em = referencia ? `${this.local(m, referencia)}::date` : m.p.add(this.ctx.hoje, 'date');
    return `extract(year FROM age(${em}, ${this.r(nascimento)}))::int`;
  }

  /** Valor da célula: data AAAA-MM-DD, data e hora AAAA-MM-DDTHH:MM e hora HH:MM no fuso; o resto como está na view. */
  private exibicao(m: Montagem, chave: string): string {
    const { cat, sql } = this.campo(chave);
    const d = sql.derivado;
    if (d) {
      switch (d.tipo) {
        case 'dia_semana':
          return `extract(dow FROM ${this.local(m, d.instante)})::int::text`;
        case 'idade':
          return this.idade(m, d.nascimento, d.referencia);
        case 'faixa_etaria':
          return `(${m.p.add(CHAVES_FAIXAS, 'text[]')})[width_bucket(${this.idade(m, d.nascimento, d.referencia)}, ${m.p.add(LIMITES_FAIXAS, 'int[]')}) + 1]`;
        case 'dias_entre':
          return `(${this.local(m, d.ate)}::date - ${this.local(m, d.de)}::date)`;
      }
    }
    if (sql.data === 'instante') {
      const formato = cat.tipo === 'hora' ? FORMATO_HORA : cat.tipo === 'data_hora' ? FORMATO_DATA_HORA : FORMATO_DATA;
      return this.comDiaSemHorario(sql, cat, `to_char(${this.local(m, sql.valor!)}, '${formato}')`, FORMATO_DATA);
    }
    if (sql.data === 'civil') return `to_char(${this.r(sql.valor)}, '${FORMATO_DATA}')`;
    return this.r(sql.valor);
  }

  /**
   * A data pelo instante com a data civil das linhas sem instante (`semHorario`: o dia de agenda da conferência), no
   * mesmo formato: o instante vazio cai na data do dia. Só no campo de data (a hora e a data e hora ficam vazias).
   */
  private comDiaSemHorario(sql: CampoSql, cat: CampoCatalogo, doInstante: string, formato: string): string {
    if (!sql.semHorario || cat.tipo !== 'data') return doInstante;
    return `coalesce(${doInstante}, to_char(${this.r(sql.semHorario.dia)}, '${formato}'))`;
  }

  /** O que identifica o valor no grupo e na contagem distinta: o id na referência; o valor mostrado nos outros. */
  private identidade(m: Montagem, chave: string): string {
    const { cat, sql } = this.campo(chave);
    return cat.tipo === 'referencia' ? this.r(sql.id) : this.exibicao(m, chave);
  }

  /**
   * Expressões da ordem do campo (nulos por último): a referência pelo nome e pelo id; a enumeração na ordem do catálogo;
   * o código com número (agenda, agendamento) pelo número.
   */
  private ordens(m: Montagem, chave: string): string[] {
    const { cat, sql } = this.campo(chave);
    if (cat.tipo === 'referencia') return [this.r(sql.valor), this.r(sql.id)];
    const valor = this.exibicao(m, chave);
    if (cat.tipo === 'enumeracao')
      return [
        `array_position(${m.p.add(
          (cat.valores ?? []).map((v) => v.valor),
          'text[]',
        )}, ${valor})`,
        valor,
      ];
    if (cat.tipo === 'texto' && sql.chave?.length) {
      const chaves = (sql.ordem ?? sql.chave.slice(0, 1)).map((c) => this.r(c));
      return [chaves.length > 1 ? `coalesce(${chaves.join(', ')})` : chaves[0]!, valor];
    }
    if (cat.tipo === 'codigo' && sql.ordem?.length) return [...sql.ordem.map((c) => this.r(c)), valor];
    // Data (AAAA-MM-DD), data e hora (AAAA-MM-DDTHH:MM) e hora (HH:MM) já saem num texto que ordena pelo tempo.
    return [valor];
  }

  /** Valor do grupo por data (dia, mês ou ano), no fuso: AAAA-MM-DD, AAAA-MM ou AAAA. */
  private chaveDeData(m: Montagem, g: AgrupamentoNormalizado): string {
    const { cat, sql } = this.campo(g.campo);
    const formato = FORMATO_GRANULARIDADE[g.granularidade ?? 'dia'];
    if (sql.data !== 'instante') return `to_char(${this.r(sql.valor)}, '${formato}')`;
    return this.comDiaSemHorario(sql, cat, `to_char(${this.local(m, sql.valor!)}, '${formato}')`, formato);
  }

  // ─── Filtros ────────────────────────────────────────────────────────────────

  /** O campo vazio: nulo (e, no texto, também o texto vazio). */
  private vazio(m: Montagem, chave: string): string {
    const { cat, sql } = this.campo(chave);
    if (cat.tipo === 'referencia') return `(${this.r(sql.id)} IS NULL)`;
    const valor = this.exibicao(m, chave);
    return cat.tipo === 'texto' || cat.tipo === 'codigo' || cat.tipo === 'enumeracao' ? `(${valor} IS NULL OR ${valor} = '')` : `(${valor} IS NULL)`;
  }

  /** Condição de um filtro (ou de uma condição de totalizador). Os negativos incluem a linha sem valor. */
  condicao(m: Montagem, f: FiltroNormalizado): string {
    switch (f.operador) {
      case 'vazio':
        return this.vazio(m, f.campo);
      case 'nao_vazio':
        return `NOT ${this.vazio(m, f.campo)}`;
      case 'diferente':
        return `NOT coalesce(${this.positivo(m, f.campo, 'igual', f.valores)}, false)`;
      case 'nao_contem':
        return `NOT coalesce(${this.positivo(m, f.campo, 'contem', f.valores)}, false)`;
      default:
        return this.positivo(m, f.campo, f.operador, f.valores);
    }
  }

  private comparar(valor: string, operador: Operador, valores: readonly ValorFiltro[], tipo: string, m: Montagem): string {
    const um = (i = 0) => m.p.add(valores[i], tipo);
    switch (operador) {
      case 'igual':
        return `${valor} = ANY(${m.p.add([...valores], `${tipo}[]`)})`;
      case 'maior':
        return `${valor} > ${um()}`;
      case 'maior_igual':
        return `${valor} >= ${um()}`;
      case 'menor':
        return `${valor} < ${um()}`;
      case 'menor_igual':
        return `${valor} <= ${um()}`;
      case 'entre':
        return `(${valor} >= ${um(0)} AND ${valor} <= ${um(1)})`;
      default:
        throw new Error(`Operador sem SQL para o tipo: ${operador}`);
    }
  }

  /** A data pelo instante: o intervalo de instantes UTC calculado aqui (o índice vale), [início do dia, início do dia seguinte). */
  private porInstante(m: Montagem, sql: CampoSql, operador: Operador, textos: readonly string[]): string {
    const coluna = this.r(sql.valor);
    const de = (d: string) => `${coluna} >= ${m.p.add(inicioDoDia(d, this.ctx.fuso), 'timestamp')}`;
    const antes = (d: string) => `${coluna} < ${m.p.add(inicioDoDia(d, this.ctx.fuso), 'timestamp')}`;
    const [a = '', b = ''] = textos;
    switch (operador) {
      case 'igual':
        if (textos.length === 1) return `(${de(a)} AND ${antes(somarDias(a, 1))})`;
        return `to_char(${this.local(m, sql.valor!)}, '${FORMATO_DATA}') = ANY(${m.p.add([...textos], 'text[]')})`;
      case 'maior':
        return de(somarDias(a, 1));
      case 'maior_igual':
        return de(a);
      case 'menor':
        return antes(a);
      case 'menor_igual':
        return antes(somarDias(a, 1));
      case 'entre':
        return `(${de(a)} AND ${antes(somarDias(b, 1))})`;
      default:
        throw new Error(`Operador sem SQL para data: ${operador}`);
    }
  }

  private positivo(m: Montagem, chave: string, operador: Operador, valores: readonly ValorFiltro[]): string {
    const { cat, sql } = this.campo(chave);
    const textos = valores.map((v) => String(v));
    switch (cat.tipo) {
      case 'data':
      case 'data_hora': {
        if (sql.data === 'civil') return this.comparar(this.r(sql.valor), operador, textos, 'date', m);
        if (sql.data !== 'instante') throw new Error(`Data sem instante nem data civil: ${chave}`);
        const doInstante = this.porInstante(m, sql, operador, textos);
        if (!sql.semHorario || cat.tipo !== 'data') return doInstante;
        // A linha sem instante compara a data civil. O marcador é constante em cada parte da view: cada uma fica só com
        // a condição dela (a outra vira falso) e o período usa o índice da parte.
        const marcador = this.r(sql.semHorario.marcador);
        return `((NOT ${marcador} AND ${doInstante}) OR (${marcador} AND ${this.comparar(this.r(sql.semHorario.dia), operador, textos, 'date', m)}))`;
      }
      case 'hora':
        return this.comparar(this.exibicao(m, chave), operador, textos, 'text', m);
      case 'numero':
        return this.comparar(this.exibicao(m, chave), operador, valores, 'numeric', m);
      case 'booleano':
        return this.comparar(this.exibicao(m, chave), operador, valores, 'bool', m);
      case 'enumeracao':
        return this.comparar(this.exibicao(m, chave), operador, textos, 'text', m);
      case 'referencia':
        return this.comparar(this.r(sql.id), operador, textos, 'uuid', m);
      case 'codigo':
        if (operador === 'comeca_com')
          return `${this.exibicao(m, chave)} LIKE ANY(${m.p.add(
            textos.map((t) => `${escaparLike(t)}%`),
            'text[]',
          )})`;
        return this.comparar(this.exibicao(m, chave), operador, textos, 'text', m);
      case 'texto': {
        // Com chave: a comparação sem acento e sem caixa (personNameKey, a regra de omni_chave_nome); sem chave, o texto.
        const chaves = sql.chave?.length ? sql.chave.map((c) => this.r(c)) : [this.exibicao(m, chave)];
        const termos = sql.chave?.length ? textos.map(personNameKey).filter(Boolean) : textos.filter(Boolean);
        if (termos.length === 0) return 'false';
        let alvo: string;
        if (operador === 'igual') alvo = `= ANY(${m.p.add(termos, 'text[]')})`;
        else if (operador === 'contem')
          alvo = `LIKE ANY(${m.p.add(
            termos.map((t) => `%${escaparLike(t)}%`),
            'text[]',
          )})`;
        else if (operador === 'comeca_com')
          alvo = `LIKE ANY(${m.p.add(
            termos.map((t) => `${escaparLike(t)}%`),
            'text[]',
          )})`;
        else throw new Error(`Operador sem SQL para texto: ${operador}`);
        return chaves.length === 1 ? `${chaves[0]} ${alvo}` : `(${chaves.map((c) => `${c} ${alvo}`).join(' OR ')})`;
      }
    }
  }

  // ─── Base ───────────────────────────────────────────────────────────────────

  private from(m: Montagem): string {
    const de = this.sql.de;
    return typeof de === 'string' ? de : de({ param: (v, t) => m.p.add(v, t), periodo: this.ctx.periodo, fuso: this.ctx.fuso });
  }

  /**
   * Período, filtros (E entre eles), as linhas que só entram a pedido e o escopo da unidade da sessão, que não faz parte
   * da especificação. Com `detalhe`, também os filtros do detalhe (as linhas do analítico; a contagem e os totais leem
   * todas, `resumoAnalitico`).
   */
  private onde(m: Montagem, detalhe = false): string {
    const condicoes: string[] = [];
    const p = this.spec.periodo;
    if (p) {
      if (!this.ctx.periodo) throw new Error('Período sem resolver.');
      condicoes.push(this.positivo(m, p.campo, 'entre', [this.ctx.periodo.de, this.ctx.periodo.ate]));
    }
    for (const f of this.spec.filtros) condicoes.push(this.condicao(m, f));
    const fora = this.foraSemPedido();
    if (fora.length) condicoes.push(`NOT (${this.r(this.campo(this.sql.sobPedido!.campo).sql.valor)} = ANY(${m.p.add(fora, 'text[]')}))`);
    if (detalhe) for (const f of this.doDetalhe) condicoes.push(this.condicao(m, f));
    if (this.ctx.escopo.tipo === 'unidade' && this.fonte.escopoUnidade.length) {
      if (!this.ctx.escopo.unidadeId) throw new Error('Escopo da unidade sem a unidade da sessão.');
      const unidade = m.p.add(this.ctx.escopo.unidadeId, 'uuid');
      const campos = this.fonte.escopoUnidade.map((c) => `${this.r(this.campo(c).sql.id)} = ${unidade}`);
      condicoes.push(campos.length === 1 ? campos[0]! : `(${campos.join(' OR ')})`);
    }
    return condicoes.length ? ` WHERE ${condicoes.join(' AND ')}` : '';
  }

  /** Filtros do detalhe (só no analítico, sem limite: a validação garante). */
  private get doDetalhe(): readonly FiltroNormalizado[] {
    return this.spec.filtrosDoDetalhe ?? [];
  }

  /**
   * Os valores das linhas que só entram a pedido (`FonteSql.sobPedido`) que nenhum filtro `igual` do campo pediu: ficam
   * fora. Os filtros do detalhe e as condições dos totalizadores não pedem (só escolhem entre as linhas que entraram).
   */
  private foraSemPedido(): string[] {
    const sob = this.sql.sobPedido;
    if (!sob) return [];
    const pedidos = new Set(this.spec.filtros.filter((f) => f.campo === sob.campo && f.operador === 'igual').flatMap((f) => f.valores));
    return sob.valores.filter((v) => !pedidos.has(v));
  }

  /** Direção do campo: a da ordenação, quando ele está lá; senão crescente. */
  private desc(chave: string): boolean {
    return this.spec.ordenacao.find((o) => o.campo === chave)?.direcao === 'desc';
  }

  private nivel(m: Montagem, g: AgrupamentoNormalizado, i: number, comMarcador: boolean): ColunasNivel {
    const marcador = comMarcador ? m.col(String(i + 1)) : '';
    const valores: ColunasNivel['valores'] = [];
    const identidade: string[] = [];
    const ordem: ItemOrdem[] = [];
    if (g.granularidade) {
      const k = m.col(this.chaveDeData(m, g));
      valores.push({ chave: chaveDoGrupo(g), alias: k });
      identidade.push(k);
      ordem.push({ alias: k, desc: this.desc(g.campo) });
    } else {
      valores.push({ chave: g.campo, alias: m.col(this.exibicao(m, g.campo)) });
      identidade.push(m.col(this.identidade(m, g.campo)));
      ordem.push(...this.ordens(m, g.campo).map((e) => ({ alias: m.col(e), desc: this.desc(g.campo) })));
    }
    for (const x of g.exibir) {
      valores.push({ chave: x, alias: m.col(this.exibicao(m, x)) });
      identidade.push(m.col(this.identidade(m, x)));
      ordem.push(...this.ordens(m, x).map((e) => ({ alias: m.col(e), desc: this.desc(x) })));
    }
    const todas = [...new Set([...(marcador ? [marcador] : []), ...identidade, ...valores.map((v) => v.alias), ...ordem.map((o) => o.alias)])];
    return { marcador, valores, identidade, ordem: semRepetir(ordem), todas };
  }

  private niveis(m: Montagem, comMarcador = true): ColunasNivel[] {
    return this.spec.agrupamentos.map((g, i) => this.nivel(m, g, i, comMarcador));
  }

  /**
   * Ordem estável do analítico: os níveis, a ordenação e a identificação da linha. O campo do grupo pelo valor sai da
   * ordenação (o nível já ordena por ele); o do grupo por dia, mês ou ano fica, para ordenar dentro do dia, do mês ou do
   * ano. Sem ordenação, as linhas seguem a data do período (o instante, com a hora, quando o campo tem um).
   */
  private ordemAnalitica(m: Montagem, niveis: ColunasNivel[]): ItemOrdem[] {
    const deGrupo = new Set(this.spec.agrupamentos.filter((g) => !g.granularidade).map((g) => g.campo));
    const criterios = this.spec.ordenacao.length
      ? this.spec.ordenacao.filter((o) => !deGrupo.has(o.campo)).flatMap((o) => this.ordens(m, o.campo).map((e) => ({ alias: m.col(e), desc: o.direcao === 'desc' })))
      : this.ordemDoPeriodo(m);
    return semRepetir([...niveis.flatMap((n) => n.ordem), ...criterios, ...this.sql.id.map((c) => ({ alias: m.col(this.r(c)), desc: false }))]);
  }

  /**
   * A data do período (o campo do período da especificação ou o da fonte), crescente, pela coluna da view (o instante tem
   * a hora; a data civil desempata pelo instante da linha, quando o campo diz qual).
   */
  private ordemDoPeriodo(m: Montagem): ItemOrdem[] {
    const chave = this.spec.periodo?.campo ?? this.fonte.campoPeriodo;
    const { cat, sql } = this.campo(chave);
    // A linha sem instante (o dia de agenda) fica no dia dela, depois das que têm hora.
    if (sql.semHorario && cat.tipo === 'data') return [this.exibicao(m, chave), this.r(sql.valor)].map((e) => ({ alias: m.col(e), desc: false }));
    if (sql.data && sql.valor && !sql.derivado) return [sql.valor, ...(sql.instante ? [sql.instante] : [])].map((c) => ({ alias: m.col(this.r(c)), desc: false }));
    return this.ordens(m, chave).map((e) => ({ alias: m.col(e), desc: false }));
  }

  /** Entrada e condição de cada totalizador simples, como colunas da base. */
  private entradas(m: Montagem): { t: TotalizadorNormalizado; alias: string; valor: string | null; condicao: string | null }[] {
    return this.simples.map(({ t, alias }) => {
      const condicao = t.condicoes.length ? m.col(`coalesce(${t.condicoes.map((c) => `(${this.condicao(m, c)})`).join(' AND ')}, false)`) : null;
      let valor: string | null = null;
      if (t.campo && t.funcao !== 'contagem') {
        const { cat, sql } = this.campo(t.campo);
        if (t.funcao === 'contagem_distinta') valor = m.col(cat.tipo === 'referencia' ? this.r(sql.id) : sql.distinto ? this.r(sql.distinto) : this.exibicao(m, t.campo));
        else if ((t.funcao === 'minimo' || t.funcao === 'maximo') && (cat.tipo === 'data' || cat.tipo === 'data_hora') && !sql.derivado && !sql.semHorario) valor = m.col(this.r(sql.valor));
        else valor = m.col(this.exibicao(m, t.campo));
      }
      return { t, alias, valor, condicao };
    });
  }

  /** Agregação de um totalizador simples sobre a base `b`. */
  private agregado(m: Montagem, e: ReturnType<CompiladorRelatorio['entradas']>[number]): string {
    const filtro = e.condicao ? ` FILTER (WHERE b.${e.condicao})` : '';
    const v = `b.${e.valor}`;
    switch (e.t.funcao) {
      case 'contagem':
        return `count(*)${filtro}`;
      case 'contagem_distinta':
        return `count(DISTINCT ${v})${filtro}`;
      case 'soma':
        return `sum(${v})${filtro}`;
      case 'media':
        return `avg(${v})${filtro}`;
      default: {
        const agg = `${e.t.funcao === 'minimo' ? 'min' : 'max'}(${v})${filtro}`;
        const { cat, sql } = this.campo(e.t.campo!);
        // Com a data das linhas sem instante, o menor e o maior já saem do texto AAAA-MM-DD da célula.
        if (sql.derivado || sql.semHorario || (cat.tipo !== 'data' && cat.tipo !== 'data_hora')) return agg;
        // O menor e o maior de data saem do instante, mostrados no fuso, no formato da célula.
        if (sql.data === 'civil') return `to_char(${agg}, '${FORMATO_DATA}')`;
        return `to_char(timezone(${m.p.add(this.ctx.fuso, 'text')}, timezone('UTC', ${agg})), '${cat.tipo === 'data' ? FORMATO_DATA : FORMATO_DATA_HORA}')`;
      }
    }
  }

  /** Derivado em SQL (só para ordenar as linhas do sintético; o valor mostrado é calculado no TypeScript). */
  private derivadoSql(t: TotalizadorNormalizado): string {
    const alias = (id: string | undefined) => {
      const i = this.spec.totalizadores.findIndex((x) => x.id === id);
      if (i < 0) throw new Error(`Operando desconhecido: ${String(id)}`);
      return `a${i}`;
    };
    const [a, b] = [alias(t.operandos[0]), alias(t.operandos[1])];
    switch (t.operacao) {
      case 'subtracao':
        return `(coalesce(${a}, 0) - coalesce(${b}, 0))`;
      case 'adicao':
        return `(coalesce(${a}, 0) + coalesce(${b}, 0))`;
      case 'divisao':
        return `(${a}::numeric / NULLIF(${b}, 0))`;
      default:
        return `(100 * ${a}::numeric / NULLIF(${b}, 0))`;
    }
  }

  private gruposSql(niveis: ColunasNivel[], tabela: string): { selecao: string[]; agrupamento: string; ordem: string; marcadores: string[] } {
    const marcadores = niveis.map((_, i) => `g${i + 1}`);
    const lidas = new Set(niveis.flatMap((n) => [...n.identidade, ...n.valores.map((v) => v.alias)]));
    const selecao = [...niveis.map((n, i) => `GROUPING(${tabela}.${n.marcador}) AS ${marcadores[i]}`), ...[...lidas].map((a) => `${tabela}.${a}`)];
    const conjuntos = niveis.map((_, i) => `(${[...new Set(niveis.slice(0, i + 1).flatMap((n) => n.todas))].map((a) => `${tabela}.${a}`).join(', ')})`);
    const agrupamento = ` GROUP BY GROUPING SETS (${[...conjuntos, '()'].join(', ')})`;
    // Pré-ordem: o grupo (GROUPING = 1 no nível de dentro) antes dos de dentro, e o total geral primeiro.
    const ordem = ` ORDER BY ${niveis.flatMap((n) => [`GROUPING(${tabela}.${n.marcador}) DESC`, ...n.ordem.map((o) => `${tabela}.${direcao(o)}`)]).join(', ')}`;
    return { selecao, agrupamento, ordem, marcadores };
  }

  // ─── Analítico ──────────────────────────────────────────────────────────────

  /**
   * Linhas do analítico na ordem estável: a página (LIMIT/OFFSET) ou, sem janela, todas (exportação, até o limite da
   * especificação). A janela da página fica dentro das N primeiras linhas: o chamador limita pelo total.
   */
  paginaAnalitica(janela: { limite: number; deslocamento: number } | null): ConsultaPagina {
    const m = new Montagem();
    const colunas = colunasDoResultado(this.spec).map((c) => {
      const g = this.spec.agrupamentos.find((x) => x.granularidade && chaveDoGrupo(x) === c.chave);
      return { chave: c.chave, alias: m.col(g ? this.chaveDeData(m, g) : this.exibicao(m, c.chave)) };
    });
    const ordem = this.ordemAnalitica(m, this.niveis(m, false));
    const de = this.from(m);
    const onde = this.onde(m, true);
    const limite = janela ? ` LIMIT ${m.p.add(janela.limite, 'int')} OFFSET ${m.p.add(janela.deslocamento, 'int')}` : this.spec.limite ? ` LIMIT ${m.p.add(this.spec.limite, 'int')}` : '';
    const sql = `SELECT ${m.lista()} FROM ${de}${onde} ORDER BY ${ordem.map(direcao).join(', ')}${limite}`;
    return { sql, valores: m.p.valores, colunas, totais: [] };
  }

  /**
   * Resumo do analítico numa consulta só: a contagem de linhas, os grupos de cada nível (GROUPING SETS, em pré-ordem)
   * com as linhas e os totais, e o total geral (o conjunto vazio). Com o limite da especificação, sobre as N primeiras.
   * Com os filtros do detalhe, os grupos e os totais são de todas as linhas e a contagem, só das que aparecem (o grupo
   * só com linhas que não aparecem fica com 0 linhas e os totais delas).
   */
  resumoAnalitico(): ConsultaGrupos {
    const m = new Montagem();
    const niveis = this.niveis(m);
    const entradas = this.entradas(m);
    const doDetalhe = this.doDetalhe;
    const visivel = doDetalhe.length ? m.col(`coalesce(${doDetalhe.map((f) => `(${this.condicao(m, f)})`).join(' AND ')}, false)`) : null;
    const contagem = `count(*)${visivel ? ` FILTER (WHERE b.${visivel})` : ''} AS n`;
    const de = this.from(m);
    const onde = this.onde(m);
    let base = `SELECT ${m.lista() || '1 AS c0'} FROM ${de}${onde}`;
    if (this.spec.limite) {
      const ordem = this.ordemAnalitica(m, niveis);
      base = `SELECT ${m.lista()} FROM ${de}${onde} ORDER BY ${ordem.map(direcao).join(', ')} LIMIT ${m.p.add(this.spec.limite, 'int')}`;
    }
    const agregados = entradas.map((e) => `${this.agregado(m, e)} AS ${e.alias}`);
    const totais = entradas.map((e) => ({ id: e.t.id, alias: e.alias }));
    if (niveis.length === 0) {
      const sql = `WITH b AS (${base}) SELECT ${[contagem, ...agregados].join(', ')} FROM b`;
      return { sql, valores: m.p.valores, leitura: { marcadores: [], niveis, linhas: 'n', totais } };
    }
    const g = this.gruposSql(niveis, 'b');
    const sql = `WITH b AS (${base}) SELECT ${[...g.selecao, contagem, ...agregados].join(', ')} FROM b${g.agrupamento}${g.ordem}`;
    return { sql, valores: m.p.valores, leitura: { marcadores: g.marcadores, niveis, linhas: 'n', totais } };
  }

  // ─── Sintético ──────────────────────────────────────────────────────────────

  /**
   * As CTEs do sintético: a base `b`, as folhas `la` (um grupo do último nível por linha, com os totais) e `l` (com os
   * derivados, para ordenar, e o limite da especificação). Com `incluirVazios` no último nível, as folhas vazias entram
   * para cada combinação dos níveis de fora que aparece (ou uma vez, sem nível de fora), com os totais 0.
   */
  private ctesFolhas(m: Montagem): { ctes: string; niveis: ColunasNivel[]; ordem: ItemOrdem[] } {
    const niveis = this.niveis(m);
    const entradas = this.entradas(m);
    const de = this.from(m);
    const onde = this.onde(m);
    const folha = niveis[niveis.length - 1]!;
    const fora = niveis.slice(0, -1);
    const colunasFolha = [...new Set(niveis.flatMap((n) => n.todas))];
    const agregados = entradas.map((e) => `${this.agregado(m, e)} AS ${e.alias}`);
    let la = `SELECT ${[...colunasFolha.map((c) => `b.${c}`), ...agregados].join(', ')} FROM b GROUP BY ${colunasFolha.map((c) => `b.${c}`).join(', ')}`;
    const g = this.spec.agrupamentos[niveis.length - 1]!;
    let extra = '';
    if (g.incluirVazios && g.granularidade) {
      if (!this.ctx.periodo) throw new Error('Grupos vazios sem período.');
      const chave = folha.identidade[0]!;
      const deFora = [...new Set(fora.flatMap((n) => n.todas))];
      const daFolha = colunasFolha.filter((c) => !deFora.includes(c) && c !== chave && c !== folha.marcador);
      const zero = (e: (typeof entradas)[number]) => e.t.funcao === 'contagem' || e.t.funcao === 'contagem_distinta' || e.t.funcao === 'soma';
      const baldes = m.p.add(baldesDoPeriodo(this.ctx.periodo, g.granularidade), 'text[]');
      const selecao = [
        ...deFora.map((c) => `p.${c}`),
        `k.v AS ${chave}`,
        `${String(niveis.length)} AS ${folha.marcador}`,
        ...daFolha.map((c) => `x.${c}`),
        ...entradas.map((e) => (zero(e) ? `coalesce(x.${e.alias}, 0) AS ${e.alias}` : `x.${e.alias}`)),
      ];
      const pais = deFora.length ? `(SELECT DISTINCT ${deFora.join(', ')} FROM la0) p` : '(SELECT 1 AS um) p';
      const junta = [...deFora.map((c) => `x.${c} IS NOT DISTINCT FROM p.${c}`), `x.${chave} = k.v`].join(' AND ');
      extra = `, la AS (SELECT ${selecao.join(', ')} FROM ${pais} CROSS JOIN unnest(${baldes}) AS k(v) LEFT JOIN la0 x ON ${junta})`;
      la = `la0 AS (${la})`;
    } else la = `la AS (${la})`;
    const derivados = this.spec.totalizadores.flatMap((t, i) => (t.funcao === 'derivado' ? [`${this.derivadoSql(t)} AS a${i}`] : []));
    const ordem = this.ordemFolhas(niveis);
    const limite = this.spec.limite ? ` ORDER BY ${ordem.map(direcao).join(', ')} LIMIT ${m.p.add(this.spec.limite, 'int')}` : '';
    const l = `l AS (SELECT ${['la.*', ...derivados].join(', ')} FROM la${limite})`;
    const ctes = `WITH b AS (SELECT ${m.lista()} FROM ${de}${onde}), ${la}${extra}, ${l}`;
    return { ctes, niveis, ordem };
  }

  /** Ordem das linhas do sintético: os níveis de fora, a ordenação (campo de grupo ou totalizador) e o último nível. */
  private ordemFolhas(niveis: ColunasNivel[]): ItemOrdem[] {
    const ultimo = this.spec.agrupamentos.length - 1;
    const meio = this.spec.ordenacao.flatMap((o): ItemOrdem[] => {
      const t = this.spec.totalizadores.findIndex((x) => x.id === o.campo);
      if (t >= 0) return [{ alias: `a${t}`, desc: o.direcao === 'desc' }];
      return this.spec.agrupamentos[ultimo]?.campo === o.campo ? niveis[ultimo]!.ordem : [];
    });
    return semRepetir([...niveis.slice(0, -1).flatMap((n) => n.ordem), ...meio, ...niveis[ultimo]!.ordem]);
  }

  /** Linhas do sintético (os grupos do último nível): a página ou, sem janela, todas. */
  paginaSintetica(janela: { limite: number; deslocamento: number } | null): ConsultaPagina {
    const m = new Montagem();
    const { ctes, niveis, ordem } = this.ctesFolhas(m);
    const limite = janela ? ` LIMIT ${m.p.add(janela.limite, 'int')} OFFSET ${m.p.add(janela.deslocamento, 'int')}` : '';
    const sql = `${ctes} SELECT * FROM l ORDER BY ${ordem.map(direcao).join(', ')}${limite}`;
    const porChave = new Map(niveis.flatMap((n) => n.valores.map((v) => [v.chave, v.alias] as const)));
    const colunas = colunasDoResultado(this.spec)
      .filter((c) => c.origem === 'grupo')
      .map((c) => {
        const alias = porChave.get(c.chave);
        if (!alias) throw new Error(`Coluna de grupo sem valor: ${c.chave}`);
        return { chave: c.chave, alias };
      });
    return { sql, valores: m.p.valores, colunas, totais: this.simples.map((s) => ({ id: s.t.id, alias: s.alias })) };
  }

  /**
   * Quantas linhas (folhas) o sintético tem e quantas há em cada grupo de fora (GROUPING SETS sobre as folhas, já com
   * os vazios e o limite). A linha do conjunto vazio é o total de linhas.
   */
  estruturaSintetica(): ConsultaGrupos {
    const m = new Montagem();
    const { ctes, niveis } = this.ctesFolhas(m);
    const fora = niveis.slice(0, -1);
    if (fora.length === 0) return { sql: `${ctes} SELECT count(*) AS n FROM l`, valores: m.p.valores, leitura: { marcadores: [], niveis: [], linhas: 'n', totais: [] } };
    const g = this.gruposSql(fora, 'l');
    const sql = `${ctes} SELECT ${[...g.selecao, 'count(*) AS n'].join(', ')} FROM l${g.agrupamento}${g.ordem}`;
    return { sql, valores: m.p.valores, leitura: { marcadores: g.marcadores, niveis: fora, linhas: 'n', totais: [] } };
  }

  /**
   * Totais do sintético sobre as linhas da base: os grupos de fora (subtotais) e o total geral. Com o limite da
   * especificação, só as linhas das folhas que entram.
   */
  totaisSinteticos(): ConsultaGrupos {
    const m = new Montagem();
    const temFolhas = this.spec.agrupamentos.length > 0;
    let ctes: string;
    let niveis: ColunasNivel[];
    let filtro = '';
    if (temFolhas && this.spec.limite) {
      const f = this.ctesFolhas(m);
      ctes = f.ctes;
      niveis = f.niveis;
      const folha = [...new Set(niveis.flatMap((n) => n.identidade))];
      filtro = ` WHERE EXISTS (SELECT 1 FROM l WHERE ${folha.map((c) => `l.${c} IS NOT DISTINCT FROM b.${c}`).join(' AND ')})`;
    } else {
      niveis = this.niveis(m);
      this.entradas(m);
      const de = this.from(m);
      const onde = this.onde(m);
      ctes = `WITH b AS (SELECT ${m.lista() || '1 AS c0'} FROM ${de}${onde})`;
    }
    const entradas = this.entradas(m);
    const agregados = entradas.map((e) => `${this.agregado(m, e)} AS ${e.alias}`);
    const totais = entradas.map((e) => ({ id: e.t.id, alias: e.alias }));
    const fora = niveis.slice(0, -1);
    if (fora.length === 0) return { sql: `${ctes} SELECT ${agregados.join(', ') || 'count(*) AS n'} FROM b${filtro}`, valores: m.p.valores, leitura: { marcadores: [], niveis: [], linhas: null, totais } };
    const g = this.gruposSql(fora, 'b');
    const sql = `${ctes} SELECT ${[...g.selecao, ...agregados].join(', ')} FROM b${filtro}${g.agrupamento}${g.ordem}`;
    return { sql, valores: m.p.valores, leitura: { marcadores: g.marcadores, niveis: fora, linhas: null, totais } };
  }
}
