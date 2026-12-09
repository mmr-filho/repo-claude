'use client';

import {
  CANAIS_AGENDAMENTO,
  SITUACOES_AGENDAMENTO,
  localDateString,
  type AgendamentosDoPaciente,
  type CanalAgendamento,
  type ItemAgendamento,
  type ListaAgendamentos,
  type ResumoAgenda,
  type SituacaoAgendamento,
} from '@omnisaude/shared';
import { CalendarPlus, Filter, Search } from 'lucide-react';
import Link from 'next/link';
import { useId, useMemo, useRef, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { formatCns } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import { AcoesDosAgendamentos, CartaoDoAgendado, MenuDoAgendamento, SeloDaSituacao, linkDoAtendimento } from './acoes-agendamento';
import { fmtData, opcoesDeFiltro } from './agenda-regras';
import {
  ORDEM_DAS_SITUACOES,
  POR_PAGINA,
  anuncioDosAgendamentos,
  buscarAgendados,
  consultaDaRecepcao,
  consultaDosAgendamentos,
  filtroDaLista,
  filtrosDaListaLigados,
  horarioDoAgendamento,
  linkParaAgendar,
  resumoDaRecepcao,
  resumoDoPaciente,
  solicitanteDeFora,
  totalDasSituacoes,
  totalDePaginas,
  validarPeriodoDaLista,
  type FiltroDosAgendamentos,
} from './agendamentos-regras';
import { useUnidadesSolicitantes } from './dados';
import { useDepoisDe, useTelaLarga } from './hooks';

// ─── Lista dos agendamentos (a visão "Lista" da tela) ─────────────────────────

/** As abas da situação: "Todas" e cada situação, com a contagem do filtro. */
function AbasDaSituacao({ valor, onChange, porSituacao }: { valor: SituacaoAgendamento | ''; onChange: (s: SituacaoAgendamento | '') => void; porSituacao: Partial<Record<SituacaoAgendamento, number>> | null }) {
  const opcoes: [SituacaoAgendamento | '', string, number | null][] = [
    ['', 'Todas', porSituacao ? totalDasSituacoes(porSituacao) : null],
    ...ORDEM_DAS_SITUACOES.map((s) => [s, SITUACOES_AGENDAMENTO[s], porSituacao ? (porSituacao[s] ?? 0) : null] as [SituacaoAgendamento, string, number | null]),
  ];
  return (
    <div role="group" aria-label="Situação" className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
      {opcoes.map(([s, rotulo, n]) => (
        <button
          key={s || 'todas'}
          type="button"
          aria-pressed={valor === s}
          onClick={() => onChange(s)}
          className={
            valor === s
              ? 'rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-900 shadow-sm'
              : 'rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-brand-600'
          }
        >
          {rotulo}
          {n !== null && <span className="ml-1 tabular-nums">({n})</span>}
        </button>
      ))}
    </div>
  );
}

/** A tabela (computador) ou os cartões (celular e tablet) de uma página de agendamentos. */
export function TabelaDeAgendamentos({ itens, larga, fuso, legenda }: { itens: readonly ItemAgendamento[]; larga: boolean; fuso: string; legenda: string }) {
  if (!larga)
    return (
      <ul className="flex flex-col gap-2" aria-label={legenda}>
        {itens.map((a) => (
          <li key={a.id}>
            <CartaoDoAgendado a={a} dia agenda />
          </li>
        ))}
      </ul>
    );
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <caption className="sr-only">{legenda}</caption>
        <thead className="bg-slate-50 text-left text-xs text-slate-700">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Nº
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Data e horário
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Pessoa
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Agenda
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Tipo
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Solicitante
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Situação
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Canal
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              <span className="sr-only">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {itens.map((a) => (
            <tr key={a.id} className="align-top">
              <td className="px-3 py-2 tabular-nums text-slate-700">{a.codigo}</td>
              <td className="px-3 py-2 tabular-nums text-slate-900">
                {fmtData(a.data)} {horarioDoAgendamento(a, fuso)}
              </td>
              <th scope="row" className="px-3 py-2 text-left font-normal">
                <span className="block font-medium text-slate-900">{a.paciente.nome}</span>
                <span className="block text-xs text-slate-600">
                  {a.paciente.idade} anos{a.paciente.cns ? ` · CNS ${formatCns(a.paciente.cns)}` : ''}
                </span>
              </th>
              <td className="px-3 py-2 text-slate-800">
                {a.agenda.codigo} · {a.agenda.nome}
              </td>
              <td className="px-3 py-2 text-slate-800">
                {a.tipo.rotulo}
                {a.encaixe && (
                  <Badge tone="violet" className="ml-1">
                    Encaixe
                  </Badge>
                )}
              </td>
              <td className="px-3 py-2 text-slate-800">{solicitanteDeFora(a) ? a.solicitante.nome : 'Esta unidade'}</td>
              <td className="px-3 py-2">
                <SeloDaSituacao situacao={a.situacao} />
                {a.atendimentoId && (
                  <Link href={linkDoAtendimento(a.atendimentoId)} className="mt-1 block text-xs font-medium text-brand-700 underline underline-offset-2">
                    Abrir o atendimento
                  </Link>
                )}
              </td>
              <td className="px-3 py-2 text-slate-800">{CANAIS_AGENDAMENTO[a.canal]}</td>
              <td className="px-3 py-2 text-right">
                <MenuDoAgendamento a={a} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CANAIS = Object.entries(CANAIS_AGENDAMENTO) as [CanalAgendamento, string][];

/**
 * A lista dos agendamentos: os filtros (período até 92 dias, agenda, profissional, especialidade, solicitante, canal,
 * encaixe e o texto: nome, CNS, CPF, código), as abas da situação com a contagem e a paginação.
 */
export function AgendamentosLista({ agendas, data, agendaId, versao }: { agendas: readonly ResumoAgenda[]; data: string; agendaId: string; versao: number }) {
  const fuso = useFuso();
  const base = useId();
  const larga = useTelaLarga(1024);
  const solicitantes = useUnidadesSolicitantes();
  const [f, setF] = useState<FiltroDosAgendamentos>(() => filtroDaLista(data, { agendaId }));
  const [situacao, setSituacao] = useState<SituacaoAgendamento | ''>('');
  const [pagina, setPagina] = useState(1);
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const texto = useDepoisDe(f.texto, 400);
  const erros = validarPeriodoDaLista(f.de, f.ate);
  const consulta = consultaDosAgendamentos({ ...f, texto }, { situacao: situacao ? [situacao] : undefined, pagina });
  const r = useApi<ListaAgendamentos>(consulta, [versao]);
  const lista = r.data;
  const paginas = lista ? totalDePaginas(lista.total, lista.porPagina || POR_PAGINA) : 1;
  const { profissionais, especialidades } = useMemo(() => opcoesDeFiltro(agendas), [agendas]);
  const mudar = (patch: Partial<FiltroDosAgendamentos>) => {
    setF((s) => ({ ...s, ...patch }));
    setPagina(1);
  };
  const ligados = filtrosDaListaLigados(f);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="De" htmlFor={`${base}-de`} error={erros.de} className="w-40">
          <Input id={`${base}-de`} type="date" value={f.de} onChange={(e) => mudar({ de: e.target.value })} />
        </Field>
        <Field label="Até" htmlFor={`${base}-ate`} error={erros.ate} className="w-40">
          <Input id={`${base}-ate`} type="date" value={f.ate} min={f.de} onChange={(e) => mudar({ ate: e.target.value })} />
        </Field>
        <Field label="Buscar" htmlFor={`${base}-texto`} hint="Nome, CNS, CPF ou número do agendamento." className="min-w-0 flex-1 basis-56">
          <Input id={`${base}-texto`} type="search" autoComplete="off" maxLength={100} value={f.texto} onChange={(e) => mudar({ texto: e.target.value })} />
        </Field>
        <Button variant="secondary" className="lg:hidden" aria-expanded={filtrosAbertos} aria-controls={`${base}-filtros`} onClick={() => setFiltrosAbertos((v) => !v)}>
          <Filter className="h-4 w-4" aria-hidden /> Filtros{ligados - (f.texto.trim() ? 1 : 0) > 0 ? ` (${ligados - (f.texto.trim() ? 1 : 0)})` : ''}
        </Button>
      </div>
      <div id={`${base}-filtros`} className={filtrosAbertos ? 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3' : 'hidden gap-3 sm:grid-cols-2 lg:grid lg:grid-cols-3'}>
        <Field label="Agenda" htmlFor={`${base}-agenda`}>
          <Select id={`${base}-agenda`} value={f.agendaId} onChange={(e) => mudar({ agendaId: e.target.value })}>
            <option value="">Todas</option>
            {agendas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.codigo} · {a.nome}
                {a.situacao === 'ENCERRADA' ? ' (encerrada)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Profissional" htmlFor={`${base}-prof`}>
          <Select id={`${base}-prof`} value={f.profissionalId} onChange={(e) => mudar({ profissionalId: e.target.value })}>
            <option value="">Todos</option>
            {profissionais.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Especialidade" htmlFor={`${base}-cbo`}>
          <Select id={`${base}-cbo`} value={f.cbo} onChange={(e) => mudar({ cbo: e.target.value })}>
            <option value="">Todas</option>
            {especialidades.map((e) => (
              <option key={e.cbo} value={e.cbo}>
                {e.nome}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Unidade solicitante" htmlFor={`${base}-sol`}>
          <Select id={`${base}-sol`} value={f.solicitanteId} onChange={(e) => mudar({ solicitanteId: e.target.value })}>
            <option value="">Todas</option>
            {solicitantes.lista.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nome}
                {u.externa ? ' (externa)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Canal" htmlFor={`${base}-canal`}>
          <Select id={`${base}-canal`} value={f.canal} onChange={(e) => mudar({ canal: e.target.value as CanalAgendamento | '' })}>
            <option value="">Todos</option>
            {CANAIS.map(([c, rotulo]) => (
              <option key={c} value={c}>
                {rotulo}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Encaixe" htmlFor={`${base}-encaixe`}>
          <Select id={`${base}-encaixe`} value={f.encaixe} onChange={(e) => mudar({ encaixe: e.target.value as FiltroDosAgendamentos['encaixe'] })}>
            <option value="">Todos</option>
            <option value="sim">Só encaixes</option>
            <option value="nao">Sem encaixes</option>
          </Select>
        </Field>
      </div>
      <AbasDaSituacao
        valor={situacao}
        onChange={(s) => {
          setSituacao(s);
          setPagina(1);
        }}
        porSituacao={lista?.porSituacao ?? null}
      />
      <p className="text-sm text-slate-700" aria-live="polite">
        {!consulta ? 'Corrija o período para buscar.' : lista ? anuncioDosAgendamentos(lista.total, lista.pagina, paginas) : ''}
      </p>
      {!consulta ? null : r.error ? (
        <Alert tone="error">
          {r.error}{' '}
          <Button variant="link" size="sm" onClick={() => void r.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !lista ? (
        <Spinner label="Carregando os agendamentos…" />
      ) : lista.itens.length > 0 ? (
        <TabelaDeAgendamentos itens={lista.itens} larga={larga} fuso={fuso} legenda="Agendamentos" />
      ) : null}
      {consulta && lista && paginas > 1 && (
        <nav className="flex flex-wrap items-center justify-between gap-2" aria-label="Páginas dos agendamentos">
          <Button variant="secondary" size="sm" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)}>
            Anterior
          </Button>
          <span className="text-sm text-slate-700">
            Página {lista.pagina} de {paginas}
          </span>
          <Button variant="secondary" size="sm" disabled={pagina >= paginas} onClick={() => setPagina((p) => p + 1)}>
            Seguinte
          </Button>
        </nav>
      )}
    </div>
  );
}

// ─── Recepção: agendados hoje ─────────────────────────────────────────────────

/** Os agendados pela hora e, na mesma hora, pelo código da agenda. */
const pelaHora = (xs: readonly ItemAgendamento[]) => [...xs].sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime() || a.agenda.codigo - b.agenda.codigo);

/**
 * A aba "Agendados hoje" da recepção (GET /agenda/agendamentos de hoje, sem os cancelados e remarcados): a busca, os
 * números do dia todo (aguardando, chegaram, faltaram, pela contagem da API) e cada agendado com "Registrar chegada" e o
 * menu das ações. Com mais de 200 no dia, a lista mostra os primeiros pelo horário e a busca vai à API.
 */
export function AgendadosHoje({ onMudou }: { onMudou?: () => void }) {
  const fuso = useFuso();
  const base = useId();
  const titulo = useRef<HTMLHeadingElement>(null);
  const hoje = localDateString(new Date(), fuso);
  const r = useApi<ListaAgendamentos>(consultaDaRecepcao(hoje));
  const agendas = useApi<ResumoAgenda[]>('/agenda/agendas');
  const [texto, setTexto] = useState('');
  // Com mais agendados que a página (200), a busca vai à API, que procura em todos os do dia.
  const todosNaTela = !r.data || r.data.total <= r.data.itens.length;
  const textoDaApi = useDepoisDe(texto.trim(), 400);
  const busca = useApi<ListaAgendamentos>(!todosNaTela && textoDaApi ? consultaDaRecepcao(hoje, textoDaApi) : null);
  const mudou = () => {
    void r.reload();
    if (!todosNaTela && textoDaApi) void busca.reload();
    onMudou?.();
  };
  useRealtime('agenda.alterada', mudou);
  const naApi = !todosNaTela && !!texto.trim();
  const itens = useMemo(() => pelaHora(r.data?.itens ?? []), [r.data]);
  const achados = naApi ? (textoDaApi === texto.trim() && busca.data && !busca.loading ? pelaHora(busca.data.itens) : null) : buscarAgendados(itens, texto);
  const resumo = r.data ? resumoDaRecepcao(r.data.porSituacao) : null;
  return (
    <AcoesDosAgendamentos onMudou={mudou} agendas={agendas.data ?? []} focoDeVolta={() => titulo.current}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 ref={titulo} tabIndex={-1} className="text-base font-semibold text-slate-900 outline-none">
              Agendados de hoje
            </h2>
            <p className="text-sm text-slate-700" aria-live="polite">
              {resumo ? `${resumo.total} no dia · ${resumo.aguardando} aguardando · ${resumo.chegaram} chegaram · ${resumo.faltaram} faltaram` : ''}
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <label htmlFor={`${base}-busca`} className="sr-only">
              Buscar nos agendados de hoje
            </label>
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-5 w-5 text-slate-500" aria-hidden />
            <Input id={`${base}-busca`} type="search" className="pl-9" placeholder="Nome, CNS ou número" value={texto} onChange={(e) => setTexto(e.target.value)} />
          </div>
        </div>
        {r.data && !todosNaTela && (
          <Alert tone="info">
            Hoje há {r.data.total} agendados: a lista mostra os {r.data.itens.length} primeiros pelo horário, e a busca procura em todos.
          </Alert>
        )}
        {r.error || (naApi && busca.error) ? (
          <Alert tone="error">
            {r.error ?? busca.error}{' '}
            <Button variant="link" size="sm" onClick={() => void (r.error ? r.reload() : busca.reload())}>
              Tentar de novo
            </Button>
          </Alert>
        ) : !r.data ? (
          <Spinner label="Carregando os agendados de hoje…" />
        ) : !itens.length ? (
          <p className="text-sm text-slate-700">Nenhum agendado para hoje nesta unidade.</p>
        ) : !achados ? (
          <Spinner label="Buscando nos agendados de hoje…" />
        ) : !achados.length ? (
          <p className="text-sm text-slate-700">Nenhum agendado de hoje com esta busca.</p>
        ) : (
          <ul className="flex flex-col gap-2" aria-label="Agendados de hoje">
            {achados.map((a) => (
              <li key={a.id}>
                <CartaoDoAgendado a={a} horario agenda chegada />
              </li>
            ))}
          </ul>
        )}
      </div>
    </AcoesDosAgendamentos>
  );
}

// ─── Ficha da pessoa: o cartão dos agendamentos ───────────────────────────────

/**
 * O cartão "Agendamentos" da ficha da pessoa (GET /agenda/pacientes/:id/agendamentos, na unidade da sessão): os próximos
 * com as ações, as faltas dos últimos 12 meses e os anteriores (recolhidos), com o botão "Agendar".
 */
export function AgendamentosDaPessoa({ pacienteId, falecida }: { pacienteId: string; falecida?: boolean }) {
  const session = useSession();
  const base = useId();
  const titulo = useRef<HTMLDivElement>(null);
  const r = useApi<AgendamentosDoPaciente>(`/agenda/pacientes/${encodeURIComponent(pacienteId)}/agendamentos`, [pacienteId]);
  const agendas = useApi<ResumoAgenda[]>(session.can('agenda.marcar') ? '/agenda/agendas' : null);
  const [anteriores, setAnteriores] = useState(false);
  const d = r.data;
  return (
    <AcoesDosAgendamentos onMudou={() => void r.reload()} agendas={agendas.data ?? []} focoDeVolta={() => titulo.current}>
      <Card>
        <div ref={titulo} tabIndex={-1} className="outline-none">
          <CardHeader
            title="Agendamentos"
            description={d ? resumoDoPaciente(d) : undefined}
            actions={
              session.can('agenda.marcar') &&
              !falecida && (
                <Link href={linkParaAgendar(pacienteId)} className={buttonClass({ size: 'sm' })}>
                  <CalendarPlus className="h-4 w-4" aria-hidden /> Agendar
                </Link>
              )
            }
          />
        </div>
        <CardBody className="flex flex-col gap-3 text-sm">
          {r.error ? (
            <Alert tone="error">
              {r.error}{' '}
              <Button variant="link" size="sm" onClick={() => void r.reload()}>
                Tentar de novo
              </Button>
            </Alert>
          ) : !d ? (
            <Spinner className="py-2" label="Carregando os agendamentos…" />
          ) : (
            <>
              {d.proximos.length ? (
                <ul className="flex flex-col gap-2" aria-label="Próximos agendamentos">
                  {d.proximos.map((a) => (
                    <li key={a.id}>
                      <CartaoDoAgendado a={a} dia agenda />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-700">Nenhum agendamento marcado nesta unidade.</p>
              )}
              {d.anteriores.length > 0 && (
                <div className="flex flex-col gap-2">
                  <Button variant="link" size="sm" className="self-start" aria-expanded={anteriores} aria-controls={`${base}-anteriores`} onClick={() => setAnteriores((v) => !v)}>
                    {anteriores ? 'Esconder os anteriores' : `Ver os anteriores (${d.anteriores.length})`}
                  </Button>
                  {anteriores && (
                    <ul id={`${base}-anteriores`} className="flex flex-col gap-2" aria-label="Agendamentos anteriores">
                      {d.anteriores.map((a) => (
                        <li key={a.id}>
                          <CartaoDoAgendado a={a} dia agenda />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
        </CardBody>
      </Card>
    </AcoesDosAgendamentos>
  );
}
