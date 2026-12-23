import { inflateRawSync } from 'node:zlib';

/**
 * Leitor mínimo de arquivos ZIP (diretório central + deflate), suficiente para o pacote
 * da Tabela Unificada do DATASUS. Evita dependência nativa ou de terceiros só para descompactar.
 *
 * Nenhuma entrada passa do tamanho descompactado que o diretório central declara: o zlib para no primeiro byte a mais
 * (`maxOutputLength`), em vez de descompactar o fluxo inteiro de uma entrada que declara 1 KB e tem 1 GB. Quem chama
 * pode limitar também a soma dos tamanhos declarados (`maxTotal`), conferida antes de descompactar cada entrada, e
 * escolher as entradas pelo nome, com o teto do tamanho declarado de cada uma (`select`): as outras nem são abertas.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

export class ZipError extends Error {}

function findEndOfCentralDirectory(buf: Buffer): number {
  // O registro final tem 22 bytes + comentário de até 65535 bytes.
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) return i;
  }
  throw new ZipError('Arquivo ZIP inválido: diretório central não encontrado');
}

export interface ZipEntry {
  name: string;
  data: Buffer;
}

export interface ZipOptions {
  /** Teto da soma dos tamanhos descompactados declarados no diretório central, em bytes (das entradas lidas). */
  maxTotal?: number;
  /**
   * Escolhe as entradas pelo nome, na ordem do diretório central e antes de descompactar: devolve o teto do tamanho
   * declarado da entrada, em bytes, ou `null` para deixá-la de fora (nem descompactada, nem contada na soma, nem
   * devolvida). Sem a função, todas as entradas entram, sem teto próprio.
   */
  select?: (name: string) => number | null;
}

/**
 * A entrada deflate inteira, sem passar do tamanho declarado. Com teto (`bounded`: o da entrada ou o da soma, que
 * limitam o declarado), a saída vai para um pedaço só, do tamanho declarado e mais um byte: a entrada honesta sai dele
 * sem cópia (com o pedaço padrão de 16 KB, o zlib junta os pedaços no fim e dobra a memória), e a que passa do
 * declarado é recusada logo que enche o pedaço.
 */
function inflateEntry(raw: Buffer, size: number, name: string, bounded: boolean): Buffer {
  const tooLarge = () => new ZipError(`Arquivo ZIP inválido: ${name} descompacta mais do que o tamanho declarado`);
  let data: Buffer;
  try {
    data = inflateRawSync(raw, { maxOutputLength: Math.max(1, size), ...(bounded ? { chunkSize: Math.max(64, size + 1) } : {}) });
  } catch (err) {
    if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
    throw err;
  }
  // O teto do zlib é de pelo menos 1 byte: a entrada declarada vazia que tem 1 byte cai aqui.
  if (data.length > size) throw tooLarge();
  return data;
}

export function readZip(buf: Buffer, options: ZipOptions = {}): ZipEntry[] {
  const eocd = findEndOfCentralDirectory(buf);
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries: ZipEntry[] = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(offset) !== CENTRAL_SIGNATURE) throw new ZipError('Arquivo ZIP inválido: entrada corrompida');
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const size = buf.readUInt32LE(offset + 24);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.toString('latin1', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    const max = options.select ? options.select(name) : undefined;
    if (max === null) continue;
    if (max !== undefined && size > max) throw new ZipError(`Arquivo ZIP inválido: ${name} passa de ${max} bytes descompactado`);
    total += size;
    if (options.maxTotal !== undefined && total > options.maxTotal) throw new ZipError(`Arquivo ZIP inválido: passa de ${options.maxTotal} bytes descompactado`);

    if (buf.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) throw new ZipError(`Arquivo ZIP inválido: ${name}`);
    const localName = buf.readUInt16LE(localOffset + 26);
    const localExtra = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localName + localExtra;
    const raw = buf.subarray(start, start + compressedSize);
    if (method === 0) {
      if (raw.length > size) throw new ZipError(`Arquivo ZIP inválido: ${name} maior do que o tamanho declarado`);
      entries.push({ name, data: Buffer.from(raw) });
    } else if (method === 8) entries.push({ name, data: inflateEntry(raw, size, name, max !== undefined || options.maxTotal !== undefined) });
    else throw new ZipError(`Método de compressão não suportado (${method}) em ${name}`);
  }
  return entries;
}
