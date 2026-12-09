import { DIMENSOES_CONFERENCIA, FAIXAS_ETARIAS, NAO_INFORMADO, SEM_DATA_VALIDA, type ConferenciaMigracao, type DimensaoConferencia, type LinhaConferencia, type QuebraConferencia } from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import { ENTIDADE_PESSOAS, seguirUnificacoes } from './pessoas-banco';
import { categoriasDaPessoa, categoriasDe, type Categoria, type Pessoa } from './pessoas';
import type { NaoAceitos } from './processamento';

/**
 * Conferência de totais origem × destino de uma importação aplicada (pessoas). A origem são as linhas do arquivo; o
 * destino, as pessoas do OmniSaúde ligadas a elas pelos vínculos desta importação, contadas uma vez cada e sem os
 * cadastros unificados (o vínculo segue a unificação até o cadastro que ficou). A diferença de cada categoria é
 * explicada pelos recusados e duplicados (guardados lote a lote na aplicação), pelos unificados depois (duas linhas no
 * mesmo cadastro) e pelas pessoas que estão em outra categoria no OmniSaúde (dado diferente do arquivo, num cadastro
 * que já existia ou mudado depois); o que sobra é a diferença sem explicação, que tem de ser zero.
 */

type Db = TenantPrisma.TransactionClient;

/** Vínculos lidos por página. */
const PAGINA = 2000;
/** Categorias por quebra (município e bairro): o resto vai somado numa linha. */
const MAX_CATEGORIAS = 300;

interface Soma {
  rotulo: string;
  aceitos: number;
  recusados: number;
  duplicados: number;
  unificados: number;
  semDestino: number;
  saida: number;
  entrada: number;
  destino: number;
}

const zerada = (rotulo: string): Soma => ({ rotulo, aceitos: 0, recusados: 0, duplicados: 0, unificados: 0, semDestino: 0, saida: 0, entrada: 0, destino: 0 });

const ORDEM_FIXA: Partial<Record<DimensaoConferencia, string[]>> = {
  SEXO: ['F', 'M', 'IGNORADO'],
  FAIXA_ETARIA: [...FAIXAS_ETARIAS.map((f) => f.chave), SEM_DATA_VALIDA],
  CPF: ['COM', 'SEM', 'INVALIDO'],
  CNS: ['COM', 'SEM', 'INVALIDO'],
};

export async function calcularConferencia(
  db: Db,
  args: { importacao: string; sistema: string; referencia: string; naoAceitos: NaoAceitos; linhas: number; recusados: number; duplicados: number },
): Promise<ConferenciaMigracao> {
  const dims = Object.keys(DIMENSOES_CONFERENCIA) as DimensaoConferencia[];
  const somas = new Map<DimensaoConferencia, Map<string, Soma>>(dims.map((d) => [d, new Map()]));
  const soma = (dim: DimensaoConferencia, c: Categoria) => {
    const m = somas.get(dim)!;
    let s = m.get(c.chave);
    if (!s) m.set(c.chave, (s = zerada(c.rotulo)));
    return s;
  };
  for (const dim of dims)
    for (const [chave, v] of Object.entries(args.naoAceitos[dim] ?? {})) {
      const s = soma(dim, { chave, rotulo: v.rotulo });
      s.recusados += v.recusados;
      s.duplicados += v.duplicados;
    }

  let aceitos = 0;
  let unificados = 0;
  let semDestino = 0;
  const finais = new Set<string>();
  let depois: string | undefined;
  for (;;) {
    const pagina = await db.legacyLink.findMany({
      where: { entity: ENTIDADE_PESSOAS, source: args.sistema, lastImportId: args.importacao, origin: { not: 'DUPLICADO' }, ...(depois ? { id: { gt: depois } } : {}) },
      orderBy: { id: 'asc' },
      take: PAGINA,
      select: { id: true, targetId: true, data: true },
    });
    if (!pagina.length) break;
    depois = pagina[pagina.length - 1]!.id;
    const destinos = await seguirUnificacoes(
      db,
      pagina.map((l) => l.targetId),
    );
    for (const l of pagina) {
      aceitos++;
      const origem = categoriasDaPessoa(l.data as Pessoa, args.referencia);
      const pac = destinos.get(l.targetId);
      if (!pac) {
        semDestino++;
        for (const dim of dims) {
          const s = soma(dim, origem[dim]);
          s.aceitos++;
          s.semDestino++;
        }
        continue;
      }
      const repetido = finais.has(pac.id);
      if (repetido) unificados++;
      finais.add(pac.id);
      const destino = categoriasDe({ sexo: pac.sex, nascimento: pac.birthDate.toISOString().slice(0, 10), municipio: pac.city, ibge: pac.ibgeCode, bairro: pac.district, cpf: pac.cpf, cns: pac.cns }, args.referencia);
      for (const dim of dims) {
        const s = soma(dim, origem[dim]);
        s.aceitos++;
        if (repetido) {
          s.unificados++;
          continue;
        }
        const d = soma(dim, destino[dim]);
        d.destino++;
        if (destino[dim].chave !== origem[dim].chave) {
          s.saida++;
          d.entrada++;
        }
      }
    }
  }

  const quebras: QuebraConferencia[] = dims.map((dim) => {
    const linhas: LinhaConferencia[] = [...somas.get(dim)!.entries()].map(([categoria, s]) => {
      const origem = s.aceitos + s.recusados + s.duplicados;
      const saldoOutraCategoria = s.saida - s.entrada;
      const diferenca = origem - s.destino;
      return {
        categoria,
        rotulo: s.rotulo,
        origem,
        recusados: s.recusados,
        duplicados: s.duplicados,
        unificados: s.unificados,
        saldoOutraCategoria,
        destino: s.destino,
        diferenca,
        naoExplicada: diferenca - s.recusados - s.duplicados - s.unificados - saldoOutraCategoria,
      };
    });
    return { dimensao: dim, rotulo: DIMENSOES_CONFERENCIA[dim], linhas: ordenar(dim, linhas) };
  });

  const [{ n: pessoasNaBase }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM patients WHERE merged_into_id IS NULL`;
  const destino = finais.size;
  const diferenca = args.linhas - destino;
  const naoExplicada = diferenca - args.recusados - args.duplicados - unificados;
  return {
    geradaEm: new Date().toISOString(),
    referencia: args.referencia,
    totais: {
      origem: args.linhas,
      recusados: args.recusados,
      duplicados: args.duplicados,
      aceitos,
      unificados,
      semDestino,
      destino,
      diferenca,
      naoExplicada,
      confere: naoExplicada === 0 && semDestino === 0 && quebras.every((q) => q.linhas.every((l) => l.naoExplicada === 0)),
      pessoasNaBase: pessoasNaBase ?? 0,
    },
    quebras,
  };
}

function ordenar(dim: DimensaoConferencia, linhas: LinhaConferencia[]): LinhaConferencia[] {
  const fixa = ORDEM_FIXA[dim];
  if (fixa) return [...linhas].sort((a, b) => (fixa.indexOf(a.categoria) + 1 || 99) - (fixa.indexOf(b.categoria) + 1 || 99));
  const ordenadas = [...linhas].sort((a, b) => (a.categoria === NAO_INFORMADO ? 1 : 0) - (b.categoria === NAO_INFORMADO ? 1 : 0) || b.origem - a.origem || a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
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

// ─── CSV ──────────────────────────────────────────────────────────────────────

/** Célula do CSV com ponto e vírgula; o texto que a planilha leria como fórmula vai com apóstrofo na frente. */
export function celula(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s0 = String(v);
  const s = /^[=+\-@\t\r]/.test(s0) && typeof v !== 'number' ? `'${s0}` : s0;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const linhaCsv = (valores: (string | number | null | undefined)[]) => valores.map(celula).join(';');

export function conferenciaCsv(c: ConferenciaMigracao, cabecalho: { arquivo: string; sha256: string; aplicadaEm: string | null }): string {
  const t = c.totais;
  // As entidades da agenda dizem o que a origem e o destino contam (os agendamentos do arquivo, os do OmniSaúde); sem
  // os rótulos, são as pessoas.
  const pessoas = !c.rotulos;
  const linhas = [
    linhaCsv(['Conferência de totais: origem (arquivo do legado) × destino (OmniSaúde)']),
    linhaCsv(['Arquivo', cabecalho.arquivo]),
    linhaCsv(['SHA-256', cabecalho.sha256]),
    linhaCsv(['Aplicada em', cabecalho.aplicadaEm ?? '']),
    linhaCsv(['Gerada em', c.geradaEm]),
    ...(pessoas ? [linhaCsv(['Idade calculada em', c.referencia.split('-').reverse().join('/')])] : []),
    '',
    linhaCsv(['Total', 'Quantidade']),
    linhaCsv([pessoas ? 'Linhas no arquivo (origem)' : `${c.rotulos!.origem} (origem)`, t.origem]),
    linhaCsv(['Recusadas', t.recusados]),
    linhaCsv(['Duplicadas', t.duplicados]),
    linhaCsv(['Aceitas', t.aceitos]),
    linhaCsv([pessoas ? 'Unificadas depois (o mesmo cadastro para duas linhas)' : 'Repetidas (o mesmo registro para duas linhas)', t.unificados]),
    linhaCsv([pessoas ? 'Aceitas sem cadastro no OmniSaúde' : 'Aceitas sem registro no OmniSaúde', t.semDestino]),
    linhaCsv([pessoas ? 'Pessoas no OmniSaúde ligadas ao arquivo (destino, sem unificados)' : `${c.rotulos!.destino} (destino)`, t.destino]),
    linhaCsv(['Diferença (origem − destino)', t.diferenca]),
    linhaCsv(['Diferença sem explicação', t.naoExplicada]),
    linhaCsv(['Confere', t.confere ? 'Sim' : 'Não']),
    ...(t.pessoasNaBase !== undefined ? [linhaCsv(['Todas as pessoas no OmniSaúde (sem unificados)', t.pessoasNaBase])] : []),
    '',
    linhaCsv(['Quebra', 'Categoria', 'Origem', 'Recusadas', 'Duplicadas', pessoas ? 'Unificadas' : 'Repetidas', 'Em outra categoria no OmniSaúde (saldo)', 'Destino', 'Diferença', 'Sem explicação']),
    ...c.quebras.flatMap((q) => q.linhas.map((l) => linhaCsv([q.rotulo, l.rotulo, l.origem, l.recusados, l.duplicados, l.unificados, l.saldoOutraCategoria, l.destino, l.diferenca, l.naoExplicada]))),
    // As tabelas para comparar com os relatórios do legado (os agendamentos por mês e situação, as cotas do AG04).
    ...(c.tabelas ?? []).flatMap((tab) => [
      '',
      linhaCsv([tab.titulo]),
      linhaCsv([tab.descricao]),
      linhaCsv([tab.rotuloLinha, ...tab.colunas.map((col) => col.rotulo)]),
      ...tab.linhas.map((l) => linhaCsv([l.rotulo, ...l.valores.map((v) => v ?? '')])),
      linhaCsv(['Total', ...tab.total.map((v) => v ?? '')]),
    ]),
  ];
  return `\ufeff${linhas.join('\r\n')}\r\n`;
}
