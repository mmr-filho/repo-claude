'use client';

import { CANAIS_AGENDAMENTO, cboLabel, type AgendamentosDoPaciente, type CanalDaEquipe, type DetalheAgendamento, type ResumoAgenda } from '@omnisaude/shared';
import { CalendarSearch } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { PatientSearch, PersonStatusBadges } from '@/components/patients/patient-search';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { formatCns } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import type { PatientSummary } from '@/lib/types';
import { ATALHO_SALVAR, OPCOES_CANAL, errosDoPedido, linkDoDia } from './agenda-regras';
import {
  ERROS_DA_MARCACAO,
  MAX_OBSERVACAO,
  avisosDaPessoa,
  cadastroQueFicou,
  corpoDaMarcacao,
  descricaoDaVaga,
  marcacaoVazia,
  recusaDeConflito,
  validarMarcacao,
  type MarcarForm,
  type VagaEscolhida,
} from './agendamentos-regras';
import { BotoesDoComprovante, useComprovante } from './comprovante';
import { useTiposVaga, useUnidadesSolicitantes } from './dados';
import { VagasPicker } from './vagas-picker';

/** Como a marcação abre: a pessoa (da ficha, da recepção, da lista de espera), a agenda ou a especialidade, a vaga da grade. */
export interface InicioDaMarcacao {
  pessoa?: PatientSummary | null;
  agendaId?: string | null;
  cbo?: string | null;
  vaga?: VagaEscolhida | null;
  /** O item da lista de espera atendido pela marcação (passa a AGENDADO). */
  listaEsperaId?: string | null;
}

const ORDEM: [keyof MarcarForm | 'inicio', string][] = [
  ['pacienteId', 'mar-paciente'],
  ['tipo', 'mar-tipo'],
  ['solicitanteId', 'mar-solicitante'],
  ['inicio', 'mar-horario'],
  ['canal', 'mar-canal'],
  ['observacao', 'mar-obs'],
];

function focar(id: string) {
  setTimeout(() => {
    const el = document.getElementById(id);
    const alvo = el && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(el.tagName) ? el.querySelector<HTMLElement>('input:not(:disabled), select, textarea, button') : el;
    alvo?.focus();
  }, 0);
}

/** O valor do seletor de agenda: a agenda ou "todas da especialidade" (cbo:225125). */
export function alvoInicial(inicio: Pick<InicioDaMarcacao, 'vaga' | 'agendaId' | 'cbo'>, agendas: readonly Pick<ResumoAgenda, 'id' | 'cbo' | 'situacao' | 'ofereceVagas'>[]): string {
  if (inicio.vaga) return inicio.vaga.agenda.id;
  const abertas = agendas.filter((a) => a.situacao === 'ATIVA' && a.ofereceVagas);
  if (inicio.agendaId && abertas.some((a) => a.id === inicio.agendaId)) return inicio.agendaId;
  // A agenda que não marca (encerrada, sem grade): as outras da especialidade dela.
  const cbo = inicio.cbo || agendas.find((a) => a.id === inicio.agendaId)?.cbo;
  if (cbo && abertas.some((a) => a.cbo === cbo)) return `cbo:${cbo}`;
  return abertas[0]?.id ?? '';
}

/**
 * Marcar (POST /agenda/agendamentos, agenda.marcar): a pessoa (a falecida recusada, a unificada com o link do cadastro
 * que ficou, a inativa só com o aviso; os próximos agendamentos e as faltas), o tipo de vaga, a unidade solicitante
 * (padrão a da sessão), o horário (o da grade, o "próximo horário livre" ou um dia escolhido), o canal e a observação;
 * depois, o comprovante. Vindo da ficha ou da recepção, a pessoa já vem e o foco cai no tipo: o próximo horário livre leva
 * dois cliques ("Próximo horário livre" e "Marcar").
 */
export function MarcarDialog({
  open,
  onOpenChange,
  agendas,
  inicio = {},
  onMarcado,
  returnFocusFallback,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  agendas: readonly ResumoAgenda[];
  inicio?: InicioDaMarcacao;
  onMarcado?: (d: DetalheAgendamento) => void;
  returnFocusFallback?: () => HTMLElement | null | undefined;
}) {
  const session = useSession();
  const toast = useToast();
  const fuso = useFuso();
  const tipos = useTiposVaga();
  const solicitantes = useUnidadesSolicitantes();
  const comprovante = useComprovante();
  const unidadeId = session.me?.context.unitId ?? '';
  const [pessoa, setPessoa] = useState<PatientSummary | null>(inicio.pessoa ?? null);
  const [f, setF] = useState<MarcarForm>(() => marcacaoVazia(unidadeId, { pacienteId: inicio.pessoa?.id ?? '', listaEsperaId: inicio.listaEsperaId ?? null }));
  const [alvo, setAlvo] = useState(() => alvoInicial(inicio, agendas));
  const [vaga, setVaga] = useState<VagaEscolhida | null>(inicio.vaga ?? null);
  const [trocandoHorario, setTrocandoHorario] = useState(!inicio.vaga);
  const [versao, setVersao] = useState(0);
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null; unificadoEm: string | null }>({ campos: {}, geral: null, unificadoEm: null });
  const [salvando, setSalvando] = useState(false);
  const [feito, setFeito] = useState<DetalheAgendamento | null>(null);

  const doPaciente = useApi<AgendamentosDoPaciente>(pessoa ? `/agenda/pacientes/${encodeURIComponent(pessoa.id)}/agendamentos` : null);
  // Ao trocar a pessoa, a resposta anterior fica até chegar a nova: nada dela aparece como se fosse desta.
  const historico = doPaciente.data && pessoa && !doPaciente.loading && [...doPaciente.data.proximos, ...doPaciente.data.anteriores].every((a) => a.paciente.id === pessoa.id) ? doPaciente.data : null;
  const avisos = pessoa ? avisosDaPessoa(pessoa, historico, fuso) : [];

  const ativas = useMemo(() => agendas.filter((a) => a.situacao === 'ATIVA' && a.ofereceVagas), [agendas]);
  const especialidades = useMemo(() => [...new Set(ativas.map((a) => a.cbo))].map((cbo) => ({ cbo, nome: ativas.find((a) => a.cbo === cbo)?.ocupacao ?? cboLabel(cbo) ?? `CBO ${cbo}` })), [ativas]);
  const agendaId = alvo.startsWith('cbo:') ? null : alvo || null;
  const cbo = alvo.startsWith('cbo:') ? alvo.slice(4) : (agendas.find((a) => a.id === alvo)?.cbo ?? null);
  // O tipo: o único ativo, ou o único que o turno da vaga escolhida aceita; senão, a pessoa escolhe.
  const tipoPadrao = tipos.ativos.length === 1 ? tipos.ativos[0]!.codigo : vaga?.uso?.porTipo.length === 1 ? vaga.uso.porTipo[0]!.tipo : '';
  const form = { ...f, tipo: f.tipo || tipoPadrao };

  const local = validarMarcacao(form, { vaga, falecida: !!pessoa?.deceasedAt });
  const erros = { ...Object.fromEntries(Object.entries(local).filter(([c]) => enviado || tocados.has(c))), ...servidor.campos };
  const mudar = (patch: Partial<MarcarForm>, ...campos: string[]) => {
    setF((s) => ({ ...s, ...patch }));
    if (campos.length) setTocados((s) => new Set([...s, ...campos]));
    setServidor({ campos: {}, geral: null, unificadoEm: null });
  };

  async function salvar() {
    setEnviado(true);
    const primeiro = ORDEM.find(([c]) => local[c]);
    if (primeiro || !vaga) return focar(primeiro?.[1] ?? 'mar-horario');
    setSalvando(true);
    setServidor({ campos: {}, geral: null, unificadoEm: null });
    try {
      const r = await api.post<DetalheAgendamento>('/agenda/agendamentos', corpoDaMarcacao(form, vaga) as unknown as Record<string, unknown>);
      toast.success(`Agendamento de ${r.paciente.nome} marcado: ${descricaoDaVaga(r, fuso)}.`);
      setFeito(r);
      onMarcado?.(r);
    } catch (err) {
      const e = errosDoPedido(err, ERROS_DA_MARCACAO);
      setServidor({ ...e, unificadoEm: cadastroQueFicou(err) });
      if (recusaDeConflito(err)) {
        toast.error(errorMessage(err));
        setVersao((v) => v + 1);
        if (vaga.origem !== 'proximas' && !trocandoHorario) setTrocandoHorario(true);
      }
      const campo = ORDEM.find(([c]) => e.campos[c]);
      if (campo) focar(campo[1]);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={feito ? 'Agendamento marcado' : 'Novo agendamento'}
      description={feito ? undefined : 'A pessoa, o tipo de vaga e o horário.'}
      size="lg"
      fullScreenOnMobile
      returnFocusFallback={returnFocusFallback}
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
            <Button onClick={salvar} loading={salvando} title={`Marcar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              Marcar
            </Button>
          </>
        )
      }
    >
      {feito ? (
        <div className="flex flex-col gap-3 text-sm" role="status">
          <p className="text-base font-medium text-slate-900">{feito.paciente.nome}</p>
          <p className="text-slate-800">
            <b>{descricaoDaVaga(feito, fuso)}</b>
          </p>
          <p className="text-slate-700">
            {feito.tipo.rotulo} · solicitante: {feito.solicitante.nome} · canal: {CANAIS_AGENDAMENTO[feito.canal]} · nº {feito.codigo}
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
          <Field label="Pessoa" htmlFor="mar-paciente" required error={erros.pacienteId}>
            <div id="mar-paciente">
              {pessoa ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
                  <div className="min-w-0 text-sm">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                      {pessoa.name} <PersonStatusBadges person={pessoa} />
                    </p>
                    <p className="text-xs text-slate-600">
                      {pessoa.age} anos{pessoa.cns ? ` · CNS ${formatCns(pessoa.cns)}` : ''}
                      {pessoa.legacyCode ? ` · código ${pessoa.legacyCode}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setPessoa(null);
                      mudar({ pacienteId: '', listaEsperaId: null }, 'pacienteId');
                      focar('mar-paciente');
                    }}
                  >
                    Trocar a pessoa
                  </Button>
                </div>
              ) : (
                <PatientSearch
                  label="Pessoa do agendamento"
                  autoFocus
                  onSelect={(p) => {
                    setPessoa(p);
                    mudar({ pacienteId: p.id }, 'pacienteId');
                    focar('mar-tipo');
                  }}
                />
              )}
            </div>
          </Field>
          {servidor.unificadoEm && (
            <Alert tone="warn">
              Este cadastro foi unificado em outro.{' '}
              <Link href={`/paciente?id=${encodeURIComponent(servidor.unificadoEm)}`} className="font-medium underline underline-offset-2">
                Abrir o cadastro que ficou
              </Link>{' '}
              e marcar por ele.
            </Alert>
          )}
          {avisos.length > 0 && (
            <ul className="flex flex-col gap-2" aria-label="Avisos da pessoa">
              {avisos.map((a) => (
                <li key={a.texto}>
                  <Alert tone={a.tom}>{a.texto}</Alert>
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tipo de vaga" htmlFor="mar-tipo" required error={erros.tipo}>
              <Select id="mar-tipo" autoFocus={!!inicio.pessoa} value={form.tipo} onChange={(e) => mudar({ tipo: e.target.value }, 'tipo')}>
                <option value="">{tipos.carregando ? 'Carregando…' : 'Escolha o tipo'}</option>
                {tipos.ativos.map((t) => (
                  <option key={t.codigo} value={t.codigo}>
                    {t.rotulo}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Unidade solicitante" htmlFor="mar-solicitante" error={erros.solicitanteId}>
              <Select id="mar-solicitante" value={f.solicitanteId} onChange={(e) => mudar({ solicitanteId: e.target.value }, 'solicitanteId')}>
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
          </div>
          {trocandoHorario ? (
            <>
              <Field label="Agenda" htmlFor="mar-agenda" hint="Uma agenda, ou todas as da especialidade (o primeiro horário livre entre elas).">
                <Select
                  id="mar-agenda"
                  value={alvo}
                  onChange={(e) => {
                    setAlvo(e.target.value);
                    setVaga(null);
                  }}
                >
                  {!alvo && <option value="">Escolha a agenda</option>}
                  {especialidades.map((e) => (
                    <optgroup key={e.cbo} label={e.nome}>
                      <option value={`cbo:${e.cbo}`}>Todas de {e.nome}</option>
                      {ativas
                        .filter((a) => a.cbo === e.cbo)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.codigo} · {a.nome}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </Select>
              </Field>
              <VagasPicker
                id="mar-horario"
                fonte={{ tipo: 'agenda', agendaId, cbo, agendas: ativas, tipoVaga: form.tipo, solicitanteId: f.solicitanteId, pacienteId: f.pacienteId || null }}
                valor={vaga}
                onChange={(v) => {
                  setVaga(v);
                  setTocados((s) => new Set(s).add('inicio'));
                  setServidor({ campos: {}, geral: null, unificadoEm: null });
                }}
                versao={versao}
                erro={erros.inicio}
              />
            </>
          ) : (
            <div id="mar-horario" className="flex flex-col gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <p className="font-medium text-slate-700">Horário</p>
              <p className="text-slate-900" aria-live="polite">
                {vaga ? <b>{descricaoDaVaga(vaga, fuso)}</b> : 'Nenhum horário escolhido.'}
              </p>
              {erros.inicio && <p className="text-xs font-medium text-red-700">{erros.inicio}</p>}
              <Button variant="secondary" size="sm" className="self-start" onClick={() => setTrocandoHorario(true)}>
                <CalendarSearch className="h-4 w-4" aria-hidden /> Escolher outro horário
              </Button>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Canal" htmlFor="mar-canal" required error={erros.canal}>
              <Select id="mar-canal" value={f.canal} onChange={(e) => mudar({ canal: e.target.value as CanalDaEquipe }, 'canal')}>
                {OPCOES_CANAL.map((c) => (
                  <option key={c} value={c}>
                    {CANAIS_AGENDAMENTO[c]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Observação" htmlFor="mar-obs" error={erros.observacao}>
            <Textarea id="mar-obs" rows={2} maxLength={MAX_OBSERVACAO} value={f.observacao} onChange={(e) => mudar({ observacao: e.target.value }, 'observacao')} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}
