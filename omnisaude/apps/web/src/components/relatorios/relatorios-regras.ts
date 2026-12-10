import { DEFAULT_TIME_ZONE, localDateString, type Permission } from '@omnisaude/shared';
import {
  correspondeBusca,
  ERROS_RELATORIO,
  FORMATOS_EXPORTACAO,
  formatarNumero,
  mensagemDosErros,
  nomeArquivoRelatorio,
  PERIODOS_RAPIDOS,
  resolverPeriodo,
  type ErroEspecificacao,
  type ExecucaoRelatorio,
  type FormatoExportacao,
  type OrigemExecucao,
  type RespostaCatalogo,
  type ResultadoRelatorio,
  type ResumoModeloRelatorio,
  type ResumoRelatorioFixo,
  type UnidadePeriodo,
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

/** Ações de um modelo da lista, pelas regras de docs/RELATORIOS.md (Modelos salvos). */
export function acoesDoModelo(m: Pick<ResumoModeloRelatorio, 'meu' | 'compartilhado' | 'disponivel'>, pode: PodeRelatorios): AcoesDoModelo {
  const leitura = pode.ler || pode.personalizar;
  let compartilhamento: AcoesDoModelo['compartilhamento'] = null;
  if (pode.compartilhar && (m.meu || m.compartilhado)) compartilhamento = m.compartilhado ? 'descompartilhar' : 'compartilhar';
  return {
    executar: leitura && m.disponivel,
    alterar: m.meu && pode.personalizar,
    duplicar: pode.personalizar,
    compartilhamento,
    excluir: m.meu ? pode.personalizar || pode.compartilhar : m.compartilhado && pode.compartilhar,
    exportar: leitura && m.disponivel && pode.exportar,
  };
}

/**
 * Aviso do modelo que não roda: o de acesso (fonte ou campo que o papel não vê) e o de ajuste (campo que saiu ou mudou
 * no catálogo: o dono edita o modelo; quem não é o dono pede a ele). Nulo quando roda.
 */
export function avisoDoModelo(m: Pick<ResumoModeloRelatorio, 'disponivel' | 'motivo' | 'impedimento'>, podeAlterar: boolean): { titulo: string; texto: string; acesso: boolean } | null {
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
 * Relatórios prontos pela busca: título, código, descrição e categoria na própria tela; as palavras-chave, que o resumo
 * da lista não traz, pela busca da API (`daApi`: os ids que ela achou).
 */
export function filtrarFixos<T extends Pick<ResumoRelatorioFixo, 'id' | 'titulo' | 'codigo' | 'descricao' | 'categoria'>>(itens: readonly T[], busca: string, daApi?: ReadonlySet<string> | null): T[] {
  return itens.filter((r) => correspondeBusca([r.titulo, r.codigo, r.descricao, r.categoria], busca) || !!daApi?.has(r.id));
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
      const d = (detalhes ?? {}) as { linhas?: unknown; teto?: unknown; formato?: unknown };
      if (typeof d.linhas === 'number' && typeof d.teto === 'number')
        return { ...base, mensagem: `O relatório tem ${formatarNumero(d.linhas)} linhas e o ${rotuloDoFormato(d.formato)} vai até ${formatarNumero(d.teto)}. Use um período ou filtro menor.` };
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

export const ROTULOS_ORIGEM: Record<OrigemExecucao, string> = { FIXO: 'Relatório pronto', MODELO: 'Modelo', AVULSO: 'Construtor', IA: 'Assistente' };

/** O que foi feito: "Gerado na tela" ou "Baixado em PDF". */
export function acaoDaExecucao(e: Pick<ExecucaoRelatorio, 'acao' | 'formato'>): string {
  if (e.acao === 'EXPORTAR') return `Baixado em ${e.formato ? FORMATOS_EXPORTACAO[e.formato].rotulo : 'arquivo'}`;
  return 'Gerado na tela';
}

/** Situação da execução: as linhas, ou o motivo da recusa (pelo código do erro). */
export function situacaoDaExecucao(e: Pick<ExecucaoRelatorio, 'ok' | 'erro' | 'linhas' | 'truncado'>): string {
  if (!e.ok) {
    const conhecido = e.erro && e.erro in ERROS_RELATORIO ? ERROS_RELATORIO[e.erro as keyof typeof ERROS_RELATORIO].mensagem : null;
    return `Não gerado. ${conhecido ?? (e.erro ? `Erro ${e.erro}.` : 'Erro.')}`;
  }
  if (e.linhas == null) return 'Gerado';
  return `${linhasPorExtenso(e.linhas).replace(/^./, (c) => c.toUpperCase())}${e.truncado ? ' (a tela mostrou só parte)' : ''}`;
}

/** Como repetir a execução: abrir o relatório pronto, o modelo ou a especificação no construtor. */
export type Repeticao = { tipo: 'fixo'; id: string; periodo: { de: string; ate: string } | null } | { tipo: 'modelo'; id: string } | { tipo: 'construtor' } | { tipo: 'nenhuma'; motivo: string };

export function comoRepetir(e: Pick<ExecucaoRelatorio, 'origem' | 'relatorioId' | 'modeloId' | 'periodo'>, pode: PodeRelatorios): Repeticao {
  if (e.origem === 'FIXO' && e.relatorioId) return { tipo: 'fixo', id: e.relatorioId, periodo: e.periodo };
  if (e.origem === 'MODELO' && e.modeloId) return { tipo: 'modelo', id: e.modeloId };
  if (pode.personalizar) return { tipo: 'construtor' };
  return { tipo: 'nenhuma', motivo: 'Abrir no construtor pede a permissão de personalizar relatórios.' };
}
