import { describe, expect, it } from 'vitest';
import { layoutPadrao, normalizarEspecificacao, totalizadoresDoResultado, type EspecificacaoRelatorio } from '../src';

/** Verificação adversarial do motor de relatórios (sufixo f2rv1): rótulos padrão dos totalizadores. */
describe('zz-verif f2rv1: rótulo padrão dos totalizadores', () => {
  const spec: EspecificacaoRelatorio = {
    v: 1,
    fonte: 'agendamentos',
    modo: 'sintetico',
    periodo: { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' },
    agrupamentos: [{ campo: 'profissional' }],
    totalizadores: [
      { id: 'agendados', funcao: 'contagem' },
      { id: 'faltas', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
      { id: 'pct_faltas', funcao: 'derivado', operacao: 'percentual', operandos: ['faltas', 'agendados'] },
    ],
    totalGeral: true,
  };

  it('a contagem com condição não sai com o mesmo rótulo da contagem simples (tela, colunas e totais do arquivo)', () => {
    const n = normalizarEspecificacao(spec);
    const rotulos = totalizadoresDoResultado(n).map((t) => t.rotulo);
    const doArquivo = layoutPadrao(n, 'Agendamentos').totaisGerais.map((t) => t.rotulo);
    expect({ rotulos, doArquivo }).toEqual({ rotulos: [...new Set(rotulos)], doArquivo: [...new Set(doArquivo)] });
  });
});
