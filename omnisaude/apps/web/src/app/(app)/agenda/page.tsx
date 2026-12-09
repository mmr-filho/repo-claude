'use client';

import { SITUACOES_AGENDAMENTO, cboLabel, dataValida, localDateString, type ItemListaEspera, type ResumoAgenda, type SituacaoAgendamento } from '@omnisaude/shared';
import { CalendarCog, CalendarPlus, CalendarX, ChevronLeft, ChevronRight, ClipboardX, Filter } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Absenteismo } from '@/components/agenda/absenteismo';
import { AcoesDosAgendamentos } from '@/components/agenda/acoes-agendamento';
import { ATALHOS, fmtDiaLongo, opcoesDeFiltro } from '@/components/agenda/agenda-regras';
import {
  FILTROS_RAPIDOS_VAZIOS,
  OPCOES_SITUACAO,
  VISOES,
  agendasDaVisao,
  agendasDoFiltro,
  consultaDoEndereco,
  dataDoEndereco,
  diasDaSemana,
  passoDaData,
  pessoaDaRef,
  pessoaDoCadastro,
  quantosFiltrosRapidos,
  rotuloDaSemana,
  visaoDoEndereco,
  type EnderecoDaAgenda,
  type FiltrosRapidos,
  type Visao,
} from '@/components/agenda/agendamentos-regras';
import { AgendamentosLista } from '@/components/agenda/agendamentos-lista';
import { BaixaDeFaltasDialog } from '@/components/agenda/baixa-faltas';
import { useUnidadesSolicitantes } from '@/components/agenda/dados';
import { EncaixeDialog } from '@/components/agenda/encaixe-dialog';
import { useAtalhos } from '@/components/agenda/hooks';
import { ListaEspera } from '@/components/agenda/lista-espera';
import { MarcarDialog, type InicioDaMarcacao } from '@/components/agenda/marcar-dialog';
import { Semana } from '@/components/agenda/semana';
import { VagasDia } from '@/components/agenda/vagas-dia';
import { useFuso } from '@/components/consolidacao/fuso';
import { Button, buttonClass } from '@/components/ui/button';
import { EmptyState, PageHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import type { PatientSummary } from '@/lib/types';

const ABAS = (Object.entries(VISOES) as [Visao, string][]).map(([value, label]) => ({ value, label }));

/**
 * Agendamentos (agenda.ler; marcar com agenda.marcar, encaixe com agenda.encaixar): a agenda (ou todas da especialidade),
 * o dia com anterior, seguinte e hoje, e as visões (dia, semana, lista, lista de espera e absenteísmo), com os filtros
 * rápidos (especialidade, profissional, situação, unidade solicitante). O endereço guarda a escolha (?agenda=&data=
 * &especialidade=&visao=) e ?paciente= abre a marcação com a pessoa. Desenho em docs/AGENDA.md, seção 10.3.
 */
function Agendamentos() {
  const session = useSession();
  const toast = useToast();
  const fuso = useFuso();
  const hoje = localDateString(new Date(), fuso);
  const params = useSearchParams();
  const endereco: EnderecoDaAgenda = {
    agenda: params.get('agenda') ?? '',
    especialidade: params.get('especialidade') ?? '',
    data: dataDoEndereco(params.get('data'), hoje),
    visao: visaoDoEndereco(params.get('visao')),
  };
  // O endereço é a fonte da escolha: recarregar a página ou abrir o link mantém a agenda, o dia e a visão.
  const ir = (patch: Partial<EnderecoDaAgenda>) => window.history.replaceState(null, '', `${window.location.pathname}${consultaDoEndereco({ ...endereco, ...patch }, hoje)}`);

  const podeLer = session.can('agenda.ler');
  const marca = session.can('agenda.marcar');
  const encaixa = session.can('agenda.encaixar');
  const [versao, setVersao] = useState(0);
  const [versaoDasAgendas, setVersaoDasAgendas] = useState(0);
  const recarregar = () => setVersao((v) => v + 1);
  useRealtime('agenda.alterada', () => {
    recarregar();
    setVersaoDasAgendas((v) => v + 1);
  });
  useRealtime('agenda.vaga_liberada', recarregar);
  const agendasR = useApi<ResumoAgenda[]>(podeLer ? '/agenda/agendas?situacao=TODAS' : null, [versaoDasAgendas]);
  const solicitantes = useUnidadesSolicitantes();
  const todas = useMemo(() => agendasR.data ?? [], [agendasR.data]);

  const [rapidos, setRapidos] = useState<Omit<FiltrosRapidos, 'cbo'>>({ profissionalId: '', situacao: '', solicitanteId: '' });
  const filtros: FiltrosRapidos = { ...FILTROS_RAPIDOS_VAZIOS, ...rapidos, cbo: endereco.especialidade };
  const [painelAberto, setPainelAberto] = useState(false);
  const { profissionais, especialidades } = useMemo(() => opcoesDeFiltro(todas), [todas]);
  const doFiltro = agendasDoFiltro(todas, filtros);
  const escolhida = endereco.agenda && todas.some((a) => a.id === endereco.agenda) ? endereco.agenda : '';
  const padrao = !escolhida && !endereco.especialidade ? ((doFiltro.find((a) => a.situacao === 'ATIVA') ?? doFiltro[0])?.id ?? '') : '';
  const agendaDaTela = escolhida || padrao;
  const visao = agendasDaVisao(todas, { agendaId: agendaDaTela, cbo: endereco.especialidade, profissionalId: filtros.profissionalId });
  const nomeDaEspecialidade = (cbo: string) => especialidades.find((e) => e.cbo === cbo)?.nome ?? cboLabel(cbo) ?? `CBO ${cbo}`;
  const semana = diasDaSemana(endereco.data);

  const [marcar, setMarcar] = useState<{ chave: number; inicio: InicioDaMarcacao } | null>(null);
  const [encaixe, setEncaixe] = useState(0);
  const [baixa, setBaixa] = useState(0);
  const abrirMarcar = (inicio: InicioDaMarcacao = {}) => setMarcar({ chave: Date.now(), inicio: { agendaId: agendaDaTela || null, cbo: endereco.especialidade || null, ...inicio } });
  const abrirEncaixe = () => setEncaixe((n) => n + 1);
  const passo = (p: 1 | -1) => ir({ data: passoDaData(endereco.data, endereco.visao, p) });
  const navegaPorData = endereco.visao === 'dia' || endereco.visao === 'semana';
  useAtalhos({
    NOVO: marca ? () => abrirMarcar() : undefined,
    ENCAIXE: encaixa ? abrirEncaixe : undefined,
    ANTERIOR: navegaPorData ? () => passo(-1) : undefined,
    SEGUINTE: navegaPorData ? () => passo(1) : undefined,
    HOJE: navegaPorData ? () => ir({ data: hoje }) : undefined,
  });

  // ?paciente=: a marcação abre com a pessoa (da ficha, da recepção); o parâmetro sai do endereço.
  const pacienteDoEndereco = params.get('paciente');
  const pacienteAberto = useRef<string | null>(null);
  useEffect(() => {
    if (!pacienteDoEndereco || pacienteAberto.current === pacienteDoEndereco || !session.me) return;
    pacienteAberto.current = pacienteDoEndereco;
    ir({});
    if (!marca) {
      toast.error('Seu papel nesta unidade não marca agendamentos.');
      return;
    }
    api
      .get<PatientSummary & { deceased?: { date: string } | null }>(`/patients/${encodeURIComponent(pacienteDoEndereco)}`)
      .then((p) => abrirMarcar({ pessoa: pessoaDoCadastro(p) }))
      .catch((err) => toast.error(errorMessage(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pacienteDoEndereco, session.me, marca]);

  if (!podeLer)
    return (
      <>
        <PageHeader title="Agendamentos" />
        <Alert tone="warn">Seu papel nesta unidade não acessa a agenda.</Alert>
      </>
    );

  const cabecalho = (
    <PageHeader
      title="Agendamentos"
      description={`${session.me?.context.unitName ?? ''} · marcar, confirmar, remarcar, chegada e faltas.`}
      actions={
        <>
          {marca && (
            <Button id="ag-novo" onClick={() => abrirMarcar()} title={`Novo agendamento (${ATALHOS.NOVO.texto})`} aria-keyshortcuts={ATALHOS.NOVO.aria}>
              <CalendarPlus className="h-4 w-4" aria-hidden /> Novo agendamento
            </Button>
          )}
          {encaixa && (
            <Button variant="secondary" onClick={abrirEncaixe} title={`Encaixe (${ATALHOS.ENCAIXE.texto})`} aria-keyshortcuts={ATALHOS.ENCAIXE.aria}>
              <CalendarPlus className="h-4 w-4" aria-hidden /> Encaixe
            </Button>
          )}
          {marca && (
            <Button variant="secondary" onClick={() => setBaixa((n) => n + 1)}>
              <ClipboardX className="h-4 w-4" aria-hidden /> Baixa de faltas
            </Button>
          )}
          <Link href="/agenda/manutencao" className={buttonClass({ variant: 'secondary' })}>
            <CalendarX className="h-4 w-4" aria-hidden /> Manutenção
          </Link>
          {session.can('agenda.gerir') && (
            <Link href="/agenda/gerar" className={buttonClass({ variant: 'secondary' })}>
              <CalendarCog className="h-4 w-4" aria-hidden /> Gerar agenda
            </Link>
          )}
        </>
      }
    />
  );

  if (agendasR.error && !agendasR.data)
    return (
      <>
        {cabecalho}
        <Alert tone="error">
          Não foi possível carregar as agendas: {agendasR.error}{' '}
          <Button variant="link" size="sm" onClick={() => void agendasR.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      </>
    );
  if (!agendasR.data)
    return (
      <>
        {cabecalho}
        <Spinner label="Carregando as agendas…" />
      </>
    );
  if (!todas.length)
    return (
      <>
        {cabecalho}
        <EmptyState title="Nenhuma agenda nesta unidade" description={session.can('agenda.gerir') ? 'Crie a agenda do profissional em “Gerar agenda”.' : 'Peça à gestão da unidade para criar as agendas.'} />
        {session.can('agenda.gerir') && (
          <p className="text-center">
            <Link href="/agenda/gerar" className="font-medium text-brand-700 underline underline-offset-2">
              Ir para Gerar agenda
            </Link>
          </p>
        )}
      </>
    );

  const ativas = doFiltro.filter((a) => a.situacao === 'ATIVA');
  const encerradas = doFiltro.filter((a) => a.situacao !== 'ATIVA');
  const selecionadaForaDoFiltro = escolhida && !doFiltro.some((a) => a.id === escolhida) ? todas.find((a) => a.id === escolhida) : null;
  const ligados = quantosFiltrosRapidos(filtros);
  const tituloDaData = endereco.visao === 'semana' ? `Semana de ${rotuloDaSemana(endereco.data)}` : `${fmtDiaLongo(endereco.data)}${endereco.data === hoje ? ' (hoje)' : ''}`;
  const unidade = endereco.visao === 'semana' ? 'Semana' : 'Dia';

  return (
    <>
      {cabecalho}
      {navegaPorData && (
        <div className="mb-4 flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Agenda" htmlFor="ag-agenda" className="min-w-0 flex-1 basis-64">
              <Select id="ag-agenda" value={agendaDaTela} onChange={(e) => ir({ agenda: e.target.value })}>
                {endereco.especialidade && <option value="">Todas de {nomeDaEspecialidade(endereco.especialidade)}</option>}
                {selecionadaForaDoFiltro && (
                  <option value={selecionadaForaDoFiltro.id}>
                    {selecionadaForaDoFiltro.codigo} · {selecionadaForaDoFiltro.nome}
                  </option>
                )}
                {ativas.length > 0 && (
                  <optgroup label="Ativas">
                    {ativas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.codigo} · {a.nome}
                      </option>
                    ))}
                  </optgroup>
                )}
                {encerradas.length > 0 && (
                  <optgroup label="Encerradas">
                    {encerradas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.codigo} · {a.nome}
                      </option>
                    ))}
                  </optgroup>
                )}
              </Select>
            </Field>
            <div className="flex flex-wrap items-end gap-1">
              <Button
                variant="secondary"
                size="icon"
                onClick={() => passo(-1)}
                aria-label={endereco.visao === 'semana' ? 'Semana anterior' : 'Dia anterior'}
                title={`${unidade} anterior (${ATALHOS.ANTERIOR.texto})`}
                aria-keyshortcuts={ATALHOS.ANTERIOR.aria}
              >
                <ChevronLeft className="h-5 w-5" aria-hidden />
              </Button>
              <Field label={endereco.visao === 'semana' ? 'Um dia da semana' : 'Dia'} htmlFor="ag-data" className="w-40">
                <Input id="ag-data" type="date" value={endereco.data} onChange={(e) => dataValida(e.target.value) && ir({ data: e.target.value })} />
              </Field>
              <Button
                variant="secondary"
                size="icon"
                onClick={() => passo(1)}
                aria-label={endereco.visao === 'semana' ? 'Semana seguinte' : 'Dia seguinte'}
                title={`${unidade} seguinte (${ATALHOS.SEGUINTE.texto})`}
                aria-keyshortcuts={ATALHOS.SEGUINTE.aria}
              >
                <ChevronRight className="h-5 w-5" aria-hidden />
              </Button>
              <Button variant="secondary" onClick={() => ir({ data: hoje })} disabled={endereco.data === hoje} title={`Hoje (${ATALHOS.HOJE.texto})`} aria-keyshortcuts={ATALHOS.HOJE.aria}>
                Hoje
              </Button>
            </div>
            <Button variant="secondary" className="lg:hidden" aria-expanded={painelAberto} aria-controls="ag-filtros" onClick={() => setPainelAberto((v) => !v)}>
              <Filter className="h-4 w-4" aria-hidden /> Filtros{ligados ? ` (${ligados})` : ''}
            </Button>
          </div>
          <div id="ag-filtros" className={painelAberto ? 'grid gap-3 sm:grid-cols-2 lg:grid-cols-4' : 'hidden gap-3 sm:grid-cols-2 lg:grid lg:grid-cols-4'}>
            <Field label="Especialidade" htmlFor="ag-cbo">
              <Select
                id="ag-cbo"
                value={endereco.especialidade}
                onChange={(e) => {
                  const cbo = e.target.value;
                  const agenda = todas.find((a) => a.id === escolhida);
                  ir({ especialidade: cbo, agenda: agenda && (!cbo || agenda.cbo === cbo) ? escolhida : '' });
                }}
              >
                <option value="">Todas</option>
                {especialidades.map((e) => (
                  <option key={e.cbo} value={e.cbo}>
                    {e.nome}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Profissional" htmlFor="ag-prof">
              <Select
                id="ag-prof"
                value={rapidos.profissionalId}
                onChange={(e) => {
                  const profissionalId = e.target.value;
                  setRapidos((s) => ({ ...s, profissionalId }));
                  const agenda = todas.find((a) => a.id === escolhida);
                  if (agenda && profissionalId && agenda.profissional.id !== profissionalId) ir({ agenda: '' });
                }}
              >
                <option value="">Todos</option>
                {profissionais.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Situação dos agendados" htmlFor="ag-situacao">
              <Select id="ag-situacao" value={rapidos.situacao} onChange={(e) => setRapidos((s) => ({ ...s, situacao: e.target.value as SituacaoAgendamento | '' }))}>
                <option value="">Todas (e as vagas livres)</option>
                {OPCOES_SITUACAO.map(([s, rotulo]) => (
                  <option key={s} value={s}>
                    {rotulo}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Unidade solicitante" htmlFor="ag-sol">
              <Select id="ag-sol" value={rapidos.solicitanteId} onChange={(e) => setRapidos((s) => ({ ...s, solicitanteId: e.target.value }))}>
                <option value="">Todas</option>
                {solicitantes.lista.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nome}
                    {u.externa ? ' (externa)' : ''}
                  </option>
                ))}
              </Select>
            </Field>
            {ligados > 0 && (
              <Button
                variant="link"
                size="sm"
                className="self-start sm:col-span-2 lg:col-span-4"
                onClick={() => {
                  setRapidos({ profissionalId: '', situacao: '', solicitanteId: '' });
                  ir({ especialidade: '' });
                }}
              >
                Limpar os filtros
              </Button>
            )}
          </div>
        </div>
      )}
      <AcoesDosAgendamentos onMudou={recarregar} agendas={todas} focoDeVolta={() => document.getElementById('ag-conteudo')}>
        <Tabs value={endereco.visao} onValueChange={(v) => ir({ visao: v as Visao })} tabs={ABAS} aria-label="Visões dos agendamentos">
          <h2 id="ag-conteudo" tabIndex={-1} className="mb-3 text-base font-semibold text-slate-900 outline-none" aria-live="polite">
            {navegaPorData ? tituloDaData : VISOES[endereco.visao]}
            {navegaPorData && rapidos.situacao ? ` · ${SITUACOES_AGENDAMENTO[rapidos.situacao]}` : ''}
          </h2>
          <TabPanel value="dia">
            {visao.agendas.length ? (
              <VagasDia agendas={visao.agendas} total={visao.total} data={endereco.data} filtros={filtros} versao={versao} podeMarcar={marca} onMarcar={(vaga) => abrirMarcar({ vaga })} />
            ) : (
              <p className="text-sm text-slate-700">Nenhuma agenda ativa com estes filtros.</p>
            )}
          </TabPanel>
          <TabPanel value="semana">
            {visao.agendas.length ? (
              <Semana agendas={visao.agendas} datas={semana} hoje={hoje} filtros={filtros} versao={versao} onAbrir={(agenda, data) => ir({ agenda, data, visao: 'dia' })} />
            ) : (
              <p className="text-sm text-slate-700">Nenhuma agenda ativa com estes filtros.</p>
            )}
          </TabPanel>
          <TabPanel value="lista">
            <AgendamentosLista agendas={todas} data={endereco.data} agendaId={escolhida} versao={versao} />
          </TabPanel>
          <TabPanel value="espera">
            <ListaEspera agendas={todas} versao={versao} onAgendar={(item: ItemListaEspera) => abrirMarcar({ pessoa: pessoaDaRef(item.paciente), agendaId: null, cbo: item.cbo, listaEsperaId: item.id })} />
          </TabPanel>
          <TabPanel value="absenteismo">
            <Absenteismo hoje={hoje} versao={versao} />
          </TabPanel>
        </Tabs>
      </AcoesDosAgendamentos>
      {marcar && (
        <MarcarDialog
          key={marcar.chave}
          open
          onOpenChange={(o) => !o && setMarcar(null)}
          agendas={todas}
          inicio={marcar.inicio}
          onMarcado={recarregar}
          returnFocusFallback={() => document.getElementById('ag-novo') ?? document.getElementById('ag-conteudo')}
        />
      )}
      {encaixe > 0 && <EncaixeDialog key={encaixe} open onOpenChange={(o) => !o && setEncaixe(0)} agendaInicial={agendaDaTela || null} dataInicial={endereco.data} onFeito={recarregar} />}
      {baixa > 0 && <BaixaDeFaltasDialog key={baixa} onFechar={() => setBaixa(0)} agendas={todas} dataInicial={endereco.data} agendaInicial={escolhida || null} hoje={hoje} onFeito={recarregar} />}
    </>
  );
}

export default function AgendaPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Agendamentos />
    </Suspense>
  );
}
