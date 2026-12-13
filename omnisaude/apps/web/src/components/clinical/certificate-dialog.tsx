'use client';

import { normalizarCid } from '@omnisaude/shared';
import { FileCheck2, Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ATALHO_SALVAR, errosDoPedido } from '@/components/agenda/agenda-regras';
import { CidBusca } from '@/components/atendimento/cid-busca';
import { abrirJanelaDoDocumento, useImpressao } from '@/components/atendimento/documentos';
import { nomeDoPdf } from '@/components/atendimento/regras';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { SignDialog } from '@/components/signatures/sign-button';
import { useMyCertificate } from '@/components/signatures/use-signatures';

/** Os dias do atestado: de 1 a 365, só números. */
export function erroDosDias(dias: string): string | null {
  if (!dias.trim()) return 'Informe os dias de afastamento';
  if (!/^\d+$/.test(dias.trim())) return 'Só números (de 1 a 365)';
  const n = Number(dias);
  if (n < 1) return 'Ao menos 1 dia';
  if (n > 365) return 'Até 365 dias';
  return null;
}

/**
 * Atestado: o CID só é impresso com autorização expressa do paciente. Emitido, o PDF sai pelo servidor (os documentos do
 * atendimento: POST /atendimento/encounters/:id/documentos) para assinar à mão; quem tem certificado digital pode
 * assinar com ele.
 */
export function CertificateDialog({
  encounterId,
  encounterCode,
  open,
  onOpenChange,
  defaultDays,
  defaultCid,
  sexo,
  onIssued,
}: {
  encounterId: string;
  /** O número do atendimento (o nome do PDF). */
  encounterCode?: number;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  defaultDays?: number;
  defaultCid?: string;
  sexo?: 'M' | 'F';
  onIssued: () => void;
}) {
  const toast = useToast();
  const impressao = useImpressao();
  const [days, setDays] = useState(String(defaultDays ?? 1));
  const [cid, setCid] = useState<string | null>(normalizarCid(defaultCid));
  const [includeCid, setIncludeCid] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [tocado, setTocado] = useState(false);
  const [erros, setErros] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const myCertificate = useMyCertificate();
  const [signNoteId, setSignNoteId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (defaultDays) setDays(String(defaultDays));
    setCid(normalizarCid(defaultCid));
    setErros({ campos: {}, geral: null });
    setTocado(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultDays]);

  const erroDias = erros.campos.days ?? (tocado ? erroDosDias(days) : null);

  async function issue(mode: 'print' | 'digital' = 'print') {
    setTocado(true);
    if (erroDosDias(days)) {
      document.getElementById('cert-days')?.focus();
      return;
    }
    const digitado = (document.getElementById('cert-cid') as HTMLInputElement | null)?.value.trim();
    if (digitado && !cid) {
      setErros({ campos: { cid: 'Escolha um CID da lista ou apague o campo' }, geral: null });
      document.getElementById('cert-cid')?.focus();
      return;
    }
    // A aba do PDF abre já no clique (depois da emissão o navegador a bloquearia).
    const janela = mode === 'print' ? abrirJanelaDoDocumento() : null;
    setBusy(true);
    setErros({ campos: {}, geral: null });
    try {
      const r = await api.post<{ noteId: string }>(`/clinical/encounters/${encounterId}/certificate`, {
        days: Number(days),
        includeCid: includeCid && !!cid,
        ...(cid ? { cid } : {}),
        ...(text.trim() ? { text: text.trim() } : {}),
      });
      onOpenChange(false);
      onIssued();
      if (mode === 'digital') {
        toast.success('Atestado emitido; agora assine com o certificado');
        setSignNoteId(r.noteId);
      } else {
        toast.success('Atestado emitido e assinado');
        await impressao.imprimir(
          `ATESTADO:${r.noteId}`,
          { caminho: `/atendimento/encounters/${encodeURIComponent(encounterId)}/documentos`, corpo: { tipo: 'ATESTADO', registroId: r.noteId } },
          nomeDoPdf('ATESTADO', encounterCode ?? 'sem-numero'),
          janela,
        );
      }
    } catch (err) {
      janela?.close();
      setErros(errosDoPedido(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title="Emitir atestado"
        onSubmitShortcut={() => void issue('print')}
        fullScreenOnMobile
        footer={
          <>
            {myCertificate.certificate && (
              <Button variant="secondary" onClick={() => issue('digital')} loading={busy}>
                <FileCheck2 className="h-4 w-4" /> Emitir e assinar digitalmente
              </Button>
            )}
            <Button onClick={() => issue('print')} loading={busy} title={`Emitir e imprimir (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              <Printer className="h-4 w-4" /> Emitir e imprimir
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <RequiredLegend />
          {erros.geral && <Alert tone="error">{erros.geral}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Dias de afastamento" htmlFor="cert-days" required error={erroDias}>
              <Input
                id="cert-days"
                inputMode="numeric"
                maxLength={3}
                value={days}
                onChange={(e) => {
                  setDays(e.target.value.replace(/\D/g, '').slice(0, 3));
                  setTocado(true);
                }}
              />
            </Field>
            <CidBusca
              id="cert-cid"
              rotulo="CID-10 (opcional)"
              value={cid}
              onChange={(c) => {
                setCid(c);
                if (!c) setIncludeCid(false);
                setErros((e) => ({ ...e, campos: { ...e.campos, cid: '' } }));
              }}
              sexo={sexo}
              erro={erros.campos.cid || null}
            />
            <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="h-5 w-5" checked={includeCid && !!cid} disabled={!cid} onChange={(e) => setIncludeCid(e.target.checked)} />O paciente autoriza expressamente a inclusão do CID no atestado
            </label>
            <Field label="Texto (opcional)" htmlFor="cert-text" className="sm:col-span-2" hint="Em branco, usa o texto padrão." error={erros.campos.text}>
              <Textarea id="cert-text" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} rows={3} />
            </Field>
          </div>
        </div>
      </Dialog>
      {signNoteId && <SignDialog open onOpenChange={(o) => !o && setSignNoteId(null)} entityType="ClinicalNote" entityId={signNoteId} onSigned={() => setSignNoteId(null)} />}
    </>
  );
}
