'use client';

import { cboLabel, dataValida, localDateString, SITUACOES_AGENDA, type AlterarAgenda, type CopiarAgenda, type DetalheAgenda, type EncerrarAgenda, type ResultadoEncerramento, type ResumoAgenda } from '@omnisaude/shared';
import { CalendarPlus, Copy, Filter, History, Search } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { Card, CardBody, EmptyState } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import {
  ATALHO_SALVAR,
  ATALHOS,
  FILTRO_INICIAL,
  anuncioDaLista,
  errosDoPedido,
  filtrarAgendas,
  filtrosLigados,
  fmtData,
  inteiro,
  nomePadraoDaAgenda,
  opcoesDeFiltro,
  rotuloDosModos,
  rotuloVigencia,
  soDigitos,
  validarMotivo,
  validarParametros,
  type FiltroDaLista,
} from './agenda-regras';
import { useProfissionaisDaUnidade, useTiposVaga } from './dados';
import { VersoesDialog } from './versoes';

type Acao = { tipo: 'copiar' | 'parametros' | 'encerrar' | 'reabrir'; agenda: Pick<ResumoAgenda, 'id' | 'codigo' | 'nome'> & Partial<DetalheAgenda> };

/** Erros que a tela mostra: os do formulário depois da primeira tentativa (ou do campo tocado) e os da API. */
function useFormulario() {
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  return { enviado, setEnviado, servidor, setServidor, salvando, setSalvando, limpar: () => setServidor({ campos: {}, geral: null }) };
}

/** Leva o foco ao primeiro campo com erro (os ids dos campos do diálogo, na ordem). */
function focarErro(erros: Record<string, string>, ids: Record<string, string>) {
  const primeiro = Object.keys(ids).find((c) => erros[c]);
  if (primeiro) setTimeout(() => document.getElementById(ids[primeiro]!)?.focus(), 0);
}

/** Copiar: agenda nova (outro profissional ou ocupação) com a grade da versão em vigor (ou da próxima) da origem. */
function CopiarDialog({
  agenda,
  open,
  onOpenChange,
  onFeito,
  onAbrirNoEditor,
}: {
  agenda: Acao['agenda'] | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onFeito: () => void;
  onAbrirNoEditor: (id: string) => void;
}) {
  const session = useSession();
  const toast = useToast();
  const fuso = useFuso();
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  const profissionais = useProfissionaisDaUnidade(open ? session.me?.context.unitId : null);
  const [f, setF] = useState({ profissionalId: '', cbo: '', nome: '', vigenciaDe: hoje, vigenciaAte: '' });
  const form = useFormulario();
  const prof = profissionais.lista.find((p) => p.id === f.profissionalId);
  const local: Record<string, string> = {};
  if (!f.profissionalId) local.profissionalId = 'Escolha o profissional';
  if (!f.cbo) local.cbo = 'Escolha a ocupação (CBO)';
  if (f.nome.trim() && f.nome.trim().length < 3) local.nome = 'Nome com pelo menos 3 letras';
  if (!dataValida(f.vigenciaDe)) local.vigenciaDe = 'Informe a data';
  else if (f.vigenciaDe < hoje) local.vigenciaDe = 'A grade começa hoje ou depois';
  if (f.vigenciaAte && (!dataValida(f.vigenciaAte) || f.vigenciaAte < f.vigenciaDe)) local.vigenciaAte = 'O fim é antes do início';
  const erros = { ...(form.enviado ? local : {}), ...form.servidor.campos };
  const ids = { profissionalId: 'cp-prof', cbo: 'cp-cbo', nome: 'cp-nome', vigenciaDe: 'cp-de', vigenciaAte: 'cp-ate' };

  async function copiar() {
    if (!agenda) return;
    form.setEnviado(true);
    if (Object.keys(local).length) return focarErro(local, ids);
    form.setSalvando(true);
    form.limpar();
    try {
      const corpo: CopiarAgenda = { profissionalId: f.profissionalId, cbo: f.cbo, nome: f.nome.trim() || null, vigenciaDe: f.vigenciaDe, vigenciaAte: f.vigenciaAte || null };
      const r = await api.post<DetalheAgenda>(`/agenda/agendas/${encodeURIComponent(agenda.id)}/copiar`, corpo as unknown as Record<string, unknown>);
      toast.success(`Agenda ${r.codigo} criada com a grade da agenda ${agenda.codigo}.`);
      onOpenChange(false);
      onFeito();
    } catch (err) {
      const e = errosDoPedido(err, { PROFISSIONAL_INVALIDO: 'profissionalId', UNIDADE_EXTERNA: 'profissionalId', DIA_PASSADO: 'vigenciaDe' });
      form.setServidor(e);
      focarErro(e.campos, ids);
    } finally {
      form.setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={agenda ? `Copiar a agenda ${agenda.codigo}` : 'Copiar agenda'}
      description="A agenda nova leva a grade em vigor (ou a próxima) desta agenda, para outro profissional ou outra ocupação."
      fullScreenOnMobile
      onSubmitShortcut={copiar}
      footer={
        <>
          {agenda && (
            <Button variant="link" className="mr-auto" onClick={() => onAbrirNoEditor(agenda.id)}>
              Ajustar a grade antes de criar
            </Button>
          )}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={copiar} loading={form.salvando} title={`Copiar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Criar a cópia
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <Field label="Profissional" htmlFor="cp-prof" required error={erros.profissionalId}>
          <Select
            id="cp-prof"
            value={f.profissionalId}
            onChange={(e) => {
              const p = profissionais.lista.find((x) => x.id === e.target.value);
              setF((s) => ({ ...s, profissionalId: e.target.value, cbo: p?.cbos.length === 1 ? p.cbos[0]!.cbo : '' }));
              form.limpar();
            }}
          >
            <option value="">{profissionais.carregando ? 'Carregando…' : 'Escolha o profissional'}</option>
            {profissionais.lista.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome} ({p.papeis.join(', ')})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Ocupação (CBO)" htmlFor="cp-cbo" required error={erros.cbo}>
          <Select id="cp-cbo" value={f.cbo} disabled={!prof} onChange={(e) => setF((s) => ({ ...s, cbo: e.target.value }))}>
            <option value="">{prof ? 'Escolha a ocupação' : 'Escolha antes o profissional'}</option>
            {prof?.cbos.map((c) => (
              <option key={c.cbo} value={c.cbo}>
                {c.rotulo}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Nome da agenda" htmlFor="cp-nome" error={erros.nome} hint="Em branco: a ocupação e o nome do profissional.">
          <Input id="cp-nome" value={f.nome} maxLength={120} placeholder={nomePadraoDaAgenda(f.cbo ? cboLabel(f.cbo) : null, prof?.nome) || undefined} onChange={(e) => setF((s) => ({ ...s, nome: e.target.value }))} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Grade a partir de" htmlFor="cp-de" required error={erros.vigenciaDe}>
            <Input id="cp-de" type="date" min={hoje} value={f.vigenciaDe} onChange={(e) => setF((s) => ({ ...s, vigenciaDe: e.target.value }))} />
          </Field>
          <Field label="Até" htmlFor="cp-ate" error={erros.vigenciaAte} hint="Vazio: sem fim.">
            <Input id="cp-ate" type="date" min={f.vigenciaDe || hoje} value={f.vigenciaAte} onChange={(e) => setF((s) => ({ ...s, vigenciaAte: e.target.value }))} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

/** Parâmetros que mudam sem versão nova: nome, horizonte, encaixes por dia e orientações. */
function ParametrosDialog({ agenda, open, onOpenChange, onFeito }: { agenda: DetalheAgenda | null; open: boolean; onOpenChange: (o: boolean) => void; onFeito: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    nome: agenda?.nome ?? '',
    horizonteDias: String(agenda?.horizonteDias ?? 90),
    encaixesPorDia: agenda?.encaixesPorDia == null ? '' : String(agenda.encaixesPorDia),
    orientacoes: agenda?.orientacoes ?? '',
  });
  const form = useFormulario();
  const local = validarParametros({ profissionalId: '', cbo: '', ...f }, { agendaNova: false });
  if (!f.nome.trim()) local.nome = 'Informe o nome da agenda';
  const erros = { ...local, ...form.servidor.campos };
  const ids = { nome: 'pa-nome', horizonteDias: 'pa-horizonte', encaixesPorDia: 'pa-encaixes', orientacoes: 'pa-orientacoes' };

  async function salvar() {
    if (!agenda) return;
    form.setEnviado(true);
    if (Object.keys(local).length) return focarErro(local, ids);
    const corpo: AlterarAgenda = {};
    if (f.nome.trim() !== agenda.nome) corpo.nome = f.nome.trim();
    if (inteiro(f.horizonteDias) !== agenda.horizonteDias) corpo.horizonteDias = inteiro(f.horizonteDias)!;
    const encaixes = f.encaixesPorDia.trim() === '' ? null : inteiro(f.encaixesPorDia);
    if (encaixes !== agenda.encaixesPorDia) corpo.encaixesPorDia = encaixes;
    if ((f.orientacoes.trim() || null) !== agenda.orientacoes) corpo.orientacoes = f.orientacoes.trim() || null;
    if (!Object.keys(corpo).length) {
      onOpenChange(false);
      return;
    }
    form.setSalvando(true);
    form.limpar();
    try {
      await api.patch(`/agenda/agendas/${encodeURIComponent(agenda.id)}`, corpo as Record<string, unknown>);
      toast.success('Parâmetros da agenda salvos.');
      onOpenChange(false);
      onFeito();
    } catch (err) {
      const e = errosDoPedido(err);
      form.setServidor(e);
      focarErro(e.campos, ids);
    } finally {
      form.setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={agenda ? `Parâmetros da agenda ${agenda.codigo}` : 'Parâmetros'}
      description="Mudam sem versão nova da grade."
      fullScreenOnMobile
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={salvar} loading={form.salvando} title={`Salvar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Salvar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <Field label="Nome da agenda" htmlFor="pa-nome" required error={erros.nome}>
          <Input id="pa-nome" value={f.nome} maxLength={120} onChange={(e) => setF((s) => ({ ...s, nome: e.target.value }))} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Horizonte (dias)" htmlFor="pa-horizonte" required error={erros.horizonteDias} hint="Até quantos dias à frente se marca.">
            <Input id="pa-horizonte" inputMode="numeric" value={f.horizonteDias} onChange={(e) => setF((s) => ({ ...s, horizonteDias: soDigitos(e.target.value, 3) }))} />
          </Field>
          <Field label="Encaixes por dia" htmlFor="pa-encaixes" error={erros.encaixesPorDia} hint="Vazio: sem limite. 0: sem encaixe.">
            <Input id="pa-encaixes" inputMode="numeric" value={f.encaixesPorDia} onChange={(e) => setF((s) => ({ ...s, encaixesPorDia: soDigitos(e.target.value, 2) }))} />
          </Field>
        </div>
        <Field label="Orientações ao paciente" htmlFor="pa-orientacoes" error={erros.orientacoes} hint="Saem no comprovante do agendamento.">
          <Textarea id="pa-orientacoes" value={f.orientacoes} maxLength={1000} onChange={(e) => setF((s) => ({ ...s, orientacoes: e.target.value }))} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Encerrar (hoje ou numa data futura) ou reabrir a agenda, com o motivo. */
function EncerrarOuReabrirDialog({ acao, open, onOpenChange, onFeito, onNovaVersao }: { acao: Acao | null; open: boolean; onOpenChange: (o: boolean) => void; onFeito: () => void; onNovaVersao: (id: string) => void }) {
  const toast = useToast();
  const fuso = useFuso();
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  const encerrar = acao?.tipo === 'encerrar';
  const [motivo, setMotivo] = useState('');
  const [aPartirDe, setAPartirDe] = useState(hoje);
  const [resultado, setResultado] = useState<ResultadoEncerramento | null>(null);
  const [reaberta, setReaberta] = useState(false);
  const form = useFormulario();
  const local: Record<string, string> = {};
  const m = validarMotivo(motivo);
  if (m) local.motivo = m;
  if (encerrar && (!dataValida(aPartirDe) || aPartirDe < hoje)) local.aPartirDe = 'Hoje ou uma data futura';
  const erros = { ...(form.enviado ? local : {}), ...form.servidor.campos };

  async function confirmar() {
    if (!acao) return;
    form.setEnviado(true);
    if (Object.keys(local).length) return focarErro(local, { motivo: 'enc-motivo', aPartirDe: 'enc-data' });
    form.setSalvando(true);
    form.limpar();
    try {
      if (encerrar) {
        const corpo: EncerrarAgenda = { motivo: motivo.trim(), aPartirDe };
        const r = await api.post<ResultadoEncerramento>(`/agenda/agendas/${encodeURIComponent(acao.agenda.id)}/encerrar`, corpo as unknown as Record<string, unknown>);
        setResultado(r);
        toast.success(aPartirDe === hoje ? `Agenda ${acao.agenda.codigo} encerrada.` : `Agenda ${acao.agenda.codigo} encerra em ${fmtData(aPartirDe)}.`);
      } else {
        await api.post(`/agenda/agendas/${encodeURIComponent(acao.agenda.id)}/reabrir`, { motivo: motivo.trim() });
        setReaberta(true);
        toast.success(`Agenda ${acao.agenda.codigo} reaberta.`);
      }
      onFeito();
    } catch (err) {
      const e = errosDoPedido(err, { DIA_PASSADO: 'aPartirDe' });
      form.setServidor(e);
      focarErro(e.campos, { motivo: 'enc-motivo', aPartirDe: 'enc-data' });
    } finally {
      form.setSalvando(false);
    }
  }

  const feito = !!resultado || reaberta;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={acao ? `${encerrar ? 'Encerrar' : 'Reabrir'} a agenda ${acao.agenda.codigo}` : 'Agenda'}
      description={acao?.agenda.nome}
      onSubmitShortcut={feito ? undefined : confirmar}
      footer={
        feito ? (
          <>
            {reaberta && acao && (
              <Button variant="secondary" onClick={() => onNovaVersao(acao.agenda.id)}>
                Gravar a versão nova da grade
              </Button>
            )}
            <Button onClick={() => onOpenChange(false)}>Fechar</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button variant={encerrar ? 'danger' : 'primary'} onClick={confirmar} loading={form.salvando} title={`Confirmar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              {encerrar ? 'Encerrar' : 'Reabrir'}
            </Button>
          </>
        )
      }
    >
      {resultado ? (
        <div className="flex flex-col gap-3 text-sm" role="status">
          <p>
            {resultado.encerradas.map((e) => `A versão ${e.numero} termina em ${fmtData(e.vigenciaAte)}.`).join(' ')}
            {resultado.descartadas.length ? ` ${resultado.descartadas.length === 1 ? 'Uma versão futura foi descartada' : `${resultado.descartadas.length} versões futuras foram descartadas`}.` : ''}
          </p>
          {resultado.afetados.length > 0 ? (
            <Alert tone="warn" title={`${resultado.afetados.length} ${resultado.afetados.length === 1 ? 'agendado ficou' : 'agendados ficaram'} fora da agenda`}>
              <Link href={`/agenda/manutencao?aba=afetados&agenda=${encodeURIComponent(resultado.agenda.id)}`} className="font-medium text-brand-800 underline underline-offset-2">
                Remanejar ou cancelar e avisar
              </Link>
            </Alert>
          ) : (
            <Alert tone="success">Nenhum agendado ficou fora.</Alert>
          )}
        </div>
      ) : reaberta ? (
        <p className="text-sm text-slate-800" role="status">
          A agenda voltou a ativa, sem grade: as vagas voltam com uma versão nova da grade.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
          {encerrar && (
            <>
              <Field label="Encerrar a partir de" htmlFor="enc-data" required error={erros.aPartirDe} hint="Hoje: não marca mais. Data futura: oferece vagas até a véspera.">
                <Input id="enc-data" type="date" min={hoje} value={aPartirDe} onChange={(e) => setAPartirDe(e.target.value)} />
              </Field>
              <p className="text-sm text-slate-700">Os agendados a partir da data ficam afetados, para remanejar ou cancelar na Manutenção da agenda.</p>
            </>
          )}
          <Field label="Motivo" htmlFor="enc-motivo" required error={erros.motivo}>
            <Textarea id="enc-motivo" value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}

/**
 * A lista das agendas da unidade (Gerar agenda): filtros (texto, situação, profissional, especialidade; no celular, num
 * painel recolhível), a tabela (no celular, cartões) e as ações: nova agenda, nova versão, copiar, versões, parâmetros,
 * encerrar e reabrir.
 */
export function AgendasLista({ onNova, onNovaVersao, onCopiarNoEditor }: { onNova: () => void; onNovaVersao: (id: string) => void; onCopiarNoEditor: (id: string) => void }) {
  const session = useSession();
  const gerir = session.can('agenda.gerir');
  const lista = useApi<ResumoAgenda[]>('/agenda/agendas?situacao=TODAS');
  const tipos = useTiposVaga();
  const [filtro, setFiltro] = useState<FiltroDaLista>(FILTRO_INICIAL);
  const [painel, setPainel] = useState(false);
  const [aberta, setAberta] = useState<ResumoAgenda | null>(null);
  const [acao, setAcao] = useState<Acao | null>(null);
  const [versao, setVersao] = useState(0);
  useRealtime('agenda.alterada', () => {
    void lista.reload();
    setVersao((v) => v + 1);
  });

  const todas = useMemo(() => lista.data ?? [], [lista.data]);
  const mostradas = useMemo(() => filtrarAgendas(todas, filtro), [todas, filtro]);
  const opcoes = useMemo(() => opcoesDeFiltro(todas), [todas]);
  const ligados = filtrosLigados(filtro);
  const recarregar = () => {
    void lista.reload();
    setVersao((v) => v + 1);
  };

  const botoesDaLinha = (a: ResumoAgenda) => (
    <div className="flex flex-wrap gap-1">
      <Button variant="secondary" size="sm" onClick={() => setAberta(a)}>
        <History className="h-4 w-4" aria-hidden /> Versões<span className="sr-only"> e ações da agenda {a.codigo}</span>
      </Button>
      {gerir && a.situacao === 'ATIVA' && (
        <Button variant="secondary" size="sm" onClick={() => onNovaVersao(a.id)}>
          <CalendarPlus className="h-4 w-4" aria-hidden /> Nova versão<span className="sr-only"> da grade da agenda {a.codigo}</span>
        </Button>
      )}
      {gerir && (
        <Button variant="ghost" size="sm" onClick={() => setAcao({ tipo: 'copiar', agenda: a })}>
          <Copy className="h-4 w-4" aria-hidden /> Copiar<span className="sr-only"> a agenda {a.codigo}</span>
        </Button>
      )}
    </div>
  );

  const vigencia = (a: ResumoAgenda) => (
    <>
      <span className="block text-slate-900">{rotuloVigencia(a.vigente)}</span>
      {a.proxima && (
        <span className="block text-xs text-slate-600">
          Próxima: versão {a.proxima.numero}, {rotuloVigencia(a.proxima).toLowerCase()}
        </span>
      )}
      <span className="block text-xs text-slate-600">
        {rotuloDosModos(a.vigente?.modos ?? a.proxima?.modos ?? [])} · {a.vagasPorSemana} vagas por semana
      </span>
    </>
  );
  const situacao = (a: ResumoAgenda) => (
    <span className="flex flex-col items-start gap-1">
      <Badge tone={a.situacao === 'ATIVA' ? 'green' : 'slate'}>{SITUACOES_AGENDA[a.situacao]}</Badge>
      {!a.ofereceVagas && a.situacao === 'ATIVA' && <span className="text-xs text-amber-800">{a.motivoSemVagas ?? 'Não oferece vagas'}</span>}
    </span>
  );

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardBody className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Buscar agenda" htmlFor="ag-texto" className="min-w-0 flex-1 basis-64">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden />
                <Input id="ag-texto" type="search" className="pl-9" placeholder="Nome, código, profissional ou especialidade" value={filtro.texto} onChange={(e) => setFiltro((f) => ({ ...f, texto: e.target.value }))} />
              </div>
            </Field>
            <Button variant="secondary" className="sm:hidden" aria-expanded={painel} aria-controls="ag-filtros" onClick={() => setPainel((p) => !p)}>
              <Filter className="h-4 w-4" aria-hidden /> Filtros{ligados ? ` (${ligados})` : ''}
            </Button>
            {gerir && (
              <Button onClick={onNova} title={`Nova agenda (${ATALHOS.NOVO.texto})`} aria-keyshortcuts={ATALHOS.NOVO.aria}>
                <CalendarPlus className="h-4 w-4" aria-hidden /> Nova agenda
              </Button>
            )}
          </div>
          <div id="ag-filtros" className={`${painel ? 'flex' : 'hidden'} flex-wrap items-end gap-3 sm:flex`}>
            <Field label="Situação" htmlFor="ag-situacao" className="w-full sm:w-40">
              <Select id="ag-situacao" value={filtro.situacao} onChange={(e) => setFiltro((f) => ({ ...f, situacao: e.target.value as FiltroDaLista['situacao'] }))}>
                <option value="ATIVA">Ativas</option>
                <option value="ENCERRADA">Encerradas</option>
                <option value="TODAS">Todas</option>
              </Select>
            </Field>
            <Field label="Profissional" htmlFor="ag-prof" className="w-full sm:w-64">
              <Select id="ag-prof" value={filtro.profissionalId} onChange={(e) => setFiltro((f) => ({ ...f, profissionalId: e.target.value }))}>
                <option value="">Todos</option>
                {opcoes.profissionais.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Especialidade" htmlFor="ag-cbo" className="w-full sm:w-64">
              <Select id="ag-cbo" value={filtro.cbo} onChange={(e) => setFiltro((f) => ({ ...f, cbo: e.target.value }))}>
                <option value="">Todas</option>
                {opcoes.especialidades.map((e) => (
                  <option key={e.cbo} value={e.cbo}>
                    {e.nome}
                  </option>
                ))}
              </Select>
            </Field>
            {ligados > 0 && (
              <Button variant="ghost" onClick={() => setFiltro(FILTRO_INICIAL)}>
                Limpar filtros
              </Button>
            )}
          </div>
        </CardBody>
      </Card>

      <p className="sr-only" aria-live="polite">
        {lista.data ? anuncioDaLista(mostradas.length, todas.length) : ''}
      </p>
      {lista.error && (
        <Alert tone="error" title="Não foi possível carregar as agendas">
          {lista.error}
          <div className="mt-2">
            <Button variant="secondary" size="sm" onClick={() => void lista.reload()}>
              Tentar de novo
            </Button>
          </div>
        </Alert>
      )}
      {lista.loading && !lista.data ? (
        <Spinner label="Carregando as agendas…" />
      ) : lista.data && !todas.length ? (
        <Card>
          <EmptyState
            title="Nenhuma agenda nesta unidade"
            description={gerir ? 'Crie a primeira em “Nova agenda”: o profissional, a grade de cada dia da semana e a prévia das vagas.' : 'Peça à gestão para gerar as agendas.'}
          />
        </Card>
      ) : lista.data && !mostradas.length ? (
        <Card>
          <EmptyState title="Nenhuma agenda com estes filtros" description="Mude a busca ou limpe os filtros." />
        </Card>
      ) : lista.data ? (
        <>
          <Card className="hidden md:block">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Agendas da unidade</caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-600">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Código
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Agenda
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Grade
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
                {mostradas.map((a) => (
                  <tr key={a.id} className="align-top">
                    <td className="px-3 py-3 font-mono text-slate-700">{a.codigo}</td>
                    <th scope="row" className="px-3 py-3 text-left font-normal">
                      <span className="block font-medium text-slate-900">{a.nome}</span>
                      <span className="block text-slate-700">
                        {a.profissional.nome} {!a.profissional.ativo && <Badge tone="red">inativo</Badge>}
                      </span>
                      <span className="block text-xs text-slate-600">
                        {a.ocupacao ?? 'Ocupação'} · CBO {a.cbo}
                        {a.codigoLegado ? ` · código antigo ${a.codigoLegado}` : ''}
                      </span>
                    </th>
                    <td className="px-3 py-3">{vigencia(a)}</td>
                    <td className="px-3 py-3">{situacao(a)}</td>
                    <td className="px-3 py-3">{botoesDaLinha(a)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <ul className="flex flex-col gap-3 md:hidden" aria-label="Agendas da unidade">
            {mostradas.map((a) => (
              <li key={a.id}>
                <Card className="flex flex-col gap-2 p-4 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900">
                        <span className="font-mono text-slate-600">{a.codigo}</span> · {a.nome}
                      </p>
                      <p className="text-slate-700">
                        {a.profissional.nome} {!a.profissional.ativo && <Badge tone="red">inativo</Badge>}
                      </p>
                      <p className="text-xs text-slate-600">
                        {a.ocupacao ?? 'Ocupação'} · CBO {a.cbo}
                      </p>
                    </div>
                    {situacao(a)}
                  </div>
                  <div>{vigencia(a)}</div>
                  {botoesDaLinha(a)}
                </Card>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <VersoesDialog
        agendaId={aberta?.id ?? null}
        titulo={aberta ? `${aberta.codigo} · ${aberta.nome}` : 'Agenda'}
        open={!!aberta}
        onOpenChange={(o) => !o && setAberta(null)}
        versao={versao}
        rotulos={tipos.rotulos}
        acoes={(d) => (
          <>
            <Link href={`/agenda?agenda=${encodeURIComponent(d.id)}`} className={buttonClass({ variant: 'ghost' })}>
              Ver agendamentos
            </Link>
            {gerir && (
              <>
                <Button variant="secondary" onClick={() => setAcao({ tipo: 'parametros', agenda: d })}>
                  Parâmetros
                </Button>
                {d.situacao === 'ATIVA' ? (
                  <Button variant="danger" onClick={() => setAcao({ tipo: 'encerrar', agenda: d })}>
                    Encerrar
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => setAcao({ tipo: 'reabrir', agenda: d })}>
                    Reabrir
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setAcao({ tipo: 'copiar', agenda: d })}>
                  Copiar
                </Button>
                {d.situacao === 'ATIVA' && <Button onClick={() => onNovaVersao(d.id)}>Nova versão da grade</Button>}
              </>
            )}
          </>
        )}
      />
      <CopiarDialog
        key={acao?.tipo === 'copiar' ? `c-${acao.agenda.id}` : 'c'}
        agenda={acao?.tipo === 'copiar' ? acao.agenda : null}
        open={acao?.tipo === 'copiar'}
        onOpenChange={(o) => !o && setAcao(null)}
        onFeito={recarregar}
        onAbrirNoEditor={onCopiarNoEditor}
      />
      <ParametrosDialog
        key={acao?.tipo === 'parametros' ? `p-${acao.agenda.id}` : 'p'}
        agenda={acao?.tipo === 'parametros' ? (acao.agenda as DetalheAgenda) : null}
        open={acao?.tipo === 'parametros'}
        onOpenChange={(o) => !o && setAcao(null)}
        onFeito={recarregar}
      />
      <EncerrarOuReabrirDialog
        key={acao && (acao.tipo === 'encerrar' || acao.tipo === 'reabrir') ? `${acao.tipo}-${acao.agenda.id}` : 'e'}
        acao={acao && (acao.tipo === 'encerrar' || acao.tipo === 'reabrir') ? acao : null}
        open={!!acao && (acao.tipo === 'encerrar' || acao.tipo === 'reabrir')}
        onOpenChange={(o) => !o && setAcao(null)}
        onFeito={recarregar}
        onNovaVersao={onNovaVersao}
      />
    </div>
  );
}
