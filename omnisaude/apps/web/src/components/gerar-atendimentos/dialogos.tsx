'use client';

import {
  DESFECHOS_ATENDIMENTO,
  validarMotivo,
  type DesfechoAtendimento,
  type ItemAtendimento,
  type LinhaDoDia,
  type PreviaFechamento,
  type ResultadoCancelamentoAtendimento,
  type ResultadoChegadaTardia,
  type ResultadoFechamento,
} from '@omnisaude/shared';
import { useState } from 'react';
import { ATALHO_SALVAR, errosDoPedido } from '@/components/agenda/agenda-regras';
import { CampoMotivo, focar, useFormulario } from '@/components/atendimento/dialogos';
import { mensagemDoCancelamento, rotuloDoDesfecho } from '@/components/atendimento/regras';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { RequiredLegend } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import {
  EXPLICACAO_CHEGADA_TARDIA,
  EXPLICACAO_DO_LOTE,
  avisosDoFechamento,
  consequenciasDeDesfazer,
  consequenciasDoCancelamentoDoAberto,
  perguntaDoLote,
  rotuloDoFechamento,
} from './regras';

/*
 * Os diálogos de Gerar atendimentos (docs/ATENDIMENTO.md, 8.3): a confirmação do lote, a chegada tardia, desfazer a
 * chegada e, no fechamento do dia, encerrar, cancelar e marcar a evasão do atendimento aberto, e o próprio fechamento.
 * A recepção e a gestão não leem o prontuário: os diálogos partem da linha do dia (LinhaDoDia) ou da lista dos abertos
 * (ItemAtendimento), sem o painel do atendimento; a API confere a regra de cada ação e a recusa aparece no alto.
 */

/** Para onde o foco volta quando o botão que abriu sumiu (a linha mudou depois da ação): o título da lista. */
type VoltarFoco = () => HTMLElement | null | undefined;

const errosDoMotivo = (motivo: string) => Object.fromEntries(validarMotivo(motivo).map((e) => [e.campo, e.mensagem])) as Record<string, string>;

/** Quem é a pessoa, no alto do diálogo (também nos diálogos dos encaminhamentos). */
export function Pessoa({ nome, detalhe }: { nome: string; detalhe: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
      <p className="font-medium text-slate-900">{nome}</p>
      <p className="text-slate-700">{detalhe}</p>
    </div>
  );
}

/** "O que vai acontecer": as consequências da ação, antes da confirmação. */
export function OQueAcontece({ id, itens }: { id: string; itens: readonly string[] }) {
  return (
    <section aria-labelledby={id} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      <h3 id={id} className="font-semibold">
        O que vai acontecer
      </h3>
      <ul className="mt-1 list-inside list-disc">
        {itens.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </section>
  );
}

// ─── Lote ─────────────────────────────────────────────────────────────────────

/** Com 10 ou mais escolhidos, a chegada em lote confirma antes; o foco fica no botão de confirmar (Enter confirma). */
export function ConfirmarLoteDialog({ n, onConfirmar, onFechar, voltarFoco }: { n: number; onConfirmar: () => void; onFechar: () => void; voltarFoco?: VoltarFoco }) {
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      returnFocusFallback={voltarFoco}
      title="Registrar as chegadas"
      description={perguntaDoLote(n)}
      size="sm"
      onSubmitShortcut={onConfirmar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={onConfirmar} autoFocus aria-keyshortcuts={`Enter ${ATALHO_SALVAR.aria}`}>
            Registrar {n === 1 ? 'a chegada' : `as ${n} chegadas`}
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-800">{EXPLICACAO_DO_LOTE}</p>
    </Dialog>
  );
}

// ─── Chegada tardia ───────────────────────────────────────────────────────────

/** A falta lançada hoje se desfaz, com o motivo, e a chegada abre o atendimento (só no próprio dia). */
export function ChegadaTardiaDialog({
  linha,
  horario,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  linha: LinhaDoDia;
  horario: string;
  onFechar: () => void;
  onFeito: (r: ResultadoChegadaTardia) => void;
  voltarFoco?: VoltarFoco;
}) {
  const toast = useToast();
  const form = useFormulario<{ motivo: string }>({ motivo: '' });
  const local = errosDoMotivo(form.f.motivo);
  const erros = form.visiveis(local);
  const nome = linha.agendamento.paciente.nome;
  async function salvar() {
    form.setEnviado(true);
    if (local.motivo) return focar('tardia-motivo');
    form.setSalvando(true);
    try {
      const r = await api.post<ResultadoChegadaTardia>(`/atendimento/agendamentos/${encodeURIComponent(linha.agendamento.id)}/chegada-tardia`, { motivo: form.f.motivo.trim() });
      toast.success(`Chegada tardia de ${nome} registrada: a falta foi desfeita e o atendimento, aberto.`);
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
      returnFocusFallback={voltarFoco}
      title="Chegada tardia"
      description={EXPLICACAO_CHEGADA_TARDIA}
      onSubmitShortcut={salvar}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={salvar} loading={form.salvando} title={`Registrar a chegada tardia (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Registrar a chegada tardia
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <Pessoa nome={nome} detalhe={`Agendamento nº ${linha.agendamento.codigo} · ${horario} · falta lançada`} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <CampoMotivo
          id="tardia-motivo"
          value={form.f.motivo}
          onChange={(motivo) => form.mudar({ motivo })}
          onBlur={() => form.tocar('motivo')}
          error={erros.motivo}
          label="Motivo da chegada tardia"
          hint="Ex.: chegou às 10:40, depois do fechamento do dia"
        />
      </div>
    </Dialog>
  );
}

// ─── Desfazer a chegada ───────────────────────────────────────────────────────

/** A chegada registrada por engano: o atendimento se cancela e o agendamento volta, com a vaga (rota da API-ATENDIMENTO). */
export function DesfazerChegadaDialog({
  linha,
  horario,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  linha: LinhaDoDia;
  horario: string;
  onFechar: () => void;
  onFeito: (r: ResultadoCancelamentoAtendimento) => void;
  voltarFoco?: VoltarFoco;
}) {
  const toast = useToast();
  const form = useFormulario<{ motivo: string }>({ motivo: '' });
  const local = errosDoMotivo(form.f.motivo);
  const erros = form.visiveis(local);
  async function salvar() {
    form.setEnviado(true);
    if (local.motivo) return focar('desfazer-motivo');
    form.setSalvando(true);
    try {
      const r = await api.post<ResultadoCancelamentoAtendimento>(`/atendimento/agendamentos/${encodeURIComponent(linha.agendamento.id)}/desfazer-chegada`, { motivo: form.f.motivo.trim() });
      toast.success(mensagemDoCancelamento(r, 'desfazer'));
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
      returnFocusFallback={voltarFoco}
      title="Desfazer a chegada"
      description="A pessoa não chegou de fato (chegada registrada por engano)."
      onSubmitShortcut={salvar}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={salvar} loading={form.salvando} title={`Desfazer a chegada (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Desfazer a chegada
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <Pessoa nome={linha.agendamento.paciente.nome} detalhe={`Agendamento nº ${linha.agendamento.codigo} · ${horario}${linha.atendimento ? ` · atendimento nº ${linha.atendimento.codigo}` : ''}`} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <OQueAcontece id="desfazer-efeitos" itens={consequenciasDeDesfazer(linha)} />
        <CampoMotivo id="desfazer-motivo" value={form.f.motivo} onChange={(motivo) => form.mudar({ motivo })} onBlur={() => form.tocar('motivo')} error={erros.motivo} label="Motivo de desfazer a chegada" />
      </div>
    </Dialog>
  );
}

// ─── Fechamento: encerrar, cancelar e evasão do aberto ────────────────────────

const detalheDoAberto = (i: Pick<ItemAtendimento, 'codigo' | 'agendamento'>) => `Atendimento nº ${i.codigo}${i.agendamento ? ` · ${i.agendamento.rotulo} · ${i.agendamento.agenda.nome}` : ' · sem agendamento'}`;

/**
 * Encerrar o aberto no fechamento: só o desfecho (quem fecha o dia encerra com os desfechos administrativos,
 * desfechoPermitido; sem o CID, que é do registro clínico). O motivo de não valer vem das ações da lista.
 */
export function EncerrarAbertoDialog({
  item,
  desfechos,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  item: ItemAtendimento;
  desfechos: readonly DesfechoAtendimento[];
  onFechar: () => void;
  onFeito: () => void;
  voltarFoco?: VoltarFoco;
}) {
  const toast = useToast();
  const opcoes = desfechos.filter((d) => d !== 'EVASAO');
  const [desfecho, setDesfecho] = useState<DesfechoAtendimento | ''>(opcoes.length === 1 ? opcoes[0]! : opcoes.includes('ALTA') ? 'ALTA' : '');
  const [enviado, setEnviado] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const erroDoCampo = enviado && !desfecho ? 'Escolha o desfecho' : null;
  async function salvar() {
    setEnviado(true);
    if (!desfecho) return focar('encerrar-desfecho');
    setSalvando(true);
    setErro(null);
    try {
      await api.post(`/clinical/encounters/${encodeURIComponent(item.id)}/close`, { outcome: desfecho });
      toast.success(`Atendimento nº ${item.codigo} de ${item.paciente.nome} encerrado (${DESFECHOS_ATENDIMENTO[desfecho].toLowerCase()}).`);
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
      returnFocusFallback={voltarFoco}
      title="Encerrar o atendimento"
      description="O registro clínico fica como está: sem registro assinado, o atendimento conta como encerrado sem registro."
      size="sm"
      onSubmitShortcut={salvar}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={salvar} loading={salvando} disabled={!opcoes.length} title={`Encerrar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Encerrar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <Pessoa nome={item.paciente.nome} detalhe={detalheDoAberto(item)} />
        {erro && <Alert tone="error">{erro}</Alert>}
        {opcoes.length ? (
          <fieldset id="encerrar-desfecho" aria-describedby={erroDoCampo ? 'encerrar-desfecho-erro' : undefined} className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-slate-700">
              Desfecho{' '}
              <span className="text-red-700" aria-hidden>
                *
              </span>
            </legend>
            {opcoes.map((d) => (
              <label key={d} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
                <input type="radio" name="encerrar-desfecho" className="h-4 w-4" value={d} checked={desfecho === d} onChange={() => setDesfecho(d)} />
                <span className="text-slate-900">{rotuloDoDesfecho(d)}</span>
              </label>
            ))}
            {erroDoCampo && (
              <p id="encerrar-desfecho-erro" className="text-xs font-medium text-red-700">
                {erroDoCampo}
              </p>
            )}
          </fieldset>
        ) : (
          <Alert tone="warn">Nenhum desfecho disponível para você neste atendimento.</Alert>
        )}
      </div>
    </Dialog>
  );
}

/** Cancelar o aberto por engano (POST /atendimento/encounters/:id/cancelar), com o motivo. */
export function CancelarAbertoDialog({ item, onFechar, onFeito, voltarFoco }: { item: ItemAtendimento; onFechar: () => void; onFeito: (r: ResultadoCancelamentoAtendimento) => void; voltarFoco?: VoltarFoco }) {
  const toast = useToast();
  const form = useFormulario<{ motivo: string }>({ motivo: '' });
  const local = errosDoMotivo(form.f.motivo);
  const erros = form.visiveis(local);
  async function salvar() {
    form.setEnviado(true);
    if (local.motivo) return focar('cancelar-aberto-motivo');
    form.setSalvando(true);
    try {
      const r = await api.post<ResultadoCancelamentoAtendimento>(`/atendimento/encounters/${encodeURIComponent(item.id)}/cancelar`, { motivo: form.f.motivo.trim() });
      toast.success(mensagemDoCancelamento(r, 'cancelar'));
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
      returnFocusFallback={voltarFoco}
      title="Cancelar o atendimento"
      description="O atendimento foi aberto por engano e nada foi feito nele."
      onSubmitShortcut={salvar}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={salvar} loading={form.salvando} title={`Cancelar o atendimento (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Cancelar o atendimento
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <Pessoa nome={item.paciente.nome} detalhe={detalheDoAberto(item)} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <OQueAcontece id="cancelar-aberto-efeitos" itens={consequenciasDoCancelamentoDoAberto(item)} />
        <CampoMotivo id="cancelar-aberto-motivo" value={form.f.motivo} onChange={(motivo) => form.mudar({ motivo })} onBlur={() => form.tocar('motivo')} error={erros.motivo} label="Motivo do cancelamento" />
      </div>
    </Dialog>
  );
}

/** A pessoa foi embora sem terminar: evasão (POST /clinical/encounters/:id/close com EVASAO), nunca realizado. */
export function EvasaoAbertoDialog({ item, onFechar, onFeito, voltarFoco }: { item: ItemAtendimento; onFechar: () => void; onFeito: () => void; voltarFoco?: VoltarFoco }) {
  const toast = useToast();
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await api.post(`/clinical/encounters/${encodeURIComponent(item.id)}/close`, { outcome: 'EVASAO' });
      toast.success(`Evasão de ${item.paciente.nome} registrada.`);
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
      returnFocusFallback={voltarFoco}
      title="Registrar a evasão"
      size="sm"
      onSubmitShortcut={salvar}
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
        <Pessoa nome={item.paciente.nome} detalhe={detalheDoAberto(item)} />
        <p className="text-slate-800">A pessoa foi embora sem terminar o atendimento. Ele fica encerrado com evasão e não conta como realizado.</p>
        {erro && <Alert tone="error">{erro}</Alert>}
      </div>
    </Dialog>
  );
}

// ─── Fechar o dia ─────────────────────────────────────────────────────────────

/** A confirmação do fechamento: o que vira falta, o que fica e a chegada tardia. Fechar de novo só lança o que faltar. */
export function FecharDiaDialog({
  previa,
  dia,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  previa: PreviaFechamento;
  dia: string;
  onFechar: () => void;
  onFeito: (r: ResultadoFechamento) => void;
  voltarFoco?: VoltarFoco;
}) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const rotulo = rotuloDoFechamento(previa.faltasALancar);
  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      const r = await api.post<ResultadoFechamento>('/atendimento/dia/fechamento', { data: previa.data });
      onFeito(r);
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
      returnFocusFallback={voltarFoco}
      title={previa.fechamento ? 'Fechar o dia de novo' : 'Fechar o dia'}
      description={dia}
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={salvar} loading={salvando} autoFocus title={`${rotulo} (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={`Enter ${ATALHO_SALVAR.aria}`}>
            {rotulo}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        {erro && <Alert tone="error">{erro}</Alert>}
        <ul className="list-inside list-disc text-slate-800">
          {avisosDoFechamento(previa).map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
