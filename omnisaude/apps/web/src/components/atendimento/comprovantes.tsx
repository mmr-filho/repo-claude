'use client';

import { localDateString, type ItemAtendimento, type ListaAtendimentos } from '@omnisaude/shared';
import { Printer } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useDepoisDe } from '@/components/agenda/hooks';
import { useDataHora } from '@/components/consolidacao/fuso';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { formatCns } from '@/lib/format';
import { useApi, useInterval } from '@/lib/hooks';
import { SeloDoAtendimento } from './cabecalho';
import { DocumentosDialog } from './documentos';
import { anuncioDaLista, consultaDosComprovantes, horaNoFuso, rotuloDoAgendamento, rotuloDoTipo, TAMANHO_MAXIMO_DA_BUSCA, totalDePaginas } from './regras';

/**
 * O comprovante de comparecimento na Recepção (a aba Comprovantes: fila.emitir e atendimento.gerar, sem o prontuário):
 * os atendimentos de hoje da unidade (GET /atendimento/lista), com a busca pelo nome, CNS, CPF ou número, e o Comprovante
 * de quem ele vale (acoes.comprovante), que abre os documentos da sessão (para a recepção, só o comprovante, com o
 * acompanhante, e a guia do encaminhamento externo). O agendado que chegou também tem o Comprovante em Gerar atendimentos.
 */
export function ComprovantesDeHoje() {
  const base = useId();
  const { fuso } = useDataHora();
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  const [texto, setTexto] = useState('');
  const [pagina, setPagina] = useState(1);
  const [aberto, setAberto] = useState<ItemAtendimento | null>(null);
  const busca = useDepoisDe(texto, 400);
  const r = useApi<ListaAtendimentos>(consultaDosComprovantes(hoje, busca, pagina));
  useInterval(() => void r.reload(), 60_000);
  const lista = r.data;
  const paginas = lista ? totalDePaginas(lista.total, lista.porPagina) : 1;
  return (
    <div className="flex flex-col gap-3">
      <Field label="Buscar o atendimento de hoje" htmlFor={`${base}-busca`} hint="Nome, CNS, CPF ou número do atendimento">
        <Input
          id={`${base}-busca`}
          type="search"
          value={texto}
          maxLength={TAMANHO_MAXIMO_DA_BUSCA}
          autoComplete="off"
          onChange={(e) => {
            setTexto(e.target.value);
            setPagina(1);
          }}
        />
      </Field>
      <p className="text-sm text-slate-700" aria-live="polite">
        {lista ? anuncioDaLista(lista.total, lista.pagina, paginas) : ''}
      </p>
      {r.error && !lista ? (
        <Alert tone="error">
          {r.error}{' '}
          <Button variant="link" size="sm" onClick={() => void r.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !lista ? (
        <Spinner label="Carregando os atendimentos de hoje…" />
      ) : lista.itens.length === 0 ? (
        <EmptyState
          title={busca.trim() ? 'Nenhum atendimento encontrado hoje' : 'Nenhum atendimento hoje'}
          description={busca.trim() ? 'Confira o nome, o CNS, o CPF ou o número do atendimento.' : 'O atendimento abre no acolhimento ou na chegada do agendado.'}
        />
      ) : (
        <ul className="flex flex-col divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white" aria-label="Atendimentos de hoje">
          {lista.itens.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium text-slate-900">{i.paciente.nome}</p>
                <p className="break-words text-xs text-slate-700">
                  {horaNoFuso(i.inicio, fuso)} · nº {i.codigo} · {rotuloDoAgendamento(i.agendamento) ?? `Sem agendamento · ${rotuloDoTipo(i.tipo)}`}
                  {i.paciente.cns ? ` · CNS ${formatCns(i.paciente.cns)}` : ''}
                </p>
              </div>
              <span className="flex flex-wrap items-center gap-2">
                <SeloDoAtendimento exibida={i.exibida} />
                {i.acoes.comprovante && (
                  <Button size="sm" variant="secondary" onClick={() => setAberto(i)} aria-label={`Imprimir o comprovante de comparecimento de ${i.paciente.nome}`}>
                    <Printer className="h-4 w-4" aria-hidden /> Comprovante
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {lista && paginas > 1 && (
        <nav className="flex flex-wrap items-center justify-between gap-2" aria-label="Páginas dos atendimentos de hoje">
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
      {aberto && <DocumentosDialog atendimentoId={aberto.id} codigo={aberto.codigo} onFechar={() => setAberto(null)} />}
    </div>
  );
}
