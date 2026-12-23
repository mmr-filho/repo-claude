import { Injectable, Logger } from '@nestjs/common';
import { canonicalJson, sha256, type TenantPrisma } from '@omnisaude/database';
import { cboLabel } from '@omnisaude/shared';
import {
  ACOES_AUDITORIA_RELATORIO,
  aplicarFormulario,
  chaveDeBusca,
  colunasDoResultado,
  correspondeBusca,
  descreverFiltros,
  descreverFormulario,
  FORMATOS_EXPORTACAO,
  fontesDesligadas,
  LIMITES_RELATORIO,
  LISTA_FORMATOS_EXPORTACAO,
  layoutPadrao,
  nomeArquivoRelatorio,
  resolverPeriodo,
  resumoParaAuditoria,
  semCamposOpcionais,
  situacaoDoFixo,
  TAMANHO_PAGINA_HISTORICO,
  TAMANHO_PAGINA_RELATORIO,
  TEMPO_LIMITE_RELATORIO_MS,
  TETO_LINHAS_RELATORIO,
  totalizadoresDoResultado,
  validarFormulario,
  valoresIniciaisFormulario,
  VERSAO_ESPECIFICACAO,
  type AcaoExecucao,
  type ColunaResultado,
  type DefinicaoRelatorioFixo,
  type DetalheRelatorioFixo,
  type EspecificacaoNormalizada,
  type ExecucaoRelatorio,
  type FontePermitida,
  type FonteRelatorio,
  type FormatoExportacao,
  type HistoricoRelatorios,
  type LayoutRelatorio,
  type ListaOpcoes,
  type ListaRelatoriosFixos,
  type OpcaoLista,
  type OrigemExecucao,
  type PedidoExecutar,
  type PedidoExecutarFixo,
  type PedidoExecutarModelo,
  type PedidoExportar,
  type PedidoExportarFixo,
  type PedidoExportarModelo,
  type PeriodoRelatorio,
  type RespostaCatalogo,
  type RespostaOpcoes,
  type ResultadoRelatorio,
  type ResumoRelatorioFixo,
  type ValorEnumeracao,
  type ValoresFormulario,
} from '@omnisaude/shared/relatorios';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { DomainError } from '../../core/errors';
import { lerLogotipo } from '../admin/logotipo';
import { uuidv7 } from '../migracao/pessoas-banco';
import { catalogoDoUsuario, chavesDoCatalogo, dataHoraLocal, exigirRota, hojeDe, nomeDoUsuario, nomesDasReferencias, permissoesDe, unidadeDaSessao, ValidacaoRelatorios, type QuemPede } from './acesso';
import { EscritorCsv } from './exportacao/csv';
import { EscritorPdf } from './exportacao/pdf';
import type { DadosExportacao, EscritorArquivo } from './exportacao/tipos';
import { EscritorXlsx } from './exportacao/xlsx';
import { RegistroRelatoriosFixos } from './fixos';
import { conferirPedidoIa } from './ia/pedido-ia';
import { ProvedorIaRelatorios } from './ia/provedor';
import { ExecucaoRelatorios } from './execucao';
import { ModelosRelatorios } from './modelos.service';
import { erroRelatorio, MotorRelatorios, type EntradaMotor, type ResumoRelatorio } from './motor';

/**
 * Relatórios (docs/RELATORIOS.md): o catálogo do usuário, as listas de opções no escopo dele, a execução e a exportação
 * (avulsa, de modelo e de relatório fixo), o histórico do próprio usuário e a lista dos fixos. Toda execução e toda
 * exportação, com sucesso ou não, grava report_runs e a trilha na mesma transação, depois de rodar; a especificação
 * recusada por acesso (403) grava só a trilha; a inválida (400) não grava nada.
 */

/** Tudo o que a execução e a exportação precisam, já validado. */
interface Preparada {
  spec: EspecificacaoNormalizada;
  avisos: string[];
  fonte: FontePermitida;
  quem: QuemPede;
  titulo: string;
  layout: LayoutRelatorio;
  filtrosDescritos: string[];
  /** Relatório fixo (AG): o layout e os filtros do formulário. */
  fixo: boolean;
  hoje: string;
  periodo: { de: string; ate: string } | null;
  /** Os tipos de vaga do cadastro da instituição, para a enumeração aberta sair pelo nome (vazio na fonte sem ela). */
  tiposDaInstituicao: ValorEnumeracao[];
}

/** O arquivo da exportação, com o que vai nos cabeçalhos da resposta. */
export interface ArquivoRelatorio {
  conteudo: Buffer;
  nome: string;
  tipo: string;
  linhas: number;
  execucaoId: string;
}

/** O que a execução apurou, para report_runs e a trilha. */
interface Apurado {
  execucaoId: string;
  acao: AcaoExecucao;
  formato: FormatoExportacao | null;
  pagina: number | null;
  linhas: number | null;
  truncado: boolean;
  ok: boolean;
  erro: string | null;
  ms: number;
}

const json = (v: unknown) => v as TenantPrisma.InputJsonValue;
const dataDoBanco = (d: string) => new Date(`${d}T00:00:00.000Z`);

function novoEscritor(formato: FormatoExportacao, dados: DadosExportacao): EscritorArquivo {
  if (formato === 'csv') return new EscritorCsv(dados);
  if (formato === 'xlsx') return new EscritorXlsx(dados);
  return new EscritorPdf(dados);
}

/** Quem pede a execução avulsa: a origem do pedido (AVULSO ou IA) e, na IA, o pedido à IA que montou a especificação. */
const quemAvulso = (body: PedidoExecutar | PedidoExportar): QuemPede => ({
  origem: body.origem ?? 'AVULSO',
  relatorioId: null,
  modeloId: null,
  ...(body.pedidoIa ? { pedidoIa: body.pedidoIa } : {}),
});

/** Valores dos campos do formulário (as listas), para dar nome aos ids. */
const textosDoFormulario = (valores: ValoresFormulario) => Object.values(valores).flatMap((v) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []));

@Injectable()
export class RelatoriosService {
  private readonly logger = new Logger('Relatorios');

  constructor(
    private readonly motor: MotorRelatorios,
    private readonly validacao: ValidacaoRelatorios,
    private readonly modelos: ModelosRelatorios,
    private readonly fixos: RegistroRelatoriosFixos,
    private readonly audit: AuditService,
    private readonly provedorIa: ProvedorIaRelatorios,
    private readonly execucao: ExecucaoRelatorios,
  ) {}

  // ─── Catálogo e opções ──────────────────────────────────────────────────────

  async catalogo(ctx: RequestContext): Promise<RespostaCatalogo> {
    const perms = permissoesDe(ctx);
    const chaves = chavesDoCatalogo(ctx);
    const exportar = perms.includes('relatorios.exportar');
    return {
      versao: VERSAO_ESPECIFICACAO,
      hoje: hojeDe(ctx),
      fusoHorario: ctx.tenant.timeZone,
      instituicao: ctx.tenant.name,
      unidade: await unidadeDaSessao(ctx),
      fontes: catalogoDoUsuario(ctx),
      fontesDesligadas: fontesDesligadas(perms, chaves),
      chaves,
      formatos: exportar ? [...LISTA_FORMATOS_EXPORTACAO] : [],
      pode: { personalizar: perms.includes('relatorios.personalizar'), compartilhar: perms.includes('relatorios.compartilhar'), exportar, rede: perms.includes('relatorios.rede') },
      tetos: TETO_LINHAS_RELATORIO,
      tamanhoPagina: TAMANHO_PAGINA_RELATORIO,
      limites: LIMITES_RELATORIO,
      ia: this.provedorIa.disponibilidade(ctx),
    };
  }

  /**
   * Opções de uma lista (o valor é o id; no tipo de vaga, o código), só no escopo do usuário: a rede quando uma das fontes
   * dele que usam a lista é da rede; senão a unidade da sessão (a própria unidade, as agendas dela e quem está lotado
   * nela). As unidades solicitantes e os tipos de vaga não limitam o escopo (a linha já é da unidade realizadora): vêm
   * todos, como na marcação da agenda. Sem fonte que use a lista, nada.
   */
  async opcoes(ctx: RequestContext, lista: ListaOpcoes, q: { busca?: string; limite?: number }): Promise<RespostaOpcoes> {
    const fontes = catalogoDoUsuario(ctx).filter((f) => f.campos.some((c) => c.lista === lista));
    if (fontes.length === 0) return { itens: [] };
    const unidade = fontes.some((f) => f.escopo === 'rede') ? null : ctx.session.unitId;
    const itens = await this.itensDaLista(ctx, lista, unidade);
    const achados = itens.filter((i) => correspondeBusca([i.rotulo, i.detalhe], q.busca ?? ''));
    achados.sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR') || (a.detalhe ?? '').localeCompare(b.detalhe ?? '', 'pt-BR'));
    return { itens: achados.slice(0, q.limite ?? 50) };
  }

  /**
   * Os itens de uma lista, na unidade dada (null: a rede). A IA de relatórios usa as unidades, as unidades solicitantes e
   * os tipos de vaga na mensagem ao modelo (nunca as listas de pessoas).
   */
  async itensDaLista(ctx: RequestContext, lista: ListaOpcoes, unidade: string | null): Promise<OpcaoLista[]> {
    const juntar = (partes: (string | null | undefined)[]) => partes.filter(Boolean).join(' · ') || null;
    const distintos = (textos: string[]) => [...new Set(textos)].sort((a, b) => a.localeCompare(b, 'pt-BR')).join(', ');
    switch (lista) {
      case 'unidades': {
        // As unidades em operação: a externa (só solicitante) fica de fora, como nas outras listas (docs/AGENDA.md).
        const unidades = await ctx.db.unit.findMany({ where: { external: false, ...(unidade ? { id: unidade } : {}) }, select: { id: true, name: true, cnes: true, active: true } });
        return unidades.map((u) => ({ valor: u.id, rotulo: u.name, detalhe: juntar([`CNES ${u.cnes}`, u.active ? null : 'inativa']) }));
      }
      case 'unidades_solicitantes': {
        const unidades = await ctx.db.unit.findMany({ select: { id: true, name: true, cnes: true, legacyCode: true, external: true, active: true } });
        return unidades.map((u) => ({
          valor: u.id,
          rotulo: u.name,
          detalhe: juntar([u.legacyCode ? `Código ${u.legacyCode}` : null, `CNES ${u.cnes}`, u.external ? 'externa' : null, u.active ? null : 'inativa']),
        }));
      }
      case 'tipos_vaga': {
        const tipos = await ctx.db.slotType.findMany({ select: { code: true, label: true, active: true } });
        return tipos.map((t) => ({ valor: t.code, rotulo: t.label, detalhe: t.active ? null : 'inativo' }));
      }
      case 'agendas': {
        const agendas = await ctx.db.schedule.findMany({
          where: unidade ? { unitId: unidade } : {},
          select: { id: true, name: true, active: true, professionalId: true, unit: { select: { name: true } } },
        });
        const profissionais = await ctx.db.user.findMany({ where: { id: { in: [...new Set(agendas.map((a) => a.professionalId))] } }, select: { id: true, name: true, socialName: true } });
        const nomes = new Map(profissionais.map((p) => [p.id, p.socialName ?? p.name]));
        return agendas.map((a) => ({ valor: a.id, rotulo: a.name, detalhe: juntar([nomes.get(a.professionalId), a.unit.name, a.active ? null : 'inativa']) }));
      }
      case 'profissionais':
      case 'usuarios': {
        // Profissional: quem tem lotação (na unidade, no escopo dela). Usuário: na rede, todos; na unidade, os lotados nela.
        const lotacoes = await ctx.db.userAssignment.findMany({
          where: unidade ? { unitId: unidade } : {},
          select: { userId: true, cbo: true, unit: { select: { name: true } } },
        });
        const porUsuario = new Map<string, { cbos: string[]; unidades: string[] }>();
        for (const l of lotacoes) {
          const u = porUsuario.get(l.userId) ?? { cbos: [], unidades: [] };
          u.cbos.push(cboLabel(l.cbo) ?? `CBO ${l.cbo}`);
          u.unidades.push(l.unit.name);
          porUsuario.set(l.userId, u);
        }
        const usuarios = await ctx.db.user.findMany({
          where: lista === 'usuarios' && !unidade ? {} : { id: { in: [...porUsuario.keys()] } },
          select: { id: true, name: true, socialName: true, active: true },
        });
        return usuarios.map((u) => {
          const l = porUsuario.get(u.id);
          const detalhe = lista === 'profissionais' ? [l && distintos(l.cbos), l && !unidade ? distintos(l.unidades) : null] : [l && !unidade ? distintos(l.unidades) : null];
          return { valor: u.id, rotulo: u.socialName ?? u.name, detalhe: juntar([...detalhe, u.active ? null : 'inativo']) };
        });
      }
    }
  }

  // ─── Execução e exportação ──────────────────────────────────────────────────

  async executar(ctx: RequestContext, body: PedidoExecutar): Promise<ResultadoRelatorio> {
    const p = await this.preparar(ctx, body.especificacao, quemAvulso(body), body.titulo);
    return this.rodar(ctx, p, body.pagina ?? 1);
  }

  async exportar(ctx: RequestContext, body: PedidoExportar): Promise<ArquivoRelatorio> {
    exigirRota(ctx, 'exportar');
    const p = await this.preparar(ctx, body.especificacao, quemAvulso(body), body.titulo);
    return this.baixar(ctx, p, body.formato);
  }

  async executarModelo(ctx: RequestContext, id: string, body: PedidoExecutarModelo): Promise<ResultadoRelatorio> {
    return this.rodar(ctx, await this.prepararModelo(ctx, id, body.periodo), body.pagina ?? 1);
  }

  async exportarModelo(ctx: RequestContext, id: string, body: PedidoExportarModelo): Promise<ArquivoRelatorio> {
    exigirRota(ctx, 'exportarModelo');
    return this.baixar(ctx, await this.prepararModelo(ctx, id, body.periodo), body.formato);
  }

  async executarFixo(ctx: RequestContext, id: string, body: PedidoExecutarFixo): Promise<ResultadoRelatorio> {
    return this.rodar(ctx, await this.prepararFixo(ctx, id, body.valores), body.pagina ?? 1);
  }

  async exportarFixo(ctx: RequestContext, id: string, body: PedidoExportarFixo): Promise<ArquivoRelatorio> {
    exigirRota(ctx, 'exportarFixo');
    return this.baixar(ctx, await this.prepararFixo(ctx, id, body.valores), body.formato);
  }

  /** O modelo visível, com o período do pedido no lugar do dele (o campo do modelo, quando o pedido não diz). */
  private async prepararModelo(ctx: RequestContext, id: string, periodo: PeriodoRelatorio | null | undefined): Promise<Preparada> {
    const m = await this.modelos.visivel(ctx, id);
    const spec = m.spec as unknown as EspecificacaoNormalizada;
    const entrada = periodo ? { ...spec, periodo: { ...periodo, campo: periodo.campo ?? spec.periodo?.campo ?? null } } : spec;
    return this.preparar(ctx, entrada, { origem: 'MODELO', relatorioId: null, modeloId: m.id }, m.name);
  }

  /**
   * Relatório fixo (docs/RELATORIOS.md, "Relatórios fixos"): situação (invisível: 404), formulário (400
   * FORMULARIO_INVALIDO com { campo, mensagem }), especificação com o formulário e sem os campos opcionais que o
   * usuário não vê, validação com o catálogo dele e o layout da definição.
   */
  private async prepararFixo(ctx: RequestContext, id: string, valores: ValoresFormulario): Promise<Preparada> {
    const def = this.definicaoVisivel(ctx, id);
    const erros = validarFormulario(def, valores);
    if (Object.keys(erros).length)
      throw erroRelatorio(
        'FORMULARIO_INVALIDO',
        Object.entries(erros).map(([campo, mensagem]) => ({ campo, mensagem })),
      );
    const doUsuario = catalogoDoUsuario(ctx).find((f) => f.chave === def.especificacao.fonte)!;
    const entrada = semCamposOpcionais(aplicarFormulario(def, valores), doUsuario, def.camposOpcionais);
    return this.preparar(ctx, entrada, { origem: 'FIXO', relatorioId: def.id, modeloId: null }, def.titulo, { def, valores });
  }

  private async preparar(ctx: RequestContext, entrada: unknown, quem: QuemPede, titulo: string | null | undefined, fixo?: { def: DefinicaoRelatorioFixo; valores: ValoresFormulario }): Promise<Preparada> {
    const hoje = hojeDe(ctx);
    const fontes = catalogoDoUsuario(ctx);
    const { spec, avisos } = await this.validacao.validar(ctx, entrada, quem, fontes, hoje);
    // Origem IA: a especificação é a que a IA montou para esta pessoa (400 PEDIDO_IA_INVALIDO, sem gravar, senão).
    if (quem.pedidoIa) await conferirPedidoIa(ctx, quem.pedidoIa, sha256(canonicalJson(spec)));
    const fonte = fontes.find((f) => f.chave === spec.fonte)!;
    const t = titulo?.trim() || fonte.rotulo;
    const filtrosComValor = [...spec.filtros, ...(spec.filtrosDoDetalhe ?? [])];
    const nomes = await nomesDasReferencias(ctx, [...filtrosComValor.flatMap((f) => f.valores), ...(fixo ? textosDoFormulario(fixo.valores) : [])]);
    // O tipo de vaga é enumeração aberta: o da instituição sai pelo nome do cadastro (nos filtros, nas células e nos grupos).
    const tiposDaInstituicao = fonte.campos.some((c) => c.lista === 'tipos_vaga')
      ? (await ctx.db.slotType.findMany({ select: { code: true, label: true }, orderBy: { code: 'asc' } })).map((t) => ({ valor: t.code, rotulo: t.label }))
      : [];
    for (const t of tiposDaInstituicao) nomes[t.valor] ??= t.rotulo;
    const periodo = spec.periodo ? resolverPeriodo(spec.periodo, hoje) : null;
    return {
      spec,
      avisos,
      fonte,
      quem,
      titulo: t,
      layout: fixo ? fixo.def.layout : layoutPadrao(spec, t),
      filtrosDescritos: fixo ? descreverFormulario(fixo.def, fixo.valores, { hoje, nomes }) : descreverFiltros(spec, { hoje, nomes }),
      fixo: !!fixo,
      hoje,
      periodo: periodo ? { de: periodo.de, ate: periodo.ate } : null,
      tiposDaInstituicao,
    };
  }

  /**
   * As colunas do resultado, com os tipos de vaga da instituição na enumeração aberta que lê o cadastro (a célula e o
   * grupo saem pelo nome). O construtor junta os mesmos (da lista de opções) para o aviso das colunas no PDF.
   */
  private colunas(p: Preparada): ColunaResultado[] {
    return colunasDoResultado(p.spec, { tipos_vaga: p.tiposDaInstituicao });
  }

  private entrada(ctx: RequestContext, p: Preparada): EntradaMotor {
    const escopo = { tipo: p.fonte.escopo, unidadeId: p.fonte.escopo === 'unidade' ? ctx.session.unitId : null };
    return { tenantId: ctx.tenant.id, spec: p.spec, contexto: { fuso: ctx.tenant.timeZone, hoje: p.hoje, escopo, periodo: p.periodo } };
  }

  /** A página da tela (as linhas da página; os grupos que a tocam e os totais, de todas as linhas). */
  private async rodar(ctx: RequestContext, p: Preparada, pagina: number): Promise<ResultadoRelatorio> {
    const inicio = Date.now();
    const execucaoId = uuidv7();
    const base = { execucaoId, acao: 'EXECUTAR' as const, formato: null, pagina };
    let r: Awaited<ReturnType<MotorRelatorios['pagina']>>;
    try {
      r = await this.motor.pagina(this.entrada(ctx, p), pagina);
    } catch (e) {
      throw await this.falhou(ctx, p, base, inicio, e);
    }
    const ms = Date.now() - inicio;
    await this.registrar(ctx, p, { ...base, linhas: r.totalLinhas, truncado: r.truncado, ok: true, erro: null, ms });
    return {
      execucaoId,
      titulo: p.titulo,
      especificacao: p.spec,
      periodo: p.periodo,
      escopo: { tipo: p.fonte.escopo, unidade: p.fonte.escopo === 'unidade' ? await unidadeDaSessao(ctx) : null },
      colunas: this.colunas(p),
      totalizadores: totalizadoresDoResultado(p.spec),
      linhas: r.linhas,
      pagina,
      tamanhoPagina: TAMANHO_PAGINA_RELATORIO,
      totalLinhas: r.totalLinhas,
      paginas: r.paginas,
      truncado: r.truncado,
      grupos: r.grupos,
      totalGeral: r.totalGeral,
      filtrosDescritos: p.filtrosDescritos,
      layout: p.layout,
      avisos: p.avisos,
      geradoEm: new Date(inicio).toISOString(),
      ms,
    };
  }

  /**
   * O arquivo inteiro (até o teto do formato), com as linhas em lotes do cursor. O PDF tem a vez do processo inteiro
   * (`vezDoArquivo`): pega antes da consulta e solta com o arquivo pronto; a espera conta no tempo da exportação, contado
   * desde a chegada.
   */
  private async baixar(ctx: RequestContext, p: Preparada, formato: FormatoExportacao): Promise<ArquivoRelatorio> {
    const inicio = Date.now();
    const prazo = inicio + TEMPO_LIMITE_RELATORIO_MS.exportacao;
    const execucaoId = uuidv7();
    const base = { execucaoId, acao: 'EXPORTAR' as const, formato, pagina: null };
    let resumo: ResumoRelatorio;
    let conteudo: Buffer;
    try {
      const escritor = novoEscritor(formato, await this.dadosDoArquivo(ctx, p, new Date(inicio), formato));
      [resumo, conteudo] = await this.execucao.vezDoArquivo(formato, prazo, async () => {
        const r = await this.motor.exportar(this.entrada(ctx, p), formato, escritor, prazo);
        return [r, await escritor.arquivo()] as const;
      });
    } catch (e) {
      throw await this.falhou(ctx, p, base, inicio, e);
    }
    const ms = Date.now() - inicio;
    await this.registrar(ctx, p, { ...base, linhas: resumo.totalLinhas, truncado: false, ok: true, erro: null, ms });
    return { conteudo, nome: nomeArquivoRelatorio(p.titulo, formato, p.hoje), tipo: FORMATOS_EXPORTACAO[formato].tipoConteudo, linhas: resumo.totalLinhas, execucaoId };
  }

  /** O cabeçalho do arquivo; no PDF, também o logotipo da instituição (docs/RELATORIOS.md, decisão 104). */
  private async dadosDoArquivo(ctx: RequestContext, p: Preparada, geradoEm: Date, formato: FormatoExportacao): Promise<DadosExportacao> {
    const logotipo = formato === 'pdf' ? await lerLogotipo(ctx.db) : null;
    return {
      instituicao: ctx.tenant.name,
      titulo: p.titulo,
      spec: p.spec,
      colunas: this.colunas(p),
      totalizadores: totalizadoresDoResultado(p.spec),
      layout: p.layout,
      filtrosDescritos: p.filtrosDescritos,
      escopo: p.fonte.escopo === 'rede' ? 'Rede' : `Unidade: ${(await unidadeDaSessao(ctx)).nome}`,
      geradoEm: dataHoraLocal(geradoEm, ctx.tenant.timeZone),
      usuario: await nomeDoUsuario(ctx),
      fixo: p.fixo,
      logotipo: logotipo && { ...logotipo, aoFalhar: (e) => this.logger.warn(`O PDF do relatório saiu sem o logotipo da instituição (o pdf-lib não o abriu): ${e instanceof Error ? e.message : String(e)}`) },
    };
  }

  /**
   * A execução que não deu certo também vai para report_runs e para a trilha, com o código do erro (o que não é erro
   * de relatório vira CONSULTA_FALHOU, com o detalhe só no log). Devolve o erro a responder; se o registro falha, o
   * genérico, sem os detalhes (como no caminho certo: o que a consulta apurou não sai sem ficar registrado).
   */
  private async falhou(ctx: RequestContext, p: Preparada, base: Pick<Apurado, 'execucaoId' | 'acao' | 'formato' | 'pagina'>, inicio: number, e: unknown): Promise<DomainError> {
    let erro: DomainError;
    if (e instanceof DomainError) erro = e;
    else {
      this.logger.error(`Relatório ${base.execucaoId} falhou: ${e instanceof Error ? e.stack : String(e)}`);
      erro = erroRelatorio('CONSULTA_FALHOU');
    }
    const linhas = erro.code === 'LINHAS_DEMAIS' ? ((erro.details as { linhas?: number } | undefined)?.linhas ?? null) : null;
    try {
      await this.registrar(ctx, p, { ...base, linhas, truncado: false, ok: false, erro: erro.code.slice(0, 40), ms: Date.now() - inicio });
    } catch (falha) {
      this.logger.error(`Não foi possível gravar a execução ${base.execucaoId} que falhou: ${falha instanceof Error ? falha.stack : String(falha)}`);
      return erroRelatorio('CONSULTA_FALHOU');
    }
    return erro;
  }

  /** report_runs e a entrada da trilha (o mesmo conteúdo, `resumoParaAuditoria`), na mesma transação, no primário. */
  private async registrar(ctx: RequestContext, p: Preparada, a: Apurado) {
    const especificacaoHash = sha256(canonicalJson(p.spec));
    const unidadeEscopo = p.fonte.escopo === 'unidade' ? ctx.session.unitId : null;
    const payload = resumoParaAuditoria(p.spec, {
      execucaoId: a.execucaoId,
      acao: a.acao,
      origem: p.quem.origem,
      relatorioId: p.quem.relatorioId,
      modeloId: p.quem.modeloId,
      escopo: p.fonte.escopo,
      unidadeEscopo,
      periodo: p.periodo,
      formato: a.formato,
      pagina: a.pagina,
      linhas: a.linhas,
      truncado: a.truncado,
      ok: a.ok,
      erro: a.erro,
      ms: a.ms,
      especificacaoHash,
      ...(p.quem.pedidoIa ? { pedidoIa: p.quem.pedidoIa } : {}),
    });
    await ctx.db.$transaction(async (tx) => {
      await tx.reportRun.create({
        data: {
          id: a.execucaoId,
          userId: ctx.session.userId,
          unitId: ctx.session.unitId,
          role: ctx.session.role,
          action: a.acao,
          origin: p.quem.origem,
          reportId: p.quem.relatorioId,
          modelId: p.quem.modeloId,
          title: p.titulo,
          titleKey: chaveDeBusca(p.titulo),
          source: p.spec.fonte,
          spec: json(p.spec),
          specHash: especificacaoHash,
          periodFrom: p.periodo ? dataDoBanco(p.periodo.de) : null,
          periodTo: p.periodo ? dataDoBanco(p.periodo.ate) : null,
          scope: p.fonte.escopo === 'rede' ? 'REDE' : 'UNIDADE',
          scopeUnitId: unidadeEscopo,
          format: a.formato,
          page: a.pagina,
          rowCount: a.linhas,
          truncated: a.truncado,
          ok: a.ok,
          error: a.erro,
          ms: a.ms,
          auditPayload: json(payload),
        },
      });
      await this.audit.record(ctx, tx, {
        action: a.acao === 'EXECUTAR' ? ACOES_AUDITORIA_RELATORIO.executar : ACOES_AUDITORIA_RELATORIO.exportar,
        entityType: 'ReportRun',
        entityId: a.execucaoId,
        payload,
      });
    });
  }

  // ─── Relatórios fixos ───────────────────────────────────────────────────────

  /** Só os que o usuário pode ver (`situacaoDoFixo`), com a busca no título, código, descrição, categoria e palavras. */
  listarFixos(ctx: RequestContext, q: { busca?: string }): ListaRelatoriosFixos {
    const perms = permissoesDe(ctx);
    const chaves = chavesDoCatalogo(ctx);
    const itens = this.fixos
      .listar()
      .filter((def) => correspondeBusca([def.titulo, def.codigo, def.descricao, def.categoria, ...def.palavrasChave], q.busca ?? ''))
      .flatMap((def) => {
        const s = situacaoDoFixo(def, perms, { chaves });
        return s.visivel ? [this.resumoDoFixo(def, s)] : [];
      });
    itens.sort((a, b) => a.categoria.localeCompare(b.categoria, 'pt-BR') || a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
    return { itens };
  }

  detalheFixo(ctx: RequestContext, id: string): DetalheRelatorioFixo {
    const def = this.definicaoVisivel(ctx, id);
    const s = situacaoDoFixo(def, permissoesDe(ctx), { chaves: chavesDoCatalogo(ctx) });
    return {
      ...this.resumoDoFixo(def, s.visivel ? s : { disponivel: false, motivos: [] }),
      palavrasChave: [...def.palavrasChave],
      formulario: [...def.formulario],
      valoresIniciais: valoresIniciaisFormulario(def, hojeDe(ctx)),
      layout: def.layout,
      especificacao: def.especificacao,
    };
  }

  /** A definição que o usuário vê; a que não existe e a invisível para ele: 404 RELATORIO_NAO_ENCONTRADO. */
  private definicaoVisivel(ctx: RequestContext, id: string): DefinicaoRelatorioFixo {
    const def = this.fixos.buscar(id);
    if (!def || !situacaoDoFixo(def, permissoesDe(ctx), { chaves: chavesDoCatalogo(ctx) }).visivel) throw erroRelatorio('RELATORIO_NAO_ENCONTRADO');
    return def;
  }

  private resumoDoFixo(def: DefinicaoRelatorioFixo, s: { disponivel: boolean; motivos: string[] }): ResumoRelatorioFixo {
    return {
      id: def.id,
      codigo: def.codigo,
      titulo: def.titulo,
      descricao: def.descricao,
      categoria: def.categoria,
      // A definição registrada passou por validarDefinicaoFixa: a fonte é uma das do catálogo.
      fonte: def.especificacao.fonte as FonteRelatorio,
      orientacao: def.layout.orientacao,
      disponivel: s.disponivel,
      motivos: s.motivos,
    };
  }

  // ─── Histórico ──────────────────────────────────────────────────────────────

  /**
   * As execuções (sem a troca de página) e as exportações do próprio usuário, com as que não deram certo, da mais nova
   * para a mais antiga; a busca procura no título (sem acento e sem caixa).
   */
  async historico(ctx: RequestContext, q: { busca?: string; pagina?: number }): Promise<HistoricoRelatorios> {
    const pagina = q.pagina ?? 1;
    const termos = chaveDeBusca(q.busca ?? '')
      .split(' ')
      .filter(Boolean);
    const linhas = await ctx.db.reportRun.findMany({
      where: {
        userId: ctx.session.userId,
        NOT: { action: 'EXECUTAR', page: { gt: 1 } },
        AND: termos.map((t) => ({ titleKey: { contains: t } })),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (pagina - 1) * TAMANHO_PAGINA_HISTORICO,
      take: TAMANHO_PAGINA_HISTORICO + 1,
    });
    const dia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    const itens = linhas.slice(0, TAMANHO_PAGINA_HISTORICO).map(
      (r): ExecucaoRelatorio => ({
        id: r.id,
        em: r.createdAt.toISOString(),
        acao: r.action as AcaoExecucao,
        formato: r.format as FormatoExportacao | null,
        origem: r.origin as OrigemExecucao,
        relatorioId: r.reportId,
        modeloId: r.modelId,
        titulo: r.title,
        fonte: r.source as FonteRelatorio,
        especificacao: r.spec as unknown as EspecificacaoNormalizada,
        periodo: r.periodFrom && r.periodTo ? { de: dia(r.periodFrom)!, ate: dia(r.periodTo)! } : null,
        linhas: r.rowCount,
        truncado: r.truncated,
        ok: r.ok,
        erro: r.error,
        ms: r.ms,
      }),
    );
    return { itens, pagina, temMais: linhas.length > TAMANHO_PAGINA_HISTORICO };
  }
}
