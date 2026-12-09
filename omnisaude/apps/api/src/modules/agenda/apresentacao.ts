import {
  acoesDoAgendamento,
  ageInYears,
  cboLabel,
  localDateString,
  MOTIVOS_FECHAMENTO,
  modosDaGrade,
  rotuloDaVaga,
  SITUACOES_QUE_OCUPAM,
  vagasDoTurno,
  versaoVigente,
  zonedParts,
  type AcoesDoAgendamento,
  type AgendaRef,
  type BloqueioDto,
  type CanalAgendamento,
  type DetalheAgenda,
  type EscopoBloqueio,
  type FeriadoDto,
  type ItemAgendamento,
  type PacienteRef,
  type ProfissionalRef,
  type ResumoAgenda,
  type SituacaoAgendamento,
  type TipoBloqueio,
  type UnidadeAgendaRef,
  type UsuarioRef,
  type VersaoDetalhe,
  type VigenciaRef,
} from '@omnisaude/shared';
import type { AgendaCarregada, Db, VersaoCarregada } from './vagas.service';

/**
 * As respostas da agenda (agenda-api.ts) a partir do que o banco guarda. As listas trazem a pessoa sem CPF nem telefones
 * (PacienteRef), e o que é de outra pessoa ou de outra unidade só aparece pelo id e pelo nome.
 */

const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const hora = (d: Date, fuso: string) => {
  const p = zonedParts(d, fuso);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};

/** Nome social, se houver, senão o civil. */
export const nomeDe = (p: { name: string; socialName?: string | null }) => p.socialName ?? p.name;

export function unidadeRef(u: { id: string; cnes: string; name: string; external: boolean }): UnidadeAgendaRef {
  return { id: u.id, cnes: u.cnes.trim(), nome: u.name, externa: u.external };
}

/** Os usuários (autor, quem descartou, quem encerrou) pelo id: o nome social, se houver. */
export async function carregarUsuarios(db: Db, ids: readonly (string | null | undefined)[]): Promise<Map<string, UsuarioRef>> {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unicos.length) return new Map();
  const rows = await db.user.findMany({ where: { id: { in: unicos } }, select: { id: true, name: true, socialName: true } });
  return new Map(rows.map((u) => [u.id, { id: u.id, nome: nomeDe(u) }]));
}

const usuario = (usuarios: ReadonlyMap<string, UsuarioRef>, id: string | null | undefined): UsuarioRef | null => (id ? (usuarios.get(id) ?? { id, nome: '' }) : null);

export function agendaRef(a: { id: string; codigo: number; nome: string }): AgendaRef {
  return { id: a.id, codigo: a.codigo, nome: a.nome };
}

export function profissionalRef(a: AgendaCarregada): ProfissionalRef {
  return { id: a.profissionalId, nome: a.profissional ? nomeDe(a.profissional) : '', ativo: a.profissionalAtivo };
}

function vigenciaRef(v: VersaoCarregada): VigenciaRef {
  return { versaoId: v.id, numero: v.numero, de: v.vigenciaDe, ate: v.vigenciaAte, modos: modosDaGrade(v.turnos) };
}

/** Vagas por semana de uma versão (soma das vagas dos turnos). */
export const vagasPorSemana = (v: { turnos: readonly Parameters<typeof vagasDoTurno>[0][] } | null) => (v ? v.turnos.reduce((s, t) => s + vagasDoTurno(t), 0) : 0);

/** Por que a agenda não oferece vagas (null: oferece). */
export function motivoSemVagas(a: AgendaCarregada, hoje: string): string | null {
  if (!a.ativa) return MOTIVOS_FECHAMENTO.AGENDA_ENCERRADA;
  if (!a.profissionalAtivo) return `${MOTIVOS_FECHAMENTO.PROFISSIONAL_INATIVO} ou sem lotação ativa na unidade`;
  if (!a.versoes.some((v) => !v.descartada && (v.vigenciaAte === null || v.vigenciaAte >= hoje))) return 'Sem grade em vigor nem futura';
  return null;
}

export function resumoAgenda(a: AgendaCarregada, hoje: string): ResumoAgenda {
  const vigente = versaoVigente(a.versoes, hoje);
  const proxima = a.versoes.filter((v) => !v.descartada && v.vigenciaDe > hoje).sort((x, y) => x.vigenciaDe.localeCompare(y.vigenciaDe))[0] ?? null;
  const motivo = motivoSemVagas(a, hoje);
  return {
    ...agendaRef(a),
    unidade: unidadeRef(a.unidade),
    profissional: profissionalRef(a),
    cbo: a.cbo,
    ocupacao: cboLabel(a.cbo) ?? null,
    situacao: a.ativa ? 'ATIVA' : 'ENCERRADA',
    vigente: vigente ? vigenciaRef(vigente) : null,
    proxima: proxima ? vigenciaRef(proxima) : null,
    vagasPorSemana: vagasPorSemana(vigente),
    horizonteDias: a.horizonteDias,
    encaixesPorDia: a.encaixesPorDia,
    ofereceVagas: motivo === null,
    motivoSemVagas: motivo,
    codigoLegado: a.codigoLegado,
  };
}

export function versaoDetalhe(v: VersaoCarregada, usuarios: ReadonlyMap<string, UsuarioRef>): VersaoDetalhe {
  return {
    id: v.id,
    numero: v.numero,
    vigenciaDe: v.vigenciaDe,
    vigenciaAte: v.vigenciaAte,
    modos: modosDaGrade(v.turnos),
    motivo: v.motivo,
    criadaPor: usuario(usuarios, v.criadaPor),
    criadaEm: v.criadaEm.toISOString(),
    descartadaEm: v.descartadaEm?.toISOString() ?? null,
    descartadaPor: usuario(usuarios, v.descartadaPor),
    turnos: v.turnos.map((t) => ({ ...t, id: t.id, cotas: [...t.cotas], reservas: [...t.reservas], vagas: vagasDoTurno(t) })),
    vagasPorSemana: vagasPorSemana(v),
  };
}

/** Os autores que o detalhe da agenda mostra (para carregar os nomes de uma vez). */
export const autoresDaAgenda = (a: AgendaCarregada) => [a.criadaPor, a.encerradaPor, ...a.versoes.flatMap((v) => [v.criadaPor, v.descartadaPor])];

export function detalheAgenda(a: AgendaCarregada, hoje: string, usuarios: ReadonlyMap<string, UsuarioRef>): DetalheAgenda {
  return {
    ...resumoAgenda(a, hoje),
    orientacoes: a.orientacoes,
    criadaPor: usuario(usuarios, a.criadaPor),
    criadaEm: a.criadaEm.toISOString(),
    encerramento: a.encerradaEm ? { em: a.encerradaEm.toISOString(), por: usuario(usuarios, a.encerradaPor), motivo: a.motivoEncerramento ?? '' } : null,
    versoes: [...a.versoes].sort((x, y) => y.numero - x.numero).map((v) => versaoDetalhe(v, usuarios)),
  };
}

// ─── Agendamentos ─────────────────────────────────────────────────────────────

const INCLUDE_ITEM = {
  schedule: { select: { id: true, code: true, name: true, cbo: true, professionalId: true, unit: { select: { id: true, cnes: true, name: true, external: true } } } },
  requestingUnit: { select: { id: true, cnes: true, name: true, external: true } },
  patient: { select: { id: true, name: true, socialName: true, cns: true, birthDate: true, sex: true, deceasedAt: true, legacyCode: true } },
  slotType: { select: { code: true, label: true } },
  encounter: { select: { id: true } },
  rescheduledTo: { select: { id: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' } },
} as const;

/**
 * Dos agendamentos pedidos, os da regulação que a solicitação não acompanha mais (AcoesDoAgendamento.foraDaSolicitacao):
 * na cadeia das remarcações (ele e os anteriores, pelo rescheduled_from_id) há um marcado pela regulação, e nenhuma
 * solicitação AGENDADA aponta para um deles. A remarcação feita pela agenda (recepção, WhatsApp, lote) segue da
 * regulação: a solicitação a acompanha pela cadeia até voltar a autorizada (falta ou cancelamento) ou a regulação agendar
 * outro horário.
 */
export async function foraDasSolicitacoes(db: Db, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE cadeia AS (
      SELECT a.id AS origem, a.id, a.rescheduled_from_id, a.channel, 0 AS passo FROM appointments a WHERE a.id = ANY(${[...new Set(ids)]}::uuid[])
      UNION ALL
      SELECT c.origem, p.id, p.rescheduled_from_id, p.channel, c.passo + 1 FROM cadeia c JOIN appointments p ON p.id = c.rescheduled_from_id WHERE c.passo < 50
    )
    SELECT c.origem::text AS id FROM cadeia c GROUP BY c.origem
    HAVING bool_or(c.channel = 'REGULACAO')
       AND NOT EXISTS (SELECT 1 FROM regulation_requests r JOIN cadeia c2 ON c2.id = r.appointment_id WHERE c2.origem = c.origem AND r.status = 'AGENDADA')`;
  return new Set(rows.map((r) => r.id));
}

/**
 * Os agendamentos como as listas os mostram (ItemAgendamento), pelo id, na ordem pedida. `fimDoTurno` dá o fim do turno
 * da ficha na grade do dia (a falta da ficha só se lança depois dele; sem ele, só depois do dia); sem agenda.marcar, as
 * ações vêm todas falsas.
 */
export async function itensDeAgendamento(db: Db, ids: readonly string[], opcoes: { fuso: string; agora: Date; podeMarcar: boolean; fimDoTurno?: ReadonlyMap<string, Date | null> }): Promise<ItemAgendamento[]> {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return [];
  const rows = await db.appointment.findMany({ where: { id: { in: unicos } }, include: INCLUDE_ITEM });
  const profissionais = [...new Set(rows.map((r) => r.professionalId))];
  const [usuarios, lotacoes, prontuarios, foraDaRegulacao] = await Promise.all([
    db.user.findMany({ where: { id: { in: profissionais } }, select: { id: true, name: true, socialName: true, active: true } }),
    db.userAssignment.findMany({ where: { userId: { in: profissionais }, active: true, unitId: { in: [...new Set(rows.map((r) => r.unitId))] } }, select: { userId: true, unitId: true } }),
    db.patientRecord.findMany({
      where: { patientId: { in: [...new Set(rows.map((r) => r.patientId))] }, unitId: { in: [...new Set(rows.map((r) => r.unitId))] } },
      orderBy: [{ createdAt: 'asc' }, { number: 'asc' }],
      select: { patientId: true, unitId: true, number: true },
    }),
    foraDasSolicitacoes(
      db,
      rows.map((r) => r.id),
    ),
  ]);
  const usuario = new Map(usuarios.map((u) => [u.id, u]));
  const lotado = new Set(lotacoes.map((l) => `${l.userId}|${l.unitId}`));
  const prontuario = new Map<string, string>();
  for (const p of prontuarios) if (!prontuario.has(`${p.patientId}|${p.unitId}`)) prontuario.set(`${p.patientId}|${p.unitId}`, p.number);
  const hoje = localDateString(opcoes.agora, opcoes.fuso);
  const porId = new Map(
    rows.map((r) => {
      const data = dataTexto(r.date);
      const u = usuario.get(r.professionalId);
      const remarcacaoAtiva = r.rescheduledTo.some((x) => SITUACOES_QUE_OCUPAM.includes(x.status as SituacaoAgendamento));
      const acoes: AcoesDoAgendamento = opcoes.podeMarcar
        ? acoesDoAgendamento(
            {
              situacao: r.status as SituacaoAgendamento,
              data,
              inicio: r.startsAt,
              ficha: r.ticket,
              fimDoTurno: opcoes.fimDoTurno?.get(r.id) ?? null,
              temAtendimento: !!r.encounter,
              remarcacaoAtiva,
              foraDaSolicitacao: foraDaRegulacao.has(r.id),
            },
            opcoes.agora,
            hoje,
          )
        : { confirmar: false, cancelar: false, falta: false, desfazerFalta: false, chegada: false, remarcar: false };
      const item: ItemAgendamento = {
        id: r.id,
        codigo: r.code,
        data,
        inicio: r.startsAt.toISOString(),
        fim: r.endsAt.toISOString(),
        rotulo: rotuloDaVaga({ inicio: r.startsAt, ficha: r.ticket }, opcoes.fuso),
        posicao: r.seat,
        ficha: r.ticket,
        agenda: { id: r.schedule.id, codigo: r.schedule.code, nome: r.schedule.name },
        profissional: { id: r.professionalId, nome: u ? nomeDe(u) : '', ativo: !!u?.active && lotado.has(`${r.professionalId}|${r.unitId}`) },
        cbo: r.schedule.cbo,
        unidade: unidadeRef(r.schedule.unit),
        solicitante: unidadeRef(r.requestingUnit),
        paciente: pacienteRef(r.patient, prontuario.get(`${r.patientId}|${r.unitId}`) ?? null, opcoes.agora),
        tipo: { codigo: r.slotType.code, rotulo: r.slotType.label },
        situacao: r.status as SituacaoAgendamento,
        canal: r.channel as CanalAgendamento,
        encaixe: r.extra,
        confirmadoEm: r.confirmedAt?.toISOString() ?? null,
        canalConfirmacao: (r.confirmationChannel as CanalAgendamento | null) ?? null,
        chegadaEm: r.arrivedAt?.toISOString() ?? null,
        atendimentoId: r.encounter?.id ?? null,
        remarcadoDeId: r.rescheduledFromId,
        remarcadoParaId: r.rescheduledTo[0]?.id ?? null,
        observacao: r.notes,
        acoes,
      };
      return [r.id, item] as const;
    }),
  );
  return ids.map((id) => porId.get(id)).filter((x): x is ItemAgendamento => !!x);
}

export function pacienteRef(
  p: { id: string; name: string; socialName: string | null; cns: string | null; birthDate: Date; sex: string; deceasedAt: Date | null; legacyCode: string | null },
  prontuario: string | null,
  agora: Date,
): PacienteRef {
  return {
    id: p.id,
    nome: nomeDe(p),
    cns: p.cns,
    nascimento: dataTexto(p.birthDate),
    idade: ageInYears(p.birthDate, agora),
    sexo: p.sex,
    falecidoEm: p.deceasedAt ? dataTexto(p.deceasedAt) : null,
    codigoLegado: p.legacyCode,
    prontuario,
  };
}

// ─── Feriados e bloqueios ─────────────────────────────────────────────────────

export function feriadoDto(
  f: {
    id: string;
    date: Date;
    name: string;
    scope: string;
    kind: string;
    closes: boolean;
    recurring: boolean;
    createdBy: string;
    createdAt: Date;
    unit: { id: string; cnes: string; name: string; external: boolean } | null;
  },
  usuarios: ReadonlyMap<string, UsuarioRef>,
  data?: string,
): FeriadoDto {
  return {
    id: f.id,
    data: data ?? dataTexto(f.date),
    nome: f.name,
    abrangencia: f.scope as FeriadoDto['abrangencia'],
    tipo: f.kind as FeriadoDto['tipo'],
    fecha: f.kind === 'FERIADO' || f.closes,
    unidade: f.unit ? unidadeRef(f.unit) : null,
    recorrente: f.recurring,
    criadoPor: usuario(usuarios, f.createdBy),
    criadoEm: f.createdAt.toISOString(),
  };
}

export interface BloqueioCompleto {
  id: string;
  scope: string;
  kind: string;
  scheduleId: string | null;
  professionalId: string | null;
  unitId: string;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  reason: string;
  createdBy: string;
  createdAt: Date;
  updatedBy: string | null;
  updatedAt: Date | null;
  undoneBy: string | null;
  undoneAt: Date | null;
  undoReason: string | null;
  unit: { id: string; cnes: string; name: string; external: boolean };
  schedule: { id: string; code: number; name: string } | null;
}

export const INCLUDE_BLOQUEIO = {
  unit: { select: { id: true, cnes: true, name: true, external: true } },
  schedule: { select: { id: true, code: true, name: true } },
} as const;

/** O período do bloqueio como a tela o mostra: o primeiro e o último dia e, sem dia inteiro, as horas ("24:00" à meia-noite). */
export function periodoDoBloqueio(b: { startsAt: Date; endsAt: Date; allDay: boolean }, fuso: string) {
  const de = localDateString(b.startsAt, fuso);
  const ate = localDateString(new Date(b.endsAt.getTime() - 1), fuso);
  const horaFim = hora(b.endsAt, fuso);
  return {
    de,
    ate,
    horaInicio: b.allDay ? null : hora(b.startsAt, fuso),
    horaFim: b.allDay ? null : localDateString(b.endsAt, fuso) !== ate && horaFim === '00:00' ? '24:00' : horaFim,
  };
}

export function bloqueioDto(b: BloqueioCompleto, fuso: string, usuarios: ReadonlyMap<string, UsuarioRef>, profissionais: ReadonlyMap<string, ProfissionalRef>): BloqueioDto {
  return {
    id: b.id,
    escopo: b.scope as EscopoBloqueio,
    tipo: b.kind as TipoBloqueio,
    agenda: b.schedule ? { id: b.schedule.id, codigo: b.schedule.code, nome: b.schedule.name } : null,
    profissional: b.professionalId ? (profissionais.get(b.professionalId) ?? { id: b.professionalId, nome: '', ativo: false }) : null,
    unidade: unidadeRef(b.unit),
    diaInteiro: b.allDay,
    ...periodoDoBloqueio(b, fuso),
    inicio: b.startsAt.toISOString(),
    fim: b.endsAt.toISOString(),
    motivo: b.reason,
    situacao: b.undoneAt ? 'DESFEITO' : 'VIGENTE',
    criadoPor: usuario(usuarios, b.createdBy),
    criadoEm: b.createdAt.toISOString(),
    alteradoPor: usuario(usuarios, b.updatedBy),
    alteradoEm: b.updatedAt?.toISOString() ?? null,
    desfeitoPor: usuario(usuarios, b.undoneBy),
    desfeitoEm: b.undoneAt?.toISOString() ?? null,
    motivoDesfazer: b.undoReason,
  };
}

/** Os profissionais dos bloqueios (ProfissionalRef: ativo com lotação ativa na unidade do bloqueio). */
export async function profissionaisDosBloqueios(db: Db, bloqueios: readonly { professionalId: string | null; unitId: string }[]): Promise<Map<string, ProfissionalRef>> {
  const ids = [...new Set(bloqueios.map((b) => b.professionalId).filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const [usuarios, lotacoes] = await Promise.all([
    db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, socialName: true, active: true } }),
    db.userAssignment.findMany({ where: { userId: { in: ids }, active: true, unitId: { in: [...new Set(bloqueios.map((b) => b.unitId))] } }, select: { userId: true } }),
  ]);
  const lotado = new Set(lotacoes.map((l) => l.userId));
  return new Map(usuarios.map((u) => [u.id, { id: u.id, nome: nomeDe(u), ativo: u.active && lotado.has(u.id) }]));
}
