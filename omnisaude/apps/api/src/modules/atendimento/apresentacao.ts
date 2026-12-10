import type { TenantPrisma } from '@omnisaude/database';
import {
  horarioParaPaciente,
  ROLE_PERMISSIONS,
  situacaoDoRegistro,
  situacaoExibidaDoAtendimento,
  type AgendamentoDoAtendimento,
  type AtendimentoParaAcoes,
  type AtendimentoRef,
  type AtorDoAtendimento,
  type CanalAgendamento,
  type PacienteRef,
  type ProcedimentoInformado,
  type RegistroDoAtendimento,
  type SituacaoAgendamento,
  type SituacaoAtendimento,
  type SituacaoExibidaAtendimento,
  type TipoAtendimento,
  type TipoRegistro,
  type UsuarioRef,
} from '@omnisaude/shared';
import type { RequestContext } from '../../core/context';
import { nomeDe, pacienteRef } from '../agenda/apresentacao';

/**
 * As respostas do atendimento (atendimento-api.ts) a partir do que o banco guarda: o registro como as regras o veem, a
 * situação exibida, o agendamento da chegada, a pessoa (para o acadêmico, sem CNS, prontuário nem código do legado) e o
 * atendimento como as ações o veem (acoesDoAtendimento).
 */

type Db = TenantPrisma.TransactionClient;
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);

/** O registro clínico como as regras o veem (situacaoDoRegistro, recusaDoCancelamento, conferirEncerramento). */
export function registroDaRegra(n: {
  kind: string;
  status: string;
  authorId: string;
  academicId: string | null;
  submittedAt: Date | null;
  returnedAt: Date | null;
  validatedBy: string | null;
}): RegistroDoAtendimento {
  return {
    tipo: n.kind as TipoRegistro,
    status: n.status as 'RASCUNHO' | 'ASSINADO',
    autorId: n.authorId,
    academicoId: n.academicId,
    enviadoEm: n.submittedAt,
    devolvidoEm: n.returnedAt,
    validadoPor: n.validatedBy,
  };
}

/** A situação exibida: a regra, e o realizado do banco (realized_at, que também vale no importado). */
export function exibidaDe(e: { status: string; realizedAt: Date | null }, registros: readonly RegistroDoAtendimento[]): SituacaoExibidaAtendimento {
  if (e.status === 'ENCERRADO' && e.realizedAt) return 'REALIZADO';
  const s = situacaoExibidaDoAtendimento({ situacao: e.status as SituacaoAtendimento, registros });
  return s === 'REALIZADO' ? 'ENCERRADO_SEM_REGISTRO' : s;
}

export function atendimentoRef(e: { id: string; code: number; kind: string; status: string; startedAt: Date; realizedAt: Date | null }, registros: readonly RegistroDoAtendimento[]): AtendimentoRef {
  return {
    id: e.id,
    codigo: e.code,
    tipo: e.kind as TipoAtendimento,
    situacao: e.status as SituacaoAtendimento,
    exibida: exibidaDe(e, registros),
    inicio: e.startedAt.toISOString(),
  };
}

export const usuarioDe = (usuarios: ReadonlyMap<string, UsuarioRef>, id: string | null | undefined): UsuarioRef | null => (id ? (usuarios.get(id) ?? { id, nome: '' }) : null);

/** A pessoa nas listas e no painel; para o acadêmico, sem CNS, prontuário nem código do legado. */
export function pacienteDoAtendimento(
  p: { id: string; name: string; socialName: string | null; cns: string | null; birthDate: Date; sex: string; deceasedAt: Date | null; legacyCode: string | null },
  prontuario: string | null,
  agora: Date,
  academico: boolean,
): PacienteRef {
  const ref = pacienteRef(p, prontuario, agora);
  return academico ? { ...ref, cns: null, prontuario: null, codigoLegado: null } : ref;
}

/** O número do prontuário da pessoa na unidade (o mais antigo), como na agenda. */
export async function prontuarios(db: Db, pacientes: readonly string[], unidadeId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!pacientes.length) return out;
  const rows = await db.patientRecord.findMany({
    where: { patientId: { in: [...new Set(pacientes)] }, unitId: unidadeId },
    orderBy: [{ createdAt: 'asc' }, { number: 'asc' }],
    select: { patientId: true, number: true },
  });
  for (const r of rows) if (!out.has(r.patientId)) out.set(r.patientId, r.number);
  return out;
}

/** O agendamento da chegada de cada atendimento (pelo id do agendamento). */
export async function agendamentosDoAtendimento(db: Db, ids: readonly (string | null | undefined)[], fuso: string): Promise<Map<string, AgendamentoDoAtendimento>> {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))];
  const out = new Map<string, AgendamentoDoAtendimento>();
  if (!unicos.length) return out;
  const rows = await db.appointment.findMany({
    where: { id: { in: unicos } },
    select: {
      id: true,
      code: true,
      date: true,
      startsAt: true,
      ticket: true,
      status: true,
      channel: true,
      professionalId: true,
      unitId: true,
      schedule: { select: { id: true, code: true, name: true } },
      slotType: { select: { code: true, label: true } },
    },
  });
  const profissionais = [...new Set(rows.map((r) => r.professionalId))];
  const [usuarios, lotacoes] = await Promise.all([
    db.user.findMany({ where: { id: { in: profissionais } }, select: { id: true, name: true, socialName: true, active: true } }),
    db.userAssignment.findMany({ where: { userId: { in: profissionais }, active: true, unitId: { in: [...new Set(rows.map((r) => r.unitId))] } }, select: { userId: true, unitId: true } }),
  ]);
  const usuario = new Map(usuarios.map((u) => [u.id, u]));
  const lotado = new Set(lotacoes.map((l) => `${l.userId}|${l.unitId}`));
  for (const r of rows) {
    const u = usuario.get(r.professionalId);
    out.set(r.id, {
      id: r.id,
      codigo: r.code,
      data: dataTexto(r.date),
      inicio: r.startsAt.toISOString(),
      rotulo: horarioParaPaciente({ inicio: r.startsAt, ficha: r.ticket }, fuso),
      agenda: { id: r.schedule.id, codigo: r.schedule.code, nome: r.schedule.name },
      profissional: { id: r.professionalId, nome: u ? nomeDe(u) : '', ativo: !!u?.active && lotado.has(`${r.professionalId}|${r.unitId}`) },
      tipo: { codigo: r.slotType.code, rotulo: r.slotType.label },
      situacao: r.status as SituacaoAgendamento,
      canal: r.channel as CanalAgendamento,
    });
  }
  return out;
}

/** Quem age (acoesDoAtendimento): o papel e as permissões da sessão e a lotação de preceptor habilitado na unidade. */
export async function atorDaSessao(ctx: RequestContext): Promise<AtorDoAtendimento> {
  const lotacao = await ctx.db.userAssignment.findUnique({
    where: { userId_unitId_role: { userId: ctx.session.userId, unitId: ctx.session.unitId, role: ctx.session.role } },
    select: { active: true, preceptor: true },
  });
  return { usuarioId: ctx.session.userId, papel: ctx.session.role, permissoes: ROLE_PERMISSIONS[ctx.session.role], preceptor: !!lotacao?.active && lotacao.preceptor };
}

/** Os procedimentos informados no registro (clinical_notes.data.procedimentos), como foram gravados. */
export function procedimentosDe(data: unknown): ProcedimentoInformado[] {
  const lista = (data as { procedimentos?: unknown } | null)?.procedimentos;
  if (!Array.isArray(lista)) return [];
  return lista
    .filter((p): p is { codigo: string; quantidade: number; cid?: string | null } => !!p && typeof p === 'object' && typeof (p as { codigo?: unknown }).codigo === 'string')
    .map((p) => ({ codigo: p.codigo, quantidade: Number(p.quantidade) || 1, cid: p.cid ?? null }));
}

/** O que o atendimento precisa para acoesDoAtendimento e recusaDoCancelamento, com o CBO da agenda (visivelAoAcademico). */
export interface AtendimentoCarregado {
  acoes: AtendimentoParaAcoes;
  cboDaAgenda: string | null;
}

export const SELECT_PARA_ACOES = {
  id: true,
  status: true,
  kind: true,
  responsibleId: true,
  academicId: true,
  createdBy: true,
  appointment: { select: { id: true, date: true, schedule: { select: { cbo: true } } } },
  notes: { select: { id: true, kind: true, status: true, authorId: true, academicId: true, submittedAt: true, returnedAt: true, validatedBy: true } },
  admission: { select: { id: true } },
  production: { select: { exportId: true, instrument: true } },
  _count: {
    select: {
      prescriptions: true,
      examRequests: { where: { status: { in: ['COLETADO', 'RESULTADO'] } } },
      referrals: { where: { status: { not: 'CANCELADO' } } },
    },
  },
} satisfies TenantPrisma.EncounterSelect;

type LinhaParaAcoes = TenantPrisma.EncounterGetPayload<{ select: typeof SELECT_PARA_ACOES }>;

/**
 * Os atendimentos como as ações os veem (uma consulta para a lista inteira): os registros, a prescrição, os exames
 * coletados, os encaminhamentos ativos, a internação, a produção e a regulação que já deu o agendamento como realizado.
 */
export async function carregarParaAcoes(db: Db, ids: readonly string[]): Promise<Map<string, AtendimentoCarregado>> {
  const out = new Map<string, AtendimentoCarregado>();
  if (!ids.length) return out;
  const rows = await db.encounter.findMany({ where: { id: { in: [...new Set(ids)] } }, select: SELECT_PARA_ACOES });
  const agendamentos = rows.map((r) => r.appointment?.id).filter((x): x is string => !!x);
  const realizadas = agendamentos.length
    ? new Set(
        (await db.regulationRequest.findMany({ where: { appointmentId: { in: agendamentos }, status: 'REALIZADA' }, select: { appointmentId: true } })).map((r) => r.appointmentId),
      )
    : new Set<string | null>();
  for (const r of rows) out.set(r.id, paraAcoes(r, realizadas));
  return out;
}

function paraAcoes(r: LinhaParaAcoes, regulacaoRealizada: ReadonlySet<string | null>): AtendimentoCarregado {
  return {
    acoes: {
      situacao: r.status as SituacaoAtendimento,
      tipo: r.kind as TipoAtendimento,
      responsavelId: r.responsibleId,
      academicoId: r.academicId,
      criadoPor: r.createdBy,
      agendamento: r.appointment ? { id: r.appointment.id, data: dataTexto(r.appointment.date) } : null,
      registros: r.notes.map(registroDaRegra),
      temPrescricao: r._count.prescriptions > 0,
      temExameColetado: r._count.examRequests > 0,
      temEncaminhamentoAtivo: r._count.referrals > 0,
      temInternacao: !!r.admission,
      temProducaoExportada: r.production.some((p) => p.exportId !== null),
      temProducaoIndividual: r.production.some((p) => p.exportId === null && p.instrument === 'BPA_I'),
      regulacaoRealizada: !!r.appointment && regulacaoRealizada.has(r.appointment.id),
    },
    cboDaAgenda: r.appointment?.schedule.cbo ?? null,
  };
}

/** A situação do registro com o momento dela (a fila do preceptor: desde quando espera). */
export function desdeDoRegistro(n: { submittedAt: Date | null; returnedAt: Date | null; createdAt: Date; signedAt: Date | null; status: string; validatedBy: string | null }): string {
  const s = situacaoDoRegistro({ status: n.status as 'RASCUNHO' | 'ASSINADO', enviadoEm: n.submittedAt, devolvidoEm: n.returnedAt, validadoPor: n.validatedBy });
  if (s === 'AGUARDANDO_PRECEPTOR') return n.submittedAt!.toISOString();
  if (s === 'DEVOLVIDO') return n.returnedAt!.toISOString();
  return (n.signedAt ?? n.createdAt).toISOString();
}
