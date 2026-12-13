import { HttpStatus, Injectable } from '@nestjs/common';
import type { TenantClient, TenantPrisma } from '@omnisaude/database';
import {
  afetadosDoDia,
  conferirMarcacao,
  datasDoPeriodo,
  dentroDoHorizonte,
  ERROS_AGENDA,
  fechamentosDoDia,
  feriadosNoDia,
  fimDoTurnoDeFichas,
  gerarDia,
  instanteLocal,
  janelaDoTurno,
  localDateString,
  modoDoTurno,
  modosDaGrade,
  MOTIVOS_FECHAMENTO,
  ocuparVagas,
  ordenarVagasLivres,
  reservasDoDia,
  rotuloDaVaga,
  SITUACOES_ATIVAS,
  SITUACOES_QUE_OCUPAM,
  somarDias,
  TIPOS_AUSENCIA,
  TIPOS_BLOQUEIO,
  usoDosTurnos,
  type AgendamentoDoDia,
  type BloqueioVigente,
  type DiaGerado,
  type DiasDaAgenda,
  type EscopoBloqueio,
  type FechamentoDto,
  type FeriadoCadastrado,
  type ItemAgendamento,
  type MotivoAfetado,
  type SituacaoAgendamento,
  type TipoBloqueio,
  type TurnoDaGrade,
  type VagaLivre,
  type VagasDoDia,
  type VersaoDaGrade,
} from '@omnisaude/shared';
import { DomainError, notFound } from '../../core/errors';
import { itensDeAgendamento, resumoAgenda, unidadeRef } from './apresentacao';

/** O cliente do banco da instituição ou a transação aberta nele. */
export type Db = TenantPrisma.TransactionClient;

/** A versão da grade como o banco a guarda, com o que as telas mostram. */
export interface VersaoCarregada extends VersaoDaGrade {
  id: string;
  numero: number;
  turnos: (TurnoDaGrade & { id: string })[];
  motivo: string | null;
  criadaPor: string | null;
  criadaEm: Date;
  descartadaEm: Date | null;
  descartadaPor: string | null;
}

/** A agenda com as versões, o profissional e a unidade: tudo o que a conta das vagas precisa. */
export interface AgendaCarregada {
  id: string;
  codigo: number;
  nome: string;
  unidadeId: string;
  profissionalId: string;
  cbo: string;
  horizonteDias: number;
  encaixesPorDia: number | null;
  orientacoes: string | null;
  ativa: boolean;
  encerradaEm: Date | null;
  encerradaPor: string | null;
  motivoEncerramento: string | null;
  /** A data do encerramento no fuso da instituição: dela em diante o dia fecha (AGENDA_ENCERRADA). */
  encerradaAPartirDe: string | null;
  criadaPor: string | null;
  criadaEm: Date;
  codigoLegado: string | null;
  /** Da mais antiga para a mais nova (as descartadas também, marcadas). */
  versoes: VersaoCarregada[];
  /** Usuário ativo com lotação ativa na unidade da agenda. */
  profissionalAtivo: boolean;
  unidade: { id: string; cnes: string; name: string; external: boolean };
  profissional: { id: string; name: string; socialName: string | null; active: boolean } | null;
}

/** Os feriados cadastrados e os bloqueios que valem num período (os fechamentos de cada dia saem deles). */
export interface FechamentosCarregados {
  feriados: FeriadoCadastrado[];
  bloqueios: BloqueioVigente[];
}

/** A linha do dia (schedule_days), lida com a trava. */
export interface LinhaDoDia {
  id: string;
  agendaId: string;
  data: string;
  versaoId: string | null;
  capacidade: number;
  bloqueadas: number;
  oferecidas: number;
  motivo: string | null;
  origem: string;
}

/** Agendado afetado, com a agenda, a data e de onde veio o fechamento. */
export interface AfetadoCalculado {
  id: string;
  agendaId: string;
  data: string;
  inicio: Date;
  motivo: MotivoAfetado;
  descricao: string;
  /** O bloqueio ou o feriado cadastrado que fecha a vaga (null: grade, vigência ou feriado nacional). */
  origemId: string | null;
  /** Fim do turno da ficha na grade do dia (a falta da ficha só se lança depois dele). */
  fimDoTurno: Date | null;
}

/** A vaga livre (VagaLivre) com o que a API usa por dentro: a agenda, o início e o fim da vaga e o fim do turno. */
export interface VagaLivreCalculada extends VagaLivre {
  agendaId: string;
  inicioData: Date;
  fimData: Date;
  fimDoTurno: Date;
  turnoId: string | null;
}

/** A marcação que esbarrou num índice único (o appointments_vaga_ocupada: outro pedido levou a vaga ao mesmo tempo). */
export function esbarrouNaVaga(err: unknown): boolean {
  const e = err as { code?: string; meta?: { driverAdapterError?: { cause?: { originalCode?: string; code?: string } } } } | null;
  const c = e?.meta?.driverAdapterError?.cause;
  return e?.code === 'P2002' || c?.originalCode === '23505' || c?.code === '23505';
}

/** Agendamento do dia com a agenda e a data (a conta das vagas e a dos afetados). */
export interface AgendamentoDaAgenda extends AgendamentoDoDia {
  agendaId: string;
  data: string;
}

const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const maior = (a: string, b: string) => (a > b ? a : b);
const menor = (a: string, b: string) => (a < b ? a : b);

const INCLUDE_AGENDA = {
  unit: { select: { id: true, cnes: true, name: true, external: true } },
  versions: {
    orderBy: { number: 'asc' },
    include: {
      rules: {
        orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
        include: { quotas: { include: { type: { select: { sortOrder: true } } } }, requesters: { orderBy: { quota: 'desc' } } },
      },
    },
  },
} satisfies TenantPrisma.ScheduleInclude;

type ScheduleComVersoes = TenantPrisma.ScheduleGetPayload<{ include: typeof INCLUDE_AGENDA }>;

/** O turno gravado (schedule_rules com as cotas e as reservas) como a regra o vê. */
export function turnoDoBanco(r: ScheduleComVersoes['versions'][number]['rules'][number]): TurnoDaGrade & { id: string } {
  return {
    id: r.id,
    diaSemana: r.weekday,
    inicio: r.startTime.trim(),
    fim: r.endTime.trim(),
    modo: modoDoTurno({ fichas: r.tickets }),
    duracaoMin: r.slotMinutes,
    vagasPorHorario: r.capacity,
    fichas: r.tickets,
    cotas: [...r.quotas].sort((a, b) => a.type.sortOrder - b.type.sortOrder || a.slotType.localeCompare(b.slotType)).map((q) => ({ tipo: q.slotType, cota: q.quota })),
    reservas: r.requesters.map((x) => ({ unidadeId: x.requestingUnitId, vagas: x.quota })),
  };
}

/**
 * As vagas da agenda: a linha do dia (garantir, travar e recalcular de hoje em diante), o dia montado pela grade em vigor
 * com os fechamentos (gerarDia), os agendados afetados e o "próximo horário livre". As regras são as de
 * @omnisaude/shared (agenda.ts); aqui ficam a leitura do banco e as travas, na ordem de docs/AGENDA.md (seção 4):
 * a agenda, a pessoa, os agendamentos, os dias em ordem crescente de (agenda, data) e a lista de espera.
 */
@Injectable()
export class VagasService {
  /** Data de hoje no fuso da instituição. */
  hoje(fuso: string, agora: Date = new Date()): string {
    return localDateString(agora, fuso);
  }

  // ─── Travas ─────────────────────────────────────────────────────────────────

  /** Trava a agenda (versão nova, encerrar, reabrir, alterar): FOR NO KEY UPDATE, a mesma do gatilho das versões. */
  async travarAgenda(tx: Db, agendaId: string): Promise<void> {
    const linhas = await tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM schedules WHERE id = ${agendaId}::uuid FOR NO KEY UPDATE`;
    if (!linhas.length) throw notFound('Agenda');
  }

  /**
   * Trava a pessoa (FOR SHARE) e relê o óbito e a unificação: o registro do óbito e a unificação mudam a pessoa antes de
   * ler os agendamentos dela, e a trava faz um esperar o outro (a marcação vê o óbito, ou o óbito vê a marcação).
   */
  async travarPessoa(tx: Db, pacienteId: string): Promise<void> {
    const [p] = await tx.$queryRaw<{ deceased_at: Date | null; merged_into_id: string | null }[]>`
      SELECT deceased_at, merged_into_id::text AS merged_into_id FROM patients WHERE id = ${pacienteId}::uuid FOR SHARE`;
    if (!p) throw notFound('Paciente');
    if (p.merged_into_id) throw new DomainError('PACIENTE_UNIFICADO', ERROS_AGENDA.PACIENTE_UNIFICADO.mensagem, HttpStatus.CONFLICT, { mergedIntoId: p.merged_into_id });
    if (p.deceased_at) {
      const data = dataTexto(p.deceased_at).split('-').reverse().join('/');
      throw new DomainError('PACIENTE_FALECIDO', `${ERROS_AGENDA.PACIENTE_FALECIDO.mensagem} em ${data}: a pessoa não recebe agendamento`, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  /**
   * A trava da pessoa de quem abre, liga ou cancela atendimento (a chegada, a chegada tardia, o acolhimento, o registro
   * com data passada, cancelar e desfazer a chegada, a internação): FOR NO KEY UPDATE, para que dois pedidos da mesma
   * pessoa não leiam os atendimentos abertos (ou as internações ativas) ao mesmo tempo (docs/ATENDIMENTO.md, seção 5.8).
   * Com `dia` (quem abre ou liga), relê a unificação (409 PACIENTE_UNIFICADO) e o óbito: a pessoa falecida só tem
   * atendimento antes do dia do óbito (422 PACIENTE_FALECIDO). Sem `dia` (o cancelamento e a internação), só trava.
   */
  async travarPessoaDoAtendimento(tx: Db, pacienteId: string, dia: string | null): Promise<void> {
    const [p] = await tx.$queryRaw<{ deceased_at: Date | null; merged_into_id: string | null }[]>`
      SELECT deceased_at, merged_into_id::text AS merged_into_id FROM patients WHERE id = ${pacienteId}::uuid FOR NO KEY UPDATE`;
    if (!p) throw notFound('Paciente');
    if (dia === null) return;
    if (p.merged_into_id) throw new DomainError('PACIENTE_UNIFICADO', ERROS_AGENDA.PACIENTE_UNIFICADO.mensagem, HttpStatus.CONFLICT, { mergedIntoId: p.merged_into_id });
    if (p.deceased_at && dataTexto(p.deceased_at) <= dia) {
      const data = dataTexto(p.deceased_at).split('-').reverse().join('/');
      throw new DomainError('PACIENTE_FALECIDO', `${ERROS_AGENDA.PACIENTE_FALECIDO.mensagem} em ${data}: sem atendimento a partir desse dia`, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  /** Trava a linha de um dia (FOR UPDATE); null se ela não existe (garantirDia antes). */
  async travarDia(tx: Db, agendaId: string, data: string): Promise<LinhaDoDia | null> {
    const [linha] = await this.travarDias(tx, [{ agendaId, data }]);
    return linha ?? null;
  }

  /** Trava as linhas dos dias em ordem crescente de (agenda, data), o que evita o impasse entre dois pedidos. */
  async travarDias(tx: Db, dias: readonly { agendaId: string; data: string }[]): Promise<LinhaDoDia[]> {
    if (!dias.length) return [];
    const ordenados = [...dias].sort((a, b) => a.agendaId.localeCompare(b.agendaId) || a.data.localeCompare(b.data));
    const linhas = await tx.$queryRaw<LinhaBruta[]>`
      SELECT d.id::text AS id, d.schedule_id::text AS agenda_id, d.date::text AS data, d.version_id::text AS versao_id, d.capacity, d.blocked, d.offered,
             d.closed_reason, d.source
        FROM schedule_days d
        JOIN unnest(${ordenados.map((d) => d.agendaId)}::uuid[], ${ordenados.map((d) => d.data)}::date[]) AS p(agenda_id, data)
          ON d.schedule_id = p.agenda_id AND d.date = p.data
       ORDER BY d.schedule_id, d.date
         FOR UPDATE OF d`;
    return linhas.map(linhaDoBanco);
  }

  // ─── Leitura ────────────────────────────────────────────────────────────────

  /** As agendas com as versões (e os turnos, cotas e reservas), o profissional e a unidade. */
  async carregarAgendas(db: Db, where: TenantPrisma.ScheduleWhereInput, fuso: string): Promise<AgendaCarregada[]> {
    const rows = await db.schedule.findMany({ where, include: INCLUDE_AGENDA, orderBy: [{ name: 'asc' }, { code: 'asc' }] });
    if (!rows.length) return [];
    const profissionais = [...new Set(rows.map((r) => r.professionalId))];
    const [usuarios, lotacoes] = await Promise.all([
      db.user.findMany({ where: { id: { in: profissionais } }, select: { id: true, name: true, socialName: true, active: true } }),
      db.userAssignment.findMany({ where: { userId: { in: profissionais }, active: true, unitId: { in: [...new Set(rows.map((r) => r.unitId))] } }, select: { userId: true, unitId: true } }),
    ]);
    const usuario = new Map(usuarios.map((u) => [u.id, u]));
    const lotado = new Set(lotacoes.map((l) => `${l.userId}|${l.unitId}`));
    return rows.map((s) => {
      const u = usuario.get(s.professionalId) ?? null;
      return {
        id: s.id,
        codigo: s.code,
        nome: s.name,
        unidadeId: s.unitId,
        profissionalId: s.professionalId,
        cbo: s.cbo,
        horizonteDias: s.bookingHorizonDays,
        encaixesPorDia: s.extrasPerDay,
        orientacoes: s.instructions,
        ativa: s.active,
        encerradaEm: s.closedAt,
        encerradaPor: s.closedBy,
        motivoEncerramento: s.closeReason,
        encerradaAPartirDe: !s.active && s.closedAt ? localDateString(s.closedAt, fuso) : null,
        criadaPor: s.createdBy,
        criadaEm: s.createdAt,
        codigoLegado: s.legacyCode,
        versoes: s.versions.map((v) => ({
          id: v.id,
          numero: v.number,
          vigenciaDe: dataTexto(v.validFrom),
          vigenciaAte: v.validTo ? dataTexto(v.validTo) : null,
          turnos: v.rules.map(turnoDoBanco),
          descartada: v.discardedAt !== null,
          motivo: v.reason,
          criadaPor: v.createdBy,
          criadaEm: v.createdAt,
          descartadaEm: v.discardedAt,
          descartadaPor: v.discardedBy,
        })),
        profissionalAtivo: !!u?.active && lotado.has(`${s.professionalId}|${s.unitId}`),
        unidade: s.unit,
        profissional: u,
      };
    });
  }

  /** A agenda da unidade (a de outra unidade: 404, como a que não existe). */
  async carregarAgenda(db: Db, id: string, fuso: string, unidadeId?: string): Promise<AgendaCarregada> {
    const [agenda] = await this.carregarAgendas(db, { id, ...(unidadeId ? { unitId: unidadeId } : {}) }, fuso);
    if (!agenda) throw notFound('Agenda');
    return agenda;
  }

  /**
   * Os feriados cadastrados (sem os removidos; os recorrentes de qualquer ano) e os bloqueios não desfeitos que valem
   * nas unidades e encostam no período.
   */
  async carregarFechamentos(db: Db, unidadeIds: readonly string[], de: string, ate: string, fuso: string): Promise<FechamentosCarregados> {
    const unidades = [...new Set(unidadeIds)];
    const [feriados, bloqueios] = await Promise.all([
      db.holiday.findMany({
        where: {
          removedAt: null,
          OR: [{ unitId: null }, { unitId: { in: unidades } }],
          AND: [{ OR: [{ date: { gte: dataDb(de), lte: dataDb(ate) } }, { recurring: true, date: { lte: dataDb(ate) } }] }],
        },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      }),
      db.scheduleBlock.findMany({
        where: { undoneAt: null, unitId: { in: unidades }, startsAt: { lt: instanteLocal(ate, '24:00', fuso) }, endsAt: { gt: instanteLocal(de, '00:00', fuso) } },
        orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);
    return {
      feriados: feriados.map((f) => ({
        id: f.id,
        data: dataTexto(f.date),
        nome: f.name,
        abrangencia: f.scope as FeriadoCadastrado['abrangencia'],
        tipo: f.kind as FeriadoCadastrado['tipo'],
        fecha: f.closes,
        unidadeId: f.unitId,
        recorrente: f.recurring,
      })),
      bloqueios: bloqueios.map((b) => ({
        id: b.id,
        escopo: b.scope as EscopoBloqueio,
        tipo: b.kind as TipoBloqueio,
        agendaId: b.scheduleId,
        profissionalId: b.professionalId,
        unidadeId: b.unitId,
        inicio: b.startsAt,
        fim: b.endsAt,
        motivo: b.reason,
      })),
    };
  }

  /** O dia da agenda pela grade (as versões dela, ou as da prévia) com os fechamentos que valem nele. */
  diaDaAgenda(agenda: AgendaCarregada, data: string, fuso: string, fech: FechamentosCarregados, versoes?: readonly VersaoDaGrade[]): DiaGerado {
    const fechamentos = fechamentosDoDia({
      data,
      fuso,
      agenda: { id: agenda.id, profissionalId: agenda.profissionalId, unidadeId: agenda.unidadeId, encerradaAPartirDe: agenda.encerradaAPartirDe },
      profissionalAtivo: agenda.profissionalAtivo,
      feriados: fech.feriados,
      bloqueios: fech.bloqueios,
    });
    return gerarDia({ data, fuso, versoes: versoes ?? agenda.versoes, fechamentos });
  }

  /** O dia montado agora (os fechamentos lidos do banco). */
  async diaGerado(db: Db, agenda: AgendaCarregada, data: string, fuso: string): Promise<DiaGerado> {
    const fech = await this.carregarFechamentos(db, [agenda.unidadeId], data, data, fuso);
    return this.diaDaAgenda(agenda, data, fuso, fech);
  }

  /** Os agendamentos que ocupam vaga num dia da agenda (os ativos, a chegada e a falta), como a conta os vê. */
  async agendamentosDoDia(db: Db, agendaId: string, data: string): Promise<AgendamentoDoDia[]> {
    const porDia = await this.agendamentosDoPeriodo(db, [agendaId], data, data);
    return porDia.get(chaveDoDia(agendaId, data)) ?? [];
  }

  /** Os agendamentos que ocupam vaga nas agendas e no período, por agenda e dia (chaveDoDia). */
  async agendamentosDoPeriodo(db: Db, agendaIds: readonly string[], de: string, ate: string): Promise<Map<string, AgendamentoDaAgenda[]>> {
    const out = new Map<string, AgendamentoDaAgenda[]>();
    if (!agendaIds.length) return out;
    const rows = await db.appointment.findMany({
      where: { scheduleId: { in: [...agendaIds] }, date: { gte: dataDb(de), lte: dataDb(ate) }, status: { in: [...SITUACOES_QUE_OCUPAM] } },
      select: { id: true, scheduleId: true, date: true, startsAt: true, seat: true, ticket: true, kind: true, requestingUnitId: true, patientId: true, extra: true, status: true },
      orderBy: [{ startsAt: 'asc' }, { seat: 'asc' }, { code: 'asc' }],
    });
    for (const r of rows) {
      const a = agendamentoDoBanco(r);
      const chave = chaveDoDia(a.agendaId, a.data);
      out.set(chave, [...(out.get(chave) ?? []), a]);
    }
    return out;
  }

  // ─── Linha do dia ───────────────────────────────────────────────────────────

  /**
   * Cria as linhas dos dias que ainda não existem (INSERT ... ON CONFLICT DO NOTHING), com os totais do dia montado
   * agora e as reservas por solicitante. Insere em ordem crescente de data, como a trava (dois pedidos que criassem os
   * mesmos dias em ordens diferentes esperariam um pelo outro no índice único). Devolve quantas criou.
   */
  async garantirDias(tx: Db, agenda: AgendaCarregada, datas: readonly string[], fuso: string, fech?: FechamentosCarregados): Promise<number> {
    const unicas = [...new Set(datas)].sort();
    if (!unicas.length) return 0;
    const existentes = new Set((await tx.scheduleDay.findMany({ where: { scheduleId: agenda.id, date: { in: unicas.map(dataDb) } }, select: { date: true } })).map((d) => dataTexto(d.date)));
    const faltam = unicas.filter((d) => !existentes.has(d));
    if (!faltam.length) return 0;
    const f = fech ?? (await this.carregarFechamentos(tx, [agenda.unidadeId], faltam[0]!, faltam.at(-1)!, fuso));
    const dias = faltam.map((data) => this.diaDaAgenda(agenda, data, fuso, f));
    const inseridas = await tx.$queryRaw<{ id: string; data: string }[]>`
      INSERT INTO schedule_days (id, schedule_id, date, version_id, capacity, blocked, offered, closed_reason, source)
      SELECT gen_random_uuid(), ${agenda.id}::uuid, d.data, d.versao, d.capacidade, d.bloqueadas, d.oferecidas, d.motivo, 'GRADE'
        FROM unnest(${dias.map((d) => d.data)}::date[], ${dias.map((d) => d.versao?.id ?? null)}::uuid[], ${dias.map((d) => d.capacidade)}::int[],
                    ${dias.map((d) => d.bloqueadas)}::int[], ${dias.map((d) => d.oferecidas)}::int[], ${dias.map((d) => d.fechadoPor?.descricao ?? null)}::text[])
             WITH ORDINALITY AS d(data, versao, capacidade, bloqueadas, oferecidas, motivo, n)
       ORDER BY d.n
          ON CONFLICT (schedule_id, date) DO NOTHING
      RETURNING id::text AS id, date::text AS data`;
    const porData = new Map(dias.map((d) => [d.data, d]));
    const reservas = inseridas.flatMap((l) => reservasDoDia(porData.get(l.data)!).map((r) => ({ dayId: l.id, requestingUnitId: r.unidadeId, quota: r.vagas })));
    if (reservas.length) await tx.scheduleDayRequester.createMany({ data: reservas });
    return inseridas.length;
  }

  /** A linha de um dia (garantirDias de um dia só). */
  async garantirDia(tx: Db, agenda: AgendaCarregada, data: string, fuso: string): Promise<void> {
    await this.garantirDias(tx, agenda, [data], fuso);
  }

  /**
   * Recalcula as linhas dos dias das agendas de `de` (nunca antes de hoje: o dia que passou não muda) até `ate` (nulo:
   * todas as linhas futuras): cria as que faltam até o fim do horizonte das agendas ativas, trava todas em ordem
   * crescente de (agenda, data), relê a grade e os fechamentos depois da trava (a versão nova ou o encerramento que
   * gravou enquanto esta esperava as linhas vale aqui), monta cada dia e grava só os totais e as reservas que mudaram.
   * Com `datas`, só esses dias (o feriado recorrente). Devolve quantos dias recalculou.
   */
  async recalcularDias(tx: Db, args: { agendaIds: readonly string[]; de: string; ate: string | null; fuso: string; agora: Date; datas?: readonly string[] }): Promise<number> {
    const hoje = this.hoje(args.fuso, args.agora);
    const inicio = maior(args.de, hoje);
    if ((args.ate !== null && args.ate < inicio) || !args.agendaIds.length) return 0;
    const so = args.datas ? new Set(args.datas.filter((d) => d >= inicio && (args.ate === null || d <= args.ate))) : null;
    if (so && !so.size) return 0;
    const agendas = (await this.carregarAgendas(tx, { id: { in: [...new Set(args.agendaIds)] } }, args.fuso)).sort((a, b) => a.id.localeCompare(b.id));
    if (!agendas.length) return 0;

    // Os dias a garantir (até o horizonte das agendas ativas) e o último dia com linha, para ler os fechamentos uma vez.
    const alvo = new Map<string, string[]>();
    let ultimo = inicio;
    for (const a of agendas) {
      if (!a.ativa) continue;
      const fim = args.ate === null ? somarDias(hoje, a.horizonteDias) : menor(args.ate, somarDias(hoje, a.horizonteDias));
      const datas = fim >= inicio ? datasDoPeriodo(inicio, fim).filter((d) => !so || so.has(d)) : [];
      alvo.set(a.id, datas);
      if (datas.length) ultimo = maior(ultimo, datas.at(-1)!);
    }
    const [maxLinha] = await tx.$queryRaw<{ ultimo: string | null }[]>`
      SELECT max(date)::text AS ultimo FROM schedule_days
       WHERE schedule_id = ANY(${agendas.map((a) => a.id)}::uuid[]) AND date >= ${inicio}::date AND (${args.ate}::date IS NULL OR date <= ${args.ate}::date)`;
    if (maxLinha?.ultimo) ultimo = maior(ultimo, maxLinha.ultimo);
    const fech = await this.carregarFechamentos(
      tx,
      agendas.map((a) => a.unidadeId),
      inicio,
      ultimo,
      args.fuso,
    );
    for (const a of agendas) await this.garantirDias(tx, a, alvo.get(a.id) ?? [], args.fuso, fech);

    const linhas = (
      await tx.$queryRaw<LinhaBruta[]>`
        SELECT id::text AS id, schedule_id::text AS agenda_id, date::text AS data, version_id::text AS versao_id, capacity, blocked, offered, closed_reason, source
          FROM schedule_days
         WHERE schedule_id = ANY(${agendas.map((a) => a.id)}::uuid[]) AND date >= ${inicio}::date AND (${args.ate}::date IS NULL OR date <= ${args.ate}::date)
         ORDER BY schedule_id, date
           FOR UPDATE`
    )
      .map(linhaDoBanco)
      .filter((l) => !so || so.has(l.data));
    if (!linhas.length) return 0;
    // Seção 4, passo 4: a grade e os fechamentos lidos de novo depois da trava das linhas.
    const agendaPorId = new Map((await this.carregarAgendas(tx, { id: { in: agendas.map((a) => a.id) } }, args.fuso)).map((a) => [a.id, a]));
    const datasTravadas = linhas.map((l) => l.data).sort();
    const fechAgora = await this.carregarFechamentos(
      tx,
      [...agendaPorId.values()].map((a) => a.unidadeId),
      datasTravadas[0]!,
      datasTravadas.at(-1)!,
      args.fuso,
    );
    const atuais = await tx.scheduleDayRequester.findMany({ where: { dayId: { in: linhas.map((l) => l.id) } } });
    const reservasAtuais = new Map<string, string>();
    for (const r of [...atuais].sort((a, b) => a.requestingUnitId.localeCompare(b.requestingUnitId))) {
      reservasAtuais.set(r.dayId, `${reservasAtuais.get(r.dayId) ?? ''}${r.requestingUnitId}:${r.quota};`);
    }
    for (const l of linhas) {
      const agenda = agendaPorId.get(l.agendaId)!;
      const dia = this.diaDaAgenda(agenda, l.data, args.fuso, fechAgora);
      await this.gravarTotais(tx, l, dia, args.agora, reservasAtuais.get(l.id) ?? '');
    }
    return linhas.length;
  }

  /**
   * Grava na linha do dia (travada) os totais e as reservas do dia montado, se mudaram (a marcação chama depois de
   * conferir com o dia montado na hora).
   */
  async atualizarTotaisDoDia(tx: Db, linha: LinhaDoDia, dia: DiaGerado, agora: Date = new Date()): Promise<boolean> {
    const atuais = await tx.scheduleDayRequester.findMany({ where: { dayId: linha.id }, orderBy: { requestingUnitId: 'asc' } });
    return this.gravarTotais(tx, linha, dia, agora, atuais.map((r) => `${r.requestingUnitId}:${r.quota};`).join(''));
  }

  private async gravarTotais(tx: Db, l: LinhaDoDia, dia: DiaGerado, agora: Date, reservasGravadas: string): Promise<boolean> {
    const versaoId = dia.versao?.id ?? null;
    const motivo = dia.fechadoPor?.descricao ?? null;
    const reservas = reservasDoDia(dia).sort((a, b) => a.unidadeId.localeCompare(b.unidadeId));
    const textoReservas = reservas.map((r) => `${r.unidadeId}:${r.vagas};`).join('');
    const totaisMudaram = l.versaoId !== versaoId || l.capacidade !== dia.capacidade || l.bloqueadas !== dia.bloqueadas || l.oferecidas !== dia.oferecidas || l.motivo !== motivo || l.origem !== 'GRADE';
    if (totaisMudaram) {
      await tx.scheduleDay.update({
        where: { id: l.id },
        data: { versionId: versaoId, capacity: dia.capacidade, blocked: dia.bloqueadas, offered: dia.oferecidas, closedReason: motivo, source: 'GRADE', computedAt: agora },
      });
    }
    if (textoReservas !== reservasGravadas) {
      await tx.scheduleDayRequester.deleteMany({ where: { dayId: l.id } });
      if (reservas.length) await tx.scheduleDayRequester.createMany({ data: reservas.map((r) => ({ dayId: l.id, requestingUnitId: r.unidadeId, quota: r.vagas })) });
    }
    return totaisMudaram || textoReservas !== reservasGravadas;
  }

  // ─── Afetados ───────────────────────────────────────────────────────────────

  /**
   * Os agendados e confirmados de hoje em diante (ou de `de` até `ate`) que a grade, um fechamento ou a vigência deixam
   * fora (afetadosDoDia). Com `versoes`, a conta usa a grade planejada da agenda (a prévia e a versão nova); com
   * `origemId`, só os que o bloqueio ou o feriado cadastrado fecha. Calculado na hora: resolvido o caso, sai da lista.
   */
  async afetados(
    db: Db,
    args: {
      fuso: string;
      agora: Date;
      unidadeId?: string;
      agendaIds?: readonly string[];
      profissionalId?: string;
      de?: string | null;
      ate?: string | null;
      datas?: readonly string[];
      versoes?: ReadonlyMap<string, readonly VersaoDaGrade[]>;
      origemId?: string;
    },
  ): Promise<AfetadoCalculado[]> {
    const hoje = this.hoje(args.fuso, args.agora);
    const inicio = maior(args.de ?? hoje, hoje);
    if (args.ate && args.ate < inicio) return [];
    if (args.agendaIds && !args.agendaIds.length) return [];
    const datas = args.datas?.filter((d) => d >= inicio && (!args.ate || d <= args.ate));
    if (datas && !datas.length) return [];
    const rows = await db.appointment.findMany({
      where: {
        status: { in: [...SITUACOES_ATIVAS] },
        date: datas ? { in: datas.map(dataDb) } : { gte: dataDb(inicio), ...(args.ate ? { lte: dataDb(args.ate) } : {}) },
        ...(args.agendaIds ? { scheduleId: { in: [...args.agendaIds] } } : {}),
        ...(args.unidadeId ? { unitId: args.unidadeId } : {}),
        ...(args.profissionalId ? { professionalId: args.profissionalId } : {}),
      },
      select: { id: true, scheduleId: true, date: true, startsAt: true, seat: true, ticket: true, kind: true, requestingUnitId: true, patientId: true, extra: true, status: true },
      orderBy: [{ startsAt: 'asc' }, { code: 'asc' }],
    });
    if (!rows.length) return [];
    const agendas = new Map((await this.carregarAgendas(db, { id: { in: [...new Set(rows.map((r) => r.scheduleId))] } }, args.fuso)).map((a) => [a.id, a]));
    const ags = rows.map(agendamentoDoBanco);
    const fech = await this.carregarFechamentos(
      db,
      [...agendas.values()].map((a) => a.unidadeId),
      ags.reduce((m, a) => menor(m, a.data), ags[0]!.data),
      ags.reduce((m, a) => maior(m, a.data), ags[0]!.data),
      args.fuso,
    );
    const porDia = new Map<string, AgendamentoDaAgenda[]>();
    for (const a of ags) porDia.set(chaveDoDia(a.agendaId, a.data), [...(porDia.get(chaveDoDia(a.agendaId, a.data)) ?? []), a]);
    const out: (AfetadoCalculado & { codigo: number })[] = [];
    for (const lista of porDia.values()) {
      const agenda = agendas.get(lista[0]!.agendaId)!;
      const dia = this.diaDaAgenda(agenda, lista[0]!.data, args.fuso, fech, args.versoes?.get(agenda.id));
      const porId = new Map(lista.map((a) => [a.id, a]));
      for (const af of afetadosDoDia(dia, lista, args.fuso)) {
        const a = porId.get(af.id)!;
        const origemId = origemDoAfetado(dia, a);
        if (args.origemId && origemId !== args.origemId) continue;
        out.push({ ...af, agendaId: a.agendaId, data: a.data, inicio: a.inicio, origemId, fimDoTurno: fimDoTurnoDeFichas(dia, a, args.fuso), codigo: agenda.codigo });
      }
    }
    return ordenarVagasLivres(out.map((a) => ({ ...a, agendaCodigo: a.codigo }))).map(({ agendaCodigo: _c, codigo: _d, ...a }) => a);
  }

  // ─── Próximo horário livre ──────────────────────────────────────────────────

  /**
   * O "próximo horário livre": nas agendas ativas, de agora (ou `aPartirDe`) até o horizonte de cada uma, as vagas em
   * que o paciente pode ser marcado com o tipo e a solicitante (conferirMarcacao). Pula os dias em que o paciente já tem
   * horário na agenda. Na ordem de chegada, uma vez por turno e dia, com a menor ficha livre (a que a marcação leva).
   */
  async vagasLivres(
    db: Db,
    args: {
      agendas: readonly AgendaCarregada[];
      tipo: string;
      solicitanteId: string;
      pacienteId?: string | null;
      /** O agendamento que sai (o remanejamento em lote): não conta como a pessoa já marcada no dia nem ocupa a vaga. */
      ignorar?: string | null;
      aPartirDe?: Date | null;
      limite: number;
      fuso: string;
      agora: Date;
    },
  ): Promise<VagaLivreCalculada[]> {
    const hoje = this.hoje(args.fuso, args.agora);
    const desde = args.aPartirDe && args.aPartirDe > args.agora ? args.aPartirDe : args.agora;
    const primeiro = maior(localDateString(desde, args.fuso), hoje);
    const agendas = args.agendas.filter((a) => a.ativa && a.profissionalAtivo && a.versoes.some((v) => !v.descartada && (v.vigenciaAte === null || v.vigenciaAte >= primeiro)));
    if (!agendas.length) return [];
    const ultimo = agendas.reduce((m, a) => maior(m, somarDias(hoje, a.horizonteDias)), primeiro);
    if (ultimo < primeiro) return [];
    const fech = await this.carregarFechamentos(
      db,
      agendas.map((a) => a.unidadeId),
      primeiro,
      ultimo,
      args.fuso,
    );
    const out: (VagaLivreCalculada & { agendaCodigo: number })[] = [];
    // Em blocos de uma semana: quem pede 10 horários quase sempre os acha nos primeiros dias.
    for (let bloco = primeiro; bloco <= ultimo && out.length < args.limite; bloco = somarDias(bloco, 7)) {
      const fimBloco = menor(somarDias(bloco, 6), ultimo);
      const ags = await this.agendamentosDoPeriodo(
        db,
        agendas.map((a) => a.id),
        bloco,
        fimBloco,
      );
      for (const data of datasDoPeriodo(bloco, fimBloco)) {
        for (const agenda of agendas) {
          if (data > somarDias(hoje, agenda.horizonteDias)) continue;
          const doDia = (ags.get(chaveDoDia(agenda.id, data)) ?? []).filter((a) => a.id !== args.ignorar);
          if (args.pacienteId && doDia.some((a) => a.pacienteId === args.pacienteId && SITUACOES_ATIVAS.includes(a.situacao))) continue;
          const dia = this.diaDaAgenda(agenda, data, args.fuso, fech);
          if (!dia.versao || dia.fechadoPor) continue;
          const { vagas } = ocuparVagas(dia, doDia, args.agora);
          const turnosVistos = new Set<number>();
          for (const v of vagas) {
            if (v.situacao !== 'LIVRE') continue;
            if (v.ficha !== null ? v.fimDoTurno <= desde : v.inicio < desde) continue;
            if (v.ficha !== null) {
              if (turnosVistos.has(v.turno)) continue;
              turnosVistos.add(v.turno);
            }
            const r = conferirMarcacao({ dia, agendamentos: doDia, inicio: v.inicio, tipo: args.tipo, solicitanteId: args.solicitanteId, pacienteId: args.pacienteId ?? '', agora: args.agora, fuso: args.fuso });
            if (!r.ok) continue;
            out.push({
              agenda: {
                id: agenda.id,
                codigo: agenda.codigo,
                nome: agenda.nome,
                profissional: { id: agenda.profissionalId, nome: agenda.profissional ? (agenda.profissional.socialName ?? agenda.profissional.name) : '', ativo: agenda.profissionalAtivo },
                cbo: agenda.cbo,
              },
              data,
              inicio: r.vaga.inicio.toISOString(),
              rotulo: rotuloDaVaga(r.vaga, args.fuso),
              ficha: r.ficha,
              posicao: r.posicao,
              agendaId: agenda.id,
              inicioData: r.vaga.inicio,
              fimData: r.vaga.fim,
              fimDoTurno: r.vaga.fimDoTurno,
              turnoId: r.vaga.turnoId ?? null,
              agendaCodigo: agenda.codigo,
            });
          }
        }
        if (out.length >= args.limite) break;
      }
    }
    return ordenarVagasLivres(out)
      .slice(0, args.limite)
      .map(({ agendaCodigo: _c, ...v }) => v);
  }

  // ─── Consultas das telas ────────────────────────────────────────────────────

  /**
   * Um dia da agenda: garante a linha do dia (o dia que passou sem linha é gerado uma vez, pela grade da época), monta
   * as vagas com a ocupação, o uso dos turnos (cotas por tipo e reservas por solicitante), os encaixes e os agendados
   * fora da grade. Os totais do dia que passou são os da linha (o retrato do AG04); de hoje em diante, os do dia montado.
   */
  async vagasDoDia(db: TenantClient, args: { agendaId: string; data?: string | null; unidadeId: string; fuso: string; agora: Date; podeMarcar: boolean }): Promise<VagasDoDia> {
    const { fuso, agora } = args;
    const agenda = await this.carregarAgenda(db, args.agendaId, fuso, args.unidadeId);
    const hoje = this.hoje(fuso, agora);
    const data = args.data ?? hoje;
    if (this.deveTerLinha(agenda, data, hoje)) await db.$transaction((tx) => this.garantirDias(tx, agenda, [data], fuso), { timeout: 30_000, maxWait: 10_000 });
    const [linha, fech, ags, tipos] = await Promise.all([
      data < hoje ? db.scheduleDay.findUnique({ where: { scheduleId_date: { scheduleId: agenda.id, date: dataDb(data) } } }) : null,
      this.carregarFechamentos(db, [agenda.unidadeId], data, data, fuso),
      this.agendamentosDoDia(db, agenda.id, data),
      db.slotType.findMany({ select: { code: true, label: true } }),
    ]);
    const dia = this.diaDaAgenda(agenda, data, fuso, fech);
    const { vagas, foraDaGrade } = ocuparVagas(dia, ags, agora);
    const uso = usoDosTurnos(dia, ags, fuso);
    const rotulo = new Map(tipos.map((t) => [t.code, t.label]));
    const unidades = new Map(
      (await db.unit.findMany({ where: { id: { in: [...new Set(uso.flatMap((u) => u.porSolicitante.map((r) => r.unidadeId)))] } }, select: { id: true, cnes: true, name: true, external: true } })).map((u) => [u.id, u]),
    );
    const encaixes = ags.filter((a) => a.encaixe);
    const fimDoTurno = new Map<string, Date | null>();
    for (const v of vagas) for (const id of v.agendamentos) fimDoTurno.set(id, v.ficha !== null ? v.fimDoTurno : null);
    for (const a of encaixes) fimDoTurno.set(a.id, fimDoTurnoDeFichas(dia, { inicio: a.inicio, ficha: null, encaixe: true }, fuso));
    const itens = new Map(
      (await itensDeAgendamento(db, [...vagas.flatMap((v) => v.agendamentos), ...encaixes.map((a) => a.id), ...foraDaGrade], { fuso, agora, podeMarcar: args.podeMarcar, fimDoTurno })).map((i) => [i.id, i]),
    );
    const item = (id: string) => itens.get(id);
    const ocupadas = ags.filter((a) => !a.encaixe).length;
    const passado = data < hoje && linha;
    const oferecidas = passado ? linha.offered : dia.oferecidas;
    const resumo = resumoAgenda(agenda, hoje);
    return {
      agenda: resumo,
      data,
      versao: dia.versao?.numero ?? null,
      modos: modosDaGrade(dia.versao ? dia.versao.turnos.filter((t) => t.diaSemana === dia.diaSemana) : []),
      capacidade: passado ? linha.capacity : dia.capacidade,
      bloqueadas: passado ? linha.blocked : dia.bloqueadas,
      oferecidas,
      ocupadas,
      restantes: Math.max(0, oferecidas - ocupadas),
      fechadoPor: passado ? fechamentoDaLinha(linha.closedReason, dia.fechadoPor) : dia.fechadoPor ? { motivo: dia.fechadoPor.motivo, descricao: dia.fechadoPor.descricao } : null,
      feriados: feriadosNoDia(data, agenda.unidadeId, fech.feriados).map((f) => ({ nome: f.nome, tipo: f.tipo, fecha: f.fecha })),
      turnos: uso.map((u) => ({
        janela: u.janela,
        vagas: u.vagas,
        oferecidas: u.oferecidas,
        ocupadas: u.ocupadas,
        porTipo: u.porTipo.map((p) => ({ ...p, rotulo: rotulo.get(p.tipo) ?? p.tipo })),
        porSolicitante: u.porSolicitante.map((p) => ({
          unidade: unidades.has(p.unidadeId) ? unidadeRef(unidades.get(p.unidadeId)!) : { id: p.unidadeId, cnes: '', nome: '', externa: false },
          reservadas: p.reservadas,
          usadas: p.usadas,
        })),
        abertas: u.abertas,
        encaixes: u.encaixes,
      })),
      vagas: vagas.map((v) => ({
        inicio: v.inicio.toISOString(),
        fim: v.fim.toISOString(),
        rotulo: rotuloDaVaga(v, fuso),
        ficha: v.ficha,
        turno: janelaDoTurno(dia.versao!.turnos[v.turno]!),
        capacidade: v.capacidade,
        ocupadas: v.ocupadas,
        livres: v.livres,
        situacao: v.situacao,
        fechamento: v.fechamento ? { motivo: v.fechamento.motivo, descricao: v.fechamento.descricao } : null,
        agendamentos: v.agendamentos.map(item).filter((i): i is ItemAgendamento => !!i),
      })),
      encaixes: encaixes.map((a) => item(a.id)).filter((i): i is ItemAgendamento => !!i),
      foraDaGrade: foraDaGrade.map(item).filter((i): i is ItemAgendamento => !!i),
      podeMarcar: data >= hoje && dentroDoHorizonte(data, hoje, agenda.horizonteDias) && resumo.ofereceVagas && !dia.fechadoPor && dia.versao !== null,
    };
  }

  /** O dia tem (ou terá) linha: de hoje até o horizonte, e o que já passou desde o começo da primeira versão. */
  private deveTerLinha(agenda: AgendaCarregada, data: string, hoje: string): boolean {
    const primeira = agenda.versoes.filter((v) => !v.descartada).reduce<string | null>((m, v) => (m === null || v.vigenciaDe < m ? v.vigenciaDe : m), null);
    if (data < hoje) return primeira !== null && data >= primeira;
    return data <= somarDias(hoje, agenda.horizonteDias);
  }

  /** O calendário da agenda (até 62 dias): as vagas oferecidas, as ocupadas, as livres e os encaixes de cada dia. */
  async diasDaAgenda(db: TenantClient, args: { agendaId: string; de: string; ate: string; unidadeId: string; fuso: string; agora: Date }): Promise<DiasDaAgenda> {
    const { fuso, agora } = args;
    const agenda = await this.carregarAgenda(db, args.agendaId, fuso, args.unidadeId);
    const hoje = this.hoje(fuso, agora);
    const datas = datasDoPeriodo(args.de, args.ate);
    const passados = datas.filter((d) => d < hoje && this.deveTerLinha(agenda, d, hoje));
    if (passados.length) await db.$transaction((tx) => this.garantirDias(tx, agenda, passados, fuso), { timeout: 30_000, maxWait: 10_000 });
    const [linhas, fech, porDia] = await Promise.all([
      db.scheduleDay.findMany({ where: { scheduleId: agenda.id, date: { gte: dataDb(args.de), lte: dataDb(args.ate) } } }),
      this.carregarFechamentos(db, [agenda.unidadeId], args.de, args.ate, fuso),
      this.agendamentosDoPeriodo(db, [agenda.id], args.de, args.ate),
    ]);
    const linhaDe = new Map(linhas.map((l) => [dataTexto(l.date), l]));
    return {
      agenda: resumoAgenda(agenda, hoje),
      dias: datas.map((data) => {
        const dia = this.diaDaAgenda(agenda, data, fuso, fech);
        const ags = porDia.get(chaveDoDia(agenda.id, data)) ?? [];
        const { vagas } = ocuparVagas(dia, ags, agora);
        const linha = data < hoje ? linhaDe.get(data) : undefined;
        return {
          data,
          diaSemana: dia.diaSemana,
          oferecidas: linha ? linha.offered : dia.oferecidas,
          ocupadas: ags.filter((a) => !a.encaixe).length,
          livres: data < hoje ? 0 : vagas.reduce((s, v) => s + v.livres, 0),
          encaixes: ags.filter((a) => a.encaixe).length,
          fechadoPor: linha ? fechamentoDaLinha(linha.closedReason, dia.fechadoPor) : dia.fechadoPor ? { motivo: dia.fechadoPor.motivo, descricao: dia.fechadoPor.descricao } : null,
          feriados: feriadosNoDia(data, agenda.unidadeId, fech.feriados).map((f) => ({ nome: f.nome, tipo: f.tipo, fecha: f.fecha })),
        };
      }),
    };
  }
}

interface LinhaBruta {
  id: string;
  agenda_id: string;
  data: string;
  versao_id: string | null;
  capacity: number;
  blocked: number;
  offered: number;
  closed_reason: string | null;
  source: string;
}

function linhaDoBanco(l: LinhaBruta): LinhaDoDia {
  return {
    id: l.id,
    agendaId: l.agenda_id,
    data: l.data,
    versaoId: l.versao_id,
    capacidade: Number(l.capacity),
    bloqueadas: Number(l.blocked),
    oferecidas: Number(l.offered),
    motivo: l.closed_reason,
    origem: l.source,
  };
}

/**
 * O fechamento do dia que passou, como a linha guardou (closed_reason é a descrição): o feriado cadastrado depois com a
 * data passada, o profissional desativado depois e o bloqueio desfeito depois não mudam o retrato do dia. O motivo vem do
 * dia montado quando a descrição é a mesma; senão, da descrição (a da agenda encerrada e a do profissional desativado,
 * "Férias: ..." da ausência, "Bloqueio: ..." do bloqueio; o resto é o nome do feriado).
 */
export function fechamentoDaLinha(descricao: string | null, vivo: FechamentoDto | null): FechamentoDto | null {
  if (descricao === null) return null;
  if (vivo?.descricao === descricao) return { motivo: vivo.motivo, descricao };
  if (descricao === MOTIVOS_FECHAMENTO.AGENDA_ENCERRADA) return { motivo: 'AGENDA_ENCERRADA', descricao };
  if (descricao === MOTIVOS_FECHAMENTO.PROFISSIONAL_INATIVO) return { motivo: 'PROFISSIONAL_INATIVO', descricao };
  if (descricao.startsWith(`${TIPOS_BLOQUEIO.BLOQUEIO}: `)) return { motivo: 'BLOQUEIO', descricao };
  if (TIPOS_AUSENCIA.some((t) => descricao.startsWith(`${TIPOS_BLOQUEIO[t]}: `))) return { motivo: 'AUSENCIA', descricao };
  return { motivo: 'FERIADO', descricao };
}

/** Chave do dia de uma agenda nos mapas por dia. */
export function chaveDoDia(agendaId: string, data: string): string {
  return `${agendaId}|${data}`;
}

function agendamentoDoBanco(r: {
  id: string;
  scheduleId: string;
  date: Date;
  startsAt: Date;
  seat: number | null;
  ticket: number | null;
  kind: string;
  requestingUnitId: string;
  patientId: string;
  extra: boolean;
  status: string;
}): AgendamentoDaAgenda {
  return {
    id: r.id,
    agendaId: r.scheduleId,
    data: dataTexto(r.date),
    inicio: r.startsAt,
    posicao: r.seat,
    ficha: r.ticket,
    tipo: r.kind,
    solicitanteId: r.requestingUnitId,
    pacienteId: r.patientId,
    encaixe: r.extra,
    situacao: r.status as SituacaoAgendamento,
  };
}

/** De onde vem o fechamento que pega o agendado (a vaga dele, o turno do encaixe ou o dia inteiro). */
function origemDoAfetado(dia: DiaGerado, a: AgendamentoDoDia): string | null {
  if (!dia.versao) return dia.fechadoPor?.origemId ?? null;
  if (a.encaixe) return (dia.fechadoPor ?? dia.fechamentos.find((f) => f.inicio <= a.inicio && f.fim > a.inicio))?.origemId ?? null;
  const v = dia.vagas.find((x) => x.inicio.getTime() === a.inicio.getTime());
  return (v ? v.fechamento : dia.fechadoPor)?.origemId ?? null;
}
