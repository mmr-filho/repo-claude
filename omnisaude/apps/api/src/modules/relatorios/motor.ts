import { Injectable } from '@nestjs/common';
import {
  ERROS_RELATORIO,
  MENSAGEM_PDF_GRANDE,
  MENSAGEM_PDF_PAGINAS,
  TAMANHO_PAGINA_RELATORIO,
  TETO_LINHAS_RELATORIO,
  type DetalhesLinhasDemais,
  type EspecificacaoNormalizada,
  type FormatoExportacao,
  type GrupoResultado,
  type ValorCelula,
} from '@omnisaude/shared/relatorios';
import { DomainError } from '../../core/errors';
import { CompiladorRelatorio, type ConsultaPagina, type ContextoCompilacao } from './compilador';
import { ExecucaoRelatorios, type SessaoLeitura } from './execucao';
import { celula, gruposDaPagina, lerGrupos, montarGrupos, totaisDaLinha, type GrupoMontado, type Linha } from './resultado';

/**
 * Motor dos relatórios: compila a especificação, roda as consultas na transação de leitura e monta as linhas, os grupos
 * e os totais. A ordem da docs/RELATORIOS.md ("Execução", 3): a contagem (com os grupos e os totais, de todas as
 * linhas), o teto do formato e a página (tela) ou todas as linhas em lotes (exportação).
 */

export type LinhaResultado = Record<string, ValorCelula>;

export interface EntradaMotor {
  tenantId: string;
  spec: EspecificacaoNormalizada;
  contexto: ContextoCompilacao;
}

/** O que a contagem traz: as linhas do relatório inteiro, os grupos (todos, em pré-ordem) e o total geral. */
export interface ResumoRelatorio {
  totalLinhas: number;
  grupos: GrupoMontado[];
  totalGeral: Record<string, ValorCelula> | null;
}

export interface PaginaRelatorio {
  linhas: LinhaResultado[];
  totalLinhas: number;
  paginas: number;
  truncado: boolean;
  /** Os grupos que tocam a página. */
  grupos: GrupoResultado[];
  totalGeral: Record<string, ValorCelula> | null;
}

/**
 * Quem escreve o arquivo: recebe o resumo (antes das linhas) e as linhas em lotes, na ordem do relatório (o motor aguarda
 * cada lote). `recusa`: o arquivo que não cabe por outra conta além das linhas (o peso do PDF), conferido antes do início.
 */
export interface EscritorRelatorio {
  recusa?(resumo: ResumoRelatorio): Pick<DetalhesLinhasDemais, 'teto' | 'motivo'> | null;
  inicio(resumo: ResumoRelatorio): void | Promise<void>;
  linhas(lote: LinhaResultado[]): void | Promise<void>;
}

export const erroRelatorio = (codigo: keyof typeof ERROS_RELATORIO, detalhes?: unknown) => new DomainError(codigo, ERROS_RELATORIO[codigo].mensagem, ERROS_RELATORIO[codigo].status, detalhes);

@Injectable()
export class MotorRelatorios {
  constructor(private readonly execucao: ExecucaoRelatorios) {}

  /** A página da tela (até o teto da tela; os totais e os grupos são de todas as linhas). */
  pagina(e: EntradaMotor, pagina: number): Promise<PaginaRelatorio> {
    return this.execucao.executar(e.tenantId, 'tela', TETO_LINHAS_RELATORIO.tela, async (sessao) => {
      const compilador = new CompiladorRelatorio(e.spec, e.contexto);
      const resumo = await this.resumir(sessao, compilador, e);
      const visiveis = Math.min(resumo.totalLinhas, TETO_LINHAS_RELATORIO.tela);
      const paginas = Math.max(1, Math.ceil(visiveis / TAMANHO_PAGINA_RELATORIO));
      if (pagina > paginas) throw erroRelatorio('PAGINA_INVALIDA', { pagina, paginas });
      const de = (pagina - 1) * TAMANHO_PAGINA_RELATORIO;
      const ate = Math.min(de + TAMANHO_PAGINA_RELATORIO, visiveis);
      let linhas: LinhaResultado[] = [];
      if (ate > de) {
        const consulta = this.consultaDasLinhas(compilador, { limite: ate - de, deslocamento: de });
        linhas = this.converter(e.spec, consulta, await sessao.consultar(consulta));
      }
      return {
        linhas,
        totalLinhas: resumo.totalLinhas,
        paginas,
        truncado: resumo.totalLinhas > TETO_LINHAS_RELATORIO.tela,
        grupos: gruposDaPagina(resumo.grupos, de, ate, resumo.totalLinhas),
        totalGeral: resumo.totalGeral,
      };
    });
  }

  /**
   * A exportação: a contagem, o teto do formato (acima, 422 LINHAS_DEMAIS com { linhas, teto, formato, motivo: 'linhas'
   * }: o arquivo nunca é cortado), a recusa do escritor (o peso do PDF: motivo 'peso' ou 'paginas', com a mensagem
   * própria) e todas as linhas em lotes (cursor), passadas ao escritor na ordem do relatório, um lote de cada vez (o
   * escritor pode ceder a vez ao laço de eventos no meio). `prazo`: o fim do tempo da exportação, quando ele começou a
   * contar antes (a espera pela vez do PDF no processo).
   */
  exportar(e: EntradaMotor, formato: FormatoExportacao, escritor: EscritorRelatorio, prazo?: number): Promise<ResumoRelatorio> {
    const teto = TETO_LINHAS_RELATORIO[formato];
    return this.execucao.executar(
      e.tenantId,
      'exportacao',
      teto,
      async (sessao) => {
        const compilador = new CompiladorRelatorio(e.spec, e.contexto);
        const resumo = await this.resumir(sessao, compilador, e);
        const linhas = resumo.totalLinhas;
        if (linhas > teto) throw erroRelatorio('LINHAS_DEMAIS', { linhas, teto, formato, motivo: 'linhas' } satisfies DetalhesLinhasDemais);
        const recusa = escritor.recusa?.(resumo);
        if (recusa) {
          const mensagem = recusa.motivo === 'paginas' ? MENSAGEM_PDF_PAGINAS : MENSAGEM_PDF_GRANDE;
          throw new DomainError('LINHAS_DEMAIS', mensagem, ERROS_RELATORIO.LINHAS_DEMAIS.status, { linhas, teto: recusa.teto, formato, motivo: recusa.motivo } satisfies DetalhesLinhasDemais);
        }
        await escritor.inicio(resumo);
        if (linhas > 0) {
          const consulta = this.consultaDasLinhas(compilador, null);
          await sessao.percorrer(consulta, (lote) => escritor.linhas(this.converter(e.spec, consulta, lote)));
        }
        return resumo;
      },
      prazo,
    );
  }

  /** Contagem, grupos e totais de todas as linhas (no sintético, a contagem é das linhas: os grupos do último nível). */
  private async resumir(sessao: SessaoLeitura, compilador: CompiladorRelatorio, e: EntradaMotor): Promise<ResumoRelatorio> {
    const { spec } = e;
    const periodo = e.contexto.periodo;
    const niveis = spec.agrupamentos.length;
    if (spec.modo === 'analitico') {
      const q = compilador.resumoAnalitico();
      const lidos = lerGrupos(spec, await sessao.consultar(q), q.leitura);
      return montarGrupos(spec, { niveis, contagens: lidos, periodo });
    }
    const precisaTotais = spec.totalGeral || (spec.subtotais && niveis > 1);
    let totais: ReturnType<typeof lerGrupos> = [];
    if (precisaTotais || niveis === 0) {
      const q = compilador.totaisSinteticos();
      totais = lerGrupos(spec, await sessao.consultar(q), q.leitura);
    }
    if (niveis === 0) return montarGrupos(spec, { niveis: 0, contagens: [], totais, periodo });
    const q = compilador.estruturaSintetica();
    const contagens = lerGrupos(spec, await sessao.consultar(q), q.leitura);
    return montarGrupos(spec, { niveis: niveis - 1, contagens, totais, periodo });
  }

  private consultaDasLinhas(compilador: CompiladorRelatorio, janela: { limite: number; deslocamento: number } | null): ConsultaPagina {
    return compilador.spec.modo === 'analitico' ? compilador.paginaAnalitica(janela) : compilador.paginaSintetica(janela);
  }

  /** Linha do SQL → chaves do resultado (`colunasDoResultado`); no sintético, os totais (com os derivados) por id. */
  private converter(spec: EspecificacaoNormalizada, consulta: ConsultaPagina, linhas: readonly Linha[]): LinhaResultado[] {
    return linhas.map((l) => {
      const r: LinhaResultado = {};
      for (const c of consulta.colunas) r[c.chave] = celula(l[c.alias]);
      return spec.modo === 'sintetico' ? { ...r, ...totaisDaLinha(spec, l, consulta.totais) } : r;
    });
  }
}
