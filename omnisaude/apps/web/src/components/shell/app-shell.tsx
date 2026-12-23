'use client';

import { ArrowLeftRight, BookOpenCheck, HeartPulse, LogOut, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Dialog as D } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/misc';
import { useCamadaDosAvisos, useToast } from '@/components/ui/toast';
import { BASE_PATH, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { itensDoMenu, moduloLigado } from '@/lib/nav';
import { avisarServiceWorker, registrarServiceWorker } from '@/lib/offline';
import { useSession } from '@/lib/session';
import { BuscaGlobal } from './busca-global';
import { LibrasCallButton } from './libras-call';
import { PopsPanel } from './pops-panel';
import { VLibrasToggle } from './vlibras-toggle';

/** Moldura das telas autenticadas: menu por permissões, troca de contexto, POPs e acessibilidade. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [drawer, setDrawer] = useState(false);
  // O clique no aviso não fecha a gaveta do menu; o Esc fecha antes o aviso que apareceu com ela aberta.
  const camadaDaGaveta = useCamadaDosAvisos(drawer);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [switcher, setSwitcher] = useState(false);
  const [pops, setPops] = useState(false);

  useEffect(() => {
    if (!session.loading && !session.me) router.replace('/login');
  }, [session.loading, session.me, router]);
  useEffect(() => setDrawer(false), [pathname]);
  // A gaveta é só do tablet e do celular: na tela larga ela some, e o foco não pode ficar preso nela.
  useEffect(() => {
    const largo = window.matchMedia?.('(min-width: 1024px)');
    const fechar = (e: MediaQueryListEvent) => e.matches && setDrawer(false);
    largo?.addEventListener?.('change', fechar);
    return () => largo?.removeEventListener?.('change', fechar);
  }, []);
  // Service worker das telas de campo: registrado em qualquer tela autenticada (o agente abre o app pelo início e vai
  // a campo), e avisado do que cada tela carregou, inclusive na navegação pelo menu, que não baixa o documento.
  const logado = !!session.me;
  useEffect(() => {
    if (logado) registrarServiceWorker(BASE_PATH);
  }, [logado]);
  useEffect(() => {
    if (!logado) return;
    const t = setTimeout(avisarServiceWorker, 3000);
    return () => clearTimeout(t);
  }, [logado, pathname]);
  // Senha provisória (cadastro ou redefinição pela administração): só a troca libera as demais telas.
  const provisional = !!session.me?.user.mustChangePassword;
  useEffect(() => {
    if (provisional && pathname !== '/configuracoes') router.replace('/configuracoes');
  }, [provisional, pathname, router]);

  if (session.loading || !session.me) return <Spinner className="min-h-dvh" />;
  const me = session.me;
  // Permissão do papel e módulos ligados na instituição (o módulo desligado sai do menu).
  const items = itensDoMenu(me, { provisoria: provisional });
  // Só o item mais específico fica ativo (/vigilancia/consolidacao não acende também /vigilancia).
  const ativo = items.filter((i) => pathname === i.href || pathname.startsWith(`${i.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]?.href;

  const nav = (
    <nav className="flex flex-col gap-0.5 p-3" aria-label="Menu principal">
      {items.map((item) => {
        const active = item.href === ativo;
        return (
          <Link
            key={item.href}
            href={item.href}
            prefetch={item.prefetch}
            className={cn('flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium', active ? 'bg-brand-50 text-brand-800' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')}
            aria-current={active ? 'page' : undefined}
          >
            <item.icon className="h-4 w-4" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-dvh">
      {/* Primeiro item do teclado: pula o menu e o cabeçalho. */}
      <a
        href="#conteudo"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('conteudo')?.focus();
        }}
        className="no-print sr-only rounded-lg bg-white px-4 py-2 text-sm font-semibold text-brand-800 shadow-lg ring-2 ring-brand-600 focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70]"
      >
        Pular para o conteúdo
      </a>
      <aside className="no-print sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <Brand tenant={me.tenant.name} />
        <div className="flex-1 overflow-y-auto">{nav}</div>
      </aside>
      {/* Gaveta do menu no tablet e no celular: diálogo com o foco preso, Esc fecha e o foco volta ao botão do menu. */}
      <D.Root open={drawer} onOpenChange={setDrawer}>
        <D.Portal>
          <D.Overlay className="no-print fixed inset-0 z-40 bg-slate-900/40 lg:hidden" />
          <D.Content
            className="no-print fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl focus:outline-none lg:hidden"
            aria-describedby={undefined}
            {...camadaDaGaveta}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              menuButton.current?.focus();
            }}
          >
            <D.Title className="sr-only">Menu</D.Title>
            <div className="flex items-center justify-between pr-2">
              {/* min-w-0: o nome longo da instituição encurta com reticências e não empurra o botão de fechar para fora. */}
              <div className="min-w-0 flex-1">
                <Brand tenant={me.tenant.name} />
              </div>
              <D.Close asChild>
                <Button variant="ghost" size="icon" aria-label="Fechar menu">
                  <X className="h-5 w-5" />
                </Button>
              </D.Close>
            </div>
            <div className="flex-1 overflow-y-auto">{nav}</div>
          </D.Content>
        </D.Portal>
      </D.Root>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur sm:px-4">
          <Button ref={menuButton} variant="ghost" size="icon" className="lg:hidden" onClick={() => setDrawer(true)} aria-label="Abrir menu" aria-expanded={drawer} aria-haspopup="dialog">
            <Menu className="h-5 w-5" />
          </Button>
          <button onClick={() => setSwitcher(true)} className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-slate-100" title="Trocar unidade ou papel">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{me.context.unitName}</p>
              <p className="truncate text-xs text-slate-500">{me.context.roleLabel}</p>
            </div>
            <ArrowLeftRight className="h-4 w-4 shrink-0 text-slate-400" />
          </button>
          <div className="ml-auto flex items-center gap-1">
            {!provisional && <BuscaGlobal />}
            <LibrasCallButton />
            <VLibrasToggle />
            {session.can('pop.consultar') && moduloLigado(me, 'pops') && (
              <Button variant="ghost" size="icon" onClick={() => setPops(true)} aria-label="Procedimentos operacionais (POPs)" title="POPs">
                <BookOpenCheck className="h-5 w-5" />
              </Button>
            )}
            <span className="hidden px-2 text-sm text-slate-600 md:inline">{me.user.name}</span>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                session.logout();
                router.replace('/login');
              }}
              aria-label="Sair"
              title="Sair"
            >
              <LogOut className="h-5 w-5" />
            </Button>
          </div>
        </header>
        <main id="conteudo" tabIndex={-1} className="mx-auto w-full max-w-[1400px] flex-1 p-3 focus:outline-none sm:p-6">
          {children}
          {/* Com avisos e uma barra no rodapé da página (agenda/hooks.ts, avisosSobreAPagina), o fim da página ganha a
              altura da pilha: no fim da rolagem, a barra sobe acima dela, e as últimas linhas não ficam sob os avisos. */}
          <div aria-hidden style={{ height: 'var(--avisos-sobre-a-pagina, 0px)' }} />
        </main>
      </div>
      <Dialog open={switcher} onOpenChange={setSwitcher} title="Trocar unidade ou papel" description="As permissões passam a valer para o novo contexto.">
        <div className="flex flex-col divide-y divide-slate-100">
          {me.assignments.map((a) => {
            const current = a.unitId === me.context.unitId && a.role === me.context.role;
            return (
              <button
                key={`${a.unitId}-${a.role}`}
                disabled={current}
                onClick={async () => {
                  try {
                    await session.selectContext(a.unitId, a.role);
                    setSwitcher(false);
                    router.replace('/inicio');
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                }}
                className="flex items-center justify-between px-2 py-3 text-left hover:bg-slate-50 disabled:opacity-60"
              >
                <span>
                  <span className="block font-medium">{a.unitName}</span>
                  <span className="text-sm text-slate-500">{a.roleLabel}</span>
                </span>
                {current && <span className="text-xs font-medium text-brand-700">atual</span>}
              </button>
            );
          })}
        </div>
      </Dialog>
      <PopsPanel open={pops} onOpenChange={setPops} />
    </div>
  );
}

function Brand({ tenant }: { tenant: string }) {
  return (
    <div className="flex items-center gap-2.5 px-4 py-4">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-white">
        <HeartPulse className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold">OmniSaúde</p>
        <p className="truncate text-xs text-slate-500">{tenant}</p>
      </div>
    </div>
  );
}
