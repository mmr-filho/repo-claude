import { competencia, type OrigemProducao } from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import type { RequestContext } from './context';

/**
 * Registra produção SUS a partir do ato assistencial (triagem, consulta, procedimento), para que o
 * faturamento não dependa de digitação posterior. A crítica pré-glosa roda depois no módulo de faturamento.
 * O profissional e o CBO são os da sessão (na validação do registro do acadêmico, o preceptor). `competencia`: a do
 * lançamento (competenciaDoLancamento), quando difere da data; `noteId`: o registro assinado que gerou o lançamento
 * (a origem passa a REGISTRO, CHECK production_records_registro).
 */
export function recordProduction(
  tx: TenantPrisma.TransactionClient,
  ctx: RequestContext,
  input: {
    procedureCode: string;
    instrument: 'BPA_I' | 'BPA_C';
    encounterId?: string;
    patientId?: string;
    cid?: string | null;
    quantity?: number;
    at?: Date;
    competencia?: string;
    noteId?: string | null;
    origin?: OrigemProducao;
  },
) {
  const at = input.at ?? new Date();
  return tx.productionRecord.create({
    data: {
      unitId: ctx.session.unitId,
      competencia: input.competencia ?? competencia(at, ctx.tenant.timeZone),
      encounterId: input.encounterId ?? null,
      patientId: input.patientId ?? null,
      professionalId: ctx.session.userId,
      cbo: ctx.cbo,
      procedureCode: input.procedureCode,
      cid: input.cid
        ? input.cid
            .replace(/^(CID10|CIAP2):/, '')
            .replace('.', '')
            .slice(0, 4)
        : null,
      quantity: input.quantity ?? 1,
      performedAt: at,
      instrument: input.instrument,
      noteId: input.noteId ?? null,
      origin: input.origin ?? (input.noteId ? 'REGISTRO' : 'SISTEMA'),
    },
  });
}

/** Códigos SIGTAP usados nos registros automáticos. */
export const SIGTAP = {
  ACOLHIMENTO_CLASSIFICACAO_RISCO: '0301060118',
  AFERICAO_PA: '0301100039',
  GLICEMIA_CAPILAR: '0214010015',
  CONSULTA_ESPECIALIZADA: '0301010072',
  ATENDIMENTO_URGENCIA: '0301060061',
  CONSULTA_NIVEL_SUPERIOR_ESPECIALIZADA: '0301010048',
} as const;
