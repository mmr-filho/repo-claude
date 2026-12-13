'use client';

import {
  FORMATOS_EXPORTACAO,
  formatarNumero,
  listasDoCadastro,
  TETO_LINHAS_RELATORIO,
  type CadastroDasListas,
  type EspecificacaoNormalizada,
  type FormatoExportacao,
  type RespostaOpcoes,
  type ResultadoRelatorio,
} from '@omnisaude/shared/relatorios';
import { AlertTriangle, Download, FileSearch, Loader2 } from 'lucide-react';
import { forwardRef, Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Card, EmptyState } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { api, saveBlob } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fmtDateTimeTz } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { anuncioDoResultado, erroDoRelatorio, faixaDasLinhas, nomeDoArquivo, type ErroRelatorio } from './relatorios-regras';
import { montarTabela, segmentosDoTexto, type Alinhamento, type Segmento } from './resultado-tabela';

/** Execução do relatório na tela: o resultado, o erro e o texto da região viva ("Relatório gerado com N linhas"). */
export function useExecucao() {
  const [resultado, setResultado] = useState<ResultadoRelatorio | null>(null);
  const [erro, setErro] = useState<ErroRelatorio | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [anuncio, setAnuncio] = useState('');
  const seq = useRef(0);

  const executar = useCallback(async (pedido: () => Promise<ResultadoRelatorio>): Promise<ResultadoRelatorio | null> => {
    const minha = ++seq.current;
    setCarregando(true);
    setAnuncio('Gerando o relatório…');
    try {
      const r = await pedido();
      if (minha === seq.current) {
        setResultado(r);
        setErro(null);
        setAnuncio(anuncioDoResultado(r));
      }
      return r;
    } catch (err) {
      const e = erroDoRelatorio(err);
      if (minha === seq.current) {
        setErro(e);
        setAnuncio(`Não foi possível gerar o relatório. ${e.mensagem}`);
      }
      return null;
    } finally {
      if (minha === seq.current) setCarregando(false);
    }
  }, []);

  const limpar = useCallback(() => {
    seq.current++;
    setResultado(null);
    setErro(null);
    setCarregando(false);
    setAnuncio('');
  }, []);

  return { resultado, erro, carregando, anuncio, executar, limpar };
}
export type Execucao = ReturnType<typeof useExecucao>;

/**
 * Download do relatório (PDF, XLSX ou CSV) com o nome do contrato e a mensagem clara quando a API recusa. `nome`: o nome
 * escolhido pela tela (o relatório pronto leva o código e o período), no lugar do que a API manda. `repetir`: na recusa,
 * o corpo de uma segunda tentativa (o construtor repete como AVULSO quando a API não aceita o pedido à IA), ou null.
 */
export function useExportacao(hoje: string) {
  const toast = useToast();
  const [baixando, setBaixando] = useState<FormatoExportacao | null>(null);
  const [erro, setErro] = useState<ErroRelatorio | null>(null);
  const baixar = useCallback(
    async (formato: FormatoExportacao, titulo: string, caminho: string, corpo: Record<string, unknown>, nome?: string, repetir?: (err: unknown) => Record<string, unknown> | null) => {
      setBaixando(formato);
      setErro(null);
      const pedir = (c: Record<string, unknown>) => api.download(caminho, { method: 'POST', body: { ...c, formato } });
      try {
        let arquivo: Awaited<ReturnType<typeof pedir>>;
        try {
          arquivo = await pedir(corpo);
        } catch (err) {
          const outro = repetir?.(err);
          if (!outro) throw err;
          arquivo = await pedir(outro);
        }
        saveBlob(arquivo.blob, nome ?? nomeDoArquivo(arquivo.fileName, titulo, formato, hoje));
        toast.success(`Arquivo ${FORMATOS_EXPORTACAO[formato].rotulo} baixado.`);
      } catch (err) {
        setErro(erroDoRelatorio(err));
      } finally {
        setBaixando(null);
      }
    },
    [hoje, toast],
  );
  return { baixando, erro, baixar, limparErro: () => setErro(null) };
}

/**
 * O cadastro da instituição que o PDF da API mede pelo nome (os tipos de vaga que ela cadastrou), para o aviso das colunas
 * no PDF (`avisoDoPdf`) contar o mesmo que o PDF: a lista de opções dos tipos de vaga (a mesma rota dos filtros), só
 * quando o relatório tem a coluna ou o grupo do tipo (`listasDoCadastro`). Enquanto a lista não chega, ou se não vier, o
 * aviso conta só os valores do catálogo. `spec` null: não lê (sem PDF para avisar).
 */
export function useCadastroDoPdf(spec: EspecificacaoNormalizada | null | undefined): CadastroDasListas {
  const tipos = !!spec && listasDoCadastro(spec).includes('tipos_vaga');
  const lista = useApi<RespostaOpcoes>(tipos ? '/relatorios/opcoes/tipos_vaga?limite=200' : null);
  const itens = tipos ? lista.data?.itens : undefined;
  return useMemo(() => (itens ? { tipos_vaga: itens } : {}), [itens]);
}

/**
 * Botão de uma ação demorada (gerar, baixar) que guarda o foco enquanto trabalha. O `loading` do Button desabilita o
 * botão, e o navegador manda o foco para o começo da página: quem usa o teclado perdia o lugar (e, na recusa da API, não
 * sabia onde estava). Ocupado, ele mostra o giro, avisa o leitor de tela (aria-busy e aria-disabled) e ignora o clique e
 * o Enter (no botão de enviar, também o envio do formulário).
 */
export const BotaoOcupavel = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'loading'> & { ocupado: boolean }>(({ ocupado, onClick, className, children, ...props }, ref) => (
  <Button
    ref={ref}
    {...props}
    aria-busy={ocupado || undefined}
    aria-disabled={ocupado || undefined}
    className={cn(ocupado && 'cursor-wait', className)}
    onClick={(e) => {
      if (ocupado) e.preventDefault();
      else onClick?.(e);
    }}
  >
    {ocupado && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
    {children}
  </Button>
));
BotaoOcupavel.displayName = 'BotaoOcupavel';

const CURTO: Record<FormatoExportacao, string> = { pdf: 'PDF', xlsx: 'Excel', csv: 'CSV' };

/**
 * Botões de baixar, só com os formatos que o catálogo libera ao papel. `rotulo`: o nome do grupo para o leitor de tela.
 * `avisoPdf`: o id do aviso das colunas no PDF (`avisoDoPdf`): o botão do PDF ganha o sinal e o aviso como descrição, e
 * continua baixando. O botão do arquivo que está baixando fica ocupado com o foco (BotaoOcupavel); os outros esperam.
 */
export function BotoesExportar({
  formatos,
  baixando,
  onBaixar,
  desabilitado,
  rotulo = 'Baixar o relatório',
  avisoPdf,
}: {
  formatos: readonly FormatoExportacao[];
  baixando: FormatoExportacao | null;
  onBaixar: (f: FormatoExportacao) => void;
  desabilitado?: boolean;
  rotulo?: string;
  avisoPdf?: string | null;
}) {
  if (!formatos.length) return null;
  return (
    <div role="group" aria-label={rotulo} className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium text-slate-700">Baixar:</span>
      {formatos.map((f) => {
        const aviso = f === 'pdf' && avisoPdf ? avisoPdf : undefined;
        const ocupado = baixando === f;
        return (
          <BotaoOcupavel
            key={f}
            variant="secondary"
            size="sm"
            ocupado={ocupado}
            disabled={desabilitado || (baixando !== null && !ocupado)}
            onClick={() => onBaixar(f)}
            aria-label={`Baixar em ${FORMATOS_EXPORTACAO[f].rotulo}`}
            aria-describedby={aviso}
            title={aviso ? `${FORMATOS_EXPORTACAO[f].rotulo}: veja o aviso das colunas` : FORMATOS_EXPORTACAO[f].rotulo}
          >
            {!ocupado && <Download className="h-4 w-4" aria-hidden />}
            {CURTO[f]}
            {aviso && <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden />}
          </BotaoOcupavel>
        );
      })}
    </div>
  );
}

const ALINHAMENTO: Record<Alinhamento, string> = { esquerda: 'text-left', centro: 'text-center', direita: 'text-right tabular-nums' };

/**
 * Região viva e resultado: a região existe antes do resultado, para o leitor de tela anunciar quando ele chega.
 * `acoes`: o que vai no cabeçalho do resultado (os botões de baixar o que está na tela).
 */
export function AreaDoResultado({ execucao, onPagina, desatualizado, acoes }: { execucao: Execucao; onPagina: (pagina: number) => void; desatualizado?: boolean; acoes?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p role="status" aria-live="polite" className="sr-only">
        {execucao.anuncio}
      </p>
      {execucao.erro && (
        <Alert tone="error" title="Não foi possível gerar o relatório">
          {execucao.erro.mensagem}
        </Alert>
      )}
      {execucao.carregando && !execucao.resultado && <Spinner label="Gerando o relatório…" />}
      {execucao.resultado && <ResultadoRelatorioView resultado={execucao.resultado} carregando={execucao.carregando} onPagina={onPagina} desatualizado={desatualizado} acoes={acoes} />}
    </div>
  );
}

/**
 * Os pedaços de um texto do layout ("Hora Agendamento: 08:00   Código da Agenda: 45"), com a quebra de linha entre eles
 * (e não no meio de um) e o rótulo mais leve que o valor.
 */
function Segmentos({ itens, classeRotulo, classeValor }: { itens: readonly Segmento[]; classeRotulo: string; classeValor?: string }) {
  return (
    <>
      {itens.map((s, i) => (
        <Fragment key={i}>
          {i > 0 && ' '}
          <span className="mr-4 inline-block last:mr-0">
            {s.rotulo && <span className={classeRotulo}>{s.rotulo}</span>}
            {s.rotulo && s.valor ? ' ' : null}
            {s.valor && <span className={classeValor}>{s.valor}</span>}
          </span>
        </Fragment>
      ))}
    </>
  );
}

/** Largura mínima da tabela pelos pesos das colunas (os do PDF): no celular ela rola dentro da moldura, sem espremer as colunas. */
const REM_POR_PESO = 3.5;
/**
 * Cabeçalho de grupo e rodapé na tabela larga: presos à esquerda e com a largura visível da moldura (100cqw, a moldura é o
 * container), para ficarem inteiros na tela do celular enquanto só as colunas do detalhe rolam para o lado.
 */
const FIXO_A_ESQUERDA = 'sticky left-0 max-w-[100cqw] py-2 pr-3';

/**
 * O resultado como o PDF desenha: título, escopo, filtros usados, a tabela com os cabeçalhos de grupo e os subtotais,
 * a paginação e o total geral. No celular só a tabela rola na horizontal, dentro da moldura dela, que recebe o foco do
 * teclado (as setas rolam); a página não rola para os lados.
 */
export function ResultadoRelatorioView({
  resultado: r,
  carregando,
  onPagina,
  desatualizado,
  acoes,
}: {
  resultado: ResultadoRelatorio;
  carregando?: boolean;
  onPagina: (pagina: number) => void;
  desatualizado?: boolean;
  acoes?: React.ReactNode;
}) {
  const fuso = useFuso();
  const titulo = useRef<HTMLHeadingElement>(null);
  const tabela = useMemo(() => montarTabela(r), [r]);
  const idTitulo = `resultado-${r.execucaoId}`;
  // Foco no resultado novo (e na troca de página), para o teclado e o leitor de tela começarem por ele.
  useEffect(() => {
    titulo.current?.focus();
  }, [r.execucaoId, r.pagina]);
  const colunas = Math.max(tabela.cabecalhos.length, 1);
  const escopo = r.escopo.tipo === 'rede' ? 'Rede (todas as unidades)' : `Unidade: ${r.escopo.unidade?.nome ?? '—'}`;
  const faixa = faixaDasLinhas(r);
  // Vazio de verdade: sem linhas e sem grupos (com "os dias sem registro", os grupos vêm com os totais 0, como no PDF).
  const semLinhas = r.totalLinhas === 0;
  const vazio = semLinhas && r.grupos.length === 0 && !(r.especificacao.modo === 'sintetico' && r.especificacao.agrupamentos.length === 0 && tabela.totalGeral.length);
  // Com os filtros do detalhe (o AG09 lista só os agendamentos), os totais contam também o que não aparece na lista.
  const soOsTotais = !!r.especificacao.filtrosDoDetalhe?.length;
  const emLinhasDeTexto = r.layout.detalhe.modo === 'linhas';
  const somaPesos = tabela.larguras.reduce((a, b) => a + b, 0);
  const larguraMinima = tabela.larguras.length > 1 ? `${Math.min(somaPesos * REM_POR_PESO, 90).toFixed(1)}rem` : undefined;

  return (
    <section aria-labelledby={idTitulo} aria-busy={carregando || undefined} className="min-w-0">
      <Card className="min-w-0">
        <div className="flex flex-col gap-2 border-b border-slate-100 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 id={idTitulo} ref={titulo} tabIndex={-1} className="min-w-0 text-lg font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
              {r.titulo}
            </h2>
            {acoes}
          </div>
          <p className="text-sm text-slate-700">
            {escopo} · Gerado em {fmtDateTimeTz(r.geradoEm, fuso)}
            {faixa ? ` · ${faixa}` : ''}
          </p>
          {r.layout.filtrosNoCabecalho && r.filtrosDescritos.length > 0 && (
            <ul aria-label="Filtros usados" className="flex flex-wrap gap-1.5">
              {r.filtrosDescritos.map((f) => (
                <li key={f} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                  {f}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-3 px-4 py-4 sm:px-5">
          {desatualizado && <Alert tone="info">Os filtros mudaram depois deste resultado. Gere de novo para atualizar.</Alert>}
          {r.avisos.map((a) => (
            <Alert key={a} tone="warn">
              {a}
            </Alert>
          ))}
          {r.truncado && (
            <Alert tone="warn" title="A tela mostra só parte das linhas">
              O relatório tem {formatarNumero(r.totalLinhas)} linhas e a tela mostra até {formatarNumero(TETO_LINHAS_RELATORIO.tela)}. Os totais são de todas as linhas; baixe o arquivo para ver todas.
            </Alert>
          )}
          {semLinhas && !vazio && r.grupos.length > 0 && (
            <Alert tone="info">
              {soOsTotais ? 'Nada para listar no período e nos filtros escolhidos: os grupos aparecem só com os totais.' : 'Nenhum registro no período e nos filtros escolhidos: os grupos aparecem com os totais zerados.'}
            </Alert>
          )}
          {vazio ? (
            <EmptyState icon={<FileSearch className="h-8 w-8" aria-hidden />} title="Nenhum registro encontrado" description="Nada corresponde ao período e aos filtros escolhidos. Amplie o período ou tire um filtro." />
          ) : (
            tabela.cabecalhos.length > 0 && (
              <div
                role="region"
                aria-label="Tabela do relatório"
                tabIndex={0}
                className={cn('@container relative min-w-0 overflow-x-auto rounded-lg border border-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600', carregando && 'opacity-60')}
              >
                <table className="w-full border-collapse text-sm" style={larguraMinima ? { minWidth: larguraMinima } : undefined}>
                  <caption className="sr-only">
                    {r.titulo}
                    {r.paginas > 1 ? `, página ${r.pagina} de ${r.paginas}` : ''}
                  </caption>
                  {larguraMinima && (
                    <colgroup>
                      {tabela.larguras.map((p, i) => (
                        <col key={i} style={{ width: `${((100 * p) / somaPesos).toFixed(2)}%` }} />
                      ))}
                    </colgroup>
                  )}
                  {/* No detalhe em linhas de texto (AG09) o cabeçalho da coluna fica só para o leitor de tela, como no PDF, que não tem. */}
                  <THead {...(emLinhasDeTexto ? { className: 'sr-only' } : {})}>
                    <tr>
                      {tabela.cabecalhos.map((c, i) => (
                        <TH key={`${c.titulo}-${i}`} scope="col" className={cn('whitespace-nowrap text-slate-600', ALINHAMENTO[c.alinhamento])}>
                          {c.titulo}
                        </TH>
                      ))}
                    </tr>
                  </THead>
                  <TBody>
                    {tabela.linhas.map((l, indice) => {
                      if (l.tipo === 'grupo')
                        return (
                          <tr key={l.chave} className="bg-slate-50">
                            <td colSpan={colunas} className={cn('p-0', l.quebra && indice > 0 && 'border-t-2 border-slate-300')}>
                              <div className={FIXO_A_ESQUERDA} style={{ paddingLeft: `${0.75 + (l.nivel - 1)}rem` }}>
                                <span className="font-semibold text-slate-900">
                                  <Segmentos itens={segmentosDoTexto(l.texto)} classeRotulo="font-normal text-slate-600" />
                                </span>
                                {l.continuacao && <span className="text-slate-600"> (continuação)</span>}
                              </div>
                            </td>
                          </tr>
                        );
                      if (l.tipo === 'subtotal')
                        return (
                          <tr key={l.chave} className="border-t border-slate-300">
                            <td colSpan={colunas} className="p-0">
                              <ul className={cn(FIXO_A_ESQUERDA, 'flex flex-wrap gap-x-6 gap-y-1 text-sm')} style={{ paddingLeft: `${0.75 + (l.nivel - 1)}rem` }}>
                                {l.itens.map((i) => (
                                  <li key={i.chave}>
                                    <span className="text-slate-700">{i.rotulo}:</span> <strong className={cn('tabular-nums', i.negativo ? 'text-red-700' : 'text-slate-900')}>{i.valor}</strong>
                                  </li>
                                ))}
                              </ul>
                            </td>
                          </tr>
                        );
                      if (l.tipo === 'texto')
                        return (
                          <TR key={l.chave}>
                            <TD colSpan={colunas}>
                              {l.linhas.map((t, i) => (
                                <span key={i} className={cn('block', i > 0 && 'text-slate-700')}>
                                  <Segmentos itens={segmentosDoTexto(t)} classeRotulo="text-slate-600" classeValor={i === 0 ? 'font-medium text-slate-900' : 'text-slate-900'} />
                                </span>
                              ))}
                            </TD>
                          </TR>
                        );
                      return (
                        <TR key={l.chave}>
                          {l.celulas.map((c, i) => (
                            <TD key={i} className={ALINHAMENTO[tabela.cabecalhos[i]?.alinhamento ?? 'esquerda']}>
                              {c}
                            </TD>
                          ))}
                        </TR>
                      );
                    })}
                  </TBody>
                </table>
              </div>
            )
          )}
          {r.paginas > 1 && (
            <nav className="flex flex-wrap items-center justify-between gap-2" aria-label="Páginas do relatório">
              <Button variant="secondary" disabled={r.pagina <= 1 || carregando} onClick={() => onPagina(r.pagina - 1)}>
                Anterior
              </Button>
              {r.paginas > 2 ? (
                <div className="flex items-center gap-2 text-sm text-slate-700">
                  <label htmlFor={`${idTitulo}-pagina`}>Página</label>
                  <Select id={`${idTitulo}-pagina`} className="h-9 w-auto" value={r.pagina} disabled={carregando} onChange={(e) => onPagina(Number(e.target.value))}>
                    {Array.from({ length: r.paginas }, (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        {i + 1}
                      </option>
                    ))}
                  </Select>
                  <span>de {r.paginas}</span>
                </div>
              ) : (
                <span className="text-sm text-slate-700">
                  Página {r.pagina} de {r.paginas}
                </span>
              )}
              <Button variant="secondary" disabled={r.pagina >= r.paginas || carregando} onClick={() => onPagina(r.pagina + 1)}>
                Próxima
              </Button>
            </nav>
          )}
          {!vazio && tabela.totalGeral.length > 0 && (
            <div className="border-t border-slate-200 pt-3">
              <h3 className="text-sm font-semibold text-slate-900">Total geral</h3>
              <dl className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {tabela.totalGeral.map((t) => (
                  <div key={t.chave} className="rounded-lg bg-slate-50 px-3 py-2">
                    <dt className="text-xs font-medium text-slate-600">{t.rotulo}</dt>
                    <dd className={cn('text-lg font-semibold tabular-nums', t.negativo ? 'text-red-700' : 'text-slate-900')}>{t.valor}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {r.layout.observacoes?.map((o) => (
            <p key={o} className="text-xs text-slate-600">
              {o}
            </p>
          ))}
        </div>
      </Card>
    </section>
  );
}
