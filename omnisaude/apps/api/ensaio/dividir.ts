/**
 * Divide um CSV grande em partes menores para a importação do legado (docs/uso-real/ENSAIO-IMPORTACAO.md, "Como
 * dividir um arquivo grande"): cada parte repete o cabeçalho (e o BOM, se houver), não corta uma linha no meio
 * (respeita as aspas, até com quebra de linha dentro do campo) e, com --agrupar, mantém juntas as linhas seguidas com o
 * mesmo valor numa coluna (as linhas dos turnos de uma agenda, que precisam ir no mesmo arquivo). Trabalha nos bytes:
 * serve para CSV em UTF-8 e em Latin-1 (não para UTF-16). O ensaio.ts usa a função dividirCsv.
 *
 * Da raiz do repositório:
 *   npx tsx --tsconfig apps/api/ensaio/tsconfig.json apps/api/ensaio/dividir.ts <arquivo.csv> [--mb 30]
 *     [--linhas 100000] [--agrupar codigo_agenda] [--saida <pasta>]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { parseArgs } from 'node:util';

export interface Parte {
  caminho: string;
  linhas: number;
  bytes: number;
}

const ASPAS = 0x22;
const LF = 0x0a;
const CR = 0x0d;

/** Os registros do CSV como fatias [início, fim) dos bytes (o fim inclui a quebra de linha). */
function registros(buf: Buffer, inicio: number): [number, number][] {
  const out: [number, number][] = [];
  let aspas = false;
  let ini = inicio;
  for (let i = inicio; i < buf.length; i++) {
    const b = buf[i];
    if (b === ASPAS) aspas = !aspas;
    else if (b === LF && !aspas) {
      out.push([ini, i + 1]);
      ini = i + 1;
    }
  }
  if (ini < buf.length) out.push([ini, buf.length]);
  return out;
}

function separadorDe(cabecalho: string): string {
  const conta = (s: string) => cabecalho.split(s).length - 1;
  return [';', ',', '\t'].sort((a, b) => conta(b) - conta(a))[0]!;
}

/** O valor da coluna `indice` de um registro (sem as aspas). */
function valorDaColuna(texto: string, indice: number, sep: string): string {
  let col = 0;
  let campo = '';
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i]!;
    if (aspas) {
      if (ch === '"' && texto[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (ch === '"') aspas = false;
      else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) {
      if (col === indice) return campo.trim();
      col++;
      campo = '';
    } else if (ch === '\r' || ch === '\n') break;
    else campo += ch;
  }
  return col === indice ? campo.trim() : '';
}

export function dividirCsv(arquivo: string, destino: string, opcoes: { maxBytes?: number; maxLinhas?: number; agrupar?: string } = {}): Parte[] {
  const maxBytes = opcoes.maxBytes ?? 30 * 1024 * 1024;
  const maxLinhas = opcoes.maxLinhas ?? Number.MAX_SAFE_INTEGER;
  const buf = readFileSync(arquivo);
  const bom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? buf.subarray(0, 3) : Buffer.alloc(0);
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) throw new Error('Arquivo em UTF-16: salve em UTF-8 antes de dividir');
  const todos = registros(buf, bom.length);
  if (!todos.length) throw new Error('Arquivo vazio');
  const [c0, c1] = todos[0]!;
  const cabecalho = buf.subarray(c0, c1);
  const textoCab = cabecalho.toString('latin1').replace(/[\r\n]+$/, '');
  const sep = separadorDe(textoCab);
  let colunaGrupo = -1;
  if (opcoes.agrupar) {
    // O nome pode ter acento: procura no cabeçalho lido em Latin-1 e em UTF-8. O separador é ASCII, então as colunas
    // são as mesmas nas duas leituras (um caractere de vários bytes do UTF-8 não tem byte ASCII).
    const nomesDe = (texto: string) => texto.split(sep).map((x) => x.replace(/^"|"$/g, '').trim().toLowerCase());
    const leituras = [nomesDe(textoCab), nomesDe(cabecalho.toString('utf8').replace(/[\r\n]+$/, ''))];
    const alvo = opcoes.agrupar.trim().toLowerCase();
    colunaGrupo = /^\d+$/.test(alvo) ? Number(alvo) : (leituras.map((nomes) => nomes.indexOf(alvo)).find((i) => i >= 0) ?? -1);
    if (colunaGrupo < 0 || colunaGrupo >= leituras[0]!.length) throw new Error(`Coluna "${opcoes.agrupar}" não está no cabeçalho`);
  }
  const fimComQuebra = cabecalho.at(-1) === LF ? cabecalho : Buffer.concat([cabecalho, Buffer.from('\r\n')]);
  // Os grupos: linhas seguidas com o mesmo valor na coluna de agrupar (sem ela, cada linha é um grupo).
  const grupos: [number, number][][] = [];
  let chaveAnterior: string | null = null;
  for (const r of todos.slice(1)) {
    if (r[1] - r[0] <= 2 && buf.subarray(r[0], r[1]).every((b) => b === CR || b === LF)) continue;
    const chave = colunaGrupo >= 0 ? valorDaColuna(buf.subarray(r[0], r[1]).toString('latin1'), colunaGrupo, sep) : null;
    if (colunaGrupo >= 0 && chave === chaveAnterior && grupos.length) grupos.at(-1)!.push(r);
    else grupos.push([r]);
    chaveAnterior = chave;
  }
  mkdirSync(destino, { recursive: true });
  const base = basename(arquivo, extname(arquivo));
  const partes: Parte[] = [];
  let atual: Buffer[] = [];
  let bytes = 0;
  let linhas = 0;
  const fechar = () => {
    if (!linhas) return;
    const caminho = join(destino, `${base}-parte-${String(partes.length + 1).padStart(2, '0')}${extname(arquivo) || '.csv'}`);
    const conteudo = Buffer.concat([bom, fimComQuebra, ...atual]);
    writeFileSync(caminho, conteudo);
    partes.push({ caminho, linhas, bytes: conteudo.length });
    atual = [];
    bytes = 0;
    linhas = 0;
  };
  const fixo = bom.length + fimComQuebra.length;
  for (const g of grupos) {
    const tam = g.reduce((s, [a, b]) => s + (b - a), 0);
    if (linhas && (fixo + bytes + tam > maxBytes || linhas + g.length > maxLinhas)) fechar();
    for (const [a, b] of g) {
      let fatia = buf.subarray(a, b);
      if (fatia.at(-1) !== LF) fatia = Buffer.concat([fatia, Buffer.from('\r\n')]);
      atual.push(fatia);
    }
    bytes += tam;
    linhas += g.length;
  }
  fechar();
  return partes;
}

if (process.argv[1] && basename(process.argv[1]).startsWith('dividir')) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { mb: { type: 'string', default: '30' }, linhas: { type: 'string' }, agrupar: { type: 'string' }, saida: { type: 'string' } },
  });
  const arquivo = positionals[0];
  if (!arquivo) throw new Error('Uso: dividir.ts <arquivo.csv> [--mb 30] [--linhas 100000] [--agrupar codigo_agenda] [--saida <pasta>]');
  const partes = dividirCsv(arquivo, values.saida ?? join(dirname(arquivo), 'partes'), {
    maxBytes: Number(values.mb) * 1024 * 1024,
    maxLinhas: values.linhas ? Number(values.linhas) : undefined,
    agrupar: values.agrupar,
  });
  for (const p of partes) console.log(`${p.caminho}: ${p.linhas} linhas, ${(p.bytes / 1024 / 1024).toFixed(1)} MB`);
}
