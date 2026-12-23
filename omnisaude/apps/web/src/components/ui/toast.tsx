'use client';

import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { medirAvisos } from '@/components/agenda/hooks';
import { cn } from '@/lib/cn';
import {
  avisoParaOFoco,
  cliqueForaDaCamada,
  criarPilhaDeAvisos,
  escDaCamada,
  escDoDocumento,
  escFechaAviso,
  origemDoFoco,
  PREFIXO,
  voltaDoFoco,
  type Aviso,
  type OpcoesDoAviso,
  type PilhaDeAvisos,
  type TipoAviso,
} from './toast-regras';

export type { OpcoesDoAviso, TipoAviso } from './toast-regras';

/** As ações da pilha de avisos: estáveis (não mudam a cada aviso nem a cada passo do relógio). */
export interface AcoesDosAvisos {
  /** `daSessao`: a sessão em que a tela montou (useToast); a de uma sessão que terminou não entra. */
  incluir(tipo: TipoAviso, texto: string, o?: OpcoesDoAviso, daSessao?: number): number;
  /** O último id dado (a camada guarda quando abriu). */
  marca(): number;
  /** Fecha o aviso mais recente criado depois de `desde`; diz se fechou algum. */
  fecharMaisRecente(desde?: number): boolean;
  /** Tira todos os avisos (a troca de lotação: o texto pode ter nome de paciente). */
  limpar(): void;
  /** A sessão de uso em que a pilha está. */
  sessao(): number;
  /** A sessão terminou (a saída, o 401 da sessão aberta): tira tudo, e as telas dela não põem mais avisos. */
  encerrarSessao(): void;
}

/** Sem provedor (testes que montam só um pedaço da tela): nada acontece. */
const SEM_PROVEDOR: AcoesDosAvisos = { incluir: () => 0, marca: () => 0, fecharMaisRecente: () => false, limpar: () => {}, sessao: () => 0, encerrarSessao: () => {} };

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
  const acoes = useMemo<AcoesDosAvisos>(
    () => ({ incluir: pilha.incluir, marca: pilha.marca, fecharMaisRecente: pilha.fecharMaisRecente, limpar: pilha.limpar, sessao: pilha.sessao, encerrarSessao: pilha.encerrarSessao }),
    [pilha],
  );
  useEffect(() => {
    // O Esc fora das camadas do Radix (elas tratam o delas antes, na captura, e marcam o evento): o aviso mais recente.
    const tecla = (e: KeyboardEvent) => void escDoDocumento(e, pilha);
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
 * A pilha sobe acima da barra fixa do rodapé da tela e, quando passaria por cima dele, do rodapé do diálogo ou da
 * gaveta abertos (a variável --folga-do-rodape, de useFolgaDoRodape): não cobre o botão principal deles.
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
  /**
   * O último elemento fora da pilha que teve o foco: o botão que ficou desabilitado enquanto enviava (o foco caiu no
   * corpo da página) volta a receber o foco quando o último aviso sai (origemDoFoco).
   */
  const ultimoFora = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const guardar = (e: FocusEvent) => {
      const alvo = e.target;
      if (alvo instanceof HTMLElement && alvo !== document.body && !secao.current?.contains(alvo)) ultimoFora.current = alvo;
    };
    document.addEventListener('focusin', guardar, true);
    return () => document.removeEventListener('focusin', guardar, true);
  }, []);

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

  // A pilha diz onde está e a altura que tem: a folga do rodapé do diálogo aberto depende de ela passar por cima dele
  // (agenda/hooks.ts, folgaDaBarra). Mede antes da pintura, quando aparece, e de novo quando muda de tamanho.
  const temAvisos = avisos.length > 0;
  useLayoutEffect(() => {
    const el = secao.current;
    if (!temAvisos || !el) return;
    const medir = () => {
      const r = el.getBoundingClientRect();
      medirAvisos({ esquerda: r.left, altura: r.height });
    };
    medir();
    const observador = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(medir);
    observador?.observe(el);
    window.addEventListener('resize', medir);
    return () => {
      observador?.disconnect();
      window.removeEventListener('resize', medir);
      medirAvisos(null);
    };
  }, [temAvisos]);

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
      {temAvisos && (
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
            if (!movendo.current && !(de && secao.current?.contains(de))) antesDaPilha.current = origemDoFoco(de instanceof HTMLElement ? de : null, ultimoFora.current);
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
      data-tipo={aviso.tipo}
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

/**
 * success, error e info, com o mesmo objeto entre renders (as ações não mudam com a pilha). `{ anunciar: false }`: o
 * cartão aparece, mas o leitor de tela não fala (a tela já anuncia o mesmo texto). A tela guarda a sessão de uso em que
 * montou (e de novo quando volta a aparecer, se o React a guardou escondida): depois da saída ou do 401, o que ela
 * ainda pedir (a resposta que estava em voo) não entra na pilha.
 */
export function useToast() {
  const { incluir, sessao } = useContext(Acoes);
  const daSessao = useRef<number | null>(null);
  if (daSessao.current === null) daSessao.current = sessao();
  useEffect(() => {
    daSessao.current = sessao();
  }, [sessao]);
  return useMemo(() => {
    const avisar =
      (tipo: TipoAviso) =>
      (m: string, o?: OpcoesDoAviso): void =>
        void incluir(tipo, m, o, daSessao.current ?? undefined);
    return { success: avisar('success'), error: avisar('error'), info: avisar('info') };
  }, [incluir]);
}

/** As ações da pilha (a sessão: limpar e encerrar; a marca e o fechar das camadas). Sem provedor, nada acontece. */
export function useAvisos(): AcoesDosAvisos {
  return useContext(Acoes);
}

/**
 * Para as camadas modais do Radix (diálogo, gavetas, busca global, POPs), espalhado no Content: o clique na pilha de
 * avisos não conta como clique fora (não fecha a camada nem perde o formulário), e o Esc fecha primeiro o aviso mais
 * recente criado depois que a camada abriu; sem ele, o Esc fecha a camada como antes (escDaCamada, cliqueForaDaCamada).
 */
export function useCamadaDosAvisos(aberta = true) {
  const { marca, fecharMaisRecente } = useContext(Acoes);
  // A marca de quando a camada abriu: no primeiro render (a camada que já nasce aberta, como o painel do encaminhamento
  // e o diálogo montado aberto) e de novo a cada vez que ela abre.
  const desde = useRef<number | null>(null);
  if (desde.current === null) desde.current = aberta ? marca() : 0;
  useLayoutEffect(() => {
    if (aberta) desde.current = marca();
  }, [aberta, marca]);
  return useMemo(
    () => ({
      onInteractOutside: (e: Event) => cliqueForaDaCamada(e),
      onEscapeKeyDown: (e: KeyboardEvent) => void escDaCamada(e, { fecharMaisRecente }, desde.current ?? 0),
    }),
    [fecharMaisRecente],
  );
}
