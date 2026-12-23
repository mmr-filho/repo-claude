'use client';

import { FILTROS_DO_DIA, localDateString, type DiaDeAtendimentos, type LinhaDoDia, type ResultadoChegadaEmLote } from '@omnisaude/shared';
import { CalendarDays, ListChecks, UserCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtDiaLongo } from '@/components/agenda/agenda-regras';
import { useFolgaDoRodape, useTelaLarga } from '@/components/agenda/hooks';
import { DocumentosDialog } from '@/components/atendimento/documentos';
import { useDataHora } from '@/components/consolidacao/fuso';
import { ChegadaTardiaDialog, ConfirmarLoteDialog, DesfazerChegadaDialog } from '@/components/gerar-atendimentos/dialogos';
import { FecharODia } from '@/components/gerar-atendimentos/fechar-dia';
import {
  ATALHOS_DO_DIA,
  ORDEM_DOS_FILTROS_DO_DIA,
  agendasDoFiltro,
  anuncioDoDia,
  atalhoDoDia,
  contagemDoChip,
  diaVirou,
  erroDoDia,
  estadoDaCaixaGeral,
  filtroInicial,
  horarioDaLinha,
  idsQuePodemChegar,
  idsRecusados,
  itensDoResultado,
  linhasVisiveis,
  marcarTodosVisiveis,
  mensagemDaChegada,
  pedidoDoLote,
  precisaConfirmar,
  primeiroDia,
  profissionaisDoDia,
  resumoDoLote,
  rotuloDoLote,
  selecaoQueVale,
  selecionarAChegar,
  textoDoFechado,
  alternarSelecao,
  alvoDoFoco,
  consultaDoDia,
  type FiltroDaTela,
  type PedidoDeFoco,
} from '@/components/gerar-atendimentos/regras';
import { ResultadoDoLote } from '@/components/gerar-atendimentos/resultado';
import { CaixaGeral, CartoesDoDia, TabelaDoDia } from '@/components/gerar-atendimentos/tabela';
import { BotaoOcupavel, Button, buttonClass } from '@/components/ui/button';
import { Card, CardBody, EmptyState, PageHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { useApi, useInterval } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';

type Aba = 'chegadas' | 'fechar';
type Dialogo = { tipo: 'lote' } | { tipo: 'tardia' | 'desfazer' | 'comprovante'; linha: LinhaDoDia } | null;

/**
 * Gerar atendimentos (atendimento.gerar; docs/ATENDIMENTO.md, 8.3): os agendados do dia com a situação de cada um, os
 * filtros (o dia, a agenda, o profissional, a situação e o nome), a seleção (os a chegar, pelo teclado), a chegada em
 * lote com o resultado de cada um, a chegada tardia, desfazer a chegada e o comprovante de comparecimento (quem emite a
 * senha: fila.emitir) por linha; e, na aba Fechar o dia, a prévia, os atendimentos abertos para encerrar, cancelar ou
 * marcar a evasão e o fechamento com o resumo.
 */
export default function GerarAtendimentosPage() {
  const session = useSession();
  const toast = useToast();
  const { fuso } = useDataHora();
  const larga = useTelaLarga(1024);
  const hoje = localDateString(new Date(), fuso);
  const gerar = session.can('atendimento.gerar');
  const [f, setF] = useState<FiltroDaTela>(() => filtroInicial(hoje));
  const [aba, setAba] = useState<Aba>('chegadas');
  const [buscaDosAbertos, setBuscaDosAbertos] = useState('');
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const [resultado, setResultado] = useState<{ r: ResultadoChegadaEmLote; linhas: LinhaDoDia[] } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [chegando, setChegando] = useState<string | null>(null);
  const [dialogo, setDialogo] = useState<Dialogo>(null);
  const area = useRef<HTMLDivElement>(null);
  const busca = useRef<HTMLInputElement>(null);
  const tituloDoResultado = useRef<HTMLHeadingElement>(null);
  const tituloDaLista = useRef<HTMLHeadingElement>(null);
  const [foco, setFoco] = useState<PedidoDeFoco | null>(null);
  const folgaDoRodape = useFolgaDoRodape();

  const erroDaData = erroDoDia(f.data, hoje);
  const r = useApi<DiaDeAtendimentos>(gerar ? consultaDoDia(f, hoje) : null);
  const dia = r.data && r.data.data === f.data ? r.data : null;
  const linhas = useMemo(() => dia?.linhas ?? [], [dia]);
  const visiveis = useMemo(() => linhasVisiveis(linhas, f), [linhas, f]);
  const podemChegar = idsQuePodemChegar(visiveis).length;
  const profissionais = profissionaisDoDia(dia?.agendas ?? []);
  const agendas = agendasDoFiltro(dia?.agendas ?? [], f.profissionalId);
  const abreAtendimento = session.can('prontuario.ler', 'prontuario.evoluir');
  const me = session.me;

  // Depois de recarregar, a escolha fica só com quem ainda pode chegar (quem chegou por outra tela sai).
  useEffect(() => {
    if (dia) setSel((s) => (s.size ? selecaoQueVale(s, dia.linhas) : s));
  }, [dia]);

  const recarregar = () => void r.reload();
  useRealtime('agenda.alterada', recarregar);
  useRealtime('fila.atualizada', recarregar);
  useInterval(recarregar, 60_000);
  useEffect(() => {
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') void r.reload();
    };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => document.removeEventListener('visibilitychange', aoVoltar);
  }, [r.reload]);

  // O foco depois de uma ação (alvoDoFoco), aplicado depois do render que mostra o resultado e a lista nova. Antes desse
  // render, a tela ainda tem o botão que vai sumir, e o foco ainda está nele.
  useEffect(() => {
    if (!foco) return;
    setFoco(null);
    const ativo = document.activeElement;
    const botao = foco.alvo === 'linha' ? document.querySelector<HTMLElement>(`[data-acoes-de="${foco.agendamentoId}"] button:not(:disabled)`) : null;
    const alvo = alvoDoFoco(foco, { focoPerdido: !ativo || ativo === document.body || ativo.matches(':disabled'), botaoNaLinha: !!botao });
    if (alvo === 'resultado') (tituloDoResultado.current ?? tituloDaLista.current)?.focus();
    else if (alvo === 'linha') botao?.focus();
    else if (alvo === 'lista') tituloDaLista.current?.focus();
  }, [foco]);

  /** Depois de uma ação da linha (pelo diálogo): recarrega e leva o foco à linha alterada (ou à lista, se ela saiu do filtro). */
  async function recarregarEFocar(l: LinhaDoDia) {
    await r.reload();
    setFoco({ alvo: 'linha', agendamentoId: l.agendamento.id });
  }

  const mudar = (patch: Partial<FiltroDaTela>) => setF((x) => ({ ...x, ...patch }));
  const mudarDia = (data: string) => {
    setF((x) => ({ ...x, data, agendaId: '', profissionalId: '' }));
    setSel(new Set());
    setResultado(null);
  };

  /** O dia virou na tela aberta antes da meia-noite: volta para hoje e recarrega. */
  function seODiaVirou(res: ResultadoChegadaEmLote) {
    if (!diaVirou(res)) return;
    const agora = localDateString(new Date(), fuso);
    toast.info(`O dia mudou: a lista agora é a de ${fmtDiaLongo(agora)}.`);
    mudarDia(agora);
  }

  async function enviarLote() {
    const { corpo, erro } = pedidoDoLote(sel, linhas);
    if (!corpo) return void toast.error(erro ?? 'Escolha ao menos um agendado');
    setEnviando(true);
    try {
      const res = await api.post<ResultadoChegadaEmLote>('/atendimento/dia/chegadas', { agendamentoIds: corpo.agendamentoIds });
      setResultado({ r: res, linhas });
      setFoco({ alvo: 'resultado' });
      setSel(idsRecusados(res));
      seODiaVirou(res);
      void r.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setEnviando(false);
    }
  }

  function registrar() {
    if (enviando) return;
    if (!sel.size) return void toast.info('Escolha ao menos um agendado (Alt+A seleciona os a chegar).');
    if (precisaConfirmar(sel.size)) setDialogo({ tipo: 'lote' });
    else void enviarLote();
  }

  async function chegadaDaLinha(l: LinhaDoDia) {
    setChegando(l.agendamento.id);
    try {
      const res = await api.post<ResultadoChegadaEmLote>('/atendimento/dia/chegadas', { agendamentoIds: [l.agendamento.id] });
      const item = res.itens[0];
      if (item) {
        const m = mensagemDaChegada(item, l.agendamento.paciente.nome);
        toast[m.tom](m.texto);
        // A recusa com o atendimento que impede mostra o resultado, com o "Resolver" (o foco vai para ele).
        if (item.resultado === 'RECUSADA') {
          setResultado({ r: res, linhas });
          setFoco({ alvo: 'resultado' });
        }
      }
      setSel((s) => {
        const novo = new Set(s);
        novo.delete(l.agendamento.id);
        return novo;
      });
      seODiaVirou(res);
      void r.reload().then(() => setFoco({ alvo: 'linha', agendamentoId: l.agendamento.id }));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setChegando(null);
    }
  }

  function resolver(codigo: number) {
    setBuscaDosAbertos(String(codigo));
    setAba('fechar');
    setTimeout(() => document.getElementById('fechar-busca')?.focus(), 0);
  }

  // Os atalhos (docs/ATENDIMENTO.md, 8.3): `/` só com o foco na tela; Alt+A e Ctrl+Enter na aba das chegadas.
  const atalhos = useRef({ aba, registrar, aChegar: () => setSel((s) => selecionarAChegar(s, visiveis)) });
  atalhos.current = { aba, registrar, aChegar: () => setSel((s) => selecionarAChegar(s, visiveis)) };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const a = atalhoDoDia(
        { key: e.key, code: e.code, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, repeat: e.repeat, isComposing: e.isComposing, target: e.target },
        { dialogoAberto: !!document.querySelector('[role="dialog"], [role="alertdialog"]') },
      );
      if (!a || atalhos.current.aba !== 'chegadas') return;
      if (a === 'BUSCA') {
        if (!(e.target instanceof Node) || !area.current?.contains(e.target)) return;
        e.preventDefault();
        busca.current?.focus();
        return;
      }
      e.preventDefault();
      if (a === 'A_CHEGAR') atalhos.current.aChegar();
      else atalhos.current.registrar();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!gerar)
    return (
      <>
        <PageHeader title="Gerar atendimentos" />
        <Alert tone="warn" title="Só a recepção e a gestão registram as chegadas e fecham o dia">
          Os atendimentos abertos ficam em{' '}
          <Link href="/atendimentos" className="font-medium underline underline-offset-2">
            Atendimentos
          </Link>
          .
        </Alert>
      </>
    );

  const passado = f.data !== hoje;
  const legenda = `Agendados de ${fmtDiaLongo(f.data)}`;
  const acoesDaLinha = {
    chegada: (l: LinhaDoDia) => void chegadaDaLinha(l),
    tardia: (l: LinhaDoDia) => setDialogo({ tipo: 'tardia', linha: l }),
    desfazer: (l: LinhaDoDia) => setDialogo({ tipo: 'desfazer', linha: l }),
    ...(session.can('fila.emitir') ? { comprovante: (l: LinhaDoDia) => setDialogo({ tipo: 'comprovante', linha: l }) } : {}),
  };
  const voltarParaALista = () => tituloDaLista.current;

  return (
    <div ref={area} className="flex flex-col gap-4">
      <PageHeader
        title="Gerar atendimentos"
        description={`${me?.context.unitName ?? ''} · a chegada dos agendados do dia e o fechamento do dia.`}
        actions={
          session.can('agenda.ler') ? (
            <Link href="/agenda" className={buttonClass({ variant: 'secondary' })}>
              <CalendarDays className="h-4 w-4" aria-hidden /> Agendamentos
            </Link>
          ) : undefined
        }
      />

      <Card>
        <CardBody className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Dia" htmlFor="gerar-dia" error={erroDaData} hint={`Hoje ou até ${fmtDiaLongo(primeiroDia(hoje)).toLowerCase()}, para fechar`}>
            <Input id="gerar-dia" type="date" min={primeiroDia(hoje)} max={hoje} value={f.data} onChange={(e) => e.target.value && mudarDia(e.target.value)} />
          </Field>
          <Field label="Profissional" htmlFor="gerar-profissional">
            <Select id="gerar-profissional" value={f.profissionalId} onChange={(e) => mudar({ profissionalId: e.target.value, agendaId: '' })}>
              <option value="">Todos</option>
              {profissionais.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Agenda" htmlFor="gerar-agenda">
            <Select id="gerar-agenda" value={f.agendaId} onChange={(e) => mudar({ agendaId: e.target.value })}>
              <option value="">Todas</option>
              {agendas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.codigo} · {a.nome}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Buscar pelo nome" htmlFor="gerar-busca" hint="Ou o CNS e o prontuário (atalho: /)">
            <Input ref={busca} id="gerar-busca" type="search" maxLength={100} value={f.texto} onChange={(e) => mudar({ texto: e.target.value })} aria-keyshortcuts={ATALHOS_DO_DIA.BUSCA.aria} />
          </Field>
        </CardBody>
      </Card>

      {dia?.fechamento && (
        <Alert tone="info" title={textoDoFechado(dia.fechamento, fuso)}>
          Quem chegar agora, no mesmo dia, entra pela chegada tardia (o botão na linha da falta).
        </Alert>
      )}
      {passado && !erroDaData && <Alert tone="info">Dia passado: a chegada só se registra no próprio dia. Aqui você consulta o dia e o fecha (aba Fechar o dia).</Alert>}

      <Tabs
        value={aba}
        onValueChange={(v) => setAba(v as Aba)}
        aria-label="Gerar atendimentos"
        tabs={[
          { value: 'chegadas', label: 'Chegadas' },
          { value: 'fechar', label: dia?.fechamento ? 'Fechar o dia (fechado)' : 'Fechar o dia' },
        ]}
      >
        <TabPanel value="chegadas" className="flex flex-col gap-3">
          <div role="group" aria-label="Situação no dia" className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {ORDEM_DOS_FILTROS_DO_DIA.map((k) => {
              const n = contagemDoChip(dia?.porFiltro, k);
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={f.rapido === k}
                  onClick={() => mudar({ rapido: k })}
                  className={
                    f.rapido === k
                      ? 'min-h-9 rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-900 shadow-sm focus-visible:outline-2 focus-visible:outline-brand-600'
                      : 'min-h-9 rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-brand-600'
                  }
                >
                  {FILTROS_DO_DIA[k].rotulo}
                  {n !== null && <span className="tabular-nums">{` (${n})`}</span>}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-700">
            Atalhos: <kbd className="font-sans">/</kbd> vai à busca · <kbd className="font-sans">Espaço</kbd> marca a linha em foco (setas sobem e descem) ·{' '}
            <kbd className="font-sans">{ATALHOS_DO_DIA.A_CHEGAR.texto}</kbd> seleciona os a chegar · <kbd className="font-sans">{ATALHOS_DO_DIA.REGISTRAR.texto}</kbd> registra a chegada dos selecionados.
          </p>

          {resultado && (
            <ResultadoDoLote
              ref={tituloDoResultado}
              resumo={resumoDoLote(resultado.r)}
              itens={itensDoResultado(resultado.r, resultado.linhas, fuso)}
              abreAtendimento={abreAtendimento}
              onResolver={resolver}
              onFechar={() => {
                setResultado(null);
                tituloDaLista.current?.focus();
              }}
            />
          )}

          <h2 ref={tituloDaLista} tabIndex={-1} className="sr-only">
            {legenda}
          </h2>
          <p className="sr-only" aria-live="polite">
            {dia ? anuncioDoDia(visiveis.length, linhas.length) : ''}
          </p>

          {erroDaData ? null : r.error && !dia ? (
            <Alert tone="error">
              {r.error}{' '}
              <Button variant="link" size="sm" onClick={recarregar}>
                Tentar de novo
              </Button>
            </Alert>
          ) : !dia ? (
            <Spinner label="Carregando os agendados do dia…" />
          ) : linhas.length === 0 ? (
            <EmptyState
              icon={<ListChecks className="h-8 w-8" aria-hidden />}
              title="Nenhum agendado neste dia"
              description={f.agendaId || f.profissionalId ? 'Tire o filtro da agenda ou do profissional para ver o dia inteiro.' : 'Os agendados aparecem aqui; quem chega sem agendamento é atendido pela Recepção.'}
            />
          ) : visiveis.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center">
              <p className="text-sm text-slate-800">Nenhum agendado com este filtro.</p>
              <Button variant="secondary" size="sm" onClick={() => mudar({ rapido: 'TODOS', texto: '' })}>
                Mostrar todos do dia
              </Button>
            </div>
          ) : larga ? (
            <TabelaDoDia
              linhas={visiveis}
              selecionados={sel}
              onAlternar={(id) => setSel((s) => alternarSelecao(s, id))}
              fuso={fuso}
              abreAtendimento={abreAtendimento}
              acoes={acoesDaLinha}
              chegando={chegando}
              legenda={legenda}
              cabecalho={<CaixaGeral estado={estadoDaCaixaGeral(sel, visiveis)} disabled={!podemChegar} onChange={() => setSel((s) => marcarTodosVisiveis(s, visiveis))} />}
            />
          ) : (
            <CartoesDoDia
              linhas={visiveis}
              selecionados={sel}
              onAlternar={(id) => setSel((s) => alternarSelecao(s, id))}
              fuso={fuso}
              abreAtendimento={abreAtendimento}
              acoes={acoesDaLinha}
              chegando={chegando}
              legenda={legenda}
            />
          )}

          {dia && (podemChegar > 0 || sel.size > 0) && (
            <div ref={folgaDoRodape} className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white/95 px-3 py-3 shadow-sm">
              <p className="text-sm text-slate-800" aria-live="polite">
                {sel.size === 0 ? 'Nenhum selecionado' : sel.size === 1 ? '1 selecionado' : `${sel.size} selecionados`}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  onClick={() => setSel((s) => selecionarAChegar(s, visiveis))}
                  disabled={!podemChegar}
                  aria-keyshortcuts={ATALHOS_DO_DIA.A_CHEGAR.aria}
                  title={`Selecionar os a chegar (${ATALHOS_DO_DIA.A_CHEGAR.texto})`}
                >
                  Selecionar os a chegar
                </Button>
                {sel.size > 0 && (
                  <Button variant="ghost" onClick={() => setSel(new Set())}>
                    Limpar a seleção
                  </Button>
                )}
                {/* Ocupado sem desabilitar: o foco fica no botão enquanto a API responde e depois da recusa (o aviso não o
                    devolve; desabilitado, o navegador o mandava para o corpo da página). */}
                <BotaoOcupavel
                  onClick={registrar}
                  ocupado={enviando}
                  disabled={!sel.size}
                  aria-keyshortcuts={ATALHOS_DO_DIA.REGISTRAR.aria}
                  title={`${rotuloDoLote(sel.size)} (${ATALHOS_DO_DIA.REGISTRAR.texto})`}
                >
                  <UserCheck className="h-4 w-4" aria-hidden /> {rotuloDoLote(sel.size)}
                </BotaoOcupavel>
              </div>
            </div>
          )}
        </TabPanel>
        <TabPanel value="fechar">
          {erroDaData ? (
            <Alert tone="warn">{erroDaData}</Alert>
          ) : (
            me && <FecharODia data={f.data} fuso={fuso} sessao={{ papel: me.context.role, permissoes: me.permissions }} busca={buscaDosAbertos} onBusca={setBuscaDosAbertos} onMudou={recarregar} />
          )}
        </TabPanel>
      </Tabs>

      {dialogo?.tipo === 'lote' && (
        <ConfirmarLoteDialog
          n={sel.size}
          voltarFoco={voltarParaALista}
          onFechar={() => setDialogo(null)}
          onConfirmar={() => {
            setDialogo(null);
            void enviarLote();
          }}
        />
      )}
      {dialogo?.tipo === 'tardia' && (
        <ChegadaTardiaDialog linha={dialogo.linha} horario={horarioDaLinha(dialogo.linha, fuso)} voltarFoco={voltarParaALista} onFechar={() => setDialogo(null)} onFeito={() => void recarregarEFocar(dialogo.linha)} />
      )}
      {dialogo?.tipo === 'comprovante' && dialogo.linha.atendimento && <DocumentosDialog atendimentoId={dialogo.linha.atendimento.id} codigo={dialogo.linha.atendimento.codigo} onFechar={() => setDialogo(null)} />}
      {dialogo?.tipo === 'desfazer' && (
        <DesfazerChegadaDialog linha={dialogo.linha} horario={horarioDaLinha(dialogo.linha, fuso)} voltarFoco={voltarParaALista} onFechar={() => setDialogo(null)} onFeito={() => void recarregarEFocar(dialogo.linha)} />
      )}
    </div>
  );
}
