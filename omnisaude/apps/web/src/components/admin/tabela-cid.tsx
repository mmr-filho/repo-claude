'use client';

import type { ResultadoCargaCid, SituacaoTabelaCid } from '@omnisaude/shared';
import { Upload } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { cabecalhosDaCargaCid, validarArquivoCid } from '@/components/atendimento/regras';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';

const n = (x: number) => x.toLocaleString('pt-BR');

/**
 * Administração > CID-10 (parametros.gerir): a tabela carregada (as contagens, quando, quem, o arquivo e o sha256) e a
 * carga do arquivo oficial do DATASUS (CID10CSV.ZIP), com o resultado (novas, alteradas, removidas). Repetir o mesmo
 * arquivo não muda nada. Sem a tabela, a busca do CID por nome não funciona e os campos aceitam o código digitado.
 */
export function TabelaCidAdmin() {
  const toast = useToast();
  const base = useId();
  const { dataHora } = useDataHora();
  const situacao = useApi<SituacaoTabelaCid>('/atendimento/cid/situacao');
  const campo = useRef<HTMLInputElement>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [tentou, setTentou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erroServidor, setErroServidor] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoCargaCid | null>(null);
  const erro = erroServidor ?? (tentou || arquivo ? validarArquivoCid(arquivo) : null);
  const s = situacao.data;

  async function enviar() {
    setTentou(true);
    setErroServidor(null);
    if (validarArquivoCid(arquivo)) return campo.current?.focus();
    setEnviando(true);
    try {
      const r = await api.post<ResultadoCargaCid>('/atendimento/cid/carga', arquivo!, { raw: true, headers: cabecalhosDaCargaCid(arquivo!.name) });
      setResultado(r);
      toast.success('Tabela CID-10 carregada');
      setArquivo(null);
      setTentou(false);
      if (campo.current) campo.current.value = '';
      void situacao.reload();
    } catch (err) {
      setErroServidor(errorMessage(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader title="Tabela carregada" description="A CID-10 oficial do DATASUS: a busca do CID por nome no atendimento, no encaminhamento e no faturamento." />
        <CardBody>
          {situacao.error && !s ? (
            <Alert tone="error">
              {situacao.error}{' '}
              <Button variant="link" size="sm" onClick={() => void situacao.reload()}>
                Tentar de novo
              </Button>
            </Alert>
          ) : !s ? (
            <Spinner label="Carregando a situação da tabela…" />
          ) : !s.carregada ? (
            <Alert tone="warn" title="Tabela CID-10 não carregada">
              Sem ela, os campos do CID aceitam só o código digitado (sem a busca por nome). Envie o arquivo do DATASUS abaixo.
            </Alert>
          ) : (
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-slate-700">Categorias</dt>
                <dd className="font-medium tabular-nums text-slate-900">{n(s.categorias)}</dd>
              </div>
              <div>
                <dt className="text-slate-700">Subcategorias</dt>
                <dd className="font-medium tabular-nums text-slate-900">{n(s.subcategorias)}</dd>
              </div>
              <div>
                <dt className="text-slate-700">Carregada em</dt>
                <dd className="text-slate-900">
                  {dataHora(s.carregadaEm)}
                  {s.carregadaPor ? ` por ${s.carregadaPor.nome}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-slate-700">Arquivo</dt>
                <dd className="break-all text-slate-900">{s.arquivo ?? '—'}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-slate-700">SHA-256</dt>
                <dd className="break-all font-mono text-xs text-slate-900">{s.sha256 ?? '—'}</dd>
              </div>
            </dl>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Carregar o arquivo do DATASUS" description="O CID10CSV.ZIP (com CID-10-CATEGORIAS.CSV e CID-10-SUBCATEGORIAS.CSV), baixado do site do DATASUS. Substitui a tabela de uma vez." />
        <CardBody className="flex flex-col gap-3">
          {erroServidor && <Alert tone="error">{erroServidor}</Alert>}
          <Field label="Arquivo CID10CSV.ZIP" htmlFor={`${base}-arquivo`} required error={erro} hint="Até 10 MB">
            <input
              ref={campo}
              id={`${base}-arquivo`}
              type="file"
              accept=".zip,application/zip"
              aria-describedby={erro ? `${base}-arquivo-erro` : `${base}-arquivo-dica`}
              aria-invalid={erro ? true : undefined}
              aria-required
              className="block w-full text-sm text-slate-800 file:mr-3 file:min-h-10 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-200"
              onChange={(e) => {
                setArquivo(e.target.files?.[0] ?? null);
                setErroServidor(null);
                setResultado(null);
              }}
            />
          </Field>
          <Button className="self-start" onClick={enviar} loading={enviando}>
            <Upload className="h-4 w-4" aria-hidden /> Carregar a tabela
          </Button>
          <div aria-live="polite">
            {resultado && (
              <Alert tone="success" title="Tabela carregada">
                {n(resultado.categorias)} categorias e {n(resultado.subcategorias)} subcategorias: {n(resultado.novas)} novas, {n(resultado.alteradas)} alteradas e {n(resultado.removidas)} removidas. SHA-256{' '}
                <span className="break-all font-mono text-xs">{resultado.sha256}</span>.
              </Alert>
            )}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
