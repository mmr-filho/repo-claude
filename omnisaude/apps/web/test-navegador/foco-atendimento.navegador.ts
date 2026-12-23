import type { BrowserContext, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Dados, type Agendado } from './dados';
import { abrir, esperarFoco, esperarTela, novoContexto, subirAmbiente, teclar, type AlvoDoFoco, type Ambiente, type NomeViewport } from './navegador';

/**
 * O foco depois das ações feitas pelo teclado no Gerar atendimentos e na Validação (PENDENCIAS: "Ter teste de navegador
 * para o foco do Gerar atendimentos e da Validação"), lido no document.activeElement em 1366×860 (a tabela e a fila ao
 * lado da conferência) e 768×1024 (os cartões e a fila no lugar da conferência). A regra (docs/ATENDIMENTO.md, 8.2 e
 * 8.3): depois do lote, o título do resultado; depois de uma ação da linha, o primeiro botão que a linha ainda tem (ou
 * o título da lista, se ela saiu do filtro); na Validação, o próximo registro aberto ou, sem próximo, o título
 * "Aguardando". Nunca o corpo da página.
 */

const VIEWPORTS: readonly NomeViewport[] = ['desktop', 'tablet-em-pe'];

/** As linhas do Gerar atendimentos de cada viewport (horários que não se repetem na agenda da suíte). */
interface Linhas {
  chegada: Agendado;
  lote: [Agendado, Agendado];
  desfazer: Agendado;
  tardia: Agendado;
  saiDoFiltro: Agendado;
}
const ROTEIRO: Partial<Record<NomeViewport, { nomes: string[]; horas: string[]; fila: string[] }>> = {
  desktop: { nomes: ['Abel', 'Bruna', 'Caio', 'Dalva', 'Edson', 'Fausto'], horas: ['07:00', '07:30', '08:00', '08:30', '09:00', '09:30'], fila: ['Mirela', 'Nilo', 'Otavio'] },
  'tablet-em-pe': { nomes: ['Gilda', 'Hugo', 'Ivone', 'Joel', 'Kleber', 'Lurdes'], horas: ['10:00', '10:30', '11:00', '11:30', '12:00', '12:30'], fila: ['Paula', 'Quiteria', 'Rui'] },
};

/** O primeiro botão que a linha tem agora (a regra de alvoDoFoco), e não um botão qualquer dela. */
const primeiroBotaoDaLinha = (a: Agendado): AlvoDoFoco => ({ seletor: `[data-acoes-de="${a.id}"] > button:first-child:not(:disabled)` });

describe('foco no atendimento (pelo teclado)', () => {
  let amb: Ambiente;
  let d: Dados;
  let agenda: { id: string; nome: string };
  const linhas = new Map<NomeViewport, Linhas>();
  beforeAll(async () => {
    amb = await subirAmbiente('focoatd');
    d = new Dados(amb, 3);
    agenda = await d.agenda('Clínica médica do foco do atendimento');
    for (const v of VIEWPORTS) {
      const { nomes, horas } = ROTEIRO[v]!;
      const pessoas = await d.pessoas(nomes);
      const marcados: Agendado[] = [];
      for (const [i, p] of pessoas.entries()) marcados.push(await d.marcar(agenda.id, p, horas[i]!));
      const [chegada, lote1, lote2, desfazer, tardia, saiDoFiltro] = marcados as [Agendado, Agendado, Agendado, Agendado, Agendado, Agendado];
      await d.chegada(desfazer);
      await d.falta(tardia);
      await d.chegada(saiDoFiltro);
      linhas.set(v, { chegada, lote: [lote1, lote2], desfazer, tardia, saiDoFiltro });
    }
  });
  afterAll(async () => {
    await amb?.fechar();
  });

  for (const viewport of VIEWPORTS) {
    describe(viewport, () => {
      describe('Gerar atendimentos (recepção)', () => {
        let ctx: BrowserContext;
        let page: Page;
        let l: Linhas;
        beforeAll(async () => {
          l = linhas.get(viewport)!;
          ctx = await novoContexto(amb, viewport, { papel: 'recepcao' });
          page = await ctx.newPage();
          await abrir(page, amb, '/atendimentos/gerar', '#gerar-agenda');
          await page.selectOption('#gerar-agenda', agenda.id);
          await esperarTela(page, `#conteudo >> text=${l.chegada.pessoa.nome}`);
        });
        afterAll(async () => {
          await ctx?.close();
        });

        it('a chegada pela linha leva o foco ao primeiro botão que a linha passa a ter', async () => {
          const nome = l.chegada.pessoa.nome;
          await teclar(page, page.getByRole('button', { name: `Registrar a chegada de ${nome}`, exact: true }));
          const f = await esperarFoco(page, primeiroBotaoDaLinha(l.chegada));
          // A recepção emite o comprovante (fila.emitir): ele vem antes do Desfazer chegada.
          expect(f).toMatchObject({ corpo: false, acoesDe: l.chegada.id, nome: `Imprimir o comprovante de comparecimento de ${nome}` });
          expect(await page.getByRole('button', { name: `Registrar a chegada de ${nome}`, exact: true }).count()).toBe(0);
        });

        it('o lote de duas chegadas leva o foco ao título do resultado', async () => {
          for (const a of l.lote) await teclar(page, page.getByRole('checkbox', { name: new RegExp(`^Selecionar ${a.pessoa.nome},`) }), 'Space');
          await teclar(page, page.getByRole('button', { name: 'Registrar chegada (2)', exact: true }));
          const f = await esperarFoco(page, { seletor: 'h2#lote-resultado-titulo' });
          expect(f).toMatchObject({ corpo: false, id: 'lote-resultado-titulo', tag: 'h2' });
          // As duas chegaram: as linhas trocaram a chegada pelo Desfazer.
          for (const a of l.lote) await page.getByRole('button', { name: `Desfazer chegada de ${a.pessoa.nome}`, exact: true }).waitFor();
        });

        it('desfazer a chegada leva o foco ao primeiro botão da linha (a chegada de novo)', async () => {
          const nome = l.desfazer.pessoa.nome;
          await teclar(page, page.getByRole('button', { name: `Desfazer chegada de ${nome}`, exact: true }));
          const dialogo = page.getByRole('dialog');
          await dialogo.waitFor();
          await page.locator('#desfazer-motivo').fill('Chegada registrada na pessoa errada');
          await teclar(page, dialogo.getByRole('button', { name: 'Desfazer a chegada', exact: true }));
          const f = await esperarFoco(page, primeiroBotaoDaLinha(l.desfazer));
          expect(f).toMatchObject({ corpo: false, acoesDe: l.desfazer.id, nome: `Registrar a chegada de ${nome}` });
          expect(await page.getByRole('dialog').count()).toBe(0);
        });

        it('a chegada tardia na linha da falta leva o foco ao primeiro botão que a linha passa a ter', async () => {
          const nome = l.tardia.pessoa.nome;
          await teclar(page, page.getByRole('button', { name: `Chegada tardia de ${nome}`, exact: true }));
          const dialogo = page.getByRole('dialog');
          await dialogo.waitFor();
          await page.locator('#tardia-motivo').fill('Chegou às 12:40, depois do lançamento da falta');
          await teclar(page, dialogo.getByRole('button', { name: 'Registrar a chegada tardia', exact: true }));
          const f = await esperarFoco(page, primeiroBotaoDaLinha(l.tardia));
          expect(f).toMatchObject({ corpo: false, acoesDe: l.tardia.id, nome: `Imprimir o comprovante de comparecimento de ${nome}` });
          expect(await page.getByRole('dialog').count()).toBe(0);
        });

        it('desfazer a chegada com o filtro Presentes: a linha sai do filtro e o foco vai ao título da lista', async () => {
          const nome = l.saiDoFiltro.pessoa.nome;
          await page
            .getByRole('group', { name: 'Situação no dia' })
            .getByRole('button', { name: /^Presentes/ })
            .click();
          await esperarTela(page, `#conteudo >> text=${nome}`);
          await teclar(page, page.getByRole('button', { name: `Desfazer chegada de ${nome}`, exact: true }));
          const dialogo = page.getByRole('dialog');
          await dialogo.waitFor();
          await page.locator('#desfazer-motivo').fill('Chegada registrada no dia errado');
          await teclar(page, dialogo.getByRole('button', { name: 'Desfazer a chegada', exact: true }));
          const f = await esperarFoco(page, { seletor: 'h2.sr-only[tabindex="-1"]', texto: 'Agendados de' });
          expect(f).toMatchObject({ corpo: false, tag: 'h2' });
          expect(await page.locator(`[data-acoes-de="${l.saiDoFiltro.id}"]`).count()).toBe(0);
        });
      });

      describe('Validação (médica)', () => {
        let ctx: BrowserContext;
        let page: Page;
        let fila: { registro: string; nome: string }[];
        const larga = viewport === 'desktop';
        /** No computador, a conferência do primeiro abre sozinha; no tablet, a fila vem antes, e o Enter a abre. */
        async function abrirOPrimeiro(item: { registro: string; nome: string }) {
          await abrir(page, amb, '/atendimentos/validacao', `#fila-${item.registro}`);
          if (!larga) {
            await teclar(page, page.locator(`#fila-${item.registro}`));
            await esperarFoco(page, { seletor: 'div[tabindex="-1"]', texto: item.nome, contem: 'button[aria-keyshortcuts="D"]' });
          }
          await esperarTela(page, '#val-assessment');
        }
        beforeAll(async () => {
          // A fila da médica só tem os registros deste viewport: os do anterior já saíram (validados ou devolvidos).
          const { fila: nomes } = ROTEIRO[viewport]!;
          const pessoas = await d.pessoas(nomes.slice(0, 2));
          fila = [];
          for (const p of pessoas) fila.push({ registro: await d.paraValidacao(await d.avulso(p)), nome: p.nome });
          ctx = await novoContexto(amb, viewport, { papel: 'medica' });
          page = await ctx.newPage();
        });
        afterAll(async () => {
          await ctx?.close();
        });

        it('validar o primeiro de dois leva o foco à conferência do seguinte', async () => {
          const [primeiro, segundo] = fila as [{ registro: string; nome: string }, { registro: string; nome: string }];
          await abrirOPrimeiro(primeiro);
          await teclar(page, page.getByRole('button', { name: 'Validar e assinar', exact: true }));
          const f = await esperarFoco(page, { seletor: 'div[tabindex="-1"]', texto: segundo.nome, contem: 'button[aria-keyshortcuts="D"]' });
          expect(f.corpo).toBe(false);
          expect(await page.locator(`#fila-${primeiro.registro}`).count()).toBe(0);
        });

        it('validar o último da fila leva o foco ao título "Aguardando"', async () => {
          await esperarTela(page, '#val-assessment');
          await teclar(page, page.getByRole('button', { name: 'Validar e assinar', exact: true }));
          const f = await esperarFoco(page, { seletor: 'h2#fila-aguardando' });
          expect(f).toMatchObject({ corpo: false, id: 'fila-aguardando', tag: 'h2' });
          await page.getByText('Nenhum registro aguardando').waitFor();
        });

        it('devolver o último da fila leva o foco ao título "Aguardando"', async () => {
          const [p] = await d.pessoas([ROTEIRO[viewport]!.fila[2]!]);
          const ultimo = { registro: await d.paraValidacao(await d.avulso(p!)), nome: p!.nome };
          await abrirOPrimeiro(ultimo);
          await teclar(page, page.getByRole('button', { name: 'Devolver', exact: true }));
          const dialogo = page.getByRole('dialog');
          await dialogo.waitFor();
          await page.locator('#dev-comentario').fill('Revise a avaliação e os códigos do registro');
          await teclar(page, dialogo.getByRole('button', { name: 'Devolver', exact: true }));
          const f = await esperarFoco(page, { seletor: 'h2#fila-aguardando' });
          expect(f).toMatchObject({ corpo: false, id: 'fila-aguardando', tag: 'h2' });
          expect(await page.getByRole('dialog').count()).toBe(0);
        });
      });
    });
  }
});
