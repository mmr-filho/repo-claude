import { Injectable } from '@nestjs/common';
import { canonicalJson, sha256, type TenantModels, type TenantPrisma } from '@omnisaude/database';
import {
  ACOES_AUDITORIA_RELATORIO,
  campoDaFonte,
  chaveDeBusca,
  correspondeBusca,
  erroDaValidacao,
  LIMITES_RELATORIO,
  mensagemDosErros,
  validarEspecificacao,
  type ChavesDoCatalogo,
  type EspecificacaoNormalizada,
  type FiltroNormalizado,
  type FontePermitida,
  type FonteRelatorio,
  type ListaModelosRelatorio,
  type ModeloAuditoriaRelatorio,
  type ModeloRelatorio,
  type PedidoAlterarModelo,
  type PedidoCompartilharModelo,
  type PedidoCriarModelo,
  type PedidoDuplicarModelo,
  type ResumoModeloRelatorio,
} from '@omnisaude/shared/relatorios';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { DomainError, forbidden } from '../../core/errors';
import { uuidv7 } from '../migracao/pessoas-banco';
import { catalogoDoUsuario, chavesDoCatalogo, hojeDe, permissoesDe, UUID, ValidacaoRelatorios } from './acesso';
import { erroRelatorio } from './motor';

/**
 * Modelos salvos (docs/RELATORIOS.md, "Modelos salvos"): só o dono altera; o nome é único por dono (sem acento e sem
 * caixa); relatorios.compartilhar compartilha o próprio e tira do compartilhamento (ou exclui) o de outra pessoa; o de
 * outra pessoa não compartilhado não existe para quem pede (404); versão otimista; a especificação guardada é a
 * normalizada e volta a ser validada com o catálogo de quem lê. Toda ação grava a trilha na mesma transação.
 */

type LinhaModelo = TenantModels.ReportModel;
type Tx = TenantPrisma.TransactionClient;

/** O catálogo de quem lê (para dizer se o modelo roda para ele). */
interface Leitor {
  fontes: FontePermitida[];
  hoje: string;
  /** As chaves da instituição: o modelo de fonte desligada fica indisponível, com a mensagem da chave. */
  chaves: ChavesDoCatalogo;
}

const especificacaoDe = (m: LinhaModelo) => m.spec as unknown as EspecificacaoNormalizada;
const hashDe = (spec: EspecificacaoNormalizada) => sha256(canonicalJson(spec));
const json = (v: unknown) => v as TenantPrisma.InputJsonValue;
const textoOuNulo = (t: string | null | undefined) => t?.trim() || null;
const ehNomeRepetido = (e: unknown) => (e as { code?: string }).code === 'P2002';

/**
 * Para quem não é o dono: os valores dos filtros (os do detalhe e as condições dos totalizadores também) em campos que o
 * papel dele não vê saem (fica o campo e o operador). O modelo aparece indisponível para ele, e o valor digitado pelo
 * dono (um nome, um CPF) não passa adiante.
 */
export function semValoresOcultos(spec: EspecificacaoNormalizada, fontes: readonly FontePermitida[]): EspecificacaoNormalizada {
  const fonte = fontes.find((f) => f.chave === spec.fonte);
  const limpar = (f: FiltroNormalizado): FiltroNormalizado => (campoDaFonte(fonte, f.campo) ? f : { ...f, valores: [] });
  return {
    ...spec,
    filtros: spec.filtros.map(limpar),
    ...(spec.filtrosDoDetalhe ? { filtrosDoDetalhe: spec.filtrosDoDetalhe.map(limpar) } : {}),
    totalizadores: spec.totalizadores.map((t) => ({ ...t, condicoes: t.condicoes.map(limpar) })),
  };
}

/** Nome da cópia: "<nome> (cópia)", "<nome> (cópia 2)"..., cortando o nome para caber no limite. */
export function nomeDaCopia(nome: string, n: number): string {
  const sufixo = n === 1 ? ' (cópia)' : ` (cópia ${n})`;
  return `${nome.slice(0, LIMITES_RELATORIO.nomeModelo - sufixo.length).trimEnd()}${sufixo}`;
}

@Injectable()
export class ModelosRelatorios {
  constructor(
    private readonly validacao: ValidacaoRelatorios,
    private readonly audit: AuditService,
  ) {}

  /** Os meus e os compartilhados (escopo), com busca por nome, descrição e dono, em ordem de nome. */
  async listar(ctx: RequestContext, q: { busca?: string; escopo?: 'meus' | 'compartilhados' | 'todos'; fonte?: FonteRelatorio }): Promise<ListaModelosRelatorio> {
    const eu = ctx.session.userId;
    const escopo = q.escopo ?? 'todos';
    const visiveis = escopo === 'meus' ? { ownerId: eu } : escopo === 'compartilhados' ? { shared: true } : { OR: [{ ownerId: eu }, { shared: true }] };
    const linhas = await ctx.db.reportModel.findMany({ where: { ...visiveis, ...(q.fonte ? { source: q.fonte } : {}) } });
    const nomes = await this.nomes(ctx, linhas);
    const leitor = this.leitor(ctx);
    const itens = linhas.map((m) => this.resumo(ctx, m, nomes, leitor)).filter((m) => correspondeBusca([m.nome, m.descricao, m.dono.nome], q.busca ?? ''));
    itens.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.id.localeCompare(b.id));
    return { itens };
  }

  async ler(ctx: RequestContext, id: string): Promise<ModeloRelatorio> {
    return this.completo(ctx, await this.visivel(ctx, id));
  }

  /**
   * O modelo que o usuário vê: o dele ou um compartilhado. O de outra pessoa não compartilhado (e o que não existe):
   * 404 MODELO_NAO_ENCONTRADO, sem dizer qual dos dois.
   */
  async visivel(ctx: RequestContext, id: string): Promise<LinhaModelo> {
    const m = UUID.test(id) ? await ctx.db.reportModel.findUnique({ where: { id } }) : null;
    if (!m || (m.ownerId !== ctx.session.userId && !m.shared)) throw erroRelatorio('MODELO_NAO_ENCONTRADO');
    return m;
  }

  async criar(ctx: RequestContext, body: PedidoCriarModelo): Promise<ModeloRelatorio> {
    if (body.compartilhado && !permissoesDe(ctx).includes('relatorios.compartilhar')) throw forbidden('Seu papel não pode compartilhar modelos com a instituição.');
    const { spec } = await this.validacao.validar(ctx, body.especificacao, { origem: 'MODELO', relatorioId: null, modeloId: null }, catalogoDoUsuario(ctx), hojeDe(ctx));
    const agora = new Date();
    const id = uuidv7();
    const criado = await this.gravarComNome(() =>
      ctx.db.$transaction(async (tx) => {
        await this.nomeLivre(tx, ctx.session.userId, body.nome);
        const m = await tx.reportModel.create({
          data: {
            id,
            ownerId: ctx.session.userId,
            name: body.nome,
            nameKey: chaveDeBusca(body.nome),
            description: textoOuNulo(body.descricao),
            source: spec.fonte,
            spec: json(spec),
            shared: body.compartilhado ?? false,
            version: 1,
            createdAt: agora,
            updatedAt: agora,
            updatedBy: ctx.session.userId,
          },
        });
        await this.auditar(ctx, tx, ACOES_AUDITORIA_RELATORIO.modeloCriar, m, { duplicadoDe: null, donoId: null });
        return m;
      }),
    );
    return this.completo(ctx, criado);
  }

  async alterar(ctx: RequestContext, id: string, body: PedidoAlterarModelo): Promise<ModeloRelatorio> {
    const atual = await this.doDono(ctx, id);
    if (atual.version !== body.versao) throw erroRelatorio('MODELO_ALTERADO', { versao: atual.version });
    const spec = body.especificacao === undefined ? null : (await this.validacao.validar(ctx, body.especificacao, { origem: 'MODELO', relatorioId: null, modeloId: id }, catalogoDoUsuario(ctx), hojeDe(ctx))).spec;
    const alterado = await this.gravarComNome(() =>
      ctx.db.$transaction(async (tx) => {
        if (body.nome !== undefined && chaveDeBusca(body.nome) !== atual.nameKey) await this.nomeLivre(tx, ctx.session.userId, body.nome);
        const n = await tx.reportModel.updateMany({
          where: { id, version: body.versao },
          data: {
            ...(body.nome !== undefined ? { name: body.nome, nameKey: chaveDeBusca(body.nome) } : {}),
            ...(body.descricao !== undefined ? { description: textoOuNulo(body.descricao) } : {}),
            ...(spec ? { spec: json(spec), source: spec.fonte } : {}),
            version: { increment: 1 },
            updatedAt: new Date(),
            updatedBy: ctx.session.userId,
          },
        });
        if (n.count === 0) throw erroRelatorio('MODELO_ALTERADO');
        const m = await tx.reportModel.findUniqueOrThrow({ where: { id } });
        await this.auditar(ctx, tx, ACOES_AUDITORIA_RELATORIO.modeloAlterar, m, { duplicadoDe: null, donoId: null });
        return m;
      }),
    );
    return this.completo(ctx, alterado);
  }

  /**
   * Cópia de um modelo visível: do usuário, não compartilhada, com o nome dado ou "<nome> (cópia)" (o primeiro livre).
   * O modelo com fonte ou campo que o papel não vê não se copia (403, como a execução): a cópia traria os valores que
   * ele não pode ver.
   */
  async duplicar(ctx: RequestContext, id: string, body: PedidoDuplicarModelo): Promise<ModeloRelatorio> {
    const origem = await this.visivel(ctx, id);
    const spec = especificacaoDe(origem);
    const v = validarEspecificacao(spec, catalogoDoUsuario(ctx), { hoje: hojeDe(ctx), chaves: chavesDoCatalogo(ctx) });
    if (!v.ok && erroDaValidacao(v.erros).status === 403) await this.validacao.validar(ctx, spec, { origem: 'MODELO', relatorioId: null, modeloId: id }, catalogoDoUsuario(ctx), hojeDe(ctx));
    const agora = new Date();
    const novoId = uuidv7();
    const copia = await this.gravarComNome(() =>
      ctx.db.$transaction(async (tx) => {
        let nome = body.nome?.trim() ?? '';
        if (nome) await this.nomeLivre(tx, ctx.session.userId, nome);
        else {
          const usados = new Set((await tx.reportModel.findMany({ where: { ownerId: ctx.session.userId }, select: { nameKey: true } })).map((m) => m.nameKey));
          for (let n = 1; !nome || usados.has(chaveDeBusca(nome)); n++) nome = nomeDaCopia(origem.name, n);
        }
        const m = await tx.reportModel.create({
          data: {
            id: novoId,
            ownerId: ctx.session.userId,
            name: nome,
            nameKey: chaveDeBusca(nome),
            description: origem.description,
            source: origem.source,
            spec: json(spec),
            shared: false,
            version: 1,
            createdAt: agora,
            updatedAt: agora,
            updatedBy: ctx.session.userId,
          },
        });
        await this.auditar(ctx, tx, ACOES_AUDITORIA_RELATORIO.modeloDuplicar, m, { duplicadoDe: origem.id, donoId: null });
        return m;
      }),
    );
    return this.completo(ctx, copia);
  }

  /**
   * Compartilhar (o próprio) ou tirar do compartilhamento (o próprio ou o compartilhado de outra pessoa). Compartilhar o
   * de outra pessoa: 403 MODELO_SEM_ACESSO. Pedido que não muda nada responde o modelo como está.
   */
  async compartilhar(ctx: RequestContext, id: string, body: PedidoCompartilharModelo): Promise<ModeloRelatorio> {
    const atual = await this.visivel(ctx, id);
    const meu = atual.ownerId === ctx.session.userId;
    if (!meu && body.compartilhado) throw erroRelatorio('MODELO_SEM_ACESSO');
    if (body.versao != null && body.versao !== atual.version) throw erroRelatorio('MODELO_ALTERADO', { versao: atual.version });
    if (atual.shared === body.compartilhado) return this.completo(ctx, atual);
    const alterado = await ctx.db.$transaction(async (tx) => {
      const n = await tx.reportModel.updateMany({
        where: { id, version: atual.version },
        data: { shared: body.compartilhado, version: { increment: 1 }, updatedAt: new Date(), updatedBy: ctx.session.userId },
      });
      if (n.count === 0) throw erroRelatorio('MODELO_ALTERADO');
      const m = await tx.reportModel.findUniqueOrThrow({ where: { id } });
      await this.auditar(ctx, tx, ACOES_AUDITORIA_RELATORIO.modeloCompartilhar, m, { duplicadoDe: null, donoId: meu ? null : m.ownerId });
      return m;
    });
    return this.completo(ctx, alterado);
  }

  /** Exclusão física: o dono, ou quem tem relatorios.compartilhar no compartilhado de outra pessoa. */
  async excluir(ctx: RequestContext, id: string): Promise<void> {
    const atual = await this.visivel(ctx, id);
    const meu = atual.ownerId === ctx.session.userId;
    if (!meu && !permissoesDe(ctx).includes('relatorios.compartilhar')) throw erroRelatorio('MODELO_SEM_ACESSO');
    await ctx.db.$transaction(async (tx) => {
      const n = await tx.reportModel.deleteMany({ where: { id, version: atual.version } });
      if (n.count === 0) throw erroRelatorio('MODELO_ALTERADO');
      await this.auditar(ctx, tx, ACOES_AUDITORIA_RELATORIO.modeloExcluir, atual, { duplicadoDe: null, donoId: meu ? null : atual.ownerId });
    });
  }

  /** O modelo que o usuário pode alterar: o dele (o compartilhado de outra pessoa: 403; o que ele não vê: 404). */
  private async doDono(ctx: RequestContext, id: string): Promise<LinhaModelo> {
    const m = await this.visivel(ctx, id);
    if (m.ownerId !== ctx.session.userId) throw erroRelatorio('MODELO_SEM_ACESSO');
    return m;
  }

  /** Nome livre entre os modelos do dono (sem acento e sem caixa): senão 409 MODELO_NOME_DUPLICADO. */
  private async nomeLivre(tx: Tx, dono: string, nome: string) {
    const existe = await tx.reportModel.findFirst({ where: { ownerId: dono, nameKey: chaveDeBusca(nome) }, select: { id: true } });
    if (existe) throw erroRelatorio('MODELO_NOME_DUPLICADO');
  }

  /** A gravação que perdeu a corrida pelo nome (a restrição única) também responde 409 MODELO_NOME_DUPLICADO. */
  private async gravarComNome<T>(gravar: () => Promise<T>): Promise<T> {
    try {
      return await gravar();
    } catch (e) {
      if (!(e instanceof DomainError) && ehNomeRepetido(e)) throw erroRelatorio('MODELO_NOME_DUPLICADO');
      throw e;
    }
  }

  private auditar(ctx: RequestContext, tx: Tx, action: string, m: LinhaModelo, extra: Pick<ModeloAuditoriaRelatorio, 'duplicadoDe' | 'donoId'>) {
    const payload: ModeloAuditoriaRelatorio = {
      modeloId: m.id,
      nome: m.name,
      fonte: m.source as FonteRelatorio,
      compartilhado: m.shared,
      versao: m.version,
      especificacaoHash: hashDe(especificacaoDe(m)),
      ...extra,
    };
    return this.audit.record(ctx, tx, { action, entityType: 'ReportModel', entityId: m.id, payload });
  }

  private leitor(ctx: RequestContext): Leitor {
    return { fontes: catalogoDoUsuario(ctx), hoje: hojeDe(ctx), chaves: chavesDoCatalogo(ctx) };
  }

  /** Nome de cada dono e de quem alterou por último. */
  private async nomes(ctx: RequestContext, linhas: readonly LinhaModelo[]): Promise<Map<string, string>> {
    const ids = [...new Set(linhas.flatMap((m) => [m.ownerId, ...(m.updatedBy ? [m.updatedBy] : [])]))];
    if (ids.length === 0) return new Map();
    const usuarios = await ctx.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, socialName: true } });
    return new Map(usuarios.map((u) => [u.id, u.socialName ?? u.name]));
  }

  private resumo(ctx: RequestContext, m: LinhaModelo, nomes: Map<string, string>, leitor: Leitor): ResumoModeloRelatorio {
    const spec = especificacaoDe(m);
    const v = validarEspecificacao(spec, leitor.fontes, { hoje: leitor.hoje, chaves: leitor.chaves });
    return {
      id: m.id,
      nome: m.name,
      descricao: m.description,
      fonte: m.source as FonteRelatorio,
      modo: spec.modo,
      compartilhado: m.shared,
      dono: { id: m.ownerId, nome: nomes.get(m.ownerId) ?? 'Usuário removido' },
      meu: m.ownerId === ctx.session.userId,
      versao: m.version,
      alteradoEm: m.updatedAt.toISOString(),
      disponivel: v.ok,
      motivo: v.ok ? null : mensagemDosErros(v.erros),
      impedimento: v.ok ? null : erroDaValidacao(v.erros).status === 403 ? 'acesso' : 'ajuste',
    };
  }

  private async completo(ctx: RequestContext, m: LinhaModelo): Promise<ModeloRelatorio> {
    const nomes = await this.nomes(ctx, [m]);
    const leitor = this.leitor(ctx);
    const spec = especificacaoDe(m);
    return {
      ...this.resumo(ctx, m, nomes, leitor),
      especificacao: m.ownerId === ctx.session.userId ? spec : semValoresOcultos(spec, leitor.fontes),
      criadoEm: m.createdAt.toISOString(),
      alteradoPor: m.updatedBy ? { id: m.updatedBy, nome: nomes.get(m.updatedBy) ?? 'Usuário removido' } : null,
    };
  }
}
