'use client';

import {
  descreverPeriodo,
  fonteDoCatalogo,
  LIMITES_RELATORIO,
  resolverPeriodo,
  validarEspecificacao,
  type FormatoExportacao,
  type ListaModelosRelatorio,
  type ModeloRelatorio,
  type PeriodoRelatorio,
  type RespostaCatalogo,
  type ResultadoRelatorio,
  type ResumoModeloRelatorio,
} from '@omnisaude/shared/relatorios';
import { AlertTriangle, ArrowLeft, Copy, FilePlus2, Lock, Pencil, Play, PowerOff, Share2, Sparkles, Trash2, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useConsulta } from '@/components/consolidacao/consulta';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, EmptyState } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { erroDoCaminho, mapaDeErros, mensagemNoCampo } from './construtor-estado';
import { AtalhosDePeriodo, IntervaloDeDatas } from './controles';
import {
  acoesDoModelo,
  atalhoDoPeriodo,
  avisoDoModelo,
  avisoDoPdf,
  chaveDoRelativo,
  erroDoRelatorio,
  ESCOPOS_MODELOS,
  filtrarModelos,
  fonteDesligada,
  mensagemDaLeitura,
  type EscopoModelos,
  type PodeRelatorios,
} from './relatorios-regras';
import { AreaDoResultado, BotaoOcupavel, BotoesExportar, useCadastroDoPdf, useExecucao, useExportacao } from './resultado';
import { erroDoNomeDoModelo } from './salvar-modelo';

/** "Analítico" ou "Sintético" (sem a explicação do rótulo longo). */
const MODO_CURTO = { analitico: 'Analítico', sintetico: 'Sintético' } as const;

const rotuloDaFonte = (catalogo: Pick<RespostaCatalogo, 'fontes'>, chave: string) => catalogo.fontes.find((f) => f.chave === chave)?.rotulo ?? fonteDoCatalogo(chave)?.rotulo ?? chave;

/** Confirmação com o erro da API dentro do próprio diálogo (excluir, compartilhar). */
function DialogoConfirmar({
  aberto,
  titulo,
  descricao,
  rotulo,
  perigo,
  carregando,
  erro,
  onConfirmar,
  onFechar,
  focoAoFechar,
}: {
  aberto: boolean;
  titulo: string;
  descricao: string;
  rotulo: string;
  perigo?: boolean;
  carregando: boolean;
  erro: string | null;
  onConfirmar: () => void;
  onFechar: () => void;
  focoAoFechar?: () => HTMLElement | null | undefined;
}) {
  return (
    <Dialog
      open={aberto}
      onOpenChange={(v) => !v && onFechar()}
      title={titulo}
      size="sm"
      focoAoFechar={focoAoFechar}
      footer={
        <>
          <Button variant="secondary" onClick={onFechar}>
            Cancelar
          </Button>
          <Button variant={perigo ? 'danger' : 'primary'} loading={carregando} onClick={onConfirmar}>
            {rotulo}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-slate-700">{descricao}</p>
        {erro && <Alert tone="error">{erro}</Alert>}
      </div>
    </Dialog>
  );
}

/** Nome da cópia (o padrão da API é "<nome> (cópia)"); o nome repetido aparece no próprio campo. */
function DialogoDuplicar({ modelo, onFechar, onDuplicado }: { modelo: ResumoModeloRelatorio | null; onFechar: () => void; onDuplicado: (m: ModeloRelatorio) => void }) {
  const [nome, setNome] = useState('');
  const [aberto, setAberto] = useState<string | null>(null);
  const [erroNome, setErroNome] = useState<string | null>(null);
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Reinicia o formulário a cada modelo aberto (sem efeito: compara com o último aberto).
  if (modelo && aberto !== modelo.id) {
    setAberto(modelo.id);
    setNome(`${modelo.nome} (cópia)`.slice(0, LIMITES_RELATORIO.nomeModelo));
    setErroNome(null);
    setErroGeral(null);
  }
  if (!modelo && aberto !== null) setAberto(null);
  const erroLocal = erroDoNomeDoModelo(nome);
  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modelo || erroLocal) return;
    setEnviando(true);
    setErroGeral(null);
    try {
      onDuplicado(await api.post<ModeloRelatorio>(`/relatorios/modelos/${encodeURIComponent(modelo.id)}/duplicar`, { nome: nome.trim() }));
    } catch (err) {
      const erro = erroDoRelatorio(err);
      if (erro.codigo === 'MODELO_NOME_DUPLICADO') setErroNome(erro.mensagem);
      else setErroGeral(erro.mensagem);
    } finally {
      setEnviando(false);
    }
  };
  return (
    <Dialog
      open={!!modelo}
      onOpenChange={(v) => !v && onFechar()}
      title="Duplicar modelo"
      description="A cópia é sua, não compartilhada, e pode ser alterada à vontade."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="form-duplicar-modelo" loading={enviando}>
            Duplicar
          </Button>
        </>
      }
    >
      <form id="form-duplicar-modelo" className="flex flex-col gap-4" onSubmit={enviar} noValidate>
        <RequiredLegend />
        {erroGeral && <Alert tone="error">{erroGeral}</Alert>}
        <Field label="Nome da cópia" htmlFor="duplicar-nome" required error={erroNome ?? erroLocal}>
          <Input
            id="duplicar-nome"
            value={nome}
            maxLength={LIMITES_RELATORIO.nomeModelo + 20}
            autoComplete="off"
            onChange={(e) => {
              setNome(e.target.value);
              setErroNome(null);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}

type Confirmacao = { tipo: 'excluir' | 'compartilhar' | 'descompartilhar'; modelo: ResumoModeloRelatorio };

/**
 * Aba "Relatórios Personalizados": os modelos (os meus e os compartilhados), com busca por nome, descrição e dono, e as
 * ações de cada um pelo papel (abrir, alterar, duplicar, compartilhar, excluir). "Novo relatório" abre o construtor;
 * "Montar com a IA" (com a IA disponível), o construtor com o painel da IA.
 */
export function ListaDeModelos({
  catalogo,
  pode,
  onNovo,
  onNovoComIa,
  onAbrir,
  onEditar,
  focar,
}: {
  /** As fontes do papel e as que a instituição desligou (o modelo delas fica na lista, com o aviso e sem abrir). */
  catalogo: Pick<RespostaCatalogo, 'fontes'> & Partial<Pick<RespostaCatalogo, 'fontesDesligadas'>>;
  pode: PodeRelatorios;
  /** Foco no título da lista ao montar (a pessoa voltou do construtor ou de um modelo). */
  focar?: boolean;
  onNovo: () => void;
  /** Abre o construtor com o painel da IA; sem ele (a IA não está disponível), o botão não aparece. */
  onNovoComIa?: () => void;
  onAbrir: (m: ResumoModeloRelatorio) => void;
  onEditar: (m: ModeloRelatorio) => void;
}) {
  const toast = useToast();
  const { dataHora } = useDataHora();
  const lista = useConsulta<ListaModelosRelatorio>('/relatorios/modelos');
  const [busca, setBusca] = useState('');
  const [escopo, setEscopo] = useState<EscopoModelos>('todos');
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const [duplicar, setDuplicar] = useState<ResumoModeloRelatorio | null>(null);
  const [confirmar, setConfirmar] = useState<Confirmacao | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [erroConfirmar, setErroConfirmar] = useState<string | null>(null);
  const todos = lista.data?.itens ?? [];
  const itens = filtrarModelos(todos, busca, escopo);
  const titulo = useRef<HTMLHeadingElement>(null);
  // O modelo excluído sai da lista com o botão que abriu a confirmação: o foco vai para o título da lista.
  const excluido = useRef(false);
  useEffect(() => {
    if (focar) titulo.current?.focus();
    // Só ao montar: a lista volta a aparecer quando a pessoa sai do construtor ou do modelo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const editar = async (m: ResumoModeloRelatorio) => {
    setAbrindo(m.id);
    try {
      onEditar(await api.get<ModeloRelatorio>(`/relatorios/modelos/${encodeURIComponent(m.id)}`));
    } catch (err) {
      toast.error(erroDoRelatorio(err).mensagem);
      void lista.reload();
    } finally {
      setAbrindo(null);
    }
  };
  const fecharConfirmar = () => {
    setConfirmar(null);
    setErroConfirmar(null);
  };
  const executarConfirmacao = async () => {
    if (!confirmar) return;
    const { tipo, modelo: m } = confirmar;
    setConfirmando(true);
    setErroConfirmar(null);
    try {
      if (tipo === 'excluir') {
        await api.delete(`/relatorios/modelos/${encodeURIComponent(m.id)}`);
        excluido.current = true;
      } else await api.post<ModeloRelatorio>(`/relatorios/modelos/${encodeURIComponent(m.id)}/compartilhar`, { compartilhado: tipo === 'compartilhar', versao: m.versao });
      toast.success(tipo === 'excluir' ? `Modelo "${m.nome}" excluído.` : tipo === 'compartilhar' ? `Modelo "${m.nome}" compartilhado com a instituição.` : `Modelo "${m.nome}" não está mais compartilhado.`);
      fecharConfirmar();
      void lista.reload();
    } catch (err) {
      const e = erroDoRelatorio(err);
      // Alterado ou excluído em outro lugar: a lista se atualiza e a pessoa decide de novo.
      if (e.codigo === 'MODELO_ALTERADO' || e.status === 404) void lista.reload();
      setErroConfirmar(e.mensagem);
    } finally {
      setConfirmando(false);
    }
  };

  const textoConfirmar = (c: Confirmacao) => {
    if (c.tipo === 'excluir')
      return {
        titulo: 'Excluir modelo',
        descricao: c.modelo.meu
          ? `O modelo "${c.modelo.nome}" sai da lista${c.modelo.compartilhado ? ' de todos com quem foi compartilhado' : ''}. A exclusão não se desfaz; o histórico das execuções continua.`
          : `O modelo "${c.modelo.nome}", de ${c.modelo.dono.nome}, sai da lista de todos, inclusive de quem o criou. A exclusão não se desfaz.`,
        rotulo: 'Excluir',
      };
    if (c.tipo === 'compartilhar')
      return {
        titulo: 'Compartilhar com a instituição',
        descricao: `Quem pode ver relatórios passa a ver e rodar "${c.modelo.nome}", cada um com o próprio acesso (a unidade e os campos do papel de cada um). Só você altera o modelo.`,
        rotulo: 'Compartilhar',
      };
    return {
      titulo: 'Deixar de compartilhar',
      descricao: c.modelo.meu ? `"${c.modelo.nome}" volta a aparecer só para você.` : `"${c.modelo.nome}" volta a aparecer só para ${c.modelo.dono.nome}, que o criou.`,
      rotulo: 'Deixar de compartilhar',
    };
  };
  const conf = confirmar ? textoConfirmar(confirmar) : null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h2 ref={titulo} tabIndex={-1} className="sr-only">
        Modelos de relatório
      </h2>
      <Card>
        <CardBody className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <Field label="Buscar modelos" htmlFor="modelos-busca" hint="Pelo nome, pela descrição ou por quem criou">
                <Input id="modelos-busca" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: faltas do mês" autoComplete="off" />
              </Field>
            </div>
            {pode.personalizar && (
              <div className="flex flex-wrap gap-2 sm:mb-6">
                {onNovoComIa && (
                  <Button variant="secondary" onClick={onNovoComIa}>
                    <Sparkles className="h-4 w-4" aria-hidden /> Montar com a IA
                  </Button>
                )}
                <Button onClick={onNovo}>
                  <FilePlus2 className="h-4 w-4" aria-hidden /> Novo relatório
                </Button>
              </div>
            )}
          </div>
          <div role="group" aria-label="Mostrar" className="flex flex-wrap gap-1">
            {ESCOPOS_MODELOS.map((e) => (
              <button
                key={e.valor}
                type="button"
                aria-pressed={escopo === e.valor}
                onClick={() => setEscopo(e.valor)}
                className={cn('min-h-9 rounded-full border px-3 text-sm font-medium', escopo === e.valor ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50')}
              >
                {e.rotulo}
              </button>
            ))}
          </div>
        </CardBody>
      </Card>
      <p className="text-sm text-slate-700" role="status" aria-live="polite">
        {lista.data && todos.length > 0 ? (itens.length === 1 ? '1 modelo' : `${itens.length} modelos`) : ''}
      </p>
      {lista.erro && <Alert tone="error">{mensagemDaLeitura(lista.erro)}</Alert>}
      {lista.loading && !lista.data ? (
        <Spinner label="Carregando os modelos…" />
      ) : lista.data && todos.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FilePlus2 className="h-8 w-8" aria-hidden />}
            title={pode.personalizar ? 'Nenhum modelo salvo ainda' : 'Nenhum modelo compartilhado com você'}
            description={pode.personalizar ? 'Monte um relatório em "Novo relatório" e salve como modelo para rodar de novo quando quiser.' : 'Os modelos que a gestão compartilhar com a instituição aparecem aqui.'}
          />
        </Card>
      ) : lista.data && itens.length === 0 ? (
        <Card>
          <EmptyState title="Nenhum modelo encontrado" description="Confira a grafia ou mostre todos os modelos." />
        </Card>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Modelos">
          {itens.map((m) => {
            const desligada = fonteDesligada(catalogo, m.fonte);
            const a = acoesDoModelo(m, pode, desligada);
            const aviso = avisoDoModelo(m, a.alterar, desligada);
            const Icone = desligada ? PowerOff : aviso?.acesso ? Lock : AlertTriangle;
            return (
              <li key={m.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0">
                  <h3 className="break-words font-semibold text-slate-900">{m.nome}</h3>
                  {m.descricao && <p className="break-words text-sm text-slate-700">{m.descricao}</p>}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <Badge>{rotuloDaFonte(catalogo, m.fonte)}</Badge>
                    <Badge>{MODO_CURTO[m.modo]}</Badge>
                    {m.compartilhado && (
                      <Badge tone="blue">
                        <Users className="h-3 w-3" aria-hidden /> Compartilhado
                      </Badge>
                    )}
                    <span>
                      {m.meu ? 'Seu' : `De ${m.dono.nome}`} · alterado em {dataHora(m.alteradoEm)}
                    </span>
                  </div>
                  {aviso && (
                    <p className="mt-2 flex items-start gap-2 text-sm text-amber-900">
                      <Icone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      <span>
                        <span className="sr-only">{aviso.titulo}: </span>
                        {aviso.texto}
                      </span>
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {a.executar && (
                    <Button size="sm" onClick={() => onAbrir(m)} aria-label={`Abrir ${m.nome}`}>
                      <Play className="h-4 w-4" aria-hidden /> Abrir
                    </Button>
                  )}
                  {a.alterar && (
                    <Button size="sm" variant="secondary" loading={abrindo === m.id} onClick={() => void editar(m)} aria-label={`Editar ${m.nome}`}>
                      {abrindo !== m.id && <Pencil className="h-4 w-4" aria-hidden />} Editar
                    </Button>
                  )}
                  {a.duplicar && (
                    <Button size="sm" variant="secondary" onClick={() => setDuplicar(m)} aria-label={`Duplicar ${m.nome}`}>
                      <Copy className="h-4 w-4" aria-hidden /> Duplicar
                    </Button>
                  )}
                  {a.compartilhamento && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setConfirmar({ tipo: a.compartilhamento!, modelo: m })}
                      aria-label={`${a.compartilhamento === 'compartilhar' ? 'Compartilhar' : 'Deixar de compartilhar'} ${m.nome}`}
                    >
                      <Share2 className="h-4 w-4" aria-hidden /> {a.compartilhamento === 'compartilhar' ? 'Compartilhar' : 'Deixar de compartilhar'}
                    </Button>
                  )}
                  {a.excluir && (
                    <Button size="sm" variant="ghost" className="text-red-700 hover:bg-red-50" onClick={() => setConfirmar({ tipo: 'excluir', modelo: m })} aria-label={`Excluir ${m.nome}`}>
                      <Trash2 className="h-4 w-4" aria-hidden /> Excluir
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <DialogoDuplicar
        modelo={duplicar}
        onFechar={() => setDuplicar(null)}
        onDuplicado={(novo) => {
          toast.success(`Cópia "${novo.nome}" criada.`);
          setDuplicar(null);
          setBusca('');
          setEscopo('todos');
          void lista.reload();
        }}
      />
      <DialogoConfirmar
        aberto={!!confirmar}
        titulo={conf?.titulo ?? ''}
        descricao={conf?.descricao ?? ''}
        rotulo={conf?.rotulo ?? ''}
        perigo={confirmar?.tipo === 'excluir'}
        carregando={confirmando}
        erro={erroConfirmar}
        onConfirmar={() => void executarConfirmacao()}
        focoAoFechar={() => {
          const alvo = excluido.current ? titulo.current : null;
          excluido.current = false;
          return alvo;
        }}
        onFechar={fecharConfirmar}
      />
    </div>
  );
}

/**
 * Modelo aberto para rodar: o período do modelo ou outro só nesta execução (o modelo não muda), gerar na tela e baixar.
 * Quem é dono edita; quem personaliza e não é dono abre uma cópia no construtor.
 */
export function ExecucaoDeModelo({
  id,
  catalogo,
  pode,
  hoje,
  onVoltar,
  onEditar,
  onCopiar,
  alternativa,
}: {
  id: string;
  catalogo: RespostaCatalogo;
  pode: PodeRelatorios;
  hoje: string;
  onVoltar: () => void;
  onEditar: (m: ModeloRelatorio) => void;
  onCopiar: (m: ModeloRelatorio) => void;
  /** Quando o modelo não abre (excluído, deixou de ser compartilhado): outro caminho, como o histórico no construtor. */
  alternativa?: { rotulo: string; acao: () => void };
}) {
  const consulta = useConsulta<ModeloRelatorio>(`/relatorios/modelos/${encodeURIComponent(id)}`);
  const [outro, setOutro] = useState<PeriodoRelatorio | null>(null);
  const [mostrarErro, setMostrarErro] = useState(false);
  const [executado, setExecutado] = useState<{ periodo: PeriodoRelatorio | null } | null>(null);
  const execucao = useExecucao();
  const exportacao = useExportacao(hoje);
  const m = consulta.data;
  const fonte = m ? catalogo.fontes.find((f) => f.chave === m.fonte) : undefined;
  const campoPeriodo = m?.especificacao.periodo?.campo ?? fonte?.campoPeriodo ?? null;
  // Foco no nome do modelo quando ele abre (o botão "Abrir" da lista some).
  const titulo = useRef<HTMLHeadingElement>(null);
  const aberto = !!m;
  useEffect(() => {
    if (aberto) titulo.current?.focus();
  }, [aberto]);
  const erroPeriodo = useMemo(() => {
    if (!m || !outro) return undefined;
    const r = validarEspecificacao({ ...m.especificacao, periodo: outro }, catalogo.fontes, { hoje, chaves: catalogo.chaves });
    if (r.ok) return undefined;
    const msg = erroDoCaminho(mapaDeErros(r.erros), 'periodo');
    return msg ? mensagemNoCampo(msg) : undefined;
  }, [m, outro, catalogo.fontes, catalogo.chaves, hoje]);
  // Os tipos de vaga que a instituição cadastrou, para o aviso das colunas no PDF contar o que o PDF da API conta.
  const cadastro = useCadastroDoPdf(pode.exportar && catalogo.formatos.includes('pdf') ? m?.especificacao : null);

  if (consulta.loading && !m) return <Spinner label="Abrindo o modelo…" />;
  if (!m)
    return (
      <div className="flex flex-col gap-3">
        <Alert tone="error">
          {consulta.erro?.status === 404 ? 'Modelo não encontrado: foi excluído ou deixou de ser compartilhado.' : consulta.erro ? mensagemDaLeitura(consulta.erro) : 'Não foi possível abrir o modelo.'}
        </Alert>
        <div className="flex flex-wrap gap-2">
          {alternativa && consulta.erro?.status === 404 && <Button onClick={alternativa.acao}>{alternativa.rotulo}</Button>}
          <Button variant="secondary" onClick={onVoltar}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar aos modelos
          </Button>
        </div>
      </div>
    );

  const desligada = fonteDesligada(catalogo, m.fonte);
  const a = acoesDoModelo(m, pode, desligada);
  const aviso = avisoDoModelo(m, a.alterar, desligada);
  // As colunas no PDF não dependem do período: o aviso vale para qualquer execução do modelo. Quem não altera nem abre
  // uma cópia não tira colunas: o que fazer é baixar em outro formato.
  const pdf = a.exportar && catalogo.formatos.includes('pdf') ? avisoDoPdf(m.especificacao, { mudaColunas: a.alterar || a.duplicar, cadastro }) : null;
  const efetivo: PeriodoRelatorio | null = outro ?? m.especificacao.periodo;
  const ativo = !outro ? 'modelo' : outro.tipo === 'absoluto' ? 'intervalo' : chaveDoRelativo(outro);
  let descricao = 'Sem período: todos os registros que os filtros do modelo pegarem.';
  try {
    if (efetivo) descricao = descreverPeriodo(efetivo, hoje);
  } catch {
    descricao = '';
  }
  const pronto = () => {
    if (erroPeriodo) {
      setMostrarErro(true);
      setTimeout(() => document.getElementById('modelo-periodo-de')?.focus(), 0);
      return false;
    }
    return true;
  };
  const executar = (periodo: PeriodoRelatorio | null, pagina: number) => execucao.executar(() => api.post<ResultadoRelatorio>(`/relatorios/modelos/${encodeURIComponent(m.id)}/executar`, { pagina, periodo }));
  const gerar = () => {
    if (!pronto()) return;
    setExecutado({ periodo: outro });
    void executar(outro, 1);
  };
  const baixar = (formato: FormatoExportacao) => {
    if (pronto()) void exportacao.baixar(formato, m.nome, `/relatorios/modelos/${encodeURIComponent(m.id)}/exportar`, { periodo: outro });
  };
  const desatualizado = !!executado && JSON.stringify(executado.periodo) !== JSON.stringify(outro);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 ref={titulo} tabIndex={-1} className="break-words text-lg font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
            {m.nome}
          </h2>
          {m.descricao && <p className="break-words text-sm text-slate-700">{m.descricao}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <Badge>{rotuloDaFonte(catalogo, m.fonte)}</Badge>
            <Badge>{MODO_CURTO[m.modo]}</Badge>
            {m.compartilhado && <Badge tone="blue">Compartilhado</Badge>}
            <span>{m.meu ? 'Seu modelo' : `Modelo de ${m.dono.nome}`}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {a.alterar && (
            <Button variant="secondary" onClick={() => onEditar(m)}>
              <Pencil className="h-4 w-4" aria-hidden /> Editar
            </Button>
          )}
          {!a.alterar && a.duplicar && (
            <Button variant="secondary" onClick={() => onCopiar(m)} title="Abre o relatório no construtor; salve como um modelo seu">
              <Copy className="h-4 w-4" aria-hidden /> Abrir uma cópia no construtor
            </Button>
          )}
          <Button variant="ghost" onClick={onVoltar}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar aos modelos
          </Button>
        </div>
      </div>
      {aviso ? (
        <Alert tone="warn" title={aviso.titulo}>
          {aviso.texto}
        </Alert>
      ) : (
        <Card>
          <CardBody className="flex flex-col gap-4">
            {campoPeriodo && (
              <fieldset className="flex min-w-0 flex-col gap-2">
                <legend className="text-sm font-medium text-slate-700">Período</legend>
                <AtalhosDePeriodo
                  id="modelo-periodo"
                  rotulo="Período"
                  ativo={ativo}
                  extra={{ chave: 'modelo', rotulo: 'O do modelo', onEscolher: () => setOutro(null) }}
                  onAtalho={(chave) => {
                    const p = atalhoDoPeriodo(chave)?.periodo;
                    if (p) setOutro({ ...p, campo: campoPeriodo });
                  }}
                  onIntervalo={() => {
                    // O intervalo começa nas datas do período em uso (hoje a hoje, sem período).
                    let datas = { de: hoje, ate: hoje };
                    try {
                      if (efetivo) datas = resolverPeriodo(efetivo, hoje);
                    } catch {
                      // Período inválido: fica hoje a hoje.
                    }
                    setOutro({ tipo: 'absoluto', campo: campoPeriodo, de: datas.de, ate: datas.ate });
                  }}
                />
                {outro?.tipo === 'absoluto' && (
                  <IntervaloDeDatas
                    id="modelo-periodo"
                    de={outro.de}
                    ate={outro.ate}
                    obrigatorio
                    onChange={(x) => {
                      setOutro({ ...outro, de: x.de, ate: x.ate });
                      setMostrarErro(true);
                    }}
                    erroAte={mostrarErro ? erroPeriodo : undefined}
                  />
                )}
                {outro?.tipo !== 'absoluto' && mostrarErro && erroPeriodo && <p className="text-sm text-red-700">{erroPeriodo}</p>}
                <p className="text-sm text-slate-700">
                  {outro ? 'Nesta execução: ' : 'Do modelo: '}
                  {descricao}
                  {outro && <span className="text-slate-600"> (o modelo continua com o período dele)</span>}
                </p>
              </fieldset>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              <BotaoOcupavel onClick={gerar} ocupado={execucao.carregando}>
                {!execucao.carregando && <Play className="h-4 w-4" aria-hidden />} Gerar relatório
              </BotaoOcupavel>
              {a.exportar && <BotoesExportar formatos={catalogo.formatos} baixando={exportacao.baixando} onBaixar={baixar} avisoPdf={pdf ? 'modelo-aviso-pdf' : null} />}
            </div>
            {pdf && (
              <div id="modelo-aviso-pdf">
                <Alert tone="warn" title="Antes de baixar em PDF">
                  {pdf.texto}
                </Alert>
              </div>
            )}
          </CardBody>
        </Card>
      )}
      {exportacao.erro && (
        <Alert tone="error" title="Não foi possível baixar o arquivo">
          {exportacao.erro.mensagem}
        </Alert>
      )}
      <AreaDoResultado execucao={execucao} onPagina={(n) => executado && void executar(executado.periodo, n)} desatualizado={desatualizado} />
    </div>
  );
}
