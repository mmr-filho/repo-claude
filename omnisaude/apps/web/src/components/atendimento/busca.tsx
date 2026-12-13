'use client';

import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { TAMANHO_MAXIMO_DA_BUSCA } from '@/components/atendimento/regras';
import { teclaNaLista } from '@/components/patients/combobox';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';

/**
 * A busca na API enquanto digita (a CID-10 e a SIGTAP): o pedido sai `ms` depois da última tecla, o anterior é
 * cancelado e a resposta fica junto do caminho que a buscou (`de`): a lista só vale enquanto o campo pede o mesmo.
 */
export function useBuscaDaApi<R>(caminho: string | null, ms = 250): { resposta: R | null; de: string | null; carregando: boolean; erro: string | null } {
  const [estado, setEstado] = useState<{ resposta: R | null; de: string | null; erro: string | null }>({ resposta: null, de: null, erro: null });
  const [carregando, setCarregando] = useState(false);
  useEffect(() => {
    if (!caminho) {
      setEstado({ resposta: null, de: null, erro: null });
      setCarregando(false);
      return;
    }
    const ctrl = new AbortController();
    setCarregando(true);
    const t = setTimeout(async () => {
      try {
        const r = await api.get<R>(caminho, { signal: ctrl.signal });
        setEstado({ resposta: r, de: caminho, erro: null });
      } catch (err) {
        // A busca seguinte cancela a anterior: só o erro da última conta.
        if ((err as Error).name !== 'AbortError') setEstado({ resposta: null, de: caminho, erro: errorMessage(err) });
      } finally {
        if (!ctrl.signal.aborted) setCarregando(false);
      }
    }, ms);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [caminho, ms]);
  return { ...estado, carregando };
}

export interface OpcaoDaBusca {
  chave: string;
  conteudo: React.ReactNode;
}

/**
 * Campo de busca com a lista de resultados (combobox do ARIA, como a busca de pessoas): as setas escolhem, Enter pega a
 * opção ativa (sem opção ativa, `onEnter`), Esc fecha a lista sem fechar o diálogo em volta, o número de resultados é
 * anunciado ao leitor de tela e a lista não some ao clicar. O rótulo, a dica e o erro vêm do `Field` em volta.
 */
export function ComboBusca({
  id,
  texto,
  onTexto,
  opcoes,
  valida,
  carregando,
  anuncio,
  instrucoes,
  vazio,
  onEscolher,
  onEnter,
  onBlur,
  disabled,
  placeholder,
  rotuloDaLista,
}: {
  /** O id do campo (o `htmlFor` do Field). */
  id: string;
  texto: string;
  onTexto: (t: string) => void;
  /** As opções da busca do texto que está no campo. */
  opcoes: readonly OpcaoDaBusca[];
  /** As opções são da busca do texto de agora (a da busca anterior não conta). */
  valida: boolean;
  carregando: boolean;
  /** O texto anunciado (aria-live) da busca. */
  anuncio: string;
  /** Como usar o campo, para o leitor de tela. */
  instrucoes: string;
  /** O que mostrar quando a busca não achou nada (null: nada). */
  vazio: string | null;
  onEscolher: (indice: number) => void;
  /** Enter sem opção ativa (o código digitado). */
  onEnter?: () => void;
  onBlur?: () => void;
  disabled?: boolean;
  placeholder?: string;
  rotuloDaLista: string;
}) {
  const listaId = `${id}-lista`;
  const instrucoesId = `${id}-instrucoes`;
  const opcaoId = (i: number) => `${id}-opcao-${i}`;
  const caixa = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const [aberta, setAberta] = useState(false);
  const [ativo, setAtivo] = useState(-1);
  const total = valida ? opcoes.length : 0;
  const mostrar = aberta && total > 0;

  // A opção ativa volta ao começo a cada busca nova.
  useEffect(() => setAtivo(-1), [opcoes, valida]);
  useEffect(() => {
    if (ativo >= 0) document.getElementById(opcaoId(ativo))?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ativo]);

  // Esc com a lista aberta só fecha a lista: o diálogo em volta (Radix) ouve o Esc na captura do documento, por isso o
  // ouvinte fica na captura da janela, antes dele.
  useEffect(() => {
    if (!mostrar) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.activeElement !== campo.current) return;
      e.stopPropagation();
      e.preventDefault();
      setAberta(false);
      setAtivo(-1);
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [mostrar]);

  function escolher(i: number) {
    onEscolher(i);
    setAberta(false);
    setAtivo(-1);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return; // Ctrl+Enter é do formulário (salvar, assinar).
      const r = teclaNaLista(e.key, { termo: 'x', buscou: valida ? 'x' : '', total: opcoes.length, aberta, ativo });
      if (!r) {
        if (e.key === 'Enter' && onEnter) {
          e.preventDefault();
          onEnter();
          setAberta(false);
        }
        return;
      }
      e.preventDefault();
      if (r.escolhida !== null) escolher(r.escolhida);
      else {
        setAberta(true);
        setAtivo(r.ativo);
      }
    } else if (e.key === 'Tab') setAberta(false);
  }

  return (
    <div
      ref={caixa}
      className="relative"
      onBlur={(e) => {
        // Fecha só quando o foco sai do campo e da lista (o clique numa opção não fecha antes de escolher).
        if (!caixa.current?.contains(e.relatedTarget as Node | null)) {
          setAberta(false);
          onBlur?.();
        }
      }}
    >
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden />
      <Input
        ref={campo}
        id={id}
        type="search"
        value={texto}
        disabled={disabled}
        onChange={(e) => {
          onTexto(e.target.value);
          setAberta(true);
        }}
        onFocus={() => total > 0 && setAberta(true)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="pl-9"
        maxLength={TAMANHO_MAXIMO_DA_BUSCA}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={mostrar}
        aria-controls={listaId}
        aria-activedescendant={mostrar && ativo >= 0 ? opcaoId(ativo) : undefined}
        aria-describedby={instrucoesId}
      />
      <p id={instrucoesId} className="sr-only">
        {instrucoes}
      </p>
      <p className="sr-only" role="status">
        {anuncio}
      </p>
      <ul id={listaId} role="listbox" aria-label={rotuloDaLista} className={cn('absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg', !mostrar && 'hidden')}>
        {valida &&
          opcoes.map((o, i) => (
            <li
              key={o.chave}
              id={opcaoId(i)}
              role="option"
              aria-selected={i === ativo}
              className={cn('cursor-pointer px-3 py-2 text-left text-sm', i === ativo ? 'bg-brand-50 ring-1 ring-inset ring-brand-600' : 'hover:bg-slate-50')}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setAtivo(i)}
              onClick={() => escolher(i)}
            >
              {o.conteudo}
            </li>
          ))}
      </ul>
      {aberta && valida && !carregando && opcoes.length === 0 && vazio && <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-lg">{vazio}</div>}
    </div>
  );
}
