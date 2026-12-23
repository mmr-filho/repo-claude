import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { candidatas, ConferenciaDasExcecoes, type Excecao } from './excecoes';
import { abrirChromium, varrer } from './navegador';

/**
 * O mecanismo das exceções do axe (excecoes.ts), que a matriz não exercita enquanto a lista está vazia: numa página
 * montada pelo teste, com botões sem nome, a exceção casa pela regra, pelo estado, pelo tamanho e pelo seletor estável
 * (element.matches na página); o nó que ela não cobre é violação nova; a exceção que não acontece num estado varrido
 * sai em sumidas(), e a matriz falha no teste final.
 */

const ROTA = '/teste (exceções)';
const CONHECIDO: Excecao = { regra: 'button-name', rota: ROTA, viewports: ['desktop'], seletor: 'button[data-conhecido]', motivo: 'teste do mecanismo', pendencia: 'Pendência de teste' };

// Os botões com 48 px (o alvo do toque, WCAG 2.5.8): a única violação que a página tem é a do nome.
const pagina = (corpo: string) =>
  `<!doctype html><html lang="pt-BR"><head><title>Teste das exceções</title><style>button { width: 48px; height: 48px; margin: 8px; }</style></head><body><main>${corpo}</main></body></html>`;

describe('exceções do axe: o casamento e a que deixa de acontecer', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await abrirChromium();
    page = await browser.newPage();
  });
  afterAll(async () => {
    await browser?.close();
  });

  it('a exceção vale só no estado e no tamanho dela', () => {
    const lista = [CONHECIDO];
    expect(candidatas(ROTA, 'desktop', lista)).toEqual([CONHECIDO]);
    expect(candidatas(ROTA, 'tablet-em-pe', lista)).toEqual([]);
    expect(candidatas('/outra rota', 'desktop', lista)).toEqual([]);
  });

  it('a exceção casa só o nó do seletor dela; o outro botão sem nome é violação nova', async () => {
    await page.setContent(pagina('<button data-conhecido></button><button id="sem-nome"></button>'));
    const c = new ConferenciaDasExcecoes([CONHECIDO]);
    const usadas = candidatas(ROTA, 'desktop', [CONHECIDO]);
    const novas = c.registrar(ROTA, 'desktop', await varrer(page, usadas), usadas);
    expect(novas, novas.join('\n')).toHaveLength(1);
    expect(novas[0]).toContain('button-name');
    expect(novas[0]).toContain('#sem-nome');
    expect(c.sumidas()).toEqual([]);
  });

  it('a regra conta: o mesmo seletor com outra regra não cobre o botão sem nome', async () => {
    await page.setContent(pagina('<button data-conhecido></button>'));
    const outraRegra: Excecao = { ...CONHECIDO, regra: 'color-contrast' };
    const c = new ConferenciaDasExcecoes([outraRegra]);
    const usadas = candidatas(ROTA, 'desktop', [outraRegra]);
    const novas = c.registrar(ROTA, 'desktop', await varrer(page, usadas), usadas);
    expect(novas, novas.join('\n')).toHaveLength(1);
    expect(novas[0]).toContain('button-name');
    // E a exceção de contraste, que não aconteceu no estado varrido, sai.
    expect(c.sumidas()).toEqual([expect.stringContaining('não acontece mais')]);
  });

  it('a exceção que deixa de acontecer num estado varrido aparece em sumidas(); num estado não varrido, não', async () => {
    await page.setContent(pagina('<button data-conhecido aria-label="Agora tem nome"></button>'));
    const c = new ConferenciaDasExcecoes([CONHECIDO]);
    expect(c.sumidas()).toEqual([]);
    const usadas = candidatas(ROTA, 'desktop', [CONHECIDO]);
    expect(c.registrar(ROTA, 'desktop', await varrer(page, usadas), usadas)).toEqual([]);
    expect(c.sumidas()).toEqual([`[desktop] ${ROTA} · button-name · button[data-conhecido]: não acontece mais; tire de excecoes.ts e feche "Pendência de teste"`]);
  });
});
