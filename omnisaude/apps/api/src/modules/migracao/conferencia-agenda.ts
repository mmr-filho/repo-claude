import { NAO_INFORMADO, SITUACOES_AGENDAMENTO, SITUACOES_QUE_OCUPAM, type ConferenciaMigracao, type ContagensMigracao, type LinhaConferencia, type QuebraConferencia, type TabelaConferencia } from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import { rotuloDoMes } from './agenda-legado';
import type { Categoria } from './pessoas';
import type { CategoriasDaLinha, NaoAceitos } from './processamento';

/**
 * Conferência de totais origem × destino das agendas, das cotas do dia e dos agendamentos importados (docs/AGENDA.md,
 * seção 12). A origem são os itens do arquivo (a agenda, o dia, o agendamento); o destino, os registros do OmniSaúde
 * ligados a eles pelos vínculos desta importação. Cada vínculo guarda as categorias da linha (`data.cat`, as mesmas da
 * passada), e o registro dá as de agora: a diferença de cada categoria é explicada pelos recusados e duplicados e pelos
 * registros que estão em outra categoria no OmniSaúde (a situação mudada depois, pela recepção); o que sobra tem de ser
 * zero. As tabelas são os totais do OmniSaúde para comparar com os relatórios do legado (os agendamentos por mês e
 * situação; as cotas e as utilizadas do AG04): a tela tem, ao lado de cada número, o campo para o número do legado.
 */

type Db = TenantPrisma.TransactionClient;

/** Vínculos lidos por página. */
const PAGINA = 2000;
/** Categorias por quebra (unidade): o resto vai somado numa linha. */
const MAX_CATEGORIAS = 300;

export interface DimensaoDaEntidade {
  chave: string;
  rotulo: string;
  /** A ordem das categorias: a lista fixa das chaves, pela chave (os meses) ou, sem ela, da maior origem para a menor. */
  ordem?: readonly string[] | 'CHAVE';
}

interface Soma {
  rotulo: string;
  aceitos: number;
  recusados: number;
  duplicados: number;
  repetidos: number;
  semDestino: number;
  saida: number;
  entrada: number;
  destino: number;
}

const zerada = (rotulo: string): Soma => ({ rotulo, aceitos: 0, recusados: 0, duplicados: 0, repetidos: 0, semDestino: 0, saida: 0, entrada: 0, destino: 0 });
const SEM_CATEGORIA: Categoria = { chave: NAO_INFORMADO, rotulo: 'Não informado' };

export async function conferenciaDosVinculos(
  db: Db,
  a: {
    entidade: string;
    importacao: string;
    sistema: string;
    referencia: string;
    naoAceitos: NaoAceitos;
    recusados: number;
    duplicados: number;
    resultado: ContagensMigracao;
    dimensoes: readonly DimensaoDaEntidade[];
    /** As categorias de agora de cada registro do OmniSaúde (pelo id); o ausente fica sem destino. */
    destino(db: Db, ids: string[]): Promise<Map<string, CategoriasDaLinha>>;
    rotulos: { origem: string; destino: string };
    tabelas?: TabelaConferencia[];
  },
): Promise<ConferenciaMigracao> {
  const somas = new Map<string, Map<string, Soma>>(a.dimensoes.map((d) => [d.chave, new Map()]));
  const soma = (dim: string, c: Categoria) => {
    const m = somas.get(dim)!;
    let s = m.get(c.chave);
    if (!s) m.set(c.chave, (s = zerada(c.rotulo)));
    return s;
  };
  for (const d of a.dimensoes)
    for (const [chave, v] of Object.entries(a.naoAceitos[d.chave] ?? {})) {
      const s = soma(d.chave, { chave, rotulo: v.rotulo });
      s.recusados += v.recusados;
      s.duplicados += v.duplicados;
    }

  let aceitos = 0;
  let repetidos = 0;
  let semDestino = 0;
  const finais = new Set<string>();
  let depois: string | undefined;
  for (;;) {
    const pagina = await db.legacyLink.findMany({
      where: { entity: a.entidade, source: a.sistema, lastImportId: a.importacao, ...(depois ? { id: { gt: depois } } : {}) },
      orderBy: { id: 'asc' },
      take: PAGINA,
      select: { id: true, targetId: true, data: true },
    });
    if (!pagina.length) break;
    depois = pagina[pagina.length - 1]!.id;
    const destinos = await a.destino(
      db,
      pagina.map((l) => l.targetId),
    );
    for (const l of pagina) {
      aceitos++;
      const origem = ((l.data as { cat?: CategoriasDaLinha } | null)?.cat ?? {}) as CategoriasDaLinha;
      const dest = destinos.get(l.targetId);
      if (!dest) {
        semDestino++;
        for (const d of a.dimensoes) {
          const s = soma(d.chave, origem[d.chave] ?? SEM_CATEGORIA);
          s.aceitos++;
          s.semDestino++;
        }
        continue;
      }
      const repetido = finais.has(l.targetId);
      if (repetido) repetidos++;
      finais.add(l.targetId);
      for (const d of a.dimensoes) {
        const o = origem[d.chave] ?? SEM_CATEGORIA;
        const s = soma(d.chave, o);
        s.aceitos++;
        if (repetido) {
          s.repetidos++;
          continue;
        }
        const x = dest[d.chave] ?? SEM_CATEGORIA;
        const t = soma(d.chave, x);
        t.destino++;
        if (x.chave !== o.chave) {
          s.saida++;
          t.entrada++;
        }
      }
    }
  }

  const quebras: QuebraConferencia[] = a.dimensoes.map((d) => {
    const linhas: LinhaConferencia[] = [...somas.get(d.chave)!.entries()].map(([categoria, s]) => {
      const origem = s.aceitos + s.recusados + s.duplicados;
      const saldoOutraCategoria = s.saida - s.entrada;
      const diferenca = origem - s.destino;
      return {
        categoria,
        rotulo: s.rotulo,
        origem,
        recusados: s.recusados,
        duplicados: s.duplicados,
        unificados: s.repetidos,
        saldoOutraCategoria,
        destino: s.destino,
        diferenca,
        naoExplicada: diferenca - s.recusados - s.duplicados - s.repetidos - saldoOutraCategoria,
      };
    });
    return { dimensao: d.chave, rotulo: d.rotulo, linhas: ordenar(d, linhas) };
  });

  // A origem são os itens do arquivo (a agenda reúne as linhas dos turnos dela): os aceitos do resultado, os recusados
  // e os duplicados. Os vínculos desta importação têm de ser os aceitos.
  const r = a.resultado;
  const origem = r.novos + r.alterados + r.iguais + r.vinculados + a.recusados + a.duplicados;
  const destino = finais.size;
  const diferenca = origem - destino;
  const naoExplicada = diferenca - a.recusados - a.duplicados - repetidos;
  return {
    geradaEm: new Date().toISOString(),
    referencia: a.referencia,
    totais: {
      origem,
      recusados: a.recusados,
      duplicados: a.duplicados,
      aceitos,
      unificados: repetidos,
      semDestino,
      destino,
      diferenca,
      naoExplicada,
      confere: naoExplicada === 0 && semDestino === 0 && quebras.every((q) => q.linhas.every((l) => l.naoExplicada === 0)),
    },
    quebras,
    rotulos: a.rotulos,
    ...(a.tabelas?.length ? { tabelas: a.tabelas } : {}),
  };
}

function ordenar(d: DimensaoDaEntidade, linhas: LinhaConferencia[]): LinhaConferencia[] {
  if (d.ordem === 'CHAVE') return [...linhas].sort((x, y) => x.categoria.localeCompare(y.categoria));
  if (d.ordem) {
    const fixa = d.ordem;
    return [...linhas].sort((x, y) => (fixa.indexOf(x.categoria) + 1 || 99) - (fixa.indexOf(y.categoria) + 1 || 99) || x.rotulo.localeCompare(y.rotulo, 'pt-BR'));
  }
  const ordenadas = [...linhas].sort((x, y) => y.origem - x.origem || x.rotulo.localeCompare(y.rotulo, 'pt-BR'));
  if (ordenadas.length <= MAX_CATEGORIAS) return ordenadas;
  const resto = ordenadas.slice(MAX_CATEGORIAS - 1);
  const somar = (k: keyof LinhaConferencia) => resto.reduce((t, l) => t + (l[k] as number), 0);
  return [
    ...ordenadas.slice(0, MAX_CATEGORIAS - 1),
    {
      categoria: 'OUTRAS',
      rotulo: `Outras ${resto.length} categorias`,
      origem: somar('origem'),
      recusados: somar('recusados'),
      duplicados: somar('duplicados'),
      unificados: somar('unificados'),
      saldoOutraCategoria: somar('saldoOutraCategoria'),
      destino: somar('destino'),
      diferenca: somar('diferenca'),
      naoExplicada: somar('naoExplicada'),
    },
  ];
}

// ─── Tabelas para comparar com os relatórios do legado ────────────────────────

const ORDEM_SITUACOES = Object.keys(SITUACOES_AGENDAMENTO) as (keyof typeof SITUACOES_AGENDAMENTO)[];
/** O que cada situação é nos relatórios do legado (o AG07 conta o atendimento realizado como "Executados"). */
const DICA_DA_SITUACAO: Partial<Record<keyof typeof SITUACOES_AGENDAMENTO, string>> = {
  ATENDIDO: 'Os "Executados" do AG07 (a pessoa chegou e foi atendida)',
  FALTOU: 'O legado não lança a falta: o AG07 mostra 0 em "Não executados"',
};

/**
 * Os agendamentos desta importação no OmniSaúde por mês (da data agendada) e situação, com o total e o "Qtde
 * Agendamentos" do AG07: com os cancelados, como o legado (resposta do usuário na entrega 4), e sem os remarcados, que
 * contam só na data nova (a definição do AG07 tira a situação Remarcado).
 */
export async function tabelaAgendamentosPorMes(db: Db, a: { importacao: string; sistema: string }): Promise<TabelaConferencia> {
  const rows = await db.$queryRaw<{ mes: string; situacao: string; n: number }[]>`
    SELECT to_char(ap.date, 'YYYY-MM') AS mes, ap.status::text AS situacao, count(*)::int AS n
      FROM legacy_links l JOIN appointments ap ON ap.id = l.target_id
     WHERE l.entity = 'AGENDAMENTOS' AND l.source = ${a.sistema} AND l.last_import_id = ${a.importacao}::uuid
     GROUP BY 1, 2`;
  const meses = [...new Set(rows.map((r) => r.mes))].sort();
  const valor = (mes: string | null, situacao: string | null) => rows.filter((r) => (mes === null || r.mes === mes) && (situacao === null || r.situacao === situacao)).reduce((t, r) => t + r.n, 0);
  const ag07 = (mes: string | null) => valor(mes, null) - valor(mes, 'REMARCADO');
  const linha = (mes: string | null) => [...ORDEM_SITUACOES.map((s) => valor(mes, s)), valor(mes, null), ag07(mes)];
  return {
    chave: 'AGENDAMENTOS_POR_MES',
    titulo: 'Agendamentos por mês e situação',
    descricao: 'Os agendamentos desta importação no OmniSaúde, pela data agendada. Compare com os totais do legado no mesmo período.',
    rotuloLinha: 'Mês',
    colunas: [
      ...ORDEM_SITUACOES.map((s) => ({ chave: s, rotulo: SITUACOES_AGENDAMENTO[s], ...(DICA_DA_SITUACAO[s] ? { dica: DICA_DA_SITUACAO[s] } : {}) })),
      { chave: 'TOTAL', rotulo: 'Total' },
      { chave: 'AG07', rotulo: 'Agendamentos (AG07)', dica: 'Com os cancelados, sem os remarcados (como o AG07)' },
    ],
    linhas: meses.map((m) => ({ chave: m, rotulo: rotuloDoMes(m), valores: linha(m) })),
    total: linha(null),
  };
}

/**
 * As cotas e as utilizadas do AG04 por mês, das agendas e do período (a primeira e a última data) desta importação:
 * Cotas é a soma das vagas oferecidas das linhas do dia; Utilizadas, os agendamentos que ocupam vaga, sem os encaixes
 * (contados à parte); Restante, a diferença (fica negativo quando sobra agendado acima das cotas).
 */
export async function tabelaCotasPorMes(db: Db, a: { entidade: 'AGENDAMENTOS' | 'COTAS_DIA'; importacao: string; sistema: string }): Promise<TabelaConferencia | null> {
  const alvo =
    a.entidade === 'AGENDAMENTOS'
      ? await db.$queryRaw<{ agendas: string[] | null; de: string | null; ate: string | null }[]>`
          SELECT array_agg(DISTINCT ap.schedule_id::text) AS agendas, min(ap.date)::text AS de, max(ap.date)::text AS ate
            FROM legacy_links l JOIN appointments ap ON ap.id = l.target_id
           WHERE l.entity = 'AGENDAMENTOS' AND l.source = ${a.sistema} AND l.last_import_id = ${a.importacao}::uuid`
      : await db.$queryRaw<{ agendas: string[] | null; de: string | null; ate: string | null }[]>`
          SELECT array_agg(DISTINCT d.schedule_id::text) AS agendas, min(d.date)::text AS de, max(d.date)::text AS ate
            FROM legacy_links l JOIN schedule_days d ON d.id = l.target_id
           WHERE l.entity = 'COTAS_DIA' AND l.source = ${a.sistema} AND l.last_import_id = ${a.importacao}::uuid`;
  const x = alvo[0];
  if (!x?.agendas?.length || !x.de || !x.ate) return null;
  const [cotas, usos] = await Promise.all([
    db.$queryRaw<{ mes: string; cotas: number; dias: number }[]>`
      SELECT to_char(date, 'YYYY-MM') AS mes, sum(offered)::int AS cotas, count(*)::int AS dias
        FROM schedule_days WHERE schedule_id = ANY(${x.agendas}::uuid[]) AND date BETWEEN ${x.de}::date AND ${x.ate}::date
       GROUP BY 1`,
    db.$queryRaw<{ mes: string; utilizadas: number; encaixes: number }[]>`
      SELECT to_char(date, 'YYYY-MM') AS mes, count(*) FILTER (WHERE NOT extra)::int AS utilizadas, count(*) FILTER (WHERE extra)::int AS encaixes
        FROM appointments
       WHERE schedule_id = ANY(${x.agendas}::uuid[]) AND date BETWEEN ${x.de}::date AND ${x.ate}::date AND status::text = ANY(${[...SITUACOES_QUE_OCUPAM]}::text[])
       GROUP BY 1`,
  ]);
  const meses = [...new Set([...cotas.map((c) => c.mes), ...usos.map((u) => u.mes)])].sort();
  const linha = (mes: string | null) => {
    const c = cotas.filter((r) => mes === null || r.mes === mes);
    const u = usos.filter((r) => mes === null || r.mes === mes);
    const nCotas = c.reduce((t, r) => t + r.cotas, 0);
    const utilizadas = u.reduce((t, r) => t + r.utilizadas, 0);
    return [c.reduce((t, r) => t + r.dias, 0), nCotas, utilizadas, nCotas - utilizadas, u.reduce((t, r) => t + r.encaixes, 0)];
  };
  return {
    chave: 'COTAS_POR_MES',
    titulo: 'Cotas e utilizadas por mês (AG04)',
    descricao: `As agendas desta importação de ${x.de.split('-').reverse().join('/')} a ${x.ate.split('-').reverse().join('/')}, todos os agendamentos delas (não só os importados). Compare com o AG04 do legado no mesmo período.`,
    rotuloLinha: 'Mês',
    colunas: [
      { chave: 'DIAS', rotulo: 'Dias com linha', dica: 'Dias da agenda com vagas da grade ou do legado' },
      { chave: 'COTAS', rotulo: 'Cotas', dica: 'Vagas oferecidas' },
      { chave: 'UTILIZADAS', rotulo: 'Utilizadas', dica: 'Agendados, confirmados, chegadas e faltas, sem encaixes' },
      { chave: 'RESTANTE', rotulo: 'Restante', dica: 'Cotas menos utilizadas' },
      { chave: 'ENCAIXES', rotulo: 'Encaixes' },
    ],
    linhas: meses.map((m) => ({ chave: m, rotulo: rotuloDoMes(m), valores: linha(m) })),
    total: linha(null),
  };
}
