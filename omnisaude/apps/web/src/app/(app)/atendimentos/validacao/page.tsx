'use client';

import type { FilaPreceptoria, ItemFilaPreceptoria } from '@omnisaude/shared';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useTelaLarga } from '@/components/agenda/hooks';
import { AbasDeAtendimentos } from '@/components/atendimento/lista';
import { andarNaFila, atalhoDaFila, focoDaFila, proximoDepoisDeSair, type FocoDaFila } from '@/components/atendimento/regras';
import { ConferenciaDoRegistro, type SaidaDaFila } from '@/components/atendimento/validacao';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, EmptyState, PageHeader } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { useApi, useInterval } from '@/lib/hooks';

function ItemDaFila({ i, atual, onAbrir, dataHora }: { i: ItemFilaPreceptoria; atual: boolean; onAbrir?: () => void; dataHora: (v: string) => string }) {
  const conteudo = (
    <>
      <span className="block font-medium text-slate-900">{i.paciente.nome}</span>
      <span className="block text-xs text-slate-700">
        nº {i.atendimento.codigo} · {i.academico.nome}
      </span>
      <span className="block text-xs text-slate-700">desde {dataHora(i.desde)}</span>
    </>
  );
  if (!onAbrir)
    return (
      <div className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
        {conteudo}
        {i.registro.comentarioDevolucao && <span className="mt-1 block text-xs text-slate-800">Comentário: {i.registro.comentarioDevolucao}</span>}
      </div>
    );
  return (
    <button
      type="button"
      id={`fila-${i.registro.id}`}
      onClick={onAbrir}
      aria-current={atual ? 'true' : undefined}
      className={cn(
        'block min-h-11 w-full rounded-lg border px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-brand-600',
        atual ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white hover:bg-slate-50',
      )}
    >
      {conteudo}
    </button>
  );
}

/**
 * A fila do preceptor: os registros dos acadêmicos aguardando (o mais antigo primeiro) e os devolvidos. Ao abrir um, a
 * conferência (editar, devolver, validar e assinar); depois de cada ação, o próximo. Atalhos com o foco na fila: J e K
 * (o próximo e o anterior), D (devolver) e Ctrl+Enter (validar e assinar).
 */
function Validacao() {
  const toast = useToast();
  const { dataHora } = useDataHora();
  const pedido = useSearchParams().get('registro');
  const fila = useApi<FilaPreceptoria>('/atendimento/preceptoria/fila');
  const [saidos, setSaidos] = useState<Set<string>>(new Set());
  const [atual, setAtual] = useState<string | null>(pedido);
  const [aviso, setAviso] = useState<string | null>(null);
  const [foco, setFoco] = useState<FocoDaFila | null>(null);
  const larga = useTelaLarga(1024);
  const acoes = useRef<{ validar: () => void; devolver: () => void } | null>(null);
  const conferencia = useRef<HTMLDivElement>(null);
  useInterval(() => void fila.reload(), 60_000);

  const aguardando = (fila.data?.aguardando ?? []).filter((i) => !saidos.has(i.registro.id));
  const devolvidos = fila.data?.devolvidos ?? [];
  const ids = aguardando.map((i) => i.registro.id);
  const item = aguardando.find((i) => i.registro.id === atual) ?? null;

  // Sem escolha (ou com a do link que não está mais na fila), o primeiro que aguarda no computador; no celular, a lista.
  useEffect(() => {
    if (!fila.data) return;
    if (atual && ids.includes(atual)) return;
    if (atual && pedido === atual && !ids.includes(atual)) setAviso('Este registro já foi conferido');
    setAtual(larga ? (ids[0] ?? null) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fila.data, larga]);

  // O foco vai depois da renderização, com a fila já sem o registro que saiu (antes ia para ele, ainda na tela, que sumia
  // em seguida e deixava o foco no começo da página).
  useEffect(() => {
    if (!foco) return;
    setFoco(null);
    (foco.alvo === 'conferencia' ? conferencia.current : document.getElementById(foco.alvo === 'item' ? `fila-${foco.id}` : 'fila-aguardando'))?.focus();
  }, [foco]);

  /**
   * Abre o registro (ou fecha a conferência: a fila acabou depois de validar ou devolver, ou "Voltar à fila" no celular).
   * `restantes` é a fila de depois da saída (focoDaFila).
   */
  function abrir(id: string | null, restantes: readonly string[] = ids) {
    setFoco(focoDaFila(id, atual, restantes));
    setAtual(id);
    setAviso(null);
  }

  function saiu(s: SaidaDaFila) {
    const proximo = proximoDepoisDeSair(ids, s.registroId);
    const restantes = ids.filter((x) => x !== s.registroId);
    setSaidos((x) => new Set(x).add(s.registroId));
    if (s.como === 'JA_CONFERIDO') setAviso(s.mensagem);
    else {
      setAviso(null);
      toast.success(s.mensagem);
    }
    abrir(proximo, restantes);
    void fila.reload();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.defaultPrevented) return;
    const a = atalhoDaFila(
      { key: e.key, code: e.code, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, repeat: e.repeat, isComposing: e.nativeEvent.isComposing, target: e.target },
      { dialogoAberto: !!document.querySelector('[role="dialog"], [role="alertdialog"]') },
    );
    if (!a) return;
    if (a === 'PROXIMO' || a === 'ANTERIOR') {
      e.preventDefault();
      const id = andarNaFila(ids, atual, a === 'PROXIMO' ? 1 : -1);
      setAtual(id);
      setAviso(null);
      if (id) setTimeout(() => document.getElementById(`fila-${id}`)?.focus(), 0);
      return;
    }
    if (!acoes.current) return;
    e.preventDefault();
    if (a === 'DEVOLVER') acoes.current.devolver();
    else acoes.current.validar();
  }

  const habilitado = fila.data?.preceptorHabilitado ?? true;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Validação"
        description="Os registros dos acadêmicos que você confere e assina"
        actions={
          <Button variant="secondary" onClick={() => void fila.reload()} loading={fila.loading && !!fila.data}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Atualizar
          </Button>
        }
      />
      <AbasDeAtendimentos ativa="validacao" aguardando={fila.data ? aguardando.length : null} />
      <p className="sr-only" aria-live="polite">
        {aviso ?? (fila.data ? `${aguardando.length} ${aguardando.length === 1 ? 'registro aguardando' : 'registros aguardando'}.` : '')}
      </p>
      {aviso && <Alert tone="info">{aviso}</Alert>}
      {fila.error && !fila.data ? (
        <Alert tone="error">
          {fila.error}{' '}
          <Button variant="link" size="sm" onClick={() => void fila.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !fila.data ? (
        <Spinner label="Carregando a fila…" />
      ) : !habilitado ? (
        <Alert tone="warn" title="Sem habilitação de preceptor">
          Você não está habilitado como preceptor nesta unidade. A gestão habilita em Administração &gt; Preceptoria.
        </Alert>
      ) : (
        // Os atalhos de uma tecla (J, K, D) valem com o foco nesta área (WCAG 2.1.4).
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]" onKeyDown={onKeyDown}>
          {(larga || !item) && (
            <div className="flex flex-col gap-4">
              <section aria-labelledby="fila-aguardando">
                <h2 id="fila-aguardando" tabIndex={-1} className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800 focus-visible:outline-2 focus-visible:outline-brand-600">
                  Aguardando <Badge tone="violet">{aguardando.length}</Badge>
                </h2>
                {aguardando.length === 0 ? (
                  <EmptyState title="Nenhum registro aguardando" description="Quando um acadêmico enviar um registro para você, ele aparece aqui." />
                ) : (
                  <ul className="flex flex-col gap-2" aria-label="Registros aguardando (J e K andam na fila)">
                    {aguardando.map((i) => (
                      <li key={i.registro.id}>
                        <ItemDaFila i={i} atual={i.registro.id === atual} onAbrir={() => abrir(i.registro.id)} dataHora={dataHora} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              {devolvidos.length > 0 && (
                <section aria-labelledby="fila-devolvidos">
                  <h2 id="fila-devolvidos" className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800">
                    Devolvidos, aguardando o acadêmico <Badge tone="slate">{devolvidos.length}</Badge>
                  </h2>
                  <ul className="flex flex-col gap-2">
                    {devolvidos.map((i) => (
                      <li key={i.registro.id}>
                        <ItemDaFila i={i} atual={false} dataHora={dataHora} />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
          {item && (
            <Card>
              <CardBody>
                <div ref={conferencia} tabIndex={-1} className="flex flex-col gap-3 outline-none">
                  {!larga && (
                    <Button variant="ghost" size="sm" className="self-start" onClick={() => abrir(null)}>
                      <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar à fila
                    </Button>
                  )}
                  <ConferenciaDoRegistro key={item.registro.id} item={item} onSaiu={saiu} acoes={acoes} />
                  <p className="text-xs text-slate-700">Atalhos: J e K andam na fila, D devolve e Ctrl+Enter valida e assina.</p>
                </div>
              </CardBody>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

export default function ValidacaoPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Validacao />
    </Suspense>
  );
}
