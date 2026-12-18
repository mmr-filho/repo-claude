import { inflateRawSync } from 'node:zlib';
import { Inflate } from 'fflate';
import { ErroArquivo } from './tabela';

/**
 * Leitor de zip da migração (a planilha XLSX), sem pacote novo, que nunca descompacta uma parte além do tamanho que o
 * próprio zip declara (F1VMIG-09: antes, uma parte que declarava 1.000 bytes e descompactava 1 GiB prendia o processo).
 *
 * As partes vêm do diretório central, como no fflate que lia a planilha antes: o zip64 (o registro do fim e o extra
 * 0x0001 de cada entrada, só com os campos que vêm com 0xFFFFFFFF, na ordem do formato); o nome em UTF-8 com a flag 0x800
 * e em Latin-1 sem ela; o último de nomes repetidos vale; e os tamanhos do diretório central, que não dependem do
 * descritor de dados (o cabeçalho local pode vir com os tamanhos zerados).
 *
 * Duas formas de descompactar, as duas paradas no declarado: `descompactar` (a parte inteira, com o zlib e
 * `maxOutputLength`, para as partes pequenas) e `pedacos` (em pedaços, com o Inflate do fflate, para a folha e as
 * strings compartilhadas, que podem ter centenas de MB e são lidas sem ficar inteiras na memória).
 */

/** A parte descompacta mais do que o zip declara: o texto do 422 ARQUIVO_RECUSADO. */
export const MENSAGEM_PARTE_MAIOR = 'A planilha está corrompida: uma parte dela descompacta mais do que o próprio arquivo declara. Salve de novo como "Pasta de Trabalho do Excel (.xlsx)" e envie.';

/** Uma parte do zip, como o diretório central a descreve. */
export interface ParteZip {
  nome: string;
  /** 0 = guardada sem compressão; 8 = deflate. */
  metodo: number;
  flags: number;
  /** Tamanho compactado. */
  compactado: number;
  /** Tamanho descompactado declarado. */
  tamanho: number;
  /** Posição do cabeçalho local. */
  local: number;
}

/** Bytes compactados empurrados por vez para o inflate: o pior caso do deflate (1:1032) dá uns 16 MB descompactados. */
export const PASSO_DEFLATE = 16 * 1024;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 2 ** 32;

const utf8 = new TextDecoder('utf-8');
/** Latin-1 de verdade (ISO-8859-1, byte = código), como o fflate; o TextDecoder('latin1') seria o Windows-1252. */
const latin1 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.length).toString('latin1');

/** Fim do diretório central (com o zip64, se houver): onde começa e quantas entradas declara. */
function diretorio(b: Uint8Array): { inicio: number; entradas: number } {
  const piso = Math.max(0, b.length - 22 - 0xffff);
  let p = -1;
  for (let i = b.length - 22; i >= piso; i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) {
      p = i;
      break;
    }
  }
  if (p < 0) throw new Error('zip sem o fim do diretório central');
  let entradas = u16(b, p + 10);
  let inicio = u32(b, p + 16);
  if (entradas === 0xffff || inicio === 0xffffffff) {
    // Zip64: o localizador fica logo antes do fim do diretório e aponta para o registro do zip64. Sem ele, valem os
    // campos de 16 e 32 bits (como no fflate).
    const loc = p - 20;
    if (loc >= 0 && u32(b, loc) === 0x07064b50) {
      const z = u64(b, loc + 8);
      if (z + 56 > b.length || u32(b, z) !== 0x06064b50) throw new Error('zip64 sem o registro do fim do diretório');
      entradas = u64(b, z + 32);
      inicio = u64(b, z + 48);
    }
  }
  if (inicio > b.length) throw new Error('diretório central fora do arquivo');
  return { inicio, entradas };
}

/**
 * As partes pedidas do zip (por nome), pelo diretório central, sem montar a lista das outras. Estrutura fora do arquivo
 * lança `Error` (quem chama dá a mensagem da tela).
 */
export function partesDoZip(b: Uint8Array, quer: (nome: string) => boolean): Map<string, ParteZip> {
  const { inicio, entradas } = diretorio(b);
  const out = new Map<string, ParteZip>();
  let q = inicio;
  // Cada entrada tem pelo menos 46 bytes: o laço para no fim do arquivo, qualquer que seja o número declarado.
  for (let k = 0; k < entradas; k++) {
    if (q + 46 > b.length || u32(b, q) !== 0x02014b50) throw new Error('diretório central corrompido');
    const flags = u16(b, q + 8);
    const n = u16(b, q + 28);
    const m = u16(b, q + 30);
    const c = u16(b, q + 32);
    if (q + 46 + n + m + c > b.length) throw new Error('diretório central corrompido');
    const bytesNome = b.subarray(q + 46, q + 46 + n);
    const nome = flags & 0x800 ? utf8.decode(bytesNome) : latin1(bytesNome);
    if (quer(nome)) {
      let compactado = u32(b, q + 20);
      let tamanho = u32(b, q + 24);
      let local = u32(b, q + 42);
      // Zip64: os campos com 0xFFFFFFFF vêm no extra 0x0001, nesta ordem (descompactado, compactado, cabeçalho local).
      if (compactado === 0xffffffff || tamanho === 0xffffffff || local === 0xffffffff) {
        for (let x = q + 46 + n; x + 4 <= q + 46 + n + m; ) {
          const id = u16(b, x);
          const t = u16(b, x + 2);
          if (id === 0x0001) {
            let y = x + 4;
            const fim = Math.min(x + 4 + t, q + 46 + n + m);
            if (tamanho === 0xffffffff && y + 8 <= fim) ((tamanho = u64(b, y)), (y += 8));
            if (compactado === 0xffffffff && y + 8 <= fim) ((compactado = u64(b, y)), (y += 8));
            if (local === 0xffffffff && y + 8 <= fim) local = u64(b, y);
            break;
          }
          x += 4 + t;
        }
      }
      out.set(nome, { nome, metodo: u16(b, q + 10), flags, compactado, tamanho, local });
    }
    q += 46 + n + m + c;
  }
  return out;
}

/** Os bytes compactados da parte (fatia do arquivo, sem cópia), conferido o cabeçalho local. */
function dadosDaParte(b: Uint8Array, p: ParteZip): Uint8Array {
  if (p.flags & 0x1) throw new Error(`${p.nome} protegido por senha`);
  if (p.metodo !== 0 && p.metodo !== 8) throw new Error(`${p.nome} com compressão que não é lida (método ${p.metodo})`);
  // Do cabeçalho local, só os tamanhos do nome e do extra (os tamanhos da parte podem vir zerados, com o descritor de
  // dados depois dos bytes).
  if (p.local + 30 > b.length || u32(b, p.local) !== 0x04034b50) throw new Error(`cabeçalho local de ${p.nome} fora do lugar`);
  const inicio = p.local + 30 + u16(b, p.local + 26) + u16(b, p.local + 28);
  if (inicio + p.compactado > b.length) throw new Error(`${p.nome} cortado`);
  return b.subarray(inicio, inicio + p.compactado);
}

/**
 * A parte inteira, sem passar do tamanho declarado: no deflate, o zlib com `maxOutputLength` igual ao declarado para no
 * primeiro byte a mais (`ERR_BUFFER_TOO_LARGE`), e o `chunkSize` do declarado mais 1 dá um buffer só, do tamanho
 * declarado, sem o Buffer.concat que dobraria o pico. Guardada sem compressão, devolve a fatia, sem cópia. A parte
 * maior que o declarado lança `ErroArquivo` (MENSAGEM_PARTE_MAIOR); o fluxo cortado ou inválido, `Error`. A que
 * descompacta menos do que declara é aceita, como antes.
 */
export function descompactar(b: Uint8Array, p: ParteZip): Uint8Array {
  const dados = dadosDaParte(b, p);
  if (p.metodo === 0) {
    if (dados.length > p.tamanho) throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
    return dados;
  }
  let r: Buffer;
  try {
    r = inflateRawSync(dados, { maxOutputLength: Math.max(1, p.tamanho), chunkSize: Math.max(64, p.tamanho + 1) });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
    throw e;
  }
  // O teto do zlib é de pelo menos 1 byte: a parte declarada vazia que tem 1 byte cai aqui.
  if (r.length > p.tamanho) throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
  return new Uint8Array(r.buffer, r.byteOffset, r.length);
}

/**
 * A parte em pedaços, sem nunca ficar inteira na memória: o Inflate do fflate recebe `PASSO_DEFLATE` bytes compactados
 * por vez, e cada pedaço descompactado é entregue antes do próximo. Para no primeiro pedaço que passa do tamanho
 * declarado (`ErroArquivo`, MENSAGEM_PARTE_MAIOR), sem ler o resto do fluxo; o fluxo inválido lança `Error`. Guardada
 * sem compressão, é a fatia do arquivo, de uma vez.
 */
export function* pedacos(b: Uint8Array, p: ParteZip): Generator<Uint8Array> {
  const dados = dadosDaParte(b, p);
  if (p.metodo === 0) {
    if (dados.length > p.tamanho) throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
    if (dados.length) yield dados;
    return;
  }
  let saida = 0;
  const fila: Uint8Array[] = [];
  const inflate = new Inflate((pedaco) => {
    if (!pedaco.length) return;
    saida += pedaco.length;
    if (saida > p.tamanho) throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
    fila.push(pedaco);
  });
  for (let i = 0; i < dados.length || i === 0; i += PASSO_DEFLATE) {
    inflate.push(dados.subarray(i, i + PASSO_DEFLATE), i + PASSO_DEFLATE >= dados.length);
    while (fila.length) yield fila.shift()!;
  }
}
