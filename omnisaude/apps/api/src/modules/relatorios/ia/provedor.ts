import { Inject, Injectable, Logger } from '@nestjs/common';
import { AnthropicLlmClient, clienteSimuladoRelatoriosIa, type LlmClient } from '@omnisaude/ai-engine';
import { LIMITES_RELATORIO, MENSAGENS_IA_INDISPONIVEL, type DisponibilidadeIa, type MotivoIaIndisponivel } from '@omnisaude/shared/relatorios';
import { APP_CONFIG, type AppConfig } from '../../../core/config';
import type { RequestContext } from '../../../core/context';
import { permissoesDe } from '../acesso';

/**
 * O provedor da IA de relatórios (docs/RELATORIOS.md, "IA que monta a especificação"): o modelo de verdade
 * (AnthropicLlmClient, com a chave ANTHROPIC_API_KEY e o modelo de OMNI_AI_MODEL) ou, fora da produção e com
 * OMNI_AI_SIMULADO=1, o modelo simulado (respostas roteirizadas, sem provedor). Sem nenhum dos dois, a IA fica
 * indisponível (o catálogo diz SEM_PROVEDOR e a rota responde 503 IA_INDISPONIVEL). Separado do AiService: a IA de
 * relatórios tem interruptor próprio (iaRelatoriosEnabled), independente do aiEnabled.
 */
@Injectable()
export class ProvedorIaRelatorios {
  private readonly logger = new Logger('IaRelatorios');
  /** O cliente do modelo (os testes trocam por um FakeLlmClient); null sem provedor. */
  cliente: LlmClient | null;
  /** Modelo simulado ligado (OMNI_AI_SIMULADO fora da produção). */
  readonly simulado: boolean;
  /** Prazo do pedido inteiro (os testes encurtam). */
  prazoMs: number = LIMITES_RELATORIO.ia.prazoMs;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const producao = config.NODE_ENV === 'production';
    if (config.OMNI_AI_SIMULADO && producao) this.logger.warn('OMNI_AI_SIMULADO ignorado: o modelo simulado da IA de relatórios só vale fora da produção.');
    this.simulado = !!config.OMNI_AI_SIMULADO && !producao;
    if (this.simulado) {
      this.logger.log('IA de relatórios com o modelo simulado (OMNI_AI_SIMULADO): só os pedidos de exemplo montam.');
      // Um cliente roteirizado novo a cada chamada: o FakeLlmClient guarda as chamadas, e o processo não acumula.
      this.cliente = { generateStructured: (request) => clienteSimuladoRelatoriosIa().generateStructured(request) };
    } else {
      this.cliente = config.ANTHROPIC_API_KEY ? new AnthropicLlmClient({ apiKey: config.ANTHROPIC_API_KEY, model: config.OMNI_AI_MODEL }) : null;
    }
  }

  /**
   * A IA para quem pede (GET /relatorios/catalogo, `ia`), nesta ordem: sem relatorios.personalizar (SEM_PERMISSAO) e
   * desligada na instituição (DESLIGADA), o painel some; sem provedor no servidor (SEM_PROVEDOR), aparece desativado.
   */
  disponibilidade(ctx: RequestContext): DisponibilidadeIa {
    const { pedidoMinimo, pedido, porUsuarioPorHora, porInstituicaoPorDia } = LIMITES_RELATORIO.ia;
    const motivo: MotivoIaIndisponivel | null = !permissoesDe(ctx).includes('relatorios.personalizar')
      ? 'SEM_PERMISSAO'
      : ctx.tenant.settings.iaRelatoriosEnabled !== true
        ? 'DESLIGADA'
        : !this.cliente
          ? 'SEM_PROVEDOR'
          : null;
    return { disponivel: motivo === null, motivo, mensagem: motivo ? MENSAGENS_IA_INDISPONIVEL[motivo] : null, limites: { pedidoMinimo, pedido, porUsuarioPorHora, porInstituicaoPorDia } };
  }
}
