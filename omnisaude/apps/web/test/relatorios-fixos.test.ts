import { ROLE_PERMISSIONS } from '@omnisaude/shared';
import {
  AG02,
  AG03,
  AG04,
  AG05,
  AG07,
  AG08,
  AG09,
  aplicarFormulario,
  catalogoPermitido,
  colunasDoResultado,
  descreverFormulario,
  RELATORIOS_FIXOS,
  semCamposOpcionais,
  situacaoDoFixo,
  totalizadoresDoResultado,
  validarEspecificacao,
  validarFormulario,
  valoresIniciaisFormulario,
  type DefinicaoRelatorioFixo,
  type DetalheRelatorioFixo,
  type GrupoResultado,
  type LinhaResultado,
  type ResultadoRelatorio,
  type ResumoRelatorioFixo,
  type ValorFormulario,
} from '@omnisaude/shared/relatorios';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { atalhosDaLista, filtrarFixos, fixosPorCategoria, mesmosValores, nomeDoArquivoFixo, oQueMostra, palavrasDoRegistro, periodoDoFormulario, textoDoQueMostra } from '../src/components/relatorios/relatorios-regras';
import { montarTabela, segmentosDoTexto, type LinhaTabela } from '../src/components/relatorios/resultado-tabela';

// A tela lê a API pelo useConsulta: aqui, os dados inventados de cada rota.
const dados: Record<string, unknown> = {};
vi.mock('@/components/consolidacao/consulta', () => ({ useConsulta: (path: string | null) => ({ data: path ? (dados[path] ?? null) : null, erro: null, loading: false, reload: async () => undefined }) }));
vi.mock('@/lib/session', () => ({ useSession: () => ({ me: { tenant: { timeZone: 'America/Araguaina' } }, can: () => true }) }));
// As listas da API pelo useApi (as opções das referências): as respostas inventadas de cada rota; a rota sem resposta
// fica carregando, como na primeira passada do useApi de verdade.
const respostas: Record<string, unknown> = {};
vi.mock('@/lib/hooks', async (original) => ({
  ...(await original<typeof import('../src/lib/hooks')>()),
  useApi: (path: string | null) => ({
    data: path ? (respostas[path] ?? null) : null,
    error: null,
    loading: !!path && !(path in respostas),
    reload: async () => undefined,
    setData: () => undefined,
  }),
}));
const { AVISO_FORA_DA_LISTA, FormularioFixo, ListaDeFixos, valoresIniciais } = await import('../src/components/relatorios/fixos');
const { ResultadoRelatorioView } = await import('../src/components/relatorios/resultado');
const { useNomesDosEscolhidos } = await import('../src/components/relatorios/controles');

/*
 * A aba "Relatórios" com os AG02 a AG09 do registro (entrega 4): a lista com a busca pelas palavras de busca e o que cada
 * um mostra, o formulário com os padrões (a situação "pendentes" do AG02 e do AG03, a digitação opcional), o resultado
 * com a estrutura do PDF (os cabeçalhos de grupo, o detalhe em colunas ou em duas linhas, os rodapés com os rótulos do
 * legado, o grupo vazio com os totais 0) e o nome dos arquivos com o código e o período. Dados inventados.
 */

const HOJE = '2026-12-08';
const MES = { de: '2026-12-01', ate: '2026-12-31' };
const GESTOR = [...ROLE_PERMISSIONS.GESTOR];
const RECEPCAO = [...ROLE_PERMISSIONS.RECEPCAO];

/** O resumo da lista (GET /relatorios/fixos), como a API monta da definição. */
const resumo = (def: DefinicaoRelatorioFixo): ResumoRelatorioFixo => ({
  id: def.id,
  codigo: def.codigo,
  titulo: def.titulo,
  descricao: def.descricao,
  categoria: def.categoria,
  fonte: def.especificacao.fonte,
  orientacao: def.layout.orientacao,
  disponivel: true,
  motivos: [],
});
const detalhe = (def: DefinicaoRelatorioFixo): DetalheRelatorioFixo => ({
  ...resumo(def),
  palavrasChave: [...def.palavrasChave],
  formulario: [...def.formulario],
  valoresIniciais: valoresIniciaisFormulario(def, HOJE),
  layout: def.layout,
  especificacao: def.especificacao,
});

/**
 * O resultado da API para a definição com os valores do formulário: como a API, sem os campos opcionais que o papel não
 * vê e com a especificação validada no catálogo dele.
 */
function resultadoDe(
  def: DefinicaoRelatorioFixo,
  partes: { linhas?: LinhaResultado[]; grupos?: GrupoResultado[]; totalGeral?: Record<string, number> | null; valores?: Record<string, ValorFormulario>; permissoes?: readonly string[] } = {},
): ResultadoRelatorio {
  const valores = partes.valores ?? valoresIniciaisFormulario(def, HOJE);
  const catalogo = catalogoPermitido((partes.permissoes ?? GESTOR) as typeof GESTOR);
  const fonte = catalogo.find((f) => f.chave === def.especificacao.fonte)!;
  const r = validarEspecificacao(semCamposOpcionais(aplicarFormulario(def, valores), fonte, def.camposOpcionais), catalogo, { hoje: HOJE });
  if (!r.ok) throw new Error(JSON.stringify(r.erros));
  const linhas = partes.linhas ?? [];
  return {
    execucaoId: `exec-${def.id}`,
    titulo: def.titulo,
    especificacao: r.especificacao,
    periodo: MES,
    escopo: { tipo: 'rede', unidade: null },
    colunas: colunasDoResultado(r.especificacao),
    totalizadores: totalizadoresDoResultado(r.especificacao),
    linhas,
    pagina: 1,
    tamanhoPagina: 200,
    totalLinhas: linhas.length,
    paginas: 1,
    truncado: false,
    grupos: partes.grupos ?? [],
    totalGeral: partes.totalGeral ?? null,
    filtrosDescritos: descreverFormulario(def, valores, { hoje: HOJE }),
    layout: def.layout,
    avisos: [],
    geradoEm: '2026-12-08T13:00:00.000Z',
    ms: 15,
  };
}

/** A tabela em texto, uma linha por linha da tela (o cabeçalho de grupo com "▸ quebra" quando começa página nova no PDF). */
const emTexto = (linhas: readonly LinhaTabela[]) =>
  linhas.map((l) =>
    l.tipo === 'grupo'
      ? `${'  '.repeat(l.nivel - 1)}[${l.texto}]${l.quebra ? ' ▸ quebra' : ''}${l.continuacao ? ' (continuação)' : ''}`
      : l.tipo === 'subtotal'
        ? `${'  '.repeat(l.nivel - 1)}= ${l.itens.map((i) => `${i.rotulo}: ${i.valor}${i.negativo ? ' (negativo)' : ''}`).join(' | ')}`
        : l.tipo === 'texto'
          ? l.linhas.join(' / ')
          : l.celulas.join(' | '),
  );

describe('lista dos relatórios prontos', () => {
  const resumos = RELATORIOS_FIXOS.map(resumo);

  it('o registro tem os sete AG da agenda, na categoria Agenda e pelo código', () => {
    expect(fixosPorCategoria(resumos).map((c) => [c.categoria, c.itens.map((r) => r.codigo)])).toEqual([['Agenda', ['AG02', 'AG03', 'AG04', 'AG05', 'AG07', 'AG08', 'AG09']]]);
  });

  it('a busca acha pelo código, pelo título, pela descrição e pelas palavras de busca do registro, sem esperar a API', () => {
    const achados = (busca: string) => filtrarFixos(resumos, busca).map((r) => r.id);
    expect(achados('ag05')).toEqual(['AG05']);
    expect(achados('cotas')).toEqual(['AG04']);
    expect(achados('Conferência')).toEqual(['AG09']);
    expect(achados('reagendamento')).toEqual(['AG08']);
    // Só pelas palavras de busca (não estão no título nem na descrição).
    expect(achados('faltosos')).toEqual(['AG07', 'AG09']);
    expect(achados('quem marcou')).toEqual(['AG02']);
    expect(achados('remarcados')).toEqual(['AG08']);
    expect(palavrasDoRegistro('AG04')).toContain('encaixe');
    // Sem as palavras do registro, só a API acharia.
    expect(filtrarFixos(resumos, 'faltosos', null, () => undefined).map((r) => r.id)).toEqual([]);
    expect(filtrarFixos(resumos, 'faltosos', new Set(['AG09']), () => undefined).map((r) => r.id)).toEqual(['AG09']);
    // O relatório que o código da tela não conhece (a API tem um mais novo) não quebra a busca.
    expect(filtrarFixos([{ id: 'XX99', codigo: 'XX99', titulo: 'Novo', descricao: 'Outro', categoria: 'Outros' }], 'novo').map((r) => r.id)).toEqual(['XX99']);
  });

  it('o que cada um mostra: o modo, os grupos com os rótulos do PDF e a página do PDF', () => {
    const linha = (def: DefinicaoRelatorioFixo) => textoDoQueMostra(oQueMostra(resumo(def), def));
    expect(linha(AG02)).toBe('Analítico (uma linha por registro) · Grupos: Unidade Realizadora, Profissional, Agenda e Unid. Solicitante · PDF em paisagem');
    expect(linha(AG03)).toBe('Analítico (uma linha por registro) · Grupos: Data, Profissional e Unidade Realizadora · PDF em paisagem');
    expect(linha(AG04)).toBe('Sintético (uma linha por grupo) · Grupos: Unidade Realizadora, Data e Agenda · PDF em retrato');
    expect(linha(AG05)).toBe('Analítico (uma linha por registro) · Grupos: Data, Unidade Realizadora e Unidade Solicitante · PDF em retrato');
    expect(linha(AG07)).toBe('Sintético (uma linha por grupo) · Grupos: Unidade Solicitante, Especialidade e Data agendada · PDF em retrato');
    expect(linha(AG08)).toBe('Analítico (uma linha por registro) · Grupos: Unidade Realizadora e Profissional · PDF em paisagem');
    expect(linha(AG09)).toBe('Analítico (uma linha por registro) · Grupos: Unidade Realizadora, Profissional e Data Agendamento · PDF em retrato');
    // Sem a definição (relatório que a tela não conhece), só a página do PDF, que vem no resumo.
    expect(textoDoQueMostra(oQueMostra({ orientacao: 'retrato' }, undefined))).toBe('PDF em retrato');
  });

  it('na tela: os sete com o que mostram, a busca pelo código e sem o aviso antigo de que o legado chegaria depois', () => {
    dados['/relatorios/fixos'] = { itens: resumos };
    const html = renderToStaticMarkup(createElement(ListaDeFixos, { podePersonalizar: true, onAbrir: () => undefined }));
    expect(html).toContain('7 relatórios');
    for (const def of RELATORIOS_FIXOS) expect(html).toContain(`aria-label="Abrir ${def.codigo} ${def.titulo}"`);
    // O "Abrir" de cada um tem id: na volta do relatório, o foco vai para o dele (e não fica perdido na página).
    for (const def of RELATORIOS_FIXOS) expect(html).toContain(`id="fixo-abrir-${def.id}"`);
    expect(html).toContain('Grupos: Unidade Realizadora, Profissional e Data Agendamento');
    expect(html).toContain('Pelo código, título, descrição ou assunto');
    expect(html).not.toContain('ainda não chegaram');
    expect(html).not.toContain('modelos do legado');
  });

  it('a recepção e a gestão veem os sete; o médico, nenhum (a lista vazia explica de que acesso depende)', () => {
    for (const def of RELATORIOS_FIXOS) {
      expect(situacaoDoFixo(def, RECEPCAO as never), def.id).toMatchObject({ visivel: true, disponivel: true });
      expect(situacaoDoFixo(def, ROLE_PERMISSIONS.MEDICO), def.id).toEqual({ visivel: false });
    }
    dados['/relatorios/fixos'] = { itens: [] };
    const html = renderToStaticMarkup(createElement(ListaDeFixos, { podePersonalizar: false, onAbrir: () => undefined }));
    expect(html).toContain('Nenhum relatório pronto para o seu papel');
    expect(html).toContain('pedem acesso à agenda');
    expect(html).toContain('Veja também os modelos compartilhados');
  });
});

describe('formulário de cada AG', () => {
  it('os padrões: o dia de hoje no AG02, o mês nos outros, a situação "pendentes" no AG02 e no AG03', () => {
    const iniciais = (def: DefinicaoRelatorioFixo) => valoresIniciais(detalhe(def));
    expect(iniciais(AG02)).toEqual({ periodo: { de: HOJE, ate: HOJE }, digitacao: { de: null, ate: null }, situacao: ['AGENDADO', 'CONFIRMADO'] });
    expect(iniciais(AG03)).toEqual({ periodo: MES, situacao: ['AGENDADO', 'CONFIRMADO'] });
    for (const def of [AG04, AG05, AG07, AG09]) expect(iniciais(def), def.id).toEqual({ periodo: MES });
    expect(iniciais(AG08)).toEqual({ periodo: MES, unidade: [], profissional: [], especialidade: [] });
    for (const def of RELATORIOS_FIXOS) expect(validarFormulario(def, iniciais(def)), def.id).toEqual({});
  });

  it('repetido do histórico: o formulário abre com todos os filtros da execução (o vazio, vazio); a definição que mudou pede para conferir', () => {
    // AG02 com a digitação só a partir de uma data e sem situação (todas), não o padrão "pendentes".
    const usados = { periodo: { de: '2026-11-03', ate: '2026-11-03' }, digitacao: { de: '2026-11-01', ate: null }, situacao: [] };
    const repetida = resultadoDe(AG02, { valores: usados }).especificacao;
    expect(valoresIniciais(detalhe(AG02), repetida)).toEqual(usados);
    // AG08 com as três listas, uma com dois itens.
    const ag08 = { periodo: MES, unidade: ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2'], profissional: ['00000000-0000-4000-8000-0000000000b1'], especialidade: ['225125'] };
    expect(valoresIniciais(detalhe(AG08), resultadoDe(AG08, { valores: ag08 }).especificacao)).toEqual(ag08);
    // Na tela: os filtros da execução, o "Voltar aos padrões" (não está nos padrões) e nenhum aviso.
    dados['/relatorios/fixos/AG02'] = detalhe(AG02);
    const tela = (r: typeof repetida) => renderToStaticMarkup(createElement(FormularioFixo, { id: 'AG02', formatos: ['pdf'], podeExportar: true, hoje: HOJE, repetida: r, onVoltar: () => undefined }));
    const html = tela(repetida);
    expect(html).toContain('value="2026-11-03"');
    expect(html).toContain('value="2026-11-01"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Qualquer situação</);
    expect(html).toContain('Voltar aos padrões');
    expect(html).not.toContain('confira os filtros antes de gerar');
    // A execução tem um filtro que a definição de hoje não tem: os outros voltam, e o formulário avisa.
    const deAntes = { ...repetida, filtros: [...repetida.filtros, { campo: 'encaixe', operador: 'igual' as const, valores: [true] }] };
    expect(valoresIniciais(detalhe(AG02), deAntes)).toEqual(usados);
    expect(tela(deAntes)).toContain('Este relatório mudou desde essa execução: confira os filtros antes de gerar.');
  });

  it('repetido do histórico com uma unidade fora da lista de quem repete (de outra unidade): a de dentro pelo nome, a outra como "Item fora da sua lista" e o aviso no campo', () => {
    const DENTRO = '00000000-0000-4000-8000-0000000000a1';
    const FORA = '00000000-0000-4000-8000-0000000000f1';
    const LISTA = '/relatorios/opcoes/unidades?limite=200';
    const usados = { periodo: MES, unidade: [DENTRO, FORA], profissional: [], especialidade: [] };
    const repetida = resultadoDe(AG08, { valores: usados }).especificacao;
    dados['/relatorios/fixos/AG08'] = detalhe(AG08);
    const tela = (r: typeof repetida) => renderToStaticMarkup(createElement(FormularioFixo, { id: 'AG08', formatos: ['pdf'], podeExportar: true, hoje: HOJE, repetida: r, onVoltar: () => undefined }));
    try {
      // A lista de quem repete tem só a de dentro.
      respostas[LISTA] = { itens: [{ valor: DENTRO, rotulo: 'Unidade Sintética de Dentro', detalhe: null }] };
      const html = tela(repetida);
      expect(html).toContain('aria-label="Tirar Unidade Sintética de Dentro"');
      expect(html).toContain('aria-label="Tirar Item fora da sua lista"');
      expect(html).toContain(AVISO_FORA_DA_LISTA);
      // A definição não mudou: só o aviso do campo.
      expect(html).not.toContain('Este relatório mudou desde essa execução');
      // Com todas as escolhidas na lista, nenhum aviso.
      expect(tela(resultadoDe(AG08, { valores: { ...usados, unidade: [DENTRO] } }).especificacao)).not.toContain(AVISO_FORA_DA_LISTA);
      // Enquanto a lista carrega, ainda não se sabe: "Carregando…" no lugar do nome e nenhum aviso.
      delete respostas[LISTA];
      const carregando = tela(repetida);
      expect(carregando).toContain('aria-label="Tirar Carregando…"');
      expect(carregando).not.toContain(AVISO_FORA_DA_LISTA);
    } finally {
      delete respostas[LISTA];
    }
  });

  it('os nomes dos escolhidos (o gancho do relatório pronto e do filtro do construtor): o da lista já na passada em que ela chega; o que ela não tem, fora', () => {
    const LISTA = '/relatorios/opcoes/profissionais?limite=200';
    const escolhidos = ['p1', 'p9', 'p2'];
    function Sonda({ nomes }: { nomes: Record<string, string> }) {
      const { nomeDe, fora } = useNomesDosEscolhidos('profissionais', escolhidos, nomes, () => undefined);
      return createElement('p', null, `fora: ${fora.join(', ') || '-'} | nomes: ${escolhidos.map(nomeDe).join(', ')}`);
    }
    try {
      respostas[LISTA] = { itens: [{ valor: 'p1', rotulo: 'Profissional Sintético Um', detalhe: null }] };
      expect(renderToStaticMarkup(createElement(Sonda, { nomes: { p2: 'Já com nome' } }))).toBe('<p>fora: p9 | nomes: Profissional Sintético Um, Item fora da sua lista, Já com nome</p>');
      // Todos com nome: nem lê a lista.
      delete respostas[LISTA];
      expect(renderToStaticMarkup(createElement(Sonda, { nomes: { p1: 'Um', p9: 'Nove', p2: 'Dois' } }))).toBe('<p>fora: - | nomes: Um, Nove, Dois</p>');
      // Lendo a lista: ninguém está fora ainda.
      expect(renderToStaticMarkup(createElement(Sonda, { nomes: {} }))).toBe('<p>fora: - | nomes: Carregando…, Carregando…, Carregando…</p>');
    } finally {
      delete respostas[LISTA];
    }
  });

  it('a situação ganha os atalhos de voltar ao padrão e de qualquer situação; as listas sem padrão, não', () => {
    const rotulos: Record<string, string> = { AGENDADO: 'Agendado', CONFIRMADO: 'Confirmado' };
    const situacao = AG02.formulario.find((f) => f.chave === 'situacao')!;
    expect(atalhosDaLista(situacao, (v) => rotulos[v] ?? v)).toEqual({ padrao: ['AGENDADO', 'CONFIRMADO'], rotuloPadrao: 'Padrão: Agendado ou Confirmado', rotuloQualquer: 'Qualquer situação' });
    for (const f of AG08.formulario)
      expect(
        atalhosDaLista(f, (v) => v),
        f.chave,
      ).toBeNull();
    expect(atalhosDaLista({ ...situacao, obrigatorio: true }, (v) => v)).toBeNull();
    expect(mesmosValores(['CONFIRMADO', 'AGENDADO'], ['AGENDADO', 'CONFIRMADO'])).toBe(true);
    expect(mesmosValores(['AGENDADO'], ['AGENDADO', 'CONFIRMADO'])).toBe(false);
  });

  it('valida cada campo: a digitação aceita uma data só; o período pede as duas; sem situação, vêm todas', () => {
    const iniciais = valoresIniciaisFormulario(AG02, HOJE);
    expect(validarFormulario(AG02, { ...iniciais, digitacao: { de: '2026-12-01', ate: null } })).toEqual({});
    expect(validarFormulario(AG02, { ...iniciais, digitacao: { de: '2026-12-09', ate: '2026-12-01' } })).toEqual({ digitacao: 'A data final é anterior à inicial.' });
    expect(validarFormulario(AG02, { ...iniciais, periodo: { de: HOJE, ate: null } })).toEqual({ periodo: 'Informe a data inicial e a final.' });
    expect(validarFormulario(AG03, { ...valoresIniciaisFormulario(AG03, HOJE), situacao: [] })).toEqual({});
    expect(aplicarFormulario(AG03, { ...valoresIniciaisFormulario(AG03, HOJE), situacao: [] }).filtros).toEqual([]);
  });

  it('na tela (AG02): os rótulos do legado, a digitação "A partir de"/"Até" com "Qualquer data", os atalhos da situação e a ajuda', () => {
    dados['/relatorios/fixos/AG02'] = detalhe(AG02);
    const html = renderToStaticMarkup(createElement(FormularioFixo, { id: 'AG02', formatos: ['pdf', 'xlsx', 'csv'], podeExportar: true, hoje: HOJE, onVoltar: () => undefined }));
    expect(html).toContain('Dt. Agendamento');
    expect(html).toContain('Dt. Digitação');
    expect(html).toContain('for="fixo-digitacao-de"');
    expect(html).toContain('>A partir de<');
    expect(html).toContain('>Até<');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Qualquer data</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Hoje</);
    expect(html).toContain('Data em que o agendamento foi registrado. Em branco, qualquer data; pode preencher só uma das datas.');
    expect(html).toContain('aria-label="Atalhos de situação"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Padrão: Agendado ou Confirmado</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Qualquer situação</);
    expect(html).toContain('Abre com os pendentes');
    expect(html).toContain('aria-label="Baixar com estes filtros"');
    // O título recebe o foco quando o relatório abre (tabindex -1, com o contorno do foco do teclado).
    expect(html).toMatch(/<h2 tabindex="-1"[^>]*focus-visible:ring-2[^>]*><span[^>]*>AG02<\/span>/);
    // Nos padrões, sem o "Voltar aos padrões".
    expect(html).not.toContain('Voltar aos padrões');
  });

  it('na tela (AG08): as listas da unidade, do profissional e da especialidade, sem atalho (não têm padrão)', () => {
    dados['/relatorios/fixos/AG08'] = detalhe(AG08);
    const html = renderToStaticMarkup(createElement(FormularioFixo, { id: 'AG08', formatos: ['pdf'], podeExportar: true, hoje: HOJE, onVoltar: () => undefined }));
    expect(html).toContain('Data em que o reagendamento foi feito.');
    for (const rotulo of ['Unidade Realizadora', 'Profissional', 'Especialidade']) expect(html).toContain(`aria-label="Buscar em ${rotulo}"`);
    expect(html).not.toContain('Atalhos de');
    expect(html).toContain('Sem escolha, o relatório traz qualquer especialidade.');
  });
});

// ─── Resultado na tela ───────────────────────────────────────────────────────

const ambulatorio = { unidade_realizadora: 'Ambulatório Escola', unidade_realizadora_codigo: '1' };
const centro = { unidade_solicitante: 'UBS Centro', unidade_solicitante_codigo: '2' };

describe('resultado com a estrutura do PDF', () => {
  it('AG02: os quatro cabeçalhos de grupo, as nove colunas do legado e os rodapés por unidade e por profissional', () => {
    const profissional = { profissional: 'Dra. Ana Exemplo', profissional_codigo: '101', cbo: '225125', especialidade: '225125' };
    const agenda = { agenda: 'Clínica geral manhã', agenda_codigo: '45' };
    const linha = (hora: string, paciente: string, extra: Record<string, unknown> = {}) => ({
      ...ambulatorio,
      ...profissional,
      ...agenda,
      ...centro,
      prontuario: '000123',
      hora_inicial: hora,
      paciente_codigo: '5001',
      paciente,
      data_agendada: HOJE,
      paciente_sexo: 'F',
      paciente_data_nascimento: '1990-05-17',
      paciente_telefone_fixo: '6333334444',
      paciente_telefone: '63988887777',
      paciente_municipio: 'Gurupi',
      paciente_uf: 'TO',
      marcado_por_cpf: '52998224725',
      marcado_por: 'Maria Recepcao',
      ...extra,
    });
    const linhas = [linha('08:00', 'Beatriz Teste'), linha('08:20', 'Caio Ficticio', { paciente_codigo: null, paciente_telefone_fixo: null })];
    const grupos = [
      { nivel: 1, valores: ambulatorio, inicio: 0, linhas: 2, totais: { agendamentos: 2 } },
      { nivel: 2, valores: { ...ambulatorio, ...profissional }, inicio: 0, linhas: 2, totais: { agendamentos: 2 } },
      { nivel: 3, valores: { ...ambulatorio, ...profissional, ...agenda }, inicio: 0, linhas: 2, totais: { agendamentos: 2 } },
      { nivel: 4, valores: { ...ambulatorio, ...profissional, ...agenda, ...centro }, inicio: 0, linhas: 2, totais: { agendamentos: 2 } },
    ];
    const r = resultadoDe(AG02, { linhas, grupos });
    const t = montarTabela(r);
    expect(t.cabecalhos.map((c) => c.titulo)).toEqual(['Prontuário', 'Horário', 'Paciente', 'Dt. Agendada', 'Sexo', 'Dt. Nasc.', 'Telefone/Cel', 'Município', 'Usuário']);
    expect(t.larguras).toEqual([1.3, 1, 3, 1.4, 0.6, 1.4, 3, 1.9, 3.5]);
    const texto = emTexto(t.linhas);
    expect(texto[0]).toBe('[Unidade Realizadora: 1-Ambulatório Escola]');
    expect(texto[1]).toMatch(/^ {2}\[Profissional: 101-Dra\. Ana Exemplo {4}Especialidade: 225125-.+\]$/);
    expect(texto.slice(2, 4)).toEqual(['    [Agenda: 45]', '      [Unid. Solicitante: 2-UBS Centro]']);
    expect(texto[4]).toBe('000123 | 08:00 | 5001-Beatriz Teste | 08/12/2026 | F | 17/05/1990 | (63) 3333-4444 / (63) 98888-7777 | Gurupi - TO | 529.982.247-25-Maria Recepcao');
    expect(texto[5]).toBe('000123 | 08:20 | Caio Ficticio | 08/12/2026 | F | 17/05/1990 | (63) 98888-7777 | Gurupi - TO | 529.982.247-25-Maria Recepcao');
    expect(texto.slice(6)).toEqual(['  = Agendamentos por Profissional: 2', '= Total por Unidade Realizadora: 2']);
    expect(r.filtrosDescritos).toEqual(['Dt. Agendamento: 08/12/2026', 'Situação: Agendado ou Confirmado']);
    // O cabeçalho do profissional quebra entre o profissional e a especialidade (e não no meio de um nome).
    expect(segmentosDoTexto(t.linhas[1]?.tipo === 'grupo' ? t.linhas[1].texto : '').map((s) => s.rotulo)).toEqual(['Profissional:', 'Especialidade:']);
  });

  it('AG02 da recepção: sem o CPF de quem marcou, a coluna Usuário sai só com o nome', () => {
    const r = resultadoDe(AG02, { permissoes: RECEPCAO, linhas: [{ ...ambulatorio, hora_inicial: '08:00', paciente: 'Beatriz Teste', marcado_por: 'Maria Recepcao' }] });
    expect(r.colunas.map((c) => c.chave)).not.toContain('marcado_por_cpf');
    expect(montarTabela(r).linhas.find((l) => l.tipo === 'detalhe')).toMatchObject({ celulas: expect.arrayContaining(['Maria Recepcao']) });
  });

  it('AG02: o telefone fixo sem o celular sai sem a barra e o código sem o nome, sem o traço (o separador só sai entre dois valores)', () => {
    const r = resultadoDe(AG02, {
      linhas: [{ ...ambulatorio, hora_inicial: '08:00', paciente_codigo: '5001', paciente: null, paciente_telefone_fixo: '6333334444', paciente_telefone: null, marcado_por: 'Maria Recepcao' }],
    });
    const linha = montarTabela(r).linhas.find((l) => l.tipo === 'detalhe');
    const celulas = linha?.tipo === 'detalhe' ? linha.celulas : [];
    expect([celulas[2], celulas[6], celulas[8]]).toEqual(['5001', '(63) 3333-4444', 'Maria Recepcao']);
  });

  it('AG04 (sintético): a linha da agenda no dia, o restante do dia e da unidade (negativo destacado) e os rótulos do legado', () => {
    const unidade = { unidade: 'Ambulatório Escola', unidade_codigo: '1' };
    const agenda = (dia: string, codigo: string, cotas: number, utilizadas: number) => ({
      ...unidade,
      'data:dia': dia,
      agenda: `Agenda ${codigo}`,
      agenda_codigo: codigo,
      profissional_codigo: '101',
      profissional: 'Dra. Ana Exemplo',
      unidades_solicitantes: 'UBS Centro, UBS Norte',
      total_cotas: cotas,
      total_utilizadas: utilizadas,
      total_restante: cotas - utilizadas,
    });
    const linhas = [agenda('2026-12-01', '45', 10, 8), agenda('2026-12-01', '46', 5, 5), agenda('2026-12-02', '45', 0, 2)];
    const grupos = [
      { nivel: 1, valores: unidade, inicio: 0, linhas: 3, totais: { total_cotas: 15, total_utilizadas: 15, total_restante: 0 } },
      { nivel: 2, valores: { ...unidade, 'data:dia': '2026-12-01' }, inicio: 0, linhas: 2, totais: { total_cotas: 15, total_utilizadas: 13, total_restante: 2 } },
      { nivel: 2, valores: { ...unidade, 'data:dia': '2026-12-02' }, inicio: 2, linhas: 1, totais: { total_cotas: 0, total_utilizadas: 2, total_restante: -2 } },
    ];
    const t = montarTabela(resultadoDe(AG04, { linhas, grupos }));
    expect(t.cabecalhos.map((c) => `${c.titulo} (${c.alinhamento})`)).toEqual([
      'Data (esquerda)',
      'Agenda (esquerda)',
      'Profissional (esquerda)',
      'Cotas (direita)',
      'Utilizadas (direita)',
      'Unidades Solicitantes (esquerda)',
    ]);
    expect(emTexto(t.linhas)).toEqual([
      '[Unidade Realizadora  1 - Ambulatório Escola]',
      '01/12/2026 | 45 | 101-Dra. Ana Exemplo | 10 | 8 | UBS Centro, UBS Norte',
      '01/12/2026 | 46 | 101-Dra. Ana Exemplo | 5 | 5 | UBS Centro, UBS Norte',
      '  = Total Diário Restante: 2',
      '02/12/2026 | 45 | 101-Dra. Ana Exemplo | 0 | 2 | UBS Centro, UBS Norte',
      '  = Total Diário Restante: -2 (negativo)',
      '= Total Cotas: 15 | Total Cotas Utilizadas: 15 | Total por Unidade Restante: 0',
    ]);
    expect(t.totalGeral).toEqual([]);
  });

  it('AG05: a data com a realizadora na mesma linha (cada dia começa página nova), a solicitante e os três rodapés', () => {
    const solicitante = (codigo: string, nome: string) => ({ unidade_solicitante: nome, unidade_solicitante_codigo: codigo });
    const linha = (dia: string, hora: string, paciente: string, sol = centro) => ({
      'data_agendada:dia': dia,
      ...ambulatorio,
      ...sol,
      hora_inicial: hora,
      hora_final: '08:20',
      paciente_codigo: '5001',
      paciente,
      paciente_sexo: 'M',
      paciente_data_nascimento: '1985-01-02',
    });
    const norte = solicitante('3', 'UBS Norte');
    const linhas = [linha('2026-12-01', '08:00', 'Davi Exemplo'), linha('2026-12-01', '08:20', 'Elisa Teste', norte), linha('2026-12-02', '08:00', 'Fabio Ficticio')];
    const dia1 = { 'data_agendada:dia': '2026-12-01' };
    const dia2 = { 'data_agendada:dia': '2026-12-02' };
    const grupos = [
      { nivel: 1, valores: dia1, inicio: 0, linhas: 2, totais: { agendamentos: 2 } },
      { nivel: 2, valores: { ...dia1, ...ambulatorio }, inicio: 0, linhas: 2, totais: { agendamentos: 2 } },
      { nivel: 3, valores: { ...dia1, ...ambulatorio, ...centro }, inicio: 0, linhas: 1, totais: { agendamentos: 1 } },
      { nivel: 3, valores: { ...dia1, ...ambulatorio, ...norte }, inicio: 1, linhas: 1, totais: { agendamentos: 1 } },
      { nivel: 1, valores: dia2, inicio: 2, linhas: 1, totais: { agendamentos: 1 } },
      { nivel: 2, valores: { ...dia2, ...ambulatorio }, inicio: 2, linhas: 1, totais: { agendamentos: 1 } },
      { nivel: 3, valores: { ...dia2, ...ambulatorio, ...centro }, inicio: 2, linhas: 1, totais: { agendamentos: 1 } },
    ];
    expect(emTexto(montarTabela(resultadoDe(AG05, { linhas, grupos })).linhas)).toEqual([
      '  [Data: 01/12/2026  ·  Unidade Realizadora: 1 Ambulatório Escola] ▸ quebra',
      '    [Unidade Solicitante: 2 UBS Centro]',
      '08:00 | 08:20 | 5001 Davi Exemplo | M | 02/01/1985',
      '    = Total por Solicitante: 1',
      '    [Unidade Solicitante: 3 UBS Norte]',
      '08:20 | 08:20 | 5001 Elisa Teste | M | 02/01/1985',
      '    = Total por Solicitante: 1',
      '  = Total por Realizadora: 2',
      '= Total por Data: 2',
      '  [Data: 02/12/2026  ·  Unidade Realizadora: 1 Ambulatório Escola] ▸ quebra',
      '    [Unidade Solicitante: 2 UBS Centro]',
      '08:00 | 08:20 | 5001 Fabio Ficticio | M | 02/01/1985',
      '    = Total por Solicitante: 1',
      '  = Total por Realizadora: 1',
      '= Total por Data: 1',
    ]);
  });

  it('AG07 (sintético): a linha do dia com a quantidade, os não executados e os executados; os rodapés e o total geral do legado', () => {
    const sol = { unidade_solicitante: 'UBS Centro', unidade_solicitante_codigo: '2' };
    const esp = { especialidade: '225125', cbo: '225125' };
    const linhas = [
      { ...sol, ...esp, 'data_agendada:dia': '2026-12-01', agendamentos: 4, nao_executados: 1, executados: 2 },
      { ...sol, ...esp, 'data_agendada:dia': '2026-12-02', agendamentos: 3, nao_executados: 0, executados: 3 },
    ];
    const grupos = [
      { nivel: 1, valores: sol, inicio: 0, linhas: 2, totais: { agendamentos: 7, nao_executados: 1, executados: 5 } },
      { nivel: 2, valores: { ...sol, ...esp }, inicio: 0, linhas: 2, totais: { agendamentos: 7, nao_executados: 1, executados: 5 } },
    ];
    const t = montarTabela(resultadoDe(AG07, { linhas, grupos, totalGeral: { agendamentos: 7, nao_executados: 1, executados: 5 } }));
    expect(t.cabecalhos.map((c) => c.titulo)).toEqual(['Data Agendada', 'Qtde Agendamentos', 'Não Executados', 'Executados']);
    const texto = emTexto(t.linhas);
    expect(texto[0]).toBe('[Unidade Solicitante: 2 UBS Centro]');
    expect(texto[1]).toMatch(/^ {2}\[Especialidade: 225125 .+\]$/);
    expect(texto.slice(2)).toEqual(['01/12/2026 | 4 | 1 | 2', '02/12/2026 | 3 | 0 | 3', '  = Total de Agendamentos por Especialidade: 7 | Total Não Executados: 1 | Total Executados: 5']);
    expect(t.totalGeral.map((i) => `${i.rotulo}: ${i.valor}`)).toEqual(['Total Geral por Especialidade: 7', 'Total Geral não Executados: 1', 'Total Geral Executados: 5']);
  });

  // AG09: o agendado em duas linhas; o atendimento sem agenda só no total; o dia de agenda sem agendado com os totais 0;
  // o atendimento sem responsável em "Profissional: Sem profissional".
  const unidade9 = { unidade: 'Ambulatório Escola', unidade_codigo: '1' };
  const ana = { profissional: 'Dra. Ana Exemplo', profissional_codigo: '101' };
  const semProfissional = { profissional: null, profissional_codigo: null };
  const linhasAG09 = [
    { ...unidade9, ...ana, 'data:dia': '2026-12-01', paciente_codigo: '5001', paciente: 'Gabriel Teste', hora: '08:00', agenda_codigo: '45', atendimento_codigo: '9001', resultado_atendimento: 'ATENDIDO' },
    { ...unidade9, ...ana, 'data:dia': '2026-12-01', paciente_codigo: null, paciente: 'Helena Ficticia', hora: '08:20', agenda_codigo: '45', atendimento_codigo: null, resultado_atendimento: null },
  ];
  const gruposAG09 = [
    { nivel: 1, valores: unidade9, inicio: 0, linhas: 2, totais: {} },
    { nivel: 2, valores: { ...unidade9, ...ana }, inicio: 0, linhas: 2, totais: {} },
    { nivel: 3, valores: { ...unidade9, ...ana, 'data:dia': '2026-12-01' }, inicio: 0, linhas: 2, totais: { agendados: 2, nao_compareceram: 1, sem_agenda: 1 } },
    { nivel: 3, valores: { ...unidade9, ...ana, 'data:dia': '2026-12-02' }, inicio: 2, linhas: 0, totais: { agendados: 0, nao_compareceram: 0, sem_agenda: 0 } },
    { nivel: 2, valores: { ...unidade9, ...semProfissional }, inicio: 2, linhas: 0, totais: {} },
    { nivel: 3, valores: { ...unidade9, ...semProfissional, 'data:dia': '2026-12-01' }, inicio: 2, linhas: 0, totais: { agendados: 0, nao_compareceram: 0, sem_agenda: 1 } },
  ];

  it('AG09: duas linhas por agendado, o grupo vazio com os totais 0, "Sem profissional" e os rodapés na ordem do legado', () => {
    const r = resultadoDe(AG09, { linhas: linhasAG09, grupos: gruposAG09 });
    const t = montarTabela(r);
    expect(t.cabecalhos).toEqual([{ titulo: 'Registro', alinhamento: 'esquerda' }]);
    expect(emTexto(t.linhas)).toEqual([
      '[Unidade Realizadora: 1 Ambulatório Escola]',
      '  [Profissional: 101 Dra. Ana Exemplo] ▸ quebra',
      '    [Data Agendamento: 01/12/2026] ▸ quebra',
      'Paciente: 5001 Gabriel Teste / Hora Agendamento: 08:00   Código da Agenda: 45   Código do Atendimento: 9001   Situação: Atendido',
      'Paciente: Helena Ficticia / Hora Agendamento: 08:20   Código da Agenda: 45   Código do Atendimento:    Situação: ',
      '    = Total de Agendados: 2 | Total Não Compareceram: 1 | Total Sem Agenda: 1',
      '    [Data Agendamento: 02/12/2026] ▸ quebra',
      '    = Total de Agendados: 0 | Total Não Compareceram: 0 | Total Sem Agenda: 0',
      '  [Profissional: Sem profissional] ▸ quebra',
      '    [Data Agendamento: 01/12/2026] ▸ quebra',
      '    = Total de Agendados: 0 | Total Não Compareceram: 0 | Total Sem Agenda: 1',
    ]);
    // Na tela, cada pedaço da segunda linha com o rótulo e o valor (vazio quando não há atendimento).
    expect(segmentosDoTexto('Hora Agendamento: 08:20   Código da Agenda: 45   Código do Atendimento:    Situação: ')).toEqual([
      { rotulo: 'Hora Agendamento:', valor: '08:20' },
      { rotulo: 'Código da Agenda:', valor: '45' },
      { rotulo: 'Código do Atendimento:', valor: '' },
      { rotulo: 'Situação:', valor: '' },
    ]);
    expect(segmentosDoTexto('Paciente: 5001 Gabriel Teste')).toEqual([{ rotulo: 'Paciente:', valor: '5001 Gabriel Teste' }]);
    expect(segmentosDoTexto('Data: 01/12/2026  ·  Unidade Realizadora: 1 Ambulatório Escola')).toEqual([
      { rotulo: 'Data:', valor: '01/12/2026' },
      { rotulo: 'Unidade Realizadora:', valor: '1 Ambulatório Escola' },
    ]);
    expect(segmentosDoTexto('Unidade Realizadora  1 - Ambulatório Escola')).toEqual([
      { rotulo: '', valor: 'Unidade Realizadora' },
      { rotulo: '', valor: '1 - Ambulatório Escola' },
    ]);
  });

  it('AG09 na tela: sem o cabeçalho "Registro" visível, o aviso de que os grupos vêm só com os totais e a separação por página', () => {
    const html = renderToStaticMarkup(createElement(ResultadoRelatorioView, { resultado: resultadoDe(AG09, { linhas: linhasAG09, grupos: gruposAG09 }), onPagina: () => undefined }));
    expect(html).toContain('<thead class="sr-only">');
    expect(html).toContain('Hora Agendamento:');
    expect(html).toContain('Sem profissional');
    expect(html).toContain('border-t-2');
    expect(html).not.toContain('Nada para listar');
    // Só atendimentos sem agenda e dias de agenda vazios: nada no detalhe, os grupos com os totais (não "zerados").
    const soTotais = resultadoDe(AG09, { linhas: [], grupos: gruposAG09.filter((g) => g.linhas === 0 || g.nivel < 3).map((g) => ({ ...g, inicio: 0, linhas: 0 })) });
    const vazio = renderToStaticMarkup(createElement(ResultadoRelatorioView, { resultado: soTotais, onPagina: () => undefined }));
    expect(vazio).toContain('Nada para listar no período e nos filtros escolhidos: os grupos aparecem só com os totais.');
    expect(vazio).not.toContain('totais zerados');
    expect(vazio).toContain('Total Sem Agenda');
    expect(vazio).not.toContain('Nenhum registro encontrado');
  });

  it('a tabela larga rola dentro da própria moldura (com foco pelo teclado), na largura dos pesos do PDF; os botões de baixar o resultado no cabeçalho', () => {
    const r = resultadoDe(AG02, { linhas: [{ ...ambulatorio, hora_inicial: '08:00', paciente: 'Beatriz Teste' }], grupos: [{ nivel: 1, valores: ambulatorio, inicio: 0, linhas: 1, totais: { agendamentos: 1 } }] });
    const html = renderToStaticMarkup(createElement(ResultadoRelatorioView, { resultado: r, onPagina: () => undefined, acoes: createElement('div', { role: 'group', 'aria-label': 'Baixar este resultado' }) }));
    expect(html).toMatch(/<div role="region" aria-label="Tabela do relatório" tabindex="0" class="@container [^"]*overflow-x-auto[^"]*"/);
    expect(html).toMatch(/<table class="w-full border-collapse text-sm" style="min-width:\d+(\.\d)?rem">/);
    expect(html).toContain('<colgroup>');
    expect(html).toContain('aria-label="Baixar este resultado"');
    expect(html).toContain('<caption class="sr-only">Relatório de Agendamentos por Unidade - Analítico</caption>');
    // No celular, o cabeçalho do grupo e o rodapé ficam presos à esquerda, na largura visível da moldura (só o detalhe rola).
    expect(html).toMatch(/<td colSpan="9" class="p-0"><div class="sticky left-0 max-w-\[100cqw\] py-2 pr-3" style="padding-left:0.75rem"><span class="font-semibold text-slate-900">/);
    expect(html).toMatch(/<td colSpan="9" class="p-0"><ul class="sticky left-0 max-w-\[100cqw\] py-2 pr-3 flex flex-wrap/);
    // Os pedaços do cabeçalho ("Unidade Realizadora: …") são irmãos: o espaço entre eles some só depois do último.
    expect(html).toContain('<span class="mr-4 inline-block last:mr-0"><span class="font-normal text-slate-600">Unidade Realizadora:</span>');
  });

  it('muitas páginas: além de anterior e próxima, a escolha da página', () => {
    const r = { ...resultadoDe(AG03, { linhas: [{ 'data_agendada:dia': HOJE, paciente: 'Igor Teste' }] }), pagina: 2, paginas: 5, totalLinhas: 1000 };
    const html = renderToStaticMarkup(createElement(ResultadoRelatorioView, { resultado: r, onPagina: () => undefined }));
    expect(html).toContain('aria-label="Páginas do relatório"');
    expect(html).toMatch(/<label for="resultado-exec-AG03-pagina">Página<\/label>/);
    expect(html).toContain('<option value="5">5</option>');
  });
});

describe('nome dos arquivos', () => {
  it('o código, o título sem o "Relatório de" e o período (um dia, uma data; sem período, a data de hoje)', () => {
    expect(nomeDoArquivoFixo(AG02, { de: HOJE, ate: HOJE }, 'pdf', HOJE)).toBe('AG02_agendamentos-por-unidade-analitico_2026-12-08.pdf');
    expect(nomeDoArquivoFixo(AG09, MES, 'xlsx', HOJE)).toBe('AG09_conferencia-de-agendamentos-e-atendimentos-analitico_2026-12-01_a_2026-12-31.xlsx');
    expect(nomeDoArquivoFixo(AG08, MES, 'csv', HOJE)).toBe('AG08_reagendamento-de-pacientes_2026-12-01_a_2026-12-31.csv');
    expect(nomeDoArquivoFixo(AG04, null, 'pdf', HOJE)).toBe('AG04_cotas-para-agendamentos-analitico_2026-12-08.pdf');
    expect(nomeDoArquivoFixo({ codigo: 'X 1/á', titulo: 'Relatório' }, null, 'pdf', HOJE)).toBe('X1a_relatorio_2026-12-08.pdf');
  });

  it('o período sai do campo de período do formulário (a digitação do AG02 não muda o nome)', () => {
    const valores = { ...valoresIniciaisFormulario(AG02, HOJE), digitacao: { de: '2026-11-01', ate: null } };
    expect(periodoDoFormulario(AG02.formulario, valores)).toEqual({ de: HOJE, ate: HOJE });
    expect(periodoDoFormulario(AG02.formulario, { ...valores, periodo: { de: HOJE, ate: null } })).toBeNull();
    expect(periodoDoFormulario(AG09.formulario, valoresIniciaisFormulario(AG09, HOJE))).toEqual(MES);
  });
});
