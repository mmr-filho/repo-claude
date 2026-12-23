import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MODULOS_FASE_1, ROLE_PERMISSIONS } from '@omnisaude/shared';
import {
  aplicarFormulario,
  ERROS_RELATORIO,
  LIMITES_RELATORIO,
  MENSAGEM_PDF_GRANDE,
  MENSAGEM_PDF_PAGINAS,
  normalizarEspecificacao,
  validarFormulario,
  valoresIniciaisFormulario,
  type CampoFormulario,
  type DefinicaoRelatorioFixo,
  type ExecucaoRelatorio,
  type ListaModelosRelatorio,
  type ListaRelatoriosFixos,
  type ResumoModeloRelatorio,
} from '@omnisaude/shared/relatorios';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, MENSAGEM_SEM_CONEXAO, MENSAGEM_SERVIDOR_DEMOROU, setUnauthorizedHandler } from '../src/lib/api';
import { itensDoMenu } from '../src/lib/nav';
import {
  acaoDaExecucao,
  acoesDoModelo,
  atalhoDasDatas,
  avisoDoModelo,
  chaveDoRelativo,
  comoRepetir,
  erroDoRelatorio,
  filtrarFixos,
  idsDaBuscaNaApi,
  filtrarModelos,
  fixosPorCategoria,
  hojeDaInstituicao,
  intervaloDoAtalho,
  mensagemDaLeitura,
  nomeDoArquivo,
  podeNosRelatorios,
  situacaoDaExecucao,
  type PodeRelatorios,
} from '../src/components/relatorios/relatorios-regras';
import { erroDaDescricaoDoModelo, erroDoNomeDoModelo } from '../src/components/relatorios/salvar-modelo';

// As listas da tela leem a API pelo useConsulta: aqui, os dados inventados de cada rota.
const dados: Record<string, unknown> = {};
vi.mock('@/components/consolidacao/consulta', () => ({ useConsulta: (path: string | null) => ({ data: path ? (dados[path] ?? null) : null, erro: null, loading: false, reload: async () => undefined }) }));
vi.mock('@/lib/session', () => ({ useSession: () => ({ me: { tenant: { timeZone: 'America/Araguaina' } }, can: () => true }) }));
const { AVISO_FORA_DA_LISTA, avisoDaExecucao, ListaDeFixos, valoresIniciais } = await import('../src/components/relatorios/fixos');
const { escolhidosForaDaLista } = await import('../src/components/relatorios/controles');
const { ListaDeModelos } = await import('../src/components/relatorios/modelos');
const { telasDaBusca } = await import('../src/components/shell/busca-global');

/*
 * Tela de relatórios (motor, Fase 1): o "hoje" e os atalhos de período no fuso da instituição, o que cada papel faz com
 * os modelos, as buscas das duas abas, as mensagens claras das recusas da API, o histórico, o formulário do relatório
 * pronto e o item do menu. Dados inventados.
 */

const fonte = (caminho: string) => readFileSync(fileURLToPath(new URL(`../src/${caminho}`, import.meta.url)), 'utf8');

describe('hoje e períodos no fuso da instituição', () => {
  it('o "hoje" é o da instituição, não o do navegador nem o UTC', () => {
    const noite = new Date('2026-12-09T02:30:00Z'); // 23h30 de 08/12 em Araguaína (UTC-3)
    expect(hojeDaInstituicao('America/Araguaina', noite)).toBe('2026-12-08');
    expect(hojeDaInstituicao('UTC', noite)).toBe('2026-12-09');
    expect(hojeDaInstituicao('America/Rio_Branco', new Date('2026-12-09T04:30:00Z'))).toBe('2026-12-08');
    expect(hojeDaInstituicao('America/Sao_Paulo', new Date('2026-12-09T04:30:00Z'))).toBe('2026-12-09');
    // Fuso ausente ou inválido: o padrão (Brasília).
    expect(hojeDaInstituicao(null, noite)).toBe('2026-12-08');
    expect(hojeDaInstituicao('Fuso/Inexistente', noite)).toBe('2026-12-08');
  });

  it('hoje, esta semana (segunda a domingo), este mês, mês passado e os outros atalhos', () => {
    const hoje = '2026-12-08'; // terça-feira
    expect(intervaloDoAtalho('hoje', hoje)).toEqual({ de: '2026-12-08', ate: '2026-12-08' });
    expect(intervaloDoAtalho('esta_semana', hoje)).toEqual({ de: '2026-12-07', ate: '2026-12-13' });
    expect(intervaloDoAtalho('este_mes', hoje)).toEqual({ de: '2026-12-01', ate: '2026-12-31' });
    expect(intervaloDoAtalho('mes_passado', hoje)).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
    expect(intervaloDoAtalho('ultimos_7_dias', hoje)).toEqual({ de: '2026-12-02', ate: '2026-12-08' });
    expect(intervaloDoAtalho('ano_passado', hoje)).toEqual({ de: '2025-01-01', ate: '2025-12-31' });
    // Virada de ano e domingo.
    expect(intervaloDoAtalho('mes_passado', '2027-01-01')).toEqual({ de: '2026-12-01', ate: '2026-12-31' });
    expect(intervaloDoAtalho('esta_semana', '2026-12-13')).toEqual({ de: '2026-12-07', ate: '2026-12-13' });
    expect(intervaloDoAtalho('mes_passado', '2028-03-31')).toEqual({ de: '2028-02-01', ate: '2028-02-29' });
    expect(intervaloDoAtalho('nao-existe', hoje)).toBeNull();
  });

  it('as datas escolhidas marcam o atalho igual; o período relativo acha a chave', () => {
    expect(atalhoDasDatas('2026-12-01', '2026-12-31', '2026-12-08')).toBe('este_mes');
    expect(atalhoDasDatas('2026-12-07', '2026-12-13', '2026-12-08')).toBe('esta_semana');
    expect(atalhoDasDatas('2026-12-02', '2026-12-05', '2026-12-08')).toBeNull();
    expect(atalhoDasDatas(null, '2026-12-05', '2026-12-08')).toBeNull();
    expect(chaveDoRelativo({ unidade: 'mes', de: -1, ate: -1 })).toBe('mes_passado');
    expect(chaveDoRelativo({ unidade: 'dia', de: -89, ate: 0 })).toBeNull();
  });
});

const GESTOR = podeNosRelatorios([...ROLE_PERMISSIONS.GESTOR]);
const RECEPCAO = podeNosRelatorios([...ROLE_PERMISSIONS.RECEPCAO]);

describe('o que cada papel faz com os modelos', () => {
  it('as permissões vêm da sessão e, quando já chegou, do catálogo (com os formatos)', () => {
    expect(RECEPCAO).toEqual({ ler: true, personalizar: false, compartilhar: false, exportar: true, rede: false });
    expect(GESTOR).toEqual({ ler: true, personalizar: true, compartilhar: true, exportar: true, rede: true });
    expect(podeNosRelatorios([...ROLE_PERMISSIONS.RECEPCAO], { pode: { personalizar: false, compartilhar: false, exportar: true, rede: false }, formatos: [] }).exportar).toBe(false);
  });

  it('o dono altera, compartilha e exclui; a gestão tira do compartilhamento o de outra pessoa; a recepção só roda e baixa', () => {
    const meu = { meu: true, compartilhado: false, disponivel: true };
    const deOutroCompartilhado = { meu: false, compartilhado: true, disponivel: true };
    expect(acoesDoModelo(meu, GESTOR)).toEqual({ executar: true, alterar: true, duplicar: true, compartilhamento: 'compartilhar', excluir: true, exportar: true });
    expect(acoesDoModelo({ ...meu, compartilhado: true }, GESTOR).compartilhamento).toBe('descompartilhar');
    expect(acoesDoModelo(deOutroCompartilhado, GESTOR)).toEqual({ executar: true, alterar: false, duplicar: true, compartilhamento: 'descompartilhar', excluir: true, exportar: true });
    expect(acoesDoModelo(deOutroCompartilhado, RECEPCAO)).toEqual({ executar: true, alterar: false, duplicar: false, compartilhamento: null, excluir: false, exportar: true });
    expect(acoesDoModelo({ ...deOutroCompartilhado, disponivel: false }, RECEPCAO)).toMatchObject({ executar: false, exportar: false });
    const soPersonaliza: PodeRelatorios = { ler: false, personalizar: true, compartilhar: false, exportar: false, rede: false };
    expect(acoesDoModelo({ ...meu, compartilhado: true }, soPersonaliza)).toMatchObject({ executar: true, alterar: true, compartilhamento: null, excluir: true, exportar: false });
  });

  it('o modelo que não roda diz por quê: falta de acesso ou campo que saiu do catálogo (o dono edita; os outros pedem a ele)', () => {
    expect(avisoDoModelo({ disponivel: true, motivo: null, impedimento: null }, true)).toBeNull();
    const acesso = { disponivel: false, motivo: 'Seu papel não tem acesso ao campo CPF de quem marcou.', impedimento: 'acesso' } as const;
    expect(avisoDoModelo(acesso, false)).toEqual({ titulo: 'Este modelo não roda com o seu acesso', texto: 'Seu papel não tem acesso ao campo CPF de quem marcou.', acesso: true });
    expect(avisoDoModelo(acesso, true)?.texto).toBe('Seu papel não tem acesso ao campo CPF de quem marcou. Edite o modelo para tirar o que falta.');
    const saiu = { disponivel: false, motivo: 'Turno saiu de Vagas e cotas: a fonte agora tem uma linha por agenda e dia, sem turno.', impedimento: 'ajuste' } as const;
    expect(avisoDoModelo(saiu, true)).toEqual({
      titulo: 'Este modelo precisa de ajuste',
      texto: 'Turno saiu de Vagas e cotas: a fonte agora tem uma linha por agenda e dia, sem turno. Edite o modelo para trocar ou tirar o que mudou.',
      acesso: false,
    });
    expect(avisoDoModelo(saiu, false)?.texto).toMatch(/sem turno\. Peça a quem criou o modelo para ajustá-lo\.$/);
    // Sem o motivo (resposta antiga), o texto geral de cada caso.
    expect(avisoDoModelo({ disponivel: false, motivo: null, impedimento: null }, false)?.texto).toBe('O modelo usa um campo ou uma fonte que seu papel não vê.');
  });
});

const modelo = (id: string, nome: string, parcial: Partial<ResumoModeloRelatorio> = {}): ResumoModeloRelatorio => ({
  id,
  nome,
  descricao: null,
  fonte: 'agendamentos',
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

describe('buscas das abas', () => {
  const modelos = [
    modelo('m1', 'Faltas do mês', { descricao: 'Para a reunião de equipe' }),
    modelo('m2', 'Relatório de cotas', { meu: false, compartilhado: true, dono: { id: 'u2', nome: 'Joana Exemplo' } }),
    modelo('m3', 'Confirmações por WhatsApp', { compartilhado: true }),
  ];

  it('modelos pelo nome, descrição ou dono, sem acento e sem caixa, e pelo escopo', () => {
    expect(filtrarModelos(modelos, 'faltas').map((m) => m.id)).toEqual(['m1']);
    expect(filtrarModelos(modelos, 'REUNIAO').map((m) => m.id)).toEqual(['m1']);
    expect(filtrarModelos(modelos, 'joana').map((m) => m.id)).toEqual(['m2']);
    expect(filtrarModelos(modelos, 'relatorio cotas').map((m) => m.id)).toEqual(['m2']);
    expect(filtrarModelos(modelos, '', 'meus').map((m) => m.id)).toEqual(['m1', 'm3']);
    expect(filtrarModelos(modelos, '', 'compartilhados').map((m) => m.id)).toEqual(['m2', 'm3']);
  });

  it('relatórios prontos pelo título e código na tela, pelas palavras-chave na API, por categoria', () => {
    // Sem as palavras de busca do registro (os AG de verdade têm o teste em relatorios-fixos.test.ts).
    const semPalavras = () => undefined;
    const fixos = [
      { id: 'AG10', codigo: 'AG10', titulo: 'Remarcações', descricao: 'Remarcados no período', categoria: 'Agenda' },
      { id: 'AG02', codigo: 'AG02', titulo: 'Agendamentos por unidade', descricao: 'Por unidade realizadora', categoria: 'Agenda' },
      { id: 'RG01', codigo: 'RG01', titulo: 'Encaminhamentos', descricao: 'Pedidos da regulação', categoria: 'Regulação' },
    ];
    expect(filtrarFixos(fixos, 'ag02', null, semPalavras).map((f) => f.id)).toEqual(['AG02']);
    expect(filtrarFixos(fixos, 'regulacao', null, semPalavras).map((f) => f.id)).toEqual(['RG01']);
    expect(filtrarFixos(fixos, 'sisreg', null, semPalavras).map((f) => f.id)).toEqual([]);
    expect(filtrarFixos(fixos, 'sisreg', new Set(['RG01']), semPalavras).map((f) => f.id)).toEqual(['RG01']);
    // A resposta da API vale só para o termo que a pediu: a do termo anterior e a que falhou não entram na lista.
    const daApi = { termo: 'sisreg', ids: new Set(['RG01']) };
    expect(idsDaBuscaNaApi(daApi, 'sisreg')).toEqual({ ids: daApi.ids, falhou: false });
    expect(filtrarFixos(fixos, 'pediatria', idsDaBuscaNaApi(daApi, 'pediatria').ids, semPalavras).map((f) => f.id)).toEqual([]);
    expect(idsDaBuscaNaApi({ termo: 'pediatria', ids: null }, 'pediatria')).toEqual({ ids: null, falhou: true });
    expect(idsDaBuscaNaApi({ termo: 'pediatria', ids: null }, 'outra')).toEqual({ ids: null, falhou: false });
    expect(idsDaBuscaNaApi(daApi, '')).toEqual({ ids: null, falhou: false });
    expect(fixosPorCategoria(fixos).map((c) => [c.categoria, c.itens.map((f) => f.codigo)])).toEqual([
      ['Agenda', ['AG02', 'AG10']],
      ['Regulação', ['RG01']],
    ]);
  });
});

describe('mensagens das recusas da API', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('linhas demais para o formato, com os números e o caminho: os formatos que vão além (o XLSX e o CSV; acima do XLSX, só o CSV)', () => {
    const linhasDemais = (detalhes: Record<string, unknown>) => erroDoRelatorio(new ApiError(422, ERROS_RELATORIO.LINHAS_DEMAIS.mensagem, 'LINHAS_DEMAIS', detalhes)).mensagem;
    expect(linhasDemais({ linhas: 45210, teto: 30000, formato: 'pdf', motivo: 'linhas' })).toBe(
      'O relatório tem 45.210 linhas e o PDF vai até 30.000. Baixe em Excel (XLSX) ou CSV (Excel em português), ou use um período ou filtro menor.',
    );
    // Sem o motivo (a API de antes da entrega 7), a mesma mensagem.
    expect(linhasDemais({ linhas: 45210, teto: 30000, formato: 'pdf' })).toBe(linhasDemais({ linhas: 45210, teto: 30000, formato: 'pdf', motivo: 'linhas' }));
    expect(linhasDemais({ linhas: 150000, teto: 30000, formato: 'pdf', motivo: 'linhas' })).toBe(
      'O relatório tem 150.000 linhas e o PDF vai até 30.000. Baixe em CSV (Excel em português), ou use um período ou filtro menor.',
    );
    expect(linhasDemais({ linhas: 150000, teto: 100000, formato: 'xlsx', motivo: 'linhas' })).toBe(
      'O relatório tem 150.000 linhas e o Excel (XLSX) vai até 100.000. Baixe em CSV (Excel em português), ou use um período ou filtro menor.',
    );
    expect(erroDoRelatorio(new ApiError(422, ERROS_RELATORIO.LINHAS_DEMAIS.mensagem, 'LINHAS_DEMAIS')).mensagem).toBe(ERROS_RELATORIO.LINHAS_DEMAIS.mensagem);
  });

  it('o PDF recusado pelo peso (colunas e grupos) ou pelas páginas, dentro do teto das linhas: a mensagem diz o porquê', () => {
    const linhasDemais = (detalhes: Record<string, unknown>, mensagem: string) => erroDoRelatorio(new ApiError(422, mensagem, 'LINHAS_DEMAIS', detalhes)).mensagem;
    expect(linhasDemais({ linhas: 12000, teto: 4878, formato: 'pdf', motivo: 'peso' }, MENSAGEM_PDF_GRANDE)).toBe(
      'O relatório tem 12.000 linhas e, com estas colunas e grupos, o PDF vai até 4.878. Baixe em Excel (XLSX) ou CSV (Excel em português), ou use um período ou filtro menor.',
    );
    expect(linhasDemais({ linhas: 0, teto: 0, formato: 'pdf', motivo: 'paginas' }, MENSAGEM_PDF_PAGINAS)).toBe(MENSAGEM_PDF_PAGINAS);
    expect(MENSAGEM_PDF_PAGINAS).toBe('O PDF teria páginas demais (um grupo por página). Baixe em Excel (XLSX) ou CSV, ou use um período menor.');
  });

  it('o download repassa os detalhes do erro (a mensagem com as linhas e o teto chega à tela)', async () => {
    const corpo = { message: ERROS_RELATORIO.LINHAS_DEMAIS.mensagem, code: 'LINHAS_DEMAIS', details: { linhas: 250000, teto: 200000, formato: 'csv' } };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(corpo), { status: 422, headers: { 'content-type': 'application/json' } })),
    );
    const falha = await api.download('/relatorios/exportar', { method: 'POST', body: { formato: 'csv' } }).catch((err: unknown) => err);
    expect(falha).toBeInstanceOf(ApiError);
    expect(erroDoRelatorio(falha).mensagem).toBe('O relatório tem 250.000 linhas e o CSV (Excel em português) vai até 200.000. Use um período ou filtro menor.');
  });

  it('o download trata o erro como as outras chamadas: sem rede, a página da borda (524) e a sessão vencida (401)', async () => {
    const baixar = () => api.download('/relatorios/exportar', { method: 'POST', body: { formato: 'pdf' } }).catch((err: unknown) => err as ApiError);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    expect((await baixar()).message).toBe(MENSAGEM_SEM_CONEXAO);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!DOCTYPE html><html><body><h1>524: A timeout occurred</h1></body></html>', { status: 524, headers: { 'content-type': 'text/html' } })),
    );
    expect((await baixar()).message).toBe(MENSAGEM_SERVIDOR_DEMOROU);
    // Sessão com token (o armazenamento do navegador, simulado) que a API recusa.
    const armazenamento = { getItem: () => 'token-inventado', setItem: () => undefined, removeItem: () => undefined };
    vi.stubGlobal('window', { sessionStorage: armazenamento, localStorage: armazenamento });
    const sessao = vi.fn();
    setUnauthorizedHandler(sessao);
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify({ message: 'Sessão expirada' }), { status: 401, headers: { 'content-type': 'application/json' } })),
      );
      const e = await baixar();
      expect({ status: e.status, mensagem: e.message, avisouASessao: sessao.mock.calls.length }).toEqual({ status: 401, mensagem: 'Sessão expirada', avisouASessao: 1 });
    } finally {
      setUnauthorizedHandler(() => undefined);
    }
  });

  it('erros da especificação e do formulário vêm para os campos', () => {
    const erros = [
      { codigo: 'VALOR_INVALIDO', caminho: 'filtros.0.valores.0', mensagem: 'Idade: informe um número.' },
      { codigo: 'SEM_COLUNAS', caminho: 'colunas', mensagem: 'Escolha ao menos uma coluna.' },
    ];
    const e = erroDoRelatorio(new ApiError(400, ERROS_RELATORIO.ESPECIFICACAO_INVALIDA.mensagem, 'ESPECIFICACAO_INVALIDA', erros));
    expect(e.erros).toEqual(erros);
    expect(e.mensagem).toBe('Idade: informe um número. (e mais 1 item a corrigir)');
    const f = erroDoRelatorio(new ApiError(400, 'Confira', 'FORMULARIO_INVALIDO', [{ campo: 'periodo', mensagem: 'Informe a data inicial e a final.' }, { lixo: true }]));
    expect(f.campos).toEqual({ periodo: 'Informe a data inicial e a final.' });
    expect(f.mensagem).toBe(ERROS_RELATORIO.FORMULARIO_INVALIDO.mensagem);
  });

  it('sem permissão, módulo desligado, consulta demorada e a leitura que falhou', () => {
    expect(erroDoRelatorio(new ApiError(403, 'O papel RECEPCAO não tem permissão para esta ação', 'PROIBIDO')).mensagem).toBe('Seu papel não tem permissão para esta ação nos relatórios.');
    expect(erroDoRelatorio(new ApiError(403, 'Exportar pede também a leitura do relatório.', 'PROIBIDO')).mensagem).toBe('Exportar pede também a leitura do relatório.');
    expect(erroDoRelatorio(new ApiError(403, 'O módulo relatorios está desligado para esta instituição', 'MODULO_DESLIGADO')).mensagem).toBe(
      'O módulo Relatórios está desligado nesta instituição. Fale com a administração do sistema.',
    );
    expect(erroDoRelatorio(new ApiError(422, ERROS_RELATORIO.CONSULTA_DEMORADA.mensagem, 'CONSULTA_DEMORADA')).mensagem).toBe('A consulta demorou demais. Use um período ou filtro menor.');
    expect(erroDoRelatorio(new Error('falhou')).mensagem).toBe('falhou');
    expect(mensagemDaLeitura({ mensagem: 'O papel MEDICO não tem permissão para esta ação', status: 403, codigo: 'PROIBIDO' })).toBe('Seu papel não tem permissão para esta ação nos relatórios.');
    expect(mensagemDaLeitura({ mensagem: 'Sem conexão com o servidor.', status: null, codigo: null })).toBe('Sem conexão com o servidor.');
  });
});

describe('salvar como modelo', () => {
  it('o nome é obrigatório e tem limite, a descrição também; o nome repetido e a versão velha chegam com o código', () => {
    expect(erroDoNomeDoModelo('   ')).toBe('Informe o nome do modelo.');
    expect(erroDoNomeDoModelo('Agendamentos do mês por unidade')).toBeNull();
    expect(erroDoNomeDoModelo('x'.repeat(LIMITES_RELATORIO.nomeModelo))).toBeNull();
    expect(erroDoNomeDoModelo('x'.repeat(LIMITES_RELATORIO.nomeModelo + 1))).toBe(`O nome vai até ${LIMITES_RELATORIO.nomeModelo} caracteres.`);
    expect(erroDaDescricaoDoModelo('')).toBeNull();
    expect(erroDaDescricaoDoModelo('y'.repeat(LIMITES_RELATORIO.descricaoModelo + 1))).toBe(`A descrição vai até ${LIMITES_RELATORIO.descricaoModelo} caracteres.`);
    const repetido = erroDoRelatorio(new ApiError(409, ERROS_RELATORIO.MODELO_NOME_DUPLICADO.mensagem, 'MODELO_NOME_DUPLICADO'));
    expect([repetido.codigo, repetido.mensagem]).toEqual(['MODELO_NOME_DUPLICADO', 'Você já tem um modelo com este nome.']);
    expect(erroDoRelatorio(new ApiError(409, ERROS_RELATORIO.MODELO_ALTERADO.mensagem, 'MODELO_ALTERADO')).codigo).toBe('MODELO_ALTERADO');
  });
});

describe('histórico', () => {
  const ESPECIFICACAO = normalizarEspecificacao({ v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente' }], periodo: { tipo: 'absoluto', de: '2026-11-01', ate: '2026-11-30' } });
  const execucao = (parcial: Partial<ExecucaoRelatorio>): Pick<ExecucaoRelatorio, 'origem' | 'relatorioId' | 'modeloId' | 'especificacao'> => ({
    origem: 'AVULSO',
    relatorioId: null,
    modeloId: null,
    especificacao: ESPECIFICACAO,
    ...parcial,
  });

  it('repetir abre o relatório pronto com a especificação usada (de onde voltam todos os filtros), o modelo ou o construtor (só para quem personaliza)', () => {
    expect(comoRepetir(execucao({ origem: 'FIXO', relatorioId: 'AG02' }), RECEPCAO)).toEqual({ tipo: 'fixo', id: 'AG02', especificacao: ESPECIFICACAO });
    expect(comoRepetir(execucao({ origem: 'MODELO', modeloId: 'm1' }), RECEPCAO)).toEqual({ tipo: 'modelo', id: 'm1' });
    expect(comoRepetir(execucao({ origem: 'AVULSO' }), GESTOR)).toEqual({ tipo: 'construtor' });
    expect(comoRepetir(execucao({ origem: 'IA' }), GESTOR)).toEqual({ tipo: 'construtor' });
    expect(comoRepetir(execucao({ origem: 'AVULSO' }), RECEPCAO).tipo).toBe('nenhuma');
  });

  it('o que foi feito e como terminou, em português', () => {
    expect(acaoDaExecucao({ acao: 'EXPORTAR', formato: 'pdf' })).toBe('Baixado em PDF');
    expect(acaoDaExecucao({ acao: 'EXECUTAR', formato: null })).toBe('Gerado na tela');
    expect(situacaoDaExecucao({ ok: true, erro: null, linhas: 12345, truncado: true })).toBe('12.345 linhas (a tela mostrou só parte)');
    expect(situacaoDaExecucao({ ok: true, erro: null, linhas: 0, truncado: false })).toBe('Nenhuma linha');
    expect(situacaoDaExecucao({ ok: false, erro: 'LINHAS_DEMAIS', linhas: null, truncado: false })).toBe(`Não gerado. ${ERROS_RELATORIO.LINHAS_DEMAIS.mensagem}`);
    // O PDF recusado com as linhas dentro do teto dele foi recusado pelo peso: o histórico não fala em linhas.
    expect(situacaoDaExecucao({ ok: false, erro: 'LINHAS_DEMAIS', linhas: 12000, truncado: false, formato: 'pdf' })).toBe(`Não gerado. ${MENSAGEM_PDF_GRANDE}`);
    expect(situacaoDaExecucao({ ok: false, erro: 'LINHAS_DEMAIS', linhas: 0, truncado: false, formato: 'pdf' })).toBe(`Não gerado. ${MENSAGEM_PDF_GRANDE}`);
    expect(situacaoDaExecucao({ ok: false, erro: 'LINHAS_DEMAIS', linhas: 45210, truncado: false, formato: 'pdf' })).toBe(`Não gerado. ${ERROS_RELATORIO.LINHAS_DEMAIS.mensagem}`);
    expect(situacaoDaExecucao({ ok: false, erro: 'LINHAS_DEMAIS', linhas: 150000, truncado: false, formato: 'xlsx' })).toBe(`Não gerado. ${ERROS_RELATORIO.LINHAS_DEMAIS.mensagem}`);
    expect(situacaoDaExecucao({ ok: false, erro: 'X_DESCONHECIDO', linhas: null, truncado: false })).toBe('Não gerado. Erro X_DESCONHECIDO.');
    expect(nomeDoArquivo('agendamentos_2026-12-08.pdf', 'Faltas', 'pdf', '2026-12-08')).toBe('agendamentos_2026-12-08.pdf');
    expect(nomeDoArquivo(null, 'Faltas por unidade', 'xlsx', '2026-12-08')).toBe('faltas-por-unidade_2026-12-08.xlsx');
  });
});

describe('formulário do relatório pronto', () => {
  // Definição inventada, só para o teste (os AG02 a AG09 do registro têm o teste em relatorios-fixos.test.ts).
  const formulario: CampoFormulario[] = [
    { chave: 'periodo', rotulo: 'Data do agendamento', tipo: 'periodo', campo: 'data_agendada', obrigatorio: true, padrao: 'mes_passado' },
    { chave: 'digitacao', rotulo: 'Data de digitação', tipo: 'datas', campo: 'marcado_em', obrigatorio: false },
    { chave: 'situacao', rotulo: 'Situação', tipo: 'lista', campo: 'situacao', obrigatorio: false, multiplo: true },
    { chave: 'unidade', rotulo: 'Unidade', tipo: 'lista', campo: 'unidade_realizadora', obrigatorio: false },
    { chave: 'paciente', rotulo: 'Paciente', tipo: 'texto', campo: 'paciente', obrigatorio: false },
    { chave: 'faltou', rotulo: 'Só quem faltou', tipo: 'sim_nao', campo: 'nao_compareceu', obrigatorio: false },
  ];
  const def: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'formulario'> = { especificacao: { v: 1, fonte: 'agendamentos', colunas: [{ campo: 'data_agendada' }] }, formulario };

  it('começa com os valores da definição e, ao repetir do histórico, com todos os filtros da execução', () => {
    const iniciais = valoresIniciaisFormulario(def, '2026-12-08');
    expect(iniciais).toEqual({ periodo: { de: '2026-11-01', ate: '2026-11-30' }, digitacao: { de: null, ate: null }, situacao: [], unidade: [], paciente: null, faltou: null });
    const detalhe = { ...def, formulario, valoresIniciais: iniciais };
    expect(valoresIniciais(detalhe)).toEqual(iniciais);
    // A execução como a API grava (a especificação normalizada): cada filtro volta ao seu campo; o vazio, vazio.
    const usados = { periodo: { de: '2026-10-01', ate: '2026-10-15' }, digitacao: { de: null, ate: '2026-09-30' }, situacao: ['FALTOU'], unidade: [], paciente: 'Fulana', faltou: true };
    const gravada = normalizarEspecificacao(aplicarFormulario(def, { ...usados, paciente: '  Fulana ' }));
    expect(valoresIniciais(detalhe, gravada)).toEqual(usados);
    expect(validarFormulario(def, iniciais)).toEqual({});
  });

  it('o aviso do formulário repetido que não voltou inteiro: a definição mudou (até "Voltar aos padrões"), ou algum escolhido está fora da lista de quem repete', () => {
    expect(avisoDaExecucao(false, true)).toBeNull();
    expect(avisoDaExecucao(true, true)).toBe('Este relatório mudou desde essa execução: confira os filtros antes de gerar.');
    // "Voltar aos padrões" põe os padrões da definição: nada mais veio da execução, e o aviso sai.
    expect(avisoDaExecucao(true, false)).toBeNull();
    expect(AVISO_FORA_DA_LISTA).toBe('Algum item escolhido nessa execução está fora da sua lista (de outra unidade, por exemplo): confira os filtros antes de gerar.');
    // Fora da lista: o escolhido sem nome que a lista de quem abre não tem; enquanto ela carrega, ou sem ela (a leitura
    // falhou), não se sabe, e nenhum está fora.
    expect(escolhidosForaDaLista(['u1', 'u2'], [{ valor: 'u2' }, { valor: 'u3' }], false)).toEqual(['u1']);
    expect(escolhidosForaDaLista(['u2'], [{ valor: 'u2' }], false)).toEqual([]);
    expect(escolhidosForaDaLista(['u1'], [{ valor: 'u2' }], true)).toEqual([]);
    expect(escolhidosForaDaLista(['u1'], undefined, false)).toEqual([]);
    expect(escolhidosForaDaLista(['u1'], null, false)).toEqual([]);
    // Os dois formulários com listas da API (o do relatório pronto e o filtro do construtor) leem os nomes dos escolhidos
    // pelo mesmo gancho; o que não está na lista de quem abre aparece como fora dela (não "Item escolhido").
    for (const caminho of ['components/relatorios/fixos.tsx', 'components/relatorios/filtro.tsx']) {
      expect(fonte(caminho)).toContain('useNomesDosEscolhidos(');
      expect(fonte(caminho)).not.toContain("'Item escolhido'");
    }
    expect(fonte('components/relatorios/controles.tsx')).toContain("'Item fora da sua lista'");
  });

  it('valida em tempo real cada campo, com a mensagem no próprio campo', () => {
    const iniciais = valoresIniciaisFormulario(def, '2026-12-08');
    expect(validarFormulario(def, { ...iniciais, periodo: { de: '2026-12-01', ate: null } })).toEqual({ periodo: 'Informe a data inicial e a final.' });
    expect(validarFormulario(def, { ...iniciais, periodo: { de: '2026-12-10', ate: '2026-12-01' } })).toEqual({ periodo: 'A data final é anterior à inicial.' });
    expect(validarFormulario(def, { ...iniciais, periodo: { de: '2023-01-01', ate: '2026-12-31' } })).toEqual({ periodo: 'O período vai até 2 anos.' });
    expect(validarFormulario(def, { ...iniciais, digitacao: { de: '2026-12-01', ate: null } })).toEqual({});
    expect(validarFormulario(def, { ...iniciais, unidade: ['u1', 'u2'] })).toEqual({ unidade: 'Escolha só um.' });
    expect(Object.keys(validarFormulario(def, { ...iniciais, situacao: ['NAO_EXISTE'] }))).toEqual(['situacao']);
    expect(validarFormulario(def, { ...iniciais, faltou: true })).toEqual({});
  });
});

describe('listas na tela', () => {
  it('sem relatório pronto para o papel, explica de que acesso eles dependem (e não que o legado chega depois)', () => {
    dados['/relatorios/fixos'] = { itens: [] } satisfies ListaRelatoriosFixos;
    const html = renderToStaticMarkup(createElement(ListaDeFixos, { podePersonalizar: false, onAbrir: () => undefined }));
    expect(html).toContain('Nenhum relatório pronto para o seu papel');
    expect(html).toContain('os da agenda (agendamentos, cotas, reagendamentos e conferência) pedem acesso à agenda');
    expect(html).toContain('Veja também os modelos compartilhados em &quot;Relatórios Personalizados&quot;.');
    expect(html).not.toContain('ainda não chegaram');
    expect(html).toContain('for="fixos-busca"');
    const gestor = renderToStaticMarkup(createElement(ListaDeFixos, { podePersonalizar: true, onAbrir: () => undefined }));
    expect(gestor).toContain('Você também pode montar o seu em &quot;Relatórios Personalizados&quot;.');
  });

  it('o relatório pronto indisponível aparece travado, com o motivo', () => {
    dados['/relatorios/fixos'] = {
      itens: [
        { id: 'AG02', codigo: 'AG02', titulo: 'Agendamentos por unidade', descricao: 'Por unidade realizadora e data', categoria: 'Agenda', fonte: 'agendamentos', orientacao: 'paisagem', disponivel: true, motivos: [] },
        {
          id: 'AG09',
          codigo: 'AG09',
          titulo: 'Conferência de produção',
          descricao: 'Agendados, faltas e atendimentos sem agenda',
          categoria: 'Agenda',
          fonte: 'conferencia',
          orientacao: 'retrato',
          disponivel: false,
          motivos: ['Código do atendimento: previsto na entrega 3.'],
        },
      ],
    } satisfies ListaRelatoriosFixos;
    const html = renderToStaticMarkup(createElement(ListaDeFixos, { podePersonalizar: true, onAbrir: () => undefined }));
    expect(html).toContain('2 relatórios');
    expect(html).toContain('Ainda não disponível');
    expect(html).toContain('Código do atendimento: previsto na entrega 3.');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Abrir AG09 Conferência de produção"/);
  });

  it('a recepção vê os modelos compartilhados e só abre; a gestão tem as ações e o "Novo relatório"', () => {
    dados['/relatorios/modelos'] = {
      itens: [
        modelo('m1', 'Faltas do mês'),
        modelo('m2', 'Relatório de cotas', {
          meu: false,
          compartilhado: true,
          dono: { id: 'u2', nome: 'Joana Exemplo' },
          disponivel: false,
          motivo: 'Usa o CPF de quem marcou, que seu papel não vê.',
          impedimento: 'acesso',
        }),
      ],
    } satisfies ListaModelosRelatorio;
    const catalogo = { fontes: [] };
    const recepcao = renderToStaticMarkup(createElement(ListaDeModelos, { catalogo, pode: RECEPCAO, onNovo: () => undefined, onAbrir: () => undefined, onEditar: () => undefined }));
    expect(recepcao).not.toContain('Novo relatório');
    expect(recepcao).not.toContain('Excluir');
    expect(recepcao).not.toContain('Editar');
    expect(recepcao).toContain('aria-label="Abrir Faltas do mês"');
    expect(recepcao).not.toContain('aria-label="Abrir Relatório de cotas"');
    expect(recepcao).toContain('Usa o CPF de quem marcou, que seu papel não vê.');
    expect(recepcao).toContain('De Joana Exemplo');
    const gestor = renderToStaticMarkup(createElement(ListaDeModelos, { catalogo, pode: GESTOR, onNovo: () => undefined, onAbrir: () => undefined, onEditar: () => undefined }));
    expect(gestor).toContain('Novo relatório');
    expect(gestor).toContain('aria-label="Editar Faltas do mês"');
    expect(gestor).toContain('aria-label="Compartilhar Faltas do mês"');
    expect(gestor).toContain('aria-label="Deixar de compartilhar Relatório de cotas"');
    expect(gestor).toContain('aria-label="Excluir Relatório de cotas"');
    expect(gestor).toContain('aria-pressed="true"');
  });

  it('o modelo salvo com campo que saiu do catálogo aparece na lista com o motivo e o que fazer (o dono edita)', () => {
    const motivo = 'Remarcado por saiu de Agendamentos: a remarcação tem fonte própria, Remarcações (com quem remarcou, o motivo e o canal).';
    dados['/relatorios/modelos'] = {
      itens: [
        modelo('m1', 'Remarcações do mês', { disponivel: false, motivo, impedimento: 'ajuste' }),
        modelo('m2', 'Cotas por turno', {
          meu: false,
          compartilhado: true,
          dono: { id: 'u2', nome: 'Joana Exemplo' },
          disponivel: false,
          motivo: 'Turno saiu de Vagas e cotas: a fonte agora tem uma linha por agenda e dia, sem turno.',
          impedimento: 'ajuste',
        }),
      ],
    } satisfies ListaModelosRelatorio;
    const catalogo = { fontes: [] };
    const gestor = renderToStaticMarkup(createElement(ListaDeModelos, { catalogo, pode: GESTOR, onNovo: () => undefined, onAbrir: () => undefined, onEditar: () => undefined }));
    expect(gestor).toContain(`<span class="sr-only">Este modelo precisa de ajuste: </span>${motivo} Edite o modelo para trocar ou tirar o que mudou.`);
    expect(gestor).toContain('sem turno. Peça a quem criou o modelo para ajustá-lo.');
    // Não roda (sem "Abrir"), mas o dono edita.
    expect(gestor).not.toContain('aria-label="Abrir Remarcações do mês"');
    expect(gestor).toContain('aria-label="Editar Remarcações do mês"');
  });
});

describe('menu, busca global e a página', () => {
  it('a busca global acha Relatórios por palavras do dia a dia, para quem vê o item', () => {
    const gestor = itensDoMenu({ permissions: [...ROLE_PERMISSIONS.GESTOR], modulos: [...MODULOS_FASE_1] });
    const recepcao = itensDoMenu({ permissions: [...ROLE_PERMISSIONS.RECEPCAO], modulos: [...MODULOS_FASE_1] });
    const medico = itensDoMenu({ permissions: [...ROLE_PERMISSIONS.MEDICO], modulos: [...MODULOS_FASE_1] });
    expect(telasDaBusca(gestor, 'planilha').map((i) => i.href)).toEqual(['/relatorios']);
    expect(telasDaBusca(gestor, 'relatorio').map((i) => i.href)).toContain('/relatorios');
    expect(telasDaBusca(recepcao, 'exportar pdf').map((i) => i.href)).toEqual(['/relatorios']);
    expect(telasDaBusca(medico, 'relatorios')).toEqual([]);
  });

  it('o link de Relatórios (menu e Início) não busca a tela antes do clique: o validador dela só baixa para quem a abre', () => {
    const gestor = itensDoMenu({ permissions: [...ROLE_PERMISSIONS.GESTOR], modulos: [...MODULOS_FASE_1] });
    expect(gestor.filter((i) => i.prefetch === false).map((i) => i.href)).toEqual(['/relatorios']);
    for (const arquivo of ['components/shell/app-shell.tsx', 'app/(app)/inicio/page.tsx']) expect(fonte(arquivo)).toContain('prefetch={item.prefetch}');
  });

  it('duas abas com busca, o histórico fora das abas e o portão de permissão e de módulo', () => {
    const pagina = fonte('app/(app)/relatorios/page.tsx');
    expect(pagina).toContain("label: 'Relatórios Personalizados'");
    expect(pagina).toContain("label: 'Relatórios'");
    expect(pagina).toContain('Histórico');
    expect(pagina).toContain("session.can('relatorios.ler', 'relatorios.personalizar')");
    expect(pagina).toContain("moduloLigado(me, 'relatorios')");
    expect(pagina).toContain('Seu papel não tem acesso aos relatórios.');
    // O hoje da tela é o da instituição que o catálogo traz (o relógio do aparelho até ele chegar e na virada do dia).
    expect(pagina).toContain('useHojeDaTela(catalogo.data?.hoje, catalogo.data?.fusoHorario');
    // Repetir um modelo do histórico com o construtor aberto pergunta antes, como abrir outro relatório nele.
    expect(pagina).toContain("r.tipo === 'modelo' && !podeSairDoConstrutor(");
  });

  it('o foco não cai no começo da página ao trocar de vista, ao tirar um valor e ao excluir um modelo', () => {
    // (No navegador: conferido com a página empacotada no Chromium; aqui, que o código que move o foco continua lá.)
    expect(fonte('components/relatorios/construtor.tsx')).toContain('tituloDaVista.current?.focus()');
    const modelos = fonte('components/relatorios/modelos.tsx');
    expect(modelos).toContain('if (focar) titulo.current?.focus()');
    expect(modelos).toContain('if (aberto) titulo.current?.focus()');
    expect(modelos).toContain('const alvo = excluido.current ? titulo.current : null;');
    expect(fonte('components/relatorios/controles.tsx')).toContain('document.getElementById(id)?.focus()');
    // O diálogo da agenda (entrega 2) escolhe o destino do foco por ordem: o pedido pela tela, quem abriu e a reserva.
    expect(fonte('components/ui/dialog.tsx')).toContain('focoDeVolta([focoAoFechar?.(), abriu.current, returnFocusFallback?.()], document.body)');
    expect(fonte('app/(app)/relatorios/page.tsx')).toContain('focar={voltouALista}');
  });
});
