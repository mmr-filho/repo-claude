'use client';

import { formatarCid, type AcaoAcompanhamento, type DetalheEncaminhamento } from '@omnisaude/shared';
import { CalendarPlus, ClipboardList, Printer, X, XCircle } from 'lucide-react';
import Link from 'next/link';
import { Dialog as D } from 'radix-ui';
import { useLayoutEffect, useRef, useState } from 'react';
import { useFolgaDoRodape } from '@/components/agenda/hooks';
import { linkDoAtendimento } from '@/components/atendimento/lista';
import { useImpressao } from '@/components/atendimento/documentos';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { focoDeVolta } from '@/components/ui/dialog';
import { Alert, Spinner } from '@/components/ui/misc';
import { useCamadaDosAvisos } from '@/components/ui/toast';
import { formatCns } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { AcompanhamentoDialog, AgendarEncaminhamentoDialog, CancelarEncaminhamentoDialog } from './dialogos';
import { SeloDaPrioridade, SeloDaSituacao } from './lista';
import { acoesDoDetalhe, arquivoDaGuia, autoriaDoEvento, avisoDoDetalhe, caminhoDaGuia, historicoEmOrdem, linhaDaMarcacao, linhaDoEvento, rotuloCurtoDaVia, rotuloDoTipo, tituloDoDetalhe } from './regras';

/*
 * O detalhe do encaminhamento (docs/ATENDIMENTO.md, 8.4), num painel lateral (a tela cheia no celular): o motivo, o CID,
 * os critérios, as pendências do protocolo, o agendamento ou a marcação fora, o histórico e as ações que valem
 * (acoesDoEncaminhamento da API): Agendar (o interno, com os horários), Imprimir a guia (o externo), Registrar o
 * acompanhamento (o externo) e Cancelar (com o motivo). `Esc` fecha; o foco volta para quem abriu.
 */

type Dialogo = { tipo: 'agendar' } | { tipo: 'acompanhar'; inicial?: AcaoAcompanhamento } | { tipo: 'cancelar' } | null;

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-xs font-medium text-slate-700 sm:text-sm">{rotulo}</dt>
      <dd className="text-sm text-slate-900">{children}</dd>
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-slate-900">{titulo}</h3>
      {children}
    </section>
  );
}

/**
 * O conteúdo do detalhe, sem o painel (a página e os testes o montam): os dados do encaminhamento, o agendamento ou a
 * marcação, o acompanhamento e o histórico.
 */
export function ConteudoDoDetalhe({
  e,
  data,
  dataHora,
  abreAtendimento,
  unidadeId,
}: {
  e: DetalheEncaminhamento;
  data: (v: string) => string;
  dataHora: (v: string) => string;
  /** Quem lê o prontuário abre o atendimento de origem. */
  abreAtendimento: boolean;
  /** A unidade da sessão: o evento de outra unidade mostra o nome dela. */
  unidadeId?: string;
}) {
  const aviso = avisoDoDetalhe(e);
  const marcacao = linhaDaMarcacao(e, dataHora);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <SeloDaSituacao exibida={e.exibida} />
        <SeloDaPrioridade prioridade={e.prioridade} />
        <Badge tone="slate">{rotuloCurtoDaVia(e.via)}</Badge>
        {e.legado && <Badge tone="violet">Do legado ({e.legado.codigo})</Badge>}
      </div>
      {aviso && <Alert tone={aviso.tom}>{aviso.texto}</Alert>}

      <dl className="flex flex-col gap-2">
        <Linha rotulo="Pessoa">
          <span className="font-medium">{e.paciente.nome}</span>
          <span className="block text-xs text-slate-700">
            {e.paciente.idade} anos{e.paciente.cns ? ` · CNS ${formatCns(e.paciente.cns)}` : ''}
            {e.paciente.falecidoEm ? ` · faleceu em ${data(e.paciente.falecidoEm)}` : ''}
          </span>
        </Linha>
        <Linha rotulo="Destino">
          {e.destino.nome}
          <span className="block text-xs text-slate-700">
            {rotuloDoTipo(e.destino.tipo)}
            {e.cbo ? ` · CBO ${e.cbo}` : ''}
          </span>
        </Linha>
        <Linha rotulo="Emitido em">
          <span className="tabular-nums">{dataHora(e.criadoEm)}</span>
          <span className="block text-xs text-slate-700">
            {e.solicitante ? `Por ${e.solicitante.nome} · ` : ''}
            {e.unidade.nome}
          </span>
        </Linha>
        {e.atendimento && (
          <Linha rotulo="Atendimento">
            {abreAtendimento ? (
              <Link href={linkDoAtendimento(e.atendimento.id)} className="font-medium text-brand-700 underline underline-offset-2">
                Nº {e.atendimento.codigo}
              </Link>
            ) : (
              <>Nº {e.atendimento.codigo}</>
            )}{' '}
            <span className="text-slate-700">de {data(e.atendimento.inicio)}</span>
          </Linha>
        )}
        <Linha rotulo={e.via === 'INTERNO' ? 'Agendamento' : 'Marcação'}>
          {marcacao ? (
            <>
              {marcacao}
              {e.agendamento && <span className="block text-xs text-slate-700">{e.agendamento.profissional.nome}</span>}
            </>
          ) : (
            <span className="text-slate-700">{e.via === 'INTERNO' ? 'Sem horário marcado' : 'Ainda não informada pela regulação'}</span>
          )}
        </Linha>
        {e.realizadoEm && (
          <Linha rotulo="Realizado em">
            <span className="tabular-nums">{dataHora(e.realizadoEm)}</span>
          </Linha>
        )}
      </dl>

      <Secao titulo="Motivo">
        <p className="whitespace-pre-wrap text-sm text-slate-900">{e.motivo}</p>
        {e.cid && <p className="text-sm text-slate-800">CID-10: {formatarCid(e.cid)}</p>}
      </Secao>

      {e.criterios.length > 0 && (
        <Secao titulo="Critérios do protocolo">
          <ul className="list-inside list-disc text-sm text-slate-900">
            {e.criterios.map((c) => (
              <li key={c.codigo}>{c.descricao}</li>
            ))}
          </ul>
        </Secao>
      )}

      {e.pendenciasDoProtocolo.length > 0 && (
        <Alert tone="warn" title="Pendências do protocolo na emissão">
          <ul className="list-inside list-disc">
            {e.pendenciasDoProtocolo.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Alert>
      )}

      {e.orientacoes && (
        <Secao titulo="Orientações do destino">
          <p className="whitespace-pre-wrap text-sm text-slate-900">{e.orientacoes}</p>
        </Secao>
      )}

      {e.contrarreferencia && (
        <Secao titulo="Contrarreferência">
          <p className="text-xs tabular-nums text-slate-700">Recebida em {dataHora(e.contrarreferencia.em)}</p>
          <p className="whitespace-pre-wrap text-sm text-slate-900">{e.contrarreferencia.texto}</p>
        </Secao>
      )}

      {e.cancelamento && (
        <Alert tone="info" title={`Cancelado em ${dataHora(e.cancelamento.em)}${e.cancelamento.por ? ` por ${e.cancelamento.por.nome}` : ''}`}>
          {e.cancelamento.motivo}
        </Alert>
      )}

      <Secao titulo="Histórico">
        {e.eventos.length === 0 ? (
          <p className="text-sm text-slate-700">Nenhum registro.</p>
        ) : (
          <ol className="flex flex-col gap-2 border-l-2 border-slate-200 pl-3">
            {historicoEmOrdem(e.eventos).map((ev) => (
              <li key={ev.id} className="text-sm">
                <span className="block whitespace-pre-wrap text-slate-900">{linhaDoEvento(ev)}</span>
                <span className="block text-xs tabular-nums text-slate-700">{autoriaDoEvento(ev, dataHora, unidadeId)}</span>
              </li>
            ))}
          </ol>
        )}
      </Secao>
    </div>
  );
}

/** A barra de ações do detalhe: só as que valem (acoesDoEncaminhamento); sem nenhuma, a frase do porquê. */
export function AcoesDoDetalhe({
  e,
  imprimindo,
  onAgendar,
  onImprimir,
  onAcompanhar,
  onCancelar,
}: {
  e: DetalheEncaminhamento;
  imprimindo: boolean;
  onAgendar: () => void;
  onImprimir: () => void;
  onAcompanhar: () => void;
  onCancelar: () => void;
}) {
  const acoes = acoesDoDetalhe(e.acoes);
  if (!acoes.length)
    return (
      <p className="text-sm text-slate-700">
        {e.situacao === 'CANCELADO' || e.situacao === 'REALIZADO' || e.situacao === 'CONTRARREFERENCIA' ? 'Encaminhamento concluído: só consulta.' : 'Nenhuma ação para o seu perfil.'}
      </p>
    );
  return (
    <div className="flex flex-wrap gap-2">
      {acoes.includes('AGENDAR') && (
        <Button id="detalhe-agendar" onClick={onAgendar}>
          <CalendarPlus className="h-4 w-4" aria-hidden /> Agendar
        </Button>
      )}
      {acoes.includes('GUIA') && (
        <Button id="detalhe-guia" variant={acoes.includes('AGENDAR') ? 'secondary' : 'primary'} onClick={onImprimir} loading={imprimindo}>
          <Printer className="h-4 w-4" aria-hidden /> Imprimir a guia
        </Button>
      )}
      {acoes.includes('ACOMPANHAR') && (
        <Button id="detalhe-acompanhar" variant="secondary" onClick={onAcompanhar}>
          <ClipboardList className="h-4 w-4" aria-hidden /> Registrar acompanhamento
        </Button>
      )}
      {acoes.includes('CANCELAR') && (
        <Button id="detalhe-cancelar" variant="ghost" onClick={onCancelar}>
          <XCircle className="h-4 w-4" aria-hidden /> Cancelar
        </Button>
      )}
    </div>
  );
}

/**
 * O painel lateral do encaminhamento (GET /encaminhamentos/:id). Montado pela tela enquanto aberto; `onMudou` avisa a
 * lista depois de agendar, registrar, cancelar ou imprimir a guia (o histórico ganha o evento).
 */
export function DetalheDoEncaminhamento({
  id,
  onFechar,
  onMudou,
  voltarFoco,
}: {
  id: string;
  onFechar: () => void;
  onMudou?: () => void;
  /** Para onde o foco vai ao fechar quando quem abriu saiu da tela (a linha que mudou de página). */
  voltarFoco?: () => HTMLElement | null | undefined;
}) {
  const session = useSession();
  const { data, dataHora } = useDataHora();
  const { imprimir, imprimindo } = useImpressao();
  const r = useApi<DetalheEncaminhamento>(`/encaminhamentos/${encodeURIComponent(id)}`);
  const e = r.data && r.data.id === id ? r.data : null;
  const [dialogo, setDialogo] = useState<Dialogo>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Quem abriu o painel (o protocolo da linha): o foco volta para ele ao fechar.
  const abriu = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (typeof document !== 'undefined') abriu.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);
  // O clique no aviso não fecha o painel; o Esc fecha antes o aviso que apareceu com ele aberto (o erro da impressão).
  const camada = useCamadaDosAvisos();
  // Os avisos sobem acima do rodapé das ações (Agendar, Imprimir, Acompanhar, Cancelar); o rodapé da gaveta não rola
  // com a página, e a rolagem dela não muda.
  const rodape = useFolgaDoRodape({ camada: true });

  const mudou = (novo?: DetalheEncaminhamento) => {
    if (novo) r.setData(novo);
    else void r.reload();
    onMudou?.();
  };
  async function imprimirGuia() {
    if (!e) return;
    if (await imprimir(`guia-${e.id}`, { caminho: caminhoDaGuia(e.id), corpo: null }, arquivoDaGuia(e.protocolo))) mudou();
  }
  const voltarAoPainel = () => titulo.current;

  return (
    <D.Root open onOpenChange={(o) => !o && onFechar()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-slate-900/30" />
        <D.Content
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col bg-white shadow-2xl"
          {...camada}
          onCloseAutoFocus={(ev) => {
            const alvo = focoDeVolta([abriu.current, voltarFoco?.()], document.body);
            if (alvo) {
              ev.preventDefault();
              alvo.focus();
            }
          }}
        >
          <div className="flex items-start gap-2 border-b border-slate-100 px-4 py-3">
            <div className="min-w-0 flex-1">
              <D.Title ref={titulo} tabIndex={-1} className="text-base font-semibold text-slate-900 focus:outline-none">
                {e ? tituloDoDetalhe(e) : 'Encaminhamento'}
              </D.Title>
              <D.Description className="text-sm text-slate-700">{e ? `${e.paciente.nome} · ${e.destino.nome}` : 'Carregando o encaminhamento'}</D.Description>
            </div>
            <D.Close className="rounded-md p-1 text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand-600" aria-label="Fechar o encaminhamento">
              <X className="h-5 w-5" aria-hidden />
            </D.Close>
          </div>
          {/* Os avisos que sobem pelo rodapé cobrem o fim do corpo: ele ganha o espaço, e o foco rola para cima deles. */}
          <div className="flex-1 overflow-y-auto px-4 py-4 [scroll-padding-bottom:var(--avisos-sobre-a-camada,0px)]">
            {r.error && !e ? (
              <Alert tone="error">
                {r.error}{' '}
                <Button variant="link" size="sm" onClick={() => void r.reload()}>
                  Tentar de novo
                </Button>
              </Alert>
            ) : !e ? (
              <Spinner label="Carregando o encaminhamento…" />
            ) : (
              <ConteudoDoDetalhe e={e} data={data} dataHora={dataHora} abreAtendimento={session.can('prontuario.ler', 'prontuario.evoluir')} unidadeId={session.me?.context.unitId} />
            )}
            <div aria-hidden style={{ height: 'var(--avisos-sobre-a-camada, 0px)' }} />
          </div>
          {e && (
            <div ref={rodape} className="border-t border-slate-100 px-4 py-3">
              <AcoesDoDetalhe
                e={e}
                imprimindo={imprimindo === `guia-${e.id}`}
                onAgendar={() => setDialogo({ tipo: 'agendar' })}
                onImprimir={() => void imprimirGuia()}
                onAcompanhar={() => setDialogo({ tipo: 'acompanhar' })}
                onCancelar={() => setDialogo({ tipo: 'cancelar' })}
              />
            </div>
          )}
          {e && dialogo?.tipo === 'agendar' && <AgendarEncaminhamentoDialog encaminhamento={e} voltarFoco={voltarAoPainel} onFechar={() => setDialogo(null)} onFeito={(res) => mudou(res.encaminhamento)} />}
          {e && dialogo?.tipo === 'acompanhar' && (
            <AcompanhamentoDialog encaminhamento={e} acoes={e.acoes.acompanhar} inicial={dialogo.inicial} voltarFoco={voltarAoPainel} onFechar={() => setDialogo(null)} onFeito={(d) => mudou(d)} />
          )}
          {e && dialogo?.tipo === 'cancelar' && <CancelarEncaminhamentoDialog encaminhamento={e} voltarFoco={voltarAoPainel} onFechar={() => setDialogo(null)} onFeito={(d) => mudou(d)} />}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
