'use client';

import {
  campoDaFonte,
  fonteDoCatalogo,
  validarFormulario,
  type CampoFormulario,
  type DetalheRelatorioFixo,
  type FormatoExportacao,
  type ListaRelatoriosFixos,
  type ResultadoRelatorio,
  type ValorFormulario,
} from '@omnisaude/shared/relatorios';
import { ArrowLeft, FileClock, Lock, Play } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useConsulta } from '@/components/consolidacao/consulta';
import { Button } from '@/components/ui/button';
import { Card, CardBody, EmptyState } from '@/components/ui/card';
import { Field, Input, RequiredLegend, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { AtalhosDePeriodo, IntervaloDeDatas, SeletorOpcoes, useAtrasado, useOpcoesDaLista } from './controles';
import { atalhoDasDatas, erroDoRelatorio, filtrarFixos, fixosPorCategoria, idsDaBuscaNaApi, intervaloDoAtalho, mensagemDaLeitura, type BuscaNaApi } from './relatorios-regras';
import { AreaDoResultado, BotoesExportar, useExecucao, useExportacao } from './resultado';

/**
 * Aba "Relatórios": os relatórios prontos (fixos), por categoria, com busca. O indisponível aparece travado, com os
 * motivos. Enquanto não há nenhum cadastrado, a tela explica que os do sistema anterior chegam com os modelos do legado.
 */
export function ListaDeFixos({ podePersonalizar, onAbrir }: { podePersonalizar: boolean; onAbrir: (id: string) => void }) {
  const [busca, setBusca] = useState('');
  const atual = busca.trim().slice(0, 100);
  const termo = useAtrasado(atual, 300);
  const todos = useConsulta<ListaRelatoriosFixos>('/relatorios/fixos');
  // As palavras-chave não vêm no resumo da lista: a busca da API acha por elas. A resposta vale só para o termo que a
  // pediu: a do termo anterior (ou a que falhou) não entra na lista do termo de agora.
  const [daApi, setDaApi] = useState<BuscaNaApi | null>(null);
  useEffect(() => {
    if (!termo) return;
    let vale = true;
    api.get<ListaRelatoriosFixos>(`/relatorios/fixos?busca=${encodeURIComponent(termo)}`).then(
      (r) => vale && setDaApi({ termo, ids: new Set(r.itens.map((i) => i.id)) }),
      () => vale && setDaApi({ termo, ids: null }),
    );
    return () => {
      vale = false;
    };
  }, [termo]);
  const { ids: idsDaApi, falhou: buscaFalhou } = idsDaBuscaNaApi(daApi, atual);
  const itens = filtrarFixos(todos.data?.itens ?? [], busca, idsDaApi);
  const categorias = fixosPorCategoria(itens);
  const nenhumCadastrado = !!todos.data && todos.data.itens.length === 0;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card>
        <CardBody>
          <Field label="Buscar relatórios" htmlFor="fixos-busca" hint="Pelo título, código, assunto ou descrição">
            <Input id="fixos-busca" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: agendamentos por unidade, AG02, cotas" autoComplete="off" />
          </Field>
        </CardBody>
      </Card>
      <p className="text-sm text-slate-700" role="status" aria-live="polite">
        {todos.loading && !todos.data ? 'Carregando os relatórios…' : todos.data && !nenhumCadastrado ? (itens.length === 1 ? '1 relatório' : `${itens.length} relatórios`) : ''}
      </p>
      {todos.erro && <Alert tone="error">{mensagemDaLeitura(todos.erro)}</Alert>}
      {buscaFalhou && <Alert tone="warn">A busca pelas palavras-chave não respondeu: a lista mostra só o que bate no título, no código, no assunto e na descrição.</Alert>}
      {todos.loading && !todos.data ? (
        <Spinner />
      ) : nenhumCadastrado ? (
        <Card>
          <EmptyState
            icon={<FileClock className="h-8 w-8" aria-hidden />}
            title="Os relatórios do sistema anterior ainda não chegaram"
            description={`Os relatórios prontos do sistema anterior (como os de agendamentos por unidade e por data, de cotas e de conferência) chegam com os modelos do legado. ${podePersonalizar ? 'Enquanto isso, monte o seu em "Relatórios Personalizados".' : 'Enquanto isso, use os modelos compartilhados em "Relatórios Personalizados".'}`}
          />
        </Card>
      ) : todos.data && itens.length === 0 ? (
        <Card>
          <EmptyState title="Nenhum relatório encontrado" description="Confira a grafia ou busque pelo código (como AG02)." />
        </Card>
      ) : (
        categorias.map((c) => (
          <section key={c.categoria} aria-labelledby={`categoria-${c.categoria}`} className="flex flex-col gap-2">
            <h3 id={`categoria-${c.categoria}`} className="text-sm font-semibold uppercase tracking-wide text-slate-600">
              {c.categoria}
            </h3>
            <ul className="flex flex-col gap-2">
              {c.itens.map((r) => (
                <li key={r.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      <span className="text-slate-600">{r.codigo}</span> {r.titulo}
                    </p>
                    <p className="text-sm text-slate-700">{r.descricao}</p>
                    {!r.disponivel && (
                      <div className="mt-2 flex items-start gap-2 text-sm text-amber-900">
                        <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                        <div>
                          <p className="font-medium">Ainda não disponível</p>
                          <ul className="list-disc pl-4">
                            {r.motivos.map((m) => (
                              <li key={m}>{m}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}
                  </div>
                  <Button className="shrink-0" onClick={() => onAbrir(r.id)} disabled={!r.disponivel} aria-label={`Abrir ${r.codigo} ${r.titulo}`}>
                    Abrir
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

const ehIntervalo = (v: ValorFormulario | undefined): v is { de?: string | null; ate?: string | null } => typeof v === 'object' && v !== null && !Array.isArray(v);
const listaDe = (v: ValorFormulario | undefined): string[] => (Array.isArray(v) ? [...(v as string[])] : typeof v === 'string' && v ? [v] : []);

/** Valores iniciais da definição, com o período trazido do histórico (repetir) quando há. */
export function valoresIniciais(d: Pick<DetalheRelatorioFixo, 'formulario' | 'valoresIniciais'>, periodo?: { de: string; ate: string } | null): Record<string, ValorFormulario> {
  const valores: Record<string, ValorFormulario> = { ...d.valoresIniciais };
  const campo = d.formulario.find((f) => f.tipo === 'periodo');
  if (campo && periodo) valores[campo.chave] = { de: periodo.de, ate: periodo.ate };
  return valores;
}

/** Lista da referência no formulário (unidades, profissionais...), pela rota de opções. */
function ListaDaReferencia({
  campo,
  lista,
  valor,
  onChange,
  erro,
  nomes,
  onNome,
}: {
  campo: CampoFormulario;
  lista: Parameters<typeof useOpcoesDaLista>[0];
  valor: string[];
  onChange: (v: string[]) => void;
  erro?: string;
  nomes: Record<string, string>;
  onNome: (id: string, nome: string) => void;
}) {
  const [busca, setBusca] = useState('');
  const opcoes = useOpcoesDaLista(lista, busca);
  return (
    <SeletorOpcoes
      id={`fixo-${campo.chave}`}
      rotulo={campo.rotulo}
      obrigatorio={campo.obrigatorio}
      opcoes={(opcoes.data?.itens ?? []).map((o) => ({ valor: o.valor, rotulo: o.rotulo, detalhe: o.detalhe }))}
      selecionados={valor}
      maximo={campo.multiplo ? 50 : 1}
      onChange={(v, o) => {
        if (o) onNome(o.valor, o.rotulo);
        onChange(v);
      }}
      nomeDe={(v) => nomes[v] ?? 'Item escolhido'}
      busca={busca}
      onBusca={setBusca}
      remota
      carregando={opcoes.loading}
      erro={erro}
    />
  );
}

/**
 * Formulário de filtros do relatório pronto, gerado da definição (período com atalhos, datas, listas, texto e sim ou
 * não), validado em tempo real com `validarFormulario`, e o resultado abaixo.
 */
export function FormularioFixo({
  id,
  formatos,
  podeExportar,
  hoje,
  periodoInicial,
  onVoltar,
}: {
  id: string;
  formatos: readonly FormatoExportacao[];
  podeExportar: boolean;
  hoje: string;
  periodoInicial?: { de: string; ate: string } | null;
  onVoltar: () => void;
}) {
  const detalhe = useConsulta<DetalheRelatorioFixo>(`/relatorios/fixos/${encodeURIComponent(id)}`);
  const [editados, setEditados] = useState<Record<string, ValorFormulario> | null>(null);
  const [tocados, setTocados] = useState<ReadonlySet<string>>(() => new Set());
  const [mostrarTodos, setMostrarTodos] = useState(false);
  const [errosDaApi, setErrosDaApi] = useState<Record<string, string>>({});
  const [executados, setExecutados] = useState<Record<string, ValorFormulario> | null>(null);
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const execucao = useExecucao();
  const exportacao = useExportacao(hoje);
  const d = detalhe.data;
  const valores = useMemo(() => editados ?? (d ? valoresIniciais(d, periodoInicial) : {}), [editados, d, periodoInicial]);
  const erros = d ? { ...validarFormulario(d, valores), ...errosDaApi } : {};
  const fonte = d ? fonteDoCatalogo(d.fonte) : undefined;
  const qtdErros = Object.keys(erros).length;

  if (detalhe.loading && !d) return <Spinner label="Abrindo o relatório…" />;
  if (detalhe.erro || !d)
    return (
      <div className="flex flex-col gap-3">
        <Alert tone="error">
          {detalhe.erro?.status === 404 ? 'Relatório não encontrado (ou seu papel não tem acesso a ele).' : detalhe.erro ? mensagemDaLeitura(detalhe.erro) : 'Não foi possível abrir o relatório.'}
        </Alert>
        <div>
          <Button variant="secondary" onClick={onVoltar}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar aos relatórios
          </Button>
        </div>
      </div>
    );

  const mudar = (chave: string, v: ValorFormulario) => {
    setEditados({ ...valores, [chave]: v });
    setTocados((t) => new Set([...t, chave]));
    setErrosDaApi(({ [chave]: _, ...resto }) => resto);
  };
  const erroDe = (chave: string) => (mostrarTodos || tocados.has(chave) ? erros[chave] : undefined);
  const pronto = () => {
    if (qtdErros) {
      setMostrarTodos(true);
      const primeiro = d.formulario.find((f) => erros[f.chave]);
      if (primeiro) setTimeout(() => (document.getElementById(`fixo-${primeiro.chave}-de`) ?? document.getElementById(`fixo-${primeiro.chave}`))?.focus(), 0);
      return false;
    }
    return true;
  };
  const executar = (vals: Record<string, ValorFormulario>, pagina: number) =>
    execucao.executar(async () => {
      try {
        return await api.post<ResultadoRelatorio>(`/relatorios/fixos/${encodeURIComponent(id)}/executar`, { valores: vals, pagina });
      } catch (err) {
        const e = erroDoRelatorio(err);
        if (Object.keys(e.campos).length) {
          setErrosDaApi(e.campos);
          setMostrarTodos(true);
        }
        throw err;
      }
    });
  const gerar = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!pronto()) return;
    setExecutados(valores);
    void executar(valores, 1);
  };
  const baixar = (formato: FormatoExportacao) => {
    if (pronto()) void exportacao.baixar(formato, d.titulo, `/relatorios/fixos/${encodeURIComponent(id)}/exportar`, { valores });
  };
  const desatualizado = !!executados && JSON.stringify(executados) !== JSON.stringify(valores);

  const campoDoFormulario = (f: CampoFormulario) => {
    const v = valores[f.chave];
    const erro = erroDe(f.chave);
    const campo = campoDaFonte(fonte, f.campo);
    if (f.tipo === 'periodo' || f.tipo === 'datas') {
      const intervalo = ehIntervalo(v) ? v : {};
      const de = intervalo.de ?? '';
      const ate = intervalo.ate ?? '';
      const ativo = atalhoDasDatas(de, ate, hoje) ?? (de || ate ? 'intervalo' : f.tipo === 'datas' ? 'qualquer' : null);
      return (
        <fieldset key={f.chave} className="flex min-w-0 flex-col gap-2 sm:col-span-2">
          <legend className="text-sm font-medium text-slate-700">
            {f.rotulo}
            {f.obrigatorio && (
              <span className="text-red-700" aria-hidden>
                {' '}
                *
              </span>
            )}
          </legend>
          <AtalhosDePeriodo
            id={`fixo-${f.chave}`}
            rotulo={f.rotulo}
            ativo={ativo}
            onAtalho={(chave) => {
              const r = intervaloDoAtalho(chave, hoje);
              if (r) mudar(f.chave, r);
            }}
            onIntervalo={() => mudar(f.chave, { de: de || hoje, ate: ate || hoje })}
            extra={f.tipo === 'datas' && !f.obrigatorio ? { chave: 'qualquer', rotulo: 'Qualquer data', onEscolher: () => mudar(f.chave, { de: null, ate: null }) } : undefined}
          />
          <IntervaloDeDatas
            id={`fixo-${f.chave}`}
            de={de}
            ate={ate}
            obrigatorio={f.tipo === 'periodo' && f.obrigatorio}
            onChange={(x) => mudar(f.chave, { de: x.de || null, ate: x.ate || null })}
            erroDe={erro && !de ? erro : undefined}
            erroAte={erro && de ? erro : undefined}
          />
          {f.ajuda && <p className="text-xs text-slate-600">{f.ajuda}</p>}
        </fieldset>
      );
    }
    if (f.tipo === 'lista') {
      const lista = listaDe(v);
      if (campo?.tipo === 'referencia' && campo.lista)
        return (
          <div key={f.chave} className="sm:col-span-2">
            <ListaDaReferencia campo={f} lista={campo.lista} valor={lista} onChange={(x) => mudar(f.chave, x)} erro={erro} nomes={nomes} onNome={(i, n) => setNomes((m) => ({ ...m, [i]: n }))} />
          </div>
        );
      const opcoes = (campo?.valores ?? []).map((o) => ({ valor: o.valor, rotulo: o.rotulo }));
      if (f.multiplo)
        return (
          <div key={f.chave} className="sm:col-span-2">
            <SeletorOpcoes id={`fixo-${f.chave}`} rotulo={f.rotulo} obrigatorio={f.obrigatorio} opcoes={opcoes} selecionados={lista} onChange={(x) => mudar(f.chave, x)} outro={campo?.valoresAbertos} erro={erro} />
            {f.ajuda && <p className="mt-1 text-xs text-slate-600">{f.ajuda}</p>}
          </div>
        );
      return (
        <Field key={f.chave} label={f.rotulo} htmlFor={`fixo-${f.chave}`} required={f.obrigatorio} error={erro} hint={f.ajuda}>
          <Select id={`fixo-${f.chave}`} value={lista[0] ?? ''} onChange={(e) => mudar(f.chave, e.target.value ? [e.target.value] : [])}>
            <option value="">{f.obrigatorio ? 'Escolha…' : 'Todos'}</option>
            {opcoes.map((o) => (
              <option key={o.valor} value={o.valor}>
                {o.rotulo}
              </option>
            ))}
          </Select>
        </Field>
      );
    }
    if (f.tipo === 'texto')
      return (
        <Field key={f.chave} label={f.rotulo} htmlFor={`fixo-${f.chave}`} required={f.obrigatorio} error={erro} hint={f.ajuda ?? 'Procura o texto em qualquer parte (sem diferença de acento e maiúsculas).'}>
          <Input id={`fixo-${f.chave}`} value={typeof v === 'string' ? v : ''} maxLength={250} onChange={(e) => mudar(f.chave, e.target.value || null)} autoComplete="off" />
        </Field>
      );
    return (
      <Field key={f.chave} label={f.rotulo} htmlFor={`fixo-${f.chave}`} required={f.obrigatorio} error={erro} hint={f.ajuda}>
        <Select id={`fixo-${f.chave}`} value={typeof v === 'boolean' ? String(v) : ''} onChange={(e) => mudar(f.chave, e.target.value === '' ? null : e.target.value === 'true')}>
          <option value="">{f.obrigatorio ? 'Escolha…' : 'Tanto faz'}</option>
          <option value="true">Sim</option>
          <option value="false">Não</option>
        </Select>
      </Field>
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-slate-900">
            <span className="text-slate-600">{d.codigo}</span> {d.titulo}
          </h2>
          <p className="text-sm text-slate-700">{d.descricao}</p>
        </div>
        <Button variant="ghost" onClick={onVoltar}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar aos relatórios
        </Button>
      </div>
      {!d.disponivel ? (
        <Alert tone="warn" title="Este relatório ainda não está disponível">
          <ul className="list-disc pl-4">
            {d.motivos.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Alert>
      ) : (
        <Card>
          <CardBody>
            <form className="flex flex-col gap-4" onSubmit={gerar} noValidate aria-label={`Filtros de ${d.titulo}`}>
              {d.formulario.some((f) => f.obrigatorio) && <RequiredLegend />}
              {d.formulario.length === 0 ? <p className="text-sm text-slate-700">Este relatório não tem filtros.</p> : <div className="grid gap-4 sm:grid-cols-2">{d.formulario.map(campoDoFormulario)}</div>}
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                <Button type="submit" loading={execucao.carregando}>
                  {!execucao.carregando && <Play className="h-4 w-4" aria-hidden />} Gerar relatório
                </Button>
                {podeExportar && <BotoesExportar formatos={formatos} baixando={exportacao.baixando} onBaixar={baixar} />}
                {mostrarTodos && qtdErros > 0 && <p className="text-sm font-medium text-red-700">{qtdErros === 1 ? 'Corrija o campo marcado.' : `Corrija os ${qtdErros} campos marcados.`}</p>}
              </div>
            </form>
          </CardBody>
        </Card>
      )}
      {exportacao.erro && (
        <Alert tone="error" title="Não foi possível baixar o arquivo">
          {exportacao.erro.mensagem}
        </Alert>
      )}
      <AreaDoResultado execucao={execucao} onPagina={(n) => executados && void executar(executados, n)} desatualizado={desatualizado} />
    </div>
  );
}
