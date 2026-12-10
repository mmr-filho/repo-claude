import { HttpStatus, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { TenantClient, TenantInfo, TenantPrisma } from '@omnisaude/database';
import {
  CBO_DENTISTA_PREFIXO,
  chegadaTardiaPermitida,
  conferirEncaixe,
  conferirMarcacao,
  decidirChegada,
  dentroDoHorizonte,
  DIAS_PARA_DESFAZER_FALTA,
  diasEntre,
  ERROS_AGENDA,
  ERROS_ATENDIMENTO,
  faltaPodeSerLancada,
  fimDoTurnoDeFichas,
  instanteLocal,
  interpretarBusca,
  localDateString,
  roleHasPermission,
  rotuloDaVaga,
  situacaoAntesDaChegada,
  situacaoExibidaDoAtendimento,
  SITUACOES_AGENDAMENTO,
  SITUACOES_ATIVAS,
  SITUACOES_QUE_OCUPAM,
  somarDias,
  tipoDoAtendimentoDaAgenda,
  type AgendamentosDoPaciente,
  type AtendimentoAbertoDaPessoa,
  type AtendimentoRef,
  type CanalAgendamento,
  type CanalDaEquipe,
  type CodigoErroAgenda,
  type ComprovanteAgendamento,
  type DetalheAgendamento,
  type DiaGerado,
  type EventoDoAgendamento,
  type ItemListaEspera,
  type LinhaAbsenteismo,
  type ListaAgendamentos,
  type ResumoAgenda,
  type SituacaoAgendamento,
  type SituacaoAtendimento,
  type TipoAtendimento,
  type VagaLivre,
  type VagasDaSolicitacao,
} from '@omnisaude/shared';
import type { RequestContext } from '../../core/context';
import { DomainError, MSG_OPERACAO_SIMULTANEA, notFound } from '../../core/errors';
import { RealtimeService } from '../../core/realtime.service';
import { MessagingService, type AppointmentReply, type SystemContext } from '../integrations/messaging.service';
import type { EncaixeEntrada, FiltroAgendamentosEntrada } from './agendamentos.schemas';
import { AgendasService, OPCOES_TX } from './agendas.service';
import { comprovanteDoAgendamento, detalhesDeAgendamento, eventosDosAgendamentos, itensListaEspera, pdfDoComprovante } from './apresentacao-agendamentos';
import { agendaRef, foraDasSolicitacoes, itensDeAgendamento, motivoSemVagas, nomeDe, resumoAgenda } from './apresentacao';
import { auditar, autorDaSessao, registrarEvento, registrarEventos, semSessao, type Ator } from './eventos';
import { ListaEsperaService } from './lista-espera.service';
import { chaveDoDia, esbarrouNaVaga, VagasService, type AgendaCarregada, type Db } from './vagas.service';

const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const ativa = (s: string) => SITUACOES_ATIVAS.includes(s as SituacaoAgendamento);
/** A agenda de saúde bucal (cirurgião-dentista, 2232; técnico e auxiliar em saúde bucal, 3224): a do acolhimento odontológico. */
const agendaOdontologica = (cbo: string) => cbo.startsWith(CBO_DENTISTA_PREFIXO) || cbo.startsWith('3224');

/** O tipo do atendimento que o acolhimento da recepção abre (encounters.kind). */
export type TipoDoAcolhimento = 'URGENCIA' | 'AMBULATORIAL' | 'ODONTOLOGICO';

/** O atendimento aberto da pessoa na unidade (decidirChegada), com o início (o AtendimentoRef do 409). */
export type AbertoDaPessoa = AtendimentoAbertoDaPessoa & { inicio: string };

/**
 * 409 ATENDIMENTO_ABERTO (a chegada e o acolhimento) com o atendimento que impede em `details.atendimento` (a chegada
 * em lote o devolve no item; a tela leva a ele para encerrar, cancelar ou marcar a evasão).
 */
export function erroAtendimentoAberto(e: AbertoDaPessoa): DomainError {
  const atendimento: AtendimentoRef = { id: e.id, codigo: e.codigo, tipo: e.tipo, situacao: e.situacao, exibida: situacaoExibidaDoAtendimento({ situacao: e.situacao, registros: [] }), inicio: e.inicio };
  return new DomainError('ATENDIMENTO_ABERTO', ERROS_ATENDIMENTO.ATENDIMENTO_ABERTO.mensagem, HttpStatus.CONFLICT, { encounterId: e.id, atendimento });
}
export const erroAgenda = (codigo: CodigoErroAgenda, mensagem?: string, details?: unknown) => new DomainError(codigo, mensagem ?? ERROS_AGENDA[codigo].mensagem, ERROS_AGENDA[codigo].status as HttpStatus, details);
const campoInvalido = (path: string, message: string) => new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path, message }]);

/** A situação que não permite a ação, com a situação de agora na mensagem (o segundo pedido simultâneo vê a do primeiro). */
export function situacaoNaoPermite(a: { status: string; date: Date }, hoje?: string): DomainError {
  const passou = hoje !== undefined && ativa(a.status) && dataTexto(a.date) < hoje;
  const agora = passou ? 'de um dia que já passou' : (SITUACOES_AGENDAMENTO[a.status as SituacaoAgendamento] ?? a.status).toLowerCase();
  return erroAgenda('SITUACAO_NAO_PERMITE', `${ERROS_AGENDA.SITUACAO_NAO_PERMITE.mensagem} (agendamento ${agora})`);
}

/** Identificador curto e estável de um horário (aceito nos botões do WhatsApp). */
export const slotId = (d: Date) => Math.floor(d.getTime() / 60_000).toString(36);
const slotFromId = (id: string) => new Date(parseInt(id, 36) * 60_000);

/** O agendamento gravado, como os serviços o devolvem (as rotas montam o DetalheAgendamento a partir do id). */
export interface AgendamentoGravado {
  id: string;
  agendaId: string;
  unidadeId: string;
  pacienteId: string;
  data: string;
  inicio: Date;
  fim: Date;
  posicao: number | null;
  ficha: number | null;
}

export interface PedidoDeMarcacao {
  agendaId: string;
  pacienteId: string;
  inicio: Date | string;
  tipo: string;
  /** Padrão: a unidade da sessão; sem sessão (o cidadão), a da agenda. */
  solicitanteId?: string | null;
  canal: CanalAgendamento;
  observacao?: string | null;
  /** O item da lista de espera atendido (passa a AGENDADO). */
  listaEsperaId?: string | null;
}

export interface PedidoDeRemarcacao {
  /** Padrão: a mesma agenda (outra só da mesma unidade). */
  agendaId?: string;
  inicio: Date | string;
  /** Padrão: o tipo do anterior. */
  tipo?: string;
  /** Padrão: a solicitante do anterior. */
  solicitanteId?: string | null;
  motivo: string;
  canal: CanalAgendamento;
  /** undefined: a do anterior. */
  observacao?: string | null;
}

/**
 * Onde a ação vale: a unidade da sessão nas rotas de /agenda (o agendamento e a agenda de outra unidade respondem 404);
 * nulo na regulação (exigirExecutante), no assistente do WhatsApp e no aplicativo (cada um confere a pessoa).
 */
export interface Escopo {
  unidadeId?: string | null;
}

/** Horário livre como o WhatsApp e a regulação o usam (o id curto vai no botão). */
export interface HorarioLivre {
  id: string;
  startsAt: Date;
  endsAt: Date;
  ficha: number | null;
}

/**
 * Os agendamentos (etapa AGENDAMENTOS, docs/AGENDA.md seções 4, 7 e 8): marcar com a trava (a pessoa, os agendamentos,
 * os dias em ordem crescente, a lista de espera), encaixar, confirmar, cancelar, lançar e desfazer a falta, registrar a
 * chegada, remarcar e a baixa de faltas; a lista, o detalhe, o histórico, os da pessoa, o absenteísmo e o comprovante;
 * a resposta ao lembrete do WhatsApp. Todo caminho que muda um agendamento passa por aqui (a equipe, a regulação, o
 * assistente do WhatsApp e o aplicativo do cidadão), com o evento e a trilha de auditoria na mesma transação; a trilha é
 * a última gravação (ela trava a cadeia até o fim da transação).
 */
@Injectable()
export class AgendamentosService implements OnModuleInit {
  private readonly logger = new Logger('Agendamentos');

  constructor(
    private readonly vagas: VagasService,
    private readonly agendas: AgendasService,
    private readonly listaEspera: ListaEsperaService,
    private readonly messaging: MessagingService,
    private readonly realtime: RealtimeService,
  ) {}

  /** O relógio é o de AgendasService (os testes trocam um só). */
  agora(): Date {
    return this.agendas.agora();
  }

  onModuleInit() {
    this.messaging.onAppointmentReply((sys, reply) => this.respostaDoLembrete(sys, reply));
  }

  // ─── Marcar ─────────────────────────────────────────────────────────────────

  /**
   * Marca na vaga que começa em `inicio` (seção 4): trava a pessoa (relê o óbito e a unificação), confere a agenda, a
   * data, o tipo e a solicitante, garante e trava a linha do dia, confere com `conferirMarcacao` (na ficha, a menor livre
   * do turno), grava o agendamento, o evento MARCADO, os totais do dia e o item da lista de espera atendido. Depois do
   * commit, agenda a confirmação pelo WhatsApp e avisa as telas.
   */
  async marcar(ator: Ator, p: PedidoDeMarcacao, escopo: Escopo = {}): Promise<AgendamentoGravado> {
    const agora = this.agora();
    const gravado = await this.emTransacao(ator.db, async (tx) => {
      const g = await this.marcarNaTransacao(tx, ator, p, { unidadeId: escopo.unidadeId ?? null, agora });
      await auditar(tx, ator, {
        action: 'agenda.marcar',
        entityType: 'Appointment',
        entityId: g.id,
        payload: { agendaId: g.agendaId, data: g.data, inicio: g.inicio.toISOString(), posicao: g.posicao, ficha: g.ficha, tipo: p.tipo, canal: p.canal, listaEsperaId: p.listaEsperaId ?? null },
      });
      return g;
    });
    await this.depois(ator, { confirmar: [gravado.id], avisar: [gravado] });
    return gravado;
  }

  /** A marcação dentro da transação de quem chama (marcar, remarcar e cada item do remanejamento). */
  async marcarNaTransacao(
    tx: Db,
    ator: Ator,
    p: PedidoDeMarcacao,
    o: { unidadeId: string | null; agora: Date; remarcacaoDe?: string | null; diasJuntos?: { agendaId: string; data: string }[]; pessoaTravada?: boolean },
  ): Promise<AgendamentoGravado> {
    const fuso = ator.tenant.timeZone;
    const inicio = p.inicio instanceof Date ? p.inicio : new Date(p.inicio);
    if (Number.isNaN(inicio.getTime())) throw campoInvalido('inicio', 'Horário inválido');
    const data = localDateString(inicio, fuso);
    if (!o.pessoaTravada) await this.vagas.travarPessoa(tx, p.pacienteId);
    let agenda = await this.vagas.carregarAgenda(tx, p.agendaId, fuso, o.unidadeId ?? undefined);
    const hoje = this.vagas.hoje(fuso, o.agora);
    this.conferirAgenda(agenda, hoje);
    if (data < hoje) throw erroAgenda('DIA_PASSADO');
    if (!dentroDoHorizonte(data, hoje, agenda.horizonteDias)) throw erroAgenda('FORA_DO_HORIZONTE');
    await this.conferirTipo(tx, p.tipo);
    const solicitanteId = await this.conferirSolicitante(tx, p.solicitanteId ?? ator.session?.unitId ?? agenda.unidadeId);

    await this.vagas.garantirDia(tx, agenda, data, fuso);
    const linhas = await this.vagas.travarDias(tx, [{ agendaId: agenda.id, data }, ...(o.diasJuntos ?? [])]);
    const linha = linhas.find((l) => l.agendaId === p.agendaId && l.data === data) ?? null;
    agenda = await this.agendaDepoisDaTrava(tx, p.agendaId, fuso, o.unidadeId ?? undefined, data, hoje);
    const dia = await this.vagas.diaGerado(tx, agenda, data, fuso);
    const ags = await this.vagas.agendamentosDoDia(tx, agenda.id, data);
    const r = conferirMarcacao({ dia, agendamentos: ags, inicio, tipo: p.tipo, solicitanteId, pacienteId: p.pacienteId, agora: o.agora, fuso, ignorar: o.remarcacaoDe ?? null });
    if (!r.ok) throw erroAgenda(r.recusa, r.mensagem);
    const autor = autorDaSessao(ator.session);
    const novo = await tx.appointment.create({
      data: {
        scheduleId: agenda.id,
        unitId: agenda.unidadeId,
        requestingUnitId: solicitanteId,
        patientId: p.pacienteId,
        professionalId: agenda.profissionalId,
        date: dataDb(data),
        startsAt: r.vaga.inicio,
        endsAt: r.vaga.fim,
        seat: r.posicao,
        ticket: r.ficha,
        kind: p.tipo,
        channel: p.canal,
        notes: p.observacao?.trim() || null,
        createdBy: autor.usuarioId,
        rescheduledFromId: o.remarcacaoDe ?? null,
      },
      select: { id: true },
    });
    await registrarEvento(tx, autor, {
      agendamentoId: novo.id,
      tipo: 'MARCADO',
      canal: p.canal,
      dados: { inicio: r.vaga.inicio.toISOString(), posicao: r.posicao, ficha: r.ficha, solicitanteId, listaEsperaId: p.listaEsperaId ?? null, remarcacaoDe: o.remarcacaoDe ?? null },
    });
    if (linha) await this.vagas.atualizarTotaisDoDia(tx, linha, dia, o.agora);
    if (p.listaEsperaId) await this.listaEspera.atender(tx, { id: p.listaEsperaId, unidadeId: agenda.unidadeId, pacienteId: p.pacienteId });
    return { id: novo.id, agendaId: agenda.id, unidadeId: agenda.unidadeId, pacienteId: p.pacienteId, data, inicio: r.vaga.inicio, fim: r.vaga.fim, posicao: r.posicao, ficha: r.ficha };
  }

  /** A agenda aceita marcação: ativa e oferecendo vagas (profissional ativo e lotado, grade em vigor ou futura). */
  private conferirAgenda(agenda: AgendaCarregada, hoje: string) {
    if (!agenda.ativa) throw erroAgenda('AGENDA_ENCERRADA');
    if (motivoSemVagas(agenda, hoje)) throw erroAgenda('AGENDA_SEM_VAGAS');
  }

  /**
   * A agenda lida de novo depois da trava do dia (docs/AGENDA.md, seção 4, passo 4): a versão nova, o encerramento ou o
   * horizonte que outra transação gravou enquanto o pedido esperava a linha do dia valem aqui. Sem isso, o pedido
   * conferia com a grade lida antes da trava e gravava os totais dela na linha do dia.
   */
  private async agendaDepoisDaTrava(tx: Db, agendaId: string, fuso: string, unidadeId: string | undefined, data: string, hoje: string): Promise<AgendaCarregada> {
    const agenda = await this.vagas.carregarAgenda(tx, agendaId, fuso, unidadeId);
    this.conferirAgenda(agenda, hoje);
    if (!dentroDoHorizonte(data, hoje, agenda.horizonteDias)) throw erroAgenda('FORA_DO_HORIZONTE');
    return agenda;
  }

  private async conferirTipo(tx: Db, tipo: string) {
    const t = await tx.slotType.findUnique({ where: { code: tipo }, select: { active: true } });
    if (!t) throw campoInvalido('tipo', 'Tipo de vaga inexistente');
    if (!t.active) throw erroAgenda('TIPO_VAGA_INATIVO');
  }

  private async conferirSolicitante(tx: Db, id: string): Promise<string> {
    const u = await tx.unit.findUnique({ where: { id }, select: { active: true } });
    if (!u?.active) throw campoInvalido('solicitanteId', 'Unidade solicitante inativa ou inexistente');
    return id;
  }

  /** A transação da marcação: o índice único da vaga (23505) vira 409 VAGA_OCUPADA. */
  async emTransacao<T>(db: TenantClient, fn: (tx: Db) => Promise<T>): Promise<T> {
    try {
      return await db.$transaction(fn, OPCOES_TX);
    } catch (err) {
      if (esbarrouNaVaga(err)) throw erroAgenda('VAGA_OCUPADA');
      throw err;
    }
  }

  // ─── Encaixe ────────────────────────────────────────────────────────────────

  /**
   * O encaixe (agenda.encaixar): vaga extra, fora das posições e das cotas, na hora pedida ou no início do primeiro turno
   * que ainda não acabou; motivo obrigatório; quem faz é quem autoriza; limite de encaixes por dia da agenda.
   */
  async encaixar(ctx: RequestContext, e: EncaixeEntrada): Promise<AgendamentoGravado> {
    const agora = this.agora();
    const fuso = ctx.tenant.timeZone;
    const canal: CanalDaEquipe = e.canal ?? 'RECEPCAO';
    const gravado = await this.emTransacao(ctx.db, async (tx) => {
      await this.vagas.travarPessoa(tx, e.pacienteId);
      let agenda = await this.vagas.carregarAgenda(tx, e.agendaId, fuso, ctx.session.unitId);
      const hoje = this.vagas.hoje(fuso, agora);
      this.conferirAgenda(agenda, hoje);
      if (e.data < hoje) throw erroAgenda('DIA_PASSADO');
      if (!dentroDoHorizonte(e.data, hoje, agenda.horizonteDias)) throw erroAgenda('FORA_DO_HORIZONTE');
      await this.conferirTipo(tx, e.tipo);
      const solicitanteId = await this.conferirSolicitante(tx, e.solicitanteId ?? ctx.session.unitId);

      await this.vagas.garantirDia(tx, agenda, e.data, fuso);
      const linha = await this.vagas.travarDia(tx, agenda.id, e.data);
      agenda = await this.agendaDepoisDaTrava(tx, e.agendaId, fuso, ctx.session.unitId, e.data, hoje);
      const dia = await this.vagas.diaGerado(tx, agenda, e.data, fuso);
      const ags = await this.vagas.agendamentosDoDia(tx, agenda.id, e.data);
      const inicio = e.hora ? instanteLocal(e.data, e.hora, fuso) : inicioDoEncaixe(dia, fuso, agora);
      const c = conferirEncaixe({ dia, agendamentos: ags, inicio, pacienteId: e.pacienteId, limitePorDia: agenda.encaixesPorDia, agora, fuso });
      if (!c.ok) throw erroAgenda(c.recusa, c.mensagem);
      const turno = dia.versao!.turnos[c.turno]!;
      const autor = autorDaSessao(ctx.session);
      const novo = await tx.appointment.create({
        data: {
          scheduleId: agenda.id,
          unitId: agenda.unidadeId,
          requestingUnitId: solicitanteId,
          patientId: e.pacienteId,
          professionalId: agenda.profissionalId,
          date: dataDb(e.data),
          startsAt: inicio,
          // A duração do horário do turno (na ficha, a posição de 1 minuto).
          endsAt: new Date(inicio.getTime() + (turno.duracaoMin ?? 1) * 60_000),
          seat: null,
          ticket: null,
          kind: e.tipo,
          channel: canal,
          extra: true,
          extraAuthorizedBy: ctx.session.userId,
          extraReason: e.motivo,
          notes: e.observacao,
          createdBy: ctx.session.userId,
        },
        select: { id: true, startsAt: true, endsAt: true },
      });
      await registrarEvento(tx, autor, { agendamentoId: novo.id, tipo: 'ENCAIXE', canal, motivo: e.motivo, dados: { inicio: inicio.toISOString(), autorizadoPor: ctx.session.userId } });
      if (linha) await this.vagas.atualizarTotaisDoDia(tx, linha, dia, agora);
      await auditar(tx, ctx, { action: 'agenda.encaixe', entityType: 'Appointment', entityId: novo.id, payload: { agendaId: agenda.id, data: e.data, inicio: inicio.toISOString(), tipo: e.tipo, canal } });
      return { id: novo.id, agendaId: agenda.id, unidadeId: agenda.unidadeId, pacienteId: e.pacienteId, data: e.data, inicio: novo.startsAt, fim: novo.endsAt, posicao: null, ficha: null };
    });
    await this.depois(ctx, { confirmar: [gravado.id], avisar: [gravado] });
    return gravado;
  }

  // ─── Ações ──────────────────────────────────────────────────────────────────

  /** Trava os agendamentos (FOR NO KEY UPDATE, em ordem de id) e os lê de novo depois da trava. */
  async travarAgendamentos(tx: Db, ids: readonly string[]) {
    if (!ids.length) return [];
    await tx.$queryRaw`SELECT id::text AS id FROM appointments WHERE id = ANY(${[...ids]}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
    return tx.appointment.findMany({ where: { id: { in: [...ids] } } });
  }

  async travarAgendamento(tx: Db, id: string, escopo: Escopo) {
    const [a] = await this.travarAgendamentos(tx, [id]);
    if (!a || (escopo.unidadeId && a.unitId !== escopo.unidadeId)) throw notFound('Agendamento');
    return a;
  }

  /** Há agendamento novo ligado a este numa situação que ocupa vaga (a remarcação ativa). */
  async remarcacaoAtiva(tx: Db, id: string): Promise<boolean> {
    return (await tx.appointment.count({ where: { rescheduledFromId: id, status: { in: [...SITUACOES_QUE_OCUPAM] } } })) > 0;
  }

  /**
   * Agendamento da regulação que a solicitação não acompanha mais (foraDasSolicitacoes, pela cadeia das remarcações):
   * quem agenda de novo é a regulação.
   */
  async foraDaSolicitacao(tx: Db, a: { id: string }): Promise<boolean> {
    return (await foraDasSolicitacoes(tx, [a.id])).has(a.id);
  }

  /** Confirma o agendado de hoje em diante (a equipe com o canal escolhido, o WhatsApp, o aplicativo). */
  async confirmar(ator: Ator, id: string, canal: CanalAgendamento, escopo: Escopo = {}): Promise<void> {
    const agora = this.agora();
    const a = await ator.db.$transaction(async (tx) => {
      const a = await this.travarAgendamento(tx, id, escopo);
      const hoje = this.vagas.hoje(ator.tenant.timeZone, agora);
      if (a.status !== 'AGENDADO' || dataTexto(a.date) < hoje) throw situacaoNaoPermite(a, hoje);
      const autor = autorDaSessao(ator.session);
      await tx.appointment.update({ where: { id }, data: { status: 'CONFIRMADO', confirmedAt: agora, confirmedBy: autor.usuarioId, confirmationChannel: canal } });
      await registrarEvento(tx, autor, { agendamentoId: id, tipo: 'CONFIRMADO', canal });
      await auditar(tx, ator, { action: 'agenda.confirmar', entityType: 'Appointment', entityId: id, payload: { canal } });
      return a;
    }, OPCOES_TX);
    this.agendas.avisar(ator, a.unitId, a.scheduleId, dataTexto(a.date));
  }

  /**
   * Cancela o agendado ou confirmado de hoje em diante (o de um dia que passou é falta: o passado não muda), com motivo
   * e canal, e oferece a vaga ao primeiro da lista de espera do CBO (OFERTADO e `agenda.vaga_liberada`) se o horário
   * ainda não passou (na ficha e no encaixe do turno de fichas, o fim do turno: faltaPodeSerLancada).
   */
  async cancelar(ator: Ator, id: string, c: { motivo: string; canal: CanalAgendamento }, escopo: Escopo = {}): Promise<{ ofertadaA: string | null }> {
    const agora = this.agora();
    const fuso = ator.tenant.timeZone;
    const r = await ator.db.$transaction(async (tx) => {
      const a = await this.travarAgendamento(tx, id, escopo);
      const hoje = this.vagas.hoje(fuso, agora);
      if (!ativa(a.status) || dataTexto(a.date) < hoje) throw situacaoNaoPermite(a, hoje);
      const autor = autorDaSessao(ator.session);
      const motivo = c.motivo.trim();
      await tx.appointment.update({ where: { id }, data: { status: 'CANCELADO', cancelledAt: agora, cancelledBy: autor.usuarioId, cancelChannel: c.canal, cancelReason: motivo } });
      const { cbo } = await tx.schedule.findUniqueOrThrow({ where: { id: a.scheduleId }, select: { cbo: true } });
      const fimDoTurno = (await this.fimDosTurnos(tx, [a], fuso)).get(a.id) ?? null;
      const passou = faltaPodeSerLancada({ data: dataTexto(a.date), inicio: a.startsAt, ficha: a.ticket, fimDoTurno }, agora, hoje);
      const ofertadaA = passou ? null : await this.listaEspera.ofertar(tx, { unidadeId: a.unitId, cbo, agendamentoId: id });
      await registrarEvento(tx, autor, { agendamentoId: id, tipo: 'CANCELADO', canal: c.canal, motivo, dados: { lote: null, ofertadaA } });
      await auditar(tx, ator, { action: 'agenda.cancelar', entityType: 'Appointment', entityId: id, payload: { canal: c.canal, ofertadaA } });
      return { a, ofertadaA };
    }, OPCOES_TX);
    if (r.ofertadaA) this.realtime.emitToUnit(ator.tenant.id, r.a.unitId, 'agenda.vaga_liberada', { appointmentId: id, startsAt: r.a.startsAt, waitlistEntryId: r.ofertadaA });
    await this.depois(ator, { cancelarMensagens: [id], avisar: [{ unidadeId: r.a.unitId, agendaId: r.a.scheduleId, data: dataTexto(r.a.date) }] });
    return { ofertadaA: r.ofertadaA };
  }

  /** Lança a falta depois do horário (na ficha, depois do fim do turno: faltaPodeSerLancada). A regulação grava o canal dela. */
  async falta(ator: Ator, id: string, escopo: Escopo & { canal?: CanalAgendamento } = {}): Promise<void> {
    const agora = this.agora();
    const fuso = ator.tenant.timeZone;
    const a = await ator.db.$transaction(async (tx) => {
      const a = await this.travarAgendamento(tx, id, escopo);
      const hoje = this.vagas.hoje(fuso, agora);
      if (!ativa(a.status)) throw situacaoNaoPermite(a);
      const fimDoTurno = (await this.fimDosTurnos(tx, [a], fuso)).get(a.id) ?? null;
      if (!faltaPodeSerLancada({ data: dataTexto(a.date), inicio: a.startsAt, ficha: a.ticket, fimDoTurno }, agora, hoje)) throw erroAgenda('FALTA_ANTES_DO_HORARIO');
      const autor = autorDaSessao(ator.session);
      const canal = escopo.canal ?? 'RECEPCAO';
      await tx.appointment.update({ where: { id }, data: { status: 'FALTOU', noShowAt: agora, noShowBy: autor.usuarioId } });
      await registrarEvento(tx, autor, { agendamentoId: id, tipo: 'FALTA', canal, dados: { baixa: false } });
      await auditar(tx, ator, { action: 'agenda.falta', entityType: 'Appointment', entityId: id, payload: { canal } });
      return a;
    }, OPCOES_TX);
    this.agendas.avisar(ator, a.unitId, a.scheduleId, dataTexto(a.date));
  }

  /**
   * Desfaz a falta até DIAS_PARA_DESFAZER_FALTA dias depois do dia, sem atendimento e sem remarcação ativa; o da regulação
   * que a solicitação não acompanha mais fica com a regulação. Volta a confirmado (se tinha confirmação) ou agendado.
   */
  async desfazerFalta(ctx: RequestContext, id: string, motivo: string): Promise<void> {
    const agora = this.agora();
    const a = await ctx.db.$transaction(async (tx) => {
      const a = await this.travarAgendamento(tx, id, { unidadeId: ctx.session.unitId });
      const hoje = this.vagas.hoje(ctx.tenant.timeZone, agora);
      if (a.status !== 'FALTOU') throw situacaoNaoPermite(a);
      if (await this.foraDaSolicitacao(tx, a)) throw erroAgenda('SITUACAO_NAO_PERMITE', 'Agendamento da regulação que a solicitação não acompanha mais: quem agenda de novo é a regulação');
      if (await this.remarcacaoAtiva(tx, a.id)) throw erroAgenda('JA_REMARCADO');
      const atendimento = await tx.encounter.findUnique({ where: { appointmentId: id }, select: { id: true } });
      if (atendimento || diasEntre(dataTexto(a.date), hoje) > DIAS_PARA_DESFAZER_FALTA) throw erroAgenda('PRAZO_DESFAZER_FALTA');
      const volta: SituacaoAgendamento = a.confirmedAt ? 'CONFIRMADO' : 'AGENDADO';
      await tx.appointment.update({ where: { id }, data: { status: volta, noShowAt: null, noShowBy: null } });
      await registrarEvento(tx, autorDaSessao(ctx.session), { agendamentoId: id, tipo: 'FALTA_DESFEITA', canal: 'RECEPCAO', motivo, dados: { situacaoAnterior: volta } });
      await auditar(tx, ctx, { action: 'agenda.falta_desfeita', entityType: 'Appointment', entityId: id, payload: { situacao: volta } });
      return a;
    }, OPCOES_TX);
    this.agendas.avisar(ctx, a.unitId, a.scheduleId, dataTexto(a.date));
  }

  /**
   * Registra a chegada (só no dia) e abre o atendimento, um por agendamento: repetir devolve o mesmo (jaRegistrada).
   * Lê o agendamento sem trava para saber a pessoa, trava a pessoa (FOR NO KEY UPDATE: a unificada e a falecida recusam)
   * e o agendamento, relê (a pessoa que mudou no meio, pela unificação, responde 409 OPERACAO_SIMULTANEA) e decide com os
   * atendimentos abertos da pessoa na unidade (decidirChegada, docs/ATENDIMENTO.md seção 5.4): sem aberto, abre o do
   * tipo da agenda (tipoDoAtendimentoDaAgenda); o avulso de hoje que combina é ligado ao agendamento (o responsável vazio
   * vira o profissional da agenda); outro aberto recusa (409 ATENDIMENTO_ABERTO, com o atendimento que impede). A trava
   * da pessoa faz a chegada e o acolhimento simultâneos da mesma pessoa abrirem um atendimento só; a do agendamento faz a
   * segunda chegada simultânea esperar a primeira e ver o atendimento dela. Pelo acolhimento da recepção
   * (`acolhimento`), o atendimento leva o tipo escolhido e a senha, que fica finalizada na mesma transação (ligada ao
   * atendimento que já existia, quando a chegada liga).
   */
  async chegada(ctx: RequestContext, id: string, acolhimento?: { tipo: TipoDoAcolhimento; senhaId: string | null }): Promise<{ atendimentoId: string; jaRegistrada: boolean }> {
    return this.registrarChegada(ctx, id, { acolhimento });
  }

  /**
   * A chegada tardia (POST /atendimento/agendamentos/:id/chegada-tardia): a falta lançada hoje (pela baixa ou pelo
   * fechamento do dia) volta e a chegada abre o atendimento, na mesma transação, com o motivo no evento FALTA_DESFEITA.
   * Só no dia, sem atendimento, sem remarcação ativa e fora do agendamento que a falta devolveu à regulação
   * (chegadaTardiaPermitida; senão 422 CHEGADA_TARDIA_NAO_PERMITIDA).
   */
  async chegadaTardia(ctx: RequestContext, id: string, motivo: string): Promise<{ atendimentoId: string; jaRegistrada: boolean }> {
    return this.registrarChegada(ctx, id, { tardia: motivo.trim() });
  }

  private async registrarChegada(
    ctx: RequestContext,
    id: string,
    o: { acolhimento?: { tipo: TipoDoAcolhimento; senhaId: string | null }; tardia?: string },
  ): Promise<{ atendimentoId: string; jaRegistrada: boolean }> {
    const agora = this.agora();
    const fuso = ctx.tenant.timeZone;
    const unidadeId = ctx.session.unitId;
    const acolhimento = o.acolhimento;
    const tentar = () =>
      ctx.db.$transaction(async (tx) => {
        const lido = await tx.appointment.findUnique({ where: { id }, select: { patientId: true, unitId: true } });
        if (!lido || lido.unitId !== unidadeId) throw notFound('Agendamento');
        const hoje = this.vagas.hoje(fuso, agora);
        await this.vagas.travarPessoaDoAtendimento(tx, lido.patientId, hoje);
        const a = await this.travarAgendamento(tx, id, { unidadeId });
        if (a.patientId !== lido.patientId) throw new DomainError('OPERACAO_SIMULTANEA', MSG_OPERACAO_SIMULTANEA, HttpStatus.CONFLICT);
        const existente = await tx.encounter.findUnique({ where: { appointmentId: id }, select: { id: true } });
        if (existente) return { a, atendimentoId: existente.id, jaRegistrada: true };
        const autor = autorDaSessao(ctx.session);
        if (o.tardia !== undefined) {
          const permitida = chegadaTardiaPermitida(
            { situacao: a.status as SituacaoAgendamento, data: dataTexto(a.date), temAtendimento: false, remarcacaoAtiva: await this.remarcacaoAtiva(tx, a.id), foraDaSolicitacao: await this.foraDaSolicitacao(tx, a) },
            hoje,
          );
          if (!permitida) throw new DomainError('CHEGADA_TARDIA_NAO_PERMITIDA', ERROS_ATENDIMENTO.CHEGADA_TARDIA_NAO_PERMITIDA.mensagem, HttpStatus.UNPROCESSABLE_ENTITY);
          const volta = situacaoAntesDaChegada(a.confirmedAt);
          await registrarEvento(tx, autor, { agendamentoId: id, tipo: 'FALTA_DESFEITA', canal: 'RECEPCAO', motivo: o.tardia, dados: { situacaoAnterior: volta, chegadaTardia: true } });
        } else {
          if (!ativa(a.status)) throw situacaoNaoPermite(a);
          if (dataTexto(a.date) !== hoje) throw erroAgenda('CHEGADA_FORA_DO_DIA');
        }
        const { cbo } = await tx.schedule.findUniqueOrThrow({ where: { id: a.scheduleId }, select: { cbo: true } });
        const tipo: TipoAtendimento = acolhimento?.tipo ?? tipoDoAtendimentoDaAgenda(cbo);
        const abertos = await this.abertosDaPessoa(tx, a.patientId, unidadeId, fuso);
        const decisao = decidirChegada({ abertos, hoje, tipoDaAgenda: tipo, profissionalDaAgenda: a.professionalId });
        if (decisao.acao === 'RECUSAR') throw erroAtendimentoAberto(abertos.find((x) => x.id === decisao.atendimento.id)!);
        await tx.appointment.update({ where: { id }, data: { status: 'ATENDIDO', arrivedAt: agora, arrivedBy: ctx.session.userId, noShowAt: null, noShowBy: null } });
        let atendimentoId: string;
        if (decisao.acao === 'LIGAR') {
          atendimentoId = decisao.atendimentoId;
          const ligado = abertos.find((x) => x.id === atendimentoId)!;
          await tx.encounter.update({ where: { id: atendimentoId }, data: { appointmentId: a.id, formerAppointmentId: null, ...(ligado.responsavelId ? {} : { responsibleId: a.professionalId }) } });
        } else {
          const enc = await tx.encounter.create({
            data: {
              unitId: a.unitId,
              patientId: a.patientId,
              kind: tipo,
              appointmentId: a.id,
              ticketId: acolhimento?.senhaId ?? null,
              responsibleId: a.professionalId,
              startedAt: agora,
              createdBy: ctx.session.userId,
            },
            select: { id: true },
          });
          atendimentoId = enc.id;
        }
        if (acolhimento?.senhaId) await tx.ticket.update({ where: { id: acolhimento.senhaId }, data: { patientId: a.patientId, encounterId: atendimentoId, status: 'FINALIZADA' } });
        await registrarEvento(tx, autor, {
          agendamentoId: id,
          tipo: 'CHEGADA',
          canal: 'RECEPCAO',
          dados: { atendimentoId, ...(decisao.acao === 'LIGAR' ? { ligado: true } : {}), ...(o.tardia !== undefined ? { tardia: true } : {}) },
        });
        if (o.tardia !== undefined) await auditar(tx, ctx, { action: 'agenda.falta_desfeita', entityType: 'Appointment', entityId: id, payload: { situacao: 'ATENDIDO', chegadaTardia: true, atendimentoId } });
        await auditar(tx, ctx, {
          action: 'agenda.chegada',
          entityType: 'Encounter',
          entityId: atendimentoId,
          payload: { appointmentId: a.id, ...(decisao.acao === 'LIGAR' ? { ligado: true } : {}), ...(o.tardia !== undefined ? { tardia: true } : {}), ...(acolhimento ? { acolhimento } : {}) },
        });
        return { a, atendimentoId, jaRegistrada: false };
      }, OPCOES_TX);
    let r: Awaited<ReturnType<typeof tentar>>;
    try {
      r = await tentar();
    } catch (err) {
      if (!esbarrouNaVaga(err)) throw err;
      r = await tentar();
    }
    if (!r.jaRegistrada) this.agendas.avisar(ctx, r.a.unitId, r.a.scheduleId, dataTexto(r.a.date));
    return { atendimentoId: r.atendimentoId, jaRegistrada: r.jaRegistrada };
  }

  /**
   * Os atendimentos abertos da pessoa na unidade, travados (FOR NO KEY UPDATE, em ordem de id, depois da pessoa e do
   * agendamento) e lidos de novo: o encerramento que terminou enquanto a chegada esperava já não conta.
   */
  async abertosDaPessoa(tx: Db, pacienteId: string, unidadeId: string, fuso: string): Promise<AbertoDaPessoa[]> {
    const ids = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM encounters
       WHERE patient_id = ${pacienteId}::uuid AND unit_id = ${unidadeId}::uuid AND status IN ('ABERTO', 'TRIADO', 'EM_ATENDIMENTO')
       ORDER BY id FOR NO KEY UPDATE`;
    if (!ids.length) return [];
    const rows = await tx.encounter.findMany({
      where: { id: { in: ids.map((x) => x.id) }, status: { in: ['ABERTO', 'TRIADO', 'EM_ATENDIMENTO'] } },
      select: { id: true, code: true, status: true, kind: true, startedAt: true, responsibleId: true, appointment: { select: { id: true, date: true } } },
      orderBy: [{ startedAt: 'asc' }, { code: 'asc' }],
    });
    return rows.map((e) => ({
      id: e.id,
      codigo: e.code,
      situacao: e.status as SituacaoAtendimento,
      tipo: e.kind as TipoAtendimento,
      data: localDateString(e.startedAt, fuso),
      responsavelId: e.responsibleId,
      agendamento: e.appointment ? { id: e.appointment.id, data: dataTexto(e.appointment.date) } : null,
      inicio: e.startedAt.toISOString(),
    }));
  }

  /**
   * Desfaz a chegada na transação de quem chama (cancelar o atendimento e desfazer a chegada, docs/ATENDIMENTO.md seção
   * 5.4, que já travou a pessoa, o agendamento e o atendimento): o agendamento volta à situação de antes
   * (situacaoAntesDaChegada), sem a chegada e com a vaga, e o evento CHEGADA_ANULADA (canal RECEPCAO) leva o motivo.
   * Depois do commit, quem chama avisa as telas da agenda (`depois`).
   */
  async anularChegadaNaTransacao(
    tx: Db,
    ctx: RequestContext,
    a: { id: string; confirmedAt: Date | null },
    o: { motivo: string; atendimentoId: string; atendimentoMantido: boolean },
  ): Promise<SituacaoAgendamento> {
    const volta = situacaoAntesDaChegada(a.confirmedAt);
    await tx.appointment.update({ where: { id: a.id }, data: { status: volta, arrivedAt: null, arrivedBy: null } });
    await registrarEvento(tx, autorDaSessao(ctx.session), {
      agendamentoId: a.id,
      tipo: 'CHEGADA_ANULADA',
      canal: 'RECEPCAO',
      motivo: o.motivo,
      dados: { atendimentoId: o.atendimentoId, situacao: volta, atendimentoMantido: o.atendimentoMantido },
    });
    return volta;
  }

  /**
   * O agendamento de hoje que o acolhimento da recepção registra como chegada (o legado conta como executado o
   * agendamento com atendimento, AG07 e AG09; sem o vínculo, a baixa lançaria a falta de quem veio): o escolhido
   * (`agendamentoId`, que tem de ser da pessoa, de hoje, desta unidade, agendado ou confirmado); nenhum (`semAgendamento`,
   * ou a pessoa sem agendado nem confirmado hoje na unidade); o único do dia, quando o tipo combina com a agenda
   * (odontológico com a de saúde bucal, ambulatorial com as outras). Na urgência, com mais de um, ou quando o tipo não
   * combina, 409 AGENDADOS_HOJE com a lista, para a recepção escolher o da chegada ou acolher sem ele.
   */
  async agendamentoDoAcolhimento(ctx: RequestContext, p: { pacienteId: string; tipo: TipoDoAcolhimento; agendamentoId?: string; semAgendamento?: boolean }): Promise<string | null> {
    if (p.semAgendamento) return null;
    const fuso = ctx.tenant.timeZone;
    const hoje = this.vagas.hoje(fuso, this.agora());
    const doDia = await ctx.db.appointment.findMany({
      where: { patientId: p.pacienteId, unitId: ctx.session.unitId, date: dataDb(hoje), status: { in: [...SITUACOES_ATIVAS] } },
      select: { id: true, startsAt: true, ticket: true, schedule: { select: { name: true, cbo: true } } },
      orderBy: [{ startsAt: 'asc' }, { code: 'asc' }],
    });
    if (p.agendamentoId) {
      if (!doDia.some((a) => a.id === p.agendamentoId)) throw erroAgenda('SITUACAO_NAO_PERMITE', 'O agendamento escolhido não é desta pessoa, de hoje, nesta unidade, agendado ou confirmado');
      return p.agendamentoId;
    }
    if (!doDia.length) return null;
    const [unico] = doDia;
    if (doDia.length === 1 && p.tipo !== 'URGENCIA' && agendaOdontologica(unico!.schedule.cbo) === (p.tipo === 'ODONTOLOGICO')) return unico!.id;
    throw new DomainError('AGENDADOS_HOJE', 'A pessoa tem agendamento hoje nesta unidade: escolha o agendamento da chegada ou acolha sem ele', HttpStatus.CONFLICT, {
      agendamentos: doDia.map((a) => ({ id: a.id, horario: rotuloDaVaga({ inicio: a.startsAt, ficha: a.ticket }, fuso), agenda: a.schedule.name })),
    });
  }

  /**
   * Remarca: lê o agendamento sem trava para saber a pessoa, trava a pessoa e o agendamento (relê a situação; a pessoa
   * que mudou no meio, pela unificação, responde 409 OPERACAO_SIMULTANEA), passa o anterior a REMARCADO (o que faltou
   * fica FALTOU) antes de gravar o novo, na mesma transação, e marca o novo ligado a ele, travando os dois dias em ordem.
   * O novo herda o tipo, a solicitante e a observação (a menos que venham no pedido).
   */
  async remarcar(ator: Ator, id: string, p: PedidoDeRemarcacao, escopo: Escopo = {}): Promise<{ anteriorId: string; novo: AgendamentoGravado }> {
    const agora = this.agora();
    const fuso = ator.tenant.timeZone;
    const r = await this.emTransacao(ator.db, async (tx) => {
      const lido = await tx.appointment.findUnique({ where: { id }, select: { patientId: true, unitId: true } });
      if (!lido || (escopo.unidadeId && lido.unitId !== escopo.unidadeId)) throw notFound('Agendamento');
      await this.vagas.travarPessoa(tx, lido.patientId);
      const a = await this.travarAgendamento(tx, id, escopo);
      if (a.patientId !== lido.patientId) throw new DomainError('OPERACAO_SIMULTANEA', MSG_OPERACAO_SIMULTANEA, HttpStatus.CONFLICT);
      const hoje = this.vagas.hoje(fuso, agora);
      const data = dataTexto(a.date);
      if (a.status === 'REMARCADO' || (await this.remarcacaoAtiva(tx, a.id))) throw erroAgenda('JA_REMARCADO');
      if (await this.foraDaSolicitacao(tx, a)) throw erroAgenda('SITUACAO_NAO_PERMITE', 'Agendamento da regulação que a solicitação não acompanha mais: quem agenda de novo é a regulação');
      const eraAtivo = ativa(a.status);
      if (!((eraAtivo && data >= hoje) || a.status === 'FALTOU')) throw situacaoNaoPermite(a, hoje);
      const agendaId = p.agendaId ?? a.scheduleId;
      // Outra agenda só da mesma unidade (a de outra unidade responde 404, como a que não existe).
      if (agendaId !== a.scheduleId) await this.vagas.carregarAgenda(tx, agendaId, fuso, a.unitId);
      if (eraAtivo) await tx.appointment.update({ where: { id }, data: { status: 'REMARCADO' } });
      const novo = await this.marcarNaTransacao(
        tx,
        ator,
        {
          agendaId,
          pacienteId: a.patientId,
          inicio: p.inicio,
          tipo: p.tipo ?? a.kind,
          solicitanteId: p.solicitanteId ?? a.requestingUnitId,
          canal: p.canal,
          observacao: p.observacao !== undefined ? p.observacao : a.notes,
        },
        { unidadeId: a.unitId, agora, remarcacaoDe: a.id, diasJuntos: eraAtivo ? [{ agendaId: a.scheduleId, data }] : [], pessoaTravada: true },
      );
      await registrarEvento(tx, autorDaSessao(ator.session), {
        agendamentoId: a.id,
        tipo: 'REMARCADO',
        canal: p.canal,
        motivo: p.motivo,
        // de: a data e a hora de antes (o AG08, como a 0036 e a importação); para: o novo agendamento e o horário dele.
        dados: { de: a.startsAt.toISOString(), para: novo.id, novoInicio: novo.inicio.toISOString(), novaAgendaId: novo.agendaId },
      });
      await auditar(tx, ator, {
        action: 'agenda.remarcar',
        entityType: 'Appointment',
        entityId: novo.id,
        payload: { de: a.id, para: novo.id, agendaId: novo.agendaId, inicio: novo.inicio.toISOString(), posicao: novo.posicao, ficha: novo.ficha, canal: p.canal },
      });
      return { a, novo };
    });
    await this.depois(ator, {
      cancelarMensagens: [id],
      confirmar: [r.novo.id],
      avisar: [{ unidadeId: r.a.unitId, agendaId: r.a.scheduleId, data: dataTexto(r.a.date) }, r.novo],
    });
    return { anteriorId: id, novo: r.novo };
  }

  /**
   * Baixa das faltas de um dia (até hoje): os agendados e confirmados cujo horário passou (na ficha, o fim do turno) e que
   * não chegaram, numa agenda ou em todas da unidade; um evento FALTA por agendamento (data.baixa) e uma entrada na trilha.
   */
  async baixaDeFaltas(ctx: RequestContext, b: { data: string; agendaId: string | null }): Promise<{ lancadas: number; agendamentos: string[] }> {
    const agora = this.agora();
    const fuso = ctx.tenant.timeZone;
    const hoje = this.vagas.hoje(fuso, agora);
    if (b.data > hoje) throw erroAgenda('DIA_PASSADO', 'A baixa de faltas é de hoje ou de um dia que já passou');
    if (b.agendaId && !(await ctx.db.schedule.findFirst({ where: { id: b.agendaId, unitId: ctx.session.unitId }, select: { id: true } }))) throw notFound('Agenda');
    const candidatos = await ctx.db.appointment.findMany({
      where: { unitId: ctx.session.unitId, date: dataDb(b.data), status: { in: [...SITUACOES_ATIVAS] }, ...(b.agendaId ? { scheduleId: b.agendaId } : {}) },
      select: { id: true, scheduleId: true, date: true, startsAt: true, ticket: true, extra: true },
      orderBy: [{ startsAt: 'asc' }, { code: 'asc' }],
    });
    const fim = await this.fimDosTurnos(ctx.db, candidatos, fuso);
    const vencidos = candidatos.filter((a) => faltaPodeSerLancada({ data: b.data, inicio: a.startsAt, ficha: a.ticket, fimDoTurno: fim.get(a.id) ?? null }, agora, hoje)).map((a) => a.id);
    if (!vencidos.length) return { lancadas: 0, agendamentos: [] };
    const lancados = await ctx.db.$transaction(async (tx) => {
      const travados = (await this.travarAgendamentos(tx, vencidos)).filter((a) => ativa(a.status)).map((a) => a.id);
      if (!travados.length) return [];
      const autor = autorDaSessao(ctx.session);
      await tx.appointment.updateMany({ where: { id: { in: travados }, status: { in: [...SITUACOES_ATIVAS] } }, data: { status: 'FALTOU', noShowAt: agora, noShowBy: autor.usuarioId } });
      await registrarEventos(
        tx,
        autor,
        travados.map((id) => ({ agendamentoId: id, tipo: 'FALTA' as const, canal: 'RECEPCAO' as const, dados: { baixa: true } })),
      );
      await auditar(tx, ctx, { action: 'agenda.baixa_faltas', entityType: 'Appointment', payload: { data: b.data, agendaId: b.agendaId, agendamentos: travados } });
      return travados;
    }, OPCOES_TX);
    for (const agendaId of new Set(candidatos.filter((a) => lancados.includes(a.id)).map((a) => a.scheduleId))) this.agendas.avisar(ctx, ctx.session.unitId, agendaId, b.data);
    const ordem = new Map(vencidos.map((id, i) => [id, i]));
    const agendamentos = [...lancados].sort((x, y) => ordem.get(x)! - ordem.get(y)!);
    return { lancadas: agendamentos.length, agendamentos };
  }

  // ─── Consultas ──────────────────────────────────────────────────────────────

  /**
   * O fim do turno de fichas pela grade do dia, da ficha e do encaixe num turno de fichas (a falta dos dois só se lança
   * depois dele: fimDoTurnoDeFichas). Os fechamentos não mudam o fim do turno: a conta usa só as versões.
   */
  async fimDosTurnos(db: Db, ags: readonly { id: string; scheduleId: string; date: Date; startsAt: Date; ticket: number | null; extra: boolean }[], fuso: string): Promise<Map<string, Date | null>> {
    const out = new Map<string, Date | null>();
    const comFicha = ags.filter((a) => a.ticket !== null || a.extra);
    if (!comFicha.length) return out;
    const agendas = new Map((await this.vagas.carregarAgendas(db, { id: { in: [...new Set(comFicha.map((a) => a.scheduleId))] } }, fuso)).map((a) => [a.id, a]));
    const semFechamentos = { feriados: [], bloqueios: [] };
    const dias = new Map<string, DiaGerado>();
    for (const a of comFicha) {
      const agenda = agendas.get(a.scheduleId);
      if (!agenda) continue;
      const data = dataTexto(a.date);
      const chave = chaveDoDia(agenda.id, data);
      const dia = dias.get(chave) ?? this.vagas.diaDaAgenda(agenda, data, fuso, semFechamentos);
      dias.set(chave, dia);
      out.set(a.id, fimDoTurnoDeFichas(dia, { inicio: a.startsAt, ficha: a.ticket, encaixe: a.extra }, fuso));
    }
    return out;
  }

  /** Os detalhes dos agendamentos da unidade da sessão, na ordem pedida (os de outra unidade ficam de fora). */
  async detalhes(ctx: RequestContext, ids: readonly string[]): Promise<DetalheAgendamento[]> {
    if (!ids.length) return [];
    const rows = await ctx.db.appointment.findMany({ where: { id: { in: [...ids] }, unitId: ctx.session.unitId }, select: { id: true, scheduleId: true, date: true, startsAt: true, ticket: true, extra: true } });
    const fuso = ctx.tenant.timeZone;
    const daUnidade = new Set(rows.map((r) => r.id));
    return detalhesDeAgendamento(
      ctx.db,
      ids.filter((id) => daUnidade.has(id)),
      { fuso, agora: this.agora(), podeMarcar: roleHasPermission(ctx.session.role, 'agenda.marcar'), fimDoTurno: await this.fimDosTurnos(ctx.db, rows, fuso) },
    );
  }

  async detalhe(ctx: RequestContext, id: string): Promise<DetalheAgendamento> {
    const [d] = await this.detalhes(ctx, [id]);
    if (!d) throw notFound('Agendamento');
    return d;
  }

  async historico(ctx: RequestContext, id: string): Promise<EventoDoAgendamento[]> {
    const a = await ctx.db.appointment.findUnique({ where: { id }, select: { unitId: true } });
    if (!a || a.unitId !== ctx.session.unitId) throw notFound('Agendamento');
    return (await eventosDosAgendamentos(ctx.db, [id])).get(id) ?? [];
  }

  /** O item da lista de espera (para a resposta do cancelamento). */
  async itemListaEspera(ctx: RequestContext, id: string | null): Promise<ItemListaEspera | null> {
    if (!id) return null;
    const e = await ctx.db.waitlistEntry.findUnique({ where: { id } });
    return e ? ((await itensListaEspera(ctx.db, [e], this.agora()))[0] ?? null) : null;
  }

  /** A lista da unidade da sessão: `data` ou `de`/`ate` (padrão hoje), os filtros, a página e a contagem por situação. */
  async lista(ctx: RequestContext, f: FiltroAgendamentosEntrada): Promise<ListaAgendamentos> {
    const fuso = ctx.tenant.timeZone;
    const agora = this.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const de = f.data ?? f.de ?? hoje;
    const ate = f.data ?? f.ate ?? de;
    const and: TenantPrisma.AppointmentWhereInput[] = [{ unitId: ctx.session.unitId }, { date: { gte: dataDb(de), lte: dataDb(ate) } }];
    if (f.agendaId) and.push({ scheduleId: f.agendaId });
    if (f.profissionalId) and.push({ professionalId: f.profissionalId });
    if (f.cbo) and.push({ schedule: { cbo: f.cbo } });
    if (f.pacienteId) and.push({ patientId: f.pacienteId });
    if (f.solicitanteId) and.push({ requestingUnitId: f.solicitanteId });
    if (f.canal) and.push({ channel: f.canal });
    if (f.encaixe !== undefined) and.push({ extra: f.encaixe });
    const texto = f.texto?.trim();
    if (texto) and.push(ondeTexto(texto));
    const semSituacao: TenantPrisma.AppointmentWhereInput = { AND: and };
    const where: TenantPrisma.AppointmentWhereInput = f.situacao?.length ? { AND: [...and, { status: { in: f.situacao } }] } : semSituacao;
    const [total, grupos, rows] = await Promise.all([
      ctx.db.appointment.count({ where }),
      ctx.db.appointment.groupBy({ by: ['status'], where: semSituacao, _count: { _all: true } }),
      ctx.db.appointment.findMany({
        where,
        orderBy: [{ startsAt: 'asc' }, { seat: 'asc' }, { code: 'asc' }],
        skip: (f.pagina - 1) * f.porPagina,
        take: f.porPagina,
        select: { id: true, scheduleId: true, date: true, startsAt: true, ticket: true, extra: true },
      }),
    ]);
    const porSituacao = Object.fromEntries(Object.keys(SITUACOES_AGENDAMENTO).map((s) => [s, 0])) as Record<SituacaoAgendamento, number>;
    for (const g of grupos) porSituacao[g.status as SituacaoAgendamento] = g._count._all;
    const itens = await itensDeAgendamento(
      ctx.db,
      rows.map((r) => r.id),
      { fuso, agora, podeMarcar: roleHasPermission(ctx.session.role, 'agenda.marcar'), fimDoTurno: await this.fimDosTurnos(ctx.db, rows, fuso) },
    );
    return { itens, total, pagina: f.pagina, porPagina: f.porPagina, porSituacao };
  }

  /** Os da pessoa na unidade da sessão: os próximos, os 20 mais recentes do resto e as faltas dos últimos 12 meses. */
  async doPaciente(ctx: RequestContext, pacienteId: string): Promise<AgendamentosDoPaciente> {
    if (!(await ctx.db.patient.findUnique({ where: { id: pacienteId }, select: { id: true } }))) throw notFound('Paciente');
    const fuso = ctx.tenant.timeZone;
    const agora = this.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const base = { patientId: pacienteId, unitId: ctx.session.unitId };
    const futuro: TenantPrisma.AppointmentWhereInput = { status: { in: [...SITUACOES_ATIVAS] }, date: { gte: dataDb(hoje) } };
    const sel = { id: true, scheduleId: true, date: true, startsAt: true, ticket: true, extra: true } as const;
    const [proximos, anteriores, faltas] = await Promise.all([
      ctx.db.appointment.findMany({ where: { ...base, ...futuro }, orderBy: [{ startsAt: 'asc' }, { code: 'asc' }], select: sel }),
      ctx.db.appointment.findMany({ where: { ...base, NOT: [futuro] }, orderBy: [{ startsAt: 'desc' }, { code: 'desc' }], take: 20, select: sel }),
      ctx.db.appointment.count({ where: { ...base, status: 'FALTOU', date: { gte: dataDb(somarDias(hoje, -365)), lte: dataDb(hoje) } } }),
    ]);
    const opcoes = { fuso, agora, podeMarcar: roleHasPermission(ctx.session.role, 'agenda.marcar'), fimDoTurno: await this.fimDosTurnos(ctx.db, [...proximos, ...anteriores], fuso) };
    const [p, a] = await Promise.all([
      itensDeAgendamento(
        ctx.db,
        proximos.map((x) => x.id),
        opcoes,
      ),
      itensDeAgendamento(
        ctx.db,
        anteriores.map((x) => x.id),
        opcoes,
      ),
    ]);
    return { proximos: p, anteriores: a, faltasUltimos12Meses: faltas };
  }

  /**
   * Absenteísmo por agenda da unidade, por data civil (`de` e `ate` inclusivos): o total sem os cancelados e os
   * remarcados, as faltas, os atendidos e os agendados de dias que passaram sem a falta lançada (semBaixa).
   */
  async absenteismo(ctx: RequestContext, de: string, ate: string): Promise<LinhaAbsenteismo[]> {
    const hoje = this.vagas.hoje(ctx.tenant.timeZone, this.agora());
    const where = { unitId: ctx.session.unitId, date: { gte: dataDb(de), lte: dataDb(ate) } };
    const ontem = somarDias(hoje, -1);
    const [grupos, semBaixa] = await Promise.all([
      ctx.db.appointment.groupBy({ by: ['scheduleId', 'status'], where, _count: { _all: true } }),
      de <= ontem
        ? ctx.db.appointment.groupBy({
            by: ['scheduleId'],
            where: { unitId: ctx.session.unitId, date: { gte: dataDb(de), lte: dataDb(ate < ontem ? ate : ontem) }, status: { in: [...SITUACOES_ATIVAS] } },
            _count: { _all: true },
          })
        : Promise.resolve([] as { scheduleId: string; _count: { _all: number } }[]),
    ]);
    const ids = [...new Set(grupos.map((g) => g.scheduleId))];
    const agendas = new Map((await ctx.db.schedule.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } })).map((s) => [s.id, s]));
    const linhas = new Map<string, LinhaAbsenteismo>();
    for (const g of grupos) {
      const s = agendas.get(g.scheduleId);
      if (!s) continue;
      const l = linhas.get(g.scheduleId) ?? { agenda: agendaRef({ id: s.id, codigo: s.code, nome: s.name }), total: 0, faltas: 0, atendidos: 0, semBaixa: 0 };
      const n = g._count._all;
      if (g.status !== 'CANCELADO' && g.status !== 'REMARCADO') l.total += n;
      if (g.status === 'FALTOU') l.faltas += n;
      if (g.status === 'ATENDIDO') l.atendidos += n;
      linhas.set(g.scheduleId, l);
    }
    for (const g of semBaixa) {
      const l = linhas.get(g.scheduleId);
      if (l) l.semBaixa = g._count._all;
    }
    return [...linhas.values()].sort((a, b) => a.agenda.nome.localeCompare(b.agenda.nome, 'pt-BR') || a.agenda.codigo - b.agenda.codigo);
  }

  /**
   * O comprovante do agendado ou confirmado da unidade (os dados da impressão, ou o PDF com `formato=pdf`), sem CPF nem
   * telefone da pessoa; cada emissão vai para a trilha de auditoria (agenda.comprovante).
   */
  async comprovante(ctx: RequestContext, id: string, formato?: 'pdf'): Promise<{ dados: ComprovanteAgendamento; pdf: Buffer | null }> {
    const a = await ctx.db.appointment.findUnique({ where: { id }, select: { unitId: true, status: true, date: true } });
    if (!a || a.unitId !== ctx.session.unitId) throw notFound('Agendamento');
    if (!ativa(a.status)) throw situacaoNaoPermite(a);
    const fuso = ctx.tenant.timeZone;
    const quem = await ctx.db.user.findUnique({ where: { id: ctx.session.userId }, select: { name: true, socialName: true } });
    const dados = await comprovanteDoAgendamento(ctx.db, id, { fuso, agora: this.agora(), instituicao: ctx.tenant.name, emitidoPor: quem ? nomeDe(quem) : '' });
    if (!dados) throw notFound('Agendamento');
    const pdf = formato === 'pdf' ? await pdfDoComprovante(dados, fuso) : null;
    await ctx.db.$transaction((tx) => auditar(tx, ctx, { action: 'agenda.comprovante', entityType: 'Appointment', entityId: id, payload: { formato: formato ?? 'impressao' } }));
    return { dados, pdf };
  }

  // ─── Próximos horários (WhatsApp, assistente e regulação) ───────────────────

  /** Os próximos horários livres de uma agenda (vagasLivres: sem os dias e as vagas fechados por feriado, ausência ou bloqueio). */
  async proximosHorarios(
    sys: { tenant: TenantInfo; db: TenantClient },
    agendaOuId: string | AgendaCarregada,
    o: { limite: number; tipo: string; solicitanteId?: string | null; pacienteId?: string | null; aPartirDe?: Date | null },
  ): Promise<HorarioLivre[]> {
    const fuso = sys.tenant.timeZone;
    const agenda = typeof agendaOuId === 'string' ? await this.vagas.carregarAgenda(sys.db, agendaOuId, fuso) : agendaOuId;
    const livres = await this.vagas.vagasLivres(sys.db, {
      agendas: [agenda],
      tipo: o.tipo,
      solicitanteId: o.solicitanteId ?? agenda.unidadeId,
      pacienteId: o.pacienteId ?? null,
      aPartirDe: o.aPartirDe ?? null,
      limite: o.limite,
      fuso,
      agora: this.agora(),
    });
    return livres.map((v) => ({ id: slotId(v.inicioData), startsAt: v.inicioData, endsAt: v.fimData, ficha: v.ficha }));
  }

  /**
   * As agendas ativas da unidade que aceitam o tipo (alguma versão em vigor ou futura com cota dele), cada uma com os
   * próximos horários livres para a solicitante e a pessoa (a escolha do horário da marcação regulada).
   */
  async agendasComProximas(
    db: TenantClient,
    args: { unidadeId: string; tipo: string; solicitanteId: string; pacienteId: string; limite: number; fuso: string },
  ): Promise<{ agenda: ResumoAgenda; proximas: VagaLivre[] }[]> {
    const agora = this.agora();
    const hoje = this.vagas.hoje(args.fuso, agora);
    const agendas = (await this.vagas.carregarAgendas(db, { unitId: args.unidadeId, active: true }, args.fuso)).filter((a) =>
      a.versoes.some((v) => !v.descartada && (v.vigenciaAte === null || v.vigenciaAte >= hoje) && v.turnos.some((t) => t.cotas.some((c) => c.tipo === args.tipo))),
    );
    const out: { agenda: ResumoAgenda; proximas: VagaLivre[] }[] = [];
    for (const a of agendas) {
      const livres = await this.vagas.vagasLivres(db, { agendas: [a], tipo: args.tipo, solicitanteId: args.solicitanteId, pacienteId: args.pacienteId, limite: args.limite, fuso: args.fuso, agora });
      out.push({ agenda: resumoAgenda(a, hoje), proximas: livres.map(({ agenda, data, inicio, rotulo, ficha, posicao }) => ({ agenda, data, inicio, rotulo, ficha, posicao })) });
    }
    return out;
  }

  /** Um dia da agenda sem os agendamentos das pessoas (a regulação vê as vagas, não quem está marcado). */
  async vagasSemMarcados(db: TenantClient, args: { agendaId: string; data?: string | null; unidadeId: string; fuso: string }): Promise<VagasDaSolicitacao> {
    const dia = await this.vagas.vagasDoDia(db, { agendaId: args.agendaId, data: args.data ?? null, unidadeId: args.unidadeId, fuso: args.fuso, agora: this.agora(), podeMarcar: false });
    const { vagas, encaixes: _encaixes, foraDaGrade: _fora, ...resto } = dia;
    return { ...resto, vagas: vagas.map(({ agendamentos: _agendamentos, ...v }) => v) };
  }

  // ─── Resposta ao lembrete do WhatsApp ───────────────────────────────────────

  /**
   * A resposta aos botões da confirmação (o cidadão, sem autor, canal WHATSAPP): confirmar, cancelar, pedir outros
   * horários (até três livres, sem os fechados) e escolher um deles (remarcação). Só aceita a resposta vinda do telefone
   * da própria pessoa. O horário que outra pessoa levou entre a oferta e o toque recebe as opções de agora.
   */
  private async respostaDoLembrete(sys: SystemContext, reply: AppointmentReply): Promise<void> {
    const a = await sys.db.appointment.findUnique({ where: { id: reply.appointmentId }, include: { patient: { select: { phone: true } } } });
    if (!a || !ativa(a.status)) return;
    if (a.patient.phone && !reply.from.endsWith(a.patient.phone.replace(/\D/g, '').slice(-8))) return;
    const ator = semSessao(sys);
    try {
      if (reply.action === 'CONFIRM') {
        if (a.status === 'AGENDADO') await this.confirmar(ator, a.id, 'WHATSAPP');
      } else if (reply.action === 'CANCEL') {
        await this.cancelar(ator, a.id, { motivo: 'Cancelado pelo paciente via WhatsApp', canal: 'WHATSAPP' });
      } else if (reply.action === 'RESCHEDULE') {
        await this.oferecerRemarcacao(sys, a, reply.from);
        this.realtime.emitToUnit(sys.tenant.id, a.unitId, 'agenda.remarcacao_solicitada', { appointmentId: a.id });
      } else if (reply.action === 'SLOT' && reply.slotId) {
        try {
          await this.remarcar(ator, a.id, { inicio: slotFromId(reply.slotId), motivo: 'Remarcado pelo cidadão pelo WhatsApp', canal: 'WHATSAPP' });
        } catch (err) {
          if (!(err instanceof DomainError)) throw err;
          await this.oferecerRemarcacao(sys, a, reply.from);
        }
      }
    } catch (err) {
      // A recusa de regra (o agendamento mudou desde o lembrete) não é falha do webhook: o WhatsApp não reenvia.
      if (!(err instanceof DomainError)) throw err;
      this.logger.warn(`Resposta ${reply.action} ao lembrete do agendamento ${a.id}: ${err.code}`);
    }
  }

  private async oferecerRemarcacao(sys: SystemContext, a: { id: string; scheduleId: string; unitId: string; patientId: string; kind: string; requestingUnitId: string }, telefone: string) {
    const slots = await this.proximosHorarios(sys, a.scheduleId, { limite: 3, tipo: a.kind, solicitanteId: a.requestingUnitId });
    if (!slots.length) return;
    const unit = await sys.db.unit.findUniqueOrThrow({ where: { id: a.unitId }, select: { name: true } });
    const message = this.messaging.buildRescheduleMessage(a.id, slots, unit.name, sys.tenant.timeZone);
    await this.messaging.sendInteractiveNow(sys, a.patientId, telefone, message, a.id);
  }

  // ─── Depois do commit ───────────────────────────────────────────────────────

  /**
   * Depois do commit: as mensagens agendadas do anterior canceladas, a confirmação do WhatsApp do novo e o aviso às telas
   * (agenda.alterada). Nunca lança: o que foi gravado fica, e a falha da mensagem vai para o log.
   */
  async depois(ator: Pick<Ator, 'tenant' | 'db'>, o: { confirmar?: readonly string[]; cancelarMensagens?: readonly string[]; avisar?: readonly { unidadeId: string; agendaId: string; data: string }[] }) {
    const sys = { tenant: ator.tenant, db: ator.db };
    for (const id of o.cancelarMensagens ?? []) await this.seguro('cancelar as mensagens', id, () => this.messaging.cancelScheduled(sys, id));
    for (const id of o.confirmar ?? []) await this.seguro('agendar a confirmação', id, () => this.messaging.scheduleAppointmentConfirmation(sys, id, this.agora()));
    const vistos = new Set<string>();
    for (const a of o.avisar ?? []) {
      const chave = `${a.agendaId}|${a.data}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      this.agendas.avisar(ator, a.unidadeId, a.agendaId, a.data);
    }
  }

  private async seguro(oQue: string, id: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err) {
      this.logger.error(`Falha ao ${oQue} do agendamento ${id}: ${(err as Error).message}`);
    }
  }
}

/** O início do encaixe sem hora: o começo do primeiro turno do dia que ainda não acabou (sem nenhum, o do primeiro). */
function inicioDoEncaixe(dia: DiaGerado, fuso: string, agora: Date): Date {
  const turnos = (dia.versao?.turnos ?? []).filter((t) => t.diaSemana === dia.diaSemana).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const aberto = turnos.find((t) => instanteLocal(dia.data, t.fim, fuso) > agora) ?? turnos[0];
  return instanteLocal(dia.data, aberto?.inicio ?? '00:00', fuso);
}

/**
 * O filtro do texto da lista: o código do agendamento (só dígitos) ou a pessoa pelo nome (cada palavra, no civil ou no
 * social), CPF ou CNS completos, data de nascimento ou código do sistema anterior (interpretarBusca, a busca da ficha).
 */
function ondeTexto(texto: string): TenantPrisma.AppointmentWhereInput {
  const ou: TenantPrisma.AppointmentWhereInput[] = [];
  if (/^\d{1,9}$/.test(texto)) ou.push({ code: Number(texto) });
  const pessoa = ondeBuscaPessoa(texto);
  if (pessoa) ou.push({ patient: pessoa });
  return ou.length ? { OR: ou } : { id: { in: [] } };
}

function ondeBuscaPessoa(q: string): TenantPrisma.PatientWhereInput | null {
  const b = interpretarBusca(q);
  switch (b.tipo) {
    case 'VAZIA':
      return null;
    case 'NASCIMENTO':
      return { birthDate: dataDb(b.nascimento) };
    case 'DOCUMENTO': {
      const or: TenantPrisma.PatientWhereInput[] = [{ legacyCode: { equals: b.texto, mode: 'insensitive' } }];
      if (b.digitos !== b.texto) or.push({ legacyCode: b.digitos });
      if (b.digitos.length === 11) or.push({ cpf: b.digitos });
      if (b.digitos.length === 15) or.push({ cns: b.digitos });
      return { OR: or };
    }
    case 'CODIGO':
      return { legacyCode: { equals: b.texto, mode: 'insensitive' } };
    case 'NOME': {
      const todas = b.chave.split(' ');
      const palavras = todas.length > 1 ? todas.filter((w) => w.length > 1) : todas;
      const nome: TenantPrisma.PatientWhereInput = {
        OR: [{ AND: palavras.map((w) => ({ nameKey: { contains: w } })) }, { AND: palavras.map((w) => ({ socialNameKey: { contains: w } })) }, { legacyCode: { equals: b.texto, mode: 'insensitive' } }],
      };
      return b.nascimento ? { AND: [nome, { birthDate: dataDb(b.nascimento) }] } : nome;
    }
  }
}
