import { Injectable } from '@nestjs/common';
import type { TenantPrisma } from '@omnisaude/database';
import {
  cboLabel,
  chaveDeBusca,
  ESPECIALIDADE_POR_CODIGO,
  instanteLocal,
  validarDestino,
  type DestinoDto,
  type EntradaDestino,
  type ErroDeCampo,
  type TipoDestino,
  type VagaLivre,
  type VagasDoDestino,
  type ViaEncaminhamento,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { notFound } from '../../core/errors';
import { AgendamentosService } from '../agenda/agendamentos.service';
import { VagasService } from '../agenda/vagas.service';
import { OPCOES_TX } from '../atendimento/atendimento.service';
import { dadosInvalidos, erroAtendimento } from '../atendimento/travas';
import { atendeODestino, unidadesPorId } from './apresentacao';
import type { AlterarDestinoEntrada, FiltroDestinosEntrada, FiltroVagasDoDestinoEntrada, NovoDestinoEntrada } from './encaminhamentos.schemas';

type Db = TenantPrisma.TransactionClient;
type DestinoLido = TenantPrisma.ReferralDestinationGetPayload<true>;

/** A ordem do destino novo sem ordem: depois do último do catálogo. */
const PASSO_DA_ORDEM = 10;
const ORDEM_MAXIMA = 9999;

/**
 * O catálogo de destinos de encaminhamento (docs/ATENDIMENTO.md, seção 3.9 e decisão k): listar (os ativos; com
 * `ativos=false`, os desativados), cadastrar, alterar, desativar e reativar (encaminhamento.destinos), e os próximos
 * horários livres do destino interno (as agendas ativas com o CBO do destino, na unidade dele ou, sem ela, na da sessão,
 * com cota do tipo de vaga do destino). O código não muda e o destino não se apaga: o encaminhamento grava o nome, a via
 * e o CBO como eram na emissão.
 */
@Injectable()
export class DestinosService {
  constructor(
    private readonly audit: AuditService,
    private readonly agendamentos: AgendamentosService,
    private readonly vagas: VagasService,
  ) {}

  /** GET /encaminhamentos/destinos: na ordem do catálogo; o texto procura no nome, no código e no CBO (o número e a ocupação). */
  async listar(ctx: RequestContext, f: FiltroDestinosEntrada): Promise<DestinoDto[]> {
    const rows = await ctx.db.referralDestination.findMany({
      where: { active: f.ativos ?? true, ...(f.via ? { route: f.via } : {}) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { code: 'asc' }],
    });
    const palavras = (chaveDeBusca(f.texto) ?? '').split(' ').filter(Boolean);
    const achados = palavras.length
      ? rows.filter((d) => {
          const chave = chaveDeBusca([d.name, d.code, d.code.replace(/_/g, ' '), d.cbo ?? '', d.cbo ? (cboLabel(d.cbo) ?? '') : ''].join(' ')) ?? '';
          return palavras.every((p) => chave.includes(p));
        })
      : rows;
    return this.dtos(ctx, achados);
  }

  async destino(ctx: RequestContext, id: string): Promise<DestinoDto> {
    const d = await ctx.db.referralDestination.findUnique({ where: { id } });
    if (!d) throw notFound('Destino');
    return (await this.dtos(ctx, [d]))[0]!;
  }

  /**
   * POST /encaminhamentos/destinos: validarDestino (400 com a mensagem de cada campo), a unidade das agendas (ativa, da
   * instituição) e o tipo de vaga (ativo) existentes, o código livre (409 DESTINO_DUPLICADO). Sem ordem, vai para o fim
   * do catálogo.
   */
  async criar(ctx: RequestContext, b: NovoDestinoEntrada): Promise<DestinoDto> {
    const entrada: EntradaDestino = { ...b, ordem: b.ordem };
    const erros = validarDestino(entrada);
    if (erros.length) throw dadosInvalidos(erros);
    const criado = await ctx.db.$transaction(async (tx) => {
      await this.conferirReferencias(tx, { unidadeId: entrada.unidadeId ?? null, tipoVaga: entrada.tipoVaga ?? null });
      if (await tx.referralDestination.findUnique({ where: { code: entrada.codigo }, select: { id: true } })) throw erroAtendimento('DESTINO_DUPLICADO');
      const ordem = entrada.ordem ?? (await this.ordemDoFim(tx));
      const d = await tx.referralDestination
        .create({
          data: {
            code: entrada.codigo,
            name: entrada.nome.trim(),
            kind: entrada.tipo,
            route: entrada.via,
            cbo: entrada.cbo || null,
            unitId: entrada.unidadeId || null,
            slotType: entrada.tipoVaga || null,
            protocol: entrada.protocolo || null,
            instructions: entrada.orientacoes?.trim() || null,
            sortOrder: ordem,
            createdBy: ctx.session.userId,
          },
        })
        .catch((err: unknown) => {
          if ((err as { code?: string }).code === 'P2002') throw erroAtendimento('DESTINO_DUPLICADO');
          throw err;
        });
      await this.audit.record(ctx, tx, { action: 'encaminhamento.destino', entityType: 'ReferralDestination', entityId: d.id, payload: { acao: 'CRIAR', ...resumoDoDestino(d) } });
      return d;
    }, OPCOES_TX);
    return (await this.dtos(ctx, [criado]))[0]!;
  }

  /**
   * PATCH /encaminhamentos/destinos/:id: trava o destino, junta o que mudou com o que ele tem e confere tudo de novo
   * (validarDestino); a unidade e o tipo de vaga só são conferidos quando mudam (o destino antigo continua editável).
   * `ativo` desativa (sai da lista do Encaminhar; o histórico fica) ou reativa.
   */
  async alterar(ctx: RequestContext, id: string, b: AlterarDestinoEntrada): Promise<DestinoDto> {
    const alterado = await ctx.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM referral_destinations WHERE id = ${id}::uuid FOR UPDATE`;
      const atual = await tx.referralDestination.findUnique({ where: { id } });
      if (!atual) throw notFound('Destino');
      const valor = <T>(novo: T | undefined, antigo: T) => (novo === undefined ? antigo : novo);
      const entrada: EntradaDestino = {
        codigo: atual.code,
        nome: valor(b.nome, atual.name),
        tipo: valor(b.tipo, atual.kind as TipoDestino),
        via: valor(b.via, atual.route as ViaEncaminhamento),
        cbo: valor(b.cbo, atual.cbo),
        unidadeId: valor(b.unidadeId, atual.unitId),
        tipoVaga: valor(b.tipoVaga, atual.slotType),
        protocolo: valor(b.protocolo, atual.protocol),
        orientacoes: valor(b.orientacoes, atual.instructions),
        ordem: valor(b.ordem, atual.sortOrder),
      };
      const erros = validarDestino(entrada);
      if (erros.length) throw dadosInvalidos(erros);
      await this.conferirReferencias(tx, {
        unidadeId: (entrada.unidadeId ?? null) !== atual.unitId ? (entrada.unidadeId ?? null) : null,
        tipoVaga: (entrada.tipoVaga ?? null) !== atual.slotType ? (entrada.tipoVaga ?? null) : null,
      });
      const data = {
        name: entrada.nome.trim(),
        kind: entrada.tipo,
        route: entrada.via,
        cbo: entrada.cbo || null,
        unitId: entrada.unidadeId || null,
        slotType: entrada.tipoVaga || null,
        protocol: entrada.protocolo || null,
        instructions: entrada.orientacoes?.trim() || null,
        sortOrder: entrada.ordem ?? atual.sortOrder,
        active: b.ativo ?? atual.active,
      };
      const campos = (Object.keys(data) as (keyof typeof data)[]).filter((k) => data[k] !== atual[k]);
      const d = await tx.referralDestination.update({ where: { id }, data });
      await this.audit.record(ctx, tx, {
        action: 'encaminhamento.destino',
        entityType: 'ReferralDestination',
        entityId: id,
        payload: { acao: b.ativo === false && atual.active ? 'DESATIVAR' : b.ativo === true && !atual.active ? 'REATIVAR' : 'ALTERAR', campos, ...resumoDoDestino(d) },
      });
      return d;
    }, OPCOES_TX);
    return (await this.dtos(ctx, [alterado]))[0]!;
  }

  /** A unidade das agendas (ativa e da instituição) e o tipo de vaga (ativo), quando informados: senão, 400 no campo. */
  private async conferirReferencias(tx: Db, r: { unidadeId: string | null; tipoVaga: string | null }) {
    const erros: ErroDeCampo[] = [];
    if (r.unidadeId) {
      const u = await tx.unit.findUnique({ where: { id: r.unidadeId }, select: { active: true, external: true } });
      if (!u || !u.active || u.external) erros.push({ campo: 'unidadeId', mensagem: 'Unidade inativa, externa ou inexistente' });
    }
    if (r.tipoVaga) {
      const t = await tx.slotType.findUnique({ where: { code: r.tipoVaga }, select: { active: true } });
      if (!t || !t.active) erros.push({ campo: 'tipoVaga', mensagem: 'Tipo de vaga inativo ou inexistente' });
    }
    if (erros.length) throw dadosInvalidos(erros);
  }

  private async ordemDoFim(tx: Db): Promise<number> {
    const { _max } = await tx.referralDestination.aggregate({ _max: { sortOrder: true } });
    return Math.min(ORDEM_MAXIMA, (_max.sortOrder ?? 0) + PASSO_DA_ORDEM);
  }

  /**
   * GET /encaminhamentos/destinos/:id/vagas: os próximos horários livres das agendas que atendem o destino interno
   * (vagasLivres: sem os dias e as vagas fechados, sem o dia em que a pessoa já tem horário na agenda), para a unidade
   * da sessão como solicitante. O externo não marca em agenda (422 DESTINO_SEM_AGENDA); o desativado, 422
   * DESTINO_INATIVO. Sem agenda que atenda, a lista vem vazia (o encaminhamento fica aguardando vaga).
   */
  async vagasDoDestino(ctx: RequestContext, id: string, f: FiltroVagasDoDestinoEntrada): Promise<VagasDoDestino> {
    const d = await ctx.db.referralDestination.findUnique({ where: { id } });
    if (!d) throw notFound('Destino');
    if (d.route !== 'INTERNO') throw erroAtendimento('DESTINO_SEM_AGENDA', 'O destino externo não marca em agenda: sai com a guia de referência');
    if (!d.active) throw erroAtendimento('DESTINO_INATIVO');
    const fuso = ctx.tenant.timeZone;
    const agora = this.agendamentos.agora();
    const hoje = this.vagas.hoje(fuso, agora);
    const agendas = (await this.vagas.carregarAgendas(ctx.db, { unitId: d.unitId ?? ctx.session.unitId, active: true, cbo: d.cbo ?? undefined }, fuso)).filter((a) => atendeODestino(a, d, hoje));
    // Só a data: o 00:00 do dia no fuso da instituição.
    const aPartirDe = f.aPartirDe ? (/^\d{4}-\d{2}-\d{2}$/.test(f.aPartirDe) ? instanteLocal(f.aPartirDe, '00:00', fuso) : new Date(f.aPartirDe)) : null;
    const livres = agendas.length
      ? await this.vagas.vagasLivres(ctx.db, { agendas, tipo: d.slotType!, solicitanteId: ctx.session.unitId, pacienteId: f.pacienteId ?? null, aPartirDe, limite: f.limite, fuso, agora })
      : [];
    const vagas: VagaLivre[] = livres.map(({ agenda, data, inicio, rotulo, ficha, posicao }) => ({ agenda, data, inicio, rotulo, ficha, posicao }));
    return { destino: (await this.dtos(ctx, [d]))[0]!, vagas };
  }

  /**
   * Os destinos como a tela os mostra: a ocupação do CBO, a unidade, o tipo de vaga, o protocolo e, no interno, quantas
   * agendas ativas o atendem (na unidade do destino ou, sem ela, na da sessão).
   */
  async dtos(ctx: RequestContext, rows: readonly DestinoLido[]): Promise<DestinoDto[]> {
    if (!rows.length) return [];
    const db = ctx.db;
    const fuso = ctx.tenant.timeZone;
    const hoje = this.vagas.hoje(fuso, this.agendamentos.agora());
    const internos = rows.filter((d) => d.route === 'INTERNO' && d.cbo && d.slotType);
    const unidadesDasAgendas = [...new Set(internos.map((d) => d.unitId ?? ctx.session.unitId))];
    const [unidades, tipos, agendas] = await Promise.all([
      unidadesPorId(
        db,
        rows.map((d) => d.unitId),
      ),
      db.slotType.findMany({ where: { code: { in: [...new Set(rows.map((d) => d.slotType).filter((x): x is string => !!x))] } }, select: { code: true, label: true } }),
      internos.length ? this.vagas.carregarAgendas(db, { unitId: { in: unidadesDasAgendas }, active: true, cbo: { in: [...new Set(internos.map((d) => d.cbo!))] } }, fuso) : Promise.resolve([]),
    ]);
    const rotulo = new Map(tipos.map((t) => [t.code, t.label]));
    return rows.map((d): DestinoDto => {
      const unidadeDasAgendas = d.unitId ?? ctx.session.unitId;
      const protocolo = d.protocol ? ESPECIALIDADE_POR_CODIGO[d.protocol] : undefined;
      return {
        id: d.id,
        codigo: d.code,
        nome: d.name,
        tipo: d.kind as TipoDestino,
        via: d.route as ViaEncaminhamento,
        cbo: d.cbo,
        cboRotulo: d.cbo ? (cboLabel(d.cbo) ?? null) : null,
        unidade: d.unitId ? (unidades.get(d.unitId) ?? { id: d.unitId, cnes: '', nome: '', externa: false }) : null,
        tipoVaga: d.slotType ? { codigo: d.slotType, rotulo: rotulo.get(d.slotType) ?? d.slotType } : null,
        protocolo: d.protocol ? { codigo: d.protocol, nome: protocolo?.nome ?? d.protocol } : null,
        orientacoes: d.instructions,
        ativo: d.active,
        ordem: d.sortOrder,
        agendasAtivas: d.route === 'INTERNO' ? agendas.filter((a) => a.unidadeId === unidadeDasAgendas && atendeODestino(a, d, hoje)).length : null,
      };
    });
  }
}

/** O destino na trilha: só códigos e ids (nada de texto livre). */
function resumoDoDestino(d: DestinoLido) {
  return { codigo: d.code, via: d.route, tipo: d.kind, cbo: d.cbo, unidadeId: d.unitId, tipoVaga: d.slotType, protocolo: d.protocol, ativo: d.active, ordem: d.sortOrder };
}
