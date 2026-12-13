'use client';

import type { FilaPreceptoria, ItemAtendimento, SituacaoExibidaAtendimento } from '@omnisaude/shared';
import { PlayCircle } from 'lucide-react';
import Link from 'next/link';
import { Badge, RiskBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/cn';
import { formatCns } from '@/lib/format';
import { SeloDoAtendimento } from './cabecalho';
import { acaoDaLinha, contagemDoFiltro, corDaClassificacao, FILTROS_RAPIDOS, horaNoFuso, linhaDoResponsavel, marcasDaLinha, ORDEM_DOS_FILTROS, rotuloDoAgendamento, rotuloDoTipo, type FiltroRapido } from './regras';

export const linkDoAtendimento = (id: string) => `/atendimento?id=${encodeURIComponent(id)}`;

/**
 * As abas de Atendimentos: a lista e a Validação (a fila do preceptor, com prontuario.validar e o número que aguarda).
 * São links (cada uma é uma página), marcados com aria-current. `aguardando`: a contagem que a página já tem (a fila); sem
 * ela, a aba busca a fila.
 */
export function AbasDeAtendimentos({ ativa, aguardando }: { ativa: 'lista' | 'validacao'; aguardando?: number | null }) {
  const session = useSession();
  const validador = session.can('prontuario.validar');
  const fila = useApi<FilaPreceptoria>(validador && aguardando === undefined ? '/atendimento/preceptoria/fila' : null);
  if (!validador) return null;
  const n = aguardando === undefined ? (fila.data?.aguardando.length ?? null) : aguardando;
  const aba = (atual: boolean) =>
    cn(
      'inline-flex min-h-10 items-center gap-1 rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-600',
      atual ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-700 hover:bg-white/60',
    );
  return (
    <nav aria-label="Atendimentos e validação" className="flex w-fit flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
      <Link href="/atendimentos" aria-current={ativa === 'lista' ? 'page' : undefined} className={aba(ativa === 'lista')}>
        Atendimentos
      </Link>
      <Link href="/atendimentos/validacao" aria-current={ativa === 'validacao' ? 'page' : undefined} className={aba(ativa === 'validacao')}>
        Validação
        {/* O espaço antes do número separa as palavras para o leitor de tela (o flex já afasta na tela). */}
        {n !== null && (
          <span className="tabular-nums">
            {` (${n}`}
            <span className="sr-only"> aguardando</span>)
          </span>
        )}
      </Link>
    </nav>
  );
}

/** Os filtros rápidos pela situação exibida, com a contagem da API (o "Aguardando" junta o aberto e o classificado). */
export function ChipsDaSituacao({ valor, onChange, porSituacao }: { valor: FiltroRapido; onChange: (f: FiltroRapido) => void; porSituacao: Partial<Record<SituacaoExibidaAtendimento, number>> | null }) {
  return (
    <div role="group" aria-label="Situação" className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
      {ORDEM_DOS_FILTROS.map((f) => {
        const n = contagemDoFiltro(f, porSituacao);
        return (
          <button
            key={f}
            type="button"
            aria-pressed={valor === f}
            onClick={() => onChange(f)}
            className={
              valor === f
                ? 'min-h-9 rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-900 shadow-sm focus-visible:outline-2 focus-visible:outline-brand-600'
                : 'min-h-9 rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-brand-600'
            }
          >
            {FILTROS_RAPIDOS[f].rotulo}
            {n !== null && <span className="tabular-nums">{` (${n})`}</span>}
          </button>
        );
      })}
    </div>
  );
}

function Marcas({ i, data }: { i: ItemAtendimento; data: (v: string) => string }) {
  const marcas = marcasDaLinha(i, data);
  if (!marcas.length) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {marcas.map((m) => (
        <Badge key={m.rotulo} tone={m.tom} title={m.dica ?? undefined}>
          {m.rotulo}
          {m.dica && <span className="sr-only">: {m.dica}</span>}
        </Badge>
      ))}
    </span>
  );
}

function AcaoDaLinha({ i, onAssumir, assumindo }: { i: ItemAtendimento; onAssumir: (i: ItemAtendimento) => void; assumindo: string | null }) {
  if (acaoDaLinha(i) === 'ASSUMIR')
    return (
      <Button size="sm" onClick={() => onAssumir(i)} loading={assumindo === i.id} aria-label={`Assumir o atendimento de ${i.paciente.nome}`}>
        <PlayCircle className="h-4 w-4" aria-hidden /> Assumir
      </Button>
    );
  return (
    <Link
      href={linkDoAtendimento(i.id)}
      aria-label={`Abrir o atendimento de ${i.paciente.nome}`}
      className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand-600"
    >
      Abrir
    </Link>
  );
}

const agendamentoDaLinha = (i: ItemAtendimento) => rotuloDoAgendamento(i.agendamento) ?? `Sem agendamento · ${rotuloDoTipo(i.tipo)}`;

/**
 * Os atendimentos de uma página: a tabela no computador; os cartões no celular e no tablet (sem rolagem lateral). Cada um
 * com a hora e o número, a pessoa, o agendamento, a classificação, quem conduz, a situação e as marcas, e Assumir ou Abrir.
 */
export function TabelaDeAtendimentos({
  itens,
  larga,
  fuso,
  data,
  academico,
  onAssumir,
  assumindo,
}: {
  itens: readonly ItemAtendimento[];
  larga: boolean;
  fuso: string;
  data: (v: string) => string;
  academico: boolean;
  onAssumir: (i: ItemAtendimento) => void;
  assumindo: string | null;
}) {
  if (!larga)
    return (
      <ul className="flex flex-col gap-2" aria-label="Atendimentos">
        {itens.map((i) => {
          const cor = corDaClassificacao(i.classificacao);
          return (
            <li key={i.id} className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm tabular-nums text-slate-700">
                    {horaNoFuso(i.inicio, fuso)} · nº {i.codigo}
                  </p>
                  <p className="font-medium text-slate-900">{i.paciente.nome}</p>
                  <p className="text-xs text-slate-700">
                    {i.paciente.idade} anos{!academico && i.paciente.cns ? ` · CNS ${formatCns(i.paciente.cns)}` : ''}
                  </p>
                </div>
                <span className="flex flex-wrap items-center gap-1">
                  {cor && (
                    <span>
                      <span className="sr-only">Classificação de risco: </span>
                      <RiskBadge color={cor} compact />
                    </span>
                  )}
                  <SeloDoAtendimento exibida={i.exibida} />
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-700">{agendamentoDaLinha(i)}</p>
              <p className="text-sm text-slate-700">{linhaDoResponsavel(i)}</p>
              <Marcas i={i} data={data} />
              <div className="mt-2 flex justify-end">
                <AcaoDaLinha i={i} onAssumir={onAssumir} assumindo={assumindo} />
              </div>
            </li>
          );
        })}
      </ul>
    );
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <caption className="sr-only">Atendimentos</caption>
        <thead className="bg-slate-50 text-left text-xs text-slate-700">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Hora e nº
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Pessoa
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Agendamento
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Classificação
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Quem atende
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Situação
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              <span className="sr-only">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {itens.map((i) => {
            const cor = corDaClassificacao(i.classificacao);
            return (
              <tr key={i.id} className="align-top">
                <td className="px-3 py-2 tabular-nums text-slate-900">
                  {horaNoFuso(i.inicio, fuso)}
                  <span className="block text-xs text-slate-700">nº {i.codigo}</span>
                </td>
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  <span className="block font-medium text-slate-900">{i.paciente.nome}</span>
                  <span className="block text-xs text-slate-700">
                    {i.paciente.idade} anos{!academico && i.paciente.cns ? ` · CNS ${formatCns(i.paciente.cns)}` : ''}
                  </span>
                </th>
                <td className="px-3 py-2 text-slate-800">{agendamentoDaLinha(i)}</td>
                <td className="px-3 py-2">{cor ? <RiskBadge color={cor} compact /> : <span className="text-slate-700">—</span>}</td>
                <td className="px-3 py-2 text-slate-800">{linhaDoResponsavel(i)}</td>
                <td className="px-3 py-2">
                  <SeloDoAtendimento exibida={i.exibida} />
                  <Marcas i={i} data={data} />
                </td>
                <td className="px-3 py-2 text-right">
                  <AcaoDaLinha i={i} onAssumir={onAssumir} assumindo={assumindo} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
