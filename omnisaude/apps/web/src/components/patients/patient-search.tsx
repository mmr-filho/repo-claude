'use client';

import { Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fmtDate, formatCns, formatCpf } from '@/lib/format';
import type { PatientSummary } from '@/lib/types';
import { anuncioDaBusca, teclaNaLista } from './combobox';

/** Letras para começar a buscar pelo nome (documento, data e código buscam com menos). */
const MINIMO = 3;
/** Quantas pessoas a busca rápida da API devolve. */
const LIMITE = 20;

const podeBuscar = (termo: string) => termo.length >= MINIMO || (/\d/.test(termo) && termo.length >= 2);

/** Selos de situação da pessoa nas listas: falecida (com a data) e cadastro inativo. */
export function PersonStatusBadges({ person, className }: { person: Pick<PatientSummary, 'deceasedAt' | 'status' | 'sex'>; className?: string }) {
  if (!person.deceasedAt && person.status !== 'INATIVO') return null;
  return (
    <span className={cn('inline-flex flex-wrap gap-1', className)}>
      {person.deceasedAt && (
        <Badge tone="red">
          {person.sex === 'F' ? 'Falecida' : 'Falecido'} em {fmtDate(person.deceasedAt)}
        </Badge>
      )}
      {person.status === 'INATIVO' && <Badge tone="amber">Cadastro inativo</Badge>}
    </span>
  );
}

/**
 * Busca de pessoa por nome (sem acento, palavras em qualquer ordem), CPF, CNS, data de nascimento, telefone ou código
 * do sistema anterior, com os resultados enquanto digita. Combobox acessível: setas para escolher, Enter para abrir,
 * Esc para fechar a lista (ou limpar), o número de resultados anunciado ao leitor de tela; a lista não some ao clicar.
 */
export function PatientSearch({
  onSelect,
  autoFocus,
  placeholder,
  label = 'Buscar pessoa',
}: {
  onSelect: (p: PatientSummary) => void;
  autoFocus?: boolean;
  placeholder?: string;
  /** Nome do campo para o leitor de tela. */
  label?: string;
}) {
  const base = useId();
  const listId = `${base}-lista`;
  const instrucoesId = `${base}-instrucoes`;
  const opcaoId = (i: number) => `${base}-opcao-${i}`;
  const caixa = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  // A lista fica junto do termo que a buscou: só vale (aparece, anda com as setas, escolhe com Enter) enquanto o campo
  // tiver esse termo; a da busca anterior não conta enquanto a do termo novo não volta.
  const [busca, setBusca] = useState<{ termo: string; lista: PatientSummary[] }>({ termo: '', lista: [] });
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const termo = q.trim();

  useEffect(() => {
    setActive(-1);
    if (!podeBuscar(termo)) {
      setBusca({ termo: '', lista: [] });
      setLoading(false);
      setErro(null);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await api.get<PatientSummary[]>(`/patients?q=${encodeURIComponent(termo)}`, { signal: ctrl.signal });
        setBusca({ termo, lista: r });
        setActive(-1);
        setErro(null);
        setOpen(true);
      } catch (err) {
        // A busca seguinte cancela a anterior: só o erro da última conta.
        if ((err as Error).name !== 'AbortError') setErro(errorMessage(err));
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [termo]);

  // A opção ativa fica visível na lista que rola.
  useEffect(() => {
    if (active >= 0) document.getElementById(opcaoId(active))?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  function escolher(p: PatientSummary) {
    onSelect(p);
    setOpen(false);
    setActive(-1);
    setQ('');
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
      const r = teclaNaLista(e.key, { termo, buscou: busca.termo, total: busca.lista.length, aberta: open, ativo: active });
      if (!r) return;
      e.preventDefault();
      if (r.escolhida !== null) escolher(busca.lista[r.escolhida]);
      else {
        setOpen(true);
        setActive(r.ativo);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setActive(-1);
      } else if (q) {
        e.preventDefault();
        setQ('');
      }
    } else if (e.key === 'Tab') setOpen(false);
  }

  const results = busca.termo === termo ? busca.lista : [];
  const mostrar = open && podeBuscar(termo) && busca.termo === termo;
  const anuncio = anuncioDaBusca({ termo, minimo: MINIMO, carregando: loading, erro, total: results.length, limite: LIMITE });

  return (
    <div
      ref={caixa}
      className="relative"
      onBlur={(e) => {
        // Fecha só quando o foco sai do campo e da lista (o clique numa opção não fecha antes de escolher).
        if (!caixa.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden />
      <Input
        type="search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => results.length && setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={placeholder ?? 'Nome, CPF, CNS, nascimento ou telefone'}
        className="pl-9"
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={mostrar && results.length > 0}
        aria-controls={listId}
        aria-activedescendant={mostrar && active >= 0 ? opcaoId(active) : undefined}
        aria-describedby={instrucoesId}
      />
      <p id={instrucoesId} className="sr-only">
        Digite o nome, o CPF, o CNS, a data de nascimento, o telefone ou o código do sistema anterior. Use as setas para escolher e Enter para abrir.
      </p>
      <p className="sr-only" role="status">
        {anuncio}
      </p>
      <ul
        id={listId}
        role="listbox"
        aria-label={`Resultados: ${label.toLowerCase()}`}
        className={cn('absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg', !(mostrar && results.length > 0) && 'hidden')}
      >
        {results.map((p, i) => (
          <li
            key={p.id}
            id={opcaoId(i)}
            role="option"
            aria-selected={i === active}
            className={cn('flex cursor-pointer flex-col items-start gap-0.5 px-3 py-2 text-left', i === active ? 'bg-brand-50 ring-1 ring-inset ring-brand-600' : 'hover:bg-slate-50')}
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => setActive(i)}
            onClick={() => escolher(p)}
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{p.name}</span>
              <PersonStatusBadges person={p} />
            </span>
            <span className="text-xs text-slate-600">
              {fmtDate(p.birthDate)} · {p.age} anos · {p.sex === 'F' ? 'Feminino' : 'Masculino'}
              {p.cpf ? ` · CPF ${formatCpf(p.cpf)}` : p.cns ? ` · CNS ${formatCns(p.cns)}` : ''}
              {p.motherName ? ` · Mãe: ${p.motherName}` : ''}
              {p.legacyCode ? ` · Código anterior ${p.legacyCode}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {mostrar && results.length === 0 && !loading && (
        <div className="absolute z-20 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 shadow-lg">{erro ? `Não foi possível buscar: ${erro}` : 'Nenhuma pessoa encontrada.'}</div>
      )}
    </div>
  );
}
