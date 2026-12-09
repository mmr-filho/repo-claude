import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catalogoPermitido,
  colunasDoResultado,
  layoutPadrao,
  LIMITES_RELATORIO,
  ROLE_PERMISSIONS,
  TETO_LINHAS_RELATORIO,
  totalizadoresDoResultado,
  validarEspecificacao,
  type EspecificacaoNormalizada,
  type ExecucaoRelatorio,
  type ModeloRelatorio,
  type ResultadoRelatorio,
  type ResumoModeloRelatorio,
  type ResumoRelatorioFixo,
} from '@omnisaude/shared';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CompiladorRelatorio } from '../../api/src/modules/relatorios/compilador';
import { api, MENSAGEM_SERVIDOR_DEMOROU, setUnauthorizedHandler } from '../src/lib/api';
import { especificacaoDoEstado, estadoInicial } from '../src/components/relatorios/construtor-estado';
import { erroDoRelatorio } from '../src/components/relatorios/relatorios-regras';
import { montarTabela } from '../src/components/relatorios/resultado-tabela';

vi.mock('@/lib/session', () => ({ useSession: () => ({ me: { tenant: { timeZone: 'America/Araguaina' } }, can: () => true }) }));
const { ResultadoRelatorioView } = await import('../src/components/relatorios/resultado');

/*
 * Verificação adversarial da tela de relatórios (f2rv2). Cada teste prova um achado e falha enquanto ele existir.
 * A parte "no navegador" empacota a página real /relatorios com o esbuild (só a sessão é simulada: a gestora) e roda no
 * Chromium do Playwright, com a API simulada por rotas (dados inventados); não precisa da API nem do Next no ar.
 */

const daqui = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(daqui, '../src');
const RAIZ = path.join(daqui, '../../..');
const HOJE = '2026-12-09';
const PERMISSOES = [...ROLE_PERMISSIONS.GESTOR];
const FONTES = catalogoPermitido(PERMISSOES);
const fonteAg = FONTES.find((f) => f.chave === 'agendamentos')!;

function normalizada(spec: Record<string, unknown>): EspecificacaoNormalizada {
  const r = validarEspecificacao({ v: 1, fonte: 'agendamentos', ...spec }, FONTES, { hoje: HOJE });
  if (!r.ok) throw new Error(JSON.stringify(r.erros));
  return r.especificacao;
}

// ─── Navegador: a página real com a API simulada ─────────────────────────────

type Playwright = typeof import('playwright');
function carregarPlaywright(): Playwright | null {
  const exigir = createRequire(import.meta.url);
  for (const p of ['playwright', '/opt/node-tools/node_modules/playwright']) {
    try {
      return exigir(p) as Playwright;
    } catch {
      // Tenta o próximo caminho.
    }
  }
  return null;
}
const pw = carregarPlaywright();

const SESSAO = {
  user: { id: 'u-gestora', name: 'Gestora Inventada', cpf: '00000000000', cns: null, mfaEnabled: false, mustChangePassword: false },
  tenant: { id: 't-teste', slug: 'teste', name: 'Instituição Inventada', timeZone: 'America/Araguaina' },
  context: { unitId: 'un-teste', unitName: 'UBS Inventada', unitType: 'UBS', role: 'GESTOR', roleLabel: 'Gestão', cbo: '131205', mfa: false },
  permissions: PERMISSOES,
  features: { aiEnabled: false, whatsappEnabled: false, rndsEnabled: false, icpBrasilEnabled: false },
  assignments: [],
};

/** A página /relatorios inteira (com o ToastProvider), empacotada para o navegador; só `@/lib/session` é trocado. */
async function empacotar(): Promise<string> {
  const r = await build({
    stdin: {
      contents: `import { createElement } from 'react'; import { createRoot } from 'react-dom/client'; import Pagina from '@/app/(app)/relatorios/page'; import { ToastProvider } from '@/components/ui/toast';
        createRoot(document.getElementById('raiz')).render(createElement(ToastProvider, null, createElement(Pagina)));`,
      resolveDir: SRC,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    target: 'es2022',
    logLevel: 'error',
    define: { 'process.env.NEXT_PUBLIC_API_URL': '"http://harness.test/api"', 'process.env.NEXT_PUBLIC_BASE_PATH': '""', 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'atalhos-da-web',
        setup(b) {
          b.onResolve({ filter: /^@\/lib\/session$/ }, () => ({ path: 'sessao', namespace: 'falso' }));
          b.onLoad({ filter: /.*/, namespace: 'falso' }, () => ({
            contents: `const me = ${JSON.stringify(SESSAO)}; const valor = { me, loading: false, can: (...ps) => ps.some((p) => me.permissions.includes(p)), logout() {}, refresh: async () => {} };
              export function useSession() { return valor; } export function SessionProvider({ children }) { return children; }`,
            loader: 'js',
            resolveDir: SRC,
          }));
          b.onResolve({ filter: /^@\// }, (a) => b.resolve(`./${a.path.slice(2)}`, { resolveDir: SRC, kind: a.kind }));
          b.onResolve({ filter: /^@omnisaude\/shared$/ }, () => ({ path: path.join(RAIZ, 'packages/shared/src/index.ts') }));
        },
      },
    ],
  });
  return r.outputFiles[0]!.text;
}

const CATALOGO = {
  versao: 1,
  hoje: HOJE,
  fusoHorario: 'America/Araguaina',
  instituicao: 'Instituição Inventada',
  unidade: { id: 'un-teste', nome: 'UBS Inventada' },
  fontes: FONTES,
  formatos: ['pdf', 'xlsx', 'csv'],
  pode: { personalizar: true, compartilhar: true, exportar: true, rede: true },
  tetos: TETO_LINHAS_RELATORIO,
  tamanhoPagina: 200,
  limites: LIMITES_RELATORIO,
};

const fixo = (id: string, titulo: string): ResumoRelatorioFixo => ({
  id,
  codigo: id,
  titulo,
  descricao: 'Relatório de teste',
  categoria: 'Agendamentos',
  fonte: 'agendamentos',
  orientacao: 'retrato',
  disponivel: true,
  motivos: [],
});
const FIXOS = [fixo('T02', 'Agendamentos por unidade'), fixo('T07', 'Marcados x realizados')];

const SPEC_MODELO = normalizada({ periodo: { tipo: 'relativo', unidade: 'mes', de: 0, ate: 0 }, colunas: [{ campo: 'data_agendada' }, { campo: 'situacao' }] });
const resumoModelo = (id: string, nome: string): ResumoModeloRelatorio => ({
  id,
  nome,
  descricao: null,
  fonte: 'agendamentos',
  modo: 'analitico',
  compartilhado: false,
  dono: { id: 'u-gestora', nome: 'Gestora Inventada' },
  meu: true,
  versao: 1,
  alteradoEm: '2026-12-08T12:00:00.000Z',
  disponivel: true,
  motivo: null,
});
const modelo = (r: ResumoModeloRelatorio): ModeloRelatorio => ({ ...r, especificacao: SPEC_MODELO, criadoEm: '2026-12-08T12:00:00.000Z', alteradoPor: null });
const EXECUCAO_MODELO: ExecucaoRelatorio = {
  id: 'e1',
  em: '2026-12-08T13:00:00.000Z',
  acao: 'EXECUTAR',
  formato: null,
  origem: 'MODELO',
  relatorioId: null,
  modeloId: 'm1',
  titulo: 'Faltas do mês',
  fonte: 'agendamentos',
  especificacao: SPEC_MODELO,
  periodo: { de: '2026-12-01', ate: '2026-12-31' },
  linhas: 3,
  truncado: false,
  ok: true,
  erro: null,
  ms: 9,
};

/** Resultado inventado para a especificação que a tela mandou (as colunas, os totais e o layout do contrato). */
function resultadoDe(especificacao: unknown, titulo: string): ResultadoRelatorio {
  const r = validarEspecificacao(especificacao, FONTES, { hoje: HOJE });
  if (!r.ok) throw new Error(JSON.stringify(r.erros));
  const spec = r.especificacao;
  const colunas = colunasDoResultado(spec);
  const totais = Object.fromEntries(spec.totalizadores.map((t, i) => [t.id, i + 1]));
  return {
    execucaoId: `x-${Math.random()}`,
    titulo,
    especificacao: spec,
    periodo: { de: '2026-12-01', ate: '2026-12-31' },
    escopo: { tipo: 'rede', unidade: null },
    colunas,
    totalizadores: totalizadoresDoResultado(spec),
    linhas: [Object.fromEntries(colunas.map((c) => [c.chave, null]))],
    pagina: 1,
    tamanhoPagina: 200,
    totalLinhas: 1,
    paginas: 1,
    truncado: false,
    grupos: [],
    totalGeral: totais,
    filtrosDescritos: [],
    layout: layoutPadrao(spec, titulo),
    avisos: [],
    geradoEm: '2026-12-09T03:00:00.000Z',
    ms: 5,
  };
}

interface Tela {
  page: import('playwright').Page;
  erros: string[];
  dialogos: string[];
  fechar: () => Promise<void>;
}

describe.skipIf(!pw)('no navegador (página real, API simulada)', () => {
  let navegador: import('playwright').Browser | null = null;
  let js = '';
  beforeAll(async () => {
    js = await empacotar();
    // Sem o Chromium do Playwright instalado, os testes do navegador ficam pulados (e não falham por isso).
    navegador = await pw!.chromium.launch().catch(() => null);
  }, 60_000);
  afterAll(async () => {
    await navegador?.close();
  });
  const noNavegador = (nome: string, corpo: () => Promise<void>, tempo: number) =>
    it(
      nome,
      async (ctx) => {
        if (!navegador) return ctx.skip();
        await corpo();
      },
      tempo,
    );

  async function abrirTela(o: { relogio?: Date; aceitar?: boolean; buscaFixos?: (termo: string) => ResumoRelatorioFixo[] | 'falha' } = {}): Promise<Tela> {
    const context = await navegador!.newContext({ locale: 'pt-BR', timezoneId: 'America/Araguaina', viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    if (o.relogio) await page.clock.setFixedTime(o.relogio);
    const erros: string[] = [];
    const dialogos: string[] = [];
    page.on('console', async (m) => {
      if (m.type() !== 'error') return;
      // O React manda o texto com %s e os valores à parte: monta a frase para a mensagem do teste.
      const args = await Promise.all(m.args().map((a) => a.jsonValue().catch(() => '?')));
      let i = 1;
      erros.push(typeof args[0] === 'string' ? args[0].replace(/%[sdo]/g, () => String(args[i++])) : m.text());
    });
    page.on('pageerror', (e) => erros.push(e.message));
    page.on('dialog', (d) => {
      dialogos.push(d.message());
      void (o.aceitar ? d.accept() : d.dismiss());
    });
    let modelos = [resumoModelo('m1', 'Faltas do mês'), resumoModelo('m2', 'Agendados por unidade')];
    await page.route('http://harness.test/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const json = (corpo: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      const p = u.pathname.replace(/^\/api/, '');
      if (u.pathname === '/')
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"></head><body><main id="raiz"></main><script>${js.replace(/<\/script/gi, '<\\/script')}</script></body></html>`,
        });
      if (p === '/relatorios/catalogo') return json(CATALOGO);
      if (p === '/relatorios/fixos') {
        const termo = u.searchParams.get('busca');
        if (!termo) return json({ itens: FIXOS });
        const achados = o.buscaFixos?.(termo) ?? [];
        return achados === 'falha' ? route.abort('internetdisconnected') : json({ itens: achados });
      }
      if (p === '/relatorios/modelos') return json({ itens: modelos });
      const m = /^\/relatorios\/modelos\/([^/]+)$/.exec(p);
      if (m && req.method() === 'DELETE') {
        modelos = modelos.filter((x) => x.id !== m[1]);
        return route.fulfill({ status: 204, body: '' });
      }
      if (m) return json(modelo(modelos.find((x) => x.id === m[1]) ?? resumoModelo(m[1]!, 'Modelo')));
      if (p === '/relatorios/historico') return json({ itens: [EXECUCAO_MODELO], pagina: 1, temMais: false });
      if (p === '/relatorios/executar') {
        const corpo = req.postDataJSON() as { especificacao: unknown; titulo?: string };
        return json(resultadoDe(corpo.especificacao, corpo.titulo ?? 'Relatório'));
      }
      return json({ message: `Rota não simulada: ${req.method()} ${p}` }, 404);
    });
    await page.goto('http://harness.test/');
    await page.getByRole('tab', { name: 'Relatórios Personalizados' }).waitFor();
    return { page, erros, dialogos, fechar: () => context.close() };
  }

  /** O elemento com o foco ("body" quando o foco caiu no corpo da página). */
  const foco = (page: import('playwright').Page) =>
    page.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return 'body';
      return `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}`;
    });

  async function novoRelatorio(page: import('playwright').Page, fonte = /^Agendamentos/) {
    await page.getByRole('tab', { name: 'Relatórios Personalizados' }).click();
    await page.getByRole('button', { name: 'Novo relatório' }).click();
    await page.getByRole('radio', { name: fonte }).check();
  }

  noNavegador(
    'A2: o foco não cai no corpo da página ao abrir o construtor, ao tirar um valor escolhido, ao voltar à lista e ao excluir um modelo',
    async () => {
      const { page, fechar } = await abrirTela({ aceitar: true });
      try {
        const ondeFicou: Record<string, string> = {};
        await page.getByRole('tab', { name: 'Relatórios Personalizados' }).click();
        // Teclado: Enter no "Novo relatório".
        await page.getByRole('button', { name: 'Novo relatório' }).focus();
        await page.keyboard.press('Enter');
        await page.getByRole('radio', { name: /^Agendamentos/ }).waitFor();
        await page.waitForTimeout(300);
        ondeFicou.abrirConstrutor = await foco(page);
        await page.getByRole('radio', { name: /^Agendamentos/ }).check();
        // Um filtro de situação com "Agendado" escolhido; Enter no "Tirar Agendado" do valor escolhido.
        await page.getByRole('button', { name: 'Adicionar filtro' }).click();
        await page.locator('select[id^="filtro-"][id$="-campo"]').first().selectOption('situacao');
        await page.getByLabel('Agendado', { exact: true }).check();
        await page.getByRole('button', { name: 'Tirar Agendado' }).focus();
        await page.keyboard.press('Enter');
        await page.waitForTimeout(200);
        ondeFicou.tirarValorEscolhido = await foco(page);
        // "Voltar aos modelos" (a confirmação de sair sem salvar é aceita).
        await page.getByRole('button', { name: 'Voltar aos modelos' }).focus();
        await page.keyboard.press('Enter');
        await page.getByRole('button', { name: 'Excluir Faltas do mês' }).waitFor();
        await page.waitForTimeout(300);
        ondeFicou.voltarALista = await foco(page);
        // Excluir um modelo pela confirmação.
        await page.getByRole('button', { name: 'Excluir Faltas do mês' }).focus();
        await page.keyboard.press('Enter');
        await page.getByRole('dialog').getByRole('button', { name: 'Excluir', exact: true }).click();
        await page.getByRole('button', { name: 'Excluir Faltas do mês' }).waitFor({ state: 'detached' });
        await page.waitForTimeout(300);
        ondeFicou.excluirModelo = await foco(page);
        // Onde o foco caiu no corpo da página (o leitor de tela e o Tab recomeçam do topo).
        expect(Object.entries(ondeFicou).filter(([, onde]) => onde === 'body')).toEqual([]);
      } finally {
        await fechar();
      }
    },
    60_000,
  );

  noNavegador(
    'A3: "Repetir" (modelo) do histórico pede confirmação antes de descartar o construtor com mudanças, como "Voltar aos modelos" pede',
    async () => {
      const { page, dialogos, fechar } = await abrirTela({ aceitar: false });
      try {
        await novoRelatorio(page);
        await page.fill('#construtor-titulo', 'Meu relatório em andamento');
        // Controle: "Voltar aos modelos" pergunta (a recusa mantém o construtor).
        await page.getByRole('button', { name: 'Voltar aos modelos' }).click();
        expect(dialogos).toHaveLength(1);
        expect(await page.locator('#construtor-titulo').count()).toBe(1);
        // "Repetir" a execução de um modelo, pelo histórico.
        await page.getByRole('button', { name: 'Histórico' }).click();
        await page.getByRole('button', { name: /^Repetir Faltas do mês/ }).click();
        await page.waitForTimeout(800);
        const aberto = (await page.locator('#construtor-titulo').count()) === 1;
        const titulo = aberto ? await page.inputValue('#construtor-titulo') : null;
        // Perguntar antes (a recusa mantém o construtor) ou não descartar: o que estava no construtor continua lá.
        expect(titulo, JSON.stringify({ confirmacoes: dialogos, construtorAberto: aberto })).toBe('Meu relatório em andamento');
      } finally {
        await fechar();
      }
    },
    60_000,
  );

  noNavegador(
    'A6: busca dos relatórios prontos: o que a API achou para a busca anterior não aparece na busca nova (aqui, a busca nova na API falha)',
    async () => {
      const { page, fechar } = await abrirTela({ buscaFixos: (termo) => (termo === 'pediatria' ? 'falha' : termo.startsWith('absente') ? [FIXOS[1]!] : []) });
      try {
        const painel = page.locator('[role=tabpanel]:not([hidden])');
        const lista = async () => ({
          status: (await painel.locator('[role=status]').first().innerText()).trim(),
          abrir: await painel.locator('button[aria-label^="Abrir "]').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label'))),
        });
        // A palavra-chave do T07 só a API conhece.
        await page.fill('#fixos-busca', 'absenteísmo');
        await page.waitForTimeout(1000);
        expect(await lista()).toEqual({ status: '1 relatório', abrir: ['Abrir T07 Marcados x realizados'] });
        // "pediatria" não está em título, código, descrição nem categoria; a busca na API falha (sem rede).
        await page.fill('#fixos-busca', 'pediatria');
        await page.waitForTimeout(1500);
        expect(await lista()).toEqual({ status: '0 relatórios', abrir: [] });
      } finally {
        await fechar();
      }
    },
    60_000,
  );

  noNavegador(
    'A5: dois totais com o mesmo rótulo: as opções do cálculo se distinguem e o resultado não repete chave do React',
    async () => {
      const { page, erros, fechar } = await abrirTela();
      try {
        await novoRelatorio(page);
        // Total 1: quantidade; total 2: quantidade só dos confirmados (os dois sem rótulo próprio).
        await page.getByRole('button', { name: 'Adicionar total' }).click();
        await page.getByRole('button', { name: 'Adicionar total' }).click();
        await page.getByRole('button', { name: 'Contar só quando…' }).nth(1).click();
        await page.locator('select[id^="filtro-"][id$="-campo"]').last().selectOption('situacao');
        await page.getByLabel('Confirmado', { exact: true }).last().check();
        // Total 3: cálculo entre os dois.
        await page.getByRole('button', { name: 'Adicionar total' }).click();
        await page.locator('select[id^="total-"][id$="-funcao"]').nth(2).selectOption('derivado');
        const opcoes = await page
          .locator('select[id^="total-"][id$="-operando-0"]')
          .first()
          .evaluate((s: HTMLSelectElement) => [...s.options].filter((o) => o.value).map((o) => o.text));
        // O cálculo já vem com os dois totais escolhidos: a prévia sai com o total geral.
        await page.getByRole('button', { name: 'Gerar prévia' }).click();
        await page.getByRole('heading', { name: 'Total geral' }).waitFor();
        await page.waitForTimeout(300);
        const totalGeral = await page.locator('h3:text-is("Total geral") + dl dt').allInnerTexts();
        const repetidos = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);
        expect({
          opcoesDoCalculo: opcoes,
          repetidasNoCalculo: repetidos(opcoes),
          repetidosNoTotalGeral: repetidos(totalGeral),
          avisosDoReact: erros.filter((e) => /same key/i.test(e)).map((e) => e.slice(0, 80)),
        }).toEqual({ opcoesDoCalculo: [expect.any(String), expect.any(String)], repetidasNoCalculo: [], repetidosNoTotalGeral: [], avisosDoReact: [] });
      } finally {
        await fechar();
      }
    },
    60_000,
  );

  noNavegador(
    'A8: o "hoje" do construtor é o da instituição dado pela API (catálogo), não o relógio do aparelho',
    async () => {
      // Aparelho com a data errada (20/11/2026); o catálogo diz que hoje é 09/12/2026.
      const { page, fechar } = await abrirTela({ relogio: new Date('2026-11-20T15:00:00Z') });
      try {
        await novoRelatorio(page);
        // A fonte pede período e começa em "Este mês".
        const descricao = await page
          .getByText(/^Este mês \(/)
          .first()
          .innerText();
        expect(descricao).toContain('01/12/2026');
        expect(descricao).toContain('31/12/2026');
      } finally {
        await fechar();
      }
    },
    60_000,
  );
});

// ─── Sem navegador ────────────────────────────────────────────────────────────

describe('A4: período sem registro, com "mostrar também os dias sem registro"', () => {
  it('a tela mostra os dias com o total zero e o total geral, como o PDF (e não "Nenhum registro encontrado")', () => {
    // A resposta da API (POST /relatorios/executar) para 01 a 03/01/2020, sem agendamento, agrupado por dia com os vazios.
    const spec = normalizada({
      periodo: { tipo: 'absoluto', campo: 'data_agendada', de: '2020-01-01', ate: '2020-01-03' },
      colunas: [{ campo: 'data_agendada' }, { campo: 'paciente' }],
      agrupamentos: [{ campo: 'data_agendada', granularidade: 'dia', incluirVazios: true }],
      totalizadores: [{ id: 't1', funcao: 'contagem' }],
    });
    const dia = (d: string) => ({ nivel: 1, valores: { 'data_agendada:dia': d }, inicio: 0, linhas: 0, totais: { t1: 0 } });
    const r: ResultadoRelatorio = {
      execucaoId: 'exec-vazios',
      titulo: 'Vazios',
      especificacao: spec,
      periodo: { de: '2020-01-01', ate: '2020-01-03' },
      escopo: { tipo: 'rede', unidade: null },
      colunas: colunasDoResultado(spec),
      totalizadores: totalizadoresDoResultado(spec),
      linhas: [],
      pagina: 1,
      tamanhoPagina: 200,
      totalLinhas: 0,
      paginas: 1,
      truncado: false,
      grupos: [dia('2020-01-01'), dia('2020-01-02'), dia('2020-01-03')],
      totalGeral: { t1: 0 },
      filtrosDescritos: ['Data agendada: 01/01/2020 a 03/01/2020'],
      layout: layoutPadrao(spec, 'Vazios'),
      avisos: [],
      geradoEm: '2026-12-09T03:38:02.190Z',
      ms: 10,
    };
    // O que a própria tela monta para a tabela (os cabeçalhos dos 3 dias e o total geral) e o que ela desenha.
    const tabela = montarTabela(r);
    const cabecalhos = tabela.linhas.flatMap((l) => (l.tipo === 'grupo' ? [l.texto] : []));
    expect(cabecalhos.map((c) => c.slice(-10))).toEqual(['01/01/2020', '02/01/2020', '03/01/2020']);
    expect(tabela.totalGeral).toHaveLength(1);
    const html = renderToStaticMarkup(createElement(ResultadoRelatorioView, { resultado: r, onPagina: () => undefined }));
    const vazio = html.includes('Nenhum registro encontrado') ? 'a tela diz "Nenhum registro encontrado"' : '';
    expect({ diasNaTela: cabecalhos.filter((c) => html.includes(`>${c}<`)), totalGeral: html.includes('Total geral') }, vazio).toEqual({ diasNaTela: cabecalhos, totalGeral: true });
  });
});

describe('A7: baixar o arquivo com as mesmas mensagens das outras chamadas da API', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setUnauthorizedHandler(() => undefined);
  });

  it('sem rede: "Sem conexão com o servidor..." (e não o texto do navegador em inglês, "Failed to fetch")', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const erro = await api.download('/relatorios/exportar', { method: 'POST', body: { formato: 'pdf' } }).catch((e: unknown) => e);
    expect(erroDoRelatorio(erro).mensagem).toBe('Sem conexão com o servidor. Verifique a rede e tente de novo.');
  });

  it('página de erro da borda (524 da Cloudflare, em HTML): "O servidor demorou a responder" (e não "Erro 524")', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!DOCTYPE html><html><body>A timeout occurred</body></html>', { status: 524, headers: { 'content-type': 'text/html' } })),
    );
    const erro = await api.download('/relatorios/exportar', { method: 'POST', body: { formato: 'pdf' } }).catch((e: unknown) => e);
    expect(erroDoRelatorio(erro).mensagem).toBe(MENSAGEM_SERVIDOR_DEMOROU);
  });

  it('sessão vencida (401): avisa a sessão, como as outras chamadas (que levam ao login)', async () => {
    const sessao = { getItem: () => 'token-vencido', setItem: () => undefined, removeItem: () => undefined };
    vi.stubGlobal('window', { sessionStorage: sessao, localStorage: sessao });
    const vencida = vi.fn();
    setUnauthorizedHandler(vencida);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: 'Sessão expirada.', code: 'NAO_AUTENTICADO' }), { status: 401, headers: { 'content-type': 'application/json' } })),
    );
    // Controle: a chamada comum avisa.
    await api.get('/relatorios/catalogo').catch(() => undefined);
    expect(vencida).toHaveBeenCalledTimes(1);
    await api.download('/relatorios/exportar', { method: 'POST', body: { formato: 'pdf' } }).catch(() => undefined);
    expect(vencida).toHaveBeenCalledTimes(2);
  });
});

describe('A1: a dica "Sem critério, a ordem segue os grupos e a data." do construtor', () => {
  it('sem critério de ordem, o relatório sai na ordem da data do período (o que a dica diz), e não pela identificação do registro', () => {
    // A dica que a tela mostra abaixo dos critérios de ordem (enquanto ela disser isso, a ordem tem de seguir a data).
    const dizQueSegueAData = readFileSync(path.join(SRC, 'components/relatorios/construtor.tsx'), 'utf8').includes('Sem critério, a ordem segue os grupos e a data.');
    // O relatório novo de Agendamentos, como o construtor monta (colunas padrão, "Este mês", sem grupo e sem ordem).
    const spec = normalizada(especificacaoDoEstado(estadoInicial(fonteAg), fonteAg) as unknown as Record<string, unknown>);
    expect(spec.ordenacao).toEqual([]);
    const c = new CompiladorRelatorio(spec, { fuso: 'America/Araguaina', hoje: HOJE, escopo: { tipo: 'rede', unidadeId: null }, periodo: { de: '2026-12-01', ate: '2026-12-31' } });
    const { sql } = c.paginaAnalitica({ limite: 200, deslocamento: 0 });
    // SELECT <expr> AS c1, <expr> AS c2, ... FROM bi.rel_agendamentos r ... ORDER BY c7 ASC ... LIMIT $n OFFSET $m
    const selecao = sql.slice('SELECT '.length, sql.indexOf(' FROM bi.rel_agendamentos r'));
    const expressoes: Record<string, string> = {};
    let desde = 0;
    for (const m of selecao.matchAll(/ AS (c\d+)(?=, |$)/g)) {
      expressoes[m[1]!] = selecao.slice(desde, m.index);
      desde = m.index + m[0].length + 2;
    }
    const ordem = sql.slice(sql.lastIndexOf(' ORDER BY ') + ' ORDER BY '.length).split(' LIMIT ')[0]!;
    const itens = ordem.split(', ').map((o) => {
      const apelido = o.split(' ')[0]!;
      return `${expressoes[apelido] ?? apelido}${o.slice(apelido.length)}`;
    });
    // A data agendada sai de r.inicio (catálogo da API): a ordem devia passar por ela antes da identificação.
    const ordemPelaData = itens.some((e) => /\binicio\b/.test(e));
    expect({ dicaDizQueSegueAData: dizQueSegueAData, ordemPelaData }, `ORDER BY: ${itens.join(', ')}`).not.toEqual({ dicaDizQueSegueAData: true, ordemPelaData: false });
  });
});
