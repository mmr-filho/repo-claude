import { Injectable } from '@nestjs/common';
import { localDateString, ROLE_PERMISSIONS, zonedParts, type Permission } from '@omnisaude/shared';
import {
  ACOES_AUDITORIA_RELATORIO,
  catalogoPermitido,
  erroDaValidacao,
  isFonteRelatorio,
  podeUsarRota,
  ROTAS_RELATORIOS,
  validarEspecificacao,
  type ChavesDoCatalogo,
  type EspecificacaoNormalizada,
  type FonteCatalogo,
  type FontePermitida,
  type NomeRotaRelatorio,
  type OrigemExecucao,
  type RecusaAuditoriaRelatorio,
} from '@omnisaude/shared/relatorios';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { DomainError, forbidden } from '../../core/errors';

/**
 * Acesso aos relatórios (docs/RELATORIOS.md, "Escopo" e "Permissões"): as permissões do papel da sessão, as chaves da
 * instituição que tiram fontes do catálogo, o "hoje" da instituição, a conferência a mais das rotas (`exigeTambem`) e a
 * validação da especificação com o catálogo do usuário, que grava a recusa (403) na trilha.
 */

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const permissoesDe = (ctx: RequestContext): readonly Permission[] => ROLE_PERMISSIONS[ctx.session.role];

/**
 * As chaves do catálogo pela configuração da instituição: a regulação própria (settings.regulacaoEnabled, a mesma que o
 * /auth/me entrega em `features`; ausente, ligada). Desligada, a fonte Solicitações à regulação sai do catálogo do
 * usuário, e a especificação dela (avulsa, de modelo salvo ou do histórico) dá 403 FONTE_NAO_PERMITIDA com a mensagem
 * da chave, como a fonte sem permissão.
 */
export const chavesDoCatalogo = (ctx: RequestContext): ChavesDoCatalogo => ({ regulacao: ctx.tenant.settings.regulacaoEnabled !== false });

/** O catálogo do usuário: as fontes e os campos que o papel abre, sem as fontes que uma chave da instituição desligou. */
export const catalogoDoUsuario = (ctx: RequestContext): FontePermitida[] => catalogoPermitido(permissoesDe(ctx), { chaves: chavesDoCatalogo(ctx) });

/** Hoje (AAAA-MM-DD) no fuso da instituição: resolve o período relativo e a idade "hoje". */
export const hojeDe = (ctx: RequestContext, agora = new Date()) => localDateString(agora, ctx.tenant.timeZone);

/** Data e hora no fuso da instituição, como o cabeçalho dos arquivos mostra ("09/12/2026 14:30"). */
export function dataHoraLocal(instante: Date, fuso: string): string {
  const p = zonedParts(instante, fuso);
  const d2 = (n: number) => String(n).padStart(2, '0');
  return `${d2(p.day)}/${d2(p.month)}/${p.year} ${d2(p.hour)}:${d2(p.minute)}`;
}

/** A conferência que a rota deixa para o serviço (`exigeTambem`): a exportação pede também a leitura equivalente. */
export function exigirRota(ctx: RequestContext, rota: NomeRotaRelatorio) {
  if (!podeUsarRota(ROTAS_RELATORIOS[rota], permissoesDe(ctx))) throw forbidden(`O papel ${ctx.session.role} não tem permissão para esta ação`);
}

/** De onde vem a especificação (a trilha da recusa e o histórico guardam). */
export interface QuemPede {
  origem: OrigemExecucao;
  relatorioId: string | null;
  modeloId: string | null;
  /** Na origem IA: o pedido à IA que montou a especificação (conferido em `conferirPedidoIa`). Ausente nas outras. */
  pedidoIa?: string;
}

const ERROS_DE_ACESSO = new Set(['FONTE_NAO_PERMITIDA', 'CAMPO_NAO_PERMITIDO']);

@Injectable()
export class ValidacaoRelatorios {
  constructor(private readonly audit: AuditService) {}

  /**
   * `validarEspecificacao` com o catálogo do usuário e as chaves da instituição. Recusada: 400 ESPECIFICACAO_INVALIDA
   * (nada é gravado: não houve leitura) ou 403 FONTE_NAO_PERMITIDA / CAMPO_NAO_PERMITIDO, gravado na trilha como
   * relatorio.recusado (só os erros de acesso, sem report_runs). Os detalhes levam todos os erros, cada um com o caminho.
   */
  async validar(ctx: RequestContext, entrada: unknown, quem: QuemPede, fontes: readonly FonteCatalogo[], hoje: string): Promise<{ spec: EspecificacaoNormalizada; avisos: string[] }> {
    const r = validarEspecificacao(entrada, fontes, { hoje, chaves: chavesDoCatalogo(ctx) });
    if (r.ok) return { spec: r.especificacao, avisos: r.avisos };
    const e = erroDaValidacao(r.erros);
    const fonte = (entrada as { fonte?: unknown } | null)?.fonte;
    // O 403 só sai depois do esquema e com a fonte do catálogo: a fonte é uma das conhecidas.
    if (e.codigo !== 'ESPECIFICACAO_INVALIDA' && isFonteRelatorio(fonte)) {
      const payload: RecusaAuditoriaRelatorio = { ...quem, fonte, erros: r.erros.filter((x) => ERROS_DE_ACESSO.has(x.codigo)) };
      await this.audit.recordStandalone(ctx, { action: ACOES_AUDITORIA_RELATORIO.recusar, entityType: 'ReportRun', payload });
    }
    throw new DomainError(e.codigo, e.mensagem, e.status, r.erros);
  }
}

/** Nome de cada id das referências (unidade, profissional ou usuário, agenda), para descrever os filtros. */
export async function nomesDasReferencias(ctx: RequestContext, valores: readonly unknown[]): Promise<Record<string, string>> {
  // A chave é o texto como veio (o formulário não apara; a especificação normalizada, sim).
  const pedidos = [...new Set(valores.filter((v): v is string => typeof v === 'string' && UUID.test(v.trim())))];
  if (pedidos.length === 0) return {};
  const ids = [...new Set(pedidos.map((v) => v.trim().toLowerCase()))];
  const [unidades, usuarios, agendas] = await Promise.all([
    ctx.db.unit.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    ctx.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, socialName: true } }),
    ctx.db.schedule.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
  ]);
  const porId = new Map<string, string>([...unidades.map((u) => [u.id, u.name] as const), ...usuarios.map((u) => [u.id, u.socialName ?? u.name] as const), ...agendas.map((a) => [a.id, a.name] as const)]);
  const nomes: Record<string, string> = {};
  for (const v of pedidos) {
    const nome = porId.get(v.trim().toLowerCase());
    if (nome) nomes[v] = nome;
  }
  return nomes;
}

/** Nome de quem usa (o social, quando há), para o rodapé dos arquivos. */
export async function nomeDoUsuario(ctx: RequestContext): Promise<string> {
  const u = await ctx.db.user.findUnique({ where: { id: ctx.session.userId }, select: { name: true, socialName: true } });
  return u?.socialName ?? u?.name ?? '';
}

/** A unidade da sessão (o escopo `unidade` usa esta). */
export async function unidadeDaSessao(ctx: RequestContext): Promise<{ id: string; nome: string }> {
  const u = await ctx.db.unit.findUnique({ where: { id: ctx.session.unitId }, select: { id: true, name: true } });
  return { id: ctx.session.unitId, nome: u?.name ?? '' };
}
