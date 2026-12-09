'use client';

import {
  CANAIS_AGENDAMENTO,
  DIAS_PARA_DESFAZER_FALTA,
  SITUACOES_AGENDAMENTO,
  type CanalDaEquipe,
  type DetalheAgendamento,
  type ItemAgendamento,
  type ResultadoCancelamento,
  type ResultadoChegada,
  type ResultadoRemarcacao,
  type ResumoAgenda,
  type SituacaoAgendamento,
} from '@omnisaude/shared';
import { ChevronDown, Stethoscope } from 'lucide-react';
import Link from 'next/link';
import { DropdownMenu } from 'radix-ui';
import { createContext, useContext, useMemo, useRef, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { formatCns } from '@/lib/format';
import { useSession } from '@/lib/session';
import { ATALHO_SALVAR, OPCOES_CANAL, errosDoPedido } from './agenda-regras';
import {
  ERROS_DA_MARCACAO,
  MAX_OBSERVACAO,
  ROTULOS_DAS_ACOES,
  TOM_DA_SITUACAO,
  acoesDoMenu,
  corpoDaRemarcacao,
  corpoDoCancelamento,
  corpoDoDesfazerFalta,
  descricaoDaVaga,
  horarioDoAgendamento,
  nomeDoAgendamento,
  quandoDoAgendamento,
  recusaDeConflito,
  remarcacaoVazia,
  solicitanteDeFora,
  validarCancelamento,
  validarDesfazerFalta,
  validarRemarcacao,
  type AcaoDoAgendamento,
  type RemarcarForm,
  type VagaEscolhida,
} from './agendamentos-regras';
import { BotoesDoComprovante, useComprovante } from './comprovante';
import { useTiposVaga, useUnidadesSolicitantes } from './dados';
import { HistoricoDialog } from './historico';
import { VagasPicker } from './vagas-picker';

/** O link do atendimento aberto pela chegada. */
export function linkDoAtendimento(atendimentoId: string): string {
  return `/atendimento?id=${encodeURIComponent(atendimentoId)}`;
}

/** A situação do agendamento como texto no selo (a cor nunca sozinha). */
export function SeloDaSituacao({ situacao }: { situacao: SituacaoAgendamento }) {
  return <Badge tone={TOM_DA_SITUACAO[situacao]}>{SITUACOES_AGENDAMENTO[situacao]}</Badge>;
}

// ─── Contexto das ações ───────────────────────────────────────────────────────

interface Acoes {
  executar: (acao: AcaoDoAgendamento, a: ItemAgendamento, gatilho: HTMLElement | null) => void;
  /** O agendamento com a chegada ou o comprovante em andamento. */
  ocupado: string | null;
}

const Contexto = createContext<Acoes | null>(null);

/**
 * As ações dos agendamentos (o menu de cada um e o botão da chegada): os diálogos ficam aqui, acima das listas, para que
 * a lista recarregada depois de uma ação não os desmonte. O foco volta a quem abriu; se ele saiu da tela (a linha mudou),
 * para `focoDeVolta` (o título da lista).
 */
export function AcoesDosAgendamentos({
  children,
  onMudou,
  agendas,
  focoDeVolta,
}: {
  children: React.ReactNode;
  /** Depois de cada ação feita: recarregar o dia, a lista ou a recepção. */
  onMudou: () => void;
  /** As agendas da unidade (a remarcação para outra agenda da especialidade). */
  agendas?: readonly ResumoAgenda[];
  focoDeVolta?: () => HTMLElement | null | undefined;
}) {
  const toast = useToast();
  const comprovante = useComprovante();
  const [aberto, setAberto] = useState<{ acao: AcaoDoAgendamento; a: ItemAgendamento; chave: number } | null>(null);
  const [chegando, setChegando] = useState<string | null>(null);
  const gatilho = useRef<HTMLElement | null>(null);
  const fallback = () => (gatilho.current?.isConnected ? gatilho.current : (focoDeVolta?.() ?? null));
  const fechar = () => setAberto(null);
  const feito = () => onMudou();

  async function chegada(a: ItemAgendamento) {
    setChegando(a.id);
    try {
      const r = await api.post<ResultadoChegada>(`/agenda/agendamentos/${encodeURIComponent(a.id)}/chegada`);
      if (r.jaRegistrada) toast.info(`A chegada de ${a.paciente.nome} já estava registrada.`);
      else toast.success(`Chegada de ${a.paciente.nome} registrada: o atendimento foi aberto.`);
      // O botão da chegada some com a lista nova: o foco vai para o título da lista (não para o corpo da página).
      if (gatilho.current?.dataset.acao === 'chegada') focoDeVolta?.()?.focus();
      feito();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setChegando(null);
    }
  }

  const valor: Acoes = {
    executar(acao, a, el) {
      gatilho.current = el;
      if (acao === 'chegada') return void chegada(a);
      if (acao === 'comprovante') return void comprovante.imprimir(a.id);
      if (acao === 'comprovantePdf') return void comprovante.baixar(a.id, a.codigo);
      setAberto({ acao, a, chave: Date.now() });
    },
    ocupado: chegando ?? comprovante.carregando,
  };

  const comum = { a: aberto?.a as ItemAgendamento, onFechar: fechar, onFeito: feito, fallback };
  return (
    <Contexto.Provider value={valor}>
      {children}
      {aberto?.acao === 'confirmar' && <ConfirmarDialog key={aberto.chave} {...comum} />}
      {aberto?.acao === 'cancelar' && <CancelarDialog key={aberto.chave} {...comum} />}
      {aberto?.acao === 'falta' && <FaltaDialog key={aberto.chave} {...comum} />}
      {aberto?.acao === 'desfazerFalta' && <DesfazerFaltaDialog key={aberto.chave} {...comum} />}
      {aberto?.acao === 'remarcar' && <RemarcarDialog key={aberto.chave} {...comum} agendas={agendas ?? []} comprovante={comprovante} />}
      {aberto?.acao === 'historico' && <HistoricoDialog key={aberto.chave} agendamentoId={aberto.a.id} open onOpenChange={(o) => !o && fechar()} returnFocusFallback={fallback} />}
      {comprovante.portal}
    </Contexto.Provider>
  );
}

/** As ações do provedor (fora dele, nenhuma: o menu não aparece). */
export function useAcoes(): Acoes | null {
  return useContext(Contexto);
}

// ─── Menu e cartão ────────────────────────────────────────────────────────────

/** As ações que não abrem diálogo: o foco fica no botão do menu. */
const ACOES_SEM_DIALOGO: readonly AcaoDoAgendamento[] = ['chegada', 'comprovante', 'comprovantePdf'];

const ITEM =
  'flex cursor-pointer select-none items-center gap-2 rounded-md px-3 py-2 text-sm text-slate-800 outline-none data-[highlighted]:bg-brand-50 data-[highlighted]:text-brand-900 data-[highlighted]:ring-2 data-[highlighted]:ring-inset data-[highlighted]:ring-brand-600';

/**
 * O menu do agendamento: as ações que a API permite (com a permissão da sessão), o comprovante e o histórico. Teclado: Enter
 * ou espaço abre, as setas andam, Esc fecha e devolve o foco ao botão.
 */
export function MenuDoAgendamento({ a, className }: { a: ItemAgendamento; className?: string }) {
  const acoes = useAcoes();
  const abrindo = useRef(false);
  const botao = useRef<HTMLButtonElement>(null);
  if (!acoes) return null;
  const lista = acoesDoMenu(a);
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button ref={botao} variant="secondary" size="sm" className={className} aria-label={`Ações de ${nomeDoAgendamento(a)}`} loading={acoes.ocupado === a.id}>
          Ações <ChevronDown className="h-4 w-4" aria-hidden />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="z-30 min-w-[13rem] rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
          onCloseAutoFocus={(e) => {
            // O diálogo que abriu leva o foco; ao fechar, ele volta para este botão.
            if (abrindo.current) e.preventDefault();
            abrindo.current = false;
          }}
        >
          {lista.map((acao) => (
            <DropdownMenu.Item
              key={acao}
              className={ITEM}
              onSelect={() => {
                abrindo.current = !ACOES_SEM_DIALOGO.includes(acao);
                acoes.executar(acao, a, botao.current);
              }}
            >
              {ROTULOS_DAS_ACOES[acao]}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** O botão da chegada (a ação mais usada na recepção), fora do menu. */
export function BotaoDaChegada({ a }: { a: ItemAgendamento }) {
  const acoes = useAcoes();
  if (!acoes || !a.acoes.chegada) return null;
  return (
    <Button size="sm" data-acao="chegada" loading={acoes.ocupado === a.id} onClick={(e) => acoes.executar('chegada', a, e.currentTarget)} aria-label={`Registrar chegada de ${nomeDoAgendamento(a)}`}>
      Registrar chegada
    </Button>
  );
}

/**
 * Um agendamento em cartão (a grade do dia, a recepção, a ficha da pessoa): a pessoa, a situação, o tipo, a solicitante
 * quando é de fora, o encaixe, a chegada com o link do atendimento, e as ações.
 */
export function CartaoDoAgendado({ a, horario, dia, agenda, chegada }: { a: ItemAgendamento; horario?: boolean; dia?: boolean; agenda?: boolean; chegada?: boolean }) {
  const fuso = useFuso();
  const detalhes = [
    a.tipo.rotulo,
    solicitanteDeFora(a) ? `Solicitante: ${a.solicitante.nome}` : null,
    agenda ? `${a.agenda.codigo} · ${a.agenda.nome}` : null,
    a.paciente.cns ? `CNS ${formatCns(a.paciente.cns)}` : null,
    a.paciente.prontuario ? `Prontuário ${a.paciente.prontuario}` : null,
    `Nº ${a.codigo}`,
  ].filter(Boolean);
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
      <div className="min-w-0 flex-1 text-sm">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {(horario || dia) && <span className="font-semibold tabular-nums text-slate-900">{dia ? quandoDoAgendamento(a, fuso) : horarioDoAgendamento(a, fuso)}</span>}
          <span className="font-medium text-slate-900">{a.paciente.nome}</span>
          <span className="text-slate-600">{a.paciente.idade} anos</span>
          <SeloDaSituacao situacao={a.situacao} />
          {a.encaixe && <Badge tone="violet">Encaixe</Badge>}
          {a.paciente.falecidoEm && <Badge tone="red">Óbito registrado</Badge>}
        </p>
        <p className="mt-0.5 break-words text-xs text-slate-600">{detalhes.join(' · ')}</p>
        {a.observacao && <p className="mt-0.5 break-words text-xs text-slate-700">Obs.: {a.observacao}</p>}
        {a.atendimentoId && (
          <Link href={linkDoAtendimento(a.atendimentoId)} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-700 underline underline-offset-2">
            <Stethoscope className="h-3.5 w-3.5" aria-hidden /> Abrir o atendimento
          </Link>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {chegada && <BotaoDaChegada a={a} />}
        <MenuDoAgendamento a={a} />
      </div>
    </div>
  );
}

// ─── Campos comuns ────────────────────────────────────────────────────────────

function CampoCanal({ id, value, onChange, error }: { id: string; value: CanalDaEquipe; onChange: (c: CanalDaEquipe) => void; error?: string }) {
  return (
    <Field label="Canal" htmlFor={id} required error={error} hint="Por onde a pessoa pediu ou foi avisada.">
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value as CanalDaEquipe)}>
        {OPCOES_CANAL.map((c) => (
          <option key={c} value={c}>
            {CANAIS_AGENDAMENTO[c]}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function CampoMotivo({ id, value, onChange, onBlur, error, label = 'Motivo' }: { id: string; value: string; onChange: (v: string) => void; onBlur: () => void; error?: string; label?: string }) {
  return (
    <Field label={label} htmlFor={id} required error={error}>
      <Textarea id={id} rows={3} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
    </Field>
  );
}

function focar(id: string) {
  setTimeout(() => {
    const el = document.getElementById(id);
    const alvo = el && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(el.tagName) ? el.querySelector<HTMLElement>('input:not(:disabled), select, textarea, button') : el;
    alvo?.focus();
  }, 0);
}

/** O estado comum dos formulários dos diálogos: os erros aparecem no campo tocado ou depois de tentar salvar. */
function useFormulario<F extends object>(inicial: F) {
  const [f, setF] = useState<F>(inicial);
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  const mudar = (patch: Partial<F>, ...campos: string[]) => {
    setF((s) => ({ ...s, ...patch }));
    if (campos.length) setTocados((s) => new Set([...s, ...campos]));
    setServidor({ campos: {}, geral: null });
  };
  const tocar = (campo: string) => setTocados((s) => new Set(s).add(campo));
  const visiveis = (local: Record<string, string>) => ({ ...Object.fromEntries(Object.entries(local).filter(([c]) => enviado || tocados.has(c))), ...servidor.campos });
  return { f, mudar, tocar, visiveis, enviado, setEnviado, servidor, setServidor, salvando, setSalvando };
}

interface PropsDoDialogo {
  a: ItemAgendamento;
  onFechar: () => void;
  onFeito: () => void;
  fallback: () => HTMLElement | null | undefined;
}

function Pessoa({ a }: { a: ItemAgendamento }) {
  const fuso = useFuso();
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
      <p className="font-medium text-slate-900">{a.paciente.nome}</p>
      <p className="text-slate-700">
        {quandoDoAgendamento(a, fuso)} · {a.agenda.codigo} · {a.agenda.nome}
      </p>
      <p className="text-slate-700">
        {a.tipo.rotulo} · <SeloDaSituacao situacao={a.situacao} />
      </p>
    </div>
  );
}

// ─── Confirmar ────────────────────────────────────────────────────────────────

function ConfirmarDialog({ a, onFechar, onFeito, fallback }: PropsDoDialogo) {
  const toast = useToast();
  const [canal, setCanal] = useState<CanalDaEquipe>('RECEPCAO');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await api.post<DetalheAgendamento>(`/agenda/agendamentos/${encodeURIComponent(a.id)}/confirmar`, { canal });
      toast.success(`Presença de ${a.paciente.nome} confirmada.`);
      onFeito();
      onFechar();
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
      title="Confirmar presença"
      size="sm"
      returnFocusFallback={fallback}
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={salvar} loading={salvando} title={`Confirmar a presença (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Confirmar presença
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Pessoa a={a} />
        {erro && <Alert tone="error">{erro}</Alert>}
        <CampoCanal id="conf-canal" value={canal} onChange={setCanal} />
      </div>
    </Dialog>
  );
}

// ─── Cancelar ─────────────────────────────────────────────────────────────────

function CancelarDialog({ a, onFechar, onFeito, fallback }: PropsDoDialogo) {
  const toast = useToast();
  const form = useFormulario<{ motivo: string; canal: CanalDaEquipe }>({ motivo: '', canal: 'RECEPCAO' });
  const local = validarCancelamento(form.f);
  const erros = form.visiveis(local);
  async function salvar() {
    form.setEnviado(true);
    if (local.motivo) return focar('canc-motivo');
    if (local.canal) return focar('canc-canal');
    form.setSalvando(true);
    try {
      const r = await api.post<ResultadoCancelamento>(`/agenda/agendamentos/${encodeURIComponent(a.id)}/cancelar`, corpoDoCancelamento(form.f) as unknown as Record<string, unknown>);
      toast.success(`Agendamento de ${a.paciente.nome} cancelado.`);
      if (r.ofertadaA) toast.info(`A vaga foi oferecida a ${r.ofertadaA.paciente.nome}, da lista de espera.`);
      onFeito();
      onFechar();
    } catch (err) {
      const e = errosDoPedido(err, { VALIDACAO: 'motivo' });
      form.setServidor(e);
    } finally {
      form.setSalvando(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title="Cancelar o agendamento"
      description="A vaga fica livre para outra pessoa."
      returnFocusFallback={fallback}
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={salvar} loading={form.salvando} title={`Cancelar o agendamento (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Cancelar o agendamento
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <Pessoa a={a} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <CampoMotivo id="canc-motivo" value={form.f.motivo} onChange={(motivo) => form.mudar({ motivo })} onBlur={() => form.tocar('motivo')} error={erros.motivo} label="Motivo do cancelamento" />
        <CampoCanal id="canc-canal" value={form.f.canal} onChange={(canal) => form.mudar({ canal }, 'canal')} error={erros.canal} />
      </div>
    </Dialog>
  );
}

// ─── Falta e desfazer a falta ─────────────────────────────────────────────────

function FaltaDialog({ a, onFechar, onFeito, fallback }: PropsDoDialogo) {
  const toast = useToast();
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await api.post<DetalheAgendamento>(`/agenda/agendamentos/${encodeURIComponent(a.id)}/falta`);
      toast.success(`Falta de ${a.paciente.nome} lançada.`);
      onFeito();
      onFechar();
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
      title="Lançar a falta"
      size="sm"
      returnFocusFallback={fallback}
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={salvar} loading={salvando} title={`Lançar a falta (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Lançar a falta
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <Pessoa a={a} />
        <p className="text-slate-800">A pessoa não veio. A falta se desfaz até {DIAS_PARA_DESFAZER_FALTA} dias depois, se não houver atendimento.</p>
        {erro && <Alert tone="error">{erro}</Alert>}
      </div>
    </Dialog>
  );
}

function DesfazerFaltaDialog({ a, onFechar, onFeito, fallback }: PropsDoDialogo) {
  const toast = useToast();
  const form = useFormulario<{ motivo: string }>({ motivo: '' });
  const local = validarDesfazerFalta(form.f.motivo);
  const erros = form.visiveis(local);
  async function salvar() {
    form.setEnviado(true);
    if (local.motivo) return focar('desf-motivo');
    form.setSalvando(true);
    try {
      await api.post<DetalheAgendamento>(`/agenda/agendamentos/${encodeURIComponent(a.id)}/desfazer-falta`, corpoDoDesfazerFalta(form.f.motivo) as unknown as Record<string, unknown>);
      toast.success(`Falta de ${a.paciente.nome} desfeita.`);
      onFeito();
      onFechar();
    } catch (err) {
      form.setServidor(errosDoPedido(err));
    } finally {
      form.setSalvando(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title="Desfazer a falta"
      returnFocusFallback={fallback}
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={salvar} loading={form.salvando} title={`Desfazer a falta (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Desfazer a falta
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <Pessoa a={a} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <CampoMotivo id="desf-motivo" value={form.f.motivo} onChange={(motivo) => form.mudar({ motivo })} onBlur={() => form.tocar('motivo')} error={erros.motivo} />
      </div>
    </Dialog>
  );
}

// ─── Remarcar ─────────────────────────────────────────────────────────────────

const ORDEM_DA_REMARCACAO: [string, string][] = [
  ['tipo', 'rem-tipo'],
  ['solicitanteId', 'rem-solicitante'],
  ['inicio', 'rem-horario'],
  ['motivo', 'rem-motivo'],
  ['canal', 'rem-canal'],
  ['observacao', 'rem-obs'],
];

/**
 * Remarcar: o novo horário (na mesma agenda ou noutra da especialidade, pelo próximo livre ou num dia), o tipo e a
 * solicitante (o novo herda os do anterior), o motivo e o canal (obrigatórios). O anterior fica REMARCADO e ligado ao
 * novo; depois, o comprovante do novo.
 */
function RemarcarDialog({ a, onFechar, onFeito, fallback, agendas, comprovante }: PropsDoDialogo & { agendas: readonly ResumoAgenda[]; comprovante: ReturnType<typeof useComprovante> }) {
  const toast = useToast();
  const fuso = useFuso();
  const session = useSession();
  const tipos = useTiposVaga();
  const solicitantes = useUnidadesSolicitantes();
  const form = useFormulario<RemarcarForm>(remarcacaoVazia(a));
  const [agendaId, setAgendaId] = useState(a.agenda.id);
  const [vaga, setVaga] = useState<VagaEscolhida | null>(null);
  const [versao, setVersao] = useState(0);
  const [feito, setFeito] = useState<ResultadoRemarcacao | null>(null);
  const daEspecialidade = useMemo(() => {
    const lista = agendas.filter((x) => x.cbo === a.cbo && x.situacao === 'ATIVA' && x.ofereceVagas);
    return lista.some((x) => x.id === a.agenda.id) ? lista : [...agendas.filter((x) => x.id === a.agenda.id), ...lista];
  }, [agendas, a.cbo, a.agenda.id]);
  const local = validarRemarcacao(form.f, { vaga, original: a });
  const erros = form.visiveis(local);
  const unidadeId = session.me?.context.unitId ?? '';

  async function salvar() {
    form.setEnviado(true);
    const primeiro = ORDEM_DA_REMARCACAO.find(([c]) => local[c]);
    if (primeiro || !vaga) return focar(primeiro?.[1] ?? 'rem-horario');
    form.setSalvando(true);
    try {
      const r = await api.post<ResultadoRemarcacao>(`/agenda/agendamentos/${encodeURIComponent(a.id)}/remarcar`, corpoDaRemarcacao(form.f, vaga, a) as unknown as Record<string, unknown>);
      toast.success(`Remarcado para ${quandoDoAgendamento(r.novo, fuso)}.`);
      setFeito(r);
      onFeito();
    } catch (err) {
      const e = errosDoPedido(err, ERROS_DA_MARCACAO);
      form.setServidor(e);
      if (recusaDeConflito(err)) {
        toast.error(errorMessage(err));
        setVersao((v) => v + 1);
      }
      const campo = ORDEM_DA_REMARCACAO.find(([c]) => e.campos[c]);
      if (campo) focar(campo[1]);
    } finally {
      form.setSalvando(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title={feito ? 'Agendamento remarcado' : 'Remarcar'}
      description={feito ? undefined : `${a.paciente.nome} · marcado para ${quandoDoAgendamento(a, fuso)}`}
      size="lg"
      fullScreenOnMobile
      returnFocusFallback={fallback}
      onSubmitShortcut={feito ? undefined : salvar}
      footer={
        feito ? (
          <>
            <BotoesDoComprovante agendamentoId={feito.novo.id} codigo={feito.novo.codigo} comprovante={comprovante} />
            <Button onClick={onFechar}>Fechar</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onFechar}>
              Voltar
            </Button>
            <Button onClick={salvar} loading={form.salvando} title={`Remarcar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              Remarcar
            </Button>
          </>
        )
      }
    >
      {feito ? (
        <div className="flex flex-col gap-2 text-sm" role="status">
          <p className="text-base font-medium text-slate-900">{feito.novo.paciente.nome}</p>
          <p className="text-slate-800">
            Novo horário: <b>{descricaoDaVaga(feito.novo, fuso)}</b>
          </p>
          <p className="text-slate-700">
            Antes: {quandoDoAgendamento(feito.anterior, fuso)} (agora {SITUACOES_AGENDAMENTO[feito.anterior.situacao].toLowerCase()}).
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <RequiredLegend />
          {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            {daEspecialidade.length > 1 && (
              <Field label="Agenda" htmlFor="rem-agenda" hint="Outra agenda da mesma especialidade, se preciso.">
                <Select
                  id="rem-agenda"
                  value={agendaId}
                  onChange={(e) => {
                    setAgendaId(e.target.value);
                    setVaga(null);
                  }}
                >
                  {daEspecialidade.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.codigo} · {x.nome}
                      {x.id === a.agenda.id ? ' (a atual)' : ''}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Tipo de vaga" htmlFor="rem-tipo" required error={erros.tipo}>
              <Select id="rem-tipo" value={form.f.tipo} onChange={(e) => form.mudar({ tipo: e.target.value }, 'tipo')}>
                {!tipos.ativos.some((t) => t.codigo === form.f.tipo) && <option value={form.f.tipo}>{a.tipo.rotulo}</option>}
                {tipos.ativos.map((t) => (
                  <option key={t.codigo} value={t.codigo}>
                    {t.rotulo}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Unidade solicitante" htmlFor="rem-solicitante" error={erros.solicitanteId}>
              <Select id="rem-solicitante" value={form.f.solicitanteId} onChange={(e) => form.mudar({ solicitanteId: e.target.value }, 'solicitanteId')}>
                {!solicitantes.lista.some((u) => u.id === form.f.solicitanteId) && <option value={form.f.solicitanteId}>{a.solicitante.nome}</option>}
                {!solicitantes.lista.some((u) => u.id === unidadeId) && unidadeId !== form.f.solicitanteId && <option value={unidadeId}>{session.me?.context.unitName ?? 'Esta unidade'}</option>}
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
          <VagasPicker
            id="rem-horario"
            legenda="Novo horário"
            fonte={{ tipo: 'agenda', agendaId, cbo: a.cbo, agendas: daEspecialidade, tipoVaga: form.f.tipo, solicitanteId: form.f.solicitanteId, pacienteId: null }}
            valor={vaga}
            onChange={(v) => {
              setVaga(v);
              form.mudar({}, 'inicio');
            }}
            versao={versao}
            erro={erros.inicio}
          />
          <CampoMotivo id="rem-motivo" value={form.f.motivo} onChange={(motivo) => form.mudar({ motivo })} onBlur={() => form.tocar('motivo')} error={erros.motivo} label="Motivo da remarcação" />
          <CampoCanal id="rem-canal" value={form.f.canal} onChange={(canal) => form.mudar({ canal }, 'canal')} error={erros.canal} />
          <Field label="Observação" htmlFor="rem-obs" error={erros.observacao} hint="A do agendamento atual passa para o novo; mude ou apague aqui.">
            <Textarea id="rem-obs" rows={2} maxLength={MAX_OBSERVACAO} value={form.f.observacao} onChange={(e) => form.mudar({ observacao: e.target.value }, 'observacao')} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}
