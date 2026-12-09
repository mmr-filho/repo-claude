'use client';

import { X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/cn';

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
  focoAoFechar,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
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
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[1px]" />
        <D.Content
          className={cn('fixed left-1/2 top-1/2 z-50 flex max-h-[92dvh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl bg-white shadow-xl', width)}
          onCloseAutoFocus={(e) => {
            const reserva = focoAoFechar?.();
            const alvo = reserva?.isConnected ? reserva : abriu.current?.isConnected && abriu.current !== document.body ? abriu.current : null;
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
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
