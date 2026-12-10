/**
 * Agenda (Fase 1, entrega 2: Gerar Agenda, Manutenção da Agenda e Agendamentos). Regras puras, usadas pela API e pelas
 * telas (a mesma conta nos dois lados): os rótulos, os feriados nacionais, a geração das vagas ou fichas de um dia a
 * partir da versão da grade em vigor (no fuso da instituição), os fechamentos (feriado, ausência, bloqueio), a ocupação
 * e as cotas por tipo de vaga e por unidade solicitante, a conferência da marcação e do encaixe, o "próximo horário
 * livre", os agendados afetados, a validação da grade com a mensagem de cada campo e o plano da nova versão.
 *
 * O desenho completo (modelo, rotas, telas e decisões) está em docs/AGENDA.md; os contratos das rotas, em agenda-api.ts.
 */
import { fromZonedParts } from './dates';

// ─── Rótulos ──────────────────────────────────────────────────────────────────

/**
 * Modo do turno: horários com duração (várias vagas por horário) ou fichas por ordem de chegada. É de cada turno: a
 * mesma agenda pode ter a manhã com hora marcada e a tarde com fichas. No banco, o turno com fichas (tickets) é de
 * ordem de chegada e o com duração (slot_minutes), de hora marcada (CHECK schedule_rules_modo; modoDoTurno).
 */
export const MODOS_AGENDA = { HORA_MARCADA: 'Hora marcada', ORDEM_CHEGADA: 'Ordem de chegada (fichas)' } as const;
export type ModoAgenda = keyof typeof MODOS_AGENDA;

/** Situação da agenda: encerrada não aceita marcação nem oferece vagas a partir do fim da vigência. */
export const SITUACOES_AGENDA = { ATIVA: 'Ativa', ENCERRADA: 'Encerrada' } as const;
export type SituacaoAgenda = keyof typeof SITUACOES_AGENDA;

/** Situação do agendamento (enum AppointmentStatus). ATENDIDO é a chegada: o atendimento realizado é o da entrega 3. */
export const SITUACOES_AGENDAMENTO = {
  AGENDADO: 'Agendado',
  CONFIRMADO: 'Confirmado',
  ATENDIDO: 'Chegou',
  FALTOU: 'Faltou',
  CANCELADO: 'Cancelado',
  REMARCADO: 'Remarcado',
} as const;
export type SituacaoAgendamento = keyof typeof SITUACOES_AGENDAMENTO;

/** Situações que ocupam a vaga (as do índice único appointments_vaga_ocupada). */
export const SITUACOES_QUE_OCUPAM: readonly SituacaoAgendamento[] = ['AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU'];
/** Situações em que o agendamento ainda vai acontecer (confirmar, cancelar, remarcar, chegada). */
export const SITUACOES_ATIVAS: readonly SituacaoAgendamento[] = ['AGENDADO', 'CONFIRMADO'];

/** Canal de cada ação (marcação, confirmação, cancelamento, remarcação), gravado no agendamento e no histórico. */
export const CANAIS_AGENDAMENTO = {
  RECEPCAO: 'Recepção',
  TELEFONE: 'Telefone',
  WHATSAPP: 'WhatsApp',
  APLICATIVO: 'Aplicativo do cidadão',
  REGULACAO: 'Regulação',
  /** A marcação (e o cancelamento) do encaminhamento interno (Fase 1, entrega 3). */
  ENCAMINHADO: 'Encaminhamento interno',
  IMPORTACAO: 'Importação do sistema anterior',
  SISTEMA: 'Sistema',
} as const;
export type CanalAgendamento = keyof typeof CANAIS_AGENDAMENTO;
/** Canais que a equipe escolhe na tela (a regulação, o cidadão, a importação e o sistema gravam o seu). */
export const CANAIS_DA_EQUIPE = ['RECEPCAO', 'TELEFONE', 'WHATSAPP'] as const satisfies readonly CanalAgendamento[];
export type CanalDaEquipe = (typeof CANAIS_DA_EQUIPE)[number];

/** Eventos do histórico do agendamento (appointment_events.kind): a base do AG08. */
export const EVENTOS_AGENDAMENTO = {
  MARCADO: 'Marcado',
  ENCAIXE: 'Encaixe',
  CONFIRMADO: 'Confirmado',
  CANCELADO: 'Cancelado',
  FALTA: 'Falta',
  FALTA_DESFEITA: 'Falta desfeita',
  CHEGADA: 'Chegada',
  /** A chegada desfeita (o atendimento aberto por engano cancelado): o agendamento volta à situação de antes, com a vaga. */
  CHEGADA_ANULADA: 'Chegada desfeita',
  REMARCADO: 'Remarcado',
  REMANEJADO: 'Remanejado',
  IMPORTADO: 'Importado',
} as const;
export type EventoAgendamento = keyof typeof EVENTOS_AGENDAMENTO;
/** Eventos em que a equipe (usuário identificado) tem de dar o motivo (CHECK appointment_events_motivo). */
export const EVENTOS_COM_MOTIVO: readonly EventoAgendamento[] = ['CANCELADO', 'REMARCADO', 'REMANEJADO', 'ENCAIXE', 'FALTA_DESFEITA', 'CHEGADA_ANULADA'];

/** Tipos de vaga do sistema: não saem do catálogo nem se desativam (slot_types.system). */
export const TIPOS_VAGA_SISTEMA = { PRIMEIRA_CONSULTA: 'Primeira consulta', RETORNO: 'Retorno' } as const;
export type TipoVagaSistema = keyof typeof TIPOS_VAGA_SISTEMA;

/** Escopo do bloqueio: uma agenda, o profissional (ausência, em todas as agendas dele na unidade) ou a unidade inteira. */
export const ESCOPOS_BLOQUEIO = { AGENDA: 'Agenda', PROFISSIONAL: 'Profissional (ausência)', UNIDADE: 'Unidade inteira' } as const;
export type EscopoBloqueio = keyof typeof ESCOPOS_BLOQUEIO;

/** Tipo do bloqueio: BLOQUEIO (agenda ou unidade) ou o tipo da ausência do profissional. */
export const TIPOS_BLOQUEIO = { BLOQUEIO: 'Bloqueio', FERIAS: 'Férias', LICENCA: 'Licença', FOLGA: 'Folga', CAPACITACAO: 'Capacitação', OUTRO: 'Outra ausência' } as const;
export type TipoBloqueio = keyof typeof TIPOS_BLOQUEIO;
export const TIPOS_AUSENCIA = ['FERIAS', 'LICENCA', 'FOLGA', 'CAPACITACAO', 'OUTRO'] as const satisfies readonly TipoBloqueio[];
export type TipoAusencia = (typeof TIPOS_AUSENCIA)[number];

/** Abrangência do feriado: os nacionais são calculados aqui; os outros, cadastrados pela instituição (holidays). */
export const ABRANGENCIAS_FERIADO = { NACIONAL: 'Nacional', ESTADUAL: 'Estadual', MUNICIPAL: 'Municipal', INSTITUCIONAL: 'Da instituição' } as const;
export type AbrangenciaFeriado = keyof typeof ABRANGENCIAS_FERIADO;
export type AbrangenciaFeriadoCadastrado = Exclude<AbrangenciaFeriado, 'NACIONAL'>;
export const TIPOS_FERIADO = { FERIADO: 'Feriado', PONTO_FACULTATIVO: 'Ponto facultativo' } as const;
export type TipoFeriado = keyof typeof TIPOS_FERIADO;

/** Por que uma vaga, um dia ou um agendamento ficou fora (vaga fechada, dia fechado, agendado afetado). */
export const MOTIVOS_FECHAMENTO = {
  FERIADO: 'Feriado',
  PONTO_FACULTATIVO: 'Ponto facultativo',
  AUSENCIA: 'Ausência do profissional',
  BLOQUEIO: 'Bloqueio',
  AGENDA_ENCERRADA: 'Agenda encerrada',
  PROFISSIONAL_INATIVO: 'Profissional desativado',
} as const;
export type MotivoFechamento = keyof typeof MOTIVOS_FECHAMENTO;
export const MOTIVOS_AFETADO = {
  ...MOTIVOS_FECHAMENTO,
  FORA_DA_GRADE: 'Fora da grade nova',
  ACIMA_DA_CAPACIDADE: 'Acima das vagas do horário na grade nova',
  FORA_DA_VIGENCIA: 'Fora da vigência da agenda',
} as const;
export type MotivoAfetado = keyof typeof MOTIVOS_AFETADO;

/** Desfazer a falta lançada por engano: até 7 dias depois do dia do agendamento (o AG07 do passado não muda depois). */
export const DIAS_PARA_DESFAZER_FALTA = 7;
/** Limites da grade (CHECK schedule_rules_* e schedules_horizonte). */
export const LIMITES_GRADE = { duracaoMin: 1, duracaoMax: 240, vagasPorHorarioMax: 50, fichasMax: 500, horizonteMin: 1, horizonteMax: 366, previaMaxDias: 92 } as const;
export const HORIZONTE_PADRAO_DIAS = 90;

// ─── Datas e horários ─────────────────────────────────────────────────────────

/** "AAAA-MM-DD" que existe no calendário. */
export function dataValida(data: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1900 && y <= 2200 && dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Dia da semana de uma data (0 = domingo). */
export function diaDaSemana(data: string): number {
  const [y, m, d] = data.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** A data `dias` depois (ou antes, se negativo). */
export function somarDias(data: string, dias: number): string {
  const [y, m, d] = data.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
}

/** Dias corridos de `de` até `ate` (positivo quando `ate` vem depois). */
export function diasEntre(de: string, ate: string): number {
  const [y1, m1, d1] = de.split('-').map(Number) as [number, number, number];
  const [y2, m2, d2] = ate.split('-').map(Number) as [number, number, number];
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

/** As datas de `de` a `ate`, inclusive. */
export function datasDoPeriodo(de: string, ate: string): string[] {
  const out: string[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) out.push(d);
  return out;
}

/** Minutos desde a meia-noite de "HH:MM" (até "24:00"); null se o texto não for um horário. */
export function minutosDoHorario(horario: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(horario);
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

/** "HH:MM" de minutos desde a meia-noite. */
export function horarioDeMinutos(minutos: number): string {
  return `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;
}

/** O instante de um horário de parede ("HH:MM", "24:00" é a meia-noite seguinte) numa data, no fuso informado. */
export function instanteLocal(data: string, horario: string, fuso: string): Date {
  const minutos = minutosDoHorario(horario);
  if (minutos === null) throw new Error(`Horário inválido: ${horario}`);
  const [y, m, d] = (minutos < 24 * 60 ? data : somarDias(data, 1)).split('-').map(Number) as [number, number, number];
  const min = minutos % (24 * 60);
  return fromZonedParts({ year: y, month: m, day: d, hour: Math.floor(min / 60), minute: min % 60, second: 0 }, fuso);
}

/** Início (inclusivo) e fim (exclusivo) de uma data no fuso. */
export function limitesDoDia(data: string, fuso: string): { inicio: Date; fim: Date } {
  return { inicio: instanteLocal(data, '00:00', fuso), fim: instanteLocal(data, '24:00', fuso) };
}

/** A data está no horizonte de marcação da agenda (de hoje até `horizonteDias` dias à frente). */
export function dentroDoHorizonte(data: string, hoje: string, horizonteDias: number): boolean {
  return data >= hoje && diasEntre(hoje, data) <= horizonteDias;
}

// ─── Feriados nacionais ───────────────────────────────────────────────────────

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function pascoa(ano: number): string {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/** Feriado (ou ponto facultativo) de um dia, calculado ou cadastrado. */
export interface FeriadoDoDia {
  data: string;
  nome: string;
  abrangencia: AbrangenciaFeriado;
  tipo: TipoFeriado;
  /** Fecha a agenda (o feriado sempre fecha; o ponto facultativo, se a instituição decidir). */
  fecha: boolean;
  /** O cadastrado (holidays.id); null no calculado. */
  id: string | null;
}

/** Feriados fixos da lei federal (Leis 662/1949, 6.802/1980, 10.607/2002 e 14.759/2023), com o ano em que passaram a valer. */
const FERIADOS_FIXOS: readonly { mesDia: string; nome: string; desde: number }[] = [
  { mesDia: '01-01', nome: 'Confraternização Universal', desde: 1949 },
  { mesDia: '04-21', nome: 'Tiradentes', desde: 1949 },
  { mesDia: '05-01', nome: 'Dia do Trabalho', desde: 1949 },
  { mesDia: '09-07', nome: 'Independência do Brasil', desde: 1949 },
  { mesDia: '10-12', nome: 'Nossa Senhora Aparecida', desde: 1980 },
  { mesDia: '11-02', nome: 'Finados', desde: 1949 },
  { mesDia: '11-15', nome: 'Proclamação da República', desde: 1949 },
  { mesDia: '11-20', nome: 'Dia Nacional de Zumbi e da Consciência Negra', desde: 2024 },
  { mesDia: '12-25', nome: 'Natal', desde: 1949 },
];

/** Feriados nacionais do ano (fixos e a Sexta-feira Santa), em ordem de data. Sempre fecham a agenda. */
export function feriadosNacionais(ano: number): FeriadoDoDia[] {
  const fixos = FERIADOS_FIXOS.filter((f) => ano >= f.desde).map((f) => ({ data: `${ano}-${f.mesDia}`, nome: f.nome }));
  const moveis = [{ data: somarDias(pascoa(ano), -2), nome: 'Sexta-feira Santa (Paixão de Cristo)' }];
  return [...fixos, ...moveis].sort((a, b) => a.data.localeCompare(b.data)).map((f) => ({ ...f, abrangencia: 'NACIONAL' as const, tipo: 'FERIADO' as const, fecha: true, id: null }));
}

/**
 * Pontos facultativos nacionais do ano (Carnaval, Quarta-feira de Cinzas e Corpus Christi, móveis pela Páscoa). Não
 * fecham a agenda sozinhos: a tela de feriados os sugere, e a instituição cadastra o que fecha (um ponto facultativo
 * INSTITUCIONAL com `fecha`, ou um bloqueio da unidade só na manhã da Quarta-feira de Cinzas).
 */
export function pontosFacultativosNacionais(ano: number): FeriadoDoDia[] {
  const p = pascoa(ano);
  return [
    { data: somarDias(p, -48), nome: 'Carnaval (segunda-feira)' },
    { data: somarDias(p, -47), nome: 'Carnaval (terça-feira)' },
    { data: somarDias(p, -46), nome: 'Quarta-feira de Cinzas (até as 14h)' },
    { data: somarDias(p, 60), nome: 'Corpus Christi' },
  ].map((f) => ({ ...f, abrangencia: 'NACIONAL' as const, tipo: 'PONTO_FACULTATIVO' as const, fecha: false, id: null }));
}

/** Feriado nacional na data (null se não for). */
export function feriadoNacional(data: string): FeriadoDoDia | null {
  return feriadosNacionais(Number(data.slice(0, 4))).find((f) => f.data === data) ?? null;
}

/** Feriado ou ponto facultativo cadastrado pela instituição (holidays, sem os removidos). */
export interface FeriadoCadastrado {
  id: string;
  data: string;
  nome: string;
  abrangencia: AbrangenciaFeriadoCadastrado;
  tipo: TipoFeriado;
  fecha: boolean;
  /** Sem unidade, vale para todas. */
  unidadeId: string | null;
  /** Todo ano no mesmo dia e mês. */
  recorrente: boolean;
}

/**
 * Os feriados e pontos facultativos de um dia numa unidade: os nacionais calculados (o feriado fecha; o ponto
 * facultativo nacional só aparece, sem fechar) e os cadastrados que valem para a unidade (o da data e o recorrente do
 * mesmo dia e mês, de anos anteriores).
 */
export function feriadosNoDia(data: string, unidadeId: string, cadastrados: readonly FeriadoCadastrado[]): FeriadoDoDia[] {
  const ano = Number(data.slice(0, 4));
  const out: FeriadoDoDia[] = [...feriadosNacionais(ano), ...pontosFacultativosNacionais(ano)].filter((f) => f.data === data);
  for (const f of cadastrados) {
    if (f.unidadeId && f.unidadeId !== unidadeId) continue;
    const vale = f.data === data || (f.recorrente && f.data.slice(5) === data.slice(5) && f.data < data);
    if (vale) out.push({ data, nome: f.nome, abrangencia: f.abrangencia, tipo: f.tipo, fecha: f.tipo === 'FERIADO' || f.fecha, id: f.id });
  }
  return out;
}

// ─── Grade e versões ──────────────────────────────────────────────────────────

/** Cota de um tipo de vaga no turno: só os tipos listados são marcados no turno; cota nula = sem teto além das vagas. */
export interface CotaDoTurno {
  tipo: string;
  cota: number | null;
}

/** Vagas do turno reservadas para uma unidade solicitante (o resto é aberto a todas). */
export interface ReservaDoTurno {
  unidadeId: string;
  vagas: number;
}

/** Turno de um dia da semana numa versão da grade (schedule_rules, com as cotas e as reservas). */
export interface TurnoDaGrade {
  /** schedule_rules.id, quando gravado. */
  id?: string | null;
  /** 0 = domingo. */
  diaSemana: number;
  /** "HH:MM". */
  inicio: string;
  /** "HH:MM" (até "24:00"). O turno não passa da meia-noite: o plantão noturno é um turno até "24:00" e outro desde "00:00". */
  fim: string;
  /** Hora marcada (duração e vagas por horário) ou ordem de chegada (fichas); do banco, modoDoTurno. */
  modo: ModoAgenda;
  /** Hora marcada: duração de cada horário, em minutos (nulo na ordem de chegada). */
  duracaoMin: number | null;
  /** Hora marcada: pacientes no mesmo horário (1 na ordem de chegada). */
  vagasPorHorario: number;
  /** Ordem de chegada: número de fichas do turno (nulo na hora marcada). */
  fichas: number | null;
  cotas: readonly CotaDoTurno[];
  reservas: readonly ReservaDoTurno[];
}

/** Versão da grade, com vigência (até nula = sem fim). */
export interface VersaoDaGrade {
  id?: string | null;
  numero?: number;
  vigenciaDe: string;
  vigenciaAte: string | null;
  turnos: readonly TurnoDaGrade[];
  /** Descartada antes de entrar em vigor (substituída por outra): não vale. */
  descartada?: boolean;
}

/** "07:00–11:00". */
export function janelaDoTurno(t: Pick<TurnoDaGrade, 'inicio' | 'fim'>): string {
  return `${t.inicio}–${t.fim}`;
}

/** Vagas de um turno pela grade: horários × vagas por horário, ou o número de fichas. */
export function vagasDoTurno(t: Pick<TurnoDaGrade, 'inicio' | 'fim' | 'duracaoMin' | 'vagasPorHorario' | 'fichas'>): number {
  if (t.fichas != null) return t.fichas;
  const ini = minutosDoHorario(t.inicio);
  const fim = minutosDoHorario(t.fim);
  if (ini === null || fim === null || !t.duracaoMin || t.duracaoMin <= 0 || fim <= ini) return 0;
  return Math.floor((fim - ini) / t.duracaoMin) * t.vagasPorHorario;
}

/** O modo do turno gravado: com fichas, ordem de chegada; com duração, hora marcada (CHECK schedule_rules_modo). */
export function modoDoTurno(t: Pick<TurnoDaGrade, 'fichas'>): ModoAgenda {
  return t.fichas != null ? 'ORDEM_CHEGADA' : 'HORA_MARCADA';
}

/** Os modos dos turnos de uma grade, sem repetir e na ordem de MODOS_AGENDA (a lista mostra "Hora marcada e fichas"). */
export function modosDaGrade(turnos: readonly Pick<TurnoDaGrade, 'modo'>[]): ModoAgenda[] {
  return (Object.keys(MODOS_AGENDA) as ModoAgenda[]).filter((m) => turnos.some((t) => t.modo === m));
}

/** A versão em vigor numa data (as descartadas não valem). */
export function versaoVigente<V extends VersaoDaGrade>(versoes: readonly V[], data: string): V | null {
  return versoes.find((v) => !v.descartada && v.vigenciaDe <= data && (v.vigenciaAte === null || data <= v.vigenciaAte)) ?? null;
}

/** O que muda nas versões que existem quando a grade ganha uma versão nova (o serviço aplica numa transação). */
export interface PlanoNovaVersao {
  /** Número da versão nova (o seguinte ao maior, mesmo das descartadas). */
  numero: number;
  /** Versões que passam a terminar na véspera da nova. */
  encerrar: { id: string; vigenciaAte: string }[];
  /** Versões que ainda não começaram e ficam inteiras dentro da nova (ou depois do começo dela): descartadas. */
  descartar: string[];
  /**
   * A versão nova tem fim e a grade anterior ia além dele: a parte depois do fim continua com uma cópia da versão
   * anterior (os mesmos turnos), numerada depois da nova.
   */
  continuar: { copiaDe: string; numero: number; vigenciaDe: string; vigenciaAte: string | null } | null;
}

/**
 * Plano da versão nova de `nova.vigenciaDe` a `nova.vigenciaAte`: a parte das versões que existem antes do começo dela
 * fica (a que estava em vigor termina na véspera); a parte que cai dentro dela sai (descartada, se ainda não tinha
 * começado); a parte depois do fim dela continua como era (cópia da versão que cobria aquele dia). Assim o passado não
 * muda e a grade não fica com buraco nem sobreposição.
 */
export function planejarNovaVersao(
  versoes: readonly { id: string; numero: number; vigenciaDe: string; vigenciaAte: string | null; descartada?: boolean }[],
  nova: { vigenciaDe: string; vigenciaAte: string | null },
): PlanoNovaVersao {
  const numero = versoes.reduce((max, v) => Math.max(max, v.numero), 0) + 1;
  const plano: PlanoNovaVersao = { numero, encerrar: [], descartar: [], continuar: null };
  const fimNova = nova.vigenciaAte;
  for (const v of versoes) {
    if (v.descartada) continue;
    const fimV = v.vigenciaAte;
    const sobrepoe = v.vigenciaDe <= (fimNova ?? '9999-12-31') && nova.vigenciaDe <= (fimV ?? '9999-12-31');
    if (!sobrepoe) continue;
    if (v.vigenciaDe < nova.vigenciaDe) plano.encerrar.push({ id: v.id, vigenciaAte: somarDias(nova.vigenciaDe, -1) });
    else plano.descartar.push(v.id);
    if (fimNova !== null && (fimV === null || fimV > fimNova)) {
      plano.continuar = { copiaDe: v.id, numero: numero + 1, vigenciaDe: somarDias(fimNova, 1), vigenciaAte: fimV };
    }
  }
  return plano;
}

// ─── Fechamentos (feriado, ausência, bloqueio) ────────────────────────────────

/** Período em que a agenda não oferece vagas (vaga que encosta nele fica fechada). */
export interface Fechamento {
  inicio: Date;
  fim: Date;
  motivo: MotivoFechamento;
  /** "Natal", "Férias: ...", "Bloqueio: reforma da sala". */
  descricao: string;
  /** O bloqueio (schedule_blocks.id) ou o feriado cadastrado (holidays.id) de origem. */
  origemId?: string | null;
}

/** Bloqueio ou ausência que não foi desfeito (schedule_blocks com undone_at nulo). */
export interface BloqueioVigente {
  id: string;
  escopo: EscopoBloqueio;
  tipo: TipoBloqueio;
  agendaId: string | null;
  profissionalId: string | null;
  unidadeId: string;
  inicio: Date;
  fim: Date;
  motivo: string;
}

/** O bloqueio vale para a agenda: o da própria agenda, a ausência do profissional dela na unidade ou o da unidade. */
export function bloqueioValeParaAgenda(b: BloqueioVigente, agenda: { id: string; profissionalId: string; unidadeId: string }): boolean {
  if (b.unidadeId !== agenda.unidadeId) return false;
  if (b.escopo === 'AGENDA') return b.agendaId === agenda.id;
  if (b.escopo === 'PROFISSIONAL') return b.profissionalId === agenda.profissionalId;
  return true;
}

/**
 * Os fechamentos de um dia de uma agenda: o feriado que fecha (o dia inteiro), os bloqueios e ausências que valem para
 * ela e encostam no dia, o profissional desativado ou sem lotação ativa na unidade (o dia inteiro) e a agenda encerrada
 * (o dia inteiro, quando a data é a partir do encerramento).
 */
export function fechamentosDoDia(args: {
  data: string;
  fuso: string;
  agenda: { id: string; profissionalId: string; unidadeId: string; encerradaAPartirDe?: string | null };
  profissionalAtivo: boolean;
  feriados: readonly FeriadoCadastrado[];
  bloqueios: readonly BloqueioVigente[];
}): Fechamento[] {
  const { inicio, fim } = limitesDoDia(args.data, args.fuso);
  const out: Fechamento[] = [];
  if (args.agenda.encerradaAPartirDe && args.data >= args.agenda.encerradaAPartirDe) out.push({ inicio, fim, motivo: 'AGENDA_ENCERRADA', descricao: MOTIVOS_FECHAMENTO.AGENDA_ENCERRADA });
  if (!args.profissionalAtivo) out.push({ inicio, fim, motivo: 'PROFISSIONAL_INATIVO', descricao: MOTIVOS_FECHAMENTO.PROFISSIONAL_INATIVO });
  for (const f of feriadosNoDia(args.data, args.agenda.unidadeId, args.feriados)) {
    if (f.fecha) out.push({ inicio, fim, motivo: f.tipo === 'FERIADO' ? 'FERIADO' : 'PONTO_FACULTATIVO', descricao: f.nome, origemId: f.id });
  }
  for (const b of args.bloqueios) {
    if (!bloqueioValeParaAgenda(b, args.agenda) || b.fim <= inicio || b.inicio >= fim) continue;
    const motivo: MotivoFechamento = b.escopo === 'PROFISSIONAL' ? 'AUSENCIA' : 'BLOQUEIO';
    out.push({ inicio: b.inicio, fim: b.fim, motivo, descricao: `${TIPOS_BLOQUEIO[b.tipo]}: ${b.motivo}`, origemId: b.id });
  }
  return out;
}

// ─── Vagas do dia ─────────────────────────────────────────────────────────────

/** Uma vaga do dia: um horário (com uma ou mais posições) ou uma ficha. */
export interface VagaDoDia {
  /** Índice do turno na versão. */
  turno: number;
  turnoId: string | null;
  inicio: Date;
  fim: Date;
  /** Posições no horário (vagas por horário; 1 na ficha). */
  capacidade: number;
  /** Número da ficha (ordem de chegada); null na hora marcada. */
  ficha: number | null;
  /** Fim do turno da vaga: a ficha se marca até ele (a pessoa ainda pega ficha enquanto o turno corre). */
  fimDoTurno: Date;
  /** O fechamento que pega a vaga (o primeiro), ou null. */
  fechamento: Fechamento | null;
}

/** As vagas de um dia e os totais gravados na linha do dia (schedule_days: capacity, blocked, offered). */
export interface DiaGerado {
  data: string;
  diaSemana: number;
  /** A versão em vigor (null: fora da vigência). */
  versao: VersaoDaGrade | null;
  vagas: VagaDoDia[];
  /** Vagas da grade no dia (schedule_days.capacity). */
  capacidade: number;
  /** Fechadas por feriado, ausência, bloqueio, agenda encerrada ou profissional desativado (schedule_days.blocked). */
  bloqueadas: number;
  /** capacidade − bloqueadas: as "Cotas" do AG04 (schedule_days.offered). */
  oferecidas: number;
  /** O fechamento que pega o dia todo (feriado, ausência de dia inteiro...): o motivo do dia fechado. */
  fechadoPor: Fechamento | null;
  /** Os fechamentos do dia, como vieram: o encaixe confere o instante contra eles (a ficha não cobre o turno todo). */
  fechamentos: Fechamento[];
}

/**
 * Na ordem de chegada, a ficha não tem hora (a posição de 1 minuto é só a ordem) e o turno inteiro atende as fichas:
 * o fechamento que pega parte do turno fecha as últimas fichas, na proporção dos minutos fechados do turno (arredondada
 * para cima), e o que pega o turno inteiro fecha todas. O motivo é o do fechamento que mais pega o turno. Assim o
 * médico que sai às 9h de um turno das 7h às 11h fecha metade das fichas (as últimas, as dos que marcaram por último),
 * e o atraso de meia hora não fecha o turno todo.
 */
function fichasFechadas(inicioTurno: Date, fimDoTurno: Date, quantas: number, fechamentos: readonly Fechamento[]): { quantas: number; fechamento: Fechamento | null } {
  const trechos = fechamentos
    .map((f) => ({ f, ini: Math.max(f.inicio.getTime(), inicioTurno.getTime()), fim: Math.min(f.fim.getTime(), fimDoTurno.getTime()) }))
    .filter((x) => x.fim > x.ini)
    .sort((a, b) => a.ini - b.ini);
  if (!trechos.length) return { quantas: 0, fechamento: null };
  // Os minutos fechados do turno, sem contar duas vezes o que dois fechamentos cobrem juntos.
  let fechado = 0;
  let ate = -Infinity;
  for (const x of trechos) {
    const ini = Math.max(x.ini, ate);
    if (x.fim > ini) fechado += x.fim - ini;
    ate = Math.max(ate, x.fim);
  }
  const total = fimDoTurno.getTime() - inicioTurno.getTime();
  const maior = trechos.reduce((m, x) => (x.fim - x.ini > m.fim - m.ini ? x : m));
  return { quantas: fechado >= total ? quantas : Math.min(quantas, Math.ceil((quantas * fechado) / total)), fechamento: maior.f };
}

/**
 * Gera as vagas de um dia a partir da versão em vigor, no fuso da instituição. Hora marcada: horários de `duracaoMin`
 * do início ao fim do turno (o que sobra no fim não vira horário), cada um com `vagasPorHorario` posições; o horário
 * que encosta num fechamento fica fechado. Ordem de chegada: `fichas` posições de 1 minuto a partir do início do turno
 * (07:00, 07:01, ...; como no legado), cada uma com o número da ficha; o fechamento fecha as últimas fichas, na
 * proporção do turno que ele pega (`fichasFechadas`). As fechadas contam em `bloqueadas`.
 */
export function gerarDia(args: { data: string; fuso: string; versoes: readonly VersaoDaGrade[]; fechamentos: readonly Fechamento[] }): DiaGerado {
  const diaSemana = diaDaSemana(args.data);
  const versao = versaoVigente(args.versoes, args.data);
  const vagas: VagaDoDia[] = [];
  if (versao) {
    versao.turnos.forEach((t, turno) => {
      if (t.diaSemana !== diaSemana) return;
      const ini = minutosDoHorario(t.inicio);
      const fim = minutosDoHorario(t.fim);
      if (ini === null || fim === null || fim <= ini) return;
      const inicioTurno = instanteLocal(args.data, t.inicio, args.fuso);
      const fimDoTurno = instanteLocal(args.data, t.fim, args.fuso);
      const passo = t.fichas != null ? 1 : (t.duracaoMin ?? 0);
      if (passo <= 0) return;
      const quantas = t.fichas != null ? Math.min(t.fichas, fim - ini) : Math.floor((fim - ini) / passo);
      const fechadasDoTurno = t.fichas != null ? fichasFechadas(inicioTurno, fimDoTurno, quantas, args.fechamentos) : null;
      for (let n = 0; n < quantas; n++) {
        const inicio = new Date(inicioTurno.getTime() + n * passo * 60_000);
        const fimVaga = new Date(inicio.getTime() + passo * 60_000);
        const fechamento = fechadasDoTurno ? (n >= quantas - fechadasDoTurno.quantas ? fechadasDoTurno.fechamento : null) : (args.fechamentos.find((f) => f.inicio < fimVaga && f.fim > inicio) ?? null);
        vagas.push({ turno, turnoId: t.id ?? null, inicio, fim: fimVaga, capacidade: t.fichas != null ? 1 : t.vagasPorHorario, ficha: t.fichas != null ? n + 1 : null, fimDoTurno, fechamento });
      }
    });
    vagas.sort((a, b) => a.inicio.getTime() - b.inicio.getTime() || a.turno - b.turno);
  }
  const capacidade = vagas.reduce((s, v) => s + v.capacidade, 0);
  const bloqueadas = vagas.reduce((s, v) => s + (v.fechamento ? v.capacidade : 0), 0);
  const { inicio, fim } = limitesDoDia(args.data, args.fuso);
  const fechadoPor = args.fechamentos.find((f) => f.inicio <= inicio && f.fim >= fim) ?? (vagas.length > 0 && vagas.every((v) => v.fechamento) ? vagas[0]!.fechamento : null) ?? null;
  return { data: args.data, diaSemana, versao, vagas, capacidade, bloqueadas, oferecidas: capacidade - bloqueadas, fechadoPor, fechamentos: [...args.fechamentos] };
}

/** Rótulo da vaga para a tela e o comprovante: "07:20" ou "Ficha 5". */
export function rotuloDaVaga(v: { inicio: Date; ficha: number | null }, fuso: string): string {
  if (v.ficha != null) return `Ficha ${v.ficha}`;
  return new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(v.inicio);
}

/**
 * O horário como a pessoa lê (a confirmação e as respostas do WhatsApp, o aplicativo, o aviso do lote e o comprovante):
 * na hora marcada, a hora ("07:20"); na ordem de chegada, o começo do turno e a ficha ("07:00, ficha 5"), porque a
 * posição de 1 minuto da ficha (07:04) não é a hora de chegar. O começo do turno vem da própria ficha (a ficha n fica
 * n − 1 minutos depois dele).
 */
export function horarioParaPaciente(v: { inicio: Date; ficha: number | null }, fuso: string): string {
  const hora = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  if (v.ficha == null) return hora(v.inicio);
  return `${hora(new Date(v.inicio.getTime() - (v.ficha - 1) * 60_000))}, ficha ${v.ficha}`;
}

// ─── Ocupação, cotas e marcação ───────────────────────────────────────────────

/** O agendamento do dia, como a conta da ocupação o vê. */
export interface AgendamentoDoDia {
  id: string;
  /** starts_at. */
  inicio: Date;
  /** seat: posição no horário (nula no encaixe). */
  posicao: number | null;
  ficha: number | null;
  tipo: string;
  solicitanteId: string;
  pacienteId: string;
  encaixe: boolean;
  situacao: SituacaoAgendamento;
}

export type SituacaoVaga = 'LIVRE' | 'LOTADA' | 'FECHADA' | 'PASSADA';
export const SITUACOES_VAGA: Record<SituacaoVaga, string> = { LIVRE: 'Livre', LOTADA: 'Lotada', FECHADA: 'Fechada', PASSADA: 'Passou' };

export interface VagaComOcupacao extends VagaDoDia {
  ocupadas: number;
  /** Posições livres para marcar agora (0 na vaga fechada ou que já passou). */
  livres: number;
  situacao: SituacaoVaga;
  /** Os agendamentos que ocupam a vaga, pela posição. */
  agendamentos: string[];
}

const ocupa = (a: Pick<AgendamentoDoDia, 'situacao' | 'encaixe'>) => !a.encaixe && SITUACOES_QUE_OCUPAM.includes(a.situacao);

/** As vagas do dia com a ocupação; os agendamentos que ocupam e não caem em nenhuma vaga vão em `foraDaGrade`. */
export function ocuparVagas(dia: DiaGerado, agendamentos: readonly AgendamentoDoDia[], agora: Date): { vagas: VagaComOcupacao[]; foraDaGrade: string[] } {
  const porInicio = new Map<number, AgendamentoDoDia[]>();
  for (const a of agendamentos) {
    if (!ocupa(a)) continue;
    const lista = porInicio.get(a.inicio.getTime()) ?? [];
    lista.push(a);
    porInicio.set(a.inicio.getTime(), lista);
  }
  // A vaga já passou para a marcação quando o horário começou (hora marcada) ou quando o turno da ficha acabou (ordem
  // de chegada: a pessoa ainda pega ficha enquanto o turno corre).
  const usados = new Set<number>();
  const vagas = dia.vagas.map((v) => {
    const lista = (porInicio.get(v.inicio.getTime()) ?? []).sort((a, b) => (a.posicao ?? 0) - (b.posicao ?? 0));
    if (lista.length) usados.add(v.inicio.getTime());
    const ocupadas = lista.length;
    const fechada = !!v.fechamento;
    const passou = v.ficha == null ? v.inicio <= agora : v.fimDoTurno <= agora;
    const livres = fechada || passou ? 0 : Math.max(0, v.capacidade - ocupadas);
    const situacao: SituacaoVaga = fechada ? 'FECHADA' : passou ? 'PASSADA' : ocupadas >= v.capacidade ? 'LOTADA' : 'LIVRE';
    return { ...v, ocupadas, livres, situacao, agendamentos: lista.map((a) => a.id) };
  });
  const foraDaGrade = [...porInicio.entries()].filter(([t]) => !usados.has(t)).flatMap(([, l]) => l.map((a) => a.id));
  return { vagas, foraDaGrade };
}

/** O turno do dia em que um instante cai (pela janela do turno), ou null. */
export function turnoDoInstante(dia: DiaGerado, instante: Date, fuso: string): number | null {
  if (!dia.versao) return null;
  for (const [i, t] of dia.versao.turnos.entries()) {
    if (t.diaSemana !== dia.diaSemana) continue;
    const ini = instanteLocal(dia.data, t.inicio, fuso);
    const fim = instanteLocal(dia.data, t.fim, fuso);
    if (instante >= ini && instante < fim) return i;
  }
  return null;
}

/** Uso de um turno no dia: vagas, cotas por tipo, reservas por solicitante, vagas abertas e encaixes. */
export interface UsoDoTurno {
  turno: number;
  turnoId: string | null;
  janela: string;
  vagas: number;
  oferecidas: number;
  ocupadas: number;
  porTipo: { tipo: string; cota: number | null; usadas: number; restantes: number | null }[];
  porSolicitante: { unidadeId: string; reservadas: number; usadas: number }[];
  /** Vagas sem reserva (as oferecidas menos as reservadas) e as que já foram usadas por quem não tem reserva ou passou dela. */
  abertas: { vagas: number; usadas: number };
  encaixes: number;
}

/** O uso de cada turno do dia (só os turnos com vaga no dia). */
export function usoDosTurnos(dia: DiaGerado, agendamentos: readonly AgendamentoDoDia[], fuso: string): UsoDoTurno[] {
  if (!dia.versao) return [];
  const turnoDoAgendamento = new Map<string, number>();
  const vagaPorInicio = new Map(dia.vagas.map((v) => [v.inicio.getTime(), v]));
  for (const a of agendamentos) {
    const v = vagaPorInicio.get(a.inicio.getTime());
    const turno = v && !a.encaixe ? v.turno : turnoDoInstante(dia, a.inicio, fuso);
    if (turno !== null) turnoDoAgendamento.set(a.id, turno);
  }
  const out: UsoDoTurno[] = [];
  dia.versao.turnos.forEach((t, turno) => {
    const vagasDoTurno = dia.vagas.filter((v) => v.turno === turno);
    if (!vagasDoTurno.length) return;
    const doTurno = agendamentos.filter((a) => turnoDoAgendamento.get(a.id) === turno);
    const ocupando = doTurno.filter(ocupa);
    const vagas = vagasDoTurno.reduce((s, v) => s + v.capacidade, 0);
    const oferecidas = vagasDoTurno.reduce((s, v) => s + (v.fechamento ? 0 : v.capacidade), 0);
    const reservadas = t.reservas.reduce((s, r) => s + r.vagas, 0);
    const usadasPor = (unidadeId: string) => ocupando.filter((a) => a.solicitanteId === unidadeId).length;
    const porSolicitante = t.reservas.map((r) => ({ unidadeId: r.unidadeId, reservadas: r.vagas, usadas: usadasPor(r.unidadeId) }));
    const reservaDe = new Map(t.reservas.map((r) => [r.unidadeId, r.vagas]));
    const contagem = new Map<string, number>();
    for (const a of ocupando) contagem.set(a.solicitanteId, (contagem.get(a.solicitanteId) ?? 0) + 1);
    let abertasUsadas = 0;
    for (const [unidadeId, n] of contagem) abertasUsadas += Math.max(0, n - (reservaDe.get(unidadeId) ?? 0));
    out.push({
      turno,
      turnoId: t.id ?? null,
      janela: janelaDoTurno(t),
      vagas,
      oferecidas,
      ocupadas: ocupando.length,
      porTipo: t.cotas.map((c) => {
        const usadas = ocupando.filter((a) => a.tipo === c.tipo).length;
        return { tipo: c.tipo, cota: c.cota, usadas, restantes: c.cota === null ? null : Math.max(0, c.cota - usadas) };
      }),
      porSolicitante,
      abertas: { vagas: Math.max(0, oferecidas - reservadas), usadas: abertasUsadas },
      encaixes: doTurno.filter((a) => a.encaixe && SITUACOES_QUE_OCUPAM.includes(a.situacao)).length,
    });
  });
  return out;
}

/**
 * As unidades solicitantes das cotas do dia e as vagas reservadas para cada uma: o retrato gravado em
 * schedule_day_requesters (a coluna "Unidades Solicitantes" do AG04). Soma as reservas dos turnos do dia que têm vaga
 * oferecida, cada uma limitada às vagas oferecidas do turno (o turno todo fechado não reserva nada).
 */
export function reservasDoDia(dia: DiaGerado): ReservaDoTurno[] {
  if (!dia.versao) return [];
  const soma = new Map<string, number>();
  dia.versao.turnos.forEach((t, turno) => {
    const oferecidas = dia.vagas.reduce((s, v) => s + (v.turno === turno && !v.fechamento ? v.capacidade : 0), 0);
    if (!oferecidas) return;
    for (const r of t.reservas) soma.set(r.unidadeId, (soma.get(r.unidadeId) ?? 0) + Math.min(r.vagas, oferecidas));
  });
  return [...soma.entries()].map(([unidadeId, vagas]) => ({ unidadeId, vagas }));
}

/** Motivos da recusa da marcação (o código do erro da API é o mesmo). */
export const RECUSAS_MARCACAO = {
  FORA_DA_GRADE: 'Horário fora da grade da agenda neste dia',
  VAGA_FECHADA: 'Horário fechado (feriado, ausência ou bloqueio)',
  VAGA_PASSADA: 'Este horário já passou',
  VAGA_OCUPADA: 'Horário sem vaga: escolha outro',
  TIPO_NAO_ACEITO: 'Este turno não aceita este tipo de vaga',
  COTA_ESGOTADA: 'Cota deste tipo de vaga esgotada neste turno',
  COTA_SOLICITANTE_ESGOTADA: 'Sem vaga para esta unidade solicitante neste turno (reservadas a outras unidades)',
  PACIENTE_JA_MARCADO_NO_DIA: 'O paciente já tem horário nesta agenda neste dia',
} as const;
export type RecusaMarcacao = keyof typeof RECUSAS_MARCACAO;

export type ConferenciaMarcacao = { ok: true; vaga: VagaComOcupacao; posicao: number; ficha: number | null } | { ok: false; recusa: RecusaMarcacao; mensagem: string };

const recusa = (r: RecusaMarcacao): { ok: false; recusa: RecusaMarcacao; mensagem: string } => ({ ok: false, recusa: r, mensagem: RECUSAS_MARCACAO[r] });

/** O dia já contado (ocupação, uso dos turnos e posições ocupadas), para conferir várias vagas sem refazer a conta. */
interface DiaContado {
  dia: DiaGerado;
  vagas: VagaComOcupacao[];
  uso: Map<number, UsoDoTurno>;
  posicoes: Map<number, Set<number>>;
  pacientesAtivos: Set<string>;
}

function contarDia(dia: DiaGerado, agendamentos: readonly AgendamentoDoDia[], agora: Date, fuso: string): DiaContado {
  const { vagas } = ocuparVagas(dia, agendamentos, agora);
  const uso = new Map(usoDosTurnos(dia, agendamentos, fuso).map((u) => [u.turno, u]));
  const posicoes = new Map<number, Set<number>>();
  for (const a of agendamentos) {
    if (!ocupa(a) || a.posicao === null) continue;
    const s = posicoes.get(a.inicio.getTime()) ?? new Set<number>();
    s.add(a.posicao);
    posicoes.set(a.inicio.getTime(), s);
  }
  const pacientesAtivos = new Set(agendamentos.filter((a) => SITUACOES_ATIVAS.includes(a.situacao)).map((a) => a.pacienteId));
  return { dia, vagas, uso, posicoes, pacientesAtivos };
}

function conferirNaVaga(c: DiaContado, vaga: VagaComOcupacao, tipo: string, solicitanteId: string, pacienteId: string): ConferenciaMarcacao {
  if (vaga.fechamento) return recusa('VAGA_FECHADA');
  if (vaga.situacao === 'PASSADA') return recusa('VAGA_PASSADA');
  if (c.pacientesAtivos.has(pacienteId)) return recusa('PACIENTE_JA_MARCADO_NO_DIA');
  if (vaga.livres <= 0) return recusa('VAGA_OCUPADA');
  const turno = c.dia.versao!.turnos[vaga.turno]!;
  if (!turno.cotas.some((x) => x.tipo === tipo)) return recusa('TIPO_NAO_ACEITO');
  const uso = c.uso.get(vaga.turno)!;
  const doTipo = uso.porTipo.find((p) => p.tipo === tipo)!;
  if (doTipo.restantes !== null && doTipo.restantes <= 0) return recusa('COTA_ESGOTADA');
  // A unidade com reserva usa a dela primeiro; sem reserva (ou com a reserva usada), disputa só as vagas abertas (as
  // oferecidas menos as reservadas): as reservadas a outras unidades e ainda não usadas não ficam para ela.
  const reserva = uso.porSolicitante.find((r) => r.unidadeId === solicitanteId);
  const temReserva = !!reserva && reserva.usadas < reserva.reservadas;
  if (!temReserva && uso.abertas.usadas >= uso.abertas.vagas) return recusa('COTA_SOLICITANTE_ESGOTADA');
  const ocupadas = c.posicoes.get(vaga.inicio.getTime()) ?? new Set<number>();
  let posicao = 1;
  while (ocupadas.has(posicao)) posicao++;
  if (posicao > vaga.capacidade) return recusa('VAGA_OCUPADA');
  return { ok: true, vaga, posicao, ficha: vaga.ficha };
}

/**
 * Confere se o paciente pode ser marcado na vaga que começa em `inicio` com o tipo e a unidade solicitante, e qual
 * posição ele ocupa (a menor livre; na ordem de chegada, a menor ficha livre do turno, que pode não ser a pedida: a API
 * grava o início da vaga devolvida). A API chama com a linha do dia travada (SELECT ... FOR UPDATE em schedule_days) e
 * os agendamentos do dia lidos depois da trava; o índice único appointments_vaga_ocupada segura o resto. Na remarcação,
 * `ignorar` é o agendamento que sai (não conta como horário do paciente no dia nem como vaga ocupada).
 */
export function conferirMarcacao(args: {
  dia: DiaGerado;
  agendamentos: readonly AgendamentoDoDia[];
  inicio: Date;
  tipo: string;
  solicitanteId: string;
  pacienteId: string;
  agora: Date;
  fuso: string;
  ignorar?: string | null;
}): ConferenciaMarcacao {
  const c = contarDia(
    args.dia,
    args.agendamentos.filter((a) => a.id !== args.ignorar),
    args.agora,
    args.fuso,
  );
  const vaga = c.vagas.find((v) => v.inicio.getTime() === args.inicio.getTime());
  if (!vaga) return recusa('FORA_DA_GRADE');
  if (vaga.ficha !== null) {
    // Ordem de chegada: a ficha é a ordem, não a hora. A pedida só diz o turno, e o paciente leva a menor ficha livre e
    // aberta dele (duas marcações simultâneas no mesmo turno levam fichas seguidas, sem 409); sem ficha livre, a
    // recusa é a da pedida (lotada, fechada ou passada).
    const livre = c.vagas.filter((v) => v.turno === vaga.turno && v.ficha !== null && v.situacao === 'LIVRE').sort((a, b) => a.ficha! - b.ficha!)[0];
    return conferirNaVaga(c, livre ?? vaga, args.tipo, args.solicitanteId, args.pacienteId);
  }
  return conferirNaVaga(c, vaga, args.tipo, args.solicitanteId, args.pacienteId);
}

/** Motivos da recusa do encaixe (vaga extra, fora da cota). */
export const RECUSAS_ENCAIXE = {
  ENCAIXE_FORA_DO_TURNO: 'O encaixe tem de ser dentro de um turno da agenda neste dia',
  ENCAIXE_FECHADO: 'Horário fechado (feriado, ausência ou bloqueio)',
  ENCAIXE_PASSADO: 'O turno do encaixe já acabou',
  LIMITE_DE_ENCAIXES: 'A agenda já tem os encaixes permitidos neste dia',
  PACIENTE_JA_MARCADO_NO_DIA: 'O paciente já tem horário nesta agenda neste dia',
} as const;
export type RecusaEncaixe = keyof typeof RECUSAS_ENCAIXE;

/**
 * Confere o encaixe: dentro da janela de um turno do dia (no horário pedido, ou no início do turno), fora de qualquer
 * fechamento, antes do fim do turno, sem outro horário do paciente na agenda no dia e dentro do limite de encaixes por
 * dia da agenda (nulo = sem limite). O encaixe não ocupa posição nem entra nas cotas.
 */
export function conferirEncaixe(args: {
  dia: DiaGerado;
  agendamentos: readonly AgendamentoDoDia[];
  inicio: Date;
  pacienteId: string;
  limitePorDia: number | null;
  agora: Date;
  fuso: string;
}): { ok: true; turno: number } | { ok: false; recusa: RecusaEncaixe; mensagem: string } {
  const falha = (r: RecusaEncaixe) => ({ ok: false as const, recusa: r, mensagem: RECUSAS_ENCAIXE[r] });
  const turno = turnoDoInstante(args.dia, args.inicio, args.fuso);
  if (turno === null) return falha('ENCAIXE_FORA_DO_TURNO');
  const t = args.dia.versao!.turnos[turno]!;
  if (instanteLocal(args.dia.data, t.fim, args.fuso) <= args.agora) return falha('ENCAIXE_PASSADO');
  // Contra os fechamentos do dia, e não contra as vagas: as fichas ocupam só os primeiros minutos do turno, e o
  // horário fechado da hora marcada pode ir além do bloqueio.
  if (args.dia.fechamentos.some((f) => f.inicio <= args.inicio && f.fim > args.inicio)) return falha('ENCAIXE_FECHADO');
  if (args.agendamentos.some((a) => a.pacienteId === args.pacienteId && SITUACOES_ATIVAS.includes(a.situacao))) return falha('PACIENTE_JA_MARCADO_NO_DIA');
  const encaixes = args.agendamentos.filter((a) => a.encaixe && SITUACOES_QUE_OCUPAM.includes(a.situacao)).length;
  if (args.limitePorDia !== null && encaixes >= args.limitePorDia) return falha('LIMITE_DE_ENCAIXES');
  return { ok: true, turno };
}

/** A primeira vaga do dia em que o paciente pode ser marcado com o tipo e o solicitante (null se não houver). */
export function primeiraVagaLivre(args: {
  dia: DiaGerado;
  agendamentos: readonly AgendamentoDoDia[];
  tipo: string;
  solicitanteId: string;
  pacienteId: string;
  agora: Date;
  fuso: string;
  aPartirDe?: Date;
}): { vaga: VagaComOcupacao; posicao: number } | null {
  const c = contarDia(args.dia, args.agendamentos, args.agora, args.fuso);
  if (c.pacientesAtivos.has(args.pacienteId)) return null;
  for (const v of c.vagas) {
    if (v.situacao !== 'LIVRE' || (args.aPartirDe && v.inicio < args.aPartirDe)) continue;
    const r = conferirNaVaga(c, v, args.tipo, args.solicitanteId, args.pacienteId);
    if (r.ok) return { vaga: r.vaga, posicao: r.posicao };
  }
  return null;
}

/** Ordem das vagas livres de várias agendas e dias (o "próximo horário livre"): pelo início, depois pela agenda. */
export function ordenarVagasLivres<T extends { inicio: Date | string; agendaCodigo: number }>(vagas: readonly T[]): T[] {
  return [...vagas].sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime() || a.agendaCodigo - b.agendaCodigo);
}

// ─── Agendados afetados ───────────────────────────────────────────────────────

/** Agendamento que vai acontecer e caiu num fechamento ou ficou fora da grade (lista para remanejar ou cancelar). */
export interface Afetado {
  id: string;
  motivo: MotivoAfetado;
  descricao: string;
}

/**
 * Os agendados afetados de um dia (só AGENDADO e CONFIRMADO): fora da vigência, horário fechado (o motivo do
 * fechamento), fora da grade nova (o horário não existe mais) ou acima das vagas do horário na grade nova (a posição
 * passou da capacidade). O encaixe só é afetado por fechamento ou turno que deixou de existir.
 */
export function afetadosDoDia(dia: DiaGerado, agendamentos: readonly AgendamentoDoDia[], fuso: string): Afetado[] {
  const out: Afetado[] = [];
  const vagaPorInicio = new Map(dia.vagas.map((v) => [v.inicio.getTime(), v]));
  // A ordem de cada um entre os ativos do mesmo horário (pela posição): passa das vagas quem vem depois delas, não quem
  // tem a posição gravada maior (a posição 2 que ficou sozinha no horário cabe na vaga única, como na marcação).
  const ordem = new Map<string, number>();
  const porHorario = new Map<number, AgendamentoDoDia[]>();
  for (const a of agendamentos) if (SITUACOES_ATIVAS.includes(a.situacao) && !a.encaixe) porHorario.set(a.inicio.getTime(), [...(porHorario.get(a.inicio.getTime()) ?? []), a]);
  for (const doHorario of porHorario.values()) [...doHorario].sort((x, y) => (x.posicao ?? 1) - (y.posicao ?? 1)).forEach((a, i) => ordem.set(a.id, i + 1));
  for (const a of agendamentos) {
    if (!SITUACOES_ATIVAS.includes(a.situacao)) continue;
    if (!dia.versao) {
      out.push({ id: a.id, motivo: 'FORA_DA_VIGENCIA', descricao: dia.fechadoPor?.descricao ?? MOTIVOS_AFETADO.FORA_DA_VIGENCIA });
      continue;
    }
    if (a.encaixe) {
      // O encaixe, pelos fechamentos do dia (como conferirEncaixe), e não pelas vagas.
      const fech = dia.fechadoPor ?? dia.fechamentos.find((f) => f.inicio <= a.inicio && f.fim > a.inicio) ?? null;
      if (fech) out.push({ id: a.id, motivo: fech.motivo, descricao: fech.descricao });
      else if (turnoDoInstante(dia, a.inicio, fuso) === null) out.push({ id: a.id, motivo: 'FORA_DA_GRADE', descricao: MOTIVOS_AFETADO.FORA_DA_GRADE });
      continue;
    }
    const v = vagaPorInicio.get(a.inicio.getTime());
    if (!v) {
      const fech = dia.fechadoPor;
      out.push(fech ? { id: a.id, motivo: fech.motivo, descricao: fech.descricao } : { id: a.id, motivo: 'FORA_DA_GRADE', descricao: MOTIVOS_AFETADO.FORA_DA_GRADE });
    } else if (v.fechamento) out.push({ id: a.id, motivo: v.fechamento.motivo, descricao: v.fechamento.descricao });
    else if ((ordem.get(a.id) ?? 1) > v.capacidade) out.push({ id: a.id, motivo: 'ACIMA_DA_CAPACIDADE', descricao: MOTIVOS_AFETADO.ACIMA_DA_CAPACIDADE });
  }
  return out;
}

// ─── Prévia ───────────────────────────────────────────────────────────────────

/** Um dia da prévia das vagas (sem gravar). */
export interface DiaDaPrevia {
  data: string;
  diaSemana: number;
  /** Número da versão em vigor (null: fora da vigência). */
  versao: number | null;
  capacidade: number;
  bloqueadas: number;
  oferecidas: number;
  fechadoPor: { motivo: MotivoFechamento; descricao: string } | null;
  turnos: { janela: string; vagas: number; fechadas: number }[];
  /** Feriados e pontos facultativos do dia (também os que não fecham, para a gestão decidir). */
  feriados: { nome: string; tipo: TipoFeriado; fecha: boolean }[];
}

/** A prévia de um período: as vagas de cada dia pela grade, com os fechamentos de cada dia. */
export function previaDoPeriodo(args: {
  de: string;
  ate: string;
  fuso: string;
  unidadeId: string;
  versoes: readonly VersaoDaGrade[];
  fechamentos: (data: string) => readonly Fechamento[];
  feriados: readonly FeriadoCadastrado[];
}): DiaDaPrevia[] {
  return datasDoPeriodo(args.de, args.ate).map((data) => {
    const dia = gerarDia({ data, fuso: args.fuso, versoes: args.versoes, fechamentos: args.fechamentos(data) });
    const turnos = new Map<number, { janela: string; vagas: number; fechadas: number }>();
    for (const v of dia.vagas) {
      const t = turnos.get(v.turno) ?? { janela: janelaDoTurno(dia.versao!.turnos[v.turno]!), vagas: 0, fechadas: 0 };
      t.vagas += v.capacidade;
      if (v.fechamento) t.fechadas += v.capacidade;
      turnos.set(v.turno, t);
    }
    return {
      data,
      diaSemana: dia.diaSemana,
      versao: dia.versao?.numero ?? null,
      capacidade: dia.capacidade,
      bloqueadas: dia.bloqueadas,
      oferecidas: dia.oferecidas,
      fechadoPor: dia.fechadoPor ? { motivo: dia.fechadoPor.motivo, descricao: dia.fechadoPor.descricao } : null,
      turnos: [...turnos.values()],
      feriados: feriadosNoDia(data, args.unidadeId, args.feriados).map((f) => ({ nome: f.nome, tipo: f.tipo, fecha: f.fecha })),
    };
  });
}

// ─── Validação da grade ───────────────────────────────────────────────────────

/** Erro ou aviso de um campo do formulário: o caminho do campo (o mesmo dos `details` do 400 VALIDACAO, com o prefixo do corpo) e a mensagem. */
export interface ErroDeCampo {
  campo: string;
  mensagem: string;
}

/** A grade como a tela envia (a versão nova, a da agenda nova ou a da prévia). O modo é de cada turno. */
export interface EntradaGrade {
  vigenciaDe: string;
  vigenciaAte: string | null;
  turnos: readonly TurnoDaGrade[];
}

export const NOMES_DIAS_SEMANA = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'] as const;
export const NOMES_DIAS_SEMANA_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

/**
 * Valida a grade: a vigência (de hoje em diante, salvo na importação; o fim depois do começo), os turnos (dia, modo,
 * horários, fim depois do início, duração ou fichas conforme o modo do turno, vagas por horário, turnos sobrepostos no
 * mesmo dia, também os de modos diferentes),
 * os tipos de vaga (pelo menos um, ativos, sem repetir, cota até as vagas do turno) e as reservas por unidade
 * solicitante (sem repetir, soma até as vagas do turno). Os avisos não impedem gravar (sobra de minutos no fim do turno,
 * cotas que somam menos ou mais que as vagas).
 */
export function validarGrade(
  grade: EntradaGrade,
  opcoes: { hoje: string; tiposAtivos: readonly string[]; permitirPassado?: boolean; unidadesSolicitantes?: readonly string[] },
): { erros: ErroDeCampo[]; avisos: ErroDeCampo[] } {
  const erros: ErroDeCampo[] = [];
  const avisos: ErroDeCampo[] = [];
  const erro = (campo: string, mensagem: string) => erros.push({ campo, mensagem });
  const aviso = (campo: string, mensagem: string) => avisos.push({ campo, mensagem });

  if (!grade.vigenciaDe || !dataValida(grade.vigenciaDe)) erro('vigenciaDe', 'Informe a data de início da vigência');
  else if (!opcoes.permitirPassado && grade.vigenciaDe < opcoes.hoje) erro('vigenciaDe', 'A vigência começa hoje ou depois: o passado da agenda não muda');
  if (grade.vigenciaAte !== null && grade.vigenciaAte !== undefined) {
    if (!dataValida(grade.vigenciaAte)) erro('vigenciaAte', 'Data de fim inválida');
    else if (grade.vigenciaDe && grade.vigenciaAte < grade.vigenciaDe) erro('vigenciaAte', 'O fim da vigência é antes do início');
  }
  if (!grade.turnos?.length) erro('turnos', 'Inclua pelo menos um turno');

  const janelas: { i: number; dia: number; ini: number; fim: number }[] = [];
  (grade.turnos ?? []).forEach((t, i) => {
    const p = `turnos.${i}`;
    if (!Number.isInteger(t.diaSemana) || t.diaSemana < 0 || t.diaSemana > 6) erro(`${p}.diaSemana`, 'Escolha o dia da semana');
    const ini = minutosDoHorario(t.inicio);
    const fim = minutosDoHorario(t.fim);
    if (ini === null || ini >= 24 * 60) erro(`${p}.inicio`, 'Horário de início inválido (HH:MM)');
    if (fim === null) erro(`${p}.fim`, 'Horário de fim inválido (HH:MM)');
    const horariosOk = ini !== null && ini < 24 * 60 && fim !== null;
    if (horariosOk && fim! <= ini!) erro(`${p}.fim`, 'O fim do turno é antes do início');
    const duracaoTurno = horariosOk && fim! > ini! ? fim! - ini! : null;
    if (duracaoTurno !== null) janelas.push({ i, dia: t.diaSemana, ini: ini!, fim: fim! });

    if (t.modo === 'HORA_MARCADA') {
      if (t.fichas != null) erro(`${p}.fichas`, 'Na hora marcada o turno tem duração do horário, não fichas');
      if (t.duracaoMin == null || !Number.isInteger(t.duracaoMin) || t.duracaoMin < LIMITES_GRADE.duracaoMin || t.duracaoMin > LIMITES_GRADE.duracaoMax) {
        erro(`${p}.duracaoMin`, `Duração do horário de ${LIMITES_GRADE.duracaoMin} a ${LIMITES_GRADE.duracaoMax} minutos`);
      } else if (duracaoTurno !== null) {
        if (t.duracaoMin > duracaoTurno) erro(`${p}.duracaoMin`, 'A duração do horário é maior que o turno');
        else if (duracaoTurno % t.duracaoMin) aviso(`${p}.duracaoMin`, `Sobram ${duracaoTurno % t.duracaoMin} minutos no fim do turno`);
      }
      if (!Number.isInteger(t.vagasPorHorario) || t.vagasPorHorario < 1 || t.vagasPorHorario > LIMITES_GRADE.vagasPorHorarioMax) {
        erro(`${p}.vagasPorHorario`, `Vagas por horário de 1 a ${LIMITES_GRADE.vagasPorHorarioMax}`);
      }
    } else if (t.modo === 'ORDEM_CHEGADA') {
      if (t.duracaoMin != null) erro(`${p}.duracaoMin`, 'Na ordem de chegada o turno tem fichas, não duração do horário');
      if (t.vagasPorHorario !== 1) erro(`${p}.vagasPorHorario`, 'Na ordem de chegada cada ficha é de uma pessoa');
      const maxFichas = Math.min(LIMITES_GRADE.fichasMax, duracaoTurno ?? LIMITES_GRADE.fichasMax);
      if (t.fichas == null || !Number.isInteger(t.fichas) || t.fichas < 1 || t.fichas > maxFichas) erro(`${p}.fichas`, `Número de fichas de 1 a ${maxFichas}`);
    } else erro(`${p}.modo`, 'Escolha hora marcada ou ordem de chegada');

    const vagas = vagasDoTurno(t);
    const tipos = new Set<string>();
    if (!t.cotas?.length) erro(`${p}.cotas`, 'Escolha pelo menos um tipo de vaga');
    let somaCotas = 0;
    let semTeto = false;
    (t.cotas ?? []).forEach((c, j) => {
      if (!opcoes.tiposAtivos.includes(c.tipo)) erro(`${p}.cotas.${j}.tipo`, 'Tipo de vaga inexistente ou desativado');
      else if (tipos.has(c.tipo)) erro(`${p}.cotas.${j}.tipo`, 'Tipo de vaga repetido no turno');
      tipos.add(c.tipo);
      if (c.cota === null) semTeto = true;
      else if (!Number.isInteger(c.cota) || c.cota < 0) erro(`${p}.cotas.${j}.cota`, 'Cota inválida');
      else if (vagas > 0 && c.cota > vagas) erro(`${p}.cotas.${j}.cota`, `A cota passa das ${vagas} vagas do turno`);
      else somaCotas += c.cota;
    });
    if (vagas > 0 && t.cotas?.length && !semTeto && somaCotas < vagas) aviso(`${p}.cotas`, `As cotas somam ${somaCotas} das ${vagas} vagas: ${vagas - somaCotas} ficam sem uso`);
    if (vagas > 0 && !semTeto && somaCotas > vagas) aviso(`${p}.cotas`, `As cotas somam ${somaCotas} para ${vagas} vagas: os tipos disputam as vagas`);

    const unidades = new Set<string>();
    let reservadas = 0;
    (t.reservas ?? []).forEach((r, j) => {
      if (unidades.has(r.unidadeId)) erro(`${p}.reservas.${j}.unidadeId`, 'Unidade solicitante repetida no turno');
      else if (opcoes.unidadesSolicitantes && !opcoes.unidadesSolicitantes.includes(r.unidadeId)) erro(`${p}.reservas.${j}.unidadeId`, 'Unidade solicitante inexistente ou desativada');
      unidades.add(r.unidadeId);
      if (!Number.isInteger(r.vagas) || r.vagas < 1) erro(`${p}.reservas.${j}.vagas`, 'Reserve pelo menos 1 vaga');
      else reservadas += r.vagas;
    });
    if (vagas > 0 && reservadas > vagas) erro(`${p}.reservas`, `As reservas somam ${reservadas} para ${vagas} vagas do turno`);
  });

  // Turnos sobrepostos no mesmo dia da semana: a mensagem vai no início de cada um.
  for (const a of janelas) {
    const outro = janelas.find((b) => b.i !== a.i && b.dia === a.dia && b.ini < a.fim && a.ini < b.fim);
    if (outro) erro(`turnos.${a.i}.inicio`, `Sobrepõe o turno ${horarioDeMinutos(outro.ini)}–${horarioDeMinutos(outro.fim)} de ${NOMES_DIAS_SEMANA[a.dia]?.toLowerCase() ?? 'mesmo dia'}`);
  }
  return { erros, avisos };
}

// ─── Ações do agendamento ─────────────────────────────────────────────────────

export interface AcoesDoAgendamento {
  confirmar: boolean;
  cancelar: boolean;
  falta: boolean;
  desfazerFalta: boolean;
  chegada: boolean;
  remarcar: boolean;
}

/** O agendamento como as ações o veem. */
export interface AgendamentoParaAcoes {
  situacao: SituacaoAgendamento;
  data: string;
  inicio: Date;
  /** Número da ficha (ordem de chegada); null na hora marcada e no encaixe. */
  ficha?: number | null;
  /**
   * Fim do turno de ordem de chegada na grade do dia (fimDoTurnoDeFichas): da ficha e do encaixe num turno de fichas.
   * Null na hora marcada (e no encaixe nela) ou se o turno não existe mais.
   */
  fimDoTurno?: Date | null;
  /** Atendimento aberto pela chegada (encounters.appointment_id). */
  temAtendimento?: boolean;
  /** Há agendamento novo ligado a este (rescheduled_from_id) numa situação que ocupa a vaga. */
  remarcacaoAtiva?: boolean;
  /**
   * Agendamento da regulação (canal REGULACAO, ou a remarcação de um deles feita pela agenda) que a solicitação não
   * acompanha mais: nenhuma solicitação AGENDADA aponta para ele nem para um anterior dele na cadeia das remarcações (a
   * regulação lançou a falta ou desmarcou, e a solicitação voltou a autorizada). Quem agenda de novo é a regulação: a
   * agenda não o remarca nem desfaz a falta dele.
   */
  foraDaSolicitacao?: boolean;
}

/**
 * A falta se lança depois do horário (hora marcada e o encaixe nela) ou, na ficha e no encaixe de um turno de fichas,
 * depois do fim do turno (a pessoa pega ficha enquanto o turno corre); a ficha sem o turno na grade, só depois do dia.
 * A baixa de faltas do dia usa a mesma regra.
 */
export function faltaPodeSerLancada(a: Pick<AgendamentoParaAcoes, 'data' | 'inicio' | 'ficha' | 'fimDoTurno'>, agora: Date, hoje: string): boolean {
  if (a.fimDoTurno) return a.fimDoTurno <= agora;
  return a.ficha == null ? a.inicio <= agora : a.data < hoje;
}

/**
 * O fim do turno de ordem de chegada do agendamento na grade do dia: o da ficha (pela vaga) e o do encaixe que cai num
 * turno de fichas (a falta dos dois só se lança depois dele: faltaPodeSerLancada). Null na hora marcada, no encaixe
 * dela e quando o turno não existe mais.
 */
export function fimDoTurnoDeFichas(dia: DiaGerado, a: { inicio: Date; ficha: number | null; encaixe: boolean }, fuso: string): Date | null {
  if (a.ficha !== null) return dia.vagas.find((v) => v.ficha !== null && v.inicio.getTime() === a.inicio.getTime())?.fimDoTurno ?? null;
  if (!a.encaixe) return null;
  const turno = turnoDoInstante(dia, a.inicio, fuso);
  const t = turno !== null ? dia.versao!.turnos[turno]! : null;
  return t && t.fichas != null ? instanteLocal(dia.data, t.fim, fuso) : null;
}

/**
 * O que a equipe pode fazer com o agendamento agora: confirmar (agendado, de hoje em diante), cancelar (agendado ou
 * confirmado, de hoje em diante; o do passado é falta), lançar a falta (faltaPodeSerLancada), desfazer a falta (até
 * DIAS_PARA_DESFAZER_FALTA dias depois, sem atendimento e sem remarcação ativa), registrar a chegada (só no dia) e
 * remarcar (agendado ou confirmado de hoje em diante, ou o que faltou e ainda não tem remarcação ativa: a nova marcação
 * fica ligada a ele). Com a remarcação ativa, o faltoso não volta a valer nem se remarca de novo: seriam dois horários
 * para a mesma consulta (e duas marcações para a mesma solicitação da regulação). O agendamento da regulação que a
 * solicitação não acompanha mais (foraDaSolicitacao) também não: a regulação agenda de novo.
 */
export function acoesDoAgendamento(a: AgendamentoParaAcoes, agora: Date, hoje: string): AcoesDoAgendamento {
  const ativo = SITUACOES_ATIVAS.includes(a.situacao);
  return {
    confirmar: a.situacao === 'AGENDADO' && a.data >= hoje,
    cancelar: ativo && a.data >= hoje,
    falta: ativo && faltaPodeSerLancada(a, agora, hoje),
    desfazerFalta: a.situacao === 'FALTOU' && !a.temAtendimento && !a.remarcacaoAtiva && !a.foraDaSolicitacao && diasEntre(a.data, hoje) <= DIAS_PARA_DESFAZER_FALTA,
    chegada: ativo && a.data === hoje,
    remarcar: !a.foraDaSolicitacao && ((ativo && a.data >= hoje) || (a.situacao === 'FALTOU' && !a.remarcacaoAtiva)),
  };
}

// ─── Tipos de vaga e unidades solicitantes ────────────────────────────────────

/** Código do tipo de vaga a partir do rótulo ("Exame preventivo" → "EXAME_PREVENTIVO"): maiúsculas sem acento, até 30. */
export function codigoTipoVaga(rotulo: string): string {
  const base = rotulo
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30)
    .replace(/_+$/g, '');
  return /^[A-Z]/.test(base) ? base : `T_${base}`.slice(0, 30);
}

/** O código serve para slot_types.code (CHECK slot_types_codigo). */
export function codigoTipoVagaValido(codigo: string): boolean {
  return /^[A-Z][A-Z0-9_]{1,29}$/.test(codigo);
}

/**
 * CNES provisório da unidade solicitante externa sem número conhecido: "X" e 6 dígitos (X000001). units.cnes é
 * obrigatório e único, e o 0000000 (CNES_PENDENTE) é da unidade própria sem CNES; o provisório não passa em
 * isValidCnes, não casa com a importação do CNES e só é aceito em unidade externa (CHECK units_cnes_provisorio).
 */
export const PREFIXO_CNES_PROVISORIO = 'X';
export function cnesProvisorio(sequencia: number): string {
  return `${PREFIXO_CNES_PROVISORIO}${String(sequencia).padStart(6, '0')}`;
}
export function isCnesProvisorio(cnes: string | null | undefined): boolean {
  return typeof cnes === 'string' && /^X\d{6}$/.test(cnes);
}

// ─── Telefones para avisar ────────────────────────────────────────────────────

/** Os telefones de contato da pessoa, sem repetir (celular, fixo e de recado), para a lista de quem avisar. */
export function telefonesParaAvisar(p: { phone?: string | null; landlinePhone?: string | null; messagePhone?: string | null }): string[] {
  const out: string[] = [];
  for (const t of [p.phone, p.landlinePhone, p.messagePhone]) {
    const d = (t ?? '').replace(/\D/g, '');
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}
