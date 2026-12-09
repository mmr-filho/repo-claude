import { HttpStatus } from '@nestjs/common';
import { appendAudit, type TenantClient, type TenantInfo, type TenantPrisma } from '@omnisaude/database';
import { EVENTOS_COM_MOTIVO, type CanalAgendamento, type EventoAgendamento, type SessionContext } from '@omnisaude/shared';
import { DomainError } from '../../core/errors';

/**
 * O histórico do agendamento (appointment_events, a base do AG08) e a trilha de auditoria das ações da agenda. Cada
 * mudança grava o evento na mesma transação, com o usuário, o papel e a unidade da sessão (nulos quando foi o cidadão
 * ou o sistema), o canal e o motivo (docs/AGENDA.md, seção 7). Funções soltas, sem injeção: o registro do óbito na ficha
 * e a importação de pessoas também cancelam agendamentos.
 */

type Db = TenantPrisma.TransactionClient;

/**
 * Quem faz a ação: a equipe (a sessão), o cidadão (o aplicativo e o assistente do WhatsApp) ou o sistema (a resposta ao
 * lembrete do WhatsApp). O contexto da requisição (RequestContext) serve como está.
 */
export interface Ator {
  tenant: TenantInfo;
  db: TenantClient;
  /** null: o cidadão ou o sistema (sem autor). */
  session: SessionContext | null;
  ip?: string | null;
}

/** O cidadão ou o sistema, sem sessão da equipe. */
export const semSessao = (c: { tenant: TenantInfo; db: TenantClient }, ip: string | null = null): Ator => ({ tenant: c.tenant, db: c.db, session: null, ip });

/** Quem fez a ação no histórico: o usuário, o papel e a unidade da sessão (nulos quando foi o cidadão ou o sistema). */
export interface AutorDoEvento {
  usuarioId: string | null;
  papel: string | null;
  unidadeId: string | null;
}

export const SEM_AUTOR: AutorDoEvento = { usuarioId: null, papel: null, unidadeId: null };

export const autorDaSessao = (s: SessionContext | null | undefined): AutorDoEvento => (s ? { usuarioId: s.userId, papel: s.role, unidadeId: s.unitId } : SEM_AUTOR);

export interface NovoEvento {
  agendamentoId: string;
  tipo: EventoAgendamento;
  canal: CanalAgendamento;
  motivo?: string | null;
  /** Só ids, datas, horários, posições e códigos (nenhum dado pessoal). */
  dados?: Record<string, unknown>;
}

/**
 * Grava os eventos (appointment_events). Com usuário (a equipe), o cancelamento, a remarcação, o remanejamento, o
 * encaixe e a falta desfeita exigem o motivo (CHECK appointment_events_motivo): sem ele, 400 antes do banco. O instante
 * é o da gravação, depois das travas (o now() do Prisma em cada comando), nunca o do começo do pedido: a ação que
 * esperou a trava fica depois, no histórico, da que a segurava.
 */
export async function registrarEventos(tx: Db, autor: AutorDoEvento, eventos: readonly NovoEvento[]): Promise<void> {
  if (!eventos.length) return;
  for (const e of eventos) {
    if (autor.usuarioId && EVENTOS_COM_MOTIVO.includes(e.tipo) && !e.motivo?.trim()) {
      throw new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path: 'motivo', message: 'Informe o motivo' }]);
    }
  }
  await tx.appointmentEvent.createMany({
    data: eventos.map((e) => ({
      appointmentId: e.agendamentoId,
      kind: e.tipo,
      userId: autor.usuarioId,
      role: autor.papel,
      unitId: autor.unidadeId,
      channel: e.canal,
      reason: e.motivo?.trim() || null,
      data: (e.dados ?? {}) as TenantPrisma.InputJsonObject,
    })),
  });
}

export function registrarEvento(tx: Db, autor: AutorDoEvento, evento: NovoEvento): Promise<void> {
  return registrarEventos(tx, autor, [evento]);
}

/**
 * A entrada na trilha de auditoria, na mesma transação (appendAudit aceita o usuário nulo: o cidadão e o sistema). A
 * trilha trava a cadeia (pg_advisory_xact_lock) até o fim da transação: chame por último, depois das travas das linhas.
 */
export function auditar(tx: Db, quem: { session: SessionContext | null; ip?: string | null }, entrada: { action: string; entityType: string; entityId?: string; payload: unknown }) {
  const s = quem.session;
  return appendAudit(tx, { userId: s?.userId ?? null, unitId: s?.unitId ?? null, role: s?.role ?? null, ip: quem.ip ?? null, mfa: s?.mfa ?? false, ...entrada });
}

/** O motivo do cancelamento pelo óbito (o mesmo na ficha da pessoa e na importação). */
export const MOTIVO_OBITO = 'Óbito registrado no cadastro';

/**
 * Cancela os agendados e confirmados da pessoa a partir do dia do óbito, com o evento CANCELADO (canal SISTEMA, motivo
 * do óbito, quem registrou). Chame depois do UPDATE da pessoa (a trava da seção 4 de docs/AGENDA.md: a marcação que
 * travou a pessoa antes é vista aqui, e a que chega depois relê o óbito e recusa). A situação é conferida no próprio
 * UPDATE: o cancelamento que alguém fez no meio não é regravado. Devolve os agendamentos cancelados.
 */
export async function cancelarPorObito(tx: Db, args: { pacienteId: string; desde: Date; agora: Date; autor: AutorDoEvento }): Promise<string[]> {
  const cancelados = await tx.appointment.updateManyAndReturn({
    where: { patientId: args.pacienteId, status: { in: ['AGENDADO', 'CONFIRMADO'] }, startsAt: { gte: args.desde } },
    data: { status: 'CANCELADO', cancelledAt: args.agora, cancelledBy: args.autor.usuarioId, cancelChannel: 'SISTEMA', cancelReason: MOTIVO_OBITO },
    select: { id: true },
  });
  await registrarEventos(
    tx,
    args.autor,
    cancelados.map((a) => ({ agendamentoId: a.id, tipo: 'CANCELADO' as const, canal: 'SISTEMA' as const, motivo: MOTIVO_OBITO, dados: { obito: true, lote: null, ofertadaA: null } })),
  );
  return cancelados.map((a) => a.id);
}
