import { Injectable } from '@nestjs/common';
import { instanteLocal, SITUACOES_ATIVAS, telefonesParaAvisar, type Aviso, type CanalDaEquipe, type ResultadoLote, type SituacaoAgendamento } from '@omnisaude/shared';
import { randomUUID } from 'node:crypto';
import type { RequestContext } from '../../core/context';
import { DomainError, MSG_OPERACAO_SIMULTANEA, notFound, operacaoSimultanea } from '../../core/errors';
import { AgendamentosService, erroAgenda, situacaoNaoPermite, type AgendamentoGravado } from './agendamentos.service';
import { AgendasService, OPCOES_TX } from './agendas.service';
import { motivoSemVagas, nomeDe } from './apresentacao';
import { textoDoAviso } from './apresentacao-agendamentos';
import { auditar, autorDaSessao, registrarEvento } from './eventos';
import { esbarrouNaVaga, VagasService, type AgendaCarregada, type Db } from './vagas.service';

/** Até quantos agendamentos por lote (LOTE_GRANDE). */
export const LIMITE_DO_LOTE = 200;
/** Quantas vagas livres cada item tenta, em ordem, antes de desistir (as que outro pedido levou no meio ficam de fora). */
const TENTATIVAS_POR_ITEM = 20;
/** As recusas da vaga que outro pedido levou entre a busca e a trava: o item tenta a próxima vaga livre. */
const RECUSAS_DA_VAGA = new Set(['VAGA_OCUPADA', 'VAGA_FECHADA', 'VAGA_PASSADA', 'COTA_ESGOTADA', 'COTA_SOLICITANTE_ESGOTADA', 'PACIENTE_JA_MARCADO_NO_DIA', 'FORA_DA_GRADE']);

const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const ativa = (s: string) => SITUACOES_ATIVAS.includes(s as SituacaoAgendamento);

type Lido = {
  id: string;
  unitId: string;
  scheduleId: string;
  patientId: string;
  date: Date;
  startsAt: Date;
  ticket: number | null;
  patient: { id: string; name: string; socialName: string | null; phone: string | null; landlinePhone: string | null; messagePhone: string | null };
};

/**
 * Remanejar e cancelar em lote (docs/AGENDA.md, seção 8.3): até LIMITE_DO_LOTE agendamentos da unidade da sessão, um por
 * vez, cada um na sua transação, na ordem dos horários. O que não dá certo vai para `recusados` com o código, sem parar
 * o lote; a resposta traz os avisos (a pessoa, os telefones sem repetir e o texto pronto, sem o profissional, a
 * especialidade nem o tipo de vaga).
 */
@Injectable()
export class LotesService {
  constructor(
    private readonly vagas: VagasService,
    private readonly agendas: AgendasService,
    private readonly agendamentos: AgendamentosService,
  ) {}

  /**
   * Leva cada agendado ou confirmado (de hoje em diante) à primeira vaga livre da agenda destino, a partir de `aPartirDe`
   * (data ou instante) ou de agora, com o mesmo tipo e a mesma solicitante; o anterior passa a REMARCADO com o evento
   * REMANEJADO (motivo e canal) e o novo nasce MARCADO, ligado a ele. A agenda destino é da unidade da sessão; encerrada
   * ou sem vagas, o lote inteiro é recusado.
   */
  async remanejar(ctx: RequestContext, l: { agendamentos: string[]; destino: { agendaId: string; aPartirDe: string | null }; motivo: string; canal: CanalDaEquipe }): Promise<ResultadoLote> {
    const ids = this.conferirTamanho(l.agendamentos);
    const fuso = ctx.tenant.timeZone;
    const agora = this.agendamentos.agora();
    const destino = await this.vagas.carregarAgenda(ctx.db, l.destino.agendaId, fuso, ctx.session.unitId);
    if (!destino.ativa) throw erroAgenda('AGENDA_ENCERRADA');
    if (motivoSemVagas(destino, this.vagas.hoje(fuso, agora))) throw erroAgenda('AGENDA_SEM_VAGAS');
    const aPartirDe = l.destino.aPartirDe ? (/^\d{4}-\d{2}-\d{2}$/.test(l.destino.aPartirDe) ? instanteLocal(l.destino.aPartirDe, '00:00', fuso) : new Date(l.destino.aPartirDe)) : null;
    const motivo = l.motivo.trim();
    const lote = randomUUID();
    const { lidos, resultado } = await this.ler(ctx, ids, lote);
    const unidade = await this.nomeDaUnidade(ctx);
    const avisar: { unidadeId: string; agendaId: string; data: string }[] = [];
    for (const a of lidos) {
      try {
        const novo = await this.agendamentos.emTransacao(ctx.db, (tx) => this.remanejarUm(tx, ctx, a, { destino, aPartirDe, motivo, canal: l.canal, lote, agora }));
        resultado.feitos.push({ id: a.id, novoId: novo.id, inicio: novo.inicio.toISOString() });
        resultado.avisos.push(this.aviso(a, { unidade, depois: novo, motivo, fuso }));
        avisar.push({ unidadeId: a.unitId, agendaId: a.scheduleId, data: dataTexto(a.date) }, novo);
        await this.agendamentos.depois(ctx, { cancelarMensagens: [a.id], confirmar: [novo.id] });
      } catch (err) {
        resultado.recusados.push({ id: a.id, ...recusa(err) });
      }
    }
    await this.agendamentos.depois(ctx, { avisar });
    return resultado;
  }

  private async remanejarUm(
    tx: Db,
    ctx: RequestContext,
    lido: Lido,
    o: { destino: AgendaCarregada; aPartirDe: Date | null; motivo: string; canal: CanalDaEquipe; lote: string; agora: Date },
  ): Promise<AgendamentoGravado> {
    const fuso = ctx.tenant.timeZone;
    await this.vagas.travarPessoa(tx, lido.patientId);
    const a = await this.agendamentos.travarAgendamento(tx, lido.id, { unidadeId: ctx.session.unitId });
    if (a.patientId !== lido.patientId) throw new DomainError('OPERACAO_SIMULTANEA', MSG_OPERACAO_SIMULTANEA, 409);
    const hoje = this.vagas.hoje(fuso, o.agora);
    if (!ativa(a.status) || dataTexto(a.date) < hoje) throw situacaoNaoPermite(a, hoje);
    if (await this.agendamentos.foraDaSolicitacao(tx, a)) throw erroAgenda('SITUACAO_NAO_PERMITE', 'Agendamento da regulação que a solicitação não acompanha mais: quem agenda de novo é a regulação');
    const livres = await this.vagas.vagasLivres(tx, {
      agendas: [o.destino],
      tipo: a.kind,
      solicitanteId: a.requestingUnitId,
      pacienteId: a.patientId,
      ignorar: a.id,
      aPartirDe: o.aPartirDe,
      limite: TENTATIVAS_POR_ITEM,
      fuso,
      agora: o.agora,
    });
    const semVaga = () => erroAgenda('AGENDA_SEM_VAGAS', 'Sem vaga livre na agenda destino para este agendamento (o mesmo tipo e a mesma solicitante)');
    if (!livres.length) throw semVaga();
    // O anterior sai antes de o novo ser gravado: o índice único deixa o novo no mesmo horário e posição.
    await tx.appointment.update({ where: { id: a.id }, data: { status: 'REMARCADO' } });
    let novo: AgendamentoGravado | null = null;
    // As vagas vêm em ordem de horário (os dias em ordem crescente): cada tentativa trava o seu dia depois dos anteriores.
    for (const v of livres) {
      try {
        novo = await this.agendamentos.marcarNaTransacao(
          tx,
          ctx,
          { agendaId: o.destino.id, pacienteId: a.patientId, inicio: v.inicioData, tipo: a.kind, solicitanteId: a.requestingUnitId, canal: o.canal, observacao: a.notes },
          { unidadeId: ctx.session.unitId, agora: o.agora, remarcacaoDe: a.id, pessoaTravada: true },
        );
        break;
      } catch (err) {
        if (!(err instanceof DomainError) || !RECUSAS_DA_VAGA.has(err.code)) throw err;
      }
    }
    if (!novo) throw semVaga();
    await registrarEvento(tx, autorDaSessao(ctx.session), {
      agendamentoId: a.id,
      tipo: 'REMANEJADO',
      canal: o.canal,
      motivo: o.motivo,
      dados: { lote: o.lote, de: a.startsAt.toISOString(), para: novo.id, novoInicio: novo.inicio.toISOString(), novaAgendaId: novo.agendaId },
    });
    await auditar(tx, ctx, {
      action: 'agenda.lote_remanejar',
      entityType: 'Appointment',
      entityId: novo.id,
      payload: { lote: o.lote, de: a.id, para: novo.id, agendaId: novo.agendaId, inicio: novo.inicio.toISOString(), posicao: novo.posicao, ficha: novo.ficha, canal: o.canal },
    });
    return novo;
  }

  /**
   * Cancela cada agendado ou confirmado (de hoje em diante) com o motivo e o canal (evento CANCELADO com o lote); a vaga
   * não vai para a lista de espera (o dia do lote costuma estar fechado).
   */
  async cancelar(ctx: RequestContext, l: { agendamentos: string[]; motivo: string; canal: CanalDaEquipe }): Promise<ResultadoLote> {
    const ids = this.conferirTamanho(l.agendamentos);
    const fuso = ctx.tenant.timeZone;
    const agora = this.agendamentos.agora();
    const motivo = l.motivo.trim();
    const lote = randomUUID();
    const { lidos, resultado } = await this.ler(ctx, ids, lote);
    const unidade = await this.nomeDaUnidade(ctx);
    const avisar: { unidadeId: string; agendaId: string; data: string }[] = [];
    for (const lido of lidos) {
      try {
        await ctx.db.$transaction(async (tx) => {
          const a = await this.agendamentos.travarAgendamento(tx, lido.id, { unidadeId: ctx.session.unitId });
          const hoje = this.vagas.hoje(fuso, agora);
          if (!ativa(a.status) || dataTexto(a.date) < hoje) throw situacaoNaoPermite(a, hoje);
          const autor = autorDaSessao(ctx.session);
          await tx.appointment.update({ where: { id: a.id }, data: { status: 'CANCELADO', cancelledAt: agora, cancelledBy: autor.usuarioId, cancelChannel: l.canal, cancelReason: motivo } });
          await registrarEvento(tx, autor, { agendamentoId: a.id, tipo: 'CANCELADO', canal: l.canal, motivo, dados: { lote, ofertadaA: null } });
          await auditar(tx, ctx, { action: 'agenda.lote_cancelar', entityType: 'Appointment', entityId: a.id, payload: { lote, canal: l.canal } });
        }, OPCOES_TX);
        resultado.feitos.push({ id: lido.id, novoId: null, inicio: null });
        resultado.avisos.push(this.aviso(lido, { unidade, depois: null, motivo, fuso }));
        avisar.push({ unidadeId: lido.unitId, agendaId: lido.scheduleId, data: dataTexto(lido.date) });
        await this.agendamentos.depois(ctx, { cancelarMensagens: [lido.id] });
      } catch (err) {
        resultado.recusados.push({ id: lido.id, ...recusa(err) });
      }
    }
    await this.agendamentos.depois(ctx, { avisar });
    return resultado;
  }

  private conferirTamanho(agendamentos: readonly string[]): string[] {
    const ids = [...new Set(agendamentos)];
    if (ids.length > LIMITE_DO_LOTE) throw erroAgenda('LOTE_GRANDE');
    return ids;
  }

  /** Os agendamentos do lote na unidade da sessão, na ordem dos horários; os outros já entram como recusados (404). */
  private async ler(ctx: RequestContext, ids: readonly string[], lote: string): Promise<{ lidos: Lido[]; resultado: ResultadoLote }> {
    const lidos = await ctx.db.appointment.findMany({
      where: { id: { in: [...ids] }, unitId: ctx.session.unitId },
      select: {
        id: true,
        unitId: true,
        scheduleId: true,
        patientId: true,
        date: true,
        startsAt: true,
        ticket: true,
        patient: { select: { id: true, name: true, socialName: true, phone: true, landlinePhone: true, messagePhone: true } },
      },
      orderBy: [{ startsAt: 'asc' }, { code: 'asc' }],
    });
    const achados = new Set(lidos.map((a) => a.id));
    const naoAchado = notFound('Agendamento');
    const recusados = ids.filter((id) => !achados.has(id)).map((id) => ({ id, codigo: naoAchado.code, mensagem: naoAchado.message }));
    return { lidos, resultado: { lote, feitos: [], recusados, avisos: [] } };
  }

  private async nomeDaUnidade(ctx: RequestContext): Promise<string> {
    const u = await ctx.db.unit.findUnique({ where: { id: ctx.session.unitId }, select: { name: true } });
    return u?.name ?? '';
  }

  /** O aviso de quem ligar: a pessoa (o nome social, se houver), os telefones sem repetir e o texto pronto. */
  private aviso(a: Lido, o: { unidade: string; depois: { inicio: Date; ficha: number | null } | null; motivo: string; fuso: string }): Aviso {
    return {
      agendamentoId: a.id,
      paciente: { id: a.patient.id, nome: nomeDe(a.patient) },
      telefones: telefonesParaAvisar(a.patient),
      mensagem: textoDoAviso({ unidade: o.unidade, antes: { inicio: a.startsAt, ficha: a.ticket }, depois: o.depois, motivo: o.motivo }, o.fuso),
    };
  }
}

/** O código e a mensagem do item recusado: o da regra, a vaga que outro levou (índice único) ou a operação simultânea. */
function recusa(err: unknown): { codigo: string; mensagem: string } {
  if (err instanceof DomainError) return { codigo: err.code, mensagem: err.message };
  if (esbarrouNaVaga(err)) {
    const e = erroAgenda('VAGA_OCUPADA');
    return { codigo: e.code, mensagem: e.message };
  }
  if (operacaoSimultanea(err)) return { codigo: 'OPERACAO_SIMULTANEA', mensagem: MSG_OPERACAO_SIMULTANEA };
  throw err;
}
