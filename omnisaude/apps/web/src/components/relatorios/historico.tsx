'use client';

import { fonteDoCatalogo, formatarData, type ExecucaoRelatorio, type FonteDesligada, type HistoricoRelatorios } from '@omnisaude/shared/relatorios';
import { RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useAtrasado } from './controles';
import { acaoDaExecucao, comoRepetir, erroDoRelatorio, ROTULOS_ORIGEM, situacaoDaExecucao, type PodeRelatorios, type Repeticao } from './relatorios-regras';
import { BotaoOcupavel } from './resultado';

/**
 * Histórico do próprio usuário (execuções e downloads, do mais novo para o mais antigo), com busca no título e
 * "Repetir": abre o relatório pronto (com o período usado), o modelo ou a especificação no construtor. A execução de uma
 * fonte que a instituição desligou (`desligadas`, do catálogo) fica na lista com o motivo, sem "Repetir".
 */
export function PainelHistorico({
  aberto,
  onFechar,
  pode,
  desligadas,
  onRepetir,
}: {
  aberto: boolean;
  onFechar: () => void;
  pode: PodeRelatorios;
  desligadas?: readonly FonteDesligada[];
  onRepetir: (e: ExecucaoRelatorio, r: Repeticao) => void;
}) {
  const { dataHora } = useDataHora();
  const [busca, setBusca] = useState('');
  const termo = useAtrasado(busca.trim().slice(0, 100), 350);
  const [itens, setItens] = useState<ExecucaoRelatorio[]>([]);
  const [pagina, setPagina] = useState(1);
  const [temMais, setTemMais] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const seq = useRef(0);
  // Depois do "Repetir", a vista que abre põe o foco nela (o título do construtor, o do relatório pronto ou o do modelo):
  // o diálogo fecha sem devolver o foco ao botão Histórico (o Radix devolve depois que a vista já focou).
  const repetiu = useRef(false);
  useEffect(() => {
    if (aberto) repetiu.current = false;
  }, [aberto]);

  const carregar = async (n: number) => {
    const minha = ++seq.current;
    setCarregando(true);
    setErro(null);
    try {
      const consulta = new URLSearchParams({ ...(termo ? { busca: termo } : {}), pagina: String(n) });
      const r = await api.get<HistoricoRelatorios>(`/relatorios/historico?${consulta}`);
      if (minha !== seq.current) return;
      setItens((atual) => (n === 1 ? r.itens : [...atual, ...r.itens]));
      setPagina(r.pagina);
      setTemMais(r.temMais);
    } catch (err) {
      if (minha === seq.current) setErro(erroDoRelatorio(err).mensagem);
    } finally {
      if (minha === seq.current) setCarregando(false);
    }
  };

  useEffect(() => {
    if (aberto) void carregar(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, termo]);

  const anuncio = carregando
    ? 'Carregando o histórico…'
    : erro
      ? ''
      : itens.length === 0
        ? 'Nenhuma execução encontrada.'
        : `${itens.length === 1 ? '1 execução' : `${itens.length} execuções`}${temMais ? ', há mais abaixo' : ''}.`;

  return (
    <Dialog
      open={aberto}
      onOpenChange={(v) => !v && onFechar()}
      title="Histórico de relatórios"
      description="Os relatórios que você gerou e baixou, do mais novo para o mais antigo."
      size="xl"
      focoAoFechar={() => (repetiu.current && document.activeElement instanceof HTMLElement ? document.activeElement : null)}
    >
      <div className="flex flex-col gap-4">
        <Field label="Buscar no histórico" htmlFor="historico-busca" hint="Pelo título do relatório">
          <Input id="historico-busca" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} autoComplete="off" />
        </Field>
        <p className="sr-only" role="status" aria-live="polite">
          {anuncio}
        </p>
        {erro && <Alert tone="error">{erro}</Alert>}
        {carregando && itens.length === 0 ? (
          <Spinner label="Carregando o histórico…" />
        ) : !erro && itens.length === 0 ? (
          <EmptyState title={termo ? 'Nenhuma execução com esse título' : 'Nenhum relatório gerado ainda'} description={termo ? 'Confira a grafia.' : 'Os relatórios que você gerar ou baixar aparecem aqui.'} />
        ) : (
          <ul className="flex flex-col divide-y divide-slate-100 rounded-lg border border-slate-200" aria-label="Execuções">
            {itens.map((e) => {
              const repetir = comoRepetir(e, pode, desligadas);
              return (
                <li key={e.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="break-words font-medium text-slate-900">{e.titulo}</p>
                    <p className="text-sm text-slate-700">
                      {dataHora(e.em)} · {acaoDaExecucao(e)}
                      {e.periodo && ` · ${e.periodo.de === e.periodo.ate ? formatarData(e.periodo.de) : `${formatarData(e.periodo.de)} a ${formatarData(e.periodo.ate)}`}`}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      <Badge>{ROTULOS_ORIGEM[e.origem]}</Badge>
                      {/* A fonte pelo nome de agora: o título guardado pode trazer o nome que a fonte tinha antes. */}
                      <span className="text-slate-700">Fonte: {fonteDoCatalogo(e.fonte)?.rotulo ?? e.fonte}</span>
                      <span className={e.ok ? 'text-slate-700' : 'font-medium text-red-700'}>{situacaoDaExecucao(e)}</span>
                    </div>
                  </div>
                  {repetir.tipo === 'nenhuma' ? (
                    <p className="text-xs text-slate-600 sm:max-w-56 sm:text-right">{repetir.motivo}</p>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="shrink-0"
                      onClick={() => {
                        repetiu.current = true;
                        onRepetir(e, repetir);
                      }}
                      aria-label={`Repetir ${e.titulo}, de ${dataHora(e.em)}`}
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden /> Repetir
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {temMais && (
          <div>
            <BotaoOcupavel variant="secondary" ocupado={carregando} onClick={() => void carregar(pagina + 1)}>
              Carregar mais
            </BotaoOcupavel>
          </div>
        )}
      </div>
    </Dialog>
  );
}
