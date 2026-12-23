/**
 * Regras das telas dos agendamentos (Agendamentos, a aba "Agendados hoje" da recepção, o cartão da ficha da pessoa e a
 * escolha do horário na regulação), sem React: o endereço da tela, a semana, os filtros rápidos, a grade do dia na tela
 * (as linhas por horário ou ficha, os encaixes do turno, o próximo horário livre), a vaga escolhida e as regras do turno
 * que a tela confere antes da API (as de conferirMarcacao), os formulários de marcar, remarcar, cancelar e desfazer a
 * falta com os corpos dos pedidos, a consulta da lista, a baixa de faltas, o histórico em frases, o horário do
 * comprovante, a lista de espera e o absenteísmo. As contas das vagas são as da API (VagasDoDia, VagaLivre): aqui só o
 * que é da tela.
 */
import {
  CANAIS_AGENDAMENTO,
  NOMES_DIAS_SEMANA,
  RECUSAS_MARCACAO,
  ROLE_LABELS,
  SITUACOES_AGENDAMENTO,
  SITUACOES_ATIVAS,
  SITUACOES_QUE_OCUPAM,
  dataValida,
  diaDaSemana,
  diasEntre,
  horarioParaPaciente,
  ordenarVagasLivres,
  somarDias,
  type AgendaRef,
  type AgendamentosDoPaciente,
  type CanalAgendamento,
  type CanalDaEquipe,
  type CancelarAgendamento,
  type ComprovanteAgendamento,
  type DesfazerFalta,
  type DiasDaAgenda,
  type EventoDoAgendamento,
  type ItemAgendamento,
  type ItemListaEspera,
  type LinhaAbsenteismo,
  type MarcarAgendamento,
  type NovoItemListaEspera,
  type PacienteRef,
  type RemarcarAgendamento,
  type ResultadoBaixaDeFaltas,
  type ResumoAgenda,
  type Role,
  type SituacaoAgendamento,
  type UsoDoTurnoDto,
  type VagaDto,
  type VagaLivre,
  type VagaOfertada,
  type VagasDoDia,
} from '@omnisaude/shared';
import type { PatientSummary } from '@/lib/types';
import { OPCOES_CANAL, fmtData, fmtDiaCurto, fmtDiaLongo, horaNoTurno, semAcento, validarMotivo } from './agenda-regras';

// ─── Visões e endereço da tela ────────────────────────────────────────────────

/** As visões da tela de Agendamentos (a aba de cima). */
export const VISOES = { dia: 'Dia', semana: 'Semana', lista: 'Lista', espera: 'Lista de espera', absenteismo: 'Absenteísmo' } as const;
export type Visao = keyof typeof VISOES;

/** A visão do endereço (?visao=); a do dia quando falta ou não existe. */
export function visaoDoEndereco(valor: string | null | undefined): Visao {
  return valor && Object.hasOwn(VISOES, valor) ? (valor as Visao) : 'dia';
}

/** A data do endereço (?data=), se for uma data válida; senão, hoje. */
export function dataDoEndereco(valor: string | null | undefined, hoje: string): string {
  return valor && dataValida(valor) ? valor : hoje;
}

export interface EnderecoDaAgenda {
  /** A agenda escolhida ('' = todas da especialidade). */
  agenda: string;
  /** A especialidade (CBO) das "todas da especialidade" e do filtro rápido. */
  especialidade: string;
  data: string;
  visao: Visao;
}

/**
 * A consulta do endereço da tela ("?agenda=…&data=…&visao=…"), sem o que é padrão (hoje e a visão do dia): o link da
 * ficha, dos afetados e da recepção abre o mesmo dia, e recarregar a página mantém a escolha. Vazia sem nada escolhido.
 */
export function consultaDoEndereco(e: EnderecoDaAgenda, hoje: string): string {
  const q = new URLSearchParams();
  if (e.agenda) q.set('agenda', e.agenda);
  if (e.especialidade) q.set('especialidade', e.especialidade);
  if (e.data && e.data !== hoje) q.set('data', e.data);
  if (e.visao !== 'dia') q.set('visao', e.visao);
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** O link para marcar a partir da pessoa (ficha e recepção): a marcação abre com ela escolhida. */
export function linkParaAgendar(pacienteId: string): string {
  return `/agenda?paciente=${encodeURIComponent(pacienteId)}`;
}

// ─── Semana ───────────────────────────────────────────────────────────────────

/** A segunda-feira da semana da data (a semana da tela vai de segunda a domingo, como a grade). */
export function inicioDaSemana(data: string): string {
  const d = diaDaSemana(data);
  return somarDias(data, d === 0 ? -6 : 1 - d);
}

/** Os sete dias da semana da data, de segunda a domingo. */
export function diasDaSemana(data: string): string[] {
  const inicio = inicioDaSemana(data);
  return Array.from({ length: 7 }, (_, i) => somarDias(inicio, i));
}

/** "07/12 a 13/12/2026". */
export function rotuloDaSemana(data: string): string {
  const dias = diasDaSemana(data);
  const primeiro = dias[0]!;
  return `${primeiro.slice(8, 10)}/${primeiro.slice(5, 7)} a ${fmtData(dias[6]!)}`;
}

/** O dia anterior ou seguinte (na semana, a semana anterior ou seguinte). */
export function passoDaData(data: string, visao: Visao, passo: 1 | -1): string {
  return somarDias(data, visao === 'semana' ? 7 * passo : passo);
}

// ─── Situação do agendamento ──────────────────────────────────────────────────

export type TomDoSelo = 'slate' | 'blue' | 'green' | 'amber' | 'red' | 'violet';

/** O tom do selo de cada situação (o texto vai sempre junto: a cor nunca sozinha). */
export const TOM_DA_SITUACAO: Record<SituacaoAgendamento, TomDoSelo> = {
  AGENDADO: 'slate',
  CONFIRMADO: 'green',
  ATENDIDO: 'blue',
  FALTOU: 'red',
  CANCELADO: 'slate',
  REMARCADO: 'amber',
};

/** As situações na ordem das abas da lista. */
export const ORDEM_DAS_SITUACOES: readonly SituacaoAgendamento[] = ['AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU', 'CANCELADO', 'REMARCADO'];

/** A solicitante aparece quando não é a própria unidade da agenda. */
export function solicitanteDeFora(a: Pick<ItemAgendamento, 'solicitante' | 'unidade'>): boolean {
  return a.solicitante.id !== a.unidade.id;
}

/** O horário como a pessoa lê ("07:20"; na ficha, "07:00, ficha 5"), no fuso da instituição. */
export function horarioDoAgendamento(a: { inicio: string; ficha: number | null }, fuso: string): string {
  return horarioParaPaciente({ inicio: new Date(a.inicio), ficha: a.ficha }, fuso);
}

/** "Quarta-feira, 09/12/2026, 07:20" (na ficha, "…, 07:00, ficha 5"). */
export function quandoDoAgendamento(a: { data: string; inicio: string; ficha: number | null }, fuso: string): string {
  return `${fmtDiaLongo(a.data)}, ${horarioDoAgendamento(a, fuso)}`;
}

// ─── Filtros rápidos (dia e semana) ───────────────────────────────────────────

export interface FiltrosRapidos {
  /** Especialidade (CBO): escolhe as agendas e o "todas da especialidade". */
  cbo: string;
  profissionalId: string;
  /** Mostra só os agendados com a situação. */
  situacao: SituacaoAgendamento | '';
  /** Mostra só os agendados da unidade solicitante. */
  solicitanteId: string;
}

export const FILTROS_RAPIDOS_VAZIOS: FiltrosRapidos = { cbo: '', profissionalId: '', situacao: '', solicitanteId: '' };

/** Quantos filtros rápidos estão ligados (o botão do painel recolhível no celular mostra o número). */
export function quantosFiltrosRapidos(f: FiltrosRapidos): number {
  return [f.cbo, f.profissionalId, f.situacao, f.solicitanteId].filter(Boolean).length;
}

/** A situação ou a solicitante escolhidas: a grade mostra só os agendados que passam (sem as vagas livres). */
export function filtraAgendados(f: Pick<FiltrosRapidos, 'situacao' | 'solicitanteId'>): boolean {
  return !!(f.situacao || f.solicitanteId);
}

export function agendamentoNoFiltro(a: Pick<ItemAgendamento, 'situacao' | 'solicitante'>, f: Pick<FiltrosRapidos, 'situacao' | 'solicitanteId'>): boolean {
  return (!f.situacao || a.situacao === f.situacao) && (!f.solicitanteId || a.solicitante.id === f.solicitanteId);
}

/** As agendas que passam na especialidade e no profissional (na ordem da lista: as ativas, depois as encerradas). */
export function agendasDoFiltro<A extends Pick<ResumoAgenda, 'cbo' | 'profissional' | 'situacao' | 'codigo'>>(lista: readonly A[], f: Pick<FiltrosRapidos, 'cbo' | 'profissionalId'>): A[] {
  return lista
    .filter((a) => (!f.cbo || a.cbo === f.cbo) && (!f.profissionalId || a.profissional.id === f.profissionalId))
    .sort((a, b) => Number(a.situacao !== 'ATIVA') - Number(b.situacao !== 'ATIVA') || a.codigo - b.codigo);
}

/** Quantas agendas a tela mostra juntas ("todas da especialidade"): cada uma é um pedido do dia ou da semana. */
export const MAX_AGENDAS_JUNTAS = 10;

/**
 * As agendas da visão do dia e da semana: a escolhida; sem agenda e com a especialidade, as ativas dela (até
 * MAX_AGENDAS_JUNTAS, com o total para o aviso); sem as duas, nenhuma (a tela escolhe a primeira).
 */
export function agendasDaVisao<A extends ResumoAgenda>(lista: readonly A[], escolha: { agendaId: string; cbo: string; profissionalId: string }): { agendas: A[]; total: number } {
  if (escolha.agendaId) {
    const a = lista.find((x) => x.id === escolha.agendaId);
    return { agendas: a ? [a] : [], total: a ? 1 : 0 };
  }
  if (!escolha.cbo) return { agendas: [], total: 0 };
  const todas = agendasDoFiltro(lista, { cbo: escolha.cbo, profissionalId: escolha.profissionalId }).filter((a) => a.situacao === 'ATIVA');
  return { agendas: todas.slice(0, MAX_AGENDAS_JUNTAS), total: todas.length };
}

// ─── A grade do dia na tela ───────────────────────────────────────────────────

/** Uma linha da grade: o horário (ou a ficha) com os agendados que o ocupam, pela posição. */
export interface LinhaDaGrade {
  vaga: VagaDto;
  agendamentos: ItemAgendamento[];
}

/** Um turno do dia na tela. */
export interface TurnoNaTela {
  janela: string;
  uso: UsoDoTurnoDto | null;
  /** Ordem de chegada: as linhas são só as fichas ocupadas; as livres viram "a próxima ficha". */
  fichas: boolean;
  linhas: LinhaDaGrade[];
  /** Na ordem de chegada, a menor ficha livre (a que a marcação leva) e quantas estão livres. */
  proximaFicha: VagaDto | null;
  fichasLivres: number;
  /** O fechamento do turno inteiro (todas as vagas fechadas), em frase. */
  fechamento: string | null;
  encaixes: ItemAgendamento[];
}

const porInicio = <T extends { inicio: string }>(a: T, b: T) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime();

/**
 * Os turnos do dia como a tela os mostra: na hora marcada, uma linha por horário (com as posições ocupadas e as
 * livres); na ordem de chegada, as fichas ocupadas e a próxima ficha livre (marcar uma ficha leva sempre a menor livre do
 * turno: listar as livres uma a uma só repetiria a mesma). Os encaixes ficam no turno da hora deles. Com a situação ou
 * a solicitante escolhidas, só as linhas e os encaixes com agendados que passam (e `escondidas` conta as outras linhas).
 */
export function turnosNaTela(
  dia: Pick<VagasDoDia, 'turnos' | 'vagas' | 'encaixes'>,
  f: Pick<FiltrosRapidos, 'situacao' | 'solicitanteId'>,
): { turnos: TurnoNaTela[]; encaixesSemTurno: ItemAgendamento[]; escondidas: number } {
  const filtrando = filtraAgendados(f);
  const janelas: string[] = [];
  for (const v of dia.vagas) if (!janelas.includes(v.turno)) janelas.push(v.turno);
  for (const t of dia.turnos) if (!janelas.includes(t.janela)) janelas.push(t.janela);
  let escondidas = 0;
  const usados = new Set<string>();
  const turnos = janelas.map((janela): TurnoNaTela => {
    const vagas = dia.vagas.filter((v) => v.turno === janela).sort(porInicio);
    const fichas = vagas.length > 0 && vagas.every((v) => v.ficha !== null);
    const livres = vagas.filter((v) => v.situacao === 'LIVRE' && v.livres > 0);
    let linhas = vagas.map((vaga) => ({ vaga, agendamentos: [...vaga.agendamentos] }));
    if (fichas) linhas = linhas.filter((l) => l.agendamentos.length > 0);
    if (filtrando) {
      const antes = linhas.length;
      linhas = linhas.map((l) => ({ ...l, agendamentos: l.agendamentos.filter((a) => agendamentoNoFiltro(a, f)) })).filter((l) => l.agendamentos.length > 0);
      escondidas += antes - linhas.length;
    }
    const encaixes = dia.encaixes.filter((e) => !usados.has(e.id) && horaNoTurno(e.rotulo, [janela]));
    for (const e of encaixes) usados.add(e.id);
    return {
      janela,
      uso: dia.turnos.find((t) => t.janela === janela) ?? null,
      fichas,
      linhas,
      proximaFicha: fichas && !filtrando ? ([...livres].sort((a, b) => (a.ficha ?? 0) - (b.ficha ?? 0))[0] ?? null) : null,
      fichasLivres: fichas ? livres.length : 0,
      fechamento: vagas.length > 0 && vagas.every((v) => v.fechamento) ? vagas[0]!.fechamento!.descricao : null,
      encaixes: (filtrando ? encaixes.filter((e) => agendamentoNoFiltro(e, f)) : encaixes).sort(porInicio),
    };
  });
  const encaixesSemTurno = dia.encaixes.filter((e) => !usados.has(e.id) && (!filtrando || agendamentoNoFiltro(e, f))).sort(porInicio);
  return { turnos, encaixesSemTurno, escondidas };
}

/** O nome acessível do botão da vaga livre: "07:20, 1 de 2 vagas livres" (com uma posição só, "07:20, vaga livre"). */
export function nomeDaVaga(v: Pick<VagaDto, 'rotulo' | 'capacidade' | 'livres'>): string {
  return v.capacidade === 1 ? `${v.rotulo}, vaga livre` : `${v.rotulo}, ${v.livres} de ${v.capacidade} vagas livres`;
}

/** O nome acessível do botão da próxima ficha: "Ficha 12, a próxima livre do turno 07:00–11:00 (29 livres)". */
export function nomeDaProximaFicha(v: Pick<VagaDto, 'rotulo' | 'turno'>, livres: number): string {
  return `${v.rotulo}, a próxima livre do turno ${v.turno} (${livres} ${livres === 1 ? 'livre' : 'livres'})`;
}

/**
 * O próximo horário livre do dia na tela, a partir de agora: a primeira vaga livre com posição (na ficha, a menor livre
 * do primeiro turno que ainda tem ficha; a situação já diz se o turno acabou). Null no dia em que não se marca.
 */
export function proximaVagaDoDia(dia: Pick<VagasDoDia, 'vagas' | 'podeMarcar'>, agora: Date): VagaDto | null {
  if (!dia.podeMarcar) return null;
  const livres = dia.vagas.filter((v) => v.situacao === 'LIVRE' && v.livres > 0 && v.fechamento === null && (v.ficha !== null || new Date(v.inicio).getTime() >= agora.getTime()));
  return livres.sort(porInicio)[0] ?? null;
}

/**
 * O próximo horário livre de uma lista (de /agenda/vagas-livres ou das agendas da solicitação, de várias agendas): o
 * primeiro depois de agora, pelo início e depois pela agenda (ordenarVagasLivres).
 */
export function proximaVagaLivre(lista: readonly VagaLivre[], agora: Date): VagaLivre | null {
  const ordenadas = ordenarVagasLivres(lista.map((vaga) => ({ inicio: vaga.inicio, agendaCodigo: vaga.agenda.codigo, vaga }))).map((x) => x.vaga);
  return ordenadas.find((v) => v.ficha !== null || new Date(v.inicio).getTime() >= agora.getTime()) ?? null;
}

/** Os próximos horários das agendas da solicitação (regulação), juntos na ordem do "próximo horário livre". */
export function vagasDaSolicitacao(agendas: readonly { agenda: Pick<ResumoAgenda, 'id'>; proximas: readonly VagaLivre[] }[], agendaFixa: string | null, limite: number): VagaLivre[] {
  const todas = agendas.filter((x) => !agendaFixa || x.agenda.id === agendaFixa).flatMap((x) => x.proximas);
  return ordenarVagasLivres(todas.map((vaga) => ({ inicio: vaga.inicio, agendaCodigo: vaga.agenda.codigo, vaga })))
    .map((x) => x.vaga)
    .slice(0, limite);
}

/** As pessoas com agendamento ativo no dia da agenda (o mesmo dia não recebe outro horário da pessoa). */
export function pacientesAtivosDoDia(dia: Pick<VagasDoDia, 'vagas' | 'encaixes' | 'foraDaGrade'>): string[] {
  const ids = new Set<string>();
  const todos = [...dia.vagas.flatMap((v) => v.agendamentos), ...dia.encaixes, ...dia.foraDaGrade];
  for (const a of todos) if (SITUACOES_ATIVAS.includes(a.situacao)) ids.add(a.paciente.id);
  return [...ids];
}

/** Os números do resumo do dia: oferecidas, ocupadas, restantes e encaixes (os que ocupam). */
export function resumoDoDia(dia: Pick<VagasDoDia, 'oferecidas' | 'ocupadas' | 'restantes' | 'encaixes'>): { oferecidas: number; ocupadas: number; restantes: number; encaixes: number } {
  return { oferecidas: dia.oferecidas, ocupadas: dia.ocupadas, restantes: dia.restantes, encaixes: dia.encaixes.filter((e) => SITUACOES_QUE_OCUPAM.includes(e.situacao)).length };
}

/** A cota de cada tipo do turno em frase: "Primeira consulta: 3 de 5 (2 restantes)" ou "Retorno: 4 (sem limite)". */
export function textoDaCota(c: UsoDoTurnoDto['porTipo'][number]): string {
  if (c.cota === null) return `${c.rotulo}: ${c.usadas} (sem limite)`;
  return `${c.rotulo}: ${c.usadas} de ${c.cota} (${c.restantes ?? 0} ${c.restantes === 1 ? 'restante' : 'restantes'})`;
}

/** A reserva do turno para a solicitante: "UBS Norte: 1 de 2 reservadas". */
export function textoDaReserva(r: UsoDoTurnoDto['porSolicitante'][number]): string {
  return `${r.unidade.nome}: ${r.usadas} de ${r.reservadas} ${r.reservadas === 1 ? 'reservada' : 'reservadas'}`;
}

/** Por que não se marca no dia (o aviso do alto da grade), ou null. */
export function motivoSemMarcacao(dia: Pick<VagasDoDia, 'podeMarcar' | 'data' | 'fechadoPor' | 'agenda' | 'oferecidas'>, hoje: string): string | null {
  if (dia.podeMarcar) return null;
  if (dia.agenda.situacao === 'ENCERRADA') return 'Agenda encerrada: só consulta.';
  if (!dia.agenda.ofereceVagas) return `A agenda não oferece vagas${dia.agenda.motivoSemVagas ? `: ${dia.agenda.motivoSemVagas}` : ''}.`;
  if (dia.data < hoje) return 'Dia que já passou: dá para lançar a falta, registrar a chegada do dia e ver o histórico.';
  if (diasEntre(hoje, dia.data) > dia.agenda.horizonteDias) return `Fora do horizonte de marcação: a agenda marca até ${fmtData(somarDias(hoje, dia.agenda.horizonteDias))}.`;
  if (dia.fechadoPor) return `Dia fechado: ${dia.fechadoPor.descricao}.`;
  if (!dia.oferecidas) return 'Sem vagas oferecidas neste dia.';
  return 'Não se marca neste dia.';
}

// ─── A vaga escolhida (grade, dia ou próximo horário livre) ───────────────────

/** O uso do turno que a tela confere antes de marcar (as regras do turno de conferirMarcacao). */
export type UsoParaMarcar = Pick<UsoDoTurnoDto, 'porTipo' | 'porSolicitante' | 'abertas'>;

export interface VagaEscolhida {
  agenda: AgendaRef;
  data: string;
  inicio: string;
  /** "07:20" ou "Ficha 5". */
  rotulo: string;
  ficha: number | null;
  /** A janela do turno ("07:00–11:00"), quando se sabe. */
  turno: string | null;
  /** O uso do turno do dia carregado (null na vaga da lista: a API já filtrou pelo tipo e pela solicitante). */
  uso: UsoParaMarcar | null;
  /** As pessoas com horário ativo no dia da agenda (null quando o dia não foi carregado). */
  pacientesDoDia: string[] | null;
  /** De onde veio: da grade do dia, do dia escolhido no seletor ou da lista do próximo horário livre. */
  origem: 'grade' | 'dia' | 'proximas';
}

/** A vaga de um dia carregado (a grade da tela ou o dia escolhido no seletor), com o uso do turno e as pessoas do dia. */
export function vagaDoDia(dia: Pick<VagasDoDia, 'agenda' | 'data' | 'turnos'>, v: Pick<VagaDto, 'inicio' | 'rotulo' | 'ficha' | 'turno'>, origem: 'grade' | 'dia', pacientesDoDia: string[] | null): VagaEscolhida {
  const uso = dia.turnos.find((t) => t.janela === v.turno) ?? null;
  return {
    agenda: { id: dia.agenda.id, codigo: dia.agenda.codigo, nome: dia.agenda.nome },
    data: dia.data,
    inicio: v.inicio,
    rotulo: v.rotulo,
    ficha: v.ficha,
    turno: v.turno,
    uso: uso ? { porTipo: uso.porTipo, porSolicitante: uso.porSolicitante, abertas: uso.abertas } : null,
    pacientesDoDia,
    origem,
  };
}

/** A vaga da lista do próximo horário livre. */
export function vagaDaLista(v: VagaLivre): VagaEscolhida {
  return { agenda: { id: v.agenda.id, codigo: v.agenda.codigo, nome: v.agenda.nome }, data: v.data, inicio: v.inicio, rotulo: v.rotulo, ficha: v.ficha, turno: null, uso: null, pacientesDoDia: null, origem: 'proximas' };
}

export function mesmaVaga(a: Pick<VagaEscolhida, 'agenda' | 'inicio'> | null, b: Pick<VagaEscolhida, 'agenda' | 'inicio'> | null): boolean {
  return !!a && !!b && a.agenda.id === b.agenda.id && new Date(a.inicio).getTime() === new Date(b.inicio).getTime();
}

/** "Quarta-feira, 09/12/2026, 07:20 · 12 · Clínica médica - Ana Exemplo" (na ficha, "07:00, ficha 5"). */
export function descricaoDaVaga(v: Pick<VagaEscolhida, 'agenda' | 'data' | 'inicio' | 'ficha'>, fuso: string): string {
  return `${quandoDoAgendamento(v, fuso)} · ${v.agenda.codigo} · ${v.agenda.nome}`;
}

/** A opção da vaga livre na lista do seletor: "Qua, 09/12 · 07:20 · Ana Exemplo (12 · Clínica médica - Ana Exemplo)". */
export function rotuloDaVagaLivre(v: VagaLivre, fuso: string): string {
  return `${fmtDiaCurto(v.data)} · ${horarioDoAgendamento(v, fuso)} · ${v.agenda.profissional.nome} (${v.agenda.codigo} · ${v.agenda.nome})`;
}

/**
 * O que impede marcar o tipo e a solicitante no turno, antes de ir à API (as regras do turno de conferirMarcacao: o
 * turno aceita o tipo? a cota dele acabou? a solicitante sem reserva cabe nas vagas abertas?), com o campo da tela.
 */
export function recusaDoTurno(uso: UsoParaMarcar | null, tipo: string, solicitanteId: string): { campo: 'tipo' | 'inicio' | 'solicitanteId'; mensagem: string } | null {
  if (!uso || !tipo) return null;
  const doTipo = uso.porTipo.find((p) => p.tipo === tipo);
  if (!doTipo) return { campo: 'tipo', mensagem: RECUSAS_MARCACAO.TIPO_NAO_ACEITO };
  if (doTipo.restantes !== null && doTipo.restantes <= 0) return { campo: 'inicio', mensagem: RECUSAS_MARCACAO.COTA_ESGOTADA };
  // Sem a solicitante (a regulação que não a mandou), a reserva fica para a API conferir.
  if (!solicitanteId) return null;
  const reserva = uso.porSolicitante.find((r) => r.unidade.id === solicitanteId);
  const temReserva = !!reserva && reserva.usadas < reserva.reservadas;
  if (!temReserva && uso.abertas.usadas >= uso.abertas.vagas) return { campo: 'solicitanteId', mensagem: RECUSAS_MARCACAO.COTA_SOLICITANTE_ESGOTADA };
  return null;
}

/** Uma opção do dia escolhido no seletor de horário. */
export interface OpcaoDoDia {
  vaga: Omit<VagaDto, 'agendamentos'>;
  rotulo: string;
  /** Por que o tipo ou a solicitante não cabem no turno (a opção fica desabilitada, com o motivo). */
  aviso: string | null;
}

/**
 * As opções de horário de um dia (o seletor): na hora marcada, cada horário livre ("07:20 · 1 de 2 livres"); na ordem
 * de chegada, a próxima ficha de cada turno ("Ficha 12 · turno 07:00–11:00, 29 livres"). O turno que não aceita o tipo,
 * sem cota ou sem vaga aberta para a solicitante, vem com o aviso.
 */
export function opcoesDoDia(dia: { vagas: readonly Omit<VagaDto, 'agendamentos'>[]; turnos: readonly UsoDoTurnoDto[] }, ctx: { tipo: string; solicitanteId: string }): OpcaoDoDia[] {
  const out: OpcaoDoDia[] = [];
  const turnosDeFicha = new Set<string>();
  const livres = dia.vagas.filter((v) => v.situacao === 'LIVRE' && v.livres > 0 && v.fechamento === null).sort(porInicio);
  for (const v of livres) {
    const uso = dia.turnos.find((t) => t.janela === v.turno) ?? null;
    const aviso = recusaDoTurno(uso, ctx.tipo, ctx.solicitanteId)?.mensagem ?? null;
    if (v.ficha !== null) {
      if (turnosDeFicha.has(v.turno)) continue;
      turnosDeFicha.add(v.turno);
      const n = livres.filter((x) => x.turno === v.turno && x.ficha !== null).length;
      out.push({ vaga: v, rotulo: `${v.rotulo} · turno ${v.turno}, ${n} ${n === 1 ? 'ficha livre' : 'fichas livres'}`, aviso });
    } else out.push({ vaga: v, rotulo: v.capacidade === 1 ? v.rotulo : `${v.rotulo} · ${v.livres} de ${v.capacidade} livres`, aviso });
  }
  return out;
}

/** A consulta do próximo horário livre (GET /agenda/vagas-livres), ou null sem o tipo ou sem a agenda e a especialidade. */
export function consultaDasVagasLivres(p: {
  agendaId?: string | null;
  cbo?: string | null;
  profissionalId?: string | null;
  tipo: string;
  solicitanteId?: string | null;
  pacienteId?: string | null;
  aPartirDe?: string | null;
  limite?: number;
}): string | null {
  if (!p.tipo || (!p.agendaId && !p.cbo)) return null;
  const q = new URLSearchParams();
  if (p.agendaId) q.set('agendaId', p.agendaId);
  else if (p.cbo) q.set('cbo', p.cbo);
  if (p.profissionalId && !p.agendaId) q.set('profissionalId', p.profissionalId);
  q.set('tipo', p.tipo);
  if (p.solicitanteId) q.set('solicitanteId', p.solicitanteId);
  if (p.pacienteId) q.set('pacienteId', p.pacienteId);
  if (p.aPartirDe) q.set('aPartirDe', p.aPartirDe);
  if (p.limite) q.set('limite', String(p.limite));
  return `/agenda/vagas-livres?${q.toString()}`;
}

// ─── Erros da API nos campos ──────────────────────────────────────────────────

/** O campo da tela de cada recusa da marcação (o resto vai para o alto do formulário). */
export const ERROS_DA_MARCACAO: Readonly<Record<string, string>> = {
  PACIENTE_FALECIDO: 'pacienteId',
  PACIENTE_UNIFICADO: 'pacienteId',
  PACIENTE_JA_MARCADO_NO_DIA: 'inicio',
  VAGA_OCUPADA: 'inicio',
  COTA_ESGOTADA: 'inicio',
  FORA_DA_GRADE: 'inicio',
  VAGA_FECHADA: 'inicio',
  VAGA_PASSADA: 'inicio',
  DIA_PASSADO: 'inicio',
  FORA_DO_HORIZONTE: 'inicio',
  AGENDA_ENCERRADA: 'inicio',
  AGENDA_SEM_VAGAS: 'inicio',
  TIPO_NAO_ACEITO: 'tipo',
  TIPO_VAGA_INATIVO: 'tipo',
  COTA_SOLICITANTE_ESGOTADA: 'solicitanteId',
};

/** As recusas que dependem do que os outros fizeram (repetir com outra vaga resolve): a tela avisa e recarrega as vagas. */
export const RECUSAS_DE_CONFLITO: readonly string[] = ['VAGA_OCUPADA', 'COTA_ESGOTADA', 'COTA_SOLICITANTE_ESGOTADA', 'PACIENTE_JA_MARCADO_NO_DIA', 'LIMITE_DE_ENCAIXES', 'OPERACAO_SIMULTANEA'];

export function recusaDeConflito(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && RECUSAS_DE_CONFLITO.includes(code);
}

/** O cadastro que ficou, na recusa PACIENTE_UNIFICADO (details.mergedIntoId), ou null. */
export function cadastroQueFicou(err: unknown): string | null {
  const e = err as { code?: unknown; details?: unknown } | null;
  if (e?.code !== 'PACIENTE_UNIFICADO' || !e.details || typeof e.details !== 'object') return null;
  const id = (e.details as { mergedIntoId?: unknown }).mergedIntoId;
  return typeof id === 'string' && id ? id : null;
}

// ─── Marcar ───────────────────────────────────────────────────────────────────

export interface MarcarForm {
  pacienteId: string;
  tipo: string;
  solicitanteId: string;
  canal: CanalDaEquipe;
  observacao: string;
  listaEsperaId: string | null;
}

export function marcacaoVazia(solicitanteId: string, extra: Partial<MarcarForm> = {}): MarcarForm {
  return { pacienteId: '', tipo: '', solicitanteId, canal: 'RECEPCAO', observacao: '', listaEsperaId: null, ...extra };
}

/** A observação do agendamento (a da API): pode ter várias linhas. */
export const MAX_OBSERVACAO = 2000;

/**
 * Confere a marcação na tela, em tempo real: a pessoa (a falecida não marca), o tipo, o horário, e, com o dia
 * carregado, a pessoa já marcada no dia e as regras do turno (o tipo aceito, a cota, a reserva da solicitante).
 */
export function validarMarcacao(f: MarcarForm, ctx: { vaga: VagaEscolhida | null; falecida?: boolean }): Record<string, string> {
  const erros: Record<string, string> = {};
  if (!f.pacienteId) erros.pacienteId = 'Escolha a pessoa';
  else if (ctx.falecida) erros.pacienteId = 'Pessoa com óbito registrado: não recebe agendamento';
  if (!f.tipo) erros.tipo = 'Escolha o tipo de vaga';
  if (!ctx.vaga) erros.inicio = 'Escolha o horário: o próximo livre ou um dia';
  else {
    if (f.pacienteId && ctx.vaga.pacientesDoDia?.includes(f.pacienteId)) erros.inicio = RECUSAS_MARCACAO.PACIENTE_JA_MARCADO_NO_DIA;
    const recusa = recusaDoTurno(ctx.vaga.uso, f.tipo, f.solicitanteId);
    if (recusa) erros[recusa.campo] ??= recusa.mensagem;
  }
  if (!OPCOES_CANAL.includes(f.canal)) erros.canal = 'Escolha o canal';
  if (f.observacao.trim().length > MAX_OBSERVACAO) erros.observacao = `Observação com até ${MAX_OBSERVACAO} letras`;
  return erros;
}

/** O corpo do POST /agenda/agendamentos (a API escolhe a posição; na ficha, a menor livre do turno). */
export function corpoDaMarcacao(f: MarcarForm, vaga: Pick<VagaEscolhida, 'agenda' | 'inicio'>): MarcarAgendamento {
  return {
    agendaId: vaga.agenda.id,
    pacienteId: f.pacienteId,
    inicio: vaga.inicio,
    tipo: f.tipo,
    solicitanteId: f.solicitanteId || null,
    canal: f.canal,
    observacao: f.observacao.trim() || null,
    listaEsperaId: f.listaEsperaId,
  };
}

// ─── Motivo ───────────────────────────────────────────────────────────────────

/**
 * O texto numa linha só: o motivo das ações da equipe (o da lista de espera também) não aceita a quebra de linha nem
 * outro caractere de controle (400 VALIDACAO), e o campo é de várias linhas. As quebras, as tabulações e os espaços
 * repetidos viram um espaço.
 */
export function numaLinha(texto: string): string {
  return texto.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
}

// ─── Remarcar ─────────────────────────────────────────────────────────────────

export interface RemarcarForm {
  tipo: string;
  solicitanteId: string;
  motivo: string;
  canal: CanalDaEquipe;
  observacao: string;
}

/**
 * O formulário da remarcação: o tipo, a solicitante e a observação do agendamento (o novo os herda), o canal da
 * recepção.
 */
export function remarcacaoVazia(a: Pick<ItemAgendamento, 'tipo' | 'solicitante' | 'observacao'>): RemarcarForm {
  return { tipo: a.tipo.codigo, solicitanteId: a.solicitante.id, motivo: '', canal: 'RECEPCAO', observacao: a.observacao ?? '' };
}

/**
 * Confere a remarcação: o horário novo (diferente do atual), o motivo e o canal (obrigatórios). A pessoa já marcada no
 * dia e as regras do turno só contam noutro dia ou noutra agenda: no mesmo dia, o agendamento que sai ainda está nas
 * contas da tela (a API o ignora).
 */
export function validarRemarcacao(f: RemarcarForm, ctx: { vaga: VagaEscolhida | null; original: Pick<ItemAgendamento, 'agenda' | 'data' | 'inicio' | 'paciente'> }): Record<string, string> {
  const erros: Record<string, string> = {};
  const v = ctx.vaga;
  if (!v) erros.inicio = 'Escolha o novo horário';
  else if (v.agenda.id === ctx.original.agenda.id && new Date(v.inicio).getTime() === new Date(ctx.original.inicio).getTime()) erros.inicio = 'Escolha um horário diferente do atual';
  else if (v.agenda.id !== ctx.original.agenda.id || v.data !== ctx.original.data) {
    if (v.pacientesDoDia?.includes(ctx.original.paciente.id)) erros.inicio = RECUSAS_MARCACAO.PACIENTE_JA_MARCADO_NO_DIA;
    const recusa = recusaDoTurno(v.uso, f.tipo, f.solicitanteId);
    if (recusa) erros[recusa.campo] ??= recusa.mensagem;
  }
  if (!f.tipo) erros.tipo = 'Escolha o tipo de vaga';
  const motivo = validarMotivo(f.motivo);
  if (motivo) erros.motivo = motivo;
  if (!OPCOES_CANAL.includes(f.canal)) erros.canal = 'Escolha o canal';
  if (f.observacao.trim().length > MAX_OBSERVACAO) erros.observacao = `Observação com até ${MAX_OBSERVACAO} letras`;
  return erros;
}

/**
 * O corpo do POST /agenda/agendamentos/:id/remarcar: o tipo, a solicitante e a observação só quando mudam (senão, o
 * novo herda os do anterior; a observação apagada vai null e o novo fica sem).
 */
export function corpoDaRemarcacao(f: RemarcarForm, vaga: Pick<VagaEscolhida, 'agenda' | 'inicio'>, original: Pick<ItemAgendamento, 'tipo' | 'solicitante' | 'observacao'>): RemarcarAgendamento {
  const observacao = f.observacao.trim();
  return {
    agendaId: vaga.agenda.id,
    inicio: vaga.inicio,
    ...(f.tipo !== original.tipo.codigo ? { tipo: f.tipo } : {}),
    ...(f.solicitanteId !== original.solicitante.id ? { solicitanteId: f.solicitanteId } : {}),
    motivo: numaLinha(f.motivo),
    canal: f.canal,
    ...(observacao !== (original.observacao ?? '').trim() ? { observacao: observacao || null } : {}),
  };
}

// ─── Confirmar, cancelar e desfazer a falta ───────────────────────────────────

export function validarCancelamento(f: { motivo: string; canal: string }): Record<string, string> {
  const erros: Record<string, string> = {};
  const motivo = validarMotivo(f.motivo);
  if (motivo) erros.motivo = motivo;
  if (!OPCOES_CANAL.includes(f.canal as CanalDaEquipe)) erros.canal = 'Escolha o canal';
  return erros;
}

export function corpoDoCancelamento(f: { motivo: string; canal: CanalDaEquipe }): CancelarAgendamento {
  return { motivo: numaLinha(f.motivo), canal: f.canal };
}

export function validarDesfazerFalta(motivo: string): Record<string, string> {
  const m = validarMotivo(motivo);
  return m ? { motivo: m } : {};
}

export function corpoDoDesfazerFalta(motivo: string): DesfazerFalta {
  return { motivo: numaLinha(motivo) };
}

// ─── Menu de ações ────────────────────────────────────────────────────────────

export type AcaoDoAgendamento = 'confirmar' | 'chegada' | 'falta' | 'desfazerFalta' | 'remarcar' | 'cancelar' | 'comprovante' | 'comprovantePdf' | 'historico';

export const ROTULOS_DAS_ACOES: Record<AcaoDoAgendamento, string> = {
  confirmar: 'Confirmar presença',
  chegada: 'Registrar chegada',
  falta: 'Lançar falta',
  desfazerFalta: 'Desfazer falta',
  remarcar: 'Remarcar',
  cancelar: 'Cancelar',
  comprovante: 'Imprimir comprovante',
  comprovantePdf: 'Baixar comprovante (PDF)',
  historico: 'Histórico',
};

/**
 * As ações do menu do agendamento: as que a API devolve em `acoes` (com a permissão da sessão aplicada: sem
 * agenda.marcar, nenhuma), o comprovante do agendado ou confirmado (imprimir ou baixar o PDF) e o histórico (agenda.ler).
 */
export function acoesDoMenu(a: Pick<ItemAgendamento, 'acoes' | 'situacao'>): AcaoDoAgendamento[] {
  const out: AcaoDoAgendamento[] = [];
  for (const k of ['confirmar', 'chegada', 'falta', 'desfazerFalta', 'remarcar', 'cancelar'] as const) if (a.acoes[k]) out.push(k);
  if (SITUACOES_ATIVAS.includes(a.situacao)) out.push('comprovante', 'comprovantePdf');
  out.push('historico');
  return out;
}

/** O nome do agendamento para o leitor de tela: "Pessoa Inventada, 07:20". */
export function nomeDoAgendamento(a: Pick<ItemAgendamento, 'paciente' | 'rotulo'>): string {
  return `${a.paciente.nome}, ${a.rotulo}`;
}

// ─── Lista dos agendamentos ───────────────────────────────────────────────────

export interface FiltroDosAgendamentos {
  de: string;
  ate: string;
  agendaId: string;
  profissionalId: string;
  cbo: string;
  solicitanteId: string;
  canal: CanalAgendamento | '';
  encaixe: '' | 'sim' | 'nao';
  texto: string;
}

export function filtroDaLista(data: string, extra: Partial<FiltroDosAgendamentos> = {}): FiltroDosAgendamentos {
  return { de: data, ate: data, agendaId: '', profissionalId: '', cbo: '', solicitanteId: '', canal: '', encaixe: '', texto: '', ...extra };
}

/** O período da lista vai até 92 dias (o da API). */
export const MAX_DIAS_DA_LISTA = 92;
export const POR_PAGINA = 50;

export function validarPeriodoDaLista(de: string, ate: string, maxDias = MAX_DIAS_DA_LISTA): Record<string, string> {
  const erros: Record<string, string> = {};
  if (!dataValida(de)) erros.de = 'Data inicial inválida';
  if (!dataValida(ate)) erros.ate = 'Data final inválida';
  if (erros.de || erros.ate) return erros;
  if (ate < de) erros.ate = 'A data final é antes da inicial';
  else if (diasEntre(de, ate) + 1 > maxDias) erros.ate = `O período vai até ${maxDias} dias`;
  return erros;
}

/** Quantos filtros da lista estão ligados além do período (o botão do painel no celular mostra o número). */
export function filtrosDaListaLigados(f: FiltroDosAgendamentos): number {
  return [f.agendaId, f.profissionalId, f.cbo, f.solicitanteId, f.canal, f.encaixe, f.texto.trim()].filter(Boolean).length;
}

/**
 * A consulta GET /agenda/agendamentos: um dia (`data`) ou o período (`de` e `ate`), os filtros, a situação da aba (lista
 * separada por vírgula) e a página; null com o período inválido (a tela mostra o erro no campo).
 */
export function consultaDosAgendamentos(f: FiltroDosAgendamentos, opcoes: { situacao?: readonly SituacaoAgendamento[]; pagina?: number; porPagina?: number } = {}): string | null {
  if (Object.keys(validarPeriodoDaLista(f.de, f.ate)).length) return null;
  const q = new URLSearchParams();
  if (f.de === f.ate) q.set('data', f.de);
  else {
    q.set('de', f.de);
    q.set('ate', f.ate);
  }
  if (f.agendaId) q.set('agendaId', f.agendaId);
  if (f.profissionalId) q.set('profissionalId', f.profissionalId);
  if (f.cbo) q.set('cbo', f.cbo);
  if (f.solicitanteId) q.set('solicitanteId', f.solicitanteId);
  if (f.canal) q.set('canal', f.canal);
  if (f.encaixe) q.set('encaixe', f.encaixe === 'sim' ? 'true' : 'false');
  const texto = numaLinha(f.texto);
  if (texto) q.set('texto', texto);
  if (opcoes.situacao?.length) q.set('situacao', opcoes.situacao.join(','));
  if (opcoes.pagina && opcoes.pagina > 1) q.set('pagina', String(opcoes.pagina));
  if (opcoes.porPagina && opcoes.porPagina !== POR_PAGINA) q.set('porPagina', String(opcoes.porPagina));
  return `/agenda/agendamentos?${q.toString()}`;
}

/** O total de todas as abas (a contagem por situação não depende da aba escolhida). */
export function totalDasSituacoes(porSituacao: Partial<Record<SituacaoAgendamento, number>> | null | undefined): number {
  return ORDEM_DAS_SITUACOES.reduce((s, k) => s + (porSituacao?.[k] ?? 0), 0);
}

export function totalDePaginas(total: number, porPagina: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, porPagina)));
}

/** A frase do resultado da lista, anunciada ao leitor de tela. */
export function anuncioDosAgendamentos(total: number, pagina: number, paginas: number): string {
  if (total === 0) return 'Nenhum agendamento com estes filtros.';
  const base = `${total} ${total === 1 ? 'agendamento' : 'agendamentos'}`;
  return paginas > 1 ? `${base}, página ${pagina} de ${paginas}.` : `${base}.`;
}

// ─── Recepção ─────────────────────────────────────────────────────────────────

/** As situações da aba "Agendados hoje" (sem os cancelados e os remarcados). */
export const SITUACOES_DA_RECEPCAO: readonly SituacaoAgendamento[] = ['AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU'];

/**
 * GET /agenda/agendamentos de hoje para a recepção (os 200 primeiros pelo horário). Com o texto, a busca da API (nome,
 * CPF, CNS, código do sistema anterior ou número do agendamento), que procura em todos os do dia.
 */
export function consultaDaRecepcao(hoje: string, texto?: string): string {
  const busca = texto?.trim().replace(/\s+/g, ' ');
  return `/agenda/agendamentos?data=${hoje}&situacao=${SITUACOES_DA_RECEPCAO.join(',')}&porPagina=200${busca ? `&texto=${encodeURIComponent(busca)}` : ''}`;
}

/** Os agendados que passam na busca da recepção (nome sem acento, CNS, código do agendamento ou da agenda). */
export function buscarAgendados<A extends Pick<ItemAgendamento, 'paciente' | 'codigo' | 'agenda' | 'profissional'>>(itens: readonly A[], texto: string): A[] {
  const termos = semAcento(texto).split(/\s+/).filter(Boolean);
  if (!termos.length) return [...itens];
  return itens.filter((a) => {
    const alvo = semAcento([a.paciente.nome, a.paciente.cns ?? '', String(a.codigo), a.agenda.nome, a.profissional.nome, a.paciente.codigoLegado ?? ''].join(' '));
    return termos.every((t) => alvo.includes(t));
  });
}

/**
 * Os números da recepção pela contagem da API (`porSituacao`, o dia todo, não só a página): os que ainda vão chegar, os
 * que chegaram e os que faltaram.
 */
export function resumoDaRecepcao(porSituacao: Readonly<Record<SituacaoAgendamento, number>>): { total: number; aguardando: number; chegaram: number; faltaram: number } {
  const n = (s: SituacaoAgendamento) => porSituacao[s] ?? 0;
  const aguardando = SITUACOES_ATIVAS.reduce((soma, s) => soma + n(s), 0);
  return { total: SITUACOES_DA_RECEPCAO.reduce((soma, s) => soma + n(s), 0), aguardando, chegaram: n('ATENDIDO'), faltaram: n('FALTOU') };
}

/** Um agendamento de hoje da pessoa, na escolha do acolhimento (409 AGENDADOS_HOJE do POST /reception/check-in). */
export interface AgendadoDoAcolhimento {
  id: string;
  horario: string;
  agenda: string;
}

/** Os agendamentos de hoje que a API devolveu na recusa AGENDADOS_HOJE (os mal formados ficam de fora). */
export function agendadosDoAcolhimento(details: unknown): AgendadoDoAcolhimento[] {
  const lista = (details as { agendamentos?: unknown } | null)?.agendamentos;
  if (!Array.isArray(lista)) return [];
  return lista.filter((a): a is AgendadoDoAcolhimento => !!a && typeof a.id === 'string' && typeof a.horario === 'string' && typeof a.agenda === 'string').map((a) => ({ id: a.id, horario: a.horario, agenda: a.agenda }));
}

/** O aviso depois do acolhimento: a chegada registrada no agendamento de hoje, ou a fila da classificação de risco. */
export function textoDoAcolhimento(nome: string, atendimento: { appointmentId: string | null; kind: string }): string {
  if (atendimento.appointmentId) return `${nome} acolhido(a): chegada registrada no agendamento de hoje.`;
  return `${nome} acolhido(a)${atendimento.kind === 'URGENCIA' ? ': aguardando classificação de risco' : ''}.`;
}

// ─── Baixa de faltas ──────────────────────────────────────────────────────────

/** Os agendados do dia em que a falta já pode ser lançada (o horário passou; na ficha, o fim do turno) e que não chegaram. */
export function faltasParaLancar<A extends Pick<ItemAgendamento, 'acoes' | 'situacao'>>(itens: readonly A[]): A[] {
  return itens.filter((a) => SITUACOES_ATIVAS.includes(a.situacao) && a.acoes.falta);
}

/** GET dos agendados e confirmados do dia (a conta da confirmação da baixa), por página. */
export function consultaDaBaixa(data: string, agendaId: string | null, pagina = 1): string {
  const q = new URLSearchParams({ data, situacao: SITUACOES_ATIVAS.join(','), porPagina: '200' });
  if (agendaId) q.set('agendaId', agendaId);
  if (pagina > 1) q.set('pagina', String(pagina));
  return `/agenda/agendamentos?${q.toString()}`;
}

export function validarBaixa(data: string, hoje: string): Record<string, string> {
  if (!dataValida(data)) return { data: 'Data inválida' };
  if (data > hoje) return { data: 'A baixa é de hoje ou de um dia que passou' };
  return {};
}

/** A pergunta da confirmação: "Lançar a falta de 5 agendados de Quarta-feira, 09/12/2026 (todas as agendas)?". */
export function perguntaDaBaixa(n: number, data: string, agenda: string | null): string {
  const onde = agenda ? `na agenda ${agenda}` : 'em todas as agendas da unidade';
  if (n === 0) return `Nenhum agendado de ${fmtDiaLongo(data)} ${onde} com a falta para lançar: os horários ainda não passaram, ou todos chegaram ou já têm a falta.`;
  return `Lançar a falta de ${n} ${n === 1 ? 'agendado' : 'agendados'} de ${fmtDiaLongo(data)} ${onde} que não ${n === 1 ? 'chegou' : 'chegaram'}?`;
}

export function resultadoDaBaixa(r: Pick<ResultadoBaixaDeFaltas, 'lancadas'>, esperadas: number): string {
  const base = `${r.lancadas} ${r.lancadas === 1 ? 'falta lançada' : 'faltas lançadas'}`;
  const diferenca = esperadas - r.lancadas;
  return diferenca > 0 ? `${base} (${diferenca} ${diferenca === 1 ? 'chegou ou mudou' : 'chegaram ou mudaram'} enquanto isso).` : `${base}.`;
}

// ─── Histórico ────────────────────────────────────────────────────────────────

/** O papel de quem fez, pelo nome ("Recepção"), ou o código como veio. */
export function nomeDoPapel(papel: string | null): string | null {
  if (!papel) return null;
  return (ROLE_LABELS as Record<string, string>)[papel as Role] ?? papel;
}

/** Quem fez o evento: o usuário; sem usuário, a pessoa (WhatsApp, aplicativo), a importação ou o sistema. */
export function quemFez(e: Pick<EventoDoAgendamento, 'usuario' | 'canal'>): string {
  if (e.usuario) return e.usuario.nome;
  if (e.canal === 'WHATSAPP') return 'A pessoa, pelo WhatsApp';
  if (e.canal === 'APLICATIVO') return 'A pessoa, pelo aplicativo';
  if (e.canal === 'IMPORTACAO') return 'Importação do sistema anterior';
  if (e.canal === 'REGULACAO') return 'Regulação';
  return 'Sistema';
}

function instanteNoFuso(iso: string, fuso: string): string {
  // Sem o fuso no texto (a 0036 gravava assim antes da correção, num banco de desenvolvimento), o instante é UTC.
  const d = new Date(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d).replace(',', '');
}

/** O id de um agendamento (o `para` da remarcação): não vai para a tela. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Um ponto do "de e para" do evento: o instante, a data e o horário da vaga, ou a agenda (o que vier em `dados`). */
function textoDoPonto(x: unknown, fuso: string): string | null {
  if (typeof x === 'string') {
    if (ID.test(x)) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(x)) return fmtData(x);
    if (/^\d{4}-\d{2}-\d{2}T/.test(x)) return instanteNoFuso(x, fuso);
    return x || null;
  }
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const partes: string[] = [];
  const ficha = typeof o.ficha === 'number' ? o.ficha : null;
  if (typeof o.inicio === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(o.inicio)) {
    const quando = instanteNoFuso(o.inicio, fuso);
    partes.push(ficha !== null ? `${quando.slice(0, 10)} ${horarioParaPaciente({ inicio: new Date(o.inicio), ficha }, fuso)}` : quando);
  } else if (typeof o.data === 'string') partes.push([fmtData(o.data), typeof o.rotulo === 'string' ? o.rotulo : ''].filter(Boolean).join(' '));
  const agenda = o.agenda as { nome?: unknown; codigo?: unknown } | undefined;
  if (agenda && typeof agenda.nome === 'string') partes.push(typeof agenda.codigo === 'number' ? `${agenda.codigo} · ${agenda.nome}` : agenda.nome);
  return partes.length ? partes.join(', ') : null;
}

/**
 * "De 09/12/2026 07:20 para 10/12/2026 08:00", quando o evento traz `de` e `para` em `dados`. Na remarcação e no
 * remanejamento, `de` é o instante de antes e `para` o id do novo: o novo horário vem em `novoInicio`.
 */
export function deParaDoEvento(dados: Record<string, unknown> | null | undefined, fuso: string): string | null {
  if (!dados) return null;
  const de = textoDoPonto(dados.de, fuso);
  const para = textoDoPonto(dados.para, fuso) ?? textoDoPonto(dados.novoInicio, fuso);
  if (de && para) return `De ${de} para ${para}`;
  if (para) return `Para ${para}`;
  if (de) return `De ${de}`;
  return null;
}

/** As linhas do evento no histórico: quem (papel e unidade), o canal, o motivo, o de e para e as marcas do evento. */
export function detalhesDoEvento(e: EventoDoAgendamento, fuso: string): string[] {
  const quem = [quemFez(e), nomeDoPapel(e.papel), e.unidade?.nome].filter(Boolean).join(' · ');
  const out = [quem, `Canal: ${CANAIS_AGENDAMENTO[e.canal] ?? e.canal}`];
  if (e.motivo) out.push(`Motivo: ${e.motivo}`);
  const dePara = deParaDoEvento(e.dados, fuso);
  if (dePara) out.push(dePara);
  if (e.dados?.remarcacaoDe) out.push('Remarcação de outro agendamento (o anterior mostra o motivo e o horário de antes)');
  if (e.dados?.baixa) out.push('Na baixa de faltas do dia');
  if (e.dados?.lote) out.push('No lote da Manutenção da agenda');
  if (e.dados?.migrado) out.push('Veio da agenda anterior (conversão)');
  return out;
}

// ─── Comprovante ──────────────────────────────────────────────────────────────

/** O número da ficha do rótulo da vaga ("Ficha 5" → 5), ou null. */
export function fichaDoRotulo(rotulo: string): number | null {
  const m = /^ficha\s+(\d+)$/i.exec(rotulo.trim());
  return m ? Number(m[1]) : null;
}

/** O horário do comprovante como a pessoa lê: "07:20"; na ficha, "07:00, ficha 5" (o começo do turno e a ficha). */
export function horarioDoComprovante(c: Pick<ComprovanteAgendamento, 'inicio' | 'rotulo' | 'modo'>, fuso: string): string {
  return horarioParaPaciente({ inicio: new Date(c.inicio), ficha: c.modo === 'ORDEM_CHEGADA' ? fichaDoRotulo(c.rotulo) : null }, fuso);
}

/** O horário do comprovante: "07:20"; na ficha, "A partir de 07:00 (ficha 5)" (chegar a partir do começo do turno). */
export function instrucaoDoHorario(c: Pick<ComprovanteAgendamento, 'inicio' | 'rotulo' | 'modo'>, fuso: string): string {
  const ficha = c.modo === 'ORDEM_CHEGADA' ? fichaDoRotulo(c.rotulo) : null;
  if (ficha === null) return horarioDoComprovante(c, fuso);
  const inicioDoTurno = horarioParaPaciente({ inicio: new Date(c.inicio), ficha }, fuso).split(',')[0];
  return `A partir de ${inicioDoTurno} (ficha ${ficha})`;
}

// ─── A pessoa ─────────────────────────────────────────────────────────────────

/** A pessoa da lista (PacienteRef) como a busca de pessoa a devolve (para abrir a marcação com ela). */
export function pessoaDaRef(p: PacienteRef): PatientSummary {
  return {
    id: p.id,
    name: p.nome,
    civilName: p.nome,
    cns: p.cns,
    cpf: null,
    birthDate: p.nascimento,
    age: p.idade,
    sex: p.sexo === 'F' ? 'F' : 'M',
    motherName: null,
    deceasedAt: p.falecidoEm,
    legacyCode: p.codigoLegado,
  };
}

/** A pessoa do cadastro (GET /patients/:id, com o óbito em `deceased`) como a busca a devolve. */
export function pessoaDoCadastro<P extends PatientSummary & { deceased?: { date: string } | null }>(p: P): PatientSummary {
  return { ...p, deceasedAt: p.deceasedAt ?? p.deceased?.date ?? null };
}

export interface AvisoDaPessoa {
  tom: 'error' | 'warn' | 'info';
  texto: string;
}

/**
 * Os avisos da pessoa na marcação: a falecida (não marca), o cadastro inativo (só o aviso: a decisão da entrega 1), as
 * faltas dos últimos 12 meses e os próximos agendamentos na unidade.
 */
export function avisosDaPessoa(p: Pick<PatientSummary, 'deceasedAt' | 'status'>, r: AgendamentosDoPaciente | null, fuso: string): AvisoDaPessoa[] {
  const out: AvisoDaPessoa[] = [];
  if (p.deceasedAt) out.push({ tom: 'error', texto: `Pessoa com óbito registrado em ${fmtData(p.deceasedAt.slice(0, 10))}: não recebe agendamento.` });
  if (p.status === 'INATIVO') out.push({ tom: 'warn', texto: 'Cadastro inativo: confira os dados da pessoa antes de marcar (a marcação não é impedida).' });
  if (r && r.faltasUltimos12Meses > 0) out.push({ tom: 'warn', texto: `${r.faltasUltimos12Meses} ${r.faltasUltimos12Meses === 1 ? 'falta' : 'faltas'} nos últimos 12 meses nesta unidade.` });
  if (r && r.proximos.length) {
    const lista = r.proximos
      .slice(0, 3)
      .map((a) => `${fmtDiaCurto(a.data)} ${horarioDoAgendamento(a, fuso)} (${a.agenda.nome})`)
      .join('; ');
    out.push({ tom: 'info', texto: `Já tem ${r.proximos.length} ${r.proximos.length === 1 ? 'agendamento' : 'agendamentos'} nesta unidade: ${lista}${r.proximos.length > 3 ? '…' : ''}.` });
  }
  return out;
}

/** O resumo do cartão da ficha da pessoa: "2 próximos · 1 falta nos últimos 12 meses". */
export function resumoDoPaciente(r: Pick<AgendamentosDoPaciente, 'proximos' | 'faltasUltimos12Meses'>): string {
  const proximos = r.proximos.length ? `${r.proximos.length} ${r.proximos.length === 1 ? 'próximo' : 'próximos'}` : 'Nenhum próximo';
  const faltas = r.faltasUltimos12Meses ? `${r.faltasUltimos12Meses} ${r.faltasUltimos12Meses === 1 ? 'falta' : 'faltas'} nos últimos 12 meses` : 'nenhuma falta nos últimos 12 meses';
  return `${proximos} · ${faltas}`;
}

// ─── Lista de espera ──────────────────────────────────────────────────────────

export const SITUACOES_ESPERA = { AGUARDANDO: 'Aguardando', OFERTADO: 'Vaga oferecida', AGENDADO: 'Agendado', DESISTIU: 'Desistiu' } as const;
export type SituacaoEspera = keyof typeof SITUACOES_ESPERA;
export const TOM_DA_ESPERA: Record<SituacaoEspera, TomDoSelo> = { AGUARDANDO: 'slate', OFERTADO: 'green', AGENDADO: 'blue', DESISTIU: 'amber' };

export interface EsperaForm {
  pacienteId: string;
  cbo: string;
  prioridade: string;
  motivo: string;
}

export function validarEspera(f: EsperaForm): Record<string, string> {
  const erros: Record<string, string> = {};
  if (!f.pacienteId) erros.pacienteId = 'Escolha a pessoa';
  if (!/^\d{6}$/.test(f.cbo)) erros.cbo = 'Escolha a especialidade';
  const p = f.prioridade.trim();
  if (p && (!/^\d{1,2}$/.test(p) || Number(p) > 10)) erros.prioridade = 'Prioridade de 0 a 10';
  if (f.motivo.length > 500) erros.motivo = 'Motivo com até 500 letras';
  return erros;
}

export function corpoDaEspera(f: EsperaForm): NovoItemListaEspera {
  return { pacienteId: f.pacienteId, cbo: f.cbo, prioridade: f.prioridade.trim() ? Number(f.prioridade) : 0, motivo: numaLinha(f.motivo) || null };
}

/** O filtro da lista de espera: os ativos (com a vaga oferecida e aguardando) ou uma situação. */
export type FiltroDaEspera = 'ATIVOS' | SituacaoEspera;

export const FILTROS_DA_ESPERA: readonly (readonly [FiltroDaEspera, string])[] = [
  ['ATIVOS', 'Aguardando e com vaga oferecida'],
  ['AGUARDANDO', SITUACOES_ESPERA.AGUARDANDO],
  ['OFERTADO', SITUACOES_ESPERA.OFERTADO],
  ['AGENDADO', SITUACOES_ESPERA.AGENDADO],
  ['DESISTIU', SITUACOES_ESPERA.DESISTIU],
];

/**
 * As consultas do filtro (GET /agenda/lista-espera?situacao=): a API lê uma situação por pedido (sem ela, só os que
 * aguardam), e os ativos são dois pedidos, os com a vaga oferecida primeiro (a vaga liberada espera a ligação).
 */
export function consultasDaEspera(filtro: FiltroDaEspera): string[] {
  const situacoes: SituacaoEspera[] = filtro === 'ATIVOS' ? ['OFERTADO', 'AGUARDANDO'] : [filtro];
  return situacoes.map((s) => `/agenda/lista-espera?situacao=${s}`);
}

/**
 * Junta as respostas das consultas na ordem delas (cada uma já vem na ordem da oferta: a maior prioridade, depois o mais
 * antigo). Um item repetido (que mudou de situação entre os dois pedidos) fica uma vez só, na primeira.
 */
export function juntarListasDeEspera(listas: readonly (readonly ItemListaEspera[])[]): ItemListaEspera[] {
  const vistos = new Set<string>();
  return listas.flat().filter((i) => !vistos.has(i.id) && !!vistos.add(i.id));
}

/**
 * A vaga oferecida, para a linha "Vaga oferecida: …" do item: "Quarta-feira, 09/12/2026, 07:20 · 12 · Clínica médica -
 * Ana Exemplo". Na ordem de chegada, só o turno ("…, turno das 07:00 (ordem de chegada) · …"): a marcação dá a menor
 * ficha livre do turno, não a do agendamento cancelado. No encaixe, "…, 07:20 (encaixe) · …" (a cota de encaixes, que
 * não aparece como vaga da grade).
 */
export function descricaoDaVagaOfertada(v: VagaOfertada, fuso: string): string {
  const inicio = new Date(v.inicio);
  const hora = (d: Date) => horarioParaPaciente({ inicio: d, ficha: null }, fuso);
  // A ficha n fica n − 1 minutos depois do começo do turno (horarioParaPaciente).
  const quando = v.ficha != null ? `turno das ${hora(new Date(inicio.getTime() - (v.ficha - 1) * 60_000))} (ordem de chegada)` : `${hora(inicio)}${v.encaixe ? ' (encaixe)' : ''}`;
  return `${fmtDiaLongo(v.data)}, ${quando} · ${v.agenda.codigo} · ${v.agenda.nome}`;
}

/** As especialidades (CBO) das agendas ativas da unidade, para a lista de espera. */
export function especialidadesDasAgendas(agendas: readonly Pick<ResumoAgenda, 'cbo' | 'ocupacao' | 'situacao'>[]): { cbo: string; nome: string }[] {
  const m = new Map<string, string>();
  for (const a of agendas) if (a.situacao === 'ATIVA' && !m.has(a.cbo)) m.set(a.cbo, a.ocupacao ?? `CBO ${a.cbo}`);
  return [...m.entries()].map(([cbo, nome]) => ({ cbo, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

// ─── Absenteísmo ──────────────────────────────────────────────────────────────

/** A taxa de faltas do período: as faltas sobre o total (sem os cancelados e os remarcados), "12,5%". */
export function taxaDeFaltas(l: Pick<LinhaAbsenteismo, 'total' | 'faltas'>): string {
  if (!l.total) return '—';
  return `${((l.faltas / l.total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

export function totaisDoAbsenteismo(linhas: readonly LinhaAbsenteismo[]): Pick<LinhaAbsenteismo, 'total' | 'faltas' | 'atendidos' | 'semBaixa'> {
  return linhas.reduce((s, l) => ({ total: s.total + l.total, faltas: s.faltas + l.faltas, atendidos: s.atendidos + l.atendidos, semBaixa: s.semBaixa + l.semBaixa }), { total: 0, faltas: 0, atendidos: 0, semBaixa: 0 });
}

/** A linha do absenteísmo em frase (no celular): "8 agendados · 1 falta (12,5%) · 6 chegaram · 1 sem baixa". */
export function fraseDoAbsenteismo(l: Pick<LinhaAbsenteismo, 'total' | 'faltas' | 'atendidos' | 'semBaixa'>): string {
  return `${l.total} ${l.total === 1 ? 'agendado' : 'agendados'} · ${l.faltas} ${l.faltas === 1 ? 'falta' : 'faltas'} (${taxaDeFaltas(l)}) · ${l.atendidos} ${l.atendidos === 1 ? 'chegou' : 'chegaram'} · ${l.semBaixa} sem baixa`;
}

/** O aviso dos agendados de dias que passaram sem a falta lançada (a taxa parece menor do que é). */
export function avisoSemBaixa(n: number): string {
  return n === 1 ? '1 agendado de um dia que passou está sem a falta lançada: use a baixa de faltas do dia.' : `${n} agendados de dias que passaram estão sem a falta lançada: use a baixa de faltas do dia.`;
}

/** O período padrão do absenteísmo: os últimos 30 dias, até hoje. */
export function periodoPadraoDoAbsenteismo(hoje: string): { de: string; ate: string } {
  return { de: somarDias(hoje, -29), ate: hoje };
}

// ─── Semana ───────────────────────────────────────────────────────────────────

export interface CelulaDaSemana {
  data: string;
  oferecidas: number;
  ocupadas: number;
  livres: number;
  encaixes: number;
  /** O fechamento do dia inteiro ("Feriado: Natal"). */
  fechado: string | null;
  /** Os feriados e pontos facultativos do dia (os que não fecham também). */
  feriados: string[];
  /** Os agendados do dia que passam na situação e na solicitante (null sem esses filtros). */
  noFiltro: number | null;
}

/** As células de uma agenda na semana (as datas sem linha na resposta ficam vazias, sem vagas). */
export function celulasDaSemana(dias: DiasDaAgenda['dias'], datas: readonly string[], noFiltro: ReadonlyMap<string, number> | null, agendaId: string): CelulaDaSemana[] {
  return datas.map((data) => {
    const d = dias.find((x) => x.data === data);
    return {
      data,
      oferecidas: d?.oferecidas ?? 0,
      ocupadas: d?.ocupadas ?? 0,
      livres: d?.livres ?? 0,
      encaixes: d?.encaixes ?? 0,
      fechado: d?.fechadoPor?.descricao ?? null,
      feriados: d?.feriados.map((f) => f.nome) ?? [],
      noFiltro: noFiltro ? (noFiltro.get(`${agendaId}|${data}`) ?? 0) : null,
    };
  });
}

/** Os agendados que passam no filtro, por agenda e dia ("agendaId|data" → quantos). */
export function contagemPorAgendaEDia(itens: readonly Pick<ItemAgendamento, 'agenda' | 'data' | 'situacao' | 'solicitante'>[], f: Pick<FiltrosRapidos, 'situacao' | 'solicitanteId'>): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of itens) {
    if (!agendamentoNoFiltro(a, f)) continue;
    const k = `${a.agenda.id}|${a.data}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

/** O texto da célula: "12 livres de 40", "Fechado", "Sem vagas". */
export function textoDaCelula(c: CelulaDaSemana): string {
  if (c.fechado) return 'Fechado';
  if (!c.oferecidas) return 'Sem vagas';
  return `${c.livres} ${c.livres === 1 ? 'livre' : 'livres'} de ${c.oferecidas}`;
}

/** O que a célula mostra além do texto: os encaixes e os agendados que passam no filtro ("2 encaixes", "3 no filtro"). */
export function extrasDaCelula(c: CelulaDaSemana): string[] {
  return [c.encaixes ? `${c.encaixes} ${c.encaixes === 1 ? 'encaixe' : 'encaixes'}` : '', c.noFiltro !== null ? `${c.noFiltro} no filtro` : ''].filter(Boolean);
}

/**
 * O nome acessível da célula (o botão que abre o dia): começa pelo que se vê nela, na mesma ordem ("12 livres de 40, 2
 * encaixes", "Fechado, Feriado: Natal"; quem fala com o computador diz o que lê, WCAG 2.5.3, e o axe tira do nome o que
 * está entre parênteses), depois o dia e a agenda.
 */
export function nomeDaCelula(agenda: Pick<AgendaRef, 'codigo' | 'nome'>, c: CelulaDaSemana): string {
  const visivel = [textoDaCelula(c), ...extrasDaCelula(c), ...(c.fechado ? [c.fechado] : [])].join(', ');
  return `${visivel}: ${NOMES_DIAS_SEMANA[diaDaSemana(c.data)]}, ${fmtData(c.data)}, agenda ${agenda.codigo} · ${agenda.nome}. Abrir o dia`;
}

/** Os nomes dos feriados de cada dia da semana, juntando as agendas (o cabeçalho da coluna). */
export function feriadosDaSemana(linhas: readonly (readonly CelulaDaSemana[])[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const linha of linhas)
    for (const c of linha) {
      const atual = m.get(c.data) ?? [];
      for (const f of c.feriados) if (!atual.includes(f)) atual.push(f);
      m.set(c.data, atual);
    }
  return m;
}

/** Os rótulos das situações para o seletor (o "Chegou" do ATENDIDO). */
export const OPCOES_SITUACAO = ORDEM_DAS_SITUACOES.map((s) => [s, SITUACOES_AGENDAMENTO[s]] as const);
