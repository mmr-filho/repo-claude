'use client';

import { useEffect, useRef, useState } from 'react';
import { atalhoDoTeclado, type Atalho } from './agenda-regras';

/**
 * Atalhos de teclado da tela (Alt+Shift+N, ←, →, H e E; docs/AGENDA.md, seção 10): só fora dos campos de texto e com
 * nenhum diálogo aberto (dentro do diálogo valem Ctrl+Enter e Esc). O mapa pode mudar a cada render: o ouvinte é um só.
 */
export function useAtalhos(mapa: Partial<Record<Atalho, () => void>>) {
  const ref = useRef(mapa);
  ref.current = mapa;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dialogoAberto = !!document.querySelector('[role="dialog"], [role="alertdialog"]');
      const atalho = atalhoDoTeclado(e, { dialogoAberto });
      const acao = atalho ? ref.current[atalho] : undefined;
      if (!acao) return;
      e.preventDefault();
      acao();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/**
 * A tela é larga (a partir de `minPx`): a tabela de turnos só no computador; no celular e no tablet, um bloco por turno
 * (sem rolagem lateral). Só uma das duas fica na página, para os ids dos campos não se repetirem.
 */
export function useTelaLarga(minPx = 1024): boolean {
  const [larga, setLarga] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.(`(min-width: ${minPx}px)`);
    if (!mq) return;
    setLarga(mq.matches);
    const muda = (e: MediaQueryListEvent) => setLarga(e.matches);
    mq.addEventListener?.('change', muda);
    return () => mq.removeEventListener?.('change', muda);
  }, [minPx]);
  return larga;
}

/** O estilo do <html> que a folga muda (só o que ela lê e escreve). */
export type EstiloDaFolga = Pick<CSSStyleDeclaration, 'scrollPaddingBottom' | 'setProperty' | 'removeProperty'>;

/** Uma barra no rodapé, como a folga a vê. */
export interface BarraNoRodape {
  /** Quanto a pilha de avisos sobe por ela (folgaDaBarra). */
  folga: number;
  /**
   * A barra presa no fim da página entra na folga da rolagem; o rodapé do diálogo ou da gaveta, que não rola com a
   * página, não.
   */
  naPagina: boolean;
  /** O que a barra da página deixa na folga da rolagem (rolagemDaBarra; sem o campo, a folga). */
  rolagem?: number;
}

/** Onde a barra está na janela (`janela`: a altura visível da página). */
export interface MedidaDaBarra {
  altura: number;
  topo: number;
  fundo: number;
  /** Onde acaba o conteúdo da barra (os botões): o fundo sem o espaçamento interno e a borda de baixo. */
  conteudo: number;
  direita: number;
  janela: number;
}

/** A pilha de avisos à vista, medida por ela mesma (ui/toast.tsx): a borda esquerda e a altura. */
export interface MedidaDosAvisos {
  esquerda: number;
  altura: number;
}

/** A pilha fica a 1rem do fim da janela (ui/toast.tsx), ou do topo da barra que a ergue. */
const POSICAO_DOS_AVISOS = 16;
/** O que a folga da rolagem deixa entre o campo que recebe o foco e o topo da pilha erguida. */
const MARGEM_SOBRE_OS_AVISOS = 24;

/**
 * Quanto a pilha de avisos sobe por uma barra, pela posição dela na janela, e não pela altura: a barra da página
 * (sticky) só fica no fim da janela quando a página rola; com a lista curta, ou no fim da rolagem, fica no meio, onde
 * a página acaba. O rodapé de uma camada (o do diálogo, no meio da janela, e o da gaveta) segue a mesma conta. Nada,
 * quando a pilha não passa por cima dos botões da barra (fica à direita dela, na tela larga, ou cabe embaixo do
 * conteúdo dela: no máximo sobre o espaçamento de baixo da barra, onde não há botão) ou a barra está fora da janela;
 * senão, a distância do topo da barra até o fim da janela, para a pilha não cobrir o botão principal dela (o Registrar
 * chegada, o Marcar). A barra presa no fim da janela: a altura dela. Sem a medida da pilha, sobe. Subir sem precisar
 * cobriria o que fica acima da barra (as últimas linhas da lista curta).
 */
export function folgaDaBarra(m: MedidaDaBarra, avisos: MedidaDosAvisos | null): number {
  if (m.fundo <= 0 || m.topo >= m.janela) return 0;
  if (avisos && (m.direita <= avisos.esquerda || m.janela - POSICAO_DOS_AVISOS - avisos.altura >= m.conteudo)) return 0;
  return Math.max(0, Math.ceil(m.janela - m.topo));
}

/**
 * O que a barra da página deixa na folga da rolagem da página (scroll-padding-bottom, com mais 16 px): a altura dela;
 * com a pilha erguida por ela (folga > 0), também a pilha e uma margem, para o campo que recebe o foco pelo teclado
 * rolar para cima da pilha, e não para debaixo dela (WCAG 2.4.11).
 */
export function rolagemDaBarra(m: MedidaDaBarra, folga: number, avisos: MedidaDosAvisos | null): number {
  return avisos && folga > 0 ? Math.max(m.altura, folga + Math.ceil(avisos.altura) + MARGEM_SOBRE_OS_AVISOS) : m.altura;
}

/**
 * A folga das barras que estão na tela, no <html>: a rolagem da página deixa embaixo a maior `rolagem` das barras da
 * página (rolagemDaBarra) mais 16 px, e a variável `--folga-do-rodape` leva a maior folga de todas (as da página e as
 * dos rodapés das camadas) para a pilha de avisos (ui/toast.tsx) subir acima delas. Sem barra da página, a rolagem
 * volta ao que era (`original`); sem barra nenhuma, a pilha fica a 1rem do fim da tela.
 */
export function aplicarFolgaDoRodape(estilo: EstiloDaFolga, barras: readonly BarraNoRodape[], original: string) {
  const daPagina = barras.filter((b) => b.naPagina).map((b) => b.rolagem ?? b.folga);
  if (daPagina.length) {
    const maior = Math.max(...daPagina);
    estilo.scrollPaddingBottom = `${maior + 16}px`;
  } else estilo.scrollPaddingBottom = original;
  if (barras.length) estilo.setProperty('--folga-do-rodape', `${Math.max(...barras.map((b) => b.folga))}px`);
  else estilo.removeProperty('--folga-do-rodape');
}

/**
 * Quanto do fim do corpo da camada a pilha cobre quando sobe pelo rodapé dela: a altura da pilha e o 1rem até o
 * rodapé. Vai para a variável `--avisos-sobre-a-camada`: o corpo da gaveta e o do diálogo em tela cheia no celular
 * ganham esse espaço no fim e a mesma folga na rolagem, e o campo que recebe o foco rola para cima da pilha.
 */
export function avisosSobreACamada(barras: readonly BarraNoRodape[], avisos: MedidaDosAvisos | null): number {
  return avisos && barras.some((b) => !b.naPagina && b.folga > 0) ? Math.ceil(avisos.altura) + 16 : 0;
}

/**
 * O espaço no fim da página (a variável `--avisos-sobre-a-pagina`, no fim de #conteudo, shell/app-shell.tsx) enquanto
 * há avisos e uma barra da página: a altura da pilha e o 1rem até o fim. No fim da rolagem, a barra sobe acima dele e
 * a pilha cabe embaixo dela, e as últimas linhas (e o campo que recebe o foco) podem rolar para cima da pilha. Não
 * depende da folga: o espaço muda onde a barra fica no fim da rolagem, e a folga muda com ela.
 */
export function avisosSobreAPagina(barras: readonly BarraNoRodape[], avisos: MedidaDosAvisos | null): number {
  return avisos && barras.some((b) => b.naPagina) ? Math.ceil(avisos.altura) + POSICAO_DOS_AVISOS : 0;
}

/** As barras que estão na tela (a gaveta ou o diálogo abertos somam uma): `true` no rodapé de uma camada. */
const barrasNoRodape = new Map<HTMLElement, boolean>();
/** A pilha de avisos à vista (medirAvisos); null sem aviso. */
let avisosNaTela: MedidaDosAvisos | null = null;
/** O scroll-padding-bottom do <html> antes da primeira barra (volta quando a última barra da página sai). */
let paddingAntesDasBarras = '';

/** Onde a barra está agora: cada conta mede de novo as barras (a da página anda com a rolagem e com a lista). */
function medirABarra(barra: HTMLElement): MedidaDaBarra {
  const r = barra.getBoundingClientRect();
  const s = getComputedStyle(barra);
  const conteudo = r.bottom - (parseFloat(s.paddingBottom) || 0) - (parseFloat(s.borderBottomWidth) || 0);
  return { altura: barra.offsetHeight, topo: r.top, fundo: r.bottom, conteudo, direita: r.right, janela: document.documentElement.clientHeight };
}

function aplicarAsBarras() {
  const estilo = document.documentElement.style;
  const barras = [...barrasNoRodape].map(([barra, camada]) => {
    const m = medirABarra(barra);
    const folga = folgaDaBarra(m, avisosNaTela);
    return { folga, naPagina: !camada, rolagem: camada ? undefined : rolagemDaBarra(m, folga, avisosNaTela) };
  });
  aplicarFolgaDoRodape(estilo, barras, paddingAntesDasBarras);
  const sobre = avisosSobreACamada(barras, avisosNaTela);
  if (sobre) estilo.setProperty('--avisos-sobre-a-camada', `${sobre}px`);
  else estilo.removeProperty('--avisos-sobre-a-camada');
  const naPagina = avisosSobreAPagina(barras, avisosNaTela);
  if (naPagina) estilo.setProperty('--avisos-sobre-a-pagina', `${naPagina}px`);
  else estilo.removeProperty('--avisos-sobre-a-pagina');
}

/**
 * A pilha de avisos diz onde está e a altura que tem (ui/toast.tsx, quando aparece e quando muda de tamanho; null
 * quando o último aviso sai): a folga de cada barra depende de a pilha passar por cima dela, com as barras medidas de
 * novo agora.
 */
export function medirAvisos(medida: MedidaDosAvisos | null) {
  avisosNaTela = medida;
  if (barrasNoRodape.size) aplicarAsBarras();
}

/**
 * A barra fixa no rodapé da página (gravar e cancelar do editor) não cobre o campo que recebe o foco (WCAG 2.4.11):
 * enquanto ela está na tela, a rolagem da página deixa embaixo a folga da altura dela (que muda quando a barra quebra
 * em linhas) e, com a pilha de avisos erguida por ela, também a da pilha (rolagemDaBarra). A variável
 * `--folga-do-rodape` leva a folga da posição dela na janela (folgaDaBarra), e os avisos (ui/toast.tsx) sobem acima
 * da barra em vez de cobrir o botão principal dela; `--avisos-sobre-a-pagina` dá espaço no fim da página enquanto há
 * avisos (avisosSobreAPagina). As barras são medidas de novo quando a
 * barra, a página ou a janela mudam de tamanho, quando a página rola (a barra da página fica no meio da janela com a
 * lista curta e no fim da rolagem) e quando a pilha muda. `camada`: o rodapé do diálogo ou da gaveta, fora da rolagem
 * da página. Com várias barras ao mesmo tempo, vale a maior, e o <html> só volta ao que era quando a última sai.
 * Devolve a ref de callback para a barra.
 */
export function useFolgaDoRodape({ camada = false }: { camada?: boolean } = {}) {
  const [barra, setBarra] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!barra) return;
    if (!barrasNoRodape.size) paddingAntesDasBarras = document.documentElement.style.scrollPaddingBottom;
    barrasNoRodape.set(barra, camada);
    // Um ouvinte por barra: o addEventListener ignora o mesmo ouvinte de novo, e a saída de uma o tiraria das outras.
    const ajustar = () => aplicarAsBarras();
    ajustar();
    // A rolagem mede uma vez por quadro.
    let quadro = 0;
    const naRolagem = () => {
      if (!quadro) quadro = requestAnimationFrame(() => ((quadro = 0), ajustar()));
    };
    const observador = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(ajustar);
    observador?.observe(barra);
    // O diálogo fica no meio da janela: o rodapé sobe e desce quando o conteúdo dele muda de tamanho; a barra da página
    // acaba onde a página acaba (a lista que carrega, o filtro que esconde linhas).
    if (camada && barra.parentElement) observador?.observe(barra.parentElement);
    if (!camada) observador?.observe(document.body);
    window.addEventListener('resize', ajustar);
    if (!camada) window.addEventListener('scroll', naRolagem, { passive: true });
    return () => {
      observador?.disconnect();
      window.removeEventListener('resize', ajustar);
      window.removeEventListener('scroll', naRolagem);
      cancelAnimationFrame(quadro);
      barrasNoRodape.delete(barra);
      aplicarAsBarras();
    };
  }, [barra, camada]);
  return setBarra;
}

/** O valor depois de `ms` sem mudar (a prévia na API e o anúncio ao leitor de tela não seguem cada tecla). */
export function useDepoisDe<T>(valor: T, ms: number): T {
  const [atrasado, setAtrasado] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setAtrasado(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return atrasado;
}
