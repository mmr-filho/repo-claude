'use client';

import { X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useLayoutEffect, useRef } from 'react';
import { useFolgaDoRodape } from '@/components/agenda/hooks';
import { cn } from '@/lib/cn';
import { useCamadaDosAvisos } from './toast';

/** Ctrl+Enter (Cmd+Enter no Mac), fora da composição de texto (o acento do teclado do celular): salvar o diálogo. */
export function atalhoDeSalvar(e: { key: string; ctrlKey: boolean; metaKey: boolean; isComposing?: boolean }): boolean {
  return e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing;
}

/** Para onde o foco volta ao fechar: o primeiro que continua na página, não é o corpo dela e não está desabilitado. */
export function focoDeVolta(candidatos: readonly (HTMLElement | null | undefined)[], corpo: unknown): HTMLElement | null {
  return candidatos.find((el): el is HTMLElement => !!el && el.isConnected && el !== corpo && !el.matches(':disabled')) ?? null;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
  onSubmitShortcut,
  fullScreenOnMobile,
  returnFocusFallback,
  focoAoFechar,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Ctrl+Enter (Cmd+Enter no Mac) dentro do diálogo: salva o formulário aberto (o botão mostra o atalho). */
  onSubmitShortcut?: () => void;
  /** No celular, o diálogo ocupa a tela (formulário longo). */
  fullScreenOnMobile?: boolean;
  /**
   * Para onde o foco vai ao fechar quando quem abriu saiu da tela ou ficou desabilitado (o botão da linha desfeita ou
   * removida, o do lote depois de a escolha esvaziar): o título da lista, em vez do começo da página.
   */
  returnFocusFallback?: () => HTMLElement | null | undefined;
  /** Para onde o foco vai ao fechar, no lugar de quem abriu (o "Excluir" do item excluído, que vai sumir); null: quem abriu. */
  focoAoFechar?: () => HTMLElement | null | undefined;
}) {
  const width = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' }[size];
  // Quem abriu o diálogo (o botão da tela): o foco volta para ele ao fechar. O diálogo aberto pelo estado da tela não
  // tem o "trigger" do Radix, e o foco ia para o começo da página. Lido antes de o Radix levar o foco para dentro.
  const abriu = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open && typeof document !== 'undefined') abriu.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [open]);
  // O clique no aviso não fecha o diálogo; o Esc fecha antes o aviso que apareceu depois que ele abriu (ui/toast.tsx).
  const camada = useCamadaDosAvisos(open);
  // Os avisos sobem acima do rodapé (o erro de antes do diálogo, que o Esc dele não fecha, não cobre o Marcar).
  const rodape = useFolgaDoRodape({ camada: true });
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[1px]" />
        <D.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 flex max-h-[92dvh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl bg-white shadow-xl',
            width,
            fullScreenOnMobile && 'max-sm:left-0 max-sm:top-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none',
          )}
          {...camada}
          onKeyDown={(e) => {
            if (onSubmitShortcut && atalhoDeSalvar({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, isComposing: e.nativeEvent.isComposing })) {
              e.preventDefault();
              onSubmitShortcut();
            }
          }}
          onCloseAutoFocus={(e) => {
            const alvo = focoDeVolta([focoAoFechar?.(), abriu.current, returnFocusFallback?.()], document.body);
            if (alvo) {
              e.preventDefault();
              alvo.focus();
            }
          }}
        >
          <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
            <div>
              <D.Title className="text-base font-semibold">{title}</D.Title>
              {description ? <D.Description className="mt-0.5 text-sm text-slate-500">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
            </div>
            <D.Close className="rounded-md p-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">
              <X className="h-5 w-5" />
            </D.Close>
          </div>
          {/* A pilha de avisos que sobe pelo rodapé cobre o fim do corpo: o campo que recebe o foco rola para cima dela
              (a folga na rolagem) e, no celular em tela cheia, o fim do corpo ganha o espaço para rolar até lá. */}
          <div className={cn('overflow-y-auto px-5 py-4 [scroll-padding-bottom:var(--avisos-sobre-a-camada,0px)]', fullScreenOnMobile && 'max-sm:flex-1')}>
            {children}
            {fullScreenOnMobile && <div aria-hidden className="hidden max-sm:block" style={{ height: 'var(--avisos-sobre-a-camada, 0px)' }} />}
          </div>
          {footer && (
            <div ref={rodape} className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3">
              {footer}
            </div>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
