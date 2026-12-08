import type { TenantClient } from '@omnisaude/database';

/** Erro gravado na mensagem que não sai porque a pessoa tem óbito registrado. */
export const MOTIVO_MENSAGEM_OBITO = 'Óbito registrado no cadastro';

/** Lembretes e convites: o que a pessoa falecida deixa de receber. */
const SUSPENSAS = ['CONFIRMACAO_CONSULTA', 'LEMBRETE_MEDICACAO', 'REMARCACAO', 'AVISO'] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Db = { messageLog: TenantClient['messageLog']; ombudsmanCase: TenantClient['ombudsmanCase'] };

/**
 * Suspende (CANCELADA, com o motivo) as mensagens agendadas de pessoas com óbito registrado: confirmação, lembrete e
 * remarcação de consulta, lembrete de medicação e os avisos automáticos (devolutiva da regulação, convite da pesquisa
 * de satisfação). A resposta da ouvidoria continua (a manifestação pode ter sido aberta pela família), e a conversa com
 * o assistente também (é resposta a quem escreveu). `ids` restringe às mensagens informadas (as que venceram no envio).
 * Devolve os ids suspensos.
 */
export async function suspenderMensagensDeFalecidos(db: Db, patientIds: string[], ids?: string[]): Promise<string[]> {
  if (!patientIds.length || (ids && !ids.length)) return [];
  const candidatas = await db.messageLog.findMany({
    where: { patientId: { in: patientIds }, status: 'AGENDADA', kind: { in: [...SUSPENSAS] }, ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, kind: true, refId: true },
  });
  const refs = [...new Set(candidatas.filter((m) => m.kind === 'AVISO' && m.refId && UUID.test(m.refId)).map((m) => m.refId!))];
  const ouvidoria = new Set(refs.length ? (await db.ombudsmanCase.findMany({ where: { id: { in: refs } }, select: { id: true } })).map((c) => c.id) : []);
  const suspensas = candidatas.filter((m) => !(m.kind === 'AVISO' && m.refId && ouvidoria.has(m.refId))).map((m) => m.id);
  if (suspensas.length) await db.messageLog.updateMany({ where: { id: { in: suspensas }, status: 'AGENDADA' }, data: { status: 'CANCELADA', error: MOTIVO_MENSAGEM_OBITO } });
  return suspensas;
}
