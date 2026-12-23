import { inflateRawSync } from 'node:zlib';

/**
 * Leitor mínimo de arquivos ZIP (diretório central + deflate), suficiente para o pacote
 * da Tabela Unificada do DATASUS. Evita dependência nativa ou de terceiros só para descompactar.
 *
 * Nenhuma entrada passa do tamanho descompactado que o diretório central declara: o zlib para no primeiro byte a mais
 * (`maxOutputLength`), em vez de descompactar o fluxo inteiro de uma entrada que declara 1 KB e tem 1 GB. Quem chama
 * pode limitar também a soma dos tamanhos declarados (`maxTotal`) e escolher as entradas pelo nome, com o teto do
 * tamanho declarado de cada uma (`select`): as outras nem são abertas.
 *
 * O trabalho do zlib também tem teto, porque um fluxo de blocos deflate vazios não gera saída e escapa dos tetos acima
 * (um zip de 10 MB com 65 mil entradas sobre o mesmo fluxo travava o processo por quase uma hora). Por isso, as
 * entradas lidas não podem dividir bytes, e cada byte do zip passa pelo zlib uma vez só. O fluxo de cada entrada também
 * tem de caber no tamanho declarado: o deflate de verdade cresce no máximo uns 0,03%, e a folga aqui é de 12,5% mais 1
 * KB. Tudo isso é conferido no diretório central, antes de descompactar qualquer entrada.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const KB = 1024;
const MB = 1024 * KB;

export class ZipError extends Error {}

function findEndOfCentralDirectory(buf: Buffer): number {
  // O registro final tem 22 bytes + comentário de até 65535 bytes.
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) return i;
  }
  throw new ZipError('Arquivo ZIP inválido: diretório central não encontrado');
}

/** O tamanho para as mensagens: em MB ou KB quando é redondo (como os tetos), senão em bytes. */
export function tamanhoLegivel(n: number): string {
  if (n >= MB && n % MB === 0) return `${(n / MB).toLocaleString('pt-BR')} MB`;
  if (n >= KB && n % KB === 0) return `${(n / KB).toLocaleString('pt-BR')} KB`;
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? 'byte' : 'bytes'}`;
}

/**
 * O nome da entrada para as mensagens, que vão para a tela e para o histórico no banco: sem a pasta, sem caracteres de
 * controle (o NUL não entra num texto do Postgres) e com até 120 caracteres.
 */
function nomeLegivel(name: string): string {
  const limpo = (name.split('/').pop() || name).replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');
  return limpo.length > 120 ? `${limpo.slice(0, 120)}…` : limpo;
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

/** Uma entrada a descompactar, já conferida no diretório central. */
interface Lida {
  name: string;
  nome: string;
  method: number;
  size: number;
  /** Onde começam o cabeçalho local e os dados, e onde os dados acabam. */
  local: number;
  start: number;
  end: number;
  bounded: boolean;
}

/**
 * A entrada deflate inteira, sem passar do tamanho declarado. Com teto (`bounded`: o da entrada ou o da soma, que
 * limitam o declarado), a saída vai para um pedaço só, do tamanho declarado e mais um byte: a entrada honesta sai dele
 * sem cópia (com o pedaço padrão de 16 KB, o zlib junta os pedaços no fim e dobra a memória), e a que passa do
 * declarado é recusada logo que enche o pedaço.
 */
function inflateEntry(raw: Buffer, size: number, nome: string, bounded: boolean): Buffer {
  const tooLarge = () => new ZipError(`Arquivo ZIP inválido: ${nome} descompacta mais do que o tamanho declarado`);
  let data: Buffer;
  try {
    data = inflateRawSync(raw, { maxOutputLength: Math.max(1, size), ...(bounded ? { chunkSize: Math.max(64, size + 1) } : {}) });
  } catch (err) {
    if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
    throw new ZipError(`Arquivo ZIP inválido: ${nome} está corrompido (${(err as Error).message})`, { cause: err });
  }
  // O teto do zlib é de pelo menos 1 byte: a entrada declarada vazia que tem 1 byte cai aqui.
  if (data.length > size) throw tooLarge();
  return data;
}

export function readZip(buf: Buffer, options: ZipOptions = {}): ZipEntry[] {
  const eocd = findEndOfCentralDirectory(buf);
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const lidas: Lida[] = [];
  let total = 0;
  // 1) O diretório central inteiro, antes de descompactar: as entradas escolhidas, os tetos e onde estão os dados.
  for (let n = 0; n < count; n++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== CENTRAL_SIGNATURE) throw new ZipError('Arquivo ZIP inválido: entrada corrompida');
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const size = buf.readUInt32LE(offset + 24);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const local = buf.readUInt32LE(offset + 42);
    const name = buf.toString('latin1', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    const max = options.select ? options.select(name) : undefined;
    if (max === null) continue;
    const nome = nomeLegivel(name);
    if (max !== undefined && size > max) throw new ZipError(`Arquivo ZIP inválido: ${nome} passa de ${tamanhoLegivel(max)} descompactado`);
    total += size;
    if (options.maxTotal !== undefined && total > options.maxTotal) {
      throw new ZipError(`Arquivo ZIP inválido: os arquivos lidos do zip passam de ${tamanhoLegivel(options.maxTotal)} descompactados`);
    }
    if (method !== 0 && method !== 8) throw new ZipError(`Método de compressão não suportado (${method}) em ${nome}`);
    if (method === 0 && compressedSize > size) throw new ZipError(`Arquivo ZIP inválido: ${nome} maior do que o tamanho declarado`);
    if (method === 8 && compressedSize > size + (size >>> 3) + KB) {
      throw new ZipError(`Arquivo ZIP inválido: ${nome} tem mais dados compactados do que o tamanho declarado comporta`);
    }
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== LOCAL_SIGNATURE) throw new ZipError(`Arquivo ZIP inválido: ${nome} sem o cabeçalho local`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const end = start + compressedSize;
    if (end > buf.length) throw new ZipError(`Arquivo ZIP inválido: ${nome} cortado (o arquivo acaba antes dos dados)`);
    lidas.push({ name, nome, method, size, local, start, end, bounded: max !== undefined || options.maxTotal !== undefined });
  }
  // 2) As entradas lidas não dividem bytes (no zip de verdade, cada uma tem o seu trecho).
  const ordem = [...lidas].sort((a, b) => a.local - b.local);
  for (let i = 1; i < ordem.length; i++) {
    if (ordem[i]!.local < ordem[i - 1]!.end) throw new ZipError(`Arquivo ZIP inválido: ${ordem[i]!.nome} divide os dados com ${ordem[i - 1]!.nome}`);
  }
  // 3) Só então, descompacta.
  return lidas.map((e) => {
    const raw = buf.subarray(e.start, e.end);
    return { name: e.name, data: e.method === 0 ? Buffer.from(raw) : inflateEntry(raw, e.size, e.nome, e.bounded) };
  });
}
