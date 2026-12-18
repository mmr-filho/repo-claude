'use client';

import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { cn } from '@/lib/cn';
import { avisoParaOFoco, criarPilhaDeAvisos, dentroDosAvisos, escFechaAviso, PREFIXO, voltaDoFoco, type Aviso, type OpcoesDoAviso, type PilhaDeAvisos, type TipoAviso } from './toast-regras';

export type { OpcoesDoAviso, TipoAviso } from './toast-regras';

/** As ações da pilha de avisos: estáveis (não mudam a cada aviso nem a cada passo do relógio). */
export interface AcoesDosAvisos {
  incluir(tipo: TipoAviso, texto: string, o?: OpcoesDoAviso): number;
  /** O último id dado (a camada guarda quando abriu). */
  marca(): number;
  /** Fecha o aviso mais recente criado depois de `desde`; diz se fechou algum. */
  fecharMaisRecente(desde?: number): boolean;
  /** Tira todos os avisos (saída, sessão vencida, troca de lotação: o texto pode ter nome de paciente). */
  limpar(): void;
}

/** Sem provedor (testes que montam só um pedaço da tela): nada acontece. */
const SEM_PROVEDOR: AcoesDosAvisos = { incluir: () => 0, marca: () => 0, fecharMaisRecente: () => false, limpar: () => {} };

const Acoes = createContext<AcoesDosAvisos>(SEM_PROVEDOR);

const COR: Record<TipoAviso, string> = {
  success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  error: 'border-red-200 bg-red-50 text-red-900',
  info: 'border-slate-200 bg-white text-slate-800',
};
const ICONE = { success: CheckCircle2, error: XCircle, info: Info } as const;

/**
 * O provedor dos avisos (montado uma vez, em app/layout.tsx). O erro fica até a pessoa fechar (× ou Esc) e é anunciado
 * com prioridade; sucesso e informação ficam 5 s (regras em toast-regras.ts). `pilha`: só para os testes.
 */
export function ToastProvider({ children, pilha: dada }: { children: React.ReactNode; pilha?: PilhaDeAvisos }) {
  const [pilha] = useState(() => dada ?? criarPilhaDeAvisos());
  const acoes = useMemo<AcoesDosAvisos>(() => ({ incluir: pilha.incluir, marca: pilha.marca, fecharMaisRecente: pilha.fecharMaisRecente, limpar: pilha.limpar }), [pilha]);
  useEffect(() => {
    // O Esc fora das camadas do Radix (elas tratam o delas antes, na captura, e marcam o evento): o aviso mais recente.
    const tecla = (e: KeyboardEvent) => {
      if (escFechaAviso(e) && pilha.fecharMaisRecente()) e.preventDefault();
    };
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('keydown', tecla);
      pilha.parar();
    };
  }, [pilha]);
  return (
    <Acoes.Provider value={acoes}>
      {children}
      <PilhaVisivel pilha={pilha} />
    </Acoes.Provider>
  );
}

/**
 * Os anunciadores (montados desde a carga, com aria-live explícito: o diálogo modal esconde o resto da página do leitor,
 * mas preserva [aria-live]) e a pilha visual, que não é região viva: a leitura em modo de navegação não repete o aviso.
 */
function PilhaVisivel({ pilha }: { pilha: PilhaDeAvisos }) {
  const { avisos, anuncios } = useSyncExternalStore(pilha.assinar, pilha.estado, pilha.estado);
  const secao = useRef<HTMLElement | null>(null);
  const botoes = useRef(new Map<number, HTMLButtonElement>());
  /** Quem tinha o foco antes de ele entrar na pilha (para onde volta quando o último aviso sai). */
  const antesDaPilha = useRef<HTMLElement | null>(null);
  /** O cartão que tinha o foco e saiu (fechado, vencido, repetido ou acima do limite). */
  const saiuComFoco = useRef<number | null>(null);
  const movendo = useRef(false);

  // Antes de o React tirar o cartão da página: o foco estava nele? (Depois, o navegador já o teria jogado no corpo.)
  useLayoutEffect(
    () =>
      pilha.assinar(() => {
        const ativo = document.activeElement;
        const cartao = ativo && secao.current?.contains(ativo) ? ativo.closest('[data-aviso]') : null;
        const id = Number(cartao?.getAttribute('data-aviso'));
        if (cartao && !pilha.estado().avisos.some((a) => a.id === id)) saiuComFoco.current = id;
      }),
    [pilha],
  );

  // O foco vai para o × do aviso seguinte (ou do anterior); sem nenhum, para onde estava antes da pilha.
  useLayoutEffect(() => {
    const saiu = saiuComFoco.current;
    if (saiu == null) return;
    saiuComFoco.current = null;
    const destino = avisoParaOFoco(avisos, saiu);
    movendo.current = true;
    try {
      if (destino != null) botoes.current.get(destino)?.focus();
      else voltaDoFoco(antesDaPilha.current, document.getElementById('conteudo'))?.focus();
    } finally {
      movendo.current = false;
    }
    pilha.pausar('foco', !!secao.current?.contains(document.activeElement));
  }, [avisos, pilha]);

  const educados = anuncios.filter((a) => !a.assertivo);
  const assertivos = anuncios.filter((a) => a.assertivo);
  return (
    <>
      <div className="sr-only" aria-live="polite" data-anunciador="educado">
        {educados.map((a) => (
          <p key={a.id}>{a.texto}</p>
        ))}
      </div>
      <div className="sr-only" aria-live="assertive" data-anunciador="assertivo">
        {assertivos.map((a) => (
          <p key={a.id}>{a.texto}</p>
        ))}
      </div>
      {avisos.length > 0 && (
        <section
          ref={secao}
          data-avisos=""
          aria-label="Avisos"
          className="no-print pointer-events-none fixed right-4 z-[60] w-[min(24rem,calc(100%-2rem))]"
          style={{ bottom: 'calc(var(--folga-do-rodape, 0px) + 1rem)' }}
          onPointerEnter={() => pilha.pausar('ponteiro', true)}
          onPointerLeave={() => pilha.pausar('ponteiro', false)}
          onFocus={(e) => {
            const de = e.relatedTarget;
            if (!movendo.current && !(de && secao.current?.contains(de))) antesDaPilha.current = de instanceof HTMLElement ? de : null;
            pilha.pausar('foco', true);
          }}
          onBlur={(e) => {
            const para = e.relatedTarget;
            if (!(para && secao.current?.contains(para))) pilha.pausar('foco', false);
          }}
        >
          <ul className="flex flex-col gap-2">
            {avisos.map((a) => (
              <Cartao
                key={a.id}
                aviso={a}
                fechar={() => pilha.fechar(a.id)}
                botao={(el) => {
                  if (el) botoes.current.set(a.id, el);
                  else botoes.current.delete(a.id);
                }}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Cartao({ aviso, fechar, botao }: { aviso: Aviso; fechar: () => void; botao: (el: HTMLButtonElement | null) => void }) {
  const Icone = ICONE[aviso.tipo];
  return (
    <li
      data-aviso={aviso.id}
      className={cn('pointer-events-auto flex items-start gap-2 rounded-lg border py-2 pl-4 pr-2 text-sm shadow-lg', COR[aviso.tipo])}
      onKeyDown={(e) => {
        if (escFechaAviso(e.nativeEvent)) {
          e.preventDefault();
          fechar();
        }
      }}
    >
      <Icone aria-hidden="true" className="mt-1.5 h-4 w-4 shrink-0" />
      <p className="min-w-0 flex-1 break-words py-1">
        <span className="sr-only">{PREFIXO[aviso.tipo]} </span>
        {aviso.texto}
      </p>
      <button
        ref={botao}
        type="button"
        onClick={fechar}
        aria-label="Fechar o aviso"
        title="Fechar (Esc)"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      >
        <X aria-hidden="true" className="h-4 w-4" />
      </button>
    </li>
  );
}

/** success, error e info, com o mesmo objeto entre renders. `{ anunciar: false }`: a tela já anuncia o mesmo texto. */
export function useToast() {
  const { incluir } = useContext(Acoes);
  return useMemo(
    () => ({
      success: (m: string, o?: OpcoesDoAviso): void => void incluir('success', m, o),
      error: (m: string, o?: OpcoesDoAviso): void => void incluir('error', m, o),
      info: (m: string, o?: OpcoesDoAviso): void => void incluir('info', m, o),
    }),
    [incluir],
  );
}

/** As ações da pilha (limpar na saída; a marca e o fechar das camadas). Sem provedor, nada acontece. */
export function useAvisos(): AcoesDosAvisos {
  return useContext(Acoes);
}

/**
 * Para as camadas modais do Radix (diálogo, gavetas, busca global, POPs), espalhado no Content: o clique na pilha de
 * avisos não conta como clique fora (não fecha a camada nem perde o formulário), e o Esc fecha primeiro o aviso mais
 * recente criado depois que a camada abriu; sem ele, o Esc fecha a camada como antes.
 */
export function useCamadaDosAvisos(aberta = true) {
  const { marca, fecharMaisRecente } = useContext(Acoes);
  const desde = useRef(0);
  useLayoutEffect(() => {
    if (aberta) desde.current = marca();
  }, [aberta, marca]);
  return useMemo(
    () => ({
      onInteractOutside: (e: Event) => {
        if (dentroDosAvisos(e.target)) e.preventDefault();
      },
      onEscapeKeyDown: (e: KeyboardEvent) => {
        if (!e.defaultPrevented && fecharMaisRecente(desde.current)) e.preventDefault();
      },
    }),
    [fecharMaisRecente],
  );
}
