import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { TenantPrisma } from '@omnisaude/database';
import {
  linhasDaAssinatura,
  podeImprimir,
  RECEITAS_DO_ITEM,
  ROLE_LABELS,
  separarReceitas,
  TIPOS_DOCUMENTO,
  VIAS_DA_RECEITA,
  zonedParts,
  type DocumentoDisponivel,
  type DocumentoImpresso,
  type DocumentosDoAtendimento,
  type ListaControlada,
  type PedidoDocumento,
  type Role,
  type TipoDocumento,
} from '@omnisaude/shared';
import { PDFDocument } from 'pdf-lib';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { notFound } from '../../core/errors';
import { carregarUsuarios } from '../agenda/apresentacao';
import { formatDate, formatDateTime, renderDocument, type DocumentModel } from '../signatures/pdf';
import { ROUTE_LABELS } from '../signatures/signatures.service';
import { atorDaSessao } from './apresentacao';
import { erroAtendimento } from './travas';

type Db = TenantPrisma.TransactionClient;

/** O PDF pronto: o arquivo, o sha256 dele e o nome para salvar. */
export interface DocumentoGerado {
  pdf: Buffer;
  sha256: string;
  arquivo: string;
}

const ARQUIVO: Record<TipoDocumento, string> = { RECEITA: 'receita', PEDIDO_EXAME: 'pedido-de-exames', ATESTADO: 'atestado', COMPROVANTE: 'comprovante', GUIA_REFERENCIA: 'guia-de-referencia' };
const PAPEIS_QUE_ASSINAM: readonly Role[] = ['MEDICO', 'ENFERMAGEM', 'MULTIPROFISSIONAL'];
const NAO_IMPRIME: Record<TipoDocumento, string> = {
  RECEITA: 'A receita é impressa por quem prescreve',
  PEDIDO_EXAME: 'O pedido de exames é impresso por quem pede exame',
  ATESTADO: 'O atestado é impresso pelo médico ou pela equipe multiprofissional',
  COMPROVANTE: 'O comprovante é impresso pela recepção ou por quem atende',
  GUIA_REFERENCIA: 'A guia é impressa por quem lê os encaminhamentos',
};

const indisponivel = (motivo: string) => erroAtendimento('DOCUMENTO_INDISPONIVEL', motivo);
const hora = (d: Date, fuso: string) => {
  const p = zonedParts(d, fuso);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};

/** A pessoa no documento: o nome (o social, com o civil ao lado), o nascimento e o CNS (o CPF só sem o CNS). */
function pessoaDoDocumento(p: { name: string; socialName: string | null; cpf: string | null; cns: string | null; birthDate: Date }): NonNullable<DocumentModel['patient']> {
  return { name: nomeDaPessoa(p), cpf: p.cns ? null : p.cpf, cns: p.cns, birthDate: p.birthDate };
}

const nomeDaPessoa = (p: { name: string; socialName: string | null }) => (p.socialName ? `${p.socialName} (nome civil: ${p.name})` : p.name);

/** Um item da receita como a prescrição o mostra (o mesmo texto do PDF assinado). */
function linhaDoItem(
  i: { description: string; dose: unknown; doseUnit: string | null; route: string | null; frequencyHours: number | null; durationDays: number | null; quantity: unknown; instructions: string | null },
  n: number,
): string {
  const partes = [
    `${n}. ${i.description}`,
    i.dose ? `${String(i.dose)} ${i.doseUnit ?? ''}`.trim() : null,
    i.route ? (ROUTE_LABELS[i.route] ?? i.route) : null,
    i.frequencyHours ? `a cada ${i.frequencyHours} h` : null,
    i.durationDays ? `por ${i.durationDays} dia(s)` : null,
    i.quantity ? `quantidade ${String(i.quantity)}` : null,
  ].filter(Boolean);
  return `${partes.join(' · ')}${i.instructions ? `\n   ${i.instructions}` : ''}`;
}

/**
 * Os documentos impressos do atendimento (docs/ATENDIMENTO.md, decisão (h)): a receita (a comum e a de controle
 * especial, cada uma em duas vias; os itens das listas que pedem notificação ou formulário próprio ficam fora), o pedido
 * de exames (um documento por profissional que pediu), o atestado emitido e o comprovante de comparecimento, todos com
 * renderDocument (o rodapé "sem assinatura digital" com quem imprimiu e quando) e linhasDaAssinatura, as vias juntadas
 * num PDF só pelo pdf-lib.
 *
 * A trilha guarda só o hash do conteúdo: cada impressão (`documento.imprimir`) leva o atendimento, o tipo, a referência
 * e o sha256 do PDF no entity_id (`<atendimento>:<tipo>:<referência>:<sha256>`, entity_type `Documento`), de onde a
 * lista das impressões já feitas os lê.
 */
@Injectable()
export class DocumentosService {
  constructor(private readonly audit: AuditService) {}

  private async atendimento(ctx: RequestContext, id: string) {
    const e = await ctx.db.encounter.findUnique({
      where: { id },
      include: { unit: true, patient: true, appointment: { select: { arrivedAt: true } } },
    });
    if (!e || e.unitId !== ctx.session.unitId) throw notFound('Atendimento');
    return e;
  }

  /** O profissional que assina o documento: a lotação na unidade (a do papel gravado, ou a clínica), o conselho e o CBO. */
  private async profissional(db: Db, usuarioId: string, unidadeId: string, papel?: string | null, cbo?: string | null): Promise<DocumentModel['professional']> {
    const u = await db.user.findUniqueOrThrow({ where: { id: usuarioId }, include: { assignments: { where: { unitId: unidadeId } } } });
    const lotacao = u.assignments.find((a) => a.role === papel) ?? u.assignments.find((a) => a.active && PAPEIS_QUE_ASSINAM.includes(a.role as Role)) ?? u.assignments.find((a) => a.active) ?? u.assignments[0];
    const role = (lotacao?.role ?? papel ?? 'MEDICO') as Role;
    return { name: u.socialName ?? u.name, council: lotacao?.council ?? null, cbo: cbo ?? lotacao?.cbo ?? '', roleLabel: ROLE_LABELS[role] ?? role };
  }

  /** A marca do registro com data passada no rodapé dos PDFs (decisão (f)): quando e por quem, sem o motivo (fica no atendimento). */
  private async registradoDepois(db: Db, e: { createdBy: string; createdAt: Date }, fuso: string): Promise<string> {
    const u = await db.user.findUnique({ where: { id: e.createdBy }, select: { name: true, socialName: true } });
    return `Registrado depois (em ${formatDateTime(e.createdAt, fuso)}${u ? `, por ${u.socialName ?? u.name}` : ''})`;
  }

  // ─── O que o atendimento imprime ────────────────────────────────────────────

  /** GET /atendimento/encounters/:id/documentos (quem não lê o prontuário recebe só os tipos que imprime). */
  async listar(ctx: RequestContext, id: string): Promise<DocumentosDoAtendimento> {
    const e = await this.atendimento(ctx, id);
    const ator = await atorDaSessao(ctx);
    const fuso = ctx.tenant.timeZone;
    const pode = (tipo: TipoDocumento) => podeImprimir(tipo, ator);
    const [receitas, exames, atestados, guias] = await Promise.all([
      ctx.db.prescription.findMany({ where: { encounterId: id, kind: 'AMBULATORIAL' }, include: { items: true }, orderBy: { signedAt: 'asc' } }),
      ctx.db.examRequest.findMany({ where: { encounterId: id, status: { not: 'CANCELADO' } }, orderBy: { requestedAt: 'asc' }, select: { id: true, name: true } }),
      ctx.db.clinicalNote.findMany({ where: { encounterId: id, kind: 'ATESTADO', status: 'ASSINADO' }, orderBy: { signedAt: 'asc' }, select: { id: true, data: true, signedAt: true } }),
      ctx.db.referral.findMany({ where: { encounterId: id, route: 'EXTERNO', status: { not: 'CANCELADO' } }, orderBy: { createdAt: 'asc' }, select: { id: true, protocol: true, destinationName: true } }),
    ]);
    const produtos = await this.listasDosProdutos(
      ctx.db,
      receitas.flatMap((r) => r.items.map((i) => i.productId)),
    );
    const assinados = await ctx.db.signedDocument.findMany({
      where: { entityId: { in: [...receitas.map((r) => r.id), ...atestados.map((a) => a.id)] } },
      orderBy: { signedAt: 'desc' },
      select: { id: true, entityId: true },
    });
    const assinado = (refId: string) => assinados.find((s) => s.entityId === refId)?.id ?? null;
    const cancelado = e.status === 'CANCELADO';
    const motivo = (tipo: TipoDocumento) => (cancelado ? 'O atendimento foi cancelado' : pode(tipo) ? null : NAO_IMPRIME[tipo]);
    const out: DocumentoDisponivel[] = [];

    for (const r of receitas) {
      const itens = r.items.filter((i) => !i.suspendedAt).map((i) => ({ ...i, lista: i.productId ? (produtos.get(i.productId) ?? null) : null }));
      const grupos = separarReceitas(itens);
      const vias = (grupos.COMUM.length ? VIAS_DA_RECEITA.COMUM.length : 0) + (grupos.CONTROLE_ESPECIAL.length ? VIAS_DA_RECEITA.CONTROLE_ESPECIAL.length : 0);
      const semItem = vias === 0 ? 'Todos os itens pedem notificação de receita ou formulário próprio' : null;
      const suspensa = r.status === 'SUSPENSA' ? 'A prescrição está suspensa' : null;
      const m = motivo('RECEITA') ?? suspensa ?? semItem;
      out.push({
        tipo: 'RECEITA',
        rotulo:
          grupos.CONTROLE_ESPECIAL.length && grupos.COMUM.length
            ? `${RECEITAS_DO_ITEM.COMUM} e ${RECEITAS_DO_ITEM.CONTROLE_ESPECIAL.toLowerCase()}`
            : RECEITAS_DO_ITEM[grupos.CONTROLE_ESPECIAL.length && !grupos.COMUM.length ? 'CONTROLE_ESPECIAL' : 'COMUM'],
        referenciaId: r.id,
        descricao: `Prescrita em ${formatDateTime(r.signedAt, fuso)} · ${itens.length} ${itens.length === 1 ? 'item' : 'itens'}`,
        disponivel: m === null,
        motivo: m,
        itensFora: grupos.FORMULARIO_PROPRIO.map((i) => `${i.description} (lista ${i.lista})`),
        vias,
        assinaturaDigitalId: assinado(r.id),
      });
    }
    if (exames.length) {
      const nomes = exames.map((x) => x.name);
      out.push({
        tipo: 'PEDIDO_EXAME',
        rotulo: TIPOS_DOCUMENTO.PEDIDO_EXAME,
        referenciaId: null,
        descricao: nomes.length > 5 ? `${nomes.slice(0, 5).join(', ')} e mais ${nomes.length - 5}` : nomes.join(', '),
        disponivel: motivo('PEDIDO_EXAME') === null,
        motivo: motivo('PEDIDO_EXAME'),
      });
    }
    for (const a of atestados) {
      const dias = (a.data as { days?: unknown } | null)?.days;
      out.push({
        tipo: 'ATESTADO',
        rotulo: TIPOS_DOCUMENTO.ATESTADO,
        referenciaId: a.id,
        descricao: `Emitido em ${a.signedAt ? formatDateTime(a.signedAt, fuso) : '—'}${typeof dias === 'number' ? ` · ${dias} ${dias === 1 ? 'dia' : 'dias'} de afastamento` : ''}`,
        disponivel: motivo('ATESTADO') === null,
        motivo: motivo('ATESTADO'),
        assinaturaDigitalId: assinado(a.id),
      });
    }
    for (const g of guias) {
      const m = pode('GUIA_REFERENCIA') ? null : NAO_IMPRIME.GUIA_REFERENCIA;
      out.push({ tipo: 'GUIA_REFERENCIA', rotulo: TIPOS_DOCUMENTO.GUIA_REFERENCIA, referenciaId: g.id, descricao: `${g.destinationName} · protocolo ${g.protocol}`, disponivel: m === null, motivo: m });
    }
    const aberto = !e.endedAt;
    out.push({
      tipo: 'COMPROVANTE',
      rotulo: TIPOS_DOCUMENTO.COMPROVANTE,
      referenciaId: null,
      descricao: aberto ? 'Da chegada até agora (atendimento em aberto)' : 'Da chegada ao encerramento do atendimento',
      disponivel: motivo('COMPROVANTE') === null,
      motivo: motivo('COMPROVANTE'),
    });
    // Quem não lê o prontuário (a recepção, que imprime o comprovante) vê só o que imprime, nas duas listas: o nome do
    // exame pedido e o remédio controlado da receita são dado clínico (LGPD, art. 11; necessidade, art. 6º, III).
    const leProntuario = ator.permissoes.includes('prontuario.ler') || ator.permissoes.includes('prontuario.evoluir');
    const visivel = (tipo: TipoDocumento) => leProntuario || pode(tipo);
    const impressos = await this.impressos(ctx, id);
    return { disponiveis: out.filter((d) => visivel(d.tipo)), impressos: impressos.filter((d) => visivel(d.tipo)) };
  }

  /** As impressões já feitas do atendimento (as mais novas primeiro), da trilha documento.imprimir. */
  private async impressos(ctx: RequestContext, id: string): Promise<DocumentoImpresso[]> {
    const rows = await ctx.db.auditEntry.findMany({
      where: { entityType: 'Documento', action: 'documento.imprimir', entityId: { startsWith: `${id}:` } },
      orderBy: { seq: 'desc' },
      take: 200,
      select: { at: true, userId: true, entityId: true },
    });
    const usuarios = await carregarUsuarios(
      ctx.db,
      rows.map((r) => r.userId),
    );
    return rows.flatMap((r) => {
      const [, tipo, referencia, sha256] = (r.entityId ?? '').split(':');
      if (!tipo || !sha256 || !(tipo in TIPOS_DOCUMENTO)) return [];
      return [{ tipo: tipo as TipoDocumento, referenciaId: referencia || null, em: r.at.toISOString(), por: r.userId ? (usuarios.get(r.userId) ?? { id: r.userId, nome: '' }) : { id: '', nome: '' }, sha256 }];
    });
  }

  private async listasDosProdutos(db: Db, ids: readonly (string | null)[]): Promise<Map<string, ListaControlada | null>> {
    const unicos = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unicos.length) return new Map();
    const rows = await db.product.findMany({ where: { id: { in: unicos } }, select: { id: true, controlledList: true } });
    return new Map(rows.map((r) => [r.id, (r.controlledList as ListaControlada | null) ?? null]));
  }

  // ─── O PDF ──────────────────────────────────────────────────────────────────

  /** POST /atendimento/encounters/:id/documentos: o PDF e a trilha documento.imprimir. */
  async imprimir(ctx: RequestContext, id: string, pedido: PedidoDocumento): Promise<DocumentoGerado> {
    const e = await this.atendimento(ctx, id);
    const ator = await atorDaSessao(ctx);
    if (!podeImprimir(pedido.tipo, ator)) throw indisponivel(NAO_IMPRIME[pedido.tipo]);
    if (e.status === 'CANCELADO') throw indisponivel('O atendimento foi cancelado');
    const quem = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.userId }, select: { name: true, socialName: true, cpf: true } });
    const base = {
      unit: { name: e.unit.name, cnes: e.unit.cnes, address: e.unit.address },
      issuedAt: new Date(),
      timeZone: ctx.tenant.timeZone,
      signer: { name: quem.socialName ?? quem.name, cpf: quem.cpf },
    };
    const feitos = await this.documentos(ctx, e, pedido, base);
    const pdf = await juntar(feitos.partes, `${TIPOS_DOCUMENTO[pedido.tipo]} · atendimento ${e.code}`);
    const sha256 = createHash('sha256').update(pdf).digest('hex');
    await this.audit.recordStandalone(ctx, {
      action: 'documento.imprimir',
      entityType: 'Documento',
      entityId: `${id}:${pedido.tipo}:${feitos.referenciaId ?? ''}:${sha256}`,
      payload: { tipo: pedido.tipo, atendimentoId: id, referenciaId: feitos.referenciaId, vias: feitos.partes.length, sha256 },
    });
    return { pdf, sha256, arquivo: `${ARQUIVO[pedido.tipo]}-atendimento-${e.code}.pdf` };
  }

  private async documentos(
    ctx: RequestContext,
    e: Awaited<ReturnType<DocumentosService['atendimento']>>,
    pedido: PedidoDocumento,
    base: Pick<DocumentModel, 'unit' | 'issuedAt' | 'timeZone' | 'signer'>,
  ): Promise<{ partes: Buffer[]; referenciaId: string | null }> {
    const fuso = ctx.tenant.timeZone;
    const pessoa = pessoaDoDocumento(e.patient);
    const marca = e.lateEntryReason ? [await this.registradoDepois(ctx.db, e, fuso)] : [];
    const rodape = (texto: string) => [`Atendimento nº ${e.code} · ${texto}`, ...marca];
    switch (pedido.tipo) {
      case 'RECEITA': {
        const r = await ctx.db.prescription.findUnique({ where: { id: pedido.prescricaoId }, include: { items: true } });
        if (!r || r.encounterId !== e.id) throw indisponivel('A prescrição não é deste atendimento');
        if (r.kind !== 'AMBULATORIAL') throw indisponivel('A prescrição hospitalar não sai como receita');
        if (r.status === 'SUSPENSA') throw indisponivel('A prescrição está suspensa');
        const produtos = await this.listasDosProdutos(
          ctx.db,
          r.items.map((i) => i.productId),
        );
        const grupos = separarReceitas(r.items.filter((i) => !i.suspendedAt).map((i) => ({ ...i, lista: i.productId ? (produtos.get(i.productId) ?? null) : null })));
        if (!grupos.COMUM.length && !grupos.CONTROLE_ESPECIAL.length) throw indisponivel('Todos os itens pedem notificação de receita ou formulário próprio');
        const professional = await this.profissional(ctx.db, r.prescriberId, e.unitId);
        const partes: Buffer[] = [];
        for (const receita of ['COMUM', 'CONTROLE_ESPECIAL'] as const) {
          const itens = grupos[receita];
          if (!itens.length) continue;
          for (const via of VIAS_DA_RECEITA[receita]) {
            const sections: DocumentModel['sections'] = [
              { heading: via, paragraphs: [] },
              { heading: 'Medicamentos', paragraphs: itens.map((i, n) => linhaDoItem(i, n + 1)) },
            ];
            if (receita === 'CONTROLE_ESPECIAL')
              sections.push(
                {
                  heading: 'Identificação do comprador',
                  paragraphs: [
                    'Nome: ____________________________________________',
                    'Identidade: ______________ Órgão emissor: ________',
                    'Endereço: _________________________________________',
                    'Telefone: __________________',
                  ],
                },
                { heading: 'Identificação do fornecedor', paragraphs: ['Assinatura do farmacêutico: _______________________ Data: ____/____/______'] },
              );
            sections.push({ paragraphs: linhasDaAssinatura({ nome: professional.name, conselho: professional.council, cbo: professional.cbo }) });
            partes.push(
              await renderDocument({
                ...base,
                title: RECEITAS_DO_ITEM[receita],
                patient: pessoa,
                professional,
                sections,
                footer: rodape(`prescrição de ${formatDateTime(r.signedAt, fuso)}`),
              }),
            );
          }
        }
        return { partes, referenciaId: r.id };
      }
      case 'PEDIDO_EXAME': {
        const todos = await ctx.db.examRequest.findMany({ where: { encounterId: e.id, status: { not: 'CANCELADO' } }, orderBy: { requestedAt: 'asc' } });
        const exames = pedido.exameIds?.length ? todos.filter((x) => pedido.exameIds!.includes(x.id)) : todos;
        if (!exames.length || (pedido.exameIds?.length && exames.length !== new Set(pedido.exameIds).size)) throw indisponivel('Os exames pedidos não são deste atendimento ou foram cancelados');
        const porQuem = new Map<string, typeof exames>();
        for (const x of exames) porQuem.set(x.requesterId, [...(porQuem.get(x.requesterId) ?? []), x]);
        const partes: Buffer[] = [];
        for (const [quem, lista] of porQuem) {
          const professional = await this.profissional(ctx.db, quem, e.unitId);
          partes.push(
            await renderDocument({
              ...base,
              title: TIPOS_DOCUMENTO.PEDIDO_EXAME,
              patient: pessoa,
              professional,
              sections: [
                { heading: 'Exames solicitados', paragraphs: lista.map((x, n) => `${n + 1}. ${x.name} (SIGTAP ${x.sigtapCode})`) },
                { paragraphs: linhasDaAssinatura({ nome: professional.name, conselho: professional.council, cbo: professional.cbo }) },
              ],
              footer: rodape(`pedido em ${formatDateTime(lista[0]!.requestedAt, fuso)}`),
            }),
          );
        }
        return { partes, referenciaId: null };
      }
      case 'ATESTADO': {
        const n = await ctx.db.clinicalNote.findUnique({ where: { id: pedido.registroId } });
        if (!n || n.encounterId !== e.id || n.kind !== 'ATESTADO') throw indisponivel('O atestado não é deste atendimento');
        if (n.status !== 'ASSINADO') throw indisponivel('O atestado ainda não foi emitido');
        const data = (n.data ?? {}) as Record<string, unknown>;
        const detalhes = [
          typeof data.days === 'number' ? `Dias de afastamento: ${data.days}` : null,
          data.includeCid && typeof data.cid === 'string' && data.cid ? `CID-10: ${data.cid} (incluído com autorização expressa do paciente)` : null,
        ].filter((x): x is string => !!x);
        const professional = await this.profissional(ctx.db, n.authorId, e.unitId, n.role, n.cbo);
        const sections: DocumentModel['sections'] = [{ paragraphs: [n.plan ?? ''] }];
        if (detalhes.length) sections.push({ paragraphs: detalhes });
        sections.push({ paragraphs: linhasDaAssinatura({ nome: professional.name, conselho: professional.council, cbo: professional.cbo }) });
        const pdf = await renderDocument({ ...base, title: TIPOS_DOCUMENTO.ATESTADO, patient: pessoa, professional, sections, footer: rodape(`emitido em ${n.signedAt ? formatDateTime(n.signedAt, fuso) : '—'}`) });
        return { partes: [pdf], referenciaId: n.id };
      }
      case 'COMPROVANTE': {
        const chegada = e.appointment?.arrivedAt && e.appointment.arrivedAt < e.startedAt ? e.appointment.arrivedAt : e.startedAt;
        const fim = e.endedAt ?? base.issuedAt;
        const nome = nomeDaPessoa(e.patient);
        const periodo = e.lateEntryReason
          ? `em ${formatDate(chegada, fuso)}, às ${hora(chegada, fuso)}`
          : formatDate(chegada, fuso) === formatDate(fim, fuso)
            ? `em ${formatDate(chegada, fuso)}, das ${hora(chegada, fuso)} às ${hora(fim, fuso)}`
            : `de ${formatDate(chegada, fuso)}, às ${hora(chegada, fuso)}, até ${formatDate(fim, fuso)}, às ${hora(fim, fuso)}`;
        const paragrafos = [`Declaramos, para os devidos fins, que ${nome} esteve nesta unidade de saúde ${periodo}.`];
        if (pedido.acompanhante) paragrafos.push(`Acompanhante: ${pedido.acompanhante}, presente no mesmo período.`);
        const professional = await this.profissional(ctx.db, e.responsibleId ?? ctx.session.userId, e.unitId, e.responsibleId ? null : ctx.session.role, e.responsibleId ? null : ctx.cbo);
        const pdf = await renderDocument({
          ...base,
          title: TIPOS_DOCUMENTO.COMPROVANTE,
          patient: null,
          professional,
          sections: [{ paragraphs: paragrafos }, { paragraphs: linhasDaAssinatura({ nome: professional.name, conselho: professional.council, cbo: professional.cbo }) }],
          footer: rodape(e.endedAt ? 'atendimento encerrado' : 'atendimento em aberto na emissão'),
        });
        return { partes: [pdf], referenciaId: null };
      }
    }
  }
}

/** As vias num PDF só (cada via é um documento inteiro); uma via só sai como está. */
async function juntar(partes: Buffer[], titulo: string): Promise<Buffer> {
  if (partes.length === 1) return partes[0]!;
  const out = await PDFDocument.create();
  out.setTitle(titulo);
  out.setCreator('OmniSaúde');
  out.setProducer('OmniSaúde');
  for (const parte of partes) {
    const doc = await PDFDocument.load(parte);
    for (const pagina of await out.copyPages(doc, doc.getPageIndices())) out.addPage(pagina);
  }
  return Buffer.from(await out.save({ useObjectStreams: false }));
}
