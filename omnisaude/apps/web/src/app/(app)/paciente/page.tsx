'use client';

import { FONTE_OBITO, mascaraCep, mascaraCns, mascaraCpf, mascaraNis, mascaraTelefone, NACIONALIDADE_BRASILEIRA, RACA_COR, SISTEMA_LEGADO, VINCULO_RESPONSAVEL } from '@omnisaude/shared';
import { AlertTriangle, CircleSlash, Pencil, Plus, Printer, RotateCcw, Smartphone, UserX } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AgendamentosDaPessoa } from '@/components/agenda/agendamentos-lista';
import { FamilyCard } from '@/components/patients/family-card';
import { StratificationCard } from '@/components/programs/stratification-card';
import { MeuSusDigitalCard } from '@/components/patients/meu-sus-digital-card';
import { PrintPortal, printSoon } from '@/components/patients/print-portal';
import { Timeline } from '@/components/patients/timeline';
import type { PatientDetail, TimelineEvent, Wristband } from '@/components/patients/types';
import { WristbandLabel } from '@/components/patients/wristband';
import { PersonStatusBadges } from '@/components/patients/patient-search';
import { DesfazerObitoDialog, RegistrarObitoDialog, SituacaoDialog } from '@/components/patients/situacao-obito';
import { EditPatientDialog, EMPTY_PATIENT, type PatientFormValues } from '@/components/reception/patient-form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, fmtDateTime, formatCns, formatCpf, todayIso } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { NotificacoesDoPaciente } from '@/components/vigilancia/do-paciente';

interface CodigoApp {
  codigo: string;
  validoAte: string;
  validadeHoras: number;
  instrucoes: string;
}

const LINES = [
  ['', 'Nenhuma'],
  ['HIPERTENSAO', 'Hipertensão'],
  ['DIABETES', 'Diabetes'],
  ['GESTANTE', 'Gestante'],
  ['ONCOLOGIA', 'Oncologia'],
  ['SAUDE_MENTAL', 'Saúde mental'],
  ['TUBERCULOSE', 'Tuberculose'],
  ['HANSENIASE', 'Hanseníase'],
] as const;

/** Valores do formulário de edição a partir da ficha (com as máscaras de documento, telefone e CEP). */
function toForm(p: PatientDetail): PatientFormValues {
  return {
    ...EMPTY_PATIENT,
    name: p.civilName,
    socialName: p.name !== p.civilName ? p.name : '',
    birthDate: p.birthDate,
    sex: p.sex,
    cpf: p.cpf ? mascaraCpf(p.cpf) : '',
    cns: p.cns ? mascaraCns(p.cns) : '',
    motherName: p.motherName ?? '',
    fatherName: p.fatherName ?? '',
    racaCor: p.racaCor,
    etnia: p.etnia ?? '',
    nationality: p.nationality ?? NACIONALIDADE_BRASILEIRA,
    phone: p.phone ? mascaraTelefone(p.phone) : '',
    landlinePhone: p.landlinePhone ? mascaraTelefone(p.landlinePhone) : '',
    messagePhone: p.messagePhone ? mascaraTelefone(p.messagePhone) : '',
    messageContact: p.messageContact ?? '',
    whatsappOptIn: p.whatsappOptIn,
    email: p.email ?? '',
    cep: p.address.cep ? mascaraCep(p.address.cep) : '',
    street: p.address.street ?? '',
    number: p.address.number ?? '',
    complement: p.address.complement ?? '',
    district: p.address.district ?? '',
    city: p.address.city ?? '',
    uf: p.address.uf ?? '',
    ibgeCode: p.address.ibgeCode ?? '',
    referencePoint: p.address.referencePoint ?? '',
    rg: p.rg ?? '',
    rgIssuer: p.rgIssuer ?? '',
    rgUf: p.rgUf ?? '',
    nis: p.nis ? mascaraNis(p.nis.trim()) : '',
    birthIbgeCode: p.birthIbgeCode ?? '',
    education: p.education ?? '',
    workSituation: p.workSituation ?? '',
    occupationCbo: p.occupationCbo ?? '',
    homeless: p.homeless,
    bolsaFamilia: p.bolsaFamilia,
    guardianName: p.guardian?.name ?? '',
    guardianCpf: p.guardian?.cpf ? mascaraCpf(p.guardian.cpf) : '',
    guardianRelationship: p.guardian?.relationship ?? '',
    legacyCode: p.legacyCode ?? '',
    legacySource: p.legacySource ?? 'ASSESSOR_PUBLICO',
  };
}

const fone = (d: string | null) => (d ? mascaraTelefone(d) : null);

function PatientRecord() {
  const id = useSearchParams().get('id');
  const session = useSession();
  const toast = useToast();
  const canChart = session.can('prontuario.ler');
  const patient = useApi<PatientDetail>(id ? `/patients/${id}` : null);
  const timeline = useApi<{ events: TimelineEvent[] }>(id && canChart ? `/patients/${id}/timeline` : null);
  const [editing, setEditing] = useState<PatientFormValues | null>(null);
  const [dialogo, setDialogo] = useState<'obito' | 'desfazer' | 'situacao' | null>(null);
  const [allergy, setAllergy] = useState({ open: false, substance: '', reaction: '' });
  const [condition, setCondition] = useState({ open: false, system: 'CID10', code: '', description: '', lineOfCare: '', onsetAt: '' });
  const [resolve, setResolve] = useState<{ open: boolean; id: string; code: string; description: string; resolvedAt: string }>({ open: false, id: '', code: '', description: '', resolvedAt: todayIso() });
  const [band, setBand] = useState<Wristband | null>(null);
  const [codigoApp, setCodigoApp] = useState<CodigoApp | null>(null);

  if (!id) return <Alert tone="error">Paciente não informado.</Alert>;
  if (patient.error) return <Alert tone="error">{patient.error}</Alert>;
  const p = patient.data;
  if (!p) return <Spinner />;

  async function run(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
      toast.success(ok);
      void patient.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {p.redirectedFromId && <Alert tone="info">O cadastro consultado foi unificado neste. Atualize seus atalhos para este registro.</Alert>}
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">{p.name}</h1>
            {p.name !== p.civilName && <p className="text-sm text-slate-500">Nome civil: {p.civilName}</p>}
            <p className="mt-1 text-sm text-slate-600">
              {fmtDate(p.birthDate)} · {p.age} anos · {p.sex === 'F' ? 'feminino' : 'masculino'}
              {p.cns ? ` · CNS ${formatCns(p.cns)}` : ''}
              {p.cpf ? ` · CPF ${formatCpf(p.cpf)}` : ''}
            </p>
            {p.motherName && <p className="text-sm text-slate-600">Mãe: {p.motherName}</p>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <PersonStatusBadges person={p} />
              {p.cadsusSyncedAt ? <Badge tone="green">Conferido no CADSUS {fmtDate(p.cadsusSyncedAt)}</Badge> : <Badge tone="slate">Não conferido no CADSUS</Badge>}
              {p.whatsappOptIn && !p.deceased && <Badge tone="green">WhatsApp</Badge>}
              {p.legacyCode && (
                <Badge tone="slate">
                  {SISTEMA_LEGADO[p.legacySource as keyof typeof SISTEMA_LEGADO] ?? 'Sistema anterior'}: {p.legacyCode}
                </Badge>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {session.can('paciente.cadastrar') && (
              <Button variant="secondary" onClick={() => setEditing(toForm(p))}>
                <Pencil className="h-4 w-4" /> Editar cadastro
              </Button>
            )}
            {session.can('paciente.cadastrar') && (
              <Button variant="secondary" onClick={() => setDialogo('situacao')}>
                {p.status === 'INATIVO' ? <RotateCcw className="h-4 w-4" /> : <CircleSlash className="h-4 w-4" />} {p.status === 'INATIVO' ? 'Reativar cadastro' : 'Inativar cadastro'}
              </Button>
            )}
            {session.can('paciente.cadastrar') && !p.deceased && (
              <Button variant="secondary" onClick={() => setDialogo('obito')}>
                <UserX className="h-4 w-4" /> Registrar óbito
              </Button>
            )}
            {session.can('paciente.cadastrar') && (
              <Button
                variant="secondary"
                id="btn-codigo-app"
                onClick={async () => {
                  try {
                    setCodigoApp(await api.post<CodigoApp>('/cidadao/codigos', { patientId: p.id }));
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                }}
              >
                <Smartphone className="h-4 w-4" /> Código do app
              </Button>
            )}
            {session.can('pulseira.emitir') && (
              <Button
                variant="secondary"
                onClick={async () => {
                  try {
                    setBand(await api.get<Wristband>(`/patients/${p.id}/wristband`));
                    printSoon();
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                }}
              >
                <Printer className="h-4 w-4" /> Pulseira
              </Button>
            )}
          </div>
        </div>
      </Card>

      {p.deceased && (
        <Alert tone="error" title={`Óbito registrado em ${fmtDate(p.deceased.date)}`}>
          <p>
            Fonte: {FONTE_OBITO[p.deceased.source as keyof typeof FONTE_OBITO] ?? 'não informada'}
            {p.deceased.notes ? ` · ${p.deceased.notes}` : ''}
            {p.deceased.recordedBy?.name ? ` · registrado por ${p.deceased.recordedBy.name}` : ''}
            {p.deceased.recordedAt ? ` em ${fmtDateTime(p.deceased.recordedAt)}` : ''}.
          </p>
          <p>A pessoa não recebe novo agendamento, lembretes nem ofertas de vaga.</p>
          {session.can('paciente.cadastrar') && (
            <Button size="sm" variant="secondary" className="mt-2" onClick={() => setDialogo('desfazer')}>
              Desfazer registro de óbito
            </Button>
          )}
        </Alert>
      )}
      {p.status === 'INATIVO' && (
        <Alert tone="warn" title="Cadastro inativo">
          {p.statusReason ?? 'Sem motivo informado'}
          {p.statusChangedBy?.name ? ` · por ${p.statusChangedBy.name}` : ''}
          {p.statusChangedAt ? ` em ${fmtDateTime(p.statusChangedAt)}` : ''}.
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader
              title="Alergias"
              actions={
                session.can('prontuario.evoluir', 'triagem.registrar') && (
                  <Button size="sm" variant="ghost" onClick={() => setAllergy((a) => ({ ...a, open: true }))}>
                    <Plus className="h-4 w-4" /> Adicionar
                  </Button>
                )
              }
            />
            <CardBody className="flex flex-wrap gap-2">
              {p.allergies.length === 0 ? (
                <span className="text-sm text-slate-500">Nenhuma alergia registrada</span>
              ) : (
                p.allergies.map((a) => (
                  <Badge key={a.id} tone="red">
                    <AlertTriangle className="h-3 w-3" /> {a.substance}
                    {a.reaction ? ` (${a.reaction})` : ''}
                  </Badge>
                ))
              )}
            </CardBody>
          </Card>
          <NotificacoesDoPaciente paciente={{ id: p.id, name: p.name }} />
          <Card>
            <CardHeader
              title="Condições e linhas de cuidado"
              actions={
                session.can('prontuario.evoluir') && (
                  <Button size="sm" variant="ghost" onClick={() => setCondition((c) => ({ ...c, open: true }))}>
                    <Plus className="h-4 w-4" /> Adicionar
                  </Button>
                )
              }
            />
            <CardBody className="flex flex-col gap-2 text-sm">
              {p.conditions.length === 0 ? (
                <span className="text-slate-500">Nenhuma condição ativa</span>
              ) : (
                p.conditions.map((c) => (
                  <p key={c.id} className="flex flex-wrap items-center gap-2">
                    <span>
                      <b>{c.code}</b> {c.description} {c.lineOfCare && <Badge tone="violet">{LINES.find(([v]) => v === c.lineOfCare)?.[1] ?? c.lineOfCare}</Badge>}
                      {c.onsetAt && <span className="text-xs text-slate-500"> · desde {fmtDate(c.onsetAt)}</span>}
                    </span>
                    {session.can('prontuario.evoluir') && (
                      <Button size="sm" variant="ghost" onClick={() => setResolve({ open: true, id: c.id, code: c.code, description: c.description, resolvedAt: todayIso() })}>
                        Encerrar
                      </Button>
                    )}
                  </p>
                ))
              )}
            </CardBody>
          </Card>
          <FamilyCard patient={p} onChanged={() => void patient.reload()} />
          {canChart && <StratificationCard patientId={p.id} patientName={p.name} />}
          <MeuSusDigitalCard patientId={p.id} />
          {session.can('agenda.ler') && <AgendamentosDaPessoa pacienteId={p.id} falecida={!!p.deceased} />}
          <Card>
            <CardHeader title="Contato" />
            <CardBody className="flex flex-col gap-0.5 text-sm text-slate-700">
              {!p.phone && !p.landlinePhone && !p.messagePhone && <p>Sem telefone</p>}
              {p.phone && <p>Celular: {fone(p.phone)}</p>}
              {p.landlinePhone && <p>Fixo: {fone(p.landlinePhone)}</p>}
              {p.messagePhone && (
                <p>
                  Recado: {fone(p.messagePhone)}
                  {p.messageContact ? ` (falar com ${p.messageContact})` : ''}
                </p>
              )}
              {p.email && <p>{p.email}</p>}
              <p className="mt-1">{[p.address.street, p.address.number, p.address.complement, p.address.district].filter(Boolean).join(', ') || 'Sem endereço'}</p>
              {(p.address.city || p.address.cep) && (
                <p className="text-slate-600">
                  {[p.address.city && p.address.uf ? `${p.address.city}/${p.address.uf}` : p.address.city, p.address.cep ? `CEP ${mascaraCep(p.address.cep)}` : null].filter(Boolean).join(' · ')}
                </p>
              )}
              {p.address.referencePoint && <p className="text-slate-600">Referência: {p.address.referencePoint}</p>}
              {p.homeless && (
                <p className="mt-1">
                  <Badge tone="amber">Situação de rua</Badge>
                </p>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Documentos e vínculos" />
            <CardBody className="flex flex-col gap-1 text-sm text-slate-700">
              <p>
                Nacionalidade: {p.nationality === NACIONALIDADE_BRASILEIRA ? 'brasileira' : `estrangeira (código ${p.nationality})`}
                {' · '}raça/cor: {RACA_COR[p.racaCor as keyof typeof RACA_COR] ?? p.racaCor}
                {p.etnia ? ` (etnia ${p.etnia})` : ''}
              </p>
              {p.nis && <p>NIS: {mascaraNis(p.nis.trim())}</p>}
              {p.rg && (
                <p>
                  RG: {p.rg}
                  {p.rgIssuer ? ` ${p.rgIssuer}` : ''}
                  {p.rgUf ? `/${p.rgUf}` : ''}
                </p>
              )}
              <p>
                Responsável legal:{' '}
                {p.guardian
                  ? `${p.guardian.name}${p.guardian.relationship ? ` (${VINCULO_RESPONSAVEL[p.guardian.relationship as keyof typeof VINCULO_RESPONSAVEL] ?? p.guardian.relationship})` : ''}${p.guardian.cpf ? ` · CPF ${formatCpf(p.guardian.cpf)}` : ''}`
                  : p.age < 18
                    ? 'não informado (menor de idade)'
                    : 'não informado'}
              </p>
              {p.legacyCode && (
                <p>
                  Sistema anterior: {SISTEMA_LEGADO[p.legacySource as keyof typeof SISTEMA_LEGADO] ?? p.legacySource}, código {p.legacyCode}
                </p>
              )}
            </CardBody>
          </Card>
        </div>
        <Card>
          <CardHeader title="Linha do tempo na rede" description={canChart ? 'Atendimentos, prescrições, dispensações, exames, vacinas e agendamentos de todas as unidades.' : undefined} />
          <CardBody>
            {!canChart ? (
              <Alert tone="info">Seu papel não tem acesso ao prontuário.</Alert>
            ) : timeline.loading && !timeline.data ? (
              <Spinner />
            ) : timeline.error ? (
              <Alert tone="error">{timeline.error}</Alert>
            ) : (
              <Timeline events={timeline.data?.events ?? []} />
            )}
          </CardBody>
        </Card>
      </div>

      <EditPatientDialog
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        patientId={p.id}
        initial={editing ?? toForm(p)}
        onSaved={() => {
          setEditing(null);
          void patient.reload();
        }}
      />
      <RegistrarObitoDialog patient={p} open={dialogo === 'obito'} onOpenChange={(o) => setDialogo(o ? 'obito' : null)} onDone={() => void patient.reload()} />
      <DesfazerObitoDialog patient={p} open={dialogo === 'desfazer'} onOpenChange={(o) => setDialogo(o ? 'desfazer' : null)} onDone={() => void patient.reload()} />
      <SituacaoDialog patient={p} open={dialogo === 'situacao'} onOpenChange={(o) => setDialogo(o ? 'situacao' : null)} onDone={() => void patient.reload()} />
      <Dialog
        open={allergy.open}
        onOpenChange={(o) => setAllergy((a) => ({ ...a, open: o }))}
        title="Registrar alergia"
        footer={
          <Button
            disabled={allergy.substance.trim().length < 2}
            onClick={async () => {
              await run(() => api.post(`/patients/${p.id}/allergies`, { substance: allergy.substance, ...(allergy.reaction ? { reaction: allergy.reaction } : {}) }), 'Alergia registrada');
              setAllergy({ open: false, substance: '', reaction: '' });
            }}
          >
            Registrar
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Substância ou classe" htmlFor="al-sub">
            <Input id="al-sub" value={allergy.substance} onChange={(e) => setAllergy((a) => ({ ...a, substance: e.target.value }))} placeholder="Ex.: penicilina" />
          </Field>
          <Field label="Reação" htmlFor="al-reac">
            <Input id="al-reac" value={allergy.reaction} onChange={(e) => setAllergy((a) => ({ ...a, reaction: e.target.value }))} />
          </Field>
        </div>
      </Dialog>
      <Dialog
        open={resolve.open}
        onOpenChange={(o) => setResolve((r) => ({ ...r, open: o }))}
        title={`Encerrar condição ${resolve.code}`}
        footer={
          <Button
            onClick={async () => {
              await run(() => api.patch(`/patients/${p.id}/conditions/${resolve.id}`, { active: false, resolvedAt: resolve.resolvedAt }), 'Condição encerrada');
              setResolve((r) => ({ ...r, open: false }));
            }}
          >
            Encerrar
          </Button>
        }
      >
        <p className="mb-3 text-sm text-slate-600">{resolve.description}. Na gestação, informe a data do parto ou do desfecho: ela define o puerpério nos indicadores da APS.</p>
        <Field label="Data do desfecho" htmlFor="rs-date">
          <Input id="rs-date" type="date" value={resolve.resolvedAt} max={todayIso()} onChange={(e) => setResolve((r) => ({ ...r, resolvedAt: e.target.value }))} />
        </Field>
      </Dialog>
      <Dialog
        open={condition.open}
        onOpenChange={(o) => setCondition((c) => ({ ...c, open: o }))}
        title="Registrar condição"
        footer={
          <Button
            disabled={condition.code.trim().length < 2 || condition.description.trim().length < 2}
            onClick={async () => {
              await run(
                () =>
                  api.post(`/patients/${p.id}/conditions`, {
                    system: condition.system,
                    code: condition.code.trim(),
                    description: condition.description.trim(),
                    ...(condition.onsetAt ? { onsetAt: condition.onsetAt } : {}),
                    ...(condition.lineOfCare ? { lineOfCare: condition.lineOfCare } : {}),
                  }),
                'Condição registrada',
              );
              setCondition({ open: false, system: 'CID10', code: '', description: '', lineOfCare: '', onsetAt: '' });
            }}
          >
            Registrar
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Sistema" htmlFor="cd-sys">
            <Select id="cd-sys" value={condition.system} onChange={(e) => setCondition((c) => ({ ...c, system: e.target.value }))}>
              <option value="CID10">CID-10</option>
              <option value="CIAP2">CIAP-2</option>
            </Select>
          </Field>
          <Field label="Código" htmlFor="cd-code">
            <Input id="cd-code" value={condition.code} onChange={(e) => setCondition((c) => ({ ...c, code: e.target.value }))} />
          </Field>
          <Field label="Descrição" htmlFor="cd-desc" className="sm:col-span-2">
            <Input id="cd-desc" value={condition.description} onChange={(e) => setCondition((c) => ({ ...c, description: e.target.value }))} />
          </Field>
          <Field label="Início (na gestação, a DUM)" htmlFor="cd-onset" className="sm:col-span-2">
            <Input id="cd-onset" type="date" value={condition.onsetAt} max={todayIso()} onChange={(e) => setCondition((c) => ({ ...c, onsetAt: e.target.value }))} />
          </Field>
          <Field label="Linha de cuidado (busca ativa)" htmlFor="cd-line" className="sm:col-span-2">
            <Select id="cd-line" value={condition.lineOfCare} onChange={(e) => setCondition((c) => ({ ...c, lineOfCare: e.target.value }))}>
              {LINES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Dialog>
      <Dialog open={!!codigoApp} onOpenChange={(o) => !o && setCodigoApp(null)} title="Código de acesso ao app do cidadão" description="Entregue ao cidadão. Vale uma vez, por 24 horas." size="sm">
        {codigoApp && (
          <div className="flex flex-col gap-3 text-center">
            <p className="text-4xl font-bold tracking-[0.3em]" id="codigo-app-valor">
              {codigoApp.codigo}
            </p>
            <p className="text-sm text-slate-600">{codigoApp.instrucoes}</p>
            <p className="text-xs text-slate-500">Válido até {fmtDate(codigoApp.validoAte)}. O código fica registrado na auditoria em nome de quem o emitiu.</p>
          </div>
        )}
      </Dialog>
      {band && (
        <PrintPortal>
          <WristbandLabel data={band} />
        </PrintPortal>
      )}
    </div>
  );
}

export default function PatientPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <PatientRecord />
    </Suspense>
  );
}
