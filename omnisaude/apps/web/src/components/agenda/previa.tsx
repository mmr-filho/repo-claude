'use client';

import { MOTIVOS_AFETADO, NOMES_DIAS_SEMANA, NOMES_DIAS_SEMANA_CURTOS, type AgendamentoAfetado, type DiaDaPrevia } from '@omnisaude/shared';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { ATALHOS, descricaoDoDia, fmtData, fmtDiaCurto, pontosQueNaoFecham, semanasDoCalendario, totaisDaPrevia, validarPeriodoDaPrevia } from './agenda-regras';
import { useDepoisDe } from './hooks';

/** Quantos afetados a prévia lista (o resto fica na contagem; depois de gravar, a Manutenção mostra todos). */
const MAX_AFETADOS = 50;

function Celula({ d }: { d: DiaDaPrevia }) {
  const fechadoInteiro = !!d.fechadoPor;
  return (
    <div className={cn('flex h-full min-h-16 flex-col gap-0.5 rounded-md p-1.5 text-left break-words', fechadoInteiro ? 'bg-red-50' : d.versao === null ? 'bg-slate-50' : d.oferecidas > 0 ? 'bg-emerald-50' : 'bg-white')}>
      <span className="sr-only">{descricaoDoDia(d)}</span>
      <span aria-hidden className="text-xs font-semibold text-slate-700">
        {d.data.slice(8, 10)}/{d.data.slice(5, 7)}
      </span>
      <span aria-hidden className="text-xs leading-tight">
        {d.versao === null ? (
          <span className="text-slate-600">Fora da vigência</span>
        ) : fechadoInteiro ? (
          <span className="font-medium text-red-800">Fechado: {d.fechadoPor!.descricao}</span>
        ) : d.capacidade === 0 ? (
          <span className="text-slate-600">Sem turno</span>
        ) : (
          <>
            <span className="text-sm font-semibold text-emerald-800 tabular-nums">{d.oferecidas}</span> <span className="text-slate-700">vagas</span>
            {d.bloqueadas > 0 && <span className="block font-medium text-amber-800">{d.bloqueadas} fechadas</span>}
          </>
        )}
      </span>
      {d.feriados
        .filter((f) => !f.fecha)
        .map((f) => (
          <span key={f.nome} aria-hidden className="text-[11px] leading-tight text-violet-800">
            {f.nome} (não fecha)
          </span>
        ))}
    </div>
  );
}

/**
 * A prévia das vagas de um período antes de gravar a grade: o calendário com as oferecidas de cada dia (no celular, a
 * lista dos dias), os dias fechados com o motivo, os pontos facultativos que não fecham (com o atalho para cadastrar),
 * os totais e, na versão nova, os agendados que ficam fora. A conta é a de previaDoPeriodo (as regras da API).
 */
export function Previa({
  dias,
  periodo,
  onPeriodo,
  onPasso,
  onInicio,
  carregando,
  erro,
  afetados,
  afetadosAte,
  afetadosCarregando,
  afetadosErro,
  podeCadastrarFeriado,
}: {
  dias: DiaDaPrevia[];
  periodo: { de: string; ate: string };
  onPeriodo: (p: { de: string; ate: string }) => void;
  onPasso: (passo: 1 | -1) => void;
  onInicio: () => void;
  carregando: boolean;
  erro: string | null;
  /** null: sem a lista (agenda nova, sem agendados). */
  afetados: AgendamentoAfetado[] | null;
  afetadosAte?: string | null;
  afetadosCarregando?: boolean;
  afetadosErro?: string | null;
  podeCadastrarFeriado: boolean;
}) {
  const erros = validarPeriodoDaPrevia(periodo.de, periodo.ate);
  const totais = useMemo(() => totaisDaPrevia(dias), [dias]);
  const semanas = useMemo(() => semanasDoCalendario(dias), [dias]);
  const pontos = useMemo(() => pontosQueNaoFecham(dias), [dias]);
  const listados = dias.filter((d) => d.versao === null || d.fechadoPor || d.capacidade > 0 || d.feriados.length > 0);
  const resumo = dias.length
    ? `Prévia de ${fmtData(periodo.de)} a ${fmtData(periodo.ate)}: ${totais.oferecidas} vagas oferecidas em ${totais.diasComVagas} dias${totais.bloqueadas ? `, ${totais.bloqueadas} fechadas por feriado, ausência ou bloqueio` : ''}.`
    : '';
  // O leitor de tela ouve o resumo quando a grade para de mudar, e não a cada tecla.
  const anuncio = useDepoisDe(resumo, 900);

  return (
    <Card>
      <CardHeader title="Prévia das vagas" description="Pela grade acima, com os feriados, ausências e bloqueios já cadastrados. Nada é gravado." />
      <CardBody className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="De" htmlFor="previa-de" error={erros.de} className="w-40">
            <Input id="previa-de" type="date" value={periodo.de} onChange={(e) => onPeriodo({ ...periodo, de: e.target.value })} />
          </Field>
          <Field label="Até" htmlFor="previa-ate" error={erros.ate} className="w-40">
            <Input id="previa-ate" type="date" value={periodo.ate} onChange={(e) => onPeriodo({ ...periodo, ate: e.target.value })} />
          </Field>
          <div className="flex flex-wrap gap-1">
            <Button variant="secondary" size="sm" onClick={() => onPasso(-1)} title={`Semana anterior (${ATALHOS.ANTERIOR.texto})`} aria-keyshortcuts={ATALHOS.ANTERIOR.aria}>
              <ChevronLeft className="h-4 w-4" aria-hidden /> Semana anterior
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onPasso(1)} title={`Semana seguinte (${ATALHOS.SEGUINTE.texto})`} aria-keyshortcuts={ATALHOS.SEGUINTE.aria}>
              Semana seguinte <ChevronRight className="h-4 w-4" aria-hidden />
            </Button>
            <Button variant="ghost" size="sm" onClick={onInicio} title={`Voltar ao começo da vigência (${ATALHOS.HOJE.texto})`} aria-keyshortcuts={ATALHOS.HOJE.aria}>
              <RotateCcw className="h-4 w-4" aria-hidden /> Começo
            </Button>
          </div>
        </div>
        <p className="sr-only" aria-live="polite">
          {anuncio}
        </p>
        {erro && <Alert tone="error">Não foi possível ler os feriados e bloqueios do período: {erro}</Alert>}
        {carregando && !dias.length ? (
          <Spinner label="Montando a prévia…" />
        ) : !dias.length ? (
          <p className="text-sm text-slate-600">Corrija o período para ver a prévia.</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  ['Vagas oferecidas', totais.oferecidas, 'text-emerald-800'],
                  ['Dias com vagas', totais.diasComVagas, 'text-slate-900'],
                  ['Fechadas', totais.bloqueadas, totais.bloqueadas ? 'text-amber-800' : 'text-slate-900'],
                  ['Vagas da grade', totais.capacidade, 'text-slate-900'],
                ] as const
              ).map(([rotulo, valor, cor]) => (
                <div key={rotulo} className="rounded-lg border border-slate-200 px-3 py-2">
                  <dt className="text-xs font-medium text-slate-600">{rotulo}</dt>
                  <dd className={cn('text-xl font-semibold tabular-nums', cor)}>{valor}</dd>
                </div>
              ))}
            </dl>
            {carregando && <p className="text-xs text-slate-600">Atualizando os feriados e bloqueios…</p>}

            <table className="hidden w-full table-fixed border-separate border-spacing-1 text-sm sm:table">
              <caption className="sr-only">
                Vagas oferecidas por dia, de {fmtData(periodo.de)} a {fmtData(periodo.ate)}
              </caption>
              <thead>
                <tr>
                  {NOMES_DIAS_SEMANA_CURTOS.map((n, i) => (
                    <th key={n} scope="col" className="text-xs font-medium text-slate-600">
                      <abbr title={NOMES_DIAS_SEMANA[i]} className="no-underline">
                        {n}
                      </abbr>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {semanas.map((semana) => (
                  <tr key={semana.find(Boolean)!.data}>
                    {semana.map((d, i) => (
                      <td key={d?.data ?? `vazio-${i}`} className="h-full align-top">
                        {d ? <Celula d={d} /> : null}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>

            <ul className="flex flex-col divide-y divide-slate-100 rounded-lg border border-slate-200 sm:hidden" aria-label="Vagas por dia">
              {listados.map((d) => (
                <li key={d.data} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                  <span className="font-medium text-slate-800">{fmtDiaCurto(d.data)}</span>
                  <span className="text-right">
                    {d.versao === null ? (
                      <span className="text-slate-600">Fora da vigência</span>
                    ) : d.fechadoPor ? (
                      <span className="font-medium text-red-800">Fechado: {d.fechadoPor.descricao}</span>
                    ) : d.capacidade === 0 ? (
                      <span className="text-slate-600">Sem turno</span>
                    ) : (
                      <span className="text-emerald-800">
                        {d.oferecidas} vagas{d.bloqueadas ? <span className="block text-amber-800">{d.bloqueadas} fechadas</span> : null}
                      </span>
                    )}
                    {d.feriados
                      .filter((f) => !f.fecha)
                      .map((f) => (
                        <span key={f.nome} className="block text-xs text-violet-800">
                          {f.nome} (não fecha)
                        </span>
                      ))}
                  </span>
                </li>
              ))}
              {listados.length < dias.length && <li className="px-3 py-2 text-xs text-slate-600">Os dias sem turno não aparecem na lista.</li>}
            </ul>

            {pontos.length > 0 && (
              <Alert tone="info" title="Pontos facultativos que não fecham a agenda">
                <ul className="flex flex-col gap-1">
                  {pontos.map((p) => (
                    <li key={`${p.data}-${p.nome}`} className="flex flex-wrap items-center gap-x-2">
                      <span>
                        {fmtData(p.data)}: {p.nome}
                      </span>
                      {podeCadastrarFeriado && (
                        <Link className="font-medium text-brand-800 underline underline-offset-2" href={`/agenda/manutencao?aba=feriados&ano=${p.data.slice(0, 4)}&sugestao=${p.data}`}>
                          Cadastrar para fechar<span className="sr-only"> {p.nome}</span>
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
          </>
        )}

        {afetados !== null && (
          <section aria-labelledby="previa-afetados" className="flex flex-col gap-2">
            <h3 id="previa-afetados" className="text-sm font-semibold text-slate-900">
              Agendados que ficam fora com a grade nova
            </h3>
            <div aria-live="polite" className="flex flex-col gap-2">
              {afetadosErro ? (
                <Alert tone="error">{afetadosErro}</Alert>
              ) : afetadosCarregando && !afetados.length ? (
                <Spinner label="Procurando os agendados afetados…" className="py-3" />
              ) : afetados.length === 0 ? (
                <p className="text-sm text-slate-700">Nenhum agendado fica fora{afetadosAte ? ` até ${fmtData(afetadosAte)}` : ''}.</p>
              ) : (
                <Alert tone="warn" title={`${afetados.length} ${afetados.length === 1 ? 'agendado fica' : 'agendados ficam'} fora${afetadosAte ? ` até ${fmtData(afetadosAte)}` : ''}`}>
                  Depois de gravar, eles aparecem na Manutenção da agenda para remanejar ou cancelar e avisar.
                </Alert>
              )}
            </div>
            {afetados.length > 0 && (
              <ul className="flex flex-col divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
                {afetados.slice(0, MAX_AFETADOS).map((a) => (
                  <li key={a.agendamento.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
                    <span className="font-medium text-slate-800">
                      {fmtDiaCurto(a.agendamento.data)} · {a.agendamento.rotulo}
                    </span>
                    <span className="text-slate-700">{a.agendamento.paciente.nome}</span>
                    <Badge tone="amber">{a.descricao || MOTIVOS_AFETADO[a.motivo]}</Badge>
                  </li>
                ))}
                {afetados.length > MAX_AFETADOS && <li className="px-3 py-2 text-xs text-slate-600">E mais {afetados.length - MAX_AFETADOS}.</li>}
              </ul>
            )}
          </section>
        )}
      </CardBody>
    </Card>
  );
}
