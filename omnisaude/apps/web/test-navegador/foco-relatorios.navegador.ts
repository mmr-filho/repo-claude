import type { BrowserContext, Page, Route } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Dados } from './dados';
import { abrir, domParado, esperarFoco, esperarTela, focoAtual, novoContexto, subirAmbiente, teclar, type Ambiente, type NomeViewport } from './navegador';

/**
 * O foco nos relatórios depois de cada ação feita pelo teclado (PENDENCIAS 113), lido no document.activeElement, em
 * 1366×860 e 768×1024: abrir o AG02, voltar à lista, tirar um valor escolhido, baixar o PDF (a rota segurada enquanto
 * lê o foco), excluir um modelo, a prévia recusada pela API e repetir pelo Histórico. Nunca no corpo da página.
 */

const VIEWPORTS: readonly NomeViewport[] = ['desktop', 'tablet-em-pe'];
const TITULO_DO_RELATORIO = { seletor: '#conteudo h2[tabindex="-1"]', texto: 'AG02' };

describe('foco nos relatórios (pelo teclado)', () => {
  let amb: Ambiente;
  const modelos = new Map<NomeViewport, string>();
  beforeAll(async () => {
    amb = await subirAmbiente('focorel');
    const d = new Dados(amb, 2);
    // Um agendado de hoje: o AG02 de hoje tem linha (o PDF sai com o resultado).
    const agenda = await d.agenda('Clínica médica do foco dos relatórios');
    const [pessoa] = await d.pessoas(['Lia']);
    await d.marcar(agenda.id, pessoa!, '14:00');
    await d.ag02('gestora');
    for (const v of VIEWPORTS) {
      const nome = `Modelo para excluir ${v}`;
      await d.modelo(nome);
      modelos.set(v, nome);
    }
  });
  afterAll(async () => {
    await amb?.fechar();
  });

  for (const viewport of VIEWPORTS) {
    describe(viewport, () => {
      let ctx: BrowserContext;
      let page: Page;
      beforeAll(async () => {
        ctx = await novoContexto(amb, viewport, { papel: 'gestora' });
        page = await ctx.newPage();
        // Sair do construtor com algo preenchido pergunta antes (window.confirm): a suíte confirma.
        page.on('dialog', (d) => void d.accept());
      });
      afterAll(async () => {
        await ctx?.close();
      });

      it('abrir o AG02 leva o foco ao título do relatório', async () => {
        await abrir(page, amb, '/relatorios', '#fixo-abrir-AG02');
        await teclar(page, page.locator('#fixo-abrir-AG02'));
        const f = await esperarFoco(page, TITULO_DO_RELATORIO);
        expect(f).toMatchObject({ corpo: false, tag: 'h2' });
        expect(f.nome).toContain('AG02');
      });

      it('Voltar aos relatórios leva o foco ao "Abrir" do AG02', async () => {
        await teclar(page, page.getByRole('button', { name: 'Voltar aos relatórios' }));
        const f = await esperarFoco(page, { seletor: '#fixo-abrir-AG02' });
        expect(f).toMatchObject({ corpo: false, id: 'fixo-abrir-AG02' });
      });

      it('tirar um valor escolhido deixa o foco no grupo do campo', async () => {
        await teclar(page, page.locator('#fixo-abrir-AG02'));
        await esperarFoco(page, TITULO_DO_RELATORIO);
        // A situação abre com Agendado e Confirmado escolhidos (o padrão do AG02); o "Tirar" some com o valor.
        const tirar = page.getByRole('button', { name: 'Tirar Agendado', exact: true });
        await teclar(page, tirar);
        const f = await esperarFoco(page, { seletor: '#fixo-situacao[role="group"]' });
        expect(f).toMatchObject({ corpo: false, id: 'fixo-situacao', role: 'group' });
        expect(await tirar.count()).toBe(0);
      });

      it('baixar o PDF pelo teclado: o foco fica no botão enquanto a API responde e depois', async () => {
        // O AG02 de novo, com os filtros padrão (o teste anterior tirou um valor da situação).
        await abrir(page, amb, '/relatorios', '#fixo-abrir-AG02');
        await teclar(page, page.locator('#fixo-abrir-AG02'));
        await esperarFoco(page, TITULO_DO_RELATORIO);
        await teclar(page, page.getByRole('button', { name: 'Gerar relatório' }));
        await esperarTela(page, '#conteudo [role="region"] table');
        const pdf = page.getByRole('group', { name: 'Baixar este resultado' }).getByRole('button', { name: 'Baixar em PDF' });
        let soltar: () => void = () => undefined;
        const chegou = new Promise<void>((ok) => {
          void page.route('**/omnisaude/api/relatorios/fixos/AG02/exportar', async (route: Route) => {
            ok();
            await new Promise<void>((fim) => (soltar = fim));
            await route.continue();
          });
        });
        try {
          const baixou = page.waitForEvent('download');
          await teclar(page, pdf);
          await chegou;
          // A rota segura a resposta: o botão mostra o carregando e o foco continua nele.
          await domParado(page);
          const durante = await page.evaluate(() => {
            const el = document.activeElement as HTMLElement | null;
            return { nome: el?.getAttribute('aria-label') ?? '', grupo: el?.closest('[role="group"]')?.getAttribute('aria-label') ?? '', corpo: el === document.body };
          });
          expect(durante).toEqual({ nome: 'Baixar em PDF', grupo: 'Baixar este resultado', corpo: false });
          soltar();
          const download = await baixou;
          expect(download.suggestedFilename()).toMatch(/\.pdf$/);
          await domParado(page);
          const depois = await focoAtual(page);
          expect(depois).toMatchObject({ corpo: false, tag: 'button', nome: 'Baixar em PDF' });
        } finally {
          soltar();
          await page.unroute('**/omnisaude/api/relatorios/fixos/AG02/exportar');
        }
      });

      it('excluir um modelo leva o foco ao título da lista de modelos', async () => {
        const nome = modelos.get(viewport)!;
        await abrir(page, amb, '/relatorios', '#fixo-abrir-AG02');
        await page.getByRole('tab', { name: 'Relatórios Personalizados' }).click();
        await esperarTela(page, `#conteudo >> text=${nome}`);
        await teclar(page, page.getByRole('button', { name: `Excluir ${nome}`, exact: true }));
        const dialogo = page.getByRole('dialog');
        await dialogo.waitFor();
        await teclar(page, dialogo.getByRole('button', { name: 'Excluir', exact: true }));
        const f = await esperarFoco(page, { seletor: 'h2[tabindex="-1"]', texto: 'Modelos de relatório' });
        expect(f).toMatchObject({ corpo: false, tag: 'h2', nome: 'Modelos de relatório' });
        expect(await page.getByRole('button', { name: `Excluir ${nome}`, exact: true }).count()).toBe(0);
      });

      it('a prévia recusada pela API (ESPECIFICACAO_INVALIDA) leva o foco ao resumo dos erros', async () => {
        await teclar(page, page.getByRole('button', { name: 'Novo relatório' }));
        await esperarTela(page, '#construtor-fonte');
        await page
          .getByRole('radio', { name: /^Agendamentos/ })
          .first()
          .check();
        const mensagem = 'O campo "Situação" não existe nesta fonte';
        await page.route('**/omnisaude/api/relatorios/executar', (route) =>
          route.request().method() === 'POST'
            ? route.fulfill({
                status: 400,
                contentType: 'application/json',
                body: JSON.stringify({
                  statusCode: 400,
                  code: 'ESPECIFICACAO_INVALIDA',
                  message: 'A especificação do relatório tem erros',
                  details: [{ codigo: 'CAMPO_DESCONHECIDO', caminho: 'colunas[0].campo', mensagem }],
                }),
              })
            : route.continue(),
        );
        try {
          await teclar(page, page.getByRole('button', { name: /Gerar prévia/ }).first());
          const f = await esperarFoco(page, { seletor: '[role="alert"][tabindex="-1"]', texto: mensagem });
          expect(f).toMatchObject({ corpo: false, role: 'alert' });
        } finally {
          await page.unroute('**/omnisaude/api/relatorios/executar');
        }
      });

      it('Repetir no Histórico leva o foco ao título da vista aberta, e não ao botão Histórico', async () => {
        await abrir(page, amb, '/relatorios', '#fixo-abrir-AG02');
        await teclar(page, page.getByRole('button', { name: 'Histórico', exact: true }));
        const dialogo = page.getByRole('dialog');
        await esperarTela(page, '[role="dialog"] ul[aria-label="Execuções"]');
        await teclar(page, dialogo.getByRole('button', { name: /^Repetir / }).first());
        const f = await esperarFoco(page, TITULO_DO_RELATORIO);
        expect(f).toMatchObject({ corpo: false, tag: 'h2' });
        expect(f.nome).not.toBe('Histórico');
        expect(await page.getByRole('dialog').count()).toBe(0);
      });
    });
  }
});
