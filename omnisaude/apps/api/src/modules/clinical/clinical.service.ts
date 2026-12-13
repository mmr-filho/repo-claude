import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { analyzePrescription, parseVoiceCommand, structureSoap, suggestCarePathway, WhisperAsrProvider, type MedicationItem } from '@omnisaude/ai-engine';
import type { TenantPrisma } from '@omnisaude/database';
import {
  acoesDoAtendimento,
  ageInYears,
  conferirEncerramento,
  desfechoPermitido,
  encerraInternacao,
  exameVigilancia,
  localDateString,
  MSG_CID_PRINCIPAL_DO_PROFISSIONAL,
  podeEmitirAtestado,
  podeInformarCidPrincipal,
  RESULTADOS_DA_TECNICA,
  roleHasPermission,
  virouInternacao,
  type DesfechoAtendimento,
  type ResultadoQualitativo,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import { SatisfactionService } from '../ombudsman/satisfaction.service';
import { NotificacaoService } from '../vigilancia/notificacao.service';
import { APP_CONFIG, type AppConfig } from '../../core/config';
import type { RequestContext } from '../../core/context';
import { DomainError, forbidden, notFound } from '../../core/errors';
import { OutboxService } from '../../core/outbox.service';
import { atorDaSessao, carregarParaAcoes } from '../atendimento/apresentacao';
import { OPCOES_TX } from '../atendimento/atendimento.service';
import { conferirRascunhoDoAutor, dataDoRegistro, ProcedimentosService } from '../atendimento/procedimentos.service';
import { aberto, erroAtendimento, operacaoSimultanea, travarAtendimento, travarRegistro } from '../atendimento/travas';
import { AiService } from '../integrations/ai.service';
import { MessagingService } from '../integrations/messaging.service';

export interface CodeRef {
  system: 'CID10' | 'CIAP2';
  code: string;
}

export interface NoteInput {
  kind: 'SOAP' | 'EVOLUCAO' | 'ODONTOGRAMA' | 'LAUDO_INTERNACAO';
  subjective?: string;
  objective?: string;
  assessment?: string;
  plan?: string;
  codes?: CodeRef[];
  data?: Record<string, unknown>;
}

export interface PrescriptionItemInput {
  productId?: string;
  description: string;
  activeIngredient?: string;
  dose?: number;
  doseUnit?: string;
  route?: string;
  frequencyHours?: number;
  durationDays?: number;
  quantity?: number;
  instructions?: string;
}

const encodeCode = (c: CodeRef) => `${c.system}:${c.code.toUpperCase().replace('.', '')}`;

@Injectable()
export class ClinicalService {
  constructor(
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly ai: AiService,
    private readonly messaging: MessagingService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly satisfaction: SatisfactionService,
    private readonly vigilancia: NotificacaoService,
    private readonly procedimentos: ProcedimentosService,
  ) {}

  /** O atendimento na unidade da sessão (o de outra unidade responde 404, como o que não existe). */
  private async encounter(ctx: RequestContext, id: string) {
    const e = await ctx.db.encounter.findUnique({ where: { id }, include: { unit: true } });
    if (!e || e.unitId !== ctx.session.unitId) throw notFound('Atendimento');
    return e;
  }

  /**
   * O atendimento com os registros, na unidade da sessão. O acadêmico lê só o que conduz (o aguardando ele vê no painel
   * de /atendimento, sem o conteúdo clínico). A pessoa vem só com os campos da tela; para o acadêmico, sem CPF e CNS.
   */
  async get(ctx: RequestContext, id: string) {
    const e = await ctx.db.encounter.findUnique({
      where: { id },
      include: {
        unit: true,
        patient: {
          select: { id: true, name: true, socialName: true, cpf: true, cns: true, birthDate: true, sex: true, allergies: true, conditions: { where: { active: true } } },
        },
        triages: { orderBy: { classifiedAt: 'desc' } },
        notes: { orderBy: { createdAt: 'asc' } },
        prescriptions: { include: { items: true }, orderBy: { signedAt: 'desc' } },
        examRequests: { orderBy: { requestedAt: 'desc' } },
        admission: true,
      },
    });
    if (!e || e.unitId !== ctx.session.unitId) throw notFound('Atendimento');
    const academico = ctx.session.role === 'ACADEMICO';
    if (academico && e.academicId !== ctx.session.userId) throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
    const users = new Map((await ctx.db.user.findMany({ where: { id: { in: [...new Set(e.notes.map((n) => n.authorId))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    await this.audit.recordStandalone(ctx, { action: 'prontuario.visualizar', entityType: 'Encounter', entityId: id, payload: { patientId: e.patientId } });
    return {
      ...e,
      patient: { ...e.patient, ...(academico ? { cpf: null, cns: null } : {}), age: ageInYears(e.patient.birthDate) },
      notes: e.notes.map((n) => ({ ...n, authorName: users.get(n.authorId) ?? null })),
    };
  }

  /**
   * Assume o atendimento (o profissional; o acadêmico assume por POST /atendimento/encounters/:id/academico). Trava o
   * atendimento e relê: o que não está aberto (também a evasão) responde 422 ATENDIMENTO_ENCERRADO; o que um acadêmico
   * conduz, 409 ATENDIMENTO_COM_ACADEMICO (o preceptor muda pela troca de preceptor).
   */
  async start(ctx: RequestContext, id: string) {
    return ctx.db.$transaction(async (tx) => {
      const e = await travarAtendimento(tx, id, ctx.session.unitId);
      if (!aberto(e.status)) throw erroAtendimento('ATENDIMENTO_ENCERRADO');
      if (e.academicId !== null) throw erroAtendimento('ATENDIMENTO_COM_ACADEMICO');
      const updated = await tx.encounter.update({ where: { id }, data: { status: 'EM_ATENDIMENTO', responsibleId: ctx.session.userId } });
      await this.audit.record(ctx, tx, { action: 'atendimento.iniciar', entityType: 'Encounter', entityId: id, payload: {} });
      return updated;
    }, OPCOES_TX);
  }

  /**
   * Novo registro, só no atendimento aberto (trava e relê; 422 ATENDIMENTO_ENCERRADO também na evasão). O acadêmico
   * registra só no que conduz, e o registro dele nasce com academic_id = o autor (vai ao preceptor, não se assina).
   */
  async createNote(ctx: RequestContext, encounterId: string, input: NoteInput) {
    if (input.kind === 'ODONTOGRAMA' && !roleHasPermission(ctx.session.role, 'odontograma.registrar')) throw forbidden('Odontograma é registrado pela equipe de odontologia');
    const data = dataDoRegistro(input.data ?? {});
    const academico = ctx.session.role === 'ACADEMICO';
    return ctx.db.$transaction(async (tx) => {
      const e = await travarAtendimento(tx, encounterId, ctx.session.unitId);
      if (academico && e.academicId !== ctx.session.userId) throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
      if (!aberto(e.status)) throw erroAtendimento('ATENDIMENTO_ENCERRADO');
      return tx.clinicalNote.create({
        data: {
          encounterId,
          authorId: ctx.session.userId,
          role: ctx.session.role,
          cbo: ctx.cbo,
          kind: input.kind,
          subjective: input.subjective,
          objective: input.objective,
          assessment: input.assessment,
          plan: input.plan,
          codes: (input.codes ?? []).map(encodeCode),
          data: data as TenantPrisma.InputJsonObject,
          academicId: academico ? ctx.session.userId : null,
        },
      });
    }, OPCOES_TX);
  }

  /**
   * Altera o rascunho (o autor; o acadêmico no que conduz). O registro com o preceptor espera a devolução (409
   * REGISTRO_COM_PRECEPTOR); o devolvido volta a ser editável, mesmo com o atendimento encerrado. O data sem
   * procedimentos mantém os que o registro já tem (eles mudam por PATCH /atendimento/notes/:id/procedimentos).
   */
  async updateNote(ctx: RequestContext, id: string, input: Partial<NoteInput>) {
    const novo = input.data ? dataDoRegistro(input.data) : null;
    return ctx.db.$transaction(async (tx) => {
      const { atendimento, registro } = await travarRegistro(tx, id, ctx.session.unitId);
      conferirRascunhoDoAutor(ctx, atendimento, registro);
      const anteriores = ((registro.data ?? {}) as Record<string, unknown>).procedimentos;
      const data = novo && !('procedimentos' in novo) && anteriores !== undefined ? { ...novo, procedimentos: anteriores } : novo;
      return tx.clinicalNote.update({
        where: { id },
        data: {
          subjective: input.subjective,
          objective: input.objective,
          assessment: input.assessment,
          plan: input.plan,
          ...(input.codes ? { codes: input.codes.map(encodeCode) } : {}),
          ...(data ? { data: data as TenantPrisma.InputJsonObject } : {}),
        },
      });
    }, OPCOES_TX);
  }

  /**
   * Assinatura: congela o registro (gatilho no banco impede alterações), grava o hash SHA-256 na trilha
   * encadeada (conteúdo + instante UTC + IP + 2FA), lança a produção e envia o RAC à RNDS pelo outbox. Trava o
   * atendimento e o registro. O acadêmico não assina (o registro dele vai ao preceptor: 403 ACADEMICO_NAO_ASSINA); a
   * crítica que bloqueia responde 422 PROCEDIMENTO_BLOQUEADO. Os efeitos (a consulta pelo CBO de quem assina e os
   * procedimentos informados, com note_id e a origem REGISTRO; o RAC; a notificação compulsória) são os da validação do
   * preceptor (ProcedimentosService).
   */
  async signNote(ctx: RequestContext, id: string) {
    if (ctx.session.role === 'ACADEMICO') throw erroAtendimento('ACADEMICO_NAO_ASSINA');
    const signed = await ctx.db.$transaction(async (tx) => {
      const { atendimento: e, registro: n } = await travarRegistro(tx, id, ctx.session.unitId);
      conferirRascunhoDoAutor(ctx, e, n);
      if (n.academicId !== null) throw erroAtendimento('ACADEMICO_NAO_ASSINA');
      const { type: tipoDaUnidade } = await tx.unit.findUniqueOrThrow({ where: { id: e.unitId }, select: { type: true } });
      const assinante = await this.procedimentos.assinante(tx, ctx, e, false);
      await this.procedimentos.conferirParaAssinar(tx, ctx, { atendimento: e, tipoDaUnidade, registro: n, assinante });
      const payload = {
        noteId: n.id,
        encounterId: n.encounterId,
        patientId: e.patientId,
        kind: n.kind,
        subjective: n.subjective,
        objective: n.objective,
        assessment: n.assessment,
        plan: n.plan,
        codes: n.codes,
        data: n.data,
        author: ctx.session.userId,
        cbo: n.cbo,
      };
      const { hash } = await this.audit.record(ctx, tx, { action: 'prontuario.assinar', entityType: 'ClinicalNote', entityId: n.id, payload });
      const assinado = await tx.clinicalNote.update({ where: { id }, data: { status: 'ASSINADO', signedAt: new Date(), auditHash: hash } });
      // Produção da atenção especializada/urgência vai para o BPA; a da atenção básica segue pelo e-SUS APS.
      await this.procedimentos.efeitosDaAssinatura(tx, ctx, { atendimento: e, tipoDaUnidade, registro: assinado });
      return assinado;
    }, OPCOES_TX);
    // Notificação compulsória (VIG-1a): depois da assinatura, sem bloquear o atendimento se falhar.
    const notificacoes = await this.procedimentos.depoisDaAssinatura(ctx, signed);
    return { ...signed, notificacoes };
  }

  /**
   * Encerra (ou marca a evasão): trava e relê; só o aberto (422 ATENDIMENTO_ENCERRADO: o cancelado e a evasão também).
   * Quem encerra é o de acoesDoAtendimento (prontuario.encerrar e quem fecha o dia, qualquer atendimento da unidade; a
   * enfermagem, o de que é a responsável; o acadêmico, o que conduz), com o desfecho de desfechoPermitido (403
   * DESFECHO_NAO_PERMITIDO) e conferirEncerramento (o registro enviado ao preceptor não impede: o atendimento fica
   * aguardando o preceptor). Grava ended_by. O CID principal (diagnóstico, que abre a notificação compulsória em nome de
   * quem encerra) é só de quem tem prontuario.encerrar (podeInformarCidPrincipal; 403 PROIBIDO para os outros). O que
   * virou internação só quem tem prontuario.encerrar encerra (encerraInternacao; 422 INTERNACAO_ATIVA para quem fecha
   * o dia, a enfermagem e o acadêmico): a alta é pelo leito, que o libera e encerra a internação.
   */
  async close(ctx: RequestContext, id: string, input: { outcome: DesfechoAtendimento; mainCid?: string }) {
    const ator = await atorDaSessao(ctx);
    if (input.mainCid && !podeInformarCidPrincipal(ator)) throw forbidden(MSG_CID_PRINCIPAL_DO_PROFISSIONAL);
    const updated = await ctx.db.$transaction(async (tx) => {
      const e = await travarAtendimento(tx, id, ctx.session.unitId);
      if (ator.papel === 'ACADEMICO' && e.academicId !== ator.usuarioId) throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
      if (!aberto(e.status)) throw erroAtendimento('ATENDIMENTO_ENCERRADO');
      const carregado = (await carregarParaAcoes(tx, [id])).get(id);
      if (!carregado) throw notFound('Atendimento');
      const acoes = acoesDoAtendimento(carregado.acoes, ator, localDateString(new Date(), ctx.tenant.timeZone));
      if (!acoes.encerrar && !acoes.motivos.encerrar) throw forbidden('Você encerra só o atendimento de que é o responsável');
      if (virouInternacao(carregado.acoes) && !encerraInternacao(ator)) throw erroAtendimento('INTERNACAO_ATIVA');
      if (!desfechoPermitido(ator, input.outcome)) throw erroAtendimento('DESFECHO_NAO_PERMITIDO');
      const conferido = conferirEncerramento({ registros: carregado.acoes.registros, desfecho: input.outcome });
      if (!conferido.ok) throw erroAtendimento(conferido.recusa, conferido.mensagem);
      const row = await tx.encounter.update({
        where: { id },
        data: { status: input.outcome === 'EVASAO' ? 'EVADIU' : 'ENCERRADO', outcome: input.outcome, endedAt: new Date(), endedBy: ctx.session.userId, mainCid: input.mainCid ?? e.mainCid },
      });
      await this.audit.record(ctx, tx, { action: 'atendimento.encerrar', entityType: 'Encounter', entityId: id, payload: input });
      return row;
    }, OPCOES_TX);
    // Pesquisa de satisfação (CID-3): depois de alta ou encaminhamento; não em óbito, evasão ou internação.
    if (input.outcome === 'ALTA' || input.outcome === 'ENCAMINHAMENTO') await this.satisfaction.afterEncounterClosed({ tenant: ctx.tenant, db: ctx.db }, id);
    // CID principal do encerramento e, no óbito, a notificação do óbito dos agravos já notificados.
    const notificacoes = updated.mainCid || input.outcome === 'OBITO' ? await this.vigilancia.aoEncerrarAtendimento(ctx, updated) : [];
    return { ...updated, notificacoes };
  }

  /** Descarta o rascunho (o autor; o acadêmico no que conduz). O que já foi ao preceptor não se apaga (409 REGISTRO_JA_ENVIADO). */
  async deleteDraft(ctx: RequestContext, id: string) {
    await ctx.db.$transaction(async (tx) => {
      const { atendimento, registro } = await travarRegistro(tx, id, ctx.session.unitId);
      if (ctx.session.role === 'ACADEMICO' && atendimento.academicId !== ctx.session.userId) throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
      if (registro.authorId !== ctx.session.userId) throw forbidden('Somente o autor altera ou assina o registro');
      if (registro.status === 'ASSINADO') throw new DomainError('REGISTRO_ASSINADO', 'Registro já assinado: registre uma nova evolução');
      if (registro.submittedAt !== null) throw erroAtendimento('REGISTRO_JA_ENVIADO');
      await tx.clinicalNote.delete({ where: { id } });
    }, OPCOES_TX);
    return { deleted: true };
  }

  // ───────────── Prescrição com copiloto clínico ─────────────

  /** Monta o contexto clínico do paciente (medicamentos em uso, alergias, condições e exames recentes). */
  private async copilotContext(ctx: RequestContext, patientId: string) {
    const patient = await ctx.db.patient.findUnique({ where: { id: patientId }, include: { allergies: true, conditions: { where: { active: true } } } });
    if (!patient) throw notFound('Paciente');
    const since = new Date(Date.now() - 180 * 86_400_000);
    const active = await ctx.db.prescription.findMany({
      where: { patientId, status: 'ATIVA', signedAt: { gte: since } },
      include: { items: { where: { suspendedAt: null } } },
    });
    const currentMedications: MedicationItem[] = active
      .flatMap((p) => p.items.filter((i) => !i.durationDays || p.signedAt.getTime() + i.durationDays * 86_400_000 > Date.now()))
      .map((i) => ({ name: i.description, ...(i.activeIngredient ? { activeIngredients: [i.activeIngredient] } : {}), route: i.route ?? undefined }));
    const exams = await ctx.db.examRequest.findMany({ where: { patientId, status: 'RESULTADO', analyte: { not: null }, resultValue: { not: null } }, orderBy: { resultAt: 'desc' } });
    const latest = new Map<string, (typeof exams)[number]>();
    for (const x of exams) if (!latest.has(x.analyte!)) latest.set(x.analyte!, x);
    const lastTriage = await ctx.db.triage.findFirst({ where: { encounter: { patientId }, weightKg: { not: null } }, orderBy: { classifiedAt: 'desc' } });
    return {
      patient,
      input: {
        currentMedications,
        allergies: patient.allergies.map((a) => a.substance),
        conditions: patient.conditions.filter((c) => c.system === 'CID10').map((c) => c.code),
        labs: [...latest.values()].map((x) => ({ code: x.analyte!, value: Number(x.resultValue), unit: x.resultUnit ?? undefined, collectedAt: x.resultAt ?? x.requestedAt })),
        patient: {
          ageYears: ageInYears(patient.birthDate),
          sex: patient.sex,
          weightKg: lastTriage?.weightKg ? Number(lastTriage.weightKg) : undefined,
          pregnant: patient.conditions.some((c) => c.lineOfCare === 'GESTANTE'),
        },
      },
    };
  }

  private toMedication(i: PrescriptionItemInput): MedicationItem {
    return {
      name: i.description,
      ...(i.activeIngredient ? { activeIngredients: [i.activeIngredient] } : {}),
      ...(i.dose ? { dose: `${i.dose} ${i.doseUnit ?? ''}`.trim() } : {}),
      ...(i.route ? { route: i.route } : {}),
      ...(i.frequencyHours ? { frequency: `${i.frequencyHours}/${i.frequencyHours}h` } : {}),
    };
  }

  async checkPrescription(ctx: RequestContext, patientId: string, items: PrescriptionItemInput[]) {
    const { input } = await this.copilotContext(ctx, patientId);
    return analyzePrescription({ ...input, newItems: items.map((i) => this.toMedication(i)) });
  }

  /**
   * Prescrição eletrônica: alerta GRAVE exige justificativa formal do prescritor para prosseguir. Só no atendimento
   * aberto da unidade da sessão: a gravação trava o atendimento e relê (o cancelamento ao mesmo tempo não deixa
   * prescrição num atendimento cancelado).
   */
  async prescribe(ctx: RequestContext, encounterId: string, input: { kind?: 'AMBULATORIAL' | 'HOSPITALAR'; items: PrescriptionItemInput[]; justification?: string }) {
    const e = await this.encounter(ctx, encounterId);
    if (!aberto(e.status)) throw erroAtendimento('ATENDIMENTO_ENCERRADO');
    for (const i of input.items) {
      if (i.productId && !(await ctx.db.product.findUnique({ where: { id: i.productId } }))) throw notFound(`Produto ${i.productId}`);
    }
    const analysis = await this.checkPrescription(ctx, e.patientId, input.items);
    if (analysis.requiresJustification && !input.justification?.trim()) {
      throw new DomainError('JUSTIFICATIVA_OBRIGATORIA', 'Há alerta crítico: registre a justificativa clínica para prosseguir', 422, { alerts: analysis.alerts });
    }
    const kind = input.kind ?? (e.kind === 'INTERNACAO' ? 'HOSPITALAR' : 'AMBULATORIAL');
    const rx = await ctx.db.$transaction(async (tx) => {
      const travado = await travarAtendimento(tx, encounterId, ctx.session.unitId);
      if (!aberto(travado.status)) throw erroAtendimento('ATENDIMENTO_ENCERRADO');
      if (travado.patientId !== e.patientId) throw operacaoSimultanea();
      const created = await tx.prescription.create({
        data: {
          encounterId,
          patientId: e.patientId,
          prescriberId: ctx.session.userId,
          kind,
          alerts: analysis.alerts as unknown as object,
          justification: input.justification?.trim() || null,
          items: {
            create: input.items.map((i) => ({
              productId: i.productId ?? null,
              description: i.description,
              activeIngredient: i.activeIngredient ?? null,
              dose: i.dose ?? null,
              doseUnit: i.doseUnit ?? null,
              route: i.route ?? null,
              frequencyHours: i.frequencyHours ?? null,
              durationDays: i.durationDays ?? null,
              quantity: i.quantity ?? null,
              instructions: i.instructions ?? null,
            })),
          },
        },
        include: { items: true },
      });
      const { hash } = await this.audit.record(ctx, tx, {
        action: 'prescricao.emitir',
        entityType: 'Prescription',
        entityId: created.id,
        payload: { encounterId, items: input.items, alerts: analysis.alerts, justification: input.justification ?? null },
      });
      return tx.prescription.update({ where: { id: created.id }, data: { auditHash: hash }, include: { items: true } });
    }, OPCOES_TX);
    let reminders = 0;
    if (kind === 'AMBULATORIAL') reminders = await this.messaging.scheduleAdherenceReminders({ tenant: ctx.tenant, db: ctx.db }, rx.id);
    return { prescription: rx, alerts: analysis.alerts, egfr: analysis.egfr ?? null, adherenceReminders: reminders };
  }

  async suspendItem(ctx: RequestContext, prescriptionId: string, itemId: string, reason: string) {
    const item = await ctx.db.prescriptionItem.findFirst({ where: { id: itemId, prescriptionId } });
    if (!item) throw notFound('Item de prescrição');
    if (item.suspendedAt) throw new DomainError('JA_SUSPENSO', 'Item já suspenso');
    return ctx.db.$transaction(async (tx) => {
      const updated = await tx.prescriptionItem.update({ where: { id: itemId }, data: { suspendedAt: new Date() } });
      await tx.messageLog.updateMany({ where: { refId: itemId, status: 'AGENDADA' }, data: { status: 'CANCELADA' } });
      await this.audit.record(ctx, tx, { action: 'prescricao.suspender', entityType: 'PrescriptionItem', entityId: itemId, payload: { reason } });
      return updated;
    });
  }

  patientPrescriptions(ctx: RequestContext, patientId: string, activeOnly: boolean) {
    return ctx.db.prescription.findMany({
      where: { patientId, ...(activeOnly ? { status: 'ATIVA' } : {}) },
      include: { items: true },
      orderBy: { signedAt: 'desc' },
      take: 50,
    });
  }

  // ───────────── Exames e linhas de cuidado ─────────────

  /**
   * Pedido de exames (também os do protocolo), só no atendimento aberto da unidade da sessão: trava o atendimento e relê
   * (o cancelamento cancela os pedidos pendentes; o que chega depois dele recebe 422 ATENDIMENTO_ENCERRADO).
   */
  async requestExams(ctx: RequestContext, encounterId: string, items: { sigtapCode: string; name: string; analyte?: string }[]) {
    return ctx.db.$transaction(async (tx) => {
      const e = await travarAtendimento(tx, encounterId, ctx.session.unitId);
      if (!aberto(e.status)) throw erroAtendimento('ATENDIMENTO_ENCERRADO');
      const criados = [];
      for (const i of items) {
        criados.push(
          await tx.examRequest.create({
            data: { encounterId, patientId: e.patientId, requesterId: ctx.session.userId, sigtapCode: i.sigtapCode.replace(/\D/g, ''), name: i.name, analyte: i.analyte ?? null },
          }),
        );
      }
      return criados;
    }, OPCOES_TX);
  }

  /**
   * Resultado de exame. Exame de vigilância (covid-19, mpox, arboviroses) com resultado qualitativo: o positivo
   * confirma ou abre a notificação compulsória e, para covid-19 e mpox, todo resultado vai à RNDS (REL) em 24 h
   * (Anexo V da PRC GM/MS nº 4/2017, arts. 22 a 26), se a instituição ligou o envio.
   */
  async recordResult(
    ctx: RequestContext,
    id: string,
    input: { value?: number; unit?: string; text?: string; examKey?: string; qualitative?: ResultadoQualitativo; collectedAt?: string; method?: string; labCnes?: string },
  ) {
    const x = await ctx.db.examRequest.findUnique({ where: { id } });
    if (!x) throw notFound('Exame');
    const cat = exameVigilancia(input.examKey ?? x.examKey);
    if (input.examKey && !cat) throw new DomainError('EXAME_DESCONHECIDO', 'Exame de vigilância desconhecido', 400);
    if (input.qualitative && !cat) throw new DomainError('EXAME_OBRIGATORIO', 'Informe qual exame de vigilância teve o resultado qualitativo', 400);
    if (cat && input.qualitative && !RESULTADOS_DA_TECNICA[cat.tecnica].includes(input.qualitative)) throw new DomainError('RESULTADO_INVALIDO', `Resultado incompatível com o exame (${cat.nome})`, 400);
    const agora = new Date();
    const informada = input.collectedAt ? new Date(input.collectedAt) : null;
    // Relógio da estação um pouco adiantado (até 5 min): vale a hora do servidor, para o REL nunca ter coleta depois
    // da liberação. Além disso, é data futura.
    if (informada && informada.getTime() > agora.getTime() + 5 * 60_000) throw new DomainError('DATA_FUTURA', 'A coleta não pode ter data futura', 400);
    const coleta = informada && informada.getTime() > agora.getTime() ? agora : informada;
    if (cat?.rel && input.qualitative && !coleta) throw new DomainError('COLETA_OBRIGATORIA', 'Informe a data e a hora da coleta (exigidas no envio à RNDS)', 400);
    const enviaRel = !!(cat?.rel && input.qualitative && ctx.tenant.settings.rndsEnabled && ctx.tenant.settings.vigilancia.relEnabled);
    const exame = await ctx.db.$transaction(async (tx) => {
      const r = await tx.examRequest.update({
        where: { id },
        data: {
          status: 'RESULTADO',
          resultValue: input.value ?? null,
          resultUnit: input.unit ?? null,
          resultText: input.text ?? null,
          resultAt: agora,
          ...(cat ? { examKey: cat.key } : {}),
          qualitative: input.qualitative ?? null,
          collectedAt: coleta,
          method: input.method ?? null,
          labCnes: input.labCnes ?? null,
          releasedBy: ctx.session.userId,
        },
      });
      if (enviaRel) await this.outbox.enqueue(tx, 'RNDS_REL', r.id, { unitId: ctx.session.unitId });
      await this.audit.record(ctx, tx, { action: 'exame.resultado', entityType: 'ExamRequest', entityId: id, payload: { exame: cat?.key ?? x.name, resultado: input.qualitative ?? null, rel: enviaRel } });
      return r;
    });
    const notificacoes = await this.vigilancia.aoResultadoExame(ctx, exame);
    return { ...exame, notificacoes };
  }

  carePathway(code: string, system: 'CID10' | 'CIAP2' = 'CID10') {
    const p = suggestCarePathway(code, system);
    if (!p) throw new DomainError('SEM_PROTOCOLO', `Sem linha de cuidado cadastrada para ${code}`, 404);
    return p;
  }

  /** Solicita de uma vez os exames recomendados pelo protocolo da condição. */
  async requestPathwayExams(ctx: RequestContext, encounterId: string, code: string, system: 'CID10' | 'CIAP2') {
    const p = this.carePathway(code, system);
    return this.requestExams(
      ctx,
      encounterId,
      p.exams.map((x) => ({ sigtapCode: x.sigtapCode, name: x.name })),
    );
  }

  // ───────────── Voz e IA ─────────────

  /**
   * Ditado clínico estruturado: com IA ativada usa o modelo; senão, a segmentação heurística local. Só com o ditado
   * ligado na instituição (`ditadoEnabled`): o reconhecimento de voz do navegador envia o áudio a terceiros.
   */
  async soapFromTranscript(ctx: RequestContext, transcript: string, useAi = true) {
    if (!ctx.tenant.settings.ditadoEnabled) throw new DomainError('FUNCAO_DESLIGADA', 'O ditado clínico está desligado para esta instituição', HttpStatus.FORBIDDEN);
    const llm = useAi && this.ai.enabledFor(ctx) ? this.ai.client! : undefined;
    return structureSoap(transcript, { llm });
  }

  async transcribe(ctx: RequestContext, audioBase64: string, mimeType: string) {
    if (!this.config.WHISPER_ASR_URL) throw new DomainError('STT_INDISPONIVEL', 'Transcrição no servidor não configurada; use o ditado do aparelho', 503);
    const provider = new WhisperAsrProvider({ baseUrl: this.config.WHISPER_ASR_URL });
    return provider.transcribe({ data: Buffer.from(audioBase64, 'base64'), mimeType }, { language: 'pt' });
  }

  voiceCommand(text: string) {
    return parseVoiceCommand(text);
  }

  // ───────────── Atestado e vacinação ─────────────

  /**
   * Atestado: o CID só é impresso com autorização expressa do paciente (Código de Ética Médica). Do médico e da equipe
   * multiprofissional (podeEmitirAtestado); trava o atendimento e recusa o cancelado. O PDF sai por POST
   * /atendimento/encounters/:id/documentos.
   */
  async certificate(ctx: RequestContext, encounterId: string, input: { days: number; cid?: string; includeCid: boolean; text?: string }) {
    if (!podeEmitirAtestado(ctx.session.role)) throw forbidden('O atestado é do médico e da equipe multiprofissional');
    const e = await this.encounter(ctx, encounterId);
    const patient = await ctx.db.patient.findUniqueOrThrow({ where: { id: e.patientId } });
    const author = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.userId }, include: { assignments: { where: { unitId: ctx.session.unitId } } } });
    const signed = await ctx.db.$transaction(async (tx) => {
      const travado = await travarAtendimento(tx, encounterId, ctx.session.unitId);
      if (travado.status === 'CANCELADO') throw erroAtendimento('ATENDIMENTO_ENCERRADO');
      if (travado.patientId !== e.patientId) throw operacaoSimultanea();
      const note = await tx.clinicalNote.create({
        data: {
          encounterId,
          authorId: ctx.session.userId,
          role: ctx.session.role,
          cbo: ctx.cbo,
          kind: 'ATESTADO',
          plan: input.text ?? `Atestado de ${input.days} dia(s) de afastamento.`,
          codes: input.cid ? [encodeCode({ system: 'CID10', code: input.cid })] : [],
          data: { days: input.days, includeCid: input.includeCid, cid: input.includeCid ? (input.cid ?? null) : null },
        },
      });
      const { hash } = await this.audit.record(ctx, tx, { action: 'atestado.emitir', entityType: 'ClinicalNote', entityId: note.id, payload: { encounterId, ...input } });
      return tx.clinicalNote.update({ where: { id: note.id }, data: { status: 'ASSINADO', signedAt: new Date(), auditHash: hash } });
    }, OPCOES_TX);
    return {
      noteId: signed.id,
      auditHash: signed.auditHash,
      printable: {
        title: 'ATESTADO',
        patient: patient.socialName ?? patient.name,
        days: input.days,
        cid: input.includeCid ? (input.cid ?? null) : null,
        text: input.text ?? `Atesto, para os devidos fins, que ${patient.socialName ?? patient.name} esteve sob meus cuidados e necessita de ${input.days} dia(s) de afastamento de suas atividades.`,
        professional: author.name,
        council: author.assignments[0]?.council ?? null,
        unit: e.unit.name,
        issuedAt: signed.signedAt,
        verification: signed.auditHash,
      },
    };
  }

  async vaccinate(ctx: RequestContext, input: { patientId: string; vaccineCode: string; vaccineName: string; lot: string; manufacturer: string; dose: string; route: string; site?: string; appliedAt?: string }) {
    const patient = await ctx.db.patient.findUnique({ where: { id: input.patientId } });
    if (!patient) throw notFound('Paciente');
    return ctx.db.$transaction(async (tx) => {
      const v = await tx.vaccination.create({
        data: { ...input, appliedAt: input.appliedAt ? new Date(input.appliedAt) : new Date(), unitId: ctx.session.unitId, professionalId: ctx.session.userId },
      });
      await this.audit.record(ctx, tx, { action: 'vacina.aplicar', entityType: 'Vaccination', entityId: v.id, payload: input });
      if (ctx.tenant.settings.rndsEnabled) await this.outbox.enqueue(tx, 'RNDS_IMUNIZACAO', v.id);
      return v;
    });
  }
}
