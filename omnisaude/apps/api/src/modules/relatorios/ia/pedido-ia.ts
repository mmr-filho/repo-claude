import type { RequestContext } from '../../../core/context';
import { erroRelatorio } from '../motor';

/**
 * A execução e a exportação com origem IA (docs/RELATORIOS.md, "IA que monta a especificação"): o `pedidoIa` tem de ser
 * um pedido do próprio usuário que montou (MONTADO), e a especificação executada, a mesma que a IA montou (o sha256 de
 * canonicalJson da normalizada). Senão, 400 PEDIDO_IA_INVALIDO com o motivo, sem gravar nada (como a especificação
 * inválida): depois de mudar o relatório, a tela executa com a origem AVULSO.
 */
export async function conferirPedidoIa(ctx: RequestContext, pedidoIa: string, especificacaoHash: string): Promise<void> {
  const pedido = await ctx.db.reportAiRequest.findUnique({ where: { id: pedidoIa }, select: { userId: true, status: true, specHash: true } });
  if (!pedido || pedido.userId !== ctx.session.userId) throw erroRelatorio('PEDIDO_IA_INVALIDO', { motivo: 'NAO_ENCONTRADO' });
  if (pedido.status !== 'MONTADO') throw erroRelatorio('PEDIDO_IA_INVALIDO', { motivo: 'NAO_MONTADO' });
  if (pedido.specHash !== especificacaoHash) throw erroRelatorio('PEDIDO_IA_INVALIDO', { motivo: 'ESPECIFICACAO_DIFERENTE' });
}
