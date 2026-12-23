/**
 * Regras das telas do atendimento (Fase 1, entrega 3: /atendimento, /atendimentos e /atendimentos/validacao): a consulta
 * da lista, os filtros rápidos, os rótulos e as marcas, o que o cancelamento faz, os desfechos de quem encerra, os
 * procedimentos com a crítica, os documentos, o registro com data passada, o preceptor e os atalhos. Sem React, para os
 * testes da web; as regras de negócio são as de @omnisaude/shared (atendimento.ts), a mesma conta da API.
 */
import {
  RISK_COLORS,
  DESFECHOS_ATENDIMENTO,
  DIAS_DATA_PASSADA,
  LIMITES_PROCEDIMENTOS,
  REGRAS_PRE_GLOSA,
  SITUACOES_EXIBIDAS_ATENDIMENTO,
  TIPOS_ATENDIMENTO,
  TIPOS_DOCUMENTO,
  consultaAutomatica,
  consultaDaSigtap,
  consultaDoCid,
  dataValida,
  desfechoPermitido,
  formatarCid,
  normalizarCid,
  preceptorElegivel,
  papelClinico,
  somarDias,
  tipoDoAtendimentoDaAgenda,
  validarDataPassada,
  validarProcedimentos,
  type AgendamentoDoAtendimento,
  type AlterarPreceptoria,
  type CriticaDoProcedimento,
  type DesfechoAtendimento,
  type DocumentoDisponivel,
  type ErroDeCampo,
  type ItemSigtap,
  type LotacaoPreceptoria,
  type PainelAtendimento,
  type PedidoDocumento,
  type Permission,
  type PreceptorOpcao,
  type ProcedimentoDoRegistro,
  type ProcedimentoInformado,
  type RegistrarDataPassada,
  type RegistroResumo,
  type ResultadoCancelamentoAtendimento,
  type RiskColor,
  type Role,
  type SituacaoExibidaAtendimento,
  type TipoAtendimento,
  type TipoDocumento,
  type ValidarRegistro,
} from '@omnisaude/shared';
import { emCampoDeTexto } from '@/components/agenda/agenda-regras';

// ─── Situação exibida: selo e filtros rápidos ─────────────────────────────────

/** A cor do selo de cada situação exibida (o texto vai sempre junto: a cor nunca sozinha). */
export const TOM_DA_SITUACAO: Record<SituacaoExibidaAtendimento, 'slate' | 'blue' | 'green' | 'amber' | 'red' | 'violet'> = {
  ABERTO: 'amber',
  TRIADO: 'amber',
  EM_ATENDIMENTO: 'blue',
  AGUARDANDO_PRECEPTOR: 'violet',
  REALIZADO: 'green',
  ENCERRADO_SEM_REGISTRO: 'slate',
  CANCELADO: 'red',
  EVADIU: 'red',
};

/** Os filtros rápidos da lista (docs/ATENDIMENTO.md, 8.2): "Aguardando" junta o que espera, classificado ou não. */
export const FILTROS_RAPIDOS = {
  TODOS: { rotulo: 'Todos', situacoes: [] },
  AGUARDANDO: { rotulo: 'Aguardando', situacoes: ['ABERTO', 'TRIADO'] },
  EM_ATENDIMENTO: { rotulo: 'Em atendimento', situacoes: ['EM_ATENDIMENTO'] },
  AGUARDANDO_PRECEPTOR: { rotulo: 'Aguardando o preceptor', situacoes: ['AGUARDANDO_PRECEPTOR'] },
  REALIZADO: { rotulo: 'Realizados', situacoes: ['REALIZADO'] },
  ENCERRADO_SEM_REGISTRO: { rotulo: 'Encerrados sem registro', situacoes: ['ENCERRADO_SEM_REGISTRO'] },
  CANCELADO: { rotulo: 'Cancelados', situacoes: ['CANCELADO'] },
  EVADIU: { rotulo: 'Evasão', situacoes: ['EVADIU'] },
} as const satisfies Record<string, { rotulo: string; situacoes: readonly SituacaoExibidaAtendimento[] }>;
export type FiltroRapido = keyof typeof FILTROS_RAPIDOS;
export const ORDEM_DOS_FILTROS = Object.keys(FILTROS_RAPIDOS) as FiltroRapido[];

/** A contagem de um filtro rápido pela contagem da API (porSituacao); null enquanto a lista não veio. */
export function contagemDoFiltro(filtro: FiltroRapido, porSituacao: Partial<Record<SituacaoExibidaAtendimento, number>> | null | undefined): number | null {
  if (!porSituacao) return null;
  const situacoes: readonly SituacaoExibidaAtendimento[] = filtro === 'TODOS' ? (Object.keys(SITUACOES_EXIBIDAS_ATENDIMENTO) as SituacaoExibidaAtendimento[]) : FILTROS_RAPIDOS[filtro].situacoes;
  return situacoes.reduce((s, x) => s + (porSituacao[x] ?? 0), 0);
}

// ─── Lista: a consulta ────────────────────────────────────────────────────────

export interface FiltroDaLista {
  /** O dia (AAAA-MM-DD; hoje ao abrir). */
  data: string;
  /** "Abertos de dias anteriores": os abertos do dia e os de antes que continuam abertos. */
  anteriores: boolean;
  rapido: FiltroRapido;
  /** "Meus": o profissional, os de que é o responsável; o acadêmico, os que conduz. */
  meus: boolean;
  texto: string;
  pagina: number;
}

export const filtroInicial = (hoje: string): FiltroDaLista => ({ data: hoje, anteriores: false, rapido: 'TODOS', meus: false, texto: '', pagina: 1 });

/** O erro do campo da data, ou null. O dia futuro não tem atendimento a mostrar. */
export function erroDaData(data: string, hoje: string): string | null {
  if (!data || !dataValida(data)) return 'Informe a data (dd/mm/aaaa)';
  if (data > hoje) return 'O dia ainda não chegou';
  return null;
}

/** GET /atendimento/lista (FiltroAtendimentos), ou null com a data errada. */
export function consultaDaLista(f: FiltroDaLista, sessao: { usuarioId: string; academico: boolean }, hoje: string): string | null {
  if (erroDaData(f.data, hoje)) return null;
  const q = new URLSearchParams({ data: f.data });
  if (f.anteriores) q.set('abertos', 'true');
  const situacoes = FILTROS_RAPIDOS[f.rapido].situacoes;
  if (situacoes.length) q.set('situacao', situacoes.join(','));
  if (f.meus) q.set(sessao.academico ? 'academicoId' : 'responsavelId', sessao.usuarioId);
  const texto = f.texto.trim();
  if (texto) q.set('texto', texto);
  if (f.pagina > 1) q.set('pagina', String(f.pagina));
  return `/atendimento/lista?${q.toString()}`;
}

/**
 * Os atendimentos de hoje para o comprovante de comparecimento (a aba Comprovantes da Recepção): a busca pelo nome, CNS,
 * CPF ou número do atendimento e a página. Todas as situações: o comprovante vale do aberto ao encerrado (e a evasão); o
 * cancelado vem sem o Comprovante (acoes.comprovante).
 */
export function consultaDosComprovantes(hoje: string, texto: string, pagina = 1): string {
  const q = new URLSearchParams({ data: hoje });
  const t = texto.trim();
  if (t) q.set('texto', t);
  if (pagina > 1) q.set('pagina', String(pagina));
  return `/atendimento/lista?${q.toString()}`;
}

/** O texto anunciado (aria-live) depois de cada busca da lista. */
export function anuncioDaLista(total: number, pagina: number, paginas: number): string {
  const n = total === 0 ? 'Nenhum atendimento' : total === 1 ? '1 atendimento' : `${total} atendimentos`;
  return paginas > 1 ? `${n}. Página ${pagina} de ${paginas}.` : `${n}.`;
}

export const totalDePaginas = (total: number, porPagina: number) => Math.max(1, Math.ceil(total / Math.max(1, porPagina)));

/** A cor da classificação de risco da linha (a da API é texto), ou null se não houve classificação. */
export function corDaClassificacao(c: string | null | undefined): RiskColor | null {
  return c && (RISK_COLORS as readonly string[]).includes(c) ? (c as RiskColor) : null;
}

/** A linha da lista: Assumir (o profissional, fora do que um acadêmico conduz) ou Abrir. */
export function acaoDaLinha(i: { acoes: Pick<PainelAtendimento['acoes'], 'assumir'> }): 'ASSUMIR' | 'ABRIR' {
  return i.acoes.assumir ? 'ASSUMIR' : 'ABRIR';
}

// ─── Rótulos ──────────────────────────────────────────────────────────────────

/** "07:30" do instante no fuso da instituição. */
export function horaNoFuso(instante: string | null | undefined, fuso: string): string {
  if (!instante) return '—';
  const d = new Date(instante);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

/** O agendamento da chegada: "07:00 · Clínica médica · Dra. Carla" (sem repetir o profissional que já está no nome da agenda). */
export function rotuloDoAgendamento(a: Pick<AgendamentoDoAtendimento, 'rotulo' | 'agenda' | 'profissional'> | null | undefined): string | null {
  if (!a) return null;
  const partes = [a.rotulo, a.agenda.nome];
  if (!a.agenda.nome.toLowerCase().includes(a.profissional.nome.toLowerCase())) partes.push(a.profissional.nome);
  return partes.filter(Boolean).join(' · ');
}

/** Quem conduz: "Acadêmico: Ana · Preceptor: Dr. Paulo", ou o responsável. */
export function linhaDoResponsavel(a: { responsavel: { nome: string } | null; academico: { nome: string } | null }): string {
  if (a.academico) return `Acadêmico: ${a.academico.nome} · Preceptor: ${a.responsavel?.nome ?? 'a escolher'}`;
  return a.responsavel ? `Responsável: ${a.responsavel.nome}` : 'Sem responsável ainda';
}

export const rotuloDoTipo = (tipo: TipoAtendimento) => TIPOS_ATENDIMENTO[tipo] ?? tipo;

export interface Marca {
  rotulo: string;
  /** A explicação (título do selo e texto para o leitor de tela). */
  dica: string | null;
  tom: 'slate' | 'amber' | 'violet' | 'red' | 'blue';
}

/**
 * As marcas do atendimento no painel: "Registrado depois" (o motivo, quem e quando registrou), "Importado do sistema
 * anterior", a chegada desfeita do cancelado e uma "Preceptor trocado" por troca, da mais antiga para a mais nova
 * (quando, quem trocou, de quem para quem e o motivo). `dataHora` formata o instante no fuso da instituição.
 */
export function marcasDoPainel(p: Pick<PainelAtendimento, 'dataPassada' | 'registradoEm' | 'legado' | 'chegadaDesfeitaDe' | 'trocasDePreceptor'>, dataHora: (v: string) => string): Marca[] {
  const out: Marca[] = [];
  if (p.dataPassada) {
    const quem = p.dataPassada.registradoPor ? ` por ${p.dataPassada.registradoPor.nome}` : '';
    out.push({ rotulo: 'Registrado depois', dica: `Registrado em ${dataHora(p.registradoEm)}${quem}. Motivo: ${p.dataPassada.motivo}`, tom: 'amber' });
  }
  if (p.legado) out.push({ rotulo: 'Importado do sistema anterior', dica: `${p.legado.sistema}, código ${p.legado.codigo}`, tom: 'slate' });
  if (p.chegadaDesfeitaDe) out.push({ rotulo: 'Chegada desfeita', dica: `Do agendamento nº ${p.chegadaDesfeitaDe.codigo}`, tom: 'slate' });
  const preceptor = (u: { nome: string } | null) => u?.nome || 'sem preceptor';
  // `?? []`: durante a troca de versão, a tela nova pode ler o painel da API anterior, ainda sem o campo.
  for (const t of p.trocasDePreceptor ?? []) {
    const quem = t.por?.nome ? ` por ${t.por.nome}` : '';
    out.push({ rotulo: 'Preceptor trocado', dica: `Em ${dataHora(t.em)}${quem}: de ${preceptor(t.de)} para ${preceptor(t.para)}. Motivo: ${t.motivo}`, tom: 'slate' });
  }
  return out;
}

/** As marcas da linha da lista: registrado depois e aberto de um dia anterior. */
export function marcasDaLinha(i: { registradoDepois: boolean; abertoDesde: string | null }, data: (v: string) => string): Marca[] {
  const out: Marca[] = [];
  if (i.registradoDepois) out.push({ rotulo: 'Registrado depois', dica: 'Atendimento registrado com data passada', tom: 'amber' });
  if (i.abertoDesde) out.push({ rotulo: `Aberto desde ${data(i.abertoDesde)}`, dica: 'Aberto de um dia anterior: encerre, cancele ou marque a evasão', tom: 'red' });
  return out;
}

// ─── Quem é a sessão ──────────────────────────────────────────────────────────

export interface SessaoDoAtendimento {
  usuarioId: string;
  papel: Role;
  permissoes: readonly Permission[];
  cbo: string;
  /** Tipo da unidade da sessão (UBS, UPA, HOSPITAL...). */
  unidadeTipo: string;
}

export const ehAcademico = (s: Pick<SessaoDoAtendimento, 'papel'>) => s.papel === 'ACADEMICO';

/**
 * A tela lê o conteúdo clínico (GET /clinical/encounters/:id): o profissional, sempre; o acadêmico, só no atendimento
 * que conduz (o aguardando, ele vê só o cabeçalho do painel, para assumir).
 */
export function lerConteudoClinico(p: Pick<PainelAtendimento, 'academico'> | null | undefined, s: Pick<SessaoDoAtendimento, 'papel' | 'usuarioId'>): boolean {
  if (!p) return false;
  return !ehAcademico(s) || p.academico?.id === s.usuarioId;
}

/** As abas do atendimento: o acadêmico só tem a Evolução (sem prescrição, exames nem encaminhamentos). */
export const ABAS_DO_ATENDIMENTO = [
  { valor: 'evolucao', rotulo: 'Evolução (SOAP)' },
  { valor: 'prescricao', rotulo: 'Prescrição' },
  { valor: 'exames', rotulo: 'Exames' },
  { valor: 'encaminhamentos', rotulo: 'Encaminhamentos' },
] as const;
export type AbaDoAtendimento = (typeof ABAS_DO_ATENDIMENTO)[number]['valor'];

export function abasDoAtendimento(s: Pick<SessaoDoAtendimento, 'papel'>): AbaDoAtendimento[] {
  return ehAcademico(s) ? ['evolucao'] : ABAS_DO_ATENDIMENTO.map((a) => a.valor);
}

// ─── Encerrar ─────────────────────────────────────────────────────────────────

/**
 * Os desfechos do diálogo Encerrar (desfechoPermitido): o médico e o multiprofissional, todos; a enfermagem, o acadêmico
 * e quem fecha o dia, alta, encaminhamento e evasão. A evasão entra só quando vale (acoes.evasao: sem rascunho); ela
 * também tem o botão próprio, com o motivo quando não vale.
 */
export function desfechosDoEncerramento(ator: { papel: Role; permissoes: readonly Permission[] }, evasao = false): DesfechoAtendimento[] {
  return (Object.keys(DESFECHOS_ATENDIMENTO) as DesfechoAtendimento[]).filter((d) => (d !== 'EVASAO' || evasao) && desfechoPermitido(ator, d));
}

/** O rótulo do desfecho no diálogo (a internação diz que aciona o NIR, como antes). */
export function rotuloDoDesfecho(d: DesfechoAtendimento): string {
  return d === 'INTERNACAO' ? 'Internação (aciona o NIR)' : DESFECHOS_ATENDIMENTO[d];
}

// ─── Cancelar e desfazer a chegada ────────────────────────────────────────────

export type ModoDoCancelamento = 'cancelar' | 'desfazer';

/** Os rascunhos ainda não enviados (do profissional ou do acadêmico) do painel. */
const rascunhos = (p: Pick<PainelAtendimento, 'registros'>) => p.registros.filter((r) => r.situacao === 'RASCUNHO');

/** Quantos rascunhos de quem cancela vão ser descartados. */
export function rascunhosMeus(p: Pick<PainelAtendimento, 'registros'>, usuarioId: string): number {
  return rascunhos(p).filter((r) => r.autor.id === usuarioId).length;
}

/**
 * Por que o cancelamento (e a chegada desfeita) não vale, para a dica: o motivo da API e, quando há rascunho de outro
 * profissional, o nome de quem escreveu (só quem escreveu assina ou descarta).
 */
export function motivoDoCancelamento(p: Pick<PainelAtendimento, 'registros' | 'acoes'>, usuarioId: string): string | null {
  const motivo = p.acoes.motivos.cancelar ?? null;
  if (!motivo) return null;
  const outros = [
    ...new Set(
      rascunhos(p)
        .filter((r) => r.autor.id !== usuarioId)
        .map((r) => r.autor.nome),
    ),
  ];
  return outros.length && /rascunho de outro/i.test(motivo) ? `${motivo} (rascunho de ${outros.join(', ')})` : motivo;
}

/**
 * O que vai acontecer, para o diálogo: os rascunhos de quem cancela descartados, os pedidos de exame só solicitados
 * cancelados, a classificação de risco que fica e o agendamento de volta (com a vaga).
 */
export function consequenciasDoCancelamento(args: {
  painel: Pick<PainelAtendimento, 'registros' | 'agendamento'>;
  usuarioId: string;
  /** Pedidos de exame só solicitados (os coletados impedem o cancelamento). */
  examesPendentes: number;
  temClassificacao: boolean;
  modo: ModoDoCancelamento;
}): string[] {
  const out: string[] = [];
  const meus = rascunhosMeus(args.painel, args.usuarioId);
  if (meus) out.push(meus === 1 ? '1 rascunho seu será descartado' : `${meus} rascunhos seus serão descartados`);
  if (args.examesPendentes) out.push(args.examesPendentes === 1 ? '1 pedido de exame será cancelado' : `${args.examesPendentes} pedidos de exame serão cancelados`);
  if (args.temClassificacao) out.push('A classificação de risco fica registrada (o ato aconteceu)');
  const ag = args.painel.agendamento;
  if (ag) out.push(`O agendamento nº ${ag.codigo} volta para Agendado (ou Confirmado, se a presença tinha sido confirmada), com a mesma vaga`);
  else out.push('O atendimento fica cancelado e sai dos abertos');
  if (args.modo === 'desfazer') out.push('A chegada pode ser registrada de novo');
  return out;
}

/** A mensagem depois de cancelar ou desfazer a chegada. */
export function mensagemDoCancelamento(r: Pick<ResultadoCancelamentoAtendimento, 'atendimentoMantido' | 'rascunhosDescartados' | 'examesCancelados'>, modo: ModoDoCancelamento): string {
  const base = r.atendimentoMantido ? 'Chegada desfeita. O atendimento já existia antes da chegada e continua aberto.' : modo === 'desfazer' ? 'Chegada desfeita e atendimento cancelado.' : 'Atendimento cancelado.';
  const extras = [r.rascunhosDescartados ? `${r.rascunhosDescartados} rascunho(s) descartado(s)` : null, r.examesCancelados ? `${r.examesCancelados} pedido(s) de exame cancelado(s)` : null].filter(Boolean);
  return extras.length ? `${base} ${extras.join('; ')}.` : base;
}

// ─── Registros do acadêmico ───────────────────────────────────────────────────

/** O registro do painel pelo id (a situação de envio e devolução não vem no conteúdo clínico). */
export const registroDoPainel = (p: Pick<PainelAtendimento, 'registros'> | null | undefined, id: string | null | undefined) => (id ? (p?.registros.find((r) => r.id === id) ?? null) : null);

/** "Registrado por <acadêmico>; validado por <preceptor>" (o registro validado é do preceptor; quem escreveu fica). */
export function autoriaDoRegistro(r: Pick<RegistroResumo, 'academico' | 'validadoPor' | 'autor'> | null): string | null {
  if (!r?.academico) return null;
  return r.validadoPor ? `Registrado por ${r.academico.nome}; validado por ${r.validadoPor.nome}` : `Registrado por ${r.academico.nome}`;
}

/** Os registros de outros com o preceptor (aguardando ou devolvidos), para o profissional ver no atendimento. */
export function registrosComPreceptor(p: Pick<PainelAtendimento, 'registros'>, usuarioId: string): RegistroResumo[] {
  return p.registros.filter((r) => r.autor.id !== usuarioId && (r.situacao === 'AGUARDANDO_PRECEPTOR' || r.situacao === 'DEVOLVIDO'));
}

// ─── Procedimentos (SIGTAP) e crítica ─────────────────────────────────────────

/** O procedimento no formulário: o código e o nome vêm da busca da SIGTAP; a quantidade e o CID se digitam. */
export interface ItemProcedimento {
  chave: string;
  codigo: string;
  nome: string | null;
  quantidade: string;
  cid: string | null;
  instrumento: 'BPA_I' | 'BPA_C' | null;
  compativelComCbo: boolean | null;
  exigeCid: boolean;
}

let sequencia = 0;
const novaChave = () => `p${++sequencia}`;

/** "0301010072" → "03.01.01.007-2" (a máscara do código da SIGTAP). */
export function formatarSigtap(codigo: string): string {
  return /^\d{10}$/.test(codigo) ? `${codigo.slice(0, 2)}.${codigo.slice(2, 4)}.${codigo.slice(4, 6)}.${codigo.slice(6, 9)}-${codigo.slice(9)}` : codigo;
}

export function rotuloDoInstrumento(i: 'BPA_I' | 'BPA_C' | null): string {
  return i === 'BPA_I' ? 'BPA-I' : i === 'BPA_C' ? 'BPA-C' : 'Fora do BPA';
}

export function itemDaSigtap(s: ItemSigtap): ItemProcedimento {
  return { chave: novaChave(), codigo: s.codigo, nome: s.nome, quantidade: '1', cid: null, instrumento: s.instrumento, compativelComCbo: s.compativelComCbo, exigeCid: s.exigeCid };
}

export function itensDoRegistro(lista: readonly ProcedimentoDoRegistro[]): ItemProcedimento[] {
  return lista.map((p) => ({
    chave: novaChave(),
    codigo: p.codigo,
    nome: p.nome,
    quantidade: String(p.quantidade),
    cid: p.cid ? normalizarCid(p.cid) : null,
    instrumento: p.instrumento,
    compativelComCbo: null,
    exigeCid: p.critica.some((c) => c.regra === 'CID_OBRIGATORIO'),
  }));
}

/** O que vai à API (ProcedimentoInformado[]): a quantidade digitada vira número (a validação diz se não serve). */
export function informados(itens: readonly ItemProcedimento[]): ProcedimentoInformado[] {
  return itens.map((i) => {
    const q = i.quantidade.trim();
    return { codigo: i.codigo, quantidade: /^\d+$/.test(q) ? Number(q) : Number.NaN, ...(i.cid ? { cid: i.cid } : {}) };
  });
}

/** Os erros por campo (procedimentos.0.quantidade...), a primeira mensagem de cada um. */
export function errosDosProcedimentos(itens: readonly ItemProcedimento[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of validarProcedimentos(informados(itens))) out[e.campo] ??= e.mensagem;
  return out;
}

/** Só os itens que a API aceita (para a crítica enquanto digita): código de 10 dígitos, sem repetir, quantidade válida. */
export function paraCritica(itens: readonly ItemProcedimento[]): ProcedimentoInformado[] {
  const vistos = new Set<string>();
  return informados(itens).filter((p) => {
    const ok = /^\d{10}$/.test(p.codigo) && Number.isInteger(p.quantidade) && p.quantidade >= 1 && p.quantidade <= LIMITES_PROCEDIMENTOS.quantidadeMax && !vistos.has(p.codigo) && (!p.cid || !!normalizarCid(p.cid));
    vistos.add(p.codigo);
    return ok;
  });
}

/** A crítica de cada código (a resposta da API vem na ordem do pedido; o código não se repete). */
export function criticaPorCodigo(itens: readonly Pick<ProcedimentoDoRegistro, 'codigo' | 'critica'>[]): Map<string, CriticaDoProcedimento[]> {
  return new Map(itens.map((i) => [i.codigo, i.critica]));
}

/** Bloqueio (vermelho: impede assinar) e aviso (âmbar: fica na crítica do faturamento). */
export function separarCritica(c: readonly CriticaDoProcedimento[]): { bloqueios: CriticaDoProcedimento[]; avisos: CriticaDoProcedimento[] } {
  return { bloqueios: c.filter((x) => x.bloqueia), avisos: c.filter((x) => !x.bloqueia) };
}

/** O texto da linha da crítica: o rótulo curto da regra e a mensagem. */
export function textoDaCritica(c: CriticaDoProcedimento): string {
  const rotulo = REGRAS_PRE_GLOSA[c.regra] ?? c.regra;
  return c.mensagem && c.mensagem !== rotulo ? `${rotulo}: ${c.mensagem}` : rotulo;
}

/** O resumo anunciado (aria-live) da crítica. */
export function resumoDaCritica(mapa: ReadonlyMap<string, readonly CriticaDoProcedimento[]>): string {
  let b = 0;
  let a = 0;
  for (const c of mapa.values())
    for (const x of c) {
      if (x.bloqueia) b++;
      else a++;
    }
  if (!b && !a) return 'Crítica: nenhum problema nos procedimentos.';
  const partes = [b ? (b === 1 ? '1 bloqueio' : `${b} bloqueios`) : null, a ? (a === 1 ? '1 aviso' : `${a} avisos`) : null].filter(Boolean);
  return `Crítica: ${partes.join(' e ')}.`;
}

/** Os procedimentos ficam fora da UBS: lá a produção vai pelo e-SUS APS, não pelo BPA. */
export const mostrarProcedimentos = (unidadeTipo: string | null | undefined) => unidadeTipo !== 'UBS';

/**
 * "A consulta 03.01.01.007-2 entra sozinha na assinatura" (consultaAutomatica pelo CBO de quem assina), ou null. O
 * acadêmico não assina: a consulta entra na validação, pelo CBO do preceptor (da mesma profissão: a mesma consulta).
 */
export function linhaDaConsultaAutomatica(cbo: string, tipo: TipoAtendimento | null | undefined, unidadeTipo: string | null | undefined, academico = false): string | null {
  if (!mostrarProcedimentos(unidadeTipo)) return null;
  const c = consultaAutomatica(cbo, tipo === 'URGENCIA');
  return c ? `A consulta ${formatarSigtap(c)} entra sozinha ${academico ? 'quando o preceptor validar' : 'na assinatura'}` : null;
}

// ─── Documentos ───────────────────────────────────────────────────────────────

/** O pedido do PDF (POST /atendimento/encounters/:id/documentos), ou null quando o documento não tem a referência. */
export function pedidoDoDocumento(d: Pick<DocumentoDisponivel, 'tipo' | 'referenciaId'>, opcoes: { acompanhante?: string } = {}): PedidoDocumento | null {
  switch (d.tipo) {
    case 'RECEITA':
      return d.referenciaId ? { tipo: 'RECEITA', prescricaoId: d.referenciaId } : null;
    case 'PEDIDO_EXAME':
      return { tipo: 'PEDIDO_EXAME' };
    case 'ATESTADO':
      return d.referenciaId ? { tipo: 'ATESTADO', registroId: d.referenciaId } : null;
    case 'COMPROVANTE': {
      const acompanhante = opcoes.acompanhante?.trim();
      return acompanhante ? { tipo: 'COMPROVANTE', acompanhante } : { tipo: 'COMPROVANTE' };
    }
    case 'GUIA_REFERENCIA':
      return null;
  }
}

/** Onde pedir o PDF: o documento do atendimento ou a guia do encaminhamento (rota dos encaminhamentos). */
export function rotaDoDocumento(atendimentoId: string, d: Pick<DocumentoDisponivel, 'tipo' | 'referenciaId'>, opcoes: { acompanhante?: string } = {}): { caminho: string; corpo: PedidoDocumento | null } | null {
  if (d.tipo === 'GUIA_REFERENCIA') return d.referenciaId ? { caminho: `/encaminhamentos/${encodeURIComponent(d.referenciaId)}/guia`, corpo: null } : null;
  const corpo = pedidoDoDocumento(d, opcoes);
  return corpo ? { caminho: `/atendimento/encounters/${encodeURIComponent(atendimentoId)}/documentos`, corpo } : null;
}

const ARQUIVO: Record<TipoDocumento, string> = { RECEITA: 'receita', PEDIDO_EXAME: 'pedido-de-exames', ATESTADO: 'atestado', COMPROVANTE: 'comprovante', GUIA_REFERENCIA: 'guia-de-referencia' };

/** O nome do PDF salvo quando o navegador não abre a aba (receita-atendimento-123.pdf). */
export const nomeDoPdf = (tipo: TipoDocumento, codigo: number | string) => `${ARQUIVO[tipo]}-atendimento-${codigo}.pdf`;

export const rotuloDoTipoDeDocumento = (tipo: TipoDocumento) => TIPOS_DOCUMENTO[tipo] ?? tipo;

// ─── Registro com data passada ────────────────────────────────────────────────

/** O agendamento escolhido: um id, "SEM" (sem agendamento, com o horário) ou "" (nada escolhido ainda). */
export interface FormDataPassada {
  pacienteId: string;
  data: string;
  agendamento: string;
  horario: string;
  tipo: 'AMBULATORIAL' | 'ODONTOLOGICO' | 'DOMICILIAR';
  motivo: string;
}

export const SEM_AGENDAMENTO = 'SEM';

/** O primeiro e o último dia aceitos (de 7 dias atrás a ontem). */
export function limitesDaDataPassada(hoje: string): { min: string; max: string } {
  return { min: somarDias(hoje, -DIAS_DATA_PASSADA), max: somarDias(hoje, -1) };
}

/** O tipo inicial: o da ocupação de quem registra (o odontológico só para a saúde bucal). */
export function tipoInicialDaDataPassada(cbo: string): FormDataPassada['tipo'] {
  return tipoDoAtendimentoDaAgenda(cbo);
}

export function formDataPassadaVazio(hoje: string, cbo: string): FormDataPassada {
  return { pacienteId: '', data: somarDias(hoje, -1), agendamento: '', horario: '', tipo: tipoInicialDaDataPassada(cbo), motivo: '' };
}

/**
 * Os erros por campo (validarDataPassada, a da API) e os da tela: a pessoa e a escolha do agendamento (um dos dela
 * naquele dia ou "sem agendamento"). `temAgendamentos`: a pessoa tem agendamento elegível no dia.
 */
export function validarFormDataPassada(f: FormDataPassada, hoje: string, temAgendamentos: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  if (!f.pacienteId) out.pacienteId = 'Escolha a pessoa';
  const semAgendamento = f.agendamento === SEM_AGENDAMENTO || (!temAgendamentos && !f.agendamento);
  if (temAgendamentos && !f.agendamento) out.agendamento = 'Escolha o agendamento ou "Sem agendamento"';
  const erros: ErroDeCampo[] = validarDataPassada({ data: f.data, horario: semAgendamento ? f.horario : null, agendamentoId: semAgendamento ? null : f.agendamento || null, motivo: f.motivo }, hoje);
  for (const e of erros) if (!(e.campo === 'horario' && !semAgendamento)) out[e.campo] ??= e.mensagem;
  return out;
}

export function corpoDaDataPassada(f: FormDataPassada): RegistrarDataPassada {
  const comAgendamento = !!f.agendamento && f.agendamento !== SEM_AGENDAMENTO;
  return {
    pacienteId: f.pacienteId,
    data: f.data,
    ...(comAgendamento ? { agendamentoId: f.agendamento } : { horario: f.horario }),
    tipo: f.tipo,
    motivo: f.motivo.trim(),
  };
}

/** Os tipos que a tela oferece: ambulatorial e domiciliar; o odontológico só para quem é da saúde bucal. */
export function tiposDaDataPassada(cbo: string): FormDataPassada['tipo'][] {
  return tipoDoAtendimentoDaAgenda(cbo) === 'ODONTOLOGICO' ? ['ODONTOLOGICO', 'AMBULATORIAL', 'DOMICILIAR'] : ['AMBULATORIAL', 'DOMICILIAR'];
}

// ─── Preceptor ────────────────────────────────────────────────────────────────

/** Os preceptores na ordem do diálogo: o sugerido primeiro, depois os da agenda e o padrão, e o nome. */
export function ordenarPreceptores(elegiveis: readonly PreceptorOpcao[], sugerido: string | null): PreceptorOpcao[] {
  const peso = (p: PreceptorOpcao) => (p.id === sugerido ? 0 : p.daAgenda ? 1 : p.padrao ? 2 : 3);
  return [...elegiveis].sort((a, b) => peso(a) - peso(b) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** As marcas da opção: "sugerido", "da agenda", "padrão". */
export function marcasDoPreceptor(p: PreceptorOpcao, sugerido: string | null): string[] {
  return [p.id === sugerido ? 'sugerido' : null, p.daAgenda ? 'profissional da agenda' : null, p.padrao ? 'preceptor padrão' : null].filter((x): x is string => !!x);
}

export const validarPreceptor = (id: string) => (id ? null : 'Escolha o preceptor');

// ─── Administração: preceptoria ───────────────────────────────────────────────

export type FiltroDaPreceptoria = 'TODOS' | 'PRECEPTORES' | 'ACADEMICOS';

/** As lotações da tela, pelo filtro e pelo nome (sem acento). */
export function filtrarLotacoes(lista: readonly LotacaoPreceptoria[], filtro: FiltroDaPreceptoria, texto: string): LotacaoPreceptoria[] {
  const termo = semAcentoMin(texto);
  return lista.filter((l) => {
    if (filtro === 'PRECEPTORES' && !papelClinico(l.papel)) return false;
    if (filtro === 'ACADEMICOS' && l.papel !== 'ACADEMICO') return false;
    return !termo || semAcentoMin(l.usuario.nome).includes(termo);
  });
}

/** Os preceptores elegíveis para o acadêmico (preceptorElegivel), para o preceptor padrão. */
export function elegiveisParaAcademico(academico: LotacaoPreceptoria, lista: readonly LotacaoPreceptoria[]): LotacaoPreceptoria[] {
  const comoRegra = (l: LotacaoPreceptoria) => ({ usuarioId: l.usuario.id, papel: l.papel, cbo: l.cbo, ativa: l.ativa, preceptor: l.preceptor });
  return lista.filter((l) => preceptorElegivel(comoRegra(l), { usuarioId: academico.usuario.id, cbo: academico.cbo }));
}

/** "Preceptor habilitado" só na lotação de papel clínico (médico, enfermagem, multiprofissional). */
export const podeSerPreceptor = (l: Pick<LotacaoPreceptoria, 'papel'>) => papelClinico(l.papel);

/** O corpo do PATCH de uma lotação. */
export function corpoDaPreceptoria(mudanca: { preceptor?: boolean; preceptorPadraoId?: string | null }): AlterarPreceptoria {
  return { ...(mudanca.preceptor !== undefined ? { preceptor: mudanca.preceptor } : {}), ...(mudanca.preceptorPadraoId !== undefined ? { preceptorPadraoId: mudanca.preceptorPadraoId } : {}) };
}

function semAcentoMin(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

// ─── Administração: tabela CID-10 ─────────────────────────────────────────────

export const TAMANHO_MAXIMO_CID = 10 * 1024 * 1024;

/** O arquivo do DATASUS (CID10CSV.ZIP): zip de até 10 MB. */
export function validarArquivoCid(arquivo: { name: string; size: number } | null): string | null {
  if (!arquivo) return 'Escolha o arquivo CID10CSV.ZIP do DATASUS';
  if (!/\.zip$/i.test(arquivo.name)) return 'O arquivo do DATASUS é um .zip (CID10CSV.ZIP)';
  if (arquivo.size > TAMANHO_MAXIMO_CID) return 'O arquivo passa de 10 MB';
  if (arquivo.size === 0) return 'O arquivo está vazio';
  return null;
}

/**
 * Os cabeçalhos da carga da CID-10 (zip cru): o nome vai no Content-Disposition (filename* em UTF-8, RFC 5987, porque o
 * cabeçalho só leva ASCII), para a situação da tabela mostrar o arquivo carregado.
 */
export function cabecalhosDaCargaCid(nome: string): Record<string, string> {
  return { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(nome)}` };
}

// ─── Validação do preceptor ───────────────────────────────────────────────────

export interface TextoDoRegistro {
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  /** "CID10:J189" ou "CIAP2:K86", como o registro guarda. */
  codes: { system: 'CID10' | 'CIAP2'; code: string }[];
}

const chaveDosCodigos = (c: TextoDoRegistro['codes']) =>
  c
    .map((x) => `${x.system}:${x.code}`)
    .sort()
    .join('|');

/** O corpo da validação: só o que o preceptor mudou (sem mudança, o corpo vazio valida como está). */
export function corpoDaValidacao(original: TextoDoRegistro, editado: TextoDoRegistro, procedimentos: { original: readonly ProcedimentoInformado[]; editado: readonly ProcedimentoInformado[] }): ValidarRegistro {
  const out: ValidarRegistro = {};
  for (const campo of ['subjective', 'objective', 'assessment', 'plan'] as const) if (original[campo].trim() !== editado[campo].trim()) out[campo] = editado[campo].trim();
  if (chaveDosCodigos(original.codes) !== chaveDosCodigos(editado.codes)) out.codes = editado.codes;
  const p = (l: readonly ProcedimentoInformado[]) => JSON.stringify(l.map((x) => [x.codigo, x.quantidade, x.cid ?? null]));
  if (p(procedimentos.original) !== p(procedimentos.editado)) out.procedimentos = [...procedimentos.editado];
  return out;
}

/** O que falta para validar (a mesma conta da assinatura): a avaliação e um código. */
export function faltaParaAssinar(t: Pick<TextoDoRegistro, 'assessment' | 'codes'>): string | null {
  if (!t.assessment.trim()) return 'Preencha a avaliação';
  if (!t.codes.length) return 'Informe ao menos um código (CID-10 ou CIAP-2)';
  return null;
}

/** O próximo da fila depois que um saiu (validado, devolvido ou conferido por outro): o seguinte, senão o anterior. */
export function proximoDepoisDeSair(ids: readonly string[], saiu: string): string | null {
  const i = ids.indexOf(saiu);
  const resto = ids.filter((x) => x !== saiu);
  if (!resto.length) return null;
  if (i < 0) return resto[0]!;
  return resto[Math.min(i, resto.length - 1)]!;
}

/** Para onde vai o foco da Validação depois de abrir um registro, validar, devolver ou voltar à fila. */
export type FocoDaFila = { alvo: 'conferencia' } | { alvo: 'item'; id: string } | { alvo: 'titulo' };

/**
 * O foco da fila do preceptor (aplicado depois da renderização): com um registro aberto, a conferência; sem ele, o item
 * que estava aberto, se continua na fila ("Voltar à fila" no celular), senão o título "Aguardando". `fila` é a de depois
 * da saída: o registro validado ou devolvido não recebe o foco (ele some da lista e o foco cairia no começo da página).
 */
export function focoDaFila(aberto: string | null, anterior: string | null, fila: readonly string[]): FocoDaFila {
  if (aberto) return { alvo: 'conferencia' };
  if (anterior && fila.includes(anterior)) return { alvo: 'item', id: anterior };
  return { alvo: 'titulo' };
}

/** Andar na fila com J e K: o seguinte e o anterior (sem dar a volta). */
export function andarNaFila(ids: readonly string[], atual: string | null, passo: 1 | -1): string | null {
  if (!ids.length) return null;
  const i = atual ? ids.indexOf(atual) : -1;
  if (i < 0) return ids[0]!;
  return ids[Math.max(0, Math.min(ids.length - 1, i + passo))]!;
}

// ─── Atalhos ──────────────────────────────────────────────────────────────────

interface Tecla {
  key: string;
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  target?: unknown;
}

export type AtalhoDoAtendimento = { tipo: 'ABA'; indice: number } | { tipo: 'ASSINAR' };

/**
 * Os atalhos do atendimento (docs/ATENDIMENTO.md, 8.1): Ctrl+Enter (Cmd+Enter no Mac) assina o registro (o acadêmico
 * envia ao preceptor), também de dentro do texto; Alt+1 a Alt+4 trocam de aba (pelo `code` da tecla: o Option do Mac
 * escreve outro caractere). Com um diálogo aberto, valem os atalhos dele.
 */
export function atalhoDoAtendimento(e: Tecla, opcoes: { dialogoAberto?: boolean } = {}): AtalhoDoAtendimento | null {
  if (opcoes.dialogoAberto || e.repeat || e.isComposing) return null;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey) return { tipo: 'ASSINAR' };
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    const m = /^(?:Digit|Numpad)([1-4])$/.exec(e.code);
    if (m) return { tipo: 'ABA', indice: Number(m[1]) - 1 };
  }
  return null;
}

export type AtalhoDaFila = 'PROXIMO' | 'ANTERIOR' | 'DEVOLVER' | 'VALIDAR';

/**
 * Os atalhos da fila do preceptor: J e K (o próximo e o anterior), D (devolver) e Ctrl+Enter (validar e assinar). As
 * teclas de uma letra só valem com o foco na área da fila e fora dos campos de texto (WCAG 2.1.4: ativas só com o foco
 * no componente); Ctrl+Enter vale também no texto. Com um diálogo aberto, valem os atalhos dele.
 */
export function atalhoDaFila(e: Tecla, opcoes: { dialogoAberto?: boolean } = {}): AtalhoDaFila | null {
  if (opcoes.dialogoAberto || e.repeat || e.isComposing) return null;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey) return 'VALIDAR';
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  if (emCampoDeTexto(e.target as { tagName?: string; type?: string; isContentEditable?: boolean } | null)) return null;
  const k = e.key.toLowerCase();
  return k === 'j' ? 'PROXIMO' : k === 'k' ? 'ANTERIOR' : k === 'd' ? 'DEVOLVER' : null;
}

// ─── Buscas da CID-10 e da SIGTAP ─────────────────────────────────────────────

/** O texto das buscas (a lista, a CID-10 e a SIGTAP) vai até 100 caracteres na API: o campo não deixa passar disso. */
export const TAMANHO_MAXIMO_DA_BUSCA = 100;

/** GET /atendimento/cid (FiltroCid), ou null enquanto o texto não basta (consultaDoCid: o código ou 2 letras). */
export function caminhoDaBuscaCid(texto: string, sexo?: 'M' | 'F' | null, limite = 20): string | null {
  if (consultaDoCid(texto).tipo === 'VAZIA') return null;
  const q = new URLSearchParams({ q: texto.trim(), limite: String(limite) });
  if (sexo) q.set('sexo', sexo);
  return `/atendimento/cid?${q.toString()}`;
}

/** GET /atendimento/sigtap (FiltroSigtap; o CBO é o da sessão), ou null enquanto o texto não basta (2 dígitos ou 3 letras). */
export function caminhoDaBuscaSigtap(texto: string, limite = 20): string | null {
  if (consultaDaSigtap(texto).tipo === 'VAZIA') return null;
  return `/atendimento/sigtap?${new URLSearchParams({ q: texto.trim(), limite: String(limite) }).toString()}`;
}

/** O texto anunciado (aria-live) das buscas da CID-10 e da SIGTAP. */
export function anuncioDaBuscaDeCodigo(e: { qual: 'CID' | 'SIGTAP'; texto: string; pode: boolean; carregando: boolean; erro: string | null; total: number; tabelaCarregada: boolean | null }): string {
  if (!e.texto.trim()) return '';
  if (!e.pode) return e.qual === 'CID' ? 'Digite o código (como J18) ou ao menos 2 letras da descrição.' : 'Digite o código (2 dígitos ou mais) ou ao menos 3 letras do nome.';
  if (e.carregando) return 'Buscando…';
  if (e.erro) return `Não foi possível buscar: ${e.erro}`;
  if (e.tabelaCarregada === false) return e.qual === 'CID' ? 'A tabela CID-10 não foi carregada: digite o código completo.' : 'A tabela SIGTAP não foi carregada nesta instituição.';
  if (e.total === 0) return e.qual === 'CID' ? 'Nenhum CID encontrado.' : 'Nenhum procedimento encontrado.';
  const n = e.qual === 'CID' ? (e.total === 1 ? '1 CID encontrado' : `${e.total} CID encontrados`) : e.total === 1 ? '1 procedimento encontrado' : `${e.total} procedimentos encontrados`;
  return `${n}. Use as setas para escolher e Enter para confirmar.`;
}

/** O CID para mostrar (J18.9) a partir do guardado (J189 ou "CID10:J189"). */
export function cidParaExibir(cid: string | null | undefined): string {
  const c = normalizarCid(cid);
  return c ? formatarCid(c) : (cid ?? '');
}
