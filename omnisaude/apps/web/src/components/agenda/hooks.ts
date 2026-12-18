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

/** As barras fixas no rodapé que estão na tela, com a altura de cada uma (a pilha de avisos sobe acima da maior). */
const barrasNoRodape = new Map<HTMLElement, number>();

/** A variável CSS `--folga-do-rodape` no <html>: a altura da maior barra; sem barra, nenhuma (a pilha fica a 1rem). */
function publicarFolgaDoRodape() {
  const maior = Math.max(0, ...barrasNoRodape.values());
  const html = document.documentElement;
  if (maior > 0) html.style.setProperty('--folga-do-rodape', `${maior}px`);
  else html.style.removeProperty('--folga-do-rodape');
}

/**
 * A barra fixa no rodapé da página (gravar e cancelar do editor) não cobre o campo que recebe o foco (WCAG 2.4.11): enquanto
 * ela está na tela, a rolagem da página deixa embaixo a folga da altura dela (que muda quando a barra quebra em linhas).
 * A mesma altura vai para a variável `--folga-do-rodape`, e os avisos (ui/toast.tsx) sobem acima da barra em vez de cobrir
 * o botão principal dela. Devolve a ref de callback para a barra.
 */
export function useFolgaDoRodape() {
  const [barra, setBarra] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!barra) return;
    const html = document.documentElement;
    const antes = html.style.scrollPaddingBottom;
    const ajustar = () => {
      html.style.scrollPaddingBottom = `${barra.offsetHeight + 16}px`;
      barrasNoRodape.set(barra, barra.offsetHeight);
      publicarFolgaDoRodape();
    };
    ajustar();
    const observador = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(ajustar);
    observador?.observe(barra);
    return () => {
      observador?.disconnect();
      html.style.scrollPaddingBottom = antes;
      barrasNoRodape.delete(barra);
      publicarFolgaDoRodape();
    };
  }, [barra]);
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
