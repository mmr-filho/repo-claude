'use client';

import { localDateString, type ItemAtendimento, type ListaAtendimentos } from '@omnisaude/shared';
import { CalendarPlus, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useDepoisDe, useTelaLarga } from '@/components/agenda/hooks';
import { DataPassadaDialog } from '@/components/atendimento/data-passada';
import { AbasDeAtendimentos, ChipsDaSituacao, linkDoAtendimento, TabelaDeAtendimentos } from '@/components/atendimento/lista';
import { anuncioDaLista, consultaDaLista, erroDaData, FILTROS_RAPIDOS, filtroInicial, TAMANHO_MAXIMO_DA_BUSCA, totalDePaginas, type FiltroDaLista } from '@/components/atendimento/regras';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Button } from '@/components/ui/button';
import { EmptyState, PageHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { useApi, useInterval } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';

/** O tempo real da unidade (o acadêmico não o recebe: a lista dele atualiza ao voltar à aba e a cada 30 s). */
function TempoReal({ onEvento }: { onEvento: () => void }) {
  useRealtime('fila.atualizada', onEvento);
  return null;
}

/** O que a lista vazia diz, pelo filtro. */
function fraseDoVazio(f: FiltroDaLista, academico: boolean): { titulo: string; descricao: string } {
  if (f.texto.trim()) return { titulo: 'Nenhum atendimento encontrado', descricao: academico ? 'Confira o nome ou o número do atendimento.' : 'Confira o nome, o CNS, o CPF ou o número do atendimento.' };
  if (f.rapido !== 'TODOS') return { titulo: `Nenhum atendimento em "${FILTROS_RAPIDOS[f.rapido].rotulo}"`, descricao: 'Escolha outra situação ou "Todos".' };
  return {
    titulo: 'Nenhum atendimento neste dia',
    descricao: academico ? 'Aparecem aqui os atendimentos que você conduz e os que aguardam da sua profissão.' : 'Os atendimentos abrem na chegada da pessoa (recepção, acolhimento ou agenda).',
  };
}

export default function AtendimentosPage() {
  const session = useSession();
  const router = useRouter();
  const toast = useToast();
  const { data: formatarData, fuso } = useDataHora();
  const base = useId();
  const me = session.me;
  const academico = me?.context.role === 'ACADEMICO';
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  const [f, setF] = useState<FiltroDaLista>(() => filtroInicial(hoje));
  const [assumindo, setAssumindo] = useState<string | null>(null);
  const [dataPassada, setDataPassada] = useState(false);
  const larga = useTelaLarga(1024);
  const texto = useDepoisDe(f.texto, 400);
  const consulta = me ? consultaDaLista({ ...f, texto }, { usuarioId: me.user.id, academico }, hoje) : null;
  const r = useApi<ListaAtendimentos>(consulta);
  const lista = r.data;
  const paginas = lista ? totalDePaginas(lista.total, lista.porPagina) : 1;
  const erroData = erroDaData(f.data, hoje);
  const mudar = (patch: Partial<FiltroDaLista>) => setF((s) => ({ ...s, ...patch, pagina: patch.pagina ?? 1 }));

  // Atualiza a cada 30 s e ao voltar à aba (o tempo real vale para quem não é acadêmico).
  useInterval(() => consulta && void r.reload(), 30_000);
  const recarregar = useRef(r.reload);
  recarregar.current = r.reload;
  useEffect(() => {
    const onVisivel = () => document.visibilityState === 'visible' && void recarregar.current();
    document.addEventListener('visibilitychange', onVisivel);
    return () => document.removeEventListener('visibilitychange', onVisivel);
  }, []);

  async function assumir(i: ItemAtendimento) {
    setAssumindo(i.id);
    try {
      await api.post(`/clinical/encounters/${encodeURIComponent(i.id)}/start`);
      router.push(linkDoAtendimento(i.id));
    } catch (err) {
      toast.error(errorMessage(err));
      void r.reload();
    } finally {
      setAssumindo(null);
    }
  }

  const vazio = fraseDoVazio(f, academico);
  const podeDataPassada = !academico && session.can('atendimento.data_passada');
  return (
    <div className="flex flex-col gap-4">
      {!academico && <TempoReal onEvento={() => void r.reload()} />}
      <PageHeader
        title="Atendimentos"
        description={me?.context.unitName}
        actions={
          <>
            {podeDataPassada && (
              <Button variant="secondary" onClick={() => setDataPassada(true)}>
                <CalendarPlus className="h-4 w-4" aria-hidden /> Registrar atendimento de outro dia
              </Button>
            )}
            <Button variant="secondary" onClick={() => void r.reload()} loading={r.loading && !!lista}>
              <RefreshCw className="h-4 w-4" aria-hidden /> Atualizar
            </Button>
          </>
        }
      />
      <AbasDeAtendimentos ativa="lista" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[12rem_minmax(0,1fr)_auto] lg:items-end">
        <Field label="Dia" htmlFor={`${base}-dia`} error={erroData}>
          <Input id={`${base}-dia`} type="date" max={hoje} value={f.data} onChange={(e) => mudar({ data: e.target.value })} />
        </Field>
        <Field label="Buscar" htmlFor={`${base}-texto`} hint={academico ? 'Nome ou número do atendimento' : 'Nome, CNS, CPF ou número do atendimento'}>
          <Input id={`${base}-texto`} type="search" value={f.texto} onChange={(e) => mudar({ texto: e.target.value })} maxLength={TAMANHO_MAXIMO_DA_BUSCA} autoComplete="off" />
        </Field>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:col-span-2 lg:col-span-1 lg:pb-2">
          <label className="flex min-h-11 items-center gap-2 text-sm text-slate-800">
            <input type="checkbox" className="h-5 w-5" checked={f.anteriores} onChange={(e) => mudar({ anteriores: e.target.checked })} />
            Abertos de dias anteriores
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm text-slate-800">
            <input type="checkbox" className="h-5 w-5" checked={f.meus} onChange={(e) => mudar({ meus: e.target.checked })} />
            Meus
            <span className="sr-only">{academico ? ' (os que você conduz)' : ' (os de que você é o responsável)'}</span>
          </label>
        </div>
      </div>
      <ChipsDaSituacao valor={f.rapido} onChange={(rapido) => mudar({ rapido })} porSituacao={lista?.porSituacao ?? null} />
      <p className="text-sm text-slate-700" aria-live="polite">
        {!consulta ? (erroData ? 'Corrija o dia para buscar.' : '') : lista ? anuncioDaLista(lista.total, lista.pagina, paginas) : ''}
      </p>
      {!consulta ? null : r.error ? (
        <Alert tone="error">
          {r.error}{' '}
          <Button variant="link" size="sm" onClick={() => void r.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !lista ? (
        <Spinner label="Carregando os atendimentos…" />
      ) : lista.itens.length === 0 ? (
        <EmptyState title={vazio.titulo} description={vazio.descricao} />
      ) : (
        <TabelaDeAtendimentos itens={lista.itens} larga={larga} fuso={fuso} data={formatarData} academico={academico} onAssumir={assumir} assumindo={assumindo} />
      )}
      {consulta && lista && paginas > 1 && (
        <nav className="flex flex-wrap items-center justify-between gap-2" aria-label="Páginas dos atendimentos">
          <Button variant="secondary" size="sm" disabled={f.pagina <= 1} onClick={() => mudar({ pagina: f.pagina - 1 })}>
            Anterior
          </Button>
          <span className="text-sm text-slate-700">
            Página {lista.pagina} de {paginas}
          </span>
          <Button variant="secondary" size="sm" disabled={f.pagina >= paginas} onClick={() => mudar({ pagina: f.pagina + 1 })}>
            Seguinte
          </Button>
        </nav>
      )}
      {dataPassada && me && (
        <DataPassadaDialog
          hoje={hoje}
          cbo={me.context.cbo ?? ''}
          onFechar={() => setDataPassada(false)}
          onCriado={(p) => {
            setDataPassada(false);
            router.push(linkDoAtendimento(p.id));
          }}
        />
      )}
    </div>
  );
}
