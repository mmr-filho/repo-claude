import type { TenantPrisma } from '@omnisaude/database';
import {
  acoesDoEncaminhamento,
  ESPECIALIDADE_POR_CODIGO,
  ESPECIALIDADES,
  EVENTOS_ENCAMINHAMENTO,
  ROLE_PERMISSIONS,
  situacaoExibidaDoEncaminhamento,
  type DetalheEncaminhamento,
  type EventoDoEncaminhamento,
  type EventoEncaminhamento,
  type ItemEncaminhamento,
  type PrioridadeRegulacao,
  type SituacaoAgendamento,
  type SituacaoEncaminhamento,
  type SituacaoExibidaEncaminhamento,
  type TipoDestino,
  type UnidadeAgendaRef,
  type ViaEncaminhamento,
} from '@omnisaude/shared';
import type { RequestContext } from '../../core/context';
import { carregarUsuarios, motivoSemVagas, pacienteRef, unidadeRef } from '../agenda/apresentacao';
import type { AgendaCarregada } from '../agenda/vagas.service';
import { agendamentosDoAtendimento, atendimentoRef, prontuarios, registroDaRegra, usuarioDe } from '../atendimento/apresentacao';

/**
 * As respostas dos encaminhamentos (atendimento-api.ts) a partir do que o banco guarda. A lista traz a pessoa sem CPF
 * nem telefones (PacienteRef) e sem o motivo, o CID e os critérios (o dado clínico fica no detalhe, que audita a
 * leitura). A situação exibida do interno agendado segue o agendamento no fim da cadeia das remarcações
 * (situacaoExibidaDoEncaminhamento, a mesma conta da tela).
 */

type Db = TenantPrisma.TransactionClient;

/** O registro como a situação exibida do atendimento o vê (exibidaDe). */
const SELECT_REGISTRO = { kind: true, status: true, authorId: true, academicId: true, submittedAt: true, returnedAt: true, validatedBy: true } as const;

/** As situações gravadas em que o encaminhamento terminou: não se cancela, não se agenda, não se acompanha (fora a observação). */
export const SITUACOES_FINAIS: readonly SituacaoEncaminhamento[] = ['REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO'];

export const SELECT_ENCAMINHAMENTO = {
  id: true,
  code: true,
  protocol: true,
  createdAt: true,
  patientId: true,
  encounterId: true,
  unitId: true,
  destinationId: true,
  destinationName: true,
  route: true,
  cbo: true,
  requesterId: true,
  requesterCbo: true,
  priority: true,
  reason: true,
  cid: true,
  criteria: true,
  protocolIssues: true,
  status: true,
  appointmentId: true,
  externalScheduledAt: true,
  externalPlace: true,
  externalCode: true,
  performedAt: true,
  counterReferralAt: true,
  counterReferral: true,
  cancelledAt: true,
  cancelledBy: true,
  cancelReason: true,
  legacySource: true,
  legacyCode: true,
  patient: { select: { id: true, name: true, socialName: true, cns: true, birthDate: true, sex: true, deceasedAt: true, legacyCode: true } },
  encounter: { select: { id: true, code: true, kind: true, status: true, startedAt: true, realizedAt: true, notes: { select: SELECT_REGISTRO } } },
  destination: { select: { kind: true, protocol: true, instructions: true } },
  appointment: { select: { unitId: true } },
} satisfies TenantPrisma.ReferralSelect;

export type EncaminhamentoLido = TenantPrisma.ReferralGetPayload<{ select: typeof SELECT_ENCAMINHAMENTO }>;

/**
 * Quem vê o encaminhamento: a unidade que encaminhou (os enviados) e, no interno, a unidade das agendas em que ele foi
 * marcado (os recebidos). Fora delas, 404, como o que não existe.
 */
export function visivelNaUnidade(r: { unitId: string; route: string; appointment: { unitId: string } | null }, unidadeId: string): boolean {
  return r.unitId === unidadeId || (r.route === 'INTERNO' && r.appointment?.unitId === unidadeId);
}

/**
 * O agendamento no fim da cadeia das remarcações de cada agendamento pedido (rescheduled_from_id; a remarcação mais
 * nova de cada passo), numa consulta só. O agendamento sem remarcação é o próprio fim.
 */
export async function finsDaCadeia(db: Db, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unicos.length) return new Map();
  const rows = await db.$queryRaw<{ origem: string; id: string }[]>`
    WITH RECURSIVE cadeia (origem, id, passo) AS (
      SELECT a.id, a.id, 0 FROM appointments a WHERE a.id = ANY(${unicos}::uuid[])
      UNION ALL
      SELECT c.origem, x.id, c.passo + 1
        FROM cadeia c
        CROSS JOIN LATERAL (
          SELECT y.id FROM appointments y WHERE y.rescheduled_from_id = c.id ORDER BY y.created_at DESC, y.id DESC LIMIT 1
        ) x
       WHERE c.passo < 50
    )
    SELECT DISTINCT ON (origem) origem::text AS origem, id::text AS id FROM cadeia ORDER BY origem, passo DESC`;
  return new Map(rows.map((r) => [r.origem, r.id]));
}

export interface SituacaoDoAgendamento {
  situacao: SituacaoAgendamento;
  /** O realized_at do atendimento do agendamento (o realizado da situação exibida). */
  realizadoEm: Date | null;
}

/** A situação de cada agendamento e o realizado do atendimento dele. */
export async function situacoesDosAgendamentos(db: Db, ids: readonly string[]): Promise<Map<string, SituacaoDoAgendamento>> {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return new Map();
  const rows = await db.appointment.findMany({ where: { id: { in: unicos } }, select: { id: true, status: true, encounter: { select: { realizedAt: true } } } });
  return new Map(rows.map((r) => [r.id, { situacao: r.status as SituacaoAgendamento, realizadoEm: r.encounter?.realizedAt ?? null }]));
}

/**
 * A situação exibida de cada encaminhamento (pelo id): o interno com agendamento lê o fim da cadeia; os outros, a
 * situação gravada. Devolve também o fim da cadeia de cada interno (o agendamento que a tela mostra).
 */
export async function exibidasDosEncaminhamentos(
  db: Db,
  rows: readonly { id: string; route: string; status: string; appointmentId: string | null }[],
): Promise<{ exibida: Map<string, SituacaoExibidaEncaminhamento>; fim: Map<string, string>; agendamentos: Map<string, SituacaoDoAgendamento> }> {
  const internos = rows.filter((r) => r.route === 'INTERNO' && r.appointmentId);
  const fins = await finsDaCadeia(
    db,
    internos.map((r) => r.appointmentId),
  );
  const agendamentos = await situacoesDosAgendamentos(db, [...fins.values()]);
  const exibida = new Map<string, SituacaoExibidaEncaminhamento>();
  const fim = new Map<string, string>();
  for (const r of rows) {
    const f = r.route === 'INTERNO' && r.appointmentId ? (fins.get(r.appointmentId) ?? r.appointmentId) : null;
    if (f) fim.set(r.id, f);
    const ag = f ? (agendamentos.get(f) ?? null) : null;
    exibida.set(
      r.id,
      situacaoExibidaDoEncaminhamento({ via: r.route as ViaEncaminhamento, situacao: r.status as SituacaoEncaminhamento }, ag ? { situacao: ag.situacao, realizado: !!ag.realizadoEm } : null),
    );
  }
  return { exibida, fim, agendamentos };
}

/** As unidades pelo id (UnidadeAgendaRef). */
export async function unidadesPorId(db: Db, ids: readonly (string | null | undefined)[]): Promise<Map<string, UnidadeAgendaRef>> {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unicos.length) return new Map();
  const rows = await db.unit.findMany({ where: { id: { in: unicos } }, select: { id: true, cnes: true, name: true, external: true } });
  return new Map(rows.map((u) => [u.id, unidadeRef(u)]));
}

const unidadeOuVazia = (unidades: ReadonlyMap<string, UnidadeAgendaRef>, id: string): UnidadeAgendaRef => unidades.get(id) ?? { id, cnes: '', nome: '', externa: false };

/**
 * Os itens da lista (ItemEncaminhamento), na ordem pedida: a pessoa (com o prontuário na unidade da sessão), o
 * atendimento, a unidade que encaminhou, o destino como era na emissão, a situação exibida, o agendamento do interno (o
 * fim da cadeia) e as ações da sessão (acoesDoEncaminhamento). Quem recebeu (a unidade das agendas) só agenda de novo:
 * a guia, o acompanhamento e o cancelamento são de quem encaminhou.
 */
export async function itensDeEncaminhamento(ctx: RequestContext, rows: readonly EncaminhamentoLido[], agora: Date): Promise<ItemEncaminhamento[]> {
  if (!rows.length) return [];
  const db = ctx.db;
  const unidadeId = ctx.session.unitId;
  const { exibida, fim } = await exibidasDosEncaminhamentos(db, rows);
  const [agendamentos, numeros, usuarios, unidades] = await Promise.all([
    agendamentosDoAtendimento(db, [...fim.values()], ctx.tenant.timeZone),
    prontuarios(
      db,
      rows.map((r) => r.patientId),
      unidadeId,
    ),
    carregarUsuarios(
      db,
      rows.map((r) => r.requesterId),
    ),
    unidadesPorId(
      db,
      rows.map((r) => r.unitId),
    ),
  ]);
  const permissoes = ROLE_PERMISSIONS[ctx.session.role];
  return rows.map((r): ItemEncaminhamento => {
    const via = r.route as ViaEncaminhamento;
    const situacao = r.status as SituacaoEncaminhamento;
    const e = exibida.get(r.id) ?? situacao;
    const f = fim.get(r.id) ?? null;
    const acoes = acoesDoEncaminhamento({ via, situacao }, e, permissoes, { falecida: !!r.patient.deceasedAt });
    return {
      id: r.id,
      codigo: r.code,
      protocolo: r.protocol,
      criadoEm: r.createdAt.toISOString(),
      paciente: pacienteRef(r.patient, numeros.get(r.patientId) ?? null, agora),
      atendimento: r.encounter ? atendimentoRef(r.encounter, r.encounter.notes.map(registroDaRegra)) : null,
      unidade: unidadeOuVazia(unidades, r.unitId),
      destino: { id: r.destinationId, nome: r.destinationName, tipo: r.destination.kind as TipoDestino },
      via,
      cbo: r.cbo,
      prioridade: r.priority as PrioridadeRegulacao,
      situacao,
      exibida: e,
      solicitante: usuarioDe(usuarios, r.requesterId),
      agendamento: f ? (agendamentos.get(f) ?? null) : null,
      marcadoFora: r.externalScheduledAt ? { em: r.externalScheduledAt.toISOString(), local: r.externalPlace, codigoExterno: r.externalCode } : null,
      legado: r.legacySource && r.legacyCode ? { sistema: r.legacySource, codigo: r.legacyCode } : null,
      acoes: r.unitId === unidadeId ? acoes : { agendar: acoes.agendar, imprimirGuia: false, acompanhar: [], cancelar: false },
    };
  });
}

/** O critério do protocolo pelo código (o do destino; sem ele, o de qualquer protocolo; sem nenhum, o próprio código). */
function criterioDe(protocolo: string | null, codigo: string): { codigo: string; descricao: string } {
  const doDestino = protocolo ? ESPECIALIDADE_POR_CODIGO[protocolo]?.criterios.find((c) => c.codigo === codigo) : undefined;
  const qualquer = doDestino ?? ESPECIALIDADES.flatMap((e) => e.criterios).find((c) => c.codigo === codigo);
  return { codigo, descricao: qualquer?.descricao ?? codigo };
}

/** Ordem dos eventos gravados no mesmo instante (a criação e a marcação, na mesma transação): a criação antes. */
const ordemDoEvento = (tipo: string) => (tipo === 'CRIADO' ? 0 : 1);

/** O histórico do encaminhamento (referral_events), do mais antigo ao mais novo. */
export async function eventosDoEncaminhamento(db: Db, id: string): Promise<EventoDoEncaminhamento[]> {
  const rows = await db.referralEvent.findMany({ where: { referralId: id }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
  rows.sort((a, b) => a.at.getTime() - b.at.getTime() || ordemDoEvento(a.kind) - ordemDoEvento(b.kind) || a.id.localeCompare(b.id));
  const [usuarios, unidades] = await Promise.all([
    carregarUsuarios(
      db,
      rows.map((r) => r.userId),
    ),
    unidadesPorId(
      db,
      rows.map((r) => r.unitId),
    ),
  ]);
  return rows.map((r) => ({
    id: r.id,
    tipo: r.kind as EventoEncaminhamento,
    rotulo: EVENTOS_ENCAMINHAMENTO[r.kind as EventoEncaminhamento] ?? r.kind,
    em: r.at.toISOString(),
    usuario: usuarioDe(usuarios, r.userId),
    papel: r.role,
    unidade: r.unitId ? unidadeOuVazia(unidades, r.unitId) : null,
    de: r.fromStatus as SituacaoEncaminhamento | null,
    para: r.toStatus as SituacaoEncaminhamento | null,
    observacao: r.notes,
    dados: (r.data ?? {}) as Record<string, unknown>,
  }));
}

/**
 * O detalhe (DetalheEncaminhamento): o item, o motivo, o CID, os critérios com a descrição, as pendências do protocolo
 * na emissão, a realização (a do externo ou a do atendimento do agendamento do interno), a contrarreferência, o
 * cancelamento, as orientações do destino e o histórico.
 */
export async function detalheDeEncaminhamento(ctx: RequestContext, r: EncaminhamentoLido, agora: Date): Promise<DetalheEncaminhamento> {
  const db = ctx.db;
  const [[item], eventos, usuarios] = await Promise.all([itensDeEncaminhamento(ctx, [r], agora), eventosDoEncaminhamento(db, r.id), carregarUsuarios(db, [r.cancelledBy])]);
  let realizadoEm = r.performedAt;
  if (!realizadoEm && item!.exibida === 'REALIZADO' && item!.agendamento) {
    const e = await db.encounter.findFirst({ where: { appointmentId: item!.agendamento.id }, select: { realizedAt: true } });
    realizadoEm = e?.realizedAt ?? null;
  }
  return {
    ...item!,
    motivo: r.reason,
    cid: r.cid,
    criterios: r.criteria.map((c) => criterioDe(r.destination.protocol, c)),
    pendenciasDoProtocolo: [...r.protocolIssues],
    realizadoEm: realizadoEm?.toISOString() ?? null,
    contrarreferencia: r.counterReferralAt && r.counterReferral ? { em: r.counterReferralAt.toISOString(), texto: r.counterReferral } : null,
    cancelamento: r.cancelledAt ? { em: r.cancelledAt.toISOString(), por: usuarioDe(usuarios, r.cancelledBy), motivo: r.cancelReason ?? '' } : null,
    orientacoes: r.destination.instructions,
    eventos,
  };
}

/**
 * A agenda atende o destino interno: o CBO do destino, ativa e oferecendo vagas (motivoSemVagas: profissional ativo e
 * lotado, grade em vigor ou futura) e com cota do tipo de vaga do destino numa versão em vigor ou futura (a mesma
 * conta de agendasComProximas).
 */
export function atendeODestino(a: AgendaCarregada, d: { cbo: string | null; slotType: string | null }, hoje: string): boolean {
  if (!d.cbo || !d.slotType || a.cbo !== d.cbo || motivoSemVagas(a, hoje)) return false;
  return a.versoes.some((v) => !v.descartada && (v.vigenciaAte === null || v.vigenciaAte >= hoje) && v.turnos.some((t) => t.cotas.some((c) => c.tipo === d.slotType)));
}
