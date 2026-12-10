'use client';

import type { VagasDoDestino } from '@omnisaude/shared';
import { useEffect, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Button } from '@/components/ui/button';
import { Alert, Spinner } from '@/components/ui/misc';
import { useApi } from '@/lib/hooks';
import { consultaDasVagas, mesmaVagaDoPedido, modosDaVaga, rotuloDaVaga, vagaDoPedido, type ModoDaVaga } from './regras';

/** O horário do pedido: a agenda e o início da vaga escolhida. */
export type VagaDoPedido = { agendaId: string; inicio: string };

const LIMITE_INICIAL = 10;
const LIMITE_MAXIMO = 50;

/**
 * Os próximos horários livres do destino interno (GET /encaminhamentos/destinos/:id/vagas), num grupo de opções: o
 * próximo livre (a API marca no primeiro que estiver livre na hora), um horário da lista ou, no Encaminhar, deixar
 * aguardando vaga. Sem horário livre, só aguardando vaga (ou, no Agendar, o aviso). `versao` recarrega os horários (depois
 * de outro pedido levar o escolhido).
 */
export function EscolhaDoHorario({
  id,
  destinoId,
  pacienteId,
  modo,
  vaga,
  onChange,
  erro,
  aguardar = true,
  versao,
}: {
  id: string;
  destinoId: string;
  pacienteId: string | null;
  modo: ModoDaVaga;
  vaga: VagaDoPedido | null;
  onChange: (modo: ModoDaVaga, vaga: VagaDoPedido | null) => void;
  erro?: string | null;
  /** "Deixar aguardando vaga" (no Encaminhar); o Agendar do detalhe não tem (o encaminhamento já espera a vaga). */
  aguardar?: boolean;
  versao: number;
}) {
  const fuso = useFuso();
  const [limite, setLimite] = useState(LIMITE_INICIAL);
  const r = useApi<VagasDoDestino>(consultaDasVagas(destinoId, pacienteId, limite), [versao]);
  const dados = r.data && r.data.destino.id === destinoId ? r.data : null;
  const vagas = dados?.vagas ?? null;
  const modos = dados ? modosDaVaga(dados.destino, vagas, { aguardar }) : [];
  const chaveDosModos = modos.join(',');

  // O modo que não vale mais (sem horário livre: só aguardando vaga) passa ao primeiro que vale.
  useEffect(() => {
    const valem = chaveDosModos ? (chaveDosModos.split(',') as ModoDaVaga[]) : [];
    if (valem.length && !valem.includes(modo)) onChange(valem[0]!, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveDosModos, modo]);

  const erroId = erro ? `${id}-erro` : undefined;
  const nome = `${id}-opcao`;
  const opcao = 'flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50 has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50';
  return (
    <fieldset id={id} aria-describedby={erroId} className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-slate-700">
        Horário
        <span className="text-red-700" aria-hidden>
          {' '}
          *
        </span>
      </legend>
      {r.error && !dados ? (
        <Alert tone="error">
          {r.error}{' '}
          <Button variant="link" size="sm" onClick={() => void r.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !dados ? (
        <Spinner label="Buscando os próximos horários…" className="py-3" />
      ) : (
        <>
          {modos.length === 0 && (
            <Alert tone="warn">
              Nenhum horário livre nas agendas de {dados.destino.nome} agora. Tente mais tarde ou peça à gestão da agenda que abra
              vagas.
            </Alert>
          )}
          {modos.includes('PROXIMA') && (
            <label className={opcao}>
              <input type="radio" className="mt-0.5 h-5 w-5" name={nome} checked={modo === 'PROXIMA'} onChange={() => onChange('PROXIMA', null)} />
              <span>
                <span className="block font-medium text-slate-900">O próximo horário livre</span>
                {vagas && vagas[0] && <span className="block text-slate-700">Agora: {rotuloDaVaga(vagas[0], fuso)}</span>}
              </span>
            </label>
          )}
          {modos.includes('ESCOLHIDA') && vagas && vagas.length > 0 && (
            <div className="flex flex-col gap-1" role="group" aria-label="Ou escolha um horário">
              <p className="text-xs font-medium text-slate-700" aria-hidden>
                Ou escolha um horário
              </p>
              <ul className="flex flex-col gap-1">
                {vagas.map((v) => (
                  <li key={`${v.agenda.id}|${v.inicio}`}>
                    <label className={opcao}>
                      <input
                        type="radio"
                        className="mt-0.5 h-5 w-5"
                        name={nome}
                        checked={modo === 'ESCOLHIDA' && mesmaVagaDoPedido(vaga, v)}
                        onChange={() => onChange('ESCOLHIDA', vagaDoPedido(v))}
                      />
                      <span className="text-slate-900">{rotuloDaVaga(v, fuso)}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {vagas.length >= limite && limite < LIMITE_MAXIMO && (
                <Button variant="link" size="sm" className="self-start" onClick={() => setLimite(LIMITE_MAXIMO)} loading={r.loading}>
                  Ver mais horários
                </Button>
              )}
            </div>
          )}
          {modos.includes('AGUARDAR') && (
            <label className={opcao}>
              <input type="radio" className="mt-0.5 h-5 w-5" name={nome} checked={modo === 'AGUARDAR'} onChange={() => onChange('AGUARDAR', null)} />
              <span>
                <span className="block font-medium text-slate-900">Deixar aguardando vaga</span>
                <span className="block text-slate-700">
                  {dados.destino.agendasAtivas === 0
                    ? 'O destino não tem agenda ativa: o encaminhamento espera, e a marcação se faz depois em Encaminhamentos.'
                    : 'A marcação se faz depois, em Encaminhamentos.'}
                </span>
              </span>
            </label>
          )}
          {r.loading && <p className="sr-only">Atualizando os horários…</p>}
        </>
      )}
      {erro && (
        <p id={erroId} className="text-xs font-medium text-red-700">
          {erro}
        </p>
      )}
    </fieldset>
  );
}
