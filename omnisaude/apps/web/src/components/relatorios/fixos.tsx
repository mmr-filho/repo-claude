'use client';

import {
  campoDaFonte,
  fonteDoCatalogo,
  formularioDaExecucao,
  relatorioFixo,
  validarFormulario,
  type CampoFormulario,
  type DetalheRelatorioFixo,
  type EspecificacaoNormalizada,
  type FormatoExportacao,
  type ListaRelatoriosFixos,
  type ResultadoRelatorio,
  type ValorFormulario,
} from '@omnisaude/shared/relatorios';
import { ArrowLeft, FileLock2, Lock, Play, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useConsulta } from '@/components/consolidacao/consulta';
import { Button } from '@/components/ui/button';
import { Card, CardBody, EmptyState } from '@/components/ui/card';
import { Field, Input, RequiredLegend, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { AtalhosDePeriodo, AtalhosDeValores, IntervaloDeDatas, SeletorOpcoes, useAtrasado, useNomesDosEscolhidos, useOpcoesDaLista } from './controles';
import {
  atalhoDasDatas,
  atalhosDaLista,
  erroDoRelatorio,
  filtrarFixos,
  fixosPorCategoria,
  idsDaBuscaNaApi,
  intervaloDoAtalho,
  mensagemDaLeitura,
  mesmosValores,
  nomeDoArquivoFixo,
  oQueMostra,
  periodoDoFormulario,
  textoDoQueMostra,
  type BuscaNaApi,
} from './relatorios-regras';
import { AreaDoResultado, BotaoOcupavel, BotoesExportar, useExecucao, useExportacao } from './resultado';

/**
 * Aba "Relatórios": os relatórios prontos (fixos, como os AG02 a AG09 da agenda), por categoria, com busca pelo código,
 * pelo título, pela descrição e pelas palavras de busca, e o que cada um mostra (o modo, os grupos e a página do PDF). O
 * indisponível aparece travado, com os motivos; sem nenhum para o papel, a tela explica de que acesso eles dependem.
 * `focar`: o relatório de onde a pessoa voltou, cujo "Abrir" ganha o foco (na abertura da página, o foco fica onde está).
 */
export function ListaDeFixos({ podePersonalizar, onAbrir, focar }: { podePersonalizar: boolean; onAbrir: (id: string) => void; focar?: string | null }) {
  const [busca, setBusca] = useState('');
  const atual = busca.trim().slice(0, 100);
  const termo = useAtrasado(atual, 300);
  const todos = useConsulta<ListaRelatoriosFixos>('/relatorios/fixos');
  // As palavras-chave não vêm no resumo da lista: a tela as lê do registro do contrato e a busca da API soma o que ela não
  // conhece. A resposta vale só para o termo que a pediu: a do termo anterior (ou a que falhou) não entra na lista de agora.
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
  // Na volta de um relatório, o foco vai para o "Abrir" dele, uma vez, quando a lista chega (ou para a busca).
  const focou = useRef(false);
  useEffect(() => {
    if (!focar || focou.current || !todos.data) return;
    focou.current = true;
    const botao = document.getElementById(`fixo-abrir-${focar}`) as HTMLButtonElement | null;
    (botao && !botao.disabled ? botao : document.getElementById('fixos-busca'))?.focus();
  }, [focar, todos.data]);
  const itens = filtrarFixos(todos.data?.itens ?? [], busca, idsDaApi);
  const categorias = fixosPorCategoria(itens);
  const nenhumParaOPapel = !!todos.data && todos.data.itens.length === 0;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card>
        <CardBody>
          <Field label="Buscar relatórios" htmlFor="fixos-busca" hint="Pelo código, título, descrição ou assunto">
            <Input id="fixos-busca" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: AG09, cotas, reagendamento, conferência" autoComplete="off" />
          </Field>
        </CardBody>
      </Card>
      <p className="text-sm text-slate-700" role="status" aria-live="polite">
        {todos.loading && !todos.data ? 'Carregando os relatórios…' : todos.data && !nenhumParaOPapel ? (itens.length === 1 ? '1 relatório' : `${itens.length} relatórios`) : ''}
      </p>
      {todos.erro && <Alert tone="error">{mensagemDaLeitura(todos.erro)}</Alert>}
      {buscaFalhou && <Alert tone="warn">A busca na API não respondeu: a lista mostra o que a tela achou sozinha (no código, no título, na descrição e nas palavras de busca).</Alert>}
      {todos.loading && !todos.data ? (
        <Spinner />
      ) : nenhumParaOPapel ? (
        <Card>
          <EmptyState
            icon={<FileLock2 className="h-8 w-8" aria-hidden />}
            title="Nenhum relatório pronto para o seu papel"
            description={`Os relatórios prontos aparecem conforme o acesso do seu papel: os da agenda (agendamentos, cotas, reagendamentos e conferência) pedem acesso à agenda. Se precisar de um deles, fale com a administração da instituição. ${podePersonalizar ? 'Você também pode montar o seu em "Relatórios Personalizados".' : 'Veja também os modelos compartilhados em "Relatórios Personalizados".'}`}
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
                    <p className="mt-1 text-xs text-slate-600">{textoDoQueMostra(oQueMostra(r, relatorioFixo(r.id)))}</p>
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
                  <Button id={`fixo-abrir-${r.id}`} className="shrink-0" onClick={() => onAbrir(r.id)} disabled={!r.disponivel} aria-label={`Abrir ${r.codigo} ${r.titulo}`}>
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
/** A ajuda do período e das datas: a da definição e, nas datas (como a digitação do AG02), que uma data só também vale. */
const dicaDasDatas = (f: CampoFormulario): string =>
  [f.ajuda, f.tipo === 'datas' ? (f.obrigatorio ? 'Preencha uma das datas ou as duas.' : 'Em branco, qualquer data; pode preencher só uma das datas.') : null].filter(Boolean).join(' ');
const listaDe = (v: ValorFormulario | undefined): string[] => (Array.isArray(v) ? [...(v as string[])] : typeof v === 'string' && v ? [v] : []);

/**
 * Valores iniciais do formulário: os da definição ou, na execução repetida do histórico, os dela, campo a campo
 * (`formularioDaExecucao`: o campo que estava vazio volta vazio).
 */
export function valoresIniciais(d: Pick<DetalheRelatorioFixo, 'especificacao' | 'formulario' | 'valoresIniciais'>, execucao?: EspecificacaoNormalizada | null): Record<string, ValorFormulario> {
  return execucao ? { ...d.valoresIniciais, ...formularioDaExecucao(d, execucao).valores } : { ...d.valoresIniciais };
}

/** O aviso do formulário aberto de uma execução do histórico que não voltou inteira (null: voltou como estava). */
export function avisoDaExecucao(mudou: boolean, foraDaLista: boolean): string | null {
  const avisos = [
    mudou ? 'Este relatório mudou desde essa execução: confira os filtros antes de gerar.' : null,
    foraDaLista ? 'Algum item escolhido nessa execução está fora da sua lista (de outra unidade, por exemplo): confira os filtros antes de gerar.' : null,
  ].filter(Boolean);
  return avisos.length ? avisos.join(' ') : null;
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
  onFora,
}: {
  campo: CampoFormulario;
  lista: Parameters<typeof useOpcoesDaLista>[0];
  valor: string[];
  onChange: (v: string[]) => void;
  erro?: string;
  nomes: Record<string, string>;
  onNome: (id: string, nome: string) => void;
  /** Se algum escolhido está fora da lista do usuário (a execução repetida do histórico pode trazer de outra unidade). */
  onFora: (fora: boolean) => void;
}) {
  const [busca, setBusca] = useState('');
  const opcoes = useOpcoesDaLista(lista, busca);
  // Escolhidos sem nome conhecido (a execução repetida do histórico): a lista do usuário dá o nome.
  const { nomeDe, fora } = useNomesDosEscolhidos(lista, valor, nomes, onNome);
  const algumFora = fora.length > 0;
  useEffect(() => onFora(algumFora), [algumFora, onFora]);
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
      nomeDe={nomeDe}
      busca={busca}
      onBusca={setBusca}
      remota
      carregando={opcoes.loading}
      erro={erro}
    />
  );
}

/**
 * Formulário de filtros do relatório pronto, gerado da definição (período com atalhos, datas opcionais, listas com o
 * padrão da definição, texto e sim ou não), validado em tempo real com `validarFormulario`, e o resultado abaixo, com os
 * botões de baixar o que está na tela. Os arquivos levam no nome o código e o período.
 */
export function FormularioFixo({
  id,
  formatos,
  podeExportar,
  hoje,
  execucao,
  onVoltar,
}: {
  id: string;
  formatos: readonly FormatoExportacao[];
  podeExportar: boolean;
  hoje: string;
  /** A especificação de uma execução do histórico (repetir): o formulário abre com os filtros dela. */
  execucao?: EspecificacaoNormalizada | null;
  onVoltar: () => void;
}) {
  const detalhe = useConsulta<DetalheRelatorioFixo>(`/relatorios/fixos/${encodeURIComponent(id)}`);
  const [editados, setEditados] = useState<Record<string, ValorFormulario> | null>(null);
  const [tocados, setTocados] = useState<ReadonlySet<string>>(() => new Set());
  const [mostrarTodos, setMostrarTodos] = useState(false);
  const [errosDaApi, setErrosDaApi] = useState<Record<string, string>>({});
  const [executados, setExecutados] = useState<Record<string, ValorFormulario> | null>(null);
  const [nomes, setNomes] = useState<Record<string, string>>({});
  // Os campos de referência com algum escolhido fora da lista do usuário (só na execução repetida do histórico).
  const [foraDaLista, setForaDaLista] = useState<Record<string, boolean>>({});
  const marcarFora = useMemo(() => {
    const porCampo = new Map<string, (fora: boolean) => void>();
    return (chave: string) => {
      if (!porCampo.has(chave)) porCampo.set(chave, (fora) => setForaDaLista((m) => (m[chave] === fora ? m : { ...m, [chave]: fora })));
      return porCampo.get(chave)!;
    };
  }, []);
  const execucao = useExecucao();
  const exportacao = useExportacao(hoje);
  const botaoGerar = useRef<HTMLButtonElement>(null);
  const d = detalhe.data;
  // Aberto o relatório, o foco vai para o título (quem usa leitor de tela ouve onde está; o Tab segue para o formulário).
  const titulo = useRef<HTMLHeadingElement>(null);
  const aberto = !!d;
  useEffect(() => {
    if (aberto) titulo.current?.focus();
  }, [aberto]);
  const iniciais = useMemo(() => (d ? valoresIniciais(d, execucao) : {}), [d, execucao]);
  const mudou = useMemo(() => !!d && !!execucao && !formularioDaExecucao(d, execucao).completo, [d, execucao]);
  const valores = editados ?? iniciais;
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
      // Nas datas, o foco vai para a que mostra o erro: a inicial quando falta, senão a final (como em IntervaloDeDatas).
      const v = primeiro && valores[primeiro.chave];
      const lado = ehIntervalo(v) && v.de ? 'ate' : 'de';
      if (primeiro) setTimeout(() => (document.getElementById(`fixo-${primeiro.chave}-${lado}`) ?? document.getElementById(`fixo-${primeiro.chave}`))?.focus(), 0);
      return false;
    }
    return true;
  };
  const voltarAosPadroes = () => {
    // Os padrões da definição (e não os da execução repetida, que abriram o formulário).
    setEditados(execucao ? { ...d.valoresIniciais } : null);
    setTocados(new Set());
    setErrosDaApi({});
    setMostrarTodos(false);
    // O botão some com os padrões de volta: o foco vai para o "Gerar relatório" (e não para o começo da página).
    setTimeout(() => botaoGerar.current?.focus(), 0);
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
  const exportar = (formato: FormatoExportacao, vals: Record<string, ValorFormulario>) =>
    void exportacao.baixar(formato, d.titulo, `/relatorios/fixos/${encodeURIComponent(id)}/exportar`, { valores: vals }, nomeDoArquivoFixo(d, periodoDoFormulario(d.formulario, vals), formato, hoje));
  /** Do formulário: com os filtros de agora (sem gerar na tela antes). */
  const baixar = (formato: FormatoExportacao) => {
    if (pronto()) exportar(formato, valores);
  };
  const desatualizado = !!executados && JSON.stringify(executados) !== JSON.stringify(valores);
  const noPadrao = JSON.stringify(valores) === JSON.stringify(d.valoresIniciais);
  const aviso = execucao ? avisoDaExecucao(mudou, Object.values(foraDaLista).some(Boolean)) : null;
  // Do resultado: com os filtros dele, para o arquivo trazer os mesmos números da tela (mesmo depois de mexer nos filtros).
  const acoesDoResultado =
    podeExportar && executados && !execucao.erro ? <BotoesExportar formatos={formatos} baixando={exportacao.baixando} onBaixar={(f) => exportar(f, executados)} rotulo="Baixar este resultado" /> : undefined;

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
            rotulos={f.tipo === 'datas' ? ['A partir de', 'Até'] : undefined}
          />
          {dicaDasDatas(f) && <p className="text-xs text-slate-600">{dicaDasDatas(f)}</p>}
        </fieldset>
      );
    }
    if (f.tipo === 'lista') {
      const lista = listaDe(v);
      if (campo?.tipo === 'referencia' && campo.lista)
        return (
          <div key={f.chave} className="sm:col-span-2">
            <ListaDaReferencia
              campo={f}
              lista={campo.lista}
              valor={lista}
              onChange={(x) => mudar(f.chave, x)}
              erro={erro}
              nomes={nomes}
              onNome={(i, n) => setNomes((m) => ({ ...m, [i]: n }))}
              onFora={marcarFora(f.chave)}
            />
          </div>
        );
      const opcoes = (campo?.valores ?? []).map((o) => ({ valor: o.valor, rotulo: o.rotulo }));
      if (f.multiplo) {
        // A lista que abre com um padrão (a situação "pendentes" do AG02 e do AG03) ganha os atalhos de voltar a ele e de
        // qualquer valor; sem nenhum marcado, o filtro sai.
        const atalhos = atalhosDaLista(f, (x) => opcoes.find((o) => o.valor === x)?.rotulo ?? x);
        const dica = f.ajuda ?? (!f.obrigatorio && lista.length === 0 ? `Sem escolha, o relatório traz qualquer ${f.rotulo.toLowerCase()}.` : null);
        return (
          <div key={f.chave} className="flex min-w-0 flex-col gap-2 sm:col-span-2">
            <SeletorOpcoes id={`fixo-${f.chave}`} rotulo={f.rotulo} obrigatorio={f.obrigatorio} opcoes={opcoes} selecionados={lista} onChange={(x) => mudar(f.chave, x)} outro={campo?.valoresAbertos} erro={erro} />
            {atalhos && (
              <AtalhosDeValores
                rotulo={`Atalhos de ${f.rotulo.toLowerCase()}`}
                itens={[
                  { chave: 'padrao', rotulo: atalhos.rotuloPadrao, ativo: mesmosValores(lista, atalhos.padrao), onEscolher: () => mudar(f.chave, atalhos.padrao) },
                  { chave: 'qualquer', rotulo: atalhos.rotuloQualquer, ativo: lista.length === 0, onEscolher: () => mudar(f.chave, []) },
                ]}
              />
            )}
            {dica && <p className="text-xs text-slate-600">{dica}</p>}
          </div>
        );
      }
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
          <h2 ref={titulo} tabIndex={-1} className="text-lg font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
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
            {aviso && (
              <Alert tone="warn" className="mb-4">
                {aviso}
              </Alert>
            )}
            <form className="flex flex-col gap-4" onSubmit={gerar} noValidate aria-label={`Filtros de ${d.titulo}`}>
              {d.formulario.some((f) => f.obrigatorio) && <RequiredLegend />}
              {d.formulario.length === 0 ? <p className="text-sm text-slate-700">Este relatório não tem filtros.</p> : <div className="grid gap-4 sm:grid-cols-2">{d.formulario.map(campoDoFormulario)}</div>}
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                <BotaoOcupavel ref={botaoGerar} type="submit" ocupado={execucao.carregando}>
                  {!execucao.carregando && <Play className="h-4 w-4" aria-hidden />} Gerar relatório
                </BotaoOcupavel>
                {podeExportar && <BotoesExportar formatos={formatos} baixando={exportacao.baixando} onBaixar={baixar} rotulo="Baixar com estes filtros" />}
                {!noPadrao && (
                  <Button variant="ghost" onClick={voltarAosPadroes}>
                    <RotateCcw className="h-4 w-4" aria-hidden /> Voltar aos padrões
                  </Button>
                )}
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
      <AreaDoResultado execucao={execucao} onPagina={(n) => executados && void executar(executados, n)} desatualizado={desatualizado} acoes={acoesDoResultado} />
    </div>
  );
}
