import { AG09, normalizarEspecificacao, type ValorCelula } from '@omnisaude/shared/relatorios';
import { describe, expect, it } from 'vitest';
import { gruposDaPagina, montarGrupos, type GrupoLido, type GrupoMontado } from '../src/modules/relatorios/resultado';

/**
 * Verificação agv2 (telas): a página da tela (`gruposDaPagina`) perde os grupos do AG09 que só têm linhas escondidas
 * (`filtrosDoDetalhe`: o "Sem Agenda" e o dia de agenda sem agendado) quando o grupo de fora também não tem linha
 * visível e está no fim do relatório. O PDF, o XLSX e o CSV usam todos os grupos do resumo (`montarGrupos`); a tela, só
 * os de `gruposDaPagina`. No navegador (inst-agv2, AG09 de dezembro): a tela termina em "Profissional: Zuleide ..." e
 * "Profissional: Sem profissional" sem os dias nem o "Total Sem Agenda: 1", que o PDF e a aba Totais do XLSX trazem.
 */

const spec = normalizarEspecificacao(AG09.especificacao);
const PERIODO = { de: '2026-12-01', ate: '2026-12-31' };
const tot = (agendados: number, naoCompareceram: number, semAgenda: number): Record<string, ValorCelula> => ({ agendados, nao_compareceram: naoCompareceram, sem_agenda: semAgenda });
const id = (...partes: (string | null)[]) => partes.map((p) => JSON.stringify([p]));
const grupo = (nivel: number, caminho: string[], linhas: number, totais: Record<string, ValorCelula>): GrupoLido => ({ nivel, caminho, valores: { nome: JSON.parse(caminho.at(-1) ?? '[null]')[0] }, linhas, totais });

/** Os grupos que a tela mostra em todas as páginas de 200 linhas. */
function naTela(grupos: readonly GrupoMontado[], totalLinhas: number): Set<string> {
  const vistos = new Set<string>();
  const paginas = Math.max(1, Math.ceil(totalLinhas / 200));
  for (let p = 0; p < paginas; p++) {
    const de = p * 200;
    const ate = Math.min(de + 200, totalLinhas);
    for (const g of gruposDaPagina(grupos, de, ate, totalLinhas)) vistos.add(`${g.nivel}:${g.inicio}:${JSON.stringify(g.valores)}`);
  }
  return vistos;
}
const chave = (g: GrupoMontado) => `${g.nivel}:${g.inicio}:${JSON.stringify(g.valores)}`;

describe('verificação agv2: AG09 na tela x arquivos (gruposDaPagina)', () => {
  it('o "Sem profissional" no fim do relatório (só "Sem Agenda") aparece na tela com o dia e o total, como no PDF', () => {
    const contagens: GrupoLido[] = [
      grupo(0, [], 2, tot(2, 1, 1)),
      grupo(1, id('UBS'), 2, tot(2, 1, 1)),
      grupo(2, id('UBS', 'Carlos'), 2, tot(2, 1, 0)),
      grupo(3, id('UBS', 'Carlos', '2026-12-13'), 2, tot(2, 1, 0)),
      // Atendimento sem agendamento e sem responsável: linha escondida no detalhe, conta no "Total Sem Agenda".
      grupo(2, id('UBS', null), 0, tot(0, 0, 1)),
      grupo(3, id('UBS', null, '2026-12-13'), 0, tot(0, 0, 1)),
    ];
    const { grupos, totalLinhas } = montarGrupos(spec, { niveis: 3, contagens, periodo: PERIODO });
    expect(grupos).toHaveLength(5); // o que o PDF e a aba Totais do XLSX recebem
    const tela = naTela(grupos, totalLinhas);
    const faltam = grupos.filter((g) => !tela.has(chave(g))).map((g) => `nível ${g.nivel} ${JSON.stringify(g.valores)} ${JSON.stringify(g.totais)}`);
    expect(faltam).toEqual([]);
  });

  it('a profissional sem agendado no fim (só os dias de agenda, totais 0) aparece com os dias, como no PDF', () => {
    const contagens: GrupoLido[] = [
      grupo(0, [], 3, tot(3, 3, 0)),
      grupo(1, id('UBS'), 3, tot(3, 3, 0)),
      grupo(2, id('UBS', 'Helena'), 3, tot(3, 3, 0)),
      grupo(3, id('UBS', 'Helena', '2026-12-19'), 3, tot(3, 3, 0)),
      grupo(2, id('UBS', 'Zuleide'), 0, tot(0, 0, 0)),
      grupo(3, id('UBS', 'Zuleide', '2026-12-16'), 0, tot(0, 0, 0)),
      grupo(3, id('UBS', 'Zuleide', '2026-12-23'), 0, tot(0, 0, 0)),
    ];
    const { grupos, totalLinhas } = montarGrupos(spec, { niveis: 3, contagens, periodo: PERIODO });
    const tela = naTela(grupos, totalLinhas);
    expect(grupos.filter((g) => !tela.has(chave(g))).map((g) => `nível ${g.nivel} ${JSON.stringify(g.valores)}`)).toEqual([]);
  });

  it('a última unidade só com "Sem Agenda" aparece com o profissional, o dia e o total', () => {
    const contagens: GrupoLido[] = [
      grupo(0, [], 1, tot(1, 0, 1)),
      grupo(1, id('Policlínica'), 1, tot(1, 0, 0)),
      grupo(2, id('Policlínica', 'Marcos'), 1, tot(1, 0, 0)),
      grupo(3, id('Policlínica', 'Marcos', '2026-12-13'), 1, tot(1, 0, 0)),
      grupo(1, id('UBS'), 0, tot(0, 0, 1)),
      grupo(2, id('UBS', 'Carlos'), 0, tot(0, 0, 1)),
      grupo(3, id('UBS', 'Carlos', '2026-12-13'), 0, tot(0, 0, 1)),
    ];
    const { grupos, totalLinhas } = montarGrupos(spec, { niveis: 3, contagens, periodo: PERIODO });
    const tela = naTela(grupos, totalLinhas);
    expect(grupos.filter((g) => !tela.has(chave(g))).map((g) => `nível ${g.nivel} ${JSON.stringify(g.valores)} ${JSON.stringify(g.totais)}`)).toEqual([]);
  });

  it('na virada da página, os dias da profissional sem agendado saem na mesma página do cabeçalho dela', () => {
    // A unidade 1 termina na linha 199 (fim da página 1) com a Zuleide sem agendado; a unidade 2 começa na página 2.
    const contagens: GrupoLido[] = [
      grupo(0, [], 260, tot(260, 0, 0)),
      grupo(1, id('Policlínica'), 200, tot(200, 0, 0)),
      grupo(2, id('Policlínica', 'Marcos'), 200, tot(200, 0, 0)),
      grupo(3, id('Policlínica', 'Marcos', '2026-12-14'), 200, tot(200, 0, 0)),
      grupo(2, id('Policlínica', 'Zuleide'), 0, tot(0, 0, 0)),
      grupo(3, id('Policlínica', 'Zuleide', '2026-12-16'), 0, tot(0, 0, 0)),
      grupo(1, id('UBS'), 60, tot(60, 0, 0)),
      grupo(2, id('UBS', 'Carlos'), 60, tot(60, 0, 0)),
      grupo(3, id('UBS', 'Carlos', '2026-12-15'), 60, tot(60, 0, 0)),
    ];
    const { grupos } = montarGrupos(spec, { niveis: 3, contagens, periodo: PERIODO });
    const pagina = (de: number, ate: number) => gruposDaPagina(grupos, de, ate, 260).map((g) => `${g.nivel}:${String(g.valores.nome)}`);
    const p1 = pagina(0, 200);
    const p2 = pagina(200, 260);
    const onde = (g: string) => [p1.includes(g) ? 'página 1' : null, p2.includes(g) ? 'página 2' : null].filter(Boolean).join(' e ');
    expect({ cabecalho: onde('2:Zuleide'), dia: onde('3:2026-12-16') }).toEqual({ cabecalho: 'página 1', dia: 'página 1' });
  });
});
