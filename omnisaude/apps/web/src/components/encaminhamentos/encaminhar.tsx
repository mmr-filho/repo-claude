'use client';

import { type DestinoDto, type ResultadoEncaminhamento } from '@omnisaude/shared';
import { CheckCircle2, Printer } from 'lucide-react';
import { useState } from 'react';
import { ATALHO_SALVAR, errosDoPedido, primeiroCampoComErro } from '@/components/agenda/agenda-regras';
import { CidBusca } from '@/components/atendimento/cid-busca';
import { focar, useFormulario } from '@/components/atendimento/dialogos';
import { useImpressao } from '@/components/atendimento/documentos';
import { useFuso } from '@/components/consolidacao/fuso';
import { Pessoa } from '@/components/gerar-atendimentos/dialogos';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { EscolhaDoHorario } from './horarios';
import {
  arquivoDaGuia,
  caminhoDaGuia,
  corpoDoEncaminhamento,
  encaminhamentoVazio,
  ERROS_DO_ENCAMINHAR,
  errosDoEncaminhar,
  gruposDeDestinos,
  MAX_OBSERVACAO,
  mensagemDaRecusaDaVaga,
  mensagemDoEncaminhado,
  opcaoDoDestino,
  ORDEM_DAS_PRIORIDADES,
  ORDEM_DO_ENCAMINHAR,
  prioridadeDosCriterios,
  protocoloDoDestino,
  recusaDaVaga,
  rotuloDaPrioridade,
  TOM_DA_PRIORIDADE,
  trocarDestino,
  type EncaminharForm,
} from './regras';

/*
 * Encaminhar, a partir do atendimento (docs/ATENDIMENTO.md, 8.4): o destino do catálogo (agrupado em Interno e Externo,
 * com os critérios e os exames do protocolo), a prioridade, o motivo (a avaliação e o plano do último registro), o CID
 * (CidBusca, pré-preenchido) e, no interno, o horário (o próximo livre, um da lista ou aguardando vaga). O externo sai
 * com a guia de referência: o diálogo passa a "Imprimir a guia" (a aba do PDF abre no clique). O horário que outro pedido
 * levou no meio avisa, recarrega os horários e deixa o resto do formulário como estava.
 */

/** O id de cada campo na tela (o foco vai ao primeiro com erro). */
const ID_DO_CAMPO: Record<string, string> = {
  destinoId: 'enc-destino',
  prioridade: 'enc-prioridade',
  motivo: 'enc-motivo',
  cid: 'enc-cid',
  vaga: 'enc-vaga',
  observacao: 'enc-observacao',
};

/** O CID digitado que não virou um código da lista (a CidBusca devolve null): o texto ainda está no campo. */
function cidDigitadoSemEscolher(cid: string | null): boolean {
  if (cid || typeof document === 'undefined') return false;
  const campo = document.getElementById(ID_DO_CAMPO.cid!) as HTMLInputElement | null;
  return !!campo?.value.trim();
}

export interface EncaminharDialogProps {
  atendimentoId: string;
  paciente: { id: string; nome: string; sexo?: 'M' | 'F' };
  /** O número do atendimento, no alto do diálogo. */
  codigo?: number | null;
  cid: string | null;
  resumo: string | null;
  onFechar: () => void;
  /** Depois de encaminhar (o diálogo do externo continua aberto para imprimir a guia). */
  onFeito: (r: ResultadoEncaminhamento) => void;
  voltarFoco?: () => HTMLElement | null | undefined;
}

export function EncaminharDialog({ atendimentoId, paciente, codigo, cid, resumo, onFechar, onFeito, voltarFoco }: EncaminharDialogProps) {
  const toast = useToast();
  const fuso = useFuso();
  const { imprimir, imprimindo } = useImpressao();
  const form = useFormulario<EncaminharForm>(encaminhamentoVazio(resumo, cid));
  const [versaoDestinos, setVersaoDestinos] = useState(0);
  const [versaoVagas, setVersaoVagas] = useState(0);
  const [erroDoCid, setErroDoCid] = useState<string | null>(null);
  const [pronto, setPronto] = useState<ResultadoEncaminhamento | null>(null);
  const d = useApi<DestinoDto[]>('/encaminhamentos/destinos', [versaoDestinos]);
  const f = form.f;
  const grupos = gruposDeDestinos(d.data ?? []);
  const destino = d.data?.find((x) => x.id === f.destinoId) ?? null;
  const protocolo = protocoloDoDestino(destino);
  const sugerida = prioridadeDosCriterios(protocolo, f.criterios);
  const local = errosDoEncaminhar(f, destino);
  const erros = { ...form.visiveis(local), ...(erroDoCid && !f.cid ? { cid: erroDoCid } : {}) };
  const interno = destino?.via === 'INTERNO';

  async function salvar() {
    if (pronto) return;
    form.setEnviado(true);
    const extra = cidDigitadoSemEscolher(f.cid) ? { cid: 'Escolha um CID da lista ou apague o campo' } : {};
    setErroDoCid(extra.cid ?? null);
    const primeiro = primeiroCampoComErro({ ...local, ...extra }, ORDEM_DO_ENCAMINHAR);
    if (primeiro || !destino) return focar(ID_DO_CAMPO[primeiro ?? 'destinoId']!);
    form.setSalvando(true);
    try {
      const r = await api.post<ResultadoEncaminhamento>('/encaminhamentos', { ...corpoDoEncaminhamento(f, atendimentoId, destino) });
      onFeito(r);
      if (r.encaminhamento.via === 'EXTERNO') {
        setPronto(r);
        focar('enc-imprimir');
      } else {
        toast.success(mensagemDoEncaminhado(r, fuso));
        onFechar();
      }
    } catch (err) {
      if (recusaDaVaga(err)) {
        // O horário que outro pedido levou sai da escolha; o resto do formulário fica como estava.
        if (f.modo === 'ESCOLHIDA') form.mudar({ vaga: null });
        form.setServidor({ campos: { vaga: mensagemDaRecusaDaVaga(err) }, geral: null });
        setVersaoVagas((v) => v + 1);
        focar(ID_DO_CAMPO.vaga!);
      } else {
        const e = errosDoPedido(err, ERROS_DO_ENCAMINHAR);
        form.setServidor(e);
        if ((err as { code?: unknown } | null)?.code === 'DESTINO_INATIVO') setVersaoDestinos((v) => v + 1);
        const campo = primeiroCampoComErro(e.campos, ORDEM_DO_ENCAMINHAR);
        if (campo && ID_DO_CAMPO[campo]) focar(ID_DO_CAMPO[campo]!);
      }
    } finally {
      form.setSalvando(false);
    }
  }

  async function imprimirGuia() {
    if (!pronto) return;
    const e = pronto.encaminhamento;
    await imprimir(`guia-${e.id}`, { caminho: caminhoDaGuia(e.id), corpo: null }, arquivoDaGuia(e.protocolo));
  }

  const quem = <Pessoa nome={paciente.nome} detalhe={codigo ? `Atendimento nº ${codigo}` : 'Atendimento aberto'} />;

  if (pronto)
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && onFechar()}
        returnFocusFallback={voltarFoco}
        title="Guia de referência"
        description={`Encaminhamento ${pronto.encaminhamento.protocolo} para ${pronto.encaminhamento.destino.nome}`}
        fullScreenOnMobile
        footer={
          <Button variant="ghost" onClick={onFechar}>
            Fechar
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          {quem}
          <Alert tone="success">
            <p className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{mensagemDoEncaminhado(pronto, fuso)}</span>
            </p>
          </Alert>
          <p className="text-sm text-slate-800">
            Imprima a guia e entregue à pessoa: ela leva a guia à regulação do município, que marca no serviço de destino. A marcação, a realização e a
            contrarreferência se registram depois, em Encaminhamentos.
          </p>
          <Button id="enc-imprimir" onClick={() => void imprimirGuia()} loading={imprimindo === `guia-${pronto.encaminhamento.id}`} className="self-start">
            <Printer className="h-4 w-4" aria-hidden /> Imprimir a guia
          </Button>
        </div>
      </Dialog>
    );

  const textoDoBotao = !destino ? 'Encaminhar' : destino.via === 'EXTERNO' ? 'Encaminhar e gerar a guia' : f.modo === 'AGUARDAR' ? 'Encaminhar (aguardando vaga)' : 'Encaminhar e marcar';
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      returnFocusFallback={voltarFoco}
      title="Encaminhar"
      description="Para um destino do catálogo: o interno marca na agenda da instituição; o externo sai com a guia de referência."
      size="lg"
      onSubmitShortcut={() => void salvar()}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={() => void salvar()} loading={form.salvando} disabled={!d.data} title={`${textoDoBotao} (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            {textoDoBotao}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        {quem}
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        {d.error && !d.data ? (
          <Alert tone="error">
            {d.error}{' '}
            <Button variant="link" size="sm" onClick={() => void d.reload()}>
              Tentar de novo
            </Button>
          </Alert>
        ) : !d.data ? (
          <Spinner label="Carregando os destinos…" />
        ) : grupos.length === 0 ? (
          <Alert tone="warn" title="Nenhum destino no catálogo">
            A gestão cadastra os destinos em Encaminhamentos, na aba Destinos.
          </Alert>
        ) : (
          <>
            <Field
              label="Destino"
              htmlFor={ID_DO_CAMPO.destinoId}
              required
              error={erros.destinoId}
              hint={
                destino
                  ? (destino.orientacoes ??
                    (destino.via === 'EXTERNO' ? 'Externo: sai com a guia de referência para a regulação do município.' : 'Interno: marca na agenda da instituição.'))
                  : 'Interno: marca na agenda da instituição. Externo: sai com a guia de referência.'
              }
            >
              <Select id={ID_DO_CAMPO.destinoId} value={f.destinoId} onChange={(e) => form.mudar(trocarDestino(f, e.target.value), 'destinoId')} onBlur={() => form.tocar('destinoId')}>
                <option value="">Escolha o destino</option>
                {grupos.map((g) => (
                  <optgroup key={g.via} label={g.rotulo}>
                    {g.destinos.map((x) => (
                      <option key={x.id} value={x.id}>
                        {opcaoDoDestino(x)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </Field>

            {protocolo && (
              <fieldset className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
                <legend className="px-1 text-sm font-medium text-slate-700">Critérios do protocolo de {protocolo.nome}</legend>
                <p className="text-xs text-slate-700">Marque os que a pessoa tem: a prioridade sugerida segue o critério mais grave.</p>
                <ul className="flex flex-col gap-1">
                  {protocolo.criterios.map((c) => (
                    <li key={c.codigo}>
                      <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-5 w-5 shrink-0"
                          checked={f.criterios.includes(c.codigo)}
                          onChange={(e) => form.mudar({ criterios: e.target.checked ? [...f.criterios, c.codigo] : f.criterios.filter((x) => x !== c.codigo) })}
                        />
                        <span className="text-slate-900">
                          {c.descricao}{' '}
                          <Badge tone={TOM_DA_PRIORIDADE[c.prioridade]}>
                            <span className="sr-only">Sugere: </span>
                            {rotuloDaPrioridade(c.prioridade)}
                          </Badge>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                {protocolo.examesMinimos.length > 0 && (
                  <details className="rounded-md bg-slate-50 px-3 py-2 text-sm">
                    <summary className="cursor-pointer font-medium text-slate-800">Exames que o protocolo pede ({protocolo.examesMinimos.length})</summary>
                    <ul className="mt-1 list-inside list-disc text-slate-800">
                      {protocolo.examesMinimos.map((x) => (
                        <li key={x.sigtapCode + x.nome}>
                          {x.nome}
                          {x.obrigatorio ? ' (obrigatório)' : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {protocolo.manejoNaAps.length > 0 && (
                  <details className="rounded-md bg-slate-50 px-3 py-2 text-sm">
                    <summary className="cursor-pointer font-medium text-slate-800">O que a atenção primária segue acompanhando</summary>
                    <ul className="mt-1 list-inside list-disc text-slate-800">
                      {protocolo.manejoNaAps.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <p className="text-xs text-slate-700">Fonte: {protocolo.fonte}</p>
              </fieldset>
            )}

            <fieldset id={ID_DO_CAMPO.prioridade} aria-describedby={erros.prioridade ? 'enc-prioridade-erro' : undefined} className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-slate-700">
                Prioridade
                <span className="text-red-700" aria-hidden>
                  {' '}
                  *
                </span>
              </legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {ORDEM_DAS_PRIORIDADES.map((p) => (
                  <label
                    key={p}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50"
                  >
                    <input
                      type="radio"
                      className="h-5 w-5"
                      name="enc-prioridade-opcao"
                      checked={f.prioridade === p}
                      onChange={() => form.mudar({ prioridade: p }, 'prioridade')}
                    />
                    <Badge tone={TOM_DA_PRIORIDADE[p]}>{rotuloDaPrioridade(p)}</Badge>
                    {sugerida === p && <span className="text-xs text-slate-700">sugerida</span>}
                  </label>
                ))}
              </div>
              {sugerida && f.prioridade !== sugerida && (
                <p className="text-sm text-slate-800">
                  Os critérios marcados sugerem {rotuloDaPrioridade(sugerida)}.{' '}
                  <Button variant="link" size="sm" onClick={() => form.mudar({ prioridade: sugerida }, 'prioridade')}>
                    Usar a sugerida
                  </Button>
                </p>
              )}
              {erros.prioridade && (
                <p id="enc-prioridade-erro" className="text-xs font-medium text-red-700">
                  {erros.prioridade}
                </p>
              )}
            </fieldset>

            <Field label="Motivo do encaminhamento" htmlFor={ID_DO_CAMPO.motivo} required error={erros.motivo} hint="A justificativa clínica (vai na guia): pré-preenchida com a avaliação e o plano do último registro.">
              <Textarea id={ID_DO_CAMPO.motivo} rows={5} maxLength={2000} value={f.motivo} onChange={(e) => form.mudar({ motivo: e.target.value })} onBlur={() => form.tocar('motivo')} />
            </Field>

            <CidBusca
              id={ID_DO_CAMPO.cid!}
              rotulo="CID-10 (opcional)"
              value={f.cid}
              onChange={(c) => {
                setErroDoCid(null);
                form.mudar({ cid: c });
              }}
              sexo={paciente.sexo}
              erro={erros.cid ?? null}
            />

            {destino && interno && (destino.agendasAtivas === 0 ? (
              <Alert tone="warn" title="Sem agenda ativa">
                {destino.nome} não tem agenda ativa: o encaminhamento fica aguardando vaga, e a marcação se faz depois em Encaminhamentos.
              </Alert>
            ) : (
              <EscolhaDoHorario
                id={ID_DO_CAMPO.vaga!}
                destinoId={destino.id}
                pacienteId={paciente.id}
                modo={f.modo}
                vaga={f.vaga}
                onChange={(modo, vaga) => form.mudar({ modo, vaga }, 'vaga')}
                erro={erros.vaga}
                versao={versaoVagas}
              />
            ))}

            <Field label="Observação para quem recebe" htmlFor={ID_DO_CAMPO.observacao} error={erros.observacao} hint="Opcional. Ex.: trazer os exames recentes.">
              <Textarea
                id={ID_DO_CAMPO.observacao}
                rows={2}
                maxLength={MAX_OBSERVACAO}
                value={f.observacao}
                onChange={(e) => form.mudar({ observacao: e.target.value })}
                onBlur={() => form.tocar('observacao')}
              />
            </Field>
          </>
        )}
      </div>
    </Dialog>
  );
}
