import { ROLE_PERMISSIONS } from '@omnisaude/shared';
import { catalogoPermitido, rotuloDoCampo, validarEspecificacao, type CampoCatalogo, type EspecificacaoRelatorio } from '@omnisaude/shared/relatorios';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LinhaOrdem, LinhaTotal } from '../src/components/relatorios/construtor-partes';
import {
  alvoDoCaminho,
  blocoDoCaminho,
  conferirConstrutor,
  editorDoFiltro,
  erroDoCaminho,
  especificacaoDoEstado,
  especificacaoMudou,
  estadoDaEspecificacao,
  estadoInicial,
  filtroComCampo,
  filtroComOperador,
  lugarDoErro,
  mapaDeErros,
  mensagemNoCampo,
  mover,
  novoFiltro,
  novoTotalizador,
  numeroDoTexto,
  opcoesDaEnumeracao,
  opcoesDeOrdem,
  periodoDoAtalho,
  proximoIdTotalizador,
  textosDoFiltro,
  totalComFuncao,
  valoresDoFiltro,
  type EstadoConstrutor,
  type FiltroTela,
  type TotalizadorTela,
} from '../src/components/relatorios/construtor-estado';

/*
 * Construtor de relatórios (motor, Fase 1): o estado da tela vira a especificação do contrato (e volta), os valores dos
 * filtros seguem o tipo do campo, e a validação em tempo real do contrato aponta o campo da tela pelo caminho do erro.
 */

const HOJE = '2026-12-08';
const fontesGestor = catalogoPermitido([...ROLE_PERMISSIONS.GESTOR]);
const fontesRecepcao = catalogoPermitido([...ROLE_PERMISSIONS.RECEPCAO]);
const agendamentos = fontesGestor.find((f) => f.chave === 'agendamentos')!;
const campo = (chave: string): CampoCatalogo => {
  const c = agendamentos.campos.find((x) => x.chave === chave);
  if (!c) throw new Error(`campo ${chave} fora do catálogo`);
  return c;
};
const filtro = (uid: string, campoChave: string, operador: FiltroTela['operador'], valores: string[]): FiltroTela => ({ uid, campo: campoChave, operador, valores });
const total = (parcial: Partial<TotalizadorTela> & Pick<TotalizadorTela, 'uid' | 'id' | 'funcao'>): TotalizadorTela => ({
  campo: '',
  condicoes: [],
  operacao: 'subtracao',
  operandos: ['', ''],
  rotulo: '',
  casasDecimais: '',
  ...parcial,
});

/** Faltas do mês por unidade e por mês: filtros de cada tipo, dois níveis de grupo e totais com condição e cálculo. */
function estadoCompleto(): EstadoConstrutor {
  return {
    ...estadoInicial(agendamentos),
    titulo: 'Faltas por unidade',
    colunas: [
      { uid: 'c1', campo: 'data_agendada', rotulo: '' },
      { uid: 'c2', campo: 'paciente', rotulo: 'Pessoa' },
      { uid: 'c3', campo: 'paciente_idade', rotulo: '' },
    ],
    filtros: [
      filtro('f1', 'situacao', 'igual', ['FALTOU', 'CANCELADO']),
      filtro('f2', 'paciente_idade', 'entre', ['18', '59,5']),
      filtro('f3', 'paciente', 'contem', ['silva; souza ;']),
      filtro('f4', 'nao_compareceu', 'igual', ['true']),
      filtro('f5', 'paciente_cpf', 'vazio', []),
      filtro('f6', 'marcado_em', 'entre', ['2026-11-01', '2026-11-30']),
    ],
    agrupamentos: [
      { uid: 'g1', campo: 'unidade_realizadora', granularidade: 'dia', exibir: ['unidade_realizadora_cnes'], rotulo: '', incluirVazios: false },
      { uid: 'g2', campo: 'data_agendada', granularidade: 'mes', exibir: [], rotulo: 'Mês', incluirVazios: true },
    ],
    totalizadores: [
      total({ uid: 't-a', id: 't1', funcao: 'contagem' }),
      total({ uid: 't-b', id: 't2', funcao: 'contagem', rotulo: 'Não compareceram', condicoes: [filtro('fc1', 'nao_compareceu', 'igual', ['true'])] }),
      total({ uid: 't-c', id: 't3', funcao: 'derivado', operacao: 'percentual', operandos: ['t2', 't1'], rotulo: 'Faltas (%)', casasDecimais: '1' }),
    ],
    ordenacao: [{ uid: 'o1', campo: 'paciente', direcao: 'desc' }],
    limite: '1.000',
  };
}

describe('estado do construtor → especificação', () => {
  it('a fonte nova começa com as colunas padrão do catálogo e, na fonte que pede período, "Este mês"', () => {
    const e = estadoInicial(agendamentos);
    expect(e.colunas.map((c) => c.campo)).toEqual(agendamentos.campos.filter((c) => c.padrao).map((c) => c.chave));
    expect(e.periodo).toEqual({ tipo: 'relativo', campo: 'data_agendada', unidade: 'mes', de: 0, ate: 0 });
    expect(e.titulo).toBe('Agendamentos');
    const spec = especificacaoDoEstado(e, agendamentos);
    expect(spec).toMatchObject({ v: 1, fonte: 'agendamentos', modo: 'analitico', filtros: [], agrupamentos: [], totalizadores: [], subtotais: null, totalGeral: true, ordenacao: [], limite: null });
    expect(spec.periodo).toEqual({ tipo: 'relativo', campo: 'data_agendada', unidade: 'mes', de: 0, ate: 0 });
    const conf = conferirConstrutor(e, fontesGestor, HOJE);
    expect(conf.erros).toEqual([]);
    expect(conf.normalizada?.periodo).toEqual({ tipo: 'relativo', campo: 'data_agendada', unidade: 'mes', de: 0, ate: 0 });

    // Pessoas: período opcional, começa sem período.
    const pessoas = fontesGestor.find((f) => f.chave === 'pessoas')!;
    expect(estadoInicial(pessoas).periodo).toEqual({ tipo: 'nenhum', campo: 'cadastrado_em' });
    expect(especificacaoDoEstado(estadoInicial(pessoas), pessoas).periodo).toBeNull();
  });

  it('converte cada filtro pelo tipo do campo, os grupos, os totais, a ordem e o limite', () => {
    const spec = especificacaoDoEstado(estadoCompleto(), agendamentos);
    expect(spec.colunas).toEqual([
      { campo: 'data_agendada', rotulo: null },
      { campo: 'paciente', rotulo: 'Pessoa' },
      { campo: 'paciente_idade', rotulo: null },
    ]);
    expect(spec.filtros).toEqual([
      { campo: 'situacao', operador: 'igual', valores: ['FALTOU', 'CANCELADO'] },
      { campo: 'paciente_idade', operador: 'entre', valores: [18, 59.5] },
      { campo: 'paciente', operador: 'contem', valores: ['silva', 'souza'] },
      { campo: 'nao_compareceu', operador: 'igual', valores: [true] },
      { campo: 'paciente_cpf', operador: 'vazio', valores: [] },
      { campo: 'marcado_em', operador: 'entre', valores: ['2026-11-01', '2026-11-30'] },
    ]);
    expect(spec.agrupamentos).toEqual([
      // Granularidade só no campo de data; "grupos vazios" só na data do período.
      { campo: 'unidade_realizadora', granularidade: null, exibir: ['unidade_realizadora_cnes'], rotulo: null, incluirVazios: null },
      { campo: 'data_agendada', granularidade: 'mes', exibir: [], rotulo: 'Mês', incluirVazios: true },
    ]);
    expect(spec.totalizadores).toEqual([
      { id: 't1', funcao: 'contagem', campo: null, condicoes: [], operacao: null, operandos: null, rotulo: null, casasDecimais: null },
      { id: 't2', funcao: 'contagem', campo: null, condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }], operacao: null, operandos: null, rotulo: 'Não compareceram', casasDecimais: null },
      { id: 't3', funcao: 'derivado', campo: null, condicoes: null, operacao: 'percentual', operandos: ['t2', 't1'], rotulo: 'Faltas (%)', casasDecimais: 1 },
    ]);
    expect(spec.subtotais).toBe(true);
    expect(spec.ordenacao).toEqual([{ campo: 'paciente', direcao: 'desc' }]);
    expect(spec.limite).toBe(1000);
    const r = validarEspecificacao(spec, fontesGestor, { hoje: HOJE });
    expect(r.ok ? [] : r.erros).toEqual([]);
  });

  it('no sintético as colunas saem da especificação e a ordem oferece os grupos e os totais', () => {
    const e: EstadoConstrutor = { ...estadoCompleto(), modo: 'sintetico', ordenacao: [] };
    expect(especificacaoDoEstado(e, agendamentos).colunas).toEqual([]);
    expect(opcoesDeOrdem(e, agendamentos).map((o) => o.valor)).toEqual(['unidade_realizadora', 'data_agendada', 't1', 't2', 't3']);
    expect(opcoesDeOrdem({ ...e, totalizadores: [] }, agendamentos).map((o) => o.rotulo)).toEqual(['Unidade realizadora', 'Data agendada', 'Quantidade']);
    expect(conferirConstrutor(e, fontesGestor, HOJE).erros).toEqual([]);
  });

  it('volta da especificação (modelo salvo ou histórico) para a tela sem perder nada', () => {
    const spec = especificacaoDoEstado(estadoCompleto(), agendamentos);
    const volta = estadoDaEspecificacao(spec, agendamentos, 'Faltas por unidade');
    expect(volta.filtros.map((f) => f.valores)).toEqual([['FALTOU', 'CANCELADO'], ['18', '59,5'], ['silva; souza'], ['true'], [], ['2026-11-01', '2026-11-30']]);
    expect(volta.limite).toBe('1000');
    expect(especificacaoDoEstado(volta, agendamentos)).toEqual(spec);
    // A normalizada (a que o modelo e o histórico guardam) também volta.
    const r = validarEspecificacao(spec, fontesGestor, { hoje: HOJE });
    if (!r.ok) throw new Error('especificação inválida');
    const daNormalizada = estadoDaEspecificacao(r.especificacao, agendamentos, 'Faltas por unidade');
    expect(especificacaoMudou(especificacaoDoEstado(daNormalizada, agendamentos), spec)).toBe(false);
    expect(especificacaoMudou(spec, { ...spec, limite: 10 })).toBe(true);
    expect(especificacaoMudou(spec, { ...spec, ordenacao: [{ campo: 'paciente', direcao: 'desc' }] })).toBe(false);
  });

  it('o modelo salvo com campo que saiu do catálogo abre no construtor, com o erro no próprio campo e o que usar no lugar', () => {
    // Salvo antes da integração com a agenda da entrega 2: a remarcação era campo de Agendamentos; a fonte Vagas tinha turno.
    const antigo: EspecificacaoRelatorio = {
      fonte: 'agendamentos',
      modo: 'analitico',
      colunas: [{ campo: 'data_agendada' }, { campo: 'remarcado_por' }, { campo: 'paciente' }],
      filtros: [{ campo: 'canal_remarcacao', operador: 'igual', valores: ['TELEFONE'] }],
      periodo: { tipo: 'relativo', campo: 'data_agendada', unidade: 'mes', de: 0, ate: 0 },
      ordenacao: [{ campo: 'motivo_remarcacao', direcao: 'asc' }],
    };
    const e = estadoDaEspecificacao(antigo, agendamentos, 'Remarcações do mês');
    expect(e.colunas.map((c) => c.campo)).toEqual(['data_agendada', 'remarcado_por', 'paciente']);
    expect(rotuloDoCampo(agendamentos, 'remarcado_por')).toBe('Remarcado por');
    expect(rotuloDoCampo(agendamentos, 'nao_existe')).toBe('nao_existe');
    const conf = conferirConstrutor(e, fontesGestor, HOJE);
    expect(conf.normalizada).toBeNull();
    const naRemarcacoes = 'a remarcação tem fonte própria, Remarcações (com quem remarcou, o motivo e o canal).';
    expect(conf.erros.map((x) => [x.codigo, x.caminho, x.mensagem])).toEqual([
      ['CAMPO_DESCONHECIDO', 'colunas.1.campo', `Remarcado por saiu de Agendamentos: ${naRemarcacoes}`],
      ['CAMPO_DESCONHECIDO', 'filtros.0.campo', `Canal da remarcação saiu de Agendamentos: ${naRemarcacoes}`],
      ['CAMPO_DESCONHECIDO', 'ordenacao.0.campo', `Motivo da remarcação saiu de Agendamentos: ${naRemarcacoes}`],
    ]);
    expect(alvoDoCaminho('colunas.1.campo', e)).toBe(`coluna-${e.colunas[1]!.uid}-campo`);
    // Tirando o que saiu, o modelo volta a valer.
    const ajustado: EstadoConstrutor = { ...e, colunas: e.colunas.filter((c) => c.campo !== 'remarcado_por'), filtros: [], ordenacao: [] };
    expect(conferirConstrutor(ajustado, fontesGestor, HOJE).normalizada).not.toBeNull();
    // Vagas: o turno e as cotas por tipo saíram (uma linha por agenda e dia).
    const vagas = fontesGestor.find((f) => f.chave === 'vagas')!;
    const cotas = estadoDaEspecificacao(
      {
        fonte: 'vagas',
        modo: 'sintetico',
        agrupamentos: [{ campo: 'turno' }],
        totalizadores: [{ id: 't1', funcao: 'soma', campo: 'cotas_primeira' }],
        periodo: { tipo: 'relativo', campo: 'data', unidade: 'mes', de: 0, ate: 0 },
      },
      vagas,
      'Cotas por turno',
    );
    expect(conferirConstrutor(cotas, fontesGestor, HOJE).erros.map((x) => [x.caminho, x.mensagem])).toEqual([
      ['agrupamentos.0.campo', 'Turno saiu de Vagas e cotas: a fonte agora tem uma linha por agenda e dia, sem turno.'],
      ['totalizadores.0.campo', 'Cotas de primeira consulta saiu de Vagas e cotas: a agenda tem uma cota só por dia (Cotas e Utilizadas); o tipo de vaga fica no agendamento (fonte Agendamentos).'],
    ]);
  });

  it('o resumo "Corrija N itens" diz onde está cada item: o mesmo campo que saiu repete a mensagem em cada lugar', () => {
    const vagas = fontesGestor.find((f) => f.chave === 'vagas')!;
    const antigo = estadoDaEspecificacao(
      {
        fonte: 'vagas',
        modo: 'analitico',
        colunas: [{ campo: 'data' }, { campo: 'turno' }, { campo: 'cotas_primeira' }],
        agrupamentos: [{ campo: 'turno' }],
        totalizadores: [{ id: 't1', funcao: 'soma', campo: 'cotas_primeira' }],
        filtros: [{ campo: 'turno', operador: 'igual', valores: ['MANHA'] }],
        ordenacao: [{ campo: 'hora_inicial', direcao: 'asc' }],
        periodo: { tipo: 'relativo', campo: 'data', unidade: 'mes', de: 0, ate: 0 },
      },
      vagas,
      'Vagas por turno',
    );
    const resumo = conferirConstrutor(antigo, fontesGestor, HOJE).erros.map((x) => `${lugarDoErro(x.caminho) ?? '-'}: ${x.mensagem.split(' saiu ')[0]}`);
    expect(resumo).toEqual(['Coluna 2: Turno', 'Coluna 3: Cotas de primeira consulta', 'Filtro 1: Turno', 'Grupo, nível 1: Turno', 'Total 1: Cotas de primeira consulta', 'Ordem, critério 1: Hora inicial']);
    expect(new Set(resumo).size).toBe(resumo.length);
    expect(lugarDoErro('totalizadores.1.condicoes.0.valores.0')).toBe('Total 2, condição 1');
    expect(lugarDoErro('periodo.de')).toBeNull();
    expect(lugarDoErro('fonte')).toBeNull();
  });
});

describe('valores dos filtros', () => {
  it('o tipo de vaga oferece os do sistema e os da instituição (pela lista da API); o canal, a lista fechada da agenda', () => {
    const tipo = campo('tipo');
    expect(tipo).toMatchObject({ rotulo: 'Tipo de vaga', tipo: 'enumeracao', lista: 'tipos_vaga', valoresAbertos: true });
    expect(opcoesDaEnumeracao(tipo)).toEqual([
      { valor: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' },
      { valor: 'RETORNO', rotulo: 'Retorno' },
    ]);
    const cadastro = [
      { valor: 'GRUPO_TESTE', rotulo: 'Grupo de teste' },
      { valor: 'RETORNO', rotulo: 'Retorno (cadastro)' },
    ];
    expect(opcoesDaEnumeracao(tipo, cadastro).map((o) => o.valor)).toEqual(['PRIMEIRA_CONSULTA', 'RETORNO', 'GRUPO_TESTE']);
    // O encaminhamento interno (entrega 3) marca e desmarca com o canal próprio.
    expect(opcoesDaEnumeracao(campo('canal')).map((o) => o.rotulo)).toEqual([
      'Recepção',
      'Telefone',
      'WhatsApp',
      'Aplicativo do cidadão',
      'Regulação',
      'Encaminhamento interno',
      'Importação do sistema anterior',
      'Sistema',
    ]);
    expect(campo('canal').valoresAbertos).toBeFalsy();
  });

  it('o número aceita o padrão brasileiro e o que não é número fica para a validação recusar', () => {
    expect(numeroDoTexto('1.234,5')).toBe(1234.5);
    expect(numeroDoTexto('12,5')).toBe(12.5);
    expect(numeroDoTexto('12.5')).toBe(12.5);
    expect(numeroDoTexto('1.000')).toBe(1000);
    expect(numeroDoTexto('-3')).toBe(-3);
    expect(numeroDoTexto('doze')).toBe('doze');
    expect(numeroDoTexto('  ')).toBe('');
    expect(textosDoFiltro(campo('paciente_idade'), 'maior', [59.5])).toEqual(['59,5']);
  });

  it('cada tipo e operador pede o valor de um jeito', () => {
    expect(editorDoFiltro(campo('situacao'), 'igual')).toBe('opcoes');
    expect(editorDoFiltro(campo('unidade_realizadora'), 'diferente')).toBe('opcoes');
    expect(editorDoFiltro(campo('nao_compareceu'), 'igual')).toBe('sim_nao');
    expect(editorDoFiltro(campo('paciente'), 'contem')).toBe('texto_lista');
    expect(editorDoFiltro(campo('data_agendada'), 'entre')).toBe('dois');
    expect(editorDoFiltro(campo('data_agendada'), 'maior')).toBe('um');
    expect(editorDoFiltro(campo('paciente_cpf'), 'vazio')).toBe('nenhum');
    expect(valoresDoFiltro(campo('paciente_idade'), 'entre', ['', ''])).toEqual([]);
    expect(valoresDoFiltro(campo('paciente_idade'), 'entre', ['18', ''])).toEqual([18, '']);
  });

  it('trocar o campo recomeça os valores; trocar o operador só quando muda o jeito de pedir', () => {
    const f = novoFiltro(campo('situacao'));
    expect(f).toMatchObject({ campo: 'situacao', operador: 'igual', valores: [] });
    const marcado = { ...f, valores: ['FALTOU'] };
    expect(filtroComOperador(marcado, campo('situacao'), 'diferente').valores).toEqual(['FALTOU']);
    expect(filtroComOperador(marcado, campo('situacao'), 'vazio').valores).toEqual([]);
    const idade = filtroComCampo(marcado, campo('paciente_idade'));
    expect(idade).toMatchObject({ campo: 'paciente_idade', operador: 'igual', valores: [''] });
    expect(filtroComOperador(idade, campo('paciente_idade'), 'entre').valores).toEqual(['', '']);
    // O CPF não aceita "é diferente": o operador cai no primeiro que o campo aceita.
    expect(filtroComCampo({ ...f, operador: 'diferente' }, campo('paciente_cpf')).operador).toBe('igual');
  });

  it('os totais ganham id livre e trocam de função com um campo que serve', () => {
    expect(proximoIdTotalizador(['t1', 't3'])).toBe('t2');
    const t = novoTotalizador([total({ uid: 'x', id: 't1', funcao: 'contagem' })]);
    expect(t).toMatchObject({ id: 't2', funcao: 'contagem', campo: '' });
    const media = totalComFuncao(t, 'media', [], agendamentos);
    expect(media.funcao).toBe('media');
    expect(campo(media.campo).totaliza).toBe(true);
    const todos = [total({ uid: 'a', id: 't1', funcao: 'contagem' }), total({ uid: 'b', id: 't2', funcao: 'soma', campo: 'paciente_idade' }), t];
    expect(totalComFuncao(t, 'derivado', todos, agendamentos).operandos).toEqual(['t1', 't2']);
  });

  it('os atalhos de período ficam relativos no campo escolhido', () => {
    expect(periodoDoAtalho('mes_passado', 'marcado_em')).toEqual({ tipo: 'relativo', campo: 'marcado_em', unidade: 'mes', de: -1, ate: -1 });
    expect(periodoDoAtalho('esta_semana', 'data_agendada')).toEqual({ tipo: 'relativo', campo: 'data_agendada', unidade: 'semana', de: 0, ate: 0 });
    expect(periodoDoAtalho('nao-existe', 'data_agendada')).toBeNull();
  });
});

describe('validação em tempo real no campo', () => {
  it('sem fonte, o único erro é escolher a fonte', () => {
    const e: EstadoConstrutor = { ...estadoInicial(agendamentos), fonte: '' };
    const conf = conferirConstrutor(e, fontesGestor, HOJE);
    expect(conf.erros).toEqual([{ codigo: 'FONTE_DESCONHECIDA', caminho: 'fonte', mensagem: 'Escolha a fonte de dados.' }]);
    expect(conf.normalizada).toBeNull();
  });

  it('o valor errado do filtro aponta o próprio campo (e o bloco, para mostrar depois que a pessoa mexe nele)', () => {
    const e: EstadoConstrutor = { ...estadoInicial(agendamentos), filtros: [filtro('fa', 'paciente', 'contem', ['ana']), filtro('fb', 'paciente_idade', 'maior', ['doze'])] };
    const conf = conferirConstrutor(e, fontesGestor, HOJE);
    expect(conf.normalizada).toBeNull();
    const erro = conf.erros.find((x) => x.caminho.startsWith('filtros.1'));
    expect(erro?.caminho).toBe('filtros.1.valores.0');
    const mapa = mapaDeErros(conf.erros);
    expect(erroDoCaminho(mapa, 'filtros.1')).toBe(erro?.mensagem);
    expect(erroDoCaminho(mapa, 'filtros.1', true)).toBeUndefined();
    expect(erroDoCaminho(mapa, 'filtros.0')).toBeUndefined();
    expect(blocoDoCaminho('filtros.1.valores.0', e)).toBe('filtro:fb');
    expect(alvoDoCaminho('filtros.1.valores.0', e)).toBe('filtro-fb-valor-0');
  });

  it('o "entre" incompleto e o período longo ou invertido são recusados no campo', () => {
    const entre: EstadoConstrutor = { ...estadoInicial(agendamentos), filtros: [filtro('fe', 'paciente_idade', 'entre', ['18', ''])] };
    const conf = conferirConstrutor(entre, fontesGestor, HOJE);
    expect(conf.erros.map((x) => x.caminho).some((c) => c.startsWith('filtros.0'))).toBe(true);

    const invertido: EstadoConstrutor = { ...estadoInicial(agendamentos), periodo: { tipo: 'absoluto', campo: 'data_agendada', de: '2026-12-10', ate: '2026-12-01' } };
    const errosInvertido = conferirConstrutor(invertido, fontesGestor, HOJE).erros;
    expect(errosInvertido.length).toBeGreaterThan(0);
    expect(errosInvertido.every((x) => x.caminho.startsWith('periodo'))).toBe(true);
    expect(blocoDoCaminho(errosInvertido[0]!.caminho, invertido)).toBe('periodo');
    expect(alvoDoCaminho('periodo.ate', invertido)).toBe('construtor-periodo-ate');

    const longo: EstadoConstrutor = { ...estadoInicial(agendamentos), periodo: { tipo: 'absoluto', campo: 'data_agendada', de: '2023-01-01', ate: '2026-12-31' } };
    expect(conferirConstrutor(longo, fontesGestor, HOJE).erros.some((x) => x.caminho.startsWith('periodo'))).toBe(true);

    const semPeriodo: EstadoConstrutor = { ...estadoInicial(agendamentos), periodo: { tipo: 'nenhum', campo: 'data_agendada' } };
    const errosSem = conferirConstrutor(semPeriodo, fontesGestor, HOJE).erros;
    expect(errosSem.some((x) => x.caminho === 'periodo')).toBe(true);
  });

  it('o título longo e o limite que não é número ficam no próprio campo', () => {
    const e: EstadoConstrutor = { ...estadoInicial(agendamentos), titulo: 'x'.repeat(121), limite: '10,5' };
    const conf = conferirConstrutor(e, fontesGestor, HOJE);
    expect(conf.erros.map((x) => x.caminho).sort()).toEqual(['limite', 'titulo']);
    expect(conf.normalizada).toBeNull();
    expect(alvoDoCaminho('limite', e)).toBe('construtor-limite');
    expect(alvoDoCaminho('titulo', e)).toBe('construtor-titulo');
  });

  it('a recepção não monta relatório com o CPF de quem marcou; ninguém usa a fonte que não vê', () => {
    const e: EstadoConstrutor = { ...estadoInicial(agendamentos), colunas: [{ uid: 'c9', campo: 'marcado_por_cpf', rotulo: '' }] };
    const conf = conferirConstrutor(e, fontesRecepcao, HOJE);
    expect(conf.normalizada).toBeNull();
    expect(conf.erros.some((x) => x.caminho.startsWith('colunas.0'))).toBe(true);
    expect(alvoDoCaminho('colunas.0.campo', e)).toBe('coluna-c9-campo');
    // Quem só lê a agenda não vê a fonte Pessoas: o erro fica na fonte.
    const soAgenda = catalogoPermitido(['agenda.ler', 'relatorios.personalizar']);
    expect(soAgenda.map((f) => f.chave)).not.toContain('pessoas');
    const pessoas = conferirConstrutor({ ...e, fonte: 'pessoas', colunas: [], periodo: { tipo: 'nenhum', campo: 'cadastrado_em' } }, soAgenda, HOJE);
    expect(pessoas.erros[0]?.caminho).toBe('fonte');
  });

  it('o que ficou em branco pede para escolher ou informar (não "valor inválido")', () => {
    const e: EstadoConstrutor = {
      ...estadoInicial(agendamentos),
      periodo: { tipo: 'absoluto', campo: 'data_agendada', de: '', ate: '2026-12-01' },
      totalizadores: [total({ uid: 'td', id: 't1', funcao: 'derivado', operacao: 'subtracao', operandos: ['', ''] })],
    };
    const erros = conferirConstrutor(e, fontesGestor, HOJE).erros;
    expect(erros.find((x) => x.caminho === 'periodo.de')?.mensagem).toBe('Informe a data inicial.');
    expect(erros.filter((x) => x.caminho.startsWith('totalizadores.0.operandos')).map((x) => x.mensagem)).toEqual(['Escolha o total do cálculo.', 'Escolha o total do cálculo.']);
    expect(alvoDoCaminho('periodo.de', e)).toBe('construtor-periodo-de');
  });

  it('a mensagem no campo tira o rótulo repetido e o formato técnico da data', () => {
    expect(mensagemNoCampo('Idade do paciente: informe um número', 'Idade do paciente')).toBe('Informe um número');
    expect(mensagemNoCampo('data inválida no formato AAAA-MM-DD')).toBe('Data inválida');
  });

  it('o resumo de erros leva o foco ao controle certo', () => {
    const e = estadoCompleto();
    expect(alvoDoCaminho('fonte', e)).toBe('construtor-fonte');
    expect(alvoDoCaminho('periodo.campo', e)).toBe('construtor-periodo-campo');
    expect(alvoDoCaminho('colunas.1.rotulo', e)).toBe('coluna-c2-rotulo');
    expect(alvoDoCaminho('filtros.1.valores.1', e)).toBe('filtro-f2-valor-1');
    expect(alvoDoCaminho('filtros.0.operador', e)).toBe('filtro-f1-operador');
    expect(alvoDoCaminho('agrupamentos.1.incluirVazios', e)).toBe('grupo-g2-vazios');
    expect(alvoDoCaminho('totalizadores.1.condicoes.0.valores.0', e)).toBe('filtro-fc1-valor-0');
    expect(alvoDoCaminho('totalizadores.2.operandos.1', e)).toBe('total-t-c-operando-1');
    expect(alvoDoCaminho('ordenacao.0.campo', e)).toBe('ordem-o1-campo');
    expect(alvoDoCaminho('filtros.9', e)).toBe('construtor-filtros');
    expect(blocoDoCaminho('totalizadores.2.operandos.1', e)).toBe('total:t-c');
  });
});

describe('ordem das listas sem arrastar', () => {
  it('sobe e desce um item; nas pontas a lista fica igual', () => {
    expect(mover(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(mover(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(mover(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(mover(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });

  it('mover uma coluna muda a especificação na mesma ordem', () => {
    const e = estadoCompleto();
    const movido = { ...e, colunas: mover(e.colunas, 2, -1) };
    const spec: EspecificacaoRelatorio = especificacaoDoEstado(movido, agendamentos);
    expect(spec.colunas?.map((c) => c.campo)).toEqual(['data_agendada', 'paciente_idade', 'paciente']);
  });
});

describe('campo que saiu do catálogo (modelo salvo antes da agenda nova)', () => {
  // Vagas por turno, ordenado por Hora inicial e com o total de Cotas de primeira consulta: os três saíram de Vagas.
  const vagas = fontesGestor.find((f) => f.chave === 'vagas')!;
  const semErro = () => undefined;
  const texto = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('o critério de ordem mostra o rótulo que o campo tinha, nunca a chave', () => {
    const html = renderToStaticMarkup(
      createElement(LinhaOrdem, {
        ordem: { uid: 'o1', campo: 'hora_inicial', direcao: 'asc' },
        opcoes: vagas.campos.map((c) => ({ valor: c.chave, rotulo: c.rotulo })),
        fonte: vagas,
        indice: 0,
        total: 1,
        prefixo: 'ordenacao.0',
        erro: semErro,
        onChange: () => undefined,
        onMover: () => undefined,
        onRemover: () => undefined,
      }),
    );
    expect(texto(html)).toContain('Hora inicial (indisponível)');
    expect(html).not.toContain('>hora_inicial');
  });

  it('o total mostra o rótulo que o campo tinha na lista e no título', () => {
    const total: TotalizadorTela = { ...novoTotalizador([]), uid: 't1', id: 't1', funcao: 'soma', campo: 'cotas_primeira' };
    const html = renderToStaticMarkup(
      createElement(LinhaTotal, {
        total,
        todos: [total],
        fonte: vagas,
        indice: 0,
        prefixo: 'totalizadores.0',
        erro: semErro,
        hoje: HOJE,
        onChange: () => undefined,
        onRemover: () => undefined,
        nomes: {},
        onNome: () => undefined,
      }),
    );
    expect(texto(html)).toContain('Total 1: Total de cotas de primeira consulta');
    expect(texto(html)).toContain('Cotas de primeira consulta (não serve)');
    expect(texto(html)).not.toContain('cotas_primeira');
    expect(rotuloDoCampo(vagas, 'turno')).toBe('Turno');
  });
});
