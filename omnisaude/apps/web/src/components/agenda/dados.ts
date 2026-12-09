'use client';

import type { BloqueioDto, BloqueioVigente, FeriadoCadastrado, FeriadosDoAno, TipoVagaDto, UnidadeSolicitanteDto } from '@omnisaude/shared';
import { cboLabel } from '@omnisaude/shared';
import { useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { anosDoPeriodo, bloqueiosParaRegras, feriadosParaRegras, validarPeriodoDaPrevia } from './agenda-regras';

/** Profissional lotado na unidade (diretório), com as ocupações (CBO) das lotações dele nela. */
export interface ProfissionalDaUnidade {
  id: string;
  nome: string;
  papeis: string[];
  cbos: { cbo: string; rotulo: string }[];
}

interface Diretorio {
  professionals: { id: string; name: string; roles: { unitId: string; role: string; roleLabel: string; cbo: string }[] }[];
}

/** Os profissionais com lotação ativa na unidade da sessão (o diretório já tira os inativos). */
export function useProfissionaisDaUnidade(unidadeId: string | null | undefined) {
  const r = useApi<Diretorio>(unidadeId ? `/directory?unitId=${encodeURIComponent(unidadeId)}` : null);
  const lista = useMemo<ProfissionalDaUnidade[]>(
    () =>
      (r.data?.professionals ?? [])
        .map((p) => {
          const papeis = p.roles.filter((x) => x.unitId === unidadeId);
          const cbos = [...new Set(papeis.map((x) => x.cbo).filter(Boolean))].map((cbo) => ({ cbo, rotulo: `${cbo} · ${cboLabel(cbo) ?? 'ocupação'}` }));
          return { id: p.id, nome: p.name, papeis: [...new Set(papeis.map((x) => x.roleLabel))], cbos };
        })
        .filter((p) => p.cbos.length > 0),
    [r.data, unidadeId],
  );
  return { lista, carregando: r.loading, erro: r.error, recarregar: r.reload };
}

export function useTiposVaga() {
  const r = useApi<TipoVagaDto[]>('/agenda/tipos-vaga');
  const ordenados = useMemo(() => [...(r.data ?? [])].sort((a, b) => a.ordem - b.ordem || a.rotulo.localeCompare(b.rotulo, 'pt-BR')), [r.data]);
  const rotulos = useMemo(() => Object.fromEntries(ordenados.map((t) => [t.codigo, t.rotulo])) as Record<string, string>, [ordenados]);
  return { lista: ordenados, ativos: ordenados.filter((t) => t.ativo), rotulos, carregando: r.loading, erro: r.error, recarregar: r.reload };
}

/** As unidades solicitantes (a rede e as externas): só para quem lê a agenda (sem a permissão, nenhum pedido e nenhum 403). */
export function useUnidadesSolicitantes() {
  const session = useSession();
  const r = useApi<UnidadeSolicitanteDto[]>(session.can('agenda.ler') ? '/agenda/unidades-solicitantes' : null);
  return { lista: r.data ?? [], carregado: !!r.data, carregando: r.loading, erro: r.error, recarregar: r.reload };
}

/**
 * Os feriados cadastrados (dos anos do período) e os bloqueios vigentes do período, como as regras da prévia os leem.
 * Recarrega quando o período muda de ano ou de datas (e com `versao`, depois de uma mudança em tempo real).
 */
export function useFechamentosDoPeriodo(de: string, ate: string, versao = 0) {
  const [estado, setEstado] = useState<{ feriados: FeriadoCadastrado[]; bloqueios: BloqueioVigente[]; carregando: boolean; erro: string | null; chave: string }>({
    feriados: [],
    bloqueios: [],
    carregando: true,
    erro: null,
    chave: '',
  });
  const valido = Object.keys(validarPeriodoDaPrevia(de, ate)).length === 0;
  const chave = valido ? `${de}|${ate}|${versao}` : '';
  useEffect(() => {
    if (!chave) return;
    const [d, a] = chave.split('|') as [string, string];
    const controle = new AbortController();
    setEstado((s) => ({ ...s, carregando: true, erro: null }));
    const anos = anosDoPeriodo(d, a);
    Promise.all([
      Promise.all(anos.map((ano) => api.get<FeriadosDoAno>(`/agenda/feriados?ano=${ano}`, { signal: controle.signal }))),
      api.get<BloqueioDto[]>(`/agenda/bloqueios?de=${d}&ate=${a}`, { signal: controle.signal }),
    ])
      .then(([porAno, bloqueios]) => {
        setEstado({ feriados: feriadosParaRegras(porAno.map((f) => f.cadastrados)), bloqueios: bloqueiosParaRegras(bloqueios), carregando: false, erro: null, chave });
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setEstado((s) => ({ ...s, carregando: false, erro: errorMessage(err) }));
      });
    return () => controle.abort();
  }, [chave]);
  return estado;
}
