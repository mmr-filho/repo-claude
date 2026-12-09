'use client';

import { localDateString, type DetalheAgenda } from '@omnisaude/shared';
import { useEffect, useMemo } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Alert, Spinner } from '@/components/ui/misc';
import { fmtDateTimeTz } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { SITUACOES_VERSAO, ordenarTurnos, resumoDasCotas, resumoDoTurno, rotuloDosModos, rotuloPeriodo, situacaoDaVersao, type SituacaoVersao } from './agenda-regras';

const TOM_VERSAO: Record<SituacaoVersao, 'green' | 'blue' | 'slate' | 'red'> = { EM_VIGOR: 'green', FUTURA: 'blue', ENCERRADA: 'slate', DESCARTADA: 'red' };

/** Os dados da agenda e a linha do tempo das versões (número, vigência, modos, motivo, quem e quando, turnos). */
export function DetalheDaAgenda({ agenda, rotulos }: { agenda: DetalheAgenda; rotulos: Record<string, string> }) {
  const fuso = useFuso();
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  return (
    <div className="flex flex-col gap-4 text-sm">
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-slate-600">Profissional</dt>
          <dd className="text-slate-900">
            {agenda.profissional.nome} {!agenda.profissional.ativo && <Badge tone="red">inativo</Badge>}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-slate-600">Especialidade</dt>
          <dd className="text-slate-900">
            {agenda.ocupacao ?? 'Ocupação'} (CBO {agenda.cbo})
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-slate-600">Horizonte de marcação</dt>
          <dd className="text-slate-900">{agenda.horizonteDias} dias</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-slate-600">Encaixes por dia</dt>
          <dd className="text-slate-900">{agenda.encaixesPorDia === null ? 'Sem limite' : agenda.encaixesPorDia}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs font-medium text-slate-600">Orientações ao paciente</dt>
          <dd className="whitespace-pre-line text-slate-900">{agenda.orientacoes || '—'}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs font-medium text-slate-600">Criada</dt>
          <dd className="text-slate-900">
            {fmtDateTimeTz(agenda.criadaEm, fuso)}
            {agenda.criadaPor ? ` por ${agenda.criadaPor.nome}` : ''}
            {agenda.codigoLegado ? ` · código no sistema anterior ${agenda.codigoLegado}` : ''}
          </dd>
        </div>
      </dl>
      {agenda.encerramento && (
        <Alert tone="warn" title="Agenda encerrada">
          {fmtDateTimeTz(agenda.encerramento.em, fuso)}
          {agenda.encerramento.por ? ` por ${agenda.encerramento.por.nome}` : ''}: {agenda.encerramento.motivo}
        </Alert>
      )}
      {!agenda.ofereceVagas && agenda.motivoSemVagas && <Alert tone="warn">Não oferece vagas: {agenda.motivoSemVagas}</Alert>}

      <section aria-labelledby="versoes-titulo">
        <h3 id="versoes-titulo" className="mb-2 text-sm font-semibold text-slate-900">
          Versões da grade
        </h3>
        {agenda.versoes.length === 0 ? (
          <p className="text-slate-700">Sem grade: grave uma versão nova para a agenda oferecer vagas.</p>
        ) : (
          <ol className="flex flex-col gap-3 border-l-2 border-slate-200 pl-4">
            {agenda.versoes.map((v) => {
              const situacao = situacaoDaVersao(v, hoje);
              return (
                <li key={v.id} className="relative">
                  <span aria-hidden className="absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full bg-slate-400" />
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">Versão {v.numero}</span>
                    <Badge tone={TOM_VERSAO[situacao]}>{SITUACOES_VERSAO[situacao]}</Badge>
                    <span className="text-slate-700">{rotuloPeriodo(v.vigenciaDe, v.vigenciaAte)}</span>
                  </div>
                  <p className="text-slate-700">
                    {rotuloDosModos(v.modos)} · {v.vagasPorSemana} vagas por semana
                  </p>
                  <p className="text-xs text-slate-600">
                    {v.motivo ? `Motivo: ${v.motivo}. ` : ''}
                    Gravada em {fmtDateTimeTz(v.criadaEm, fuso)}
                    {v.criadaPor ? ` por ${v.criadaPor.nome}` : ''}.
                    {v.descartadaEm ? ` Descartada em ${fmtDateTimeTz(v.descartadaEm, fuso)}${v.descartadaPor ? ` por ${v.descartadaPor.nome}` : ''}: não chegou a valer.` : ''}
                  </p>
                  <details className="mt-1">
                    <summary className="cursor-pointer text-sm font-medium text-brand-800">
                      {v.turnos.length} {v.turnos.length === 1 ? 'turno' : 'turnos'}
                      <span className="sr-only"> da versão {v.numero}</span>
                    </summary>
                    <ul className="mt-1 flex flex-col gap-1 text-slate-800">
                      {ordenarTurnos(v.turnos).map((t) => (
                        <li key={t.id}>
                          {resumoDoTurno(t)}
                          <span className="block text-xs text-slate-600">
                            {resumoDasCotas(t.cotas, rotulos)}
                            {t.reservas.length ? ` · ${t.reservas.reduce((s, r) => s + r.vagas, 0)} vagas reservadas a unidades solicitantes` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

/**
 * A agenda aberta da lista: os dados, a linha do tempo das versões e as ações (no rodapé, de quem abre). `versao` muda
 * depois de uma ação, para reler a agenda.
 */
export function VersoesDialog({
  agendaId,
  titulo,
  open,
  onOpenChange,
  versao,
  rotulos,
  acoes,
}: {
  agendaId: string | null;
  titulo: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  versao: number;
  rotulos: Record<string, string>;
  acoes: (agenda: DetalheAgenda) => React.ReactNode;
}) {
  const detalhe = useApi<DetalheAgenda>(open && agendaId ? `/agenda/agendas/${encodeURIComponent(agendaId)}` : null, [versao]);
  useEffect(() => {
    if (!open) detalhe.setData(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={titulo}
      description={detalhe.data ? `${detalhe.data.unidade.nome}` : undefined}
      size="lg"
      fullScreenOnMobile
      footer={detalhe.data ? acoes(detalhe.data) : undefined}
    >
      {detalhe.error ? (
        <Alert tone="error" title="Não foi possível abrir a agenda">
          {detalhe.error}
          <div className="mt-2">
            <Button variant="secondary" size="sm" onClick={() => void detalhe.reload()}>
              Tentar de novo
            </Button>
          </div>
        </Alert>
      ) : !detalhe.data ? (
        <Spinner />
      ) : (
        <DetalheDaAgenda agenda={detalhe.data} rotulos={rotulos} />
      )}
    </Dialog>
  );
}
