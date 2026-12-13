import { demoFixtures } from '@omnisaude/database';
import { localDateString } from '@omnisaude/shared';
import { CATALOGO_RELATORIOS, colunasDoResultado, ERROS_RELATORIO, type CampoFormulario, type DefinicaoRelatorioFixo, type EspecificacaoNormalizada } from '@omnisaude/shared/relatorios';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lerXlsx } from '../src/modules/migracao/leitura/xlsx';
import { RegistroRelatoriosFixos } from '../src/modules/relatorios/fixos';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, CODIGOS, criarDados, FUSO, textoDoPdf, UNIDADE_A, UNIDADE_B, UNIDADE_EXTERNA, USUARIO_ANTIGO, type DadosRelatorios } from './helpers/relatorios';

/**
 * Relatórios fixos com o desenho dos AG do legado (docs/RELATORIOS.md, "Os AG do legado"), montados só aqui, como
 * relatórios de TESTE sobre dados sintéticos: os AG de verdade entram na entrega 4. Sobre o modelo da agenda da 0036 e
 * o atendimento da 0038 (com as views da 0039): os códigos (unidade, profissional, agenda, agendamento, atendimento), a
 * unidade solicitante, o prontuário, as cotas do dia, as remarcações e o atendimento realizado. Provam o motor: quatro
 * níveis em paisagem, grupos com cabeçalho, subtotais e totais com rótulo, contagens condicionais, medida derivada (o
 * restante do AG04, que pode ser negativo), quebra de página por grupo, detalhe em uma ou duas linhas, a lista do
 * formulário que abre com vários valores (a situação "pendentes" do AG02) e, no AG09, os filtros do detalhe (as linhas
 * que contam sem aparecer), o grupo que vem do dia de agenda e o texto do grupo sem valor.
 */

const enabled = await pgAvailable();

const MARCO = { de: '2031-03-10', ate: '2031-03-14' };
const SEMANA = { de: '2031-03-17', ate: '2031-03-21' };
const periodo = (campo: string, rotulo: string, padrao = 'hoje'): CampoFormulario => ({ chave: 'periodo', rotulo, tipo: 'periodo', campo, obrigatorio: true, padrao });
const colunas = (...campos: string[]) => campos.map((campo) => ({ campo }));
const teste = (d: Omit<DefinicaoRelatorioFixo, 'descricao' | 'categoria' | 'palavrasChave' | 'permissoes'> & Partial<DefinicaoRelatorioFixo>): DefinicaoRelatorioFixo => ({
  descricao: `${d.titulo}.`,
  categoria: 'Teste',
  palavrasChave: [],
  permissoes: [],
  ...d,
});

/** Como o AG02: quatro níveis (realizadora, profissional, agenda e solicitante, com os códigos), paisagem, CPF opcional. */
const AG02 = teste({
  id: 'TESTE_AG02',
  codigo: 'T02',
  titulo: 'Agendamentos por Unidade - Analítico (teste)',
  camposOpcionais: ['marcado_por_cpf'],
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas(
      'prontuario',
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
      { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] },
      { campo: 'profissional', exibir: ['profissional_codigo', 'cbo', 'especialidade'] },
      { campo: 'agenda', exibir: ['agenda_codigo'] },
      { campo: 'unidade_solicitante', exibir: ['unidade_solicitante_codigo'] },
    ],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }],
    totalGeral: false,
    ordenacao: [{ campo: 'hora_inicial' }],
  },
  formulario: [
    periodo('data_agendada', 'Data do agendamento'),
    { chave: 'digitacao', rotulo: 'Data de digitação', tipo: 'datas', campo: 'marcado_em', obrigatorio: false },
    // Abre com os pendentes (agendado e confirmado sem chegada); o escolhido sai no cabeçalho.
    { chave: 'situacao', rotulo: 'Situação', tipo: 'lista', campo: 'situacao', obrigatorio: false, multiplo: true, padrao: ['AGENDADO', 'CONFIRMADO'] },
  ],
  layout: {
    orientacao: 'paisagem',
    titulo: 'Agendamentos por Unidade - Analítico (teste)',
    filtrosNoCabecalho: true,
    grupos: [
      {
        cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_realizadora_codigo', sufixo: '-' }, { campo: 'unidade_realizadora' }],
        rodape: [{ rotulo: 'Total por Unidade Realizadora', totalizador: 'agendamentos' }],
      },
      {
        cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional_codigo', sufixo: '-' }, { campo: 'profissional' }, { texto: '    Especialidade: ' }, { campo: 'cbo', sufixo: '-' }, { campo: 'especialidade' }],
        rodape: [{ rotulo: 'Agendamentos por Profissional', totalizador: 'agendamentos' }],
      },
      { cabecalho: [{ texto: 'Agenda: ' }, { campo: 'agenda_codigo' }], rodape: [] },
      { cabecalho: [{ texto: 'Unid. Solicitante: ' }, { campo: 'unidade_solicitante_codigo', sufixo: '-' }, { campo: 'unidade_solicitante' }], rodape: [] },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        { titulo: 'Prontuário', partes: [{ campo: 'prontuario' }], largura: 1.3 },
        { titulo: 'Horário', partes: [{ campo: 'hora_inicial' }], largura: 1 },
        { titulo: 'Paciente', partes: [{ campo: 'paciente_codigo', sufixo: '-' }, { campo: 'paciente' }], largura: 3 },
        { titulo: 'Dt. Agendada', partes: [{ campo: 'data_agendada' }], largura: 1.4 },
        { titulo: 'Sexo', partes: [{ campo: 'paciente_sexo', formato: 'valor' }], largura: 0.6 },
        { titulo: 'Dt. Nasc.', partes: [{ campo: 'paciente_data_nascimento' }], largura: 1.4 },
        { titulo: 'Telefone/Cel', partes: [{ campo: 'paciente_telefone_fixo', sufixo: ' / ' }, { campo: 'paciente_telefone' }], largura: 3 },
        { titulo: 'Município', partes: [{ campo: 'paciente_municipio' }, { campo: 'paciente_uf', prefixo: ' - ' }], largura: 1.9 },
        { titulo: 'Usuário', partes: [{ campo: 'marcado_por_cpf', sufixo: '-' }, { campo: 'marcado_por' }], largura: 3.5 },
      ],
    },
    totaisGerais: [],
  },
});

/** Como o AG04: as cotas de cada agenda por dia (a linha do dia), as utilizadas e o restante por dia e por unidade. */
const AG04 = teste({
  id: 'TESTE_AG04',
  codigo: 'T04',
  titulo: 'Cotas para Agendamentos - Analítico (teste)',
  especificacao: {
    v: 1,
    fonte: 'vagas',
    modo: 'sintetico',
    agrupamentos: [{ campo: 'unidade', exibir: ['unidade_codigo'] }, { campo: 'data' }, { campo: 'agenda', exibir: ['agenda_codigo', 'profissional_codigo', 'profissional', 'unidades_solicitantes'] }],
    totalizadores: [
      { id: 'total_cotas', funcao: 'soma', campo: 'cotas' },
      { id: 'total_utilizadas', funcao: 'soma', campo: 'utilizadas' },
      { id: 'total_restante', funcao: 'derivado', operacao: 'subtracao', operandos: ['total_cotas', 'total_utilizadas'] },
    ],
    totalGeral: false,
  },
  formulario: [periodo('data', 'Período Solicitado', 'este_mes')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Cotas para Agendamentos - Analítico (teste)',
    filtrosNoCabecalho: true,
    grupos: [
      {
        cabecalho: [{ texto: 'Unidade Realizadora  ' }, { campo: 'unidade_codigo', sufixo: ' - ' }, { campo: 'unidade' }],
        rodape: [
          { rotulo: 'Total Cotas', totalizador: 'total_cotas' },
          { rotulo: 'Total Cotas Utilizadas', totalizador: 'total_utilizadas' },
          { rotulo: 'Total por Unidade Restante', totalizador: 'total_restante' },
        ],
      },
      { cabecalho: null, rodape: [{ rotulo: 'Total Diário Restante', totalizador: 'total_restante' }] },
      {
        cabecalho: null,
        rodape: [],
        linha: [
          { titulo: 'Data', partes: [{ campo: 'data' }], largura: 1.2 },
          { titulo: 'Agenda', partes: [{ campo: 'agenda_codigo' }], largura: 0.8 },
          { titulo: 'Profissional', partes: [{ campo: 'profissional_codigo', sufixo: '-' }, { campo: 'profissional' }], largura: 3 },
          { titulo: 'Cotas', partes: [{ totalizador: 'total_cotas' }], largura: 0.8, alinhamento: 'direita' },
          { titulo: 'Utilizadas', partes: [{ totalizador: 'total_utilizadas' }], largura: 0.8, alinhamento: 'direita' },
          { titulo: 'Unidades Solicitantes', partes: [{ campo: 'unidades_solicitantes' }], largura: 3 },
        ],
      },
    ],
    detalhe: { modo: 'nenhum' },
    totaisGerais: [],
  },
});

/**
 * Como o AG07: sintético pela unidade solicitante, contagens condicionais, rodapés e totais gerais com rótulos. A Qtde
 * Agendamentos conta o cancelado, como o legado; o remarcado conta só na data nova (fica o novo).
 */
const AG07 = teste({
  id: 'TESTE_AG07',
  codigo: 'T07',
  titulo: 'Agendas Marcadas x Realizadas - Analítico (teste)',
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    modo: 'sintetico',
    filtros: [{ campo: 'situacao', operador: 'diferente', valores: ['REMARCADO'] }],
    agrupamentos: [{ campo: 'unidade_solicitante', exibir: ['unidade_solicitante_codigo'] }, { campo: 'especialidade', exibir: ['cbo'] }, { campo: 'data_agendada' }],
    totalizadores: [
      { id: 'agendamentos', funcao: 'contagem' },
      // Não Executados: a falta lançada; Executados: o atendimento realizado.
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
      { cabecalho: [{ texto: 'Unidade Solicitante: ' }, { campo: 'unidade_solicitante_codigo', sufixo: ' ' }, { campo: 'unidade_solicitante' }], rodape: [] },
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

/** Como o AG08 (desenhado na etapa dos relatórios): as remarcações do histórico, com a data anterior e a nova. */
const AG08 = teste({
  id: 'TESTE_AG08',
  codigo: 'T08',
  titulo: 'Reagendamento de Pacientes (teste)',
  especificacao: {
    v: 1,
    fonte: 'remarcacoes',
    colunas: colunas('remarcado_em', 'paciente_codigo', 'paciente', 'data_hora_anterior', 'nova_data_hora', 'tipo', 'motivo', 'canal', 'remarcado_por'),
    agrupamentos: [
      { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] },
      { campo: 'profissional', exibir: ['profissional_codigo', 'especialidade'] },
    ],
    totalizadores: [{ id: 'reagendamentos', funcao: 'contagem' }],
    ordenacao: [{ campo: 'remarcado_em' }],
  },
  formulario: [
    periodo('remarcado_em', 'Data do reagendamento', 'este_mes'),
    { chave: 'unidade', rotulo: 'Unidade realizadora', tipo: 'lista', campo: 'unidade_realizadora', obrigatorio: false, multiplo: true },
    { chave: 'profissional', rotulo: 'Profissional', tipo: 'lista', campo: 'profissional', obrigatorio: false, multiplo: true },
  ],
  layout: {
    orientacao: 'paisagem',
    titulo: 'Reagendamento de Pacientes (teste)',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_realizadora_codigo', sufixo: '-' }, { campo: 'unidade_realizadora' }], rodape: [] },
      {
        cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional_codigo', sufixo: '-' }, { campo: 'profissional' }, { campo: 'especialidade', prefixo: '    Especialidade: ' }],
        rodape: [{ rotulo: 'Reagendamentos por Profissional', totalizador: 'reagendamentos' }],
      },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        { titulo: 'Data do reagendamento', partes: [{ campo: 'remarcado_em' }], largura: 2.4 },
        { titulo: 'Paciente', partes: [{ campo: 'paciente_codigo', sufixo: '-' }, { campo: 'paciente' }], largura: 2.8 },
        { titulo: 'Data e hora anteriores', partes: [{ campo: 'data_hora_anterior' }], largura: 2.4 },
        { titulo: 'Nova data e hora', partes: [{ campo: 'nova_data_hora' }], largura: 2 },
        { titulo: 'Tipo', partes: [{ campo: 'tipo' }], largura: 2.4 },
        { titulo: 'Motivo', partes: [{ campo: 'motivo' }], largura: 3 },
        { titulo: 'Canal', partes: [{ campo: 'canal' }], largura: 1.1 },
        { titulo: 'Usuário', partes: [{ campo: 'remarcado_por' }], largura: 2.3 },
      ],
    },
    totaisGerais: [{ rotulo: 'Total Geral', totalizador: 'reagendamentos' }],
  },
});

/**
 * Como o AG09: conferência com os códigos, quebra de página por profissional e por dia e detalhe em duas linhas. O
 * detalhe lista só os agendados (filtro do detalhe); o atendimento sem agendamento conta só no "Total Sem Agenda" e o dia
 * de agenda só faz o grupo do profissional no dia aparecer (com os totais 0). "Não Compareceram": o agendado sem
 * atendimento realizado. Sem o cancelado e o remarcado (o remarcado conta só na data nova).
 */
const AG09 = teste({
  id: 'TESTE_AG09',
  codigo: 'T09',
  titulo: 'Conferência de Agendamentos e Atendimentos - Analítico (teste)',
  palavrasChave: ['conferência'],
  especificacao: {
    v: 1,
    fonte: 'conferencia',
    colunas: colunas('paciente_codigo', 'paciente', 'hora', 'agenda_codigo', 'atendimento_codigo', 'resultado_atendimento'),
    filtros: [{ campo: 'situacao_agendamento', operador: 'diferente', valores: ['CANCELADO', 'REMARCADO'] }],
    filtrosDoDetalhe: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }],
    agrupamentos: [{ campo: 'unidade', exibir: ['unidade_codigo'] }, { campo: 'profissional', exibir: ['profissional_codigo'] }, { campo: 'data' }],
    totalizadores: [
      { id: 'agendados', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }] },
      { id: 'nao_compareceram', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu_sem_atendimento', operador: 'igual', valores: [true] }] },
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
      { cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_codigo', sufixo: ' ' }, { campo: 'unidade' }], rodape: [] },
      {
        cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional_codigo', sufixo: ' ' }, { campo: 'profissional' }],
        semValor: 'Profissional: Sem profissional',
        quebraPagina: true,
        rodape: [],
      },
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
          { campo: 'agenda_codigo', prefixo: '   Código da Agenda: ' },
          { texto: '   Código do Atendimento: ' },
          { campo: 'atendimento_codigo' },
          { texto: '   Situação: ' },
          { campo: 'resultado_atendimento' },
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

/**
 * Usa um campo pendente (fora dos opcionais): visível e indisponível até a entrega dele. Desde a entrega 4 nenhum campo
 * do catálogo está pendente: o teste marca o código do atendimento dos agendamentos só enquanto o arquivo roda.
 */
const PENDENCIA_TESTE = { entrega: 5, motivo: 'O dado ainda não existe no modelo (teste).' };
const campoPendente = CATALOGO_RELATORIOS.find((f) => f.chave === 'agendamentos')!.campos.find((c) => c.chave === 'atendimento_codigo')!;
const PENDENTE = teste({
  id: 'TESTE_PENDENTE',
  codigo: 'T11',
  titulo: 'Agendamentos com o código do atendimento (teste)',
  especificacao: { v: 1, fonte: 'agendamentos', colunas: colunas('paciente', 'atendimento_codigo') },
  formulario: [periodo('data_agendada', 'Período')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Agendamentos com o código do atendimento (teste)',
    filtrosNoCabecalho: true,
    grupos: [],
    detalhe: { modo: 'colunas', colunas: [{ titulo: 'Paciente', partes: [{ campo: 'paciente' }], largura: 1 }] },
    totaisGerais: [],
  },
});

describe.runIf(enabled)('relatórios fixos (definições de teste no desenho dos AG02, AG04, AG07, AG08 e AG09)', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let recepcao: string;
  let recepcaoB: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const executar = (token: string, id: string, valores: Record<string, unknown>) => t.http().post(`/api/relatorios/fixos/${id}/executar`).set(auth(token)).send({ valores });
  const exportar = (token: string, id: string, valores: Record<string, unknown>, formato: string) =>
    t.http().post(`/api/relatorios/fixos/${id}/exportar`).set(auth(token)).send({ valores, formato }).buffer(true).parse(binario);
  const hoje = () => localDateString(new Date(), FUSO);
  const mascara = (c: string) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
  const cpf = demoFixtures.STAFF.find((s) => s.key === 'recepcao')!.cpf;
  const cpfMascarado = mascara(cpf);

  beforeAll(async () => {
    campoPendente.pendencia = PENDENCIA_TESTE;
    t = await startTestApp('relatorios_fixos');
    d = await criarDados(t);
    const registro = t.app.get(RegistroRelatoriosFixos);
    for (const def of [AG02, AG04, AG07, AG08, AG09, REGULACAO, PENDENTE]) registro.registrar(def);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcao = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
    recepcaoB = await t.login('recepcao', UNIDADE_B, 'RECEPCAO');
  }, 240_000);
  afterAll(async () => {
    delete campoPendente.pendencia;
    await t?.close();
  });

  it('o registro recusa a definição inválida e a lista mostra só as que o papel vê, com a situação de cada uma', async () => {
    const registro = t.app.get(RegistroRelatoriosFixos);
    expect(() => registro.registrar({ ...AG02, id: 'TESTE_RUIM', especificacao: { ...AG02.especificacao, colunas: colunas('nao_existe') } })).toThrow(/nao_existe/);
    expect(registro.buscar('TESTE_RUIM')).toBeUndefined();

    const g = await t.http().get('/api/relatorios/fixos').set(auth(gestora)).expect(200);
    expect(g.body.itens.map((i: { id: string; disponivel: boolean }) => `${i.id}:${i.disponivel}`)).toEqual([
      'TESTE_AG02:true',
      'TESTE_AG04:true',
      'TESTE_AG07:true',
      'TESTE_AG08:true',
      'TESTE_AG09:true',
      'TESTE_REGULACAO:true',
      'TESTE_PENDENTE:false',
    ]);
    const pendente = g.body.itens.find((i: { id: string }) => i.id === 'TESTE_PENDENTE');
    expect(pendente).toMatchObject({ codigo: 'T11', categoria: 'Teste', fonte: 'agendamentos', orientacao: 'retrato', motivos: ['Código do atendimento: previsto na entrega 5.'] });
    expect((await t.http().get('/api/relatorios/fixos?busca=conferencia').set(auth(gestora)).expect(200)).body.itens.map((i: { id: string }) => i.id)).toEqual(['TESTE_AG09']);

    // A recepção não regula: o relatório da regulação nem aparece (404 no detalhe e na execução).
    const r = await t.http().get('/api/relatorios/fixos').set(auth(recepcao)).expect(200);
    expect(r.body.itens.map((i: { id: string }) => i.id)).toEqual(['TESTE_AG02', 'TESTE_AG04', 'TESTE_AG07', 'TESTE_AG08', 'TESTE_AG09', 'TESTE_PENDENTE']);
    // O CPF de quem marcou é opcional no AG02: continua disponível para ela.
    expect(r.body.itens[0]).toMatchObject({ disponivel: true, motivos: [] });
    const invisivel = await t.http().get('/api/relatorios/fixos/TESTE_REGULACAO').set(auth(recepcao)).expect(404);
    expect(invisivel.body).toMatchObject({ code: 'RELATORIO_NAO_ENCONTRADO', message: ERROS_RELATORIO.RELATORIO_NAO_ENCONTRADO.mensagem });
    await executar(recepcao, 'TESTE_REGULACAO', { periodo: MARCO }).expect(404);
    await t.http().get('/api/relatorios/fixos/NAO_EXISTE').set(auth(gestora)).expect(404);

    const detalhe = await t.http().get('/api/relatorios/fixos/TESTE_AG02').set(auth(gestora)).expect(200);
    expect(detalhe.body).toMatchObject({
      id: 'TESTE_AG02',
      orientacao: 'paisagem',
      disponivel: true,
      valoresIniciais: { periodo: { de: hoje(), ate: hoje() }, digitacao: { de: null, ate: null }, situacao: ['AGENDADO', 'CONFIRMADO'] },
    });
    expect(detalhe.body.formulario.map((f: { chave: string }) => f.chave)).toEqual(['periodo', 'digitacao', 'situacao']);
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

  it('AG02 (teste): quatro níveis com os códigos (a solicitante no 4º), o prontuário, quem marcou e o formulário no cabeçalho', async () => {
    const r = await executar(gestora, 'TESTE_AG02', { periodo: MARCO, digitacao: { de: '2031-03-01', ate: null } }).expect(200);
    expect(r.body).toMatchObject({ titulo: AG02.titulo, totalLinhas: 10, totalGeral: null, escopo: { tipo: 'rede' } });
    expect(r.body.filtrosDescritos).toEqual(['Data do agendamento: 10/03/2031 a 14/03/2031', 'Data de digitação: a partir de 01/03/2031']);
    expect(r.body.layout).toEqual(AG02.layout);
    // Na manhã da A, a solicitante A (4) e a B (o nº 1); na pediatria da B, a externa (o nº 8) e a própria B.
    expect(r.body.grupos.map((g: { nivel: number; inicio: number; linhas: number; totais: { agendamentos: number } }) => [g.nivel, g.inicio, g.linhas, g.totais.agendamentos])).toEqual([
      [1, 0, 7, 7],
      [2, 0, 7, 7],
      [3, 0, 5, 5],
      [4, 0, 4, 4],
      [4, 4, 1, 1],
      [3, 5, 2, 2],
      [4, 5, 2, 2],
      [1, 7, 3, 3],
      [2, 7, 3, 3],
      [3, 7, 3, 3],
      [4, 7, 1, 1],
      [4, 8, 2, 2],
    ]);
    expect(r.body.grupos[1].valores).toEqual({
      unidade_realizadora: UNIDADE_A,
      unidade_realizadora_codigo: CODIGOS.unidadeA,
      profissional: 'Alice Teste Relatório',
      profissional_codigo: CODIGOS.alice,
      cbo: '225125',
      especialidade: '225125',
    });
    expect(r.body.grupos[3].valores).toMatchObject({ agenda: 'Clínica geral manhã', agenda_codigo: String(CODIGOS.agendas.manha), unidade_solicitante: UNIDADE_A, unidade_solicitante_codigo: CODIGOS.unidadeA });
    expect(r.body.grupos[4].valores).toMatchObject({ unidade_solicitante: UNIDADE_B, unidade_solicitante_codigo: '9990028' });
    expect(r.body.grupos[8].valores).toMatchObject({ profissional: 'Bento Teste Relatório', profissional_codigo: null });
    expect(r.body.grupos[10].valores).toMatchObject({ unidade_solicitante: UNIDADE_EXTERNA, unidade_solicitante_codigo: '9990044' });
    const linhas = r.body.linhas as Record<string, unknown>[];
    expect(linhas.map((l) => l.hora_inicial)).toEqual(['08:20', '08:40', '09:00', '22:00', '08:00', '14:00', '15:00', '10:00', '10:00', '10:00']);
    // O prontuário é o da unidade realizadora (o mais antigo); quem marcou: o usuário, o do sistema anterior ou o canal.
    expect(linhas[4]).toMatchObject({ prontuario: '000123', paciente_codigo: 'T0001', paciente: 'Ana Zulmira Teste', paciente_sexo: 'F', marcado_por: 'Ana Paula Recepção', marcado_por_cpf: cpf });
    expect(linhas[0]).toMatchObject({ paciente_codigo: 'T0002', prontuario: null });
    expect(linhas[6]).toMatchObject({ paciente_codigo: 'T0006', marcado_por: 'WhatsApp', marcado_por_cpf: null });
    expect(linhas[7]).toMatchObject({ paciente_codigo: 'T0002', prontuario: '777' });
    expect(linhas[9]).toMatchObject({ paciente_codigo: 'T0004', marcado_por: USUARIO_ANTIGO.nome, marcado_por_cpf: USUARIO_ANTIGO.cpf });
    // Data de digitação depois da marcação: nada.
    expect((await executar(gestora, 'TESTE_AG02', { periodo: MARCO, digitacao: { de: '2031-03-02' } }).expect(200)).body.totalLinhas).toBe(0);
    // A situação "pendentes" (o padrão do formulário): o agendado e o confirmado sem chegada; o escolhido sai no cabeçalho.
    const pendentes = await executar(gestora, 'TESTE_AG02', { periodo: MARCO, situacao: ['AGENDADO', 'CONFIRMADO'] }).expect(200);
    expect(pendentes.body.linhas.map((l: { hora_inicial: string }) => l.hora_inicial)).toEqual(['08:40', '15:00', '10:00']);
    expect(pendentes.body.filtrosDescritos).toEqual(['Data do agendamento: 10/03/2031 a 14/03/2031', 'Situação: Agendado ou Confirmado']);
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

  it('AG02 (teste) em PDF: paisagem, cabeçalhos dos quatro níveis com os códigos, detalhe em colunas e os rótulos dos subtotais', async () => {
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
      `Unidade Realizadora: ${CODIGOS.unidadeA}-${UNIDADE_A}`,
      `Profissional: ${CODIGOS.alice}-Alice Teste Relatório    Especialidade: 225125-Médico clínico`,
      `Agenda: ${CODIGOS.agendas.manha}`,
      `Agenda: ${CODIGOS.agendas.tarde}`,
      `Unid. Solicitante: ${CODIGOS.unidadeA}-${UNIDADE_A}`,
      `Unid. Solicitante: 9990028-${UNIDADE_B}`,
      `Unid. Solicitante: 9990044-${UNIDADE_EXTERNA}`,
      'Agendamentos por Profissional: 7',
      'Total por Unidade Realizadora: 7',
      `Unidade Realizadora: 9990028-${UNIDADE_B}`,
      'Profissional: Bento Teste Relatório    Especialidade: 225124-Médico pediatra',
      'Total por Unidade Realizadora: 3',
      '000123',
      'T0001-Ana Zulmira Teste',
      'T0003-Célia Social Modelo',
      '(11) 3333-0001 / (11) 99999-0001',
      'São Paulo - SP',
      `${cpfMascarado}-Ana Paula Recep`,
      `${mascara(USUARIO_ANTIGO.cpf)}-Usuária Antiga`,
      'WhatsApp',
      'Prontuário',
      'Horário',
      'Telefone/Cel',
      'Usuário: Íris Campos Gestora',
    ])
      expect(texto, trecho).toContain(trecho);
    // Sem total geral (a definição não pede).
    expect(texto).not.toContain('Total geral');
    // A recepção: a coluna Usuário sai só com o nome; e só a unidade dela (a B aparece só como a solicitante do nº 1).
    const rec = textoDoPdf((await exportar(recepcao, 'TESTE_AG02', { periodo: MARCO }, 'pdf').expect(200)).body);
    expect(rec).toContain('Ana Paula Recep');
    expect(rec).not.toContain(cpfMascarado);
    expect(rec).not.toContain('Bento Teste Relatório');
    expect(rec).toContain(`Unid. Solicitante: 9990028-${UNIDADE_B}`);
  });

  it('AG04 (teste): as cotas do dia por agenda, as utilizadas (sem cancelado, remarcado e encaixe) e o restante por dia e unidade', async () => {
    const r = await executar(gestora, 'TESTE_AG04', { periodo: MARCO }).expect(200);
    const linha = (l: Record<string, unknown>) => [l.unidade_codigo, l['data:dia'], l.agenda_codigo, l.profissional_codigo, l.total_cotas, l.total_utilizadas, l.total_restante];
    const manha = String(CODIGOS.agendas.manha);
    const tarde = String(CODIGOS.agendas.tarde);
    const pediatria = String(CODIGOS.agendas.pediatria);
    expect(r.body.linhas.map(linha)).toEqual([
      [CODIGOS.unidadeA, '2031-03-10', manha, CODIGOS.alice, 6, 3, 3],
      [CODIGOS.unidadeA, '2031-03-10', tarde, CODIGOS.alice, 4, 0, 4],
      [CODIGOS.unidadeA, '2031-03-11', manha, CODIGOS.alice, 6, 0, 6],
      [CODIGOS.unidadeA, '2031-03-11', tarde, CODIGOS.alice, 4, 0, 4],
      [CODIGOS.unidadeA, '2031-03-12', manha, CODIGOS.alice, 6, 1, 5],
      [CODIGOS.unidadeA, '2031-03-12', tarde, CODIGOS.alice, 4, 1, 3],
      [CODIGOS.unidadeA, '2031-03-13', manha, CODIGOS.alice, 0, 0, 0],
      [CODIGOS.unidadeA, '2031-03-13', tarde, CODIGOS.alice, 4, 0, 4],
      [CODIGOS.unidadeA, '2031-03-14', manha, CODIGOS.alice, 6, 1, 5],
      [CODIGOS.unidadeA, '2031-03-14', tarde, CODIGOS.alice, 4, 0, 4],
      ['9990028', '2031-03-10', pediatria, null, 4, 1, 3],
      ['9990028', '2031-03-11', pediatria, null, 4, 1, 3],
      ['9990028', '2031-03-12', pediatria, null, 0, 0, 0],
      ['9990028', '2031-03-13', pediatria, null, 4, 1, 3],
      ['9990028', '2031-03-14', pediatria, null, 4, 0, 4],
    ]);
    // As reservas do dia por unidade solicitante (código-nome e a cota), na ordem do nome.
    expect(r.body.linhas[10].unidades_solicitantes).toBe(`9990044-${UNIDADE_EXTERNA} (1), 9990028-${UNIDADE_B} (2)`);
    expect(r.body.linhas[0].unidades_solicitantes).toBeNull();
    const unidades = (r.body.grupos as { nivel: number; totais: Record<string, number> }[]).filter((g) => g.nivel === 1).map((g) => g.totais);
    expect(unidades).toEqual([
      { total_cotas: 44, total_utilizadas: 6, total_restante: 38 },
      { total_cotas: 16, total_utilizadas: 3, total_restante: 13 },
    ]);

    // A semana seguinte: o encaixe e o remarcado não contam; o dia que fechou com agendado fica com o restante negativo.
    const s = await executar(gestora, 'TESTE_AG04', { periodo: SEMANA }).expect(200);
    expect(s.body.linhas.map(linha)).toEqual([
      [CODIGOS.unidadeA, '2031-03-17', manha, CODIGOS.alice, 6, 0, 6],
      [CODIGOS.unidadeA, '2031-03-19', manha, CODIGOS.alice, 6, 1, 5],
      [CODIGOS.unidadeA, '2031-03-21', manha, CODIGOS.alice, 0, 1, -1],
      ['9990028', '2031-03-18', pediatria, null, 4, 0, 4],
      ['9990028', '2031-03-20', pediatria, null, 4, 1, 3],
    ]);
    const texto = textoDoPdf((await exportar(gestora, 'TESTE_AG04', { periodo: SEMANA }, 'pdf').expect(200)).body);
    for (const trecho of [
      `Unidade Realizadora  ${CODIGOS.unidadeA} - ${UNIDADE_A}`,
      'Período Solicitado: 17/03/2031 a 21/03/2031',
      `${CODIGOS.alice}-Alice Teste Relatório`,
      'Total Diário Restante: -1',
      'Total Cotas: 12     Total Cotas Utilizadas: 2     Total por Unidade Restante: 10',
      `Unidade Realizadora  9990028 - ${UNIDADE_B}`,
    ])
      expect(texto, trecho).toContain(trecho);
    // A recepção da B: só a pediatria.
    expect((await executar(recepcaoB, 'TESTE_AG04', { periodo: MARCO }).expect(200)).body.linhas.map(linha).map((l: unknown[]) => l[2])).toEqual(Array(5).fill(pediatria));
  });

  it('AG07 (teste): sintético pela unidade solicitante, contagens condicionais, a linha pelo dia e os totais com rótulo', async () => {
    const r = await executar(gestora, 'TESTE_AG07', { periodo: MARCO }).expect(200);
    expect(r.body.linhas.map((l: Record<string, unknown>) => [l.unidade_solicitante_codigo, l.cbo, l['data_agendada:dia'], l.agendamentos, l.nao_executados, l.executados])).toEqual([
      ['9990044', '225124', '2031-03-10', 1, 0, 1],
      // O cancelado das 14:00 do dia 10 (tarde) conta na Qtde Agendamentos, como no legado.
      [CODIGOS.unidadeA, '225125', '2031-03-10', 3, 1, 0],
      [CODIGOS.unidadeA, '225125', '2031-03-12', 2, 0, 1],
      [CODIGOS.unidadeA, '225125', '2031-03-14', 1, 0, 1],
      ['9990028', '225125', '2031-03-10', 1, 0, 1],
      ['9990028', '225124', '2031-03-11', 1, 1, 0],
      ['9990028', '225124', '2031-03-13', 1, 0, 0],
    ]);
    expect(
      r.body.grupos.map((g: { nivel: number; inicio: number; linhas: number; totais: Record<string, number> }) => [g.nivel, g.inicio, g.linhas, g.totais.agendamentos, g.totais.nao_executados, g.totais.executados]),
    ).toEqual([
      [1, 0, 1, 1, 0, 1],
      [2, 0, 1, 1, 0, 1],
      [1, 1, 3, 6, 1, 2],
      [2, 1, 3, 6, 1, 2],
      [1, 4, 3, 3, 1, 1],
      [2, 4, 1, 1, 0, 1],
      [2, 5, 2, 2, 1, 0],
    ]);
    expect(r.body.totalGeral).toEqual({ agendamentos: 10, nao_executados: 2, executados: 4 });
    // O remarcado conta só na data nova: na semana de 17 a 21, o r1, o encaixe, o r3 e o do dia que fechou.
    expect((await executar(gestora, 'TESTE_AG07', { periodo: SEMANA }).expect(200)).body.totalGeral).toEqual({ agendamentos: 4, nao_executados: 0, executados: 0 });
    expect(r.body.filtrosDescritos).toEqual(['Período: 10/03/2031 a 14/03/2031']);

    const res = await exportar(gestora, 'TESTE_AG07', { periodo: MARCO }, 'pdf').expect(200);
    const pagina = (await PDFDocument.load(res.body)).getPage(0);
    expect(pagina.getHeight()).toBeGreaterThan(pagina.getWidth());
    const texto = textoDoPdf(res.body);
    for (const trecho of [
      `Unidade Solicitante: 9990044 ${UNIDADE_EXTERNA}`,
      `Unidade Solicitante: ${CODIGOS.unidadeA} ${UNIDADE_A}`,
      `Unidade Solicitante: 9990028 ${UNIDADE_B}`,
      'Especialidade: 225125 Médico clínico',
      'Especialidade: 225124 Médico pediatra',
      'Data Agendada',
      'Qtde Agendamentos',
      '10/03/2031',
      '11/03/2031',
      'Total de Agendamentos por Especialidade: 6     Total Não Executados: 1     Total Executados: 2',
      'Total de Agendamentos por Especialidade: 2     Total Não Executados: 1     Total Executados: 0',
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
    expect(linhas).toHaveLength(7);
    expect(linhas[1]!.slice(-3)).toEqual(['3', '1', '0']);
  });

  it('AG08 (teste): a remarcação e o remanejamento do histórico, com a data anterior e a nova, o motivo, o canal e quem fez', async () => {
    const marco = { de: '2031-03-01', ate: '2031-03-31' };
    const r = await executar(gestora, 'TESTE_AG08', { periodo: marco }).expect(200);
    expect(r.body).toMatchObject({ totalLinhas: 2, totalGeral: { reagendamentos: 2 } });
    expect(r.body.linhas).toEqual([
      {
        unidade_realizadora: UNIDADE_A,
        unidade_realizadora_codigo: CODIGOS.unidadeA,
        profissional: 'Alice Teste Relatório',
        profissional_codigo: CODIGOS.alice,
        especialidade: '225125',
        remarcado_em: '2031-03-05T10:00',
        paciente_codigo: 'T0005',
        paciente: 'Érica Úrsula Ficção',
        data_hora_anterior: '2031-03-17T09:00',
        nova_data_hora: '2031-03-19T09:00',
        tipo: 'REMARCADO',
        motivo: 'Profissional em capacitação',
        canal: 'TELEFONE',
        remarcado_por: 'Ana Paula Recepção',
      },
      {
        unidade_realizadora: UNIDADE_B,
        unidade_realizadora_codigo: '9990028',
        profissional: 'Bento Teste Relatório',
        profissional_codigo: null,
        especialidade: '225124',
        remarcado_em: '2031-03-06T14:00',
        paciente_codigo: 'T0006',
        paciente: '=Soma "Fictícia"; Júnior',
        data_hora_anterior: '2031-03-18T10:00',
        nova_data_hora: '2031-03-20T10:00',
        tipo: 'REMANEJADO',
        motivo: 'Agenda do dia 18 suspensa',
        canal: 'RECEPCAO',
        remarcado_por: 'Íris Campos Gestora',
      },
    ]);
    // O filtro do formulário pelo profissional, e a recepção de cada unidade só com o dela.
    expect((await executar(gestora, 'TESTE_AG08', { periodo: marco, profissional: [d.profissionais.bento] }).expect(200)).body.totalLinhas).toBe(1);
    expect((await executar(recepcao, 'TESTE_AG08', { periodo: marco }).expect(200)).body.linhas.map((l: { paciente_codigo: string }) => l.paciente_codigo)).toEqual(['T0005']);
    expect((await executar(recepcaoB, 'TESTE_AG08', { periodo: marco }).expect(200)).body.linhas.map((l: { paciente_codigo: string }) => l.paciente_codigo)).toEqual(['T0006']);
    // O período é a data da remarcação: a semana das consultas não acha nada.
    expect((await executar(gestora, 'TESTE_AG08', { periodo: SEMANA }).expect(200)).body.totalLinhas).toBe(0);

    const res = await exportar(gestora, 'TESTE_AG08', { periodo: marco }, 'pdf').expect(200);
    const pagina = (await PDFDocument.load(res.body)).getPage(0);
    expect(pagina.getWidth()).toBeGreaterThan(pagina.getHeight());
    const texto = textoDoPdf(res.body);
    for (const trecho of [
      'Data do reagendamento: 01/03/2031 a 31/03/2031',
      'Data e hora anteriores',
      `Unidade Realizadora: ${CODIGOS.unidadeA}-${UNIDADE_A}`,
      `Profissional: ${CODIGOS.alice}-Alice Teste Relatório    Especialidade: Médico clínico`,
      '05/03/2031 10:00',
      '17/03/2031 09:00',
      '19/03/2031 09:00',
      'Remarcação',
      'Remanejamento em lote',
      'Profissional em capacitação',
      'Telefone',
      'Recepção',
      'Reagendamentos por Profissional: 1',
      'Total Geral: 2',
    ])
      expect(texto, trecho).toContain(trecho);
  });

  it('AG09 (teste): o detalhe só com os agendados, o grupo pelo dia de agenda, "Não Compareceram" sem atendimento realizado e o "Sem Agenda"', async () => {
    const r = await executar(gestora, 'TESTE_AG09', { periodo: MARCO }).expect(200);
    // As linhas do detalhe: só os agendados, sem o cancelado (o das 14:00 do dia 10). O atendimento sem agendamento (dia
    // 11) e os dias de agenda contam nos grupos e não viram linha.
    expect(r.body.totalLinhas).toBe(9);
    const grupos = r.body.grupos as { nivel: number; inicio: number; linhas: number; valores: Record<string, string>; totais: Record<string, number> }[];
    expect(grupos.map((g) => [g.nivel, g.valores['data:dia'] ?? g.valores.profissional ?? g.valores.unidade, g.inicio, g.linhas, g.totais.agendados, g.totais.nao_compareceram, g.totais.sem_agenda])).toEqual([
      [1, UNIDADE_A, 0, 6, 6, 3, 1],
      [2, 'Alice Teste Relatório', 0, 6, 6, 3, 1],
      // Não compareceram: a falta lançada (08:20) e o agendado sem baixa (08:40).
      [3, '2031-03-10', 0, 3, 3, 2, 0],
      [3, '2031-03-11', 3, 0, 0, 0, 1],
      [3, '2031-03-12', 3, 2, 2, 1, 0],
      // A manhã do dia 13 fechou; a tarde tinha agenda e ninguém marcado: o grupo aparece com os totais 0.
      [3, '2031-03-13', 5, 0, 0, 0, 0],
      [3, '2031-03-14', 5, 1, 1, 0, 0],
      [1, UNIDADE_B, 6, 3, 3, 2, 0],
      [2, 'Bento Teste Relatório', 6, 3, 3, 2, 0],
      [3, '2031-03-10', 6, 1, 1, 0, 0],
      [3, '2031-03-11', 7, 1, 1, 1, 0],
      // O dia 12 da pediatria fechou (feriado) sem agendado: sem grupo. O dia 14 tinha agenda e ninguém marcado.
      [3, '2031-03-13', 8, 1, 1, 1, 0],
      [3, '2031-03-14', 9, 0, 0, 0, 0],
    ]);
    expect(grupos[0]!.valores).toMatchObject({ unidade_codigo: CODIGOS.unidadeA });
    expect(grupos[1]!.valores).toMatchObject({ profissional_codigo: CODIGOS.alice });
    expect(r.body.totalGeral).toBeNull();
    const codigo = async (i: number) => String((await d.db.encounter.findFirstOrThrow({ where: { appointmentId: d.agendamentos[i] } })).code);
    // O código e a situação do atendimento: "Atendido" (realizado) ou vazios (o agendado sem atendimento).
    expect(r.body.linhas.map((l: Record<string, unknown>) => [l.hora, l.agenda_codigo, l.atendimento_codigo, l.resultado_atendimento])).toEqual([
      ['08:00', String(CODIGOS.agendas.manha), await codigo(0), 'ATENDIDO'],
      ['08:20', String(CODIGOS.agendas.manha), null, null],
      ['08:40', String(CODIGOS.agendas.manha), null, null],
      ['09:00', String(CODIGOS.agendas.manha), await codigo(4), 'ATENDIDO'],
      ['15:00', String(CODIGOS.agendas.tarde), null, null],
      ['22:00', String(CODIGOS.agendas.manha), await codigo(6), 'ATENDIDO'],
      ['10:00', String(CODIGOS.agendas.pediatria), await codigo(7), 'ATENDIDO'],
      ['10:00', String(CODIGOS.agendas.pediatria), null, null],
      ['10:00', String(CODIGOS.agendas.pediatria), null, null],
    ]);

    const res = await exportar(gestora, 'TESTE_AG09', { periodo: MARCO }, 'pdf').expect(200);
    const pdf = await PDFDocument.load(res.body);
    // Uma página por profissional e dia: os cinco dias da Alice e os quatro do Bento (o dia 12 dele não tem grupo).
    expect(pdf.getPageCount()).toBe(9);
    expect(pdf.getPage(0).getHeight()).toBeGreaterThan(pdf.getPage(0).getWidth());
    const texto = textoDoPdf(res.body);
    for (const trecho of [
      `Unidade Realizadora: ${CODIGOS.unidadeA} ${UNIDADE_A}`,
      `Profissional: ${CODIGOS.alice} Alice Teste Relatório`,
      'Profissional: Bento Teste Relatório',
      'Data Agendamento: 13/03/2031',
      'Total de Agendados: 3     Total Não Compareceram: 2     Total Sem Agenda: 0',
      'Total de Agendados: 0     Total Não Compareceram: 0     Total Sem Agenda: 1',
      'Total de Agendados: 0     Total Não Compareceram: 0     Total Sem Agenda: 0',
      'Paciente: T0001 Ana Zulmira Teste',
      `Hora Agendamento: 08:00   Código da Agenda: ${CODIGOS.agendas.manha}   Código do Atendimento: ${await codigo(0)}   Situação: Atendido`,
      `Hora Agendamento: 08:20   Código da Agenda: ${CODIGOS.agendas.manha}   Código do Atendimento:    Situação:`,
      `Unidade Realizadora: ${CODIGOS.unidadeA} ${UNIDADE_A} (continuação)`,
      'Página 9 de 9',
    ])
      expect(texto, trecho).toContain(trecho);
    // O atendimento sem agendamento (09:30 do dia 11) não vira linha; nem sai a segunda leitura de antes.
    expect(texto).not.toContain('Hora Agendamento: 09:30');
    expect(texto).not.toContain('Total Sem Atendimento');
    // A recepção: só a unidade dela (cinco páginas, as linhas que aparecem no detalhe).
    const rec = await exportar(recepcao, 'TESTE_AG09', { periodo: MARCO }, 'pdf').expect(200);
    expect((await PDFDocument.load(rec.body)).getPageCount()).toBe(5);
    const run = await d.db.reportRun.findUniqueOrThrow({ where: { id: rec.headers['x-execucao-id'] } });
    expect(run).toMatchObject({ action: 'EXPORTAR', origin: 'FIXO', reportId: 'TESTE_AG09', format: 'pdf', scope: 'UNIDADE', rowCount: 6, ok: true });
    // A planilha e o CSV: as linhas do detalhe (as mesmas da tela); os totais dos grupos, na aba Totais.
    const xlsx = lerXlsx(new Uint8Array((await exportar(gestora, 'TESTE_AG09', { periodo: MARCO }, 'xlsx').expect(200)).body));
    expect([...xlsx.linhas()]).toHaveLength(9);
  });

  it('AG09 (teste): o remarcado conta só na data nova, o dia fechado com agendado aparece, a chegada sem atendimento realizado e o atendimento sem profissional', async () => {
    // A chegada do r1 (19/03 09:00) com o atendimento ainda aberto: "Não Atendido", com o código, e conta em "Não
    // Compareceram". Mais um atendimento sem agendamento e sem profissional no dia 19 (a urgência sem responsável).
    await d.db.appointment.update({ where: { id: d.semana.r1 }, data: { status: 'ATENDIDO', arrivedAt: new Date('2031-03-19T11:50:00Z'), arrivedBy: d.usuarios.recepcao } });
    const aberto = await d.db.encounter.create({
      data: {
        unitId: d.unidades.a,
        patientId: d.pacientes[4]!.id,
        kind: 'AMBULATORIAL',
        status: 'ABERTO',
        appointmentId: d.semana.r1,
        responsibleId: d.profissionais.alice,
        startedAt: new Date('2031-03-19T12:00:00Z'),
        createdBy: d.usuarios.recepcao,
      },
      select: { code: true },
    });
    await d.db.encounter.create({
      data: { unitId: d.unidades.a, patientId: d.pacientes[5]!.id, kind: 'URGENCIA', status: 'ABERTO', responsibleId: null, startedAt: new Date('2031-03-19T15:00:00Z'), createdBy: d.usuarios.recepcao },
    });
    const r = await executar(gestora, 'TESTE_AG09', { periodo: SEMANA }).expect(200);
    const grupos = r.body.grupos as { nivel: number; inicio: number; linhas: number; valores: Record<string, string | null>; totais: Record<string, number> }[];
    const valor = (g: (typeof grupos)[number]) => (g.nivel === 3 ? g.valores['data:dia'] : g.nivel === 2 ? g.valores.profissional : g.valores.unidade);
    expect(grupos.map((g) => [g.nivel, valor(g), g.linhas, g.totais.agendados, g.totais.nao_compareceram, g.totais.sem_agenda])).toEqual([
      [1, UNIDADE_A, 3, 3, 3, 3],
      [2, 'Alice Teste Relatório', 3, 3, 3, 2],
      // O dia 17 tinha agenda e só o remarcado (que conta na data nova, o dia 19): o grupo aparece com os totais 0.
      [3, '2031-03-17', 0, 0, 0, 0],
      // O novo do remarcado (r1, com a chegada e o atendimento aberto) e o encaixe; o odontológico e a urgência sem agendamento.
      [3, '2031-03-19', 2, 2, 2, 2],
      // A manhã do dia 21 fechou depois do agendamento: o agendado faz o grupo aparecer.
      [3, '2031-03-21', 1, 1, 1, 0],
      // O atendimento sem profissional fica num grupo próprio, com o texto do grupo sem valor no PDF.
      [2, null, 0, 0, 0, 1],
      [3, '2031-03-19', 0, 0, 0, 1],
      [1, UNIDADE_B, 1, 1, 1, 0],
      [2, 'Bento Teste Relatório', 1, 1, 1, 0],
      [3, '2031-03-18', 0, 0, 0, 0],
      [3, '2031-03-20', 1, 1, 1, 0],
    ]);
    expect(r.body.linhas.map((l: Record<string, unknown>) => [l['hora'], l.atendimento_codigo, l.resultado_atendimento])).toEqual([
      ['09:00', String(aberto.code), 'NAO_ATENDIDO'],
      ['09:00', null, null],
      ['08:00', null, null],
      ['10:00', null, null],
    ]);
    const texto = textoDoPdf((await exportar(gestora, 'TESTE_AG09', { periodo: SEMANA }, 'pdf').expect(200)).body);
    for (const trecho of [
      'Profissional: Sem profissional',
      `Código do Atendimento: ${aberto.code}   Situação: Não Atendido`,
      'Data Agendamento: 17/03/2031',
      'Total de Agendados: 2     Total Não Compareceram: 2     Total Sem Agenda: 2',
    ])
      expect(texto, trecho).toContain(trecho);
    expect(texto).not.toContain('Não informado');
  });
});
