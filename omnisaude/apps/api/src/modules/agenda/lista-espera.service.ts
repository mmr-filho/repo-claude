import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROS_AGENDA, type ItemListaEspera, type NovoItemListaEspera } from '@omnisaude/shared';
import type { RequestContext } from '../../core/context';
import { DomainError, notFound } from '../../core/errors';
import { AgendasService } from './agendas.service';
import { itensListaEspera } from './apresentacao-agendamentos';
import { auditar } from './eventos';
import { VagasService, type Db } from './vagas.service';

type SituacaoListaEspera = ItemListaEspera['situacao'];

/**
 * A lista de espera da unidade (a de /scheduling, com os tipos de agenda-api.ts): incluir (a pessoa travada, como na
 * marcação: o falecido e o unificado não entram), desistir, a oferta da vaga liberada pelo cancelamento e o item
 * atendido pela marcação. A lista é a última trava da transação (docs/AGENDA.md, seção 4).
 */
@Injectable()
export class ListaEsperaService {
  constructor(
    private readonly vagas: VagasService,
    private readonly agendas: AgendasService,
  ) {}

  async listar(ctx: RequestContext, situacao: SituacaoListaEspera = 'AGUARDANDO'): Promise<ItemListaEspera[]> {
    const rows = await ctx.db.waitlistEntry.findMany({ where: { unitId: ctx.session.unitId, status: situacao }, orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }] });
    return itensListaEspera(ctx.db, rows, this.agendas.agora());
  }

  async incluir(ctx: RequestContext, input: NovoItemListaEspera): Promise<ItemListaEspera> {
    const item = await ctx.db.$transaction(async (tx) => {
      await this.vagas.travarPessoa(tx, input.pacienteId);
      const e = await tx.waitlistEntry.create({
        data: { unitId: ctx.session.unitId, patientId: input.pacienteId, cbo: input.cbo, priority: input.prioridade ?? 0, reason: input.motivo?.trim() || null },
      });
      await auditar(tx, ctx, { action: 'agenda.lista_espera', entityType: 'WaitlistEntry', entityId: e.id, payload: { acao: 'INCLUIDO', cbo: e.cbo, prioridade: e.priority } });
      return e;
    });
    return (await itensListaEspera(ctx.db, [item], this.agendas.agora()))[0]!;
  }

  async desistir(ctx: RequestContext, id: string): Promise<ItemListaEspera> {
    const item = await ctx.db.$transaction(async (tx) => {
      const e = await this.travar(tx, id);
      if (!e || e.unitId !== ctx.session.unitId) throw notFound('Item da lista de espera');
      if (e.status !== 'AGUARDANDO' && e.status !== 'OFERTADO') throw situacaoNaoPermite('O item já saiu da lista de espera (agendado ou desistiu)');
      const atualizado = await tx.waitlistEntry.update({ where: { id }, data: { status: 'DESISTIU' } });
      await auditar(tx, ctx, { action: 'agenda.lista_espera', entityType: 'WaitlistEntry', entityId: id, payload: { acao: 'DESISTIU', situacaoAnterior: e.status } });
      return atualizado;
    });
    return (await itensListaEspera(ctx.db, [item], this.agendas.agora()))[0]!;
  }

  /**
   * Oferece a vaga liberada ao primeiro da lista do CBO na unidade (a prioridade, depois a ordem de inclusão), sem a
   * pessoa falecida nem o cadastro unificado. A situação é conferida no próprio UPDATE: o item que outro cancelamento
   * ofereceu no meio fica com ele, e a vaga vai para o seguinte. Devolve o item ofertado (ou null).
   */
  async ofertar(tx: Db, args: { unidadeId: string; cbo: string; agendamentoId: string }): Promise<string | null> {
    const fila = await tx.waitlistEntry.findMany({
      where: { unitId: args.unidadeId, cbo: args.cbo, status: 'AGUARDANDO' },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: 20,
      select: { id: true, patientId: true },
    });
    if (!fila.length) return null;
    const fora = new Set(
      (
        await tx.patient.findMany({ where: { id: { in: fila.map((e) => e.patientId) }, OR: [{ deceasedAt: { not: null } }, { mergedIntoId: { not: null } }] }, select: { id: true } })
      ).map((p) => p.id),
    );
    for (const e of fila) {
      if (fora.has(e.patientId)) continue;
      const r = await tx.waitlistEntry.updateMany({ where: { id: e.id, status: 'AGUARDANDO' }, data: { status: 'OFERTADO', offeredAppointmentId: args.agendamentoId } });
      if (r.count) return e.id;
    }
    return null;
  }

  /** O item atendido pela marcação (`listaEsperaId`): da mesma pessoa e da unidade da agenda, aguardando ou ofertado. */
  async atender(tx: Db, args: { id: string; unidadeId: string; pacienteId: string }): Promise<void> {
    const e = await this.travar(tx, args.id);
    if (!e || e.unitId !== args.unidadeId || e.patientId !== args.pacienteId) throw notFound('Item da lista de espera');
    if (e.status !== 'AGUARDANDO' && e.status !== 'OFERTADO') throw situacaoNaoPermite('O item da lista de espera já foi agendado ou saiu da lista');
    await tx.waitlistEntry.update({ where: { id: args.id }, data: { status: 'AGENDADO' } });
  }

  /** Trava o item (FOR UPDATE) e o lê de novo. */
  private async travar(tx: Db, id: string) {
    const linhas = await tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM waitlist_entries WHERE id = ${id}::uuid FOR UPDATE`;
    if (!linhas.length) return null;
    return tx.waitlistEntry.findUnique({ where: { id } });
  }
}

const situacaoNaoPermite = (mensagem: string) => new DomainError('SITUACAO_NAO_PERMITE', mensagem, ERROS_AGENDA.SITUACAO_NAO_PERMITE.status as HttpStatus);
