'use client';

import { FORMATOS_EXPORTACAO, formatarNumero, TETO_LINHAS_RELATORIO, type FormatoExportacao, type ResultadoRelatorio } from '@omnisaude/shared/relatorios';
import { Download, FileSearch } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Button } from '@/components/ui/button';
import { Card, EmptyState } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/misc';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { api, saveBlob } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fmtDateTimeTz } from '@/lib/format';
import { anuncioDoResultado, erroDoRelatorio, faixaDasLinhas, nomeDoArquivo, type ErroRelatorio } from './relatorios-regras';
import { montarTabela, type Alinhamento } from './resultado-tabela';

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

/** Download do relatório (PDF, XLSX ou CSV) com o nome do contrato e a mensagem clara quando a API recusa. */
export function useExportacao(hoje: string) {
  const toast = useToast();
  const [baixando, setBaixando] = useState<FormatoExportacao | null>(null);
  const [erro, setErro] = useState<ErroRelatorio | null>(null);
  const baixar = useCallback(
    async (formato: FormatoExportacao, titulo: string, caminho: string, corpo: Record<string, unknown>) => {
      setBaixando(formato);
      setErro(null);
      try {
        const arquivo = await api.download(caminho, { method: 'POST', body: { ...corpo, formato } });
        saveBlob(arquivo.blob, nomeDoArquivo(arquivo.fileName, titulo, formato, hoje));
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

const CURTO: Record<FormatoExportacao, string> = { pdf: 'PDF', xlsx: 'Excel', csv: 'CSV' };

/** Botões de baixar, só com os formatos que o catálogo libera ao papel. */
export function BotoesExportar({
  formatos,
  baixando,
  onBaixar,
  desabilitado,
}: {
  formatos: readonly FormatoExportacao[];
  baixando: FormatoExportacao | null;
  onBaixar: (f: FormatoExportacao) => void;
  desabilitado?: boolean;
}) {
  if (!formatos.length) return null;
  return (
    <div role="group" aria-label="Baixar o relatório" className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium text-slate-700">Baixar:</span>
      {formatos.map((f) => (
        <Button
          key={f}
          variant="secondary"
          size="sm"
          loading={baixando === f}
          disabled={desabilitado || (baixando !== null && baixando !== f)}
          onClick={() => onBaixar(f)}
          aria-label={`Baixar em ${FORMATOS_EXPORTACAO[f].rotulo}`}
          title={FORMATOS_EXPORTACAO[f].rotulo}
        >
          {baixando !== f && <Download className="h-4 w-4" aria-hidden />}
          {CURTO[f]}
        </Button>
      ))}
    </div>
  );
}

const ALINHAMENTO: Record<Alinhamento, string> = { esquerda: 'text-left', centro: 'text-center', direita: 'text-right tabular-nums' };

/** Região viva e resultado: a região existe antes do resultado, para o leitor de tela anunciar quando ele chega. */
export function AreaDoResultado({ execucao, onPagina, desatualizado }: { execucao: Execucao; onPagina: (pagina: number) => void; desatualizado?: boolean }) {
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
      {execucao.resultado && <ResultadoRelatorioView resultado={execucao.resultado} carregando={execucao.carregando} onPagina={onPagina} desatualizado={desatualizado} />}
    </div>
  );
}

/**
 * O resultado como o PDF desenha: título, escopo, filtros usados, a tabela com os cabeçalhos de grupo e os subtotais,
 * a paginação e o total geral. No celular só a tabela rola na horizontal.
 */
export function ResultadoRelatorioView({ resultado: r, carregando, onPagina, desatualizado }: { resultado: ResultadoRelatorio; carregando?: boolean; onPagina: (pagina: number) => void; desatualizado?: boolean }) {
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

  return (
    <section aria-labelledby={idTitulo} aria-busy={carregando || undefined} className="min-w-0">
      <Card className="min-w-0">
        <div className="flex flex-col gap-2 border-b border-slate-100 px-4 py-4 sm:px-5">
          <h2 id={idTitulo} ref={titulo} tabIndex={-1} className="text-lg font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
            {r.titulo}
          </h2>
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
          {semLinhas && !vazio && r.grupos.length > 0 && <Alert tone="info">Nenhum registro no período e nos filtros escolhidos: os grupos aparecem com os totais zerados.</Alert>}
          {vazio ? (
            <EmptyState icon={<FileSearch className="h-8 w-8" aria-hidden />} title="Nenhum registro encontrado" description="Nada corresponde ao período e aos filtros escolhidos. Amplie o período ou tire um filtro." />
          ) : (
            tabela.cabecalhos.length > 0 && (
              <div className={cn('min-w-0 rounded-lg border border-slate-200', carregando && 'opacity-60')}>
                <Table>
                  <caption className="sr-only">
                    {r.titulo}
                    {r.paginas > 1 ? `, página ${r.pagina} de ${r.paginas}` : ''}
                  </caption>
                  <THead>
                    <tr>
                      {tabela.cabecalhos.map((c, i) => (
                        <TH key={`${c.titulo}-${i}`} scope="col" className={cn('whitespace-nowrap text-slate-600', ALINHAMENTO[c.alinhamento])}>
                          {c.titulo}
                        </TH>
                      ))}
                    </tr>
                  </THead>
                  <TBody>
                    {tabela.linhas.map((l) => {
                      if (l.tipo === 'grupo')
                        return (
                          <tr key={l.chave} className="bg-slate-50">
                            <td colSpan={colunas} className="px-3 py-2 font-semibold text-slate-900" style={{ paddingLeft: `${0.75 + (l.nivel - 1)}rem` }}>
                              {l.texto}
                              {l.continuacao && <span className="font-normal text-slate-600"> (continuação)</span>}
                            </td>
                          </tr>
                        );
                      if (l.tipo === 'subtotal')
                        return (
                          <tr key={l.chave} className="border-t border-slate-300">
                            <td colSpan={colunas} className="px-3 py-2" style={{ paddingLeft: `${0.75 + (l.nivel - 1)}rem` }}>
                              <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                                {l.itens.map((i) => (
                                  <li key={i.chave}>
                                    <span className="text-slate-700">{i.rotulo}:</span> <strong className="tabular-nums text-slate-900">{i.valor}</strong>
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
                                  {t}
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
                </Table>
              </div>
            )
          )}
          {r.paginas > 1 && (
            <nav className="flex flex-wrap items-center justify-between gap-2" aria-label="Páginas do relatório">
              <Button variant="secondary" disabled={r.pagina <= 1 || carregando} onClick={() => onPagina(r.pagina - 1)}>
                Anterior
              </Button>
              <span className="text-sm text-slate-700">
                Página {r.pagina} de {r.paginas}
              </span>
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
                    <dd className="text-lg font-semibold tabular-nums text-slate-900">{t.valor}</dd>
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
