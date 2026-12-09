'use client';

import { ENTIDADES_MIGRACAO, type DetalheMigracao, type EntidadeMigracao, type EntidadeMigracaoInfo, type ResumoMigracao } from '@omnisaude/shared';
import { Check, History } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, EmptyState } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/misc';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useDataHora } from '@/components/consolidacao/fuso';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useApi } from '@/lib/hooks';
import { EtapaArquivo, EtapaEntidade, EtapaMapeamento, EtapaModelo } from './etapas-envio';
import { EtapaAplicacao, EtapaConferencia, EtapaPrevia } from './etapas-resultado';
import { anuncioDaImportacao, emAndamento, encerrada, ETAPAS, etapaDaImportacao, etapasNavegaveis, fmtBytes, indiceDaEtapa, situacaoDaImportacao, type EtapaAssistente } from './regras';

/** Enquanto a importação trabalha no servidor, a tela a acompanha neste intervalo. */
const ACOMPANHAMENTO_MS = 2000;
/** Com alguma importação trabalhando, o histórico se atualiza neste intervalo. */
const RECARGA_HISTORICO_MS = 5000;

/**
 * Indicador das etapas do assistente: lista ordenada, a etapa atual com aria-current="step", as feitas com o sinal e
 * o texto "concluída" (não só a cor). As etapas que dá para abrir viram botão.
 */
export function IndicadorDeEtapas({ atual, navegaveis, onAbrir }: { atual: EtapaAssistente; navegaveis: EtapaAssistente[]; onAbrir: (e: EtapaAssistente) => void }) {
  const i = indiceDaEtapa(atual);
  return (
    // relative: o texto só para o leitor de tela (sr-only, posição absoluta) fica dentro da rolagem do indicador; sem
    // isso, o da última etapa alargava a página no celular.
    <nav aria-label="Etapas da migração" className="relative overflow-x-auto">
      <ol className="flex min-w-max items-start gap-1">
        {ETAPAS.map((e, k) => {
          const estado = k < i ? 'concluída' : k === i ? 'atual' : 'a fazer';
          const conteudo = (
            <>
              <span
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-semibold',
                  k < i && 'border-emerald-700 bg-emerald-700 text-white',
                  k === i && 'border-brand-700 bg-brand-700 text-white',
                  k > i && 'border-slate-300 bg-white text-slate-600',
                )}
                aria-hidden
              >
                {k < i ? <Check className="h-4 w-4" /> : k + 1}
              </span>
              <span className={cn('text-xs sm:text-sm', k === i ? 'font-semibold text-slate-900' : 'text-slate-600')}>
                {e.rotulo}
                <span className="sr-only">{`, etapa ${k + 1} de ${ETAPAS.length}, ${estado}`}</span>
              </span>
            </>
          );
          const abrir = navegaveis.includes(e.chave) && e.chave !== atual;
          return (
            <li key={e.chave} aria-current={k === i ? 'step' : undefined} className="flex items-start gap-1">
              {abrir ? (
                <button type="button" onClick={() => onAbrir(e.chave)} className="flex flex-col items-center gap-1 rounded-lg px-2 py-1 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand-600">
                  {conteudo}
                </button>
              ) : (
                <div className="flex flex-col items-center gap-1 px-2 py-1">{conteudo}</div>
              )}
              {k < ETAPAS.length - 1 && <span className={cn('mt-5 h-0.5 w-4 self-start rounded md:w-8', k < i ? 'bg-emerald-700' : 'bg-slate-200')} aria-hidden />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Histórico das importações (as 100 mais recentes); com alguma trabalhando, recarrega sozinho. */
function Historico({ lista, aberta, onAbrir }: { lista: ReturnType<typeof useApi<ResumoMigracao[]>>; aberta: string | null; onAbrir: (id: string) => void }) {
  const { dataHora } = useDataHora();
  const trabalhando = !!lista.data?.some(emAndamento);
  const recarregar = lista.reload;
  useEffect(() => {
    if (!trabalhando) return;
    const t = setInterval(() => void recarregar(), RECARGA_HISTORICO_MS);
    return () => clearInterval(t);
  }, [trabalhando, recarregar]);
  return (
    <Card>
      <CardHeader title="Histórico" description="As importações mais recentes, com quem enviou e aplicou. O arquivo é apagado depois de aplicado; a conferência fica." />
      {lista.loading && !lista.data ? (
        <Spinner />
      ) : lista.error ? (
        <CardBody>
          <Alert tone="error">{lista.error}</Alert>
        </CardBody>
      ) : !lista.data?.length ? (
        <EmptyState icon={<History className="h-8 w-8" />} title="Nenhuma importação ainda" description="Siga as etapas acima para importar o primeiro arquivo do sistema anterior." />
      ) : (
        <Table>
          <caption className="sr-only">Histórico das importações do legado</caption>
          <THead>
            <tr>
              <TH>Enviada em</TH>
              <TH>Arquivo</TH>
              <TH>Situação</TH>
              <TH className="text-right">Novos</TH>
              <TH className="text-right">Alterados</TH>
              <TH className="text-right">Recusados</TH>
              <TH aria-label="Ações" />
            </tr>
          </THead>
          <TBody>
            {lista.data.map((r) => {
              const s = situacaoDaImportacao(r);
              const c = r.resultado ?? r.contagens;
              return (
                <TR key={r.id} className={aberta === r.id ? 'bg-brand-50' : undefined}>
                  <TD className="whitespace-nowrap text-sm">
                    {dataHora(r.criadoEm)}
                    {r.criadoPor && <span className="block text-xs text-slate-600">{r.criadoPor}</span>}
                  </TD>
                  <TD className="min-w-40 text-sm">
                    <span className="break-all font-medium">{r.arquivo}</span>
                    <span className="block text-xs text-slate-600">
                      {ENTIDADES_MIGRACAO[r.entidade]?.rotulo ?? r.entidade} · {r.formato} · {fmtBytes(r.tamanhoBytes)}
                    </span>
                  </TD>
                  <TD className="min-w-40">
                    <Badge tone={s.tom}>{s.rotulo}</Badge>
                    {r.erro && !r.processamento && <span className="mt-1 block text-xs text-red-800">{r.erro.mensagem}</span>}
                    {r.concluidoEm && <span className="mt-1 block text-xs text-slate-600">Aplicada em {dataHora(r.concluidoEm)}</span>}
                    {encerrada(r) && r.descartadoEm && (
                      <span className="mt-1 block text-xs text-slate-600">
                        Encerrada em {dataHora(r.descartadoEm)}
                        {r.descartadoPor ? ` por ${r.descartadoPor}` : ''}: o que já tinha sido gravado ficou
                      </span>
                    )}
                  </TD>
                  <TD className="text-right tabular-nums">{c?.novos?.toLocaleString('pt-BR') ?? '—'}</TD>
                  <TD className="text-right tabular-nums">{c?.alterados?.toLocaleString('pt-BR') ?? '—'}</TD>
                  <TD className="text-right tabular-nums">{c?.recusados?.toLocaleString('pt-BR') ?? '—'}</TD>
                  <TD className="text-right">
                    <Button size="sm" variant="secondary" onClick={() => onAbrir(r.id)} aria-label={`Abrir a importação ${r.arquivo}`}>
                      Abrir
                    </Button>
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
    </Card>
  );
}

/**
 * Administração > Migração do legado: o assistente em etapas (entidade, modelo, arquivo, mapeamento, prévia, aplicação
 * e conferência) e o histórico. Permissão `migracao.importar` (só a gestão; a aba só aparece com ela). A prévia e a
 * aplicação rodam no servidor: a tela acompanha e pode ser fechada no meio, e a importação continua no histórico.
 */
export function MigracaoLegado() {
  const toast = useToast();
  const entidades = useApi<EntidadeMigracaoInfo[]>('/migracao/entidades');
  const historico = useApi<ResumoMigracao[]>('/migracao/importacoes');
  const [entidade, setEntidade] = useState<EntidadeMigracao>('PESSOAS');
  const [manual, setManual] = useState<EtapaAssistente>('ENTIDADE');
  const [imp, setImp] = useState<DetalheMigracao | null>(null);
  /** Mapeamento de novo com a prévia pronta (a pessoa voltou para mudar). */
  const [remapear, setRemapear] = useState(false);
  const [anuncio, setAnuncio] = useState('');
  const titulo = useRef<HTMLHeadingElement>(null);
  const primeira = useRef(true);
  const etapa: EtapaAssistente = remapear && imp?.status === 'PREVIA' ? 'MAPEAMENTO' : etapaDaImportacao(imp, manual);
  const info = entidades.data?.find((e) => e.entidade === (imp?.entidade ?? entidade)) ?? null;
  const recarregarHistorico = historico.reload;
  const recarregarEntidades = entidades.reload;

  // A etapa nova leva o foco ao título dela (o leitor de tela anuncia onde a pessoa está).
  useEffect(() => {
    if (primeira.current) {
      primeira.current = false;
      return;
    }
    titulo.current?.focus();
  }, [etapa]);

  // Uma importação aplicada libera as entidades que dependem dela (o aviso antes do envio vem da lista das entidades).
  const aplicada = imp?.status === 'APLICADA';
  useEffect(() => {
    if (aplicada) void recarregarEntidades();
  }, [aplicada, recarregarEntidades]);

  const situacao = imp ? `${imp.status}|${imp.processamento ? 1 : 0}|${imp.erro?.codigo ?? ''}|${imp.progresso?.processados ?? ''}` : '';
  useEffect(() => {
    if (imp) setAnuncio(anuncioDaImportacao(imp));
    // A frase muda com a situação, não com cada objeto novo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [situacao]);

  const abrir = useCallback(
    async (id: string) => {
      try {
        const d = await api.get<DetalheMigracao>(`/migracao/importacoes/${id}`);
        setRemapear(false);
        setImp(d);
        setEntidade(d.entidade);
        titulo.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      } catch (err) {
        toast.error(errorMessage(err));
      }
    },
    [toast],
  );

  // Acompanha a prévia ou a aplicação no servidor; quando termina, carrega o detalhe completo (com a prévia).
  const trabalhando = !!imp && emAndamento(imp);
  const idAtual = imp?.id ?? null;
  useEffect(() => {
    if (!trabalhando || !idAtual) return;
    let vivo = true;
    const t = setInterval(async () => {
      try {
        const d = await api.get<DetalheMigracao>(`/migracao/importacoes/${idAtual}?acompanhar=1`);
        if (!vivo) return;
        if (emAndamento(d)) setImp((x) => (x && x.id === d.id ? { ...d, previa: x.previa } : x));
        else {
          const completo = await api.get<DetalheMigracao>(`/migracao/importacoes/${idAtual}`);
          if (vivo) setImp(completo);
          void recarregarHistorico();
        }
      } catch {
        // Sem conexão por um instante: tenta no próximo intervalo.
      }
    }, ACOMPANHAMENTO_MS);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [trabalhando, idAtual, recarregarHistorico]);

  const atualizar = (d: DetalheMigracao | { id: string; status: 'PROCESSANDO' | 'APLICANDO' }) => {
    setRemapear(false);
    if ('arquivo' in d) setImp(d);
    // Resposta 202: a tela passa a acompanhar (o detalhe vem no próximo intervalo).
    else
      setImp((x) =>
        x && x.id === d.id ? { ...x, status: d.status, processamento: { etapa: d.status === 'PROCESSANDO' ? 'PREVIA' : 'APLICANDO', desde: new Date().toISOString(), atualizadoEm: new Date().toISOString() } } : x,
      );
    void recarregarHistorico();
  };

  const recomecar = () => {
    setImp(null);
    setRemapear(false);
    setManual('ARQUIVO');
  };

  const navegaveis = remapear ? ['MAPEAMENTO' as const, 'PREVIA' as const] : etapasNavegaveis(imp);
  const tituloDaEtapa: Record<EtapaAssistente, string> = {
    ENTIDADE: 'O que você vai importar',
    MODELO: 'Modelo do arquivo',
    ARQUIVO: 'Enviar o arquivo',
    MAPEAMENTO: 'Mapeamento das colunas',
    PREVIA: 'Prévia',
    APLICACAO: 'Aplicação',
    CONFERENCIA: 'Conferência de totais',
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardBody className="space-y-5">
          <IndicadorDeEtapas
            atual={etapa}
            navegaveis={navegaveis}
            onAbrir={(e) => {
              if (imp && imp.status !== 'DESCARTADA') setRemapear(e === 'MAPEAMENTO');
              else {
                if (imp) setImp(null);
                setManual(e);
              }
            }}
          />
          <div className="sr-only" role="status" aria-live="polite">
            {anuncio}
          </div>
          <div>
            <h2 ref={titulo} tabIndex={-1} className="scroll-mt-4 text-lg font-semibold text-slate-900 focus:outline-none">
              {tituloDaEtapa[etapa]}
              {imp && <span className="ml-2 align-middle text-sm font-normal text-slate-600">{imp.arquivo}</span>}
            </h2>
          </div>
          {entidades.error && <Alert tone="error">{entidades.error}</Alert>}
          {etapa === 'ENTIDADE' && <EtapaEntidade entidades={entidades.data ?? null} valor={entidade} onEscolher={setEntidade} onContinuar={() => setManual('MODELO')} />}
          {etapa === 'MODELO' && <EtapaModelo info={info} onVoltar={() => setManual('ENTIDADE')} onContinuar={() => setManual('ARQUIVO')} />}
          {etapa === 'ARQUIVO' && <EtapaArquivo entidade={entidade} info={info} descartada={imp?.status === 'DESCARTADA' ? imp : null} onVoltar={() => setManual('MODELO')} onRecebido={(d) => atualizar(d)} />}
          {etapa === 'MAPEAMENTO' && imp && info && (
            <EtapaMapeamento key={`${imp.id}-${remapear}`} imp={imp} colunas={info.colunas} onResposta={atualizar} onCancelarRemapear={remapear ? () => setRemapear(false) : undefined} onRecomecar={recomecar} />
          )}
          {etapa === 'PREVIA' && imp && <EtapaPrevia imp={imp} onResposta={atualizar} onRemapear={() => setRemapear(true)} onRecomecar={recomecar} />}
          {etapa === 'APLICACAO' && imp && <EtapaAplicacao imp={imp} onResposta={atualizar} />}
          {etapa === 'CONFERENCIA' && imp && <EtapaConferencia imp={imp} onAtualizada={(conferencia) => setImp({ ...imp, conferencia, confere: conferencia.totais.confere })} onRecomecar={recomecar} />}
        </CardBody>
      </Card>
      <Historico lista={historico} aberta={imp?.id ?? null} onAbrir={(id) => void abrir(id)} />
    </div>
  );
}
