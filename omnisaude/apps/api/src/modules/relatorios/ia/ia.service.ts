import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { montarEspecificacaoComIa, type OpcaoMensagemIa, type ResultadoMontarIa } from '@omnisaude/ai-engine';
import { canonicalJson, sha256, type TenantPrisma } from '@omnisaude/database';
import { fromZonedParts, zonedParts } from '@omnisaude/shared';
import {
  ACOES_AUDITORIA_RELATORIO,
  ERROS_RELATORIO,
  LIMITES_RELATORIO,
  mascararPedido,
  MENSAGENS_IA_INDISPONIVEL,
  retirarMarcadores,
  type EspecificacaoNormalizada,
  type FontePermitida,
  type ListaOpcoes,
  type MascarasIa,
  type PedidoIaAuditoria,
  type PedidoMontarIa,
  type PendenciaRespostaIa,
  type RespostaMontarIa,
  type SituacaoPedidoIa,
} from '@omnisaude/shared/relatorios';
import { AuditService } from '../../../core/audit.service';
import type { RequestContext } from '../../../core/context';
import { DomainError } from '../../../core/errors';
import { uuidv7 } from '../../migracao/pessoas-banco';
import { catalogoDoUsuario, chavesDoCatalogo, hojeDe } from '../acesso';
import { erroRelatorio } from '../motor';
import { RelatoriosService } from '../relatorios.service';
import { ProvedorIaRelatorios } from './provedor';

/**
 * IA que monta a especificação do construtor (docs/RELATORIOS.md, "IA que monta a especificação"; POST
 * /relatorios/ia/montar). O pedido é mascarado (CPF, CNS, telefone e e-mail viram marcadores antes de sair do
 * servidor); o modelo recebe o catálogo do usuário (o esquema), a data, as unidades, os tipos de vaga e o pedido
 * mascarado, nunca linha de dado; a resposta é convertida para a v1, os valores voltam só nos filtros e a especificação
 * passa por `validarEspecificacao` com o catálogo e as opções da API, com o laço de correção e o prazo
 * (`montarEspecificacaoComIa`). A IA não executa nada: a tela revisa e executa pelo caminho de sempre (origem IA e
 * `pedidoIa`). Cada pedido fica em report_ai_requests e na trilha (relatorio.ia_montar, sem o texto), na mesma
 * transação, inclusive o que não montou, o recusado, a falha do provedor e o barrado pelo limite.
 */

/** O pedido mascarado, como fica na tabela e na trilha. */
interface Pedido {
  id: string;
  texto: string;
  hash: string;
  mascaras: MascarasIa;
  inicio: number;
}

/** Como o pedido fechou. */
interface Fechamento {
  situacao: Exclude<SituacaoPedidoIa, 'EM_ANDAMENTO'>;
  tentativas: number;
  modelo: string | null;
  tokens: { entrada: number; saida: number } | null;
  spec: EspecificacaoNormalizada | null;
  erro: string | null;
  detalhe: string | null;
}

/** Barrado pelo limite: qual, o máximo e quando volta a valer. */
interface Barrado {
  limite: 'usuario' | 'instituicao';
  maximo: number;
  tenteDeNovoEm: Date;
}

const json = (v: unknown) => v as TenantPrisma.InputJsonValue;
const UMA_HORA_MS = 3_600_000;

/** O código de erro de cada situação que não montou (o registro e a trilha guardam). */
const ERRO_DA_SITUACAO: Partial<Record<SituacaoPedidoIa, string>> = {
  NAO_MONTOU: 'IA_NAO_MONTOU',
  RECUSADO: 'IA_RECUSOU',
  INDISPONIVEL: 'IA_INDISPONIVEL',
  DEMOROU: 'IA_DEMOROU',
  LIMITE: 'LIMITE_IA',
  FALHOU: 'ERRO_INTERNO',
};

/** Caractere de controle (menos a quebra de linha e a tabulação): o text e o jsonb do Postgres não aceitam o NUL. */
const CONTROLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

/** Texto do modelo que volta à tela: sem marcador (vira [CPF], [CNS]...), sem caractere de controle e no tamanho. */
function textoDoModelo(texto: string | null | undefined, maximo: number, umaLinha = false): string {
  const limpo = retirarMarcadores(texto ?? '').replace(CONTROLE, '');
  return (umaLinha ? limpo.replace(/\s+/g, ' ') : limpo).trim().slice(0, maximo).trim();
}

/**
 * O detalhe técnico do registro (os erros da conferência, que citam a chave que o modelo escreveu, ou a mensagem do
 * provedor): sem caractere de controle e com a máscara passada de novo (nenhum CPF, CNS, telefone ou e-mail fica nele).
 */
const detalheTecnico = (texto: string | null) => (texto ? mascararPedido(texto.replace(CONTROLE, ' ')).texto.slice(0, 500) : null);

const hora = (d: Date, fuso: string) => {
  const p = zonedParts(d, fuso);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};

@Injectable()
export class IaRelatoriosService {
  private readonly logger = new Logger('IaRelatorios');

  constructor(
    private readonly provedor: ProvedorIaRelatorios,
    private readonly relatorios: RelatoriosService,
    private readonly audit: AuditService,
  ) {}

  async montar(ctx: RequestContext, body: PedidoMontarIa): Promise<RespostaMontarIa> {
    // A chave da instituição e o provedor vêm antes de tudo: sem eles, nada sai do servidor nem é gravado.
    if (ctx.tenant.settings.iaRelatoriosEnabled !== true) throw erroRelatorio('IA_DESATIVADA');
    const llm = this.provedor.cliente;
    if (!llm) throw new DomainError('IA_INDISPONIVEL', MENSAGENS_IA_INDISPONIVEL.SEM_PROVEDOR, ERROS_RELATORIO.IA_INDISPONIVEL.status, { motivo: 'SEM_PROVEDOR' });

    const inicio = Date.now();
    const mascarado = mascararPedido(body.pedido);
    const fontes = catalogoDoUsuario(ctx);
    const listas = await this.listas(ctx, fontes);
    const pedido: Pedido = { id: uuidv7(), texto: mascarado.texto, hash: sha256(mascarado.texto), mascaras: mascarado.mascaras, inicio };
    await this.reservar(ctx, pedido);

    let r: ResultadoMontarIa;
    try {
      r = await montarEspecificacaoComIa({
        llm,
        fontes,
        chaves: chavesDoCatalogo(ctx),
        hoje: hojeDe(ctx),
        fuso: ctx.tenant.timeZone,
        ...listas,
        pedido: { texto: mascarado.texto, substituicoes: mascarado.substituicoes },
        prazoMs: this.provedor.prazoMs,
      });
    } catch (e) {
      // Erro nosso (não do modelo, que vira situação): o pedido fecha como FALHOU, e o erro segue (500).
      this.logger.error(`Pedido à IA ${pedido.id} falhou: ${e instanceof Error ? e.stack : String(e)}`);
      await this.fecharOuFalhar(ctx, pedido, {
        situacao: 'FALHOU',
        tentativas: 0,
        modelo: null,
        tokens: null,
        spec: null,
        erro: ERRO_DA_SITUACAO.FALHOU!,
        detalhe: detalheTecnico(e instanceof Error ? e.message : String(e)),
      });
      throw e;
    }
    if (r.erro && r.situacao !== 'NAO_MONTOU') this.logger.warn(`Pedido à IA ${pedido.id}: ${r.situacao} (${r.erro})`);

    const detalhe = r.situacao === 'NAO_MONTOU' ? r.erros.map((e) => `${e.caminho || 'resposta'} [${e.codigo}]: ${e.mensagem}`).join('; ') : r.erro;
    await this.fecharOuFalhar(ctx, pedido, {
      situacao: r.situacao,
      tentativas: r.tentativas,
      modelo: r.modelo,
      tokens: r.modelo ? r.tokens : null,
      spec: r.especificacao,
      erro: ERRO_DA_SITUACAO[r.situacao] ?? null,
      detalhe: detalheTecnico(detalhe),
    });

    switch (r.situacao) {
      case 'NAO_MONTOU':
        throw erroRelatorio('IA_NAO_MONTOU', { pedidoId: pedido.id, tentativas: r.tentativas, erros: r.erros });
      case 'RECUSADO':
        throw erroRelatorio('IA_RECUSOU', { pedidoId: pedido.id });
      case 'INDISPONIVEL':
        throw erroRelatorio('IA_INDISPONIVEL', { motivo: 'PROVEDOR', pedidoId: pedido.id });
      case 'DEMOROU':
        throw erroRelatorio('IA_DEMOROU', { pedidoId: pedido.id });
      default:
        return this.resposta(pedido, r, fontes);
    }
  }

  /**
   * As listas que vão na mensagem, só as que o catálogo do usuário usa: as unidades no escopo dele (a rede quando uma das
   * fontes dele que usam a lista é da rede; senão a unidade da sessão), as unidades solicitantes e os tipos de vaga. Nunca
   * profissionais, usuários nem agendas (nomes de pessoas): o filtro por eles volta como pendência.
   */
  private async listas(ctx: RequestContext, fontes: readonly FontePermitida[]) {
    const opcoes = async (lista: ListaOpcoes): Promise<OpcaoMensagemIa[] | undefined> => {
      const usam = fontes.filter((f) => f.campos.some((c) => c.lista === lista));
      if (usam.length === 0) return undefined;
      const itens = await this.relatorios.itensDaLista(ctx, lista, usam.some((f) => f.escopo === 'rede') ? null : ctx.session.unitId);
      itens.sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR') || a.valor.localeCompare(b.valor));
      return itens.map((i) => ({ valor: i.valor, rotulo: i.rotulo, detalhe: i.detalhe }));
    };
    return { unidades: await opcoes('unidades'), unidadesSolicitantes: await opcoes('unidades_solicitantes'), tiposVaga: await opcoes('tipos_vaga') };
  }

  /**
   * Os limites e a reserva, numa transação com a trava dos pedidos da instituição (cada uma tem o próprio banco): o
   * usuário, até porUsuarioPorHora na última hora; a instituição, até porInstituicaoPorDia no dia (do fuso dela). Contam
   * todos os pedidos, menos os barrados. Dentro do limite, a linha entra EM_ANDAMENTO (já conta para o pedido seguinte);
   * fora, entra LIMITE, com a trilha, e a resposta é 429 LIMITE_IA com quando tentar de novo.
   */
  private async reservar(ctx: RequestContext, pedido: Pedido): Promise<void> {
    const agora = new Date();
    const fuso = ctx.tenant.timeZone;
    const { porUsuarioPorHora, porInstituicaoPorDia } = LIMITES_RELATORIO.ia;
    const p = zonedParts(agora, fuso);
    const inicioDoDia = fromZonedParts({ year: p.year, month: p.month, day: p.day, hour: 0, minute: 0, second: 0 }, fuso);
    const amanha = fromZonedParts({ year: p.year, month: p.month, day: p.day + 1, hour: 0, minute: 0, second: 0 }, fuso);
    const linha = {
      id: pedido.id,
      userId: ctx.session.userId,
      unitId: ctx.session.unitId,
      role: ctx.session.role,
      requestText: pedido.texto,
      requestHash: pedido.hash,
      masks: json(pedido.mascaras),
      createdAt: agora,
    };
    const barrado = await ctx.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('report_ai_requests'))`;
      const contam = { status: { not: 'LIMITE' } };
      const doUsuario = await tx.reportAiRequest.findMany({
        where: { userId: ctx.session.userId, createdAt: { gt: new Date(agora.getTime() - UMA_HORA_MS) }, ...contam },
        select: { createdAt: true },
        orderBy: { createdAt: 'asc' },
      });
      const daInstituicao = await tx.reportAiRequest.count({ where: { createdAt: { gte: inicioDoDia }, ...contam } });
      const barreiras: Barrado[] = [];
      if (doUsuario.length >= porUsuarioPorHora)
        barreiras.push({ limite: 'usuario', maximo: porUsuarioPorHora, tenteDeNovoEm: new Date(doUsuario[doUsuario.length - porUsuarioPorHora]!.createdAt.getTime() + UMA_HORA_MS) });
      if (daInstituicao >= porInstituicaoPorDia) barreiras.push({ limite: 'instituicao', maximo: porInstituicaoPorDia, tenteDeNovoEm: amanha });
      // Com os dois, vale o que libera mais tarde.
      const b = barreiras.sort((x, y) => y.tenteDeNovoEm.getTime() - x.tenteDeNovoEm.getTime())[0];
      if (!b) {
        await tx.reportAiRequest.create({ data: { ...linha, status: 'EM_ANDAMENTO' } });
        return null;
      }
      const payload = this.payload(pedido, { situacao: 'LIMITE', tentativas: 0, modelo: null, tokens: null, spec: null, erro: ERRO_DA_SITUACAO.LIMITE!, detalhe: null });
      await tx.reportAiRequest.create({
        data: {
          ...linha,
          status: 'LIMITE',
          error: 'LIMITE_IA',
          errorDetail: `${b.limite}: ${b.maximo} por ${b.limite === 'usuario' ? 'hora' : 'dia'}`,
          ms: payload.ms,
          auditPayload: json(payload),
          finishedAt: new Date(),
        },
      });
      await this.audit.record(ctx, tx, { action: ACOES_AUDITORIA_RELATORIO.iaMontar, entityType: 'ReportAiRequest', entityId: pedido.id, payload });
      return b;
    });
    if (!barrado) return;
    const segundos = Math.max(1, Math.ceil((barrado.tenteDeNovoEm.getTime() - agora.getTime()) / 1000));
    const mensagem =
      barrado.limite === 'usuario'
        ? `Você chegou ao limite de ${barrado.maximo} pedidos à IA por hora. Tente de novo às ${hora(barrado.tenteDeNovoEm, fuso)}.`
        : `A instituição chegou ao limite de ${barrado.maximo} pedidos à IA por dia. Tente de novo amanhã.`;
    throw new DomainError('LIMITE_IA', mensagem, HttpStatus.TOO_MANY_REQUESTS, {
      limite: barrado.limite,
      maximo: barrado.maximo,
      tenteDeNovoEm: barrado.tenteDeNovoEm.toISOString(),
      segundos,
      pedidoId: pedido.id,
    });
  }

  /** O conteúdo da trilha: nunca o texto do pedido (só o sha256 e o tamanho). */
  private payload(pedido: Pedido, f: Fechamento): PedidoIaAuditoria {
    return {
      pedidoId: pedido.id,
      situacao: f.situacao,
      pedidoHash: pedido.hash,
      tamanho: pedido.texto.length,
      mascaras: pedido.mascaras,
      tentativas: f.tentativas,
      modelo: f.modelo,
      tokensEntrada: f.tokens?.entrada ?? null,
      tokensSaida: f.tokens?.saida ?? null,
      fonte: f.spec?.fonte ?? null,
      especificacaoHash: f.spec ? sha256(canonicalJson(f.spec)) : null,
      erro: f.erro,
      ms: Date.now() - pedido.inicio,
    };
  }

  /** Fecha a linha reservada e grava a trilha, na mesma transação (o conteúdo da trilha fica também na linha). */
  private async fechar(ctx: RequestContext, pedido: Pedido, f: Fechamento): Promise<void> {
    const payload = this.payload(pedido, f);
    await ctx.db.$transaction(async (tx) => {
      await tx.reportAiRequest.update({
        where: { id: pedido.id },
        data: {
          status: f.situacao,
          attempts: f.tentativas,
          model: f.modelo?.slice(0, 100) ?? null,
          inputTokens: payload.tokensEntrada,
          outputTokens: payload.tokensSaida,
          source: payload.fonte,
          ...(f.spec ? { spec: json(f.spec) } : {}),
          specHash: payload.especificacaoHash,
          error: f.erro,
          errorDetail: f.detalhe,
          ms: payload.ms,
          auditPayload: json(payload),
          finishedAt: new Date(),
        },
      });
      await this.audit.record(ctx, tx, { action: ACOES_AUDITORIA_RELATORIO.iaMontar, entityType: 'ReportAiRequest', entityId: pedido.id, payload });
    });
  }

  /**
   * Fecha o pedido; se a gravação falhar (um texto que o banco recusa, a conexão), tenta fechar de novo como FALHOU, sem
   * a especificação e sem o detalhe, para a linha não ficar EM_ANDAMENTO nem o pedido sem trilha. Com o fechamento que
   * falhou, a resposta é 500 (erro interno), nunca o resultado sem registro.
   */
  private async fecharOuFalhar(ctx: RequestContext, pedido: Pedido, f: Fechamento): Promise<void> {
    try {
      await this.fechar(ctx, pedido, f);
      return;
    } catch (e) {
      this.logger.error(`Pedido à IA ${pedido.id}: a gravação de ${f.situacao} falhou: ${e instanceof Error ? e.stack : String(e)}`);
      if (f.situacao !== 'FALHOU' || f.detalhe !== null) {
        try {
          await this.fechar(ctx, pedido, { situacao: 'FALHOU', tentativas: f.tentativas, modelo: f.modelo, tokens: f.tokens, spec: null, erro: ERRO_DA_SITUACAO.FALHOU!, detalhe: `A gravação de ${f.situacao} falhou.` });
        } catch (e2) {
          this.logger.error(`Pedido à IA ${pedido.id}: o registro ficou EM_ANDAMENTO: ${e2 instanceof Error ? e2.stack : String(e2)}`);
        }
      }
      throw new Error(`A gravação do pedido à IA ${pedido.id} falhou.`, { cause: e });
    }
  }

  /** A resposta 200 (montado, fora do escopo ou esclarecer), com os textos do modelo limpos. */
  private resposta(pedido: Pedido, r: ResultadoMontarIa, fontes: readonly FontePermitida[]): RespostaMontarIa {
    const resposta = r.resposta;
    const fonte = fontes.find((f) => f.chave === (r.especificacao?.fonte ?? resposta?.especificacao?.fonte));
    const rotulo = (campo: string) => (fonte?.campos.find((c) => c.chave === campo) ?? fontes.flatMap((f) => f.campos).find((c) => c.chave === campo))?.rotulo ?? '';
    const pendencias: PendenciaRespostaIa[] = (resposta?.pendencias ?? [])
      .map((p) => ({ campo: textoDoModelo(p.campo, 60, true), mensagem: textoDoModelo(p.mensagem, 300) }))
      .filter((p) => p.mensagem)
      .slice(0, 10)
      .map((p) => ({ campo: p.campo, rotulo: rotulo(p.campo), mensagem: p.mensagem }));
    const montado = r.situacao === 'MONTADO';
    const motivoPadrao =
      r.situacao === 'ESCLARECER' ? 'Descreva melhor o relatório: quais dados, os filtros e o período.' : 'Esse pedido não cabe nos relatórios que você pode montar. Monte pelos campos ou reformule o pedido.';
    return {
      pedidoId: pedido.id,
      situacao: montado ? 'montado' : r.situacao === 'ESCLARECER' ? 'esclarecer' : 'fora_do_escopo',
      titulo: textoDoModelo(resposta?.titulo, LIMITES_RELATORIO.titulo, true) || (montado ? (fonte?.rotulo ?? '') : ''),
      explicacao: textoDoModelo(resposta?.explicacao, 1000),
      pendencias,
      motivo: montado ? null : textoDoModelo(resposta?.motivo, 1000) || motivoPadrao,
      especificacao: montado ? r.especificacao : null,
      avisos: montado ? r.avisos : [],
      mascaras: pedido.mascaras,
      pedidoEnviado: pedido.texto,
      tentativas: r.tentativas,
      modelo: r.modelo ?? '',
    };
  }
}
