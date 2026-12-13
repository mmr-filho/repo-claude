import { HttpStatus, Injectable } from '@nestjs/common';
import type { TenantPrisma } from '@omnisaude/database';
import {
  chegadaPermitida,
  chegadaTardiaPermitida,
  conferirLoteDeChegadas,
  dataValida,
  faltaPodeSerLancada,
  FILTROS_DO_DIA,
  instanteLocal,
  passaNoFiltroDoDia,
  roleHasPermission,
  rotuloDaVaga,
  SITUACOES_ABERTAS,
  SITUACOES_ATIVAS,
  SITUACOES_QUE_OCUPAM,
  situacaoNoDia,
  somarDias,
  validarFechamento,
  type AtendimentoRef,
  type DiaDeAtendimentos,
  type FechamentoDoDia,
  type FiltroDoDia,
  type ItemChegadaEmLote,
  type LinhaDoDia,
  type PreviaFechamento,
  type ProfissionalRef,
  type ResultadoChegadaEmLote,
  type ResultadoFechamento,
  type ResumoFechamento,
  type SituacaoAgendamento,
  type SituacaoExibidaAtendimento,
  type UsuarioRef,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { DomainError, MSG_OPERACAO_SIMULTANEA, operacaoSimultanea } from '../../core/errors';
import { AgendamentosService } from '../agenda/agendamentos.service';
import { agendaRef, carregarUsuarios, foraDasSolicitacoes, nomeDe, pacienteRef } from '../agenda/apresentacao';
import { esbarrouNaVaga, VagasService } from '../agenda/vagas.service';
import { atendimentoRef, exibidaDe, prontuarios, registroDaRegra, usuarioDe } from '../atendimento/apresentacao';
import { OPCOES_TX } from '../atendimento/atendimento.service';
import { aberto, dadosInvalidos, erroAtendimento } from '../atendimento/travas';
import type { FiltroDiaEntrada } from './dia.schemas';

type Db = TenantPrisma.TransactionClient;

const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);

/**
 * O fechamento do dia não trata a internação (o atendimento de tipo INTERNACAO, que se encerra pela alta do leito, em
 * Leitos): ela fica fora da prévia, do resumo e da lista dos abertos (GET /atendimento/lista?semInternacao=true).
 */
const SEM_INTERNACAO = { kind: { not: 'INTERNACAO' } } satisfies TenantPrisma.EncounterWhereInput;

/** O registro como a situação exibida o vê (exibidaDe). */
const SELECT_REGISTRO = { kind: true, status: true, authorId: true, academicId: true, submittedAt: true, returnedAt: true, validatedBy: true } as const;

/** O agendamento do dia como a linha o mostra: a agenda, o tipo, a pessoa, o atendimento dele e as remarcações. */
const SELECT_LINHA = {
  id: true,
  code: true,
  scheduleId: true,
  professionalId: true,
  patientId: true,
  date: true,
  startsAt: true,
  ticket: true,
  extra: true,
  status: true,
  confirmedAt: true,
  arrivedAt: true,
  schedule: { select: { id: true, code: true, name: true, professionalId: true } },
  slotType: { select: { code: true, label: true } },
  patient: { select: { id: true, name: true, socialName: true, cns: true, birthDate: true, sex: true, deceasedAt: true, legacyCode: true } },
  encounter: { select: { id: true, code: true, kind: true, status: true, startedAt: true, realizedAt: true, notes: { select: SELECT_REGISTRO } } },
  rescheduledTo: { select: { status: true } },
} satisfies TenantPrisma.AppointmentSelect;

type Linha = TenantPrisma.AppointmentGetPayload<{ select: typeof SELECT_LINHA }>;

/**
 * Gerar Atendimentos (docs/ATENDIMENTO.md, seções 5.4 e 8.3): o dia da unidade da sessão com a situação de cada
 * agendamento (situacaoNoDia) e as ações; a chegada em lote, cada uma pela chegada da agenda (AgendamentosService.chegada,
 * na transação dela, com a trava da pessoa e do agendamento: uma recusa não desfaz as outras); e o fechamento do dia, que
 * lança as faltas vencidas pela baixa de faltas da agenda e grava o resumo (day_closings, idempotente). O dia é o do
 * fuso da instituição, lido a cada pedido.
 */
@Injectable()
export class DiaService {
  constructor(
    private readonly audit: AuditService,
    private readonly agendamentos: AgendamentosService,
    private readonly vagas: VagasService,
  ) {}

  private hoje(ctx: RequestContext): string {
    return this.vagas.hoje(ctx.tenant.timeZone, this.agendamentos.agora());
  }

  // ─── O dia ──────────────────────────────────────────────────────────────────

  /**
   * GET /atendimento/dia: todos os agendamentos do dia na unidade (também os cancelados e os remarcados, no filtro
   * "Cancelados"), na ordem do horário; a agenda e o profissional filtram as linhas e as contagens dos filtros rápidos,
   * não a lista das agendas do dia.
   */
  async dia(ctx: RequestContext, f: FiltroDiaEntrada): Promise<DiaDeAtendimentos> {
    const fuso = ctx.tenant.timeZone;
    const agora = this.agendamentos.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const data = f.data ?? hoje;
    const unidadeId = ctx.session.unitId;
    const rows = await ctx.db.appointment.findMany({
      where: { unitId: unidadeId, date: dataDb(data) },
      orderBy: [{ startsAt: 'asc' }, { ticket: 'asc' }, { seat: 'asc' }, { code: 'asc' }],
      select: SELECT_LINHA,
    });
    const doFiltro = rows.filter((r) => (!f.agendaId || r.scheduleId === f.agendaId) && (!f.profissionalId || r.professionalId === f.profissionalId || r.schedule.professionalId === f.profissionalId));
    // A chegada tardia só vale para a falta de hoje sem atendimento (chegadaTardiaPermitida): só essas vão à cadeia da regulação.
    const faltasDeHoje = doFiltro.filter((r) => r.status === 'FALTOU' && data === hoje && !r.encounter).map((r) => r.id);
    const [numeros, profissionais, fora, fechamento] = await Promise.all([
      prontuarios(
        ctx.db,
        doFiltro.map((r) => r.patientId),
        unidadeId,
      ),
      this.profissionais(ctx.db, [...rows.map((r) => r.professionalId), ...rows.map((r) => r.schedule.professionalId)], unidadeId),
      foraDasSolicitacoes(ctx.db, faltasDeHoje),
      this.fechamentoDoDia(ctx.db, unidadeId, data),
    ]);
    const papel = ctx.session.role;
    const podeChegada = roleHasPermission(papel, 'agenda.marcar') || roleHasPermission(papel, 'atendimento.gerar');
    const podeDesfazer = roleHasPermission(papel, 'atendimento.cancelar');
    const profissional = (id: string): ProfissionalRef => profissionais.get(id) ?? { id, nome: '', ativo: false };

    const linhas = doFiltro.map((r): LinhaDoDia => {
      const atendimento = r.encounter ? atendimentoRef(r.encounter, r.encounter.notes.map(registroDaRegra)) : null;
      const situacao = r.status as SituacaoAgendamento;
      const remarcacaoAtiva = r.rescheduledTo.some((x) => SITUACOES_QUE_OCUPAM.includes(x.status as SituacaoAgendamento));
      return {
        agendamento: {
          id: r.id,
          codigo: r.code,
          inicio: r.startsAt.toISOString(),
          rotulo: rotuloDaVaga({ inicio: r.startsAt, ficha: r.ticket }, fuso),
          ficha: r.ticket,
          encaixe: r.extra,
          agenda: agendaRef({ id: r.schedule.id, codigo: r.schedule.code, nome: r.schedule.name }),
          profissional: profissional(r.professionalId),
          tipo: { codigo: r.slotType.code, rotulo: r.slotType.label },
          paciente: pacienteRef(r.patient, numeros.get(r.patientId) ?? null, agora),
          situacao,
          confirmadoEm: r.confirmedAt?.toISOString() ?? null,
          chegadaEm: r.arrivedAt?.toISOString() ?? null,
        },
        atendimento,
        situacao: situacaoNoDia(situacao, atendimento?.exibida ?? null),
        acoes: {
          chegada: podeChegada && chegadaPermitida({ situacao, data }, hoje),
          chegadaTardia: podeChegada && chegadaTardiaPermitida({ situacao, data, temAtendimento: !!r.encounter, remarcacaoAtiva, foraDaSolicitacao: fora.has(r.id) }, hoje),
          desfazerChegada: podeDesfazer && !!r.encounter && aberto(r.encounter.status),
        },
      };
    });

    const filtros = Object.keys(FILTROS_DO_DIA) as FiltroDoDia[];
    const porFiltro = Object.fromEntries(filtros.map((k) => [k, linhas.filter((l) => passaNoFiltroDoDia(l.situacao, k)).length])) as Record<FiltroDoDia, number>;
    const agendas = [...new Map(rows.map((r) => [r.schedule.id, r.schedule])).values()]
      .sort((a, b) => a.code - b.code)
      .map((s) => ({ ...agendaRef({ id: s.id, codigo: s.code, nome: s.name }), profissional: profissional(s.professionalId) }));
    return { data, linhas, porFiltro, agendas, fechamento };
  }

  /** Os profissionais pelo id: o nome (o social, se houver) e ativo com lotação ativa na unidade. */
  private async profissionais(db: Db, ids: readonly string[], unidadeId: string): Promise<Map<string, ProfissionalRef>> {
    const unicos = [...new Set(ids)];
    if (!unicos.length) return new Map();
    const [usuarios, lotacoes] = await Promise.all([
      db.user.findMany({ where: { id: { in: unicos } }, select: { id: true, name: true, socialName: true, active: true } }),
      db.userAssignment.findMany({ where: { userId: { in: unicos }, unitId: unidadeId, active: true }, select: { userId: true } }),
    ]);
    const lotado = new Set(lotacoes.map((l) => l.userId));
    return new Map(usuarios.map((u) => [u.id, { id: u.id, nome: nomeDe(u), ativo: u.active && lotado.has(u.id) }]));
  }

  // ─── A chegada em lote ──────────────────────────────────────────────────────

  /**
   * POST /atendimento/dia/chegadas: sem repetir, de 1 a LIMITE_CHEGADAS_POR_LOTE (conferirLoteDeChegadas), cada chegada
   * na transação dela (AgendamentosService.chegada, a da agenda, com a trava da pessoa e do agendamento e a regra do
   * dia lida de novo: o lote preparado antes da meia-noite e enviado depois recusa cada item com CHEGADA_FORA_DO_DIA). A
   * recusa de um item leva o código e a mensagem do erro (em ATENDIMENTO_ABERTO, o atendimento que impede) e não desfaz
   * as outras. A trilha (atendimento.chegada_lote) leva só as contagens; cada chegada tem a dela (agenda.chegada).
   */
  async chegadas(ctx: RequestContext, pedidos: readonly string[]): Promise<ResultadoChegadaEmLote> {
    const lote = conferirLoteDeChegadas(pedidos);
    if (lote.erro && !lote.ids.length) throw dadosInvalidos([{ campo: 'agendamentoIds', mensagem: lote.erro }]);
    if (lote.erro) throw erroAtendimento('LOTE_GRANDE');
    const itens: (ItemChegadaEmLote & { atendimentoId: string | null })[] = [];
    for (const agendamentoId of lote.ids) {
      try {
        const r = await this.agendamentos.chegada(ctx, agendamentoId);
        itens.push({ agendamentoId, resultado: r.jaRegistrada ? 'JA_REGISTRADA' : 'REGISTRADA', atendimento: null, erro: null, atendimentoId: r.atendimentoId });
      } catch (err) {
        itens.push({ agendamentoId, resultado: 'RECUSADA', ...this.recusa(err), atendimentoId: null });
      }
    }
    const refs = await this.atendimentos(
      ctx.db,
      itens.map((i) => i.atendimentoId).filter((x): x is string => !!x),
    );
    const resultado: ResultadoChegadaEmLote = {
      itens: itens.map(({ atendimentoId, ...i }) => ({ ...i, atendimento: atendimentoId ? (refs.get(atendimentoId) ?? null) : i.atendimento })),
      registradas: itens.filter((i) => i.resultado === 'REGISTRADA').length,
      jaRegistradas: itens.filter((i) => i.resultado === 'JA_REGISTRADA').length,
      recusadas: itens.filter((i) => i.resultado === 'RECUSADA').length,
    };
    const recusas: Record<string, number> = {};
    for (const i of resultado.itens) if (i.erro) recusas[i.erro.codigo] = (recusas[i.erro.codigo] ?? 0) + 1;
    await this.audit.recordStandalone(ctx, {
      action: 'atendimento.chegada_lote',
      entityType: 'Appointment',
      payload: { data: this.hoje(ctx), pedidos: lote.ids.length, registradas: resultado.registradas, jaRegistradas: resultado.jaRegistradas, recusadas: resultado.recusadas, recusas },
    });
    return resultado;
  }

  /**
   * A recusa de um item do lote: o erro de regra da chegada (o código e a mensagem; em ATENDIMENTO_ABERTO, o atendimento
   * que impede) ou o impasse e a vaga disputada que o banco desfez (OPERACAO_SIMULTANEA: tentar de novo resolve). O erro
   * inesperado sobe (500): o que já chegou continua registrado, cada um na sua transação.
   */
  private recusa(err: unknown): Pick<ItemChegadaEmLote, 'atendimento' | 'erro'> {
    if (err instanceof DomainError && err.status < HttpStatus.INTERNAL_SERVER_ERROR) {
      const atendimento = err.code === 'ATENDIMENTO_ABERTO' ? ((err.details as { atendimento?: AtendimentoRef } | undefined)?.atendimento ?? null) : null;
      return { atendimento, erro: { codigo: err.code, mensagem: err.message } };
    }
    if (operacaoSimultanea(err) || esbarrouNaVaga(err)) return { atendimento: null, erro: { codigo: 'OPERACAO_SIMULTANEA', mensagem: MSG_OPERACAO_SIMULTANEA } };
    throw err;
  }

  /** Os atendimentos pelo id, como as listas os mostram (AtendimentoRef, com a situação exibida). */
  private async atendimentos(db: Db, ids: readonly string[]): Promise<Map<string, AtendimentoRef>> {
    if (!ids.length) return new Map();
    const rows = await db.encounter.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, code: true, kind: true, status: true, startedAt: true, realizedAt: true, notes: { select: SELECT_REGISTRO } },
    });
    return new Map(rows.map((e) => [e.id, atendimentoRef(e, e.notes.map(registroDaRegra))]));
  }

  // ─── O fechamento do dia ────────────────────────────────────────────────────

  /** O dia que se fecha (validarFechamento): o vazio ou inválido é 400 VALIDACAO; o futuro e o de mais de 7 dias, 422. */
  private conferirDia(data: string, hoje: string) {
    const erros = validarFechamento({ data }, hoje);
    if (!erros.length) return;
    if (!dataValida(data)) throw dadosInvalidos(erros);
    throw erroAtendimento(data > hoje ? 'DIA_FUTURO' : 'FECHAMENTO_FORA_DO_PRAZO');
  }

  /**
   * GET /atendimento/dia/fechamento: a prévia (sem gravar). As faltas a lançar são os agendados e confirmados com o
   * horário passado (faltaPodeSerLancada, com o fim do turno da ficha), as que a baixa vai lançar; os abertos do dia e
   * os de antes, sem a internação, vêm com as ações pela lista dos atendimentos (GET /atendimento/lista?abertos=true e
   * semInternacao=true).
   */
  async previa(ctx: RequestContext, dataPedida?: string): Promise<PreviaFechamento> {
    const fuso = ctx.tenant.timeZone;
    const agora = this.agendamentos.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const data = dataPedida ?? hoje;
    this.conferirDia(data, hoje);
    const unidadeId = ctx.session.unitId;
    const inicio = instanteLocal(data, '00:00', fuso);
    const fim = instanteLocal(somarDias(data, 1), '00:00', fuso);
    const [ativos, abertosDoDia, pendentesAnteriores, fechamento] = await Promise.all([
      ctx.db.appointment.findMany({
        where: { unitId: unidadeId, date: dataDb(data), status: { in: [...SITUACOES_ATIVAS] } },
        select: { id: true, scheduleId: true, date: true, startsAt: true, ticket: true, extra: true },
      }),
      ctx.db.encounter.count({ where: { unitId: unidadeId, startedAt: { gte: inicio, lt: fim }, status: { in: [...SITUACOES_ABERTAS] }, ...SEM_INTERNACAO } }),
      ctx.db.encounter.count({ where: { unitId: unidadeId, startedAt: { lt: inicio }, status: { in: [...SITUACOES_ABERTAS] }, ...SEM_INTERNACAO } }),
      this.fechamentoDoDia(ctx.db, unidadeId, data),
    ]);
    const fimDoTurno = await this.agendamentos.fimDosTurnos(ctx.db, ativos, fuso);
    const vencidos = ativos.filter((a) => faltaPodeSerLancada({ data, inicio: a.startsAt, ficha: a.ticket, fimDoTurno: fimDoTurno.get(a.id) ?? null }, agora, hoje)).length;
    return { data, faltasALancar: vencidos, aindaNoHorario: ativos.length - vencidos, abertosDoDia, pendentesAnteriores, fechamento };
  }

  /**
   * POST /atendimento/dia/fechamento: lança as faltas vencidas (AgendamentosService.baixaDeFaltas do dia, todas as
   * agendas da unidade: ela trava os agendamentos e relê a situação, e quem chegou não vira falta), lê o resumo depois
   * dela e grava a linha do dia por INSERT ... ON CONFLICT (o segundo fechamento, também o simultâneo, soma `runs` e
   * lança só o que ainda faltava); closed_at = GREATEST(...) não volta o relógio. Não encerra nenhum atendimento.
   */
  async fechar(ctx: RequestContext, data: string): Promise<ResultadoFechamento> {
    this.conferirDia(data, this.hoje(ctx));
    const { lancadas } = await this.agendamentos.baixaDeFaltas(ctx, { data, agendaId: null });
    const resumo = await this.resumo(ctx, data, lancadas);
    const agora = this.agendamentos.agora().toISOString();
    const unidadeId = ctx.session.unitId;
    const usuarioId = ctx.session.userId;
    const linha = await ctx.db.$transaction(async (tx) => {
      const [gravada] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO day_closings (unit_id, date, first_closed_at, first_closed_by, closed_at, closed_by, runs, summary)
        VALUES (${unidadeId}::uuid, ${data}::date, ${agora}::timestamptz AT TIME ZONE 'UTC', ${usuarioId}::uuid, ${agora}::timestamptz AT TIME ZONE 'UTC', ${usuarioId}::uuid, 1, ${JSON.stringify(resumo)}::jsonb)
        ON CONFLICT (unit_id, date) DO UPDATE
           SET runs = day_closings.runs + 1, closed_by = EXCLUDED.closed_by, summary = EXCLUDED.summary, closed_at = GREATEST(day_closings.closed_at, EXCLUDED.closed_at)
        RETURNING id::text AS id`;
      const l = await tx.dayClosing.findUniqueOrThrow({ where: { id: gravada!.id } });
      await this.audit.record(ctx, tx, { action: 'atendimento.fechar_dia', entityType: 'DayClosing', entityId: l.id, payload: { data, vezes: l.runs, ...resumo } });
      return l;
    }, OPCOES_TX);
    const usuarios = await carregarUsuarios(ctx.db, [linha.firstClosedBy, linha.closedBy]);
    return { fechamento: fechamentoDto(linha, usuarios), faltasLancadas: lancadas };
  }

  /**
   * O resumo do dia (ResumoFechamento), lido depois das faltas: os agendamentos do dia (sem os cancelados e os
   * remarcados), as chegadas e as faltas; os atendimentos que começaram no dia (o intervalo das 00:00 às 24:00 do fuso)
   * pela situação exibida; os abertos de dias anteriores que continuam abertos. A internação não entra (SEM_INTERNACAO).
   */
  private async resumo(ctx: RequestContext, data: string, faltasLancadas: number): Promise<ResumoFechamento> {
    const fuso = ctx.tenant.timeZone;
    const unidadeId = ctx.session.unitId;
    const inicio = instanteLocal(data, '00:00', fuso);
    const fim = instanteLocal(somarDias(data, 1), '00:00', fuso);
    const [grupos, atendimentos, pendentesAnteriores] = await Promise.all([
      ctx.db.appointment.groupBy({ by: ['status'], where: { unitId: unidadeId, date: dataDb(data) }, _count: { _all: true } }),
      ctx.db.encounter.findMany({ where: { unitId: unidadeId, startedAt: { gte: inicio, lt: fim }, ...SEM_INTERNACAO }, select: { status: true, realizedAt: true, notes: { select: SELECT_REGISTRO } } }),
      ctx.db.encounter.count({ where: { unitId: unidadeId, startedAt: { lt: inicio }, status: { in: [...SITUACOES_ABERTAS] }, ...SEM_INTERNACAO } }),
    ]);
    const n = (s: SituacaoAgendamento) => grupos.find((g) => g.status === s)?._count._all ?? 0;
    const exibidas = atendimentos.map((e) => exibidaDe(e, e.notes.map(registroDaRegra)));
    const conta = (s: SituacaoExibidaAtendimento) => exibidas.filter((x) => x === s).length;
    return {
      agendados: grupos.filter((g) => g.status !== 'CANCELADO' && g.status !== 'REMARCADO').reduce((t, g) => t + g._count._all, 0),
      chegadas: n('ATENDIDO'),
      faltas: n('FALTOU'),
      faltasLancadas,
      realizados: conta('REALIZADO'),
      aguardandoPreceptor: conta('AGUARDANDO_PRECEPTOR'),
      encerradosSemRegistro: conta('ENCERRADO_SEM_REGISTRO'),
      cancelados: conta('CANCELADO'),
      evasoes: conta('EVADIU'),
      deixadosAbertos: atendimentos.filter((e) => aberto(e.status)).length,
      pendentesAnteriores,
    };
  }

  private async fechamentoDoDia(db: Db, unidadeId: string, data: string): Promise<FechamentoDoDia | null> {
    const l = await db.dayClosing.findUnique({ where: { unitId_date: { unitId: unidadeId, date: dataDb(data) } } });
    if (!l) return null;
    return fechamentoDto(l, await carregarUsuarios(db, [l.firstClosedBy, l.closedBy]));
  }
}

function fechamentoDto(l: { date: Date; firstClosedAt: Date; firstClosedBy: string; closedAt: Date; closedBy: string; runs: number; summary: unknown }, usuarios: ReadonlyMap<string, UsuarioRef>): FechamentoDoDia {
  return {
    data: dataTexto(l.date),
    primeiroEm: l.firstClosedAt.toISOString(),
    primeiroPor: usuarioDe(usuarios, l.firstClosedBy),
    ultimoEm: l.closedAt.toISOString(),
    ultimoPor: usuarioDe(usuarios, l.closedBy),
    vezes: l.runs,
    resumo: l.summary as ResumoFechamento,
  };
}
