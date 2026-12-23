'use client';

import type { DiasDaAgenda, ListaAgendamentos, ResumoAgenda } from '@omnisaude/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Alert, Spinner } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fmtDiaCurto, fmtDiaLongo } from './agenda-regras';
import {
  celulasDaSemana,
  consultaDosAgendamentos,
  contagemPorAgendaEDia,
  extrasDaCelula,
  feriadosDaSemana,
  filtraAgendados,
  filtroDaLista,
  nomeDaCelula,
  rotuloDaSemana,
  textoDaCelula,
  type CelulaDaSemana,
  type FiltrosRapidos,
} from './agendamentos-regras';
import { useTelaLarga } from './hooks';

interface EstadoDaSemana {
  /** O que foi buscado (as agendas, a semana e o filtro): ao recarregar o mesmo, os números de antes ficam à vista. */
  chave: string;
  linhas: CelulaDaSemana[][];
  carregando: boolean;
  erro: string | null;
  /** A contagem do filtro passou de uma página (200): os números do filtro são parciais. */
  parcial: boolean;
}

/**
 * Os dias da semana de cada agenda (GET /agenda/agendas/:id/dias, uma por agenda) e, com a situação ou a solicitante
 * escolhidas, os agendados que passam no filtro (GET /agenda/agendamentos da semana).
 */
function useSemana(agendas: readonly ResumoAgenda[], datas: readonly string[], filtros: FiltrosRapidos, versao: string): EstadoDaSemana {
  const de = datas[0]!;
  const ate = datas[datas.length - 1]!;
  const filtrando = filtraAgendados(filtros);
  const base = [agendas.map((a) => a.id).join(','), de, ate, filtros.situacao, filtros.solicitanteId, filtros.cbo].join('|');
  const chave = `${base}|${versao}`;
  const [estado, setEstado] = useState<EstadoDaSemana>({ chave: '', linhas: [], carregando: true, erro: null, parcial: false });
  useEffect(() => {
    if (!agendas.length) return;
    const controle = new AbortController();
    setEstado((s) => ({ ...s, carregando: true, erro: null }));
    const umaAgenda = agendas.length === 1 ? agendas[0]!.id : '';
    const consulta = filtrando
      ? consultaDosAgendamentos(filtroDaLista(de, { ate, agendaId: umaAgenda, cbo: umaAgenda ? '' : filtros.cbo, solicitanteId: filtros.solicitanteId }), {
          situacao: filtros.situacao ? [filtros.situacao] : undefined,
          porPagina: 200,
        })
      : null;
    Promise.all([
      Promise.all(agendas.map((a) => api.get<DiasDaAgenda>(`/agenda/agendas/${encodeURIComponent(a.id)}/dias?de=${de}&ate=${ate}`, { signal: controle.signal }))),
      consulta ? api.get<ListaAgendamentos>(consulta, { signal: controle.signal }) : Promise.resolve(null),
    ])
      .then(([dias, lista]) => {
        const contagem = lista ? contagemPorAgendaEDia(lista.itens, filtros) : null;
        setEstado({ chave: base, linhas: dias.map((d, i) => celulasDaSemana(d.dias, datas, contagem, agendas[i]!.id)), carregando: false, erro: null, parcial: !!lista && lista.total > lista.itens.length });
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setEstado((s) => ({ ...s, carregando: false, erro: errorMessage(err) }));
      });
    return () => controle.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);
  const atual = estado.chave === base;
  return { chave: base, linhas: atual ? estado.linhas : [], carregando: !atual || estado.carregando, erro: estado.erro, parcial: atual && estado.parcial };
}

function ConteudoDaCelula({ c }: { c: CelulaDaSemana }) {
  return (
    <>
      <span className="block font-medium tabular-nums">{textoDaCelula(c)}</span>
      {/* O espaço no começo de cada linha separa as palavras no texto à vista que o axe compara com o nome (2.5.3). */}
      {extrasDaCelula(c).map((x) => (
        <span key={x} className="block text-xs text-slate-700">
          {' '}
          {x}
        </span>
      ))}
      {c.fechado && <span className="block text-xs">{` ${c.fechado}`}</span>}
    </>
  );
}

const CELULA = 'w-full rounded-md border px-2 py-1.5 text-left text-sm transition-colors hover:bg-slate-50';
const tomDaCelula = (c: CelulaDaSemana) =>
  c.fechado
    ? 'border-amber-200 bg-amber-50 text-amber-900'
    : !c.oferecidas
      ? 'border-slate-200 bg-slate-50 text-slate-700'
      : c.livres
        ? 'border-emerald-200 bg-white text-slate-900'
        : 'border-slate-200 bg-white text-slate-900';

/**
 * A semana (presentacional): no computador, uma tabela com as agendas nas linhas e os sete dias nas colunas (as livres e
 * as oferecidas, os encaixes, os agendados do filtro e os feriados no cabeçalho); no celular e no tablet, uma fila de
 * dias, cada um com as agendas. Cada célula é um botão que abre o dia.
 */
export function SemanaTabela({
  agendas,
  linhas,
  datas,
  hoje,
  larga,
  onAbrir,
}: {
  agendas: readonly Pick<ResumoAgenda, 'id' | 'codigo' | 'nome'>[];
  linhas: readonly (readonly CelulaDaSemana[])[];
  datas: readonly string[];
  hoje: string;
  larga: boolean;
  onAbrir: (agendaId: string, data: string) => void;
}) {
  const feriados = feriadosDaSemana(linhas);
  if (larga)
    return (
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[56rem] table-fixed text-sm">
          <caption className="sr-only">Vagas livres e oferecidas da semana de {rotuloDaSemana(datas[0]!)}, por agenda e dia</caption>
          <thead className="bg-slate-50 text-left text-xs text-slate-700">
            <tr>
              <th scope="col" className="w-48 px-3 py-2 font-medium">
                Agenda
              </th>
              {datas.map((d) => (
                <th key={d} scope="col" className={cn('px-2 py-2 align-top font-medium', d === hoje && 'bg-brand-50 text-brand-900')} aria-current={d === hoje ? 'date' : undefined}>
                  <span className="block">{fmtDiaCurto(d)}</span>
                  {(feriados.get(d) ?? []).map((f) => (
                    <span key={f} className="block font-normal text-amber-900">
                      {f}
                    </span>
                  ))}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {agendas.map((a, i) => (
              <tr key={a.id}>
                <th scope="row" className="px-3 py-2 text-left align-top font-medium text-slate-900">
                  {a.codigo} · {a.nome}
                </th>
                {(linhas[i] ?? []).map((c) => (
                  <td key={c.data} className="px-1.5 py-1.5 align-top">
                    <button type="button" className={cn(CELULA, tomDaCelula(c))} aria-label={nomeDaCelula(a, c)} onClick={() => onAbrir(a.id, c.data)}>
                      <ConteudoDaCelula c={c} />
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  return (
    <ol className="flex flex-col gap-3" aria-label={`Semana de ${rotuloDaSemana(datas[0]!)}`}>
      {datas.map((d, j) => (
        <li key={d} className="rounded-xl border border-slate-200 bg-white p-3" aria-current={d === hoje ? 'date' : undefined}>
          <h3 className="text-sm font-semibold text-slate-900">
            {fmtDiaLongo(d)}
            {d === hoje ? ' (hoje)' : ''}
          </h3>
          {(feriados.get(d) ?? []).map((f) => (
            <p key={f} className="text-xs text-amber-900">
              {f}
            </p>
          ))}
          <ul className="mt-2 flex flex-col gap-2">
            {agendas.map((a, i) => {
              const c = linhas[i]?.[j];
              if (!c) return null;
              return (
                <li key={a.id}>
                  <button type="button" className={cn(CELULA, tomDaCelula(c))} onClick={() => onAbrir(a.id, c.data)}>
                    <span className="block text-xs font-medium text-slate-700">
                      {a.codigo} · {a.nome}
                    </span>
                    <ConteudoDaCelula c={c} />
                  </button>
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}

/** A visão da semana: busca os dias das agendas e mostra a tabela (ou a fila de dias no celular). */
export function Semana({
  agendas,
  datas,
  hoje,
  filtros,
  versao,
  onAbrir,
}: {
  agendas: readonly ResumoAgenda[];
  datas: readonly string[];
  hoje: string;
  filtros: FiltrosRapidos;
  versao: number;
  onAbrir: (agendaId: string, data: string) => void;
}) {
  const larga = useTelaLarga(1024);
  const [tentativa, setTentativa] = useState(0);
  const s = useSemana(agendas, datas, filtros, `${versao}.${tentativa}`);
  if (s.erro && !s.linhas.length)
    return (
      <Alert tone="error">
        Não foi possível carregar a semana: {s.erro}{' '}
        <Button variant="link" size="sm" onClick={() => setTentativa((t) => t + 1)}>
          Tentar de novo
        </Button>
      </Alert>
    );
  if (!s.linhas.length) return <Spinner label="Carregando a semana…" />;
  return (
    <div className="flex flex-col gap-3">
      {s.erro && (
        <Alert tone="warn">
          Não foi possível atualizar a semana ({s.erro}): os números podem estar desatualizados.{' '}
          <Button variant="link" size="sm" onClick={() => setTentativa((t) => t + 1)}>
            Tentar de novo
          </Button>
        </Alert>
      )}
      {s.parcial && <Alert tone="info">Mais de 200 agendados no filtro: os números do filtro contam só os 200 primeiros.</Alert>}
      <SemanaTabela agendas={agendas} linhas={s.linhas} datas={datas} hoje={hoje} larga={larga} onAbrir={onAbrir} />
    </div>
  );
}
