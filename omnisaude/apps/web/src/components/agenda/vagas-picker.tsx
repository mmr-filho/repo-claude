'use client';

import { dataValida, localDateString, type AgendasDaSolicitacao, type ResumoAgenda, type VagaLivre, type VagasDaSolicitacao, type VagasDoDia } from '@omnisaude/shared';
import { CalendarSearch, Zap } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { useApi } from '@/lib/hooks';
import { fmtDiaLongo } from './agenda-regras';
import {
  consultaDasVagasLivres,
  descricaoDaVaga,
  mesmaVaga,
  motivoSemMarcacao,
  opcoesDoDia,
  pacientesAtivosDoDia,
  rotuloDaVagaLivre,
  vagaDaLista,
  vagaDoDia,
  vagasDaSolicitacao,
  type VagaEscolhida,
} from './agendamentos-regras';

/**
 * De onde vêm os horários: das agendas da unidade (o "próximo horário livre" de GET /agenda/vagas-livres, numa agenda ou
 * em todas da especialidade, e o dia de GET /agenda/agendas/:id/vagas) ou da solicitação da regulação (as agendas da
 * executante com os próximos horários e o dia sem os agendados de outras pessoas).
 */
export type FonteDasVagas =
  | {
      tipo: 'agenda';
      agendaId: string | null;
      cbo: string | null;
      profissionalId?: string | null;
      agendas: readonly ResumoAgenda[];
      tipoVaga: string;
      solicitanteId: string;
      /** Tira os dias em que a pessoa já tem horário na agenda (na remarcação não vai: o dia dela conta). */
      pacienteId: string | null;
    }
  | { tipo: 'regulacao'; solicitacaoId: string; tipoVaga?: string; solicitanteId?: string; agendaFixa?: string | null };

const LIMITES = [8, 24] as const;

/**
 * Escolha do horário: os próximos horários livres (com o botão "Próximo horário livre", que escolhe o primeiro) ou um
 * dia escolhido (os horários livres dele; na ordem de chegada, a próxima ficha de cada turno). Botões de opção nativos:
 * Tab entra no grupo e as setas escolhem. O horário escolhido fica escrito embaixo, anunciado ao leitor de tela.
 */
export function VagasPicker({
  id,
  legenda = 'Horário',
  obrigatorio = true,
  fonte,
  valor,
  onChange,
  versao = 0,
  erro,
}: {
  id: string;
  legenda?: string;
  obrigatorio?: boolean;
  fonte: FonteDasVagas;
  valor: VagaEscolhida | null;
  onChange: (v: VagaEscolhida | null) => void;
  /** Muda para recarregar (depois de uma recusa por conflito: a vaga foi ocupada). */
  versao?: number;
  erro?: string | null;
}) {
  const fuso = useFuso();
  const base = useId();
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  const [modo, setModo] = useState<'proximas' | 'dia'>(valor && valor.origem === 'dia' ? 'dia' : 'proximas');
  const [limite, setLimite] = useState<number>(LIMITES[0]);
  const [dia, setDia] = useState(valor?.data ?? hoje);
  const [agendaDoDia, setAgendaDoDia] = useState(valor?.agenda.id ?? '');

  const caminhoLivres =
    fonte.tipo === 'agenda'
      ? consultaDasVagasLivres({ agendaId: fonte.agendaId, cbo: fonte.cbo, profissionalId: fonte.profissionalId, tipo: fonte.tipoVaga, solicitanteId: fonte.solicitanteId, pacienteId: fonte.pacienteId, limite })
      : null;
  const livres = useApi<VagaLivre[]>(caminhoLivres, [versao]);
  const solicitacao = useApi<AgendasDaSolicitacao>(fonte.tipo === 'regulacao' ? `/regulacao/solicitacoes/${encodeURIComponent(fonte.solicitacaoId)}/agendas` : null, [versao]);

  const agendaFixa = fonte.tipo === 'regulacao' ? (fonte.agendaFixa ?? null) : null;
  const daSolicitacao = useMemo(() => (solicitacao.data?.agendas ?? []).filter((x) => !agendaFixa || x.agenda.id === agendaFixa), [solicitacao.data, agendaFixa]);
  const proximas: VagaLivre[] = useMemo(() => (fonte.tipo === 'agenda' ? (livres.data ?? []) : vagasDaSolicitacao(daSolicitacao, null, limite)), [fonte.tipo, livres.data, daSolicitacao, limite]);
  const carregandoProximas = fonte.tipo === 'agenda' ? livres.loading : solicitacao.loading;
  const erroProximas = fonte.tipo === 'agenda' ? livres.error : solicitacao.error;

  const opcoesDeAgenda = useMemo(() => {
    if (fonte.tipo === 'regulacao') return daSolicitacao.map((x) => x.agenda);
    if (fonte.agendaId) return fonte.agendas.filter((a) => a.id === fonte.agendaId);
    return fonte.agendas.filter((a) => a.cbo === fonte.cbo && a.situacao === 'ATIVA' && a.ofereceVagas && (!fonte.profissionalId || a.profissional.id === fonte.profissionalId));
  }, [fonte, daSolicitacao]);
  const agendaEfetiva = opcoesDeAgenda.some((a) => a.id === agendaDoDia) ? agendaDoDia : (opcoesDeAgenda[0]?.id ?? '');
  const caminhoDoDia =
    modo === 'dia' && agendaEfetiva && dataValida(dia)
      ? fonte.tipo === 'agenda'
        ? `/agenda/agendas/${encodeURIComponent(agendaEfetiva)}/vagas?data=${dia}`
        : `/regulacao/solicitacoes/${encodeURIComponent(fonte.solicitacaoId)}/vagas?agendaId=${encodeURIComponent(agendaEfetiva)}&data=${dia}`
      : null;
  const doDia = useApi<VagasDoDia | VagasDaSolicitacao>(caminhoDoDia, [versao]);
  const diaCarregado = doDia.data && doDia.data.agenda.id === agendaEfetiva && doDia.data.data === dia ? doDia.data : null;
  // Na regulação, o tipo é o da marcação regulada (o da resposta), se a tela não mandou outro.
  const tipoVaga = fonte.tipo === 'agenda' ? fonte.tipoVaga : (fonte.tipoVaga ?? solicitacao.data?.tipo ?? '');
  const solicitanteId = fonte.solicitanteId ?? '';
  const opcoes = diaCarregado ? opcoesDoDia(diaCarregado, { tipo: tipoVaga, solicitanteId }) : [];
  // Na regulação, o dia vem sem quem está marcado (a API confere a pessoa no dia).
  const pacientesDoDia = fonte.tipo === 'agenda' && diaCarregado ? pacientesAtivosDoDia(diaCarregado as VagasDoDia) : null;

  const semTipo = fonte.tipo === 'agenda' && !fonte.tipoVaga;
  const semAgenda = fonte.tipo === 'agenda' && !fonte.agendaId && !fonte.cbo;
  const erroId = `${id}-erro`;
  const escolhidoId = `${id}-escolhido`;

  return (
    <fieldset id={id} className="flex min-w-0 flex-col gap-3" aria-describedby={[erro ? erroId : null, escolhidoId].filter(Boolean).join(' ')}>
      <legend className="mb-1.5 text-sm font-medium text-slate-700">
        {legenda}
        {obrigatorio && (
          <span className="text-red-700" aria-hidden>
            {' '}
            *
          </span>
        )}
        {obrigatorio && <span className="sr-only"> (obrigatório)</span>}
      </legend>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Como escolher o horário">
        <Button variant={modo === 'proximas' ? 'primary' : 'secondary'} size="sm" aria-pressed={modo === 'proximas'} onClick={() => setModo('proximas')}>
          <Zap className="h-4 w-4" aria-hidden /> Próximos livres
        </Button>
        <Button variant={modo === 'dia' ? 'primary' : 'secondary'} size="sm" aria-pressed={modo === 'dia'} onClick={() => setModo('dia')}>
          <CalendarSearch className="h-4 w-4" aria-hidden /> Escolher o dia
        </Button>
      </div>

      {fonte.tipo === 'regulacao' && solicitacao.data && !solicitacao.data.executante && <Alert tone="warn">A solicitação foi autorizada sem prestador: defina o prestador (autorização) para listar as agendas.</Alert>}
      {fonte.tipo === 'regulacao' && solicitacao.data?.executante && !daSolicitacao.length && <Alert tone="warn">A unidade executante não tem agenda ativa que aceite este tipo de vaga.</Alert>}

      {modo === 'proximas' ? (
        semAgenda ? (
          <p className="text-sm text-slate-600">Escolha a agenda ou a especialidade para ver os horários livres.</p>
        ) : semTipo ? (
          <p className="text-sm text-slate-600">Escolha o tipo de vaga para ver os horários livres.</p>
        ) : erroProximas ? (
          <Alert tone="error">Não foi possível buscar os horários livres: {erroProximas}</Alert>
        ) : carregandoProximas && !proximas.length ? (
          <Spinner className="py-2" label="Buscando os próximos horários livres…" />
        ) : !proximas.length ? (
          <p className="text-sm text-slate-700">Nenhum horário livre nos próximos dias para este tipo de vaga e esta solicitante. Escolha outro tipo, outra agenda, ou veja um dia.</p>
        ) : (
          // Enquanto a lista recarrega (outro tipo, outra solicitante, a vaga ocupada), a anterior fica à vista, mas não se escolhe nela.
          <div className="flex flex-col gap-2" aria-busy={carregandoProximas}>
            <Button className="self-start" disabled={carregandoProximas} onClick={() => onChange(vagaDaLista(proximas[0]!))}>
              <Zap className="h-4 w-4" aria-hidden /> Próximo horário livre
            </Button>
            <div role="radiogroup" aria-label="Próximos horários livres" className="flex flex-col gap-1">
              {proximas.map((v, i) => {
                const opcaoId = `${base}-livre-${i}`;
                const escolhida = mesmaVaga(valor, vagaDaLista(v));
                return (
                  <label
                    key={`${v.agenda.id}-${v.inicio}`}
                    htmlFor={opcaoId}
                    className={cn('flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm', escolhida ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:bg-slate-50')}
                  >
                    <input id={opcaoId} type="radio" name={`${base}-livres`} className="mt-0.5 h-4 w-4 shrink-0" checked={escolhida} disabled={carregandoProximas} onChange={() => onChange(vagaDaLista(v))} />
                    <span className="min-w-0 break-words">{rotuloDaVagaLivre(v, fuso)}</span>
                  </label>
                );
              })}
            </div>
            {proximas.length >= limite && limite < LIMITES[1] && (
              <Button variant="link" size="sm" className="self-start" onClick={() => setLimite(LIMITES[1])}>
                Ver mais horários
              </Button>
            )}
          </div>
        )
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {opcoesDeAgenda.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-agenda`} className="text-sm font-medium text-slate-700">
                  Agenda do dia
                </label>
                <Select id={`${id}-agenda`} value={agendaEfetiva} onChange={(e) => setAgendaDoDia(e.target.value)}>
                  {opcoesDeAgenda.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.codigo} · {a.nome}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-data`} className="text-sm font-medium text-slate-700">
                Dia
              </label>
              <Input id={`${id}-data`} type="date" min={hoje} value={dia} onChange={(e) => setDia(e.target.value)} />
            </div>
          </div>
          {!agendaEfetiva ? (
            <p className="text-sm text-slate-600">{fonte.tipo === 'agenda' ? 'Escolha a agenda ou a especialidade.' : 'Sem agenda para escolher.'}</p>
          ) : !dataValida(dia) ? (
            <p className="text-sm text-red-700">Data inválida.</p>
          ) : doDia.error ? (
            <Alert tone="error">{doDia.error}</Alert>
          ) : !diaCarregado ? (
            <Spinner className="py-2" label="Carregando o dia…" />
          ) : !diaCarregado.podeMarcar ? (
            <p className="text-sm font-medium text-amber-900">{motivoSemMarcacao(diaCarregado, hoje)}</p>
          ) : !opcoes.length ? (
            <p className="text-sm text-slate-700">Nenhum horário livre em {fmtDiaLongo(dia)}.</p>
          ) : (
            <div role="radiogroup" aria-label={`Horários livres de ${fmtDiaLongo(dia)}`} className="grid gap-1 sm:grid-cols-2">
              {opcoes.map((o, i) => {
                const opcaoId = `${base}-dia-${i}`;
                const vaga = vagaDoDia(diaCarregado, o.vaga, 'dia', pacientesDoDia);
                const escolhida = mesmaVaga(valor, vaga);
                return (
                  <label
                    key={o.vaga.inicio}
                    htmlFor={opcaoId}
                    className={cn(
                      'flex items-start gap-2 rounded-md border px-3 py-2 text-sm',
                      o.aviso ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-600' : 'cursor-pointer',
                      escolhida ? 'border-brand-600 bg-brand-50' : !o.aviso && 'border-slate-200 hover:bg-slate-50',
                    )}
                  >
                    <input
                      id={opcaoId}
                      type="radio"
                      name={`${base}-dia`}
                      className="mt-0.5 h-4 w-4 shrink-0"
                      checked={escolhida}
                      disabled={!!o.aviso}
                      aria-describedby={o.aviso ? `${opcaoId}-aviso` : undefined}
                      onChange={() => onChange(vaga)}
                    />
                    <span className="min-w-0">
                      <span className="block font-medium tabular-nums text-slate-900">{o.rotulo}</span>
                      {o.aviso && (
                        <span id={`${opcaoId}-aviso`} className="block text-xs text-slate-700">
                          {o.aviso}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      <p id={escolhidoId} className="text-sm text-slate-800" aria-live="polite">
        {valor ? (
          <>
            Horário escolhido: <b>{descricaoDaVaga(valor, fuso)}</b>
          </>
        ) : (
          'Nenhum horário escolhido.'
        )}
      </p>
      {erro && (
        <p id={erroId} className="text-xs font-medium text-red-700">
          {erro}
        </p>
      )}
    </fieldset>
  );
}
