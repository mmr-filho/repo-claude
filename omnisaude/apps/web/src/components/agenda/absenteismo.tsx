'use client';

import type { LinhaAbsenteismo } from '@omnisaude/shared';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useApi } from '@/lib/hooks';
import { periodoPadraoDoAbsenteismo, taxaDeFaltas, totaisDoAbsenteismo, validarPeriodoDaLista } from './agendamentos-regras';
import { useTelaLarga } from './hooks';

/** O período do absenteísmo vai até um ano. */
const MAX_DIAS = 366;

/**
 * Absenteísmo por agenda (GET /agenda/absenteismo?de=&ate=, datas civis inclusivas): os agendamentos do período (sem os
 * cancelados e os remarcados), as faltas com a taxa, as chegadas e os que ficaram sem baixa (a baixa de faltas resolve).
 */
export function Absenteismo({ hoje, versao }: { hoje: string; versao: number }) {
  const base = useId();
  const larga = useTelaLarga(768);
  const [periodo, setPeriodo] = useState(() => periodoPadraoDoAbsenteismo(hoje));
  const erros = validarPeriodoDaLista(periodo.de, periodo.ate, MAX_DIAS);
  const r = useApi<LinhaAbsenteismo[]>(Object.keys(erros).length ? null : `/agenda/absenteismo?de=${periodo.de}&ate=${periodo.ate}`, [versao]);
  const linhas = r.data ?? [];
  const total = totaisDoAbsenteismo(linhas);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="De" htmlFor={`${base}-de`} error={erros.de} className="w-40">
          <Input id={`${base}-de`} type="date" value={periodo.de} max={hoje} onChange={(e) => setPeriodo((p) => ({ ...p, de: e.target.value }))} />
        </Field>
        <Field label="Até" htmlFor={`${base}-ate`} error={erros.ate} className="w-40">
          <Input id={`${base}-ate`} type="date" value={periodo.ate} min={periodo.de} onChange={(e) => setPeriodo((p) => ({ ...p, ate: e.target.value }))} />
        </Field>
      </div>
      {r.error ? (
        <Alert tone="error">
          {r.error}{' '}
          <Button variant="link" size="sm" onClick={() => void r.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : r.loading && !r.data ? (
        <Spinner label="Calculando o absenteísmo…" />
      ) : !linhas.length ? (
        <p className="text-sm text-slate-700">Nenhum agendamento no período.</p>
      ) : larga ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <caption className="sr-only">Absenteísmo por agenda no período</caption>
            <thead className="bg-slate-50 text-left text-xs text-slate-700">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Agenda
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Agendados
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Faltas
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Taxa de faltas
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Chegaram
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Sem baixa
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {linhas.map((l) => (
                <tr key={l.agenda.id}>
                  <th scope="row" className="px-3 py-2 text-left font-medium text-slate-900">
                    {l.agenda.codigo} · {l.agenda.nome}
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">{l.total}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.faltas}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{taxaDeFaltas(l)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.atendidos}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.semBaixa}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold">
              <tr>
                <th scope="row" className="px-3 py-2 text-left">
                  Total
                </th>
                <td className="px-3 py-2 text-right tabular-nums">{total.total}</td>
                <td className="px-3 py-2 text-right tabular-nums">{total.faltas}</td>
                <td className="px-3 py-2 text-right tabular-nums">{taxaDeFaltas(total)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{total.atendidos}</td>
                <td className="px-3 py-2 text-right tabular-nums">{total.semBaixa}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Absenteísmo por agenda no período">
          {[...linhas.map((l) => ({ chave: l.agenda.id, nome: `${l.agenda.codigo} · ${l.agenda.nome}`, l })), { chave: 'total', nome: 'Total', l: total }].map(({ chave, nome, l }) => (
            <li key={chave} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
              <p className="font-medium text-slate-900">{nome}</p>
              <p className="text-slate-700">
                {l.total} agendados · {l.faltas} faltas ({taxaDeFaltas(l)}) · {l.atendidos} chegaram · {l.semBaixa} sem baixa
              </p>
            </li>
          ))}
        </ul>
      )}
      {total.semBaixa > 0 && <Alert tone="warn">{total.semBaixa} agendados de dias que passaram ainda sem a falta lançada: use a baixa de faltas do dia.</Alert>}
    </div>
  );
}
