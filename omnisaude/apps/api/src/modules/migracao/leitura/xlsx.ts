import { LIMITE_LINHAS_MIGRACAO, normalizarCabecalho } from '@omnisaude/shared';
import { XMLParser } from 'fast-xml-parser';
import { unzipSync, type UnzipFileInfo } from 'fflate';
import { ErroArquivo, limparValor, MAX_COLUNAS, pareceCabecalho, type LinhaTabela, type TabelaLida } from './tabela';

/**
 * Leitor de planilha XLSX (Excel, LibreOffice, Google Planilhas), sem pacote novo: o zip com o fflate e os XML pequenos
 * (pasta de trabalho, relações, estilos) com o fast-xml-parser, os dois já na API. A folha e as strings compartilhadas
 * são percorridas direto nos bytes, linha a linha (`<row>`), sem montar a árvore do XML: a folha de uma base grande
 * passa de 100 MB descompactada.
 *
 * Lê a primeira folha da pasta de trabalho que não é de instruções ("Instruções", "Leia-me", a do nosso modelo). A
 * célula de data (número com formato de data) vira AAAA-MM-DD, nas duas bases do Excel (1900 e 1904); o número sai como
 * foi gravado (o CNS de 15 dígitos não perde nada); a fórmula vale pelo resultado guardado.
 */

/** Teto do conteúdo descompactado (zip bomb, e a memória do container de 1 GiB). */
const MAX_DESCOMPACTADO = 400 * 1024 * 1024;

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false });

type No = Record<string, unknown>;
const lista = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const attr = (no: unknown, nome: string): string | undefined => {
  const v = (no as No | undefined)?.[`@_${nome}`];
  return v === undefined || v === null ? undefined : String(v);
};

/** Entidades do XML (as cinco nomeadas e as numéricas). */
function decodificarXml(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e as 'amp']!;
  });
}

/** Texto de um `<si>` ou `<is>`: os `<t>` em sequência (texto com formatação em partes), sem a leitura fonética (`<rPh>`). */
function textoRico(trecho: string): string {
  const semFonetica = trecho.includes('<rPh') ? trecho.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '') : trecho;
  let s = '';
  for (const m of semFonetica.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) s += m[1] ?? '';
  return decodificarXml(s);
}

const decodificador = new TextDecoder('utf-8');

/** Posição da sequência `alvo` (ASCII) nos bytes a partir de `de` (−1 se não houver). */
function acharBytes(b: Uint8Array, alvo: string, de: number): number {
  const c0 = alvo.charCodeAt(0);
  const n = alvo.length;
  for (let i = b.indexOf(c0, de); i >= 0 && i + n <= b.length; i = b.indexOf(c0, i + 1)) {
    let k = 1;
    while (k < n && b[i + k] === alvo.charCodeAt(k)) k++;
    if (k === n) return i;
  }
  return -1;
}

/** Elementos `<tag ...>...</tag>` (ou `<tag .../>`) em sequência nos bytes, cada um decodificado sozinho. */
function* elementos(b: Uint8Array, tag: string): Generator<string> {
  const abre = `<${tag}`;
  const fecha = `</${tag}>`;
  let i = acharBytes(b, abre, 0);
  while (i >= 0) {
    const depois = b[i + abre.length];
    // "<row" não pode casar com "<rowBreaks"; a tag vem seguida de espaço, ">" ou "/".
    if (depois !== 0x20 && depois !== 0x3e && depois !== 0x2f && depois !== 0x09 && depois !== 0x0a && depois !== 0x0d) {
      i = acharBytes(b, abre, i + 1);
      continue;
    }
    const fimTag = b.indexOf(0x3e, i);
    if (fimTag < 0) return;
    if (b[fimTag - 1] === 0x2f) {
      yield decodificador.decode(b.subarray(i, fimTag + 1));
      i = acharBytes(b, abre, fimTag + 1);
      continue;
    }
    const fim = acharBytes(b, fecha, fimTag);
    if (fim < 0) return;
    yield decodificador.decode(b.subarray(i, fim + fecha.length));
    i = acharBytes(b, abre, fim + fecha.length);
  }
}

/** "AB12" → 27 (coluna, a partir de 0). */
function indiceDaColuna(ref: string): number {
  let n = 0;
  for (const c of ref) {
    const k = c.charCodeAt(0);
    if (k < 65 || k > 90) break;
    n = n * 26 + (k - 64);
  }
  return n - 1;
}

/** Formatos internos do Excel que são data (com ou sem hora); 18 a 21 e 45 a 47 são só hora. */
const FORMATOS_DATA = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/**
 * O código de formato é de data: tem dia ou ano fora de texto entre aspas, de [cor]/[condição], do caractere escapado e
 * do de preenchimento ou espaço (`*x`, `_x`). O "General" (o formato padrão, que o LibreOffice grava como formato
 * personalizado no estilo de toda célula sem formatação) e o "@" (texto) saem antes: o "e" de "General" não é o ano da
 * era, que só conta junto de outro código de data.
 */
function formatoEhData(codigo: string): boolean {
  const limpo = codigo
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\./g, '')
    .replace(/[_*]./g, '')
    .replace(/general/gi, '')
    .replace(/@/g, '');
  return /[dy]/i.test(limpo) || (/e/.test(limpo) && /[mhs]/i.test(limpo));
}

/** Número de série do Excel → AAAA-MM-DD (null fora do calendário). Base 1900: o dia 60 é o 29/02/1900, que não existe. */
export function serialParaData(serial: number, base1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const dias = Math.floor(serial);
  let ms: number;
  if (base1904) ms = Date.UTC(1904, 0, 1) + dias * 86_400_000;
  else if (dias === 60) return null;
  else ms = (dias < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30)) + dias * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Número gravado na célula como texto: o inteiro sai como está; o da notação científica, por extenso, se for inteiro. */
function numeroComoTexto(v: string): string {
  if (/^-?\d+$/.test(v)) return v;
  if (/e/i.test(v)) {
    const n = Number(v);
    if (Number.isFinite(n) && Number.isInteger(n) && Math.abs(n) < 1e21) return BigInt(n).toString();
  }
  return v;
}

interface Estilos {
  /** Índice do estilo da célula (s) → é data. */
  data: boolean[];
}

function lerEstilos(texto: string | null): Estilos {
  if (!texto) return { data: [] };
  const doc = xml.parse(texto) as No;
  const styleSheet = (doc.styleSheet ?? {}) as No;
  const custom = new Map<number, string>();
  for (const f of lista((styleSheet.numFmts as No | undefined)?.numFmt as No | No[] | undefined)) custom.set(Number(attr(f, 'numFmtId')), attr(f, 'formatCode') ?? '');
  const xfs = lista((styleSheet.cellXfs as No | undefined)?.xf as No | No[] | undefined);
  return {
    data: xfs.map((xf) => {
      const id = Number(attr(xf, 'numFmtId') ?? 0);
      return FORMATOS_DATA.has(id) || (custom.has(id) && formatoEhData(custom.get(id)!));
    }),
  };
}

const ehInstrucoes = (nome: string) => /^(instruc|leia|colunas|ajuda|dicionario)/.test(normalizarCabecalho(nome));

export function lerXlsx(bytes: Uint8Array): TabelaLida {
  let total = 0;
  let grande = false;
  const filtro = (alvos: (nome: string) => boolean) => (f: UnzipFileInfo) => {
    if (!alvos(f.name)) return false;
    total += f.originalSize;
    if (total > MAX_DESCOMPACTADO) grande = true;
    return !grande;
  };
  let partes: Record<string, Uint8Array>;
  try {
    partes = unzipSync(bytes, { filter: filtro((n) => ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/sharedStrings.xml'].includes(n)) });
  } catch {
    throw new ErroArquivo('Não foi possível abrir a planilha: o arquivo XLSX está corrompido ou não é uma planilha do Excel.');
  }
  if (grande) throw new ErroArquivo('A planilha passa de 400 MB descompactada: separe em arquivos menores.');
  const texto = (nome: string) => (partes[nome] ? decodificador.decode(partes[nome]) : null);
  const workbookXml = texto('xl/workbook.xml');
  if (!workbookXml) throw new ErroArquivo('A planilha não tem a pasta de trabalho (xl/workbook.xml). Salve de novo como "Pasta de Trabalho do Excel (.xlsx)".');

  const workbook = ((xml.parse(workbookXml) as No).workbook ?? {}) as No;
  const base1904 = ['1', 'true'].includes(attr(workbook.workbookPr, 'date1904') ?? '');
  const folhas = lista((workbook.sheets as No | undefined)?.sheet as No | No[] | undefined).map((s) => ({ nome: attr(s, 'name') ?? '', rid: attr(s, 'id') ?? '' }));
  if (!folhas.length) throw new ErroArquivo('A planilha não tem folhas.');
  const rels = new Map<string, string>();
  const relsXml = texto('xl/_rels/workbook.xml.rels');
  if (relsXml) for (const r of lista(((xml.parse(relsXml) as No).Relationships as No | undefined)?.Relationship as No | No[] | undefined)) rels.set(attr(r, 'Id') ?? '', attr(r, 'Target') ?? '');
  const caminho = (rid: string) => {
    const alvo = rels.get(rid) ?? '';
    return alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo.replace(/^\.\//, '')}`;
  };
  const escolhida = folhas.find((f) => !ehInstrucoes(f.nome)) ?? folhas[0]!;
  const caminhoFolha = caminho(escolhida.rid);

  let folha: Uint8Array | undefined;
  try {
    folha = unzipSync(bytes, { filter: filtro((n) => n === caminhoFolha) })[caminhoFolha];
  } catch {
    throw new ErroArquivo('Não foi possível abrir a folha da planilha.');
  }
  if (grande) throw new ErroArquivo('A planilha passa de 400 MB descompactada: separe em arquivos menores.');
  if (!folha) throw new ErroArquivo(`A folha "${escolhida.nome}" não foi encontrada no arquivo.`);

  const compartilhadas: string[] = [];
  if (partes['xl/sharedStrings.xml']) for (const si of elementos(partes['xl/sharedStrings.xml'], 'si')) compartilhadas.push(limparValor(textoRico(si)));
  const estilos = lerEstilos(texto('xl/styles.xml'));
  partes = {};

  const valorDaCelula = (atributos: string, conteudo: string): string => {
    const tipo = /\bt="([^"]*)"/.exec(atributos)?.[1] ?? 'n';
    const estilo = Number(/\bs="(\d+)"/.exec(atributos)?.[1] ?? 0);
    if (tipo === 'inlineStr') return textoRico(/<is>([\s\S]*?)<\/is>/.exec(conteudo)?.[1] ?? '');
    const v = /<v>([\s\S]*?)<\/v>/.exec(conteudo)?.[1];
    if (v === undefined) return '';
    if (tipo === 's') return compartilhadas[Number(v)] ?? '';
    if (tipo === 'str') return decodificarXml(v);
    if (tipo === 'b') return v === '1' ? 'VERDADEIRO' : 'FALSO';
    if (tipo === 'e') return '';
    if (tipo === 'd') return v.slice(0, 10);
    if (estilos.data[estilo]) return serialParaData(Number(v), base1904) ?? v;
    return numeroComoTexto(v);
  };

  /** As linhas da folha: número da linha e valores por coluna (até MAX_COLUNAS). */
  function* linhasDaFolha(): Generator<{ linha: number; valores: string[] }> {
    let anterior = 0;
    for (const row of elementos(folha!, 'row')) {
      const r = Number(/^<row\b[^>]*?\sr="(\d+)"/.exec(row)?.[1] ?? anterior + 1);
      anterior = r;
      const valores: string[] = [];
      let seguinte = 0;
      for (const m of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\br="([A-Z]+)\d*"/.exec(m[1]!)?.[1];
        const col = ref ? indiceDaColuna(ref) : seguinte;
        seguinte = col + 1;
        if (col < 0 || col >= MAX_COLUNAS) continue;
        while (valores.length < col) valores.push('');
        valores[col] = limparValor(valorDaCelula(m[1]!, m[2] ?? ''));
      }
      yield { linha: r, valores };
    }
  }

  let cabecalho: { linha: number; valores: string[] } | null = null;
  let puladas = 0;
  for (const l of linhasDaFolha()) {
    if (l.valores.every((v) => v.trim() === '')) continue;
    if (pareceCabecalho(l.valores)) {
      cabecalho = l;
      break;
    }
    if (++puladas > 200) break;
  }
  if (!cabecalho) throw new ErroArquivo(`A folha "${escolhida.nome}" não tem cabeçalho: a primeira linha deve ter os nomes das colunas.`);
  const cabecalhos = cabecalho.valores.map((v) => v.trim());
  while (cabecalhos.length && cabecalhos[cabecalhos.length - 1] === '') cabecalhos.pop();
  const linhaCabecalho = cabecalho.linha;
  const avisos: string[] = [];
  if (puladas) avisos.push(`${puladas} linha(s) antes do cabeçalho foram ignoradas (título ou comentário).`);
  if (folhas.length > 1) avisos.push(`A planilha tem ${folhas.length} folhas: foi lida a "${escolhida.nome}".`);

  return {
    formato: 'XLSX',
    codificacao: null,
    separador: null,
    planilha: escolhida.nome,
    planilhas: folhas.map((f) => f.nome),
    linhaCabecalho,
    cabecalhos,
    avisos,
    *linhas(): Generator<LinhaTabela> {
      let n = 0;
      for (const l of linhasDaFolha()) {
        if (l.linha <= linhaCabecalho) continue;
        if (l.valores.every((v) => v.trim() === '')) continue;
        if (++n > LIMITE_LINHAS_MIGRACAO) throw new ErroArquivo(`A planilha passa de ${LIMITE_LINHAS_MIGRACAO.toLocaleString('pt-BR')} linhas: separe em arquivos menores.`);
        yield l;
      }
    },
  };
}
