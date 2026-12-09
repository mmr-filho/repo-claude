'use client';

import { CANAIS_AGENDAMENTO, SITUACOES_AGENDAMENTO, mascaraTelefone, type DetalheAgendamento } from '@omnisaude/shared';
import { Phone } from 'lucide-react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Alert, Spinner } from '@/components/ui/misc';
import { fmtDateTimeTz, formatCns } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { linkDoTelefone } from './agenda-regras';
import { TOM_DA_SITUACAO, detalhesDoEvento, quandoDoAgendamento, solicitanteDeFora } from './agendamentos-regras';

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-3 gap-y-0.5 py-1 sm:grid-cols-[11rem_minmax(0,1fr)]">
      <dt className="text-slate-600">{rotulo}</dt>
      <dd className="min-w-0 break-words text-slate-900">{children}</dd>
    </div>
  );
}

/**
 * O agendamento com o histórico (o detalhe da API, com os telefones: é o lugar de ligar para a pessoa): quando, a agenda,
 * o tipo, a solicitante, a situação, quem marcou, o encaixe, o cancelamento e a falta; depois, cada evento com quem fez
 * (papel e unidade), o canal, o motivo e o "de e para" da remarcação.
 */
export function DetalheDoAgendamento({ d, fuso }: { d: DetalheAgendamento; fuso: string }) {
  const em = (v: string | null) => (v ? fmtDateTimeTz(v, fuso) : '—');
  return (
    <div className="flex flex-col gap-4 text-sm">
      <dl className="divide-y divide-slate-100">
        <Linha rotulo="Pessoa">
          <span className="font-medium">{d.paciente.nome}</span>
          {d.paciente.nomeCivil !== d.paciente.nome ? <span className="text-slate-600"> (nome civil: {d.paciente.nomeCivil})</span> : null}
          <span className="block text-xs text-slate-600">
            {d.paciente.idade} anos{d.paciente.cns ? ` · CNS ${formatCns(d.paciente.cns)}` : ''}
            {d.paciente.prontuario ? ` · prontuário ${d.paciente.prontuario}` : ''}
          </span>
        </Linha>
        <Linha rotulo="Telefones">
          {d.paciente.telefones.length ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {d.paciente.telefones.map((t) => (
                <li key={t}>
                  <a href={linkDoTelefone(t)} className="inline-flex items-center gap-1 font-medium text-brand-700 underline underline-offset-2">
                    <Phone className="h-4 w-4" aria-hidden />
                    <span className="sr-only">Ligar para </span>
                    {mascaraTelefone(t)}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            'Sem telefone no cadastro'
          )}
        </Linha>
        <Linha rotulo="Quando">{quandoDoAgendamento(d, fuso)}</Linha>
        <Linha rotulo="Agenda">
          {d.agenda.codigo} · {d.agenda.nome} <span className="text-slate-600">({d.profissional.nome})</span>
        </Linha>
        <Linha rotulo="Tipo">
          {d.tipo.rotulo} {d.encaixe && <Badge tone="violet">Encaixe</Badge>}
        </Linha>
        <Linha rotulo="Solicitante">{solicitanteDeFora(d) ? d.solicitante.nome : `${d.solicitante.nome} (a própria unidade)`}</Linha>
        <Linha rotulo="Situação">
          <Badge tone={TOM_DA_SITUACAO[d.situacao]}>{SITUACOES_AGENDAMENTO[d.situacao]}</Badge>
          {d.confirmadoEm && (
            <span className="ml-2 text-slate-700">
              confirmado em {em(d.confirmadoEm)}
              {d.canalConfirmacao ? ` (${CANAIS_AGENDAMENTO[d.canalConfirmacao]})` : ''}
            </span>
          )}
          {d.chegadaEm && <span className="ml-2 text-slate-700">chegou em {em(d.chegadaEm)}</span>}
        </Linha>
        <Linha rotulo="Marcado">
          {em(d.marcadoEm)} · {d.marcadoPor?.nome ?? 'sem autor'} · {CANAIS_AGENDAMENTO[d.canal]}
        </Linha>
        {d.encaixe && (
          <Linha rotulo="Encaixe autorizado">
            {d.encaixeAutorizadoPor?.nome ?? '—'}
            {d.motivoEncaixe ? ` · ${d.motivoEncaixe}` : ''}
          </Linha>
        )}
        {d.canceladoEm && (
          <Linha rotulo="Cancelado">
            {em(d.canceladoEm)} · {d.canceladoPor?.nome ?? 'sem autor'}
            {d.canalCancelamento ? ` · ${CANAIS_AGENDAMENTO[d.canalCancelamento]}` : ''}
            {d.motivoCancelamento ? ` · ${d.motivoCancelamento}` : ''}
          </Linha>
        )}
        {d.faltaEm && (
          <Linha rotulo="Falta lançada">
            {em(d.faltaEm)} · {d.faltaPor?.nome ?? 'sem autor'}
          </Linha>
        )}
        {d.remarcadoParaId && <Linha rotulo="Remarcação">Remarcado: o horário novo está na agenda, ligado a este.</Linha>}
        {d.remarcadoDeId && <Linha rotulo="Remarcação">Este é o horário novo de uma remarcação.</Linha>}
        {d.regulacao && <Linha rotulo="Regulação">Solicitação {d.regulacao.protocolo}</Linha>}
        {d.legado && (
          <Linha rotulo="Sistema anterior">
            {d.legado.sistema}: {d.legado.codigo}
          </Linha>
        )}
        {d.observacao && <Linha rotulo="Observação">{d.observacao}</Linha>}
      </dl>
      <section aria-labelledby={`hist-${d.id}`} className="flex flex-col gap-2">
        <h3 id={`hist-${d.id}`} className="text-base font-semibold text-slate-900">
          Histórico
        </h3>
        {d.eventos.length ? (
          <ol className="flex flex-col gap-2">
            {d.eventos.map((e) => {
              const [quem, ...resto] = detalhesDoEvento(e, fuso);
              return (
                <li key={e.id} className="border-l-2 border-slate-300 pl-3">
                  <p className="font-medium text-slate-900">
                    {e.rotulo} <span className="font-normal text-slate-600">· {em(e.em)}</span>
                  </p>
                  <p className="text-slate-700">{quem}</p>
                  {resto.map((r) => (
                    <p key={r} className="text-slate-700">
                      {r}
                    </p>
                  ))}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-slate-600">Sem eventos.</p>
        )}
      </section>
    </div>
  );
}

/** O histórico do agendamento num diálogo (GET /agenda/agendamentos/:id). */
export function HistoricoDialog({
  agendamentoId,
  open,
  onOpenChange,
  returnFocusFallback,
}: {
  agendamentoId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  returnFocusFallback?: () => HTMLElement | null | undefined;
}) {
  const fuso = useFuso();
  const r = useApi<DetalheAgendamento>(open ? `/agenda/agendamentos/${encodeURIComponent(agendamentoId)}` : null);
  const d = r.data && r.data.id === agendamentoId ? r.data : null;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Agendamento e histórico"
      description={d ? `Nº ${d.codigo} · ${d.paciente.nome}` : undefined}
      size="lg"
      fullScreenOnMobile
      returnFocusFallback={returnFocusFallback}
      footer={<Button onClick={() => onOpenChange(false)}>Fechar</Button>}
    >
      {r.error ? (
        <Alert tone="error">
          {r.error}{' '}
          <Button variant="link" size="sm" onClick={() => void r.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : d ? (
        <DetalheDoAgendamento d={d} fuso={fuso} />
      ) : (
        <Spinner label="Carregando o agendamento…" />
      )}
    </Dialog>
  );
}
