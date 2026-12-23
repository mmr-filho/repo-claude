'use client';

import { conferirArquivoDoLogotipo, LOGOTIPO_RELATORIOS, resumoDoLogotipo, type LogotipoInstituicao, type RespostaLogotipo, type TipoLogotipo } from '@omnisaude/shared/relatorios';
import { Trash2, Upload } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';

export const AJUDA_DO_LOGOTIPO = `PNG ou JPEG, até ${Math.ceil(LOGOTIPO_RELATORIOS.bytes / 1024)} KB e até ${LOGOTIPO_RELATORIOS.ladoMaximo} pixels no lado maior. Prefira o PNG com fundo transparente, mais largo que alto.`;
export const SEM_LOGOTIPO = 'Sem logotipo: o cabeçalho do PDF sai só com o nome da instituição.';
export const SEM_ARQUIVO = 'Escolha o arquivo do logotipo.';

/** O arquivo em base64, em pedaços (o `String.fromCharCode` de 300 KB de uma vez passaria do limite de argumentos). */
export function base64DosBytes(bytes: Uint8Array): string {
  let binario = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binario);
}

/** "PNG · 480 × 160 pixels · 42 KB · enviado em 18/12/2026 10:32 por Fulana". */
export function descricaoDoLogotipo(l: LogotipoInstituicao, dataHora: (v: string) => string): string {
  return `${resumoDoLogotipo(l)} · enviado em ${dataHora(l.atualizadoEm)}${l.atualizadoPor?.nome ? ` por ${l.atualizadoPor.nome}` : ''}`;
}

/** O arquivo escolhido, conferido como a API confere primeiro (o tipo pela assinatura e o tamanho), com as mesmas mensagens. */
export async function lerArquivoDoLogotipo(arquivo: File | null | undefined): Promise<{ ok: true; tipo: TipoLogotipo; bytes: Uint8Array } | { ok: false; erro: string }> {
  if (!arquivo) return { ok: false, erro: SEM_ARQUIVO };
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  const c = conferirArquivoDoLogotipo(bytes);
  return c.ok ? { ok: true, tipo: c.tipo, bytes } : c;
}

/**
 * Administração > Instituição (parametros.gerir): o logotipo que sai no cabeçalho do PDF dos relatórios
 * (docs/RELATORIOS.md, decisão 104). A prévia mostra a imagem no quadro em que ela sai no PDF (110 × 32 pt, aqui em
 * dobro); o envio troca o que houver e a remoção pede confirmação. A API confere de novo o arquivo (também os pixels e
 * se o PDF abre a imagem) e responde com o logotipo gravado.
 */
export function LogotipoAdmin() {
  const toast = useToast();
  const base = useId();
  const { dataHora } = useDataHora();
  const { data, error, loading, reload, setData } = useApi<RespostaLogotipo>('/admin/logo');
  const campo = useRef<HTMLInputElement>(null);
  const [erroDoArquivo, setErroDoArquivo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [removendo, setRemovendo] = useState(false);
  const [erroAoRemover, setErroAoRemover] = useState<string | null>(null);
  const logotipo = data?.logotipo ?? null;

  async function conferir(arquivo: File | null | undefined) {
    const lido = await lerArquivoDoLogotipo(arquivo);
    setErroDoArquivo(lido.ok || !arquivo ? null : lido.erro);
  }

  async function enviar() {
    const lido = await lerArquivoDoLogotipo(campo.current?.files?.[0]);
    if (!lido.ok) {
      setErroDoArquivo(lido.erro);
      return campo.current?.focus();
    }
    setEnviando(true);
    setErroDoArquivo(null);
    try {
      const r = await api.put<RespostaLogotipo>('/admin/logo', { tipo: lido.tipo, conteudoBase64: base64DosBytes(lido.bytes) });
      setData(r);
      if (campo.current) campo.current.value = '';
      toast.success('Logotipo salvo. Os próximos PDFs dos relatórios já saem com ele.');
    } catch (err) {
      setErroDoArquivo(errorMessage(err));
      campo.current?.focus();
    } finally {
      setEnviando(false);
    }
  }

  async function remover() {
    setRemovendo(true);
    setErroAoRemover(null);
    try {
      setData(await api.delete<RespostaLogotipo>('/admin/logo'));
      setConfirmar(false);
      toast.success('Logotipo removido.');
    } catch (err) {
      setErroAoRemover(errorMessage(err));
    } finally {
      setRemovendo(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Logotipo dos relatórios" description="Sai no canto esquerdo do cabeçalho de todas as páginas dos PDFs dos relatórios (os prontos e os personalizados)." />
      <CardBody className="flex flex-col gap-4">
        {error && !data ? (
          <Alert tone="error">
            {error}{' '}
            <Button variant="link" size="sm" onClick={() => void reload()}>
              Tentar de novo
            </Button>
          </Alert>
        ) : loading && !data ? (
          <Spinner label="Carregando o logotipo…" />
        ) : logotipo ? (
          <figure className="flex flex-col gap-2">
            {/*
             * O quadro do PDF (110 × 32 pt) em dobro: a imagem no maior tamanho que cabe, sem deformar, no canto de
             * cima, e sem girar pela orientação do EXIF (a da foto de celular), que o navegador segue e o PDF não: o
             * PDF desenha a imagem como veio, na largura e na altura do arquivo (as do resumo abaixo).
             */}
            <div className="box-content h-16 w-[220px] overflow-hidden rounded border border-dashed border-slate-300 bg-white">
              <img src={`data:${logotipo.tipo};base64,${logotipo.conteudoBase64}`} alt="Logotipo atual da instituição" className="h-full w-full object-contain object-left-top" style={{ imageOrientation: 'none' }} />
            </div>
            <figcaption className="text-sm text-slate-600">{descricaoDoLogotipo(logotipo, dataHora)}</figcaption>
          </figure>
        ) : (
          <p className="text-sm text-slate-600">{SEM_LOGOTIPO}</p>
        )}
        <Field label="Arquivo do logotipo" htmlFor={`${base}-arquivo`} error={erroDoArquivo} hint={AJUDA_DO_LOGOTIPO}>
          <input
            ref={campo}
            id={`${base}-arquivo`}
            type="file"
            accept={LOGOTIPO_RELATORIOS.tipos.join(',')}
            aria-describedby={erroDoArquivo ? `${base}-arquivo-erro` : `${base}-arquivo-dica`}
            aria-invalid={erroDoArquivo ? true : undefined}
            className="block w-full text-sm text-slate-800 file:mr-3 file:min-h-10 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-200"
            onChange={(e) => void conferir(e.target.files?.[0])}
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void enviar()} loading={enviando} disabled={!data}>
            <Upload className="h-4 w-4" aria-hidden /> {logotipo ? 'Trocar logotipo' : 'Enviar logotipo'}
          </Button>
          {logotipo && (
            <Button
              variant="secondary"
              onClick={() => {
                setErroAoRemover(null);
                setConfirmar(true);
              }}
            >
              <Trash2 className="h-4 w-4" aria-hidden /> Remover
            </Button>
          )}
        </div>
      </CardBody>
      <Dialog
        open={confirmar}
        size="sm"
        onOpenChange={(o) => !o && setConfirmar(false)}
        title="Remover o logotipo?"
        description="Os próximos PDFs saem só com o nome da instituição."
        // Removido, o botão Remover some: o foco vai para o campo do arquivo.
        returnFocusFallback={() => campo.current}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmar(false)}>
              Cancelar
            </Button>
            <Button variant="danger" loading={removendo} onClick={() => void remover()}>
              Remover
            </Button>
          </>
        }
      >
        {erroAoRemover ? <Alert tone="error">{erroAoRemover}</Alert> : <p className="text-sm text-slate-600">Os PDFs já baixados não mudam.</p>}
      </Dialog>
    </Card>
  );
}
