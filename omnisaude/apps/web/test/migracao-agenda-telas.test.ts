import {
  COLUNAS_AGENDAMENTOS,
  COLUNAS_AGENDAS,
  ENTIDADES_MIGRACAO,
  gruposDaEntidade,
  type CampoDePara,
  type ContagensMigracao,
  type DetalheMigracao,
  type EntidadeMigracaoInfo,
  type PreviaMigracao,
  type TabelaConferencia,
} from '@omnisaude/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EtapaArquivo, EtapaEntidade, EtapaMapeamento, EtapaModelo } from '../src/components/migracao/etapas-envio';
import { EtapaConferencia, EtapaPrevia } from '../src/components/migracao/etapas-resultado';
import { codigoDoDePara, comparacaoComLegado, dependenciaPendente, gravadoAteAgora, numeroDoLegado, numerosDaPrevia, textoDaDiferenca, valoresSemCorrespondencia } from '../src/components/migracao/regras';

/*
 * Fase 1, entrega 2 (migração do legado da agenda): as telas da migração servem às agendas, às cotas do dia e aos
 * agendamentos. Os grupos do modelo e do mapeamento vêm da entidade; a falta da importação anterior aparece antes do
 * envio; a prévia mostra os números e as listas próprias e o de-para dos valores; a conferência traz as tabelas para
 * comparar com os relatórios do legado. Dados sintéticos.
 */

vi.mock('@/lib/session', () => ({
  useSession: () => ({ me: { tenant: { timeZone: 'America/Sao_Paulo' } }, can: () => true }),
}));

const ID = '0193f1f1-0000-7000-8000-0000000000a1';

const contagens = (c: Partial<ContagensMigracao> = {}): ContagensMigracao => ({
  linhas: 27,
  novos: 17,
  alterados: 0,
  iguais: 0,
  vinculados: 0,
  recusados: 9,
  duplicadosNoArquivo: 1,
  duplicadosNaBase: 0,
  possiveisDuplicidades: 0,
  comAviso: 4,
  motivosRecusa: { VALOR_SEM_DE_PARA: 1, AGENDA_NAO_IMPORTADA: 1 },
  motivosAviso: { ACIMA_DAS_VAGAS: 1 },
  criteriosDuplicado: { CODIGO: 1 },
  criteriosVinculo: {},
  extras: { passados: 10, futuros: 7, conflitos: 2, encaixes: 2 },
  ...c,
});

const info = (entidade: 'AGENDAS' | 'AGENDAMENTOS', aplicadaEm: string[]): EntidadeMigracaoInfo => ({
  entidade,
  ...ENTIDADES_MIGRACAO[entidade],
  depende: ENTIDADES_MIGRACAO[entidade].depende,
  colunas: [...(entidade === 'AGENDAS' ? COLUNAS_AGENDAS : COLUNAS_AGENDAMENTOS)],
  dependenciaAplicadaEm: aplicadaEm,
});

const dePara: CampoDePara[] = [
  {
    campo: 'situacao',
    rotulo: 'Situação',
    opcoes: [
      { codigo: 'AGENDADO', rotulo: 'Agendado' },
      { codigo: 'FALTOU', rotulo: 'Faltou' },
    ],
    valores: [
      { chave: 'AGENDADO', exemplo: 'Agendado', linhas: 10, codigo: 'AGENDADO', automatico: true },
      { chave: 'NAO VEIO', exemplo: 'Não veio', linhas: 2, codigo: null, automatico: false },
    ],
  },
];

describe('regras das entidades da agenda', () => {
  it('números da prévia: sem as possíveis duplicidades, com os números próprios que aparecem', () => {
    const n = numerosDaPrevia(contagens(), 'AGENDAMENTOS');
    expect(n.map((x) => x.chave)).toEqual(['linhas', 'novos', 'alterados', 'iguais', 'vinculados', 'recusados', 'duplicados', 'avisos', 'passados', 'futuros', 'conflitos', 'encaixes']);
    expect(n.find((x) => x.chave === 'conflitos')).toMatchObject({ rotulo: 'Com conflito', valor: 2, tom: 'warn' });
    expect(n.find((x) => x.chave === 'passados')).toMatchObject({ rotulo: 'Do passado', valor: 10, tom: 'default' });
    expect(n.find((x) => x.chave === 'duplicados')).toMatchObject({ valor: 1, dica: 'Código repetido no arquivo: vale a primeira linha' });
    // Nas agendas, as linhas são os turnos e os outros números contam as agendas.
    expect(numerosDaPrevia(contagens({ extras: {} }), 'AGENDAS')[0]).toMatchObject({ chave: 'linhas', dica: 'Uma por turno; os outros números contam as agendas' });
    // As pessoas continuam com os números delas.
    expect(numerosDaPrevia(contagens()).map((x) => x.chave)).toContain('possiveis');
  });

  it('o que a aplicação gravou, sem falar em cadastro', () => {
    expect(gravadoAteAgora(null, 'AGENDAMENTOS')).toBe('nada novo, alterado ou vinculado até aqui');
    expect(gravadoAteAgora({ novos: 8, alterados: 1, vinculados: 0 }, 'AGENDAMENTOS')).toBe('8 novos, 1 alterado e 0 vinculados');
  });

  it('aviso de dependência antes do envio, pelo sistema escolhido', () => {
    expect(dependenciaPendente(info('AGENDAMENTOS', []), 'ASSESSOR_PUBLICO')).toBe(
      'Ainda não há importação de agendas aplicada do Assessor Público. Aplique a de agendas antes: agendamentos acham os códigos do sistema anterior nela, e o arquivo é recusado até lá.',
    );
    expect(dependenciaPendente(info('AGENDAMENTOS', ['ASSESSOR_PUBLICO']), 'ASSESSOR_PUBLICO')).toBeNull();
    expect(dependenciaPendente(info('AGENDAMENTOS', ['ASSESSOR_PUBLICO']), 'OUTRO')).toMatch(/Outro sistema/);
    // Sem dependência (pessoas) ou sem a lista da API: nada a avisar.
    expect(dependenciaPendente({ rotulo: 'Pessoas', depende: null }, 'ASSESSOR_PUBLICO')).toBeNull();
    expect(dependenciaPendente({ rotulo: 'Agendas', depende: 'PESSOAS' }, 'ASSESSOR_PUBLICO')).toBeNull();
  });

  it('de-para: o escolhido na tela vale por cima do da prévia; os sem correspondência são contados', () => {
    const v = dePara[0]!.valores[1]!;
    expect(codigoDoDePara({}, 'situacao', v)).toBeNull();
    expect(codigoDoDePara({ situacao: { 'NAO VEIO': 'FALTOU' } }, 'situacao', v)).toBe('FALTOU');
    // Nenhum de propósito sobre um reconhecido.
    expect(codigoDoDePara({ situacao: { AGENDADO: null } }, 'situacao', dePara[0]!.valores[0]!)).toBeNull();
    expect(valoresSemCorrespondencia(dePara, {})).toBe(1);
    expect(valoresSemCorrespondencia(dePara, { situacao: { 'NAO VEIO': 'FALTOU' } })).toBe(0);
  });

  it('comparação com o relatório do legado: a diferença por mês e no total (com todos os meses digitados)', () => {
    const tabela: Pick<TabelaConferencia, 'colunas' | 'linhas' | 'total'> = {
      colunas: [
        { chave: 'TOTAL', rotulo: 'Total' },
        { chave: 'AG07', rotulo: 'Agendamentos (AG07)' },
      ],
      linhas: [
        { chave: '2026-10', rotulo: 'out/2026', valores: [12, 10] },
        { chave: '2026-11', rotulo: 'nov/2026', valores: [5, 5] },
      ],
      total: [17, 15],
    };
    expect(numeroDoLegado('1.234')).toBe(1234);
    expect(numeroDoLegado(' 12 ')).toBe(12);
    expect(numeroDoLegado('12a')).toBeNull();
    expect(numeroDoLegado('')).toBeNull();
    const parcial = comparacaoComLegado(tabela, 'AG07', { '2026-10': '11' });
    expect(parcial.linhas.map((l) => [l.omni, l.legado, l.diferenca])).toEqual([
      [10, 11, -1],
      [5, null, null],
    ]);
    expect(parcial.total).toEqual({ omni: 15, legado: null, diferenca: null });
    expect(comparacaoComLegado(tabela, 'AG07', { '2026-10': '10', '2026-11': '5' }).total).toEqual({ omni: 15, legado: 15, diferenca: 0 });
    expect([textoDaDiferenca(null), textoDaDiferenca(0), textoDaDiferenca(2), textoDaDiferenca(-1)]).toEqual(['—', 'Confere', '2 a mais no OmniSaúde', '1 a menos no OmniSaúde']);
  });
});

describe('telas do envio', () => {
  it('entidade: a ordem da migração e de que cada uma depende', () => {
    const entidades = (['PESSOAS', 'AGENDAS', 'COTAS_DIA', 'AGENDAMENTOS'] as const).map((e) => ({ entidade: e, ...ENTIDADES_MIGRACAO[e], colunas: [] }) as EntidadeMigracaoInfo);
    const html = renderToStaticMarkup(createElement(EtapaEntidade, { entidades, valor: 'AGENDAMENTOS', onEscolher: () => {}, onContinuar: () => {} }));
    expect(html).toContain('A ordem é pessoas, agendas (e as cotas do dia, se houver), agendamentos, atendimentos e encaminhamentos');
    expect(html).toContain('Depois de: Pessoas');
    expect(html.match(/Depois de: Agendas/g)).toHaveLength(2);
  });

  it('modelo e mapeamento: os grupos são os da entidade, com um seletor rotulado por campo', () => {
    const modelo = renderToStaticMarkup(createElement(EtapaModelo, { info: info('AGENDAMENTOS', []), onVoltar: () => {}, onContinuar: () => {} }));
    for (const g of gruposDaEntidade(COLUNAS_AGENDAMENTOS)) expect(modelo).toContain(`>${g}</h3>`);
    expect(modelo).not.toContain('tela Pessoa');
    expect(modelo).toContain('de-para da prévia');

    const imp = {
      id: ID,
      entidade: 'AGENDAMENTOS',
      arquivo: 'agendamentos.csv',
      tamanhoBytes: 2048,
      estrutura: {
        formato: 'CSV',
        codificacao: 'UTF8',
        separador: ';',
        planilha: null,
        planilhas: [],
        linhaCabecalho: 1,
        colunas: [
          { indice: 0, cabecalho: 'codigo_legado', exemplos: ['A-1'] },
          { indice: 1, cabecalho: 'codigo_agenda', exemplos: ['AG-1'] },
        ],
        avisos: [],
      },
      mapeamento: { codigo_legado: 0, codigo_agenda: 1 },
      origemMapeamento: 'AUTOMATICO',
      avisos: [],
      erro: null,
    } as unknown as DetalheMigracao;
    const html = renderToStaticMarkup(createElement(EtapaMapeamento, { imp, colunas: [...COLUNAS_AGENDAMENTOS], onResposta: () => {}, onRecomecar: () => {} }));
    expect(html.match(/<select/g)).toHaveLength(COLUNAS_AGENDAMENTOS.length);
    for (const g of gruposDaEntidade(COLUNAS_AGENDAMENTOS)) expect(html).toContain(`>${g}</legend>`);
    expect(html).toContain('O campo sem coluna fica vazio, ou com o padrão explicado no modelo.');
  });

  it('arquivo: avisa antes do envio que a importação anterior falta no sistema escolhido', () => {
    const props = { entidade: 'AGENDAMENTOS' as const, descartada: null, onVoltar: () => {}, onRecebido: () => {} };
    const falta = renderToStaticMarkup(createElement(EtapaArquivo, { ...props, info: info('AGENDAMENTOS', []) }));
    expect(falta).toContain('Falta uma importação antes desta');
    expect(falta).toContain('Ainda não há importação de agendas aplicada do Assessor Público');
    const pronta = renderToStaticMarkup(createElement(EtapaArquivo, { ...props, info: info('AGENDAMENTOS', ['ASSESSOR_PUBLICO']) }));
    expect(pronta).not.toContain('Falta uma importação antes desta');
  });
});

describe('prévia e conferência dos agendamentos', () => {
  const previa: PreviaMigracao = {
    novos: [],
    alterados: [],
    vinculados: [],
    possiveisDuplicidades: [],
    recusados: [{ linha: 5, codigo: 'A-9', motivo: 'VALOR_SEM_DE_PARA', campo: 'situacao', mensagem: 'Valor sem correspondência no de-para', valor: 'Talvez' }],
    duplicados: [{ linha: 9, codigo: 'A-1', criterio: 'CODIGO', onde: 'ARQUIVO', linhaOriginal: 2, codigoOriginal: 'A-1', dadosDiferentes: true }],
    avisos: [{ linha: 7, codigo: 'A-5', motivo: 'ACIMA_DAS_VAGAS', campo: null }],
    cortadas: false,
    listas: [
      {
        chave: 'agendamentosNovos',
        rotulo: 'Agendamentos novos',
        descricao: 'Os agendamentos que a importação cria (amostra).',
        colunas: ['Código no sistema anterior', 'Agenda no sistema anterior', 'Data', 'Hora', 'Situação', 'Quando'],
        itens: [{ linha: 2, codigo: 'A-1', valores: ['A-1', 'AG-1', '01/12/2026', '08:00', 'Chegou', 'Passado'] }],
        total: 1,
      },
      { chave: 'conflitos', rotulo: 'Com conflito', descricao: 'Entram assim mesmo e ficam nas pendências.', colunas: ['Código no sistema anterior', 'Conflito'], itens: [], total: 0 },
    ],
    dePara,
  };

  it('prévia: números próprios, o de-para com um seletor rotulado por valor e as listas da entidade', () => {
    const imp = {
      id: ID,
      entidade: 'AGENDAMENTOS',
      status: 'PREVIA',
      processamento: null,
      contagens: contagens(),
      previa,
      previaEm: '2026-12-09T12:00:00.000Z',
      expiraEm: null,
      mapeamento: { codigo_legado: 0 },
      avisos: ['1 valor(es) do arquivo sem correspondência no de-para: escolha o que cada um é no OmniSaúde e gere a prévia de novo (senão as linhas com eles ficam de fora).'],
      erro: null,
    } as unknown as DetalheMigracao;
    const html = renderToStaticMarkup(createElement(EtapaPrevia, { imp, onResposta: () => {}, onRemapear: () => {}, onRecomecar: () => {} }));
    expect(html).toContain('Do passado');
    expect(html).toContain('De hoje em diante');
    expect(html).not.toContain('Possíveis duplicidades');
    // De-para: o rótulo de cada seletor é o valor do arquivo; o reconhecido sozinho tem o selo.
    expect(html).toContain('De-para dos valores');
    expect(html).toContain('<label for="mig-depara-situacao-NAO_VEIO" class="font-medium text-slate-900">Não veio</label>');
    expect(html).toContain('id="mig-depara-situacao-NAO_VEIO"');
    expect(html.match(/Reconhecido/g)).toHaveLength(1);
    expect(html).toContain('— Sem correspondência: as linhas ficam de fora —');
    expect(html).toContain('1 valor(es) sem correspondência');
    expect(html).toContain('Gerar a prévia com este de-para');
    // As listas da entidade no lugar das de pessoas.
    expect(html).toContain('Agendamentos novos (1)');
    expect(html).toContain('Com conflito (0)');
    expect(html).not.toContain('Já cadastrados (');
    expect(html).toContain('Valor sem correspondência no de-para');
  });

  it('conferência: os rótulos da entidade, a quebra por mês e a tabela para comparar com o legado, e os avisos da aplicação', () => {
    const linha = (categoria: string, rotulo: string, origem: number, destino: number, recusados: number) => ({
      categoria,
      rotulo,
      origem,
      recusados,
      duplicados: 0,
      unificados: 0,
      saldoOutraCategoria: 0,
      destino,
      diferenca: origem - destino,
      naoExplicada: 0,
    });
    const imp = {
      id: ID,
      entidade: 'AGENDAMENTOS',
      status: 'APLICADA',
      processamento: null,
      ultimaAplicada: true,
      aplicadoPor: 'Gestora Teste',
      concluidoEm: '2026-12-09T12:10:00.000Z',
      resultado: { ...contagens(), lotes: 2, recusadosNaAplicacao: [], avisosNaAplicacao: [{ linha: 7, codigo: 'A-5', motivo: 'ACIMA_DAS_VAGAS', campo: null }] },
      conferencia: {
        geradaEm: '2026-12-09T12:10:00.000Z',
        referencia: '2026-12-09',
        totais: { origem: 27, recusados: 9, duplicados: 1, aceitos: 17, unificados: 0, semDestino: 0, destino: 17, diferenca: 10, naoExplicada: 0, confere: true },
        quebras: [
          { dimensao: 'MES', rotulo: 'Mês', linhas: [linha('2026-11', 'nov/2026', 27, 17, 9)] },
          { dimensao: 'SITUACAO', rotulo: 'Situação', linhas: [linha('AGENDADO', 'Agendado', 27, 17, 9)] },
        ],
        rotulos: { origem: 'Agendamentos no arquivo', destino: 'Agendamentos no OmniSaúde ligados ao arquivo' },
        tabelas: [
          {
            chave: 'AGENDAMENTOS_POR_MES',
            titulo: 'Agendamentos por mês e situação',
            descricao: 'Os agendamentos desta importação no OmniSaúde, pela data agendada.',
            rotuloLinha: 'Mês',
            colunas: [
              { chave: 'TOTAL', rotulo: 'Total' },
              { chave: 'AG07', rotulo: 'Agendamentos (AG07)', dica: 'Sem os cancelados e os remarcados' },
            ],
            linhas: [{ chave: '2026-11', rotulo: 'nov/2026', valores: [17, 15] }],
            total: [17, 15],
          },
        ],
      },
    } as unknown as DetalheMigracao;
    const html = renderToStaticMarkup(createElement(EtapaConferencia, { imp, onAtualizada: () => {}, onRecomecar: () => {} }));
    expect(html).toContain('Agendamentos no arquivo: 27. Agendamentos no OmniSaúde ligados ao arquivo: 17.');
    expect(html).not.toContain('idade calculada');
    // A primeira quebra (o mês) abre sozinha.
    expect(html).toContain('Conferência por mês');
    expect(html).toContain('Agendamentos por mês e situação');
    expect(html).toContain('<span class="font-medium">Agendamentos (AG07):</span> Sem os cancelados e os remarcados.');
    expect(html).toContain('Comparar com o relatório do legado');
    expect(html).toContain('aria-label="Agendamentos (AG07) no legado, nov/2026"');
    expect(html).toContain('Avisos da aplicação (1)');
    expect(html).toContain('Horário sem vaga livre: entrou numa posição a mais');
  });
});
