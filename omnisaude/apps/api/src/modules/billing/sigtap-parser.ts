import type { TenantClient } from '@omnisaude/database';
import { readZip, type ZipEntry } from './zip';

/**
 * Leitura da Tabela Unificada (SIGTAP) no formato publicado pelo DATASUS: cada tabela tb_x.txt
 * (largura fixa, latin1) vem acompanhada de tb_x_layout.txt com as colunas e posições.
 * As posições nunca são fixadas no código: a leitura segue o layout que veio no pacote.
 *
 * Tetos da carga (entrega 7: um zip honesto de 64 KB com 64 MiB de quebras de linha derrubava o processo de todas as
 * instituições em 4 s, no `split` do texto inteiro). Do zip, só as partes que a leitura usa (as quatro tabelas e os
 * layouts, a primeira de cada nome), com o teto do tamanho declarado de cada uma e da soma conferidos antes de
 * descompactar; as outras nem são abertas. Depois, `openSigtapZip` confere as quatro tabelas antes de qualquer
 * registro:
 * - as linhas, contadas nos bytes antes de virar texto, até o teto de cada tabela; cada linha com até
 *   SIGTAP_MAX_LINE_CHARS caracteres e sem bytes nulos;
 * - o layout, com as colunas dentro da linha e a soma das larguras até SIGTAP_MAX_LINE_CHARS;
 * - as linhas × colunas do layout, até SIGTAP_MAX_CELLS.
 * Fora dos tetos, a carga recusa o pacote como inválido (422 SIGTAP_INVALIDA), antes do banco.
 *
 * Memória da carga: os procedimentos e os instrumentos de registro viram listas (até 50 mil procedimentos). Os pares
 * com ocupação e com CID (até 2,3 milhões) não viram: `writeSigtap` lê cada tabela de pares em lotes, dentro da
 * transação, e grava cada lote num INSERT com um vetor por coluna, como a carga da CID-10. Os pares repetidos ficam
 * para o banco descartar (ON CONFLICT DO NOTHING). Com createMany em lotes de 5.000, o histórico das 100 últimas
 * chamadas que o Prisma guarda, mesmo sem DEBUG, segurava centenas de MB: o pacote do tamanho do real levava o processo
 * a 413 MB dos 512. A carga inteira no pior caso aceito é medida com o heap da produção em
 * billing-sigtap-memoria.test.ts.
 */

const KB = 1024;
const MB = 1024 * KB;

/**
 * As tabelas que a carga lê e o teto de linhas de cada uma, com folga grande sobre o pacote real (estimado, a conferir
 * com o primeiro pacote carregado): uns 5 mil procedimentos (o teto é 10 vezes isso), de 100 a 200 mil pares
 * procedimento × ocupação (de 4 a 8 vezes), de 150 a 300 mil pares procedimento × CID (de 5 a 10 vezes) e uns 10 mil
 * instrumentos de registro (20 vezes).
 */
export const SIGTAP_MAX_LINES = {
  tb_procedimento: 50_000,
  rl_procedimento_ocupacao: 800_000,
  rl_procedimento_cid: 1_500_000,
  rl_procedimento_registro: 200_000,
} as const;
type SigtapTable = keyof typeof SIGTAP_MAX_LINES;
/** As tabelas de pares (procedimento, valor), lidas e gravadas em lotes. */
export type SigtapPairTable = 'rl_procedimento_ocupacao' | 'rl_procedimento_cid';

/** Teto do zip da SIGTAP, o enviado e o baixado pela sincronização. */
export const SIGTAP_ZIP_MAX_BYTES = 60 * MB;
/**
 * Teto do tamanho declarado de cada tabela no zip. A maior, a de CIDs, tem de 15 a 23 bytes por linha (até 34,5 MB no
 * teto de linhas); no pacote real, as quatro somam de 13 a 33 MB. A de procedimentos tem um teto menor, de 24 MiB (as
 * linhas reais têm 338 bytes: 1,7 MB no pacote real, 16,9 MB no teto de linhas): é a única que vira lista na memória, e
 * os textos dela passam pelo Prisma na gravação (medido em lotes de 5.000: com 56,7 MiB de nomes largos, 229 MB de pico
 * acima da base; com 24 MiB, 168 MB).
 */
export const SIGTAP_MAX_TABLE_BYTES: Record<SigtapTable, number> = {
  tb_procedimento: 24 * MB,
  rl_procedimento_ocupacao: 64 * MB,
  rl_procedimento_cid: 64 * MB,
  rl_procedimento_registro: 64 * MB,
};
/** Teto do tamanho declarado de cada layout (os do DATASUS têm menos de 1 KB e 17 linhas) e das linhas dele. */
export const SIGTAP_MAX_LAYOUT_BYTES = 64 * KB;
const MAX_LAYOUT_LINES = 1_000;
/**
 * Teto da soma dos tamanhos declarados das partes lidas (as quatro tabelas no teto de linhas e nas larguras reais
 * somam 75 MB).
 */
export const SIGTAP_MAX_TOTAL_BYTES = 96 * MB;
/**
 * Teto das linhas × colunas do layout de cada tabela: cada linha vira um registro com todas as colunas (no pacote
 * real, de 3 a 16 colunas; no teto de linhas, com essas colunas, de 0,6 a 6 milhões de células por tabela).
 */
export const SIGTAP_MAX_CELLS = 8_000_000;
/**
 * Teto dos caracteres de cada linha das tabelas e da soma das larguras das colunas do layout (a linha mais larga do
 * pacote real, a de procedimentos, tem 336): o trabalho de cortar as colunas de uma linha e o maior valor que sai dela
 * ficam limitados a isso, por mais colunas que o layout tenha, sobrepostas ou não.
 */
export const SIGTAP_MAX_LINE_CHARS = 4_096;
/**
 * Linhas por INSERT da carga (um vetor por coluna, como a carga da CID-10). O Prisma guarda os argumentos das 100
 * últimas chamadas, mesmo sem DEBUG: o lote menor segura menos. Medido com 512 MB de heap e o lastro da API, em dois
 * pacotes perto do pior caso aceito: com 2.500, de 124 a 131 MB de pico acima da base; com 5.000, de 130 a 168 MB; com
 * 1.000, de 97 a 126 MB e de 10% a 30% mais lento. No pior caso de billing-sigtap-memoria.test.ts, com 2.500, de 142 a
 * 146 MB.
 */
export const SIGTAP_BATCH = 2_500;

const fmt = (n: number) => n.toLocaleString('pt-BR');
const baseName = (name: string) => name.split('/').pop()?.toLowerCase();

/** As partes do zip que a leitura usa, pelo nome (em qualquer pasta), com o teto do tamanho declarado de cada uma. */
const PARTS = new Map<string, number>(
  (Object.keys(SIGTAP_MAX_LINES) as SigtapTable[]).flatMap((t) => [
    [`${t}.txt`, SIGTAP_MAX_TABLE_BYTES[t]],
    [`${t}_layout.txt`, SIGTAP_MAX_LAYOUT_BYTES],
  ]),
);

export interface LayoutColumn {
  name: string;
  size: number;
  start: number; // 1-based
  end: number;
  type: string;
}

export function parseLayout(text: string): LayoutColumn[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const header = lines.shift()?.toLowerCase() ?? '';
  if (!header.includes('coluna')) throw new Error('Layout SIGTAP sem cabeçalho "Coluna,Tamanho,Inicio,Fim,Tipo"');
  return lines.map((line) => {
    const [name, size, start, end, type] = line.split(',').map((c) => c.trim());
    if (!name || !start || !end) throw new Error(`Linha de layout inválida: ${line}`);
    return { name: name.toUpperCase(), size: Number(size), start: Number(start), end: Number(end), type: type ?? '' };
  });
}

/**
 * Confere o layout: cada coluna dentro da linha (início e fim inteiros, de 1 a SIGTAP_MAX_LINE_CHARS) e a soma das
 * larguras.
 */
function checkColumns(columns: LayoutColumn[], file: string): void {
  let width = 0;
  for (const c of columns) {
    if (!Number.isInteger(c.start) || !Number.isInteger(c.end) || c.start < 1 || c.end < c.start || c.end > SIGTAP_MAX_LINE_CHARS) {
      throw new Error(`${file} tem a coluna ${c.name.replace(/\W/g, '?').slice(0, 40)} fora da linha (início e fim de 1 a ${fmt(SIGTAP_MAX_LINE_CHARS)})`);
    }
    width += c.end - c.start + 1;
  }
  if (width > SIGTAP_MAX_LINE_CHARS) throw new Error(`${file} tem colunas largas demais: a soma das larguras passa de ${fmt(SIGTAP_MAX_LINE_CHARS)} caracteres`);
}

/** As linhas não vazias do texto, as mesmas de `text.split(/\r?\n/)` sem as em branco, sem montar a lista. */
function* linesOf(text: string): Generator<string> {
  for (let start = 0; start <= text.length; ) {
    const nl = text.indexOf('\n', start);
    const stop = nl < 0 ? text.length : nl;
    // O "\r" logo antes do "\n" é parte da quebra; o do fim do texto, sem "\n" depois, fica na linha (como no split).
    const end = nl >= 0 && stop > start && text.charCodeAt(stop - 1) === 13 ? stop - 1 : stop;
    const line = text.slice(start, end);
    if (line.trim().length > 0) yield line;
    start = stop + 1;
  }
}

/**
 * O registro da linha: cada coluna do layout cortada e sem os brancos das pontas (de um nome repetido, vale a última).
 * O nome vem em maiúsculas do layout: nunca é o `__proto__`, e a atribuição dá o mesmo registro do Object.fromEntries.
 */
function rowOf(line: string, layout: LayoutColumn[]): Record<string, string> {
  const row: Record<string, string> = {};
  for (const c of layout) row[c.name] = line.slice(c.start - 1, c.end).trim();
  return row;
}

export function parseFixedWidth(text: string, layout: LayoutColumn[]): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  for (const line of linesOf(text)) rows.push(rowOf(line, layout));
  return rows;
}

/**
 * As linhas de uma parte, contadas nos bytes antes de virar texto (as quebras e a última linha sem quebra, as em branco
 * também), parando na primeira quebra além do teto: 64 MiB de quebras param na quebra 50.001, sem 64 milhões de linhas.
 * Cada linha tem até SIGTAP_MAX_LINE_CHARS caracteres, fora a quebra, e nenhum byte nulo (o banco não aceita num
 * texto).
 */
function countLines(data: Buffer, max: number, file: string): number {
  const tooMany = () => new Error(`${file} passa de ${fmt(max)} linhas`);
  const tooLong = () => new Error(`${file} tem linha com mais de ${fmt(SIGTAP_MAX_LINE_CHARS)} caracteres`);
  if (data.indexOf(0) >= 0) throw new Error(`${file} tem bytes nulos: não é um arquivo de texto`);
  let breaks = 0;
  let start = 0;
  for (let i = data.indexOf(0x0a); i >= 0; i = data.indexOf(0x0a, i + 1)) {
    if (++breaks > max) throw tooMany();
    if (i - start - (i > start && data[i - 1] === 0x0d ? 1 : 0) > SIGTAP_MAX_LINE_CHARS) throw tooLong();
    start = i + 1;
  }
  if (data.length - start > SIGTAP_MAX_LINE_CHARS) throw tooLong();
  const lines = breaks + (data.length > start ? 1 : 0);
  if (lines > max) throw tooMany();
  return lines;
}

export interface SigtapProcedureRow {
  code: string;
  name: string;
  complexity: string | null;
  sex: string;
  minAgeMonths: number;
  maxAgeMonths: number;
  maxQuantity: number;
  valueSh: number;
  valueSa: number;
  valueSp: number;
  competencia: string;
}

export interface SigtapTables {
  competencia: string;
  procedures: SigtapProcedureRow[];
  cbo: { procedureCode: string; cbo: string }[];
  cid: { procedureCode: string; cid: string }[];
  instruments: Map<string, Set<string>>;
}

/** Um lote de pares (procedimento, valor) de uma tabela de compatibilidade, em colunas. */
export interface SigtapPairBatch {
  procedureCode: string[];
  value: string[];
}

/**
 * O pacote aberto e conferido (todos os tetos, antes do banco): os procedimentos e os instrumentos de registro já
 * lidos; os pares com ocupação e com CID, lidos em lotes só quando pedidos, sem a lista inteira.
 */
export interface SigtapPackage {
  competencia: string;
  procedures: SigtapProcedureRow[];
  instruments: Map<string, Set<string>>;
  /**
   * Os pares de uma tabela de compatibilidade, em lotes de até `size`, na ordem do arquivo: só os de um procedimento
   * lido (o código é o texto do procedimento, sem uma cópia por linha) e com o valor válido. Os repetidos continuam.
   */
  pairs(table: SigtapPairTable, size: number): Generator<SigtapPairBatch>;
}

/**
 * Códigos de instrumento de registro (rl_procedimento_registro → tb_registro) mapeados para os
 * instrumentos do OmniSaúde. Premissa a confirmar com a tb_registro da competência:
 * 01 BPA consolidado, 02 BPA individualizado, 03/04 AIH (principal/secundário), 06/07 APAC (principal/secundário).
 */
export const REGISTRO_TO_INSTRUMENT: Record<string, 'BPA_C' | 'BPA_I' | 'AIH' | 'APAC'> = {
  '01': 'BPA_C',
  '02': 'BPA_I',
  '03': 'AIH',
  '04': 'AIH',
  '06': 'APAC',
  '07': 'APAC',
};

/**
 * O valor de cada tabela de pares, ou null quando inválido: o CBO com 6 letras ou algarismos e o CID com 3 ou 4 (o
 * banco guarda o CID em VARCHAR(4); a busca da produção tira tudo o que não é letra ou algarismo do CID lançado).
 */
const PAIR_VALUE: Record<SigtapPairTable, (r: Record<string, string>) => string | null> = {
  rl_procedimento_ocupacao: (r) => (/^\w{6}$/.test(r.CO_OCUPACAO ?? '') ? r.CO_OCUPACAO! : null),
  rl_procedimento_cid: (r) => (/^[A-Za-z0-9]{3,4}$/.test(r.CO_CID ?? '') ? r.CO_CID!.toUpperCase() : null),
};

/** Uma tabela do pacote conferida, ainda em bytes. */
interface Table {
  data: Buffer;
  columns: LayoutColumn[];
}

/**
 * A tabela conferida antes de virar texto: as linhas da tabela e do layout contadas nos bytes, até os tetos, as colunas
 * do layout dentro da linha e as linhas × colunas até SIGTAP_MAX_CELLS. Sem a tabela ou sem o layout, a obrigatória
 * recusa o pacote e a opcional fica de fora (null).
 */
function checkTable(entries: ZipEntry[], name: SigtapTable, required: boolean): Table | null {
  const find = (file: string) => entries.find((e) => baseName(e.name) === file);
  const data = find(`${name}.txt`);
  const layout = find(`${name}_layout.txt`);
  if (!data || !layout) {
    if (required) throw new Error(`Pacote SIGTAP incompleto: falta ${name}.txt ou ${name}_layout.txt`);
    return null;
  }
  const lines = countLines(data.data, SIGTAP_MAX_LINES[name], `${name}.txt`);
  countLines(layout.data, MAX_LAYOUT_LINES, `${name}_layout.txt`);
  const columns = parseLayout(layout.data.toString('latin1'));
  checkColumns(columns, `${name}_layout.txt`);
  if (lines * columns.length > SIGTAP_MAX_CELLS) {
    throw new Error(`${name}.txt tem linhas e colunas demais: ${fmt(lines)} linhas × ${fmt(columns.length)} colunas do layout passam de ${fmt(SIGTAP_MAX_CELLS)}`);
  }
  return { data: data.data, columns };
}

/** Cada registro da tabela, na ordem do arquivo, sem montar a lista. */
function* rowsOf(table: Table): Generator<Record<string, string>> {
  for (const line of linesOf(table.data.toString('latin1'))) yield rowOf(line, table.columns);
}

/** O inteiro que cabe no INTEGER do banco; fora disso (ou sem ser número), 0. */
const int = (v: string | undefined) => (v && /^\d+$/.test(v) && Number(v) <= 2_147_483_647 ? Number(v) : 0);
/** Os centavos do arquivo em reais, até os 10 dígitos antes da vírgula do DECIMAL(12,2) do banco; fora disso, 0. */
const money = (v: string | undefined) => (v && /^\d+$/.test(v) && Number(v) < 1e12 ? Number(v) / 100 : 0);

/** Abre o pacote zip: descompacta só as partes que a leitura usa (a primeira de cada nome) e confere as tabelas. */
export function openSigtapZip(zip: Buffer): SigtapPackage {
  const seen = new Set<string>();
  const entries = readZip(zip, {
    maxTotal: SIGTAP_MAX_TOTAL_BYTES,
    select: (name) => {
      const file = baseName(name) ?? '';
      const max = PARTS.get(file);
      if (max === undefined || seen.has(file)) return null;
      seen.add(file);
      return max;
    },
  });
  return openSigtap(entries);
}

/**
 * Confere as quatro tabelas e lê os procedimentos e os instrumentos. Recusa o pacote sem procedimento válido e o que
 * repete um procedimento (o código é a chave da tabela no banco).
 */
export function openSigtap(entries: ZipEntry[]): SigtapPackage {
  const tables: Record<SigtapTable, Table | null> = {
    tb_procedimento: checkTable(entries, 'tb_procedimento', true),
    rl_procedimento_ocupacao: checkTable(entries, 'rl_procedimento_ocupacao', false),
    rl_procedimento_cid: checkTable(entries, 'rl_procedimento_cid', false),
    rl_procedimento_registro: checkTable(entries, 'rl_procedimento_registro', false),
  };
  const procedures: SigtapProcedureRow[] = [];
  // O código pelo texto: cada compatibilidade guarda o texto do procedimento, sem uma cópia por linha.
  const codes = new Map<string, string>();
  for (const r of rowsOf(tables.tb_procedimento!)) {
    const code = r.CO_PROCEDIMENTO ?? '';
    if (!/^\d{10}$/.test(code)) continue;
    if (codes.has(code)) throw new Error(`tb_procedimento.txt repete o procedimento ${code}`);
    codes.set(code, code);
    procedures.push({
      code,
      name: r.NO_PROCEDIMENTO ?? '',
      complexity: r.TP_COMPLEXIDADE || null,
      sex: (r.TP_SEXO || 'I').slice(0, 1),
      minAgeMonths: int(r.VL_IDADE_MINIMA),
      maxAgeMonths: int(r.VL_IDADE_MAXIMA),
      maxQuantity: int(r.QT_MAXIMA_EXECUCAO),
      valueSh: money(r.VL_SH),
      valueSa: money(r.VL_SA),
      valueSp: money(r.VL_SP),
      competencia: /^\d{6}$/.test(r.DT_COMPETENCIA ?? '') ? r.DT_COMPETENCIA! : '',
    });
  }
  if (procedures.length === 0) throw new Error('Pacote SIGTAP sem procedimentos');
  const instruments = new Map<string, Set<string>>();
  for (const r of tables.rl_procedimento_registro ? rowsOf(tables.rl_procedimento_registro) : []) {
    const registro = r.CO_REGISTRO ?? '';
    const instrument = Object.hasOwn(REGISTRO_TO_INSTRUMENT, registro) ? REGISTRO_TO_INSTRUMENT[registro] : undefined;
    const code = codes.get(r.CO_PROCEDIMENTO ?? '');
    if (!instrument || code === undefined) continue;
    if (!instruments.has(code)) instruments.set(code, new Set());
    instruments.get(code)!.add(instrument);
  }
  const competencia = procedures.find((p) => p.competencia)?.competencia ?? '';
  return {
    competencia,
    procedures,
    instruments,
    *pairs(table, size) {
      const t = tables[table];
      if (!t) return;
      const value = PAIR_VALUE[table];
      let batch: SigtapPairBatch = { procedureCode: [], value: [] };
      for (const r of rowsOf(t)) {
        const procedureCode = codes.get(r.CO_PROCEDIMENTO ?? '');
        const v = value(r);
        if (procedureCode === undefined || v === null) continue;
        batch.procedureCode.push(procedureCode);
        batch.value.push(v);
        if (batch.value.length >= size) {
          yield batch;
          batch = { procedureCode: [], value: [] };
        }
      }
      if (batch.value.length > 0) yield batch;
    },
  };
}

/** Os pares de uma tabela sem repetir, na ordem do arquivo: o primeiro de cada par vale (o que o banco guarda). */
function uniquePairs(pkg: SigtapPackage, table: SigtapPairTable): [string, string][] {
  const out: [string, string][] = [];
  const seen = new Set<string>();
  for (const batch of pkg.pairs(table, SIGTAP_BATCH)) {
    batch.value.forEach((v, i) => {
      const key = `${batch.procedureCode[i]}|${v}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push([batch.procedureCode[i]!, v]);
    });
  }
  return out;
}

function tablesOf(pkg: SigtapPackage): SigtapTables {
  return {
    competencia: pkg.competencia,
    procedures: pkg.procedures,
    cbo: uniquePairs(pkg, 'rl_procedimento_ocupacao').map(([procedureCode, cbo]) => ({ procedureCode, cbo })),
    cid: uniquePairs(pkg, 'rl_procedimento_cid').map(([procedureCode, cid]) => ({ procedureCode, cid })),
    instruments: pkg.instruments,
  };
}

/**
 * O pacote inteiro em listas, com os pares sem repetir: o que a carga grava. A carga não usa (grava os pares em lotes,
 * sem as listas); serve à conferência do pacote e aos testes.
 */
export function readSigtapZip(zip: Buffer): SigtapTables {
  return tablesOf(openSigtapZip(zip));
}

export function readSigtapTables(entries: ZipEntry[]): SigtapTables {
  return tablesOf(openSigtap(entries));
}

/** As opções da transação da carga: o pior caso aceito grava em menos de 1 minuto (billing-sigtap-memoria.test.ts). */
export const SIGTAP_TX = { timeout: 300_000, maxWait: 10_000 } as const;

/**
 * Grava o pacote no banco da instituição, numa transação (as três tabelas trocadas inteiras, ou nada): apaga as tabelas
 * e insere os procedimentos e os pares em lotes de SIGTAP_BATCH linhas, cada lote num INSERT com um vetor por coluna
 * (os pares lidos do pacote lote a lote). Devolve quantos procedimentos e pares entraram: os pares repetidos, o banco
 * descarta e não conta.
 */
export function writeSigtap(db: TenantClient, pkg: SigtapPackage, competencia: string) {
  return db.$transaction(async (tx) => {
    await tx.sigtapProcedureCbo.deleteMany();
    await tx.sigtapProcedureCid.deleteMany();
    await tx.sigtapProcedure.deleteMany();
    for (let i = 0; i < pkg.procedures.length; i += SIGTAP_BATCH) {
      const part = pkg.procedures.slice(i, i + SIGTAP_BATCH);
      const col = <K extends keyof SigtapProcedureRow>(k: K) => part.map((p) => p[k]);
      const instruments = part.map((p) => [...(pkg.instruments.get(p.code) ?? [])].sort().join(','));
      await tx.$executeRaw`
        INSERT INTO sigtap_procedures (code, name, complexity, sex, min_age_months, max_age_months, max_quantity, value_sh, value_sa, value_sp, instruments, competencia)
        SELECT code, name, complexity, sex, min_age_months, max_age_months, max_quantity, value_sh, value_sa, value_sp, string_to_array(instruments, ','), competencia
          FROM unnest(${col('code')}::text[], ${col('name')}::text[], ${col('complexity')}::text[], ${col('sex')}::text[], ${col('minAgeMonths')}::int[],
                      ${col('maxAgeMonths')}::int[], ${col('maxQuantity')}::int[], ${col('valueSh')}::numeric[], ${col('valueSa')}::numeric[],
                      ${col('valueSp')}::numeric[], ${instruments}::text[], ${part.map((p) => p.competencia || competencia)}::text[])
            AS t(code, name, complexity, sex, min_age_months, max_age_months, max_quantity, value_sh, value_sa, value_sp, instruments, competencia)`;
    }
    let cboLinks = 0;
    for (const b of pkg.pairs('rl_procedimento_ocupacao', SIGTAP_BATCH)) {
      cboLinks += await tx.$executeRaw`
        INSERT INTO sigtap_procedure_cbo (procedure_code, cbo) SELECT * FROM unnest(${b.procedureCode}::text[], ${b.value}::text[]) ON CONFLICT DO NOTHING`;
    }
    let cidLinks = 0;
    for (const b of pkg.pairs('rl_procedimento_cid', SIGTAP_BATCH)) {
      cidLinks += await tx.$executeRaw`
        INSERT INTO sigtap_procedure_cid (procedure_code, cid) SELECT * FROM unnest(${b.procedureCode}::text[], ${b.value}::text[]) ON CONFLICT DO NOTHING`;
    }
    return { procedures: pkg.procedures.length, cboLinks, cidLinks };
  }, SIGTAP_TX);
}
