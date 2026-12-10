'use client';

import { TIPOS_ATENDIMENTO, type AgendamentoParaDataPassada, type PainelAtendimento } from '@omnisaude/shared';
import { useState } from 'react';
import { ATALHO_SALVAR, errosDoPedido, fmtData } from '@/components/agenda/agenda-regras';
import { PatientSearch } from '@/components/patients/patient-search';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import type { PatientSummary } from '@/lib/types';
import { CampoMotivo, focar, useFormulario } from './dialogos';
import { corpoDaDataPassada, formDataPassadaVazio, limitesDaDataPassada, rotuloDoAgendamento, SEM_AGENDAMENTO, tiposDaDataPassada, validarFormDataPassada, type FormDataPassada } from './regras';

const ORDEM = ['pacienteId', 'data', 'agendamento', 'horario', 'tipo', 'motivo'];
const ID_DO_CAMPO: Record<string, string> = { pacienteId: 'dp-pessoa', data: 'dp-data', agendamento: 'dp-agendamento', agendamentoId: 'dp-agendamento', horario: 'dp-horario', tipo: 'dp-tipo', motivo: 'dp-motivo' };

/**
 * Registrar atendimento de outro dia (atendimento.data_passada): a pessoa, a data (de ontem a 7 dias atrás), os
 * agendamentos dela naquele dia (um deles ou "Sem agendamento", com o horário), o tipo e o motivo. Abre o atendimento com a
 * marca "Registrado depois" e leva a ele.
 */
export function DataPassadaDialog({ hoje, cbo, onFechar, onCriado }: { hoje: string; cbo: string; onFechar: () => void; onCriado: (p: PainelAtendimento) => void }) {
  const toast = useToast();
  const form = useFormulario<FormDataPassada>(formDataPassadaVazio(hoje, cbo));
  const [pessoa, setPessoa] = useState<PatientSummary | null>(null);
  const { min, max } = limitesDaDataPassada(hoje);
  const f = form.f;
  const dataOk = !!f.data && f.data >= min && f.data <= max;
  const agendamentos = useApi<AgendamentoParaDataPassada[]>(f.pacienteId && dataOk ? `/atendimento/data-passada/agendamentos?${new URLSearchParams({ pacienteId: f.pacienteId, data: f.data }).toString()}` : null);
  const lista = f.pacienteId && dataOk ? (agendamentos.data ?? []) : [];
  const elegiveis = lista.filter((a) => a.elegivel);
  const temAgendamentos = elegiveis.length > 0;
  const semAgendamento = f.agendamento === SEM_AGENDAMENTO || (!temAgendamentos && !f.agendamento);
  const local = validarFormDataPassada(f, hoje, temAgendamentos);
  const erros = form.visiveis(local);
  const carregandoAgendamentos = !!f.pacienteId && dataOk && agendamentos.loading;

  async function salvar() {
    form.setEnviado(true);
    const primeiro = ORDEM.find((c) => local[c]);
    if (primeiro) return focar(ID_DO_CAMPO[primeiro]!);
    if (carregandoAgendamentos) return;
    form.setSalvando(true);
    try {
      const p = await api.post<PainelAtendimento>('/atendimento/data-passada', corpoDaDataPassada(f) as unknown as Record<string, unknown>);
      toast.success(`Atendimento nº ${p.codigo} registrado com a data de ${fmtData(f.data)}.`);
      onCriado(p);
    } catch (err) {
      const e = errosDoPedido(err, { AGENDAMENTO_INELEGIVEL: 'agendamento', PRAZO_DATA_PASSADA: 'data', ATENDIMENTO_ABERTO: 'pacienteId' });
      // O caminho da API (agendamentoId) é o campo "agendamento" da tela.
      if (e.campos.agendamentoId) e.campos.agendamento = e.campos.agendamentoId;
      form.setServidor(e);
      const campo = ORDEM.find((c) => e.campos[c]);
      if (campo) focar(ID_DO_CAMPO[campo]!);
    } finally {
      form.setSalvando(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title="Registrar atendimento de outro dia"
      description="Para o atendimento que aconteceu e não foi registrado no dia. Ele fica marcado como registrado depois."
      onSubmitShortcut={salvar}
      size="lg"
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={salvar} loading={form.salvando} title={`Registrar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Registrar e abrir
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        {/* A busca de pessoas tem o nome próprio; o grupo dá o rótulo, o "obrigatório" e o erro a quem entra nele. */}
        <div role="group" aria-labelledby="dp-pessoa-rotulo" aria-describedby={erros.pacienteId ? 'dp-pessoa-erro' : undefined} className="flex flex-col gap-1.5">
          <p className="text-sm font-medium text-slate-700" id="dp-pessoa-rotulo">
            Pessoa{' '}
            <span className="text-red-700" aria-hidden>
              *
            </span>
            <span className="sr-only"> (obrigatório)</span>
          </p>
          {pessoa ? (
            <div id="dp-pessoa" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <span>
                <span className="font-medium text-slate-900">{pessoa.name}</span>
                <span className="block text-slate-700">
                  {pessoa.age} anos · nascimento {fmtData(pessoa.birthDate)}
                </span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPessoa(null);
                  form.mudar({ pacienteId: '', agendamento: '' }, 'pacienteId');
                  focar('dp-pessoa');
                }}
              >
                Trocar a pessoa
              </Button>
            </div>
          ) : (
            <div id="dp-pessoa">
              <PatientSearch
                label="Buscar a pessoa atendida"
                onSelect={(p) => {
                  setPessoa(p);
                  form.mudar({ pacienteId: p.id, agendamento: '' }, 'pacienteId');
                  focar('dp-data');
                }}
              />
            </div>
          )}
          {erros.pacienteId && (
            <p id="dp-pessoa-erro" className="text-xs font-medium text-red-700">
              {erros.pacienteId}
            </p>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Data do atendimento" htmlFor="dp-data" required error={erros.data} hint={`De ${fmtData(min)} a ${fmtData(max)}`}>
            <Input id="dp-data" type="date" min={min} max={max} value={f.data} onChange={(e) => form.mudar({ data: e.target.value, agendamento: '' }, 'data')} onBlur={() => form.tocar('data')} />
          </Field>
          <Field label="Tipo" htmlFor="dp-tipo" required error={erros.tipo}>
            <Select id="dp-tipo" value={f.tipo} onChange={(e) => form.mudar({ tipo: e.target.value as FormDataPassada['tipo'] }, 'tipo')}>
              {tiposDaDataPassada(cbo).map((t) => (
                <option key={t} value={t}>
                  {TIPOS_ATENDIMENTO[t]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {f.pacienteId && dataOk && (
          <fieldset id="dp-agendamento" className="flex flex-col gap-2" aria-describedby={erros.agendamento ? 'dp-agendamento-erro' : undefined}>
            <legend className="mb-1 text-sm font-medium text-slate-700">
              Agendamento de {fmtData(f.data)}{' '}
              {temAgendamentos && (
                <span className="text-red-700" aria-hidden>
                  *
                </span>
              )}
            </legend>
            {carregandoAgendamentos ? (
              <Spinner label="Buscando os agendamentos do dia…" />
            ) : agendamentos.error ? (
              <Alert tone="error">
                {agendamentos.error}{' '}
                <Button variant="link" size="sm" onClick={() => void agendamentos.reload()}>
                  Tentar de novo
                </Button>
              </Alert>
            ) : (
              <>
                {lista.length === 0 && <p className="text-sm text-slate-700">A pessoa não tinha agendamento nesta unidade naquele dia: registre sem agendamento, com o horário.</p>}
                {lista.map((a) => (
                  <label
                    key={a.id}
                    className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50 has-[:disabled]:cursor-not-allowed"
                  >
                    <input
                      type="radio"
                      name="dp-agendamento"
                      className="mt-1 h-4 w-4"
                      value={a.id}
                      disabled={!a.elegivel}
                      checked={f.agendamento === a.id}
                      onChange={() => form.mudar({ agendamento: a.id }, 'agendamento')}
                    />
                    <span>
                      <span className="font-medium text-slate-900">
                        Nº {a.codigo} · {rotuloDoAgendamento(a)}
                      </span>
                      <span className="block text-slate-700">{a.elegivel ? `${a.tipo.rotulo}` : `Não pode: ${a.motivo ?? 'já tem atendimento'}`}</span>
                    </span>
                  </label>
                ))}
                {(temAgendamentos || lista.length > 0) && (
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
                    <input
                      type="radio"
                      name="dp-agendamento"
                      className="h-4 w-4"
                      value={SEM_AGENDAMENTO}
                      checked={f.agendamento === SEM_AGENDAMENTO}
                      onChange={() => form.mudar({ agendamento: SEM_AGENDAMENTO }, 'agendamento')}
                    />
                    <span className="font-medium text-slate-900">Sem agendamento</span>
                  </label>
                )}
              </>
            )}
            {erros.agendamento && (
              <p id="dp-agendamento-erro" className="text-xs font-medium text-red-700">
                {erros.agendamento}
              </p>
            )}
          </fieldset>
        )}
        {semAgendamento && (
          <Field label="Horário do atendimento" htmlFor="dp-horario" required error={erros.horario} hint="A hora em que a pessoa foi atendida (HH:MM)">
            <Input id="dp-horario" type="time" value={f.horario} onChange={(e) => form.mudar({ horario: e.target.value }, 'horario')} onBlur={() => form.tocar('horario')} className="sm:w-40" />
          </Field>
        )}
        <CampoMotivo
          id="dp-motivo"
          value={f.motivo}
          onChange={(motivo) => form.mudar({ motivo })}
          onBlur={() => form.tocar('motivo')}
          error={erros.motivo}
          label="Motivo do registro depois"
          hint="Ex.: sistema fora do ar no dia, atendimento domiciliar sem acesso"
        />
      </div>
    </Dialog>
  );
}
