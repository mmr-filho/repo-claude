'use client';

import { MOTIVOS_AFETADO, SITUACOES_AGENDAMENTO, type AgendamentoAfetado, type ListaAfetados, type ResumoAgenda } from '@omnisaude/shared';
import { CalendarClock, Filter, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, EmptyState } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useApi } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import { LIMITE_DO_LOTE, consultaDosAfetados, fmtDiaLongo, gruposDeAfetados, linkDoDia } from './agenda-regras';
import type { FiltroDosAfetados } from './bloqueios';
import { LoteDialog, type AcaoDoLote } from './lote-afetados';

/** Caixa de marcar com o estado "alguns" (a agenda do dia com parte dos agendados escolhida). */
function CaixaDoGrupo({ marcados, total, onChange, rotulo }: { marcados: number; total: number; onChange: (marcar: boolean) => void; rotulo: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = marcados > 0 && marcados < total;
  }, [marcados, total]);
  return (
    <label className="flex items-center gap-2 text-sm text-slate-800">
      <input ref={ref} type="checkbox" className="h-4 w-4" checked={total > 0 && marcados === total} onChange={(e) => onChange(e.target.checked)} />
      {rotulo}
    </label>
  );
}

function LinhaDoAfetado({ a, podeAgir, marcado, onMarcar }: { a: AgendamentoAfetado; podeAgir: boolean; marcado: boolean; onMarcar: (m: boolean) => void }) {
  const ag = a.agendamento;
  const id = `afetado-${ag.id}`;
  const conteudo = (
    <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-start sm:gap-4">
      <span className="w-20 shrink-0 font-medium tabular-nums text-slate-900">{ag.rotulo}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-slate-900">{ag.paciente.nome}</span>
        <span className="block text-xs text-slate-600">
          {ag.paciente.idade} anos · {ag.tipo.rotulo}
          {ag.solicitante.id !== ag.unidade.id ? ` · solicitante: ${ag.solicitante.nome}` : ''}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-1">
        <Badge tone="amber">{MOTIVOS_AFETADO[a.motivo]}</Badge>
        <Badge tone={ag.situacao === 'CONFIRMADO' ? 'green' : 'slate'}>{SITUACOES_AGENDAMENTO[ag.situacao]}</Badge>
        {ag.encaixe && <Badge tone="violet">Encaixe</Badge>}
        {ag.canal === 'REGULACAO' && <Badge tone="blue">Da regulação</Badge>}
      </span>
    </div>
  );
  return (
    <li className="flex items-start gap-3 py-2 text-sm">
      {podeAgir ? (
        <>
          <input id={id} type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={marcado} onChange={(e) => onMarcar(e.target.checked)} aria-describedby={`${id}-motivo`} />
          <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer">
            {conteudo}
          </label>
        </>
      ) : (
        conteudo
      )}
      <span id={`${id}-motivo`} className="sr-only">
        {a.descricao}
      </span>
    </li>
  );
}

/**
 * Os agendados afetados (Manutenção da agenda): os que a grade nova, o feriado, o bloqueio, a ausência ou o
 * encerramento deixaram fora, por data e agenda, com o motivo e o link para o dia. Com agenda.gerir ou agenda.marcar, a
 * seleção e as ações do lote (remanejar, cancelar) e, depois, quem avisar. `focarAoAbrir` (uma vez): vindo do botão
 * "Remanejar ou cancelar e avisar" de outra aba, o foco vem para o título (o diálogo que o tinha saiu da tela).
 */
export function Afetados({ filtroInicial, focarAoAbrir }: { filtroInicial: FiltroDosAfetados; focarAoAbrir?: () => boolean }) {
  const session = useSession();
  const titulo = useRef<HTMLSpanElement>(null);
  const focoDeVolta = () => titulo.current;
  useEffect(() => {
    if (focarAoAbrir?.()) titulo.current?.focus();
    // Só ao abrir: quem pede o foco é o botão da outra aba, uma vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const podeAgir = session.can('agenda.gerir') || session.can('agenda.marcar');
  const [filtro, setFiltro] = useState({ agendaId: filtroInicial.agendaId ?? '', profissionalId: filtroInicial.profissionalId ?? '', de: filtroInicial.de ?? '', ate: filtroInicial.ate ?? '' });
  const [versao, setVersao] = useState(0);
  const lista = useApi<ListaAfetados>(consultaDosAfetados(filtro), [versao]);
  // No celular os filtros ficam num painel que abre pelo botão (o botão conta os ligados).
  const [painel, setPainel] = useState(false);
  const ligados = [filtro.agendaId, filtro.profissionalId, filtro.de, filtro.ate].filter(Boolean).length;
  const agendas = useApi<ResumoAgenda[]>('/agenda/agendas?situacao=TODAS');
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  // O lote leva a escolha do momento em que abre (o resultado mostra os nomes mesmo depois de a lista recarregar).
  const [lote, setLote] = useState<{ acao: AcaoDoLote; itens: AgendamentoAfetado[] } | null>(null);
  const [chaveDoLote, setChaveDoLote] = useState(0);
  // Em tempo real, só fora do lote: o resultado aberto não some com a mudança que ele mesmo fez.
  useRealtime('agenda.alterada', () => {
    if (!lote) setVersao((v) => v + 1);
  });
  const afetados = useMemo(() => lista.data?.afetados ?? [], [lista.data]);
  const grupos = useMemo(() => gruposDeAfetados(afetados), [afetados]);
  // A seleção só com os que continuam na lista (depois de recarregar, os remanejados e cancelados saem).
  const escolhidos = useMemo(() => afetados.filter((a) => marcados.has(a.agendamento.id)), [afetados, marcados]);
  const profissionais = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of agendas.data ?? []) m.set(a.profissional.id, a.profissional.nome);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [agendas.data]);
  const destinos = useMemo(() => (agendas.data ?? []).filter((a) => a.situacao === 'ATIVA' && a.ofereceVagas), [agendas.data]);
  const marcar = (ids: string[], sim: boolean) =>
    setMarcados((s) => {
      const n = new Set(s);
      for (const id of ids) {
        if (sim) n.add(id);
        else n.delete(id);
      }
      return n;
    });
  const abrirLote = (acao: AcaoDoLote) => {
    setChaveDoLote((c) => c + 1);
    setLote({ acao, itens: escolhidos });
  };
  const total = lista.data?.total ?? 0;

  return (
    <Card>
      <CardHeader
        title={
          <span ref={titulo} tabIndex={-1} className="rounded-sm">
            Agendados afetados
          </span>
        }
        description="De hoje em diante: os que caíram num feriado, bloqueio ou ausência, ficaram fora da grade nova ou numa agenda encerrada."
      />
      <CardBody className="flex flex-col gap-4">
        <Button variant="secondary" className="self-start sm:hidden" aria-expanded={painel} aria-controls="af-filtros" onClick={() => setPainel((p) => !p)}>
          <Filter className="h-4 w-4" aria-hidden /> Filtros{ligados ? ` (${ligados})` : ''}
        </Button>
        <div id="af-filtros" className={`${painel ? 'flex' : 'hidden'} flex-wrap items-end gap-3 sm:flex`}>
          <Field label="Agenda" htmlFor="af-agenda" className="w-full sm:w-64">
            <Select id="af-agenda" value={filtro.agendaId} onChange={(e) => setFiltro((f) => ({ ...f, agendaId: e.target.value }))}>
              <option value="">Todas</option>
              {(agendas.data ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.codigo} · {a.nome}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Profissional" htmlFor="af-prof" className="w-full sm:w-56">
            <Select id="af-prof" value={filtro.profissionalId} onChange={(e) => setFiltro((f) => ({ ...f, profissionalId: e.target.value }))}>
              <option value="">Todos</option>
              {profissionais.map(([id, nome]) => (
                <option key={id} value={id}>
                  {nome}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="De" htmlFor="af-de" className="w-full sm:w-40">
            <Input id="af-de" type="date" value={filtro.de} onChange={(e) => setFiltro((f) => ({ ...f, de: e.target.value }))} />
          </Field>
          <Field label="Até" htmlFor="af-ate" className="w-full sm:w-40">
            <Input id="af-ate" type="date" value={filtro.ate} onChange={(e) => setFiltro((f) => ({ ...f, ate: e.target.value }))} />
          </Field>
        </div>
        <p className="text-xs text-slate-600">Sem período: de hoje até o fim do horizonte de cada agenda.</p>
        <p className="sr-only" aria-live="polite">
          {lista.data ? `${total} ${total === 1 ? 'agendado afetado' : 'agendados afetados'}.` : ''}
        </p>
        {lista.error && (
          <Alert tone="error">
            {lista.error}{' '}
            <Button variant="link" size="sm" onClick={() => void lista.reload()}>
              Tentar de novo
            </Button>
          </Alert>
        )}
        {lista.loading && !lista.data ? (
          <Spinner />
        ) : !afetados.length ? (
          lista.data && <EmptyState title="Nenhum agendado afetado" description="Os agendados que um feriado, bloqueio, ausência ou grade nova deixar fora aparecem aqui." />
        ) : (
          <>
            {total > afetados.length && (
              <Alert tone="info">
                Mostrando {afetados.length} de {total}: filtre por agenda ou período para ver os outros.
              </Alert>
            )}
            {podeAgir && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <CaixaDoGrupo
                  marcados={escolhidos.length}
                  total={afetados.length}
                  rotulo={`Todos (${afetados.length})`}
                  onChange={(sim) =>
                    marcar(
                      afetados.map((a) => a.agendamento.id),
                      sim,
                    )
                  }
                />
                <span className="text-sm text-slate-700" aria-live="polite">
                  {escolhidos.length} {escolhidos.length === 1 ? 'escolhido' : 'escolhidos'}
                  {escolhidos.length > LIMITE_DO_LOTE ? ` (até ${LIMITE_DO_LOTE} por vez)` : ''}
                </span>
                <span className="flex flex-1 flex-wrap justify-end gap-2">
                  <Button size="sm" disabled={!escolhidos.length} onClick={() => abrirLote('REMANEJAR')}>
                    <CalendarClock className="h-4 w-4" aria-hidden /> Remanejar
                  </Button>
                  <Button size="sm" variant="secondary" disabled={!escolhidos.length} onClick={() => abrirLote('CANCELAR')}>
                    <XCircle className="h-4 w-4" aria-hidden /> Cancelar e avisar
                  </Button>
                  {escolhidos.length > 0 && (
                    <Button size="sm" variant="ghost" onClick={() => setMarcados(new Set())}>
                      Limpar a escolha
                    </Button>
                  )}
                </span>
              </div>
            )}
            <div className="flex flex-col gap-5">
              {grupos.map((g) => (
                <section key={g.data} aria-labelledby={`af-dia-${g.data}`} className="flex flex-col gap-3">
                  <h3 id={`af-dia-${g.data}`} className="text-base font-semibold text-slate-900">
                    {fmtDiaLongo(g.data)} <span className="font-normal text-slate-600">· {g.total}</span>
                  </h3>
                  {g.agendas.map((ga) => {
                    const ids = ga.itens.map((a) => a.agendamento.id);
                    const marcadosNoGrupo = ids.filter((id) => marcados.has(id)).length;
                    return (
                      <div key={ga.agenda.id} className="rounded-lg border border-slate-200 px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                          {podeAgir ? (
                            <CaixaDoGrupo marcados={marcadosNoGrupo} total={ids.length} onChange={(sim) => marcar(ids, sim)} rotulo={`${ga.agenda.codigo} · ${ga.agenda.nome} (${ids.length})`} />
                          ) : (
                            <p className="text-sm font-medium text-slate-800">
                              {ga.agenda.codigo} · {ga.agenda.nome} ({ids.length})
                            </p>
                          )}
                          <Link href={linkDoDia({ agenda: ga.agenda, data: g.data })} className="text-sm font-medium text-brand-700 underline underline-offset-2">
                            Abrir o dia
                            <span className="sr-only">
                              {' '}
                              {fmtDiaLongo(g.data)} da agenda {ga.agenda.nome}
                            </span>
                          </Link>
                        </div>
                        <ul className="divide-y divide-slate-100">
                          {ga.itens.map((a) => (
                            <LinhaDoAfetado key={a.agendamento.id} a={a} podeAgir={podeAgir} marcado={marcados.has(a.agendamento.id)} onMarcar={(sim) => marcar([a.agendamento.id], sim)} />
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </section>
              ))}
            </div>
          </>
        )}
      </CardBody>
      {lote && (
        <LoteDialog
          key={chaveDoLote}
          acao={lote.acao}
          selecionados={lote.itens}
          agendas={destinos}
          open
          onOpenChange={(o) => {
            if (o) return;
            setLote(null);
            setVersao((v) => v + 1);
          }}
          onFeito={() => setMarcados(new Set())}
          focoDeVolta={focoDeVolta}
        />
      )}
    </Card>
  );
}
