import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demoFixtures } from '@omnisaude/database';
import { feriadoNacional, instanteLocal, localDateString } from '@omnisaude/shared';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright-core';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from '../../api/test/harness';
import { TenantsService } from '../../api/src/core/database';
import { AgendasService } from '../../api/src/modules/agenda/agendas.service';
import type { Excecao } from './excecoes';
import { servirTelas, type Telas } from './servidor';

/**
 * O comum da suíte no navegador: subir a API (harness dos testes da API) e as telas (servidor.ts), abrir o Chromium, o
 * relógio fixo, entrar, esperar a tela ficar pronta, varrer com o axe e ler o foco. Tudo o que a suíte afirma sobre a
 * tela passa por aqui, para os quatro arquivos verem o mesmo estado do mesmo jeito.
 */

/** Os tamanhos da matriz: o computador do smoke da publicação e o tablet em pé (gaveta do menu) e deitado. */
export const VIEWPORTS = {
  desktop: { width: 1366, height: 860, toque: false },
  'tablet-em-pe': { width: 768, height: 1024, toque: true },
  'tablet-deitado': { width: 1024, height: 768, toque: true },
} as const;
export type NomeViewport = keyof typeof VIEWPORTS;
export const TODOS_OS_VIEWPORTS = Object.keys(VIEWPORTS) as NomeViewport[];

/** Os papéis da matriz, com as lotações da carga de demonstração (fictícia). */
export const PAPEIS = {
  recepcao: { chave: 'recepcao', unidade: 'UBS Centro', papel: 'RECEPCAO' },
  medica: { chave: 'medica', unidade: 'UBS Centro', papel: 'MEDICO' },
  gestora: { chave: 'gestora', unidade: 'UBS Centro', papel: 'GESTOR' },
  academica: { chave: 'academica', unidade: 'UBS Centro', papel: 'ACADEMICO' },
} as const;
export type Papel = keyof typeof PAPEIS;

/** As regras do axe: WCAG 2.0, 2.1 e 2.2, níveis A e AA. */
export const TAGS_WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;
const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

export interface Ambiente {
  t: TestApp;
  telas: Telas;
  browser: Browser;
  fuso: string;
  /** Hoje no fuso da instituição (AAAA-MM-DD), calculado uma vez na subida. */
  hoje: string;
  /** Hoje às 13:00 no fuso da instituição: o relógio da agenda na API e o do navegador, em todos os arquivos. */
  instante: Date;
  /** O instante `hora` (HH:MM) do dia `data` (padrão: hoje) no fuso da instituição. */
  em(hora: string, data?: string): Date;
  /** Roda `fn` com o relógio da agenda em `quando` e volta ao instante fixo. */
  comRelogio<T>(quando: Date, fn: () => Promise<T>): Promise<T>;
  /** O token de sessão do papel (login e lotação pela API). */
  token(papel: Papel): Promise<string>;
  fechar(): Promise<void>;
}

/** O Chromium da máquina (CHROMIUM_PATH ou /opt/pw-browsers/chromium); sem ele, o do playwright-core install. */
export async function abrirChromium(): Promise<Browser> {
  const caminho = process.env.CHROMIUM_PATH || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
  return chromium.launch({ executablePath: caminho, args: ['--no-sandbox'] });
}

/** O host e a porta do Postgres dos testes, sem usuário nem senha (para a mensagem da falha). */
function ondeEstaOBanco(): string {
  try {
    const u = new URL(TEST_PG);
    return `${u.hostname}:${u.port || '5432'}`;
  } catch {
    return 'endereço inválido';
  }
}

/**
 * Sobe o ambiente de um arquivo: os bancos omni_test_master_nav<nome><sufixo> e tenant_db_t_nav<nome><sufixo>, com a
 * carga de demonstração, a API no próprio processo, as telas e o Chromium. O relógio da agenda (AgendasService.agora, o
 * da agenda, do atendimento e do dia) fica em hoje às 13:00 até o fim: a marcação, a falta e a vaga oferecida não
 * dependem da hora em que a suíte roda.
 */
export async function subirAmbiente(nome: string): Promise<Ambiente> {
  // Sem o Postgres dos testes, a suíte falha (não pula): passar com tudo pulado diria que as telas foram conferidas.
  if (!(await pgAvailable())) {
    throw new Error(`O Postgres dos testes (${ondeEstaOBanco()}, OMNI_TEST_PG) não responde: a suíte no navegador precisa dele. É falha do ambiente, não das telas.`);
  }
  const t = await startTestApp(`nav${nome}`);
  const tenant = await t.app.get(TenantsService).resolve(t.slug);
  const fuso = tenant.timeZone;
  const hoje = localDateString(new Date(), fuso);
  // O feriado nacional sempre fecha a agenda (packages/shared/src/agenda.ts): sem as vagas de hoje, a carga falharia no
  // meio; a suíte para antes, dizendo por quê.
  const feriado = feriadoNacional(hoje);
  if (feriado) {
    await t.close();
    throw new Error(`Hoje (${hoje}) é feriado nacional (${feriado.nome}): a agenda fecha o dia e a suíte não tem as vagas de hoje. Rode em outro dia.`);
  }
  const instante = instanteLocal(hoje, '13:00', fuso);
  const agendas = t.app.get(AgendasService);
  const fixo = () => new Date(instante.getTime());
  agendas.agora = fixo;
  const telas = await servirTelas(t.baseUrl);
  const browser = await abrirChromium();
  const tokens = new Map<Papel, Promise<string>>();
  return {
    t,
    telas,
    browser,
    fuso,
    hoje,
    instante,
    em: (hora, data = hoje) => instanteLocal(data, hora, fuso),
    async comRelogio(quando, fn) {
      const ms = quando.getTime();
      agendas.agora = () => new Date(ms);
      try {
        return await fn();
      } finally {
        agendas.agora = fixo;
      }
    },
    token(papel) {
      const p = PAPEIS[papel];
      if (!tokens.has(papel)) tokens.set(papel, t.login(p.chave, p.unidade, p.papel));
      return tokens.get(papel)!;
    },
    async fechar() {
      await browser.close().catch(() => undefined);
      await telas.fechar().catch(() => undefined);
      await t.close();
    },
  };
}

export interface OpcoesDoContexto {
  /** Entra já com a sessão do papel (o token no sessionStorage, uma vez por aba). Sem ele, a tela de entrada. */
  papel?: Papel;
  /**
   * 'fixo' (padrão): Date parado no instante da suíte, os temporizadores andando. 'instalado': o relógio falso do
   * Playwright começa no instante e anda; o teste o adianta (runFor, fastForward) para provar prazos.
   */
  relogio?: 'fixo' | 'instalado';
  /** Outro tamanho de janela com o toque do viewport nomeado (as medidas da pilha de avisos: 1280×720, 390×844). */
  tamanho?: { width: number; height: number };
}

/** Um contexto (perfil limpo) no tamanho pedido: toque no tablet, o fuso da instituição e sem service worker. */
export async function novoContexto(amb: Ambiente, viewport: NomeViewport, o: OpcoesDoContexto = {}): Promise<BrowserContext> {
  const v = VIEWPORTS[viewport];
  const ctx = await amb.browser.newContext({
    viewport: o.tamanho ?? { width: v.width, height: v.height },
    hasTouch: v.toque,
    isMobile: v.toque,
    locale: 'pt-BR',
    timezoneId: amb.fuso,
    // O service worker das telas de campo responderia no lugar da rede (e o page.route não veria o pedido).
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
    acceptDownloads: true,
  });
  if (o.relogio === 'instalado') await ctx.clock.install({ time: amb.instante });
  else await ctx.clock.setFixedTime(amb.instante);
  if (o.papel) {
    const token = await amb.token(o.papel);
    await ctx.addInitScript((tk: string) => {
      try {
        if (!sessionStorage.getItem('omni.nav.entrou')) {
          sessionStorage.setItem('omni.nav.entrou', '1');
          sessionStorage.setItem('omni.token', tk);
        }
      } catch {
        // about:blank e afins não têm armazenamento
      }
    }, token);
  }
  return ctx;
}

/** Abre a rota (ex.: '/agenda?visao=espera') e espera o marcador dela (login e contexto não têm #conteudo). */
export async function abrir(page: Page, amb: Ambiente, rota: string, marcador: string): Promise<void> {
  await page.goto(`${amb.telas.url}${rota}`);
  await esperarTela(page, marcador);
}

/**
 * Entra pela tela de entrada, como a pessoa: instituição, CPF e senha da carga; a lotação no contexto, se aparecer.
 */
export async function entrarPelaTela(page: Page, amb: Ambiente, papel: Papel, o: { pararNoContexto?: boolean } = {}): Promise<void> {
  const p = PAPEIS[papel];
  const cpf = demoFixtures.STAFF.find((s) => s.key === p.chave)!.cpf;
  await page.fill('#tenant', amb.t.slug);
  await page.fill('#cpf', cpf);
  await page.fill('#password', demoFixtures.DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(/\/(contexto|inicio)\/?$/);
  if (o.pararNoContexto || !/\/contexto\/?$/.test(page.url())) return;
  await page
    .getByRole('button', { name: new RegExp(`${p.unidade}`) })
    .first()
    .click();
  await page.waitForURL(/\/inicio\/?$/);
}

/**
 * A tela pronta: o marcador da rota à vista, nenhum carregando (o ícone que gira dos Spinner e botões, aria-busy), o
 * DOM parado por 300 ms e as animações finitas terminadas (o contraste no meio da abertura de um diálogo não é o da
 * tela). Sem networkidle: o Socket.IO mantém a rede ativa. Nunca espera um tempo fixo.
 */
export async function esperarTela(page: Page, marcador: string, timeout = 30_000): Promise<void> {
  await page.locator(marcador).filter({ visible: true }).first().waitFor({ state: 'visible', timeout });
  await page.waitForFunction(
    () => {
      const ver = (el: Element) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
      };
      if ([...document.querySelectorAll('[aria-busy="true"]')].some(ver)) return false;
      return ![...document.querySelectorAll('.animate-spin')].some(ver);
    },
    undefined,
    { timeout },
  );
  await domParado(page);
}

/** Espera o DOM ficar 300 ms sem mudar (até 10 s) e as animações finitas terminarem. */
export async function domParado(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((ok) => {
        let ultimo = performance.now();
        const inicio = ultimo;
        const obs = new MutationObserver(() => {
          ultimo = performance.now();
        });
        obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
        const conferir = () => {
          const agora = performance.now();
          if (agora - ultimo >= 300 || agora - inicio > 10_000) {
            obs.disconnect();
            ok();
          } else setTimeout(conferir, 50);
        };
        setTimeout(conferir, 50);
      }),
  );
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/** Um nó da violação, com o alvo normalizado (os UUIDs e os ids gerados não mudam entre execuções). */
export interface NoDaViolacao {
  alvo: string;
  html: string;
  resumo: string;
  /** O índice da exceção (em `candidatas`) que casou com o nó; null: violação nova. */
  excecao: number | null;
}
export interface Violacao {
  regra: string;
  impacto: string | null;
  ajuda: string;
  helpUrl: string;
  nos: NoDaViolacao[];
}
export interface Varredura {
  violacoes: Violacao[];
  /** As regras que o axe não conseguiu decidir sozinho (incomplete): só para o relatório. */
  incompletas: string[];
}

/** Os UUIDs do banco e os ids do useId (React 19: _r_1f_, _R_..._; antes :r1: e «r1») viram marcadores fixos. */
export function normalizarAlvo(alvo: string): string {
  return alvo
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{uuid}')
    .replace(/_[rR]_[0-9a-zA-Z]+_/g, '{id}')
    .replace(/\\?:[rR][0-9a-zA-Z]+\\?:/g, '{id}')
    .replace(/«[rR][0-9a-zA-Z]+»/g, '{id}');
}

/**
 * Passa o axe na página inteira com as regras WCAG 2.2 A e AA. `candidatas`: as exceções da rota e do tamanho; cada nó
 * violado é casado com elas pela regra e pelo seletor estável (element.matches), na própria página. `contexto`: um
 * seletor CSS para varrer só uma parte (a pilha de avisos).
 */
export async function varrer(page: Page, candidatas: readonly Excecao[] = [], contexto?: string): Promise<Varredura> {
  const temAxe = await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe === 'object');
  if (!temAxe) await page.addScriptTag({ path: AXE });
  const bruto = await page.evaluate(
    async ({ tags, excecoes, contexto }) => {
      type No = { target: unknown[]; html: string; failureSummary?: string; element?: Element };
      type Resultado = { id: string; impact?: string | null; help: string; helpUrl: string; nodes: No[] };
      const axe = (window as unknown as { axe: { run(c: Document | string, o: object): Promise<{ violations: Resultado[]; incomplete: Resultado[] }> } }).axe;
      const r = await axe.run(contexto ?? document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'], elementRef: true });
      return {
        violacoes: r.violations.map((v) => ({
          regra: v.id,
          impacto: v.impact ?? null,
          ajuda: v.help,
          helpUrl: v.helpUrl,
          nos: v.nodes.map((n) => {
            const i = excecoes.findIndex((e) => e.regra === v.id && !!n.element && n.element.matches(e.seletor));
            return { alvo: n.target.map(String).join(' > '), html: n.html.slice(0, 240), resumo: (n.failureSummary ?? '').slice(0, 400), excecao: i < 0 ? null : i };
          }),
        })),
        incompletas: r.incomplete.map((v) => v.id),
      };
    },
    { tags: [...TAGS_WCAG], excecoes: candidatas.map((e) => ({ regra: e.regra, seletor: e.seletor })), contexto: contexto ?? null },
  );
  return { violacoes: bruto.violacoes.map((v) => ({ ...v, nos: v.nos.map((n) => ({ ...n, alvo: normalizarAlvo(n.alvo) })) })), incompletas: bruto.incompletas };
}

/** Quanto a página rola para o lado (scrollWidth − clientWidth do documento); até 1 px é arredondamento. */
export async function rolagemLateral(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

export interface Foco {
  /** O foco está no corpo da página (perdido). */
  corpo: boolean;
  id: string;
  tag: string;
  role: string;
  nome: string;
  /** O data-acoes-de mais próximo (as ações da linha do Gerar atendimentos). */
  acoesDe: string | null;
}

/** O document.activeElement: id, tag, papel, nome (aria-label ou texto) e a linha do Gerar atendimentos. */
export async function focoAtual(page: Page): Promise<Foco> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body || el === document.documentElement) return { corpo: true, id: '', tag: el?.tagName.toLowerCase() ?? '', role: '', nome: '', acoesDe: null };
    return {
      corpo: false,
      id: el.id,
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role') ?? '',
      nome: (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
      acoesDe: el.closest('[data-acoes-de]')?.getAttribute('data-acoes-de') ?? null,
    };
  });
}

/** Guarda uma captura da página em os.tmpdir() para a mensagem de falha; devolve o caminho. */
export async function captura(page: Page, nome: string): Promise<string> {
  const pasta = join(tmpdir(), 'omnisaude-navegador');
  mkdirSync(pasta, { recursive: true });
  const arquivo = join(pasta, `${nome.replace(/[^a-zA-Z0-9-]+/g, '_').slice(0, 120)}.png`);
  await page.screenshot({ path: arquivo, fullPage: true }).catch(() => undefined);
  return arquivo;
}

/** Pelo teclado: o foco no elemento (focus()) e Enter, como quem anda pela tela com Tab. */
export async function teclar(page: Page, alvo: Locator, tecla = 'Enter'): Promise<void> {
  await alvo.focus();
  await page.keyboard.press(tecla);
}

export interface AlvoDoFoco {
  /** O seletor CSS que o document.activeElement tem de casar (element.matches). */
  seletor: string;
  /** Um trecho do texto do elemento (o título certo, e não outro com o mesmo seletor). */
  texto?: string;
  /** Um seletor CSS que tem de existir dentro do elemento (a área certa, e não outra com o mesmo seletor). */
  contem?: string;
}

/**
 * Espera o foco chegar a um dos alvos (até 10 s) e continuar lá com a tela parada (o Radix devolve o foco ao fechar um
 * diálogo depois que a tela já focou: ler cedo demais provaria o que não acontece). Falha dizendo onde o foco está.
 */
export async function esperarFoco(page: Page, alvos: AlvoDoFoco | readonly AlvoDoFoco[], timeout = 10_000): Promise<Foco> {
  const lista = Array.isArray(alvos) ? alvos : [alvos as AlvoDoFoco];
  const casa = () =>
    page.evaluate((xs) => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return -1;
      return xs.findIndex((x) => el.matches(x.seletor) && (!x.texto || (el.textContent ?? '').includes(x.texto)) && (!x.contem || !!el.querySelector(x.contem)));
    }, lista as AlvoDoFoco[]);
  const ate = Date.now() + timeout;
  while ((await casa()) < 0) {
    if (Date.now() > ate) throw new Error(`o foco não chegou a ${JSON.stringify(lista)}: está em ${JSON.stringify(await focoAtual(page))}`);
    await page.waitForTimeout(50);
  }
  await domParado(page);
  if ((await casa()) < 0) throw new Error(`o foco chegou a ${JSON.stringify(lista)} e saiu: está em ${JSON.stringify(await focoAtual(page))}`);
  return focoAtual(page);
}
