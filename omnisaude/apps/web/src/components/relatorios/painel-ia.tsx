'use client';

import type { FonteCatalogo, RespostaMontarIa } from '@omnisaude/shared/relatorios';
import { ChevronDown, CircleCheck, CircleHelp, ShieldAlert, Sparkles, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  anuncioDaResposta,
  anuncioDoErro,
  AVISO_PRIVACIDADE_TELA,
  avisoDaMascara,
  contadorDoPedido,
  erroDaIa,
  erroDoPedido,
  exemplosDePedido,
  notaDasMascaras,
  pedidoLongo,
  pedidoParaEnviar,
  pendenciaAberta,
  type DisponibilidadeDoPainel,
  type ErroIa,
  type LimitesDoPedido,
  type PendenciaNaTela,
} from './ia-regras';
import { BotaoOcupavel } from './resultado';

/** Id do campo do pedido (o construtor aberto pelo "Montar com a IA" leva o foco até ele). */
export const ID_DO_PEDIDO_IA = 'ia-pedido';

/** A resposta na tela: preencheu o construtor, espera a confirmação (o construtor tinha mudanças) ou ficou só no painel. */
type Resultado = { resposta: RespostaMontarIa; estado: 'aplicada' | 'confirmar' | 'mantida' };

const FOCO_NA_CAIXA = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600';

/**
 * Painel "Montar com a IA" do construtor (entrega 6): o pedido em português, com o aviso de não escrever nomes de pacientes,
 * o contador, o aviso do que vai trocado por marcador e os exemplos; o progresso com "Cancelar" (a resposta pode levar
 * dezenas de segundos); e a resposta: o título sugerido, a explicação e as pendências (com o lugar delas no construtor),
 * o motivo do fora do escopo, a pergunta do esclarecer ou a recusa da API com o que fazer. A região viva anuncia o começo,
 * a espera longa, a resposta e o cancelamento; o foco vai à resposta e, no cancelamento, volta ao pedido.
 */
export function PainelIa({
  painel,
  limites,
  fuso,
  fontes,
  aberto,
  onAlternar,
  sujo,
  onMontado,
  pendencias,
  onIrPara,
  onManual,
}: {
  painel: Extract<DisponibilidadeDoPainel, { visivel: true }>;
  limites?: LimitesDoPedido;
  /** Fuso da instituição (a hora do limite de pedidos, quando a API não a escreveu). */
  fuso?: string;
  /** As fontes do papel (os exemplos são só os delas). */
  fontes: readonly Pick<FonteCatalogo, 'chave' | 'rotulo'>[];
  aberto: boolean;
  onAlternar: () => void;
  /** O construtor tem mudanças que a pessoa fez: a resposta espera a confirmação para trocar. */
  sujo: boolean;
  /** Preenche o construtor com a resposta "montado". */
  onMontado: (r: RespostaMontarIa) => void;
  /** As pendências da resposta aplicada, no lugar delas no construtor de agora. */
  pendencias: readonly PendenciaNaTela[];
  onIrPara: (p: PendenciaNaTela) => void;
  /** "Montar à mão": leva aos campos do construtor. */
  onManual: () => void;
}) {
  const base = useId();
  const ids = { corpo: `${base}-corpo`, aviso: `${base}-aviso`, contador: `${base}-contador`, erro: `${base}-erro`, mascara: `${base}-mascara`, exemplos: `${base}-exemplos`, caixa: `${base}-caixa` };
  const [texto, setTexto] = useState('');
  const [erroDoCampo, setErroDoCampo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [erro, setErro] = useState<ErroIa | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [anuncio, setAnuncio] = useState('');
  const campo = useRef<HTMLTextAreaElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const controle = useRef<AbortController | null>(null);
  const seq = useRef(0);
  // As props de agora na hora da resposta, que chega dezenas de segundos depois do clique (a pessoa pode ter mexido no construtor).
  const atual = useRef({ sujo, onMontado });
  useEffect(() => {
    atual.current = { sujo, onMontado };
  });
  // O foco vai à resposta (ou ao erro) depois do render que a mostra.
  const [focoNaCaixa, setFocoNaCaixa] = useState(0);
  useEffect(() => {
    if (focoNaCaixa) caixa.current?.focus();
  }, [focoNaCaixa]);
  // Sair do construtor no meio do pedido para de esperar a resposta.
  useEffect(() => () => controle.current?.abort(), []);
  // Os segundos de espera, na tela; o leitor de tela ouve o começo e, aos 30 segundos, que continua.
  useEffect(() => {
    if (!enviando) return;
    const inicio = Date.now();
    setSegundos(0);
    const relogio = setInterval(() => setSegundos(Math.floor((Date.now() - inicio) / 1000)), 1000);
    const ainda = setTimeout(() => setAnuncio('Ainda montando o relatório com a IA.'), 30_000);
    return () => {
      clearInterval(relogio);
      clearTimeout(ainda);
    };
  }, [enviando]);

  const ativo = painel.ativo;
  const mascara = useMemo(() => avisoDaMascara(texto), [texto]);
  const exemplos = useMemo(() => exemplosDePedido(fontes), [fontes]);
  const longo = pedidoLongo(texto, limites);
  const mensagemDoCampo = erroDoCampo ?? (longo ? erroDoPedido(texto, limites) : null);
  const focarNaCaixa = () => setFocoNaCaixa((n) => n + 1);

  const montar = async () => {
    if (enviando || !ativo) return;
    const problema = erroDoPedido(texto, limites);
    if (problema) {
      setErroDoCampo(problema);
      campo.current?.focus();
      return;
    }
    setErroDoCampo(null);
    const minha = ++seq.current;
    const c = new AbortController();
    controle.current = c;
    setEnviando(true);
    setErro(null);
    setResultado(null);
    setAnuncio('Montando o relatório com a IA. Pode levar até um minuto e meio.');
    try {
      const r = await api.post<RespostaMontarIa>('/relatorios/ia/montar', { pedido: pedidoParaEnviar(texto) }, { signal: c.signal });
      if (minha !== seq.current) return;
      if (r.situacao === 'montado' && r.especificacao) {
        const trocar = !atual.current.sujo;
        if (trocar) atual.current.onMontado(r);
        setResultado({ resposta: r, estado: trocar ? 'aplicada' : 'confirmar' });
        setAnuncio(anuncioDaResposta(r, trocar));
      } else {
        setResultado({ resposta: r, estado: 'mantida' });
        setAnuncio(anuncioDaResposta(r, false));
      }
      focarNaCaixa();
    } catch (err) {
      if (minha !== seq.current || (err instanceof Error && err.name === 'AbortError')) return;
      const e = erroDaIa(err, { fuso });
      setErro(e);
      setAnuncio(anuncioDoErro(e));
      focarNaCaixa();
    } finally {
      if (minha === seq.current) {
        setEnviando(false);
        controle.current = null;
      }
    }
  };
  /** Para de esperar a resposta (o pedido que já chegou à API conta no limite) e devolve o foco ao pedido. */
  const cancelar = () => {
    seq.current++;
    controle.current?.abort();
    controle.current = null;
    setEnviando(false);
    setAnuncio('Pedido à IA cancelado. O construtor não mudou.');
    campo.current?.focus();
  };
  const substituir = () => {
    if (!resultado) return;
    onMontado(resultado.resposta);
    setResultado({ ...resultado, estado: 'aplicada' });
    setAnuncio(anuncioDaResposta(resultado.resposta, true));
    focarNaCaixa();
  };
  const manter = () => {
    if (!resultado) return;
    setResultado({ ...resultado, estado: 'mantida' });
    setAnuncio('O construtor ficou como estava.');
    focarNaCaixa();
  };
  const noFimDoPedido = () =>
    setTimeout(() => {
      const el = campo.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 0);
  const usarExemplo = (exemplo: string) => {
    setTexto(exemplo);
    setErroDoCampo(null);
    noFimDoPedido();
  };

  const r = resultado?.resposta ?? null;
  const estadoDaResposta = resultado?.estado ?? null;
  const notaDaMascara = r ? notaDasMascaras(r.mascaras) : null;
  const abertas = pendencias.filter(pendenciaAberta).length;
  const caixaDaMascara = r && notaDaMascara && (
    <div className="mt-3 flex flex-col gap-1 text-slate-700">
      <p className="flex items-start gap-1.5">
        <ShieldAlert className="mt-px h-4 w-4 shrink-0 text-slate-600" aria-hidden />
        {notaDaMascara}
      </p>
      <details>
        <summary className="w-fit cursor-pointer rounded text-brand-700 underline underline-offset-2 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
          Ver o pedido como foi para a IA
        </summary>
        <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-slate-100 px-3 py-2 text-slate-800">{r.pedidoEnviado}</p>
      </details>
    </div>
  );

  return (
    <Card
      className="min-w-0 border-violet-200"
      onKeyDown={(e) => {
        // Esc cancela a espera de qualquer ponto do painel (o pedido, os botões e o cabeçalho).
        if (e.key === 'Escape' && enviando) {
          e.preventDefault();
          cancelar();
        }
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Sparkles className="h-5 w-5 shrink-0 text-violet-700" aria-hidden /> Montar com a IA
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">Descreva o relatório em português: a IA preenche o construtor, e você confere tudo antes de gerar.</p>
          {enviando && !aberto && <p className="mt-1 text-sm font-medium text-violet-800">Montando o relatório… {segundos} s</p>}
        </div>
        {ativo && (
          <Button variant="ghost" size="sm" aria-expanded={aberto} aria-controls={ids.corpo} aria-label={aberto ? 'Esconder o painel da IA' : 'Mostrar o painel da IA'} onClick={onAlternar}>
            {aberto ? 'Esconder' : 'Mostrar'} <ChevronDown className={cn('h-4 w-4 transition-transform', aberto && 'rotate-180')} aria-hidden />
          </Button>
        )}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {anuncio}
      </p>
      <div id={ids.corpo} hidden={ativo && !aberto}>
        <div className="flex min-w-0 flex-col gap-4 border-t border-slate-100 px-5 py-4">
          {!ativo && <Alert tone="warn">{painel.mensagem}</Alert>}
          <form
            noValidate
            className="flex min-w-0 flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void montar();
            }}
          >
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={ID_DO_PEDIDO_IA} className="text-sm font-medium text-slate-700">
                Descreva o relatório
              </label>
              <Textarea
                ref={campo}
                id={ID_DO_PEDIDO_IA}
                rows={3}
                value={texto}
                disabled={!ativo}
                placeholder="Ex.: agendamentos do mês passado por profissional, com as faltas"
                aria-invalid={mensagemDoCampo ? true : undefined}
                aria-describedby={[mensagemDoCampo ? ids.erro : null, ids.aviso, mascara ? ids.mascara : null, ids.contador].filter(Boolean).join(' ')}
                className="disabled:bg-slate-100"
                onChange={(e) => {
                  setTexto(e.target.value);
                  if (erroDoCampo) setErroDoCampo(erroDoPedido(e.target.value, limites));
                }}
                onKeyDown={(e) => {
                  // Ctrl+Enter (ou Cmd+Enter) monta; o Enter sozinho quebra a linha.
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    void montar();
                  }
                }}
              />
              {mensagemDoCampo && (
                <p id={ids.erro} className="text-xs font-medium text-red-700">
                  {mensagemDoCampo}
                </p>
              )}
              <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <p id={ids.aviso} className="flex items-start gap-1.5 text-xs text-slate-700">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-slate-600" aria-hidden />
                  {AVISO_PRIVACIDADE_TELA}
                </p>
                <p id={ids.contador} className={cn('shrink-0 text-xs tabular-nums', longo ? 'font-medium text-red-700' : 'text-slate-600')}>
                  {contadorDoPedido(texto, limites)}
                </p>
              </div>
              {mascara && (
                <p id={ids.mascara} className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <TriangleAlert className="mt-px h-4 w-4 shrink-0 text-amber-700" aria-hidden />
                  {mascara}
                </p>
              )}
            </div>
            {ativo && exemplos.length > 0 && (
              <div className="flex min-w-0 flex-col gap-1.5">
                <p id={ids.exemplos} className="text-xs font-medium text-slate-700">
                  Exemplos (escolha um para preencher o campo):
                </p>
                <ul aria-labelledby={ids.exemplos} className="flex flex-wrap gap-2">
                  {exemplos.map((exemplo) => (
                    <li key={exemplo} className="min-w-0">
                      <button
                        type="button"
                        disabled={enviando}
                        onClick={() => usarExemplo(exemplo)}
                        className="min-h-9 rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-left text-sm text-violet-900 hover:bg-violet-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60"
                      >
                        {exemplo}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <BotaoOcupavel type="submit" ocupado={enviando} disabled={!ativo}>
                {!enviando && <Sparkles className="h-4 w-4" aria-hidden />} Montar com a IA
              </BotaoOcupavel>
              {enviando && (
                <Button variant="secondary" onClick={cancelar}>
                  Cancelar
                </Button>
              )}
            </div>
            {enviando && (
              <p className="text-sm text-slate-700">
                Montando o relatório com a IA… <span className="tabular-nums">{segundos} s</span>. Costuma levar alguns segundos e pode chegar a um minuto e meio.
              </p>
            )}
          </form>

          {erro && (
            <div ref={caixa} role="group" tabIndex={-1} aria-labelledby={ids.caixa} className={cn('rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900', FOCO_NA_CAIXA)}>
              <p id={ids.caixa} className="flex items-center gap-2 font-semibold">
                <TriangleAlert className="h-4 w-4 shrink-0 text-red-700" aria-hidden /> {erro.titulo}
              </p>
              <p className="mt-1 break-words">{erro.mensagem}</p>
              {erro.erros.length > 0 && (
                <>
                  <p className="mt-2 font-medium">O que a conferência apontou na última tentativa:</p>
                  <ul className="mt-1 list-disc break-words pl-5">
                    {erro.erros.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                </>
              )}
              {erro.acao && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {erro.acao === 'tentar' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        // O botão sai da tela com o erro: o foco vai antes ao pedido, para não se perder.
                        campo.current?.focus();
                        void montar();
                      }}
                    >
                      Tentar de novo
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" onClick={onManual}>
                    Montar à mão
                  </Button>
                </div>
              )}
            </div>
          )}

          {r && estadoDaResposta === 'aplicada' && (
            <div ref={caixa} role="group" tabIndex={-1} aria-labelledby={ids.caixa} className={cn('rounded-lg border border-emerald-200 bg-white px-4 py-3 text-sm text-slate-800', FOCO_NA_CAIXA)}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p id={ids.caixa} className="flex items-center gap-2 font-semibold text-emerald-800">
                  <CircleCheck className="h-4 w-4 shrink-0" aria-hidden /> A IA montou o relatório
                </p>
                {r.modelo === 'fake' && <Badge>Modelo simulado</Badge>}
              </div>
              <p className="mt-1 break-words">
                <span className="font-medium">Título sugerido:</span> {r.titulo}
              </p>
              {r.explicacao && <p className="mt-1 break-words">{r.explicacao}</p>}
              <p className="mt-2 text-slate-700">A IA preencheu o construtor abaixo, mas quem decide é você: confira a fonte, o período, as colunas e os filtros antes de gerar a prévia.</p>
              {pendencias.length > 0 && (
                <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
                  <p className="font-semibold">{abertas === 0 ? 'Pendências resolvidas' : abertas === 1 ? 'Falta 1 item para você decidir' : `Faltam ${abertas} itens para você decidir`}</p>
                  <ul className="mt-1 flex flex-col gap-2">
                    {pendencias.map((p) => {
                      const aberta = pendenciaAberta(p);
                      return (
                        <li key={p.chave} className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                          <p className="min-w-0 break-words">
                            {p.rotulo && <span className="font-semibold">{p.rotulo}: </span>}
                            {p.mensagem}
                            {!aberta && (
                              <Badge tone="green" className="ml-2">
                                Feito
                              </Badge>
                            )}
                          </p>
                          {aberta && p.lugar.tipo !== 'geral' && (
                            <Button variant="secondary" size="sm" className="shrink-0 self-start" onClick={() => onIrPara(p)}>
                              Ir ao filtro{p.rotulo ? ` ${p.rotulo}` : ''}
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {caixaDaMascara}
            </div>
          )}

          {r && estadoDaResposta !== 'aplicada' && r.situacao === 'montado' && (
            <div
              ref={caixa}
              role="group"
              tabIndex={-1}
              aria-labelledby={ids.caixa}
              className={cn('rounded-lg border px-4 py-3 text-sm', estadoDaResposta === 'confirmar' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-800', FOCO_NA_CAIXA)}
            >
              <p id={ids.caixa} className="flex items-center gap-2 font-semibold">
                <Sparkles className="h-4 w-4 shrink-0 text-violet-700" aria-hidden /> <span className="min-w-0 break-words">A IA montou: {r.titulo}</span>
              </p>
              {r.explicacao && <p className="mt-1 break-words">{r.explicacao}</p>}
              {estadoDaResposta === 'confirmar' ? (
                <>
                  <p className="mt-2 font-medium">O construtor tem mudanças que você fez. Usar o que a IA montou substitui tudo o que está nele.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" onClick={substituir}>
                      Substituir pelo que a IA montou
                    </Button>
                    <Button variant="secondary" size="sm" onClick={manter}>
                      Manter o construtor
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-2">O construtor ficou como estava.</p>
                  <div className="mt-3">
                    <Button variant="secondary" size="sm" onClick={substituir}>
                      Usar o que a IA montou
                    </Button>
                  </div>
                </>
              )}
              {caixaDaMascara}
            </div>
          )}

          {r && r.situacao === 'fora_do_escopo' && (
            <div ref={caixa} role="group" tabIndex={-1} aria-labelledby={ids.caixa} className={cn('rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900', FOCO_NA_CAIXA)}>
              <p id={ids.caixa} className="flex items-center gap-2 font-semibold">
                <TriangleAlert className="h-4 w-4 shrink-0 text-amber-700" aria-hidden /> Esse pedido não dá para montar
              </p>
              {r.motivo && <p className="mt-1 break-words">{r.motivo}</p>}
              <p className="mt-1">O construtor não mudou.</p>
              <div className="mt-3">
                <Button variant="secondary" size="sm" onClick={onManual}>
                  Montar à mão
                </Button>
              </div>
              {caixaDaMascara}
            </div>
          )}

          {r && r.situacao === 'esclarecer' && (
            <div ref={caixa} role="group" tabIndex={-1} aria-labelledby={ids.caixa} className={cn('rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900', FOCO_NA_CAIXA)}>
              <p id={ids.caixa} className="flex items-center gap-2 font-semibold">
                <CircleHelp className="h-4 w-4 shrink-0" aria-hidden /> A IA precisa de mais detalhes
              </p>
              {r.motivo && <p className="mt-1 break-words">{r.motivo}</p>}
              <p className="mt-1">O construtor não mudou.</p>
              <div className="mt-3">
                <Button variant="secondary" size="sm" onClick={noFimDoPedido}>
                  Completar o pedido
                </Button>
              </div>
              {caixaDaMascara}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
