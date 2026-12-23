import type { BrowserContext, Locator, Page, Route } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Dados, type Agendado } from './dados';
import { abrir, domParado, entrarPelaTela, esperarFoco, esperarTela, focoAtual, novoContexto, subirAmbiente, teclar, varrer, type Ambiente, type NomeViewport } from './navegador';

/**
 * Os avisos (U1) no Chromium, com a tela de verdade e os erros simulados pelo page.route (docs/AGENDA.md, os avisos e a
 * espera): o erro anunciado uma vez no anunciador assertivo (do Enter até um minuto depois), fora de região viva, sem
 * tirar o foco do botão que enviou (o do lote e o da linha ficam ocupados, sem desabilitar) e sem sair sozinho; o
 * sucesso que sai em cerca de 5 s, mas não com o ponteiro em cima; o Esc e o × com uma camada aberta (o aviso criado
 * depois de abrir sai antes da camada; o de antes, depois dela); a pilha que não cobre o botão principal do rodapé (com
 * três erros, nas cinco telas com rodapé, em 1366×860 e 768×1024; o Marcar em mais tamanhos), nem as linhas acima da
 * barra quando cabe embaixo dela, nem o campo que recebe o foco pelo Tab; a saída e o 401 com um pedido em voo, que não
 * deixam aviso na tela de entrada, e a sessão nova, que avisa de novo; o axe na pilha (um erro; um erro e um sucesso).
 */

const CHEGADAS = '**/omnisaude/api/atendimento/dia/chegadas';
const PILHA = 'section[data-avisos][aria-label="Avisos"]';
const CARTAO = `${PILHA} li[data-aviso]`;
const ESPERA = { timeout: 10_000 };

/** Um pedido segurado pela suíte: a tela espera a resposta até o teste responder (o pedido "em voo"). */
interface Segurado {
  chegou: Promise<void>;
  responder(status: number, mensagem: string): Promise<void>;
}

async function segurar(page: Page, padrao: string): Promise<Segurado> {
  let rota: Route | null = null;
  let avisar: () => void = () => undefined;
  const chegou = new Promise<void>((ok) => (avisar = ok));
  await page.route(
    padrao,
    (r) => {
      rota = r;
      avisar();
    },
    { times: 1 },
  );
  return {
    chegou,
    async responder(status, mensagem) {
      await chegou;
      await rota!.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ statusCode: status, message: mensagem }) });
    },
  };
}

/** A próxima resposta do pedido falha com o status e a mensagem dados (uma vez). */
async function falhar(page: Page, padrao: string, status: number, mensagem: string): Promise<void> {
  await page.route(padrao, (r) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ statusCode: status, message: mensagem }) }), { times: 1 });
}

/** O que os anunciadores falam agora (o leitor de tela). */
async function anunciadores(page: Page): Promise<{ educado: string[]; assertivo: string[] }> {
  return page.evaluate(() => ({
    educado: [...document.querySelectorAll('div[data-anunciador="educado"][aria-live="polite"] p')].map((p) => p.textContent ?? ''),
    assertivo: [...document.querySelectorAll('div[data-anunciador="assertivo"][aria-live="assertive"] p')].map((p) => p.textContent ?? ''),
  }));
}

/**
 * O meio e os quatro cantos do elemento (4 px para dentro: o canto arredondado do botão não recebe o clique) que outro
 * elemento cobre (elementFromPoint), com quem cobre. O próprio elemento, um filho ou um ancestral (o fundo do rodapé)
 * não contam; um cartão de aviso conta.
 */
async function pontosCobertos(alvo: Locator): Promise<string[]> {
  return alvo.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const pontos: [string, number, number][] = [
      ['meio', r.left + r.width / 2, r.top + r.height / 2],
      ['canto superior esquerdo', r.left + 4, r.top + 4],
      ['canto superior direito', r.right - 4, r.top + 4],
      ['canto inferior esquerdo', r.left + 4, r.bottom - 4],
      ['canto inferior direito', r.right - 4, r.bottom - 4],
    ];
    return pontos
      .map(([nome, x, y]) => ({ nome, x, y, em: document.elementFromPoint(x, y) }))
      .filter((p) => !p.em || !!p.em.closest('[data-avisos]') || !(p.em === el || el.contains(p.em) || p.em.contains(el)))
      .map((p) => `${p.nome} (${Math.round(p.x)}, ${Math.round(p.y)}): ${p.em?.outerHTML.slice(0, 100) ?? 'fora da janela'}`);
  });
}

/** Uma caixa na janela. */
interface Caixa {
  x: number;
  y: number;
  w: number;
  h: number;
}
const textoDaCaixa = (c: Caixa) => `${Math.round(c.x)},${Math.round(c.y)} ${Math.round(c.w)}×${Math.round(c.h)}`;

/** Os cartões de aviso cuja caixa cruza a dada (com as caixas, para a mensagem da falha). */
async function cartoesSobre(page: Page, b: Caixa): Promise<string[]> {
  const cartoes = await page.locator(CARTAO).evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
  return cartoes.filter((c) => c.x < b.x + b.w && b.x < c.x + c.w && c.y < b.y + b.h && b.y < c.y + c.h).map((c) => `cartão ${textoDaCaixa(c)} sobre ${textoDaCaixa(b)}`);
}

/**
 * Nenhum cartão cruza a caixa do conteúdo do rodapé (onde ficam os botões, não só o principal; a pilha que cabe
 * embaixo deles pode ficar sobre o espaçamento de baixo e a borda: agenda/hooks.ts, folgaDaBarra) e nenhum ponto de
 * nenhum botão à vista dele fica coberto: a pilha subiu acima do rodapé, ficou à direita dele ou cabe embaixo dos botões.
 */
async function rodapeLivre(page: Page, rodape: Locator): Promise<string[]> {
  const conteudo = await rodape.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const px = (v: string) => parseFloat(v) || 0;
    const x = r.left + px(s.borderLeftWidth) + px(s.paddingLeft);
    const y = r.top + px(s.borderTopWidth) + px(s.paddingTop);
    return { x, y, w: r.right - px(s.borderRightWidth) - px(s.paddingRight) - x, h: r.bottom - px(s.borderBottomWidth) - px(s.paddingBottom) - y };
  });
  const problemas = (await cartoesSobre(page, conteudo)).map((c) => `rodapé: ${c}`);
  for (const botao of await rodape.getByRole('button').all()) {
    if (!(await botao.isVisible())) continue;
    const nome = (await botao.getAttribute('aria-label')) ?? (await botao.innerText());
    problemas.push(...(await pontosCobertos(botao)).map((p) => `${nome}: ${p}`));
  }
  return problemas;
}

/**
 * Os controles da página à vista na janela (fora da pilha) que um cartão de aviso cobre em algum dos cinco pontos (o
 * meio e os cantos, 4 px para dentro), com quantos pontos e a caixa. Os contêineres focáveis (o painel da aba, a região
 * que rola) não contam: o canto de um painel que vai até o rodapé não é um controle coberto.
 */
async function controlesCobertos(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const focaveis = 'button, a[href], input, select, textarea, [tabindex="0"]';
    const cobertos: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(focaveis)) {
      if (el.closest('[data-avisos]') || el.querySelector(focaveis)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
      const estilo = getComputedStyle(el);
      if (estilo.visibility === 'hidden' || estilo.display === 'none') continue;
      const pontos: [number, number][] = [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + 4, r.top + 4],
        [r.right - 4, r.top + 4],
        [r.left + 4, r.bottom - 4],
        [r.right - 4, r.bottom - 4],
      ];
      const n = pontos.filter(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-avisos]')).length;
      const nome = (el.getAttribute('aria-label') ?? el.textContent ?? el.id).replace(/\s+/g, ' ').trim().slice(0, 70);
      if (n) cobertos.push(`${nome} <${el.tagName.toLowerCase()}>: ${n} de 5 pontos (${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}×${Math.round(r.height)})`);
    }
    return cobertos;
  });
}

/** Rola a página até o topo ou até o fim e espera a tela parar (a folga da pilha é medida de novo na rolagem). */
async function rolar(page: Page, onde: 'topo' | 'fim'): Promise<void> {
  await page.evaluate((o) => window.scrollTo(0, o === 'topo' ? 0 : document.documentElement.scrollHeight), onde);
  await domParado(page);
}

const TROCA = '**/omnisaude/api/auth/context';

/**
 * n erros de verdade em qualquer tela: a troca de lotação recusada (500), com o diálogo fechado pelo botão Fechar (os
 * erros ficam; o Esc fecharia antes o aviso criado com o diálogo aberto).
 */
async function errosPelaTroca(page: Page, n: number): Promise<void> {
  for (let i = 1; i <= n; i++) {
    const mensagem = `Troca recusada (${i})`;
    const recusar = (r: Route) => (r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ statusCode: 500, message: mensagem }) }) : r.continue());
    await page.route(TROCA, recusar);
    try {
      await page.locator('button[title="Trocar unidade ou papel"]').filter({ visible: true }).first().click();
      const dialogo = page.getByRole('dialog');
      await dialogo.waitFor();
      await dialogo
        .locator('button:not([disabled])')
        .filter({ hasText: /UPA|Hospital|Farmácia/ })
        .first()
        .click();
      await cartao(page, mensagem).waitFor(ESPERA);
      await dialogo.getByRole('button', { name: 'Fechar', exact: true }).click();
      await dialogo.waitFor({ state: 'detached' });
    } finally {
      await page.unroute(TROCA, recusar);
    }
  }
  await domParado(page);
}

/**
 * Anda pela tela com o Tab, do começo de #conteudo até sair dele (a pilha vem depois), e devolve quantos controles
 * receberam o foco e os que ficaram com o meio sob um cartão de aviso (WCAG 2.4.11).
 */
async function andarComTab(page: Page, maximo = 250): Promise<{ passos: number; cobertos: string[] }> {
  const meioCoberto = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || el.closest('[data-avisos]') || !el.closest('#conteudo')) return null;
      const r = el.getBoundingClientRect();
      const coberto = !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-avisos]');
      const nome = (el.getAttribute('aria-label') ?? el.textContent ?? el.id).replace(/\s+/g, ' ').trim().slice(0, 60);
      return { coberto, texto: `${nome} <${el.tagName.toLowerCase()}> (${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}×${Math.round(r.height)})` };
    });
  await rolar(page, 'topo');
  await page.locator('#conteudo').focus();
  const cobertos: string[] = [];
  let passos = 0;
  for (; passos < maximo; passos++) {
    await page.keyboard.press('Tab');
    // A rolagem até o foco e a folga da pilha, medida de novo no quadro seguinte ao da rolagem.
    await page.evaluate(() => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))));
    const f = await meioCoberto();
    if (!f) break;
    if (!f.coberto) continue;
    // Coberto: só conta com a tela parada (a pilha pode estar a caminho do lugar novo).
    await domParado(page);
    if ((await meioCoberto())?.coberto) cobertos.push(f.texto);
  }
  return { passos, cobertos };
}

const cartao = (page: Page, texto: string) => page.locator(CARTAO, { hasText: texto });
/**
 * O × do cartão pelo seletor estável, e não pelo papel: com uma camada modal aberta, o Radix esconde do leitor de tela
 * o resto da página (aria-hidden), a pilha junto (o anunciador fala o aviso, e o Esc o fecha).
 */
const fecharDoCartao = (c: Locator) => c.locator('button[aria-label="Fechar o aviso"]');
const quantosAvisos = (page: Page) => page.locator(CARTAO).count();
const botaoDoLote = (page: Page) => page.getByRole('button', { name: /^Registrar chegada \(\d+\)$/ });

async function abrirGerar(page: Page, amb: Ambiente, agendaId: string, nome: string): Promise<void> {
  await abrir(page, amb, '/atendimentos/gerar', '#gerar-agenda');
  await page.selectOption('#gerar-agenda', agendaId);
  await esperarTela(page, `#conteudo >> text=${nome}`);
}

/** Marca a linha (Espaço na caixa) para o lote. */
async function escolher(page: Page, a: Agendado): Promise<void> {
  await teclar(page, page.getByRole('checkbox', { name: new RegExp(`^Selecionar ${a.pessoa.nome},`) }), 'Space');
  await botaoDoLote(page).waitFor();
}

describe('avisos no navegador', () => {
  let amb: Ambiente;
  let agenda: { id: string; nome: string };
  /** Os agendados das falhas simuladas (o pedido não chega à API: continuam a chegar). */
  let falhas: [Agendado, Agendado];
  /** O agendado da chegada de verdade (o sucesso). */
  let sucesso: Agendado;
  let encaminhamento: { id: string; protocolo: string };
  /** O registro que espera a validação (a Validação aberta com três erros; ninguém valida). */
  let registro: string;
  /** A lista longa do Gerar atendimentos (14 a chegar): a barra fica presa no fim da janela, e a página rola. */
  let longa: { id: string; nome: string };
  const longos: Agendado[] = [];
  beforeAll(async () => {
    amb = await subirAmbiente('aviso');
    const d = new Dados(amb, 4);
    agenda = await d.agenda('Clínica médica dos avisos');
    const [alice, breno, cecilia, dario, elisa] = await d.pessoas(['Alice', 'Breno', 'Cecilia', 'Dario', 'Elisa']);
    falhas = [await d.marcar(agenda.id, alice!, '08:00'), await d.marcar(agenda.id, breno!, '08:30')];
    sucesso = await d.marcar(agenda.id, cecilia!, '09:00');
    encaminhamento = await d.encaminhar(await d.avulso(dario!), await d.destinoExterno());
    registro = await d.paraValidacao(await d.avulso(elisa!));
    longa = await d.agenda('Clínica médica da lista longa');
    const nomes = ['Fausto', 'Gabriela', 'Heloisa', 'Igor', 'Joana', 'Kleber', 'Luana', 'Mateus', 'Nadia', 'Otavio', 'Paula', 'Quirino', 'Renata', 'Silvio'];
    for (const [i, p] of (await d.pessoas(nomes)).entries()) longos.push(await d.marcar(longa.id, p, `${String(7 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`));
  });
  afterAll(async () => {
    await amb?.fechar();
  });

  describe('o erro do lote e o sucesso da chegada no Gerar atendimentos (1366×860, relógio instalado)', () => {
    let ctx: BrowserContext;
    let page: Page;
    beforeAll(async () => {
      ctx = await novoContexto(amb, 'desktop', { papel: 'recepcao', relogio: 'instalado' });
      page = await ctx.newPage();
      await abrirGerar(page, amb, agenda.id, falhas[0].pessoa.nome);
      await escolher(page, falhas[0]);
    });
    afterAll(async () => {
      await ctx?.close();
    });

    it('o erro é anunciado uma vez, com prioridade, fora de região viva e sem tirar o foco; 60 s depois continua à vista', async () => {
      // Tudo o que os anunciadores falam, do Enter até um minuto depois (o "uma vez" vale para o intervalo inteiro).
      await page.evaluate(() => {
        const falas: string[] = [];
        (window as unknown as { falasDosAnunciadores: string[] }).falasDosAnunciadores = falas;
        for (const anunciador of document.querySelectorAll<HTMLElement>('[data-anunciador]')) {
          new MutationObserver((mudancas) => {
            for (const m of mudancas) {
              const textos = m.type === 'characterData' ? [m.target.textContent ?? ''] : [...m.addedNodes].map((n) => n.textContent ?? '');
              for (const t of textos) if (t.trim()) falas.push(`${anunciador.dataset.anunciador}: ${t}`);
            }
          }).observe(anunciador, { childList: true, subtree: true, characterData: true });
        }
      });
      const falas = () => page.evaluate(() => (window as unknown as { falasDosAnunciadores: string[] }).falasDosAnunciadores);
      const s = await segurar(page, CHEGADAS);
      await teclar(page, botaoDoLote(page));
      await s.chegou;
      // O foco enquanto o pedido está em voo, com a tela parada: o botão ocupado (aria-busy) não fica desabilitado, e o
      // foco não sai dele (desabilitado, o Chromium o mandava para o corpo da página).
      await domParado(page);
      const antes = await focoAtual(page);
      expect(antes).toMatchObject({ corpo: false, tag: 'button', nome: 'Registrar chegada (1)' });
      expect(await botaoDoLote(page).getAttribute('aria-busy')).toBe('true');
      // O relógio para: o anúncio (1 s) e o prazo ficam onde estão até o teste andar com ele.
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      try {
        await s.responder(500, 'Falha simulada do lote');
        await cartao(page, 'Falha simulada do lote').waitFor();
        expect(await quantosAvisos(page)).toBe(1);
        expect(await page.locator(`${CARTAO}[data-tipo="error"]`).count()).toBe(1);
        expect(await anunciadores(page)).toEqual({ educado: [], assertivo: ['Erro: Falha simulada do lote'] });
        // Nenhum ancestral do cartão é região viva: a leitura em modo de navegação não repete o aviso.
        const regiao = await page.locator(CARTAO).evaluate((li) => {
          for (let el: Element | null = li; el; el = el.parentElement) {
            const viva = el.getAttribute('aria-live');
            if ((viva && viva !== 'off') || ['status', 'alert', 'log', 'marquee', 'timer'].includes(el.getAttribute('role') ?? '')) return el.outerHTML.slice(0, 120);
          }
          return null;
        });
        expect(regiao).toBeNull();
        // O foco fica no botão que enviou, já livre (o aviso não o puxa, e a recusa não o perde). Sem domParado com o
        // relógio parado (ele conta o tempo pelo relógio da página): espera o botão sair do ocupado.
        await expect.poll(() => botaoDoLote(page).getAttribute('aria-busy'), ESPERA).toBeNull();
        expect(await focoAtual(page)).toEqual(antes);
        expect(await page.evaluate(() => !!document.activeElement?.closest('[data-avisos]'))).toBe(false);
        await page.clock.runFor(60_000);
        expect(await quantosAvisos(page)).toBe(1);
        expect(await anunciadores(page)).toEqual({ educado: [], assertivo: [] });
        // Do Enter até aqui, uma fala só.
        expect(await falas()).toEqual(['assertivo: Erro: Falha simulada do lote']);
      } finally {
        await page.clock.resume();
      }
    });

    it('a pilha não cobre a barra do rodapé nem as linhas acima dela (a lista curta: a barra fica no meio da janela)', async () => {
      // O erro do teste anterior continua à vista (sem ele, a conta não provaria nada).
      expect(await quantosAvisos(page)).toBe(1);
      expect(await pontosCobertos(botaoDoLote(page))).toEqual([]);
      expect(await rodapeLivre(page, botaoDoLote(page).locator('xpath=../..'))).toEqual([]);
      // Um aviso cabe embaixo dos botões da barra: a pilha não sobe e não cobre o "Chegada" da última linha.
      expect(await controlesCobertos(page)).toEqual([]);
    });

    it('o axe não acha problema na pilha com o erro à vista (nome do botão, contraste, tamanho do alvo)', async () => {
      const v = await varrer(page, [], PILHA);
      expect(v.violacoes).toEqual([]);
      expect(v.incompletas.filter((r) => ['button-name', 'color-contrast', 'target-size'].includes(r))).toEqual([]);
      expect(await fecharDoCartao(page.locator(CARTAO)).getAttribute('title')).toBe('Fechar (Esc)');
    });

    it('o Esc na página (fora das camadas) fecha o aviso', async () => {
      await botaoDoLote(page).focus();
      await page.keyboard.press('Escape');
      await expect.poll(() => quantosAvisos(page), ESPERA).toBe(0);
    });

    it('o × pelo teclado fecha o aviso e devolve o foco ao botão que enviou', async () => {
      await falhar(page, CHEGADAS, 500, 'Falha simulada de novo');
      await teclar(page, botaoDoLote(page));
      await cartao(page, 'Falha simulada de novo').waitFor();
      await teclar(page, fecharDoCartao(page.locator(CARTAO)));
      await expect.poll(() => quantosAvisos(page), ESPERA).toBe(0);
      const f = await esperarFoco(page, { seletor: 'button', texto: 'Registrar chegada (1)' });
      expect(f.corpo).toBe(false);
    });

    it('a recusa da chegada da linha: o botão da linha fica ocupado com o foco, e o foco não vai ao corpo da página', async () => {
      const rotulo = `Registrar a chegada de ${falhas[1].pessoa.nome}`;
      const linha = page.getByRole('button', { name: rotulo, exact: true });
      const s = await segurar(page, CHEGADAS);
      await teclar(page, linha);
      await s.chegou;
      await domParado(page);
      expect(await focoAtual(page)).toMatchObject({ corpo: false, tag: 'button', nome: rotulo });
      expect(await linha.getAttribute('aria-busy')).toBe('true');
      await s.responder(500, 'Falha simulada da linha');
      await cartao(page, 'Falha simulada da linha').waitFor();
      await domParado(page);
      expect(await focoAtual(page)).toMatchObject({ corpo: false, tag: 'button', nome: rotulo });
      expect(await linha.getAttribute('aria-busy')).toBeNull();
      await page.keyboard.press('Escape');
      await expect.poll(() => quantosAvisos(page), ESPERA).toBe(0);
    });

    it('o sucesso sai sozinho em cerca de 5 s, mas não com o ponteiro em cima, e é anunciado sem prioridade; ao lado de um erro, o axe não acha problema', async () => {
      const nome = sucesso.pessoa.nome;
      // Um erro à vista ao lado do sucesso (o estado "um erro e um sucesso à vista").
      await falhar(page, CHEGADAS, 500, 'Erro ao lado do sucesso');
      await teclar(page, botaoDoLote(page));
      await cartao(page, 'Erro ao lado do sucesso').waitFor();
      // O anúncio do erro sai em 1 s (com o relógio andando); depois o relógio para.
      await expect.poll(() => anunciadores(page), ESPERA).toEqual({ educado: [], assertivo: [] });
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      try {
        await teclar(page, page.getByRole('button', { name: `Registrar a chegada de ${nome}`, exact: true }));
        const ok = page.locator(`${CARTAO}[data-tipo="success"]`);
        await ok.waitFor();
        const a = await anunciadores(page);
        expect(a.assertivo).toEqual([]);
        expect(a.educado).toHaveLength(1);
        expect(a.educado[0]).toMatch(new RegExp(`^Concluído: .*${nome}`));
        await page.clock.runFor(4_000);
        expect(await ok.count()).toBe(1);
        // Com o ponteiro em cima, o prazo para.
        await ok.hover();
        await page.clock.runFor(10_000);
        expect(await ok.count()).toBe(1);
        // O erro e o sucesso à vista (o ponteiro segura o sucesso): o axe na pilha, com o relógio andando.
        await page.clock.resume();
        expect(await quantosAvisos(page)).toBe(2);
        const v = await varrer(page, [], PILHA);
        expect(v.violacoes).toEqual([]);
        expect(v.incompletas.filter((r) => ['button-name', 'color-contrast', 'target-size'].includes(r))).toEqual([]);
        expect(await ok.count()).toBe(1);
        await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
        await page.mouse.move(5, 5);
        await page.clock.runFor(1_500);
        expect(await ok.count()).toBe(0);
        // O erro fica (só sai pelo × ou pelo Esc).
        expect(await cartao(page, 'Erro ao lado do sucesso').count()).toBe(1);
      } finally {
        await page.clock.resume();
      }
    });
  });

  describe('o Esc em dois passos e o × com a camada aberta', () => {
    /**
     * Um aviso de antes da camada e outro que chega depois de ela abrir (a resposta do pedido em voo): o × do de antes,
     * com os dois à vista, não fecha a camada; o 1º Esc fecha o de depois de abrir; o 2º fecha a camada.
     */
    async function doisPassos(page: Page, nome: string, abrirCamada: () => Promise<void>): Promise<void> {
      const deAntes = `Antes da camada (${nome})`;
      const deDepois = `Depois de abrir (${nome})`;
      await falhar(page, CHEGADAS, 500, deAntes);
      await teclar(page, botaoDoLote(page));
      await cartao(page, deAntes).waitFor();
      const s = await segurar(page, CHEGADAS);
      await teclar(page, botaoDoLote(page));
      await s.chegou;
      await abrirCamada();
      const camada = page.getByRole('dialog');
      await camada.waitFor();
      await s.responder(500, deDepois);
      await cartao(page, deDepois).waitFor();
      expect(await quantosAvisos(page)).toBe(2);
      await fecharDoCartao(cartao(page, deAntes)).click();
      await expect.poll(() => quantosAvisos(page), ESPERA).toBe(1);
      await domParado(page);
      expect(await camada.count()).toBe(1);
      await page.keyboard.press('Escape');
      await expect.poll(() => quantosAvisos(page), ESPERA).toBe(0);
      await domParado(page);
      expect(await camada.count()).toBe(1);
      await page.keyboard.press('Escape');
      await expect.poll(() => camada.count(), ESPERA).toBe(0);
    }

    const CAMADAS: { nome: string; viewport: NomeViewport; gatilho: (page: Page) => Locator }[] = [
      { nome: 'busca global', viewport: 'desktop', gatilho: (page) => page.getByRole('button', { name: 'Buscar pessoas e telas, Ctrl K' }) },
      { nome: 'POPs', viewport: 'desktop', gatilho: (page) => page.getByRole('button', { name: 'Procedimentos operacionais (POPs)' }) },
      { nome: 'troca de lotação', viewport: 'desktop', gatilho: (page) => page.locator('button[title="Trocar unidade ou papel"]') },
      { nome: 'menu do tablet', viewport: 'tablet-em-pe', gatilho: (page) => page.getByRole('button', { name: 'Abrir menu' }) },
    ];
    for (const c of CAMADAS) {
      it(`${c.nome} (${c.viewport})`, async () => {
        const ctx = await novoContexto(amb, c.viewport, { papel: 'recepcao' });
        try {
          const page = await ctx.newPage();
          await abrirGerar(page, amb, agenda.id, falhas[0].pessoa.nome);
          await escolher(page, falhas[0]);
          await doisPassos(page, c.nome, () => teclar(page, c.gatilho(page)));
        } finally {
          await ctx.close();
        }
      });
    }
  });

  describe('o Marcar e a gaveta do encaminhamento', () => {
    const rotaDoDia = () => `/agenda?agenda=${agenda.id}&data=${amb.hoje}&visao=dia`;

    /** Dois erros da chegada pela agenda (antes de abrir o Marcar) e o Marcar aberto pelo teclado. */
    async function marcarComDoisAvisos(page: Page): Promise<Locator> {
      await abrir(page, amb, rotaDoDia(), `#conteudo >> text=${falhas[0].pessoa.nome}`);
      for (const [i, a] of falhas.entries()) {
        await falhar(page, `**/omnisaude/api/agenda/agendamentos/${a.id}/chegada`, 500, `Chegada não registrada (${i + 1})`);
        await teclar(page, page.getByRole('button', { name: new RegExp(`^Registrar chegada de ${a.pessoa.nome},`) }));
        await cartao(page, `Chegada não registrada (${i + 1})`).waitFor();
      }
      await teclar(page, page.locator('#ag-novo'));
      const dialogo = page.getByRole('dialog');
      await dialogo.waitFor();
      await domParado(page);
      return dialogo;
    }

    it('Marcar (1366×860): a pilha não cobre o rodapé; o × não fecha o diálogo; o Esc fecha o diálogo antes do aviso de antes', async () => {
      const ctx = await novoContexto(amb, 'desktop', { papel: 'recepcao' });
      try {
        const page = await ctx.newPage();
        const dialogo = await marcarComDoisAvisos(page);
        const marcar = dialogo.getByRole('button', { name: 'Marcar', exact: true });
        expect(await pontosCobertos(marcar)).toEqual([]);
        expect(await rodapeLivre(page, marcar.locator('xpath=..'))).toEqual([]);
        await fecharDoCartao(cartao(page, 'Chegada não registrada (1)')).click();
        await expect.poll(() => quantosAvisos(page), ESPERA).toBe(1);
        await domParado(page);
        expect(await dialogo.count()).toBe(1);
        // O aviso que ficou é de antes do diálogo: o 1º Esc fecha o diálogo, e o aviso fica; o 2º fecha o aviso.
        await page.keyboard.press('Escape');
        await expect.poll(() => dialogo.count(), ESPERA).toBe(0);
        expect(await quantosAvisos(page)).toBe(1);
        await page.keyboard.press('Escape');
        await expect.poll(() => quantosAvisos(page), ESPERA).toBe(0);
      } finally {
        await ctx.close();
      }
    });

    for (const tamanho of [
      { width: 1280, height: 720 },
      { width: 1366, height: 768 },
      { width: 390, height: 844 },
    ]) {
      it(`Marcar (${tamanho.width}×${tamanho.height}): com dois avisos, nenhum ponto do rodapé do diálogo fica coberto`, async () => {
        const ctx = await novoContexto(amb, tamanho.width < 768 ? 'tablet-em-pe' : 'desktop', { papel: 'recepcao', tamanho });
        try {
          const page = await ctx.newPage();
          const dialogo = await marcarComDoisAvisos(page);
          const marcar = dialogo.getByRole('button', { name: 'Marcar', exact: true });
          expect(await quantosAvisos(page)).toBe(2);
          expect(await pontosCobertos(marcar)).toEqual([]);
          expect(await rodapeLivre(page, marcar.locator('xpath=..'))).toEqual([]);
        } finally {
          await ctx.close();
        }
      });
    }

    it('gaveta do encaminhamento (1366×860): os erros da guia não cobrem o rodapé; o × não fecha a gaveta; o 1º Esc fecha o aviso e o 2º, a gaveta', async () => {
      const ctx = await novoContexto(amb, 'desktop', { papel: 'recepcao' });
      try {
        const page = await ctx.newPage();
        const abrirGaveta = page.locator(`button[aria-label^="Abrir o encaminhamento ${encaminhamento.protocolo}"]`);
        await abrir(page, amb, '/encaminhamentos', `button[aria-label^="Abrir o encaminhamento ${encaminhamento.protocolo}"]`);
        await teclar(page, abrirGaveta);
        const gaveta = page.getByRole('dialog');
        await esperarTela(page, '#detalhe-guia');
        const guia = page.locator('#detalhe-guia');
        for (const i of [1, 2]) {
          await falhar(page, `**/omnisaude/api/encaminhamentos/${encaminhamento.id}/guia`, 500, `Guia não gerada (${i})`);
          await teclar(page, guia);
          await cartao(page, `Guia não gerada (${i})`).waitFor();
        }
        await domParado(page);
        expect(await pontosCobertos(guia)).toEqual([]);
        // O rodapé inteiro da gaveta (o botão da guia fica à esquerda, longe da pilha, que fica à direita).
        expect(await rodapeLivre(page, guia.locator('xpath=../..'))).toEqual([]);
        await fecharDoCartao(cartao(page, 'Guia não gerada (1)')).click();
        await expect.poll(() => quantosAvisos(page), ESPERA).toBe(1);
        await domParado(page);
        expect(await gaveta.count()).toBe(1);
        await page.keyboard.press('Escape');
        await expect.poll(() => quantosAvisos(page), ESPERA).toBe(0);
        await domParado(page);
        expect(await gaveta.count()).toBe(1);
        await page.keyboard.press('Escape');
        await expect.poll(() => gaveta.count(), ESPERA).toBe(0);
      } finally {
        await ctx.close();
      }
    });
  });

  describe('três erros à vista: a pilha não cobre o rodapé das cinco telas (1366×860 e 768×1024) nem o foco pelo Tab', () => {
    /** Cada tela com rodapé: como abrir, como dar três erros nela e o rodapé (a barra da página ou o da camada). */
    interface TelaComRodape {
      nome: string;
      papel: 'recepcao' | 'medica' | 'gestora';
      /** A barra presa no fim da página (a página rola; o rodapé da gaveta, não). */
      daPagina: boolean;
      abrir(page: Page, viewport: NomeViewport): Promise<void>;
      tresErros(page: Page): Promise<void>;
      rodape(page: Page): Locator;
    }
    const TELAS: TelaComRodape[] = [
      {
        nome: 'Gerar atendimentos',
        papel: 'recepcao',
        daPagina: true,
        abrir: async (page) => {
          await abrirGerar(page, amb, agenda.id, falhas[0].pessoa.nome);
          await escolher(page, falhas[0]);
        },
        tresErros: async (page) => {
          for (const i of [1, 2, 3]) {
            await falhar(page, CHEGADAS, 500, `Lote recusado (${i})`);
            await teclar(page, botaoDoLote(page));
            await cartao(page, `Lote recusado (${i})`).waitFor();
          }
        },
        rodape: (page) => botaoDoLote(page).locator('xpath=../..'),
      },
      {
        nome: 'Validação',
        papel: 'medica',
        daPagina: true,
        abrir: async (page, viewport) => {
          await abrir(page, amb, '/atendimentos/validacao', `#fila-${registro}`);
          // No tablet, a fila vem antes, e o Enter abre a conferência.
          if (viewport !== 'desktop') await teclar(page, page.locator(`#fila-${registro}`));
          await esperarTela(page, '#val-assessment');
        },
        tresErros: (page) => errosPelaTroca(page, 3),
        rodape: (page) => page.getByRole('button', { name: 'Validar e assinar', exact: true }).locator('xpath=..'),
      },
      {
        nome: 'editor da grade',
        papel: 'gestora',
        daPagina: true,
        abrir: (page) => abrir(page, amb, '/agenda/gerar?editor=nova', '#conteudo h1'),
        tresErros: (page) => errosPelaTroca(page, 3),
        rodape: (page) => page.locator('#conteudo .sticky.bottom-0', { has: page.getByRole('button', { name: 'Cancelar', exact: true }) }).last(),
      },
      {
        nome: 'construtor',
        papel: 'gestora',
        daPagina: true,
        abrir: async (page) => {
          await abrir(page, amb, '/relatorios', '#fixo-abrir-AG02');
          await page.getByRole('tab', { name: 'Relatórios Personalizados' }).click();
          await page.getByRole('button', { name: 'Novo relatório' }).click();
          await esperarTela(page, '#construtor-fonte');
          await page
            .getByRole('radio', { name: /^Agendamentos/ })
            .first()
            .check();
          await esperarTela(page, '#conteudo .sticky.bottom-0');
        },
        tresErros: (page) => errosPelaTroca(page, 3),
        rodape: (page) =>
          page
            .getByRole('button', { name: /Gerar prévia/ })
            .first()
            .locator('xpath=../..'),
      },
      {
        nome: 'gaveta do encaminhamento',
        papel: 'recepcao',
        daPagina: false,
        abrir: async (page) => {
          const abrirGaveta = `button[aria-label^="Abrir o encaminhamento ${encaminhamento.protocolo}"]`;
          await abrir(page, amb, '/encaminhamentos', abrirGaveta);
          await teclar(page, page.locator(abrirGaveta));
          await esperarTela(page, '#detalhe-guia');
        },
        tresErros: async (page) => {
          for (const i of [1, 2, 3]) {
            await falhar(page, `**/omnisaude/api/encaminhamentos/${encaminhamento.id}/guia`, 500, `Guia recusada (${i})`);
            await teclar(page, page.locator('#detalhe-guia'));
            await cartao(page, `Guia recusada (${i})`).waitFor();
          }
        },
        rodape: (page) => page.locator('#detalhe-guia').locator('xpath=../..'),
      },
    ];

    for (const viewport of ['desktop', 'tablet-em-pe'] as NomeViewport[]) {
      for (const tela of TELAS) {
        it(`${tela.nome} (${viewport})`, async () => {
          const ctx = await novoContexto(amb, viewport, { papel: tela.papel });
          try {
            const page = await ctx.newPage();
            await tela.abrir(page, viewport);
            await tela.tresErros(page);
            await domParado(page);
            expect(await quantosAvisos(page)).toBe(3);
            for (const onde of ['topo', 'fim'] as const) {
              if (tela.daPagina) await rolar(page, onde);
              expect(await rodapeLivre(page, tela.rodape(page)), `${tela.nome}, ${viewport}, ${onde}`).toEqual([]);
            }
            // No fim da rolagem, a barra sobe acima do espaço da pilha (--avisos-sobre-a-pagina) e a pilha cabe embaixo
            // dela: nenhum controle fica sob os avisos.
            if (tela.daPagina) expect(await controlesCobertos(page)).toEqual([]);
          } finally {
            await ctx.close();
          }
        });
      }
    }

    /**
     * O Tab pela tela com três erros à vista (1366×860, onde a pilha sobe sobre a página): a folga da rolagem leva a
     * pilha erguida, e o fim da página ganha a altura dela (agenda/hooks.ts, rolagemDaBarra e avisosSobreAPagina). Na
     * lista longa e no editor, a barra fica presa no fim da janela; na curta, no meio dela, onde a página acaba.
     */
    const PELO_TAB: { nome: string; papel: 'recepcao' | 'gestora'; abrir(page: Page): Promise<void>; tresErros(page: Page): Promise<void>; passos: number }[] = [
      { nome: 'Gerar atendimentos, lista curta', papel: 'recepcao', abrir: (page) => TELAS[0]!.abrir(page, 'desktop'), tresErros: (page) => TELAS[0]!.tresErros(page), passos: 15 },
      {
        nome: 'Gerar atendimentos, lista longa',
        papel: 'recepcao',
        abrir: async (page) => {
          await abrirGerar(page, amb, longa.id, longos[0]!.pessoa.nome);
          await escolher(page, longos[0]!);
        },
        tresErros: (page) => TELAS[0]!.tresErros(page),
        passos: 40,
      },
      { nome: 'editor da grade', papel: 'gestora', abrir: (page) => TELAS[2]!.abrir(page, 'desktop'), tresErros: (page) => errosPelaTroca(page, 3), passos: 20 },
    ];
    for (const caso of PELO_TAB) {
      it(`o foco pelo Tab não fica sob a pilha: ${caso.nome} (desktop)`, async () => {
        const ctx = await novoContexto(amb, 'desktop', { papel: caso.papel });
        try {
          const page = await ctx.newPage();
          await caso.abrir(page);
          await caso.tresErros(page);
          expect(await quantosAvisos(page)).toBe(3);
          const { passos, cobertos } = await andarComTab(page);
          // A volta inteira pela tela (sem ela, "nenhum coberto" não provaria nada).
          expect(passos).toBeGreaterThan(caso.passos);
          expect(cobertos).toEqual([]);
        } finally {
          await ctx.close();
        }
      });
    }
  });

  describe('a sessão: a saída e o 401 com um pedido em voo', () => {
    let ctx: BrowserContext;
    beforeAll(async () => {
      ctx = await novoContexto(amb, 'desktop', { papel: 'recepcao' });
    });
    afterAll(async () => {
      await ctx?.close();
    });

    it('a saída com o pedido em voo: a resposta que chega depois não deixa aviso na tela de entrada', async () => {
      const page = await ctx.newPage();
      await abrirGerar(page, amb, agenda.id, falhas[0].pessoa.nome);
      await escolher(page, falhas[0]);
      const s = await segurar(page, CHEGADAS);
      await teclar(page, botaoDoLote(page));
      await s.chegou;
      await teclar(page, page.getByRole('button', { name: 'Sair', exact: true }));
      await page.waitForURL(/\/login\/?$/);
      await esperarTela(page, '#cpf');
      await s.responder(500, 'Resposta depois da saída');
      await domParado(page);
      expect(await page.locator('[data-avisos]').count()).toBe(0);
      expect(await anunciadores(page)).toEqual({ educado: [], assertivo: [] });
    });

    it('o 401 da sessão aberta não deixa aviso na tela de entrada; a sessão nova, sem recarregar a página, avisa de novo', async () => {
      // Outra aba: a sessão entra de novo pelo token da suíte (o sessionStorage é de cada aba).
      const page = await ctx.newPage();
      await abrirGerar(page, amb, agenda.id, falhas[0].pessoa.nome);
      await escolher(page, falhas[0]);
      await falhar(page, CHEGADAS, 401, 'Sessão expirada');
      await teclar(page, botaoDoLote(page));
      await page.waitForURL(/\/login\/?$/);
      await esperarTela(page, '#cpf');
      await domParado(page);
      expect(await page.locator('[data-avisos]').count()).toBe(0);
      expect(await anunciadores(page)).toEqual({ educado: [], assertivo: [] });
      // A mesma página (a pilha que encerrou a sessão anterior): entrar pela tela e chegar ao Gerar pelo menu.
      await entrarPelaTela(page, amb, 'recepcao');
      await page.locator('nav').getByRole('link', { name: 'Gerar atendimentos', exact: true }).first().click();
      await page.waitForURL(/\/atendimentos\/gerar\/?/);
      await esperarTela(page, '#gerar-agenda');
      await page.selectOption('#gerar-agenda', agenda.id);
      await esperarTela(page, `#conteudo >> text=${falhas[0].pessoa.nome}`);
      await escolher(page, falhas[0]);
      await falhar(page, CHEGADAS, 500, 'Erro na sessão nova');
      await teclar(page, botaoDoLote(page));
      await cartao(page, 'Erro na sessão nova').waitFor(ESPERA);
      expect(await quantosAvisos(page)).toBe(1);
    });
  });
});
