import type { NomeViewport, Varredura } from './navegador';

/**
 * As violações conhecidas do axe que ficam para uma pendência (docs/PENDENCIAS.md), em vez de serem corrigidas nesta
 * entrega. Cada uma é casada pela regra, pelo estado da matriz (a rota e o que se abriu nela, como os arquivos da suíte
 * o nomeiam), pelo tamanho e por um seletor estável escolhido à mão (data-atributo, id fixo ou papel e nome por
 * atributo; nunca o alvo bruto do axe, que leva UUIDs e ids gerados). A suíte falha com uma violação fora desta lista e
 * também quando uma exceção deixa de acontecer num estado varrido: a pendência foi resolvida, e a exceção sai.
 */
export interface Excecao {
  /** A regra do axe (ex.: 'color-contrast'). */
  regra: string;
  /** O estado da matriz (ex.: '/agenda?visao=espera'). */
  rota: string;
  /** Os tamanhos em que acontece (e em que é cobrada). */
  viewports: readonly NomeViewport[];
  /** O seletor estável do elemento violado, casado com element.matches na própria página. */
  seletor: string;
  /** Por que não foi corrigida agora. */
  motivo: string;
  /** O título da pendência aberta para a correção. */
  pendencia: string;
}

export const EXCECOES: readonly Excecao[] = [];

/** As exceções que valem para o estado e o tamanho. */
export function candidatas(rota: string, viewport: NomeViewport, lista: readonly Excecao[] = EXCECOES): Excecao[] {
  return lista.filter((e) => e.rota === rota && e.viewports.includes(viewport));
}

/**
 * Junta as varreduras de um arquivo: o que é violação nova (falha na hora, no estado em que aconteceu) e, no fim, as
 * exceções que não aconteceram em algum tamanho em que o estado delas foi varrido.
 */
export class ConferenciaDasExcecoes {
  private readonly varridos = new Set<string>();
  private readonly casadas = new Set<string>();
  constructor(private readonly lista: readonly Excecao[] = EXCECOES) {}

  /** Registra a varredura do estado e devolve as violações novas, uma linha por nó, prontas para a mensagem. */
  registrar(rota: string, viewport: NomeViewport, varredura: Varredura, usadas: readonly Excecao[]): string[] {
    this.varridos.add(`${rota}|${viewport}`);
    const novas: string[] = [];
    for (const v of varredura.violacoes)
      for (const n of v.nos) {
        if (n.excecao != null) {
          this.casadas.add(`${this.lista.indexOf(usadas[n.excecao]!)}|${viewport}`);
          continue;
        }
        novas.push(`[${viewport}] ${rota} · ${v.regra} (${v.impacto ?? 'sem impacto'}) · ${n.alvo}\n    ${n.html}\n    ${n.resumo.replace(/\n/g, ' ')}\n    ${v.helpUrl}`);
      }
    return novas;
  }

  /** As exceções que deixaram de acontecer num tamanho em que o estado delas foi varrido. */
  sumidas(): string[] {
    const fora: string[] = [];
    this.lista.forEach((e, i) => {
      for (const vp of e.viewports)
        if (this.varridos.has(`${e.rota}|${vp}`) && !this.casadas.has(`${i}|${vp}`)) fora.push(`[${vp}] ${e.rota} · ${e.regra} · ${e.seletor}: não acontece mais; tire de excecoes.ts e feche "${e.pendencia}"`);
    });
    return fora;
  }
}
