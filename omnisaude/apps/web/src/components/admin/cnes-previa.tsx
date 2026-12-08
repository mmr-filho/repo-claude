'use client';

import { UNIT_TYPE_LABELS, type UnitType } from '@omnisaude/shared';
import { Badge } from '@/components/ui/badge';
import { Field, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';

/*
 * Prévia dos estabelecimentos do CNES: a situação de cada linha e a unidade sem CNES (a unidade inicial da instituição
 * criada pela plataforma sem o número). A prévia pergunta qual estabelecimento do CNES é ela; o escolhido completa a
 * unidade em vez de criar outra.
 */

/** A unidade ativa sem o número do CNES (no máximo uma), devolvida pela prévia. */
export interface UnidadePendente {
  id: string;
  nome: string;
  tipo: UnitType;
}

/** O que a prévia diz de cada estabelecimento e que esta tela usa. */
export interface LinhaDaPrevia {
  cnes: string;
  name: string;
  active: boolean;
  existing: { id: string } | null;
  action: 'novo' | 'atualizar' | 'igual' | 'inativo';
  changes: string[];
  /** Nome parecido com o da unidade sem CNES (e livre para completá-la). */
  sugestao?: boolean;
}

const SITUACAO: Record<LinhaDaPrevia['action'], { label: string; tone: 'green' | 'blue' | 'slate' | 'amber' }> = {
  novo: { label: 'Nova', tone: 'green' },
  atualizar: { label: 'Completar', tone: 'blue' },
  igual: { label: 'Já cadastrada', tone: 'slate' },
  inativo: { label: 'Desativada no CNES', tone: 'amber' },
};

export const avisoDaPendente = (p: Pick<UnidadePendente, 'nome'>) => `A unidade ${p.nome} está sem CNES. Qual estabelecimento do CNES é ela?`;
export const completaAUnidade = (p: Pick<UnidadePendente, 'nome'>) => `completa a unidade ${p.nome}`;

/** Os estabelecimentos que podem ser a unidade sem CNES (ativos no CNES e de nenhuma outra unidade): os de nome parecido primeiro. */
export function escolhasDaPendente<R extends LinhaDaPrevia>(rows: R[]): { sugestoes: R[]; outras: R[] } {
  const livres = rows.filter((r) => r.active && !r.existing);
  return { sugestoes: livres.filter((r) => r.sugestao), outras: livres.filter((r) => !r.sugestao) };
}

/**
 * Corpo da aplicação da prévia. Com a escolha, ela vai em `completarPendente` (a API inclui a linha) e não leva tipo: a
 * unidade fica com o dela. Sem a escolha, o corpo é o de sempre.
 */
export function corpoDaAplicacao(a: { selecionados: Iterable<string>; tipos: Record<string, UnitType>; substituirNomes: boolean; escolhido: string }) {
  const types = Object.fromEntries(Object.entries(a.tipos).filter(([cnes]) => cnes !== a.escolhido));
  return {
    cnes: [...a.selecionados].filter((c) => c !== a.escolhido),
    types,
    updateNames: a.substituirNomes,
    ...(a.escolhido ? { completarPendente: a.escolhido } : {}),
  };
}

/** Situação da linha na tabela; a escolhida para a unidade sem CNES aparece como "completa a unidade X". */
export function SituacaoDoEstabelecimento({ row, pendente, escolhido }: { row: LinhaDaPrevia; pendente: UnidadePendente | null; escolhido: string }) {
  if (pendente && escolhido && row.cnes === escolhido) {
    return (
      <>
        <Badge tone="blue">{completaAUnidade(pendente)}</Badge>
        <p className="mt-1 text-xs text-slate-500">Recebe o número e os dados do CNES; não cria outra unidade</p>
      </>
    );
  }
  const s = SITUACAO[row.action];
  return (
    <>
      <Badge tone={s.tone}>{s.label}</Badge>
      {row.action === 'atualizar' && <p className="mt-1 text-xs text-slate-500">Preenche: {row.changes.join(', ')}</p>}
    </>
  );
}

/**
 * Aviso no topo da prévia, com a escolha do estabelecimento num seletor nativo (rótulo, dica ligada e grupos: os de
 * nome parecido primeiro). "Nenhum destes" mantém a unidade sem CNES e a aplicação como sempre.
 */
export function AvisoDaPendente({ pendente, rows, escolhido, onEscolher }: { pendente: UnidadePendente; rows: LinhaDaPrevia[]; escolhido: string; onEscolher: (cnes: string) => void }) {
  const { sugestoes, outras } = escolhasDaPendente(rows);
  const opcao = (r: LinhaDaPrevia) => (
    <option key={r.cnes} value={r.cnes}>
      {r.name} (CNES {r.cnes})
    </option>
  );
  return (
    <Alert tone="warn" title={avisoDaPendente(pendente)}>
      <div className="flex flex-col gap-3">
        <p>
          Sem o número, ela não gera BPA nem fichas do e-SUS e não envia à RNDS. O estabelecimento escolhido completa a unidade ({UNIT_TYPE_LABELS[pendente.tipo] ?? pendente.tipo}) em vez de criar outra: recebe o número
          e os dados do CNES, e endereço, telefone, e-mail e horário só onde estão vazios. O tipo fica, o nome só muda com a opção de substituir os nomes, e gestor, lotações e agendas continuam.
        </p>
        <Field
          label={`Estabelecimento do CNES da unidade ${pendente.nome}`}
          htmlFor="cnes-pendente"
          hint={sugestoes.length ? `${sugestoes.length} com nome parecido no início da lista` : 'Nenhum estabelecimento com nome parecido: procure na lista'}
          className="max-w-xl"
        >
          <Select id="cnes-pendente" value={escolhido} onChange={(e) => onEscolher(e.target.value)}>
            <option value="">Nenhum destes (a unidade continua sem CNES)</option>
            {sugestoes.length > 0 && <optgroup label="Nome parecido">{sugestoes.map(opcao)}</optgroup>}
            {outras.length > 0 && <optgroup label="Outros estabelecimentos ativos no CNES">{outras.map(opcao)}</optgroup>}
          </Select>
        </Field>
      </div>
    </Alert>
  );
}

/** Linha do histórico da importação que completou a unidade sem CNES (null nas demais). */
export function unidadeCompletadaNoResumo(summary: Record<string, unknown>): string | null {
  const c = summary.unidadeCompletada as { nome?: string; cnes?: string } | undefined;
  return c?.nome && c.cnes ? `Unidade sem CNES completada: ${c.nome} (CNES ${c.cnes})` : null;
}
