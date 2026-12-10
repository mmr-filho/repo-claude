'use client';

import { PROFISSOES, ROLE_LABELS, type LotacaoPreceptoria } from '@omnisaude/shared';
import { useId, useState } from 'react';
import { corpoDaPreceptoria, elegiveisParaAcademico, filtrarLotacoes, podeSerPreceptor, type FiltroDaPreceptoria } from '@/components/atendimento/regras';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';

const FILTROS: [FiltroDaPreceptoria, string][] = [
  ['TODOS', 'Todas'],
  ['PRECEPTORES', 'Preceptores'],
  ['ACADEMICOS', 'Acadêmicos'],
];

function Lotacao({
  l,
  lista,
  ocupado,
  onMudar,
}: {
  l: LotacaoPreceptoria;
  lista: readonly LotacaoPreceptoria[];
  ocupado: boolean;
  onMudar: (l: LotacaoPreceptoria, mudanca: { preceptor?: boolean; preceptorPadraoId?: string | null }) => void;
}) {
  const base = useId();
  const academico = l.papel === 'ACADEMICO';
  const elegiveis = academico ? elegiveisParaAcademico(l, lista) : [];
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-medium text-slate-900">
          {l.usuario.nome} {!l.ativa && <Badge tone="slate">Lotação inativa</Badge>}
        </p>
        <p className="text-sm text-slate-700">
          {ROLE_LABELS[l.papel] ?? l.papel} · CBO {l.cbo}
          {l.profissao ? ` · ${PROFISSOES[l.profissao]}` : ''}
        </p>
      </div>
      {podeSerPreceptor(l) ? (
        <label className="flex min-h-11 items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" className="h-5 w-5" checked={l.preceptor} disabled={ocupado || !l.ativa} onChange={(e) => onMudar(l, { preceptor: e.target.checked })} />
          Preceptor habilitado
          <span className="sr-only">: {l.usuario.nome}</span>
        </label>
      ) : academico ? (
        <Field
          label="Preceptor padrão"
          htmlFor={`${base}-padrao`}
          hint={elegiveis.length ? 'Sugerido quando o acadêmico assume um atendimento' : 'Nenhum preceptor habilitado da mesma profissão nesta unidade'}
          className="sm:w-80"
        >
          <Select
            id={`${base}-padrao`}
            aria-label={`Preceptor padrão de ${l.usuario.nome}`}
            value={l.preceptorPadrao?.id ?? ''}
            disabled={ocupado || !l.ativa}
            onChange={(e) => onMudar(l, { preceptorPadraoId: e.target.value || null })}
          >
            <option value="">Nenhum</option>
            {/* O padrão de hoje continua na lista mesmo se deixou de ser elegível (para se ver e trocar). */}
            {l.preceptorPadrao && !elegiveis.some((x) => x.usuario.id === l.preceptorPadrao!.id) && <option value={l.preceptorPadrao.id}>{l.preceptorPadrao.nome} (não elegível)</option>}
            {elegiveis.map((x) => (
              <option key={x.id} value={x.usuario.id}>
                {x.usuario.nome}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <span className="text-sm text-slate-700">Não atende (sem preceptoria)</span>
      )}
    </li>
  );
}

/**
 * Administração > Preceptoria (cadastros.profissionais): as lotações da unidade da sessão, com o filtro Preceptores e
 * Acadêmicos; "Preceptor habilitado" só na lotação de papel clínico e, na do acadêmico, o preceptor padrão (os
 * elegíveis: habilitados, da mesma profissão, na unidade). Cada mudança grava na hora (PATCH) e fica na auditoria.
 */
export function PreceptoriaAdmin() {
  const toast = useToast();
  const base = useId();
  const r = useApi<LotacaoPreceptoria[]>('/atendimento/preceptoria/lotacoes');
  const [filtro, setFiltro] = useState<FiltroDaPreceptoria>('TODOS');
  const [texto, setTexto] = useState('');
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [anuncio, setAnuncio] = useState('');
  const lista = r.data ?? [];
  const visiveis = filtrarLotacoes(lista, filtro, texto);

  async function mudar(l: LotacaoPreceptoria, mudanca: { preceptor?: boolean; preceptorPadraoId?: string | null }) {
    setOcupado(l.id);
    try {
      const nova = await api.patch<LotacaoPreceptoria>(`/atendimento/preceptoria/lotacoes/${encodeURIComponent(l.id)}`, corpoDaPreceptoria(mudanca) as unknown as Record<string, unknown>);
      r.setData((s) => (s ?? []).map((x) => (x.id === nova.id ? nova : x)));
      const msg =
        mudanca.preceptor !== undefined
          ? `${l.usuario.nome} ${nova.preceptor ? 'habilitado como preceptor' : 'deixou de ser preceptor'}.`
          : `Preceptor padrão de ${l.usuario.nome}: ${nova.preceptorPadrao?.nome ?? 'nenhum'}.`;
      setAnuncio(msg);
      toast.success(msg);
    } catch (err) {
      toast.error(errorMessage(err));
      void r.reload();
    } finally {
      setOcupado(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-slate-700">
        O acadêmico registra o atendimento e o preceptor confere e assina. Habilite como preceptor os profissionais que supervisionam (médico, enfermagem ou equipe multiprofissional) e escolha o preceptor padrão de cada
        acadêmico.
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div role="group" aria-label="Lotações" className="flex w-fit flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {FILTROS.map(([f, rotulo]) => (
            <button
              key={f}
              type="button"
              aria-pressed={filtro === f}
              onClick={() => setFiltro(f)}
              className={
                filtro === f
                  ? 'min-h-9 rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-900 shadow-sm focus-visible:outline-2 focus-visible:outline-brand-600'
                  : 'min-h-9 rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-brand-600'
              }
            >
              {rotulo}
            </button>
          ))}
        </div>
        <Field label="Buscar pelo nome" htmlFor={`${base}-busca`} className="sm:w-72">
          <Input id={`${base}-busca`} type="search" value={texto} onChange={(e) => setTexto(e.target.value)} autoComplete="off" />
        </Field>
      </div>
      <p className="sr-only" aria-live="polite">
        {anuncio}
      </p>
      {r.error && !r.data ? (
        <Alert tone="error">
          {r.error}{' '}
          <Button variant="link" size="sm" onClick={() => void r.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !r.data ? (
        <Spinner label="Carregando as lotações…" />
      ) : visiveis.length === 0 ? (
        <EmptyState title="Nenhuma lotação" description={lista.length ? 'Mude o filtro ou a busca.' : 'Não há profissionais lotados nesta unidade.'} />
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Lotações da unidade">
          {visiveis.map((l) => (
            <Lotacao key={l.id} l={l} lista={lista} ocupado={ocupado === l.id} onMudar={mudar} />
          ))}
        </ul>
      )}
    </div>
  );
}
