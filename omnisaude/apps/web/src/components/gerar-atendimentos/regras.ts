/**
 * Regras da tela Gerar atendimentos (Fase 1, entrega 3: /atendimentos/gerar), sem React, para os testes da web: o dia e
 * os filtros, a consulta, as linhas visíveis, a seleção, o lote de chegadas com o resultado de cada uma, a confirmação,
 * o fechamento do dia (a prévia, as ações de cada atendimento aberto, o resumo e "Fechado às 18:02 por <nome>") e os
 * atalhos. As regras de negócio são as de @omnisaude/shared (atendimento.ts), a mesma conta da API.
 */
import {
  ACOES_FECHAMENTO,
  DIAS_PARA_DESFAZER_FALTA,
  FILTROS_DO_DIA,
  LIMITE_CHEGADAS_POR_LOTE,
  RESULTADOS_CHEGADA,
  SITUACOES_NO_DIA,
  acoesDoFechamento,
  conferirLoteDeChegadas,
  localDateString,
  passaNoFiltroDoDia,
  somarDias,
  validarFechamento,
  type AcaoFechamento,
  type AcoesDoAtendimento,
  type ChegadaEmLote,
  type FechamentoDoDia,
  type FiltroDoDia,
  type ItemAtendimento,
  type ItemChegadaEmLote,
  type LinhaDoDia,
  type PreviaFechamento,
  type ResultadoChegadaEmLote,
  type ResultadoDaChegada,
  type ResultadoFechamento,
  type ResumoFechamento,
  type SituacaoNoDia,
} from '@omnisaude/shared';
import { emCampoDeTexto, semAcento } from '@/components/agenda/agenda-regras';
import { horarioDoAgendamento } from '@/components/agenda/agendamentos-regras';

// ─── O dia e os filtros ───────────────────────────────────────────────────────

export interface FiltroDaTela {
  /** O dia (AAAA-MM-DD): hoje ao abrir; até DIAS_PARA_DESFAZER_FALTA dias atrás, para fechar. */
  data: string;
  agendaId: string;
  profissionalId: string;
  rapido: FiltroDoDia;
  /** A busca pelo nome (ou pelo CNS, prontuário e número do agendamento, quando são números). */
  texto: string;
}

export const filtroInicial = (hoje: string): FiltroDaTela => ({ data: hoje, agendaId: '', profissionalId: '', rapido: 'TODOS', texto: '' });

/** O primeiro dia que a tela aceita (o mais antigo que ainda se fecha). */
export const primeiroDia = (hoje: string) => somarDias(hoje, -DIAS_PARA_DESFAZER_FALTA);

/** O dia aceito pela tela: hoje ou um dos últimos dias que ainda se fecham (validarFechamento, a mesma conta da API). */
export function erroDoDia(data: string, hoje: string): string | null {
  return validarFechamento({ data }, hoje)[0]?.mensagem ?? null;
}

/** GET /atendimento/dia (FiltroDia), ou null com o dia inválido (a tela mostra o erro no campo). */
export function consultaDoDia(f: Pick<FiltroDaTela, 'data' | 'agendaId' | 'profissionalId'>, hoje: string): string | null {
  if (erroDoDia(f.data, hoje)) return null;
  const q = new URLSearchParams({ data: f.data });
  if (f.agendaId) q.set('agendaId', f.agendaId);
  if (f.profissionalId) q.set('profissionalId', f.profissionalId);
  return `/atendimento/dia?${q.toString()}`;
}

export const ORDEM_DOS_FILTROS_DO_DIA = Object.keys(FILTROS_DO_DIA) as FiltroDoDia[];

/** A contagem do chip (a do dia, com a agenda e o profissional escolhidos), ou null enquanto o dia não veio. */
export const contagemDoChip = (porFiltro: Partial<Record<FiltroDoDia, number>> | null | undefined, filtro: FiltroDoDia): number | null => (porFiltro ? (porFiltro[filtro] ?? 0) : null);

/** Os profissionais das agendas do dia (para o filtro), sem repetir, em ordem alfabética. */
export function profissionaisDoDia(agendas: readonly { profissional: { id: string; nome: string } }[]): { id: string; nome: string }[] {
  const porId = new Map<string, string>();
  for (const a of agendas) porId.set(a.profissional.id, a.profissional.nome);
  return [...porId].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** As agendas do filtro: as do profissional escolhido (ou todas), pelo número. */
export function agendasDoFiltro<A extends { codigo: number; profissional: { id: string } }>(agendas: readonly A[], profissionalId: string): A[] {
  return agendas.filter((a) => !profissionalId || a.profissional.id === profissionalId).sort((a, b) => a.codigo - b.codigo);
}

/** A linha corresponde à busca: o nome sem acento (todas as palavras) ou, com números, o CNS, o prontuário e os números. */
export function linhaCorresponde(l: LinhaDoDia, texto: string): boolean {
  const t = texto.trim();
  if (!t) return true;
  const digitos = t.replace(/\D/g, '');
  if (digitos && digitos.length === t.replace(/[\s.\-/]/g, '').length) {
    const p = l.agendamento.paciente;
    return [p.cns, p.prontuario, p.codigoLegado, String(l.agendamento.codigo), l.atendimento ? String(l.atendimento.codigo) : null].some((v) => !!v && v.replace(/\D/g, '').includes(digitos));
  }
  const nome = semAcento(l.agendamento.paciente.nome);
  return semAcento(t)
    .split(/\s+/)
    .filter(Boolean)
    .every((p) => nome.includes(p));
}

/** As linhas que a tabela mostra: o filtro rápido (situacaoNoDia) e a busca. */
export function linhasVisiveis(linhas: readonly LinhaDoDia[], f: Pick<FiltroDaTela, 'rapido' | 'texto'>): LinhaDoDia[] {
  return linhas.filter((l) => passaNoFiltroDoDia(l.situacao, f.rapido) && linhaCorresponde(l, f.texto));
}

/** O texto anunciado (aria-live) com as linhas mostradas. */
export function anuncioDoDia(mostradas: number, total: number): string {
  if (total === 0) return 'Nenhum agendado neste dia.';
  const n = mostradas === 1 ? '1 agendado' : `${mostradas} agendados`;
  return mostradas === total ? `${n}.` : `${n} de ${total}.`;
}

/** O tom do selo de cada situação no dia (o texto vai sempre junto: a cor nunca sozinha). */
export const TOM_DA_SITUACAO_NO_DIA: Record<SituacaoNoDia, 'slate' | 'blue' | 'green' | 'amber' | 'red' | 'violet'> = {
  AGENDADO: 'slate',
  CONFIRMADO: 'green',
  CHEGOU: 'amber',
  EM_ATENDIMENTO: 'blue',
  REALIZADO: 'green',
  AGUARDANDO_PRECEPTOR: 'violet',
  ENCERRADO_SEM_REGISTRO: 'slate',
  EVASAO: 'red',
  FALTOU: 'red',
  CANCELADO: 'slate',
  REMARCADO: 'amber',
};

export const rotuloDaSituacaoNoDia = (s: SituacaoNoDia) => SITUACOES_NO_DIA[s] ?? s;

/** "07:20" ou "07:00, ficha 5", no fuso da instituição. */
export const horarioDaLinha = (l: LinhaDoDia, fuso: string) => horarioDoAgendamento(l.agendamento, fuso);

/** "12 · Clínica médica - Ana" e o profissional, quando o nome da agenda não o traz. */
export function agendaDaLinha(l: Pick<LinhaDoDia['agendamento'], 'agenda' | 'profissional'>): string {
  const agenda = `${l.agenda.codigo} · ${l.agenda.nome}`;
  return l.agenda.nome.toLowerCase().includes(l.profissional.nome.toLowerCase()) ? agenda : `${agenda} · ${l.profissional.nome}`;
}

// ─── Seleção ──────────────────────────────────────────────────────────────────

/** Os ids das linhas que podem chegar (a caixa de seleção só aparece nelas). */
export const idsQuePodemChegar = (linhas: readonly Pick<LinhaDoDia, 'agendamento' | 'acoes'>[]) => linhas.filter((l) => l.acoes.chegada).map((l) => l.agendamento.id);

export function alternarSelecao(sel: ReadonlySet<string>, id: string): Set<string> {
  const novo = new Set(sel);
  if (novo.has(id)) novo.delete(id);
  else novo.add(id);
  return novo;
}

/** "Selecionar os a chegar" (Alt+A): soma à escolha os visíveis que podem chegar. */
export function selecionarAChegar(sel: ReadonlySet<string>, visiveis: readonly Pick<LinhaDoDia, 'agendamento' | 'acoes'>[]): Set<string> {
  return new Set([...sel, ...idsQuePodemChegar(visiveis)]);
}

/** A caixa do cabeçalho: marca ou desmarca todos os visíveis que podem chegar. */
export function marcarTodosVisiveis(sel: ReadonlySet<string>, visiveis: readonly Pick<LinhaDoDia, 'agendamento' | 'acoes'>[]): Set<string> {
  const ids = idsQuePodemChegar(visiveis);
  const todos = ids.length > 0 && ids.every((id) => sel.has(id));
  const novo = new Set(sel);
  for (const id of ids) {
    if (todos) novo.delete(id);
    else novo.add(id);
  }
  return novo;
}

/** O estado da caixa do cabeçalho (o "alguns" é a caixa indeterminada). */
export function estadoDaCaixaGeral(sel: ReadonlySet<string>, visiveis: readonly Pick<LinhaDoDia, 'agendamento' | 'acoes'>[]): 'todos' | 'alguns' | 'nenhum' {
  const ids = idsQuePodemChegar(visiveis);
  const marcados = ids.filter((id) => sel.has(id)).length;
  return marcados === 0 ? 'nenhum' : marcados === ids.length ? 'todos' : 'alguns';
}

/** Depois de recarregar o dia, a escolha fica só com quem ainda pode chegar (quem chegou por outra tela sai). */
export function selecaoQueVale(sel: ReadonlySet<string>, linhas: readonly Pick<LinhaDoDia, 'agendamento' | 'acoes'>[]): Set<string> {
  const podem = new Set(idsQuePodemChegar(linhas));
  return new Set([...sel].filter((id) => podem.has(id)));
}

// ─── Chegada em lote ──────────────────────────────────────────────────────────

/** A partir de quantas chegadas a tela confirma antes (cada uma abre um atendimento; desfazer é um a um). */
export const CONFIRMAR_A_PARTIR_DE = 10;

export const precisaConfirmar = (n: number) => n >= CONFIRMAR_A_PARTIR_DE;

export const rotuloDoLote = (n: number) => `Registrar chegada (${n})`;

export function perguntaDoLote(n: number): string {
  return n === 1 ? 'Registrar a chegada de 1 pessoa? Ela abre um atendimento.' : `Registrar a chegada de ${n} pessoas? Cada uma abre um atendimento.`;
}

export const EXPLICACAO_DO_LOTE = 'Desfazer é um a um, com o motivo (Desfazer chegada, na linha de cada pessoa).';

/** O corpo de POST /atendimento/dia/chegadas: os escolhidos na ordem do dia (conferirLoteDeChegadas), ou o erro. */
export function pedidoDoLote(sel: ReadonlySet<string>, linhas: readonly Pick<LinhaDoDia, 'agendamento'>[]): { corpo: ChegadaEmLote | null; erro: string | null } {
  const ordem = linhas.map((l) => l.agendamento.id).filter((id) => sel.has(id));
  const fora = [...sel].filter((id) => !ordem.includes(id));
  const { ids, erro } = conferirLoteDeChegadas([...ordem, ...fora]);
  return erro ? { corpo: null, erro } : { corpo: { agendamentoIds: ids }, erro: null };
}

const plural = (n: number, um: string, varios: string) => (n === 1 ? `1 ${um}` : `${n} ${varios}`);

/** "3 chegadas registradas, 1 já tinha chegado e 2 não registradas." */
export function resumoDoLote(r: Pick<ResultadoChegadaEmLote, 'registradas' | 'jaRegistradas' | 'recusadas'>): string {
  const partes = [
    r.registradas ? plural(r.registradas, 'chegada registrada', 'chegadas registradas') : null,
    r.jaRegistradas ? plural(r.jaRegistradas, 'já tinha chegado', 'já tinham chegado') : null,
    r.recusadas ? plural(r.recusadas, 'não registrada', 'não registradas') : null,
  ].filter((p): p is string => !!p);
  if (!partes.length) return 'Nenhuma chegada registrada.';
  const texto = partes.length === 1 ? partes[0]! : `${partes.slice(0, -1).join(', ')} e ${partes.at(-1)}`;
  return `${texto.charAt(0).toUpperCase()}${texto.slice(1)}.`;
}

export interface ItemDoResultado {
  agendamentoId: string;
  nome: string;
  horario: string;
  resultado: ResultadoDaChegada;
  rotulo: string;
  /** Na recusa, a mensagem da API. */
  motivo: string | null;
  /** O atendimento aberto (registrada ou já registrada) ou, em ATENDIMENTO_ABERTO, o aberto que impede. */
  atendimento: { id: string; codigo: number } | null;
  /** Recusa ATENDIMENTO_ABERTO: a tela leva ao aberto que impede, para encerrar, cancelar ou marcar a evasão. */
  impede: boolean;
}

/** O resultado de cada um, na ordem do pedido, com o nome e o horário da linha (as recusas primeiro). */
export function itensDoResultado(r: Pick<ResultadoChegadaEmLote, 'itens'>, linhas: readonly LinhaDoDia[], fuso: string): ItemDoResultado[] {
  const porId = new Map(linhas.map((l) => [l.agendamento.id, l]));
  const ordem: Record<ResultadoDaChegada, number> = { RECUSADA: 0, JA_REGISTRADA: 1, REGISTRADA: 2 };
  return r.itens
    .map((i, indice) => ({ i, indice }))
    .sort((a, b) => ordem[a.i.resultado] - ordem[b.i.resultado] || a.indice - b.indice)
    .map(({ i }) => {
      const l = porId.get(i.agendamentoId);
      return {
        agendamentoId: i.agendamentoId,
        nome: l?.agendamento.paciente.nome ?? 'Agendamento fora da lista',
        horario: l ? horarioDaLinha(l, fuso) : '',
        resultado: i.resultado,
        rotulo: RESULTADOS_CHEGADA[i.resultado],
        motivo: i.resultado === 'RECUSADA' ? (i.erro?.mensagem ?? 'Não foi possível registrar a chegada') : null,
        atendimento: i.atendimento ? { id: i.atendimento.id, codigo: i.atendimento.codigo } : null,
        impede: i.resultado === 'RECUSADA' && i.erro?.codigo === 'ATENDIMENTO_ABERTO' && !!i.atendimento,
      };
    });
}

/** Os recusados continuam marcados (para tentar de novo depois de resolver). */
export const idsRecusados = (r: Pick<ResultadoChegadaEmLote, 'itens'>) => new Set(r.itens.filter((i) => i.resultado === 'RECUSADA').map((i) => i.agendamentoId));

/** O dia virou na tela aberta antes da meia-noite: as recusas CHEGADA_FORA_DO_DIA recarregam o dia (o de hoje). */
export const diaVirou = (r: Pick<ResultadoChegadaEmLote, 'itens'>) => r.itens.some((i) => i.erro?.codigo === 'CHEGADA_FORA_DO_DIA');

/** A mensagem da chegada de uma linha só (o botão Chegada da linha usa o mesmo lote, com um). */
export function mensagemDaChegada(i: Pick<ItemChegadaEmLote, 'resultado' | 'atendimento' | 'erro'>, nome: string): { tom: 'success' | 'info' | 'error'; texto: string } {
  const numero = i.atendimento ? ` (atendimento nº ${i.atendimento.codigo})` : '';
  if (i.resultado === 'REGISTRADA') return { tom: 'success', texto: `Chegada de ${nome} registrada${numero}.` };
  if (i.resultado === 'JA_REGISTRADA') return { tom: 'info', texto: `${nome} já tinha chegado${numero}.` };
  const motivo = (i.erro?.mensagem ?? 'tente de novo').replace(/[.\s]+$/, '');
  const extra = i.erro?.codigo === 'ATENDIMENTO_ABERTO' && i.atendimento ? ` Atendimento aberto nº ${i.atendimento.codigo}.` : '';
  return { tom: 'error', texto: `Chegada de ${nome} não registrada: ${motivo}.${extra}` };
}

/** O pedido de foco depois de uma ação da tela: o título do resultado (o lote) ou a linha alterada (as ações da linha). */
export type PedidoDeFoco = { alvo: 'resultado' } | { alvo: 'linha'; agendamentoId: string };

/**
 * Para onde vai o foco depois de uma ação, quando a tela já mostra o resultado e a lista nova (docs/ATENDIMENTO.md, 8.3).
 * O botão que disparou a ação fica desabilitado ou some com a linha nova, e o foco ia para o começo da página. Depois do
 * lote, vai para o título do resultado. Depois de uma ação da linha, vai para o primeiro botão que a linha ainda tem (a
 * chegada vira Comprovante e Desfazer chegada) ou, se a linha saiu do filtro, para o título da lista. Quem já pôs o foco
 * em outro lugar fica onde está.
 */
export function alvoDoFoco(pedido: PedidoDeFoco, tela: { focoPerdido: boolean; botaoNaLinha: boolean }): 'resultado' | 'linha' | 'lista' | null {
  if (pedido.alvo === 'resultado') return 'resultado';
  if (!tela.focoPerdido) return null;
  return tela.botaoNaLinha ? 'linha' : 'lista';
}

// ─── Chegada tardia e desfazer a chegada ──────────────────────────────────────

export const EXPLICACAO_CHEGADA_TARDIA = 'A pessoa chegou depois que a falta foi lançada (no fechamento do dia). A falta se desfaz, com o motivo, e a chegada abre o atendimento. Vale só no próprio dia.';

/** O que a chegada desfeita faz, sem o painel do atendimento (a recepção não lê o prontuário): o geral e o motivo. */
export function consequenciasDeDesfazer(l: Pick<LinhaDoDia, 'agendamento' | 'atendimento'>): string[] {
  const out: string[] = [];
  if (l.atendimento) out.push(`O atendimento nº ${l.atendimento.codigo} é cancelado e sai dos abertos (se ele já existia antes da chegada, só a ligação se desfaz)`);
  out.push(`O agendamento nº ${l.agendamento.codigo} volta para Agendado (ou Confirmado, se a presença tinha sido confirmada), com a mesma vaga`);
  out.push('Os rascunhos de quem desfaz são descartados; o rascunho de outro profissional impede (quem escreveu assina ou descarta)');
  out.push('A chegada pode ser registrada de novo');
  return out;
}

/** O que o cancelamento do atendimento aberto faz, a partir da linha da lista (sem o painel). */
export function consequenciasDoCancelamentoDoAberto(i: Pick<ItemAtendimento, 'codigo' | 'agendamento'>): string[] {
  const out = [`O atendimento nº ${i.codigo} fica cancelado e sai dos abertos`];
  if (i.agendamento) out.push(`O agendamento nº ${i.agendamento.codigo} volta para Agendado (ou Confirmado), com a mesma vaga`);
  out.push('Os rascunhos de quem cancela são descartados; o rascunho de outro profissional impede');
  out.push('A classificação de risco, se houve, fica registrada');
  return out;
}

// ─── Fechar o dia ─────────────────────────────────────────────────────────────

/**
 * GET /atendimento/lista: os atendimentos abertos do dia e os de dias anteriores que continuam abertos, sem a internação
 * (ela se encerra pela alta do leito, em Leitos; a prévia também não a conta).
 */
export function consultaDosAbertos(data: string, texto: string, pagina = 1): string {
  const q = new URLSearchParams({ data, abertos: 'true', semInternacao: 'true', situacao: 'ABERTO,TRIADO,EM_ATENDIMENTO', porPagina: '100' });
  const t = texto.trim();
  if (t) q.set('texto', t);
  if (pagina > 1) q.set('pagina', String(pagina));
  return `/atendimento/lista?${q.toString()}`;
}

export const consultaDaPrevia = (data: string) => `/atendimento/dia/fechamento?data=${encodeURIComponent(data)}`;

export interface NumeroDaPrevia {
  chave: 'faltasALancar' | 'aindaNoHorario' | 'abertosDoDia' | 'pendentesAnteriores';
  rotulo: string;
  valor: number;
  dica: string;
  tom: 'default' | 'warn' | 'bad';
}

/** Os números da prévia, com o que acontece com cada um. */
export function numerosDaPrevia(p: Pick<PreviaFechamento, 'faltasALancar' | 'aindaNoHorario' | 'abertosDoDia' | 'pendentesAnteriores'>): NumeroDaPrevia[] {
  return [
    { chave: 'faltasALancar', rotulo: 'Faltas a lançar', valor: p.faltasALancar, dica: 'Agendados sem chegada com o horário passado: viram falta', tom: p.faltasALancar ? 'warn' : 'default' },
    { chave: 'aindaNoHorario', rotulo: 'Ainda no horário', valor: p.aindaNoHorario, dica: 'Sem chegada e com o horário por vir: ficam como estão', tom: 'default' },
    { chave: 'abertosDoDia', rotulo: 'Abertos do dia', valor: p.abertosDoDia, dica: 'Encerre, cancele, marque a evasão ou deixe aberto', tom: p.abertosDoDia ? 'warn' : 'default' },
    { chave: 'pendentesAnteriores', rotulo: 'Pendentes de antes', valor: p.pendentesAnteriores, dica: 'Abertos de dias anteriores', tom: p.pendentesAnteriores ? 'bad' : 'default' },
  ];
}

/** O botão que fecha o dia: "Lançar as 3 faltas e fechar o dia", "Lançar a falta…" ou "Fechar o dia" (sem falta a lançar). */
export function rotuloDoFechamento(faltasALancar: number): string {
  if (faltasALancar <= 0) return 'Fechar o dia';
  return faltasALancar === 1 ? 'Lançar a falta e fechar o dia' : `Lançar as ${faltasALancar} faltas e fechar o dia`;
}

/** A confirmação do fechamento: o que acontece com as faltas, os abertos e a chegada tardia. */
export function avisosDoFechamento(p: Pick<PreviaFechamento, 'faltasALancar' | 'aindaNoHorario' | 'abertosDoDia' | 'pendentesAnteriores'>): string[] {
  const out: string[] = [];
  out.push(p.faltasALancar ? `${plural(p.faltasALancar, 'agendado sem chegada vira falta', 'agendados sem chegada viram falta')}.` : 'Nenhuma falta a lançar agora.');
  if (p.aindaNoHorario) out.push(`${plural(p.aindaNoHorario, 'agendado ainda no horário fica', 'agendados ainda no horário ficam')} como está; fechar de novo depois lança o que faltar.`);
  const abertos = p.abertosDoDia + p.pendentesAnteriores;
  if (abertos) out.push(`${plural(abertos, 'atendimento aberto fica', 'atendimentos abertos ficam')} aberto${abertos === 1 ? '' : 's'} e entra${abertos === 1 ? '' : 'm'} no resumo.`);
  out.push('Quem chegar depois, no mesmo dia, entra pela chegada tardia (a falta se desfaz com o motivo).');
  return out;
}

/** "às 18:02" no mesmo dia, ou "em 11/12 às 08:10" quando fechou depois (no fuso da instituição). */
export function quandoFechou(instante: string, dia: string, fuso: string): string {
  const d = new Date(instante);
  if (Number.isNaN(d.getTime())) return '';
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  const local = localDateString(d, fuso);
  return local === dia ? `às ${hora}` : `em ${local.slice(8, 10)}/${local.slice(5, 7)} às ${hora}`;
}

/** "Fechado às 18:02 por Ana Exemplo." (e, fechado de novo, quantas vezes e a última). */
export function textoDoFechado(f: Pick<FechamentoDoDia, 'data' | 'primeiroEm' | 'primeiroPor' | 'ultimoEm' | 'ultimoPor' | 'vezes'>, fuso: string): string {
  const quem = (u: { nome: string } | null) => (u ? ` por ${u.nome}` : '');
  const base = `Fechado ${quandoFechou(f.primeiroEm, f.data, fuso)}${quem(f.primeiroPor)}`;
  if (f.vezes <= 1) return `${base}.`;
  return `${base}; fechado ${f.vezes} vezes, a última ${quandoFechou(f.ultimoEm, f.data, fuso)}${quem(f.ultimoPor)}.`;
}

/** A mensagem depois de fechar: quantas faltas foram lançadas agora. */
export function mensagemDoFechamento(r: Pick<ResultadoFechamento, 'faltasLancadas'>): string {
  if (!r.faltasLancadas) return 'Dia fechado. Nenhuma falta a lançar.';
  return r.faltasLancadas === 1 ? 'Dia fechado: 1 falta lançada.' : `Dia fechado: ${r.faltasLancadas} faltas lançadas.`;
}

/** As linhas do resumo do fechamento (ResumoFechamento), na ordem da tela. */
export function linhasDoResumo(r: ResumoFechamento): { rotulo: string; valor: string }[] {
  const n = (v: number) => String(v);
  return [
    { rotulo: 'Agendados', valor: n(r.agendados) },
    { rotulo: 'Chegadas', valor: n(r.chegadas) },
    { rotulo: 'Faltas do dia', valor: r.faltasLancadas ? `${r.faltas} (${r.faltasLancadas === 1 ? '1 lançada agora' : `${r.faltasLancadas} lançadas agora`})` : `${r.faltas} (nenhuma lançada agora)` },
    { rotulo: 'Realizados', valor: n(r.realizados) },
    { rotulo: 'Aguardando o preceptor', valor: n(r.aguardandoPreceptor) },
    { rotulo: 'Encerrados sem registro', valor: n(r.encerradosSemRegistro) },
    { rotulo: 'Cancelados', valor: n(r.cancelados) },
    { rotulo: 'Evasões', valor: n(r.evasoes) },
    { rotulo: 'Deixados abertos', valor: n(r.deixadosAbertos) },
    { rotulo: 'Pendentes de dias anteriores', valor: n(r.pendentesAnteriores) },
  ];
}

export interface AcaoDoAberto {
  acao: AcaoFechamento;
  rotulo: string;
  permitida: boolean;
  sugerida: boolean;
  /** Por que não vale (a dica escrita ao lado do botão desabilitado). */
  motivo: string | null;
}

/** As ações do atendimento aberto no fechamento (acoesDoFechamento), na ordem da tela, com a sugerida e os motivos. */
export function acoesDoAberto(acoes: Pick<AcoesDoAtendimento, 'encerrar' | 'evasao' | 'cancelar' | 'motivos'>): AcaoDoAberto[] {
  const a = acoesDoFechamento(acoes);
  return (Object.keys(ACOES_FECHAMENTO) as AcaoFechamento[]).map((acao) => ({
    acao,
    rotulo: ACOES_FECHAMENTO[acao],
    permitida: a.permitidas.includes(acao),
    sugerida: a.sugerida === acao,
    motivo: a.permitidas.includes(acao) ? null : (a.motivos[acao] ?? null),
  }));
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

export type AtalhoDoDia = 'BUSCA' | 'A_CHEGAR' | 'REGISTRAR';

/**
 * Os atalhos da tela (docs/ATENDIMENTO.md, 8.3): `/` vai à busca (fora dos campos de texto e só com o foco na tela:
 * WCAG 2.1.4); Alt+A seleciona os a chegar (pelo `code`: o Option do Mac escreve outro caractere); Ctrl+Enter (Cmd no
 * Mac) registra a chegada dos selecionados. `Espaço` marca a linha em foco (a caixa da linha). Com um diálogo aberto,
 * valem os atalhos dele.
 */
export function atalhoDoDia(e: Tecla, opcoes: { dialogoAberto?: boolean } = {}): AtalhoDoDia | null {
  if (opcoes.dialogoAberto || e.repeat || e.isComposing) return null;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) return 'REGISTRAR';
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyA') return 'A_CHEGAR';
  if (e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey && !emCampoDeTexto(e.target as { tagName?: string; type?: string; isContentEditable?: boolean } | null)) return 'BUSCA';
  return null;
}

export const ATALHOS_DO_DIA = {
  BUSCA: { aria: '/', texto: '/' },
  A_CHEGAR: { aria: 'Alt+A', texto: 'Alt+A' },
  REGISTRAR: { aria: 'Control+Enter', texto: 'Ctrl+Enter' },
} as const;

export { LIMITE_CHEGADAS_POR_LOTE };
