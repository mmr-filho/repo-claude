'use client';

import type { ItemEncaminhamento, ListaEncaminhamentos } from '@omnisaude/shared';
import { Printer, Send } from 'lucide-react';
import { useRef, useState } from 'react';
import { useImpressao } from '@/components/atendimento/documentos';
import { RegulationPanel } from '@/components/clinical/regulation-panel';
import type { EncounterDetail } from '@/components/clinical/types';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Button } from '@/components/ui/button';
import { Alert, Spinner } from '@/components/ui/misc';
import { useApi } from '@/lib/hooks';
import { regulacaoLigada } from '@/lib/nav';
import { useSession } from '@/lib/session';
import { DetalheDoEncaminhamento } from './detalhe';
import { EncaminharDialog } from './encaminhar';
import { SeloDaPrioridade, SeloDaSituacao } from './lista';
import { arquivoDaGuia, caminhoDaGuia, consultaDoAtendimento, linhaDaMarcacao, motivoSemEncaminhar, rotuloCurtoDaVia } from './regras';

/**
 * A aba Encaminhamentos do atendimento (Fase 1, entrega 3). Contrato entre as etapas (docs/ATENDIMENTO.md, §Telas): a
 * tela do atendimento (TELAS-ATENDIMENTO) usa este componente com estas propriedades; o conteúdo é da etapa
 * TELAS-FLUXOS (os encaminhamentos do atendimento, Encaminhar e, com a regulação no atendimento, a solicitação à
 * regulação).
 */
export interface EncaminhamentosDoAtendimentoProps {
  encounter: EncounterDetail;
  /** O CID do registro que dá o motivo (cidParaEncaminhar) ou o principal, para pré-preencher. */
  cid: string | null;
  /** Avaliação e plano do último SOAP ou evolução assinado ou do rascunho de quem encaminha (resumoParaEncaminhar), para o motivo. */
  resumo: string | null;
  /** acoesDoAtendimento(...).encaminhar: falso esconde Encaminhar (o acadêmico, o atendimento fechado). */
  podeEncaminhar: boolean;
  /** Depois de encaminhar, cancelar ou marcar (o painel recarrega). */
  onChanged?: () => void;
}

/** Um encaminhamento do atendimento: o protocolo (abre o detalhe), o destino, a situação e a marcação; a guia do externo. */
function Cartao({ i, dataHora, imprimindo, onAbrir, onImprimir }: { i: ItemEncaminhamento; dataHora: (v: string) => string; imprimindo: boolean; onAbrir: () => void; onImprimir: () => void }) {
  const marcacao = linhaDaMarcacao(i, dataHora);
  return (
    <li className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            data-abre-encaminhamento
            onClick={onAbrir}
            aria-label={`Abrir o encaminhamento ${i.protocolo} para ${i.destino.nome}`}
            className="min-h-9 rounded text-left font-medium text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-600"
          >
            {i.destino.nome}
          </button>
          <p className="font-mono text-xs text-slate-700">
            {i.protocolo} · {rotuloCurtoDaVia(i.via)}
          </p>
        </div>
        <span className="flex flex-wrap items-center gap-1">
          <SeloDaPrioridade prioridade={i.prioridade} />
          <SeloDaSituacao exibida={i.exibida} />
        </span>
      </div>
      {marcacao && <p className="mt-1 text-sm text-slate-800">{marcacao}</p>}
      {i.acoes.imprimirGuia && (
        <Button variant="secondary" size="sm" className="mt-2" onClick={onImprimir} loading={imprimindo} aria-label={`Imprimir a guia do encaminhamento ${i.protocolo}`}>
          <Printer className="h-4 w-4" aria-hidden /> Imprimir a guia
        </Button>
      )}
    </li>
  );
}

export function EncaminhamentosDoAtendimento({ encounter, cid, resumo, podeEncaminhar, onChanged }: EncaminhamentosDoAtendimentoProps) {
  const session = useSession();
  const { dataHora } = useDataHora();
  const { imprimir, imprimindo } = useImpressao();
  const ler = session.can('encaminhamento.ler', 'encaminhamento.registrar');
  const r = useApi<ListaEncaminhamentos>(ler ? consultaDoAtendimento(encounter.id) : null, [encounter.id]);
  const [encaminhar, setEncaminhar] = useState(false);
  const [aberto, setAberto] = useState<string | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // A regulação própria (a demonstração): some com a chave regulacaoEnabled desligada (a UNIRG); quem só lê as
  // solicitações ou os leitos da rede continua vendo o painel, como antes.
  const regulacao = regulacaoLigada(session.me ?? {}) && session.can('regulacao.solicitar', 'regulacao.ler', 'leitos_rede.ler', 'leitos_rede.solicitar');
  const semEncaminhar = !podeEncaminhar && session.can('encaminhamento.registrar') ? motivoSemEncaminhar(encounter.status) : null;
  const itens = r.data?.itens ?? [];

  const mudou = () => {
    void r.reload();
    onChanged?.();
  };
  const voltarParaALista = () => titulo.current;

  return (
    <div className="flex flex-col gap-6">
      {(ler || podeEncaminhar) && (
        <section aria-labelledby="enc-atendimento-titulo" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="enc-atendimento-titulo" ref={titulo} tabIndex={-1} className="text-base font-semibold text-slate-900 focus:outline-none">
              Encaminhamentos deste atendimento
            </h2>
            {podeEncaminhar ? (
              <Button id="enc-novo" onClick={() => setEncaminhar(true)}>
                <Send className="h-4 w-4" aria-hidden /> Encaminhar
              </Button>
            ) : (
              semEncaminhar && (
                <span className="flex flex-col items-end gap-1">
                  <Button disabled aria-describedby="enc-novo-motivo">
                    <Send className="h-4 w-4" aria-hidden /> Encaminhar
                  </Button>
                  <span id="enc-novo-motivo" className="text-xs text-slate-700">
                    {semEncaminhar}
                  </span>
                </span>
              )
            )}
          </div>
          {!ler ? null : r.error && !r.data ? (
            <Alert tone="error">
              {r.error}{' '}
              <Button variant="link" size="sm" onClick={() => void r.reload()}>
                Tentar de novo
              </Button>
            </Alert>
          ) : !r.data ? (
            <Spinner label="Carregando os encaminhamentos…" />
          ) : itens.length === 0 ? (
            <p className="text-sm text-slate-700">
              Nenhum encaminhamento neste atendimento.
              {podeEncaminhar ? ' Encaminhar escolhe o destino: o interno marca na agenda da instituição; o externo sai com a guia de referência.' : ''}
            </p>
          ) : (
            <ul className="flex flex-col gap-2" aria-label="Encaminhamentos deste atendimento">
              {itens.map((i) => (
                <Cartao
                  key={i.id}
                  i={i}
                  dataHora={dataHora}
                  imprimindo={imprimindo === `guia-${i.id}`}
                  onAbrir={() => setAberto(i.id)}
                  onImprimir={() => void imprimir(`guia-${i.id}`, { caminho: caminhoDaGuia(i.id), corpo: null }, arquivoDaGuia(i.protocolo)).then((ok) => ok && void r.reload())}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {regulacao && (
        <section aria-labelledby="reg-atendimento-titulo" className="flex flex-col gap-3">
          <h2 id="reg-atendimento-titulo" className="text-base font-semibold text-slate-900">
            Regulação
          </h2>
          <RegulationPanel encounter={encounter} cid={cid} resumo={resumo} />
        </section>
      )}

      {!ler && !podeEncaminhar && !regulacao && <p className="text-sm text-slate-700">Seu perfil não vê os encaminhamentos nem a regulação.</p>}

      {encaminhar && (
        <EncaminharDialog
          atendimentoId={encounter.id}
          paciente={{ id: encounter.patientId, nome: encounter.patient.socialName || encounter.patient.name, sexo: encounter.patient.sex }}
          codigo={encounter.code ?? null}
          cid={cid}
          resumo={resumo}
          voltarFoco={voltarParaALista}
          onFechar={() => setEncaminhar(false)}
          onFeito={mudou}
        />
      )}
      {aberto && <DetalheDoEncaminhamento id={aberto} voltarFoco={voltarParaALista} onFechar={() => setAberto(null)} onMudou={mudou} />}
    </div>
  );
}
