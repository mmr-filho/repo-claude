import { ROLE_PERMISSIONS } from '@omnisaude/shared';
import {
  catalogoPermitido,
  colunasDoResultado,
  layoutPadrao,
  totalizadoresDoResultado,
  validarEspecificacao,
  type EspecificacaoNormalizada,
  type LayoutRelatorio,
  type ResultadoRelatorio,
} from '@omnisaude/shared/relatorios';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { anuncioDoResultado, faixaDasLinhas } from '../src/components/relatorios/relatorios-regras';
import { formatarCelula, formatarTotal, montarTabela, tituloComUnidade } from '../src/components/relatorios/resultado-tabela';

vi.mock('@/lib/session', () => ({ useSession: () => ({ me: { tenant: { timeZone: 'America/Araguaina' } }, can: () => true }) }));
const { AreaDoResultado, ResultadoRelatorioView } = await import('../src/components/relatorios/resultado');

/*
 * Resultado do relatório na tela (motor, Fase 1): os valores e os totais no padrão brasileiro, com a unidade; a tabela
 * com os cabeçalhos de grupo e os subtotais com os rótulos da definição (como nos relatórios do sistema anterior), o
 * grupo que continua de uma página para a outra e o total geral. Dados inventados.
 */

const HOJE = '2026-12-08';
const fontes = catalogoPermitido([...ROLE_PERMISSIONS.GESTOR]);

function normalizada(spec: Record<string, unknown>): EspecificacaoNormalizada {
  const r = validarEspecificacao({ v: 1, fonte: 'agendamentos', periodo: { tipo: 'absoluto', de: '2026-12-01', ate: '2026-12-31' }, ...spec }, fontes, { hoje: HOJE });
  if (!r.ok) throw new Error(JSON.stringify(r.erros));
  return r.especificacao;
}

function resultado(spec: EspecificacaoNormalizada, layout: LayoutRelatorio, partes: Partial<ResultadoRelatorio>): ResultadoRelatorio {
  return {
    execucaoId: 'exec-teste-1',
    titulo: layout.titulo,
    especificacao: spec,
    periodo: { de: '2026-12-01', ate: '2026-12-31' },
    escopo: { tipo: 'unidade', unidade: { id: 'u-alfa', nome: 'UBS Alfa' } },
    colunas: colunasDoResultado(spec),
    totalizadores: totalizadoresDoResultado(spec),
    linhas: [],
    pagina: 1,
    tamanhoPagina: 200,
    totalLinhas: 0,
    paginas: 1,
    truncado: false,
    grupos: [],
    totalGeral: null,
    filtrosDescritos: ['Data agendada: 01/12/2026 a 31/12/2026'],
    layout,
    avisos: [],
    geradoEm: '2026-12-09T02:30:00.000Z',
    ms: 12,
    ...partes,
  };
}

// Agendamentos por unidade (com o CNES antes do nome), com a quantidade e a média de idade em cada unidade.
const porUnidade = normalizada({
  modo: 'analitico',
  colunas: [{ campo: 'data_agendada' }, { campo: 'paciente' }, { campo: 'paciente_idade' }],
  agrupamentos: [{ campo: 'unidade_realizadora', exibir: ['unidade_realizadora_cnes'] }],
  totalizadores: [
    { id: 't1', funcao: 'contagem' },
    { id: 't2', funcao: 'media', campo: 'paciente_idade' },
  ],
});
const layoutPorUnidade = layoutPadrao(porUnidade, 'Agendamentos por unidade');
const alfa = { unidade_realizadora: 'UBS Alfa', unidade_realizadora_cnes: '1234567' };
const beta = { unidade_realizadora: 'UBS Beta', unidade_realizadora_cnes: '7654321' };
const linhasPorUnidade = [
  { ...alfa, data_agendada: '2026-12-01', paciente: 'Ana Teste', paciente_idade: 30 },
  { ...alfa, data_agendada: '2026-12-02', paciente: 'Bruno Exemplo', paciente_idade: 51 },
  { ...alfa, data_agendada: '2026-12-02', paciente: 'Caio Ficticio', paciente_idade: 40 },
  { ...beta, data_agendada: '2026-12-03', paciente: 'Dora Inventada', paciente_idade: null },
];
const gruposPorUnidade = [
  { nivel: 1, valores: alfa, inicio: 0, linhas: 3, totais: { t1: 3, t2: 40.333 } },
  { nivel: 1, valores: beta, inicio: 3, linhas: 1, totais: { t1: 1, t2: null } },
];

describe('valores e totais', () => {
  it('no padrão brasileiro, com a unidade e o "%" do percentual', () => {
    expect(formatarTotal(1234, { tipo: 'numero', casasDecimais: 0 })).toBe('1.234');
    expect(formatarTotal(40.333, { tipo: 'numero', casasDecimais: 2, unidadeMedida: 'anos' })).toBe('40,33 anos');
    expect(formatarTotal(12.5, { tipo: 'numero', casasDecimais: 1, unidadeMedida: '%' })).toBe('12,5%');
    expect(formatarTotal(null, { tipo: 'numero' })).toBe('—');
    expect(formatarTotal('2026-12-08', { tipo: 'data' })).toBe('08/12/2026');
    expect(formatarCelula(12.5, { tipo: 'numero', casasDecimais: 2, unidadeMedida: '%' })).toBe('12,50%');
    expect(formatarCelula(30, { tipo: 'numero', unidadeMedida: 'anos' })).toBe('30');
    expect(formatarCelula('2026-12-08', { tipo: 'data' })).toBe('08/12/2026');
    expect(formatarCelula('2026-12-08T14:30:00', { tipo: 'data_hora' })).toBe('08/12/2026 14:30');
    expect(formatarCelula(true, { tipo: 'booleano' })).toBe('Sim');
    expect(formatarCelula(false, { tipo: 'booleano' })).toBe('Não');
    expect(formatarCelula('FALTOU', { tipo: 'enumeracao', valores: [{ valor: 'FALTOU', rotulo: 'Faltou' }] })).toBe('Faltou');
    expect(formatarCelula('12345678909', { tipo: 'codigo', mascara: 'cpf' })).toBe('123.456.789-09');
    expect(formatarCelula(null, { tipo: 'texto' })).toBe('');
    expect(tituloComUnidade('Idade', { tipo: 'numero', unidadeMedida: 'anos' })).toBe('Idade (anos)');
    expect(tituloComUnidade('Faltas', { tipo: 'numero', unidadeMedida: '%' })).toBe('Faltas');
    expect(tituloComUnidade('Idade (anos)', { tipo: 'numero', unidadeMedida: 'anos' })).toBe('Idade (anos)');
  });

  it('o anúncio e a faixa da página dizem quantas linhas vieram', () => {
    expect(anuncioDoResultado({ totalLinhas: 1234, pagina: 1, paginas: 7, truncado: false })).toBe('Relatório gerado com 1.234 linhas. Página 1 de 7.');
    expect(anuncioDoResultado({ totalLinhas: 1, pagina: 1, paginas: 1, truncado: false })).toBe('Relatório gerado com 1 linha.');
    expect(anuncioDoResultado({ totalLinhas: 0, pagina: 1, paginas: 1, truncado: false })).toBe('Relatório gerado com nenhuma linha.');
    expect(anuncioDoResultado({ totalLinhas: 25000, pagina: 1, paginas: 50, truncado: true })).toContain('baixe o arquivo para ver todas');
    expect(faixaDasLinhas({ pagina: 2, tamanhoPagina: 200, linhas: new Array(200).fill({}), totalLinhas: 1234 })).toBe('Linhas 201 a 400 de 1.234');
    expect(faixaDasLinhas({ pagina: 1, tamanhoPagina: 200, linhas: [], totalLinhas: 0 })).toBe('');
  });
});

describe('tabela do resultado', () => {
  it('cabeçalho de cada grupo, as linhas, o subtotal com os rótulos e o total geral', () => {
    const t = montarTabela(resultado(porUnidade, layoutPorUnidade, { linhas: linhasPorUnidade, totalLinhas: 4, grupos: gruposPorUnidade, totalGeral: { t1: 4, t2: 40.333 } }));
    expect(t.cabecalhos).toEqual([
      { titulo: 'Data agendada', alinhamento: 'esquerda' },
      { titulo: expect.any(String), alinhamento: 'esquerda' },
      { titulo: 'Idade (anos)', alinhamento: 'direita' },
    ]);
    expect(t.linhas.map((l) => l.tipo)).toEqual(['grupo', 'detalhe', 'detalhe', 'detalhe', 'subtotal', 'grupo', 'detalhe', 'subtotal']);
    expect(t.linhas[0]).toMatchObject({ tipo: 'grupo', nivel: 1, texto: 'Unidade realizadora: 1234567-UBS Alfa', continuacao: false });
    expect(t.linhas[1]).toMatchObject({ tipo: 'detalhe', celulas: ['01/12/2026', 'Ana Teste', '30'] });
    expect(t.linhas[4]).toMatchObject({
      tipo: 'subtotal',
      nivel: 1,
      itens: [
        { rotulo: 'Quantidade', valor: '3' },
        { rotulo: 'Média de idade', valor: '40,33 anos' },
      ],
    });
    expect(t.linhas[6]).toMatchObject({ tipo: 'detalhe', celulas: ['03/12/2026', 'Dora Inventada', ''] });
    expect(t.linhas[7]).toMatchObject({
      tipo: 'subtotal',
      itens: [
        { rotulo: 'Quantidade', valor: '1' },
        { rotulo: 'Média de idade', valor: '—' },
      ],
    });
    expect(t.totalGeral).toEqual([
      { chave: 't1', rotulo: 'Quantidade', valor: '4' },
      { chave: 't2', rotulo: 'Média de idade', valor: '40,33 anos' },
    ]);
  });

  it('o grupo que passa da página fecha só onde termina e reabre como "(continuação)"', () => {
    const base = { totalLinhas: 4, tamanhoPagina: 2, paginas: 2, totalGeral: { t1: 4, t2: 40.333 } };
    const p1 = montarTabela(resultado(porUnidade, layoutPorUnidade, { ...base, pagina: 1, linhas: linhasPorUnidade.slice(0, 2), grupos: [gruposPorUnidade[0]!] }));
    expect(p1.linhas.map((l) => l.tipo)).toEqual(['grupo', 'detalhe', 'detalhe']);
    const p2 = montarTabela(resultado(porUnidade, layoutPorUnidade, { ...base, pagina: 2, linhas: linhasPorUnidade.slice(2), grupos: gruposPorUnidade }));
    expect(p2.linhas.map((l) => l.tipo)).toEqual(['grupo', 'detalhe', 'subtotal', 'grupo', 'detalhe', 'subtotal']);
    expect(p2.linhas[0]).toMatchObject({ texto: 'Unidade realizadora: 1234567-UBS Alfa', continuacao: true });
    expect(p2.linhas[1]).toMatchObject({ celulas: ['02/12/2026', 'Caio Ficticio', '40'] });
    expect(p2.linhas[2]).toMatchObject({ itens: [{ rotulo: 'Quantidade', valor: '3' }, expect.anything()] });
    expect(p2.linhas[3]).toMatchObject({ continuacao: false });
  });

  it('grupos em dois níveis: o de dentro "junto ao anterior" sai na mesma linha; sem valor, "Não informado"', () => {
    const spec = normalizada({
      modo: 'analitico',
      colunas: [{ campo: 'hora_inicial' }, { campo: 'paciente' }],
      agrupamentos: [{ campo: 'data_agendada', granularidade: 'dia' }, { campo: 'unidade_realizadora' }],
      totalizadores: [{ id: 't1', funcao: 'contagem' }],
    });
    const layout: LayoutRelatorio = {
      ...layoutPadrao(spec, 'Agendamentos por data'),
      grupos: [
        { cabecalho: [{ texto: 'Data: ' }, { campo: 'data_agendada' }], rodape: [{ rotulo: 'Total do dia', totalizador: 't1' }] },
        { cabecalho: [{ texto: 'Unidade: ' }, { campo: 'unidade_realizadora' }], juntoAoAnterior: true, rodape: [{ rotulo: 'Total da unidade', totalizador: 't1' }] },
      ],
    };
    const dia = { 'data_agendada:dia': '2026-12-01' };
    const linhas = [
      { ...dia, unidade_realizadora: 'UBS Alfa', hora_inicial: '07:00', paciente: 'Ana Teste' },
      { ...dia, unidade_realizadora: 'UBS Alfa', hora_inicial: '07:20', paciente: 'Bruno Exemplo' },
      { ...dia, unidade_realizadora: null, hora_inicial: '08:00', paciente: 'Caio Ficticio' },
    ];
    const grupos = [
      { nivel: 1, valores: dia, inicio: 0, linhas: 3, totais: { t1: 3 } },
      { nivel: 2, valores: { ...dia, unidade_realizadora: 'UBS Alfa' }, inicio: 0, linhas: 2, totais: { t1: 2 } },
      { nivel: 2, valores: { ...dia, unidade_realizadora: null }, inicio: 2, linhas: 1, totais: { t1: 1 } },
    ];
    const t = montarTabela(resultado(spec, layout, { linhas, grupos, totalLinhas: 3, totalGeral: { t1: 3 } }));
    expect(t.linhas.map((l) => (l.tipo === 'grupo' ? `grupo ${l.nivel}: ${l.texto}` : l.tipo === 'subtotal' ? `subtotal ${l.nivel}: ${l.itens.map((i) => `${i.rotulo} ${i.valor}`).join(', ')}` : l.tipo))).toEqual([
      'grupo 2: Data: 01/12/2026  ·  Unidade: UBS Alfa',
      'detalhe',
      'detalhe',
      'subtotal 2: Total da unidade 2',
      'grupo 2: Data: 01/12/2026  ·  Unidade: Não informado',
      'detalhe',
      'subtotal 2: Total da unidade 1',
      'subtotal 1: Total do dia 3',
    ]);
  });

  it('sintético: o último nível vira linha, com os totais nas colunas', () => {
    const spec = normalizada({
      modo: 'sintetico',
      agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'profissional' }],
      totalizadores: [
        { id: 't1', funcao: 'contagem' },
        { id: 't2', funcao: 'contagem', rotulo: 'Não compareceram', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
      ],
    });
    const layout = layoutPadrao(spec, 'Faltas por profissional');
    const linhas = [
      { unidade_realizadora: 'UBS Alfa', profissional: 'Dra. Teste Um', t1: 3, t2: 1 },
      { unidade_realizadora: 'UBS Alfa', profissional: 'Dr. Teste Dois', t1: 2, t2: 0 },
      { unidade_realizadora: 'UBS Beta', profissional: 'Dra. Teste Tres', t1: 2, t2: 0 },
    ];
    const grupos = [
      { nivel: 1, valores: { unidade_realizadora: 'UBS Alfa' }, inicio: 0, linhas: 2, totais: { t1: 5, t2: 1 } },
      { nivel: 1, valores: { unidade_realizadora: 'UBS Beta' }, inicio: 2, linhas: 1, totais: { t1: 2, t2: 0 } },
    ];
    const t = montarTabela(resultado(spec, layout, { linhas, grupos, totalLinhas: 3, totalGeral: { t1: 7, t2: 1 } }));
    expect(t.cabecalhos.map((c) => `${c.titulo} (${c.alinhamento})`)).toEqual(['Profissional (esquerda)', 'Quantidade (direita)', 'Não compareceram (direita)']);
    expect(t.linhas.map((l) => (l.tipo === 'detalhe' ? l.celulas.join(' | ') : l.tipo === 'grupo' ? l.texto : l.tipo === 'subtotal' ? l.itens.map((i) => `${i.rotulo}: ${i.valor}`).join(', ') : l.tipo))).toEqual([
      'Unidade realizadora: UBS Alfa',
      'Dra. Teste Um | 3 | 1',
      'Dr. Teste Dois | 2 | 0',
      'Quantidade: 5, Não compareceram: 1',
      'Unidade realizadora: UBS Beta',
      'Dra. Teste Tres | 2 | 0',
      'Quantidade: 2, Não compareceram: 0',
    ]);
    expect(t.totalGeral).toEqual([
      { chave: 't1', rotulo: 'Quantidade', valor: '7' },
      { chave: 't2', rotulo: 'Não compareceram', valor: '1' },
    ]);
  });

  it('sintético sem grupo é só o total geral; o detalhe em linhas de texto vira um registro por linha', () => {
    const soTotal = normalizada({ modo: 'sintetico', totalizadores: [{ id: 't1', funcao: 'contagem' }] });
    const t = montarTabela(resultado(soTotal, layoutPadrao(soTotal, 'Quantos agendamentos'), { totalLinhas: 0, totalGeral: { t1: 42 } }));
    expect(t.cabecalhos).toEqual([]);
    expect(t.linhas).toEqual([]);
    expect(t.totalGeral).toEqual([{ chave: 't1', rotulo: 'Quantidade', valor: '42' }]);

    const spec = normalizada({ modo: 'analitico', colunas: [{ campo: 'paciente' }, { campo: 'paciente_idade' }, { campo: 'situacao' }], totalGeral: false });
    const layout: LayoutRelatorio = {
      ...layoutPadrao(spec, 'Conferência'),
      detalhe: {
        modo: 'linhas',
        linhas: [
          [{ campo: 'paciente' }, { campo: 'paciente_idade', prefixo: ', ', sufixo: ' anos' }],
          [{ texto: 'Situação: ' }, { campo: 'situacao' }],
        ],
      },
    };
    const linhas = [
      { paciente: 'Ana Teste', paciente_idade: 30, situacao: 'FALTOU' },
      { paciente: 'Bruno Exemplo', paciente_idade: null, situacao: 'AGENDADO' },
    ];
    const r = montarTabela(resultado(spec, layout, { linhas, totalLinhas: 2 }));
    expect(r.cabecalhos).toEqual([{ titulo: 'Registro', alinhamento: 'esquerda' }]);
    expect(r.linhas).toEqual([
      { tipo: 'texto', chave: 'l0', linhas: ['Ana Teste, 30 anos', 'Situação: Faltou'] },
      { tipo: 'texto', chave: 'l1', linhas: ['Bruno Exemplo', 'Situação: Agendado'] },
    ]);
    expect(r.totalGeral).toEqual([]);
  });
});

describe('resultado na tela (acessibilidade)', () => {
  it('tabela com legenda e cabeçalhos, escopo, filtros usados, continuação, páginas e total geral', () => {
    const r = resultado(porUnidade, layoutPorUnidade, { pagina: 2, paginas: 2, tamanhoPagina: 2, totalLinhas: 4, linhas: linhasPorUnidade.slice(2), grupos: gruposPorUnidade, totalGeral: { t1: 4, t2: 40.333 } });
    const html = renderToStaticMarkup(createElement(ResultadoRelatorioView, { resultado: r, onPagina: () => undefined }));
    expect(html).toContain('<caption class="sr-only">Agendamentos por unidade, página 2 de 2</caption>');
    expect(html).toContain('scope="col"');
    expect(html).toContain('Unidade: UBS Alfa');
    expect(html).toContain('08/12/2026');
    expect(html).toContain('Data agendada: 01/12/2026 a 31/12/2026');
    expect(html).toContain('(continuação)');
    expect(html).toContain('aria-label="Páginas do relatório"');
    expect(html).toContain('Linhas 3 a 4 de 4');
    expect(html).toContain('Total geral');
    expect(html).toContain('40,33 anos');
    expect(html).toContain('tabIndex="-1"'.toLowerCase());
  });

  it('sem registro, a mensagem clara no lugar da tabela; truncado, o aviso com o teto da tela', () => {
    const vazio = renderToStaticMarkup(createElement(ResultadoRelatorioView, { resultado: resultado(porUnidade, layoutPorUnidade, {}), onPagina: () => undefined }));
    expect(vazio).toContain('Nenhum registro encontrado');
    expect(vazio).not.toContain('<table');
    const truncado = renderToStaticMarkup(
      createElement(ResultadoRelatorioView, {
        resultado: resultado(porUnidade, layoutPorUnidade, { linhas: linhasPorUnidade, grupos: gruposPorUnidade, totalLinhas: 12345, paginas: 50, truncado: true }),
        onPagina: () => undefined,
      }),
    );
    expect(truncado).toContain('O relatório tem 12.345 linhas e a tela mostra até 10.000');
  });

  it('período sem registro com os dias sem registro: os grupos com 0 e o total geral aparecem (como no PDF), com o aviso', () => {
    const spec = normalizada({
      modo: 'sintetico',
      periodo: { tipo: 'absoluto', de: '2026-12-01', ate: '2026-12-03' },
      agrupamentos: [{ campo: 'data_agendada', granularidade: 'dia', incluirVazios: true }],
      totalizadores: [{ id: 't1', funcao: 'contagem' }],
    });
    const dias = ['2026-12-01', '2026-12-02', '2026-12-03'].map((dia, i) => ({ nivel: 1, valores: { 'data_agendada:dia': dia }, inicio: 0, linhas: 0, totais: { t1: 0 }, caminho: String(i) }));
    const r = resultado(spec, layoutPadrao(spec, 'Por dia'), { grupos: dias as never, linhas: dias.map((g) => ({ 'data_agendada:dia': g.valores['data_agendada:dia'], t1: 0 })) as never, totalGeral: { t1: 0 } });
    const html = renderToStaticMarkup(createElement(ResultadoRelatorioView, { resultado: r, onPagina: () => undefined }));
    expect(html).not.toContain('Nenhum registro encontrado');
    expect(html).toContain('os grupos aparecem com os totais zerados');
    for (const dia of ['01/12/2026', '02/12/2026', '03/12/2026']) expect(html).toContain(dia);
    expect(html).toContain('Total geral');
  });

  it('dois totais com o mesmo rótulo dado pela pessoa: a lista não repete a chave (o React não reclama)', () => {
    const spec = normalizada({
      modo: 'analitico',
      colunas: [{ campo: 'paciente' }],
      agrupamentos: [{ campo: 'unidade_realizadora' }],
      totalizadores: [
        { id: 't1', funcao: 'contagem', rotulo: 'Total' },
        { id: 't2', funcao: 'contagem', rotulo: 'Total', condicoes: [{ campo: 'situacao', operador: 'igual', valores: ['CONFIRMADO'] }] },
      ],
      subtotais: true,
      totalGeral: true,
    });
    const avisos = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const r = resultado(spec, layoutPadrao(spec, 'Totais'), {
        linhas: [{ paciente: 'Ana Teste', unidade_realizadora: 'UBS Alfa' }] as never,
        totalLinhas: 1,
        grupos: [{ nivel: 1, valores: { unidade_realizadora: 'UBS Alfa' }, inicio: 0, linhas: 1, totais: { t1: 1, t2: 0 } }] as never,
        totalGeral: { t1: 1, t2: 0 },
      });
      renderToStaticMarkup(createElement(ResultadoRelatorioView, { resultado: r, onPagina: () => undefined }));
      expect(avisos.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('same key'))).toEqual([]);
    } finally {
      avisos.mockRestore();
    }
  });

  it('a região viva existe antes do resultado e anuncia; o erro vem como alerta', () => {
    const execucao = { resultado: null, erro: null, carregando: false, anuncio: 'Relatório gerado com 4 linhas.', executar: async () => null, limpar: () => undefined };
    const html = renderToStaticMarkup(createElement(AreaDoResultado, { execucao, onPagina: () => undefined }));
    expect(html).toContain('role="status" aria-live="polite" class="sr-only">Relatório gerado com 4 linhas.</p>');
    const comErro = renderToStaticMarkup(
      createElement(AreaDoResultado, {
        execucao: { ...execucao, erro: { mensagem: 'A consulta demorou demais. Use um período ou filtro menor.', codigo: 'CONSULTA_DEMORADA', status: 422, erros: [], campos: {} } },
        onPagina: () => undefined,
      }),
    );
    expect(comErro).toContain('role="alert"');
    expect(comErro).toContain('A consulta demorou demais');
  });
});
