'use client';

import type { ItemAgendamento, ListaAgendamentos, ResultadoBaixaDeFaltas, ResumoAgenda } from '@omnisaude/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { ATALHO_SALVAR, errosDoPedido } from './agenda-regras';
import { consultaDaBaixa, faltasParaLancar, perguntaDaBaixa, resultadoDaBaixa, validarBaixa } from './agendamentos-regras';

/** As páginas que a contagem lê (200 por página): um dia de uma unidade cabe com folga. */
const MAX_PAGINAS = 10;

/** Os agendados e confirmados do dia (todas as páginas), para contar as faltas que a baixa vai lançar. */
function useAgendadosDoDia(data: string, agendaId: string | null, valido: boolean) {
  const [estado, setEstado] = useState<{ chave: string; itens: ItemAgendamento[]; erro: string | null }>({ chave: '', itens: [], erro: null });
  const chave = valido ? `${data}|${agendaId ?? ''}` : '';
  useEffect(() => {
    if (!chave) return;
    const controle = new AbortController();
    (async () => {
      const itens: ItemAgendamento[] = [];
      for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
        const r = await api.get<ListaAgendamentos>(consultaDaBaixa(data, agendaId, pagina), { signal: controle.signal });
        itens.push(...r.itens);
        if (itens.length >= r.total || !r.itens.length) break;
      }
      setEstado({ chave, itens, erro: null });
    })().catch((err) => {
      if ((err as Error).name === 'AbortError') return;
      setEstado({ chave, itens: [], erro: errorMessage(err) });
    });
    return () => controle.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);
  return estado.chave === chave && chave ? { itens: estado.itens, erro: estado.erro, carregando: false } : { itens: [], erro: null, carregando: !!chave };
}

/**
 * Baixa de faltas do dia (POST /agenda/faltas): lança a falta dos agendados e confirmados de um dia cujo horário passou (na
 * ficha, o fim do turno) e que não chegaram, numa agenda ou em todas; pergunta antes com quantos.
 */
export function BaixaDeFaltasDialog({
  onFechar,
  agendas,
  dataInicial,
  agendaInicial,
  hoje,
  onFeito,
}: {
  onFechar: () => void;
  agendas: readonly ResumoAgenda[];
  dataInicial: string;
  agendaInicial: string | null;
  hoje: string;
  onFeito: () => void;
}) {
  const toast = useToast();
  const [data, setData] = useState(dataInicial > hoje ? hoje : dataInicial);
  const [agendaId, setAgendaId] = useState(agendaInicial && agendas.some((a) => a.id === agendaInicial) ? agendaInicial : '');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const erros = validarBaixa(data, hoje);
  const valido = !Object.keys(erros).length;
  const dia = useAgendadosDoDia(data, agendaId || null, valido);
  const n = faltasParaLancar(dia.itens).length;
  const agenda = agendas.find((a) => a.id === agendaId);
  const pronto = valido && !dia.carregando && !dia.erro;

  async function salvar() {
    if (!pronto || n === 0) return;
    setSalvando(true);
    setErro(null);
    try {
      const r = await api.post<ResultadoBaixaDeFaltas>('/agenda/faltas', { data, agendaId: agendaId || null });
      toast.success(resultadoDaBaixa(r, n));
      onFeito();
      onFechar();
    } catch (err) {
      setErro(errosDoPedido(err).geral ?? errorMessage(err));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title="Baixa de faltas"
      description="Lança a falta de quem não chegou, depois do horário."
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button variant="danger" onClick={salvar} loading={salvando} disabled={!pronto || n === 0} title={`Lançar as faltas (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            {n > 0 ? `Lançar ${n} ${n === 1 ? 'falta' : 'faltas'}` : 'Lançar as faltas'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Dia" htmlFor="baixa-data" required error={erros.data}>
            <Input id="baixa-data" type="date" max={hoje} value={data} onChange={(e) => setData(e.target.value)} />
          </Field>
          <Field label="Agenda" htmlFor="baixa-agenda">
            <Select id="baixa-agenda" value={agendaId} onChange={(e) => setAgendaId(e.target.value)}>
              <option value="">Todas as agendas da unidade</option>
              {agendas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.codigo} · {a.nome}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div aria-live="polite" className="text-sm">
          {!valido ? null : dia.erro ? (
            <Alert tone="error">{dia.erro}</Alert>
          ) : dia.carregando ? (
            <Spinner className="py-2" label="Contando os agendados do dia…" />
          ) : (
            <p className="text-slate-800">{perguntaDaBaixa(n, data, agenda ? `${agenda.codigo} · ${agenda.nome}` : null)}</p>
          )}
        </div>
        {erro && <Alert tone="error">{erro}</Alert>}
      </div>
    </Dialog>
  );
}
