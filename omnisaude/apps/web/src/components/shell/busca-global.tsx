'use client';

import { ArrowRight, Search, UserRound } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useState } from 'react';
import { PersonStatusBadges } from '@/components/patients/patient-search';
import { moverAtivo, telaCorresponde } from '@/components/patients/combobox';
import { useCamadaDosAvisos } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fmtDate, formatCns, formatCpf } from '@/lib/format';
import { itensDoMenu, type NavItem } from '@/lib/nav';
import { useSession } from '@/lib/session';
import type { Me, PatientSummary } from '@/lib/types';

/** Outros nomes pelos quais a tela é procurada. */
const SINONIMOS: Record<string, readonly string[]> = {
  '/pessoas': ['pacientes', 'cadastro', 'cidadão', 'prontuário'],
  '/recepcao': ['acolhimento', 'senha', 'chegada', 'novo cadastro'],
  '/agenda': ['agendamento', 'consulta', 'marcar', 'lista de espera', 'encaixe'],
  '/agenda/gerar': ['grade', 'vagas', 'cotas', 'turno', 'fichas', 'nova agenda'],
  '/agenda/manutencao': ['feriado', 'bloqueio', 'férias', 'ausência', 'remanejar', 'afetados', 'encaixe'],
  '/atendimentos': ['prontuário', 'consulta', 'fila', 'soap'],
  '/atendimentos/gerar': ['chegada', 'chegada em lote', 'faltas', 'fechar o dia', 'gerar atendimento'],
  '/encaminhamentos': ['encaminhamento', 'guia de referência', 'referência', 'contrarreferência', 'especialidade', 'sisreg'],
  '/regulacao': ['encaminhamento', 'especialidade', 'exame'],
  '/administracao': ['unidades', 'profissionais', 'usuários', 'cnes'],
  '/configuracoes': ['senha', 'conta', 'duas etapas'],
  '/triagem': ['risco', 'manchester'],
  '/farmacia': ['estoque', 'dispensação', 'medicamento'],
  '/relatorios': ['relatório', 'listagem', 'exportar', 'planilha', 'excel', 'pdf', 'csv', 'modelo', 'construtor', 'bi', 'inteligência artificial'],
};

/** Pessoas mostradas na busca global (a lista completa fica no módulo Pessoas). */
const MAX_PESSOAS = 6;
const MAX_TELAS = 8;

export interface OpcaoBusca {
  chave: string;
  grupo: 'pessoas' | 'telas';
  rotulo: string;
  href: string;
  pessoa?: PatientSummary;
  icone?: NavItem['icon'];
  detalhe?: string;
}

/** Telas do menu que o usuário vê e que correspondem ao texto (todas, sem texto). */
export function telasDaBusca(itens: NavItem[], termo: string): NavItem[] {
  return itens.filter((i) => telaCorresponde(i.label, termo, SINONIMOS[i.href])).slice(0, MAX_TELAS);
}

/** Texto anunciado ao leitor de tela com o resultado da busca global. */
export function anuncioGlobal(termo: string, pessoas: number, telas: number, buscandoPessoas: boolean): string {
  if (!termo.trim()) return `${telas} telas do menu. Digite para buscar pessoas e telas.`;
  if (buscandoPessoas) return 'Buscando…';
  const p = pessoas === 1 ? '1 pessoa' : `${pessoas} pessoas`;
  const t = telas === 1 ? '1 tela' : `${telas} telas`;
  return pessoas + telas === 0 ? 'Nada encontrado.' : `${p} e ${t}. Use as setas e Enter para abrir.`;
}

/**
 * Busca global do cabeçalho (botão ou Ctrl+K): pessoas por nome, CPF, CNS, nascimento ou telefone (para quem lê o
 * cadastro) e as telas do menu que o usuário vê. Diálogo com o foco preso e devolvido ao botão ao fechar, Esc para
 * sair, setas e Enter na lista e o resultado anunciado ao leitor de tela.
 */
export function BuscaGlobal() {
  const session = useSession();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // O clique no aviso não fecha a busca; o Esc fecha antes o aviso que apareceu com ela aberta.
  const camada = useCamadaDosAvisos(open);
  const me = session.me;
  if (!me) return null;
  return (
    <D.Root open={open} onOpenChange={setOpen}>
      <D.Trigger asChild>
        <button
          type="button"
          className="flex h-10 min-w-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-700 shadow-sm hover:bg-slate-50 md:min-w-56 md:justify-start"
          aria-keyshortcuts="Control+K Meta+K"
          aria-label="Buscar pessoas e telas, Ctrl K"
        >
          <Search className="h-4 w-4 shrink-0" aria-hidden />
          {/* O espaço entre o texto e o atalho: o axe junta o texto à vista sem separar os elementos (2.5.3). */}
          <span className="hidden md:inline">Buscar pessoas e telas</span>{' '}
          <kbd className="ml-auto hidden rounded border border-slate-300 bg-slate-50 px-1.5 font-sans text-xs text-slate-600 md:inline" aria-hidden>
            Ctrl K
          </kbd>
        </button>
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[1px]" />
        <D.Content
          className="fixed left-1/2 top-[8vh] z-50 flex max-h-[80dvh] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
          aria-describedby={undefined}
          {...camada}
        >
          <D.Title className="sr-only">Buscar pessoas e telas</D.Title>
          {open && <Painel me={me} podePessoas={session.can('paciente.ler')} onIr={() => setOpen(false)} />}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function Painel({ me, podePessoas, onIr }: { me: Me; podePessoas: boolean; onIr: () => void }) {
  const router = useRouter();
  const base = useId();
  const listId = `${base}-resultados`;
  const opcaoId = (chave: string) => `${base}-${chave}`;
  const [q, setQ] = useState('');
  const [pessoas, setPessoas] = useState<{ termo: string; lista: PatientSummary[] }>({ termo: '', lista: [] });
  const [ativo, setAtivo] = useState(0);
  const termo = q.trim();
  const buscaPessoas = podePessoas && (termo.length >= 3 || (/\d/.test(termo) && termo.length >= 2));
  const itens = useMemo(() => itensDoMenu(me), [me]);
  const vePessoas = itens.some((i) => i.href === '/pessoas');

  useEffect(() => {
    if (!buscaPessoas) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const lista = await api.get<PatientSummary[]>(`/patients?q=${encodeURIComponent(termo)}`, { signal: ctrl.signal });
        setPessoas({ termo, lista });
      } catch {
        if (!ctrl.signal.aborted) setPessoas({ termo, lista: [] });
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [termo, buscaPessoas]);

  const listaPessoas = buscaPessoas && pessoas.termo === termo ? pessoas.lista : [];
  const buscando = buscaPessoas && pessoas.termo !== termo;
  const telas = telasDaBusca(itens, termo);
  const opcoes: OpcaoBusca[] = [
    ...listaPessoas.slice(0, MAX_PESSOAS).map((p) => ({ chave: `p-${p.id}`, grupo: 'pessoas' as const, rotulo: p.name, href: `/paciente?id=${p.id}`, pessoa: p })),
    ...(vePessoas && buscaPessoas && listaPessoas.length > 0 ? [{ chave: 'p-todas', grupo: 'pessoas' as const, rotulo: `Ver todas as pessoas com “${termo}”`, href: `/pessoas?busca=${encodeURIComponent(termo)}` }] : []),
    ...telas.map((t) => ({ chave: `t-${t.href}`, grupo: 'telas' as const, rotulo: t.label, href: t.href, icone: t.icon })),
  ];
  const assinatura = opcoes.map((o) => o.chave).join('|');
  // A lista mudou: a primeira opção fica ativa (Enter abre o primeiro resultado).
  useEffect(() => setAtivo(0), [assinatura]);
  useEffect(() => {
    const o = opcoes[ativo];
    if (o) document.getElementById(opcaoId(o.chave))?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ativo, assinatura]);

  function ir(o: OpcaoBusca | undefined) {
    if (!o) return;
    onIr();
    router.push(o.href);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setAtivo((a) => moverAtivo(a, opcoes.length, e.key as 'ArrowDown' | 'ArrowUp'));
    } else if ((e.key === 'Home' || e.key === 'End') && e.ctrlKey) {
      e.preventDefault();
      setAtivo(moverAtivo(ativo, opcoes.length, e.key));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      ir(opcoes[ativo]);
    }
  }

  const grupo = (g: OpcaoBusca['grupo'], titulo: string) => {
    const doGrupo = opcoes.filter((o) => o.grupo === g);
    if (!doGrupo.length) return null;
    return (
      <div role="group" aria-labelledby={`${base}-${g}`} className="py-1">
        <div id={`${base}-${g}`} role="presentation" className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
          {titulo}
        </div>
        {doGrupo.map((o) => {
          const i = opcoes.indexOf(o);
          const Icone = o.icone ?? (o.pessoa ? UserRound : ArrowRight);
          return (
            <div
              key={o.chave}
              id={opcaoId(o.chave)}
              role="option"
              aria-selected={i === ativo}
              className={cn('mx-1 flex cursor-pointer items-start gap-3 rounded-md px-2 py-2', i === ativo ? 'bg-brand-50 ring-1 ring-inset ring-brand-600' : 'hover:bg-slate-50')}
              onMouseMove={() => setAtivo(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => ir(o)}
            >
              <Icone className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                  {o.rotulo}
                  {o.pessoa && <PersonStatusBadges person={o.pessoa} />}
                </span>
                {o.pessoa && (
                  <span className="block text-xs text-slate-600">
                    {fmtDate(o.pessoa.birthDate)} · {o.pessoa.age} anos
                    {o.pessoa.cpf ? ` · CPF ${formatCpf(o.pessoa.cpf)}` : o.pessoa.cns ? ` · CNS ${formatCns(o.pessoa.cns)}` : ''}
                    {o.pessoa.motherName ? ` · Mãe: ${o.pessoa.motherName}` : ''}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <>
      <div className="flex items-center gap-2 border-b border-slate-200 px-3">
        <Search className="h-5 w-5 shrink-0 text-slate-500" aria-hidden />
        <input
          autoFocus
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={podePessoas ? 'Nome, CPF, CNS, nascimento, telefone ou tela' : 'Nome da tela'}
          className="h-14 w-full bg-transparent text-base outline-none placeholder:text-slate-500"
          role="combobox"
          aria-label="Buscar pessoas e telas"
          aria-autocomplete="list"
          aria-expanded={opcoes.length > 0}
          aria-controls={listId}
          aria-activedescendant={opcoes[ativo] ? opcaoId(opcoes[ativo].chave) : undefined}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <p className="sr-only" role="status">
        {anuncioGlobal(termo, Math.min(listaPessoas.length, MAX_PESSOAS), telas.length, buscando)}
      </p>
      <div id={listId} role="listbox" aria-label="Resultados da busca" className="flex-1 overflow-y-auto pb-1">
        {grupo('pessoas', 'Pessoas')}
        {grupo('telas', 'Telas')}
      </div>
      {termo && !buscando && opcoes.length === 0 && <p className="px-4 py-6 text-center text-sm text-slate-600">Nada encontrado para “{termo}”.</p>}
      {podePessoas && !buscaPessoas && termo.length > 0 && <p className="px-4 pb-3 text-xs text-slate-600">Digite ao menos 3 letras para buscar pessoas.</p>}
      <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-600">
        <kbd className="font-sans">↑</kbd> <kbd className="font-sans">↓</kbd> escolhe · <kbd className="font-sans">Enter</kbd> abre · <kbd className="font-sans">Esc</kbd> fecha
      </p>
    </>
  );
}
