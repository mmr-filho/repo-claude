import {
  ARIDADE_OPERADOR,
  campoDaFonte,
  fonteDoCatalogo,
  FUNCOES_POR_TIPO,
  FUNCOES_TOTALIZADOR,
  LIMITES_RELATORIO,
  normalizarEspecificacao,
  PERIODOS_RAPIDOS,
  rotuloTotalizador,
  TOTALIZADOR_QUANTIDADE,
  tipoDoTotalizador,
  validarEspecificacao,
  VERSAO_ESPECIFICACAO,
  type CampoCatalogo,
  type ChavesDoCatalogo,
  type DirecaoOrdenacao,
  type EspecificacaoNormalizada,
  type EspecificacaoRelatorio,
  type ErroEspecificacao,
  type FiltroRelatorio,
  type FonteCatalogo,
  type FonteRelatorio,
  type FuncaoTotalizador,
  type Granularidade,
  type ModoRelatorio,
  type OperacaoDerivada,
  type Operador,
  type PeriodoRelatorio,
  type ResultadoValidacao,
  type TotalizadorNormalizado,
  type UnidadePeriodo,
  type ValorFiltro,
} from '@omnisaude/shared/relatorios';

/*
 * Estado do construtor de relatórios e a ida e a volta para a especificação do contrato. A tela guarda o texto como a
 * pessoa digitou (número com vírgula, vários valores separados por ";"); `especificacaoDoEstado` converte pelo tipo do
 * campo, e as listas do estado ficam na mesma ordem das da especificação, para o caminho de cada erro de
 * `validarEspecificacao` ("filtros.1.valores.0") apontar o campo da tela.
 */

type FonteDoConstrutor = Pick<FonteCatalogo, 'chave' | 'rotulo' | 'campos' | 'campoPeriodo' | 'camposPeriodo' | 'periodoObrigatorio'>;

export interface FiltroTela {
  uid: string;
  campo: string;
  operador: Operador;
  /**
   * Valores como digitados: "entre", o inicial e o final; enumeração, referência e sim ou não, os escolhidos; texto,
   * código e número com "é", "contém"..., um texto só, com os valores separados por ";".
   */
  valores: string[];
}

export type PeriodoTela = { tipo: 'nenhum'; campo: string } | { tipo: 'relativo'; campo: string; unidade: UnidadePeriodo; de: number; ate: number } | { tipo: 'absoluto'; campo: string; de: string; ate: string };

export interface ColunaTela {
  uid: string;
  campo: string;
  rotulo: string;
}

export interface GrupoTela {
  uid: string;
  campo: string;
  granularidade: Granularidade;
  exibir: string[];
  rotulo: string;
  incluirVazios: boolean;
}

export interface TotalizadorTela {
  uid: string;
  id: string;
  funcao: FuncaoTotalizador;
  campo: string;
  condicoes: FiltroTela[];
  operacao: OperacaoDerivada;
  operandos: [string, string];
  rotulo: string;
  /** Vazio: o padrão do contrato (0 nas contagens, 2 na média e no percentual). */
  casasDecimais: string;
}

export interface OrdemTela {
  uid: string;
  campo: string;
  direcao: DirecaoOrdenacao;
}

export interface EstadoConstrutor {
  fonte: string;
  titulo: string;
  modo: ModoRelatorio;
  colunas: ColunaTela[];
  filtros: FiltroTela[];
  /**
   * As linhas que aparecem no detalhe (as outras contam só nos grupos e nos totais). A tela não cria: mostra, mantém
   * ao salvar e deixa tirar os que vêm de um modelo ou de uma execução (os relatórios fixos usam).
   */
  filtrosDoDetalhe: FiltroTela[];
  periodo: PeriodoTela;
  agrupamentos: GrupoTela[];
  totalizadores: TotalizadorTela[];
  subtotais: boolean;
  totalGeral: boolean;
  ordenacao: OrdemTela[];
  /** Limite de linhas como digitado (vazio: sem limite). */
  limite: string;
}

let sequencia = 0;
/** Chave estável de cada item da lista (React e o "já mexeu" da validação). */
export const novoUid = (prefixo = 'i') => `${prefixo}${++sequencia}`;

const temporal = (c: Pick<CampoCatalogo, 'tipo'> | undefined) => c?.tipo === 'data' || c?.tipo === 'data_hora';

// ─── Campos de cada parte do construtor ───────────────────────────────────────

export const camposDeFiltro = (fonte: Pick<FonteCatalogo, 'campos'>) => fonte.campos.filter((c) => c.operadores.length > 0);
export const camposDeGrupo = (fonte: Pick<FonteCatalogo, 'campos'>) => fonte.campos.filter((c) => c.agrupa);
export const camposDoTotal = (fonte: Pick<FonteCatalogo, 'campos'>, funcao: FuncaoTotalizador) => fonte.campos.filter((c) => c.totaliza && FUNCOES_POR_TIPO[c.tipo].includes(funcao));
/** Campos de data aceitos no período que o papel vê. */
export const camposDePeriodo = (fonte: Pick<FonteCatalogo, 'campos' | 'camposPeriodo'>) => fonte.camposPeriodo.map((c) => campoDaFonte(fonte, c)).filter((c): c is CampoCatalogo => !!c);

// ─── Grupos de campos ─────────────────────────────────────────────────────────

/**
 * Grupo do campo nas listas do construtor (colunas, filtros, grupos, totais e ordem): as fontes têm de 24 a 63 campos, e
 * os grupos ajudam a achar. O catálogo não tem seção; o grupo sai das convenções dele (RELATORIOS.md, "Campos
 * repetidos"): a sensibilidade, a chave, a lista de opções e o tipo.
 */
export type GrupoDeCampo = 'registro' | 'datas' | 'unidades' | 'equipe' | 'paciente' | 'clinico';

const ORDEM_DOS_GRUPOS: readonly GrupoDeCampo[] = ['registro', 'datas', 'unidades', 'equipe', 'paciente', 'clinico'];

/** O grupo dos campos do próprio registro (o que a linha é) tem o nome da fonte no singular. */
const ROTULO_DO_REGISTRO: Record<FonteRelatorio, string> = {
  pessoas: 'Pessoa',
  agendamentos: 'Agendamento',
  remarcacoes: 'Remarcação',
  vagas: 'Agenda e vagas',
  atendimentos: 'Atendimento',
  referencias: 'Encaminhamento',
  encaminhamentos: 'Solicitação',
  conferencia: 'Agenda e atendimento',
};

const ROTULOS_DOS_GRUPOS: Record<Exclude<GrupoDeCampo, 'registro'>, string> = {
  datas: 'Datas e prazos',
  unidades: 'Unidades',
  equipe: 'Profissionais e usuários',
  paciente: 'Paciente',
  clinico: 'Dados clínicos',
};

type CampoDoGrupo = Pick<CampoCatalogo, 'chave' | 'tipo' | 'sensibilidade' | 'lista' | 'unidadeMedida'>;

/**
 * O grupo de um campo. `pessoas`: as chaves dos campos de profissional e de usuário da fonte ("marcado_por"), para os
 * campos que os acompanham ("marcado_por_cpf", "profissional_codigo") irem junto.
 */
export function grupoDoCampo(c: CampoDoGrupo, pessoas: ReadonlySet<string>): GrupoDeCampo {
  if (c.sensibilidade === 'clinico') return 'clinico';
  if (c.chave === 'paciente' || c.chave.startsWith('paciente_') || c.chave === 'prontuario') return 'paciente';
  if (c.chave.startsWith('unidade') || c.lista === 'unidades' || c.lista === 'unidades_solicitantes') return 'unidades';
  if (c.lista === 'profissionais' || c.lista === 'usuarios' || c.chave.startsWith('cbo_') || [...pessoas].some((p) => c.chave.startsWith(`${p}_`))) return 'equipe';
  if (c.tipo === 'data' || c.tipo === 'data_hora' || c.tipo === 'hora' || c.chave === 'dia_semana' || (c.tipo === 'numero' && (c.unidadeMedida === 'dias' || c.unidadeMedida === 'min'))) return 'datas';
  return 'registro';
}

export interface GrupoDeCampos<C> {
  grupo: GrupoDeCampo;
  rotulo: string;
  campos: C[];
}

/** Os campos em grupos, na ordem fixa dos grupos e, dentro de cada um, na ordem do catálogo (o grupo vazio não sai). */
export function gruposDeCampos<C extends CampoDoGrupo>(campos: readonly C[], fonte: string): GrupoDeCampos<C>[] {
  const completa = fonteDoCatalogo(fonte);
  const pessoas = new Set((completa?.campos ?? campos).filter((c) => c.lista === 'profissionais' || c.lista === 'usuarios').map((c) => c.chave));
  const porGrupo = new Map<GrupoDeCampo, C[]>();
  for (const c of campos) {
    const g = grupoDoCampo(c, pessoas);
    porGrupo.set(g, [...(porGrupo.get(g) ?? []), c]);
  }
  return ORDEM_DOS_GRUPOS.flatMap((grupo) => {
    const doGrupo = porGrupo.get(grupo);
    if (!doGrupo) return [];
    const rotulo = grupo === 'registro' ? (ROTULO_DO_REGISTRO[fonte as FonteRelatorio] ?? completa?.rotulo ?? 'Registro') : ROTULOS_DOS_GRUPOS[grupo];
    return [{ grupo, rotulo, campos: doGrupo }];
  });
}

/** Opção de seletor com o grupo (a tela põe em `optgroup` quando há mais de um). */
export interface OpcaoDoSeletor {
  valor: string;
  rotulo: string;
  grupo?: string;
}

/** As opções de um seletor de campo, na ordem dos grupos. */
export function opcoesDeCampos(campos: readonly (CampoDoGrupo & Pick<CampoCatalogo, 'rotulo'>)[], fonte: string): OpcaoDoSeletor[] {
  return gruposDeCampos(campos, fonte).flatMap((g) => g.campos.map((c) => ({ valor: c.chave, rotulo: c.rotulo, grupo: g.rotulo })));
}

/** Funções de totalizador que a fonte permite (a contagem sempre; o cálculo pede dois totais numéricos). */
export function funcoesDisponiveis(fonte: Pick<FonteCatalogo, 'campos'>): FuncaoTotalizador[] {
  return FUNCOES_TOTALIZADOR.filter((f) => f === 'contagem' || f === 'derivado' || camposDoTotal(fonte, f).length > 0);
}

/**
 * Opções de ordenação: no analítico, os campos que ordenam (em grupos); no sintético, os campos dos grupos e os
 * totalizadores.
 */
export function opcoesDeOrdem(e: Pick<EstadoConstrutor, 'modo' | 'agrupamentos' | 'totalizadores'>, fonte: Pick<FonteCatalogo, 'chave' | 'campos'>): OpcaoDoSeletor[] {
  if (e.modo === 'analitico')
    return opcoesDeCampos(
      fonte.campos.filter((c) => c.ordena),
      fonte.chave,
    );
  const grupos = e.agrupamentos.map((g) => ({ valor: g.campo, rotulo: campoDaFonte(fonte, g.campo)?.rotulo ?? g.campo }));
  const totais = e.totalizadores.length
    ? e.totalizadores.map((t) => ({ valor: t.id, rotulo: t.rotulo.trim() || rotuloPadraoDoTotal(t, e.totalizadores, fonte) }))
    : [{ valor: TOTALIZADOR_QUANTIDADE.id, rotulo: TOTALIZADOR_QUANTIDADE.rotulo ?? 'Quantidade' }];
  return [...grupos, ...totais];
}

// ─── Valores dos filtros ──────────────────────────────────────────────────────

/** Como a tela pede o valor do filtro. */
export type EditorValor = 'nenhum' | 'um' | 'dois' | 'opcoes' | 'sim_nao' | 'texto_lista';

export function editorDoFiltro(campo: Pick<CampoCatalogo, 'tipo'>, operador: Operador): EditorValor {
  const aridade = ARIDADE_OPERADOR[operador];
  if (aridade === 'nenhum') return 'nenhum';
  if (aridade === 'dois') return 'dois';
  if (aridade === 'um') return 'um';
  if (campo.tipo === 'enumeracao' || campo.tipo === 'referencia') return 'opcoes';
  if (campo.tipo === 'booleano') return 'sim_nao';
  if (campo.tipo === 'data' || campo.tipo === 'data_hora' || campo.tipo === 'hora') return 'um';
  return 'texto_lista';
}

/** Valores iniciais do editor (um texto vazio por caixa). */
function valoresIniciais(editor: EditorValor): string[] {
  return editor === 'dois' ? ['', ''] : editor === 'um' || editor === 'texto_lista' ? [''] : [];
}

/**
 * Número digitado no padrão brasileiro ("1.234,5", "12,5", "12.5"); o que não é número volta como texto, para a
 * validação dizer "informe um número" no campo.
 */
export function numeroDoTexto(texto: string): number | string {
  const t = texto.trim().replace(/\s/g, '');
  if (!t) return '';
  const normal = t.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t;
  return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : texto.trim();
}

export const textoDoNumero = (n: number) => String(n).replace('.', ',');

/** Valores do filtro para a especificação, pelo tipo do campo (vazio fica de fora, menos no "entre", que marca a caixa). */
export function valoresDoFiltro(campo: Pick<CampoCatalogo, 'tipo'>, operador: Operador, valores: readonly string[]): ValorFiltro[] {
  const editor = editorDoFiltro(campo, operador);
  if (editor === 'nenhum') return [];
  const converter = (v: string): ValorFiltro => {
    if (campo.tipo === 'numero') return numeroDoTexto(v);
    if (campo.tipo === 'booleano') return v === 'true' ? true : v === 'false' ? false : v;
    return v.trim();
  };
  if (editor === 'dois') {
    const [a = '', b = ''] = valores;
    return a.trim() || b.trim() ? [converter(a), converter(b)] : [];
  }
  const brutos = editor === 'texto_lista' ? (valores[0] ?? '').split(';') : valores;
  return brutos
    .map((v) => v.trim())
    .filter(Boolean)
    .map(converter);
}

/** Volta: os valores da especificação como a tela mostra. */
export function textosDoFiltro(campo: Pick<CampoCatalogo, 'tipo'> | undefined, operador: Operador, valores: readonly ValorFiltro[]): string[] {
  const texto = (v: ValorFiltro) => (typeof v === 'number' ? textoDoNumero(v) : String(v));
  if (!campo) return valores.map(texto);
  const editor = editorDoFiltro(campo, operador);
  if (editor === 'texto_lista') return [valores.map(texto).join('; ')];
  if (editor === 'dois') return [texto(valores[0] ?? ''), texto(valores[1] ?? '')];
  if (editor === 'um') return [valores[0] === undefined ? '' : texto(valores[0])];
  return valores.map(texto);
}

/**
 * Opções da enumeração no filtro: as do catálogo e, quando o campo tem lista na API (o tipo de vaga: os tipos da
 * instituição), as do cadastro que o catálogo não traz, com o nome cadastrado.
 */
export function opcoesDaEnumeracao(campo: Pick<CampoCatalogo, 'valores'>, cadastro: readonly { valor: string; rotulo: string }[] = []): { valor: string; rotulo: string }[] {
  const doCatalogo = (campo.valores ?? []).map((v) => ({ valor: v.valor, rotulo: v.rotulo }));
  const conhecidos = new Set(doCatalogo.map((o) => o.valor));
  return [...doCatalogo, ...cadastro.filter((o) => !conhecidos.has(o.valor)).map((o) => ({ valor: o.valor, rotulo: o.rotulo }))];
}

export function novoFiltro(campo: CampoCatalogo): FiltroTela {
  const operador = campo.operadores[0] ?? 'igual';
  return { uid: novoUid('f'), campo: campo.chave, operador, valores: valoresIniciais(editorDoFiltro(campo, operador)) };
}

/** Troca o campo do filtro: o operador fica se o campo novo aceitar; os valores recomeçam. */
export function filtroComCampo(f: FiltroTela, campo: CampoCatalogo): FiltroTela {
  const operador = campo.operadores.includes(f.operador) ? f.operador : (campo.operadores[0] ?? 'igual');
  return { ...f, campo: campo.chave, operador, valores: valoresIniciais(editorDoFiltro(campo, operador)) };
}

/** Troca o operador: os valores ficam quando o jeito de pedir não muda ("é" para "não é"). */
export function filtroComOperador(f: FiltroTela, campo: Pick<CampoCatalogo, 'tipo'>, operador: Operador): FiltroTela {
  const antes = editorDoFiltro(campo, f.operador);
  const depois = editorDoFiltro(campo, operador);
  return { ...f, operador, valores: antes === depois ? f.valores : valoresIniciais(depois) };
}

// ─── Período ──────────────────────────────────────────────────────────────────

export function periodoDaTela(p: PeriodoTela): PeriodoRelatorio | null {
  if (p.tipo === 'nenhum') return null;
  if (p.tipo === 'relativo') return { tipo: 'relativo', campo: p.campo || null, unidade: p.unidade, de: p.de, ate: p.ate };
  return { tipo: 'absoluto', campo: p.campo || null, de: p.de, ate: p.ate };
}

/** Período de um atalho de PERIODOS_RAPIDOS no campo dado. */
export function periodoDoAtalho(chave: string, campo: string): PeriodoTela | null {
  const atalho = PERIODOS_RAPIDOS.find((a) => a.chave === chave);
  return atalho ? { tipo: 'relativo', campo, unidade: atalho.periodo.unidade, de: atalho.periodo.de, ate: atalho.periodo.ate } : null;
}

// ─── Totalizadores ────────────────────────────────────────────────────────────

/** Próximo identificador livre ("t1", "t2"...): letras minúsculas e números, como o contrato pede. */
export function proximoIdTotalizador(existentes: readonly string[]): string {
  for (let n = 1; ; n++) if (!existentes.includes(`t${n}`)) return `t${n}`;
}

const comoNormalizado = (t: TotalizadorTela): TotalizadorNormalizado => ({
  id: t.id,
  funcao: t.funcao,
  campo: t.funcao === 'contagem' || t.funcao === 'derivado' ? null : t.campo || null,
  condicoes: [],
  operacao: t.funcao === 'derivado' ? t.operacao : null,
  operandos: t.funcao === 'derivado' ? [...t.operandos] : [],
  rotulo: null,
  casasDecimais: null,
});

/** Rótulo que o total recebe sem rótulo próprio ("Quantidade", "Total de cotas"), para o marcador do campo. */
export function rotuloPadraoDoTotal(t: TotalizadorTela, todos: readonly TotalizadorTela[], fonte: Pick<FonteCatalogo, 'campos'> | undefined): string {
  return rotuloTotalizador(comoNormalizado(t), fonte, todos.map(comoNormalizado));
}

/** Totais que entram no cálculo: os simples e numéricos (o menor e o maior de data ou hora não entram). */
export function totaisDoCalculo(todos: readonly TotalizadorTela[], fonte: Pick<FonteCatalogo, 'campos'> | undefined, exceto?: string): TotalizadorTela[] {
  return todos.filter((t) => t.uid !== exceto && t.funcao !== 'derivado' && tipoDoTotalizador(comoNormalizado(t), fonte) === 'numero');
}

export function novoTotalizador(todos: readonly TotalizadorTela[]): TotalizadorTela {
  return { uid: novoUid('t'), id: proximoIdTotalizador(todos.map((t) => t.id)), funcao: 'contagem', campo: '', condicoes: [], operacao: 'subtracao', operandos: ['', ''], rotulo: '', casasDecimais: '' };
}

/** Troca a função: o campo fica se servir para ela; o cálculo começa com os dois primeiros totais numéricos. */
export function totalComFuncao(t: TotalizadorTela, funcao: FuncaoTotalizador, todos: readonly TotalizadorTela[], fonte: Pick<FonteCatalogo, 'campos'>): TotalizadorTela {
  if (funcao === 'contagem') return { ...t, funcao, campo: '' };
  if (funcao === 'derivado') {
    const [a, b] = totaisDoCalculo(todos, fonte, t.uid);
    return { ...t, funcao, campo: '', condicoes: [], operandos: [t.operandos[0] || a?.id || '', t.operandos[1] || b?.id || ''] };
  }
  const validos = camposDoTotal(fonte, funcao);
  return { ...t, funcao, campo: validos.some((c) => c.chave === t.campo) ? t.campo : (validos[0]?.chave ?? '') };
}

// ─── Estado ↔ especificação ───────────────────────────────────────────────────

/** Os grupos vazios só existem no agrupamento pela data do período (o contrato recusa nos outros). */
export function podeIncluirVazios(g: Pick<GrupoTela, 'campo'>, periodo: PeriodoTela, fonte: Pick<FonteCatalogo, 'campos'> | undefined): boolean {
  return periodo.tipo !== 'nenhum' && periodo.campo === g.campo && temporal(campoDaFonte(fonte, g.campo));
}

/** Estado novo de uma fonte: as colunas padrão do catálogo e, se a fonte pede período, "Este mês". */
export function estadoInicial(fonte: FonteDoConstrutor): EstadoConstrutor {
  const padrao = fonte.campos.filter((c) => c.padrao);
  const colunas = (padrao.length ? padrao : fonte.campos.slice(0, 4)).map((c) => ({ uid: novoUid('c'), campo: c.chave, rotulo: '' }));
  const campoPeriodo = camposDePeriodo(fonte).some((c) => c.chave === fonte.campoPeriodo) ? fonte.campoPeriodo : (camposDePeriodo(fonte)[0]?.chave ?? fonte.campoPeriodo);
  const periodo: PeriodoTela = fonte.periodoObrigatorio ? (periodoDoAtalho('este_mes', campoPeriodo) as PeriodoTela) : { tipo: 'nenhum', campo: campoPeriodo };
  return {
    fonte: fonte.chave,
    titulo: fonte.rotulo,
    modo: 'analitico',
    colunas,
    filtros: [],
    filtrosDoDetalhe: [],
    periodo,
    agrupamentos: [],
    totalizadores: [],
    subtotais: true,
    totalGeral: true,
    ordenacao: [],
    limite: '',
  };
}

/** Limite digitado: vazio é sem limite; o resto precisa ser um inteiro (a validação local diz). */
function limiteDoTexto(texto: string): number | null {
  const t = texto.trim().replace(/\./g, '');
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** A especificação (versão 1) do que está na tela. */
export function especificacaoDoEstado(e: EstadoConstrutor, fonte: Pick<FonteCatalogo, 'campos'> | undefined): EspecificacaoRelatorio {
  const filtro = (f: FiltroTela): FiltroRelatorio => {
    const c = campoDaFonte(fonte, f.campo);
    return { campo: f.campo, operador: f.operador, valores: c ? valoresDoFiltro(c, f.operador, f.valores) : f.valores.filter((v) => v.trim()) };
  };
  const rotulo = (texto: string) => texto.trim() || null;
  return {
    v: VERSAO_ESPECIFICACAO,
    fonte: e.fonte,
    modo: e.modo,
    colunas: e.modo === 'sintetico' ? [] : e.colunas.map((c) => ({ campo: c.campo, rotulo: rotulo(c.rotulo) })),
    filtros: e.filtros.map(filtro),
    // Só quando há: sem eles, a especificação fica igual à de antes (o modelo salvo não muda à toa).
    ...(e.filtrosDoDetalhe.length ? { filtrosDoDetalhe: e.filtrosDoDetalhe.map(filtro) } : {}),
    periodo: periodoDaTela(e.periodo),
    agrupamentos: e.agrupamentos.map((g) => {
      const data = temporal(campoDaFonte(fonte, g.campo));
      return {
        campo: g.campo,
        granularidade: data ? g.granularidade : null,
        exibir: [...g.exibir],
        rotulo: rotulo(g.rotulo),
        incluirVazios: data && g.incluirVazios && podeIncluirVazios(g, e.periodo, fonte) ? true : null,
      };
    }),
    totalizadores: e.totalizadores.map((t) => {
      const casasDecimais = t.casasDecimais === '' ? null : Number(t.casasDecimais);
      if (t.funcao === 'derivado') return { id: t.id, funcao: t.funcao, campo: null, condicoes: null, operacao: t.operacao, operandos: [...t.operandos], rotulo: rotulo(t.rotulo), casasDecimais };
      return { id: t.id, funcao: t.funcao, campo: t.funcao === 'contagem' ? null : t.campo || null, condicoes: t.condicoes.map(filtro), operacao: null, operandos: null, rotulo: rotulo(t.rotulo), casasDecimais };
    }),
    subtotais: e.agrupamentos.length ? e.subtotais : null,
    totalGeral: e.totalGeral,
    ordenacao: e.ordenacao.map((o) => ({ campo: o.campo, direcao: o.direcao })),
    limite: limiteDoTexto(e.limite),
  };
}

/** Estado da tela a partir de uma especificação (modelo salvo para alterar, execução do histórico para repetir). */
export function estadoDaEspecificacao(spec: EspecificacaoRelatorio | EspecificacaoNormalizada, fonte: Pick<FonteCatalogo, 'campos' | 'campoPeriodo'> | undefined, titulo: string): EstadoConstrutor {
  const filtro = (f: { campo: string; operador: Operador; valores?: readonly ValorFiltro[] | null }): FiltroTela => ({
    uid: novoUid('f'),
    campo: f.campo,
    operador: f.operador,
    valores: textosDoFiltro(campoDaFonte(fonte, f.campo), f.operador, f.valores ?? []),
  });
  const p = spec.periodo;
  const campoPeriodo = p?.campo || fonte?.campoPeriodo || '';
  const periodo: PeriodoTela = !p
    ? { tipo: 'nenhum', campo: fonte?.campoPeriodo ?? '' }
    : p.tipo === 'relativo'
      ? { tipo: 'relativo', campo: campoPeriodo, unidade: p.unidade, de: p.de, ate: p.ate }
      : { tipo: 'absoluto', campo: campoPeriodo, de: p.de, ate: p.ate };
  const agrupamentos = (spec.agrupamentos ?? []).map(
    (g): GrupoTela => ({ uid: novoUid('g'), campo: g.campo, granularidade: g.granularidade ?? 'dia', exibir: [...(g.exibir ?? [])], rotulo: g.rotulo ?? '', incluirVazios: !!g.incluirVazios }),
  );
  return {
    fonte: spec.fonte,
    titulo,
    modo: spec.modo ?? 'analitico',
    colunas: (spec.colunas ?? []).map((c) => ({ uid: novoUid('c'), campo: c.campo, rotulo: c.rotulo ?? '' })),
    filtros: (spec.filtros ?? []).map(filtro),
    filtrosDoDetalhe: (spec.filtrosDoDetalhe ?? []).map(filtro),
    periodo,
    agrupamentos,
    totalizadores: (spec.totalizadores ?? []).map((t) => ({
      uid: novoUid('t'),
      id: t.id,
      funcao: t.funcao,
      campo: t.campo ?? '',
      condicoes: (t.condicoes ?? []).map(filtro),
      operacao: t.operacao ?? 'subtracao',
      operandos: [t.operandos?.[0] ?? '', t.operandos?.[1] ?? ''],
      rotulo: t.rotulo ?? '',
      casasDecimais: t.casasDecimais == null ? '' : String(t.casasDecimais),
    })),
    subtotais: spec.subtotais ?? true,
    totalGeral: spec.totalGeral ?? true,
    ordenacao: (spec.ordenacao ?? []).map((o) => ({ uid: novoUid('o'), campo: o.campo, direcao: o.direcao ?? 'asc' })),
    limite: spec.limite == null ? '' : String(spec.limite),
  };
}

// ─── Validação em tempo real ──────────────────────────────────────────────────

/** O que o contrato não confere (o título vai no pedido, fora da especificação; o limite chega digitado). */
export function errosLocais(e: Pick<EstadoConstrutor, 'titulo' | 'limite'>): ErroEspecificacao[] {
  const erros: ErroEspecificacao[] = [];
  if (e.titulo.trim().length > LIMITES_RELATORIO.titulo) erros.push({ codigo: 'ROTULO_INVALIDO', caminho: 'titulo', mensagem: `O título vai até ${LIMITES_RELATORIO.titulo} caracteres.` });
  const limite = e.limite.trim().replace(/\./g, '');
  if (limite && !/^\d+$/.test(limite)) erros.push({ codigo: 'LIMITE_INVALIDO', caminho: 'limite', mensagem: 'Informe o número de linhas, sem vírgula (ou deixe em branco).' });
  return erros;
}

export interface Conferencia {
  especificacao: EspecificacaoRelatorio;
  resultado: ResultadoValidacao;
  /** Todos os erros (os do contrato e os locais), com o caminho. */
  erros: ErroEspecificacao[];
  /** A especificação normalizada, quando está tudo certo. */
  normalizada: EspecificacaoNormalizada | null;
  avisos: string[];
}

/**
 * Confere o construtor como a API confere (`validarEspecificacao` com o catálogo do usuário, o hoje e as chaves da
 * instituição: a fonte desligada dá a mensagem da chave, não a de falta de acesso).
 */
export function conferirConstrutor(e: EstadoConstrutor, fontes: readonly FonteCatalogo[], hoje: string, chaves?: ChavesDoCatalogo): Conferencia {
  const fonte = fontes.find((f) => f.chave === e.fonte);
  const especificacao = especificacaoDoEstado(e, fonte);
  const locais = errosLocais(e);
  if (!e.fonte) {
    const erros: ErroEspecificacao[] = [{ codigo: 'FONTE_DESCONHECIDA', caminho: 'fonte', mensagem: 'Escolha a fonte de dados.' }];
    return { especificacao, resultado: { ok: false, erros }, erros: [...erros, ...locais], normalizada: null, avisos: [] };
  }
  const resultado = validarEspecificacao(especificacao, fontes, { hoje, chaves });
  const erros = [...(resultado.ok ? [] : resultado.erros.map((x) => comoNaTela(x, e))), ...locais];
  return { especificacao, resultado, erros, normalizada: resultado.ok && !locais.length ? resultado.especificacao : null, avisos: resultado.ok ? resultado.avisos : [] };
}

/**
 * A mensagem do contrato para o que a tela deixou em branco fala do valor ("Totalizador desconhecido: .", "Data inicial
 * inválida"); na tela, o campo vazio pede para escolher ou informar. O código e o caminho ficam os mesmos.
 */
function comoNaTela(x: ErroEspecificacao, e: EstadoConstrutor): ErroEspecificacao {
  const operando = /^totalizadores\.(\d+)\.operandos\.([01])$/.exec(x.caminho);
  if (operando && !e.totalizadores[Number(operando[1])]?.operandos[Number(operando[2])]) return { ...x, mensagem: 'Escolha o total do cálculo.' };
  if (e.periodo.tipo === 'absoluto' && x.caminho === 'periodo.de' && !e.periodo.de) return { ...x, mensagem: 'Informe a data inicial.' };
  if (e.periodo.tipo === 'absoluto' && x.caminho === 'periodo.ate' && !e.periodo.ate) return { ...x, mensagem: 'Informe a data final.' };
  return x;
}

/** A especificação mudou (compara as normalizadas: a ordem das chaves e os nulos não contam). */
export function especificacaoMudou(a: EspecificacaoRelatorio | EspecificacaoNormalizada | null | undefined, b: EspecificacaoRelatorio | EspecificacaoNormalizada | null | undefined): boolean {
  if (!a || !b) return a !== b;
  try {
    return JSON.stringify(normalizarEspecificacao(a as EspecificacaoRelatorio)) !== JSON.stringify(normalizarEspecificacao(b as EspecificacaoRelatorio));
  } catch {
    return true;
  }
}

// ─── Erros no campo ───────────────────────────────────────────────────────────

/** Erros por caminho (o mesmo caminho pode ter mais de um). */
export function mapaDeErros(erros: readonly ErroEspecificacao[]): Map<string, string[]> {
  const mapa = new Map<string, string[]>();
  for (const e of erros) mapa.set(e.caminho, [...(mapa.get(e.caminho) ?? []), e.mensagem]);
  return mapa;
}

/** Primeiro erro de um caminho ou dos caminhos de dentro dele ("filtros.0" pega "filtros.0.valores.1"). */
export function erroDoCaminho(mapa: ReadonlyMap<string, readonly string[]>, caminho: string, exato = false): string | undefined {
  const direto = mapa.get(caminho)?.[0];
  if (direto || exato) return direto;
  for (const [c, m] of mapa) if (c.startsWith(`${caminho}.`)) return m[0];
  return undefined;
}

/**
 * Mensagem para mostrar debaixo do campo: sem o rótulo do campo na frente (o rótulo já está em cima) e sem o formato
 * técnico da data (a tela usa o seletor de data).
 */
export function mensagemNoCampo(mensagem: string, rotulo?: string): string {
  let m = mensagem;
  if (rotulo && m.startsWith(`${rotulo}: `)) m = m.slice(rotulo.length + 2);
  m = m.replace(' no formato AAAA-MM-DD', '').replace(' (use AAAA-MM-DD)', '');
  return m.charAt(0).toUpperCase() + m.slice(1);
}

/** Bloco da tela de um caminho ("filtro:f3", "periodo"): o erro aparece depois que a pessoa mexe no bloco. */
export function blocoDoCaminho(caminho: string, e: Pick<EstadoConstrutor, 'colunas' | 'filtros' | 'filtrosDoDetalhe' | 'agrupamentos' | 'totalizadores' | 'ordenacao'>): string {
  const [raiz, indice] = caminho.split('.');
  const i = Number(indice);
  const uid = (lista: readonly { uid: string }[]) => (Number.isInteger(i) ? lista[i]?.uid : undefined);
  switch (raiz) {
    case 'colunas':
      return uid(e.colunas) ? `coluna:${uid(e.colunas)}` : 'colunas';
    case 'filtros':
      return uid(e.filtros) ? `filtro:${uid(e.filtros)}` : 'filtros';
    case 'filtrosDoDetalhe':
      return uid(e.filtrosDoDetalhe) ? `detalhe:${uid(e.filtrosDoDetalhe)}` : 'filtrosDoDetalhe';
    case 'agrupamentos':
      return uid(e.agrupamentos) ? `grupo:${uid(e.agrupamentos)}` : 'agrupamentos';
    case 'totalizadores':
      return uid(e.totalizadores) ? `total:${uid(e.totalizadores)}` : 'totalizadores';
    case 'ordenacao':
      return uid(e.ordenacao) ? `ordem:${uid(e.ordenacao)}` : 'ordenacao';
    default:
      return raiz ?? caminho;
  }
}

const alvoDoFiltro = (f: FiltroTela, resto: readonly string[]) => {
  if (resto[0] === 'campo' || resto[0] === 'operador') return `filtro-${f.uid}-${resto[0]}`;
  return `filtro-${f.uid}-valor-${ARIDADE_OPERADOR[f.operador] === 'dois' && resto[1] === '1' ? 1 : 0}`;
};

/**
 * Onde fica o item do erro, para o resumo "Corrija N itens" (o campo que saiu do catálogo dá a mesma mensagem em cada
 * lugar que o usa): "Coluna 3", "Filtro 1", "Filtro do detalhe 1", "Grupo, nível 2", "Total 1", "Total 1, condição 2" e
 * "Ordem, critério 1".
 * Os outros caminhos (fonte, período, título, limite) já se explicam pela mensagem.
 */
export function lugarDoErro(caminho: string): string | null {
  const [raiz, indice, propriedade, sub] = caminho.split('.');
  if (!indice || !/^\d+$/.test(indice)) return null;
  const n = Number(indice) + 1;
  switch (raiz) {
    case 'colunas':
      return `Coluna ${n}`;
    case 'filtros':
      return `Filtro ${n}`;
    case 'filtrosDoDetalhe':
      return `Filtro do detalhe ${n}`;
    case 'agrupamentos':
      return `Grupo, nível ${n}`;
    case 'totalizadores':
      return propriedade === 'condicoes' && sub && /^\d+$/.test(sub) ? `Total ${n}, condição ${Number(sub) + 1}` : `Total ${n}`;
    case 'ordenacao':
      return `Ordem, critério ${n}`;
    default:
      return null;
  }
}

/** Id do controle da tela que o caminho do erro aponta (o resumo de erros leva o foco até ele). */
export function alvoDoCaminho(caminho: string, e: EstadoConstrutor): string {
  const partes = caminho.split('.');
  const [raiz, indice, propriedade] = partes;
  const i = Number(indice);
  switch (raiz) {
    case 'titulo':
      return 'construtor-titulo';
    case 'fonte':
      return 'construtor-fonte';
    case 'periodo':
      if (indice === 'campo') return 'construtor-periodo-campo';
      if ((indice === 'de' || indice === 'ate') && e.periodo.tipo === 'absoluto') return `construtor-periodo-${indice}`;
      return 'construtor-periodo';
    case 'colunas': {
      const c = e.colunas[i];
      return c ? `coluna-${c.uid}-${propriedade === 'rotulo' ? 'rotulo' : 'campo'}` : 'construtor-colunas';
    }
    case 'filtros': {
      const f = e.filtros[i];
      return f ? alvoDoFiltro(f, partes.slice(2)) : 'construtor-filtros';
    }
    case 'filtrosDoDetalhe': {
      const f = e.filtrosDoDetalhe[i];
      return f ? alvoDoFiltro(f, partes.slice(2)) : 'construtor-detalhe';
    }
    case 'agrupamentos': {
      const g = e.agrupamentos[i];
      if (!g) return 'construtor-grupos';
      const mapa: Record<string, string> = { granularidade: 'granularidade', exibir: 'exibir', rotulo: 'rotulo', incluirVazios: 'vazios' };
      return `grupo-${g.uid}-${mapa[propriedade ?? ''] ?? 'campo'}`;
    }
    case 'totalizadores': {
      const t = e.totalizadores[i];
      if (!t) return 'construtor-totais';
      if (propriedade === 'condicoes') {
        const c = t.condicoes[Number(partes[3])];
        return c ? alvoDoFiltro(c, partes.slice(4)) : `total-${t.uid}-condicoes`;
      }
      if (propriedade === 'operandos') return `total-${t.uid}-operando-${partes[3] === '1' ? 1 : 0}`;
      const mapa: Record<string, string> = { id: 'funcao', funcao: 'funcao', campo: 'campo', operacao: 'operacao', rotulo: 'rotulo', casasDecimais: 'casas' };
      return `total-${t.uid}-${mapa[propriedade ?? ''] ?? 'funcao'}`;
    }
    case 'ordenacao': {
      const o = e.ordenacao[i];
      return o ? `ordem-${o.uid}-campo` : 'construtor-ordem';
    }
    case 'limite':
      return 'construtor-limite';
    case 'totalGeral':
      return 'construtor-total-geral';
    default:
      return 'construtor-modo';
  }
}

/** Move um item da lista uma posição para cima (-1) ou para baixo (1), sem arrastar (teclado e toque). */
export function mover<T>(lista: readonly T[], indice: number, delta: -1 | 1): T[] {
  const destino = indice + delta;
  if (indice < 0 || indice >= lista.length || destino < 0 || destino >= lista.length) return [...lista];
  const copia = [...lista];
  const [item] = copia.splice(indice, 1);
  copia.splice(destino, 0, item as T);
  return copia;
}
