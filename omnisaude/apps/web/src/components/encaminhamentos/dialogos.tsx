'use client';

import type { AcaoAcompanhamento, DestinoDto, DetalheEncaminhamento, ResultadoEncaminhamento } from '@omnisaude/shared';
import { useState } from 'react';
import { ATALHO_SALVAR, errosDoPedido, primeiroCampoComErro } from '@/components/agenda/agenda-regras';
import { CampoMotivo, focar, useFormulario } from '@/components/atendimento/dialogos';
import { useFuso } from '@/components/consolidacao/fuso';
import { OQueAcontece, Pessoa } from '@/components/gerar-atendimentos/dialogos';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { EscolhaDoHorario } from './horarios';
import {
  LIMITES_DO_ACOMPANHAMENTO,
  ORDEM_DO_ACOMPANHAMENTO,
  acompanhamentoVazio,
  camposDoAcompanhamento,
  consequenciasDeDesativar,
  consequenciasDoCancelamento,
  corpoDoAcompanhamento,
  corpoDoAgendar,
  emissaoDoDetalhe,
  errosDoAcompanhamento,
  errosDoCancelamento,
  mensagemDaRecusaDaVaga,
  mensagemDoEncaminhado,
  recusaDaVaga,
  rotuloDaAcaoDeAcompanhamento,
  type AcompanhamentoForm,
  type ModoDaVaga,
} from './regras';

/*
 * Os diálogos do acompanhamento do encaminhamento (docs/ATENDIMENTO.md, 8.4): agendar o interno que aguarda vaga (ou que
 * faltou, ou cujo agendamento foi desmarcado), registrar o acompanhamento do externo (marcado fora, desmarcado,
 * realizado, contrarreferência, observação), cancelar e, no catálogo, desativar o destino. Validação enquanto digita,
 * com a mensagem no campo; Ctrl+Enter salva; o foco volta para quem abriu.
 */

type VoltarFoco = () => HTMLElement | null | undefined;

const detalheDoEncaminhamento = (e: Pick<DetalheEncaminhamento, 'protocolo' | 'destino'>) => `${e.protocolo} · ${e.destino.nome}`;

// ─── Agendar o interno ────────────────────────────────────────────────────────

/** O interno aguardando vaga (ou que faltou, ou desmarcado): o próximo horário livre do destino ou um da lista. */
export function AgendarEncaminhamentoDialog({
  encaminhamento,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  encaminhamento: DetalheEncaminhamento;
  onFechar: () => void;
  onFeito: (r: ResultadoEncaminhamento) => void;
  voltarFoco?: VoltarFoco;
}) {
  const toast = useToast();
  const fuso = useFuso();
  const form = useFormulario<{ modo: ModoDaVaga; vaga: { agendaId: string; inicio: string } | null }>({ modo: 'PROXIMA', vaga: null });
  const [versao, setVersao] = useState(0);
  const local: Record<string, string> = form.f.modo === 'ESCOLHIDA' && !form.f.vaga ? { vaga: 'Escolha um horário da lista (ou o próximo livre)' } : {};
  const erros = form.visiveis(local);
  async function salvar() {
    form.setEnviado(true);
    if (local.vaga) return focar('agendar-vaga');
    form.setSalvando(true);
    try {
      const r = await api.post<ResultadoEncaminhamento>(`/encaminhamentos/${encodeURIComponent(encaminhamento.id)}/agendar`, { ...corpoDoAgendar(form.f.modo, form.f.vaga) });
      toast.success(mensagemDoEncaminhado(r, fuso));
      onFeito(r);
      onFechar();
    } catch (err) {
      if (recusaDaVaga(err)) {
        // O horário que outro pedido levou sai da escolha; os horários recarregam.
        if (form.f.modo === 'ESCOLHIDA') form.mudar({ vaga: null });
        form.setServidor({ campos: { vaga: mensagemDaRecusaDaVaga(err) }, geral: null });
        setVersao((v) => v + 1);
        focar('agendar-vaga');
      } else form.setServidor(errosDoPedido(err));
    } finally {
      form.setSalvando(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      returnFocusFallback={voltarFoco}
      title="Agendar o encaminhamento"
      description={`Na agenda de ${encaminhamento.destino.nome}, com o canal Encaminhado.`}
      onSubmitShortcut={() => void salvar()}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={() => void salvar()} loading={form.salvando} title={`Agendar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Agendar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <Pessoa nome={encaminhamento.paciente.nome} detalhe={detalheDoEncaminhamento(encaminhamento)} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <EscolhaDoHorario
          id="agendar-vaga"
          destinoId={encaminhamento.destino.id}
          pacienteId={encaminhamento.paciente.id}
          modo={form.f.modo}
          vaga={form.f.vaga}
          onChange={(modo, vaga) => form.mudar({ modo, vaga }, 'vaga')}
          erro={erros.vaga}
          aguardar={false}
          versao={versao}
        />
      </div>
    </Dialog>
  );
}

// ─── Acompanhamento do externo ────────────────────────────────────────────────

/** O campo que recebe o foco no erro de cada parte (o da data e hora é o campo da data; o grupo delas é acomp-em). */
const ID_DO_ACOMPANHAMENTO: Record<string, string> = {
  acao: 'acomp-acao',
  em: 'acomp-data',
  local: 'acomp-local',
  codigoExterno: 'acomp-codigo',
  texto: 'acomp-texto',
};

/**
 * O acompanhamento do externo: o que aconteceu na regulação do município (marcado fora, com a data, o local e o código;
 * desmarcado; realizado; a contrarreferência recebida) ou uma observação. Só as ações que valem na situação de agora
 * (acoesDoEncaminhamento) aparecem; os campos mudam com a ação escolhida.
 */
export function AcompanhamentoDialog({
  encaminhamento,
  acoes,
  inicial,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  encaminhamento: DetalheEncaminhamento;
  acoes: readonly AcaoAcompanhamento[];
  /** A ação escolhida pelo botão que abriu (ou a única que vale). */
  inicial?: AcaoAcompanhamento;
  onFechar: () => void;
  onFeito: (d: DetalheEncaminhamento) => void;
  voltarFoco?: VoltarFoco;
}) {
  const toast = useToast();
  const fuso = useFuso();
  const form = useFormulario<AcompanhamentoForm>(acompanhamentoVazio(inicial ?? (acoes.length === 1 ? acoes[0] : '')));
  const f = form.f;
  const campos = camposDoAcompanhamento(f.acao);
  const local = errosDoAcompanhamento(f, encaminhamento.situacao, new Date(), fuso, emissaoDoDetalhe(encaminhamento));
  const erros: Record<string, string> = form.visiveis(local);
  async function salvar() {
    form.setEnviado(true);
    const primeiro = primeiroCampoComErro(local, ORDEM_DO_ACOMPANHAMENTO);
    if (primeiro) return focar(ID_DO_ACOMPANHAMENTO[primeiro] ?? ID_DO_ACOMPANHAMENTO.acao!);
    form.setSalvando(true);
    try {
      const d = await api.post<DetalheEncaminhamento>(`/encaminhamentos/${encodeURIComponent(encaminhamento.id)}/acompanhamento`, { ...corpoDoAcompanhamento(f, fuso) });
      toast.success(`${rotuloDaAcaoDeAcompanhamento(f.acao as AcaoAcompanhamento)}: registrado no encaminhamento ${encaminhamento.protocolo}.`);
      onFeito(d);
      onFechar();
    } catch (err) {
      const e = errosDoPedido(err);
      form.setServidor(e);
      const campo = primeiroCampoComErro(e.campos, ORDEM_DO_ACOMPANHAMENTO);
      if (campo && ID_DO_ACOMPANHAMENTO[campo]) focar(ID_DO_ACOMPANHAMENTO[campo]!);
    } finally {
      form.setSalvando(false);
    }
  }
  const erroDaAcao = erros.acao ? 'acomp-acao-erro' : undefined;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      returnFocusFallback={voltarFoco}
      title="Registrar o acompanhamento"
      description="O que a regulação do município (SISREG ou a central própria) e o serviço de destino informaram."
      onSubmitShortcut={() => void salvar()}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={() => void salvar()} loading={form.salvando} title={`Registrar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Registrar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <Pessoa nome={encaminhamento.paciente.nome} detalhe={detalheDoEncaminhamento(encaminhamento)} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <fieldset id={ID_DO_ACOMPANHAMENTO.acao} aria-describedby={erroDaAcao} className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-slate-700">
            O que aconteceu
            <span className="text-red-700" aria-hidden>
              {' '}
              *
            </span>
          </legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {acoes.map((a) => (
              <label key={a} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
                <input type="radio" className="h-5 w-5" name="acomp-acao-opcao" checked={f.acao === a} onChange={() => form.mudar({ acao: a }, 'acao')} />
                <span className="text-slate-900">{rotuloDaAcaoDeAcompanhamento(a)}</span>
              </label>
            ))}
          </div>
          {erros.acao && (
            <p id={erroDaAcao} className="text-xs font-medium text-red-700">
              {erros.acao}
            </p>
          )}
        </fieldset>

        {campos.em && (
          <fieldset id="acomp-em" aria-describedby={erros.em ? 'acomp-em-erro' : undefined} className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-1 text-sm font-medium text-slate-700">
              {campos.rotuloEm}
              {campos.em === 'obrigatorio' ? (
                <span className="text-red-700" aria-hidden>
                  {' '}
                  *
                </span>
              ) : (
                <span className="font-normal text-slate-700"> (opcional)</span>
              )}
            </legend>
            <Field label="Data" htmlFor="acomp-data">
              <Input id="acomp-data" type="date" value={f.data} aria-invalid={erros.em ? true : undefined} onChange={(e) => form.mudar({ data: e.target.value })} onBlur={() => form.tocar('em')} />
            </Field>
            <Field label="Hora" htmlFor="acomp-hora">
              <Input id="acomp-hora" type="time" value={f.hora} aria-invalid={erros.em ? true : undefined} onChange={(e) => form.mudar({ hora: e.target.value })} onBlur={() => form.tocar('em')} />
            </Field>
            {erros.em && (
              <p id="acomp-em-erro" className="text-xs font-medium text-red-700 sm:col-span-2">
                {erros.em}
              </p>
            )}
          </fieldset>
        )}

        {campos.local && (
          <Field label="Local (o serviço de destino)" htmlFor={ID_DO_ACOMPANHAMENTO.local} error={erros.local} hint="Opcional. Ex.: Hospital Regional, ambulatório de cardiologia.">
            <Input id={ID_DO_ACOMPANHAMENTO.local} maxLength={LIMITES_DO_ACOMPANHAMENTO.local} value={f.local} onChange={(e) => form.mudar({ local: e.target.value })} onBlur={() => form.tocar('local')} />
          </Field>
        )}
        {campos.codigoExterno && (
          <Field label="Código na regulação do município" htmlFor={ID_DO_ACOMPANHAMENTO.codigoExterno} error={erros.codigoExterno} hint="Opcional. O número da solicitação no SISREG ou na central própria.">
            <Input
              id={ID_DO_ACOMPANHAMENTO.codigoExterno}
              maxLength={LIMITES_DO_ACOMPANHAMENTO.codigoExterno}
              value={f.codigoExterno}
              onChange={(e) => form.mudar({ codigoExterno: e.target.value })}
              onBlur={() => form.tocar('codigoExterno')}
            />
          </Field>
        )}
        {campos.texto && (
          <Field label={campos.rotuloTexto} htmlFor={ID_DO_ACOMPANHAMENTO.texto} required error={erros.texto}>
            <Textarea id={ID_DO_ACOMPANHAMENTO.texto} rows={4} maxLength={LIMITES_DO_ACOMPANHAMENTO.texto} value={f.texto} onChange={(e) => form.mudar({ texto: e.target.value })} onBlur={() => form.tocar('texto')} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

// ─── Cancelar ─────────────────────────────────────────────────────────────────

/** Cancelar o que não foi realizado, com o motivo; o interno agendado desmarca o agendamento junto (canal Encaminhado). */
export function CancelarEncaminhamentoDialog({
  encaminhamento,
  onFechar,
  onFeito,
  voltarFoco,
}: {
  encaminhamento: DetalheEncaminhamento;
  onFechar: () => void;
  onFeito: (d: DetalheEncaminhamento) => void;
  voltarFoco?: VoltarFoco;
}) {
  const toast = useToast();
  const form = useFormulario<{ motivo: string }>({ motivo: '' });
  const local = errosDoCancelamento(form.f.motivo);
  const erros = form.visiveis(local);
  async function salvar() {
    form.setEnviado(true);
    if (local.motivo) return focar('cancelar-enc-motivo');
    form.setSalvando(true);
    try {
      const d = await api.post<DetalheEncaminhamento>(`/encaminhamentos/${encodeURIComponent(encaminhamento.id)}/cancelar`, { motivo: form.f.motivo.trim() });
      toast.success(`Encaminhamento ${encaminhamento.protocolo} cancelado.`);
      onFeito(d);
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
      title="Cancelar o encaminhamento"
      description="Para o encaminhamento feito por engano ou que não é mais necessário."
      onSubmitShortcut={() => void salvar()}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={() => void salvar()} loading={form.salvando} title={`Cancelar o encaminhamento (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Cancelar o encaminhamento
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <Pessoa nome={encaminhamento.paciente.nome} detalhe={detalheDoEncaminhamento(encaminhamento)} />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <OQueAcontece id="cancelar-enc-efeitos" itens={consequenciasDoCancelamento(encaminhamento)} />
        <CampoMotivo id="cancelar-enc-motivo" value={form.f.motivo} onChange={(motivo) => form.mudar({ motivo })} onBlur={() => form.tocar('motivo')} error={erros.motivo} label="Motivo do cancelamento" />
      </div>
    </Dialog>
  );
}

// ─── Desativar o destino ──────────────────────────────────────────────────────

/** A confirmação de desativar o destino do catálogo (reativar não confirma: só traz de volta). */
export function DesativarDestinoDialog({
  destino,
  onConfirmar,
  onFechar,
  salvando,
  erro,
  voltarFoco,
}: {
  destino: DestinoDto;
  onConfirmar: () => void;
  onFechar: () => void;
  salvando: boolean;
  erro: string | null;
  voltarFoco?: VoltarFoco;
}) {
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      returnFocusFallback={voltarFoco}
      title={`Desativar ${destino.nome}`}
      size="sm"
      onSubmitShortcut={onConfirmar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={onConfirmar} loading={salvando} autoFocus aria-keyshortcuts={`Enter ${ATALHO_SALVAR.aria}`}>
            Desativar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {erro && <Alert tone="error">{erro}</Alert>}
        <OQueAcontece id="desativar-destino-efeitos" itens={consequenciasDeDesativar(destino)} />
      </div>
    </Dialog>
  );
}
