'use client';

import { validarMotivo, type OpcoesDePreceptor, type PainelAtendimento, type ResultadoCancelamentoAtendimento } from '@omnisaude/shared';
import { useState } from 'react';
import { ATALHO_SALVAR, errosDoPedido } from '@/components/agenda/agenda-regras';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, RequiredLegend, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { consequenciasDoCancelamento, marcasDoPreceptor, mensagemDoCancelamento, ordenarPreceptores, validarPreceptor, type ModoDoCancelamento } from './regras';

/** Leva o foco ao campo (ou ao primeiro controle dentro do grupo) depois do render. */
export function focar(id: string) {
  setTimeout(() => {
    const el = document.getElementById(id);
    const alvo = el && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(el.tagName) ? el.querySelector<HTMLElement>('input:not(:disabled), select, textarea, button') : el;
    alvo?.focus();
  }, 0);
}

/** O estado comum dos formulários dos diálogos: os erros aparecem no campo tocado ou depois de tentar salvar. */
export function useFormulario<F extends object>(inicial: F) {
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

const errosDoMotivo = (motivo: string, campo = 'motivo') => Object.fromEntries(validarMotivo(motivo, campo).map((e) => [e.campo, e.mensagem])) as Record<string, string>;

export function CampoMotivo({
  id,
  value,
  onChange,
  onBlur,
  error,
  label = 'Motivo',
  hint,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
  error?: string;
  label?: string;
  hint?: string;
}) {
  return (
    <Field label={label} htmlFor={id} required error={error} hint={hint}>
      <Textarea id={id} rows={3} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
    </Field>
  );
}

/** Quem é a pessoa, no alto do diálogo. */
function PessoaDoAtendimento({ p }: { p: Pick<PainelAtendimento, 'paciente' | 'codigo'> }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
      <p className="font-medium text-slate-900">{p.paciente.nome}</p>
      <p className="text-slate-700">Atendimento nº {p.codigo}</p>
    </div>
  );
}

// ─── Cancelar o atendimento e desfazer a chegada ──────────────────────────────

/**
 * Cancelar o atendimento aberto por engano ou desfazer a chegada (o mesmo, a partir do agendamento): o motivo e o que vai
 * acontecer, com a confirmação no botão. As recusas da API (o rascunho de outro, a regulação, o prazo) aparecem no alto.
 */
export function CancelarAtendimentoDialog({
  painel,
  modo,
  usuarioId,
  examesPendentes,
  temClassificacao,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  painel: PainelAtendimento;
  modo: ModoDoCancelamento;
  usuarioId: string;
  examesPendentes: number;
  temClassificacao: boolean;
  onFechar: () => void;
  onFeito: (r: ResultadoCancelamentoAtendimento) => void;
  /** Para onde o foco volta quando quem abriu saiu da tela (o item do menu Mais): o botão do menu. */
  voltarFoco?: () => HTMLElement | null | undefined;
}) {
  const toast = useToast();
  const form = useFormulario<{ motivo: string }>({ motivo: '' });
  const local = errosDoMotivo(form.f.motivo);
  const erros = form.visiveis(local);
  const titulo = modo === 'desfazer' ? 'Desfazer a chegada' : 'Cancelar o atendimento';
  const consequencias = consequenciasDoCancelamento({ painel, usuarioId, examesPendentes, temClassificacao, modo });
  async function salvar() {
    form.setEnviado(true);
    if (local.motivo) return focar('canc-at-motivo');
    form.setSalvando(true);
    try {
      const caminho =
        modo === 'desfazer' && painel.agendamento ? `/atendimento/agendamentos/${encodeURIComponent(painel.agendamento.id)}/desfazer-chegada` : `/atendimento/encounters/${encodeURIComponent(painel.id)}/cancelar`;
      const r = await api.post<ResultadoCancelamentoAtendimento>(caminho, { motivo: form.f.motivo.trim() });
      toast.success(mensagemDoCancelamento(r, modo));
      onFeito(r);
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
      title={titulo}
      description={modo === 'desfazer' ? 'A pessoa não chegou de fato (chegada registrada por engano).' : 'O atendimento foi aberto por engano e nada foi feito nele.'}
      onSubmitShortcut={salvar}
      fullScreenOnMobile
      returnFocusFallback={voltarFoco}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={salvar} loading={form.salvando} title={`${titulo} (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            {titulo}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <PessoaDoAtendimento p={painel} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <section aria-labelledby="canc-at-efeitos" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <h3 id="canc-at-efeitos" className="font-semibold">
            O que vai acontecer
          </h3>
          <ul className="mt-1 list-inside list-disc">
            {consequencias.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </section>
        <CampoMotivo
          id="canc-at-motivo"
          value={form.f.motivo}
          onChange={(motivo) => form.mudar({ motivo })}
          onBlur={() => form.tocar('motivo')}
          error={erros.motivo}
          label={modo === 'desfazer' ? 'Motivo de desfazer a chegada' : 'Motivo do cancelamento'}
        />
      </div>
    </Dialog>
  );
}

// ─── Preceptor: assumir como acadêmico e trocar ───────────────────────────────

/** Os preceptores que o diálogo oferece: os elegíveis, sem o de agora (na troca), na ordem do diálogo. */
const opcoesDoDialogo = (opcoes: OpcoesDePreceptor, excluir?: string | null) =>
  ordenarPreceptores(
    opcoes.elegiveis.filter((p) => p.id !== excluir),
    opcoes.sugerido,
  );

function EscolhaDoPreceptor({
  opcoes,
  valor,
  onChange,
  erro,
  excluir,
  semOpcao,
}: {
  opcoes: OpcoesDePreceptor;
  valor: string;
  onChange: (id: string) => void;
  erro?: string;
  excluir?: string | null;
  /** O aviso quando não há quem escolher. */
  semOpcao: string;
}) {
  const lista = opcoesDoDialogo(opcoes, excluir);
  if (!lista.length)
    return (
      <Alert tone="warn" title="Nenhum preceptor disponível">
        {semOpcao} A gestão habilita em Administração &gt; Preceptoria.
      </Alert>
    );
  return (
    <fieldset id="preceptor-escolha" aria-describedby={erro ? 'preceptor-escolha-erro' : undefined} className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-slate-700">
        Preceptor{' '}
        <span className="text-red-700" aria-hidden>
          *
        </span>
      </legend>
      {lista.map((p) => {
        const marcas = marcasDoPreceptor(p, opcoes.sugerido);
        return (
          <label key={p.id} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
            <input type="radio" name="preceptor" className="mt-1 h-4 w-4" value={p.id} checked={valor === p.id} onChange={() => onChange(p.id)} />
            <span>
              <span className="font-medium text-slate-900">{p.nome}</span>
              <span className="block text-slate-700">
                {[p.conselho, `CBO ${p.cbo}`].filter(Boolean).join(' · ')}
                {marcas.length ? ` · ${marcas.join(', ')}` : ''}
              </span>
            </span>
          </label>
        );
      })}
      {erro && (
        <p id="preceptor-escolha-erro" className="text-xs font-medium text-red-700">
          {erro}
        </p>
      )}
    </fieldset>
  );
}

/**
 * O acadêmico assume o atendimento que aguarda, escolhendo o preceptor (os elegíveis da profissão dele, com o sugerido
 * marcado): o atendimento passa a em atendimento e o preceptor fica como responsável.
 */
export function AssumirComoAcademicoDialog({
  painel,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  painel: PainelAtendimento;
  onFechar: () => void;
  onFeito: (p: PainelAtendimento) => void;
  voltarFoco?: () => HTMLElement | null | undefined;
}) {
  const toast = useToast();
  const opcoes = useApi<OpcoesDePreceptor>(`/atendimento/preceptores?atendimentoId=${encodeURIComponent(painel.id)}`);
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const valor = escolhido ?? opcoes.data?.sugerido ?? '';
  const form = useFormulario<Record<string, never>>({});
  const local = { ...(validarPreceptor(valor) ? { preceptorId: validarPreceptor(valor)! } : {}) };
  const erros = form.visiveis(local);
  const semOpcao = !!opcoes.data && opcoes.data.elegiveis.length === 0;
  async function salvar() {
    if (!opcoes.data || semOpcao) return;
    form.setEnviado(true);
    if (local.preceptorId) return focar('preceptor-escolha');
    form.setSalvando(true);
    try {
      const p = await api.post<PainelAtendimento>(`/atendimento/encounters/${encodeURIComponent(painel.id)}/academico`, { preceptorId: valor });
      toast.success(`Você assumiu o atendimento de ${painel.paciente.nome}.`);
      onFeito(p);
      onFechar();
    } catch (err) {
      form.setServidor(errosDoPedido(err, { PRECEPTOR_INELEGIVEL: 'preceptorId' }));
    } finally {
      form.setSalvando(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title="Assumir como acadêmico"
      description="O preceptor confere e assina o seu registro: o atendimento só conta como realizado depois disso."
      onSubmitShortcut={salvar}
      fullScreenOnMobile
      returnFocusFallback={voltarFoco}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={salvar} loading={form.salvando} disabled={!opcoes.data || semOpcao} title={`Assumir o atendimento (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Assumir o atendimento
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!semOpcao && <RequiredLegend />}
        <PessoaDoAtendimento p={painel} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        {opcoes.error ? (
          <Alert tone="error">
            {opcoes.error}{' '}
            <Button variant="link" size="sm" onClick={() => void opcoes.reload()}>
              Tentar de novo
            </Button>
          </Alert>
        ) : !opcoes.data ? (
          <Spinner label="Carregando os preceptores…" />
        ) : (
          <EscolhaDoPreceptor opcoes={opcoes.data} valor={valor} onChange={(id) => setEscolhido(id)} erro={erros.preceptorId} semOpcao="Não há preceptor habilitado da sua profissão nesta unidade." />
        )}
      </div>
    </Dialog>
  );
}

/** Troca o preceptor enquanto há registro do acadêmico ainda não validado: outro elegível e o motivo. */
export function TrocarPreceptorDialog({
  painel,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  painel: PainelAtendimento;
  onFechar: () => void;
  onFeito: (p: PainelAtendimento) => void;
  voltarFoco?: () => HTMLElement | null | undefined;
}) {
  const toast = useToast();
  const opcoes = useApi<OpcoesDePreceptor>(`/atendimento/preceptores?atendimentoId=${encodeURIComponent(painel.id)}`);
  const form = useFormulario<{ preceptorId: string; motivo: string }>({ preceptorId: '', motivo: '' });
  const local: Record<string, string> = { ...errosDoMotivo(form.f.motivo) };
  const erroPreceptor = validarPreceptor(form.f.preceptorId);
  if (erroPreceptor) local.preceptorId = erroPreceptor;
  const erros = form.visiveis(local);
  const semOpcao = !!opcoes.data && opcoesDoDialogo(opcoes.data, painel.responsavel?.id).length === 0;
  async function salvar() {
    if (semOpcao) return;
    form.setEnviado(true);
    if (local.preceptorId) return focar('preceptor-escolha');
    if (local.motivo) return focar('troca-motivo');
    form.setSalvando(true);
    try {
      const p = await api.post<PainelAtendimento>(`/atendimento/encounters/${encodeURIComponent(painel.id)}/preceptor`, { preceptorId: form.f.preceptorId, motivo: form.f.motivo.trim() });
      toast.success(`Preceptor trocado: ${p.responsavel?.nome ?? 'novo preceptor'}.`);
      onFeito(p);
      onFechar();
    } catch (err) {
      form.setServidor(errosDoPedido(err, { PRECEPTOR_INELEGIVEL: 'preceptorId' }));
    } finally {
      form.setSalvando(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title="Trocar o preceptor"
      description={`Hoje: ${painel.responsavel?.nome ?? 'sem preceptor'}. O novo preceptor confere os registros do acadêmico ainda não validados.`}
      onSubmitShortcut={salvar}
      fullScreenOnMobile
      returnFocusFallback={voltarFoco}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={salvar} loading={form.salvando} disabled={!opcoes.data || semOpcao} title={`Trocar o preceptor (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Trocar o preceptor
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <PessoaDoAtendimento p={painel} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        {opcoes.error ? (
          <Alert tone="error">
            {opcoes.error}{' '}
            <Button variant="link" size="sm" onClick={() => void opcoes.reload()}>
              Tentar de novo
            </Button>
          </Alert>
        ) : !opcoes.data ? (
          <Spinner label="Carregando os preceptores…" />
        ) : (
          <EscolhaDoPreceptor
            opcoes={opcoes.data}
            valor={form.f.preceptorId}
            onChange={(preceptorId) => form.mudar({ preceptorId }, 'preceptorId')}
            erro={erros.preceptorId}
            excluir={painel.responsavel?.id}
            semOpcao="Não há outro preceptor habilitado da profissão do acadêmico nesta unidade."
          />
        )}
        <CampoMotivo
          id="troca-motivo"
          value={form.f.motivo}
          onChange={(motivo) => form.mudar({ motivo })}
          onBlur={() => form.tocar('motivo')}
          error={erros.motivo}
          label="Motivo da troca"
          hint="Fica no histórico do atendimento, com quem trocou e quando."
        />
      </div>
    </Dialog>
  );
}

// ─── Evasão ───────────────────────────────────────────────────────────────────

/** A pessoa foi embora sem terminar: o atendimento fica com evasão (nunca realizado). */
export function EvasaoDialog({ painel, onFechar, onFeito, voltarFoco }: { painel: PainelAtendimento; onFechar: () => void; onFeito: () => void; voltarFoco?: () => HTMLElement | null | undefined }) {
  const toast = useToast();
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await api.post(`/clinical/encounters/${encodeURIComponent(painel.id)}/close`, { outcome: 'EVASAO' });
      toast.success(`Evasão de ${painel.paciente.nome} registrada.`);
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
      title="Registrar a evasão"
      size="sm"
      onSubmitShortcut={salvar}
      returnFocusFallback={voltarFoco}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={salvar} loading={salvando} title={`Registrar a evasão (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Registrar a evasão
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <PessoaDoAtendimento p={painel} />
        <p className="text-slate-800">A pessoa foi embora sem terminar o atendimento. Ele fica encerrado com evasão e não conta como realizado.</p>
        {erro && <Alert tone="error">{erro}</Alert>}
      </div>
    </Dialog>
  );
}
