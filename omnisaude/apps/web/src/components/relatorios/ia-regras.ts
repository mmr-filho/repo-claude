import {
  ERROS_RELATORIO,
  formatarNumero,
  LIMITES_RELATORIO,
  mascararPedido,
  MENSAGENS_IA_INDISPONIVEL,
  type CampoCatalogo,
  type DisponibilidadeIa,
  type EspecificacaoNormalizada,
  type EspecificacaoRelatorio,
  type FonteCatalogo,
  type FonteRelatorio,
  type MascarasIa,
  type PendenciaRespostaIa,
  type RespostaMontarIa,
} from '@omnisaude/shared/relatorios';
import { ApiError, errorMessage, MENSAGEM_SEM_CONEXAO } from '@/lib/api';
import { camposDeFiltro, editorDoFiltro, especificacaoMudou, estadoDaEspecificacao, type EstadoConstrutor } from './construtor-estado';
import { juntarComE } from './relatorios-regras';

/*
 * Regras do painel "Montar com a IA" do construtor (entrega 6; docs/RELATORIOS.md, "IA que monta a especificação"), sem
 * React, para os testes: quando o painel aparece, o pedido (tamanho, aviso da máscara, exemplos), a resposta no estado do
 * construtor com as pendências, a origem da execução (IA enquanto a especificação é a que a IA montou, AVULSO depois de
 * qualquer mudança) e a mensagem de cada recusa da API. O contrato (a resposta, a máscara, os limites) fica em
 * @omnisaude/shared (relatorios-ia.ts).
 */

// ─── Disponibilidade e endereço ───────────────────────────────────────────────

/** O painel no construtor: oculto, ou visível (ativo, ou desativado com o motivo). */
export type DisponibilidadeDoPainel = { visivel: false } | { visivel: true; ativo: boolean; mensagem: string | null };

/**
 * Como o painel aparece, pela disponibilidade do catálogo (GET /relatorios/catalogo, `ia`): sem relatorios.personalizar
 * (SEM_PERMISSAO) ou com a IA desligada na instituição (DESLIGADA), some; sem provedor no servidor (SEM_PROVEDOR),
 * aparece desativado, com a mensagem. O catálogo sem `ia` (a API de antes da entrega 6) também esconde o painel.
 */
export function painelDaIa(ia: DisponibilidadeIa | null | undefined): DisponibilidadeDoPainel {
  if (!ia) return { visivel: false };
  if (ia.disponivel) return { visivel: true, ativo: true, mensagem: null };
  if (ia.motivo === 'SEM_PROVEDOR') return { visivel: true, ativo: false, mensagem: ia.mensagem || MENSAGENS_IA_INDISPONIVEL.SEM_PROVEDOR };
  return { visivel: false };
}

/** A IA pode montar agora (o painel ativo): o atalho "Montar com a IA" da lista e o endereço antigo do BI abrem o painel. */
export function iaAtivaNoCatalogo(ia: DisponibilidadeIa | null | undefined): boolean {
  const p = painelDaIa(ia);
  return p.visivel && p.ativo;
}

/** Endereço que abre os Relatórios Personalizados com o painel da IA (o antigo /bi leva para cá). */
export const ENDERECO_IA_RELATORIOS = '/relatorios?aba=personalizados&ia=1';

/**
 * O que o endereço da tela de relatórios pede ao abrir: a aba dos personalizados (?aba=personalizados) e o construtor
 * com o painel da IA (&ia=1, que também leva à aba). Null: nada.
 */
export function aberturaDoEndereco(search: string): { aba: 'personalizados'; ia: boolean } | null {
  const p = new URLSearchParams(search);
  const ia = p.get('ia') === '1';
  return ia || p.get('aba') === 'personalizados' ? { aba: 'personalizados', ia } : null;
}

// ─── Pedido ───────────────────────────────────────────────────────────────────

/** Aviso fixo junto do campo do pedido. */
export const AVISO_PRIVACIDADE_TELA = 'Não escreva nomes de pacientes. CPF, CNS, telefone e e-mail são trocados por marcadores antes de ir para a IA.';

export type LimitesDoPedido = Pick<DisponibilidadeIa['limites'], 'pedidoMinimo' | 'pedido'>;
const LIMITES_PADRAO: LimitesDoPedido = { pedidoMinimo: LIMITES_RELATORIO.ia.pedidoMinimo, pedido: LIMITES_RELATORIO.ia.pedido };

/** Contador do campo ("120 de 1.000 caracteres"). */
export function contadorDoPedido(texto: string, limites: LimitesDoPedido = LIMITES_PADRAO): string {
  return `${formatarNumero(texto.length)} de ${formatarNumero(limites.pedido)} caracteres`;
}

/** O pedido passou do tamanho (o contador e o aviso aparecem enquanto a pessoa digita). */
export const pedidoLongo = (texto: string, limites: LimitesDoPedido = LIMITES_PADRAO) => texto.length > limites.pedido;

/** O que impede enviar o pedido (o tamanho que a API confere), ou null. */
export function erroDoPedido(texto: string, limites: LimitesDoPedido = LIMITES_PADRAO): string | null {
  if (texto.trim().length < limites.pedidoMinimo) return `Descreva o relatório (ao menos ${limites.pedidoMinimo} caracteres).`;
  if (pedidoLongo(texto, limites)) return `O pedido vai até ${formatarNumero(limites.pedido)} caracteres. Encurte o texto.`;
  return null;
}

/** Caractere de controle que a API recusa (a quebra de linha e a tabulação passam). */
const CONTROLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

/** O pedido como vai à API: sem os caracteres de controle (do texto colado de um PDF, por exemplo) e sem os espaços das pontas. */
export const pedidoParaEnviar = (texto: string) => texto.replace(CONTROLE, ' ').trim();

const NOMES_DA_MASCARA: Record<keyof MascarasIa, readonly [string, string]> = { cpf: ['CPF', 'CPFs'], cns: ['CNS', 'CNS'], telefone: ['telefone', 'telefones'], email: ['e-mail', 'e-mails'] };

/** "1 CPF e 2 telefones" (nada mascarado: vazio). */
export function textoDasMascaras(m: MascarasIa): string {
  const tipos = Object.keys(NOMES_DA_MASCARA) as (keyof MascarasIa)[];
  return juntarComE(tipos.filter((t) => m[t] > 0).map((t) => `${m[t]} ${NOMES_DA_MASCARA[t][m[t] === 1 ? 0 : 1]}`));
}

/**
 * Aviso, enquanto a pessoa digita, do que vai trocado por marcador (a mesma máscara da API, `mascararPedido`, sobre o
 * texto como vai à API, `pedidoParaEnviar`: o caractere de controle colado no meio do número vira espaço antes da
 * máscara, e o aviso conta o que a API vai trocar); null sem nada.
 */
export function avisoDaMascara(texto: string): string | null {
  const quais = textoDasMascaras(mascararPedido(pedidoParaEnviar(texto)).mascaras);
  return quais ? `Antes de ir para a IA, serão trocados por marcadores: ${quais}.` : null;
}

/** Depois da resposta, o que foi trocado (`mascaras` da resposta); null sem nada. */
export function notaDasMascaras(m: MascarasIa): string | null {
  const quais = textoDasMascaras(m);
  return quais ? `Trocados por marcadores antes de ir para a IA: ${quais}.` : null;
}

/** Pedido de exemplo de uma fonte; o nome da fonte, quando aparece, vem do catálogo. */
interface ExemploDePedido {
  fonte: FonteRelatorio;
  texto: (rotuloDaFonte: string) => string;
}

/** Os exemplos do painel, na ordem (o modelo simulado monta todos: packages/ai-engine, relatorios-ia-simulado.ts). */
const EXEMPLOS_DE_PEDIDO: readonly ExemploDePedido[] = [
  { fonte: 'agendamentos', texto: (f) => `${f} do mês passado por profissional, com as faltas` },
  { fonte: 'referencias', texto: (f) => `${f} deste mês por destino e situação` },
  { fonte: 'vagas', texto: () => 'Cotas, utilizadas e restante de cada unidade neste mês' },
  { fonte: 'atendimentos', texto: (f) => `${f} com acadêmico pela situação da revisão do preceptor` },
  { fonte: 'agendamentos', texto: () => 'Faltas deste mês por profissional, das mais para as menos' },
];

/** Os exemplos que a pessoa pode usar: só os das fontes do catálogo dela, até `maximo`. */
export function exemplosDePedido(fontes: readonly Pick<FonteCatalogo, 'chave' | 'rotulo'>[], maximo = 4): string[] {
  return EXEMPLOS_DE_PEDIDO.flatMap((e) => {
    const fonte = fontes.find((f) => f.chave === e.fonte);
    return fonte ? [e.texto(fonte.rotulo)] : [];
  }).slice(0, maximo);
}

// ─── Resposta no construtor ───────────────────────────────────────────────────

/** O vínculo da especificação do construtor com o pedido à IA que a montou (a origem IA da execução). */
export interface VinculoIa {
  pedidoId: string;
  /** A especificação como a IA devolveu (a normalizada): vai à API sem transformar. */
  especificacao: EspecificacaoNormalizada;
}

/** O construtor preenchido pela resposta "montado": o estado (com o título sugerido), o vínculo e as pendências. */
export interface AplicacaoIa {
  estado: EstadoConstrutor;
  vinculo: VinculoIa;
  pendencias: PendenciaRespostaIa[];
}

/** A resposta no construtor; null quando a IA não montou (fora do escopo ou esclarecer: o construtor não muda). */
export function aplicacaoDaResposta(r: Pick<RespostaMontarIa, 'situacao' | 'especificacao' | 'titulo' | 'pedidoId' | 'pendencias'>, fontes: readonly FonteCatalogo[]): AplicacaoIa | null {
  const spec = r.especificacao;
  if (r.situacao !== 'montado' || !spec) return null;
  const fonte = fontes.find((f) => f.chave === spec.fonte);
  const titulo = (r.titulo.trim() || fonte?.rotulo || 'Relatório').slice(0, LIMITES_RELATORIO.titulo);
  return { estado: estadoDaEspecificacao(spec, fonte, titulo), vinculo: { pedidoId: r.pedidoId, especificacao: spec }, pendencias: [...r.pendencias] };
}

/**
 * Pergunta antes de trocar o construtor pelo que a IA montou: a pessoa mudou algo e não salvou (a mesma conta do "Voltar
 * aos modelos"). O que outra resposta da IA montou e ninguém mexeu troca sem perguntar.
 */
export const confirmarAntesDeTrocar = (estado: EstadoConstrutor | null, tocados: ReadonlySet<string>): boolean => !!estado && tocados.size > 0;

/**
 * Onde a pendência fica no construtor: no filtro do campo (resolvida quando ele tem valor), num filtro a adicionar (o
 * campo filtra, mas não há filtro dele) ou só na lista do painel (sem campo, ou campo que não filtra).
 */
export type LugarDaPendencia = { tipo: 'filtro'; uid: string; resolvida: boolean } | { tipo: 'novo_filtro'; campo: CampoCatalogo } | { tipo: 'geral' };

export interface PendenciaNaTela {
  chave: string;
  campo: string;
  /** O rótulo do campo (o da resposta ou o do catálogo); vazio sem campo. */
  rotulo: string;
  mensagem: string;
  lugar: LugarDaPendencia;
}

/** As pendências da resposta, cada uma no lugar dela no construtor de agora. */
export function pendenciasNaTela(pendencias: readonly PendenciaRespostaIa[], estado: Pick<EstadoConstrutor, 'filtros'> | null, fonte: Pick<FonteCatalogo, 'campos'> | undefined): PendenciaNaTela[] {
  return pendencias.map((p, i) => {
    const campo = fonte && p.campo ? camposDeFiltro(fonte).find((c) => c.chave === p.campo) : undefined;
    const filtro = p.campo ? estado?.filtros.find((f) => f.campo === p.campo) : undefined;
    let lugar: LugarDaPendencia = { tipo: 'geral' };
    if (filtro) lugar = { tipo: 'filtro', uid: filtro.uid, resolvida: (!!campo && editorDoFiltro(campo, filtro.operador) === 'nenhum') || filtro.valores.some((v) => v.trim() !== '') };
    else if (campo) lugar = { tipo: 'novo_filtro', campo };
    return { chave: `${i}-${p.campo}`, campo: p.campo, rotulo: p.rotulo || campo?.rotulo || '', mensagem: p.mensagem, lugar };
  });
}

/** A pendência ainda pede algo da pessoa (a do filtro com valor está resolvida). */
export const pendenciaAberta = (p: PendenciaNaTela) => !(p.lugar.tipo === 'filtro' && p.lugar.resolvida);

/**
 * Ids que levam à pendência, na ordem de preferência: o valor do filtro (ou o campo, na condição sem valor) ou a caixa
 * das pendências do cartão Filtros. Vazio: só a lista do painel.
 */
export function alvosDaPendencia(p: Pick<PendenciaNaTela, 'lugar'>): string[] {
  if (p.lugar.tipo === 'filtro') return [`filtro-${p.lugar.uid}-valor-0`, `filtro-${p.lugar.uid}-campo`];
  if (p.lugar.tipo === 'novo_filtro') return ['construtor-pendencias'];
  return [];
}

// ─── Origem da execução ───────────────────────────────────────────────────────

/** A especificação e a origem que vão a POST /relatorios/executar e /relatorios/exportar. */
export type CorpoDaExecucao = { especificacao: EspecificacaoNormalizada; origem: 'IA'; pedidoIa: string } | { especificacao: EspecificacaoRelatorio; origem: 'AVULSO' };

/**
 * Enquanto a especificação do construtor é a que a IA montou (comparando as normalizadas: a ordem das chaves e os nulos
 * não contam; o título fica fora da especificação e não conta), vai a da IA, sem transformar, com a origem IA e o
 * pedido; depois de qualquer mudança, a do construtor, com a origem AVULSO (decisões 1 e 7 da entrega 6).
 */
export function corpoDaExecucao(vinculo: VinculoIa | null | undefined, atual: EspecificacaoRelatorio): CorpoDaExecucao {
  if (vinculo && !especificacaoMudou(vinculo.especificacao, atual)) return { especificacao: vinculo.especificacao, origem: 'IA', pedidoIa: vinculo.pedidoId };
  return { especificacao: atual, origem: 'AVULSO' };
}

/** A API não aceitou o pedido à IA na execução (400 PEDIDO_IA_INVALIDO, como a especificação diferente): a tela repete como AVULSO. */
export const pedidoIaRecusado = (err: unknown): boolean => err instanceof ApiError && err.code === 'PEDIDO_IA_INVALIDO';

// ─── Mensagens ────────────────────────────────────────────────────────────────

/** O que o erro oferece: tentar de novo (o provedor, a demora, a rede), montar à mão (pelos campos) ou nada (reescrever o pedido). */
export type AcaoDoErroIa = 'tentar' | 'manual' | null;

export interface ErroIa {
  codigo: string | null;
  titulo: string;
  mensagem: string;
  /** Os erros da última tentativa (IA_NAO_MONTOU), sem repetir. */
  erros: string[];
  acao: AcaoDoErroIa;
}

const NAO_MONTOU = 'Não foi possível montar com a IA';
const STATUS_DA_BORDA: readonly number[] = [502, 503, 504, 524];

/** Os erros da última tentativa (detalhes de IA_NAO_MONTOU), só as mensagens, sem repetir, até 5. */
function errosDaTentativa(erros: unknown): string[] {
  if (!Array.isArray(erros)) return [];
  const mensagens = erros.map((e) => (e && typeof e === 'object' && typeof (e as { mensagem?: unknown }).mensagem === 'string' ? (e as { mensagem: string }).mensagem : '')).filter(Boolean);
  return [...new Set(mensagens)].slice(0, 5);
}

/** Hora (HH:MM) no fuso da instituição; inválida, vazio. */
function horaNoFuso(iso: unknown, fuso: string | undefined): string {
  if (typeof iso !== 'string') return '';
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: fuso || undefined }).format(data);
  } catch {
    return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(data);
  }
}

/**
 * O limite de pedidos (429 LIMITE_IA): a mensagem da API, que já diz quando tentar de novo no fuso da instituição; sem
 * ela (ou com a genérica), a tela monta pelos detalhes ({ limite, maximo, tenteDeNovoEm }).
 */
function mensagemDoLimite(err: ApiError, d: Record<string, unknown>, fuso?: string): string {
  if (err.message && err.message !== ERROS_RELATORIO.LIMITE_IA.mensagem) return err.message;
  const maximo = typeof d.maximo === 'number' ? d.maximo : null;
  if (d.limite === 'instituicao') return `A instituição chegou ao limite de ${maximo ?? LIMITES_RELATORIO.ia.porInstituicaoPorDia} pedidos à IA por dia. Tente de novo amanhã.`;
  const hora = horaNoFuso(d.tenteDeNovoEm, fuso);
  return `Você chegou ao limite de ${maximo ?? LIMITES_RELATORIO.ia.porUsuarioPorHora} pedidos à IA por hora. ${hora ? `Tente de novo às ${hora}.` : 'Tente de novo mais tarde.'}`;
}

/**
 * A mensagem de cada recusa de POST /relatorios/ia/montar, com o que a tela oferece: desligada e sem provedor (montar à
 * mão), limite (quando tentar de novo), recusa (reescrever), não montou (os erros e montar à mão), demorou e provedor
 * fora (tentar de novo). `fuso`: o da instituição, para a hora do limite quando a API não a escreveu.
 */
export function erroDaIa(err: unknown, opcoes: { fuso?: string } = {}): ErroIa {
  const erro = (titulo: string, mensagem: string, acao: AcaoDoErroIa, codigo: string | null = null, erros: string[] = []): ErroIa => ({ codigo, titulo, mensagem, erros, acao });
  if (!(err instanceof ApiError)) return erro(NAO_MONTOU, errorMessage(err), 'tentar');
  const codigo = err.code ?? null;
  const d = (err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? err.details : {}) as Record<string, unknown>;
  switch (codigo) {
    case 'IA_DESATIVADA':
      return erro('A IA de relatórios está desligada', `${ERROS_RELATORIO.IA_DESATIVADA.mensagem} Monte o relatório pelos campos.`, 'manual', codigo);
    case 'IA_INDISPONIVEL':
      if (d.motivo === 'SEM_PROVEDOR') return erro('A IA de relatórios não está configurada', MENSAGENS_IA_INDISPONIVEL.SEM_PROVEDOR, 'manual', codigo);
      return erro('A IA está fora do ar', ERROS_RELATORIO.IA_INDISPONIVEL.mensagem, 'tentar', codigo);
    case 'LIMITE_IA':
      return erro('Limite de pedidos à IA', mensagemDoLimite(err, d, opcoes.fuso), 'manual', codigo);
    case 'IA_RECUSOU':
      return erro('A IA não atendeu a esse pedido', ERROS_RELATORIO.IA_RECUSOU.mensagem, null, codigo);
    case 'IA_NAO_MONTOU':
      return erro('A IA não conseguiu montar o relatório', ERROS_RELATORIO.IA_NAO_MONTOU.mensagem, 'manual', codigo, errosDaTentativa(d.erros));
    case 'IA_DEMOROU':
      return erro('A IA demorou demais', ERROS_RELATORIO.IA_DEMOROU.mensagem, 'tentar', codigo);
    case 'PROIBIDO':
      return erro(NAO_MONTOU, MENSAGENS_IA_INDISPONIVEL.SEM_PERMISSAO, null, codigo);
    case 'MODULO_DESLIGADO':
      return erro(NAO_MONTOU, 'O módulo Relatórios está desligado nesta instituição. Fale com a administração do sistema.', null, codigo);
    case 'VALIDACAO': {
      const detalhes = Array.isArray(err.details) ? (err.details as { message?: unknown }[]).map((x) => (typeof x?.message === 'string' ? x.message : '')).filter(Boolean) : [];
      return erro('Confira o pedido', detalhes.join(' ') || err.message, null, codigo);
    }
    default:
      if (err.status === 0) return erro(NAO_MONTOU, MENSAGEM_SEM_CONEXAO, 'tentar', codigo);
      if (STATUS_DA_BORDA.includes(err.status)) return erro('A IA demorou demais', errorMessage(err), 'tentar', codigo);
      return erro(NAO_MONTOU, errorMessage(err) || 'Erro inesperado.', 'tentar', codigo);
  }
}

/** Texto da região viva para a resposta: montou (e preencheu, ou espera a confirmação), fora do escopo ou esclarecer. */
export function anuncioDaResposta(r: Pick<RespostaMontarIa, 'situacao' | 'titulo' | 'motivo' | 'pendencias'>, aplicada: boolean): string {
  if (r.situacao === 'fora_do_escopo') return `Esse pedido não dá para montar. ${r.motivo ?? ''}`.trim();
  if (r.situacao === 'esclarecer') return `A IA precisa de mais detalhes. ${r.motivo ?? ''}`.trim();
  if (!aplicada) return `A IA montou o relatório "${r.titulo}". O construtor tem mudanças: escolha se quer substituir.`;
  const n = r.pendencias.length;
  const faltam = n === 0 ? '' : n === 1 ? ' Falta 1 item para você decidir.' : ` Faltam ${n} itens para você decidir.`;
  return `A IA montou o relatório "${r.titulo}" e preencheu o construtor.${faltam} Confira os campos e gere a prévia.`;
}

/** Texto da região viva para o erro. */
export const anuncioDoErro = (e: Pick<ErroIa, 'titulo' | 'mensagem'>) => `${e.titulo}. ${e.mensagem}`;
