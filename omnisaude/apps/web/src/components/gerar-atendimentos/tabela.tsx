'use client';

import type { LinhaDoDia } from '@omnisaude/shared';
import { DoorOpen, Printer, RotateCcw, UserCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { linkDoAtendimento } from '@/components/atendimento/lista';
import { Badge } from '@/components/ui/badge';
import { BotaoOcupavel, Button } from '@/components/ui/button';
import { formatCns } from '@/lib/format';
import { agendaDaLinha, horarioDaLinha, rotuloDaSituacaoNoDia, TOM_DA_SITUACAO_NO_DIA } from './regras';

export interface AcoesDaLinha {
  chegada: (l: LinhaDoDia) => void;
  tardia: (l: LinhaDoDia) => void;
  desfazer: (l: LinhaDoDia) => void;
  /** O comprovante de comparecimento de quem chegou (só para quem o imprime: fila.emitir). */
  comprovante?: (l: LinhaDoDia) => void;
}

interface PropsDaLista {
  linhas: readonly LinhaDoDia[];
  selecionados: ReadonlySet<string>;
  onAlternar: (id: string) => void;
  fuso: string;
  /** A sessão abre o atendimento (lê o prontuário): o código vira link; senão, só o número. */
  abreAtendimento: boolean;
  acoes: AcoesDaLinha;
  /** O agendamento cuja chegada está indo à API: o botão da linha fica ocupado, com o foco (BotaoOcupavel). */
  chegando: string | null;
  legenda: string;
}

/** Setas para cima e para baixo andam entre as caixas das linhas (Espaço marca a linha em foco). */
function andarEntreAsCaixas(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const alvo = e.target as HTMLElement;
  if (!alvo.matches?.('input[data-caixa-da-linha]')) return;
  const caixas = [...(e.currentTarget.querySelectorAll<HTMLInputElement>('input[data-caixa-da-linha]') ?? [])];
  const i = caixas.indexOf(alvo as HTMLInputElement);
  const proxima = caixas[i + (e.key === 'ArrowDown' ? 1 : -1)];
  if (proxima) {
    e.preventDefault();
    proxima.focus();
  }
}

const rotuloDaCaixa = (l: LinhaDoDia, fuso: string) => `Selecionar ${l.agendamento.paciente.nome}, ${horarioDaLinha(l, fuso)}`;

function SeloDoDia({ l }: { l: LinhaDoDia }) {
  return <Badge tone={TOM_DA_SITUACAO_NO_DIA[l.situacao]}>{rotuloDaSituacaoNoDia(l.situacao)}</Badge>;
}

function CodigoDoAtendimento({ l, abre }: { l: LinhaDoDia; abre: boolean }) {
  if (!l.atendimento) return <span className="text-slate-600">—</span>;
  if (!abre) return <span className="tabular-nums text-slate-800">Nº {l.atendimento.codigo}</span>;
  return (
    <Link href={linkDoAtendimento(l.atendimento.id)} className="font-medium tabular-nums text-brand-700 underline underline-offset-2">
      Nº {l.atendimento.codigo}
      <span className="sr-only"> (abrir o atendimento de {l.agendamento.paciente.nome})</span>
    </Link>
  );
}

function BotoesDaLinha({ l, acoes, chegando }: { l: LinhaDoDia; acoes: AcoesDaLinha; chegando: string | null }) {
  const nome = l.agendamento.paciente.nome;
  // data-acoes-de: depois de uma ação da linha, o foco vai para o primeiro botão que ela ainda tem (a tela recarrega).
  return (
    <div className="flex flex-wrap gap-2" data-acoes-de={l.agendamento.id}>
      {l.acoes.chegada && (
        <BotaoOcupavel size="sm" variant="secondary" onClick={() => acoes.chegada(l)} ocupado={chegando === l.agendamento.id} aria-label={`Registrar a chegada de ${nome}`}>
          <UserCheck className="h-4 w-4" aria-hidden /> Chegada
        </BotaoOcupavel>
      )}
      {l.acoes.chegadaTardia && (
        <Button size="sm" variant="secondary" onClick={() => acoes.tardia(l)} aria-label={`Chegada tardia de ${nome}`}>
          <DoorOpen className="h-4 w-4" aria-hidden /> Chegada tardia
        </Button>
      )}
      {acoes.comprovante && l.atendimento && l.atendimento.situacao !== 'CANCELADO' && (
        <Button size="sm" variant="secondary" onClick={() => acoes.comprovante?.(l)} aria-label={`Imprimir o comprovante de comparecimento de ${nome}`}>
          <Printer className="h-4 w-4" aria-hidden /> Comprovante
        </Button>
      )}
      {l.acoes.desfazerChegada && (
        <Button size="sm" variant="ghost" onClick={() => acoes.desfazer(l)} aria-label={`Desfazer chegada de ${nome}`}>
          <RotateCcw className="h-4 w-4" aria-hidden /> Desfazer chegada
        </Button>
      )}
    </div>
  );
}

function Pessoa({ l }: { l: LinhaDoDia }) {
  const p = l.agendamento.paciente;
  const detalhes = [`${p.idade} anos`, p.cns ? `CNS ${formatCns(p.cns)}` : null, p.prontuario ? `prontuário ${p.prontuario}` : null, p.falecidoEm ? 'óbito registrado' : null].filter(Boolean);
  return (
    <>
      <span className="block font-medium text-slate-900">{p.nome}</span>
      <span className="block text-xs text-slate-700">{detalhes.join(' · ')}</span>
    </>
  );
}

/** A caixa do cabeçalho: todos os visíveis que podem chegar (indeterminada quando só alguns estão marcados). */
export function CaixaGeral({ estado, disabled, onChange }: { estado: 'todos' | 'alguns' | 'nenhum'; disabled: boolean; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = estado === 'alguns';
  }, [estado]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="h-4 w-4"
      checked={estado === 'todos'}
      disabled={disabled}
      onChange={onChange}
      aria-label={estado === 'todos' ? 'Desmarcar todos os a chegar mostrados' : 'Marcar todos os a chegar mostrados'}
    />
  );
}

/** A tabela do dia (computador): a caixa só nas linhas que podem chegar, o horário, a pessoa, a agenda e as ações. */
export function TabelaDoDia({ linhas, selecionados, onAlternar, fuso, abreAtendimento, acoes, chegando, legenda, cabecalho }: PropsDaLista & { cabecalho: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <caption className="sr-only">{legenda}</caption>
        <thead className="bg-slate-50 text-left text-xs text-slate-700">
          <tr>
            <th scope="col" className="w-10 px-3 py-2 font-medium">
              {cabecalho}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Horário
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Pessoa
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Agenda e profissional
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Tipo de vaga
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Situação
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Atendimento
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              <span className="sr-only">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100" onKeyDown={andarEntreAsCaixas}>
          {linhas.map((l) => {
            const marcado = selecionados.has(l.agendamento.id);
            return (
              <tr key={l.agendamento.id} className={marcado ? 'bg-brand-50/60 align-top' : 'align-top'}>
                <td className="px-3 py-2">
                  {l.acoes.chegada && <input type="checkbox" data-caixa-da-linha className="mt-0.5 h-4 w-4" checked={marcado} onChange={() => onAlternar(l.agendamento.id)} aria-label={rotuloDaCaixa(l, fuso)} />}
                </td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-900">
                  {horarioDaLinha(l, fuso)}
                  {l.agendamento.encaixe && (
                    <Badge tone="violet" className="ml-1">
                      Encaixe
                    </Badge>
                  )}
                </td>
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  <Pessoa l={l} />
                </th>
                <td className="px-3 py-2 text-slate-800">{agendaDaLinha(l.agendamento)}</td>
                <td className="px-3 py-2 text-slate-800">{l.agendamento.tipo.rotulo}</td>
                <td className="px-3 py-2">
                  <SeloDoDia l={l} />
                </td>
                <td className="px-3 py-2">
                  <CodigoDoAtendimento l={l} abre={abreAtendimento} />
                </td>
                <td className="px-3 py-2">
                  <BotoesDaLinha l={l} acoes={acoes} chegando={chegando} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Os cartões do dia (celular e tablet): o mesmo conteúdo da tabela, um por pessoa, sem rolagem lateral. */
export function CartoesDoDia({ linhas, selecionados, onAlternar, fuso, abreAtendimento, acoes, chegando, legenda }: PropsDaLista) {
  return (
    <ul className="flex flex-col gap-2" aria-label={legenda} onKeyDown={andarEntreAsCaixas}>
      {linhas.map((l) => {
        const marcado = selecionados.has(l.agendamento.id);
        return (
          <li key={l.agendamento.id} className={marcado ? 'rounded-xl border border-brand-600 bg-brand-50/60 p-3' : 'rounded-xl border border-slate-200 bg-white p-3'}>
            <div className="flex items-start gap-3">
              {l.acoes.chegada && <input type="checkbox" data-caixa-da-linha className="mt-1 h-5 w-5 shrink-0" checked={marcado} onChange={() => onAlternar(l.agendamento.id)} aria-label={rotuloDaCaixa(l, fuso)} />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold tabular-nums text-slate-900">{horarioDaLinha(l, fuso)}</span>
                  <SeloDoDia l={l} />
                  {l.agendamento.encaixe && <Badge tone="violet">Encaixe</Badge>}
                </div>
                <p className="mt-1 break-words">
                  <Pessoa l={l} />
                </p>
                <p className="mt-1 break-words text-xs text-slate-700">
                  {agendaDaLinha(l.agendamento)} · {l.agendamento.tipo.rotulo}
                </p>
                {l.atendimento && (
                  <p className="mt-1 text-xs text-slate-800">
                    Atendimento <CodigoDoAtendimento l={l} abre={abreAtendimento} />
                  </p>
                )}
                <div className="mt-2">
                  <BotoesDaLinha l={l} acoes={acoes} chegando={chegando} />
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
