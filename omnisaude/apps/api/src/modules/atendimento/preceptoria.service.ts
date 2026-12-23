import { Injectable } from '@nestjs/common';
import type { TenantPrisma } from '@omnisaude/database';
import {
  acoesDoAtendimento,
  normalizarCid,
  papelClinico,
  PAPEIS_CLINICOS,
  podeValidarRegistro,
  preceptorElegivel,
  preceptorSugerido,
  profissaoDoCbo,
  situacaoDoRegistro,
  validarProcedimentos,
  visivelAoAcademico,
  type FilaPreceptoria,
  type ItemFilaPreceptoria,
  type LotacaoParaPreceptoria,
  type LotacaoPreceptoria,
  type OpcoesDePreceptor,
  type PainelAtendimento,
  type PreceptorOpcao,
  type ErroDeCampo,
  type RegistroResumo,
  type Role,
  type SituacaoAtendimento,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { DomainError, forbidden, notFound } from '../../core/errors';
import { carregarUsuarios, nomeDe } from '../agenda/apresentacao';
import { VagasService } from '../agenda/vagas.service';
import { agendamentosDoAtendimento, atendimentoRef, atorDaSessao, carregarParaAcoes, pacienteDoAtendimento, prontuarios, registroDaRegra, usuarioDe } from './apresentacao';
import type { AlterarPreceptoriaEntrada, ValidarRegistroEntrada } from './atendimento.schemas';
import { AtendimentoService, OPCOES_TX, SELECT_REGISTRO } from './atendimento.service';
import { conferirRascunhoDoAutor, ProcedimentosService } from './procedimentos.service';
import { aberto, dadosInvalidos, erroAtendimento, travarAtendimento, travarRegistro } from './travas';

type Db = TenantPrisma.TransactionClient;

const encodeCode = (c: { system: 'CID10' | 'CIAP2'; code: string }) => `${c.system}:${c.code.toUpperCase().replace('.', '')}`;
/** Até quantos registros a fila do preceptor traz de cada lista. */
const LIMITE_FILA = 500;

/** O conteúdo do registro que a trilha prova (o envio, a devolução e a validação, como a assinatura). */
const conteudo = (n: {
  id: string;
  encounterId: string;
  kind: string;
  subjective: string | null;
  objective: string | null;
  assessment: string | null;
  plan: string | null;
  codes: string[];
  data: unknown;
  academicId: string | null;
}) => ({
  registroId: n.id,
  atendimentoId: n.encounterId,
  kind: n.kind,
  subjective: n.subjective,
  objective: n.objective,
  assessment: n.assessment,
  plan: n.plan,
  codes: n.codes,
  data: n.data,
  academicoId: n.academicId,
});

/**
 * A preceptoria (docs/ATENDIMENTO.md, decisão (c)): o acadêmico assume o atendimento com um preceptor elegível
 * (preceptorElegivel), escreve e envia ao preceptor; o preceptor confere na fila, devolve com comentário ou valida e
 * assina (o registro passa a ser dele, com a produção em nome dele); a troca de preceptor; e as lotações que a gestão
 * habilita. Cada escrita trava o atendimento e depois o registro (travas.ts) e relê a situação depois da trava.
 */
@Injectable()
export class PreceptoriaService {
  constructor(
    private readonly audit: AuditService,
    private readonly vagas: VagasService,
    private readonly procedimentos: ProcedimentosService,
    private readonly atendimento: AtendimentoService,
  ) {}

  // ─── Preceptores elegíveis ──────────────────────────────────────────────────

  /** O acadêmico do atendimento (a sessão, se for ele; senão o que conduz) com o CBO e o preceptor padrão da lotação dele. */
  private async academicoDe(db: Db, ctx: RequestContext, academicoId: string | null): Promise<{ usuarioId: string; cbo: string; preceptorPadrao: string | null } | null> {
    const id = ctx.session.role === 'ACADEMICO' ? ctx.session.userId : academicoId;
    if (!id) return null;
    const lotacao = await db.userAssignment.findUnique({ where: { userId_unitId_role: { userId: id, unitId: ctx.session.unitId, role: 'ACADEMICO' } }, select: { cbo: true, defaultPreceptorId: true } });
    if (!lotacao) return null;
    return { usuarioId: id, cbo: ctx.session.role === 'ACADEMICO' ? ctx.cbo : lotacao.cbo, preceptorPadrao: lotacao.defaultPreceptorId };
  }

  /** As lotações da unidade que podem ser preceptoras do acadêmico (preceptorElegivel), uma por pessoa. */
  private async elegiveis(db: Db, unidadeId: string, academico: { usuarioId: string; cbo: string }) {
    const lotacoes = await db.userAssignment.findMany({
      where: { unitId: unidadeId, preceptor: true, active: true },
      select: { userId: true, role: true, cbo: true, council: true, active: true, preceptor: true, user: { select: { name: true, socialName: true, active: true } } },
      orderBy: { id: 'asc' },
    });
    const vistos = new Set<string>();
    const out: (typeof lotacoes)[number][] = [];
    for (const l of lotacoes) {
      const lotacao: LotacaoParaPreceptoria = { usuarioId: l.userId, papel: l.role as Role, cbo: l.cbo, ativa: l.active && l.user.active, preceptor: l.preceptor };
      if (vistos.has(l.userId) || !preceptorElegivel(lotacao, academico)) continue;
      vistos.add(l.userId);
      out.push(l);
    }
    return out;
  }

  /** O preceptor pode acompanhar o acadêmico (422 PRECEPTOR_INELEGIVEL). */
  private async conferirPreceptor(db: Db, unidadeId: string, preceptorId: string, academico: { usuarioId: string; cbo: string } | null) {
    if (!academico || !(await this.elegiveis(db, unidadeId, academico)).some((l) => l.userId === preceptorId)) throw erroAtendimento('PRECEPTOR_INELEGIVEL');
  }

  /**
   * GET /atendimento/preceptores?atendimentoId: os elegíveis para o acadêmico do atendimento (a sessão, quando é ele; a
   * gestão vê os do acadêmico que conduz) e o sugerido (o profissional da agenda, senão o padrão da lotação).
   */
  async opcoes(ctx: RequestContext, atendimentoId: string): Promise<OpcoesDePreceptor> {
    const e = await ctx.db.encounter.findUnique({ where: { id: atendimentoId }, select: { unitId: true, academicId: true, appointmentId: true } });
    if (!e || e.unitId !== ctx.session.unitId) throw notFound('Atendimento');
    const carregado = (await carregarParaAcoes(ctx.db, [atendimentoId])).get(atendimentoId)!;
    if (ctx.session.role === 'ACADEMICO' && !visivelAoAcademico({ ...carregado.acoes, cboDaAgenda: carregado.cboDaAgenda }, { usuarioId: ctx.session.userId, cbo: ctx.cbo })) {
      throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
    }
    const academico = await this.academicoDe(ctx.db, ctx, e.academicId);
    if (!academico) return { elegiveis: [], sugerido: null };
    const lotacoes = await this.elegiveis(ctx.db, ctx.session.unitId, academico);
    const profissionalDaAgenda = e.appointmentId ? ((await ctx.db.appointment.findUnique({ where: { id: e.appointmentId }, select: { professionalId: true } }))?.professionalId ?? null) : null;
    const elegiveis: PreceptorOpcao[] = lotacoes
      .map((l) => ({
        id: l.userId,
        nome: nomeDe(l.user),
        cbo: l.cbo,
        profissao: profissaoDoCbo(l.cbo)!,
        conselho: l.council,
        daAgenda: l.userId === profissionalDaAgenda,
        padrao: l.userId === academico.preceptorPadrao,
      }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    return { elegiveis, sugerido: preceptorSugerido({ elegiveis: lotacoes.map((l) => ({ usuarioId: l.userId })), profissionalDaAgenda, preceptorPadrao: academico.preceptorPadrao }) };
  }

  // ─── Assumir e trocar o preceptor ───────────────────────────────────────────

  /**
   * POST /atendimento/encounters/:id/academico: o acadêmico assume o atendimento que aguarda (ABERTO ou TRIADO, sem
   * acadêmico, da profissão dele) com o preceptor escolhido, que vira o responsável. Repetir com o mesmo preceptor
   * devolve o mesmo; outro acadêmico (ou o mesmo com outro preceptor) responde 409 ATENDIMENTO_COM_ACADEMICO.
   */
  async assumir(ctx: RequestContext, id: string, preceptorId: string): Promise<PainelAtendimento> {
    if (ctx.session.role !== 'ACADEMICO') throw forbidden('Só o acadêmico assume como acadêmico: o profissional assume pelo atendimento');
    const eu = ctx.session.userId;
    await ctx.db.$transaction(async (tx) => {
      const e = await travarAtendimento(tx, id, ctx.session.unitId);
      if (e.academicId === eu) {
        if (!aberto(e.status)) throw erroAtendimento('ATENDIMENTO_ENCERRADO');
        if (e.responsibleId === preceptorId) return;
        throw erroAtendimento('ATENDIMENTO_COM_ACADEMICO');
      }
      if (e.academicId) throw erroAtendimento('ATENDIMENTO_COM_ACADEMICO');
      if (!aberto(e.status)) throw erroAtendimento('ATENDIMENTO_ENCERRADO');
      const carregado = (await carregarParaAcoes(tx, [id])).get(id)!;
      if (!visivelAoAcademico({ ...carregado.acoes, cboDaAgenda: carregado.cboDaAgenda }, { usuarioId: eu, cbo: ctx.cbo })) throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
      await this.conferirPreceptor(tx, ctx.session.unitId, preceptorId, await this.academicoDe(tx, ctx, eu));
      await tx.encounter.update({ where: { id }, data: { status: 'EM_ATENDIMENTO', academicId: eu, responsibleId: preceptorId } });
      await this.audit.record(ctx, tx, { action: 'atendimento.academico', entityType: 'Encounter', entityId: id, payload: { academicoId: eu, preceptorId } });
    }, OPCOES_TX);
    return this.atendimento.painel(ctx, id, { auditar: false });
  }

  /**
   * POST /atendimento/encounters/:id/preceptor: troca o preceptor (o responsável) enquanto há registro não validado; o
   * acadêmico que conduz ou a gestão (cadastros.profissionais), com motivo. Os registros que aguardam vão para a fila
   * do novo preceptor. Na mesma transação, o histórico do atendimento ganha o evento PRECEPTOR_TROCADO (quem trocou,
   * com o papel e a unidade da sessão, o motivo e os preceptores: o painel mostra a marca "Preceptor trocado"), e a
   * trilha atendimento.preceptor leva o eventoId, sem o motivo (texto livre). As recusas e a troca para o mesmo
   * preceptor não gravam evento.
   */
  async trocarPreceptor(ctx: RequestContext, id: string, b: { preceptorId: string; motivo: string }): Promise<PainelAtendimento> {
    const ator = await atorDaSessao(ctx);
    const hoje = this.vagas.hoje(ctx.tenant.timeZone, new Date());
    await ctx.db.$transaction(async (tx) => {
      const e = await travarAtendimento(tx, id, ctx.session.unitId);
      const carregado = (await carregarParaAcoes(tx, [id])).get(id)!;
      if (ctx.session.role === 'ACADEMICO' && e.academicId !== ctx.session.userId) throw erroAtendimento('ACADEMICO_FORA_DO_ATENDIMENTO');
      if (ctx.session.role !== 'ACADEMICO' && !ator.permissoes.includes('cadastros.profissionais')) throw forbidden('A troca de preceptor é do acadêmico que conduz o atendimento ou da gestão');
      if (e.status === 'CANCELADO') throw erroAtendimento('ATENDIMENTO_ENCERRADO');
      if (!acoesDoAtendimento(carregado.acoes, ator, hoje).trocarPreceptor) {
        throw new DomainError('TROCA_DE_PRECEPTOR', 'A troca de preceptor vale no atendimento conduzido por acadêmico, enquanto há registro dele não validado');
      }
      if (e.responsibleId === b.preceptorId) return;
      await this.conferirPreceptor(tx, ctx.session.unitId, b.preceptorId, await this.academicoDe(tx, ctx, e.academicId));
      await tx.encounter.update({ where: { id }, data: { responsibleId: b.preceptorId } });
      const troca = { academicoId: e.academicId, anteriorId: e.responsibleId, preceptorId: b.preceptorId };
      const evento = await tx.encounterEvent.create({
        data: { encounterId: id, kind: 'PRECEPTOR_TROCADO', userId: ctx.session.userId, role: ctx.session.role, unitId: ctx.session.unitId, reason: b.motivo, data: troca },
        select: { id: true },
      });
      await this.audit.record(ctx, tx, { action: 'atendimento.preceptor', entityType: 'Encounter', entityId: id, payload: { ...troca, eventoId: evento.id } });
    }, OPCOES_TX);
    return this.atendimento.painel(ctx, id, { auditar: false });
  }

  // ─── Enviar, devolver e validar ─────────────────────────────────────────────

  /**
   * POST /atendimento/notes/:id/enviar: o acadêmico autor envia o rascunho (ou o devolvido, mesmo com o atendimento
   * encerrado) ao preceptor responsável, conferido como a assinatura (a avaliação e o CID no SOAP, os procedimentos sem
   * crítica que bloqueia, pelo CBO do preceptor). Audita prontuario.enviar com o conteúdo (a prova do que foi enviado).
   */
  async enviar(ctx: RequestContext, id: string): Promise<RegistroResumo> {
    await ctx.db.$transaction(async (tx) => {
      const { atendimento, registro } = await travarRegistro(tx, id, ctx.session.unitId);
      if (!registro.academicId) throw forbidden('Só o registro do acadêmico vai ao preceptor: o profissional assina o dele');
      conferirRascunhoDoAutor(ctx, atendimento, registro);
      const situacao = situacaoDoRegistro({ status: registro.status, enviadoEm: registro.submittedAt, devolvidoEm: registro.returnedAt, validadoPor: registro.validatedBy });
      if (atendimento.status === 'CANCELADO' || (!aberto(atendimento.status) && situacao !== 'DEVOLVIDO')) throw erroAtendimento('ATENDIMENTO_ENCERRADO');
      if (!atendimento.responsibleId) throw erroAtendimento('PRECEPTOR_INELEGIVEL');
      const { type: tipoDaUnidade } = await tx.unit.findUniqueOrThrow({ where: { id: atendimento.unitId }, select: { type: true } });
      const assinante = await this.procedimentos.assinante(tx, ctx, atendimento, true);
      await this.procedimentos.conferirParaAssinar(tx, ctx, { atendimento, tipoDaUnidade, registro, assinante });
      await tx.clinicalNote.update({ where: { id }, data: { submittedAt: new Date() } });
      await this.audit.record(ctx, tx, { action: 'prontuario.enviar', entityType: 'ClinicalNote', entityId: id, payload: { ...conteudo(registro), preceptorId: atendimento.responsibleId } });
    }, OPCOES_TX);
    return this.atendimento.registroResumo(ctx, id);
  }

  /** O preceptor que confere o registro aguardando (podeValidarRegistro): 409 REGISTRO_NAO_ENVIADO ou 403. */
  private async conferirPreceptorDoRegistro(ctx: RequestContext, atendimento: { responsibleId: string | null; status: string }, registro: Parameters<typeof registroDaRegra>[0]) {
    const r = registroDaRegra(registro);
    if (situacaoDoRegistro(r) !== 'AGUARDANDO_PRECEPTOR') throw erroAtendimento('REGISTRO_NAO_ENVIADO');
    const ator = await atorDaSessao(ctx);
    if (!podeValidarRegistro(ator, { responsavelId: atendimento.responsibleId, situacao: atendimento.status as SituacaoAtendimento }, r)) {
      throw forbidden('Só o preceptor responsável pelo atendimento, habilitado nesta unidade, confere este registro');
    }
  }

  /** POST /atendimento/notes/:id/devolver: o preceptor devolve ao acadêmico com o que corrigir. Audita prontuario.devolver. */
  async devolver(ctx: RequestContext, id: string, comentario: string): Promise<RegistroResumo> {
    const texto = comentario.trim();
    await ctx.db.$transaction(async (tx) => {
      const { atendimento, registro } = await travarRegistro(tx, id, ctx.session.unitId);
      await this.conferirPreceptorDoRegistro(ctx, atendimento, registro);
      await tx.clinicalNote.update({ where: { id }, data: { returnedAt: new Date(), returnedBy: ctx.session.userId, returnComment: texto } });
      await this.audit.record(ctx, tx, { action: 'prontuario.devolver', entityType: 'ClinicalNote', entityId: id, payload: { ...conteudo(registro), comentario: texto } });
    }, OPCOES_TX);
    return this.atendimento.registroResumo(ctx, id);
  }

  /**
   * POST /atendimento/notes/:id/validar: o preceptor confere, pode editar (o texto, os códigos e os procedimentos) e
   * assina: num comando só, o conteúdo, o autor, o papel e o CBO do preceptor (o da lotação da sessão), ASSINADO,
   * signed_at e validated_by; academic_id fica com quem escreveu. Os efeitos são os da assinatura (efeitosDaAssinatura:
   * a produção em nome do preceptor, com note_id, e o RAC; depois do commit, a notificação compulsória). Dois
   * preceptores (ou o duplo clique) ao mesmo tempo: o segundo espera a trava e recebe 409 REGISTRO_NAO_ENVIADO.
   */
  async validar(ctx: RequestContext, id: string, b: ValidarRegistroEntrada): Promise<RegistroResumo & { notificacoes: unknown[] }> {
    const novos = b.procedimentos?.map((p) => ({ codigo: p.codigo, quantidade: p.quantidade, cid: normalizarCid(p.cid) }));
    if (b.procedimentos) {
      const erros = validarProcedimentos(b.procedimentos);
      if (erros.length) throw dadosInvalidos(erros);
    }
    const assinado = await ctx.db.$transaction(async (tx) => {
      const { atendimento, registro } = await travarRegistro(tx, id, ctx.session.unitId);
      await this.conferirPreceptorDoRegistro(ctx, atendimento, registro);
      const data = novos ? { ...((registro.data ?? {}) as Record<string, unknown>), procedimentos: novos } : ((registro.data ?? {}) as Record<string, unknown>);
      const final = {
        ...registro,
        subjective: b.subjective ?? registro.subjective,
        objective: b.objective ?? registro.objective,
        assessment: b.assessment ?? registro.assessment,
        plan: b.plan ?? registro.plan,
        codes: b.codes ? b.codes.map(encodeCode) : registro.codes,
        data,
      };
      const editou =
        final.subjective !== registro.subjective ||
        final.objective !== registro.objective ||
        final.assessment !== registro.assessment ||
        final.plan !== registro.plan ||
        JSON.stringify(final.codes) !== JSON.stringify(registro.codes) ||
        JSON.stringify(final.data) !== JSON.stringify(registro.data ?? {});
      const { type: tipoDaUnidade } = await tx.unit.findUniqueOrThrow({ where: { id: atendimento.unitId }, select: { type: true } });
      const assinante = await this.procedimentos.assinante(tx, ctx, atendimento, false);
      await this.procedimentos.conferirParaAssinar(tx, ctx, { atendimento, tipoDaUnidade, registro: final, assinante });
      const { hash } = await this.audit.record(ctx, tx, {
        action: 'prontuario.validar',
        entityType: 'ClinicalNote',
        entityId: id,
        payload: { ...conteudo(final), editou, author: ctx.session.userId, cbo: ctx.cbo },
      });
      const validado = await tx.clinicalNote.update({
        where: { id },
        data: {
          subjective: final.subjective,
          objective: final.objective,
          assessment: final.assessment,
          plan: final.plan,
          codes: final.codes,
          data: data as TenantPrisma.InputJsonObject,
          authorId: ctx.session.userId,
          role: ctx.session.role,
          cbo: ctx.cbo,
          status: 'ASSINADO',
          signedAt: new Date(),
          validatedBy: ctx.session.userId,
          auditHash: hash,
        },
      });
      await this.procedimentos.efeitosDaAssinatura(tx, ctx, { atendimento, tipoDaUnidade, registro: validado });
      return validado;
    }, OPCOES_TX);
    const notificacoes = await this.procedimentos.depoisDaAssinatura(ctx, assinado);
    return { ...(await this.atendimento.registroResumo(ctx, id)), notificacoes };
  }

  // ─── A fila do preceptor ────────────────────────────────────────────────────

  /**
   * GET /atendimento/preceptoria/fila: os registros dos acadêmicos nos atendimentos de que a sessão é a preceptora
   * responsável, na unidade da sessão: os que aguardam (o envio mais antigo primeiro) e os devolvidos (esperando a
   * correção). Sem a lotação de preceptor habilitada, as listas vêm vazias.
   */
  async fila(ctx: RequestContext): Promise<FilaPreceptoria> {
    const ator = await atorDaSessao(ctx);
    if (!ator.preceptor) return { preceptorHabilitado: false, aguardando: [], devolvidos: [] };
    const notas = await ctx.db.clinicalNote.findMany({
      where: { status: 'RASCUNHO', submittedAt: { not: null }, academicId: { not: null }, encounter: { unitId: ctx.session.unitId, responsibleId: ctx.session.userId, status: { not: 'CANCELADO' } } },
      select: SELECT_REGISTRO,
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      take: LIMITE_FILA * 2,
    });
    if (!notas.length) return { preceptorHabilitado: true, aguardando: [], devolvidos: [] };
    const encontros = await ctx.db.encounter.findMany({
      where: { id: { in: [...new Set(notas.map((n) => n.encounterId))] } },
      select: {
        id: true,
        code: true,
        kind: true,
        status: true,
        startedAt: true,
        realizedAt: true,
        unitId: true,
        patientId: true,
        responsibleId: true,
        appointmentId: true,
        patient: { select: { id: true, name: true, socialName: true, cns: true, birthDate: true, sex: true, deceasedAt: true, legacyCode: true } },
        notes: { select: { kind: true, status: true, authorId: true, academicId: true, submittedAt: true, returnedAt: true, validatedBy: true } },
      },
    });
    const porId = new Map(encontros.map((e) => [e.id, e]));
    const fuso = ctx.tenant.timeZone;
    const agora = new Date();
    const [numeros, agendamentos, usuarios] = await Promise.all([
      prontuarios(
        ctx.db,
        encontros.map((e) => e.patientId),
        ctx.session.unitId,
      ),
      agendamentosDoAtendimento(
        ctx.db,
        encontros.map((e) => e.appointmentId),
        fuso,
      ),
      carregarUsuarios(
        ctx.db,
        notas.map((n) => n.academicId),
      ),
    ]);
    const aguardando: ItemFilaPreceptoria[] = [];
    const devolvidos: ItemFilaPreceptoria[] = [];
    for (const n of notas) {
      const e = porId.get(n.encounterId);
      if (!e) continue;
      const situacao = situacaoDoRegistro({ status: n.status as 'RASCUNHO', enviadoEm: n.submittedAt, devolvidoEm: n.returnedAt, validadoPor: n.validatedBy });
      const lista = situacao === 'AGUARDANDO_PRECEPTOR' ? aguardando : situacao === 'DEVOLVIDO' ? devolvidos : null;
      if (!lista || lista.length >= LIMITE_FILA) continue;
      const [registro] = await this.atendimento.registrosResumo(ctx, e, [n]);
      lista.push({
        registro: registro!,
        atendimento: atendimentoRef(e, e.notes.map(registroDaRegra)),
        paciente: pacienteDoAtendimento(e.patient, numeros.get(e.patientId) ?? null, agora, false),
        academico: usuarioDe(usuarios, n.academicId)!,
        agendamento: e.appointmentId ? (agendamentos.get(e.appointmentId) ?? null) : null,
        desde: (situacao === 'DEVOLVIDO' ? n.returnedAt! : n.submittedAt!).toISOString(),
      });
    }
    devolvidos.sort((a, b) => a.desde.localeCompare(b.desde));
    return { preceptorHabilitado: true, aguardando, devolvidos };
  }

  // ─── As lotações (Administração > Preceptoria) ──────────────────────────────

  private async lotacaoDto(db: Db, ids: readonly string[]): Promise<LotacaoPreceptoria[]> {
    const rows = await db.userAssignment.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, userId: true, role: true, cbo: true, active: true, preceptor: true, defaultPreceptorId: true, user: { select: { name: true, socialName: true } } },
    });
    const usuarios = await carregarUsuarios(
      db,
      rows.map((r) => r.defaultPreceptorId),
    );
    const ordem = new Map(ids.map((id, i) => [id, i]));
    return rows
      .sort((a, b) => ordem.get(a.id)! - ordem.get(b.id)!)
      .map((r) => ({
        id: r.id,
        usuario: { id: r.userId, nome: nomeDe(r.user) },
        papel: r.role as Role,
        cbo: r.cbo,
        profissao: profissaoDoCbo(r.cbo),
        ativa: r.active,
        preceptor: r.preceptor,
        preceptorPadrao: usuarioDe(usuarios, r.defaultPreceptorId),
      }));
  }

  /** GET /atendimento/preceptoria/lotacoes: as lotações clínicas e de acadêmico da unidade da sessão. */
  async lotacoes(ctx: RequestContext): Promise<LotacaoPreceptoria[]> {
    const rows = await ctx.db.userAssignment.findMany({
      where: { unitId: ctx.session.unitId, role: { in: [...PAPEIS_CLINICOS, 'ACADEMICO'] } },
      select: { id: true, role: true, user: { select: { name: true, socialName: true } } },
    });
    const ordenadas = rows.sort((a, b) => Number(a.role === 'ACADEMICO') - Number(b.role === 'ACADEMICO') || nomeDe(a.user).localeCompare(nomeDe(b.user), 'pt-BR') || a.role.localeCompare(b.role));
    return this.lotacaoDto(
      ctx.db,
      ordenadas.map((r) => r.id),
    );
  }

  /**
   * PATCH /atendimento/preceptoria/lotacoes/:id: habilita (ou não) a lotação como preceptora (só de papel clínico, com
   * a profissão de nível superior) e o preceptor padrão do acadêmico (um elegível). Audita preceptoria.alterar.
   */
  async alterarLotacao(ctx: RequestContext, id: string, b: AlterarPreceptoriaEntrada): Promise<LotacaoPreceptoria> {
    await ctx.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM user_assignments WHERE id = ${id}::uuid FOR UPDATE`;
      const l = await tx.userAssignment.findUnique({ where: { id } });
      if (!l || l.unitId !== ctx.session.unitId) throw notFound('Lotação');
      const erros: ErroDeCampo[] = [];
      if (b.preceptor === true && !papelClinico(l.role as Role)) erros.push({ campo: 'preceptor', mensagem: 'Só a lotação de médico, enfermagem ou multiprofissional é preceptora' });
      else if (b.preceptor === true && !profissaoDoCbo(l.cbo)) erros.push({ campo: 'preceptor', mensagem: 'O CBO da lotação não é de uma profissão de nível superior: não pode ser preceptora' });
      if (b.preceptorPadraoId !== undefined && l.role !== 'ACADEMICO') erros.push({ campo: 'preceptorPadraoId', mensagem: 'O preceptor padrão é da lotação do acadêmico' });
      if (erros.length) throw dadosInvalidos(erros);
      if (b.preceptorPadraoId) await this.conferirPreceptor(tx, l.unitId, b.preceptorPadraoId, { usuarioId: l.userId, cbo: l.cbo });
      const data = { ...(b.preceptor !== undefined ? { preceptor: b.preceptor } : {}), ...(b.preceptorPadraoId !== undefined ? { defaultPreceptorId: b.preceptorPadraoId } : {}) };
      await tx.userAssignment.update({ where: { id }, data });
      await this.audit.record(ctx, tx, { action: 'preceptoria.alterar', entityType: 'UserAssignment', entityId: id, payload: { usuarioId: l.userId, ...data } });
    }, OPCOES_TX);
    const [dto] = await this.lotacaoDto(ctx.db, [id]);
    return dto!;
  }
}
