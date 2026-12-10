'use client';

import { type DocumentoDisponivel, type DocumentosDoAtendimento, type PedidoDocumento } from '@omnisaude/shared';
import { FileDown, Printer } from 'lucide-react';
import { useState } from 'react';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage, saveBlob } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { nomeDoPdf, rotaDoDocumento, rotuloDoTipoDeDocumento } from './regras';

/** A aba do documento, aberta no clique (o navegador só deixa abrir no gesto da pessoa); null se ele não abriu. */
export function abrirJanelaDoDocumento(): Window | null {
  try {
    const janela = window.open('', '_blank');
    if (janela) janela.document.body.textContent = 'Gerando o documento…';
    return janela;
  } catch {
    return null;
  }
}

/**
 * O PDF do servidor (sem certificado digital, com a linha da assinatura à mão): a aba nova abre no clique e recebe o PDF
 * quando ele chega; se o navegador não abriu a aba, o PDF é baixado. Cada impressão vai para a trilha de auditoria, por
 * isso só no clique.
 */
export function useImpressao() {
  const toast = useToast();
  const [imprimindo, setImprimindo] = useState<string | null>(null);
  /**
   * `janelaAberta`: a aba que a tela abriu no clique antes de outro pedido (o atestado é emitido e depois impresso);
   * sem ela, a aba abre aqui.
   */
  async function imprimir(chave: string, rota: { caminho: string; corpo: PedidoDocumento | null }, arquivo: string, janelaAberta?: Window | null): Promise<boolean> {
    const janela = janelaAberta === undefined ? abrirJanelaDoDocumento() : janelaAberta;
    setImprimindo(chave);
    try {
      const { blob, fileName } = await api.download(rota.caminho, { method: 'POST', body: rota.corpo ?? {} });
      if (janela && !janela.closed) {
        const url = URL.createObjectURL(blob);
        janela.location.href = url;
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        toast.success('Documento aberto em outra aba: imprima por lá.');
      } else {
        saveBlob(blob, fileName ?? arquivo);
        toast.info('O navegador não abriu outra aba: o PDF foi baixado.');
      }
      return true;
    } catch (err) {
      janela?.close();
      toast.error(errorMessage(err));
      return false;
    } finally {
      setImprimindo(null);
    }
  }
  return { imprimir, imprimindo };
}

/** O PDF assinado com o certificado (GET /signatures/:id/pdf), ao lado da impressão para assinar à mão. */
async function baixarAssinado(id: string, arquivo: string) {
  const { blob, fileName } = await api.download(`/signatures/${encodeURIComponent(id)}/pdf`);
  saveBlob(blob, fileName ?? arquivo);
}

function Documento({
  d,
  atendimentoId,
  codigo,
  imprimindo,
  onImprimir,
}: {
  d: DocumentoDisponivel;
  atendimentoId: string;
  codigo: number;
  imprimindo: string | null;
  onImprimir: (chave: string, rota: NonNullable<ReturnType<typeof rotaDoDocumento>>, arquivo: string) => void;
}) {
  const toast = useToast();
  const [acompanhante, setAcompanhante] = useState('');
  const [baixando, setBaixando] = useState(false);
  const chave = `${d.tipo}:${d.referenciaId ?? ''}`;
  const rota = rotaDoDocumento(atendimentoId, d, { acompanhante });
  const idBase = `doc-${d.tipo.toLowerCase()}-${(d.referenciaId ?? 'x').slice(0, 8)}`;
  return (
    <li className="rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium text-slate-900">
            {d.rotulo || rotuloDoTipoDeDocumento(d.tipo)}
            {d.vias ? <span className="ml-2 font-normal text-slate-700">· {d.vias === 1 ? '1 via' : `${d.vias} vias`}</span> : null}
          </p>
          {d.descricao && <p className="text-slate-700">{d.descricao}</p>}
          {!d.disponivel && d.motivo && <p className="mt-1 text-slate-700">Não disponível: {d.motivo}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {d.assinaturaDigitalId && (
            <Button
              size="sm"
              variant="secondary"
              loading={baixando}
              aria-label={`PDF assinado: ${d.rotulo || rotuloDoTipoDeDocumento(d.tipo)}`}
              onClick={async () => {
                setBaixando(true);
                try {
                  await baixarAssinado(d.assinaturaDigitalId!, nomeDoPdf(d.tipo, codigo).replace('.pdf', '-assinado.pdf'));
                } catch (err) {
                  toast.error(errorMessage(err));
                } finally {
                  setBaixando(false);
                }
              }}
            >
              <FileDown className="h-4 w-4" aria-hidden /> PDF assinado
            </Button>
          )}
          <Button
            size="sm"
            disabled={!d.disponivel || !rota}
            title={!d.disponivel ? (d.motivo ?? undefined) : undefined}
            aria-label={`Imprimir ${d.rotulo || rotuloDoTipoDeDocumento(d.tipo)}`}
            loading={imprimindo === chave}
            onClick={() => rota && onImprimir(chave, rota, nomeDoPdf(d.tipo, codigo))}
          >
            <Printer className="h-4 w-4" aria-hidden /> Imprimir
          </Button>
        </div>
      </div>
      {d.itensFora && d.itensFora.length > 0 && (
        <Alert tone="warn" className="mt-2" title="Fora deste PDF (notificação de receita ou formulário próprio)">
          <ul className="list-inside list-disc">
            {d.itensFora.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Alert>
      )}
      {d.tipo === 'COMPROVANTE' && d.disponivel && (
        <Field label="Acompanhante (opcional)" htmlFor={`${idBase}-acompanhante`} hint="O nome de quem acompanhou, para o comprovante dele." className="mt-2 max-w-sm">
          <Input id={`${idBase}-acompanhante`} value={acompanhante} maxLength={120} autoComplete="off" onChange={(e) => setAcompanhante(e.target.value)} />
        </Field>
      )}
    </li>
  );
}

/**
 * Documentos do atendimento (GET /atendimento/encounters/:id/documentos): cada um com Imprimir, o motivo do que não vale,
 * os itens fora da receita, o PDF assinado quando houver e as impressões já feitas.
 */
export function DocumentosDialog({ atendimentoId, codigo, onFechar }: { atendimentoId: string; codigo: number; onFechar: () => void }) {
  const docs = useApi<DocumentosDoAtendimento>(`/atendimento/encounters/${encodeURIComponent(atendimentoId)}/documentos`);
  const { imprimir, imprimindo } = useImpressao();
  const { dataHora } = useDataHora();
  const d = docs.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()} title="Documentos para imprimir" description="PDF sem certificado digital, com o espaço da assinatura e do carimbo." size="lg" fullScreenOnMobile>
      {docs.error ? (
        <Alert tone="error">
          {docs.error}{' '}
          <Button variant="link" size="sm" onClick={() => void docs.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !d ? (
        <Spinner label="Carregando os documentos…" />
      ) : (
        <div className="flex flex-col gap-4">
          {d.disponiveis.length === 0 ? (
            <p className="text-sm text-slate-700">Nada para imprimir neste atendimento ainda: a receita sai depois da prescrição, o pedido de exames depois do pedido e o atestado depois de emitido.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {d.disponiveis.map((x) => (
                <Documento
                  key={`${x.tipo}:${x.referenciaId ?? ''}`}
                  d={x}
                  atendimentoId={atendimentoId}
                  codigo={codigo}
                  imprimindo={imprimindo}
                  onImprimir={(chave, rota, arquivo) => void imprimir(chave, rota, arquivo).then((ok) => ok && void docs.reload())}
                />
              ))}
            </ul>
          )}
          <section aria-labelledby="docs-impressos">
            <h3 id="docs-impressos" className="mb-1 text-sm font-semibold text-slate-800">
              Impressões já feitas
            </h3>
            {d.impressos.length === 0 ? (
              <p className="text-sm text-slate-700">Nenhuma ainda.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm text-slate-800">
                {d.impressos.map((i) => (
                  <li key={`${i.tipo}-${i.em}-${i.sha256}`} className="flex flex-wrap items-center gap-2">
                    <Badge tone="slate">{rotuloDoTipoDeDocumento(i.tipo)}</Badge>
                    {dataHora(i.em)} · {i.por.nome}
                    <span className="font-mono text-xs text-slate-600" title={`SHA-256 ${i.sha256}`}>
                      {i.sha256.slice(0, 12)}…
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}
