'use client';

import type { ItemEncaminhamento, PrioridadeRegulacao, SituacaoExibidaEncaminhamento } from '@omnisaude/shared';
import { Badge } from '@/components/ui/badge';
import { formatCns } from '@/lib/format';
import { contagemDaSituacao, linhaDaMarcacao, ORDEM_DAS_SITUACOES, rotuloCurtoDaVia, rotuloDaPrioridade, rotuloDaSituacao, rotuloDoTipo, TOM_DA_PRIORIDADE, TOM_DA_SITUACAO, type Lado } from './regras';

/*
 * A lista dos encaminhamentos (docs/ATENDIMENTO.md, 8.4): os selos da situação e da prioridade (o texto sempre junto da
 * cor), os chips da situação exibida com a contagem e a tabela (os cartões no celular e no tablet, sem rolagem lateral).
 * O protocolo de cada linha é o botão que abre o detalhe: `Enter` abre a linha em foco e as setas andam entre as linhas.
 */

export function SeloDaSituacao({ exibida }: { exibida: SituacaoExibidaEncaminhamento }) {
  return <Badge tone={TOM_DA_SITUACAO[exibida] ?? 'slate'}>{rotuloDaSituacao(exibida)}</Badge>;
}

export function SeloDaPrioridade({ prioridade }: { prioridade: PrioridadeRegulacao }) {
  return (
    <Badge tone={TOM_DA_PRIORIDADE[prioridade] ?? 'slate'}>
      <span className="sr-only">Prioridade: </span>
      {rotuloDaPrioridade(prioridade)}
    </Badge>
  );
}

const chip = (ativo: boolean) =>
  ativo
    ? 'min-h-9 rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-900 shadow-sm focus-visible:outline-2 focus-visible:outline-brand-600'
    : 'min-h-9 rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-brand-600';

/** Os filtros rápidos pela situação exibida, com a contagem da API (porSituacao). */
export function ChipsDasSituacoes({
  valor,
  onChange,
  porSituacao,
}: {
  valor: SituacaoExibidaEncaminhamento | '';
  onChange: (s: SituacaoExibidaEncaminhamento | '') => void;
  porSituacao: Partial<Record<SituacaoExibidaEncaminhamento, number>> | null;
}) {
  const opcoes: (SituacaoExibidaEncaminhamento | '')[] = ['', ...ORDEM_DAS_SITUACOES];
  return (
    <div role="group" aria-label="Situação" className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
      {opcoes.map((s) => {
        const n = contagemDaSituacao(porSituacao, s);
        return (
          <button key={s || 'TODAS'} type="button" aria-pressed={valor === s} onClick={() => onChange(s)} className={chip(valor === s)}>
            {s ? rotuloDaSituacao(s) : 'Todas'}
            {n !== null && <span className="tabular-nums">{` (${n})`}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Setas para cima e para baixo andam entre os protocolos (os botões que abrem o detalhe). */
function andarEntreAsLinhas(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const alvo = e.target as HTMLElement;
  if (!alvo.matches?.('button[data-abre-encaminhamento]')) return;
  const botoes = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-abre-encaminhamento]')];
  const proximo = botoes[botoes.indexOf(alvo as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (proximo) {
    e.preventDefault();
    proximo.focus();
  }
}

function Protocolo({ i, onAbrir }: { i: ItemEncaminhamento; onAbrir: (i: ItemEncaminhamento) => void }) {
  return (
    <button
      type="button"
      data-abre-encaminhamento
      onClick={() => onAbrir(i)}
      aria-label={`Abrir o encaminhamento ${i.protocolo} de ${i.paciente.nome}`}
      className="min-h-9 rounded text-left font-mono text-sm font-semibold text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-600"
    >
      {i.protocolo}
    </button>
  );
}

function Pessoa({ i }: { i: ItemEncaminhamento }) {
  return (
    <>
      <span className="block font-medium text-slate-900">{i.paciente.nome}</span>
      <span className="block text-xs text-slate-700">
        {i.paciente.idade} anos{i.paciente.cns ? ` · CNS ${formatCns(i.paciente.cns)}` : ''}
        {i.paciente.falecidoEm ? ' · falecida' : ''}
      </span>
    </>
  );
}

/** O destino e, nos recebidos, a unidade de quem encaminhou. */
function Destino({ i, lado }: { i: ItemEncaminhamento; lado: Lado }) {
  return (
    <>
      <span className="block text-slate-900">{i.destino.nome}</span>
      <span className="block text-xs text-slate-700">
        {rotuloDoTipo(i.destino.tipo)}
        {lado === 'RECEBIDOS' ? ` · de ${i.unidade.nome}` : ''}
      </span>
    </>
  );
}

function Marcacao({ i, dataHora }: { i: ItemEncaminhamento; dataHora: (v: string) => string }) {
  const linha = linhaDaMarcacao(i, dataHora);
  return linha ? <span className="text-slate-800">{linha}</span> : <span className="text-slate-700">—</span>;
}

/**
 * Os encaminhamentos de uma página: o protocolo (abre o detalhe), a data, a pessoa, o destino, a via, a prioridade, a
 * situação e o agendamento ou a marcação fora.
 */
export function TabelaDeEncaminhamentos({
  itens,
  larga,
  lado,
  data,
  dataHora,
  onAbrir,
}: {
  itens: readonly ItemEncaminhamento[];
  larga: boolean;
  lado: Lado;
  data: (v: string) => string;
  dataHora: (v: string) => string;
  onAbrir: (i: ItemEncaminhamento) => void;
}) {
  if (!larga)
    return (
      <ul className="flex flex-col gap-2" aria-label="Encaminhamentos" onKeyDown={andarEntreAsLinhas}>
        {itens.map((i) => (
          <li key={i.id} className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <Protocolo i={i} onAbrir={onAbrir} />
                <p className="text-xs tabular-nums text-slate-700">
                  {data(i.criadoEm)} · {rotuloCurtoDaVia(i.via)}
                </p>
              </div>
              <span className="flex flex-wrap items-center gap-1">
                <SeloDaPrioridade prioridade={i.prioridade} />
                <SeloDaSituacao exibida={i.exibida} />
              </span>
            </div>
            <p className="mt-1 text-sm">
              <Pessoa i={i} />
            </p>
            <p className="mt-1 text-sm">
              <Destino i={i} lado={lado} />
            </p>
            <p className="mt-1 text-sm">
              <Marcacao i={i} dataHora={dataHora} />
            </p>
          </li>
        ))}
      </ul>
    );
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white" onKeyDown={andarEntreAsLinhas}>
      <table className="w-full text-sm">
        <caption className="sr-only">Encaminhamentos {lado === 'RECEBIDOS' ? 'recebidos' : 'enviados'}</caption>
        <thead className="bg-slate-50 text-left text-xs text-slate-700">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Protocolo
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Data
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Pessoa
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Destino
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Via
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Prioridade
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Situação
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Agendamento ou marcação
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {itens.map((i) => (
            <tr key={i.id} className="align-top">
              <td className="px-3 py-2">
                <Protocolo i={i} onAbrir={onAbrir} />
              </td>
              <td className="px-3 py-2 tabular-nums text-slate-800">{data(i.criadoEm)}</td>
              <th scope="row" className="px-3 py-2 text-left font-normal">
                <Pessoa i={i} />
              </th>
              <td className="px-3 py-2">
                <Destino i={i} lado={lado} />
              </td>
              <td className="px-3 py-2 text-slate-800">{rotuloCurtoDaVia(i.via)}</td>
              <td className="px-3 py-2">
                <SeloDaPrioridade prioridade={i.prioridade} />
              </td>
              <td className="px-3 py-2">
                <SeloDaSituacao exibida={i.exibida} />
              </td>
              <td className="px-3 py-2">
                <Marcacao i={i} dataHora={dataHora} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
