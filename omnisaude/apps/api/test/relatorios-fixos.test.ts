import { demoFixtures } from '@omnisaude/database';
import { colunasDoResultado, ERROS_RELATORIO, localDateString, type CampoFormulario, type DefinicaoRelatorioFixo, type EspecificacaoNormalizada } from '@omnisaude/shared';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lerXlsx } from '../src/modules/migracao/leitura/xlsx';
import { RegistroRelatoriosFixos } from '../src/modules/relatorios/fixos';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, FUSO, textoDoPdf, UNIDADE_A, UNIDADE_B, type DadosRelatorios } from './helpers/relatorios';

/**
 * Relatórios fixos com o desenho dos AG do legado (docs/RELATORIOS.md, "Os AG do legado"), montados só aqui, como
 * relatórios de TESTE sobre dados sintéticos: os AG de verdade entram na entrega 4. No lugar dos campos pendentes
 * (códigos e unidade solicitante, entregas 2 e 3) entram campos que já existem (o CNES, o tipo de consulta, a unidade
 * realizadora), para provar o motor: quatro níveis em paisagem, grupos com cabeçalho, subtotais e totais com rótulo,
 * contagens condicionais, quebra de página por grupo, grupo vazio e detalhe em uma ou duas linhas.
 */

const enabled = await pgAvailable();

const MARCO = { de: '2031-03-10', ate: '2031-03-14' };
const periodo = (campo: string, rotulo: string, padrao = 'hoje'): CampoFormulario => ({ chave: 'periodo', rotulo, tipo: 'periodo', campo, obrigatorio: true, padrao });
const colunas = (...campos: string[]) => campos.map((campo) => ({ campo }));
const teste = (d: Omit<DefinicaoRelatorioFixo, 'descricao' | 'categoria' | 'palavrasChave' | 'permissoes'> & Partial<DefinicaoRelatorioFixo>): DefinicaoRelatorioFixo => ({
  descricao: `${d.titulo}.`,
  categoria: 'Teste',
  palavrasChave: [],
  permissoes: [],
  ...d,
});

/** Como o AG02: quatro níveis (o 4º é o tipo de consulta, no lugar da unidade solicitante), paisagem, CPF opcional. */
const AG02 = teste({
  id: 'TESTE_AG02',
  codigo: 'T02',
  titulo: 'Agendamentos por Unidade - Analítico (teste)',
  camposOpcionais: ['marcado_por_cpf'],
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas(
      'hora_inicial',
      'paciente_codigo',
      'paciente',
      'data_agendada',
      'paciente_sexo',
      'paciente_data_nascimento',
      'paciente_telefone_fixo',
      'paciente_telefone',
      'paciente_municipio',
      'paciente_uf',
      'marcado_por_cpf',
      'marcado_por',
    ),
    agrupamentos: [
      { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_cnes'] },
      { campo: 'profissional', exibir: ['cbo', 'especialidade'] },
      { campo: 'agenda' },
      { campo: 'tipo' },
    ],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }],
    totalGeral: false,
    ordenacao: [{ campo: 'hora_inicial' }],
  },
  formulario: [periodo('data_agendada', 'Data do agendamento'), { chave: 'digitacao', rotulo: 'Data de digitação', tipo: 'datas', campo: 'marcado_em', obrigatorio: false }],
  layout: {
    orientacao: 'paisagem',
    titulo: 'Agendamentos por Unidade - Analítico (teste)',
    filtrosNoCabecalho: true,
    grupos: [
      {
        cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_realizadora_cnes', sufixo: '-' }, { campo: 'unidade_realizadora' }],
        rodape: [{ rotulo: 'Total por Unidade Realizadora', totalizador: 'agendamentos' }],
      },
      {
        cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional' }, { texto: '    Especialidade: ' }, { campo: 'cbo', sufixo: '-' }, { campo: 'especialidade' }],
        rodape: [{ rotulo: 'Agendamentos por Profissional', totalizador: 'agendamentos' }],
      },
      { cabecalho: [{ texto: 'Agenda: ' }, { campo: 'agenda' }], rodape: [] },
      { cabecalho: [{ texto: 'Tipo: ' }, { campo: 'tipo' }], rodape: [] },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        { titulo: 'Horário', partes: [{ campo: 'hora_inicial' }], largura: 1 },
        { titulo: 'Paciente', partes: [{ campo: 'paciente_codigo', sufixo: '-' }, { campo: 'paciente' }], largura: 4 },
        { titulo: 'Dt. Agendada', partes: [{ campo: 'data_agendada' }], largura: 1.5 },
        { titulo: 'Sexo', partes: [{ campo: 'paciente_sexo', formato: 'valor' }], largura: 0.6 },
        { titulo: 'Dt. Nasc.', partes: [{ campo: 'paciente_data_nascimento' }], largura: 1.5 },
        { titulo: 'Telefone/Cel', partes: [{ campo: 'paciente_telefone_fixo', sufixo: ' / ' }, { campo: 'paciente_telefone' }], largura: 3 },
        { titulo: 'Município', partes: [{ campo: 'paciente_municipio' }, { campo: 'paciente_uf', prefixo: ' - ' }], largura: 2 },
        { titulo: 'Usuário', partes: [{ campo: 'marcado_por_cpf', sufixo: '-' }, { campo: 'marcado_por' }], largura: 3.5 },
      ],
    },
    totaisGerais: [],
  },
});

/** Como o AG07: sintético, contagens condicionais, rodapés e totais gerais com rótulos (unidade realizadora no lugar da solicitante). */
const AG07 = teste({
  id: 'TESTE_AG07',
  codigo: 'T07',
  titulo: 'Agendas Marcadas x Realizadas - Analítico (teste)',
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    modo: 'sintetico',
    agrupamentos: [{ campo: 'unidade_realizadora', exibir: ['unidade_realizadora_cnes'] }, { campo: 'especialidade', exibir: ['cbo'] }, { campo: 'data_agendada' }],
    totalizadores: [
      { id: 'agendamentos', funcao: 'contagem' },
      { id: 'nao_executados', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
      { id: 'executados', funcao: 'contagem', condicoes: [{ campo: 'executado', operador: 'igual', valores: [true] }] },
    ],
  },
  formulario: [periodo('data_agendada', 'Período', 'este_mes')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Agendas Marcadas x Realizadas - Analítico (teste)',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_realizadora_cnes', sufixo: ' ' }, { campo: 'unidade_realizadora' }], rodape: [] },
      {
        cabecalho: [{ texto: 'Especialidade: ' }, { campo: 'cbo', sufixo: ' ' }, { campo: 'especialidade' }],
        rodape: [
          { rotulo: 'Total de Agendamentos por Especialidade', totalizador: 'agendamentos' },
          { rotulo: 'Total Não Executados', totalizador: 'nao_executados' },
          { rotulo: 'Total Executados', totalizador: 'executados' },
        ],
      },
      {
        cabecalho: null,
        rodape: [],
        linha: [
          { titulo: 'Data Agendada', partes: [{ campo: 'data_agendada' }], largura: 1 },
          { titulo: 'Qtde Agendamentos', partes: [{ totalizador: 'agendamentos' }], largura: 1, alinhamento: 'direita' },
          { titulo: 'Não Executados', partes: [{ totalizador: 'nao_executados' }], largura: 1, alinhamento: 'direita' },
          { titulo: 'Executados', partes: [{ totalizador: 'executados' }], largura: 1, alinhamento: 'direita' },
        ],
      },
    ],
    detalhe: { modo: 'nenhum' },
    totaisGerais: [
      { rotulo: 'Total Geral por Especialidade', totalizador: 'agendamentos' },
      { rotulo: 'Total Geral não Executados', totalizador: 'nao_executados' },
      { rotulo: 'Total Geral Executados', totalizador: 'executados' },
    ],
  },
});

/** Como o AG09: conferência, quebra de página e grupo vazio por dia, detalhe em duas linhas (sem os códigos pendentes). */
const AG09 = teste({
  id: 'TESTE_AG09',
  codigo: 'T09',
  titulo: 'Conferência de Agendamentos e Atendimentos - Analítico (teste)',
  palavrasChave: ['conferência'],
  especificacao: {
    v: 1,
    fonte: 'conferencia',
    colunas: colunas('paciente_codigo', 'paciente', 'hora', 'situacao_agendamento'),
    agrupamentos: [{ campo: 'unidade', exibir: ['unidade_cnes'] }, { campo: 'profissional' }, { campo: 'data', incluirVazios: true }],
    totalizadores: [
      { id: 'agendados', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }] },
      { id: 'nao_compareceram', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
      { id: 'sem_agenda', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['SEM_AGENDAMENTO'] }] },
    ],
    totalGeral: false,
    ordenacao: [{ campo: 'hora' }],
  },
  formulario: [periodo('data', 'Período', 'este_mes')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Conferência de Agendamentos e Atendimentos - Analítico (teste)',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_cnes', sufixo: ' ' }, { campo: 'unidade' }], rodape: [] },
      { cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional' }], rodape: [] },
      {
        cabecalho: [{ texto: 'Data Agendamento: ' }, { campo: 'data' }],
        quebraPagina: true,
        rodape: [
          { rotulo: 'Total de Agendados', totalizador: 'agendados' },
          { rotulo: 'Total Não Compareceram', totalizador: 'nao_compareceram' },
          { rotulo: 'Total Sem Agenda', totalizador: 'sem_agenda' },
        ],
      },
    ],
    detalhe: {
      modo: 'linhas',
      linhas: [
        [{ texto: 'Paciente: ' }, { campo: 'paciente_codigo', sufixo: ' ' }, { campo: 'paciente' }],
        [
          { campo: 'hora', prefixo: 'Hora Agendamento: ' },
          { campo: 'situacao_agendamento', prefixo: '   Situação: ' },
        ],
      ],
    },
    totaisGerais: [],
  },
});

/** Só para quem regula (permissão a mais na definição). */
const REGULACAO = teste({
  id: 'TESTE_REGULACAO',
  codigo: 'T10',
  titulo: 'Encaminhamentos do período (teste)',
  permissoes: ['regulacao.regular'],
  especificacao: { v: 1, fonte: 'encaminhamentos', colunas: colunas('protocolo', 'paciente', 'situacao') },
  formulario: [periodo('solicitado_em', 'Período')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Encaminhamentos do período (teste)',
    filtrosNoCabecalho: true,
    grupos: [],
    detalhe: { modo: 'colunas', colunas: [{ titulo: 'Protocolo', partes: [{ campo: 'protocolo' }], largura: 1 }] },
    totaisGerais: [],
  },
});

/** Usa um campo pendente (fora dos opcionais): visível e indisponível até a entrega 2. */
const PENDENTE = teste({
  id: 'TESTE_PENDENTE',
  codigo: 'T11',
  titulo: 'Agendamentos por unidade solicitante (teste)',
  especificacao: { v: 1, fonte: 'agendamentos', colunas: colunas('paciente', 'unidade_solicitante') },
  formulario: [periodo('data_agendada', 'Período')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Agendamentos por unidade solicitante (teste)',
    filtrosNoCabecalho: true,
    grupos: [],
    detalhe: { modo: 'colunas', colunas: [{ titulo: 'Paciente', partes: [{ campo: 'paciente' }], largura: 1 }] },
    totaisGerais: [],
  },
});

describe.runIf(enabled)('relatórios fixos (definições de teste no desenho dos AG02, AG07 e AG09)', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let recepcao: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const executar = (token: string, id: string, valores: Record<string, unknown>) => t.http().post(`/api/relatorios/fixos/${id}/executar`).set(auth(token)).send({ valores });
  const exportar = (token: string, id: string, valores: Record<string, unknown>, formato: string) =>
    t.http().post(`/api/relatorios/fixos/${id}/exportar`).set(auth(token)).send({ valores, formato }).buffer(true).parse(binario);
  const hoje = () => localDateString(new Date(), FUSO);
  const cpf = demoFixtures.STAFF.find((s) => s.key === 'recepcao')!.cpf;
  const cpfMascarado = `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;

  beforeAll(async () => {
    t = await startTestApp('relatorios_fixos');
    d = await criarDados(t);
    const registro = t.app.get(RegistroRelatoriosFixos);
    for (const def of [AG02, AG07, AG09, REGULACAO, PENDENTE]) registro.registrar(def);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcao = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('o registro recusa a definição inválida e a lista mostra só as que o papel vê, com a situação de cada uma', async () => {
    const registro = t.app.get(RegistroRelatoriosFixos);
    expect(() => registro.registrar({ ...AG02, id: 'TESTE_RUIM', especificacao: { ...AG02.especificacao, colunas: colunas('nao_existe') } })).toThrow(/nao_existe/);
    expect(registro.buscar('TESTE_RUIM')).toBeUndefined();

    const g = await t.http().get('/api/relatorios/fixos').set(auth(gestora)).expect(200);
    expect(g.body.itens.map((i: { id: string; disponivel: boolean }) => `${i.id}:${i.disponivel}`)).toEqual([
      'TESTE_AG02:true',
      'TESTE_AG07:true',
      'TESTE_AG09:true',
      'TESTE_REGULACAO:true',
      'TESTE_PENDENTE:false',
    ]);
    const pendente = g.body.itens.find((i: { id: string }) => i.id === 'TESTE_PENDENTE');
    expect(pendente).toMatchObject({ codigo: 'T11', categoria: 'Teste', fonte: 'agendamentos', orientacao: 'retrato', motivos: ['Unidade solicitante: previsto na entrega 2.'] });
    expect((await t.http().get('/api/relatorios/fixos?busca=conferencia').set(auth(gestora)).expect(200)).body.itens.map((i: { id: string }) => i.id)).toEqual(['TESTE_AG09']);

    // A recepção não regula: o relatório da regulação nem aparece (404 no detalhe e na execução).
    const r = await t.http().get('/api/relatorios/fixos').set(auth(recepcao)).expect(200);
    expect(r.body.itens.map((i: { id: string }) => i.id)).toEqual(['TESTE_AG02', 'TESTE_AG07', 'TESTE_AG09', 'TESTE_PENDENTE']);
    // O CPF de quem marcou é opcional no AG02: continua disponível para ela.
    expect(r.body.itens[0]).toMatchObject({ disponivel: true, motivos: [] });
    const invisivel = await t.http().get('/api/relatorios/fixos/TESTE_REGULACAO').set(auth(recepcao)).expect(404);
    expect(invisivel.body).toMatchObject({ code: 'RELATORIO_NAO_ENCONTRADO', message: ERROS_RELATORIO.RELATORIO_NAO_ENCONTRADO.mensagem });
    await executar(recepcao, 'TESTE_REGULACAO', { periodo: MARCO }).expect(404);
    await t.http().get('/api/relatorios/fixos/NAO_EXISTE').set(auth(gestora)).expect(404);

    const detalhe = await t.http().get('/api/relatorios/fixos/TESTE_AG02').set(auth(gestora)).expect(200);
    expect(detalhe.body).toMatchObject({ id: 'TESTE_AG02', orientacao: 'paisagem', disponivel: true, valoresIniciais: { periodo: { de: hoje(), ate: hoje() }, digitacao: { de: null, ate: null } } });
    expect(detalhe.body.formulario.map((f: { chave: string }) => f.chave)).toEqual(['periodo', 'digitacao']);
    expect(detalhe.body.layout.grupos).toHaveLength(4);
  });

  it('formulário inválido: 400 FORMULARIO_INVALIDO por campo; o campo pendente: 400 com CAMPO_INDISPONIVEL', async () => {
    const sem = await executar(gestora, 'TESTE_AG02', {}).expect(400);
    expect(sem.body).toMatchObject({ code: 'FORMULARIO_INVALIDO', message: ERROS_RELATORIO.FORMULARIO_INVALIDO.mensagem });
    expect(sem.body.details.map((e: { campo: string }) => e.campo)).toEqual(['periodo']);
    const data = await executar(gestora, 'TESTE_AG02', { periodo: MARCO, digitacao: { de: '2031-02-30' } }).expect(400);
    expect(data.body.details.map((e: { campo: string }) => e.campo)).toEqual(['digitacao']);
    const pendente = await executar(gestora, 'TESTE_PENDENTE', { periodo: MARCO }).expect(400);
    expect(pendente.body.code).toBe('ESPECIFICACAO_INVALIDA');
    expect(pendente.body.details.map((e: { codigo: string }) => e.codigo)).toEqual(['CAMPO_INDISPONIVEL']);
  });

  it('AG02 (teste): quatro níveis com cabeçalho e exibidos, subtotais com rótulo, sem total geral, e o formulário no cabeçalho', async () => {
    const r = await executar(gestora, 'TESTE_AG02', { periodo: MARCO, digitacao: { de: '2031-03-01', ate: null } }).expect(200);
    expect(r.body).toMatchObject({ titulo: AG02.titulo, totalLinhas: 10, totalGeral: null, escopo: { tipo: 'rede' } });
    expect(r.body.filtrosDescritos).toEqual(['Data do agendamento: 10/03/2031 a 14/03/2031', 'Data de digitação: a partir de 01/03/2031']);
    expect(r.body.layout).toEqual(AG02.layout);
    expect(r.body.grupos.map((g: { nivel: number; inicio: number; linhas: number; totais: { agendamentos: number } }) => [g.nivel, g.inicio, g.linhas, g.totais.agendamentos])).toEqual([
      [1, 0, 7, 7],
      [2, 0, 7, 7],
      [3, 0, 5, 5],
      [4, 0, 2, 2],
      [4, 2, 3, 3],
      [3, 5, 2, 2],
      [4, 5, 2, 2],
      [1, 7, 3, 3],
      [2, 7, 3, 3],
      [3, 7, 3, 3],
      [4, 7, 2, 2],
      [4, 9, 1, 1],
    ]);
    expect(r.body.grupos[1].valores).toEqual({
      unidade_realizadora: UNIDADE_A,
      unidade_realizadora_cnes: '9990011',
      profissional: 'Alice Teste Relatório',
      cbo: '225125',
      especialidade: '225125',
    });
    expect(r.body.grupos[4].valores).toMatchObject({ agenda: 'Clínica geral manhã', tipo: 'RETORNO' });
    expect(r.body.linhas.map((l: { hora_inicial: string }) => l.hora_inicial)).toEqual(['08:00', '08:40', '08:20', '09:00', '22:00', '14:00', '15:00', '10:00', '10:00', '10:00']);
    expect(r.body.linhas[0]).toMatchObject({ paciente_codigo: 'T0001', paciente: 'Ana Zulmira Teste', paciente_sexo: 'F', marcado_por: 'Ana Paula Recepção', marcado_por_cpf: cpf });
    // Data de digitação depois da marcação: nada.
    expect((await executar(gestora, 'TESTE_AG02', { periodo: MARCO, digitacao: { de: '2031-03-02' } }).expect(200)).body.totalLinhas).toBe(0);
    const run = await d.db.reportRun.findUniqueOrThrow({ where: { id: r.body.execucaoId } });
    expect(run).toMatchObject({ origin: 'FIXO', reportId: 'TESTE_AG02', modelId: null, title: AG02.titulo, rowCount: 10, ok: true });
    expect(await d.db.auditEntry.count({ where: { action: 'relatorio.executar', entityId: run.id } })).toBe(1);

    // A recepção: o CPF de quem marcou sai da especificação e do arquivo (o resto fica); o escopo é a unidade.
    const rec = await executar(recepcao, 'TESTE_AG02', { periodo: MARCO }).expect(200);
    expect(rec.body).toMatchObject({ totalLinhas: 7, escopo: { tipo: 'unidade', unidade: { nome: UNIDADE_A } } });
    expect(rec.body.colunas.map((c: { chave: string }) => c.chave)).not.toContain('marcado_por_cpf');
    expect(rec.body.especificacao.colunas.map((c: { campo: string }) => c.campo)).not.toContain('marcado_por_cpf');
    expect(JSON.stringify(rec.body)).not.toContain(cpf);
  });

  it('AG02 (teste) em PDF: paisagem, cabeçalhos dos quatro níveis, detalhe em colunas com as partes e os rótulos dos subtotais', async () => {
    const res = await exportar(gestora, 'TESTE_AG02', { periodo: MARCO }, 'pdf').expect(200);
    expect(res.headers['content-disposition']).toBe(`attachment; filename="agendamentos-por-unidade-analitico-teste_${hoje()}.pdf"`);
    const pdf = await PDFDocument.load(res.body);
    const pagina = pdf.getPage(0);
    expect(pagina.getWidth()).toBeGreaterThan(pagina.getHeight());
    const texto = textoDoPdf(res.body);
    for (const trecho of [
      'Consórcio Intermunicipal de Saúde Vale Verde',
      AG02.titulo,
      'Data do agendamento: 10/03/2031 a 14/03/2031',
      `Página 1 de ${pdf.getPageCount()}`,
      `Unidade Realizadora: 9990011-${UNIDADE_A}`,
      'Profissional: Alice Teste Relatório    Especialidade: 225125-Médico clínico',
      'Agenda: Clínica geral manhã',
      'Tipo: Primeira consulta',
      'Tipo: Retorno',
      'Agendamentos por Profissional: 7',
      'Total por Unidade Realizadora: 7',
      `Unidade Realizadora: 9990028-${UNIDADE_B}`,
      'Profissional: Bento Teste Relatório    Especialidade: 225124-Médico pediatra',
      'Total por Unidade Realizadora: 3',
      'T0001-Ana Zulmira Teste',
      'T0003-Célia Social Modelo',
      '(11) 3333-0001 / (11) 99999-0001',
      'São Paulo - SP',
      `${cpfMascarado}-Ana Paula Recep`,
      'Horário',
      'Telefone/Cel',
      'Usuário: Íris Campos Gestora',
    ])
      expect(texto, trecho).toContain(trecho);
    // Sem total geral (a definição não pede).
    expect(texto).not.toContain('Total geral');
    // A recepção: a coluna Usuário sai só com o nome.
    const rec = textoDoPdf((await exportar(recepcao, 'TESTE_AG02', { periodo: MARCO }, 'pdf').expect(200)).body);
    expect(rec).toContain('Ana Paula Recep');
    expect(rec).not.toContain(cpfMascarado);
    expect(rec).not.toContain(UNIDADE_B);
  });

  it('AG07 (teste): sintético com contagens condicionais, a linha pelo dia, rodapés da especialidade e totais gerais com rótulo', async () => {
    const r = await executar(gestora, 'TESTE_AG07', { periodo: MARCO }).expect(200);
    expect(r.body.linhas.map((l: Record<string, unknown>) => [l.unidade_realizadora_cnes, l.cbo, l['data_agendada:dia'], l.agendamentos, l.nao_executados, l.executados])).toEqual([
      ['9990011', '225125', '2031-03-10', 4, 1, 1],
      ['9990011', '225125', '2031-03-12', 2, 0, 1],
      ['9990011', '225125', '2031-03-14', 1, 0, 1],
      ['9990028', '225124', '2031-03-10', 1, 0, 1],
      ['9990028', '225124', '2031-03-11', 1, 1, 0],
      ['9990028', '225124', '2031-03-13', 1, 0, 0],
    ]);
    expect(r.body.grupos.map((g: { nivel: number; inicio: number; linhas: number; totais: Record<string, number> }) => [g.nivel, g.inicio, g.linhas, g.totais.agendamentos, g.totais.nao_executados, g.totais.executados])).toEqual([
      [1, 0, 3, 7, 1, 3],
      [2, 0, 3, 7, 1, 3],
      [1, 3, 3, 3, 1, 1],
      [2, 3, 3, 3, 1, 1],
    ]);
    expect(r.body.totalGeral).toEqual({ agendamentos: 10, nao_executados: 2, executados: 4 });
    expect(r.body.filtrosDescritos).toEqual(['Período: 10/03/2031 a 14/03/2031']);

    const res = await exportar(gestora, 'TESTE_AG07', { periodo: MARCO }, 'pdf').expect(200);
    const pagina = (await PDFDocument.load(res.body)).getPage(0);
    expect(pagina.getHeight()).toBeGreaterThan(pagina.getWidth());
    const texto = textoDoPdf(res.body);
    for (const trecho of [
      `Unidade Realizadora: 9990011 ${UNIDADE_A}`,
      'Especialidade: 225125 Médico clínico',
      'Especialidade: 225124 Médico pediatra',
      'Data Agendada',
      'Qtde Agendamentos',
      '10/03/2031',
      '11/03/2031',
      'Total de Agendamentos por Especialidade: 7     Total Não Executados: 1     Total Executados: 3',
      'Total de Agendamentos por Especialidade: 3     Total Não Executados: 1     Total Executados: 1',
      'Total geral',
      'Total Geral por Especialidade: 10     Total Geral não Executados: 2     Total Geral Executados: 4',
    ])
      expect(texto, trecho).toContain(trecho);

    // XLSX: uma linha por dia, com os totais como número.
    const xlsx = await exportar(gestora, 'TESTE_AG07', { periodo: MARCO }, 'xlsx').expect(200);
    const tabela = lerXlsx(new Uint8Array(xlsx.body));
    const spec = r.body.especificacao as EspecificacaoNormalizada;
    expect(tabela.cabecalhos).toEqual(colunasDoResultado(spec).map((c) => c.rotulo));
    const linhas = [...tabela.linhas()].map((l) => l.valores);
    expect(linhas).toHaveLength(6);
    expect(linhas[0]!.slice(-3)).toEqual(['4', '1', '1']);
  });

  it('AG09 (teste): o dia sem nada aparece com os totais zerados, o detalhe em duas linhas e cada dia em página nova', async () => {
    const r = await executar(gestora, 'TESTE_AG09', { periodo: MARCO }).expect(200);
    expect(r.body.totalLinhas).toBe(11);
    const grupos = r.body.grupos as { nivel: number; inicio: number; linhas: number; valores: Record<string, string>; totais: Record<string, number> }[];
    expect(grupos.map((g) => [g.nivel, g.valores['data:dia'] ?? g.valores.profissional ?? g.valores.unidade, g.inicio, g.linhas, g.totais.agendados, g.totais.nao_compareceram, g.totais.sem_agenda])).toEqual([
      [1, UNIDADE_A, 0, 8, 7, 1, 1],
      [2, 'Alice Teste Relatório', 0, 8, 7, 1, 1],
      [3, '2031-03-10', 0, 4, 4, 1, 0],
      [3, '2031-03-11', 4, 1, 0, 0, 1],
      [3, '2031-03-12', 5, 2, 2, 0, 0],
      [3, '2031-03-13', 7, 0, 0, 0, 0],
      [3, '2031-03-14', 7, 1, 1, 0, 0],
      [1, UNIDADE_B, 8, 3, 3, 1, 0],
      [2, 'Bento Teste Relatório', 8, 3, 3, 1, 0],
      [3, '2031-03-10', 8, 1, 1, 0, 0],
      [3, '2031-03-11', 9, 1, 1, 1, 0],
      [3, '2031-03-12', 10, 0, 0, 0, 0],
      [3, '2031-03-13', 10, 1, 1, 0, 0],
      [3, '2031-03-14', 11, 0, 0, 0, 0],
    ]);
    expect(r.body.totalGeral).toBeNull();
    expect(r.body.linhas.map((l: { hora: string }) => l.hora)).toEqual(['08:00', '08:20', '08:40', '14:00', '09:30', '09:00', '15:00', '22:00', '10:00', '10:00', '10:00']);

    const res = await exportar(gestora, 'TESTE_AG09', { periodo: MARCO }, 'pdf').expect(200);
    const pdf = await PDFDocument.load(res.body);
    // Um dia por página: cinco dias em cada uma das duas unidades.
    expect(pdf.getPageCount()).toBe(10);
    const texto = textoDoPdf(res.body);
    for (const trecho of [
      `Unidade Realizadora: 9990011 ${UNIDADE_A}`,
      'Profissional: Alice Teste Relatório',
      'Data Agendamento: 13/03/2031',
      'Total de Agendados: 0     Total Não Compareceram: 0     Total Sem Agenda: 0',
      'Total de Agendados: 4     Total Não Compareceram: 1     Total Sem Agenda: 0',
      'Total de Agendados: 0     Total Não Compareceram: 0     Total Sem Agenda: 1',
      'Paciente: T0001 Ana Zulmira Teste',
      'Hora Agendamento: 08:00   Situação: Chegou',
      'Hora Agendamento: 08:20   Situação: Faltou',
      'Paciente: T0004 Davi Ômega Inventado',
      'Hora Agendamento: 09:30',
      `Unidade Realizadora: 9990011 ${UNIDADE_A} (continuação)`,
      'Profissional: Alice Teste Relatório (continuação)',
      'Página 10 de 10',
    ])
      expect(texto, trecho).toContain(trecho);
    expect(texto).not.toContain('Hora Agendamento: 09:30   Situação');
    // A recepção: só a unidade dela (cinco páginas).
    const rec = await exportar(recepcao, 'TESTE_AG09', { periodo: MARCO }, 'pdf').expect(200);
    expect((await PDFDocument.load(rec.body)).getPageCount()).toBe(5);
    const run = await d.db.reportRun.findUniqueOrThrow({ where: { id: rec.headers['x-execucao-id'] } });
    expect(run).toMatchObject({ action: 'EXPORTAR', origin: 'FIXO', reportId: 'TESTE_AG09', format: 'pdf', scope: 'UNIDADE', rowCount: 8, ok: true });
  });
});
