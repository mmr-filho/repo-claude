import type { TabelaConferencia } from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import { rotuloDoMes } from './agenda-legado';

/**
 * As tabelas da conferência dos atendimentos e dos encaminhamentos importados (docs/ATENDIMENTO.md, seção 10): os totais
 * do OmniSaúde ligados aos vínculos desta importação, por mês (no fuso da instituição) e por mês e profissional (os
 * atendimentos) ou destino (os encaminhamentos), para comparar com os relatórios do legado. A tela tem, ao lado de cada
 * número, o campo para o número do legado; os números reais não vão para o repositório.
 */

type Db = TenantPrisma.TransactionClient;

interface Coluna {
  chave: string;
  rotulo: string;
  dica?: string;
}

/** Uma contagem do banco: a linha (o mês, ou o mês e o profissional ou o destino), o rótulo e o grupo da coluna. */
interface Contagem {
  mes: string;
  chave: string | null;
  nome: string | null;
  grupo: string;
  n: number;
}

/** A tabela: as linhas de `chaveDaLinha` (em ordem), cada coluna pela soma dos grupos dela. */
function montar(
  rows: readonly Contagem[],
  a: { chave: string; titulo: string; descricao: string; rotuloLinha: string; colunas: readonly (Coluna & { grupos: readonly string[] | null })[]; porNome: boolean; semNome: string },
): TabelaConferencia {
  const linhas = new Map<string, { rotulo: string; mes: string; nome: string; rows: Contagem[] }>();
  for (const r of rows) {
    const k = a.porNome ? `${r.mes}|${r.chave ?? ''}` : r.mes;
    let l = linhas.get(k);
    const nome = r.nome ?? a.semNome;
    if (!l) linhas.set(k, (l = { rotulo: a.porNome ? `${rotuloDoMes(r.mes)} · ${nome}` : rotuloDoMes(r.mes), mes: r.mes, nome, rows: [] }));
    l.rows.push(r);
  }
  const valores = (lista: readonly Contagem[]) => a.colunas.map((c) => lista.filter((r) => c.grupos === null || c.grupos.includes(r.grupo)).reduce((t, r) => t + r.n, 0));
  return {
    chave: a.chave,
    titulo: a.titulo,
    descricao: a.descricao,
    rotuloLinha: a.rotuloLinha,
    colunas: a.colunas.map(({ chave, rotulo, dica }) => ({ chave, rotulo, ...(dica ? { dica } : {}) })),
    linhas: [...linhas.entries()]
      .sort(([, x], [, y]) => x.mes.localeCompare(y.mes) || x.nome.localeCompare(y.nome, 'pt-BR'))
      .map(([chave, l]) => ({ chave, rotulo: l.rotulo, valores: valores(l.rows) })),
    total: valores(rows),
  };
}

// ─── Atendimentos ─────────────────────────────────────────────────────────────

const COLUNAS_ATENDIMENTOS: readonly (Coluna & { grupos: readonly string[] | null })[] = [
  { chave: 'REALIZADOS', rotulo: 'Realizados', grupos: ['REALIZADO_COM_AGENDA', 'REALIZADO_SEM_AGENDA'] },
  { chave: 'SEM_REGISTRO', rotulo: 'Encerrados sem registro', grupos: ['SEM_REGISTRO_COM_AGENDA', 'SEM_REGISTRO_SEM_AGENDA'] },
  { chave: 'EVASAO', rotulo: 'Evasão', grupos: ['EVASAO_COM_AGENDA', 'EVASAO_SEM_AGENDA'] },
  { chave: 'CANCELADOS', rotulo: 'Cancelados', dica: 'Também os de quem não compareceu: ficam fora das contagens de atendimento', grupos: ['CANCELADO'] },
  {
    chave: 'TOTAL',
    rotulo: 'Atendimentos',
    dica: 'Todos, sem os cancelados',
    grupos: ['REALIZADO_COM_AGENDA', 'REALIZADO_SEM_AGENDA', 'SEM_REGISTRO_COM_AGENDA', 'SEM_REGISTRO_SEM_AGENDA', 'EVASAO_COM_AGENDA', 'EVASAO_SEM_AGENDA', 'OUTRA_COM_AGENDA', 'OUTRA_SEM_AGENDA'],
  },
  { chave: 'EXECUTADOS', rotulo: 'Executados (AG07)', dica: 'Realizados ligados a um agendamento', grupos: ['REALIZADO_COM_AGENDA'] },
  { chave: 'SEM_AGENDA', rotulo: 'Sem Agenda (AG09)', dica: 'Sem agendamento, fora os cancelados', grupos: ['REALIZADO_SEM_AGENDA', 'SEM_REGISTRO_SEM_AGENDA', 'EVASAO_SEM_AGENDA', 'OUTRA_SEM_AGENDA'] },
];

/**
 * Os atendimentos desta importação no OmniSaúde por mês (do início) e por mês e profissional (o responsável), com os
 * realizados, os encerrados sem registro, as evasões e os cancelados; o "Executados" do AG07 (realizado ligado a
 * agendamento) e o "Sem Agenda" do AG09 (sem agendamento, fora o cancelado).
 */
export async function tabelasDosAtendimentos(db: Db, a: { importacao: string; sistema: string; fuso: string }): Promise<TabelaConferencia[]> {
  const rows = await db.$queryRaw<Contagem[]>`
    SELECT to_char((e.started_at AT TIME ZONE 'UTC') AT TIME ZONE ${a.fuso}, 'YYYY-MM') AS mes,
           e.responsible_id::text AS chave, COALESCE(u.social_name, u.name) AS nome,
           CASE WHEN e.status = 'CANCELADO' THEN 'CANCELADO'
                ELSE CASE WHEN e.status = 'ENCERRADO' AND e.realized_at IS NOT NULL THEN 'REALIZADO'
                          WHEN e.status = 'ENCERRADO' THEN 'SEM_REGISTRO'
                          WHEN e.status = 'EVADIU' THEN 'EVASAO'
                          ELSE 'OUTRA' END || CASE WHEN e.appointment_id IS NULL THEN '_SEM_AGENDA' ELSE '_COM_AGENDA' END
           END AS grupo,
           count(*)::int AS n
      FROM legacy_links l JOIN encounters e ON e.id = l.target_id LEFT JOIN users u ON u.id = e.responsible_id
     WHERE l.entity = 'ATENDIMENTOS' AND l.source = ${a.sistema} AND l.last_import_id = ${a.importacao}::uuid
     GROUP BY 1, 2, 3, 4`;
  const comum = { colunas: COLUNAS_ATENDIMENTOS, semNome: 'Sem profissional' };
  return [
    montar(rows, {
      ...comum,
      chave: 'ATENDIMENTOS_POR_MES',
      titulo: 'Atendimentos por mês',
      descricao: 'Os atendimentos desta importação no OmniSaúde, pela data do início. Compare com os totais do legado no mesmo período.',
      rotuloLinha: 'Mês',
      porNome: false,
    }),
    montar(rows, {
      ...comum,
      chave: 'ATENDIMENTOS_POR_PROFISSIONAL',
      titulo: 'Atendimentos por mês e profissional',
      descricao: 'Os mesmos atendimentos por mês e profissional (o responsável pelo atendimento). Compare com os totais do legado de cada profissional.',
      rotuloLinha: 'Mês e profissional',
      porNome: true,
    }),
  ];
}

// ─── Encaminhamentos ──────────────────────────────────────────────────────────

const COLUNAS_ENCAMINHAMENTOS: readonly (Coluna & { grupos: readonly string[] | null })[] = [
  { chave: 'PENDENTES', rotulo: 'Pendentes', dica: 'Guia emitida (externo) ou aguardando vaga (interno)', grupos: ['EMITIDO', 'AGUARDANDO_VAGA'] },
  { chave: 'AGENDADOS', rotulo: 'Agendados', grupos: ['AGENDADO'] },
  { chave: 'REALIZADOS', rotulo: 'Realizados', grupos: ['REALIZADO'] },
  { chave: 'CONTRARREFERENCIA', rotulo: 'Com contrarreferência', grupos: ['CONTRARREFERENCIA'] },
  { chave: 'CANCELADOS', rotulo: 'Cancelados', grupos: ['CANCELADO'] },
  { chave: 'TOTAL', rotulo: 'Encaminhamentos', dica: 'Todos, também os cancelados', grupos: null },
];

/** Os encaminhamentos desta importação no OmniSaúde por mês (da data do encaminhamento) e por mês e destino, por situação. */
export async function tabelasDosEncaminhamentos(db: Db, a: { importacao: string; sistema: string; fuso: string }): Promise<TabelaConferencia[]> {
  const rows = await db.$queryRaw<Contagem[]>`
    SELECT to_char((r.created_at AT TIME ZONE 'UTC') AT TIME ZONE ${a.fuso}, 'YYYY-MM') AS mes,
           r.destination_id::text AS chave, max(r.destination_name) AS nome, r.status AS grupo, count(*)::int AS n
      FROM legacy_links l JOIN referrals r ON r.id = l.target_id
     WHERE l.entity = 'ENCAMINHAMENTOS' AND l.source = ${a.sistema} AND l.last_import_id = ${a.importacao}::uuid
     GROUP BY 1, 2, 4`;
  const comum = { colunas: COLUNAS_ENCAMINHAMENTOS, semNome: 'Sem destino' };
  return [
    montar(rows, {
      ...comum,
      chave: 'ENCAMINHAMENTOS_POR_MES',
      titulo: 'Encaminhamentos por mês',
      descricao: 'Os encaminhamentos desta importação no OmniSaúde, pela data do encaminhamento, por situação. Compare com os totais do legado no mesmo período.',
      rotuloLinha: 'Mês',
      porNome: false,
    }),
    montar(rows, {
      ...comum,
      chave: 'ENCAMINHAMENTOS_POR_DESTINO',
      titulo: 'Encaminhamentos por mês e destino',
      descricao: 'Os mesmos encaminhamentos por mês e destino (a especialidade ou o serviço). Compare com os totais do legado de cada destino.',
      rotuloLinha: 'Mês e destino',
      porNome: true,
    }),
  ];
}
