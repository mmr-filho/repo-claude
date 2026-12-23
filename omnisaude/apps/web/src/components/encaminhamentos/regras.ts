/**
 * Regras das telas de encaminhamentos (Fase 1, entrega 3: /encaminhamentos e a aba Encaminhamentos do atendimento), sem
 * React, para os testes da web: a consulta da lista (o lado, a busca, o período, a situação, a via, o destino e a
 * prioridade), os rótulos e as cores, o formulário de Encaminhar (o destino agrupado, o protocolo, o horário: escolhido,
 * o próximo livre ou aguardando vaga) e o corpo do pedido, o acompanhamento do externo, o cancelamento, o catálogo de
 * destinos (validarDestino e o código sugerido) e os atalhos. As regras de negócio são as de @omnisaude/shared
 * (atendimento.ts e regulacao.ts), a mesma conta da API.
 */
import {
  ACOES_ACOMPANHAMENTO,
  ESPECIALIDADE_POR_CODIGO,
  PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS,
  PRIORIDADES,
  SITUACOES_ENCAMINHAMENTO,
  SITUACOES_EXIBIDAS_ENCAMINHAMENTO,
  TIPOS_DESTINO,
  VIAS_ENCAMINHAMENTO,
  cboLabel,
  chaveDeBusca,
  codigoDoDestino,
  dataValida,
  diasEntre,
  instanteLocal,
  minutosDoHorario,
  normalizarCid,
  prioridadeSugerida,
  somarDias,
  validarAcompanhamento,
  validarDestino,
  validarEncaminhamento,
  validarMotivo,
  type AcaoAcompanhamento,
  type AgendarEncaminhamento,
  type AlterarDestino,
  type DestinoDto,
  type DetalheAgendamento,
  type ErroDeCampo,
  type EventoDoEncaminhamento,
  type ItemEncaminhamento,
  type NovoDestino,
  type NovoEncaminhamento,
  type PrioridadeRegulacao,
  type ProtocoloEspecialidade,
  type RegistrarAcompanhamento,
  type ResultadoEncaminhamento,
  type SituacaoEncaminhamento,
  type SituacaoExibidaEncaminhamento,
  type TipoDestino,
  type VagaLivre,
  type ViaEncaminhamento,
} from '@omnisaude/shared';
import { emCampoDeTexto, fmtData, fmtDiaCurto } from '@/components/agenda/agenda-regras';
import { quandoDoAgendamento, rotuloDaVagaLivre } from '@/components/agenda/agendamentos-regras';

/** Os erros de campo do contrato como o formulário os lê (o primeiro de cada campo). */
export function porCampo(lista: readonly ErroDeCampo[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of lista) out[e.campo] ??= e.mensagem;
  return out;
}

// ─── Rótulos e cores ──────────────────────────────────────────────────────────

export type Tom = 'slate' | 'blue' | 'green' | 'amber' | 'red' | 'violet';

/** As situações exibidas na ordem dos chips. */
export const ORDEM_DAS_SITUACOES: readonly SituacaoExibidaEncaminhamento[] = ['AGUARDANDO_VAGA', 'EMITIDO', 'AGENDADO', 'NAO_COMPARECEU', 'AGENDAMENTO_CANCELADO', 'REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO'];

/** O tom do selo da situação (o texto vai sempre junto: a cor nunca sozinha). */
export const TOM_DA_SITUACAO: Record<SituacaoExibidaEncaminhamento, Tom> = {
  AGUARDANDO_VAGA: 'amber',
  EMITIDO: 'violet',
  AGENDADO: 'blue',
  NAO_COMPARECEU: 'red',
  AGENDAMENTO_CANCELADO: 'amber',
  REALIZADO: 'green',
  CONTRARREFERENCIA: 'green',
  CANCELADO: 'slate',
};

export const rotuloDaSituacao = (s: SituacaoExibidaEncaminhamento) => SITUACOES_EXIBIDAS_ENCAMINHAMENTO[s] ?? s;

export const TOM_DA_PRIORIDADE: Record<PrioridadeRegulacao, Tom> = { VERMELHA: 'red', AMARELA: 'amber', VERDE: 'green', AZUL: 'blue' };

/** As prioridades na ordem (a mais grave primeiro). */
export const ORDEM_DAS_PRIORIDADES = (Object.keys(PRIORIDADES) as PrioridadeRegulacao[]).sort((a, b) => PRIORIDADES[a].ordem - PRIORIDADES[b].ordem);

export const rotuloDaPrioridade = (p: PrioridadeRegulacao) => PRIORIDADES[p]?.label ?? p;

/** "Interno" ou "Externo" (a coluna da lista); o rótulo longo explica no formulário. */
export const rotuloCurtoDaVia = (v: ViaEncaminhamento) => (v === 'INTERNO' ? 'Interno' : 'Externo');
export const rotuloDaVia = (v: ViaEncaminhamento) => VIAS_ENCAMINHAMENTO[v] ?? v;
export const rotuloDoTipo = (t: TipoDestino) => TIPOS_DESTINO[t] ?? t;

/**
 * O agendamento do interno ("Agendado: Qua, 09/12 · 07:20 · 12 · Clínica") ou a marcação do externo na regulação do
 * município ("Marcado fora: 10/12/2026 08:00 · Hospital Regional · código 123"), ou null.
 */
export function linhaDaMarcacao(i: Pick<ItemEncaminhamento, 'agendamento' | 'marcadoFora'>, dataHora: (v: string) => string): string | null {
  if (i.agendamento) return `${fmtDiaCurto(i.agendamento.data)} · ${i.agendamento.rotulo} · ${i.agendamento.agenda.codigo} · ${i.agendamento.agenda.nome}`;
  if (i.marcadoFora) return ['Marcado fora: ' + dataHora(i.marcadoFora.em), i.marcadoFora.local, i.marcadoFora.codigoExterno ? `código ${i.marcadoFora.codigoExterno}` : null].filter(Boolean).join(' · ');
  return null;
}

/** O nome do PDF da guia quando o navegador não abre a aba. */
export const arquivoDaGuia = (protocolo: string) => `guia-de-referencia-${protocolo}.pdf`;

export const caminhoDaGuia = (id: string) => `/encaminhamentos/${encodeURIComponent(id)}/guia`;

// ─── Lista ────────────────────────────────────────────────────────────────────

export type Lado = 'ENVIADOS' | 'RECEBIDOS';

export interface FiltroDaLista {
  lado: Lado;
  /** Protocolo (ENC-2026-000123 ou o número), nome ou CNS da pessoa. */
  texto: string;
  /** "Últimos 30 dias" (sem período: a API usa os últimos 30 dias) ou o período escolhido. */
  periodo: 'PADRAO' | 'ESCOLHIDO';
  de: string;
  ate: string;
  situacao: SituacaoExibidaEncaminhamento | '';
  via: ViaEncaminhamento | '';
  destinoId: string;
  prioridade: PrioridadeRegulacao | '';
  pagina: number;
}

export const DIAS_DO_PERIODO_PADRAO = 30;

export function filtroInicialDaLista(hoje: string, lado: Lado = 'ENVIADOS'): FiltroDaLista {
  return { lado, texto: '', periodo: 'PADRAO', de: somarDias(hoje, -DIAS_DO_PERIODO_PADRAO), ate: hoje, situacao: '', via: '', destinoId: '', prioridade: '', pagina: 1 };
}

/** O período escolhido: as duas datas, em ordem, até PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS dias (contando os dois). */
export function errosDoPeriodo(f: Pick<FiltroDaLista, 'periodo' | 'de' | 'ate'>): Record<string, string> {
  if (f.periodo !== 'ESCOLHIDO') return {};
  const erros: Record<string, string> = {};
  if (!dataValida(f.de)) erros.de = 'Informe a data inicial';
  if (!dataValida(f.ate)) erros.ate = 'Informe a data final';
  if (erros.de || erros.ate) return erros;
  if (f.de > f.ate) erros.ate = 'A data final vem depois da inicial';
  else if (diasEntre(f.de, f.ate) + 1 > PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS) erros.ate = `Período de até ${PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS} dias`;
  return erros;
}

/** GET /encaminhamentos (FiltroEncaminhamentos), ou null com o período inválido (a tela mostra o erro nos campos). */
export function consultaDaLista(f: FiltroDaLista): string | null {
  if (Object.keys(errosDoPeriodo(f)).length) return null;
  const q = new URLSearchParams({ lado: f.lado });
  const texto = f.texto.trim().replace(/\s+/g, ' ');
  if (texto) q.set('texto', texto);
  if (f.periodo === 'ESCOLHIDO') {
    q.set('de', f.de);
    q.set('ate', f.ate);
  }
  if (f.situacao) q.set('situacao', f.situacao);
  if (f.via) q.set('via', f.via);
  if (f.destinoId) q.set('destinoId', f.destinoId);
  if (f.prioridade) q.set('prioridade', f.prioridade);
  if (f.pagina > 1) q.set('pagina', String(f.pagina));
  return `/encaminhamentos?${q.toString()}`;
}

/** Os encaminhamentos do atendimento (a aba do atendimento): sem período. */
export const consultaDoAtendimento = (atendimentoId: string) => `/encaminhamentos?atendimentoId=${encodeURIComponent(atendimentoId)}&porPagina=200`;

/** Por que o Encaminhar não vale (quem registra encaminhamentos vê o botão desabilitado, com o motivo ao lado). */
export function motivoSemEncaminhar(situacaoDoAtendimento: string): string {
  if (situacaoDoAtendimento === 'CANCELADO') return 'O atendimento foi cancelado: não encaminha.';
  if (situacaoDoAtendimento === 'ENCERRADO' || situacaoDoAtendimento === 'EVADIU') return 'O atendimento está encerrado: encaminhe num atendimento aberto.';
  return 'Encaminhar não vale neste atendimento.';
}

/** Quantos filtros (fora a busca e o lado) estão ligados: o botão "Filtros" do celular mostra o número. */
export function filtrosLigados(f: FiltroDaLista): number {
  return [f.periodo === 'ESCOLHIDO', !!f.via, !!f.destinoId, !!f.prioridade].filter(Boolean).length;
}

/** A contagem do chip pela contagem da API (porSituacao); "Todas" é a soma; null enquanto a lista não veio. */
export function contagemDaSituacao(porSituacao: Partial<Record<SituacaoExibidaEncaminhamento, number>> | null | undefined, s: SituacaoExibidaEncaminhamento | ''): number | null {
  if (!porSituacao) return null;
  if (!s) return ORDEM_DAS_SITUACOES.reduce((t, x) => t + (porSituacao[x] ?? 0), 0);
  return porSituacao[s] ?? 0;
}

/** O vazio da lista: com busca ou filtro, o que limpar; sem nada, de onde vêm os encaminhamentos. */
export function textoDoVazio(f: FiltroDaLista): { titulo: string; descricao: string; limpar: boolean } {
  if (f.texto.trim() || f.situacao || filtrosLigados(f) > 0)
    return { titulo: 'Nenhum encaminhamento com esta busca', descricao: 'Mude a busca ou tire um filtro (o período, a situação, a via, o destino ou a prioridade).', limpar: true };
  if (f.lado === 'RECEBIDOS')
    return { titulo: `Nenhum encaminhamento recebido nos últimos ${DIAS_DO_PERIODO_PADRAO} dias`, descricao: 'Aqui aparecem os encaminhamentos internos marcados nas agendas da unidade.', limpar: false };
  return { titulo: `Nenhum encaminhamento nos últimos ${DIAS_DO_PERIODO_PADRAO} dias`, descricao: 'Os encaminhamentos se fazem no atendimento, na aba Encaminhamentos.', limpar: false };
}

export function anuncioDaLista(total: number, pagina: number, paginas: number): string {
  const n = total === 0 ? 'Nenhum encaminhamento' : total === 1 ? '1 encaminhamento' : `${total} encaminhamentos`;
  return paginas > 1 ? `${n}. Página ${pagina} de ${paginas}.` : `${n}.`;
}

export const totalDePaginas = (total: number, porPagina: number) => Math.max(1, Math.ceil(total / Math.max(1, porPagina)));

// ─── Destinos no Encaminhar ───────────────────────────────────────────────────

/** Os destinos ativos agrupados pela via (Interno e Externo), na ordem do catálogo. */
export function gruposDeDestinos<D extends Pick<DestinoDto, 'via' | 'ativo' | 'ordem' | 'nome'>>(destinos: readonly D[]): { via: ViaEncaminhamento; rotulo: string; destinos: D[] }[] {
  const ordem = (a: D, b: D) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR');
  return (['INTERNO', 'EXTERNO'] as const).map((via) => ({ via, rotulo: rotuloDaVia(via), destinos: destinos.filter((d) => d.ativo && d.via === via).sort(ordem) })).filter((g) => g.destinos.length > 0);
}

/** O nome do destino na lista do Encaminhar ("Cardiologia", e o aviso do interno sem agenda ativa). */
export function opcaoDoDestino(d: Pick<DestinoDto, 'nome' | 'via' | 'agendasAtivas'>): string {
  return d.via === 'INTERNO' && d.agendasAtivas === 0 ? `${d.nome} (sem agenda ativa: fica aguardando vaga)` : d.nome;
}

/** O protocolo de encaminhamento do destino (ESPECIALIDADES): os critérios e os exames que a tela mostra, ou null. */
export function protocoloDoDestino(d: Pick<DestinoDto, 'protocolo'> | null | undefined): ProtocoloEspecialidade | null {
  return d?.protocolo ? (ESPECIALIDADE_POR_CODIGO[d.protocolo.codigo] ?? null) : null;
}

/** A prioridade que os critérios marcados sugerem (prioridadeSugerida), ou null sem critério marcado. */
export function prioridadeDosCriterios(protocolo: ProtocoloEspecialidade | null, marcados: readonly string[]): PrioridadeRegulacao | null {
  if (!protocolo || !marcados.length) return null;
  return prioridadeSugerida(protocolo.criterios, [...marcados]);
}

// ─── Horários do interno ──────────────────────────────────────────────────────

/** O horário do interno: um da lista, o próximo livre do destino ou aguardando vaga (sem marcar). */
export type ModoDaVaga = 'ESCOLHIDA' | 'PROXIMA' | 'AGUARDAR';

/** GET /encaminhamentos/destinos/:id/vagas (FiltroVagasDoDestino): os próximos horários livres para a pessoa. */
export function consultaDasVagas(destinoId: string, pacienteId: string | null, limite = 10): string {
  const q = new URLSearchParams({ limite: String(limite) });
  if (pacienteId) q.set('pacienteId', pacienteId);
  return `/encaminhamentos/destinos/${encodeURIComponent(destinoId)}/vagas?${q.toString()}`;
}

/** A vaga como o pedido a leva (agenda e início). */
export const vagaDoPedido = (v: Pick<VagaLivre, 'agenda' | 'inicio'>) => ({ agendaId: v.agenda.id, inicio: v.inicio });

export const mesmaVagaDoPedido = (a: { agendaId: string; inicio: string } | null, v: Pick<VagaLivre, 'agenda' | 'inicio'>) =>
  !!a && a.agendaId === v.agenda.id && new Date(a.inicio).getTime() === new Date(v.inicio).getTime();

/** "Qua, 09/12 · 07:20 · Ana Exemplo (12 · Clínica médica)": o mesmo rótulo da marcação na agenda. */
export const rotuloDaVaga = (v: VagaLivre, fuso: string) => rotuloDaVagaLivre(v, fuso);

/**
 * Os modos que valem para o destino: sem agenda ativa ou sem horário livre, só aguardando vaga (o próximo livre
 * recusaria com SEM_VAGA_NO_DESTINO); `aguardar` falso no Agendar do detalhe (o encaminhamento já espera a vaga).
 */
export function modosDaVaga(d: Pick<DestinoDto, 'via' | 'agendasAtivas'>, vagas: readonly VagaLivre[] | null, opcoes: { aguardar?: boolean } = {}): ModoDaVaga[] {
  const aguardar = opcoes.aguardar ?? true;
  if (d.via !== 'INTERNO') return [];
  if (d.agendasAtivas === 0 || (vagas !== null && vagas.length === 0)) return aguardar ? ['AGUARDAR'] : [];
  return aguardar ? ['PROXIMA', 'ESCOLHIDA', 'AGUARDAR'] : ['PROXIMA', 'ESCOLHIDA'];
}

/** As recusas da vaga que outro pedido levou no meio: a tela avisa, recarrega os horários e deixa o formulário. */
export const RECUSAS_DA_VAGA: readonly string[] = ['VAGA_OCUPADA', 'SEM_VAGA', 'SEM_VAGA_NO_DESTINO', 'COTA_ESGOTADA', 'PACIENTE_JA_MARCADO_NO_DIA', 'OPERACAO_SIMULTANEA'];

export function recusaDaVaga(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && RECUSAS_DA_VAGA.includes(code);
}

/** A mensagem da recusa da vaga: o horário que acabou de ser ocupado tem a frase do contrato. */
export function mensagemDaRecusaDaVaga(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown } | null;
  if (e?.code === 'VAGA_OCUPADA' || e?.code === 'SEM_VAGA') return 'Esse horário acabou de ser ocupado: os horários foram atualizados, escolha outro.';
  return typeof e?.message === 'string' && e.message ? `${e.message.replace(/[.\s]+$/, '')}. Os horários foram atualizados.` : 'Os horários foram atualizados.';
}

/** O campo da tela de cada recusa do Encaminhar (o resto vai para o alto do formulário). */
export const ERROS_DO_ENCAMINHAR: Readonly<Record<string, string>> = {
  DESTINO_INATIVO: 'destinoId',
  DESTINO_SEM_AGENDA: 'vaga',
  SEM_VAGA_NO_DESTINO: 'vaga',
  VAGA_OCUPADA: 'vaga',
  SEM_VAGA: 'vaga',
  COTA_ESGOTADA: 'vaga',
  PACIENTE_JA_MARCADO_NO_DIA: 'vaga',
};

// ─── Encaminhar ───────────────────────────────────────────────────────────────

export interface EncaminharForm {
  destinoId: string;
  motivo: string;
  prioridade: PrioridadeRegulacao | '';
  /** O CID válido sem ponto (CidBusca), ou null. */
  cid: string | null;
  /** Os códigos dos critérios do protocolo marcados. */
  criterios: string[];
  modo: ModoDaVaga;
  vaga: { agendaId: string; inicio: string } | null;
  observacao: string;
}

/** Os registros que dão o motivo do encaminhamento: os clínicos (SOAP e evolução); os de documento (o atestado, o sumário de alta) e os outros, não. */
const REGISTROS_DO_MOTIVO = new Set(['SOAP', 'EVOLUCAO']);

/**
 * O registro que dá o motivo (e o CID) ao encaminhar: o último registro clínico (SOAP ou evolução) assinado ou o
 * rascunho de quem encaminha (os registros vêm na ordem em que foram criados). O de outro profissional em rascunho e o
 * do acadêmico ainda não validado não contam; o atestado emitido depois também não.
 */
function registroDoMotivo<R extends { kind: string; status: string; authorId: string }>(registros: readonly R[] | undefined, usuarioId: string): R | undefined {
  return [...(registros ?? [])].reverse().find((n) => REGISTROS_DO_MOTIVO.has(n.kind) && (n.status === 'ASSINADO' || n.authorId === usuarioId));
}

/**
 * O motivo sugerido ao encaminhar: a avaliação e o plano do registro do motivo (registroDoMotivo). O plano do atestado
 * não é a justificativa clínica; sem registro clínico, o campo começa vazio.
 */
export function resumoParaEncaminhar(registros: readonly { kind: string; status: string; authorId: string; assessment: string | null; plan: string | null }[] | undefined, usuarioId: string): string | null {
  const r = registroDoMotivo(registros, usuarioId);
  return (r && [r.assessment, r.plan].filter(Boolean).join('\n')) || null;
}

/**
 * O CID sugerido ao encaminhar (e, sem o CID principal, ao encerrar e no atestado): o primeiro CID-10 do mesmo registro
 * que dá o motivo (registroDoMotivo), sem ponto; o código sem sistema (os registros antigos) é CID-10. Sem CID-10 nesse
 * registro, nenhum: o de um SOAP anterior (substituído), de outro autor ou do rascunho do acadêmico não acompanha o motivo.
 */
export function cidParaEncaminhar(registros: readonly { kind: string; status: string; authorId: string; codes: readonly string[] }[] | undefined, usuarioId: string): string | null {
  const r = registroDoMotivo(registros, usuarioId);
  for (const c of r?.codes ?? []) {
    const [sistema, codigo] = c.includes(':') ? c.split(':', 2) : ['CID10', c];
    const cid = sistema === 'CID10' ? normalizarCid(codigo) : null;
    if (cid) return cid;
  }
  return null;
}

/** O formulário novo: o motivo com a avaliação e o plano do registro do motivo (resumoParaEncaminhar) e o CID dele (cidParaEncaminhar). */
export function encaminhamentoVazio(resumo: string | null, cid: string | null): EncaminharForm {
  return { destinoId: '', motivo: (resumo ?? '').slice(0, 2000), prioridade: '', cid: cid || null, criterios: [], modo: 'PROXIMA', vaga: null, observacao: '' };
}

/** Ao trocar o destino: os critérios do outro protocolo e o horário saem; o modo volta ao próximo livre. */
export function trocarDestino(f: EncaminharForm, destinoId: string): EncaminharForm {
  return { ...f, destinoId, criterios: [], modo: 'PROXIMA', vaga: null };
}

export const MAX_OBSERVACAO = 2000;

/**
 * O horário que o pedido leva de fato: o externo não tem (null); o interno sem agenda ativa só fica aguardando vaga (o
 * próximo livre recusaria com DESTINO_SEM_AGENDA, e a tela nem mostra os horários).
 */
export function modoDoPedido(f: Pick<EncaminharForm, 'modo'>, destino: Pick<DestinoDto, 'via' | 'agendasAtivas'> | null): ModoDaVaga | null {
  if (!destino || destino.via !== 'INTERNO') return null;
  return destino.agendasAtivas === 0 ? 'AGUARDAR' : f.modo;
}

/** O botão do Encaminhar diz o que vai acontecer: a guia (externo), marcar (interno) ou aguardar a vaga. */
export function textoDoEncaminhar(destino: Pick<DestinoDto, 'via' | 'agendasAtivas'> | null, modo: ModoDaVaga): string {
  if (!destino) return 'Encaminhar';
  if (destino.via === 'EXTERNO') return 'Encaminhar e gerar a guia';
  return modoDoPedido({ modo }, destino) === 'AGUARDAR' ? 'Encaminhar (aguardando vaga)' : 'Encaminhar e marcar';
}

/** validarEncaminhamento (a mesma conta da API) e o que é da tela: o horário escolhido e a observação. */
export function errosDoEncaminhar(f: EncaminharForm, destino: Pick<DestinoDto, 'ativo' | 'via' | 'agendasAtivas'> | null): Record<string, string> {
  const erros = porCampo(validarEncaminhamento({ destinoId: f.destinoId, motivo: f.motivo, prioridade: f.prioridade as PrioridadeRegulacao, cid: f.cid }, destino));
  if (modoDoPedido(f, destino) === 'ESCOLHIDA' && !f.vaga) erros.vaga ??= 'Escolha um horário da lista (ou o próximo livre)';
  if (f.observacao.trim().length > MAX_OBSERVACAO) erros.observacao = `Até ${MAX_OBSERVACAO} caracteres`;
  return erros;
}

/** A ordem dos campos do Encaminhar (o foco vai ao primeiro com erro). */
export const ORDEM_DO_ENCAMINHAR = ['destinoId', 'prioridade', 'motivo', 'cid', 'vaga', 'observacao'] as const;

/** POST /encaminhamentos: o interno leva o horário escolhido, o próximo livre ou fica aguardando vaga; o externo, nada disso. */
export function corpoDoEncaminhamento(f: EncaminharForm, atendimentoId: string, destino: Pick<DestinoDto, 'via' | 'protocolo' | 'agendasAtivas'>): NovoEncaminhamento {
  const base: NovoEncaminhamento = {
    atendimentoId,
    destinoId: f.destinoId,
    motivo: f.motivo.trim(),
    prioridade: f.prioridade as PrioridadeRegulacao,
    cid: f.cid || null,
    criterios: destino.protocolo ? [...f.criterios] : [],
    observacao: f.observacao.trim() || null,
  };
  const modo = modoDoPedido(f, destino);
  if (modo === null) return base;
  if (modo === 'ESCOLHIDA' && f.vaga) return { ...base, vaga: { ...f.vaga } };
  return { ...base, vaga: null, proximaVaga: modo === 'PROXIMA' };
}

/** POST /encaminhamentos/:id/agendar: o horário escolhido ou o próximo livre. */
export function corpoDoAgendar(modo: ModoDaVaga, vaga: { agendaId: string; inicio: string } | null): AgendarEncaminhamento {
  return modo === 'ESCOLHIDA' && vaga ? { vaga: { ...vaga } } : { vaga: null, proximaVaga: true };
}

/** A mensagem depois de encaminhar (ou agendar): o protocolo e o horário marcado, aguardando vaga ou a guia. */
export function mensagemDoEncaminhado(r: Pick<ResultadoEncaminhamento, 'encaminhamento' | 'agendamento' | 'aviso'>, fuso: string): string {
  const e = r.encaminhamento;
  const ag: Pick<DetalheAgendamento, 'data' | 'inicio' | 'ficha' | 'agenda'> | null = r.agendamento;
  let texto: string;
  if (e.via === 'EXTERNO') texto = `Encaminhado (${e.protocolo}): a guia de referência está pronta para imprimir.`;
  else if (ag) texto = `Encaminhado (${e.protocolo}): agendado para ${quandoDoAgendamento(ag, fuso)} · ${ag.agenda.nome}.`;
  else texto = `Encaminhado (${e.protocolo}): aguardando vaga.`;
  return r.aviso ? `${texto} ${r.aviso.replace(/[.\s]+$/, '')}.` : texto;
}

// ─── Acompanhamento do externo ────────────────────────────────────────────────

export interface AcompanhamentoForm {
  acao: AcaoAcompanhamento | '';
  /** Data e hora (no fuso da instituição) da marcação ou da realização. */
  data: string;
  hora: string;
  local: string;
  codigoExterno: string;
  texto: string;
}

export const acompanhamentoVazio = (acao: AcaoAcompanhamento | '' = ''): AcompanhamentoForm => ({ acao, data: '', hora: '', local: '', codigoExterno: '', texto: '' });

export interface CamposDoAcompanhamento {
  /** Data e hora: obrigatórias (marcado fora), opcionais (realizado e contrarreferência) ou fora. */
  em: 'obrigatorio' | 'opcional' | null;
  rotuloEm: string;
  local: boolean;
  codigoExterno: boolean;
  texto: boolean;
  rotuloTexto: string;
}

/** Os campos de cada registro do acompanhamento (validarAcompanhamento). */
export function camposDoAcompanhamento(acao: AcaoAcompanhamento | ''): CamposDoAcompanhamento {
  switch (acao) {
    case 'MARCADO_FORA':
      return { em: 'obrigatorio', rotuloEm: 'Data e hora marcadas', local: true, codigoExterno: true, texto: false, rotuloTexto: '' };
    case 'DESMARCADO_FORA':
      return { em: null, rotuloEm: '', local: false, codigoExterno: false, texto: true, rotuloTexto: 'Por que foi desmarcado' };
    case 'REALIZADO':
      return { em: 'opcional', rotuloEm: 'Quando foi realizado', local: false, codigoExterno: false, texto: false, rotuloTexto: '' };
    case 'CONTRARREFERENCIA':
      return { em: 'opcional', rotuloEm: 'Quando foi realizado', local: false, codigoExterno: false, texto: true, rotuloTexto: 'O que o serviço de destino devolveu' };
    case 'OBSERVACAO':
      return { em: null, rotuloEm: '', local: false, codigoExterno: false, texto: true, rotuloTexto: 'Observação' };
    default:
      return { em: null, rotuloEm: '', local: false, codigoExterno: false, texto: false, rotuloTexto: '' };
  }
}

/** O instante (ISO) da data e da hora no fuso da instituição, ou null sem as duas, ou undefined se inválidas. */
function instanteDoForm(f: Pick<AcompanhamentoForm, 'data' | 'hora'>, fuso: string): string | null | undefined {
  if (!f.data && !f.hora) return null;
  if (!dataValida(f.data) || minutosDoHorario(f.hora) === null) return undefined;
  return instanteLocal(f.data, f.hora, fuso).toISOString();
}

/** POST /encaminhamentos/:id/acompanhamento (EntradaAcompanhamento), com só os campos da ação. */
export function corpoDoAcompanhamento(f: AcompanhamentoForm, fuso: string): RegistrarAcompanhamento {
  const c = camposDoAcompanhamento(f.acao);
  const em = c.em ? instanteDoForm(f, fuso) : null;
  return {
    acao: f.acao as AcaoAcompanhamento,
    em: em ?? null,
    local: c.local ? f.local.trim() || null : null,
    codigoExterno: c.codigoExterno ? f.codigoExterno.trim() || null : null,
    texto: c.texto ? f.texto.trim() || null : null,
  };
}

/**
 * A emissão do encaminhamento como o detalhe a traz: o registro (criadoEm) e o início do atendimento de origem
 * (atendimento.inicio; null no importado do legado). validarAcompanhamento usa o dia mais antigo dos dois.
 */
export const emissaoDoDetalhe = (e: Pick<ItemEncaminhamento, 'criadoEm' | 'atendimento'>) => ({ criadoEm: e.criadoEm, inicioDoAtendimento: e.atendimento?.inicio ?? null });

/**
 * validarAcompanhamento (a mesma conta da API, com a emissão de emissaoDoDetalhe) e o que é da tela: a data e a hora
 * juntas.
 */
export function errosDoAcompanhamento(f: AcompanhamentoForm, situacao: SituacaoEncaminhamento, agora: Date, fuso: string, emissao: { criadoEm: string; inicioDoAtendimento: string | null }): Record<string, string> {
  if (!f.acao) return { acao: 'Escolha o que registrar' };
  const c = camposDoAcompanhamento(f.acao);
  const erros: Record<string, string> = {};
  if (c.em && (f.data || f.hora) && instanteDoForm(f, fuso) === undefined) erros.em = dataValida(f.data) ? 'Informe a hora (como 08:30)' : 'Informe a data';
  if (c.local && f.local.trim().length > LIMITES_DO_ACOMPANHAMENTO.local) erros.local = `Até ${LIMITES_DO_ACOMPANHAMENTO.local} caracteres`;
  const corpo = corpoDoAcompanhamento(f, fuso);
  return { ...porCampo(validarAcompanhamento(corpo, situacao, agora, { ...emissao, fuso })), ...erros };
}

export const rotuloDaAcaoDeAcompanhamento = (a: AcaoAcompanhamento) => ACOES_ACOMPANHAMENTO[a] ?? a;

/** Os limites dos campos do acompanhamento (o código externo é o do banco; o texto, o do comentário). */
export const LIMITES_DO_ACOMPANHAMENTO = { local: 200, codigoExterno: 40, texto: 2000 } as const;

/** A ordem dos campos do acompanhamento (o foco vai ao primeiro com erro). */
export const ORDEM_DO_ACOMPANHAMENTO = ['acao', 'em', 'local', 'codigoExterno', 'texto'] as const;

// ─── Cancelar ─────────────────────────────────────────────────────────────────

export const errosDoCancelamento = (motivo: string) => porCampo(validarMotivo(motivo));

/** O que o cancelamento faz: o interno agendado desmarca o agendamento junto; o externo avisa a regulação, se marcado fora. */
export function consequenciasDoCancelamento(e: Pick<ItemEncaminhamento, 'via' | 'agendamento' | 'marcadoFora' | 'situacao'>): string[] {
  const out = ['O encaminhamento fica cancelado (o histórico guarda quem, quando e o motivo)'];
  if (e.via === 'INTERNO' && e.agendamento && e.situacao === 'AGENDADO') out.push(`O agendamento de ${fmtData(e.agendamento.data)} é desmarcado junto e a vaga fica livre`);
  if (e.via === 'EXTERNO' && e.marcadoFora) out.push('A marcação fora (na regulação do município) não se desfaz sozinha: avise a regulação');
  return out;
}

// ─── Histórico ────────────────────────────────────────────────────────────────

/** A linha do evento no histórico: o rótulo, a passagem de situação (de → para) e a observação. */
export function linhaDoEvento(ev: Pick<EventoDoEncaminhamento, 'rotulo' | 'de' | 'para' | 'observacao'>): string {
  const passagem = ev.de && ev.para && ev.de !== ev.para ? ` (${SITUACOES_ENCAMINHAMENTO[ev.de]} → ${SITUACOES_ENCAMINHAMENTO[ev.para]})` : '';
  return `${ev.rotulo}${passagem}${ev.observacao ? `: ${ev.observacao}` : ''}`;
}

/** Quem fez e quando ("10/12/2026 09:12 · Dra. Clara Inventada"); o importado e o automático não têm pessoa. */
export function autoriaDoEvento(ev: Pick<EventoDoEncaminhamento, 'tipo' | 'em' | 'usuario' | 'unidade'>, dataHora: (v: string) => string, unidadeId?: string): string {
  const quem = ev.usuario?.nome ?? (ev.tipo === 'IMPORTADO' ? 'Importação do legado' : 'Sistema');
  const onde = ev.unidade && unidadeId && ev.unidade.id !== unidadeId ? ` (${ev.unidade.nome})` : '';
  return `${dataHora(ev.em)} · ${quem}${onde}`;
}

/** O histórico na ordem em que aconteceu (o mais antigo primeiro; empate pela ordem da API). */
export function historicoEmOrdem<E extends Pick<EventoDoEncaminhamento, 'em'>>(eventos: readonly E[]): E[] {
  return eventos
    .map((ev, i) => ({ ev, i }))
    .sort((a, b) => new Date(a.ev.em).getTime() - new Date(b.ev.em).getTime() || a.i - b.i)
    .map((x) => x.ev);
}

// ─── Detalhe ──────────────────────────────────────────────────────────────────

const ENCERRADAS: readonly SituacaoEncaminhamento[] = ['REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO'];

/**
 * O aviso no alto do detalhe: a pessoa falecida (não se agenda: só se cancela), o interno à espera de horário (aguardando
 * vaga, faltou ou teve o agendamento desmarcado) e o externo emitido (a guia está com a pessoa).
 */
export function avisoDoDetalhe(e: Pick<ItemEncaminhamento, 'via' | 'situacao' | 'exibida' | 'paciente' | 'acoes'>): { tom: 'info' | 'warn'; texto: string } | null {
  if (ENCERRADAS.includes(e.situacao) || e.exibida === 'REALIZADO') return null;
  if (e.paciente.falecidoEm) return { tom: 'warn', texto: `A pessoa faleceu em ${fmtData(e.paciente.falecidoEm)}: o encaminhamento não se agenda${e.acoes.cancelar ? '; cancele-o, com o motivo' : ''}.` };
  if (e.via === 'INTERNO') {
    const espera = e.situacao === 'AGUARDANDO_VAGA' ? 'Aguardando vaga' : e.exibida === 'NAO_COMPARECEU' ? 'A pessoa não compareceu' : e.exibida === 'AGENDAMENTO_CANCELADO' ? 'O agendamento foi desmarcado' : null;
    if (!espera) return null;
    return { tom: 'warn', texto: e.acoes.agendar ? `${espera}: agende no próximo horário livre do destino ou escolha um.` : `${espera}: quem encaminha ou a recepção marca o horário.` };
  }
  if (e.situacao === 'EMITIDO') return { tom: 'info', texto: 'Emitido: a pessoa leva a guia à regulação do município. Registre a marcação quando souber dela.' };
  return null;
}

/** As ações do detalhe que valem (acoesDoEncaminhamento da API), na ordem da barra. */
export type AcaoDoDetalhe = 'AGENDAR' | 'GUIA' | 'ACOMPANHAR' | 'CANCELAR';

export function acoesDoDetalhe(a: ItemEncaminhamento['acoes']): AcaoDoDetalhe[] {
  const out: AcaoDoDetalhe[] = [];
  if (a.agendar) out.push('AGENDAR');
  if (a.imprimirGuia) out.push('GUIA');
  if (a.acompanhar.length) out.push('ACOMPANHAR');
  if (a.cancelar) out.push('CANCELAR');
  return out;
}

/** O título do painel e o nome acessível do botão que o abre. */
export const tituloDoDetalhe = (e: Pick<ItemEncaminhamento, 'protocolo'>) => `Encaminhamento ${e.protocolo}`;

// ─── Catálogo de destinos ─────────────────────────────────────────────────────

export interface DestinoForm {
  codigo: string;
  /** O código foi mudado à mão (deixa de seguir o nome). */
  codigoManual: boolean;
  nome: string;
  tipo: TipoDestino;
  via: ViaEncaminhamento;
  cbo: string;
  unidadeId: string;
  tipoVaga: string;
  protocolo: string;
  orientacoes: string;
  ordem: string;
}

export const destinoVazio = (): DestinoForm => ({ codigo: '', codigoManual: false, nome: '', tipo: 'ESPECIALIDADE', via: 'INTERNO', cbo: '', unidadeId: '', tipoVaga: '', protocolo: '', orientacoes: '', ordem: '' });

export function formularioDoDestino(d: DestinoDto): DestinoForm {
  return {
    codigo: d.codigo,
    codigoManual: true,
    nome: d.nome,
    tipo: d.tipo,
    via: d.via,
    cbo: d.cbo ?? '',
    unidadeId: d.unidade?.id ?? '',
    tipoVaga: d.tipoVaga?.codigo ?? '',
    protocolo: d.protocolo?.codigo ?? '',
    orientacoes: d.orientacoes ?? '',
    ordem: String(d.ordem),
  };
}

/** O nome muda o código sugerido (codigoDoDestino) enquanto o código não foi mexido à mão. */
export function mudarNomeDoDestino(f: DestinoForm, nome: string, novo: boolean): DestinoForm {
  return { ...f, nome, codigo: novo && !f.codigoManual ? codigoDoDestino(nome) : f.codigo };
}

/** A via muda o que vale: o externo não tem unidade nem tipo de vaga (validarDestino). */
export function trocarVia(f: DestinoForm, via: ViaEncaminhamento): DestinoForm {
  return via === 'EXTERNO' ? { ...f, via, unidadeId: '', tipoVaga: '' } : { ...f, via };
}

export const MAX_ORIENTACOES = 2000;

/** A entrada do destino como o pedido a leva (EntradaDestino). A ordem vazia fica de fora (a API põe no fim). */
export function entradaDoDestino(f: DestinoForm): NovoDestino {
  const ordem = f.ordem.trim();
  return {
    codigo: f.codigo.trim().toUpperCase(),
    nome: f.nome.trim(),
    tipo: f.tipo,
    via: f.via,
    cbo: f.cbo.trim() || null,
    unidadeId: f.via === 'INTERNO' ? f.unidadeId || null : null,
    tipoVaga: f.via === 'INTERNO' ? f.tipoVaga || null : null,
    protocolo: f.protocolo || null,
    orientacoes: f.orientacoes.trim() || null,
    ...(ordem ? { ordem: /^\d+$/.test(ordem) ? Number(ordem) : Number.NaN } : {}),
  };
}

/** validarDestino enquanto digita (a mesma conta da API) e as orientações. */
export function errosDoDestino(f: DestinoForm): Record<string, string> {
  const erros = porCampo(validarDestino(entradaDoDestino(f)));
  if (f.orientacoes.trim().length > MAX_ORIENTACOES) erros.orientacoes = `Até ${MAX_ORIENTACOES} caracteres`;
  return erros;
}

export const ORDEM_DO_DESTINO = ['nome', 'codigo', 'tipo', 'via', 'cbo', 'unidadeId', 'tipoVaga', 'protocolo', 'orientacoes', 'ordem'] as const;

/** PATCH /encaminhamentos/destinos/:id: tudo menos o código (que não muda). */
export function alteracaoDoDestino(f: DestinoForm): AlterarDestino {
  const { codigo: _codigo, ...resto } = entradaDoDestino(f);
  return resto;
}

/** "3 agendas ativas"; zero em âmbar (o encaminhamento fica aguardando vaga); o externo não tem agenda. */
export function agendasAtivasDoDestino(d: Pick<DestinoDto, 'via' | 'agendasAtivas'>): { texto: string; alerta: boolean } | null {
  if (d.via !== 'INTERNO' || d.agendasAtivas === null) return null;
  if (d.agendasAtivas === 0) return { texto: 'Nenhuma agenda ativa: o encaminhamento fica aguardando vaga', alerta: true };
  return { texto: d.agendasAtivas === 1 ? '1 agenda ativa' : `${d.agendasAtivas} agendas ativas`, alerta: false };
}

/** O catálogo da gestão: os ativos e os desativados, sem repetir (a API devolve os ativos sem filtro). */
export function juntarDestinos(...listas: readonly (readonly DestinoDto[] | null | undefined)[]): DestinoDto[] {
  const porId = new Map<string, DestinoDto>();
  for (const l of listas) for (const d of l ?? []) porId.set(d.id, d);
  return [...porId.values()].sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** O que o catálogo mostra: os ativos (o padrão), os desativados ou todos. */
export type MostrarDestinos = 'ATIVOS' | 'DESATIVADOS' | 'TODOS';

export interface FiltroDoCatalogo {
  /** O nome, o código, o CBO ou a ocupação, sem acento (todas as palavras). */
  texto: string;
  via: ViaEncaminhamento | '';
  mostrar: MostrarDestinos;
}

export const filtroInicialDoCatalogo = (): FiltroDoCatalogo => ({ texto: '', via: '', mostrar: 'ATIVOS' });

const passaNoMostrar = (d: Pick<DestinoDto, 'ativo'>, mostrar: MostrarDestinos) => mostrar === 'TODOS' || (mostrar === 'ATIVOS') === d.ativo;

/** Os destinos do catálogo que passam no filtro da gestão (a busca é na tela: o catálogo é pequeno e já veio inteiro). */
export function filtrarDestinos(lista: readonly DestinoDto[], f: FiltroDoCatalogo): DestinoDto[] {
  const termos = (chaveDeBusca(f.texto) ?? '').split(' ').filter(Boolean);
  return lista.filter((d) => {
    if (!passaNoMostrar(d, f.mostrar) || (f.via && d.via !== f.via)) return false;
    if (!termos.length) return true;
    const chave = chaveDeBusca([d.nome, d.codigo, d.cbo, d.cboRotulo, d.protocolo?.nome, d.unidade?.nome].filter(Boolean).join(' ')) ?? '';
    return termos.every((t) => chave.includes(t));
  });
}

/** A contagem dos chips do catálogo (ativos, desativados, todos), com a via escolhida. */
export function contagemDoCatalogo(lista: readonly DestinoDto[], via: ViaEncaminhamento | ''): Record<MostrarDestinos, number> {
  const daVia = lista.filter((d) => !via || d.via === via);
  return { ATIVOS: daVia.filter((d) => d.ativo).length, DESATIVADOS: daVia.filter((d) => !d.ativo).length, TODOS: daVia.length };
}

export const ROTULO_DO_MOSTRAR: Record<MostrarDestinos, string> = { ATIVOS: 'Ativos', DESATIVADOS: 'Desativados', TODOS: 'Todos' };

/**
 * O protocolo escolhido no destino novo completa o que falta: o nome (e o código sugerido, enquanto não foi mexido à
 * mão), o tipo especialidade e o CBO da especialidade, sem trocar o que a gestão já escreveu.
 */
export function escolherProtocolo(f: DestinoForm, codigo: string, novo: boolean): DestinoForm {
  const p = codigo ? (ESPECIALIDADE_POR_CODIGO[codigo] ?? null) : null;
  if (!p) return { ...f, protocolo: codigo };
  const comNome = f.nome.trim() ? f : mudarNomeDoDestino(f, p.nome, novo);
  return { ...comNome, protocolo: codigo, tipo: 'ESPECIALIDADE', cbo: f.cbo.trim() ? f.cbo : (p.cbos[0] ?? '') };
}

/** O nome da ocupação do CBO digitado (as sugestões de CBO 2002), para a dica do campo. */
export function ocupacaoDoCbo(cbo: string): string | null {
  return /^\d{6}$/.test(cbo.trim()) ? (cboLabel(cbo.trim()) ?? null) : null;
}

/** "Desativar" tira o destino do Encaminhar; os encaminhamentos já feitos ficam com o nome de quando foram emitidos. */
export function consequenciasDeDesativar(d: Pick<DestinoDto, 'nome' | 'via'>): string[] {
  return [
    `${d.nome} sai da lista do Encaminhar`,
    'Os encaminhamentos já feitos continuam, com o destino como estava na emissão',
    d.via === 'INTERNO' ? 'Os agendamentos já marcados pelos encaminhamentos continuam na agenda' : 'As guias já impressas continuam valendo',
    'Reativar traz o destino de volta',
  ];
}

// ─── Atalhos ──────────────────────────────────────────────────────────────────

/**
 * `/` vai à busca (fora dos campos de texto e só com o foco na tela: WCAG 2.1.4); `Enter` abre a linha em foco (o botão
 * do protocolo). Com um diálogo aberto, valem os atalhos dele.
 */
export function atalhoDaLista(
  e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; repeat?: boolean; isComposing?: boolean; target?: unknown },
  opcoes: { dialogoAberto?: boolean } = {},
): 'BUSCA' | null {
  if (opcoes.dialogoAberto || e.repeat || e.isComposing) return null;
  if (e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey && !emCampoDeTexto(e.target as { tagName?: string; type?: string; isContentEditable?: boolean } | null)) return 'BUSCA';
  return null;
}
