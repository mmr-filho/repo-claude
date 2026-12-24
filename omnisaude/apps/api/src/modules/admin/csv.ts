import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../core/errors';

/**
 * Tetos da planilha, conferidos antes de montar os valores: cada registro (a linha, ou as linhas de um valor entre
 * aspas com quebra), em caracteres desde o começo dele (as colunas do CNES têm menos de 200), e as linhas com valor (o
 * cabeçalho conta). A planilha com caractere de controle (menos TAB, CR e LF) também é recusada antes. Nas linhas
 * depois do cabeçalho, só as células das colunas conhecidas viram texto (percorrerTabela): as outras são só olhadas,
 * para saber se a linha tem valor, e a prévia lê a planilha uma linha por vez, sem guardar a tabela.
 * Capacidade medida no teto aceito (29.999 linhas de até uns 290 caracteres, com o nome acentuado, perto dos 15 MB do
 * corpo), pela rota e contado o corpo do pedido, em heap acima da base (na API compilada, que roda na produção, a
 * prévia usa até uns 50 MiB e a aplicação uns 110): a prévia usa até uns 60 MiB (com 100 colunas de um caractere por
 * linha, uns 45), e duas ao mesmo tempo, de uns 75 a 90. A aplicação de 29.999 linhas válidas mantém uns 40 a 50 MiB
 * vivos; o heap sobe a uns 160 a 175 antes da coleta completa quando sobra espaço (o V8 deixa crescer até umas 1,4 vez
 * o heap vivo do processo) e fica em uns 115 ou menos com o heap mais cheio. Quase nada fica preso depois: o anel do
 * Prisma fica abaixo de 1 MB depois da aplicação, com uns 3 MiB depois da prévia e uns 10 com 29.999 CPF e INE
 * distintos (as consultas vão em pedaços, ver cnes.service.ts). As linhas da prévia vão para o armazenamento e a
 * resposta sai em bytes (cnes.service.ts); a prévia e a aplicação tomam a vez (CargasDoProcesso).
 */
export const MAX_REGISTRO_CSV = 64 * 1024;
export const MAX_LINHAS_CSV = 30_000;

const planilhaRecusada = (mensagem: string) => new DomainError('PLANILHA_INVALIDA', mensagem, HttpStatus.UNPROCESSABLE_ENTITY);

/** Caracteres de controle que uma planilha salva como CSV não tem: os abaixo do espaço, menos TAB, LF e CR, e o DEL. */
const CONTROLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;

/** A linha física da posição: as quebras antes dela (LF, CR+LF ou CR sozinho, cada uma conta uma vez), mais 1. */
function linhaFisica(src: string, ate: number): number {
  let linha = 1;
  for (let i = 0; i < ate; i++) {
    const c = src.charCodeAt(i);
    if (c === 0x0a || (c === 0x0d && src.charCodeAt(i + 1) !== 0x0a)) linha++;
  }
  return linha;
}

/**
 * Os espaços que o trim() tira (os mesmos do \s): TAB, LF, VT, FF, CR, espaço, U+00A0, U+1680, U+2000 a U+200A,
 * U+2028, U+2029, U+202F, U+205F, U+3000 e U+FEFF.
 */
function espaco(c: number): boolean {
  if (c < 0x80) return c === 0x20 || (c >= 0x09 && c <= 0x0d);
  return c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
}

/**
 * O leitor das planilhas CSV exportadas do Excel/LibreOffice: detecta o separador (; , ou tab, o que mais aparece na
 * primeira linha), aceita aspas e BOM, confere os tetos e entrega a `aoRegistro`, na ordem, cada registro com valor
 * (alguma célula que não é só espaço). Até o primeiro registro com valor (o cabeçalho), todas as células viram texto;
 * depois, com `colunas`, que recebe o cabeçalho e diz quais colunas montar, só essas, na ordem dada (as que faltam no
 * registro ficam undefined). As outras células só são olhadas para saber se o registro tem valor, sem virar texto. Cada
 * valor sai de fatias do texto, juntadas uma vez só.
 */
function lerRegistros(text: string, aoRegistro: (celulas: (string | undefined)[]) => void, colunas?: (cabecalho: string[]) => readonly number[]): void {
  const src = text.replace(/^\uFEFF/, '');
  const controle = CONTROLE.exec(src);
  if (controle) throw planilhaRecusada(`A linha ${linhaFisica(src, controle.index).toLocaleString('pt-BR')} da planilha tem um caractere de controle: salve de novo como CSV e envie.`);
  const n = src.length;
  const fimPrimeira = src.indexOf('\n');
  let pv = 0;
  let vg = 0;
  let tb = 0;
  for (let i = 0, fim = fimPrimeira < 0 ? n : fimPrimeira; i < fim; i++) {
    const c = src.charCodeAt(i);
    if (c === 0x3b) pv++;
    else if (c === 0x2c) vg++;
    else if (c === 0x09) tb++;
  }
  // Empate: ponto e vírgula, depois vírgula.
  const delimiter = pv >= vg && pv >= tb ? 0x3b : vg >= tb ? 0x2c : 0x09;
  // Depois do cabeçalho, com `colunas`: a posição de cada coluna pedida no registro entregue (-1: não vira texto).
  let posicao: Int32Array | null = null;
  let pedidas = 0;
  let lidos = 0;
  let row: (string | undefined)[] = [];
  let coluna = 0;
  let temValor = false;
  // O valor atual: os pedaços já fechados (antes e dentro das aspas), em pares início-fim, e o que vai de `de` até a
  // posição atual.
  const pedacos: number[] = [];
  let de = 0;
  let inicio = 0;
  let linha = 1;
  let linhaAtual = 1;
  let quoted = false;
  const valor = (ate: number) => {
    if (!pedacos.length) return src.slice(de, ate);
    const partes: string[] = [];
    for (let k = 0; k < pedacos.length; k += 2) partes.push(src.slice(pedacos[k], pedacos[k + 1]));
    partes.push(src.slice(de, ate));
    return partes.join('');
  };
  const naoBranco = (a: number, b: number) => {
    for (let k = a; k < b; k++) if (!espaco(src.charCodeAt(k))) return true;
    return false;
  };
  const fimDaCelula = (ate: number) => {
    if (!temValor) {
      for (let k = 0; k < pedacos.length && !temValor; k += 2) temValor = naoBranco(pedacos[k]!, pedacos[k + 1]!);
      if (!temValor) temValor = naoBranco(de, ate);
    }
    if (posicao === null) row.push(valor(ate));
    else if (coluna < posicao.length && posicao[coluna]! >= 0) row[posicao[coluna]!] = valor(ate);
    pedacos.length = 0;
    coluna++;
  };
  const endRow = () => {
    if (temValor) {
      if (lidos === MAX_LINHAS_CSV) throw planilhaRecusada(`A planilha passa de ${MAX_LINHAS_CSV.toLocaleString('pt-BR')} linhas: separe em arquivos menores.`);
      lidos++;
      if (colunas && lidos === 1) {
        const quais = colunas(row as string[]);
        posicao = new Int32Array(quais.length ? Math.max(...quais) + 1 : 0).fill(-1);
        quais.forEach((c, k) => (posicao![c] = k));
        pedidas = quais.length;
      }
      aoRegistro(row);
    }
    row = posicao === null ? [] : new Array<string | undefined>(pedidas).fill(undefined);
    coluna = 0;
    temValor = false;
  };
  for (let i = 0; i < n; i++) {
    const c = src.charCodeAt(i);
    if (!quoted && (c === 0x0a || c === 0x0d)) {
      fimDaCelula(i);
      if (c === 0x0d && src.charCodeAt(i + 1) === 0x0a) i++;
      endRow();
      de = inicio = i + 1;
      linha = ++linhaAtual;
      continue;
    }
    if (i - inicio >= MAX_REGISTRO_CSV) {
      throw planilhaRecusada(
        `O registro da linha ${linha.toLocaleString('pt-BR')} passa de ${MAX_REGISTRO_CSV.toLocaleString('pt-BR')} caracteres: confira se falta a aspa que fecha um valor (sem ela, o resto da planilha vira um valor só).`,
      );
    }
    if (quoted) {
      if (c === 0x0a) linhaAtual++;
      else if (c === 0x22) {
        // As aspas dobradas ficam como uma (o pedaço leva a primeira); a que fecha não entra.
        const dobrada = src.charCodeAt(i + 1) === 0x22;
        pedacos.push(de, dobrada ? i + 1 : i);
        if (dobrada) i++;
        else quoted = false;
        de = i + 1;
      }
    } else if (c === 0x22) {
      pedacos.push(de, i);
      quoted = true;
      de = i + 1;
    } else if (c === delimiter) {
      fimDaCelula(i);
      de = i + 1;
    }
  }
  fimDaCelula(n);
  endRow();
}

/**
 * Todas as células de todos os registros com valor, como texto (para conferir a leitura; as prévias usam
 * percorrerTabela, que só monta as colunas conhecidas e não guarda a tabela).
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  lerRegistros(text, (celulas) => rows.push(celulas as string[]));
  return rows;
}

/** "Nº do Cartão SUS" → "n_do_cartao_sus": compara cabeçalhos sem acentos, caixa ou pontuação. */
export function normalizeHeader(h: string): string {
  return h
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export interface CsvTable<K extends string> {
  headers: string[];
  /** Colunas conhecidas encontradas na planilha. */
  found: K[];
  rows: CsvRow<K>[];
}

/** Uma linha da planilha: a ordem dela entre as linhas com valor (o cabeçalho é a 1) e as colunas conhecidas. */
export interface CsvRow<K extends string> {
  line: number;
  values: Partial<Record<K, string>>;
}

/**
 * Lê a planilha uma linha por vez e mapeia as colunas pelos sinônimos aceitos de cada campo: entrega a `aoLer` cada
 * linha depois do cabeçalho, só com as colunas conhecidas (sem os espaços das pontas), e devolve o cabeçalho e as
 * colunas encontradas. Nada da planilha fica guardado além do que `aoLer` guardar.
 */
export function percorrerTabela<K extends string>(text: string, columns: Record<K, string[]>, aoLer: (row: CsvRow<K>) => void): Omit<CsvTable<K>, 'rows'> {
  let headers: string[] = [];
  let found: K[] = [];
  // A posição de cada coluna de `found` nas células entregues (duas colunas conhecidas podem ser a mesma da planilha).
  let posicoes: number[] = [];
  let line = 0;
  lerRegistros(
    text,
    (celulas) => {
      if (++line === 1) return;
      const values: Partial<Record<K, string>> = {};
      for (let k = 0; k < found.length; k++) values[found[k]!] = (celulas[posicoes[k]!] ?? '').trim();
      aoLer({ line, values });
    },
    (cabecalho) => {
      headers = cabecalho.map((h) => normalizeHeader(h));
      const index: Partial<Record<K, number>> = {};
      for (const key of Object.keys(columns) as K[]) {
        // Os sinônimos normalizados uma vez por campo, não uma vez por coluna do cabeçalho.
        const nomes = columns[key].map(normalizeHeader);
        const i = headers.findIndex((h) => nomes.includes(h));
        if (i >= 0) index[key] = i;
      }
      found = (Object.keys(index) as K[]).sort();
      const quais = [...new Set(found.map((key) => index[key]!))];
      posicoes = found.map((key) => quais.indexOf(index[key]!));
      return quais;
    },
  );
  return { headers, found };
}

/** Lê a planilha inteira numa tabela, com as colunas conhecidas (percorrerTabela, guardando as linhas). */
export function tableFromCsv<K extends string>(text: string, columns: Record<K, string[]>): CsvTable<K> {
  const rows: CsvRow<K>[] = [];
  const { headers, found } = percorrerTabela(text, columns, (row) => rows.push(row));
  return { headers, found, rows };
}
