'use client';

import {
  ESCOPOS_BLOQUEIO,
  localDateString,
  TIPOS_AUSENCIA,
  TIPOS_BLOQUEIO,
  type AgendamentoAfetado,
  type BloqueioDto,
  type EscopoBloqueio,
  type EventoDoBloqueio,
  type ResultadoBloqueio,
  type ResumoAgenda,
  type TipoBloqueio,
} from '@omnisaude/shared';
import { Filter, History, Pencil, Plus, Undo2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, EmptyState } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { fmtDateTimeTz } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import {
  ATALHO_SALVAR,
  ATALHOS,
  OPCOES_ESCOPO,
  acoesDoBloqueio,
  alteracaoDoBloqueio,
  alvoDoBloqueio,
  bloqueioVazio,
  completarHorario,
  consultaDosBloqueios,
  corpoDoBloqueio,
  diferencasDoEvento,
  errosDoPedido,
  estadoDoBloqueio,
  fmtData,
  formularioDoBloqueio,
  mascaraHorario,
  periodoDoBloqueio,
  trocarEscopo,
  validarBloqueio,
  validarMotivo,
  type BloqueioForm,
  type EstadoDoBloqueio,
} from './agenda-regras';
import { useProfissionaisDaUnidade } from './dados';
import { useAtalhos } from './hooks';

const ESTADOS: Record<EstadoDoBloqueio, { rotulo: string; tom: 'blue' | 'amber' | 'slate' | 'red' }> = {
  FUTURO: { rotulo: 'Programado', tom: 'blue' },
  EM_CURSO: { rotulo: 'Em curso', tom: 'amber' },
  PASSADO: { rotulo: 'Encerrado', tom: 'slate' },
  DESFEITO: { rotulo: 'Desfeito', tom: 'red' },
};
/** O filtro com que a aba dos afetados abre, vindo de uma mudança (o período e o alvo dela). */
export interface FiltroDosAfetados {
  agendaId?: string;
  profissionalId?: string;
  de?: string;
  ate?: string;
}

const TOM_ESCOPO: Record<EscopoBloqueio, 'violet' | 'blue' | 'amber'> = { AGENDA: 'blue', PROFISSIONAL: 'violet', UNIDADE: 'amber' };

/** O resultado de uma mudança (bloqueio, ausência ou feriado): os dias recalculados e os agendados que ficaram fora. */
export function ResultadoDaMudanca({ titulo, afetados, diasRecalculados, onVerAfetados }: { titulo: string; afetados: AgendamentoAfetado[]; diasRecalculados: number; onVerAfetados: () => void }) {
  return (
    <div className="flex flex-col gap-3 text-sm" role="status">
      <p className="font-medium text-slate-900">{titulo}</p>
      <p className="text-slate-700">
        {diasRecalculados} {diasRecalculados === 1 ? 'dia de agenda recalculado' : 'dias de agenda recalculados'} (de hoje em diante).
      </p>
      {afetados.length > 0 ? (
        <Alert tone="warn" title={`${afetados.length} ${afetados.length === 1 ? 'agendado ficou' : 'agendados ficaram'} fora`}>
          <ul className="mb-2 list-disc pl-5">
            {afetados.slice(0, 8).map((a) => (
              <li key={a.agendamento.id}>
                {fmtData(a.agendamento.data)}, {a.agendamento.rotulo} · {a.agendamento.paciente.nome} ({a.agendamento.agenda.nome}): {a.descricao}
              </li>
            ))}
            {afetados.length > 8 && <li>E mais {afetados.length - 8}.</li>}
          </ul>
          <Button variant="secondary" size="sm" onClick={onVerAfetados}>
            Remanejar ou cancelar e avisar
          </Button>
        </Alert>
      ) : (
        <Alert tone="success">Nenhum agendado ficou fora.</Alert>
      )}
    </div>
  );
}

function BloqueioDialog({
  original,
  agendas,
  open,
  onOpenChange,
  onFeito,
  onVerAfetados,
  focoDeVolta,
}: {
  original: BloqueioDto | null;
  agendas: ResumoAgenda[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onFeito: () => void;
  onVerAfetados: (filtro: FiltroDosAfetados) => void;
  /** O título da lista: o foco vai para ele ao fechar quando o botão que abriu saiu da tela. */
  focoDeVolta?: () => HTMLElement | null;
}) {
  const session = useSession();
  const toast = useToast();
  const fuso = useFuso();
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  const profissionais = useProfissionaisDaUnidade(open ? session.me?.context.unitId : null);
  const [f, setF] = useState<BloqueioForm>(() => (original ? formularioDoBloqueio(original) : bloqueioVazio(hoje)));
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoBloqueio | null>(null);
  const soFimEMotivo = !!original && acoesDoBloqueio(original, new Date(), true).soFimEMotivo;
  const local = validarBloqueio(f, { hoje, soFimEMotivo });
  const erros = { ...Object.fromEntries(Object.entries(local).filter(([c]) => enviado || tocados.has(c))), ...servidor.campos };
  const mudar = (patch: Partial<BloqueioForm>, ...campos: string[]) => {
    setF((s) => ({ ...s, ...patch }));
    setTocados((s) => new Set([...s, ...campos]));
    setServidor({ campos: {}, geral: null });
  };
  const ordem: [string, string][] = [
    ['agendaId', 'bl-agenda'],
    ['profissionalId', 'bl-prof'],
    ['tipo', 'bl-tipo'],
    ['de', 'bl-de'],
    ['ate', 'bl-ate'],
    ['horaInicio', 'bl-hini'],
    ['horaFim', 'bl-hfim'],
    ['motivo', 'bl-motivo'],
  ];
  const focar = (e: Record<string, string>) => setTimeout(() => document.getElementById(ordem.find(([c]) => e[c])?.[1] ?? '')?.focus(), 0);

  async function salvar() {
    setEnviado(true);
    if (Object.keys(local).length) return focar(local);
    const mudancas = original ? alteracaoDoBloqueio(f, original, soFimEMotivo) : null;
    if (mudancas && !Object.keys(mudancas).length) {
      toast.info('Nada mudou.');
      return onOpenChange(false);
    }
    setSalvando(true);
    setServidor({ campos: {}, geral: null });
    try {
      const r = original
        ? await api.patch<ResultadoBloqueio>(`/agenda/bloqueios/${encodeURIComponent(original.id)}`, mudancas as Record<string, unknown>)
        : await api.post<ResultadoBloqueio>('/agenda/bloqueios', corpoDoBloqueio(f) as unknown as Record<string, unknown>);
      const ausencia = (original?.escopo ?? f.escopo) === 'PROFISSIONAL';
      toast.success(original ? (ausencia ? 'Ausência alterada.' : 'Bloqueio alterado.') : ausencia ? 'Ausência registrada.' : 'Bloqueio registrado.');
      setResultado(r);
      onFeito();
    } catch (err) {
      const e = errosDoPedido(err, { DIA_PASSADO: 'de', BLOQUEIO_PASSADO: soFimEMotivo ? 'ate' : 'de', AGENDA_ENCERRADA: 'agendaId', PROFISSIONAL_INVALIDO: 'profissionalId' });
      setServidor(e);
      focar(e.campos);
    } finally {
      setSalvando(false);
    }
  }

  const titulo = original ? `Alterar ${original.escopo === 'PROFISSIONAL' ? 'ausência' : 'bloqueio'}` : 'Novo bloqueio ou ausência';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={titulo}
      description={original ? alvoDoBloqueio(original) : 'Fecha as vagas do período: os agendados que caírem nele aparecem nos afetados.'}
      size="lg"
      fullScreenOnMobile
      onSubmitShortcut={resultado ? undefined : salvar}
      returnFocusFallback={focoDeVolta}
      footer={
        resultado ? (
          <Button onClick={() => onOpenChange(false)}>Fechar</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button onClick={salvar} loading={salvando} title={`Salvar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              Salvar
            </Button>
          </>
        )
      }
    >
      {resultado ? (
        <ResultadoDaMudanca
          titulo={`${resultado.bloqueio.escopo === 'PROFISSIONAL' ? 'Ausência salva' : 'Bloqueio salvo'}: ${periodoDoBloqueio(resultado.bloqueio)}.`}
          afetados={resultado.afetados}
          diasRecalculados={resultado.diasRecalculados}
          onVerAfetados={() => {
            onOpenChange(false);
            onVerAfetados({
              agendaId: resultado.bloqueio.agenda?.id,
              profissionalId: resultado.bloqueio.profissional?.id,
              de: resultado.bloqueio.de < hoje ? hoje : resultado.bloqueio.de,
              ate: resultado.bloqueio.ate,
            });
          }}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <RequiredLegend />
          {servidor.geral && <Alert tone="error">{servidor.geral}</Alert>}
          {soFimEMotivo && <Alert tone="info">Este bloqueio já começou: o que passou não muda. Só o fim (não antes de hoje) e o motivo mudam.</Alert>}
          <fieldset disabled={!!original} className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-slate-700">O que fecha</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {OPCOES_ESCOPO.map(([e, rotulo]) => (
                <label key={e} className="flex items-center gap-2 text-sm text-slate-800">
                  <input type="radio" name="bl-escopo" className="h-4 w-4" checked={f.escopo === e} onChange={() => mudar(trocarEscopo(f, e))} />
                  {rotulo}
                </label>
              ))}
            </div>
            <p className="text-xs text-slate-600">
              {f.escopo === 'AGENDA'
                ? 'Só a agenda escolhida.'
                : f.escopo === 'PROFISSIONAL'
                  ? 'Todas as agendas do profissional nesta unidade (férias, licença, folga).'
                  : `Todas as agendas de ${session.me?.context.unitName ?? 'unidade'} (reforma, falta de energia).`}
            </p>
          </fieldset>
          {f.escopo === 'AGENDA' && (
            <Field label="Agenda" htmlFor="bl-agenda" required error={erros.agendaId}>
              <Select id="bl-agenda" disabled={!!original} value={f.agendaId} onChange={(e) => mudar({ agendaId: e.target.value }, 'agendaId')}>
                <option value="">Escolha a agenda</option>
                {original?.agenda && !agendas.some((a) => a.id === original.agenda!.id) && (
                  <option value={original.agenda.id}>
                    {original.agenda.codigo} · {original.agenda.nome}
                  </option>
                )}
                {agendas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.codigo} · {a.nome}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {f.escopo === 'PROFISSIONAL' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Profissional" htmlFor="bl-prof" required error={erros.profissionalId}>
                <Select id="bl-prof" disabled={!!original} value={f.profissionalId} onChange={(e) => mudar({ profissionalId: e.target.value }, 'profissionalId')}>
                  <option value="">{profissionais.carregando ? 'Carregando…' : 'Escolha o profissional'}</option>
                  {original?.profissional && !profissionais.lista.some((p) => p.id === original.profissional!.id) && <option value={original.profissional.id}>{original.profissional.nome}</option>}
                  {profissionais.lista.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Tipo da ausência" htmlFor="bl-tipo" required error={erros.tipo}>
                <Select id="bl-tipo" disabled={soFimEMotivo} value={f.tipo} onChange={(e) => mudar({ tipo: e.target.value as TipoBloqueio }, 'tipo')}>
                  {TIPOS_AUSENCIA.map((t) => (
                    <option key={t} value={t}>
                      {TIPOS_BLOQUEIO[t]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
          <label className="flex items-center gap-2 text-sm text-slate-800">
            <input type="checkbox" className="h-4 w-4" disabled={soFimEMotivo} checked={f.diaInteiro} onChange={(e) => mudar({ diaInteiro: e.target.checked }, 'horaInicio', 'horaFim')} />
            Dias inteiros
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Primeiro dia" htmlFor="bl-de" required error={erros.de}>
              <Input
                id="bl-de"
                type="date"
                min={original ? undefined : hoje}
                disabled={soFimEMotivo}
                value={f.de}
                onChange={(e) => mudar({ de: e.target.value, ...(f.ate < e.target.value ? { ate: e.target.value } : {}) }, 'de')}
              />
            </Field>
            <Field label="Último dia" htmlFor="bl-ate" required error={erros.ate}>
              <Input id="bl-ate" type="date" min={f.de || hoje} value={f.ate} onChange={(e) => mudar({ ate: e.target.value }, 'ate')} />
            </Field>
          </div>
          {!f.diaInteiro && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Hora do começo (no primeiro dia)" htmlFor="bl-hini" required error={erros.horaInicio}>
                <Input
                  id="bl-hini"
                  inputMode="numeric"
                  placeholder="HH:MM"
                  maxLength={5}
                  autoComplete="off"
                  disabled={soFimEMotivo}
                  value={f.horaInicio}
                  onChange={(e) => mudar({ horaInicio: mascaraHorario(e.target.value) })}
                  onBlur={(e) => mudar({ horaInicio: completarHorario(e.target.value) }, 'horaInicio')}
                />
              </Field>
              <Field label="Hora do fim (no último dia)" htmlFor="bl-hfim" required error={erros.horaFim} hint="Até 24:00.">
                <Input
                  id="bl-hfim"
                  inputMode="numeric"
                  placeholder="HH:MM"
                  maxLength={5}
                  autoComplete="off"
                  value={f.horaFim}
                  onChange={(e) => mudar({ horaFim: mascaraHorario(e.target.value) })}
                  onBlur={(e) => mudar({ horaFim: completarHorario(e.target.value) }, 'horaFim')}
                />
              </Field>
            </div>
          )}
          <Field label="Motivo" htmlFor="bl-motivo" required error={erros.motivo} hint="Aparece no dia fechado e no aviso às pessoas.">
            <Textarea id="bl-motivo" value={f.motivo} maxLength={500} onChange={(e) => mudar({ motivo: e.target.value })} onBlur={() => setTocados((s) => new Set(s).add('motivo'))} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}

function DesfazerDialog({
  bloqueio,
  open,
  onOpenChange,
  onFeito,
  onVerAfetados,
  focoDeVolta,
}: {
  bloqueio: BloqueioDto | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onFeito: () => void;
  onVerAfetados: () => void;
  focoDeVolta?: () => HTMLElement | null;
}) {
  const toast = useToast();
  const [motivo, setMotivo] = useState('');
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoBloqueio | null>(null);
  const local = validarMotivo(motivo);
  const erro = servidor.campos.motivo ?? (enviado ? local : null);

  async function desfazer() {
    if (!bloqueio) return;
    setEnviado(true);
    if (local) return document.getElementById('bd-motivo')?.focus();
    setSalvando(true);
    try {
      const r = await api.post<ResultadoBloqueio>(`/agenda/bloqueios/${encodeURIComponent(bloqueio.id)}/desfazer`, { motivo: motivo.trim() });
      toast.success(`${bloqueio.escopo === 'PROFISSIONAL' ? 'Ausência desfeita' : 'Bloqueio desfeito'}: as vagas voltam de hoje em diante.`);
      setResultado(r);
      onFeito();
    } catch (err) {
      setServidor(errosDoPedido(err));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={bloqueio ? `Desfazer ${bloqueio.escopo === 'PROFISSIONAL' ? 'a ausência' : 'o bloqueio'}` : 'Desfazer'}
      description={bloqueio ? `${alvoDoBloqueio(bloqueio)} · ${periodoDoBloqueio(bloqueio)}` : undefined}
      onSubmitShortcut={resultado ? undefined : desfazer}
      returnFocusFallback={focoDeVolta}
      footer={
        resultado ? (
          <Button onClick={() => onOpenChange(false)}>Fechar</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={desfazer} loading={salvando} title={`Desfazer (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              Desfazer
            </Button>
          </>
        )
      }
    >
      {resultado ? (
        <ResultadoDaMudanca titulo="As vagas do período voltaram (de hoje em diante)." afetados={resultado.afetados} diasRecalculados={resultado.diasRecalculados} onVerAfetados={onVerAfetados} />
      ) : (
        <div className="flex flex-col gap-4">
          {servidor.geral && <Alert tone="error">{servidor.geral}</Alert>}
          <p className="text-sm text-slate-700">As vagas voltam a ser oferecidas de hoje em diante; os dias que já passaram ficam como estavam. Fica no histórico.</p>
          <Field label="Motivo" htmlFor="bd-motivo" required error={erro}>
            <Textarea id="bd-motivo" value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}

function HistoricoDialog({ bloqueio, open, onOpenChange, focoDeVolta }: { bloqueio: BloqueioDto | null; open: boolean; onOpenChange: (o: boolean) => void; focoDeVolta?: () => HTMLElement | null }) {
  const fuso = useFuso();
  const eventos = useApi<EventoDoBloqueio[]>(open && bloqueio ? `/agenda/bloqueios/${encodeURIComponent(bloqueio.id)}/historico` : null);
  const rotulo = { CRIADO: 'Criado', ALTERADO: 'Alterado', DESFEITO: 'Desfeito' } as const;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Histórico" description={bloqueio ? `${alvoDoBloqueio(bloqueio)} · ${periodoDoBloqueio(bloqueio)}` : undefined} returnFocusFallback={focoDeVolta}>
      {eventos.error ? (
        <Alert tone="error">
          {eventos.error}{' '}
          <Button variant="link" size="sm" onClick={() => void eventos.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !eventos.data ? (
        <Spinner />
      ) : !eventos.data.length ? (
        <EmptyState title="Sem histórico" />
      ) : (
        <ol className="flex flex-col gap-3 text-sm">
          {eventos.data.map((ev, i) => (
            <li key={i} className="rounded-lg border border-slate-200 px-3 py-2">
              <p className="font-medium text-slate-900">
                {rotulo[ev.tipo]} em {fmtDateTimeTz(ev.em, fuso)}
                {ev.usuario ? ` por ${ev.usuario.nome}` : ''}
              </p>
              {ev.tipo === 'ALTERADO' && (
                <ul className="mt-1 list-disc pl-5 text-slate-700">
                  {diferencasDoEvento(ev.dados).map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              )}
              {ev.tipo === 'DESFEITO' && typeof ev.dados.motivo === 'string' && <p className="mt-1 text-slate-700">Motivo: {ev.dados.motivo}</p>}
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}

/**
 * Bloqueios e ausências (Manutenção da agenda): os filtros, a lista (no celular, cartões), novo (escopo, alvo, tipo da
 * ausência, dias inteiros ou horas, motivo), alterar, desfazer com motivo e o histórico; depois de gravar, os
 * agendados afetados. Leitura com agenda.ler; mudanças com agenda.gerir.
 */
export function Bloqueios({ onVerAfetados, agendaInicial }: { onVerAfetados: (filtro: FiltroDosAfetados) => void; agendaInicial?: string | null }) {
  const session = useSession();
  const fuso = useFuso();
  const gerir = session.can('agenda.gerir');
  const [filtro, setFiltro] = useState({ de: '', ate: '', agendaId: agendaInicial ?? '', profissionalId: '', escopo: '' as EscopoBloqueio | '', incluirDesfeitos: false });
  const [versao, setVersao] = useState(0);
  const lista = useApi<BloqueioDto[]>(consultaDosBloqueios(filtro), [versao]);
  // No celular os filtros ficam num painel que abre pelo botão (o botão conta os ligados).
  const [painel, setPainel] = useState(false);
  const ligados = [filtro.de, filtro.ate, filtro.agendaId, filtro.profissionalId, filtro.escopo].filter(Boolean).length + (filtro.incluirDesfeitos ? 1 : 0);
  // Todas as agendas no filtro (o bloqueio de uma encerrada continua na lista); só as ativas no diálogo.
  const agendas = useApi<ResumoAgenda[]>('/agenda/agendas?situacao=TODAS');
  const [editando, setEditando] = useState<BloqueioDto | 'novo' | null>(null);
  // O diálogo começa do zero a cada vez que abre (e não quando a lista recarrega com ele aberto, no resultado).
  const [chave, setChave] = useState(0);
  const editar = (b: BloqueioDto | 'novo') => {
    setChave((c) => c + 1);
    setEditando(b);
  };
  const [desfazendo, setDesfazendo] = useState<BloqueioDto | null>(null);
  const [historico, setHistorico] = useState<BloqueioDto | null>(null);
  // O título recebe o foco quando o diálogo fecha e o botão que o abriu saiu da tela (a linha desfeita).
  const titulo = useRef<HTMLSpanElement>(null);
  const focoDeVolta = () => titulo.current;
  useRealtime('agenda.alterada', () => setVersao((v) => v + 1));
  useAtalhos(gerir ? { NOVO: () => editar('novo') } : {});
  const agora = new Date();
  const profissionais = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of agendas.data ?? []) m.set(a.profissional.id, a.profissional.nome);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [agendas.data]);

  const acoes = (b: BloqueioDto) => {
    const a = acoesDoBloqueio(b, agora, gerir);
    return (
      <div className="flex flex-wrap gap-1">
        {a.alterar && (
          <Button variant="ghost" size="sm" onClick={() => editar(b)}>
            <Pencil className="h-4 w-4" aria-hidden /> Alterar
            <span className="sr-only">
              {' '}
              {alvoDoBloqueio(b)}, {periodoDoBloqueio(b)}
            </span>
          </Button>
        )}
        {a.desfazer && (
          <Button variant="ghost" size="sm" onClick={() => setDesfazendo(b)}>
            <Undo2 className="h-4 w-4" aria-hidden /> Desfazer
            <span className="sr-only">
              {' '}
              {alvoDoBloqueio(b)}, {periodoDoBloqueio(b)}
            </span>
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => setHistorico(b)}>
          <History className="h-4 w-4" aria-hidden /> Histórico
          <span className="sr-only">
            {' '}
            de {alvoDoBloqueio(b)}, {periodoDoBloqueio(b)}
          </span>
        </Button>
      </div>
    );
  };
  const situacao = (b: BloqueioDto) => {
    const e = ESTADOS[estadoDoBloqueio(b, agora)];
    return <Badge tone={e.tom}>{e.rotulo}</Badge>;
  };
  const quem = (b: BloqueioDto) => (
    <span className="text-xs text-slate-600">
      {b.criadoPor?.nome ?? 'Sistema'}, {fmtDateTimeTz(b.criadoEm, fuso)}
      {b.desfeitoEm ? ` · desfeito por ${b.desfeitoPor?.nome ?? '—'}: ${b.motivoDesfazer ?? ''}` : ''}
    </span>
  );
  const ativas = (agendas.data ?? []).filter((a) => a.situacao === 'ATIVA');

  return (
    <Card>
      <CardHeader
        title={
          <span ref={titulo} tabIndex={-1} className="rounded-sm">
            Bloqueios e ausências
          </span>
        }
        description="Fecham as vagas do período: a ausência do profissional vale em todas as agendas dele na unidade; o bloqueio da unidade, em todas."
        actions={
          gerir && (
            <Button onClick={() => editar('novo')} title={`Novo bloqueio ou ausência (${ATALHOS.NOVO.texto})`} aria-keyshortcuts={ATALHOS.NOVO.aria}>
              <Plus className="h-4 w-4" aria-hidden /> Novo
            </Button>
          )
        }
      />
      <CardBody className="flex flex-col gap-4">
        <Button variant="secondary" className="self-start sm:hidden" aria-expanded={painel} aria-controls="bf-filtros" onClick={() => setPainel((p) => !p)}>
          <Filter className="h-4 w-4" aria-hidden /> Filtros{ligados ? ` (${ligados})` : ''}
        </Button>
        <div id="bf-filtros" className={`${painel ? 'flex' : 'hidden'} flex-wrap items-end gap-3 sm:flex`}>
          <Field label="De" htmlFor="bf-de" className="w-full sm:w-40">
            <Input id="bf-de" type="date" value={filtro.de} onChange={(e) => setFiltro((f) => ({ ...f, de: e.target.value }))} />
          </Field>
          <Field label="Até" htmlFor="bf-ate" className="w-full sm:w-40">
            <Input id="bf-ate" type="date" value={filtro.ate} onChange={(e) => setFiltro((f) => ({ ...f, ate: e.target.value }))} />
          </Field>
          <Field label="Escopo" htmlFor="bf-escopo" className="w-full sm:w-48">
            <Select id="bf-escopo" value={filtro.escopo} onChange={(e) => setFiltro((f) => ({ ...f, escopo: e.target.value as EscopoBloqueio | '' }))}>
              <option value="">Todos</option>
              {OPCOES_ESCOPO.map(([e, r]) => (
                <option key={e} value={e}>
                  {r}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Agenda" htmlFor="bf-agenda" className="w-full sm:w-64">
            <Select id="bf-agenda" value={filtro.agendaId} onChange={(e) => setFiltro((f) => ({ ...f, agendaId: e.target.value }))}>
              <option value="">Todas</option>
              {(agendas.data ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.codigo} · {a.nome}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Profissional" htmlFor="bf-prof" className="w-full sm:w-56">
            <Select id="bf-prof" value={filtro.profissionalId} onChange={(e) => setFiltro((f) => ({ ...f, profissionalId: e.target.value }))}>
              <option value="">Todos</option>
              {profissionais.map(([id, nome]) => (
                <option key={id} value={id}>
                  {nome}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex h-10 items-center gap-2 text-sm text-slate-800">
            <input type="checkbox" className="h-4 w-4" checked={filtro.incluirDesfeitos} onChange={(e) => setFiltro((f) => ({ ...f, incluirDesfeitos: e.target.checked }))} />
            Incluir os desfeitos
          </label>
        </div>
        <p className="text-xs text-slate-600">Sem período: os que terminam de hoje em diante.</p>
        <p className="sr-only" aria-live="polite">
          {lista.data ? `${lista.data.length} ${lista.data.length === 1 ? 'bloqueio ou ausência' : 'bloqueios e ausências'}.` : ''}
        </p>
        {lista.error && (
          <Alert tone="error">
            {lista.error}{' '}
            <Button variant="link" size="sm" onClick={() => void lista.reload()}>
              Tentar de novo
            </Button>
          </Alert>
        )}
        {lista.loading && !lista.data ? (
          <Spinner />
        ) : !lista.data?.length ? (
          <EmptyState title="Nenhum bloqueio ou ausência" description={gerir ? 'Registre férias, licença, folga ou um bloqueio em “Novo”.' : undefined} />
        ) : (
          <>
            <table className="hidden w-full border-collapse text-sm lg:table">
              <caption className="sr-only">Bloqueios e ausências</caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-600">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Escopo e alvo
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Tipo
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Período
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Motivo
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Situação
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lista.data.map((b) => (
                  <tr key={b.id} className="align-top">
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <Badge tone={TOM_ESCOPO[b.escopo]}>{ESCOPOS_BLOQUEIO[b.escopo]}</Badge>
                      <span className="mt-1 block text-slate-900">{alvoDoBloqueio(b)}</span>
                    </th>
                    <td className="px-3 py-2 text-slate-800">{TIPOS_BLOQUEIO[b.tipo]}</td>
                    <td className="px-3 py-2 text-slate-800">{periodoDoBloqueio(b)}</td>
                    <td className="max-w-64 px-3 py-2 text-slate-800">
                      {b.motivo}
                      <span className="block">{quem(b)}</span>
                    </td>
                    <td className="px-3 py-2">{situacao(b)}</td>
                    <td className="px-3 py-2">{acoes(b)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="flex flex-col gap-3 lg:hidden" aria-label="Bloqueios e ausências">
              {lista.data.map((b) => (
                <li key={b.id} className="flex flex-col gap-1 rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge tone={TOM_ESCOPO[b.escopo]}>{ESCOPOS_BLOQUEIO[b.escopo]}</Badge>
                    {situacao(b)}
                  </div>
                  <p className="font-medium text-slate-900">
                    {alvoDoBloqueio(b)} · {TIPOS_BLOQUEIO[b.tipo]}
                  </p>
                  <p className="text-slate-800">{periodoDoBloqueio(b)}</p>
                  <p className="text-slate-700">{b.motivo}</p>
                  {quem(b)}
                  {acoes(b)}
                </li>
              ))}
            </ul>
          </>
        )}
      </CardBody>
      <BloqueioDialog
        key={chave}
        original={editando && editando !== 'novo' ? editando : null}
        agendas={ativas}
        open={!!editando}
        onOpenChange={(o) => !o && setEditando(null)}
        onFeito={() => setVersao((v) => v + 1)}
        onVerAfetados={onVerAfetados}
        focoDeVolta={focoDeVolta}
      />
      <DesfazerDialog
        key={desfazendo?.id ?? 'nenhum'}
        bloqueio={desfazendo}
        open={!!desfazendo}
        onOpenChange={(o) => !o && setDesfazendo(null)}
        onFeito={() => setVersao((v) => v + 1)}
        onVerAfetados={() => {
          // Os afetados do alvo e do período do que foi desfeito (os que outro fechamento ainda deixa fora).
          const b = desfazendo;
          setDesfazendo(null);
          const hoje = localDateString(new Date(), fuso);
          onVerAfetados(b ? { agendaId: b.agenda?.id, profissionalId: b.profissional?.id, de: b.de < hoje ? hoje : b.de, ate: b.ate } : {});
        }}
        focoDeVolta={focoDeVolta}
      />
      <HistoricoDialog bloqueio={historico} open={!!historico} onOpenChange={(o) => !o && setHistorico(null)} focoDeVolta={focoDeVolta} />
    </Card>
  );
}
