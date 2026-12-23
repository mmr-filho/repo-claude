import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { forwardRef } from 'react';
import { cn } from '@/lib/cn';

const button = cva(
  'inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 whitespace-nowrap',
  {
    variants: {
      variant: {
        primary: 'bg-brand-600 text-white hover:bg-brand-700 shadow-sm',
        secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 shadow-sm',
        ghost: 'text-slate-700 hover:bg-slate-100',
        danger: 'bg-red-600 text-white hover:bg-red-700 shadow-sm',
        success: 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm',
        link: 'text-brand-700 underline-offset-4 hover:underline px-0',
      },
      size: {
        sm: 'h-8 px-3',
        md: 'h-10 px-4',
        lg: 'h-12 px-6 text-base',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

/** Classes do botão para o link que navega com cara de botão (sem botão dentro do link). */
export const buttonClass = (opts: VariantProps<typeof button> = {}) => button(opts);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> {
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, loading, disabled, children, type = 'button', ...props }, ref) => (
  <button ref={ref} type={type} className={cn(button({ variant, size }), className)} disabled={disabled || loading} {...props}>
    {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
    {children}
  </button>
));
Button.displayName = 'Button';

/**
 * Botão de uma ação demorada (gerar, baixar, registrar a chegada) que guarda o foco enquanto trabalha. O `loading` do
 * Button desabilita o botão, e o navegador tira o foco dele (vai para o corpo da página): quem usa o teclado perdia o
 * lugar (e, na recusa da API, não sabia onde estava). Ocupado, ele mostra o giro, avisa o leitor de tela (aria-busy e
 * aria-disabled) e ignora o clique e o Enter (no botão de enviar, também o envio do formulário).
 */
export const BotaoOcupavel = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'loading'> & { ocupado: boolean }>(({ ocupado, onClick, className, children, ...props }, ref) => (
  <Button
    ref={ref}
    {...props}
    aria-busy={ocupado || undefined}
    aria-disabled={ocupado || undefined}
    className={cn(ocupado && 'cursor-wait', className)}
    onClick={(e) => {
      if (ocupado) e.preventDefault();
      else onClick?.(e);
    }}
  >
    {ocupado && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
    {children}
  </Button>
));
BotaoOcupavel.displayName = 'BotaoOcupavel';
