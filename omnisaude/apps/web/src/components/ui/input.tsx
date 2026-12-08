'use client';

import { createContext, forwardRef, useContext } from 'react';
import { cn } from '@/lib/cn';

/**
 * O que o Field passa ao controle de dentro dele (Input, Select, Textarea): a dica ou o erro ligados por
 * aria-describedby, aria-invalid quando há erro e aria-required no campo obrigatório. O leitor de tela lê o rótulo, a
 * mensagem do campo e o "obrigatório" junto com o controle.
 */
interface FieldA11y {
  describedBy?: string;
  invalid: boolean;
  required: boolean;
}
const FieldContext = createContext<FieldA11y | null>(null);

type Aria = { 'aria-describedby'?: string; 'aria-invalid'?: React.AriaAttributes['aria-invalid']; 'aria-required'?: React.AriaAttributes['aria-required'] };

function useFieldA11y<P extends Aria>(props: P): P {
  const f = useContext(FieldContext);
  if (!f) return props;
  return {
    ...props,
    'aria-describedby': [props['aria-describedby'], f.describedBy].filter(Boolean).join(' ') || undefined,
    'aria-invalid': props['aria-invalid'] ?? (f.invalid || undefined),
    'aria-required': props['aria-required'] ?? (f.required || undefined),
  };
}

// Placeholder em slate-500 (4,7:1 sobre o branco; o slate-400 ficava em 2,6:1) e borda vermelha no campo com erro.
const controle =
  'w-full rounded-lg border border-slate-300 bg-white text-sm shadow-sm placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 aria-[invalid=true]:border-red-600 aria-[invalid=true]:focus:ring-red-200';

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(controle, 'h-10 px-3 disabled:bg-slate-100', className)} {...useFieldA11y(props)} />
));
Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(controle, 'min-h-20 px-3 py-2', className)} {...useFieldA11y(props)} />
));
Textarea.displayName = 'Textarea';

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <select ref={ref} className={cn(controle, 'h-10 px-3', className)} {...useFieldA11y(props)}>
    {children}
  </select>
));
Select.displayName = 'Select';

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-sm font-medium text-slate-700', className)} {...props} />;
}

/**
 * Rótulo + controle + dica/erro, empilhados. Com `htmlFor`, a dica e o erro ganham id e ficam ligados ao controle
 * (aria-describedby); com `error`, o controle fica marcado como inválido; com `required`, o rótulo mostra o asterisco
 * e o controle, aria-required.
 */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const errorId = htmlFor && error ? `${htmlFor}-erro` : undefined;
  const hintId = htmlFor && hint && !error ? `${htmlFor}-dica` : undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={htmlFor}>
        {label}
        {required && (
          <span className="text-red-700" aria-hidden>
            {' '}
            *
          </span>
        )}
      </Label>
      <FieldContext.Provider value={{ describedBy: errorId ?? hintId, invalid: !!error, required: !!required }}>{children}</FieldContext.Provider>
      {error ? (
        <p id={errorId} className="text-xs font-medium text-red-700">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-slate-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Aviso, no alto do formulário, de como os obrigatórios aparecem. */
export function RequiredLegend({ className }: { className?: string }) {
  return (
    <p className={cn('text-xs text-slate-600', className)}>
      Campos com{' '}
      <span className="text-red-700" aria-hidden>
        *
      </span>
      <span className="sr-only">asterisco</span> são obrigatórios.
    </p>
  );
}
