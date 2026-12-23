import { HttpStatus, Injectable } from '@nestjs/common';
import type { TenantPrisma } from '@omnisaude/database';
import {
  diasEntre,
  ESPECIALIDADE_POR_CODIGO,
  instanteLocal,
  interpretarBusca,
  localDateString,
  normalizarCid,
  PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS,
  podeImprimir,
  PRIORIDADES,
  protocoloEncaminhamento,
  ROLE_PERMISSIONS,
  roleHasPermission,
  SITUACOES_ATIVAS,
  SITUACOES_EXIBIDAS_ENCAMINHAMENTO,
  situacaoDepoisDoAcompanhamento,
  somarDias,
  validarAcompanhamento,
  validarEncaminhamento,
  validarMotivo,
  verificarProtocolo,
  type DetalheAgendamento,
  type DetalheEncaminhamento,
  type ErroDeCampo,
  type EventoEncaminhamento,
  type ExameDisponivel,
  type ListaEncaminhamentos,
  type PrioridadeRegulacao,
  type ResultadoEncaminhamento,
  type SituacaoAgendamento,
  type SituacaoEncaminhamento,
  type SituacaoExibidaEncaminhamento,
} from '@omnisaude/shared';
import { createHash } from 'node:crypto';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { DomainError, notFound } from '../../core/errors';
import { AgendamentosService, type AgendamentoGravado, type PedidoDeMarcacao } from '../agenda/agendamentos.service';
import { detalhesDeAgendamento } from '../agenda/apresentacao-agendamentos';
import { VagasService } from '../agenda/vagas.service';
import { OPCOES_TX } from '../atendimento/atendimento.service';
import { aberto, dadosInvalidos, erroAtendimento, operacaoSimultanea } from '../atendimento/travas';
import { renderDocument } from '../signatures/pdf';
import { atendeODestino, detalheDeEncaminhamento, exibidasDosEncaminhamentos, itensDeEncaminhamento, SELECT_ENCAMINHAMENTO, SITUACOES_FINAIS, visivelNaUnidade, type EncaminhamentoLido } from './apresentacao';
import type { AcompanhamentoEntrada, AgendarEncaminhamentoEntrada, FiltroEncaminhamentosEntrada, NovoEncaminhamentoEntrada } from './encaminhamentos.schemas';
import { modeloDaGuia, SELECT_GUIA } from './guia';

type Db = TenantPrisma.TransactionClient;
type DestinoLido = TenantPrisma.ReferralDestinationGetPayload<true>;

const DIA_MS = 86_400_000;
const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** No "próximo livre", as tentativas na mesma transação antes de deixar aguardando vaga (docs/ATENDIMENTO.md, decisão k). */
const TENTATIVAS_DO_PROXIMO = 3;
/** Sem período nem pessoa, protocolo ou atendimento: os últimos 30 dias (o mesmo período que a tela preenche). */
const DIAS_DO_PERIODO_PADRAO = 30;
export const AVISO_SEM_VAGA = 'Sem horário livre: o encaminhamento ficou aguardando vaga';

const prioridadeValida = (p: string): PrioridadeRegulacao | null => ((Object.keys(PRIORIDADES) as string[]).includes(p) ? (p as PrioridadeRegulacao) : null);

/**
 * Os encaminhamentos (docs/ATENDIMENTO.md, seções 3.8, 5.4 e decisão k): encaminhar no atendimento aberto (o interno
 * marca na agenda do destino na mesma transação; o externo sai emitido, com a guia), agendar o interno aguardando vaga,
 * que faltou ou foi desmarcado, acompanhar o externo, cancelar (o interno agendado desmarca junto), a guia de referência,
 * o detalhe (que audita a leitura) e a lista paginada. A marcação é a da agenda (marcarNaTransacao, com a trava da
 * pessoa e do dia, o canal ENCAMINHADO e a unidade de quem encaminha como solicitante); cada ação grava o evento em
 * referral_events e a trilha (encaminhamento.*), a trilha por último na transação.
 */
@Injectable()
export class EncaminhamentosService {
  constructor(
    private readonly audit: AuditService,
    private readonly agendamentos: AgendamentosService,
    private readonly vagas: VagasService,
  ) {}

  private agora(): Date {
    return this.agendamentos.agora();
  }

  // ─── Lista e detalhe ────────────────────────────────────────────────────────

  /**
   * GET /encaminhamentos: os enviados pela unidade da sessão (ou os recebidos: os internos marcados nas agendas dela),
   * pelos filtros, do mais novo ao mais antigo (a ordem é estável: o instante e o id). A situação exibida do interno
   * segue o agendamento no fim da cadeia: a contagem de cada situação, o filtro e a página saem dela.
   */
  async lista(ctx: RequestContext, f: FiltroEncaminhamentosEntrada): Promise<ListaEncaminhamentos> {
    const fuso = ctx.tenant.timeZone;
    const agora = this.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const unidadeId = ctx.session.unitId;
    const texto = f.texto?.trim().replace(/\s+/g, ' ') || null;
    const e: TenantPrisma.ReferralWhereInput[] = [f.lado === 'RECEBIDOS' ? { route: 'INTERNO', appointment: { unitId: unidadeId } } : { unitId: unidadeId }];
    if (f.pacienteId) e.push({ patientId: f.pacienteId });
    if (f.atendimentoId) e.push({ encounterId: f.atendimentoId });
    if (f.destinoId) e.push({ destinationId: f.destinoId });
    if (f.via) e.push({ route: f.via });
    if (f.prioridade) e.push({ priority: f.prioridade });
    if (texto) e.push(ondeTexto(texto));
    const periodo = periodoDaLista(f, hoje, !!(f.pacienteId || f.atendimentoId || texto));
    if (periodo) e.push({ createdAt: { gte: instanteLocal(periodo.de, '00:00', fuso), lt: instanteLocal(somarDias(periodo.ate, 1), '00:00', fuso) } });

    const candidatos = await ctx.db.referral.findMany({ where: { AND: e }, select: { id: true, route: true, status: true, appointmentId: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    const { exibida } = await exibidasDosEncaminhamentos(ctx.db, candidatos);
    const situacaoDe = (id: string) => exibida.get(id)!;
    const porSituacao = Object.fromEntries(Object.keys(SITUACOES_EXIBIDAS_ENCAMINHAMENTO).map((k) => [k, 0])) as Record<SituacaoExibidaEncaminhamento, number>;
    for (const c of candidatos) porSituacao[situacaoDe(c.id)] += 1;
    const filtrados = f.situacao?.length ? candidatos.filter((c) => f.situacao!.includes(situacaoDe(c.id))) : candidatos;
    const ids = filtrados.slice((f.pagina - 1) * f.porPagina, f.pagina * f.porPagina).map((c) => c.id);
    const rows = ids.length ? await ctx.db.referral.findMany({ where: { id: { in: ids } }, select: SELECT_ENCAMINHAMENTO }) : [];
    const porId = new Map(rows.map((r) => [r.id, r]));
    const itens = await itensDeEncaminhamento(
      ctx,
      ids.map((id) => porId.get(id)).filter((r): r is EncaminhamentoLido => !!r),
      agora,
    );
    return { itens, total: filtrados.length, pagina: f.pagina, porPagina: f.porPagina, porSituacao };
  }

  /** O encaminhamento visível na unidade da sessão (o que ela enviou ou, no interno, o que foi marcado nas agendas dela). */
  private async carregar(ctx: RequestContext, id: string): Promise<EncaminhamentoLido> {
    const r = await ctx.db.referral.findUnique({ where: { id }, select: SELECT_ENCAMINHAMENTO });
    if (!r || !visivelNaUnidade(r, ctx.session.unitId)) throw notFound('Encaminhamento');
    return r;
  }

  /** GET /encaminhamentos/:id: o motivo, o CID e os critérios são dado clínico: a leitura fica na trilha (encaminhamento.visualizar). */
  async detalhe(ctx: RequestContext, id: string): Promise<DetalheEncaminhamento> {
    const r = await this.carregar(ctx, id);
    const d = await detalheDeEncaminhamento(ctx, r, this.agora());
    await this.audit.recordStandalone(ctx, { action: 'encaminhamento.visualizar', entityType: 'Referral', entityId: id, payload: { pacienteId: r.patientId } });
    return d;
  }

  // ─── Encaminhar ─────────────────────────────────────────────────────────────

  /**
   * POST /encaminhamentos: confere o pedido (validarEncaminhamento, o externo sem horário, os critérios do protocolo do
   * destino), trava a pessoa (travarPessoa, FOR SHARE: a falecida e a unificada recusam com os códigos da agenda), o
   * atendimento (FOR SHARE, aberto na unidade da sessão) e o destino (FOR SHARE, ativo), nessa ordem; grava o
   * encaminhamento com o protocolo do ano local da emissão e as pendências do protocolo (verificarProtocolo) e, no
   * interno com horário escolhido ou o próximo livre, marca na mesma transação. Depois do commit, a confirmação pelo
   * WhatsApp e o aviso às telas da agenda, como na marcação pela recepção.
   */
  async criar(ctx: RequestContext, b: NovoEncaminhamentoEntrada): Promise<ResultadoEncaminhamento> {
    const agora = this.agora();
    const fuso = ctx.tenant.timeZone;
    const lido = UUID.test(b.destinoId) ? await ctx.db.referralDestination.findUnique({ where: { id: b.destinoId } }) : null;
    const prioridade = prioridadeValida(b.prioridade);
    const erros = validarEncaminhamento({ destinoId: b.destinoId, motivo: b.motivo, prioridade: prioridade ?? ('' as PrioridadeRegulacao), cid: b.cid }, lido ? { ativo: lido.active } : null);
    const inativo = !!lido && !lido.active;
    const deCampo: ErroDeCampo[] = erros.filter((x) => !(inativo && x.campo === 'destinoId'));
    if (lido?.route === 'EXTERNO' && (b.vaga || b.proximaVaga)) deCampo.push({ campo: 'vaga', mensagem: 'O externo não marca em agenda: sai com a guia de referência' });
    if (lido && b.criterios.length) {
      const doProtocolo = lido.protocol ? (ESPECIALIDADE_POR_CODIGO[lido.protocol]?.criterios ?? []) : [];
      if (b.criterios.some((c) => !doProtocolo.some((x) => x.codigo === c))) deCampo.push({ campo: 'criterios', mensagem: 'Critério desconhecido para este protocolo' });
    }
    if (deCampo.length) throw dadosInvalidos(deCampo);
    if (inativo) throw erroAtendimento('DESTINO_INATIVO');
    const destinoId = lido!.id;
    const cid = normalizarCid(b.cid);
    const motivo = b.motivo.trim();

    const r = await this.agendamentos.emTransacao(ctx.db, async (tx) => {
      const pacienteId = await this.travarAtendimentoAberto(tx, ctx, b.atendimentoId);
      await tx.$queryRaw`SELECT id FROM referral_destinations WHERE id = ${destinoId}::uuid FOR SHARE`;
      const destino = await tx.referralDestination.findUniqueOrThrow({ where: { id: destinoId } });
      if (!destino.active) throw erroAtendimento('DESTINO_INATIVO');
      // O catálogo mudou a via ou o protocolo entre a conferência e a trava: o pedido foi conferido com o destino antigo.
      if (destino.route !== lido!.route || destino.protocol !== lido!.protocol) throw operacaoSimultanea();

      const [{ codigo }] = await tx.$queryRaw<{ codigo: number }[]>`SELECT nextval('referrals_code_seq')::int AS codigo`;
      const protocolo = protocoloEncaminhamento(Number(localDateString(agora, fuso).slice(0, 4)), codigo);
      const pendencias = destino.protocol
        ? verificarProtocolo({ tipo: 'CONSULTA', codigo: destino.protocol, criterios: [...b.criterios], prioridade: prioridade!, justificativa: motivo }, await this.examesDoPaciente(tx, pacienteId, agora), agora)
            .pendencias
        : [];
      const situacao: SituacaoEncaminhamento = destino.route === 'EXTERNO' ? 'EMITIDO' : 'AGUARDANDO_VAGA';
      const criado = await tx.referral.create({
        data: {
          code: codigo,
          protocol: protocolo,
          patientId: pacienteId,
          encounterId: b.atendimentoId,
          unitId: ctx.session.unitId,
          destinationId: destino.id,
          destinationName: destino.name,
          route: destino.route,
          cbo: destino.cbo,
          requesterId: ctx.session.userId,
          requesterCbo: /^\d{6}$/.test(ctx.cbo ?? '') ? ctx.cbo : null,
          priority: prioridade!,
          reason: motivo,
          cid,
          criteria: [...b.criterios],
          protocolIssues: pendencias,
          status: situacao,
          createdBy: ctx.session.userId,
          createdAt: agora,
          updatedAt: agora,
        },
        select: { id: true },
      });
      await this.evento(tx, ctx, {
        encaminhamentoId: criado.id,
        tipo: 'CRIADO',
        de: null,
        para: situacao,
        observacao: b.observacao,
        dados: { atendimentoId: b.atendimentoId, destinoId: destino.id, via: destino.route, prioridade },
      });

      let marcado: AgendamentoGravado | null = null;
      let aviso: string | null = null;
      if (destino.route === 'INTERNO' && (b.vaga || b.proximaVaga)) {
        const m = await this.marcarNoDestino(tx, ctx, {
          destino,
          pacienteId,
          solicitanteId: ctx.session.unitId,
          vaga: b.vaga,
          observacao: b.observacao,
          agora,
          exigir: false,
          encaminhamento: { id: criado.id, protocolo },
        });
        marcado = m.gravado;
        aviso = m.aviso;
        if (marcado) {
          await tx.referral.update({ where: { id: criado.id }, data: { appointmentId: marcado.id, status: 'AGENDADO', updatedAt: agora } });
          await this.evento(tx, ctx, {
            encaminhamentoId: criado.id,
            tipo: 'AGENDADO',
            de: situacao,
            para: 'AGENDADO',
            dados: { agendamentoId: marcado.id, agendaId: marcado.agendaId, inicio: marcado.inicio.toISOString() },
          });
          await this.auditarMarcacao(ctx, tx, marcado, destino.slotType!, criado.id);
        }
      }
      await this.audit.record(ctx, tx, {
        action: 'encaminhamento.criar',
        entityType: 'Referral',
        entityId: criado.id,
        payload: { protocolo, atendimentoId: b.atendimentoId, pacienteId, destinoId: destino.id, via: destino.route, situacao: marcado ? 'AGENDADO' : situacao, agendamentoId: marcado?.id ?? null },
      });
      return { id: criado.id, marcado, aviso };
    });
    if (r.marcado) await this.agendamentos.depois(ctx, { confirmar: [r.marcado.id], avisar: [r.marcado] });
    return this.resultado(ctx, r.id, r.marcado?.id ?? null, r.aviso, agora);
  }

  /**
   * Trava a pessoa do atendimento (FOR SHARE, com a regra da marcação: a falecida e a unificada recusam) e o atendimento
   * (FOR SHARE), nessa ordem, e relê: o atendimento de outra unidade é 404; o que mudou de pessoa no meio (a unificação),
   * 409; o que não está aberto, 422 ENCAMINHAMENTO_SEM_ATENDIMENTO_ABERTO. Devolve a pessoa.
   */
  private async travarAtendimentoAberto(tx: Db, ctx: RequestContext, atendimentoId: string): Promise<string> {
    const lido = await tx.encounter.findUnique({ where: { id: atendimentoId }, select: { patientId: true, unitId: true } });
    if (!lido || lido.unitId !== ctx.session.unitId) throw notFound('Atendimento');
    await this.vagas.travarPessoa(tx, lido.patientId);
    await tx.$queryRaw`SELECT id FROM encounters WHERE id = ${atendimentoId}::uuid FOR SHARE`;
    const e = await tx.encounter.findUnique({ where: { id: atendimentoId }, select: { patientId: true, unitId: true, status: true } });
    if (!e || e.unitId !== ctx.session.unitId) throw notFound('Atendimento');
    if (e.patientId !== lido.patientId) throw operacaoSimultanea();
    if (!aberto(e.status)) throw erroAtendimento('ENCAMINHAMENTO_SEM_ATENDIMENTO_ABERTO');
    return e.patientId;
  }

  /** Exames pedidos ou com resultado nos últimos 12 meses (a verificação do protocolo, como na regulação). */
  private async examesDoPaciente(tx: Db, pacienteId: string, agora: Date): Promise<ExameDisponivel[]> {
    const rows = await tx.examRequest.findMany({
      where: { patientId: pacienteId, status: { not: 'CANCELADO' }, requestedAt: { gte: new Date(agora.getTime() - 366 * DIA_MS) } },
      select: { sigtapCode: true, analyte: true, requestedAt: true, resultAt: true },
    });
    return rows.map((x) => ({ sigtapCode: x.sigtapCode, analito: x.analyte, at: x.resultAt ?? x.requestedAt }));
  }

  /**
   * Marca o interno na agenda do destino, na transação de quem chama (pessoa já travada): as agendas ativas com o CBO do
   * destino, na unidade dele ou, sem ela, na solicitante, com cota do tipo de vaga do destino; o canal ENCAMINHADO e a
   * solicitante, a unidade de quem encaminhou. O horário escolhido que a agenda recusa desfaz tudo (a recusa sobe); no
   * próximo livre, a recusa da agenda (conferida depois da trava do dia, antes de gravar) passa ao seguinte, até
   * TENTATIVAS_DO_PROXIMO; o erro do banco (a vaga única) sobe e desfaz tudo (409 VAGA_OCUPADA em emTransacao). Sem
   * horário: aguardando vaga, com o aviso, ou 422 SEM_VAGA_NO_DESTINO quando `exigir` (o agendar). O evento MARCADO leva o
   * protocolo e o id do encaminhamento.
   */
  private async marcarNoDestino(
    tx: Db,
    ctx: RequestContext,
    a: {
      destino: DestinoLido;
      pacienteId: string;
      solicitanteId: string;
      vaga: { agendaId: string; inicio: string } | null;
      observacao: string | null;
      agora: Date;
      exigir: boolean;
      encaminhamento: { id: string; protocolo: string };
    },
  ): Promise<{ gravado: AgendamentoGravado | null; aviso: string | null }> {
    const fuso = ctx.tenant.timeZone;
    const d = a.destino;
    if (!d.cbo || !d.slotType) throw erroAtendimento('DESTINO_SEM_AGENDA');
    const tipo = d.slotType;
    const unidadeDasAgendas = d.unitId ?? a.solicitanteId;
    // A agenda de outra unidade é marcada sem o filtro da unidade da sessão (a agenda confere o resto).
    const opcoes = { unidadeId: unidadeDasAgendas === ctx.session.unitId ? ctx.session.unitId : null, agora: a.agora, pessoaTravada: true };
    const pedido = (agendaId: string, inicio: Date | string): PedidoDeMarcacao => ({
      agendaId,
      pacienteId: a.pacienteId,
      inicio,
      tipo,
      solicitanteId: a.solicitanteId,
      canal: 'ENCAMINHADO',
      observacao: a.observacao,
    });
    let gravado: AgendamentoGravado | null = null;
    if (a.vaga) {
      const agenda = await tx.schedule.findUnique({ where: { id: a.vaga.agendaId }, select: { unitId: true, cbo: true } });
      if (!agenda || agenda.unitId !== unidadeDasAgendas || agenda.cbo !== d.cbo) throw dadosInvalidos([{ campo: 'vaga', mensagem: 'O horário escolhido não é de uma agenda deste destino' }]);
      gravado = await this.agendamentos.marcarNaTransacao(tx, ctx, pedido(a.vaga.agendaId, a.vaga.inicio), opcoes);
    } else {
      const hoje = this.vagas.hoje(fuso, a.agora);
      const agendas = (await this.vagas.carregarAgendas(tx, { unitId: unidadeDasAgendas, active: true, cbo: d.cbo }, fuso)).filter((x) => atendeODestino(x, d, hoje));
      if (!agendas.length) throw erroAtendimento('DESTINO_SEM_AGENDA');
      const livres = await this.vagas.vagasLivres(tx, { agendas, tipo, solicitanteId: a.solicitanteId, pacienteId: a.pacienteId, limite: TENTATIVAS_DO_PROXIMO, fuso, agora: a.agora });
      for (const v of livres) {
        try {
          gravado = await this.agendamentos.marcarNaTransacao(tx, ctx, pedido(v.agendaId, v.inicioData), opcoes);
          break;
        } catch (err) {
          // A recusa da agenda (a vaga que outro pedido levou, a cota, o dia fechado) passa ao horário seguinte.
          if (!(err instanceof DomainError) || err.status >= HttpStatus.INTERNAL_SERVER_ERROR) throw err;
        }
      }
      if (!gravado) {
        if (a.exigir) throw erroAtendimento('SEM_VAGA_NO_DESTINO');
        return { gravado: null, aviso: AVISO_SEM_VAGA };
      }
    }
    await tx.$executeRaw`
      UPDATE appointment_events SET data = data || ${JSON.stringify({ encaminhamentoId: a.encaminhamento.id, protocolo: a.encaminhamento.protocolo })}::jsonb
       WHERE appointment_id = ${gravado.id}::uuid AND kind = 'MARCADO'`;
    return { gravado, aviso: null };
  }

  /** A trilha da marcação feita pelo encaminhamento: os dados que a marcação da recepção grava, com o canal ENCAMINHADO. */
  private auditarMarcacao(ctx: RequestContext, tx: Db, g: AgendamentoGravado, tipo: string, encaminhamentoId: string) {
    return this.audit.record(ctx, tx, {
      action: 'agenda.marcar',
      entityType: 'Appointment',
      entityId: g.id,
      payload: { agendaId: g.agendaId, data: g.data, inicio: g.inicio.toISOString(), posicao: g.posicao, ficha: g.ficha, tipo, canal: 'ENCAMINHADO', listaEsperaId: null, encaminhamentoId },
    });
  }

  /** O evento do histórico (referral_events) com quem fez: o usuário, o papel e a unidade da sessão. */
  private evento(
    tx: Db,
    ctx: RequestContext,
    e: { encaminhamentoId: string; tipo: EventoEncaminhamento; de: SituacaoEncaminhamento | null; para: SituacaoEncaminhamento | null; observacao?: string | null; dados?: Record<string, unknown> },
  ) {
    return tx.referralEvent.create({
      data: {
        referralId: e.encaminhamentoId,
        kind: e.tipo,
        userId: ctx.session.userId,
        role: ctx.session.role,
        unitId: ctx.session.unitId,
        fromStatus: e.de,
        toStatus: e.para,
        notes: e.observacao?.trim() || null,
        data: (e.dados ?? {}) as TenantPrisma.InputJsonObject,
      },
      select: { id: true },
    });
  }

  /** A resposta de encaminhar e de agendar: o detalhe, o agendamento novo (DetalheAgendamento) e o aviso. */
  private async resultado(ctx: RequestContext, id: string, agendamentoId: string | null, aviso: string | null, agora: Date): Promise<ResultadoEncaminhamento> {
    const r = await ctx.db.referral.findUniqueOrThrow({ where: { id }, select: SELECT_ENCAMINHAMENTO });
    const encaminhamento = await detalheDeEncaminhamento(ctx, r, agora);
    let agendamento: DetalheAgendamento | null = null;
    if (agendamentoId) {
      const fuso = ctx.tenant.timeZone;
      const ags = await ctx.db.appointment.findMany({ where: { id: agendamentoId }, select: { id: true, unitId: true, scheduleId: true, date: true, startsAt: true, ticket: true, extra: true } });
      const podeMarcar = ags[0]?.unitId === ctx.session.unitId && roleHasPermission(ctx.session.role, 'agenda.marcar');
      [agendamento = null] = await detalhesDeAgendamento(ctx.db, [agendamentoId], { fuso, agora, podeMarcar, fimDoTurno: await this.agendamentos.fimDosTurnos(ctx.db, ags, fuso) });
    }
    return { encaminhamento, agendamento, aviso };
  }

  // ─── Agendar o interno ──────────────────────────────────────────────────────

  /**
   * POST /encaminhamentos/:id/agendar: o interno aguardando vaga, que não compareceu ou cujo agendamento foi cancelado
   * marca (de novo) no horário escolhido ou no próximo livre (sem nenhum, 422 SEM_VAGA_NO_DESTINO), pelo mesmo caminho do
   * encaminhar: a trava da pessoa (a falecida não se agenda), a do encaminhamento (FOR UPDATE: dois pedidos marcam uma
   * vez), a situação relida e a marcação na mesma transação. Vale para quem encaminhou e para a unidade das agendas.
   */
  async agendar(ctx: RequestContext, id: string, b: AgendarEncaminhamentoEntrada): Promise<ResultadoEncaminhamento> {
    const agora = this.agora();
    const lido = await ctx.db.referral.findUnique({ where: { id }, select: { patientId: true, unitId: true, route: true, appointment: { select: { unitId: true } } } });
    if (!lido || !visivelNaUnidade(lido, ctx.session.unitId)) throw notFound('Encaminhamento');
    if (lido.route !== 'INTERNO') throw erroAtendimento('ENCAMINHAMENTO_SITUACAO', 'O encaminhamento externo não marca em agenda: a marcação é da regulação do município');
    const g = await this.agendamentos.emTransacao(ctx.db, async (tx) => {
      await this.vagas.travarPessoa(tx, lido.patientId);
      await tx.$queryRaw`SELECT id FROM referrals WHERE id = ${id}::uuid FOR UPDATE`;
      const e = await tx.referral.findUnique({ where: { id }, select: { id: true, patientId: true, unitId: true, route: true, status: true, appointmentId: true, protocol: true, destinationId: true } });
      if (!e) throw notFound('Encaminhamento');
      if (e.patientId !== lido.patientId) throw operacaoSimultanea();
      const { exibida, fim } = await exibidasDosEncaminhamentos(tx, [e]);
      const x = exibida.get(e.id);
      // O anterior é o do fim da cadeia das remarcações (o que faltou ou foi cancelado), não o primeiro marcado.
      const anterior = fim.get(e.id) ?? e.appointmentId;
      if (!(e.status === 'AGUARDANDO_VAGA' || x === 'NAO_COMPARECEU' || x === 'AGENDAMENTO_CANCELADO')) throw erroAtendimento('ENCAMINHAMENTO_SITUACAO');
      const destino = await tx.referralDestination.findUniqueOrThrow({ where: { id: e.destinationId } });
      if (destino.route !== 'INTERNO') throw erroAtendimento('DESTINO_SEM_AGENDA', 'O destino passou a externo no catálogo: cancele e encaminhe de novo');
      const m = await this.marcarNoDestino(tx, ctx, {
        destino,
        pacienteId: e.patientId,
        solicitanteId: e.unitId,
        vaga: b.vaga,
        observacao: null,
        agora,
        exigir: true,
        encaminhamento: { id: e.id, protocolo: e.protocol },
      });
      const marcado = m.gravado!;
      await tx.referral.update({ where: { id }, data: { appointmentId: marcado.id, status: 'AGENDADO', updatedAt: agora } });
      await this.evento(tx, ctx, {
        encaminhamentoId: id,
        tipo: 'AGENDADO',
        de: e.status as SituacaoEncaminhamento,
        para: 'AGENDADO',
        dados: { agendamentoId: marcado.id, agendaId: marcado.agendaId, inicio: marcado.inicio.toISOString(), agendamentoAnterior: anterior },
      });
      await this.auditarMarcacao(ctx, tx, marcado, destino.slotType!, id);
      await this.audit.record(ctx, tx, {
        action: 'encaminhamento.agendar',
        entityType: 'Referral',
        entityId: id,
        payload: { protocolo: e.protocol, agendamentoId: marcado.id, agendamentoAnterior: anterior, de: e.status, exibida: x ?? null },
      });
      return marcado;
    });
    await this.agendamentos.depois(ctx, { confirmar: [g.id], avisar: [g] });
    return this.resultado(ctx, id, g.id, null, agora);
  }

  // ─── Acompanhar o externo ───────────────────────────────────────────────────

  /**
   * POST /encaminhamentos/:id/acompanhamento: o que a equipe soube da regulação do município (validarAcompanhamento e
   * situacaoDepoisDoAcompanhamento, com a situação relida depois da trava): marcado fora (a data, o local e o código),
   * desmarcado (volta a emitido), realizado e contrarreferência recebida (realiza junto, se faltava); a observação não
   * muda a situação. Só o externo, na unidade que encaminhou. A realização e a data marcada não podem ser de antes do dia
   * da emissão: o mais antigo entre o registro do encaminhamento e o início do atendimento de origem (o com data
   * passada ou o aberto de um dia anterior).
   */
  async acompanhar(ctx: RequestContext, id: string, b: AcompanhamentoEntrada): Promise<DetalheEncaminhamento> {
    const agora = this.agora();
    await ctx.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM referrals WHERE id = ${id}::uuid FOR UPDATE`;
      const e = await tx.referral.findUnique({ where: { id }, include: { encounter: { select: { startedAt: true } } } });
      if (!e || e.unitId !== ctx.session.unitId) throw notFound('Encaminhamento');
      if (e.route !== 'EXTERNO') throw erroAtendimento('ENCAMINHAMENTO_SITUACAO', 'O acompanhamento é do encaminhamento externo: o interno segue o agendamento');
      const situacao = e.status as SituacaoEncaminhamento;
      const erros = validarAcompanhamento(b, situacao, agora, { criadoEm: e.createdAt, inicioDoAtendimento: e.encounter?.startedAt ?? null, fuso: ctx.tenant.timeZone });
      if (erros.length) throw dadosInvalidos(erros);
      const para = situacaoDepoisDoAcompanhamento(situacao, b.acao)!;
      const em = b.em ? new Date(b.em) : null;
      const data: TenantPrisma.ReferralUpdateInput = { status: para, updatedAt: agora };
      let dados: Record<string, unknown> = {};
      switch (b.acao) {
        case 'MARCADO_FORA':
          Object.assign(data, { externalScheduledAt: em, externalPlace: b.local, externalCode: b.codigoExterno });
          dados = { em: em!.toISOString(), local: b.local, codigoExterno: b.codigoExterno };
          break;
        case 'DESMARCADO_FORA':
          Object.assign(data, { externalScheduledAt: null, externalPlace: null, externalCode: null });
          dados = { em: e.externalScheduledAt?.toISOString() ?? null, codigoExterno: e.externalCode };
          break;
        case 'REALIZADO':
          data.performedAt = em ?? agora;
          dados = { em: (em ?? agora).toISOString() };
          break;
        case 'CONTRARREFERENCIA':
          Object.assign(data, { counterReferralAt: agora, counterReferral: b.texto, performedAt: e.performedAt ?? em ?? agora });
          dados = { realizadoEm: (e.performedAt ?? em ?? agora).toISOString() };
          break;
        case 'OBSERVACAO':
          break;
      }
      await tx.referral.update({ where: { id }, data });
      const mudou = para !== situacao;
      await this.evento(tx, ctx, { encaminhamentoId: id, tipo: b.acao, de: mudou ? situacao : null, para: mudou ? para : null, observacao: b.texto, dados });
      await this.audit.record(ctx, tx, { action: 'encaminhamento.acompanhar', entityType: 'Referral', entityId: id, payload: { protocolo: e.protocol, acao: b.acao, de: situacao, para } });
    }, OPCOES_TX);
    return detalheDeEncaminhamento(ctx, await this.carregar(ctx, id), agora);
  }

  // ─── Cancelar ───────────────────────────────────────────────────────────────

  /**
   * POST /encaminhamentos/:id/cancelar: o que não foi realizado, na unidade que encaminhou (validarMotivo). O interno
   * agendado desmarca primeiro o agendamento no fim da cadeia (AgendamentosService.cancelar, canal ENCAMINHADO, na
   * transação dele: a vaga volta e a lista de espera é oferecida) e depois cancela o encaminhamento; o agendamento que
   * já não se cancela (o dia passou, a pessoa chegou) fica como está, e o histórico diz. Se a segunda transação falhar,
   * a situação exibida já mostra o agendamento cancelado e cancelar de novo completa.
   */
  async cancelar(ctx: RequestContext, id: string, motivoPedido: string): Promise<DetalheEncaminhamento> {
    const erros = validarMotivo(motivoPedido);
    if (erros.length) throw dadosInvalidos(erros);
    const motivo = motivoPedido.trim();
    const agora = this.agora();
    const hoje = this.vagas.hoje(ctx.tenant.timeZone, agora);
    const lido = await ctx.db.referral.findUnique({ where: { id }, select: { id: true, unitId: true, route: true, status: true, appointmentId: true } });
    if (!lido || lido.unitId !== ctx.session.unitId) throw notFound('Encaminhamento');
    if (await this.terminado(ctx.db, lido)) throw erroAtendimento('ENCAMINHAMENTO_SITUACAO');

    let agendamentoCancelado: string | null = null;
    let agendamentoMantido: string | null = null;
    if (lido.route === 'INTERNO' && lido.status === 'AGENDADO' && lido.appointmentId) {
      const { fim } = await exibidasDosEncaminhamentos(ctx.db, [lido]);
      const fimId = fim.get(lido.id) ?? lido.appointmentId;
      const ag = await ctx.db.appointment.findUnique({ where: { id: fimId }, select: { status: true, date: true } });
      if (ag && SITUACOES_ATIVAS.includes(ag.status as SituacaoAgendamento) && dataTexto(ag.date) >= hoje) {
        try {
          await this.agendamentos.cancelar(ctx, fimId, { motivo, canal: 'ENCAMINHADO' });
          agendamentoCancelado = fimId;
        } catch (err) {
          // Outro pedido mudou o agendamento no meio (cancelou, lançou a falta, registrou a chegada): ele fica como está.
          if (!(err instanceof DomainError && err.code === 'SITUACAO_NAO_PERMITE')) throw err;
          agendamentoMantido = fimId;
        }
      } else if (ag && ag.status !== 'CANCELADO') agendamentoMantido = fimId;
    }

    await ctx.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM referrals WHERE id = ${id}::uuid FOR UPDATE`;
      const e = await tx.referral.findUnique({ where: { id }, select: { id: true, unitId: true, route: true, status: true, appointmentId: true, protocol: true } });
      if (!e || e.unitId !== ctx.session.unitId) throw notFound('Encaminhamento');
      if (await this.terminado(tx, e)) throw erroAtendimento('ENCAMINHAMENTO_SITUACAO');
      await tx.referral.update({ where: { id }, data: { status: 'CANCELADO', cancelledAt: agora, cancelledBy: ctx.session.userId, cancelReason: motivo, updatedAt: agora } });
      await this.evento(tx, ctx, { encaminhamentoId: id, tipo: 'CANCELADO', de: e.status as SituacaoEncaminhamento, para: 'CANCELADO', observacao: motivo, dados: { agendamentoCancelado, agendamentoMantido } });
      await this.audit.record(ctx, tx, { action: 'encaminhamento.cancelar', entityType: 'Referral', entityId: id, payload: { protocolo: e.protocol, de: e.status, agendamentoCancelado, agendamentoMantido } });
    }, OPCOES_TX);
    return detalheDeEncaminhamento(ctx, await this.carregar(ctx, id), agora);
  }

  /** O encaminhamento terminou: realizado, com contrarreferência, cancelado, ou o interno cujo atendimento foi realizado. */
  private async terminado(db: Db, e: { id: string; route: string; status: string; appointmentId: string | null }): Promise<boolean> {
    if (SITUACOES_FINAIS.includes(e.status as SituacaoEncaminhamento)) return true;
    if (e.route !== 'INTERNO' || !e.appointmentId) return false;
    const { exibida } = await exibidasDosEncaminhamentos(db, [e]);
    return exibida.get(e.id) === 'REALIZADO';
  }

  // ─── Guia de referência ─────────────────────────────────────────────────────

  /**
   * POST /encaminhamentos/:id/guia: o PDF do externo não cancelado, na unidade que encaminhou, para quem lê os
   * encaminhamentos (podeImprimir); o evento GUIA_IMPRESSA (com o sha256) e a trilha encaminhamento.guia, juntos.
   */
  async guia(ctx: RequestContext, id: string): Promise<{ pdf: Buffer; sha256: string; arquivo: string }> {
    const agora = this.agora();
    const r = await ctx.db.referral.findUnique({ where: { id }, select: SELECT_GUIA });
    if (!r || r.unitId !== ctx.session.unitId) throw notFound('Encaminhamento');
    if (r.route !== 'EXTERNO') throw erroAtendimento('DOCUMENTO_INDISPONIVEL', 'O encaminhamento interno não tem guia: o comprovante é o do agendamento');
    if (r.status === 'CANCELADO') throw erroAtendimento('ENCAMINHAMENTO_SITUACAO', 'O encaminhamento foi cancelado: a guia não se imprime');
    if (!podeImprimir('GUIA_REFERENCIA', { papel: ctx.session.role, permissoes: ROLE_PERMISSIONS[ctx.session.role] })) throw erroAtendimento('DOCUMENTO_INDISPONIVEL', 'A guia é impressa por quem lê os encaminhamentos');
    const [unidade, quem] = await Promise.all([
      ctx.db.unit.findUniqueOrThrow({ where: { id: r.unitId }, select: { name: true, cnes: true, address: true } }),
      ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.userId }, select: { name: true, socialName: true, cpf: true } }),
    ]);
    const modelo = await modeloDaGuia(ctx.db, r, { fuso: ctx.tenant.timeZone, agora, unidade, quemImprime: { name: quem.socialName ?? quem.name, cpf: quem.cpf } });
    const pdf = await renderDocument(modelo);
    const sha256 = createHash('sha256').update(pdf).digest('hex');
    await ctx.db.$transaction(async (tx) => {
      await this.evento(tx, ctx, { encaminhamentoId: id, tipo: 'GUIA_IMPRESSA', de: null, para: null, dados: { sha256 } });
      await this.audit.record(ctx, tx, { action: 'encaminhamento.guia', entityType: 'Referral', entityId: id, payload: { protocolo: r.protocol, sha256 } });
    }, OPCOES_TX);
    return { pdf, sha256, arquivo: `guia-de-referencia-${r.protocol}.pdf` };
  }
}

// ─── A busca ──────────────────────────────────────────────────────────────────

/**
 * O período da lista: o escolhido (até PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS, contando os dois dias: senão, 422
 * PERIODO_LONGO); só o início vai até hoje; só o fim, os 30 dias antes dele. Sem nenhum: com pessoa, protocolo ou
 * atendimento, sem período; sem eles, os últimos 30 dias.
 */
function periodoDaLista(f: Pick<FiltroEncaminhamentosEntrada, 'de' | 'ate'>, hoje: string, semPadrao: boolean): { de: string; ate: string } | null {
  if (!f.de && !f.ate) return semPadrao ? null : { de: somarDias(hoje, -DIAS_DO_PERIODO_PADRAO), ate: hoje };
  const ate = f.ate ?? hoje;
  const de = f.de ?? somarDias(ate, -DIAS_DO_PERIODO_PADRAO);
  if (de > ate) throw dadosInvalidos([{ campo: 'ate', mensagem: 'A data final vem depois da inicial' }]);
  if (diasEntre(de, ate) + 1 > PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS) throw erroAtendimento('PERIODO_LONGO');
  return { de, ate };
}

/**
 * O texto da lista: o protocolo (ENC-2026-000123, com ou sem os zeros) ou o número do encaminhamento (só dígitos), ou a
 * pessoa pelo nome (cada palavra, no civil ou no social), CNS ou CPF completos, data de nascimento ou código do sistema
 * anterior (interpretarBusca, a busca da ficha).
 */
function ondeTexto(texto: string): TenantPrisma.ReferralWhereInput {
  const protocolo = /^ENC-(\d{4})-(\d{1,9})$/i.exec(texto);
  if (protocolo) return { protocol: protocoloEncaminhamento(Number(protocolo[1]), Number(protocolo[2])) };
  const ou: TenantPrisma.ReferralWhereInput[] = [];
  if (/^\d{1,9}$/.test(texto)) ou.push({ code: Number(texto) });
  const pessoa = ondeBuscaPessoa(texto);
  if (pessoa) ou.push({ patient: pessoa });
  return ou.length ? { OR: ou } : { id: { in: [] } };
}

const ondeNome = (chave: string): TenantPrisma.PatientWhereInput => {
  const todas = chave.split(' ');
  const palavras = todas.length > 1 ? todas.filter((w) => w.length > 1) : todas;
  return { OR: [{ AND: palavras.map((w) => ({ nameKey: { contains: w } })) }, { AND: palavras.map((w) => ({ socialNameKey: { contains: w } })) }] };
};

function ondeBuscaPessoa(q: string): TenantPrisma.PatientWhereInput | null {
  const b = interpretarBusca(q);
  switch (b.tipo) {
    case 'VAZIA':
      return null;
    case 'NASCIMENTO':
      return { birthDate: dataDb(b.nascimento) };
    case 'DOCUMENTO': {
      const or: TenantPrisma.PatientWhereInput[] = [{ legacyCode: { equals: b.texto, mode: 'insensitive' } }];
      if (b.digitos !== b.texto) or.push({ legacyCode: b.digitos });
      if (b.digitos.length === 11) or.push({ cpf: b.digitos });
      if (b.digitos.length === 15) or.push({ cns: b.digitos });
      return { OR: or };
    }
    case 'CODIGO':
      return { legacyCode: { equals: b.texto, mode: 'insensitive' } };
    case 'NOME': {
      const nome: TenantPrisma.PatientWhereInput = { OR: [ondeNome(b.chave), { legacyCode: { equals: b.texto, mode: 'insensitive' } }] };
      return b.nascimento ? { AND: [nome, { birthDate: dataDb(b.nascimento) }] } : nome;
    }
  }
}
