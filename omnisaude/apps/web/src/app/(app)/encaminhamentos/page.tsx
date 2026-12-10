'use client';

import { localDateString, type DestinoDto, type ListaEncaminhamentos, type PrioridadeRegulacao, type ViaEncaminhamento } from '@omnisaude/shared';
import { ChevronLeft, ChevronRight, FileSymlink, SlidersHorizontal } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useDepoisDe, useTelaLarga } from '@/components/agenda/hooks';
import { useDataHora } from '@/components/consolidacao/fuso';
import { CatalogoDeDestinos } from '@/components/encaminhamentos/destinos';
import { DetalheDoEncaminhamento } from '@/components/encaminhamentos/detalhe';
import { ChipsDasSituacoes, TabelaDeEncaminhamentos } from '@/components/encaminhamentos/lista';
import {
  DIAS_DO_PERIODO_PADRAO,
  ORDEM_DAS_PRIORIDADES,
  anuncioDaLista,
  atalhoDaLista,
  consultaDaLista,
  errosDoPeriodo,
  filtroInicialDaLista,
  filtrosLigados,
  juntarDestinos,
  rotuloDaPrioridade,
  textoDoVazio,
  totalDePaginas,
  type FiltroDaLista,
  type Lado,
} from '@/components/encaminhamentos/regras';
import { Button } from '@/components/ui/button';
import { Card, CardBody, EmptyState, PageHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { cn } from '@/lib/cn';
import { useApi } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';

type Aba = Lado | 'DESTINOS';

/**
 * Encaminhamentos (docs/ATENDIMENTO.md, 8.4): os enviados pela unidade e os recebidos nas agendas dela, com a busca
 * (protocolo, nome ou CNS), o período (os últimos 30 dias ou o escolhido), os filtros rápidos pela situação com a
 * contagem, a via, o destino e a prioridade, paginados; o detalhe num painel lateral, com o acompanhamento do externo; e,
 * para a gestão (encaminhamento.destinos), o catálogo de destinos. Atalhos: `/` vai à busca; `Enter` abre a linha em foco.
 */
export default function EncaminhamentosPage() {
  const session = useSession();
  const { data, dataHora, fuso } = useDataHora();
  const larga = useTelaLarga(1024);
  const hoje = localDateString(new Date(), fuso);
  const podeVerLista = session.can('encaminhamento.ler', 'encaminhamento.registrar');
  const podeVerCatalogo = session.can('encaminhamento.destinos');
  const [aba, setAba] = useState<Aba>(podeVerLista ? 'ENVIADOS' : 'DESTINOS');
  const [f, setF] = useState<FiltroDaLista>(() => filtroInicialDaLista(hoje));
  const [busca, setBusca] = useState('');
  const texto = useDepoisDe(busca, 350);
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [aberto, setAberto] = useState<string | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const campoDaBusca = useRef<HTMLInputElement>(null);
  const tituloDaLista = useRef<HTMLHeadingElement>(null);

  const lado: Lado = aba === 'RECEBIDOS' ? 'RECEBIDOS' : 'ENVIADOS';
  const filtro: FiltroDaLista = { ...f, lado, texto };
  const erros = errosDoPeriodo(f);
  const caminho = podeVerLista && aba !== 'DESTINOS' ? consultaDaLista(filtro) : null;
  const r = useApi<ListaEncaminhamentos>(caminho);
  // Os destinos do filtro: os ativos e os desativados (os encaminhamentos antigos podem ser de um destino desativado).
  const ativos = useApi<DestinoDto[]>(podeVerLista ? '/encaminhamentos/destinos' : null);
  const desativados = useApi<DestinoDto[]>(podeVerLista ? '/encaminhamentos/destinos?ativos=false' : null);
  const destinos = useMemo(() => juntarDestinos(ativos.data, desativados.data), [ativos.data, desativados.data]);
  const lista = r.data;
  const paginas = lista ? totalDePaginas(lista.total, lista.porPagina) : 1;
  const ligados = filtrosLigados(f);

  // A busca nova volta para a primeira página.
  useEffect(() => {
    setF((x) => (x.pagina === 1 ? x : { ...x, pagina: 1 }));
  }, [texto]);

  const recarregar = () => {
    if (caminho) void r.reload();
  };
  // O interno agendado segue o agendamento (a chegada, a falta, a desmarcação): a agenda avisa as telas.
  useRealtime('agenda.alterada', recarregar);
  useEffect(() => {
    const aoVoltar = () => {
      if (document.visibilityState === 'visible' && caminho) void r.reload();
    };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => document.removeEventListener('visibilitychange', aoVoltar);
  }, [r.reload, caminho]);

  // `/` vai à busca (com o foco na tela, fora dos campos de texto e sem diálogo aberto).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const a = atalhoDaLista(
        { key: e.key, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, repeat: e.repeat, isComposing: e.isComposing, target: e.target },
        { dialogoAberto: !!document.querySelector('[role="dialog"], [role="alertdialog"]') },
      );
      if (a !== 'BUSCA' || !campoDaBusca.current || !(e.target instanceof Node) || !area.current?.contains(e.target)) return;
      e.preventDefault();
      campoDaBusca.current.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const mudar = (patch: Partial<FiltroDaLista>) => setF((x) => ({ ...x, ...patch, pagina: patch.pagina ?? 1 }));
  const limpar = () => {
    setBusca('');
    setF(filtroInicialDaLista(hoje));
  };
  const irParaPagina = (pagina: number) => {
    mudar({ pagina });
    setTimeout(() => tituloDaLista.current?.focus(), 0);
  };

  if (!podeVerLista && !podeVerCatalogo)
    return (
      <>
        <PageHeader title="Encaminhamentos" />
        <Alert tone="warn">Seu papel não tem acesso aos encaminhamentos.</Alert>
      </>
    );

  const abas = [
    ...(podeVerLista
      ? [
          { value: 'ENVIADOS', label: 'Enviados' },
          { value: 'RECEBIDOS', label: 'Recebidos' },
        ]
      : []),
    ...(podeVerCatalogo ? [{ value: 'DESTINOS', label: 'Destinos' }] : []),
  ];
  const legenda = lado === 'RECEBIDOS' ? 'Encaminhamentos recebidos nas agendas da unidade' : 'Encaminhamentos enviados pela unidade';
  const vazio = textoDoVazio(filtro);

  const listaDoLado = (
    <div className="flex flex-col gap-3">
      <Card>
        <CardBody className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field label="Buscar" htmlFor="enc-busca" hint="Protocolo (ENC-2026-000123 ou o número), nome ou CNS da pessoa (atalho: /)" className="flex-1">
              <Input ref={campoDaBusca} id="enc-busca" type="search" maxLength={100} value={busca} onChange={(e) => setBusca(e.target.value)} aria-keyshortcuts="/" />
            </Field>
            <Button variant="secondary" className="lg:hidden" aria-expanded={filtrosAbertos} aria-controls="enc-filtros" onClick={() => setFiltrosAbertos((v) => !v)}>
              <SlidersHorizontal className="h-4 w-4" aria-hidden /> Filtros{ligados ? ` (${ligados})` : ''}
            </Button>
          </div>
          <div id="enc-filtros" className={cn('grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5', !filtrosAbertos && 'max-lg:hidden')}>
            <Field label="Período" htmlFor="enc-periodo">
              <Select id="enc-periodo" value={f.periodo} onChange={(e) => mudar({ periodo: e.target.value as FiltroDaLista['periodo'] })}>
                <option value="PADRAO">Últimos {DIAS_DO_PERIODO_PADRAO} dias</option>
                <option value="ESCOLHIDO">Escolher as datas</option>
              </Select>
            </Field>
            {f.periodo === 'ESCOLHIDO' && (
              <>
                <Field label="De" htmlFor="enc-de" required error={erros.de}>
                  <Input id="enc-de" type="date" max={hoje} value={f.de} onChange={(e) => mudar({ de: e.target.value })} />
                </Field>
                <Field label="Até" htmlFor="enc-ate" required error={erros.ate}>
                  <Input id="enc-ate" type="date" max={hoje} value={f.ate} onChange={(e) => mudar({ ate: e.target.value })} />
                </Field>
              </>
            )}
            <Field label="Via" htmlFor="enc-via">
              <Select id="enc-via" value={f.via} onChange={(e) => mudar({ via: e.target.value as ViaEncaminhamento | '' })}>
                <option value="">Todas</option>
                <option value="INTERNO">Interno</option>
                <option value="EXTERNO">Externo</option>
              </Select>
            </Field>
            <Field label="Destino" htmlFor="enc-destino">
              <Select id="enc-destino" value={f.destinoId} onChange={(e) => mudar({ destinoId: e.target.value })}>
                <option value="">Todos</option>
                {destinos
                  .filter((d) => !f.via || d.via === f.via)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.nome}
                      {d.ativo ? '' : ' (desativado)'}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Prioridade" htmlFor="enc-prioridade">
              <Select id="enc-prioridade" value={f.prioridade} onChange={(e) => mudar({ prioridade: e.target.value as PrioridadeRegulacao | '' })}>
                <option value="">Todas</option>
                {ORDEM_DAS_PRIORIDADES.map((p) => (
                  <option key={p} value={p}>
                    {rotuloDaPrioridade(p)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </CardBody>
      </Card>

      <ChipsDasSituacoes valor={f.situacao} onChange={(situacao) => mudar({ situacao })} porSituacao={lista?.porSituacao ?? null} />

      <h2 ref={tituloDaLista} tabIndex={-1} className="sr-only">
        {legenda}
      </h2>
      <p className="sr-only" aria-live="polite">
        {lista && !r.loading ? anuncioDaLista(lista.total, lista.pagina, paginas) : ''}
      </p>

      {Object.keys(erros).length > 0 ? (
        <Alert tone="warn">Corrija o período para buscar.</Alert>
      ) : r.error && !lista ? (
        <Alert tone="error">
          {r.error}{' '}
          <Button variant="link" size="sm" onClick={recarregar}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !lista ? (
        <Spinner label="Carregando os encaminhamentos…" />
      ) : lista.itens.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-dashed border-slate-300 bg-white pb-6">
          <EmptyState icon={<FileSymlink className="h-8 w-8" aria-hidden />} title={vazio.titulo} description={vazio.descricao} />
          {vazio.limpar && (
            <Button variant="secondary" size="sm" onClick={limpar}>
              Limpar a busca e os filtros
            </Button>
          )}
        </div>
      ) : (
        <>
          {r.error && <Alert tone="error">{r.error}</Alert>}
          <div className={cn(r.loading && 'opacity-60')} aria-busy={r.loading || undefined}>
            <TabelaDeEncaminhamentos itens={lista.itens} larga={larga} lado={lado} data={data} dataHora={dataHora} onAbrir={(i) => setAberto(i.id)} />
          </div>
          {paginas > 1 && (
            <nav aria-label="Páginas" className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="secondary" size="sm" disabled={lista.pagina <= 1} onClick={() => irParaPagina(lista.pagina - 1)}>
                <ChevronLeft className="h-4 w-4" aria-hidden /> Anterior
              </Button>
              <span className="text-sm tabular-nums text-slate-800">
                Página {lista.pagina} de {paginas} · {lista.total} encaminhamentos
              </span>
              <Button variant="secondary" size="sm" disabled={lista.pagina >= paginas} onClick={() => irParaPagina(lista.pagina + 1)}>
                Próxima <ChevronRight className="h-4 w-4" aria-hidden />
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );

  return (
    <div ref={area} className="flex flex-col gap-4">
      <PageHeader title="Encaminhamentos" description={`${session.me?.context.unitName ?? ''} · o interno marca na agenda da instituição; o externo sai com a guia de referência e fica para acompanhar.`} />
      <Tabs
        value={aba}
        onValueChange={(v) => {
          setAba(v as Aba);
          setF((x) => ({ ...x, pagina: 1 }));
        }}
        aria-label="Encaminhamentos"
        tabs={abas}
      >
        {podeVerLista && (
          <>
            <TabPanel value="ENVIADOS">{aba === 'ENVIADOS' && listaDoLado}</TabPanel>
            <TabPanel value="RECEBIDOS">{aba === 'RECEBIDOS' && listaDoLado}</TabPanel>
          </>
        )}
        {podeVerCatalogo && (
          <TabPanel value="DESTINOS">
            <CatalogoDeDestinos />
          </TabPanel>
        )}
      </Tabs>

      {aberto && <DetalheDoEncaminhamento id={aberto} voltarFoco={() => tituloDaLista.current} onFechar={() => setAberto(null)} onMudou={recarregar} />}
    </div>
  );
}
