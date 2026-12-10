'use client';

import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import Link from 'next/link';
import { forwardRef } from 'react';
import { linkDoAtendimento } from '@/components/atendimento/lista';
import { Button } from '@/components/ui/button';
import type { ItemDoResultado } from './regras';

const ICONE = { REGISTRADA: CheckCircle2, JA_REGISTRADA: Info, RECUSADA: XCircle } as const;
const COR = { REGISTRADA: 'text-emerald-700', JA_REGISTRADA: 'text-slate-700', RECUSADA: 'text-red-700' } as const;

/**
 * O resultado da chegada em lote, um por pessoa (as recusas primeiro, com o motivo): os recusados continuam marcados; na
 * recusa ATENDIMENTO_ABERTO, o número do atendimento que impede, com o link (quem lê o prontuário) ou "Resolver", que
 * leva ao fechamento do dia com esse atendimento, para encerrar, cancelar ou marcar a evasão. O título recebe o foco
 * quando o resultado chega (o resumo é lido pelo leitor de tela).
 */
export const ResultadoDoLote = forwardRef<HTMLHeadingElement, { resumo: string; itens: readonly ItemDoResultado[]; abreAtendimento: boolean; onResolver: (codigo: number) => void; onFechar: () => void }>(
  function ResultadoDoLote({ resumo, itens, abreAtendimento, onResolver, onFechar }, ref) {
    const recusas = itens.filter((i) => i.resultado === 'RECUSADA').length;
    return (
      <section aria-labelledby="lote-resultado-titulo" className={recusas ? 'rounded-xl border border-amber-300 bg-amber-50 p-4' : 'rounded-xl border border-emerald-200 bg-emerald-50 p-4'}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="lote-resultado-titulo" ref={ref} tabIndex={-1} className="text-sm font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-brand-600">
              Resultado da chegada
            </h2>
            <p className="text-sm text-slate-800">
              {resumo}
              {recusas ? ' Os não registrados continuam marcados.' : ''}
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onFechar} aria-label="Fechar o resultado da chegada">
            <X className="h-4 w-4" aria-hidden />
          </Button>
        </div>
        <ul className="mt-3 flex flex-col divide-y divide-slate-200 rounded-lg bg-white text-sm">
          {itens.map((i) => {
            const Icone = ICONE[i.resultado];
            return (
              <li key={i.agendamentoId} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2">
                <Icone className={`mt-0.5 h-4 w-4 shrink-0 ${COR[i.resultado]}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-slate-900">
                    <span className="font-medium">{i.nome}</span>
                    {i.horario ? <span className="tabular-nums text-slate-700"> · {i.horario}</span> : null}
                    <span className={`ml-1 font-medium ${COR[i.resultado]}`}>· {i.rotulo}</span>
                  </p>
                  {i.motivo && <p className="text-slate-800">{i.motivo}</p>}
                  {i.atendimento && !i.impede && (
                    <p className="text-xs text-slate-700">
                      Atendimento{' '}
                      {abreAtendimento ? (
                        <Link href={linkDoAtendimento(i.atendimento.id)} className="font-medium text-brand-700 underline underline-offset-2">
                          nº {i.atendimento.codigo}
                        </Link>
                      ) : (
                        `nº ${i.atendimento.codigo}`
                      )}
                    </p>
                  )}
                  {i.impede && i.atendimento && (
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-800">
                      <span>
                        Aberto que impede:{' '}
                        {abreAtendimento ? (
                          <Link href={linkDoAtendimento(i.atendimento.id)} className="font-medium text-brand-700 underline underline-offset-2">
                            atendimento nº {i.atendimento.codigo}
                          </Link>
                        ) : (
                          <span className="font-medium">atendimento nº {i.atendimento.codigo}</span>
                        )}
                      </span>
                      <Button size="sm" variant="secondary" onClick={() => onResolver(i.atendimento!.codigo)}>
                        Resolver o atendimento nº {i.atendimento.codigo}
                      </Button>
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    );
  },
);
