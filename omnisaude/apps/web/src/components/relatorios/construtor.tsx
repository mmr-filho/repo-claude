'use client';

import {
  colunasDoResultado,
  descreverFiltros,
  descreverPeriodo,
  LIMITES_RELATORIO,
  MODOS_RELATORIO,
  ROTULOS_MODO_RELATORIO,
  rotuloDoCampo,
  type CampoCatalogo,
  type ErroEspecificacao,
  type EspecificacaoRelatorio,
  type FontePermitida,
  type FormatoExportacao,
  type ModeloRelatorio,
  type PendenciaRespostaIa,
  type RespostaCatalogo,
  type RespostaMontarIa,
  type ResultadoRelatorio,
} from '@omnisaude/shared/relatorios';
import { AlertTriangle, ArrowLeft, Play, Plus, Save, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFolgaDoRodape } from '@/components/agenda/hooks';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  alvoDoCaminho,
  blocoDoCaminho,
  camposDeFiltro,
  camposDeGrupo,
  camposDePeriodo,
  conferirConstrutor,
  erroDoCaminho,
  especificacaoMudou,
  estadoInicial,
  lugarDoErro,
  mapaDeErros,
  mensagemNoCampo,
  mover,
  novoFiltro,
  novoTotalizador,
  novoUid,
  opcoesDeOrdem,
  periodoDoAtalho,
  type EstadoConstrutor,
  type PeriodoTela,
} from './construtor-estado';
import { EscolherColunas, LinhaColuna, LinhaGrupo, LinhaOrdem, LinhaTotal } from './construtor-partes';
import { AtalhosDePeriodo, IntervaloDeDatas } from './controles';
import { LinhaFiltro, type ErroNoCampo } from './filtro';
import { alvosDaPendencia, aplicacaoDaResposta, confirmarAntesDeTrocar, corpoDaExecucao, painelDaIa, pedidoIaRecusado, pendenciaAberta, pendenciasNaTela, type PendenciaNaTela, type VinculoIa } from './ia-regras';
import { ID_DO_PEDIDO_IA, PainelIa } from './painel-ia';
import { avisoDoPdf, chaveDoRelativo, erroDoRelatorio, intervaloDoAtalho } from './relatorios-regras';
import { AreaDoResultado, BotaoOcupavel, BotoesExportar, useCadastroDoPdf, useExecucao, useExportacao } from './resultado';
import { DialogoSalvarModelo } from './salvar-modelo';

/**
 * Como o construtor abre: vazio (escolher a fonte), com um modelo para alterar ou com uma especificação do histórico.
 * `ia`: com o painel "Montar com a IA" aberto e o foco no pedido (o botão da lista e o endereço antigo do BI).
 */
export interface AberturaConstrutor {
  estado?: EstadoConstrutor;
  modelo?: ModeloRelatorio;
  ia?: boolean;
}

/** O que a prévia e o arquivo usam: a especificação do construtor, o título e o vínculo com o pedido à IA que a montou. */
interface Pronto {
  especificacao: EspecificacaoRelatorio;
  titulo: string;
  vinculo: VinculoIa | null;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/**
 * Construtor de relatórios: fonte, período, colunas (ordem por botões, sem arrastar), filtros por tipo, grupos,
 * totais e ordenação, com a validação do contrato em tempo real (o erro no próprio campo, depois que a pessoa mexe nele,
 * ou em todos ao gerar), a prévia na tela, os arquivos e o modelo salvo. No relatório novo, o painel "Montar com a IA"
 * preenche o construtor pelo pedido em português (com as pendências marcadas no lugar delas); a prévia e o arquivo vão
 * com a origem IA enquanto a especificação é a que a IA montou, e AVULSO depois de qualquer mudança.
 */
export function Construtor({ catalogo, hoje, abertura, onFechar, onModeloSalvo }: { catalogo: RespostaCatalogo; hoje: string; abertura: AberturaConstrutor; onFechar: () => void; onModeloSalvo: () => void }) {
  const toast = useToast();
  // Os avisos sobem acima da barra do Gerar prévia, do Salvar e do Exportar (ui/toast.tsx).
  const rodape = useFolgaDoRodape();
  const [estado, setEstado] = useState<EstadoConstrutor | null>(abertura.estado ?? null);
  const [modelo, setModelo] = useState<ModeloRelatorio | null>(abertura.modelo ?? null);
  const [tocados, setTocados] = useState<ReadonlySet<string>>(() => new Set());
  const [mostrarTodos, setMostrarTodos] = useState(false);
  const [errosDaApi, setErrosDaApi] = useState<ErroEspecificacao[]>([]);
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const [colunasAberto, setColunasAberto] = useState(false);
  const [salvar, setSalvar] = useState<'novo' | 'alterar' | null>(null);
  const [executado, setExecutado] = useState<Pronto | null>(null);
  const [aviso, setAviso] = useState('');
  // A IA (entrega 6), só no relatório novo (some quando ele vira modelo, salvo no meio do caminho): o painel (some, ou
  // fica desativado com o motivo, pela disponibilidade do catálogo), aberto no novo vazio e pelo "Montar com a IA",
  // fechado na cópia e no histórico; o vínculo da especificação com o pedido que a montou (a origem IA) e as pendências.
  const painel = modelo ? null : painelDaIa(catalogo.ia);
  const [iaAberta, setIaAberta] = useState(() => !!abertura.ia || !abertura.estado);
  const [vinculo, setVinculo] = useState<VinculoIa | null>(null);
  const [pendenciasIa, setPendenciasIa] = useState<PendenciaRespostaIa[]>([]);
  // A lista das fontes abre fechada quando o construtor já vem com a fonte (o modelo, a cópia, o histórico): a escolhida
  // e "Trocar a fonte" (no celular, as fontes com a descrição ocupam algumas telas antes do período); no novo, aberta.
  const [listaDasFontes, setListaDasFontes] = useState(() => !abertura.estado?.fonte);
  const resumo = useRef<HTMLDivElement>(null);
  // O foco no resumo dos erros, depois do render que o mostra: ao gerar com erro na tela e quando a API recusa a
  // especificação (a resposta chega fora do clique, e o resumo ainda não existia).
  const [focoNoResumo, setFocoNoResumo] = useState(0);
  useEffect(() => {
    if (focoNoResumo) resumo.current?.focus();
  }, [focoNoResumo]);
  // Foco no título ao abrir o construtor (o botão que o abriu some com a lista); aberto pelo "Montar com a IA", no pedido.
  const tituloDaVista = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const pedido = abertura.ia ? document.querySelector<HTMLTextAreaElement>(`#${ID_DO_PEDIDO_IA}:not(:disabled)`) : null;
    if (pedido) pedido.focus();
    else tituloDaVista.current?.focus();
    // Só ao abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const execucao = useExecucao();
  const exportacao = useExportacao(hoje);
  const pode = catalogo.pode;

  const fonte: FontePermitida | undefined = estado ? catalogo.fontes.find((f) => f.chave === estado.fonte) : undefined;
  const conf = useMemo(() => (estado ? conferirConstrutor(estado, catalogo.fontes, hoje, catalogo.chaves) : null), [estado, catalogo.fontes, catalogo.chaves, hoje]);
  const erros = useMemo(() => [...(conf?.erros ?? []), ...errosDaApi], [conf, errosDaApi]);
  const mapa = useMemo(() => mapaDeErros(erros), [erros]);
  const onNome = useCallback((id: string, nome: string) => setNomes((n) => (n[id] === nome ? n : { ...n, [id]: nome })), []);
  const titulo = estado?.titulo.trim() || fonte?.rotulo || 'Relatório';
  // A fonte do modelo ou da execução que não está no catálogo do papel (desligada pela instituição ou sem acesso): a
  // mensagem do contrato, e o construtor só deixa escolher outra fonte.
  const foraDoCatalogo = !!estado?.fonte && !fonte;
  const motivoDaFonte = foraDoCatalogo ? (conf?.erros.find((e) => e.caminho === 'fonte')?.mensagem ?? 'A fonte deste relatório não está no seu catálogo.') : null;
  // O aviso das colunas no PDF (a conta do PDF da API, com os tipos de vaga que a instituição cadastrou), antes de baixar;
  // não impede o download.
  const comPdf = pode.exportar && catalogo.formatos.includes('pdf');
  const cadastro = useCadastroDoPdf(comPdf ? conf?.normalizada : null);
  const pdf = useMemo(() => (comPdf ? avisoDoPdf(conf?.normalizada, { cadastro }) : null), [comPdf, conf, cadastro]);
  const verAvisoDoPdf = () => {
    const alvo = document.getElementById('construtor-aviso-pdf');
    alvo?.scrollIntoView({ block: 'center' });
    alvo?.focus({ preventScroll: true });
  };
  const alterado = !!modelo && !!conf && especificacaoMudou(modelo.especificacao, conf.especificacao);
  const desatualizado = !!executado && !!conf && (executado.titulo !== titulo || especificacaoMudou(executado.especificacao, conf.especificacao));
  // A origem da próxima execução: IA enquanto a especificação é a que a IA montou; depois de mudar, AVULSO.
  const origemIa = useMemo(() => !!vinculo && !!conf && corpoDaExecucao(vinculo, conf.especificacao).origem === 'IA', [vinculo, conf]);
  const pendencias = useMemo(() => pendenciasNaTela(pendenciasIa, estado, fonte), [pendenciasIa, estado, fonte]);
  const pendenciaDoFiltro = (uid: string) => pendencias.find((p) => p.lugar.tipo === 'filtro' && p.lugar.uid === uid && pendenciaAberta(p));
  const filtrosPendentes = pendencias.flatMap((p) => (p.lugar.tipo === 'novo_filtro' ? [{ ...p, campo: p.lugar.campo }] : []));

  const erro: ErroNoCampo = (caminho, exato = false, rotulo) => {
    if (!estado || !(mostrarTodos || tocados.has(blocoDoCaminho(caminho, estado)))) return undefined;
    const m = erroDoCaminho(mapa, caminho, exato);
    return m ? mensagemNoCampo(m, rotulo) : undefined;
  };
  const mudar = (f: (e: EstadoConstrutor) => EstadoConstrutor, ...blocos: string[]) => {
    setEstado((e) => (e ? f(e) : e));
    setErrosDaApi([]);
    if (blocos.length) setTocados((t) => new Set([...t, ...blocos]));
  };
  const focarResumo = () => setFocoNoResumo((n) => n + 1);
  const mostrarErros = () => {
    setMostrarTodos(true);
    focarResumo();
  };

  const escolherFonte = (f: FontePermitida) => {
    if (estado?.fonte === f.chave) return;
    if (
      estado &&
      (estado.filtros.length || estado.filtrosDoDetalhe.length || estado.agrupamentos.length || estado.totalizadores.length) &&
      !window.confirm('Trocar a fonte recomeça as colunas, os filtros, os grupos e os totais. Continuar?')
    )
      return;
    const anterior = estado ? catalogo.fontes.find((x) => x.chave === estado.fonte) : undefined;
    const novo = estadoInicial(f);
    setEstado({ ...novo, titulo: estado && estado.titulo.trim() && estado.titulo !== anterior?.rotulo ? estado.titulo : novo.titulo });
    setTocados(new Set());
    setMostrarTodos(false);
    setErrosDaApi([]);
    // As pendências da IA eram da fonte anterior.
    setPendenciasIa([]);
  };
  const trocarAFonte = () => {
    setListaDasFontes(true);
    setTimeout(() => document.querySelector<HTMLInputElement>('input[name="construtor-fonte"]:checked')?.focus(), 0);
  };

  /** A especificação pronta para a API, ou null (e os erros à mostra). */
  const pronto = (): Pronto | null => {
    if (!conf?.normalizada) {
      mostrarErros();
      return null;
    }
    return { especificacao: conf.especificacao, titulo, vinculo };
  };
  /** A API não aceitou o pedido à IA (a especificação não é a que ela montou, por exemplo): daqui em diante, AVULSO. */
  const esquecerVinculo = () => {
    setVinculo(null);
    setExecutado((x) => (x ? { ...x, vinculo: null } : x));
  };
  const pedirExecucao = async (p: Pronto, pagina: number): Promise<ResultadoRelatorio> => {
    const corpo = corpoDaExecucao(p.vinculo, p.especificacao);
    try {
      return await api.post<ResultadoRelatorio>('/relatorios/executar', { ...corpo, pagina, titulo: p.titulo });
    } catch (err) {
      if (corpo.origem !== 'IA' || !pedidoIaRecusado(err)) throw err;
      esquecerVinculo();
      return api.post<ResultadoRelatorio>('/relatorios/executar', { especificacao: p.especificacao, pagina, titulo: p.titulo, origem: 'AVULSO' });
    }
  };
  const executar = (p: Pronto, pagina: number) =>
    execucao.executar(async () => {
      try {
        return await pedirExecucao(p, pagina);
      } catch (err) {
        const e = erroDoRelatorio(err);
        if (e.erros.length) {
          setErrosDaApi(e.erros);
          setMostrarTodos(true);
          focarResumo();
        }
        throw err;
      }
    });
  const gerar = () => {
    const p = pronto();
    if (!p) return;
    setExecutado(p);
    void executar(p, 1);
  };
  const baixar = (formato: FormatoExportacao) => {
    const p = pronto();
    if (!p) return;
    const corpo = corpoDaExecucao(p.vinculo, p.especificacao);
    void exportacao.baixar(formato, p.titulo, '/relatorios/exportar', { ...corpo, titulo: p.titulo }, undefined, (err) => {
      if (corpo.origem !== 'IA' || !pedidoIaRecusado(err)) return null;
      esquecerVinculo();
      return { especificacao: p.especificacao, titulo: p.titulo, origem: 'AVULSO' };
    });
  };
  const abrirSalvar = (modo: 'novo' | 'alterar') => {
    if (pronto()) setSalvar(modo);
  };
  const salvo = (m: ModeloRelatorio) => {
    toast.success(salvar === 'alterar' ? 'Alterações salvas no modelo.' : `Modelo "${m.nome}" salvo.`);
    setModelo(m);
    setSalvar(null);
    onModeloSalvo();
  };
  const fechar = () => {
    // O que a IA montou e não foi salvo também se perde.
    const pendente = modelo ? alterado : !!estado && (tocados.size > 0 || !!vinculo);
    if (pendente && !window.confirm('Sair do construtor sem salvar? As mudanças se perdem.')) return;
    onFechar();
  };
  const anunciarPosicao = (nome: string, posicao: number, total: number) => setAviso(`${nome}: posição ${posicao} de ${total}.`);

  /** O construtor com o que a IA montou: o estado novo (a fonte escolhida, fechada), o vínculo e as pendências; a prévia anterior sai. */
  const aplicarIa = (r: RespostaMontarIa) => {
    const a = aplicacaoDaResposta(r, catalogo.fontes);
    if (!a) return;
    setEstado(a.estado);
    setVinculo(a.vinculo);
    setPendenciasIa(a.pendencias);
    setTocados(new Set());
    setMostrarTodos(false);
    setErrosDaApi([]);
    setListaDasFontes(!catalogo.fontes.some((f) => f.chave === a.estado.fonte));
    setExecutado(null);
    execucao.limpar();
    exportacao.limparErro();
  };
  /** Leva à pendência: o valor do filtro do campo ou a caixa das pendências do cartão Filtros. */
  const irParaPendencia = (p: PendenciaNaTela) => {
    const alvo = alvosDaPendencia(p)
      .map((id) => document.getElementById(id))
      .find((el) => !!el);
    alvo?.scrollIntoView({ block: 'center' });
    alvo?.focus({ preventScroll: true });
  };
  /** "Montar à mão": leva à fonte (a escolhida ou a primeira da lista). */
  const montarAMao = () => {
    const alvo = document.querySelector<HTMLElement>('input[name="construtor-fonte"]:checked') ?? document.querySelector<HTMLElement>('input[name="construtor-fonte"]') ?? document.getElementById('construtor-fonte');
    alvo?.scrollIntoView({ block: 'center' });
    alvo?.focus({ preventScroll: true });
  };
  /** O filtro do campo da pendência, com o foco no valor (a caixa da pendência some com ele). */
  const adicionarFiltroDaPendencia = (campo: CampoCatalogo) => {
    const novo = novoFiltro(campo);
    mudar((e) => ({ ...e, filtros: [...e.filtros, novo] }));
    setTimeout(() => (document.getElementById(`filtro-${novo.uid}-valor-0`) ?? document.getElementById(`filtro-${novo.uid}-campo`))?.focus(), 0);
  };

  // Período: o atalho ativo, "Intervalo" ou "Sem período".
  const periodo = estado?.periodo;
  const atalhoAtivo = !periodo ? null : periodo.tipo === 'nenhum' ? 'nenhum' : periodo.tipo === 'absoluto' ? 'intervalo' : chaveDoRelativo(periodo);
  const mudarPeriodo = (p: PeriodoTela) => mudar((e) => ({ ...e, periodo: p }), 'periodo');
  let descricaoPeriodo = '';
  try {
    descricaoPeriodo = periodo && periodo.tipo !== 'nenhum' ? descreverPeriodo({ ...periodo }, hoje) : 'Sem período: todos os registros que os filtros pegarem.';
  } catch {
    descricaoPeriodo = '';
  }

  const usadosEmGrupo = estado?.agrupamentos.map((g) => g.campo) ?? [];
  const grupoLivre = fonte ? camposDeGrupo(fonte).find((c) => !usadosEmGrupo.includes(c.chave)) : undefined;
  const opcoesOrdem = estado && fonte ? opcoesDeOrdem(estado, fonte) : [];
  const ordemLivre = opcoesOrdem.find((o) => !estado?.ordenacao.some((x) => x.campo === o.valor));
  const filtraveis = fonte ? camposDeFiltro(fonte) : [];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 ref={tituloDaVista} tabIndex={-1} className="text-lg font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
            {modelo ? `Alterar modelo: ${modelo.nome}` : 'Novo relatório'}
          </h2>
          <p className="text-sm text-slate-600">
            {painel?.visivel && painel.ativo ? 'Descreva o relatório para a IA montar, ou escolha a fonte, o período, as colunas e os filtros.' : 'Escolha a fonte, o período, as colunas e os filtros.'} Gere a prévia,
            baixe o arquivo ou salve como modelo.
          </p>
          {modelo && alterado && (
            <Badge tone="amber" className="mt-1">
              Alterações não salvas
            </Badge>
          )}
          {vinculo && (
            <Badge tone={origemIa ? 'violet' : 'slate'} className="mt-1">
              {origemIa && <Sparkles className="h-3 w-3" aria-hidden />}
              {origemIa ? 'Montado com a IA' : 'Mudado depois da IA'}
            </Badge>
          )}
        </div>
        <Button variant="ghost" onClick={fechar}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar aos modelos
        </Button>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {aviso}
      </p>

      {painel?.visivel && (
        <PainelIa
          painel={painel}
          limites={catalogo.ia?.limites}
          fuso={catalogo.fusoHorario}
          fontes={catalogo.fontes}
          aberto={iaAberta}
          onAlternar={() => setIaAberta((a) => !a)}
          sujo={confirmarAntesDeTrocar(estado, tocados)}
          onMontado={aplicarIa}
          pendencias={pendencias}
          onIrPara={irParaPendencia}
          onManual={montarAMao}
        />
      )}

      {mostrarTodos && erros.length > 0 && estado && (
        <div ref={resumo} tabIndex={-1} role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600">
          <p className="font-semibold">{erros.length === 1 ? 'Corrija 1 item para gerar o relatório:' : `Corrija ${erros.length} itens para gerar o relatório:`}</p>
          <ul className="mt-1 list-disc pl-5">
            {erros.slice(0, 12).map((e, i) => {
              // O lugar na frente: o mesmo campo que saiu do catálogo dá a mesma mensagem na coluna, no grupo e no total.
              const lugar = lugarDoErro(e.caminho);
              return (
                <li key={`${e.caminho}-${i}`}>
                  <button type="button" className="text-left underline underline-offset-2 hover:no-underline" onClick={() => document.getElementById(alvoDoCaminho(e.caminho, estado))?.focus()}>
                    {lugar && <span className="font-semibold">{lugar}: </span>}
                    {e.mensagem}
                  </button>
                </li>
              );
            })}
          </ul>
          {erros.length > 12 && <p className="mt-1">E mais {erros.length - 12}.</p>}
        </div>
      )}

      <Card>
        <CardBody className="flex flex-col gap-4">
          <fieldset className="min-w-0">
            <legend className="text-sm font-semibold text-slate-900">Fonte de dados</legend>
            <p className="text-xs text-slate-600">O relatório só mostra o que a tela equivalente mostraria ao seu papel.</p>
            {motivoDaFonte && (
              <Alert tone="warn" className="mt-2" title={modelo ? 'A fonte deste modelo não está disponível' : 'A fonte deste relatório não está disponível'}>
                {motivoDaFonte}
                {modelo ? ' O modelo continua salvo como está.' : ''}
                {catalogo.fontes.length > 0 ? ' Para montar outro relatório, escolha uma das fontes abaixo.' : ''}
              </Alert>
            )}
            {catalogo.fontes.length === 0 ? (
              <Alert tone="warn" className="mt-2">
                Seu papel não tem acesso a nenhuma fonte de dados de relatório.
              </Alert>
            ) : fonte && !listaDasFontes ? (
              <div
                id="construtor-fonte"
                tabIndex={-1}
                className="mt-2 flex flex-col gap-3 rounded-lg border border-brand-600 bg-brand-50 p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                    {fonte.rotulo}
                    <Badge tone={fonte.escopo === 'rede' ? 'blue' : 'slate'}>{fonte.escopo === 'rede' ? 'Rede' : 'Sua unidade'}</Badge>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">{fonte.descricao}</p>
                </div>
                <Button variant="secondary" size="sm" className="shrink-0 self-start" onClick={trocarAFonte}>
                  Trocar a fonte
                </Button>
              </div>
            ) : (
              <div id="construtor-fonte" tabIndex={-1} className="mt-2 grid gap-2 focus:outline-none sm:grid-cols-2 lg:grid-cols-3">
                {catalogo.fontes.map((f) => {
                  const ativa = estado?.fonte === f.chave;
                  return (
                    <label key={f.chave} className={cn('flex cursor-pointer items-start gap-3 rounded-lg border p-3', ativa ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:bg-slate-50')}>
                      <input type="radio" name="construtor-fonte" className="mt-1 h-4 w-4 shrink-0 accent-brand-700" checked={ativa} onChange={() => escolherFonte(f)} />
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                          {f.rotulo}
                          <Badge tone={f.escopo === 'rede' ? 'blue' : 'slate'}>{f.escopo === 'rede' ? 'Rede' : 'Sua unidade'}</Badge>
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-600">{f.descricao}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
            {estado && !foraDoCatalogo && erro('fonte', true) && <p className="mt-1 text-xs font-medium text-red-700">{erro('fonte', true)}</p>}
          </fieldset>
          {estado && !foraDoCatalogo && (
            <Field label="Título do relatório" htmlFor="construtor-titulo" hint="Sai no alto da tela, do PDF e no nome do arquivo." error={erro('titulo', true)}>
              <Input id="construtor-titulo" value={estado.titulo} maxLength={LIMITES_RELATORIO.titulo + 20} onChange={(e) => mudar((x) => ({ ...x, titulo: e.target.value }), 'titulo')} autoComplete="off" />
            </Field>
          )}
        </CardBody>
      </Card>

      {estado && fonte && periodo && (
        <>
          <Card>
            <CardHeader
              title="Período"
              description={fonte.periodoObrigatorio ? `Obrigatório em ${fonte.rotulo}. Os atalhos acompanham o dia em que o relatório roda.` : 'Opcional. Os atalhos acompanham o dia em que o relatório roda.'}
            />
            <CardBody className="flex flex-col gap-3">
              {camposDePeriodo(fonte).length > 1 && (
                <Field label="Data usada no período" htmlFor="construtor-periodo-campo" error={erro('periodo.campo', true)} className="sm:max-w-xs">
                  <Select id="construtor-periodo-campo" value={periodo.campo} onChange={(e) => mudarPeriodo({ ...periodo, campo: e.target.value })}>
                    {camposDePeriodo(fonte).map((c) => (
                      <option key={c.chave} value={c.chave}>
                        {c.rotulo}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <AtalhosDePeriodo
                id="construtor-periodo"
                rotulo="Período"
                ativo={atalhoAtivo}
                onAtalho={(chave) => {
                  const p = periodoDoAtalho(chave, periodo.campo);
                  if (p) mudarPeriodo(p);
                }}
                onIntervalo={() => {
                  const atual = periodo.tipo === 'relativo' && atalhoAtivo ? intervaloDoAtalho(atalhoAtivo, hoje) : null;
                  mudarPeriodo({ tipo: 'absoluto', campo: periodo.campo, de: periodo.tipo === 'absoluto' ? periodo.de : (atual?.de ?? hoje), ate: periodo.tipo === 'absoluto' ? periodo.ate : (atual?.ate ?? hoje) });
                }}
                extra={fonte.periodoObrigatorio ? undefined : { chave: 'nenhum', rotulo: 'Sem período', onEscolher: () => mudarPeriodo({ tipo: 'nenhum', campo: periodo.campo }) }}
              />
              {periodo.tipo === 'absoluto' && (
                <IntervaloDeDatas
                  id="construtor-periodo"
                  de={periodo.de}
                  ate={periodo.ate}
                  obrigatorio
                  onChange={(v) => mudarPeriodo({ ...periodo, ...v })}
                  erroDe={erro('periodo.de', true)}
                  erroAte={erro('periodo.ate', true)}
                />
              )}
              {descricaoPeriodo && <p className="text-sm text-slate-700">{descricaoPeriodo}</p>}
              {erro('periodo', true) && <p className="text-xs font-medium text-red-700">{erro('periodo', true)}</p>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Tipo e colunas" />
            <CardBody className="flex flex-col gap-4">
              <fieldset id="construtor-modo" tabIndex={-1} className="min-w-0 focus:outline-none">
                <legend className="text-sm font-medium text-slate-700">Tipo de relatório</legend>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {MODOS_RELATORIO.map((m) => (
                    <label key={m} className={cn('flex cursor-pointer items-start gap-3 rounded-lg border p-3', estado.modo === m ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:bg-slate-50')}>
                      <input
                        type="radio"
                        name="construtor-modo"
                        className="mt-1 h-4 w-4 shrink-0 accent-brand-700"
                        checked={estado.modo === m}
                        onChange={() => mudar((e) => ({ ...e, modo: m }), 'modo', 'filtrosDoDetalhe')}
                      />
                      <span>
                        <span className="font-medium text-slate-900">{ROTULOS_MODO_RELATORIO[m]}</span>
                        <span className="block text-xs text-slate-600">
                          {m === 'analitico' ? 'Lista os registros, com as quebras e os subtotais dos grupos.' : 'Mostra uma linha por grupo do último nível, com os totais.'}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
                {estado.modo === 'sintetico' && erro('filtrosDoDetalhe', true) && <p className="mt-1 text-xs font-medium text-red-700">{erro('filtrosDoDetalhe', true)}</p>}
              </fieldset>
              {estado.modo === 'analitico' ? (
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 id="construtor-colunas-titulo" tabIndex={-1} className="text-sm font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
                      Colunas ({estado.colunas.length})
                    </h3>
                    <Button id="construtor-colunas" variant="secondary" size="sm" onClick={() => setColunasAberto(true)} disabled={estado.colunas.length >= LIMITES_RELATORIO.colunas}>
                      <Plus className="h-4 w-4" aria-hidden /> Adicionar colunas
                    </Button>
                  </div>
                  {/* O "Adicionar colunas" desabilitado diz por quê. */}
                  {estado.colunas.length >= LIMITES_RELATORIO.colunas && <p className="mt-1 text-xs text-slate-600">No limite de {LIMITES_RELATORIO.colunas} colunas: tire uma para pôr outra.</p>}
                  {erro('colunas', true) && <p className="mt-1 text-xs font-medium text-red-700">{erro('colunas', true)}</p>}
                  <ol className="mt-2 flex flex-col gap-2" aria-label="Colunas do relatório, na ordem">
                    {estado.colunas.map((c, i) => (
                      <LinhaColuna
                        key={c.uid}
                        coluna={c}
                        fonte={fonte}
                        indice={i}
                        total={estado.colunas.length}
                        prefixo={`colunas.${i}`}
                        erro={erro}
                        onChange={(nova) => mudar((e) => ({ ...e, colunas: e.colunas.map((x) => (x.uid === nova.uid ? nova : x)) }), `coluna:${c.uid}`)}
                        onMover={(d) => {
                          mudar((e) => ({ ...e, colunas: mover(e.colunas, i, d) }), 'colunas');
                          anunciarPosicao(rotuloDoCampo(fonte, c.campo), i + d + 1, estado.colunas.length);
                        }}
                        onRemover={() => {
                          mudar((e) => ({ ...e, colunas: e.colunas.filter((x) => x.uid !== c.uid) }), 'colunas');
                          setAviso(`Coluna ${rotuloDoCampo(fonte, c.campo)} tirada.`);
                          setTimeout(() => document.getElementById('construtor-colunas')?.focus(), 0);
                        }}
                      />
                    ))}
                  </ol>
                  <EscolherColunas
                    aberto={colunasAberto}
                    onFechar={() => setColunasAberto(false)}
                    focoSemOBotao={() => document.getElementById('construtor-colunas-titulo')}
                    fonte={fonte}
                    usadas={estado.colunas.map((c) => c.campo)}
                    onAdicionar={(campos) => {
                      mudar((e) => ({ ...e, colunas: [...e.colunas, ...campos.map((campo) => ({ uid: novoUid('c'), campo, rotulo: '' }))] }), 'colunas');
                      setAviso(`${plural(campos.length, 'coluna adicionada', 'colunas adicionadas')} no fim da lista.`);
                    }}
                  />
                </div>
              ) : (
                <Alert tone="info">No sintético, cada linha é um grupo do último nível, com os totais. Escolha os grupos e os totais abaixo; sem total, o relatório conta as linhas (Quantidade).</Alert>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Filtros" description="Todos os filtros valem juntos. Num mesmo filtro, os valores escolhidos valem um ou outro." />
            <CardBody className="flex flex-col gap-3">
              {/* As pendências da IA num campo sem filtro (a pessoa citada pelo nome, por exemplo): o filtro a adicionar. */}
              {filtrosPendentes.length > 0 && (
                <div id="construtor-pendencias" tabIndex={-1} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600">
                  <p className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden /> {filtrosPendentes.length === 1 ? 'Pendência da IA' : 'Pendências da IA'}
                  </p>
                  <ul className="mt-1 flex flex-col gap-2">
                    {filtrosPendentes.map((p) => (
                      <li key={p.chave} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <span className="min-w-0 break-words">{p.mensagem}</span>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="shrink-0 self-start sm:self-auto"
                          disabled={estado.filtros.length >= LIMITES_RELATORIO.filtros}
                          onClick={() => adicionarFiltroDaPendencia(p.campo)}
                        >
                          <Plus className="h-4 w-4" aria-hidden /> Adicionar o filtro {p.rotulo}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {estado.filtros.length > 0 && (
                <ol className="flex flex-col gap-3">
                  {estado.filtros.map((f, i) => (
                    <li key={f.uid}>
                      <LinhaFiltro
                        filtro={f}
                        fonte={fonte.chave}
                        campos={filtraveis}
                        prefixo={`filtros.${i}`}
                        erro={erro}
                        hoje={hoje}
                        legenda={`Filtro ${i + 1}`}
                        rotuloRemover={`Tirar o filtro ${i + 1}`}
                        pendencia={pendenciaDoFiltro(f.uid)?.mensagem}
                        onChange={(novo) => mudar((e) => ({ ...e, filtros: e.filtros.map((x) => (x.uid === novo.uid ? novo : x)) }), `filtro:${f.uid}`)}
                        onRemover={() => {
                          mudar((e) => ({ ...e, filtros: e.filtros.filter((x) => x.uid !== f.uid) }), 'filtros');
                          setTimeout(() => document.getElementById('construtor-filtros')?.focus(), 0);
                        }}
                        nomes={nomes}
                        onNome={onNome}
                      />
                    </li>
                  ))}
                </ol>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  id="construtor-filtros"
                  variant="secondary"
                  size="sm"
                  disabled={estado.filtros.length >= LIMITES_RELATORIO.filtros || !filtraveis[0]}
                  onClick={() => {
                    const novo = filtraveis[0] ? novoFiltro(filtraveis[0]) : null;
                    if (!novo) return;
                    mudar((e) => ({ ...e, filtros: [...e.filtros, novo] }));
                    setTimeout(() => document.getElementById(`filtro-${novo.uid}-campo`)?.focus(), 0);
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Adicionar filtro
                </Button>
                {erro('filtros', true) && <p className="text-xs font-medium text-red-700">{erro('filtros', true)}</p>}
              </div>
              {/* Os filtros do detalhe vêm de um modelo ou de uma execução (a tela não cria): ficam ao salvar e saem aqui. */}
              {estado.filtrosDoDetalhe.length > 0 && (
                <div id="construtor-detalhe" tabIndex={-1} className="flex flex-col gap-3 rounded-lg border-t border-slate-100 pt-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Filtros do detalhe ({estado.filtrosDoDetalhe.length})</h3>
                    <p className="text-sm text-slate-600">
                      Escolhem as linhas que aparecem no detalhe. As outras linhas do período e dos filtros acima continuam contando nos grupos, nos subtotais e no total geral. Tire o filtro para listar todas.
                    </p>
                  </div>
                  {erro('filtrosDoDetalhe', true) && <p className="text-xs font-medium text-red-700">{erro('filtrosDoDetalhe', true)}</p>}
                  <ol className="flex flex-col gap-3">
                    {estado.filtrosDoDetalhe.map((f, i) => (
                      <li key={f.uid}>
                        <LinhaFiltro
                          filtro={f}
                          fonte={fonte.chave}
                          campos={filtraveis}
                          prefixo={`filtrosDoDetalhe.${i}`}
                          erro={erro}
                          hoje={hoje}
                          legenda={`Filtro do detalhe ${i + 1}`}
                          rotuloRemover={`Tirar o filtro do detalhe ${i + 1}`}
                          onChange={(novo) => mudar((e) => ({ ...e, filtrosDoDetalhe: e.filtrosDoDetalhe.map((x) => (x.uid === novo.uid ? novo : x)) }), `detalhe:${f.uid}`)}
                          onRemover={() => {
                            const restam = estado.filtrosDoDetalhe.length - 1;
                            mudar((e) => ({ ...e, filtrosDoDetalhe: e.filtrosDoDetalhe.filter((x) => x.uid !== f.uid) }), 'filtrosDoDetalhe');
                            setAviso(restam ? `Filtro do detalhe ${i + 1} tirado.` : 'Filtros do detalhe tirados: o detalhe lista todas as linhas.');
                            setTimeout(() => document.getElementById(restam ? 'construtor-detalhe' : 'construtor-filtros')?.focus(), 0);
                          }}
                          nomes={nomes}
                          onNome={onNome}
                        />
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Grupos e totais" description="Quebre o relatório em até 4 níveis, cada um com cabeçalho e subtotal, como nos relatórios do sistema anterior." />
            <CardBody className="flex flex-col gap-4">
              {estado.agrupamentos.length > 0 && (
                <ol className="flex flex-col gap-3">
                  {estado.agrupamentos.map((g, i) => (
                    <LinhaGrupo
                      key={g.uid}
                      grupo={g}
                      fonte={fonte}
                      indice={i}
                      total={estado.agrupamentos.length}
                      usados={usadosEmGrupo}
                      periodo={estado.periodo}
                      prefixo={`agrupamentos.${i}`}
                      erro={erro}
                      onChange={(novo) => mudar((e) => ({ ...e, agrupamentos: e.agrupamentos.map((x) => (x.uid === novo.uid ? novo : x)) }), `grupo:${g.uid}`)}
                      onMover={(d) => {
                        mudar((e) => ({ ...e, agrupamentos: mover(e.agrupamentos, i, d) }), 'agrupamentos');
                        anunciarPosicao(`Grupo ${rotuloDoCampo(fonte, g.campo)}`, i + d + 1, estado.agrupamentos.length);
                      }}
                      onRemover={() => {
                        mudar((e) => ({ ...e, agrupamentos: e.agrupamentos.filter((x) => x.uid !== g.uid) }), 'agrupamentos');
                        setTimeout(() => document.getElementById('construtor-grupos')?.focus(), 0);
                      }}
                    />
                  ))}
                </ol>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  id="construtor-grupos"
                  variant="secondary"
                  size="sm"
                  disabled={estado.agrupamentos.length >= LIMITES_RELATORIO.niveisGrupo || !grupoLivre}
                  onClick={() => {
                    if (!grupoLivre) return;
                    const uid = novoUid('g');
                    mudar((e) => ({ ...e, agrupamentos: [...e.agrupamentos, { uid, campo: grupoLivre.chave, granularidade: 'dia', exibir: [], rotulo: '', incluirVazios: false }] }), `grupo:${uid}`);
                    setTimeout(() => document.getElementById(`grupo-${uid}-campo`)?.focus(), 0);
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Adicionar nível de grupo
                </Button>
                {erro('agrupamentos', true) && <p className="text-xs font-medium text-red-700">{erro('agrupamentos', true)}</p>}
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {estado.agrupamentos.length > 0 && (
                  <label className="flex items-center gap-2 text-sm text-slate-800">
                    <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={estado.subtotais} onChange={(e) => mudar((x) => ({ ...x, subtotais: e.target.checked }), 'subtotais')} />
                    Subtotal no fim de cada grupo
                  </label>
                )}
                <label className="flex items-center gap-2 text-sm text-slate-800">
                  <input
                    id="construtor-total-geral"
                    type="checkbox"
                    className="h-4 w-4 accent-brand-700"
                    checked={estado.totalGeral}
                    onChange={(e) => mudar((x) => ({ ...x, totalGeral: e.target.checked }), 'totalGeral')}
                  />
                  Total geral no fim
                </label>
              </div>
              {erro('totalGeral', true) && <p className="text-xs font-medium text-red-700">{erro('totalGeral', true)}</p>}

              <div className="flex flex-col gap-3 border-t border-slate-100 pt-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Totais</h3>
                  <p className="text-sm text-slate-600">
                    Calculados em cada grupo e no total geral{estado.modo === 'sintetico' ? ', e em cada linha' : ''}: quantidade, soma, média, contagem com condição (como "não compareceram") e cálculo entre totais (como
                    "restante = cotas menos usadas").
                  </p>
                </div>
                {estado.totalizadores.length > 0 && (
                  <ol className="flex flex-col gap-3">
                    {estado.totalizadores.map((t, i) => (
                      <LinhaTotal
                        key={t.uid}
                        total={t}
                        todos={estado.totalizadores}
                        fonte={fonte}
                        indice={i}
                        prefixo={`totalizadores.${i}`}
                        erro={erro}
                        hoje={hoje}
                        onChange={(novo) => mudar((e) => ({ ...e, totalizadores: e.totalizadores.map((x) => (x.uid === novo.uid ? novo : x)) }), `total:${t.uid}`)}
                        onRemover={() => {
                          mudar((e) => ({ ...e, totalizadores: e.totalizadores.filter((x) => x.uid !== t.uid) }), 'totalizadores');
                          setTimeout(() => document.getElementById('construtor-totais')?.focus(), 0);
                        }}
                        nomes={nomes}
                        onNome={onNome}
                      />
                    ))}
                  </ol>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    id="construtor-totais"
                    variant="secondary"
                    size="sm"
                    disabled={estado.totalizadores.length >= LIMITES_RELATORIO.totalizadores}
                    onClick={() => {
                      const novo = novoTotalizador(estado.totalizadores);
                      mudar((e) => ({ ...e, totalizadores: [...e.totalizadores, novo] }), `total:${novo.uid}`);
                      setTimeout(() => document.getElementById(`total-${novo.uid}-funcao`)?.focus(), 0);
                    }}
                  >
                    <Plus className="h-4 w-4" aria-hidden /> Adicionar total
                  </Button>
                  {erro('totalizadores', true) && <p className="text-xs font-medium text-red-700">{erro('totalizadores', true)}</p>}
                </div>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Ordem e limite" />
            <CardBody className="flex flex-col gap-3">
              {estado.ordenacao.length > 0 && (
                <ol className="flex flex-col gap-2">
                  {estado.ordenacao.map((o, i) => (
                    <LinhaOrdem
                      key={o.uid}
                      ordem={o}
                      opcoes={opcoesOrdem}
                      fonte={fonte}
                      indice={i}
                      total={estado.ordenacao.length}
                      prefixo={`ordenacao.${i}`}
                      erro={erro}
                      onChange={(novo) => mudar((e) => ({ ...e, ordenacao: e.ordenacao.map((x) => (x.uid === novo.uid ? novo : x)) }), `ordem:${o.uid}`)}
                      onMover={(d) => {
                        mudar((e) => ({ ...e, ordenacao: mover(e.ordenacao, i, d) }), 'ordenacao');
                        anunciarPosicao(`Critério ${opcoesOrdem.find((x) => x.valor === o.campo)?.rotulo ?? rotuloDoCampo(fonte, o.campo)}`, i + d + 1, estado.ordenacao.length);
                      }}
                      onRemover={() => {
                        mudar((e) => ({ ...e, ordenacao: e.ordenacao.filter((x) => x.uid !== o.uid) }), 'ordenacao');
                        setTimeout(() => document.getElementById('construtor-ordem')?.focus(), 0);
                      }}
                    />
                  ))}
                </ol>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  id="construtor-ordem"
                  variant="secondary"
                  size="sm"
                  disabled={estado.ordenacao.length >= LIMITES_RELATORIO.ordenacao || !ordemLivre}
                  onClick={() => {
                    if (!ordemLivre) return;
                    const uid = novoUid('o');
                    mudar((e) => ({ ...e, ordenacao: [...e.ordenacao, { uid, campo: ordemLivre.valor, direcao: 'asc' }] }), `ordem:${uid}`);
                    setTimeout(() => document.getElementById(`ordem-${uid}-campo`)?.focus(), 0);
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Adicionar critério de ordem
                </Button>
                <p className="text-xs text-slate-600">Sem critério, a ordem segue os grupos e a data.</p>
              </div>
              <Field
                label="Limite de linhas"
                htmlFor="construtor-limite"
                hint="Opcional. Ex.: 100 para os cem primeiros pela ordem acima."
                error={erro('limite', true) ?? (estado.limite.trim() ? erro('filtrosDoDetalhe', true) : undefined)}
                className="sm:max-w-xs"
              >
                <Input id="construtor-limite" inputMode="numeric" value={estado.limite} maxLength={8} onChange={(e) => mudar((x) => ({ ...x, limite: e.target.value }), 'limite', 'filtrosDoDetalhe')} autoComplete="off" />
              </Field>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Como vai sair" description="As colunas do resultado (na tela, no PDF, no Excel e no CSV) e os filtros, em português." />
            <CardBody className="flex flex-col gap-3">
              {conf?.normalizada ? (
                <>
                  <ol aria-label="Colunas do resultado" className="flex flex-wrap gap-1.5">
                    {colunasDoResultado(conf.normalizada).map((c) => (
                      <li key={c.chave} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800">
                        {c.rotulo}
                        {c.origem === 'grupo' ? ' (grupo)' : c.origem === 'totalizador' ? ' (total)' : ''}
                      </li>
                    ))}
                  </ol>
                  <ul className="flex flex-col gap-0.5 text-sm text-slate-700" aria-label="Período e filtros">
                    {descreverFiltros(conf.normalizada, { hoje, nomes }).map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                  {conf.avisos.map((a) => (
                    <Alert key={a} tone="warn">
                      {a}
                    </Alert>
                  ))}
                  {pdf && (
                    <div id="construtor-aviso-pdf" tabIndex={-1} className="rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600">
                      <Alert tone="warn" title="Antes de baixar em PDF">
                        {pdf.texto}
                      </Alert>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-slate-600">Corrija os itens marcados para ver as colunas do resultado.</p>
              )}
            </CardBody>
          </Card>
        </>
      )}

      {estado && fonte && (
        <div ref={rodape} className="sticky bottom-0 z-10 -mx-3 border-t border-slate-200 bg-white/95 px-3 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <BotaoOcupavel onClick={gerar} ocupado={execucao.carregando}>
              {!execucao.carregando && <Play className="h-4 w-4" aria-hidden />} Gerar prévia
            </BotaoOcupavel>
            {pode.personalizar && (
              <Button variant="secondary" onClick={() => abrirSalvar(modelo ? 'alterar' : 'novo')}>
                <Save className="h-4 w-4" aria-hidden /> {modelo ? 'Salvar alterações' : 'Salvar como modelo'}
              </Button>
            )}
            {modelo && pode.personalizar && (
              <Button variant="ghost" onClick={() => abrirSalvar('novo')}>
                Salvar como novo
              </Button>
            )}
            {pode.exportar && <BotoesExportar formatos={catalogo.formatos} baixando={exportacao.baixando} onBaixar={baixar} avisoPdf={pdf ? 'construtor-aviso-pdf' : null} />}
            {conf && conf.erros.length > 0 && !mostrarTodos && (
              <Button variant="link" className="text-amber-800" onClick={mostrarErros}>
                {plural(conf.erros.length, 'item a corrigir', 'itens a corrigir')}
              </Button>
            )}
            {pdf && (
              <p className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden />
                <span>{pdf.curto}</span>
                <button type="button" className="min-h-6 font-medium underline underline-offset-2 hover:no-underline" onClick={verAvisoDoPdf}>
                  Ver o que fazer
                </button>
              </p>
            )}
          </div>
        </div>
      )}
      {exportacao.erro && (
        <Alert tone="error" title="Não foi possível baixar o arquivo">
          {exportacao.erro.mensagem}
        </Alert>
      )}
      <AreaDoResultado execucao={execucao} onPagina={(n) => executado && void executar(executado, n)} desatualizado={desatualizado} />

      <DialogoSalvarModelo
        aberto={salvar !== null}
        modo={salvar ?? 'novo'}
        modelo={modelo}
        nomeInicial={titulo}
        podeCompartilhar={pode.compartilhar}
        especificacao={conf?.especificacao ?? null}
        onFechar={() => setSalvar(null)}
        onSalvo={salvo}
      />
    </div>
  );
}
