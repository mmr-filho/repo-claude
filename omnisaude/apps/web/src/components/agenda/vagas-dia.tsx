'use client';

import { MODOS_AGENDA, SITUACOES_VAGA, localDateString, type ItemAgendamento, type ResumoAgenda, type UsoDoTurnoDto, type VagaDto, type VagasDoDia } from '@omnisaude/shared';
import { Plus, Zap } from 'lucide-react';
import Link from 'next/link';
import { useId, useMemo } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, Spinner } from '@/components/ui/misc';
import { useApi } from '@/lib/hooks';
import { CartaoDoAgendado } from './acoes-agendamento';
import { fmtDiaLongo, rotuloDosModos } from './agenda-regras';
import {
  MAX_AGENDAS_JUNTAS,
  motivoSemMarcacao,
  nomeDaProximaFicha,
  nomeDaVaga,
  pacientesAtivosDoDia,
  proximaVagaDoDia,
  resumoDoDia,
  textoDaCota,
  textoDaReserva,
  turnosNaTela,
  vagaDoDia,
  type FiltrosRapidos,
  type TurnoNaTela,
  type VagaEscolhida,
} from './agendamentos-regras';

function Numero({ rotulo, valor }: { rotulo: string; valor: number }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <dt className="text-xs font-medium text-slate-600">{rotulo}</dt>
      <dd className="text-lg font-semibold tabular-nums text-slate-900">{valor}</dd>
    </div>
  );
}

function UsoDoTurno({ uso }: { uso: UsoDoTurnoDto }) {
  const cotas = uso.porTipo.filter((c) => c.cota !== null || c.usadas > 0);
  return (
    <div className="flex flex-col gap-1 text-xs text-slate-700">
      <p>
        {uso.ocupadas} de {uso.oferecidas} {uso.oferecidas === 1 ? 'vaga ocupada' : 'vagas ocupadas'}
        {uso.encaixes ? ` · ${uso.encaixes} ${uso.encaixes === 1 ? 'encaixe' : 'encaixes'}` : ''}
        {uso.porSolicitante.length ? ` · abertas a qualquer solicitante: ${uso.abertas.usadas} de ${uso.abertas.vagas}` : ''}
      </p>
      {cotas.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-0.5" aria-label={`Cotas do turno ${uso.janela}`}>
          {cotas.map((c) => (
            <li key={c.tipo}>{textoDaCota(c)}</li>
          ))}
        </ul>
      )}
      {uso.porSolicitante.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-0.5" aria-label={`Reservas do turno ${uso.janela}`}>
          {uso.porSolicitante.map((r) => (
            <li key={r.unidade.id}>{textoDaReserva(r)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Agendados({ lista }: { lista: readonly ItemAgendamento[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {lista.map((a) => (
        <li key={a.id}>
          <CartaoDoAgendado a={a} horario={a.encaixe} chegada />
        </li>
      ))}
    </ul>
  );
}

/** A vaga livre: um botão com o nome do horário e das posições livres ("07:20, 1 de 2 vagas livres"). */
function BotaoDaVaga({ vaga, onClick }: { vaga: VagaDto; onClick: () => void }) {
  return (
    <Button variant="secondary" size="sm" className="h-auto min-h-8 justify-start whitespace-normal py-1 text-left" onClick={onClick}>
      <Plus className="h-4 w-4 shrink-0" aria-hidden /> {nomeDaVaga(vaga)}
    </Button>
  );
}

function Turno({ t, dia, podeMarcar, onMarcar }: { t: TurnoNaTela; dia: VagasDoDia; podeMarcar: boolean; onMarcar: (v: VagaEscolhida) => void }) {
  const base = useId();
  const pacientes = useMemo(() => pacientesAtivosDoDia(dia), [dia]);
  const marcar = (v: VagaDto) => onMarcar(vagaDoDia(dia, v, 'grade', pacientes));
  const livre = (v: VagaDto) => podeMarcar && dia.podeMarcar && v.situacao === 'LIVRE' && v.livres > 0 && !v.fechamento;
  return (
    <section aria-labelledby={`${base}-titulo`} className="flex flex-col gap-2 border-t border-slate-100 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${base}-titulo`} className="text-sm font-semibold text-slate-900">
          Turno {t.janela}
          <span className="font-normal text-slate-600"> · {t.fichas ? MODOS_AGENDA.ORDEM_CHEGADA.toLowerCase() : MODOS_AGENDA.HORA_MARCADA.toLowerCase()}</span>
        </h3>
        {t.fechamento && <Badge tone="amber">Fechado: {t.fechamento}</Badge>}
      </div>
      {t.uso && <UsoDoTurno uso={t.uso} />}
      {t.linhas.length > 0 && (
        <ul className="flex flex-col gap-2">
          {t.linhas.map(({ vaga, agendamentos }) => (
            <li key={vaga.inicio} className="grid gap-2 sm:grid-cols-[6.5rem_minmax(0,1fr)]">
              <div className="flex flex-wrap items-center gap-1 sm:flex-col sm:items-start">
                <span className="font-semibold tabular-nums text-slate-900">{vaga.rotulo}</span>
                {vaga.situacao !== 'LIVRE' && vaga.situacao !== 'LOTADA' && <Badge tone={vaga.situacao === 'FECHADA' ? 'amber' : 'slate'}>{vaga.fechamento?.descricao ?? SITUACOES_VAGA[vaga.situacao]}</Badge>}
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                {agendamentos.length > 0 && <Agendados lista={agendamentos} />}
                {!t.fichas && livre(vaga) && (
                  <div>
                    <BotaoDaVaga vaga={vaga} onClick={() => marcar(vaga)} />
                  </div>
                )}
                {!t.fichas && !agendamentos.length && !livre(vaga) && <p className="text-sm text-slate-600">{vaga.situacao === 'LIVRE' ? nomeDaVaga(vaga) : 'Sem agendados.'}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {t.fichas && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {t.proximaFicha && podeMarcar && dia.podeMarcar ? (
            <Button variant="secondary" size="sm" className="h-auto min-h-8 justify-start whitespace-normal py-1 text-left" onClick={() => marcar(t.proximaFicha!)}>
              <Plus className="h-4 w-4 shrink-0" aria-hidden /> {nomeDaProximaFicha(t.proximaFicha, t.fichasLivres)}
            </Button>
          ) : (
            <p className="text-slate-700">{t.fichasLivres ? `${t.fichasLivres} ${t.fichasLivres === 1 ? 'ficha livre' : 'fichas livres'}.` : 'Nenhuma ficha livre.'}</p>
          )}
          {!t.linhas.length && <p className="text-slate-600">Nenhuma ficha marcada.</p>}
        </div>
      )}
      {t.encaixes.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Encaixes do turno</h4>
          <Agendados lista={t.encaixes} />
        </div>
      )}
    </section>
  );
}

/**
 * Um dia de uma agenda (presentacional): o aviso de quando não se marca, o resumo (oferecidas, ocupadas, restantes,
 * encaixes), o "Próximo horário livre" do dia e os turnos (por turno, as cotas e as reservas; as linhas por horário ou
 * ficha, com os agendados e as vagas livres; os encaixes), os encaixes fora dos turnos e os que ficaram fora da grade.
 */
export function GradeDoDia({
  dia,
  filtros,
  hoje,
  agora,
  podeMarcar,
  onMarcar,
  tituloComData,
}: {
  dia: VagasDoDia;
  filtros: Pick<FiltrosRapidos, 'situacao' | 'solicitanteId'>;
  hoje: string;
  agora: Date;
  podeMarcar: boolean;
  onMarcar: (v: VagaEscolhida) => void;
  tituloComData?: boolean;
}) {
  const base = useId();
  const tela = turnosNaTela(dia, filtros);
  const resumo = resumoDoDia(dia);
  const aviso = motivoSemMarcacao(dia, hoje);
  const proxima = podeMarcar ? proximaVagaDoDia(dia, agora) : null;
  const pacientes = pacientesAtivosDoDia(dia);
  const pontos = dia.feriados.filter((f) => !f.fecha);
  return (
    <section aria-labelledby={`${base}-agenda`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`${base}-agenda`} className="text-base font-semibold text-slate-900">
            {dia.agenda.codigo} · {dia.agenda.nome}
            {tituloComData ? ` · ${fmtDiaLongo(dia.data)}` : ''}
          </h2>
          <p className="text-sm text-slate-600">
            {[dia.agenda.profissional.nome, dia.agenda.ocupacao, dia.modos.length ? rotuloDosModos(dia.modos) : null, dia.versao ? `grade versão ${dia.versao}` : null].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {dia.agenda.situacao === 'ENCERRADA' && <Badge tone="slate">Encerrada</Badge>}
          {dia.fechadoPor && <Badge tone="amber">Fechado: {dia.fechadoPor.descricao}</Badge>}
        </div>
      </div>
      {aviso && <Alert tone={dia.data < hoje ? 'info' : 'warn'}>{aviso}</Alert>}
      {pontos.map((f, i) => (
        <p key={`${f.nome}-${i}`} className="text-sm text-slate-700">
          {f.nome} (não fecha a agenda).
        </p>
      ))}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Numero rotulo="Oferecidas" valor={resumo.oferecidas} />
        <Numero rotulo="Ocupadas" valor={resumo.ocupadas} />
        <Numero rotulo="Restantes" valor={resumo.restantes} />
        <Numero rotulo="Encaixes" valor={resumo.encaixes} />
      </dl>
      {podeMarcar && dia.podeMarcar && (
        <div>
          {proxima ? (
            <Button onClick={() => onMarcar(vagaDoDia(dia, proxima, 'grade', pacientes))}>
              <Zap className="h-4 w-4" aria-hidden /> Próximo horário livre do dia ({proxima.rotulo})
            </Button>
          ) : (
            <p className="text-sm text-slate-700">Nenhum horário livre neste dia.</p>
          )}
        </div>
      )}
      {tela.escondidas > 0 && (
        <p className="text-sm text-slate-700">
          {tela.escondidas} {tela.escondidas === 1 ? 'horário sem agendado no filtro ficou escondido' : 'horários sem agendado no filtro ficaram escondidos'}.
        </p>
      )}
      {!tela.turnos.length && !dia.encaixes.length && !dia.foraDaGrade.length && <p className="text-sm text-slate-700">A agenda não tem turno neste dia.</p>}
      {tela.turnos.map((t) => (
        <Turno key={t.janela} t={t} dia={dia} podeMarcar={podeMarcar} onMarcar={onMarcar} />
      ))}
      {tela.encaixesSemTurno.length > 0 && (
        <section aria-labelledby={`${base}-encaixes`} className="flex flex-col gap-2 border-t border-slate-100 pt-3">
          <h3 id={`${base}-encaixes`} className="text-sm font-semibold text-slate-900">
            Encaixes fora dos turnos
          </h3>
          <Agendados lista={tela.encaixesSemTurno} />
        </section>
      )}
      {dia.foraDaGrade.length > 0 && (
        <section aria-labelledby={`${base}-fora`} className="flex flex-col gap-2 border-t border-slate-100 pt-3">
          <h3 id={`${base}-fora`} className="text-sm font-semibold text-slate-900">
            Fora da grade ({dia.foraDaGrade.length})
          </h3>
          <p className="text-sm text-slate-700">
            A grade mudou depois da marcação: remarque ou remaneje{' '}
            <Link href={`/agenda/manutencao?aba=afetados&agenda=${encodeURIComponent(dia.agenda.id)}`} className="font-medium text-brand-700 underline underline-offset-2">
              nos agendados afetados
            </Link>
            .
          </p>
          <Agendados lista={dia.foraDaGrade} />
        </section>
      )}
    </section>
  );
}

/** O dia de uma agenda, buscado (GET /agenda/agendas/:id/vagas?data=); recarrega com `versao`. */
export function DiaDaAgenda({
  agenda,
  data,
  filtros,
  versao,
  podeMarcar,
  onMarcar,
}: {
  agenda: Pick<ResumoAgenda, 'id' | 'codigo' | 'nome'>;
  data: string;
  filtros: Pick<FiltrosRapidos, 'situacao' | 'solicitanteId'>;
  versao: number;
  podeMarcar: boolean;
  onMarcar: (v: VagaEscolhida) => void;
}) {
  const fuso = useFuso();
  const hoje = localDateString(new Date(), fuso);
  const r = useApi<VagasDoDia>(`/agenda/agendas/${encodeURIComponent(agenda.id)}/vagas?data=${data}`, [versao]);
  const dia = r.data && r.data.agenda.id === agenda.id && r.data.data === data ? r.data : null;
  if (r.error && !dia)
    return (
      <Alert tone="error" title={`${agenda.codigo} · ${agenda.nome}`}>
        {r.error}{' '}
        <Button variant="link" size="sm" onClick={() => void r.reload()}>
          Tentar de novo
        </Button>
      </Alert>
    );
  if (!dia) return <Spinner label={`Carregando ${agenda.codigo} · ${agenda.nome}…`} />;
  return <GradeDoDia dia={dia} filtros={filtros} hoje={hoje} agora={new Date()} podeMarcar={podeMarcar} onMarcar={onMarcar} />;
}

/** A visão do dia: uma agenda, ou as da especialidade (até MAX_AGENDAS_JUNTAS), uma embaixo da outra. */
export function VagasDia({
  agendas,
  total,
  data,
  filtros,
  versao,
  podeMarcar,
  onMarcar,
}: {
  agendas: readonly ResumoAgenda[];
  total: number;
  data: string;
  filtros: Pick<FiltrosRapidos, 'situacao' | 'solicitanteId'>;
  versao: number;
  podeMarcar: boolean;
  onMarcar: (v: VagaEscolhida) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {total > agendas.length && (
        <Alert tone="info">
          Mostrando {agendas.length} de {total} agendas da especialidade (até {MAX_AGENDAS_JUNTAS} juntas): escolha o profissional ou a agenda para ver as outras.
        </Alert>
      )}
      {agendas.map((a) => (
        <DiaDaAgenda key={a.id} agenda={a} data={data} filtros={filtros} versao={versao} podeMarcar={podeMarcar} onMarcar={onMarcar} />
      ))}
    </div>
  );
}
