'use client';

import { FONTE_OBITO } from '@omnisaude/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, ApiError, errorMessage } from '@/lib/api';
import { fmtDate, todayIso } from '@/lib/format';
import type { PatientDetail } from './types';

/** Erros de campo do 400 (details[].path) e dos códigos que são de um campo só; o resto vira a mensagem geral. */
function errosDoPedido(err: unknown, codigos: Record<string, string> = {}): { campos: Record<string, string>; geral: string | null } {
  if (err instanceof ApiError && err.code === 'VALIDACAO' && Array.isArray(err.details)) {
    const campos: Record<string, string> = {};
    for (const d of err.details as { path?: string; message?: string }[]) if (d.path && d.message) campos[d.path] ??= d.message;
    return { campos, geral: Object.keys(campos).length ? null : errorMessage(err) };
  }
  if (err instanceof ApiError && err.code && codigos[err.code]) return { campos: { [codigos[err.code]!]: err.message }, geral: null };
  return { campos: {}, geral: errorMessage(err) };
}

/**
 * Registro do óbito: data, fonte e observação. Avisa antes o que acontece (agendamentos cancelados, mensagens suspensas,
 * saída da lista de espera) e mostra o resultado.
 */
export function RegistrarObitoDialog({ patient, open, onOpenChange, onDone }: { patient: PatientDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const toast = useToast();
  const [data, setData] = useState(todayIso());
  const [fonte, setFonte] = useState('');
  const [observacao, setObservacao] = useState('');
  const [enviado, setEnviado] = useState(false);
  const [erros, setErros] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [saving, setSaving] = useState(false);
  const local: Record<string, string> = {};
  if (!data) local.data = 'Informe a data do óbito';
  else if (data > todayIso()) local.data = 'A data do óbito não pode ser depois de hoje';
  else if (data < patient.birthDate) local.data = `A data do óbito é anterior ao nascimento (${fmtDate(patient.birthDate)})`;
  if (!fonte) local.fonte = 'Informe a fonte da informação do óbito';
  const erro = (c: string) => erros.campos[c] ?? (enviado ? local[c] : undefined);

  async function registrar() {
    setEnviado(true);
    if (Object.keys(local).length) {
      document.getElementById(local.data ? 'obito-data' : 'obito-fonte')?.focus();
      return;
    }
    setSaving(true);
    try {
      const r = await api.post<{ agendamentosCancelados: number; mensagensSuspensas: number; saiuDaListaDeEspera: number }>(`/patients/${patient.id}/obito`, { data, fonte, observacao: observacao.trim() || null });
      const partes = [
        r.agendamentosCancelados ? `${r.agendamentosCancelados} agendamento(s) cancelado(s)` : null,
        r.mensagensSuspensas ? `${r.mensagensSuspensas} mensagem(ns) suspensa(s)` : null,
        r.saiuDaListaDeEspera ? 'saiu da lista de espera' : null,
      ].filter(Boolean);
      toast.success(`Óbito registrado${partes.length ? `: ${partes.join(', ')}` : ''}.`);
      onOpenChange(false);
      onDone();
    } catch (err) {
      setErros(errosDoPedido(err, { DATA_OBITO_FUTURA: 'data', DATA_OBITO_ANTES_DO_NASCIMENTO: 'data' }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Registrar óbito de ${patient.name}`}
      description="A pessoa deixa de receber agendamento, lembretes e ofertas de vaga."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button variant="danger" onClick={registrar} loading={saving}>
            Registrar óbito
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Alert tone="warn">Os agendamentos a partir da data do óbito serão cancelados, as mensagens do WhatsApp agendadas serão suspensas e a pessoa sai da lista de espera.</Alert>
        {erros.geral && <Alert tone="error">{erros.geral}</Alert>}
        <RequiredLegend />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Data do óbito" htmlFor="obito-data" required error={erro('data')}>
            <Input id="obito-data" type="date" value={data} max={todayIso()} min={patient.birthDate} onChange={(e) => setData(e.target.value)} />
          </Field>
          <Field label="Fonte da informação" htmlFor="obito-fonte" required error={erro('fonte')}>
            <Select id="obito-fonte" value={fonte} onChange={(e) => setFonte(e.target.value)}>
              <option value="">Selecione</option>
              {Object.entries(FONTE_OBITO).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Observação" htmlFor="obito-obs" className="sm:col-span-2" hint="Número da declaração de óbito, local, quem informou" error={erro('observacao')}>
            <Textarea id="obito-obs" value={observacao} maxLength={500} onChange={(e) => setObservacao(e.target.value)} rows={3} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

/** Desfaz o óbito registrado por engano: motivo obrigatório; os cancelamentos feitos no registro não voltam. */
export function DesfazerObitoDialog({ patient, open, onOpenChange, onDone }: { patient: PatientDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  return <MotivoDialog patient={patient} open={open} onOpenChange={onOpenChange} onDone={onDone} kind="desfazer" />;
}

/** Inativa (motivo obrigatório) ou reativa o cadastro. */
export function SituacaoDialog({ patient, open, onOpenChange, onDone }: { patient: PatientDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  return <MotivoDialog patient={patient} open={open} onOpenChange={onOpenChange} onDone={onDone} kind={patient.status === 'INATIVO' ? 'reativar' : 'inativar'} />;
}

const MOTIVO = {
  desfazer: {
    titulo: 'Desfazer o registro de óbito',
    descricao: 'Use só para o óbito registrado por engano. Os agendamentos cancelados e as mensagens suspensas no registro não voltam.',
    botao: 'Desfazer registro',
    minimo: 5,
    sucesso: 'Registro de óbito desfeito.',
  },
  inativar: {
    titulo: 'Inativar cadastro',
    descricao: 'O cadastro continua nas buscas, marcado como inativo.',
    botao: 'Inativar',
    minimo: 3,
    sucesso: 'Cadastro inativado.',
  },
  reativar: { titulo: 'Reativar cadastro', descricao: 'O cadastro volta a aparecer como ativo.', botao: 'Reativar', minimo: 0, sucesso: 'Cadastro reativado.' },
} as const;

function MotivoDialog({ patient, open, onOpenChange, onDone, kind }: { patient: PatientDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void; kind: keyof typeof MOTIVO }) {
  const toast = useToast();
  const cfg = MOTIVO[kind];
  const [motivo, setMotivo] = useState('');
  const [enviado, setEnviado] = useState(false);
  const [erros, setErros] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [saving, setSaving] = useState(false);
  const local = motivo.trim().length < cfg.minimo ? `Informe o motivo (ao menos ${cfg.minimo} letras)` : undefined;
  const erro = erros.campos.motivo ?? (enviado ? local : undefined);

  async function enviar() {
    setEnviado(true);
    if (local) {
      document.getElementById('motivo-texto')?.focus();
      return;
    }
    setSaving(true);
    try {
      if (kind === 'desfazer') await api.post(`/patients/${patient.id}/obito/desfazer`, { motivo: motivo.trim() });
      else await api.post(`/patients/${patient.id}/situacao`, { situacao: kind === 'inativar' ? 'INATIVO' : 'ATIVO', motivo: motivo.trim() || null });
      toast.success(cfg.sucesso);
      setMotivo('');
      setEnviado(false);
      onOpenChange(false);
      onDone();
    } catch (err) {
      setErros(errosDoPedido(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`${cfg.titulo}: ${patient.name}`}
      description={cfg.descricao}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button variant={kind === 'reativar' ? 'primary' : 'danger'} onClick={enviar} loading={saving}>
            {cfg.botao}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {erros.geral && <Alert tone="error">{erros.geral}</Alert>}
        <Field label="Motivo" htmlFor="motivo-texto" required={cfg.minimo > 0} hint={kind === 'reativar' ? 'Opcional' : undefined} error={erro}>
          <Textarea id="motivo-texto" value={motivo} maxLength={300} rows={3} onChange={(e) => setMotivo(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
