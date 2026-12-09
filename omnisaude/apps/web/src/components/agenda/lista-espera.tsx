'use client';

import { cboLabel, type ItemListaEspera, type ResumoAgenda } from '@omnisaude/shared';
import { CalendarPlus, UserPlus } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { PatientSearch, PersonStatusBadges } from '@/components/patients/patient-search';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { fmtDateTimeTz } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import type { PatientSummary } from '@/lib/types';
import { ATALHO_SALVAR, errosDoPedido } from './agenda-regras';
import { SITUACOES_ESPERA, TOM_DA_ESPERA, corpoDaEspera, especialidadesDasAgendas, validarEspera, type EsperaForm, type SituacaoEspera } from './agendamentos-regras';

/** O filtro da situação da lista de espera (a query `situacao`, separada por vírgula). */
const FILTROS: [string, string][] = [
  ['AGUARDANDO,OFERTADO', 'Aguardando e com vaga oferecida'],
  ['AGUARDANDO', SITUACOES_ESPERA.AGUARDANDO],
  ['OFERTADO', SITUACOES_ESPERA.OFERTADO],
  ['AGENDADO', SITUACOES_ESPERA.AGENDADO],
  ['DESISTIU', SITUACOES_ESPERA.DESISTIU],
  ['', 'Todas'],
];

function nomeDaEspecialidade(cbo: string, agendas: readonly ResumoAgenda[]): string {
  return agendas.find((a) => a.cbo === cbo)?.ocupacao ?? cboLabel(cbo) ?? `CBO ${cbo}`;
}

/**
 * A lista de espera da unidade (GET /agenda/lista-espera): a pessoa, a especialidade, a prioridade (de 0 a 10, a maior
 * primeiro), o motivo e a situação; "Agendar" abre a marcação com a pessoa e a especialidade (o item passa a agendado) e
 * "Tirar da lista" registra a desistência. Quem tem agenda.marcar inclui pessoas na lista.
 */
export function ListaEspera({ agendas, versao, onAgendar }: { agendas: readonly ResumoAgenda[]; versao: number; onAgendar: (item: ItemListaEspera, gatilho: HTMLElement | null) => void }) {
  const session = useSession();
  const fuso = useFuso();
  const base = useId();
  const titulo = useRef<HTMLHeadingElement>(null);
  const [situacao, setSituacao] = useState(FILTROS[0]![0]);
  const [mudancas, setMudancas] = useState(0);
  const r = useApi<ItemListaEspera[]>(`/agenda/lista-espera${situacao ? `?situacao=${situacao}` : ''}`, [versao, mudancas]);
  useRealtime('agenda.vaga_liberada', () => setMudancas((n) => n + 1));
  const [incluir, setIncluir] = useState(0);
  const [desistir, setDesistir] = useState<ItemListaEspera | null>(null);
  const marca = session.can('agenda.marcar');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 ref={titulo} tabIndex={-1} className="text-base font-semibold text-slate-900 outline-none">
            Lista de espera
          </h2>
          <p className="text-sm text-slate-700">A vaga liberada por um cancelamento é oferecida ao primeiro da especialidade (a maior prioridade, depois o mais antigo).</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Situação" htmlFor={`${base}-situacao`}>
            <Select id={`${base}-situacao`} value={situacao} onChange={(e) => setSituacao(e.target.value)}>
              {FILTROS.map(([v, rotulo]) => (
                <option key={v || 'todas'} value={v}>
                  {rotulo}
                </option>
              ))}
            </Select>
          </Field>
          {marca && (
            <Button onClick={() => setIncluir((n) => n + 1)}>
              <UserPlus className="h-4 w-4" aria-hidden /> Incluir na lista
            </Button>
          )}
        </div>
      </div>
      {r.error ? (
        <Alert tone="error">
          {r.error}{' '}
          <Button variant="link" size="sm" onClick={() => void r.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !r.data ? (
        <Spinner label="Carregando a lista de espera…" />
      ) : !r.data.length ? (
        <p className="text-sm text-slate-700">Ninguém na lista com esta situação.</p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Pessoas na lista de espera">
          {r.data.map((item) => {
            const ativo = item.situacao === 'AGUARDANDO' || item.situacao === 'OFERTADO';
            return (
              <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-900">{item.paciente.nome}</span>
                    <span className="text-slate-600">{item.paciente.idade} anos</span>
                    <Badge tone={TOM_DA_ESPERA[item.situacao as SituacaoEspera]}>{SITUACOES_ESPERA[item.situacao as SituacaoEspera]}</Badge>
                    {item.prioridade > 0 && <Badge tone="amber">Prioridade {item.prioridade}</Badge>}
                  </p>
                  <p className="text-xs text-slate-600">
                    {nomeDaEspecialidade(item.cbo, agendas)} · na lista desde {fmtDateTimeTz(item.criadoEm, fuso)}
                  </p>
                  {item.motivo && <p className="break-words text-xs text-slate-700">Motivo: {item.motivo}</p>}
                </div>
                {marca && ativo && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={(e) => onAgendar(item, e.currentTarget)} aria-label={`Agendar ${item.paciente.nome}`}>
                      <CalendarPlus className="h-4 w-4" aria-hidden /> Agendar
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => setDesistir(item)} aria-label={`Tirar da lista ${item.paciente.nome}`}>
                      Tirar da lista
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {incluir > 0 && (
        <IncluirNaEsperaDialog
          key={incluir}
          agendas={agendas}
          onFechar={() => setIncluir(0)}
          onFeito={() => {
            setIncluir(0);
            setMudancas((n) => n + 1);
          }}
        />
      )}
      {desistir && (
        <DesistirDialog
          item={desistir}
          fallback={() => titulo.current}
          onFechar={() => setDesistir(null)}
          onFeito={() => {
            setDesistir(null);
            setMudancas((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

function DesistirDialog({ item, onFechar, onFeito, fallback }: { item: ItemListaEspera; onFechar: () => void; onFeito: () => void; fallback: () => HTMLElement | null }) {
  const toast = useToast();
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await api.post<ItemListaEspera>(`/agenda/lista-espera/${encodeURIComponent(item.id)}/desistir`);
      toast.success(`${item.paciente.nome} saiu da lista de espera.`);
      onFeito();
    } catch (err) {
      setErro(errorMessage(err));
    } finally {
      setSalvando(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title="Tirar da lista de espera"
      size="sm"
      returnFocusFallback={fallback}
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={salvar} loading={salvando} title={`Tirar da lista (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Tirar da lista
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-slate-800">{item.paciente.nome} desiste de esperar pela vaga. O histórico fica na lista (situação &quot;Desistiu&quot;).</p>
        {erro && <Alert tone="error">{erro}</Alert>}
      </div>
    </Dialog>
  );
}

const ORDEM: [keyof EsperaForm, string][] = [
  ['pacienteId', 'esp-paciente'],
  ['cbo', 'esp-cbo'],
  ['prioridade', 'esp-prioridade'],
  ['motivo', 'esp-motivo'],
];

/** Incluir na lista de espera (POST /agenda/lista-espera): a pessoa, a especialidade, a prioridade (0 a 10) e o motivo. */
export function IncluirNaEsperaDialog({ agendas, onFechar, onFeito }: { agendas: readonly ResumoAgenda[]; onFechar: () => void; onFeito: () => void }) {
  const toast = useToast();
  const especialidades = especialidadesDasAgendas(agendas);
  const [pessoa, setPessoa] = useState<PatientSummary | null>(null);
  const [f, setF] = useState<EsperaForm>({ pacienteId: '', cbo: especialidades.length === 1 ? especialidades[0]!.cbo : '', prioridade: '0', motivo: '' });
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  const local = validarEspera(f);
  if (pessoa?.deceasedAt) local.pacienteId = 'Pessoa com óbito registrado: não entra na lista';
  const erros = { ...Object.fromEntries(Object.entries(local).filter(([c]) => enviado || tocados.has(c))), ...servidor.campos };
  const mudar = (patch: Partial<EsperaForm>, ...campos: string[]) => {
    setF((s) => ({ ...s, ...patch }));
    if (campos.length) setTocados((s) => new Set([...s, ...campos]));
    setServidor({ campos: {}, geral: null });
  };
  async function salvar() {
    setEnviado(true);
    const primeiro = ORDEM.find(([c]) => local[c]);
    if (primeiro) {
      const el = document.getElementById(primeiro[1]);
      (el?.tagName === 'DIV' ? el.querySelector<HTMLElement>('input, select, textarea, button') : el)?.focus();
      return;
    }
    setSalvando(true);
    try {
      const r = await api.post<ItemListaEspera>('/agenda/lista-espera', corpoDaEspera(f) as unknown as Record<string, unknown>);
      toast.success(`${r.paciente.nome} incluída na lista de espera.`);
      onFeito();
    } catch (err) {
      setServidor(errosDoPedido(err, { PACIENTE_FALECIDO: 'pacienteId', PACIENTE_UNIFICADO: 'pacienteId' }));
    } finally {
      setSalvando(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title="Incluir na lista de espera"
      fullScreenOnMobile
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Cancelar
          </Button>
          <Button onClick={salvar} loading={salvando} title={`Incluir (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Incluir na lista
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        {servidor.geral && <Alert tone="error">{servidor.geral}</Alert>}
        <Field label="Pessoa" htmlFor="esp-paciente" required error={erros.pacienteId}>
          <div id="esp-paciente">
            {pessoa ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                  {pessoa.name} <PersonStatusBadges person={pessoa} />
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setPessoa(null);
                    mudar({ pacienteId: '' }, 'pacienteId');
                  }}
                >
                  Trocar a pessoa
                </Button>
              </div>
            ) : (
              <PatientSearch
                label="Pessoa da lista de espera"
                autoFocus
                onSelect={(p) => {
                  setPessoa(p);
                  mudar({ pacienteId: p.id }, 'pacienteId');
                }}
              />
            )}
          </div>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Especialidade" htmlFor="esp-cbo" required error={erros.cbo}>
            <Select id="esp-cbo" value={f.cbo} onChange={(e) => mudar({ cbo: e.target.value }, 'cbo')}>
              <option value="">Escolha a especialidade</option>
              {especialidades.map((e) => (
                <option key={e.cbo} value={e.cbo}>
                  {e.nome}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Prioridade" htmlFor="esp-prioridade" error={erros.prioridade} hint="De 0 a 10: a maior é chamada primeiro.">
            <Input id="esp-prioridade" type="number" inputMode="numeric" min={0} max={10} value={f.prioridade} onChange={(e) => mudar({ prioridade: e.target.value }, 'prioridade')} />
          </Field>
        </div>
        <Field label="Motivo" htmlFor="esp-motivo" error={erros.motivo}>
          <Textarea id="esp-motivo" rows={2} maxLength={500} value={f.motivo} onChange={(e) => mudar({ motivo: e.target.value }, 'motivo')} />
        </Field>
      </div>
    </Dialog>
  );
}
