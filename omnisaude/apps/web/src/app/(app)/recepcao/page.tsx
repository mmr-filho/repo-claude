'use client';

import { localDateString, type ListaAgendamentos } from '@omnisaude/shared';
import { CalendarPlus, ExternalLink, IdCard, LogIn, MonitorPlay, Printer, Ticket as TicketIcon, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { AgendadosHoje } from '@/components/agenda/agendamentos-lista';
import { agendadosDoAcolhimento, consultaDaRecepcao, linkParaAgendar, textoDoAcolhimento, type AgendadoDoAcolhimento } from '@/components/agenda/agendamentos-regras';
import { ComprovantesDeHoje } from '@/components/atendimento/comprovantes';
import { useFuso } from '@/components/consolidacao/fuso';
import { PrintPortal, printSoon } from '@/components/patients/print-portal';
import { PatientSearch, PersonStatusBadges } from '@/components/patients/patient-search';
import type { Wristband } from '@/components/patients/types';
import { WristbandLabel } from '@/components/patients/wristband';
import { NewPatientForm } from '@/components/reception/patient-form';
import { TicketsPanel, type Ticket } from '@/components/reception/tickets-panel';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { Card, CardBody, CardHeader, PageHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { api, ApiError, BASE_PATH, errorMessage } from '@/lib/api';
import { fmtDate, formatCns } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import type { PatientSummary } from '@/lib/types';

export default function ReceptionPage() {
  const session = useSession();
  const toast = useToast();
  const [tab, setTab] = useState('atendimento');
  const [patient, setPatient] = useState<PatientSummary | null>(null);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [kind, setKind] = useState<'URGENCIA' | 'AMBULATORIAL' | 'ODONTOLOGICO'>(session.me?.context.unitType === 'UPA' ? 'URGENCIA' : 'AMBULATORIAL');
  const [checking, setChecking] = useState(false);
  const [checkInMsg, setCheckInMsg] = useState<string | null>(null);
  // A pessoa tem agendamento hoje e a API pediu a escolha: a chegada de qual, ou acolher sem ele.
  const [agendadosHoje, setAgendadosHoje] = useState<AgendadoDoAcolhimento[] | null>(null);
  const [band, setBand] = useState<Wristband | null>(null);
  const [panelUrl, setPanelUrl] = useState<string | null>(null);
  const fuso = useFuso();
  // A contagem da aba (a lista vem do componente da aba, com as ações).
  const today = useApi<ListaAgendamentos>(session.can('agenda.ler') ? consultaDaRecepcao(localDateString(new Date(), fuso)) : null);
  // O comprovante de comparecimento dos atendimentos de hoje (quem emite a senha; a lista pede atendimento.gerar).
  const comprovantes = session.can('fila.emitir') && session.can('atendimento.gerar');

  function escolherPaciente(p: PatientSummary | null) {
    setPatient(p);
    setAgendadosHoje(null);
    setCheckInMsg(null);
  }

  /** Acolhe; com agendamento hoje, o acolhimento é a chegada dele (o escolhido, ou nenhum com `semAgendamento`). */
  async function checkIn(escolha: { agendamentoId?: string; semAgendamento?: true } = {}) {
    if (!patient) return;
    setChecking(true);
    setCheckInMsg(null);
    try {
      const atendimento = await api.post<{ appointmentId: string | null; kind: string }>('/reception/check-in', { patientId: patient.id, kind, ...(ticket ? { ticketId: ticket.id } : {}), ...escolha });
      toast.success(textoDoAcolhimento(patient.name, atendimento));
      setTicket(null);
      escolherPaciente(null);
      if (atendimento.appointmentId) void today.reload();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ATENDIMENTO_ABERTO') setCheckInMsg('Este paciente já tem um atendimento aberto nesta unidade.');
      else if (err instanceof ApiError && err.code === 'AGENDADOS_HOJE') setAgendadosHoje(agendadosDoAcolhimento(err.details));
      else toast.error(errorMessage(err));
    } finally {
      setChecking(false);
    }
  }

  async function printBand(p: PatientSummary) {
    try {
      setBand(await api.get<Wristband>(`/patients/${p.id}/wristband`));
      printSoon();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function openPanel() {
    try {
      const r = await api.post<{ token: string }>('/reception/panel-token');
      setPanelUrl(`${window.location.origin}${BASE_PATH}/painel?token=${encodeURIComponent(r.token)}`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <>
      <PageHeader
        title="Recepção e acolhimento"
        description={session.me?.context.unitName}
        actions={
          session.can('fila.chamar') && (
            <Button variant="secondary" onClick={openPanel}>
              <MonitorPlay className="h-4 w-4" /> Painel da TV
            </Button>
          )
        }
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <Tabs
          value={tab}
          onValueChange={setTab}
          tabs={[
            { value: 'atendimento', label: 'Acolhimento' },
            { value: 'cadastro', label: 'Novo cadastro' },
            ...(session.can('agenda.ler') ? [{ value: 'agenda', label: `Agendados hoje${today.data ? ` (${today.data.total})` : ''}` }] : []),
            ...(comprovantes ? [{ value: 'comprovantes', label: 'Comprovantes' }] : []),
          ]}
        >
          <TabPanel value="atendimento" className="flex flex-col gap-4">
            <Card>
              <CardHeader title="Paciente" description="Busque pelo nome (sem acento), CPF, CNS, data de nascimento, telefone ou código do sistema anterior. Não encontrou? Use “Novo cadastro”." />
              <CardBody className="flex flex-col gap-4">
                <PatientSearch onSelect={escolherPaciente} autoFocus label="Buscar paciente" />
                {patient && (
                  <div className="flex flex-col gap-4 rounded-lg border border-slate-200 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                          {patient.name}
                          <PersonStatusBadges person={patient} />
                        </p>
                        <p className="text-sm text-slate-600">
                          {fmtDate(patient.birthDate)} · {patient.age} anos · {patient.sex === 'F' ? 'Feminino' : 'Masculino'}
                          {patient.cns ? ` · CNS ${formatCns(patient.cns)}` : ' · sem CNS'}
                        </p>
                        {patient.motherName && <p className="text-sm text-slate-500">Mãe: {patient.motherName}</p>}
                      </div>
                      <Button variant="ghost" size="icon" onClick={() => escolherPaciente(null)} aria-label="Limpar seleção">
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                      <Field label="Tipo de atendimento" htmlFor="kind">
                        <Select
                          id="kind"
                          value={kind}
                          onChange={(e) => {
                            setKind(e.target.value as typeof kind);
                            setAgendadosHoje(null);
                          }}
                        >
                          <option value="URGENCIA">Demanda espontânea / urgência (classificação de risco)</option>
                          <option value="AMBULATORIAL">Ambulatorial</option>
                          <option value="ODONTOLOGICO">Odontológico</option>
                        </Select>
                      </Field>
                      <div className="text-sm">
                        <p className="font-medium text-slate-700">Senha</p>
                        {ticket ? (
                          <p className="mt-2 flex items-center gap-2">
                            <TicketIcon className="h-4 w-4" /> <b>{ticket.code}</b>
                            <button className="text-xs text-brand-700 underline" onClick={() => setTicket(null)}>
                              remover
                            </button>
                          </p>
                        ) : (
                          <p className="mt-2 text-slate-500">Selecione “Acolher” numa senha (opcional)</p>
                        )}
                      </div>
                      <Button size="lg" onClick={() => checkIn()} loading={checking}>
                        <LogIn className="h-4 w-4" /> Acolher paciente
                      </Button>
                    </div>
                    {checkInMsg && <Alert tone="warn">{checkInMsg}</Alert>}
                    {agendadosHoje && (
                      <div role="group" aria-labelledby="acolhimento-agendados" className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
                        <p id="acolhimento-agendados" className="text-sm font-medium text-slate-900">
                          {patient.name} tem agendamento hoje nesta unidade. O acolhimento registra a chegada de qual?
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {agendadosHoje.map((a) => (
                            <Button key={a.id} variant="secondary" disabled={checking} onClick={() => checkIn({ agendamentoId: a.id })}>
                              Chegada: {a.horario} · {a.agenda}
                            </Button>
                          ))}
                          <Button variant="ghost" disabled={checking} onClick={() => checkIn({ semAgendamento: true })}>
                            Acolher sem o agendamento
                          </Button>
                        </div>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {session.can('pulseira.emitir') && (
                        <Button variant="secondary" onClick={() => printBand(patient)}>
                          <Printer className="h-4 w-4" /> Imprimir pulseira
                        </Button>
                      )}
                      {session.can('agenda.marcar') && !patient.deceasedAt && (
                        <Link href={linkParaAgendar(patient.id)} className={buttonClass({ variant: 'secondary' })}>
                          <CalendarPlus className="h-4 w-4" aria-hidden /> Agendar
                        </Link>
                      )}
                      {session.can('paciente.ler') && (
                        <Link href={`/paciente?id=${patient.id}`} className={buttonClass({ variant: 'ghost' })}>
                          <IdCard className="h-4 w-4" aria-hidden /> Cadastro completo
                        </Link>
                      )}
                    </div>
                  </div>
                )}
              </CardBody>
            </Card>
          </TabPanel>
          <TabPanel value="cadastro">
            {session.can('paciente.cadastrar') ? (
              <NewPatientForm
                onCreated={(p) => {
                  escolherPaciente(p);
                  setTab('atendimento');
                }}
              />
            ) : (
              <Alert tone="info">Seu papel não cadastra pacientes.</Alert>
            )}
          </TabPanel>
          {session.can('agenda.ler') && (
            <TabPanel value="agenda">
              <Card>
                <CardBody>
                  <AgendadosHoje onMudou={() => void today.reload()} />
                </CardBody>
              </Card>
            </TabPanel>
          )}
          {comprovantes && (
            <TabPanel value="comprovantes">
              <Card>
                <CardHeader title="Comprovante de comparecimento" description="Os atendimentos de hoje nesta unidade: busque a pessoa e imprima o comprovante (com o nome do acompanhante, se pedir)." />
                <CardBody>
                  <ComprovantesDeHoje />
                </CardBody>
              </Card>
            </TabPanel>
          )}
        </Tabs>
        {session.can('fila.chamar') && (
          <TicketsPanel
            selectedId={ticket?.id}
            onSelect={(t) => {
              setTicket(t);
              setTab('atendimento');
            }}
          />
        )}
      </div>
      {band && (
        <PrintPortal>
          <WristbandLabel data={band} />
        </PrintPortal>
      )}
      <Dialog
        open={!!panelUrl}
        onOpenChange={(o) => !o && setPanelUrl(null)}
        title="Painel de chamada (TV)"
        description="Abra este endereço na TV da sala de espera. O acesso vale por 30 dias e só mostra as chamadas desta unidade."
      >
        {panelUrl && (
          <div className="flex flex-col gap-3">
            <Input readOnly value={panelUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Endereço do painel" />
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={async () => {
                  await navigator.clipboard?.writeText(panelUrl);
                  toast.success('Endereço copiado');
                }}
              >
                Copiar
              </Button>
              <a href={panelUrl} target="_blank" rel="noreferrer">
                <Button>
                  <ExternalLink className="h-4 w-4" /> Abrir painel
                </Button>
              </a>
            </div>
            <Badge tone="amber">Na TV, clique uma vez na tela para liberar o som das chamadas.</Badge>
          </div>
        )}
      </Dialog>
    </>
  );
}
