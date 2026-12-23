import { readZip, type ZipEntry } from './zip';

/**
 * Leitura da Tabela Unificada (SIGTAP) no formato publicado pelo DATASUS: cada tabela tb_x.txt
 * (largura fixa, latin1) vem acompanhada de tb_x_layout.txt com as colunas e posições.
 * As posições nunca são fixadas no código: a leitura segue o layout que veio no pacote.
 *
 * Tetos da carga (entrega 7: um zip honesto de 64 KB com 64 MiB de quebras de linha derrubava o processo de todas as
 * instituições em 4 s, no `split` do texto inteiro). Do zip, só as partes que a leitura usa (as quatro tabelas e os
 * layouts, a primeira de cada nome), com o teto do tamanho declarado de cada uma e da soma conferidos antes de
 * descompactar; as outras nem são abertas. De cada tabela, as linhas contadas nos bytes antes de virar texto, até o
 * teto dela, e as linhas × colunas do layout até SIGTAP_MAX_CELLS; depois, as linhas viram registros uma a uma, sem a
 * lista inteira na memória. Fora dos tetos, a carga recusa o pacote como inválido (422 SIGTAP_INVALIDA), antes do
 * banco. O pior caso aceito (tudo no teto) é medido com o heap da produção em billing-sigtap-memoria.test.ts.
 */

const KB = 1024;
const MB = 1024 * KB;

/**
 * As tabelas que a carga lê e o teto de linhas de cada uma, com folga grande sobre o pacote real (estimado, a conferir
 * com o primeiro pacote carregado): uns 5 mil procedimentos (o teto é 10 vezes isso), de 100 a 200 mil pares
 * procedimento × ocupação (de 4 a 8 vezes), de 150 a 300 mil pares procedimento × CID (de 5 a 10 vezes) e uns 10 mil
 * instrumentos de registro (20 vezes). Os pares viram linhas da carga e pesam no heap; o teto deles é o da memória.
 */
export const SIGTAP_MAX_LINES = {
  tb_procedimento: 50_000,
  rl_procedimento_ocupacao: 800_000,
  rl_procedimento_cid: 1_500_000,
  rl_procedimento_registro: 200_000,
} as const;
type SigtapTable = keyof typeof SIGTAP_MAX_LINES;

/**
 * Teto do tamanho declarado de cada tabela no zip. A maior, a de CIDs, tem 23 bytes por linha (34,5 MB no teto de
 * linhas); no pacote real, as quatro somam de 13 a 33 MB.
 */
export const SIGTAP_MAX_TABLE_BYTES = 64 * MB;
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

const fmt = (n: number) => n.toLocaleString('pt-BR');
const baseName = (name: string) => name.split('/').pop()?.toLowerCase();

/** As partes do zip que a leitura usa, pelo nome (em qualquer pasta), com o teto do tamanho declarado de cada uma. */
const PARTS = new Map<string, number>(
  Object.keys(SIGTAP_MAX_LINES).flatMap((t) => [
    [`${t}.txt`, SIGTAP_MAX_TABLE_BYTES],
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

/** Cada linha não vazia do texto, as mesmas de `text.split(/\r?\n/)` sem as em branco, sem montar a lista. */
function forEachLine(text: string, fn: (line: string) => void): void {
  for (let start = 0; start <= text.length; ) {
    const nl = text.indexOf('\n', start);
    const stop = nl < 0 ? text.length : nl;
    // O "\r" logo antes do "\n" é parte da quebra; o do fim do texto, sem "\n" depois, fica na linha (como no split).
    const end = nl >= 0 && stop > start && text.charCodeAt(stop - 1) === 13 ? stop - 1 : stop;
    const line = text.slice(start, end);
    if (line.trim().length > 0) fn(line);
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
  forEachLine(text, (line) => rows.push(rowOf(line, layout)));
  return rows;
}

/**
 * As linhas de uma parte, contadas nos bytes antes de virar texto (as quebras e a última linha sem quebra, as em branco
 * também), parando na primeira quebra além do teto: 64 MiB de quebras param na quebra 50.001, sem 64 milhões de linhas.
 */
function countLines(data: Buffer, max: number, file: string): number {
  const tooMany = () => new Error(`${file} passa de ${fmt(max)} linhas`);
  let breaks = 0;
  for (let i = data.indexOf(0x0a); i >= 0; i = data.indexOf(0x0a, i + 1)) {
    if (++breaks > max) throw tooMany();
  }
  const lines = breaks + (data.length > 0 && data[data.length - 1] !== 0x0a ? 1 : 0);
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
 * Cada registro de uma tabela do pacote, na ordem do arquivo, entregue a `fn` sem montar a lista. Antes de virar texto:
 * as linhas da tabela e do layout contadas nos bytes, até os tetos, e as linhas × colunas do layout até o teto
 * (SIGTAP_MAX_CELLS).
 */
function eachRow(entries: ZipEntry[], name: SigtapTable, required: boolean, fn: (row: Record<string, string>) => void): void {
  const find = (file: string) => entries.find((e) => baseName(e.name) === file);
  const data = find(`${name}.txt`);
  const layout = find(`${name}_layout.txt`);
  if (!data || !layout) {
    if (required) throw new Error(`Pacote SIGTAP incompleto: falta ${name}.txt ou ${name}_layout.txt`);
    return;
  }
  const lines = countLines(data.data, SIGTAP_MAX_LINES[name], `${name}.txt`);
  countLines(layout.data, MAX_LAYOUT_LINES, `${name}_layout.txt`);
  const columns = parseLayout(layout.data.toString('latin1'));
  if (lines * columns.length > SIGTAP_MAX_CELLS) {
    throw new Error(`${name}.txt tem linhas e colunas demais: ${fmt(lines)} linhas × ${fmt(columns.length)} colunas do layout passam de ${fmt(SIGTAP_MAX_CELLS)}`);
  }
  forEachLine(data.data.toString('latin1'), (line) => fn(rowOf(line, columns)));
}

/**
 * Os pares (procedimento, valor) de uma tabela de compatibilidade, na ordem do arquivo e sem repetir: só os de um
 * procedimento lido (pelo texto do código dele, sem uma cópia por linha) e com o valor aceito por `value`. O primeiro
 * de cada par vale, como a chave `${código}|${valor}` de antes (o código tem 10 dígitos); os vistos ficam por
 * procedimento e saem da memória no fim da tabela.
 */
function eachPair(entries: ZipEntry[], name: SigtapTable, codes: Map<string, string>, value: (r: Record<string, string>) => string | null, fn: (procedureCode: string, v: string) => void) {
  const seen = new Map<string, Set<string>>();
  eachRow(entries, name, false, (r) => {
    const procedureCode = codes.get(r.CO_PROCEDIMENTO ?? '');
    const v = value(r);
    if (procedureCode === undefined || v === null) return;
    let s = seen.get(procedureCode);
    if (s === undefined) seen.set(procedureCode, (s = new Set()));
    if (s.has(v)) return;
    s.add(v);
    fn(procedureCode, v);
  });
}

const int = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : 0);
const money = (v: string | undefined) => int(v) / 100;

/** Lê o pacote zip: descompacta só as partes que a leitura usa (a primeira de cada nome, a que a leitura acharia). */
export function readSigtapZip(zip: Buffer): SigtapTables {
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
  return readSigtapTables(entries);
}

export function readSigtapTables(entries: ZipEntry[]): SigtapTables {
  const procedures: SigtapProcedureRow[] = [];
  eachRow(entries, 'tb_procedimento', true, (r) => {
    const p = {
      code: r.CO_PROCEDIMENTO ?? '',
      name: r.NO_PROCEDIMENTO ?? '',
      complexity: r.TP_COMPLEXIDADE || null,
      sex: (r.TP_SEXO || 'I').slice(0, 1),
      minAgeMonths: int(r.VL_IDADE_MINIMA),
      maxAgeMonths: int(r.VL_IDADE_MAXIMA),
      maxQuantity: int(r.QT_MAXIMA_EXECUCAO),
      valueSh: money(r.VL_SH),
      valueSa: money(r.VL_SA),
      valueSp: money(r.VL_SP),
      competencia: r.DT_COMPETENCIA ?? '',
    };
    if (/^\d{10}$/.test(p.code)) procedures.push(p);
  });
  if (procedures.length === 0) throw new Error('Pacote SIGTAP sem procedimentos');
  // O código pelo texto: cada compatibilidade guarda o texto do procedimento, sem uma cópia por linha.
  const codes = new Map(procedures.map((p) => [p.code, p.code]));

  const cbo: SigtapTables['cbo'] = [];
  eachPair(
    entries,
    'rl_procedimento_ocupacao',
    codes,
    (r) => (/^\w{6}$/.test(r.CO_OCUPACAO ?? '') ? r.CO_OCUPACAO! : null),
    (procedureCode, v) => cbo.push({ procedureCode, cbo: v }),
  );
  const cid: SigtapTables['cid'] = [];
  eachPair(
    entries,
    'rl_procedimento_cid',
    codes,
    (r) => {
      const code = (r.CO_CID ?? '').toUpperCase();
      return code.length >= 3 ? code : null;
    },
    (procedureCode, v) => cid.push({ procedureCode, cid: v }),
  );
  const instruments = new Map<string, Set<string>>();
  eachRow(entries, 'rl_procedimento_registro', false, (r) => {
    const instrument = REGISTRO_TO_INSTRUMENT[r.CO_REGISTRO ?? ''];
    const code = codes.get(r.CO_PROCEDIMENTO ?? '');
    if (!instrument || code === undefined) return;
    if (!instruments.has(code)) instruments.set(code, new Set());
    instruments.get(code)!.add(instrument);
  });
  const competencia = procedures.find((p) => /^\d{6}$/.test(p.competencia))?.competencia ?? '';
  return { competencia, procedures, cbo, cid, instruments };
}
