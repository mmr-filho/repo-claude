import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ROLE_PERMISSIONS } from '@omnisaude/shared';
import {
  avisoDasColunasNoPdf,
  CATALOGO_RELATORIOS,
  catalogoPermitido,
  colunasNoPdf,
  fonteDoCatalogo,
  fontesDesligadas,
  validarEspecificacao,
  type ColunaNoPdf,
  type EspecificacaoNormalizada,
  type EspecificacaoRelatorio,
  type ExecucaoRelatorio,
  type FontePermitida,
  type ListaModelosRelatorio,
  type ResumoModeloRelatorio,
} from '@omnisaude/shared/relatorios';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  alvoDoCaminho,
  blocoDoCaminho,
  conferirConstrutor,
  especificacaoDoEstado,
  especificacaoMudou,
  estadoDaEspecificacao,
  estadoInicial,
  gruposDeCampos,
  lugarDoErro,
  opcoesDeCampos,
  opcoesDeOrdem,
  type EstadoConstrutor,
} from '../src/components/relatorios/construtor-estado';
import { acoesDoModelo, avisoDasColunas, avisoDoModelo, avisoDoPdf, comoRepetir, fonteDesligada, hojeDaTela, intervaloDoAtalho, podeNosRelatorios } from '../src/components/relatorios/relatorios-regras';

// A lista dos modelos lê a API pelo useConsulta: aqui, os dados inventados da rota.
const dados: Record<string, unknown> = {};
vi.mock('@/components/consolidacao/consulta', () => ({ useConsulta: (path: string | null) => ({ data: path ? (dados[path] ?? null) : null, erro: null, loading: false, reload: async () => undefined }) }));
vi.mock('@/lib/session', () => ({ useSession: () => ({ me: { tenant: { timeZone: 'America/Araguaina' } }, can: () => true }) }));
const { ListaDeModelos } = await import('../src/components/relatorios/modelos');
const { LinhaOrdem } = await import('../src/components/relatorios/construtor-partes');
const { BotaoOcupavel, BotoesExportar } = await import('../src/components/relatorios/resultado');

/*
 * Construtor com as fontes da entrega 5: a fonte nova (Encaminhamentos, os do atendimento) e a da regulação
 * (Solicitações à regulação), que sai do catálogo com a regulação própria desligada; os grupos de campos; os filtros
 * do detalhe na ida e na volta; o aviso das colunas no PDF; o hoje na virada do dia. Dados inventados.
 */

const HOJE = '2026-12-13';
const GESTOR = [...ROLE_PERMISSIONS.GESTOR];
const PODE_GESTOR = podeNosRelatorios(GESTOR);
const comRegulacao = catalogoPermitido(GESTOR);
const semRegulacao = catalogoPermitido(GESTOR, { chaves: { regulacao: false } });
const desligadas = fontesDesligadas(GESTOR, { regulacao: false });
const MOTIVO = 'A fonte Solicitações à regulação não está disponível: a regulação própria está desligada na instituição.';
const fonteDe = (fontes: readonly FontePermitida[], chave: string): FontePermitida => {
  const f = fontes.find((x) => x.chave === chave);
  if (!f) throw new Error(`fonte ${chave} fora do catálogo`);
  return f;
};
const referencias = fonteDe(comRegulacao, 'referencias');
const conferencia = fonteDe(comRegulacao, 'conferencia');
const ESTE_MES = (campo: string) => ({ tipo: 'relativo', campo, unidade: 'mes', de: 0, ate: 0 }) as const;
const normalizar = (spec: EspecificacaoRelatorio): EspecificacaoNormalizada => {
  const r = validarEspecificacao(spec, comRegulacao, { hoje: HOJE });
  if (!r.ok) throw new Error(JSON.stringify(r.erros));
  return r.especificacao;
};
const arquivo = (caminho: string) => readFileSync(fileURLToPath(new URL(`../src/${caminho}`, import.meta.url)), 'utf8');

const modelo = (id: string, nome: string, parcial: Partial<ResumoModeloRelatorio> = {}): ResumoModeloRelatorio => ({
  id,
  nome,
  descricao: null,
  fonte: 'referencias',
  modo: 'analitico',
  compartilhado: false,
  dono: { id: 'u1', nome: 'Gestora Teste' },
  meu: true,
  versao: 1,
  alteradoEm: '2026-12-01T13:00:00.000Z',
  disponivel: true,
  motivo: null,
  impedimento: null,
  ...parcial,
});

describe('a fonte nova e a da regulação', () => {
  it('Encaminhamentos é a fonte nova; a antiga se chama Solicitações à regulação, e a tela não tem o nome escrito', () => {
    const nomes = comRegulacao.map((f) => [f.chave, f.rotulo]);
    expect(nomes).toContainEqual(['referencias', 'Encaminhamentos']);
    expect(nomes).toContainEqual(['encaminhamentos', 'Solicitações à regulação']);
    expect(comRegulacao.filter((f) => f.rotulo === 'Encaminhamentos').map((f) => f.chave)).toEqual(['referencias']);
    // A lista das fontes mostra a descrição de cada uma (a da regulação aponta a fonte nova).
    for (const f of comRegulacao) expect(f.descricao.length).toBeGreaterThan(40);
    expect(fonteDe(comRegulacao, 'encaminhamentos').descricao).toContain('estão na fonte Encaminhamentos');
    // Os nomes das fontes vêm do catálogo: nenhum texto nem atalho da tela de relatórios escreve "Encaminhamentos".
    const pasta = fileURLToPath(new URL('../src/components/relatorios/', import.meta.url));
    const arquivos = [...readdirSync(pasta).map((n) => `components/relatorios/${n}`), 'app/(app)/relatorios/page.tsx'];
    for (const a of arquivos) expect(arquivo(a), a).not.toContain('Encaminhamentos');
  });

  it('o construtor monta a fonte nova: colunas padrão, filtros com as enumerações, agrupar, contar com condição, média dos prazos e ordem', () => {
    const inicial = estadoInicial(referencias);
    expect(inicial.titulo).toBe('Encaminhamentos');
    expect(inicial.colunas.map((c) => c.campo)).toEqual(['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'agendado_para']);
    expect(inicial.periodo).toMatchObject({ tipo: 'relativo', campo: 'encaminhado_em', unidade: 'mes', de: 0, ate: 0 });
    // A situação filtra pelos rótulos da tela de encaminhamentos.
    expect(referencias.campos.find((c) => c.chave === 'situacao')?.valores?.map((v) => v.valor)).toEqual(expect.arrayContaining(['AGENDADO', 'NAO_COMPARECEU', 'REALIZADO', 'CANCELADO']));
    const estado: EstadoConstrutor = {
      ...inicial,
      filtros: [
        { uid: 'f1', campo: 'via', operador: 'igual', valores: ['EXTERNO'] },
        { uid: 'f2', campo: 'situacao', operador: 'diferente', valores: ['CANCELADO'] },
      ],
      agrupamentos: [{ uid: 'g1', campo: 'destino', granularidade: 'dia', exibir: [], rotulo: '', incluirVazios: false }],
      totalizadores: [
        { uid: 't1', id: 't1', funcao: 'contagem', campo: '', condicoes: [], operacao: 'subtracao', operandos: ['', ''], rotulo: '', casasDecimais: '' },
        {
          uid: 't2',
          id: 't2',
          funcao: 'contagem',
          campo: '',
          condicoes: [{ uid: 'c1', campo: 'situacao', operador: 'igual', valores: ['REALIZADO', 'CONTRARREFERENCIA'] }],
          operacao: 'subtracao',
          operandos: ['', ''],
          rotulo: 'Realizados',
          casasDecimais: '',
        },
        { uid: 't3', id: 't3', funcao: 'media', campo: 'dias_ate_agendamento', condicoes: [], operacao: 'subtracao', operandos: ['', ''], rotulo: '', casasDecimais: '1' },
      ],
      ordenacao: [{ uid: 'o1', campo: 'encaminhado_em', direcao: 'desc' }],
    };
    const conf = conferirConstrutor(estado, comRegulacao, HOJE, {});
    expect(conf.erros).toEqual([]);
    expect(conf.normalizada).toMatchObject({ fonte: 'referencias', agrupamentos: [{ campo: 'destino' }], ordenacao: [{ campo: 'encaminhado_em', direcao: 'desc' }] });
  });

  it('com a regulação desligada, a fonte some do construtor e o modelo dela abre com a mensagem da instituição', () => {
    expect(semRegulacao.map((f) => f.chave)).not.toContain('encaminhamentos');
    expect(semRegulacao.map((f) => f.chave)).toContain('referencias');
    expect(desligadas).toEqual([{ chave: 'encaminhamentos', rotulo: 'Solicitações à regulação', motivo: MOTIVO }]);
    const spec: EspecificacaoRelatorio = { v: 1, fonte: 'encaminhamentos', modo: 'analitico', colunas: [{ campo: 'protocolo' }, { campo: 'situacao' }], periodo: ESTE_MES('solicitado_em') };
    // O construtor recebe o modelo sem a fonte no catálogo: a conferência dá a mensagem da chave, sem quebrar.
    const estado = estadoDaEspecificacao(spec, undefined, 'Pedidos do mês');
    const conf = conferirConstrutor(estado, semRegulacao, HOJE, { regulacao: false });
    expect(conf.erros).toEqual([{ codigo: 'FONTE_NAO_PERMITIDA', caminho: 'fonte', mensagem: MOTIVO }]);
    expect(conf.normalizada).toBeNull();
    // Sem as chaves (como a tela fazia), a mensagem falaria de falta de acesso do papel.
    expect(conferirConstrutor(estado, semRegulacao, HOJE).erros[0]?.mensagem).toBe('Seu papel não tem acesso à fonte Solicitações à regulação.');
    // Com a regulação ligada, o mesmo modelo confere sem erro e com o mesmo sentido.
    const ligada = conferirConstrutor(estadoDaEspecificacao(spec, fonteDe(comRegulacao, 'encaminhamentos'), 'Pedidos do mês'), comRegulacao, HOJE, { regulacao: true });
    expect(ligada.erros).toEqual([]);
    expect(especificacaoMudou(ligada.normalizada, normalizar(spec))).toBe(false);
  });

  it('o modelo da fonte desligada: o aviso diz o motivo sem mandar editar; não abre, não edita nem duplica; excluir continua', () => {
    const catalogo = { fontesDesligadas: desligadas };
    const desligada = fonteDesligada(catalogo, 'encaminhamentos');
    expect(desligada?.motivo).toBe(MOTIVO);
    expect(fonteDesligada(catalogo, 'referencias')).toBeNull();
    // O catálogo de antes (sem a lista) não marca nada.
    expect(fonteDesligada({}, 'encaminhamentos')).toBeNull();
    const m = { meu: true, compartilhado: false, disponivel: false, motivo: MOTIVO, impedimento: 'acesso' as const };
    expect(acoesDoModelo(m, PODE_GESTOR, desligada)).toEqual({ executar: false, alterar: false, duplicar: false, compartilhamento: 'compartilhar', excluir: true, exportar: false });
    expect(avisoDoModelo(m, false, desligada)).toEqual({
      titulo: 'A fonte deste modelo está desligada',
      texto: `${MOTIVO} O modelo continua salvo e volta a rodar se a instituição ligar a fonte de novo.`,
      acesso: true,
    });
    // Sem a fonte desligada, continua o aviso de acesso (o dono edita para tirar o que falta).
    expect(acoesDoModelo(m, PODE_GESTOR).alterar).toBe(true);
    expect(avisoDoModelo(m, true)?.texto).toBe(`${MOTIVO} Edite o modelo para tirar o que falta.`);
  });

  it('o histórico da fonte desligada fica na lista com o motivo, sem "Repetir"; a fonte nova repete no construtor', () => {
    const especificacao = normalizar({ v: 1, fonte: 'encaminhamentos', modo: 'analitico', colunas: [{ campo: 'protocolo' }], periodo: ESTE_MES('solicitado_em') });
    const execucao = (parcial: Partial<ExecucaoRelatorio>) => ({ origem: 'AVULSO' as const, relatorioId: null, modeloId: null, periodo: null, fonte: 'encaminhamentos' as const, especificacao, ...parcial });
    expect(comoRepetir(execucao({}), PODE_GESTOR, desligadas)).toEqual({ tipo: 'nenhuma', motivo: MOTIVO });
    expect(comoRepetir(execucao({ origem: 'MODELO', modeloId: 'm1' }), PODE_GESTOR, desligadas)).toEqual({ tipo: 'nenhuma', motivo: MOTIVO });
    expect(comoRepetir(execucao({ fonte: 'referencias' }), PODE_GESTOR, desligadas)).toEqual({ tipo: 'construtor' });
    expect(comoRepetir(execucao({}), PODE_GESTOR, [])).toEqual({ tipo: 'construtor' });
    expect(comoRepetir(execucao({}), PODE_GESTOR)).toEqual({ tipo: 'construtor' });
    // O histórico mostra a fonte pelo nome de agora.
    expect(arquivo('components/relatorios/historico.tsx')).toContain('comoRepetir(e, pode, desligadas)');
    expect(arquivo('app/(app)/relatorios/page.tsx')).toContain('desligadas={cat?.fontesDesligadas}');
  });

  it('a lista dos modelos mostra o da fonte desligada com o nome novo da fonte e o aviso, e o da fonte nova para abrir', () => {
    dados['/relatorios/modelos'] = {
      itens: [modelo('m1', 'Pedidos do mês', { fonte: 'encaminhamentos', disponivel: false, motivo: MOTIVO, impedimento: 'acesso' }), modelo('m2', 'Guias externas do mês')],
    } satisfies ListaModelosRelatorio;
    const html = renderToStaticMarkup(
      createElement(ListaDeModelos, { catalogo: { fontes: semRegulacao, fontesDesligadas: desligadas }, pode: PODE_GESTOR, onNovo: () => undefined, onAbrir: () => undefined, onEditar: () => undefined }),
    );
    expect(html).toContain('>Solicitações à regulação<');
    expect(html).toContain(`<span class="sr-only">A fonte deste modelo está desligada: </span>${MOTIVO} O modelo continua salvo`);
    for (const acao of ['Abrir', 'Editar', 'Duplicar']) expect(html).not.toContain(`aria-label="${acao} Pedidos do mês"`);
    expect(html).toContain('aria-label="Excluir Pedidos do mês"');
    expect(html).toContain('>Encaminhamentos<');
    expect(html).toContain('aria-label="Abrir Guias externas do mês"');
  });
});

describe('grupos de campos', () => {
  const ORDEM = ['registro', 'datas', 'unidades', 'equipe', 'paciente', 'clinico'];

  it('cada campo de cada fonte fica em um grupo só, os grupos na ordem fixa e os campos na ordem do catálogo', () => {
    for (const f of CATALOGO_RELATORIOS) {
      const grupos = gruposDeCampos(f.campos, f.chave);
      expect(
        grupos
          .flatMap((g) => g.campos.map((c) => c.chave))
          .slice()
          .sort(),
        f.chave,
      ).toEqual(f.campos.map((c) => c.chave).sort());
      const posicoes = grupos.map((g) => ORDEM.indexOf(g.grupo));
      expect(posicoes, f.chave).toEqual([...posicoes].sort((a, b) => a - b));
      for (const g of grupos) {
        const indices = g.campos.map((c) => f.campos.indexOf(c));
        expect(indices, `${f.chave}/${g.grupo}`).toEqual([...indices].sort((a, b) => a - b));
      }
    }
  });

  it('a fonte nova: o encaminhamento, as datas e os prazos, as unidades, quem encaminhou, o paciente e o CID', () => {
    const grupos = gruposDeCampos(fonteDoCatalogo('referencias')!.campos, 'referencias');
    const de = Object.fromEntries(grupos.map((g) => [g.rotulo, g.campos.map((c) => c.chave)]));
    expect(grupos.map((g) => g.rotulo)).toEqual(['Encaminhamento', 'Datas e prazos', 'Unidades', 'Profissionais e usuários', 'Paciente', 'Dados clínicos']);
    expect(de['Encaminhamento']).toEqual([
      'protocolo',
      'destino',
      'destino_codigo',
      'tipo_destino',
      'via',
      'especialidade',
      'cbo',
      'prioridade',
      'situacao',
      'local_externo',
      'codigo_externo',
      'agendamento_codigo',
      'agenda',
      'agenda_codigo',
      'atendimento_origem_codigo',
      'pendencia_protocolo',
      'importado',
    ]);
    expect(de['Datas e prazos']).toEqual(['encaminhado_em', 'agendado_para', 'realizado_em', 'contrarreferencia_em', 'cancelado_em', 'dias_ate_agendamento', 'dias_ate_realizacao']);
    expect(de['Unidades']).toEqual(['unidade_destino', 'unidade_destino_cnes', 'unidade_destino_codigo', 'unidade_solicitante', 'unidade_solicitante_cnes', 'unidade_solicitante_codigo']);
    expect(de['Profissionais e usuários']).toEqual([
      'profissional_solicitante',
      'profissional_solicitante_codigo',
      'cbo_solicitante',
      'profissional_agendamento',
      'profissional_agendamento_codigo',
      'cancelado_por',
      'registrado_por',
    ]);
    expect(de['Paciente']).toEqual(expect.arrayContaining(['paciente', 'paciente_cpf', 'paciente_cns', 'paciente_idade', 'paciente_municipio']));
    expect(de['Dados clínicos']).toEqual(['cid']);
  });

  it('os campos que acompanham outro vão junto (o CPF de quem marcou, o código do profissional); o dia da semana fica nas datas', () => {
    const grupoDe = (fonte: string, chave: string) => gruposDeCampos(fonteDoCatalogo(fonte)!.campos, fonte).find((g) => g.campos.some((c) => c.chave === chave))?.rotulo;
    expect(grupoDe('agendamentos', 'marcado_por_cpf')).toBe('Profissionais e usuários');
    expect(grupoDe('agendamentos', 'profissional_codigo')).toBe('Profissionais e usuários');
    expect(grupoDe('agendamentos', 'dia_semana')).toBe('Datas e prazos');
    expect(grupoDe('agendamentos', 'unidade_solicitante_cnes')).toBe('Unidades');
    expect(grupoDe('agendamentos', 'prontuario')).toBe('Paciente');
    expect(grupoDe('agendamentos', 'situacao')).toBe('Agendamento');
    expect(grupoDe('remarcacoes', 'remarcado_por_papel')).toBe('Profissionais e usuários');
    expect(grupoDe('remarcacoes', 'remarcado_na_unidade')).toBe('Unidades');
    expect(grupoDe('atendimentos', 'duracao_min')).toBe('Datas e prazos');
    expect(grupoDe('atendimentos', 'validado_em')).toBe('Datas e prazos');
    expect(grupoDe('atendimentos', 'classificacao_risco')).toBe('Dados clínicos');
    expect(grupoDe('vagas', 'cotas')).toBe('Agenda e vagas');
    expect(grupoDe('encaminhamentos', 'regulador')).toBe('Profissionais e usuários');
    expect(grupoDe('encaminhamentos', 'protocolo')).toBe('Solicitação');
    // Só os campos que o papel vê: sem o dado clínico, o grupo não aparece.
    const recepcao = fonteDe(catalogoPermitido([...ROLE_PERMISSIONS.RECEPCAO]), 'atendimentos');
    expect(gruposDeCampos(recepcao.campos, 'atendimentos').map((g) => g.grupo)).not.toContain('clinico');
  });

  it('os seletores de campo (filtro, grupo, total e ordem) saem em optgroup com os nomes dos grupos', () => {
    const opcoes = opcoesDeCampos(referencias.campos, 'referencias');
    expect(opcoes[0]).toEqual({ valor: 'protocolo', rotulo: 'Protocolo', grupo: 'Encaminhamento' });
    const ordem = opcoesDeOrdem({ modo: 'analitico', agrupamentos: [], totalizadores: [] }, referencias);
    expect(new Set(ordem.map((o) => o.grupo))).toEqual(new Set(['Encaminhamento', 'Datas e prazos', 'Unidades', 'Profissionais e usuários', 'Paciente', 'Dados clínicos'].filter((g) => ordem.some((o) => o.grupo === g))));
    const html = renderToStaticMarkup(
      createElement(
        'ol',
        null,
        createElement(LinhaOrdem, {
          ordem: { uid: 'o1', campo: 'encaminhado_em', direcao: 'desc' },
          opcoes: ordem,
          fonte: referencias,
          indice: 0,
          total: 1,
          prefixo: 'ordenacao.0',
          erro: () => undefined,
          onChange: () => undefined,
          onMover: () => undefined,
          onRemover: () => undefined,
        }),
      ),
    );
    expect(html).toContain('<optgroup label="Encaminhamento">');
    expect(html).toContain('<optgroup label="Datas e prazos">');
    for (const arquivoDaTela of ['components/relatorios/filtro.tsx', 'components/relatorios/construtor-partes.tsx']) expect(arquivo(arquivoDaTela)).toContain('<OpcoesEmGrupos');
    expect(arquivo('components/relatorios/construtor-partes.tsx')).toContain('gruposDeCampos(visiveis, fonte.chave)');
  });
});

describe('filtros do detalhe', () => {
  // A conferência do mês que lista só os agendamentos fora do encaixe e conta tudo nos totais (como o AG09).
  const salvo = normalizar({
    v: 1,
    fonte: 'conferencia',
    modo: 'analitico',
    colunas: [{ campo: 'data' }, { campo: 'hora' }, { campo: 'paciente' }, { campo: 'situacao_agendamento' }],
    filtros: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO', 'SEM_AGENDAMENTO'] }],
    filtrosDoDetalhe: [
      { campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] },
      { campo: 'encaixe', operador: 'igual', valores: [false] },
    ],
    periodo: ESTE_MES('data'),
    agrupamentos: [{ campo: 'profissional' }],
    totalizadores: [{ id: 't1', funcao: 'contagem' }],
  });
  const estado = estadoDaEspecificacao(salvo, conferencia, 'Conferência do mês');

  it('na volta (modelo aberto), o construtor mostra os filtros do detalhe; na ida, mantém ao salvar (o modelo não muda)', () => {
    expect(estado.filtrosDoDetalhe.map((f) => [f.campo, f.operador, f.valores])).toEqual([
      ['registro', 'igual', ['AGENDAMENTO']],
      ['encaixe', 'igual', ['false']],
    ]);
    const ida = especificacaoDoEstado(estado, conferencia);
    expect(ida.filtrosDoDetalhe).toEqual([
      { campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] },
      { campo: 'encaixe', operador: 'igual', valores: [false] },
    ]);
    expect(especificacaoMudou(salvo, ida)).toBe(false);
    const conf = conferirConstrutor(estado, comRegulacao, HOJE, {});
    expect(conf.erros).toEqual([]);
    expect(conf.normalizada?.filtrosDoDetalhe).toEqual(salvo.filtrosDoDetalhe);
  });

  it('tirar os filtros do detalhe: a propriedade some (o modelo muda); o relatório novo nunca a ganha', () => {
    const sem = especificacaoDoEstado({ ...estado, filtrosDoDetalhe: [] }, conferencia);
    expect('filtrosDoDetalhe' in sem).toBe(false);
    expect(especificacaoMudou(salvo, sem)).toBe(true);
    const so1 = especificacaoDoEstado({ ...estado, filtrosDoDetalhe: estado.filtrosDoDetalhe.slice(0, 1) }, conferencia);
    expect(so1.filtrosDoDetalhe).toEqual([{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }]);
    expect('filtrosDoDetalhe' in especificacaoDoEstado(estadoInicial(conferencia), conferencia)).toBe(false);
    expect(estadoDaEspecificacao(normalizar({ v: 1, fonte: 'conferencia', colunas: [{ campo: 'data' }], periodo: ESTE_MES('data') }), conferencia, 'x').filtrosDoDetalhe).toEqual([]);
  });

  it('o sintético e o limite não combinam com eles: o erro aparece no bloco dos filtros do detalhe', () => {
    const sintetico = conferirConstrutor({ ...estado, modo: 'sintetico' }, comRegulacao, HOJE, {});
    expect(sintetico.erros).toContainEqual({ codigo: 'DETALHE_INVALIDO', caminho: 'filtrosDoDetalhe', mensagem: 'Os filtros do detalhe são só do relatório analítico (o sintético não tem detalhe).' });
    const comLimite = conferirConstrutor({ ...estado, limite: '100' }, comRegulacao, HOJE, {});
    expect(comLimite.erros).toContainEqual({ codigo: 'DETALHE_INVALIDO', caminho: 'filtrosDoDetalhe', mensagem: 'Os filtros do detalhe não combinam com o limite de linhas.' });
    expect(blocoDoCaminho('filtrosDoDetalhe', estado)).toBe('filtrosDoDetalhe');
    expect(alvoDoCaminho('filtrosDoDetalhe', estado)).toBe('construtor-detalhe');
    expect(lugarDoErro('filtrosDoDetalhe')).toBeNull();
  });

  it('o erro de dentro de um filtro do detalhe aponta o campo dele ("Filtro do detalhe 2")', () => {
    const vazio: EstadoConstrutor = { ...estado, filtrosDoDetalhe: [estado.filtrosDoDetalhe[0]!, { ...estado.filtrosDoDetalhe[1]!, valores: [] }] };
    const erro = conferirConstrutor(vazio, comRegulacao, HOJE, {}).erros.find((e) => e.caminho.startsWith('filtrosDoDetalhe.1'));
    expect(erro).toBeDefined();
    const uid = vazio.filtrosDoDetalhe[1]!.uid;
    expect(blocoDoCaminho(erro!.caminho, vazio)).toBe(`detalhe:${uid}`);
    expect(lugarDoErro(erro!.caminho)).toBe('Filtro do detalhe 2');
    expect(alvoDoCaminho(erro!.caminho, vazio)).toBe(`filtro-${uid}-valor-0`);
  });

  it('a tela mostra, deixa tirar (com o foco e o aviso) e pergunta antes de trocar a fonte com eles', () => {
    const construtor = arquivo('components/relatorios/construtor.tsx');
    expect(construtor).toContain('Filtros do detalhe ({estado.filtrosDoDetalhe.length})');
    expect(construtor).toContain('rotuloRemover={`Tirar o filtro do detalhe ${i + 1}`}');
    expect(construtor).toContain("'Filtros do detalhe tirados: o detalhe lista todas as linhas.'");
    // Trocar a fonte recomeça tudo: com só os filtros do detalhe, também pergunta.
    expect(construtor).toContain('estado.filtros.length || estado.filtrosDoDetalhe.length || estado.agrupamentos.length || estado.totalizadores.length');
  });
});

describe('o construtor no celular e no teclado', () => {
  it('aberto com a fonte (modelo, cópia, histórico), mostra só a escolhida, com "Trocar a fonte"; o novo abre a lista', () => {
    const construtor = arquivo('components/relatorios/construtor.tsx');
    expect(construtor).toContain('useState(() => !abertura.estado?.fonte)');
    expect(construtor).toContain('fonte && !listaDasFontes ?');
    expect(construtor).toContain('Trocar a fonte');
    // A lista aberta pelo botão leva o foco à fonte escolhida.
    expect(construtor).toContain(`document.querySelector<HTMLInputElement>('input[name="construtor-fonte"]:checked')?.focus()`);
  });

  it('no limite das colunas, o motivo do botão desabilitado e o foco de volta no título das colunas', () => {
    const construtor = arquivo('components/relatorios/construtor.tsx');
    expect(construtor).toContain('No limite de {LIMITES_RELATORIO.colunas} colunas: tire uma para pôr outra.');
    expect(construtor).toContain(`focoSemOBotao={() => document.getElementById('construtor-colunas-titulo')}`);
    const partes = arquivo('components/relatorios/construtor-partes.tsx');
    expect(partes).toContain('returnFocusFallback={focoSemOBotao}');
    expect(partes).toContain('chegou ao limite de ${LIMITES_RELATORIO.colunas} colunas');
  });

  it('gerar e baixar não tiram o foco do botão: ocupado, ele avisa e ignora o clique; os outros formatos esperam', () => {
    // Com o botão desabilitado durante o pedido, o navegador mandava o foco para o começo da página.
    const html = renderToStaticMarkup(createElement(BotoesExportar, { formatos: ['pdf', 'xlsx', 'csv'], baixando: 'pdf', onBaixar: () => undefined }));
    const botoes = html.match(/<button[^>]*>/g) ?? [];
    expect(botoes).toHaveLength(3);
    expect(botoes[0]).toContain('aria-label="Baixar em PDF"');
    expect(botoes[0]).toContain('aria-busy="true"');
    expect(botoes[0]).toContain('aria-disabled="true"');
    expect(botoes[0]).not.toMatch(/\sdisabled=""/);
    for (const b of botoes.slice(1)) expect(b).toMatch(/\sdisabled=""/);
    // Sem download, ninguém ocupado.
    expect(renderToStaticMarkup(createElement(BotoesExportar, { formatos: ['pdf', 'csv'], baixando: null, onBaixar: () => undefined }))).not.toMatch(/aria-busy|aria-disabled|\sdisabled=""/);

    // O clique (e o Enter, que o botão de enviar transforma em clique) no botão ocupado não chama a ação nem envia o formulário.
    type Clique = { preventDefault: () => void };
    const render = (BotaoOcupavel as unknown as { render: (p: object, r: null) => { props: { onClick: (e: Clique) => void } } }).render;
    const acao = vi.fn();
    let impedido = 0;
    const clique: Clique = { preventDefault: () => void impedido++ };
    render({ ocupado: true, onClick: acao, children: 'Gerar prévia' }, null).props.onClick(clique);
    expect([acao.mock.calls.length, impedido]).toEqual([0, 1]);
    render({ ocupado: false, onClick: acao, children: 'Gerar prévia' }, null).props.onClick(clique);
    expect([acao.mock.calls.length, impedido]).toEqual([1, 1]);

    // Os botões de gerar das três telas são os que guardam o foco.
    expect(arquivo('components/relatorios/construtor.tsx')).toContain('<BotaoOcupavel onClick={gerar} ocupado={execucao.carregando}>');
    expect(arquivo('components/relatorios/modelos.tsx')).toContain('<BotaoOcupavel onClick={gerar} ocupado={execucao.carregando}>');
    expect(arquivo('components/relatorios/fixos.tsx')).toContain('<BotaoOcupavel ref={botaoGerar} type="submit" ocupado={execucao.carregando}>');
    for (const tela of ['construtor', 'modelos', 'fixos']) expect(arquivo(`components/relatorios/${tela}.tsx`), tela).not.toContain('loading={execucao.carregando}');
  });

  it('a recusa da API leva o foco ao resumo dos erros; o "Repetir" do histórico deixa o foco na vista que abriu', () => {
    const construtor = arquivo('components/relatorios/construtor.tsx');
    // O resumo ganha o foco depois do render que o mostra (a resposta da API chega fora do clique).
    expect(construtor).toContain('if (focoNoResumo) resumo.current?.focus();');
    expect(construtor).toMatch(/setErrosDaApi\(e\.erros\);\s+setMostrarTodos\(true\);\s+focarResumo\(\);/);
    // O diálogo do histórico devolve o foco a quem abriu, menos depois do "Repetir": aí fica onde a vista nova pôs.
    const historico = arquivo('components/relatorios/historico.tsx');
    expect(historico).toContain('repetiu.current = true;');
    expect(historico).toContain('focoAoFechar={() => (repetiu.current && document.activeElement instanceof HTMLElement ? document.activeElement : null)}');
  });
});

describe('aviso das colunas no PDF', () => {
  const coluna = (titulo: string, parcial: Partial<ColunaNoPdf> = {}): ColunaNoPdf => ({
    layout: { titulo, partes: [], largura: 1 },
    chave: null,
    titulo,
    largura: 60,
    minimaDoValor: 20,
    minimaComTitulo: 40,
    textoLivre: true,
    espremida: false,
    valoresIguais: false,
    tituloCortado: false,
    valorCortado: false,
    ...parcial,
  });
  const comColunas = (n: number) => normalizar({ v: 1, fonte: 'referencias', modo: 'analitico', colunas: referencias.campos.slice(0, n).map((c) => ({ campo: c.chave })), periodo: ESTE_MES('encaminhado_em') });

  it('as colunas padrão de cada fonte cabem no PDF (sem aviso)', () => {
    for (const f of comRegulacao) {
      const conf = conferirConstrutor(estadoInicial(f), comRegulacao, HOJE, {});
      expect(conf.normalizada, f.chave).not.toBeNull();
      expect(avisoDoPdf(conf.normalizada), f.chave).toBeNull();
    }
  });

  it('com colunas demais, o texto do contrato (a conta do PDF da API), com o que fazer, e a versão curta da barra', () => {
    const demais = comColunas(30);
    expect(avisoDoPdf(demais)).toEqual({
      situacao: 'colunas_demais',
      texto: 'No PDF, as 30 colunas não cabem na página: as datas e os números também saem cortados. Tire colunas ou exporte em XLSX ou CSV.',
      curto: 'No PDF, as 30 colunas não cabem na página.',
    });
    expect(avisoDoPdf(demais)?.texto).toBe(avisoDasColunasNoPdf(colunasNoPdf(demais)));
    // Entre caber e não caber, o texto do contrato de cada situação (e, nos títulos, a tela soma o que fazer).
    for (const n of [12, 14, 15, 16, 18, 20, 25]) {
      const spec = comColunas(n);
      const pdf = colunasNoPdf(spec)!;
      const aviso = avisoDoPdf(spec);
      if (pdf.situacao === 'cabem') expect(aviso).toBeNull();
      else if (pdf.situacao === 'titulos_cortados')
        expect(aviso?.texto).toBe(
          `${avisoDasColunasNoPdf(pdf)} Dê ${pdf.colunas.filter((c) => c.tituloCortado).length === 1 ? 'um título mais curto à coluna' : 'títulos mais curtos às colunas'}, tire colunas ou exporte em XLSX ou CSV.`,
        );
      else expect(aviso?.texto).toBe(avisoDasColunasNoPdf(pdf));
    }
    // O relatório que não sai em colunas no PDF (o sintético sem grupo) não tem aviso.
    expect(avisoDoPdf(normalizar({ v: 1, fonte: 'referencias', modo: 'sintetico', periodo: ESTE_MES('encaminhado_em') }))).toBeNull();
    expect(avisoDoPdf(null)).toBeNull();
  });

  it('quem só roda o modelo (não altera nem abre uma cópia) não tira colunas: o que fazer é baixar em outro formato', () => {
    expect(avisoDoPdf(comColunas(30), { mudaColunas: false })).toEqual({
      situacao: 'colunas_demais',
      texto: 'No PDF, as 30 colunas não cabem na página: as datas e os números também saem cortados. As colunas são as do modelo: baixe em XLSX ou CSV.',
      curto: 'No PDF, as 30 colunas não cabem na página.',
    });
    expect(avisoDasColunas({ situacao: 'titulos_cortados', colunas: [coluna('Data do encaminhamento', { tituloCortado: true })] }, { mudaColunas: false })?.texto).toBe(
      'No PDF, o título de Data do encaminhamento sai cortado. As colunas são as do modelo: baixe em XLSX ou CSV.',
    );
    expect(avisoDasColunas({ situacao: 'espremidas', colunas: [coluna('Destino', { espremida: true }), coluna('Via')] }, { mudaColunas: false })?.texto).toBe(
      'No PDF, Destino fica estreita: o texto sai cortado em poucas letras. As colunas são as do modelo: baixe em XLSX ou CSV.',
    );
    expect(avisoDoPdf(comColunas(30), { mudaColunas: true })).toEqual(avisoDoPdf(comColunas(30)));
    expect(arquivo('components/relatorios/modelos.tsx')).toContain('avisoDoPdf(m.especificacao, { mudaColunas: a.alterar || a.duplicar, cadastro })');
  });

  it('com os tipos de vaga da instituição, o aviso conta os nomes do cadastro, como o PDF da API (a reverificação 2)', () => {
    // A reverificação 2 da entrega 5: o PDF da API mede a coluna do tipo de vaga com os tipos que a instituição cadastrou
    // (saem pelo nome), e o aviso contava só os do sistema. Com tipos de começo igual, o PDF saía com tipos diferentes
    // iguais e a tela não avisava. Tipos inventados, como a lista de opções `tipos_vaga` traz.
    const tipos = ['Fisioterapia - avaliação', 'Fisioterapia - sessão', 'Consulta de enfermagem', 'Consulta de enfermagem - puericultura', 'Consulta de enfermagem - pré-natal'].map((rotulo, i) => ({
      valor: `TIPO_TESTE_${i + 1}`,
      rotulo,
      detalhe: null,
    }));
    const campos = [
      'data_agendada',
      'hora_inicial',
      'situacao',
      'unidade_realizadora',
      'profissional',
      'paciente',
      'tipo',
      'canal_cancelamento',
      'atendimento_situacao',
      'protocolo_regulacao',
      'hora_final',
      'posicao',
      'falta_em',
      'paciente_faixa_etaria',
      'paciente_idade',
      'data_hora_agendada',
    ];
    const spec = normalizar({ v: 1, fonte: 'agendamentos', modo: 'analitico', colunas: campos.map((campo) => ({ campo })), periodo: ESTE_MES('data_agendada') });
    // Só com os tipos do sistema, cabe; com os da instituição, a coluna do tipo sai cortada, e só ela (o resto da página não muda).
    expect(avisoDoPdf(spec)).toBeNull();
    expect(avisoDoPdf(spec, { cadastro: { tipos_vaga: tipos } })).toEqual({
      situacao: 'valores_iguais',
      texto: 'No PDF, o texto de Tipo de vaga sai cortado, e valores diferentes podem sair iguais. Tire colunas ou exporte em XLSX ou CSV.',
      curto: 'No PDF, o texto de uma coluna sai cortado.',
    });
    expect(avisoDoPdf(spec, { cadastro: { tipos_vaga: tipos }, mudaColunas: false })?.texto).toBe(
      'No PDF, o texto de Tipo de vaga sai cortado, e valores diferentes podem sair iguais. As colunas são as do modelo: baixe em XLSX ou CSV.',
    );
    // O construtor e o modelo leem o cadastro da lista de opções (a mesma rota dos filtros) e o passam ao aviso.
    const resultado = arquivo('components/relatorios/resultado.tsx');
    expect(resultado).toContain('export function useCadastroDoPdf(');
    expect(resultado).toContain("'/relatorios/opcoes/tipos_vaga?limite=200'");
    const construtor = arquivo('components/relatorios/construtor.tsx');
    expect(construtor).toContain('const cadastro = useCadastroDoPdf(comPdf ? conf?.normalizada : null);');
    expect(construtor).toContain('avisoDoPdf(conf?.normalizada, { cadastro })');
    expect(arquivo('components/relatorios/modelos.tsx')).toContain("const cadastro = useCadastroDoPdf(pode.exportar && catalogo.formatos.includes('pdf') ? m?.especificacao : null);");
  });

  it('uma coluna ou várias: os textos no singular e no plural', () => {
    expect(avisoDasColunas({ situacao: 'titulos_cortados', colunas: [coluna('Protocolo'), coluna('Data do encaminhamento', { tituloCortado: true })] })).toEqual({
      situacao: 'titulos_cortados',
      texto: 'No PDF, o título de Data do encaminhamento sai cortado. Dê um título mais curto à coluna, tire colunas ou exporte em XLSX ou CSV.',
      curto: 'No PDF, o título de uma coluna sai cortado.',
    });
    expect(avisoDasColunas({ situacao: 'titulos_cortados', colunas: [coluna('Protocolo', { tituloCortado: true }), coluna('Destino', { tituloCortado: true })] })?.curto).toBe(
      'No PDF, 2 títulos de coluna saem cortados.',
    );
    expect(avisoDasColunas({ situacao: 'espremidas', colunas: [coluna('Destino', { espremida: true }), coluna('Via')] })).toEqual({
      situacao: 'espremidas',
      texto: 'No PDF, Destino fica estreita: o texto sai cortado em poucas letras. Tire colunas ou exporte em XLSX ou CSV.',
      curto: 'No PDF, uma coluna fica estreita demais.',
    });
    expect(avisoDasColunas({ situacao: 'espremidas', colunas: [coluna('Destino', { espremida: true }), coluna('Via', { espremida: true })] })?.curto).toBe('No PDF, 2 colunas ficam estreitas demais.');
    expect(avisoDasColunas({ situacao: 'cabem', colunas: [coluna('Via')] })).toBeNull();
    expect(avisoDasColunas(null)).toBeNull();
  });

  it('valores diferentes que sairiam iguais no PDF (a escolaridade, o protocolo): o construtor alarga a coluna e, sem espaço, avisa', () => {
    // A reverificação da entrega 5: com as 6 colunas padrão de Pessoas e a escolaridade, ou com as 8 de Encaminhamentos e
    // mais 2, o PDF cortava "Ensino fundamental EJA…" e "ENC-2026-00…" sem aviso. Agora a coluna pede a largura do valor.
    const pessoas = normalizar({ v: 1, fonte: 'pessoas', modo: 'analitico', colunas: ['codigo', 'nome', 'cpf', 'cns', 'data_nascimento', 'sexo', 'escolaridade', 'municipio'].map((campo) => ({ campo })) });
    const dez = normalizar({
      v: 1,
      fonte: 'referencias',
      modo: 'analitico',
      colunas: ['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'agendado_para', 'unidade_solicitante', 'profissional_solicitante'].map((campo) => ({ campo })),
      periodo: ESTE_MES('encaminhado_em'),
    });
    for (const spec of [pessoas, dez]) {
      const pdf = colunasNoPdf(spec)!;
      expect(
        pdf.colunas.some((c) => c.valoresIguais),
        spec.fonte,
      ).toBe(false);
      expect(avisoDoPdf(spec), spec.fonte).toBeNull();
    }
    // Quando não há espaço, o aviso nomeia a coluna (o texto do contrato, com o que fazer) e a versão curta conta as colunas.
    expect(avisoDasColunas({ situacao: 'valores_iguais', colunas: [coluna('Escolaridade', { valoresIguais: true }), coluna('Nome')] })).toEqual({
      situacao: 'valores_iguais',
      texto: 'No PDF, o texto de Escolaridade sai cortado, e valores diferentes podem sair iguais. Tire colunas ou exporte em XLSX ou CSV.',
      curto: 'No PDF, o texto de uma coluna sai cortado.',
    });
    const duas = { situacao: 'valores_iguais' as const, colunas: [coluna('Protocolo', { valoresIguais: true }), coluna('Escolaridade', { valoresIguais: true })] };
    expect(avisoDasColunas(duas)?.curto).toBe('No PDF, o texto de 2 colunas sai cortado.');
    expect(avisoDasColunas(duas, { mudaColunas: false })?.texto).toBe(
      'No PDF, o texto de Protocolo e Escolaridade sai cortado, e valores diferentes podem sair iguais. As colunas são as do modelo: baixe em XLSX ou CSV.',
    );
    // Com uma coluna espremida, o aviso dela vem antes e o dos valores iguais vai junto.
    expect(avisoDasColunas({ situacao: 'espremidas', colunas: [coluna('Destino', { espremida: true }), coluna('Protocolo', { valoresIguais: true })] })?.texto).toBe(
      'No PDF, Destino fica estreita: o texto sai cortado em poucas letras. O de Protocolo também sai cortado, e valores diferentes podem sair iguais. Tire colunas ou exporte em XLSX ou CSV.',
    );
  });

  it('o botão do PDF ganha o sinal e o aviso como descrição, e continua baixando; o construtor e o modelo ligam o aviso a ele', () => {
    const html = renderToStaticMarkup(createElement(BotoesExportar, { formatos: ['pdf', 'xlsx', 'csv'], baixando: null, onBaixar: () => undefined, avisoPdf: 'aviso-do-pdf' }));
    expect(html.match(/aria-describedby="aviso-do-pdf"/g)).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*aria-label="Baixar em PDF"[^>]*aria-describedby="aviso-do-pdf"/);
    expect(html).not.toMatch(/<button[^>]*aria-label="Baixar em PDF"[^>]*disabled/);
    expect(renderToStaticMarkup(createElement(BotoesExportar, { formatos: ['pdf'], baixando: null, onBaixar: () => undefined }))).not.toContain('aria-describedby');
    const construtor = arquivo('components/relatorios/construtor.tsx');
    expect(construtor).toContain("avisoPdf={pdf ? 'construtor-aviso-pdf' : null}");
    expect(construtor).toContain('id="construtor-aviso-pdf"');
    expect(construtor).toContain('Ver o que fazer');
    expect(arquivo('components/relatorios/modelos.tsx')).toContain("avisoPdf={pdf ? 'modelo-aviso-pdf' : null}");
  });
});

describe('o hoje na virada do dia', () => {
  it('passa ao dia novo depois da meia-noite, sem recarregar; o relógio errado do aparelho não muda o dia da API', () => {
    // Sem catálogo, o relógio do aparelho (no fuso da instituição).
    expect(hojeDaTela(null, HOJE)).toBe(HOJE);
    const leitura = { hoje: '2026-11-30', aparelho: '2026-11-30' };
    expect(hojeDaTela(leitura, '2026-11-30')).toBe('2026-11-30');
    expect(hojeDaTela(leitura, '2026-12-01')).toBe('2026-12-01');
    // Os atalhos acompanham: "Hoje" e "Este mês" passam ao dia e ao mês novos.
    expect(intervaloDoAtalho('hoje', hojeDaTela(leitura, '2026-12-01'))).toEqual({ de: '2026-12-01', ate: '2026-12-01' });
    expect(intervaloDoAtalho('este_mes', hojeDaTela(leitura, '2026-11-30'))).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
    expect(intervaloDoAtalho('este_mes', hojeDaTela(leitura, '2026-12-01'))).toEqual({ de: '2026-12-01', ate: '2026-12-31' });
    // O aparelho que não batia com a API quando o catálogo chegou: fica o dia da API.
    expect(hojeDaTela({ hoje: '2026-11-30', aparelho: '2026-12-02' }, '2026-12-02')).toBe('2026-11-30');
    // O relógio que volta (acertado à mão) não volta o dia.
    expect(hojeDaTela(leitura, '2026-11-29')).toBe('2026-11-30');
  });

  it('a página usa o hook, que confere o relógio a cada minuto e quando a aba volta a aparecer', () => {
    const controles = arquivo('components/relatorios/controles.tsx');
    expect(controles).toContain('window.setInterval(conferir, CONFERIR_O_DIA_MS)');
    expect(controles).toContain("document.addEventListener('visibilitychange', conferir)");
    expect(arquivo('app/(app)/relatorios/page.tsx')).toContain('useHojeDaTela(catalogo.data?.hoje, catalogo.data?.fusoHorario || me?.tenant.timeZone)');
  });
});
