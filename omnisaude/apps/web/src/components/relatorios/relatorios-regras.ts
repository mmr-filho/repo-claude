import { DEFAULT_TIME_ZONE, localDateString, type Permission } from '@omnisaude/shared';
import {
  avisoDasColunasNoPdf,
  campoDaFonte,
  chaveDeBusca,
  colunasNoPdf,
  correspondeBusca,
  ERROS_RELATORIO,
  fonteDoCatalogo,
  FORMATOS_EXPORTACAO,
  formatarNumero,
  LISTA_FORMATOS_EXPORTACAO,
  MENSAGEM_PDF_GRANDE,
  mensagemDosErros,
  nomeArquivoRelatorio,
  PERIODOS_RAPIDOS,
  relatorioFixo,
  resolverPeriodo,
  ROTULOS_MODO_RELATORIO,
  TETO_LINHAS_RELATORIO,
  type CadastroDasListas,
  type CampoFormulario,
  type DefinicaoRelatorioFixo,
  type ErroEspecificacao,
  type EspecificacaoNormalizada,
  type ExecucaoRelatorio,
  type FonteDesligada,
  type FormatoExportacao,
  type OrientacaoPagina,
  type OrigemExecucao,
  type RespostaCatalogo,
  type ResultadoRelatorio,
  type ResumoModeloRelatorio,
  type ResumoRelatorioFixo,
  type ColunasNoPdf,
  type SituacaoColunasPdf,
  type UnidadePeriodo,
  type ValorFormulario,
} from '@omnisaude/shared/relatorios';
import { ApiError, errorMessage } from '@/lib/api';

/*
 * Regras da tela de relatórios (sem React, para os testes): o "hoje" no fuso da instituição, os atalhos de período, o
 * que cada papel pode fazer com os modelos, a busca das listas, as mensagens de erro da API e os textos do histórico.
 * O contrato (especificação, validação, formato dos valores) fica em @omnisaude/shared (relatorios.ts).
 */

// ─── Hoje e períodos ──────────────────────────────────────────────────────────

/** Hoje (AAAA-MM-DD) no fuso da instituição; fuso inválido cai no padrão (Brasília). */
export function hojeDaInstituicao(fuso: string | null | undefined, agora: Date = new Date()): string {
  try {
    return localDateString(agora, fuso || DEFAULT_TIME_ZONE);
  } catch {
    return localDateString(agora, DEFAULT_TIME_ZONE);
  }
}

/**
 * O hoje da tela, que vira à meia-noite sem recarregar a página: o do catálogo (o da API, no fuso da instituição) e,
 * depois da meia-noite, o dia novo pelo relógio do aparelho no mesmo fuso. `leitura`: o hoje do catálogo e o do aparelho
 * na hora em que ele chegou; quando não batiam, o relógio do aparelho está errado e fica o da API (a tela não mostra um
 * dia que a API não mostraria). Sem catálogo, o do aparelho.
 */
export function hojeDaTela(leitura: { hoje: string; aparelho: string } | null, aparelhoAgora: string): string {
  if (!leitura) return aparelhoAgora;
  if (leitura.aparelho !== leitura.hoje) return leitura.hoje;
  return aparelhoAgora > leitura.hoje ? aparelhoAgora : leitura.hoje;
}

/** Atalhos em destaque nos campos de período; os demais de PERIODOS_RAPIDOS ficam em "Outros períodos". */
export const ATALHOS_EM_DESTAQUE = ['hoje', 'esta_semana', 'este_mes', 'mes_passado'] as const;

export function atalhoDoPeriodo(chave: string) {
  return PERIODOS_RAPIDOS.find((p) => p.chave === chave);
}

/** Datas (de e até, inclusive) do atalho para hoje no fuso da instituição. */
export function intervaloDoAtalho(chave: string, hoje: string): { de: string; ate: string } | null {
  const atalho = atalhoDoPeriodo(chave);
  if (!atalho) return null;
  const { de, ate } = resolverPeriodo(atalho.periodo, hoje);
  return { de, ate };
}

/** Chave do atalho igual ao período relativo (null quando é outro deslocamento, como "últimos 90 dias"). */
export function chaveDoRelativo(p: { unidade: UnidadePeriodo; de: number; ate: number }): string | null {
  return PERIODOS_RAPIDOS.find((a) => a.periodo.unidade === p.unidade && a.periodo.de === p.de && a.periodo.ate === p.ate)?.chave ?? null;
}

/** Chave do atalho cujas datas, hoje, são exatamente estas (marca o atalho no formulário de datas). */
export function atalhoDasDatas(de: string | null | undefined, ate: string | null | undefined, hoje: string): string | null {
  if (!de || !ate) return null;
  return (
    PERIODOS_RAPIDOS.find((a) => {
      const r = resolverPeriodo(a.periodo, hoje);
      return r.de === de && r.ate === ate;
    })?.chave ?? null
  );
}

// ─── Permissões ───────────────────────────────────────────────────────────────

export interface PodeRelatorios {
  ler: boolean;
  personalizar: boolean;
  compartilhar: boolean;
  exportar: boolean;
  rede: boolean;
}

/** O que o papel pode: pelas permissões da sessão e, quando já veio, pelo catálogo (que diz também os formatos). */
export function podeNosRelatorios(permissoes: readonly Permission[], catalogo?: Pick<RespostaCatalogo, 'pode' | 'formatos'> | null): PodeRelatorios {
  const tem = (p: Permission) => permissoes.includes(p);
  const pode = catalogo?.pode;
  return {
    ler: tem('relatorios.ler'),
    personalizar: pode ? pode.personalizar : tem('relatorios.personalizar'),
    compartilhar: pode ? pode.compartilhar : tem('relatorios.compartilhar'),
    exportar: pode ? pode.exportar && catalogo.formatos.length > 0 : tem('relatorios.exportar'),
    rede: pode ? pode.rede : tem('relatorios.rede'),
  };
}

export interface AcoesDoModelo {
  executar: boolean;
  /** Abrir no construtor e salvar por cima: só o dono, com relatorios.personalizar. */
  alterar: boolean;
  duplicar: boolean;
  /** Compartilhar o próprio, tirar do compartilhamento (o próprio ou, com a permissão, o de outra pessoa), ou nada. */
  compartilhamento: 'compartilhar' | 'descompartilhar' | null;
  excluir: boolean;
  exportar: boolean;
}

/**
 * Ações de um modelo da lista, pelas regras de docs/RELATORIOS.md (Modelos salvos). `desligada`: a fonte do modelo, quando
 * a instituição a desligou (`fonteDesligada`): o modelo não roda, e alterar ou duplicar não adianta (o construtor não
 * abre a fonte); excluir e o compartilhamento continuam.
 */
export function acoesDoModelo(m: Pick<ResumoModeloRelatorio, 'meu' | 'compartilhado' | 'disponivel'>, pode: PodeRelatorios, desligada?: FonteDesligada | null): AcoesDoModelo {
  const leitura = pode.ler || pode.personalizar;
  const roda = m.disponivel && !desligada;
  let compartilhamento: AcoesDoModelo['compartilhamento'] = null;
  if (pode.compartilhar && (m.meu || m.compartilhado)) compartilhamento = m.compartilhado ? 'descompartilhar' : 'compartilhar';
  return {
    executar: leitura && roda,
    alterar: m.meu && pode.personalizar && !desligada,
    duplicar: pode.personalizar && !desligada,
    compartilhamento,
    excluir: m.meu ? pode.personalizar || pode.compartilhar : m.compartilhado && pode.compartilhar,
    exportar: leitura && roda && pode.exportar,
  };
}

/** A fonte desligada pela instituição que o modelo ou a execução usa (null quando a fonte está ligada). */
export function fonteDesligada(catalogo: { fontesDesligadas?: readonly FonteDesligada[] | null } | null | undefined, fonte: string | null | undefined): FonteDesligada | null {
  return (fonte && catalogo?.fontesDesligadas?.find((f) => f.chave === fonte)) || null;
}

/**
 * Aviso do modelo que não roda: o da fonte desligada pela instituição (o modelo fica salvo e volta a rodar quando ela
 * voltar; editar não resolve), o de acesso (fonte ou campo que o papel não vê) e o de ajuste (campo que saiu ou mudou no
 * catálogo: o dono edita o modelo; quem não é o dono pede a ele). Nulo quando roda.
 */
export function avisoDoModelo(m: Pick<ResumoModeloRelatorio, 'disponivel' | 'motivo' | 'impedimento'>, podeAlterar: boolean, desligada?: FonteDesligada | null): { titulo: string; texto: string; acesso: boolean } | null {
  if (desligada) return { titulo: 'A fonte deste modelo está desligada', texto: `${desligada.motivo} O modelo continua salvo e volta a rodar se a instituição ligar a fonte de novo.`, acesso: true };
  if (m.disponivel) return null;
  if (m.impedimento === 'ajuste') {
    const motivo = m.motivo ?? 'O modelo tem um item a corrigir.';
    return { titulo: 'Este modelo precisa de ajuste', texto: `${motivo} ${podeAlterar ? 'Edite o modelo para trocar ou tirar o que mudou.' : 'Peça a quem criou o modelo para ajustá-lo.'}`, acesso: false };
  }
  const motivo = m.motivo ?? 'O modelo usa um campo ou uma fonte que seu papel não vê.';
  return { titulo: 'Este modelo não roda com o seu acesso', texto: podeAlterar ? `${motivo} Edite o modelo para tirar o que falta.` : motivo, acesso: true };
}

// ─── Listas e busca ───────────────────────────────────────────────────────────

export type EscopoModelos = 'todos' | 'meus' | 'compartilhados';
export const ESCOPOS_MODELOS: readonly { valor: EscopoModelos; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'meus', rotulo: 'Meus' },
  { valor: 'compartilhados', rotulo: 'Compartilhados' },
];

/** Modelos da lista pela busca (nome, descrição e dono, sem acento e sem caixa) e pelo atalho de escopo. */
export function filtrarModelos<T extends Pick<ResumoModeloRelatorio, 'nome' | 'descricao' | 'dono' | 'meu' | 'compartilhado'>>(itens: readonly T[], busca: string, escopo: EscopoModelos = 'todos'): T[] {
  return itens.filter((m) => (escopo === 'meus' ? m.meu : escopo === 'compartilhados' ? m.compartilhado : true) && correspondeBusca([m.nome, m.descricao, m.dono.nome], busca));
}

/**
 * Palavras de busca do relatório pronto pelo registro do contrato (o mesmo da API): a lista acha por elas sem esperar a
 * busca da API, que continua valendo para o que este código da tela não conhece.
 */
export const palavrasDoRegistro = (id: string): readonly string[] | undefined => relatorioFixo(id)?.palavrasChave;

/**
 * Relatórios prontos pela busca: código, título, descrição, categoria e as palavras de busca do registro na própria
 * tela; a busca da API (`daApi`: os ids que ela achou) soma o que a tela não conhece.
 */
export function filtrarFixos<T extends Pick<ResumoRelatorioFixo, 'id' | 'titulo' | 'codigo' | 'descricao' | 'categoria'>>(
  itens: readonly T[],
  busca: string,
  daApi?: ReadonlySet<string> | null,
  palavrasDe: (id: string) => readonly string[] | undefined = palavrasDoRegistro,
): T[] {
  return itens.filter((r) => correspondeBusca([r.titulo, r.codigo, r.descricao, r.categoria, ...(palavrasDe(r.id) ?? [])], busca) || !!daApi?.has(r.id));
}

/** Resposta da busca dos relatórios prontos na API: os ids achados ou, quando ela falhou, null. */
export interface BuscaNaApi {
  termo: string;
  ids: ReadonlySet<string> | null;
}

/**
 * O que a resposta da busca na API dá para o termo de agora: só vale a resposta do mesmo termo (a do termo anterior,
 * enquanto a nova não chega, e a que falhou não acrescentam nada). `falhou`: a busca deste termo não respondeu.
 */
export function idsDaBuscaNaApi(resposta: BuscaNaApi | null, termoAtual: string): { ids: ReadonlySet<string> | null; falhou: boolean } {
  const vale = termoAtual && resposta?.termo === termoAtual ? resposta : null;
  return { ids: vale?.ids ?? null, falhou: !!vale && vale.ids === null };
}

/** Relatórios prontos por categoria (em ordem alfabética), cada uma com os relatórios pelo código. */
export function fixosPorCategoria<T extends Pick<ResumoRelatorioFixo, 'categoria' | 'codigo'>>(itens: readonly T[]): { categoria: string; itens: T[] }[] {
  const grupos = new Map<string, T[]>();
  for (const r of itens) grupos.set(r.categoria, [...(grupos.get(r.categoria) ?? []), r]);
  return [...grupos.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt-BR')).map(([categoria, lista]) => ({ categoria, itens: [...lista].sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true })) }));
}

export const ROTULOS_ORIENTACAO: Record<OrientacaoPagina, string> = { retrato: 'PDF em retrato', paisagem: 'PDF em paisagem' };

/** O que o relatório pronto mostra, para a lista: o modo, os grupos na ordem ("Unidade Realizadora › Profissional") e a página do PDF. */
export interface ResumoDoQueMostra {
  modo: string | null;
  grupos: string[];
  pdf: string;
}

/**
 * Nome de cada grupo pelo rótulo do cabeçalho do layout ("Unidade Realizadora: " → "Unidade Realizadora"), como o
 * relatório imprime; sem cabeçalho (ou sem texto antes do valor), o rótulo do campo no catálogo.
 */
function nomeDoGrupo(def: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'layout'>, i: number): string | null {
  const primeira = def.layout.grupos[i]?.cabecalho?.[0];
  const texto = primeira ? ('texto' in primeira ? primeira.texto : primeira.prefixo) : undefined;
  const limpo = texto?.replace(/[\s:-]+$/, '').trim();
  if (limpo) return limpo;
  const campo = def.especificacao.agrupamentos?.[i]?.campo;
  return campo ? (campoDaFonte(fonteDoCatalogo(def.especificacao.fonte), campo)?.rotulo ?? null) : null;
}

/**
 * Resumo do relatório pronto na lista. A definição vem do registro do contrato (`relatorioFixo`); sem ela (a API
 * conhece um relatório que este código da tela não tem), só a página do PDF, que vem no resumo da API.
 */
export function oQueMostra(resumo: Pick<ResumoRelatorioFixo, 'orientacao'>, def: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'layout'> | undefined): ResumoDoQueMostra {
  const pdf = ROTULOS_ORIENTACAO[resumo.orientacao] ?? '';
  if (!def) return { modo: null, grupos: [], pdf };
  const modo = def.especificacao.modo ?? 'analitico';
  const grupos = (def.especificacao.agrupamentos ?? []).map((_, i) => nomeDoGrupo(def, i)).filter((g): g is string => !!g);
  return { modo: ROTULOS_MODO_RELATORIO[modo], grupos: grupos.filter((g, i) => grupos.indexOf(g) === i), pdf };
}

/** "A, B e C". */
export const juntarComE = (itens: readonly string[]): string => (itens.length <= 1 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`);

/** A linha do que o relatório mostra, na lista ("Analítico (uma linha por registro) · Grupos: Unidade Realizadora e Profissional · PDF em paisagem"). */
export function textoDoQueMostra(m: ResumoDoQueMostra): string {
  return [m.modo, m.grupos.length ? `Grupos: ${juntarComE(m.grupos)}` : null, m.pdf].filter(Boolean).join(' · ');
}

/** Período escolhido no formulário do relatório pronto (o campo de período, com as duas datas); null sem ele. */
export function periodoDoFormulario(formulario: readonly Pick<CampoFormulario, 'chave' | 'tipo'>[], valores: Readonly<Record<string, ValorFormulario>>): { de: string; ate: string } | null {
  const campo = formulario.find((f) => f.tipo === 'periodo');
  const v = campo ? valores[campo.chave] : undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { de, ate } = v as { de?: string | null; ate?: string | null };
  return de && ate ? { de, ate } : null;
}

/**
 * Nome do arquivo do relatório pronto: o código, o título (sem o "Relatório de" do começo) e o período escolhido, para
 * achar o arquivo na pasta de downloads ("AG02_agendamentos-por-unidade-analitico_2026-12-01_a_2026-12-31.pdf"; um dia
 * só, uma data; sem período, a data de hoje). A tela usa este nome no lugar do da API (título e data de hoje).
 */
export function nomeDoArquivoFixo(def: Pick<ResumoRelatorioFixo, 'codigo' | 'titulo'>, periodo: { de: string; ate: string } | null, formato: FormatoExportacao, hoje: string): string {
  const codigo = def.codigo
    .normalize('NFD')
    .replace(/[^A-Za-z0-9]+/g, '')
    .slice(0, 20);
  const titulo =
    chaveDeBusca(def.titulo)
      .replace(/^relatorio( de| do| da| dos| das)? /, '')
      .replace(/ /g, '-')
      .slice(0, 60)
      .replace(/-+$/, '') || 'relatorio';
  const quando = periodo ? (periodo.de === periodo.ate ? periodo.de : `${periodo.de}_a_${periodo.ate}`) : hoje;
  return `${codigo ? `${codigo}_` : ''}${titulo}_${quando}.${FORMATOS_EXPORTACAO[formato].extensao}`;
}

/** "A, B ou C". */
export const juntarComOu = (itens: readonly string[]): string => (itens.length <= 1 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} ou ${itens[itens.length - 1]}`);

/**
 * Atalhos da lista de vários valores que abre com um padrão (a situação "pendentes" do AG02 e do AG03): voltar ao padrão
 * ("Agendado ou Confirmado") e qualquer valor (nenhum marcado: o filtro sai). Null quando a lista não tem padrão ou é
 * obrigatória (aí "qualquer" não vale).
 */
export function atalhosDaLista(
  f: Pick<CampoFormulario, 'tipo' | 'multiplo' | 'obrigatorio' | 'padrao' | 'rotulo'>,
  rotuloDe: (valor: string) => string,
): { padrao: string[]; rotuloPadrao: string; rotuloQualquer: string } | null {
  if (f.tipo !== 'lista' || !f.multiplo || f.obrigatorio || !Array.isArray(f.padrao) || f.padrao.length === 0) return null;
  const padrao = [...(f.padrao as readonly string[])];
  return { padrao, rotuloPadrao: `Padrão: ${juntarComOu(padrao.map(rotuloDe))}`, rotuloQualquer: `Qualquer ${f.rotulo.toLowerCase()}` };
}

/** Mesmos valores, em qualquer ordem (o atalho marcado na lista). */
export const mesmosValores = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

// ─── Erros da API ─────────────────────────────────────────────────────────────

/** Erro de uma ação de relatório, como a tela mostra: a mensagem e, quando vêm, os erros por campo. */
export interface ErroRelatorio {
  mensagem: string;
  codigo: string | null;
  status: number | null;
  /** Erros da especificação (ESPECIFICACAO_INVALIDA, FONTE_NAO_PERMITIDA, CAMPO_NAO_PERMITIDO), com o caminho. */
  erros: ErroEspecificacao[];
  /** Erros do formulário do relatório pronto (FORMULARIO_INVALIDO): chave do campo → mensagem. */
  campos: Record<string, string>;
}

const ehErroEspecificacao = (x: unknown): x is ErroEspecificacao => !!x && typeof x === 'object' && typeof (x as ErroEspecificacao).caminho === 'string' && typeof (x as ErroEspecificacao).mensagem === 'string';

/** Texto do formato para as mensagens ("o PDF", "o Excel (XLSX)"). */
const rotuloDoFormato = (f: unknown) => (typeof f === 'string' && f in FORMATOS_EXPORTACAO ? FORMATOS_EXPORTACAO[f as FormatoExportacao].rotulo : 'arquivo');

/** A recusa do PDF pelas páginas (só os grupos, cada um na sua folha, já passam do peso do PDF). */
export const MENSAGEM_PDF_PAGINAS = 'O PDF teria páginas demais (um grupo por página). Baixe em Excel (XLSX) ou CSV, ou use um período menor.';

/**
 * O LINHAS_DEMAIS com os números: as linhas e até onde o formato vai (no PDF pesado, "com estas colunas e grupos") e os
 * outros formatos em que o relatório cabe (o XLSX e o CSV; só o CSV acima do teto do XLSX); nas páginas demais, o texto
 * próprio.
 */
function mensagemDasLinhasDemais(d: { linhas: number; teto: number; formato?: unknown; motivo?: unknown }): string {
  if (d.motivo === 'paginas') return MENSAGEM_PDF_PAGINAS;
  const outros = LISTA_FORMATOS_EXPORTACAO.filter((f) => f !== d.formato && TETO_LINHAS_RELATORIO[f] >= d.linhas && TETO_LINHAS_RELATORIO[f] > (TETO_LINHAS_RELATORIO[d.formato as FormatoExportacao] ?? 0));
  const peso = d.motivo === 'peso' ? ', com estas colunas e grupos,' : '';
  const saida = outros.length ? `Baixe em ${outros.map((f) => FORMATOS_EXPORTACAO[f].rotulo).join(' ou ')}, ou use um período ou filtro menor.` : 'Use um período ou filtro menor.';
  return `O relatório tem ${formatarNumero(d.linhas)} linhas e${peso} o ${rotuloDoFormato(d.formato)} vai até ${formatarNumero(d.teto)}. ${saida}`;
}

/**
 * Mensagem clara para cada recusa da API: sem permissão, módulo desligado, linhas demais para o formato (com os
 * números), consulta demorada; os erros da especificação e do formulário vêm junto, para a tela mostrar no campo.
 */
export function erroDoRelatorio(err: unknown): ErroRelatorio {
  if (!(err instanceof ApiError)) return { mensagem: errorMessage(err), codigo: null, status: null, erros: [], campos: {} };
  const codigo = err.code ?? null;
  const base: ErroRelatorio = { mensagem: errorMessage(err), codigo, status: err.status, erros: [], campos: {} };
  const detalhes = err.details;
  switch (codigo) {
    case 'LINHAS_DEMAIS': {
      const d = (detalhes ?? {}) as { linhas?: unknown; teto?: unknown; formato?: unknown; motivo?: unknown };
      if (typeof d.linhas === 'number' && typeof d.teto === 'number') return { ...base, mensagem: mensagemDasLinhasDemais({ ...d, linhas: d.linhas, teto: d.teto }) };
      return { ...base, mensagem: ERROS_RELATORIO.LINHAS_DEMAIS.mensagem };
    }
    case 'ESPECIFICACAO_INVALIDA':
    case 'FONTE_NAO_PERMITIDA':
    case 'CAMPO_NAO_PERMITIDO': {
      const erros = Array.isArray(detalhes) ? detalhes.filter(ehErroEspecificacao) : [];
      return { ...base, erros, mensagem: codigo === 'ESPECIFICACAO_INVALIDA' && erros.length ? mensagemDosErros(erros) : base.mensagem };
    }
    case 'FORMULARIO_INVALIDO': {
      const campos: Record<string, string> = {};
      if (Array.isArray(detalhes)) for (const d of detalhes as { campo?: unknown; mensagem?: unknown }[]) if (typeof d?.campo === 'string' && typeof d.mensagem === 'string') campos[d.campo] = d.mensagem;
      return { ...base, campos, mensagem: ERROS_RELATORIO.FORMULARIO_INVALIDO.mensagem };
    }
    case 'PROIBIDO':
      return { ...base, mensagem: /^O papel .* não tem permissão/.test(base.mensagem) || !base.mensagem ? 'Seu papel não tem permissão para esta ação nos relatórios.' : base.mensagem };
    case 'MODULO_DESLIGADO':
      return { ...base, mensagem: 'O módulo Relatórios está desligado nesta instituição. Fale com a administração do sistema.' };
    default:
      if (codigo && codigo in ERROS_RELATORIO && !err.message) return { ...base, mensagem: ERROS_RELATORIO[codigo as keyof typeof ERROS_RELATORIO].mensagem };
      return base;
  }
}

/** Mensagem da leitura que falhou (lista, modelo, relatório pronto), com as mesmas regras das ações. */
export function mensagemDaLeitura(e: { mensagem: string; status: number | null; codigo: string | null }): string {
  return e.status === null ? e.mensagem : erroDoRelatorio(new ApiError(e.status, e.mensagem, e.codigo ?? undefined)).mensagem;
}

// ─── Resultado e histórico ────────────────────────────────────────────────────

const linhasPorExtenso = (n: number) => (n === 0 ? 'nenhuma linha' : n === 1 ? '1 linha' : `${formatarNumero(n)} linhas`);

/** Texto da região viva depois de gerar: "Relatório gerado com 1.234 linhas." (e a página, quando há mais de uma). */
export function anuncioDoResultado(r: Pick<ResultadoRelatorio, 'totalLinhas' | 'pagina' | 'paginas' | 'truncado'>): string {
  const pagina = r.paginas > 1 ? ` Página ${r.pagina} de ${r.paginas}.` : '';
  const truncado = r.truncado ? ' A tela mostra só parte das linhas; baixe o arquivo para ver todas.' : '';
  return `Relatório gerado com ${linhasPorExtenso(r.totalLinhas)}.${pagina}${truncado}`;
}

/** Faixa das linhas da página ("Linhas 201 a 400 de 1.234"). */
export function faixaDasLinhas(r: Pick<ResultadoRelatorio, 'pagina' | 'tamanhoPagina' | 'linhas' | 'totalLinhas'>): string {
  if (r.linhas.length === 0) return '';
  const de = (r.pagina - 1) * r.tamanhoPagina + 1;
  const ate = de + r.linhas.length - 1;
  return `Linhas ${formatarNumero(de)} a ${formatarNumero(ate)} de ${formatarNumero(r.totalLinhas)}`;
}

/** Nome do arquivo baixado: o que a API mandou ou o do contrato (título e data). */
export function nomeDoArquivo(daApi: string | null | undefined, titulo: string, formato: FormatoExportacao, hoje: string): string {
  return daApi?.trim() || nomeArquivoRelatorio(titulo, formato, hoje);
}

export const ROTULOS_ORIGEM: Record<OrigemExecucao, string> = { FIXO: 'Relatório pronto', MODELO: 'Modelo', AVULSO: 'Construtor', IA: 'Montado com a IA' };

/** O que foi feito: "Gerado na tela" ou "Baixado em PDF". */
export function acaoDaExecucao(e: Pick<ExecucaoRelatorio, 'acao' | 'formato'>): string {
  if (e.acao === 'EXPORTAR') return `Baixado em ${e.formato ? FORMATOS_EXPORTACAO[e.formato].rotulo : 'arquivo'}`;
  return 'Gerado na tela';
}

/**
 * Situação da execução: as linhas, ou o motivo da recusa (pelo código do erro). O PDF recusado com as linhas dentro do
 * teto dele foi recusado pelo peso (colunas, grupos ou páginas), não pelas linhas: a mensagem diz isso.
 */
export function situacaoDaExecucao(e: Pick<ExecucaoRelatorio, 'ok' | 'erro' | 'linhas' | 'truncado'> & Partial<Pick<ExecucaoRelatorio, 'formato'>>): string {
  if (!e.ok) {
    const peloPeso = e.erro === 'LINHAS_DEMAIS' && e.formato === 'pdf' && e.linhas != null && e.linhas <= TETO_LINHAS_RELATORIO.pdf;
    const conhecido = peloPeso ? MENSAGEM_PDF_GRANDE : e.erro && e.erro in ERROS_RELATORIO ? ERROS_RELATORIO[e.erro as keyof typeof ERROS_RELATORIO].mensagem : null;
    return `Não gerado. ${conhecido ?? (e.erro ? `Erro ${e.erro}.` : 'Erro.')}`;
  }
  if (e.linhas == null) return 'Gerado';
  return `${linhasPorExtenso(e.linhas).replace(/^./, (c) => c.toUpperCase())}${e.truncado ? ' (a tela mostrou só parte)' : ''}`;
}

/**
 * Como repetir a execução: abrir o relatório pronto (com a especificação usada, de onde o formulário volta com todos os
 * filtros: `formularioDaExecucao`), o modelo ou a especificação no construtor.
 */
export type Repeticao = { tipo: 'fixo'; id: string; especificacao: EspecificacaoNormalizada } | { tipo: 'modelo'; id: string } | { tipo: 'construtor' } | { tipo: 'nenhuma'; motivo: string };

/** `desligadas`: as fontes que a instituição desligou (a execução de uma delas não se repete: a mensagem diz por quê). */
export function comoRepetir(e: Pick<ExecucaoRelatorio, 'origem' | 'relatorioId' | 'modeloId' | 'especificacao'> & { fonte?: string }, pode: PodeRelatorios, desligadas: readonly FonteDesligada[] = []): Repeticao {
  const desligada = e.fonte ? desligadas.find((f) => f.chave === e.fonte) : undefined;
  if (desligada) return { tipo: 'nenhuma', motivo: desligada.motivo };
  if (e.origem === 'FIXO' && e.relatorioId) return { tipo: 'fixo', id: e.relatorioId, especificacao: e.especificacao };
  if (e.origem === 'MODELO' && e.modeloId) return { tipo: 'modelo', id: e.modeloId };
  if (pode.personalizar) return { tipo: 'construtor' };
  return { tipo: 'nenhuma', motivo: 'Abrir no construtor pede a permissão de personalizar relatórios.' };
}

// ─── PDF ──────────────────────────────────────────────────────────────────────

export interface AvisoDoPdf {
  situacao: Exclude<SituacaoColunasPdf, 'cabem'>;
  /** O aviso inteiro, com o que fazer (perto da prévia e da exportação). */
  texto: string;
  /** A versão curta, para a barra dos botões (com "Ver o que fazer" levando ao aviso inteiro). */
  curto: string;
}

/** A versão curta do aviso, com a conta das colunas. */
function avisoCurtoDoPdf(pdf: Pick<ColunasNoPdf, 'situacao' | 'colunas'>): string {
  if (pdf.situacao === 'colunas_demais') return `No PDF, as ${pdf.colunas.length} colunas não cabem na página.`;
  if (pdf.situacao === 'espremidas') {
    const n = pdf.colunas.filter((c) => c.espremida).length;
    return n === 1 ? 'No PDF, uma coluna fica estreita demais.' : `No PDF, ${n} colunas ficam estreitas demais.`;
  }
  if (pdf.situacao === 'valores_iguais') {
    const n = pdf.colunas.filter((c) => c.valoresIguais).length;
    return n === 1 ? 'No PDF, o texto de uma coluna sai cortado.' : `No PDF, o texto de ${n} colunas sai cortado.`;
  }
  const n = pdf.colunas.filter((c) => c.tituloCortado).length;
  return n === 1 ? 'No PDF, o título de uma coluna sai cortado.' : `No PDF, ${n} títulos de coluna saem cortados.`;
}

/**
 * Quem não muda as colunas (o modelo de outra pessoa, sem personalizar): o que fazer é baixar em outro formato, no lugar
 * do "Tire colunas" do contrato.
 */
const TIRE_COLUNAS = / ?Tire colunas ou exporte em XLSX ou CSV\.$/;
const SO_OUTRO_FORMATO = 'As colunas são as do modelo: baixe em XLSX ou CSV.';

/**
 * O aviso das colunas no PDF, antes de exportar: a conta do PDF da API (`colunasNoPdf`, com o layout padrão do construtor)
 * e o texto do contrato (`avisoDasColunasNoPdf`); nos títulos cortados, a tela soma o que fazer. Não impede baixar. Null
 * quando as colunas cabem ou o relatório não sai em colunas no PDF. `mudaColunas: false`: a pessoa não muda as colunas
 * (o modelo que ela só roda). `cadastro`: o da instituição nas listas (os tipos de vaga que ela cadastrou, da lista de
 * opções: `useCadastroDoPdf`), que o PDF da API mede pelo nome; sem ele, a conta usa só os valores do catálogo.
 */
export function avisoDoPdf(spec: EspecificacaoNormalizada | null | undefined, opcoes: { mudaColunas?: boolean; cadastro?: CadastroDasListas } = {}): AvisoDoPdf | null {
  if (!spec) return null;
  try {
    return avisoDasColunas(colunasNoPdf(spec, { cadastro: opcoes.cadastro }), opcoes);
  } catch {
    return null;
  }
}

/** O aviso a partir da conta das colunas (`colunasNoPdf`). */
export function avisoDasColunas(pdf: Pick<ColunasNoPdf, 'situacao' | 'colunas'> | null, { mudaColunas = true }: { mudaColunas?: boolean } = {}): AvisoDoPdf | null {
  const texto = avisoDasColunasNoPdf(pdf);
  if (!pdf || !texto || pdf.situacao === 'cabem') return null;
  const curto = avisoCurtoDoPdf(pdf);
  if (!mudaColunas) return { situacao: pdf.situacao, texto: `${texto.replace(TIRE_COLUNAS, '')} ${SO_OUTRO_FORMATO}`, curto };
  if (pdf.situacao !== 'titulos_cortados') return { situacao: pdf.situacao, texto, curto };
  const uma = pdf.colunas.filter((c) => c.tituloCortado).length === 1;
  const oQueFazer = uma ? 'Dê um título mais curto à coluna, tire colunas ou exporte em XLSX ou CSV.' : 'Dê títulos mais curtos às colunas, tire colunas ou exporte em XLSX ou CSV.';
  return { situacao: pdf.situacao, texto: `${texto} ${oQueFazer}`, curto };
}
