import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../core/errors';

/**
 * Tetos da planilha, conferidos antes de montar os valores: cada registro (a linha, ou as linhas de um valor entre
 * aspas com quebra), em caracteres desde o começo dele (as colunas do CNES têm menos de 200), e as linhas com valor (o
 * cabeçalho conta). Sem eles, um valor entre aspas de 7,4 milhões de caracteres (montado letra a letra) ou 5 milhões de
 * linhas curtas, dentro dos 10 milhões de caracteres que a rota aceita, derrubavam o processo da API, de todas as
 * instituições. As linhas: a prévia dos profissionais guarda uns 4 KB por linha (as linhas, o que vai para o banco e a
 * resposta); 50 mil linhas com todas as colunas preenchidas usaram uns 220 MB e, com uns 200 caracteres por linha e o
 * nome acentuado (a planilha perto dos 10 milhões de caracteres que a rota aceita), uns 250 MB acima da base.
 */
export const MAX_REGISTRO_CSV = 64 * 1024;
export const MAX_LINHAS_CSV = 50_000;

const planilhaRecusada = (mensagem: string) => new DomainError('PLANILHA_INVALIDA', mensagem, HttpStatus.UNPROCESSABLE_ENTITY);

/**
 * Leitura de planilhas CSV exportadas do Excel/LibreOffice: detecta o separador (; , ou tab, o que mais aparece na
 * primeira linha), aceita aspas e BOM. Cada valor sai de fatias do texto, juntadas uma vez só.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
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
  const rows: string[][] = [];
  let row: string[] = [];
  // O valor atual: os pedaços já fechados (antes e dentro das aspas) e o que vai de `de` até a posição atual.
  const pedacos: string[] = [];
  let de = 0;
  let inicio = 0;
  let linha = 1;
  let linhaAtual = 1;
  let quoted = false;
  const valor = (ate: number) => {
    if (!pedacos.length) return src.slice(de, ate);
    pedacos.push(src.slice(de, ate));
    const v = pedacos.join('');
    pedacos.length = 0;
    return v;
  };
  const endRow = () => {
    if (row.some((v) => v.trim() !== '')) {
      if (rows.length === MAX_LINHAS_CSV) throw planilhaRecusada(`A planilha passa de ${MAX_LINHAS_CSV.toLocaleString('pt-BR')} linhas: separe em arquivos menores.`);
      rows.push(row);
    }
    row = [];
  };
  for (let i = 0; i < n; i++) {
    const c = src.charCodeAt(i);
    if (!quoted && (c === 0x0a || c === 0x0d)) {
      row.push(valor(i));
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
        pedacos.push(src.slice(de, dobrada ? i + 1 : i));
        if (dobrada) i++;
        else quoted = false;
        de = i + 1;
      }
    } else if (c === 0x22) {
      pedacos.push(src.slice(de, i));
      quoted = true;
      de = i + 1;
    } else if (c === delimiter) {
      row.push(valor(i));
      de = i + 1;
    }
  }
  row.push(valor(n));
  endRow();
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
  rows: { line: number; values: Partial<Record<K, string>> }[];
}

/** Lê a planilha e mapeia as colunas pelos sinônimos aceitos de cada campo. */
export function tableFromCsv<K extends string>(text: string, columns: Record<K, string[]>): CsvTable<K> {
  const parsed = parseCsv(text);
  if (parsed.length === 0) return { headers: [], found: [], rows: [] };
  const headers = parsed[0]!.map((h) => normalizeHeader(h));
  const index: Partial<Record<K, number>> = {};
  for (const key of Object.keys(columns) as K[]) {
    // Os sinônimos normalizados uma vez por campo, não uma vez por coluna do cabeçalho.
    const nomes = columns[key].map(normalizeHeader);
    const i = headers.findIndex((h) => nomes.includes(h));
    if (i >= 0) index[key] = i;
  }
  const found = (Object.keys(index) as K[]).sort();
  const rows = parsed.slice(1).map((cells, i) => {
    const values: Partial<Record<K, string>> = {};
    for (const key of found) values[key] = (cells[index[key]!] ?? '').trim();
    return { line: i + 2, values };
  });
  return { headers, found, rows };
}
