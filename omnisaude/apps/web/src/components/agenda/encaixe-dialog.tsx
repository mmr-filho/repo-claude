'use client';

import { CANAIS_AGENDAMENTO, dataValida, localDateString, type CanalDaEquipe, type DetalheAgendamento, type ResumoAgenda, type VagasDoDia } from '@omnisaude/shared';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { PatientSearch, PersonStatusBadges } from '@/components/patients/patient-search';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { formatCns } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import type { PatientSummary } from '@/lib/types';
import {
  ATALHO_SALVAR,
  ERROS_DO_ENCAIXE,
  OPCOES_CANAL,
  completarHorario,
  corpoDoEncaixe,
  encaixeVazio,
  errosDoPedido,
  fmtDiaLongo,
  linkDoDia,
  mascaraHorario,
  usoDosEncaixes,
  validarEncaixe,
  type EncaixeForm,
} from './agenda-regras';
import { numaLinha } from './agendamentos-regras';
import { BotoesDoComprovante, useComprovante } from './comprovante';
import { useTiposVaga, useUnidadesSolicitantes } from './dados';

const ORDEM: [keyof EncaixeForm, string][] = [
  ['pacienteId', 'enc-paciente'],
  ['agendaId', 'enc-agenda'],
  ['data', 'enc-data'],
  ['hora', 'enc-hora'],
  ['tipo', 'enc-tipo'],
  ['canal', 'enc-canal'],
  ['motivo', 'enc-motivo'],
  ['observacao', 'enc-obs'],
];

/** Leva o foco ao campo (no da pessoa, ao campo de busca dentro dele). */
function focar(id: string) {
  setTimeout(() => {
    const el = document.getElementById(id);
    const alvo = el && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(el.tagName) ? el.querySelector<HTMLElement>('input, select, textarea, button') : el;
    alvo?.focus();
  }, 0);
}

/**
 * Encaixe (POST /agenda/encaixes, agenda.encaixar): a vaga extra, fora das cotas, com a pessoa, a agenda, a data, a
 * hora (em branco, o início do turno que ainda não acabou), o tipo, o solicitante, o canal e o motivo; mostra o uso do
 * limite de encaixes do dia ("2 de 3 encaixes neste dia") e os turnos do dia. Quem faz o encaixe é quem o autoriza.
 * Da tela de Agendamentos, abre com o dia aberto (e a pessoa, quando vem dela); depois, o comprovante.
 */
export function EncaixeDialog({
  open,
  onOpenChange,
  agendaInicial,
  dataInicial,
  pessoaInicial,
  onFeito,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  agendaInicial?: string | null;
  /** O dia aberto na tela (o de hoje, se já passou). */
  dataInicial?: string | null;
  pessoaInicial?: PatientSummary | null;
  onFeito?: (d: DetalheAgendamento) => void;
}) {
  const session = useSession();
  const toast = useToast();
  const fuso = useFuso();
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  const tipos = useTiposVaga();
  const solicitantes = useUnidadesSolicitantes();
  const agendas = useApi<ResumoAgenda[]>('/agenda/agendas');
  const abertas = useMemo(() => (agendas.data ?? []).filter((a) => a.situacao === 'ATIVA' && a.ofereceVagas), [agendas.data]);
  const unidadeId = session.me?.context.unitId ?? '';
  const [f, setF] = useState<EncaixeForm>(() => ({
    ...encaixeVazio(dataInicial && dataInicial > hoje ? dataInicial : hoje, unidadeId, '', agendaInicial ?? ''),
    pacienteId: pessoaInicial?.id ?? '',
  }));
  const [pessoa, setPessoa] = useState<PatientSummary | null>(pessoaInicial ?? null);
  const comprovante = useComprovante();
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  const [feito, setFeito] = useState<DetalheAgendamento | null>(null);
  const tipo = f.tipo || tipos.ativos[0]?.codigo || '';
  const form = { ...f, tipo };
  const dia = useApi<VagasDoDia>(f.agendaId && dataValida(f.data) && f.data >= hoje ? `/agenda/agendas/${encodeURIComponent(f.agendaId)}/vagas?data=${f.data}` : null);
  const doDia = dia.data && dia.data.agenda.id === f.agendaId && dia.data.data === f.data ? dia.data : null;
  const janelas = doDia ? doDia.turnos.map((t) => t.janela) : null;
  const uso = doDia ? usoDosEncaixes(doDia) : null;
  // O horizonte vem do dia carregado (podeMarcar: no horizonte, com vagas oferecidas e sem ter passado).
  const local = validarEncaixe(form, { hoje, janelas, alemDoHorizonte: doDia && !doDia.podeMarcar ? doDia.agenda.horizonteDias : null });
  if (pessoa?.deceasedAt) local.pacienteId = 'Pessoa com óbito registrado: não recebe agendamento';
  const erros = { ...Object.fromEntries(Object.entries(local).filter(([c]) => enviado || tocados.has(c))), ...servidor.campos };
  const mudar = (patch: Partial<EncaixeForm>, ...campos: string[]) => {
    setF((s) => ({ ...s, ...patch }));
    setTocados((s) => new Set([...s, ...campos]));
    setServidor({ campos: {}, geral: null });
  };

  async function salvar() {
    setEnviado(true);
    const primeiro = ORDEM.find(([c]) => local[c]);
    if (primeiro) return focar(primeiro[1]);
    setSalvando(true);
    setServidor({ campos: {}, geral: null });
    try {
      // O motivo vai numa linha só (a API recusa a quebra de linha no motivo).
      const r = await api.post<DetalheAgendamento>('/agenda/encaixes', corpoDoEncaixe({ ...form, motivo: numaLinha(form.motivo) }) as unknown as Record<string, unknown>);
      toast.success(`Encaixe de ${r.paciente.nome} marcado.`);
      setFeito(r);
      onFeito?.(r);
    } catch (err) {
      const e = errosDoPedido(err, ERROS_DO_ENCAIXE);
      setServidor(e);
      const campo = ORDEM.find(([c]) => e.campos[c]);
      if (campo) focar(campo[1]);
      if (e.campos.data || e.campos.hora) void dia.reload();
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={feito ? 'Encaixe marcado' : 'Encaixe'}
      description={feito ? undefined : 'Vaga extra, fora das cotas: quem marca é quem autoriza.'}
      size="lg"
      fullScreenOnMobile
      onSubmitShortcut={feito ? undefined : salvar}
      footer={
        feito ? (
          <>
            <BotoesDoComprovante agendamentoId={feito.id} codigo={feito.codigo} comprovante={comprovante} />
            <Button onClick={() => onOpenChange(false)}>Fechar</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button onClick={salvar} loading={salvando} title={`Marcar o encaixe (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              Marcar o encaixe
            </Button>
          </>
        )
      }
    >
      {feito ? (
        <div className="flex flex-col gap-3 text-sm" role="status">
          <p className="text-base font-medium text-slate-900">{feito.paciente.nome}</p>
          <p className="text-slate-800">
            {fmtDiaLongo(feito.data)}, {feito.rotulo} · {feito.agenda.codigo} · {feito.agenda.nome}
          </p>
          <p className="text-slate-700">
            {feito.tipo.rotulo} · solicitante: {feito.solicitante.nome} · canal: {CANAIS_AGENDAMENTO[feito.canal]}
          </p>
          <Link href={linkDoDia(feito)} className="self-start font-medium text-brand-700 underline underline-offset-2" onClick={() => onOpenChange(false)}>
            Abrir o dia na agenda
          </Link>
          {comprovante.portal}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <RequiredLegend />
          {servidor.geral && <Alert tone="error">{servidor.geral}</Alert>}
          <Field label="Pessoa" htmlFor="enc-paciente" required error={erros.pacienteId}>
            <div id="enc-paciente">
              {pessoa ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
                  <div className="min-w-0 text-sm">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                      {pessoa.name} <PersonStatusBadges person={pessoa} />
                    </p>
                    <p className="text-xs text-slate-600">
                      {pessoa.age} anos{pessoa.cns ? ` · CNS ${formatCns(pessoa.cns)}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setPessoa(null);
                      mudar({ pacienteId: '' }, 'pacienteId');
                      focar('enc-paciente');
                    }}
                  >
                    Trocar a pessoa
                  </Button>
                </div>
              ) : (
                <PatientSearch
                  label="Pessoa do encaixe"
                  onSelect={(p) => {
                    setPessoa(p);
                    mudar({ pacienteId: p.id }, 'pacienteId');
                  }}
                />
              )}
            </div>
          </Field>
          {pessoa?.status === 'INATIVO' && <Alert tone="warn">Cadastro inativo: confira os dados da pessoa na recepção.</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Agenda" htmlFor="enc-agenda" required error={erros.agendaId}>
              <Select id="enc-agenda" value={f.agendaId} onChange={(e) => mudar({ agendaId: e.target.value }, 'agendaId')}>
                <option value="">{agendas.loading ? 'Carregando…' : 'Escolha a agenda'}</option>
                {abertas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.codigo} · {a.nome}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Data" htmlFor="enc-data" required error={erros.data}>
              <Input id="enc-data" type="date" min={hoje} value={f.data} onChange={(e) => mudar({ data: e.target.value }, 'data')} />
            </Field>
          </div>
          {f.agendaId && dataValida(f.data) && f.data >= hoje && (
            <div className="flex flex-col gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm" aria-live="polite">
              {dia.loading && !doDia ? (
                <Spinner className="py-1" label="Carregando o dia da agenda…" />
              ) : dia.error ? (
                <p className="text-red-800">{dia.error}</p>
              ) : doDia ? (
                <>
                  <p>
                    <Badge tone={uso!.esgotado ? 'red' : 'blue'}>{uso!.texto}</Badge>
                  </p>
                  <p className="text-slate-800">{janelas!.length ? `Turnos do dia: ${janelas!.join(', ')}.` : 'A agenda não tem turno neste dia.'}</p>
                  {doDia.fechadoPor && <p className="font-medium text-amber-900">Dia fechado: {doDia.fechadoPor.descricao}.</p>}
                  {doDia.feriados
                    .filter((x) => !x.fecha)
                    .map((x, i) => (
                      <p key={`${x.nome}-${i}`} className="text-slate-700">
                        {x.nome} (não fecha a agenda).
                      </p>
                    ))}
                </>
              ) : null}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Hora" htmlFor="enc-hora" error={erros.hora} hint="Em branco: o início do turno que ainda não acabou.">
              <Input
                id="enc-hora"
                inputMode="numeric"
                placeholder="HH:MM"
                maxLength={5}
                autoComplete="off"
                value={f.hora}
                onChange={(e) => mudar({ hora: mascaraHorario(e.target.value) })}
                onBlur={(e) => mudar({ hora: completarHorario(e.target.value) }, 'hora')}
              />
            </Field>
            <Field label="Tipo de vaga" htmlFor="enc-tipo" required error={erros.tipo}>
              <Select id="enc-tipo" value={tipo} onChange={(e) => mudar({ tipo: e.target.value }, 'tipo')}>
                {!tipos.ativos.length && <option value="">{tipos.carregando ? 'Carregando…' : 'Nenhum tipo de vaga ativo'}</option>}
                {tipos.ativos.map((t) => (
                  <option key={t.codigo} value={t.codigo}>
                    {t.rotulo}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Unidade solicitante" htmlFor="enc-solicitante">
              <Select id="enc-solicitante" value={f.solicitanteId} onChange={(e) => mudar({ solicitanteId: e.target.value })}>
                {!solicitantes.lista.some((u) => u.id === unidadeId) && <option value={unidadeId}>{session.me?.context.unitName ?? 'Esta unidade'}</option>}
                {solicitantes.lista
                  .filter((u) => u.ativa)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nome}
                      {u.externa ? ' (externa)' : ''}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Canal" htmlFor="enc-canal" required error={erros.canal}>
              <Select id="enc-canal" value={f.canal} onChange={(e) => mudar({ canal: e.target.value as CanalDaEquipe }, 'canal')}>
                {OPCOES_CANAL.map((c) => (
                  <option key={c} value={c}>
                    {CANAIS_AGENDAMENTO[c]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Motivo do encaixe" htmlFor="enc-motivo" required error={erros.motivo}>
            <Textarea id="enc-motivo" value={f.motivo} maxLength={500} onChange={(e) => mudar({ motivo: e.target.value })} onBlur={() => setTocados((s) => new Set(s).add('motivo'))} />
          </Field>
          <Field label="Observação" htmlFor="enc-obs" error={erros.observacao}>
            <Textarea id="enc-obs" value={f.observacao} maxLength={500} onChange={(e) => mudar({ observacao: e.target.value }, 'observacao')} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}
