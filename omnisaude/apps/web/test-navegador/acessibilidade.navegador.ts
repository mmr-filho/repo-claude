import type { BrowserContext, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dadosDaMatriz, type DadosDaMatriz } from './dados';
import { candidatas, ConferenciaDasExcecoes } from './excecoes';
import { abrir, captura, entrarPelaTela, esperarTela, novoContexto, rolagemLateral, subirAmbiente, TODOS_OS_VIEWPORTS, varrer, type Ambiente, type NomeViewport, type Papel } from './navegador';

/**
 * A matriz de acessibilidade (critério 2 da Fase 1; PENDENCIAS 113 e 154): as telas da fase, pelos papéis do smoke da
 * publicação, nos três tamanhos (computador, tablet em pé com a gaveta do menu e tablet deitado). Cada estado é aberto
 * pelo endereço ou pelo clique (as abas, o editor da grade, as gavetas, o menu do tablet e os diálogos, que o Radix só
 * monta quando abrem), espera a tela ficar pronta e passa o axe com as regras WCAG 2.2 A e AA. Falha em toda violação
 * fora de excecoes.ts, em toda rolagem lateral da página e, no fim, em toda exceção que deixou de acontecer.
 */

interface Contexto {
  amb: Ambiente;
  d: DadosDaMatriz;
}
interface Estado {
  /** O estado na matriz (a chave das exceções): a rota e, quando é o caso, o que se abriu nela. */
  rota: string;
  /** null: sem sessão (a entrada). */
  papel: Papel | null;
  /** Os tamanhos em que o estado existe (padrão: os três). */
  viewports?: readonly NomeViewport[];
  /** Leva a página ao estado e espera a tela ficar pronta. */
  ir: (page: Page, c: Contexto) => Promise<void>;
}

const DIALOGO = '[role="dialog"]';
const ABA_ATIVA = '#conteudo [role="tabpanel"][data-state="active"]';

const naAgenda = ({ amb, d }: Contexto, visao: string) => `/agenda?agenda=${d.agenda.id}&data=${amb.hoje}&visao=${visao}`;
const doEncaminhamento = ({ d }: Contexto) => `button[aria-label^="Abrir o encaminhamento ${d.encaminhamento.protocolo}"]`;

async function dialogoDoAgendamento(page: Page, c: Contexto, acao: 'Remarcar' | 'Cancelar') {
  await abrir(page, c.amb, naAgenda(c, 'dia'), '#conteudo >> text=Davi Navegador Teste');
  await page.getByRole('button', { name: /^Ações de Davi Navegador Teste/ }).click();
  await page.getByRole('menuitem', { name: acao, exact: true }).click();
  await esperarTela(page, DIALOGO);
}

/** Gerar atendimentos só com a agenda da suíte (a carga de demonstração também tem agendados hoje). */
async function gerarDoDia(page: Page, c: Contexto) {
  await abrir(page, c.amb, '/atendimentos/gerar', '#conteudo >> text=Celia Navegador Teste');
  await page.selectOption('#gerar-agenda', c.d.agenda.id);
  await esperarTela(page, '#conteudo >> text=Celia Navegador Teste');
}

async function ag02ComResultado(page: Page, c: Contexto) {
  await abrir(page, c.amb, '/relatorios', '#fixo-abrir-AG02');
  await page.click('#fixo-abrir-AG02');
  await esperarTela(page, '#conteudo h2:has-text("AG02")');
  await page.getByRole('button', { name: 'Gerar relatório' }).click();
  await esperarTela(page, '#conteudo [role="region"] table');
}

async function personalizados(page: Page, c: Contexto) {
  await abrir(page, c.amb, '/relatorios', '#fixo-abrir-AG02');
  await page.getByRole('tab', { name: 'Relatórios Personalizados' }).click();
  await esperarTela(page, '#conteudo >> text=Agendamentos de hoje da suíte');
}

const ESTADOS: readonly Estado[] = [
  // A entrada (sem sessão): a tela de entrada e a escolha da lotação.
  { rota: '/login', papel: null, ir: (page, c) => abrir(page, c.amb, '/login', '#cpf') },
  {
    rota: '/contexto',
    papel: null,
    ir: async (page, c) => {
      await abrir(page, c.amb, '/login', '#cpf');
      await entrarPelaTela(page, c.amb, 'recepcao', { pararNoContexto: true });
      await esperarTela(page, 'main button:has-text("UBS Centro")');
    },
  },
  // A recepção.
  { rota: '/inicio', papel: 'recepcao', ir: (page, c) => abrir(page, c.amb, '/inicio', '#conteudo h1') },
  {
    rota: '/inicio (menu do tablet)',
    papel: 'recepcao',
    viewports: ['tablet-em-pe'],
    ir: async (page, c) => {
      await abrir(page, c.amb, '/inicio', '#conteudo h1');
      await page.getByRole('button', { name: 'Abrir menu' }).click();
      await esperarTela(page, DIALOGO);
    },
  },
  {
    rota: '/inicio (troca de lotação)',
    papel: 'recepcao',
    ir: async (page, c) => {
      await abrir(page, c.amb, '/inicio', '#conteudo h1');
      await page.locator('button[title="Trocar unidade ou papel"]').filter({ visible: true }).first().click();
      await esperarTela(page, DIALOGO);
    },
  },
  { rota: '/pessoas (busca)', papel: 'recepcao', ir: (page, c) => abrir(page, c.amb, `/pessoas?busca=${encodeURIComponent(c.d.ficha.nome)}`, `#conteudo a:has-text("${c.d.ficha.nome}")`) },
  {
    rota: '/pessoas/nova (envio vazio)',
    papel: 'recepcao',
    ir: async (page, c) => {
      await abrir(page, c.amb, '/pessoas/nova', '#conteudo h1');
      await page.getByRole('button', { name: 'Cadastrar pessoa' }).click();
      await esperarTela(page, '#conteudo [role="alert"]');
    },
  },
  { rota: '/paciente', papel: 'recepcao', ir: (page, c) => abrir(page, c.amb, `/paciente?id=${c.d.ficha.id}`, `#conteudo h1:has-text("${c.d.ficha.nome}")`) },
  { rota: '/agenda (dia)', papel: 'recepcao', ir: (page, c) => abrir(page, c.amb, naAgenda(c, 'dia'), '#conteudo >> text=Davi Navegador Teste') },
  { rota: '/agenda (semana)', papel: 'recepcao', ir: (page, c) => abrir(page, c.amb, naAgenda(c, 'semana'), '#ag-conteudo') },
  { rota: '/agenda (lista)', papel: 'recepcao', ir: (page, c) => abrir(page, c.amb, naAgenda(c, 'lista'), '#conteudo >> text=Davi Navegador Teste') },
  { rota: '/agenda (lista de espera)', papel: 'recepcao', ir: (page, c) => abrir(page, c.amb, naAgenda(c, 'espera'), '#conteudo >> text=Gina Navegador Teste') },
  { rota: '/agenda (absenteísmo)', papel: 'recepcao', ir: (page, c) => abrir(page, c.amb, naAgenda(c, 'absenteismo'), '#ag-conteudo') },
  {
    rota: '/agenda (Marcar)',
    papel: 'recepcao',
    ir: async (page, c) => {
      await abrir(page, c.amb, naAgenda(c, 'dia'), '#conteudo >> text=Davi Navegador Teste');
      await page.click('#ag-novo');
      await esperarTela(page, DIALOGO);
    },
  },
  {
    rota: '/agenda (Incluir na lista de espera)',
    papel: 'recepcao',
    ir: async (page, c) => {
      await abrir(page, c.amb, naAgenda(c, 'espera'), '#conteudo >> text=Gina Navegador Teste');
      await page.getByRole('button', { name: 'Incluir na lista', exact: true }).click();
      await esperarTela(page, DIALOGO);
    },
  },
  { rota: '/agenda (Remarcar)', papel: 'recepcao', ir: (page, c) => dialogoDoAgendamento(page, c, 'Remarcar') },
  { rota: '/agenda (Cancelar)', papel: 'recepcao', ir: (page, c) => dialogoDoAgendamento(page, c, 'Cancelar') },
  { rota: '/atendimentos/gerar', papel: 'recepcao', ir: gerarDoDia },
  {
    rota: '/atendimentos/gerar (Fechar o dia)',
    papel: 'recepcao',
    ir: async (page, c) => {
      await gerarDoDia(page, c);
      await page.getByRole('tab', { name: /^Fechar o dia/ }).click();
      await esperarTela(page, ABA_ATIVA);
    },
  },
  { rota: '/encaminhamentos', papel: 'recepcao', ir: (page, c) => abrir(page, c.amb, '/encaminhamentos', doEncaminhamento(c)) },
  {
    rota: '/encaminhamentos (gaveta)',
    papel: 'recepcao',
    ir: async (page, c) => {
      await abrir(page, c.amb, '/encaminhamentos', doEncaminhamento(c));
      await page.locator(doEncaminhamento(c)).filter({ visible: true }).first().click();
      await esperarTela(page, `${DIALOGO} >> text=${c.d.encaminhamento.protocolo}`);
    },
  },
  { rota: '/relatorios (AG02)', papel: 'recepcao', ir: ag02ComResultado },
  // A médica.
  { rota: '/atendimentos', papel: 'medica', ir: (page, c) => abrir(page, c.amb, '/atendimentos', '#conteudo >> text=Bento Navegador Teste') },
  { rota: '/atendimento', papel: 'medica', ir: (page, c) => abrir(page, c.amb, `/atendimento?id=${c.d.atendimentoId}`, '#conteudo >> text=Bento Navegador Teste') },
  { rota: '/atendimentos/validacao', papel: 'medica', ir: (page, c) => abrir(page, c.amb, '/atendimentos/validacao', '#conteudo >> text=Heitor Navegador Teste') },
  { rota: '/encaminhamentos (médica)', papel: 'medica', ir: (page, c) => abrir(page, c.amb, '/encaminhamentos', doEncaminhamento(c)) },
  // A gestora.
  { rota: '/agenda/gerar', papel: 'gestora', ir: (page, c) => abrir(page, c.amb, '/agenda/gerar', `#conteudo >> text=${c.d.agenda.nome}`) },
  { rota: '/agenda/gerar (tipos de vaga)', papel: 'gestora', ir: (page, c) => abrir(page, c.amb, '/agenda/gerar?aba=tipos', ABA_ATIVA) },
  { rota: '/agenda/gerar (unidades solicitantes)', papel: 'gestora', ir: (page, c) => abrir(page, c.amb, '/agenda/gerar?aba=unidades', ABA_ATIVA) },
  { rota: '/agenda/gerar (editor da grade)', papel: 'gestora', ir: (page, c) => abrir(page, c.amb, '/agenda/gerar?editor=nova', '#conteudo h1') },
  { rota: '/agenda/manutencao', papel: 'gestora', ir: (page, c) => abrir(page, c.amb, '/agenda/manutencao', ABA_ATIVA) },
  { rota: '/agenda/manutencao (feriados)', papel: 'gestora', ir: (page, c) => abrir(page, c.amb, '/agenda/manutencao?aba=feriados', ABA_ATIVA) },
  { rota: '/agenda/manutencao (afetados)', papel: 'gestora', ir: (page, c) => abrir(page, c.amb, '/agenda/manutencao?aba=afetados', ABA_ATIVA) },
  { rota: '/relatorios', papel: 'gestora', ir: (page, c) => abrir(page, c.amb, '/relatorios', '#fixo-abrir-AG02') },
  { rota: '/relatorios (AG02 da gestão)', papel: 'gestora', ir: ag02ComResultado },
  { rota: '/relatorios (modelos)', papel: 'gestora', ir: personalizados },
  {
    rota: '/relatorios (construtor)',
    papel: 'gestora',
    ir: async (page, c) => {
      await personalizados(page, c);
      await page.getByRole('button', { name: 'Novo relatório' }).click();
      await esperarTela(page, '#construtor-fonte');
    },
  },
  {
    rota: '/relatorios (histórico)',
    papel: 'gestora',
    ir: async (page, c) => {
      await abrir(page, c.amb, '/relatorios', '#fixo-abrir-AG02');
      await page.getByRole('button', { name: 'Histórico' }).click();
      await esperarTela(page, `${DIALOGO} ul[aria-label="Execuções"]`);
    },
  },
  {
    rota: '/encaminhamentos (destinos)',
    papel: 'gestora',
    ir: async (page, c) => {
      await abrir(page, c.amb, '/encaminhamentos', '#conteudo [role="tablist"]');
      await page.getByRole('tab', { name: 'Destinos' }).click();
      await esperarTela(page, '#conteudo >> text=Cardiologia externa da suíte');
    },
  },
  // A acadêmica.
  { rota: '/atendimentos (acadêmica)', papel: 'academica', ir: (page, c) => abrir(page, c.amb, '/atendimentos', '#conteudo >> text=Heitor Navegador Teste') },
];

describe('acessibilidade: as telas da fase com o axe (WCAG 2.2 A e AA)', () => {
  let c: Contexto;
  const conferencia = new ConferenciaDasExcecoes();
  const tempos: { rota: string; viewport: NomeViewport; ms: number }[] = [];
  /**
   * As regras que o axe não decidiu sozinho (incomplete), com as varreduras (rota e tamanho) em que isso aconteceu: a
   * lista da conferência à mão. Uma entrada por varredura, não por nó: com resultTypes só de violações, o axe devolve um
   * nó por regra nas incompletas (navegador.ts, varrer).
   */
  const incompletas = new Map<string, string[]>();
  let inicio = 0;
  beforeAll(async () => {
    inicio = Date.now();
    const amb = await subirAmbiente('acess');
    c = { amb, d: await dadosDaMatriz(amb) };
  });
  afterAll(async () => {
    const soma = tempos.reduce((s, x) => s + x.ms, 0);
    const porRegra = [...incompletas].map(([regra, onde]) => `- ${regra}: ${onde.length} de ${tempos.length} varreduras\n    ${onde.join('\n    ')}`);
    console.log(
      `[acessibilidade] ${tempos.length} varreduras em ${(soma / 1000).toFixed(1)} s (arquivo: ${((Date.now() - inicio) / 1000).toFixed(1)} s); incompletas do axe (só relatório, por regra; as varreduras em que o axe não decidiu):\n${porRegra.join('\n') || '(nenhuma)'}`,
    );
    await c?.amb.fechar();
  });

  for (const viewport of TODOS_OS_VIEWPORTS) {
    describe(viewport, () => {
      const abas = new Map<Papel, Promise<{ ctx: BrowserContext; page: Page }>>();
      /** A aba do papel, reaproveitada entre os estados (a sessão fica nela); a entrada recomeça num perfil limpo. */
      const aba = async (papel: Papel | null) => {
        if (papel === null) {
          const ctx = await novoContexto(c.amb, viewport);
          return { ctx, page: await ctx.newPage(), fechar: true };
        }
        if (!abas.has(papel))
          abas.set(
            papel,
            novoContexto(c.amb, viewport, { papel }).then(async (ctx) => ({ ctx, page: await ctx.newPage() })),
          );
        return { ...(await abas.get(papel)!), fechar: false };
      };
      afterAll(async () => {
        for (const x of abas.values()) await (await x).ctx.close().catch(() => undefined);
      });

      for (const estado of ESTADOS) {
        if (estado.viewports && !estado.viewports.includes(viewport)) continue;
        it(estado.rota, async () => {
          const { ctx, page, fechar } = await aba(estado.papel);
          const t0 = Date.now();
          try {
            await estado.ir(page, c);
            const usadas = candidatas(estado.rota, viewport);
            const v = await varrer(page, usadas);
            for (const id of v.incompletas) incompletas.set(id, [...(incompletas.get(id) ?? []), `${estado.rota} [${viewport}]`]);
            const novas = conferencia.registrar(estado.rota, viewport, v, usadas);
            const lateral = await rolagemLateral(page);
            tempos.push({ rota: estado.rota, viewport, ms: Date.now() - t0 });
            if (novas.length || lateral > 1) {
              const arquivo = await captura(page, `acessibilidade-${viewport}-${estado.rota}`);
              expect.soft(lateral, `rolagem lateral de ${lateral}px em ${estado.rota} [${viewport}] (captura: ${arquivo})`).toBeLessThanOrEqual(1);
              expect(novas, `violações novas em ${estado.rota} [${viewport}] (captura: ${arquivo}):\n${novas.join('\n')}`).toEqual([]);
            }
          } finally {
            if (fechar) await ctx.close().catch(() => undefined);
          }
        });
      }
    });
  }

  it('as exceções continuam acontecendo (a que sumiu sai de excecoes.ts e a pendência fecha)', () => {
    expect(conferencia.sumidas()).toEqual([]);
  });
});
