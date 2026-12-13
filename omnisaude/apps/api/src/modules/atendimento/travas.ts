import { HttpStatus } from '@nestjs/common';
import type { TenantPrisma } from '@omnisaude/database';
import { detalhesDaGrade, ERROS_ATENDIMENTO, SITUACOES_ABERTAS, type CodigoErroAtendimento, type ErroDeCampo, type SituacaoAtendimento } from '@omnisaude/shared';
import { DomainError, MSG_OPERACAO_SIMULTANEA, notFound } from '../../core/errors';

/**
 * As travas do atendimento (docs/ATENDIMENTO.md, seção 5.8): a ordem é pessoa → agendamento → atendimento → registro.
 * Toda escrita no atendimento e nos registros dele trava o atendimento (FOR NO KEY UPDATE) e depois o registro (FOR
 * UPDATE), e relê a situação depois da trava. O de outra unidade responde 404, como o que não existe.
 */

type Db = TenantPrisma.TransactionClient;

/** O erro da entrega 3 com o status e a mensagem de ERROS_ATENDIMENTO (a mensagem pode trazer o detalhe). */
export function erroAtendimento(codigo: CodigoErroAtendimento, mensagem?: string, details?: unknown): DomainError {
  const e = ERROS_ATENDIMENTO[codigo];
  return new DomainError(codigo, mensagem ?? e.mensagem, e.status as HttpStatus, details);
}

/** 400 VALIDACAO com os erros de campo das regras (validarMotivo, validarProcedimentos, validarDataPassada...). */
export const dadosInvalidos = (erros: readonly ErroDeCampo[], prefixo = '') => new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, detalhesDaGrade(erros, prefixo));

export const operacaoSimultanea = () => new DomainError('OPERACAO_SIMULTANEA', MSG_OPERACAO_SIMULTANEA, HttpStatus.CONFLICT);

export const aberto = (situacao: string) => SITUACOES_ABERTAS.includes(situacao as SituacaoAtendimento);

/** Trava o atendimento (FOR NO KEY UPDATE) e o lê de novo, na unidade da sessão. */
export async function travarAtendimento(tx: Db, id: string, unidadeId: string, oQue = 'Atendimento') {
  await tx.$queryRaw`SELECT id FROM encounters WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  const e = await tx.encounter.findUnique({ where: { id } });
  if (!e || e.unitId !== unidadeId) throw notFound(oQue);
  return e;
}

/**
 * Trava o atendimento do registro e o registro (FOR UPDATE), nessa ordem, e relê os dois: o registro que mudou de
 * atendimento no meio (a unificação move os atendimentos, não os registros) responde 409 OPERACAO_SIMULTANEA.
 */
export async function travarRegistro(tx: Db, id: string, unidadeId: string) {
  const lido = await tx.clinicalNote.findUnique({ where: { id }, select: { encounterId: true } });
  if (!lido) throw notFound('Registro clínico');
  const atendimento = await travarAtendimento(tx, lido.encounterId, unidadeId, 'Registro clínico');
  await tx.$queryRaw`SELECT id FROM clinical_notes WHERE id = ${id}::uuid FOR UPDATE`;
  const registro = await tx.clinicalNote.findUnique({ where: { id } });
  if (!registro) throw notFound('Registro clínico');
  if (registro.encounterId !== atendimento.id) throw operacaoSimultanea();
  return { atendimento, registro };
}
