import { HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { crc32, inflateSync } from 'node:zlib';
import type { TenantClient } from '@omnisaude/database';
import { LOGOTIPO_RELATORIOS, MENSAGENS_LOGOTIPO, tipoDoLogotipo, type TipoLogotipo } from '@omnisaude/shared/relatorios';
import { PDFDocument } from 'pdf-lib';
import { DomainError } from '../../core/errors';

/**
 * O logotipo da instituição no cabeçalho do PDF dos relatórios (docs/RELATORIOS.md, decisão 104): a conferência do
 * arquivo enviado em Administração > Instituição e a leitura para o PDF. O arquivo é conferido pelo conteúdo, nesta
 * ordem, e a primeira falha responde 400 LOGOTIPO_INVALIDO com a mensagem de `MENSAGENS_LOGOTIPO`:
 * 1. a assinatura (os primeiros bytes) é a do tipo enviado (PNG ou JPEG);
 * 2. o tamanho, até `LOGOTIPO_RELATORIOS.bytes`;
 * 3. no JPEG, o arquivo regravado só com o que a decodificação usa (`jpegLimpo`): daqui em diante, a conferência, a
 *    gravação, o tamanho e o sha256 são os do arquivo limpo, que é o que vai cru para cada PDF;
 * 4. no PNG, a estrutura dos pedaços, que o leitor de PNG do pdf-lib não confere e pela qual ele repete o trabalho a
 *    cada PDF (`pedacosPng`: o CRC dos críticos, um IHDR só, a paleta de até 256 cores, sem a animação e com o IEND
 *    no fim);
 * 5. a largura e a altura, lidas do cabeçalho sem abrir a imagem (PNG: o IHDR; JPEG: o primeiro SOF), até
 *    `LOGOTIPO_RELATORIOS.ladoMaximo` no lado maior;
 * 6. no PNG, os dados (IDAT) descomprimem no tamanho exato das linhas que o IHDR declara: o pdf-lib os descomprime
 *    até o fim num espaço do tamanho declarado, sem conferir o que passa, e um PNG de 300 KB com 600 × 600 pixels
 *    declarados e dados que dão 290 MB levava 1 s a cada PDF (medido); aqui a descompressão para no primeiro byte além
 *    do declarado;
 * 7. o pdf-lib abre a imagem num PDF novo, com a mesma largura e altura (o que garante que o PDF dos relatórios a lê).
 * Os dados da imagem do JPEG não são decodificados (o Node não tem leitor de JPEG): o JPEG com eles estragados passa e
 * sai estragado no PDF, como a gestão o enviou.
 */

export const logotipoInvalido = (mensagem: string) => new DomainError('LOGOTIPO_INVALIDO', mensagem, HttpStatus.BAD_REQUEST);

/** O que a conferência apura (e a trilha guarda, nunca o conteúdo). */
export interface LogotipoConferido {
  tipo: TipoLogotipo;
  largura: number;
  altura: number;
  bytes: number;
  sha256: string;
}

/** A conferência e o arquivo a gravar: o PNG como veio, o JPEG limpo (`jpegLimpo`). O conteúdo não vai à trilha. */
export interface LogotipoAceito extends LogotipoConferido {
  conteudo: Uint8Array<ArrayBuffer>;
}

interface CabecalhoPng {
  largura: number;
  altura: number;
  profundidade: number;
  cor: number;
  entrelacado: boolean;
}

/** Canais por tipo de cor do PNG e as profundidades (bits por canal) que cada um aceita. */
const CANAIS_PNG: Record<number, { canais: number; profundidades: number[] }> = {
  0: { canais: 1, profundidades: [1, 2, 4, 8, 16] },
  2: { canais: 3, profundidades: [8, 16] },
  3: { canais: 1, profundidades: [1, 2, 4, 8] },
  4: { canais: 2, profundidades: [8, 16] },
  6: { canais: 4, profundidades: [8, 16] },
};
/** As sete passadas do entrelaçamento Adam7: coluna e linha de início e o passo de cada uma. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

const u32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const u16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const texto = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

/**
 * Os pedaços da animação (APNG). O leitor de PNG do pdf-lib abre o quadro de cada fcTL na largura e na altura que ele
 * declara, sem limite, e descomprime o fdAT até o fim; só depois recusa a animação, e aceita a de um quadro. Um
 * arquivo de 342 bytes com um quadro de 4.000 × 4.000 passava na conferência e levava 1 s a cada PDF; com
 * 11.000 × 11.000, 8 s e uns 460 MB (medido na entrega 7).
 */
const PEDACOS_DA_ANIMACAO = new Set(['acTL', 'fcTL', 'fdAT']);
/** A paleta (PLTE) da especificação do PNG: de 1 a 256 cores de 3 bytes. */
const PALETA_MAXIMA = 256 * 3;

/**
 * Os pedaços (chunks) do PNG depois da assinatura; null: malformado ou fora do que o logotipo aceita. O leitor de PNG
 * do pdf-lib (UPNG, a cada PDF) não confere a estrutura e trabalha pelo que o arquivo declara; daí as regras:
 * - o CRC dos pedaços críticos (como o libpng);
 * - um IHDR só, o primeiro: o pdf-lib usa o último, que pode declarar outra largura e altura (um segundo IHDR de
 *   4.000 × 4.000 num arquivo de 282 bytes custava 0,9 s e uns 130 MB antes da recusa, e o custo cresce com a área);
 * - uma paleta (PLTE) só, de 1 a 256 cores: o pdf-lib percorre a paleta inteira a cada hIST (uma paleta de 150 KB com
 *   12.000 hIST, num arquivo de 294 KB, levava 15 s na conferência e 18 s a cada PDF);
 * - sem os pedaços da animação (`PEDACOS_DA_ANIMACAO`);
 * - o IEND no fim: sem ele, o pdf-lib procura sem parar o byte nulo de um tEXt ou iTXt que fecha o arquivo sem o nulo,
 *   e o processo inteiro trava; com ele, os zeros do tamanho do IEND encerram a procura.
 */
function pedacosPng(b: Uint8Array): { tipo: string; dados: Uint8Array }[] | null {
  const pedacos: { tipo: string; dados: Uint8Array }[] = [];
  let i = 8;
  while (i < b.length) {
    if (i + 12 > b.length) return null;
    const n = u32(b, i);
    if (i + 12 + n > b.length) return null;
    const tipo = texto(b, i + 4, 4);
    if (!/^[A-Za-z]{4}$/.test(tipo) || PEDACOS_DA_ANIMACAO.has(tipo)) return null;
    if (tipo === 'IHDR' && pedacos.length) return null;
    if (tipo === 'PLTE' && (n < 3 || n > PALETA_MAXIMA || n % 3 !== 0 || pedacos.some((p) => p.tipo === 'PLTE'))) return null;
    const dados = b.subarray(i + 8, i + 8 + n);
    // A primeira letra maiúscula marca o pedaço crítico (IHDR, PLTE, IDAT, IEND).
    if (tipo.charCodeAt(0) < 0x61 && crc32(b.subarray(i + 4, i + 8 + n)) !== u32(b, i + 8 + n)) return null;
    pedacos.push({ tipo, dados });
    i += 12 + n;
    if (tipo === 'IEND') return pedacos;
  }
  // O arquivo acabou sem o IEND.
  return null;
}

/** Largura, altura e o formato das linhas, pelo IHDR (o primeiro pedaço); null: cabeçalho inválido. */
function cabecalhoPng(pedacos: { tipo: string; dados: Uint8Array }[]): CabecalhoPng | null {
  const ihdr = pedacos[0];
  if (ihdr?.tipo !== 'IHDR' || ihdr.dados.length !== 13) return null;
  const d = ihdr.dados;
  const [largura, altura, profundidade, cor, compressao, filtro, entrelacamento] = [u32(d, 0), u32(d, 4), d[8]!, d[9]!, d[10]!, d[11]!, d[12]!];
  if (largura < 1 || altura < 1 || largura > 0x7fffffff || altura > 0x7fffffff) return null;
  if (!CANAIS_PNG[cor]?.profundidades.includes(profundidade) || compressao !== 0 || filtro !== 0 || entrelacamento > 1) return null;
  return { largura, altura, profundidade, cor, entrelacado: entrelacamento === 1 };
}

/** Os bytes das linhas filtradas que o IHDR declara (cada linha com o byte do filtro; no Adam7, as sete passadas). */
function bytesDasLinhasPng(c: CabecalhoPng): number {
  const bits = CANAIS_PNG[c.cor]!.canais * c.profundidade;
  const linhas = (largura: number, altura: number) => (largura && altura ? altura * (1 + Math.ceil((largura * bits) / 8)) : 0);
  if (!c.entrelacado) return linhas(c.largura, c.altura);
  return ADAM7.reduce((s, [x, y, dx, dy]) => s + linhas(Math.max(0, Math.ceil((c.largura - x) / dx)), Math.max(0, Math.ceil((c.altura - y) / dy))), 0);
}

/** Os dados do PNG descomprimem exatamente no tamanho declarado (nem mais, nem menos, sem erro de formato). */
function dadosDoPngConferem(pedacos: { tipo: string; dados: Uint8Array }[], c: CabecalhoPng): boolean {
  const idat = pedacos.filter((p) => p.tipo === 'IDAT').map((p) => p.dados);
  if (!idat.length) return false;
  const esperado = bytesDasLinhasPng(c);
  try {
    // Para (com erro) no primeiro byte além do declarado; o fluxo truncado ou corrompido também dá erro.
    return inflateSync(Buffer.concat(idat), { maxOutputLength: esperado }).length === esperado;
  } catch {
    return false;
  }
}

/** Os marcadores em que o leitor de JPEG do pdf-lib para e lê a largura e a altura (de C0 a CF, menos o C4, DHT). */
const SOF_DO_PDF_LIB = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xcb, 0xcc, 0xcd, 0xce, 0xcf]);
/** Dos quais os leitores de PDF abrem (DCTDecode): o sequencial (C0 e C1) e o progressivo (C2); não o sem perda nem o aritmético. */
const SOF_ACEITOS = new Set([0xc0, 0xc1, 0xc2]);

/**
 * Largura e altura do JPEG pelo primeiro SOF, andando pelos segmentos como o pdf-lib (cada um com o tamanho dele);
 * null: o arquivo acaba antes, um segmento malformado, a imagem começa (SOS) ou termina (EOI) sem SOF, ou o primeiro
 * SOF não é o sequencial nem o progressivo de 8 bits com 1, 3 ou 4 canais.
 */
function cabecalhoJpeg(b: Uint8Array): { largura: number; altura: number } | null {
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marcador = b[i + 1]!;
    if (marcador === 0xda || marcador === 0xd9 || marcador === 0xff || marcador === 0x00) return null;
    const n = u16(b, i + 2);
    if (n < 2 || i + 2 + n > b.length) return null;
    if (SOF_DO_PDF_LIB.has(marcador)) {
      if (!SOF_ACEITOS.has(marcador) || n < 8) return null;
      const [precisao, altura, largura, canais] = [b[i + 4]!, u16(b, i + 5), u16(b, i + 7), b[i + 9]!];
      if (precisao !== 8 || altura < 1 || largura < 1 || ![1, 3, 4].includes(canais)) return null;
      return { largura, altura };
    }
    i += 2 + n;
  }
  return null;
}

/** Os marcadores dos dados da imagem, sem tamanho: o byte 0xFF dos dados (FF00) e os de reinício (RST0 a RST7). */
const ehDadoDaImagem = (m: number) => m === 0x00 || (m >= 0xd0 && m <= 0xd7);
/** Os segmentos que a decodificação usa e ficam como vieram: DQT, DHT, DRI e DNL; e os SOF aceitos (`SOF_ACEITOS`). */
const TABELAS_JPEG = new Set([0xdb, 0xc4, 0xdd, 0xdc]);

/**
 * O JPEG regravado só com o que a decodificação usa: o SOI; as tabelas (DQT, DHT, DRI) e o SOF; o APP0 JFIF, sem a
 * miniatura; o APP14 Adobe (que diz como converter as cores do CMYK); cada SOS com os dados da imagem como vieram, e o
 * DNL; e o EOI. Ficam de fora os outros APPn (o EXIF, com a localização e o aparelho de quem tirou a foto; o XMP, com o
 * autor; o perfil de cor; os dados do Photoshop), os comentários (COM), os bytes de preenchimento entre os segmentos e
 * tudo depois do EOI: o JPEG vai cru para cada PDF (DCTDecode), e o pdf-lib não tira nada. null: malformado (um
 * segmento sai do arquivo, o arquivo acaba antes do EOI, um marcador fora do JPEG sequencial ou progressivo, SOF
 * repetido, imagem sem SOF ou sem SOS).
 */
export function jpegLimpo(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const partes: Uint8Array[] = [Uint8Array.of(0xff, 0xd8)];
  let jfif = false;
  let adobe = false;
  let sof = false;
  let sos = false;
  let i = 2;
  for (;;) {
    if (b[i] !== 0xff) return null;
    while (b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const m = b[i++]!;
    if (m === 0xd9) {
      if (!sos) return null;
      partes.push(Uint8Array.of(0xff, 0xd9));
      break;
    }
    if (i + 2 > b.length) return null;
    const n = u16(b, i);
    if (n < 2 || i + n > b.length) return null;
    const segmento = b.subarray(i - 2, i + n);
    const dados = b.subarray(i + 2, i + n);
    i += n;
    if (m === 0xda) {
      if (!sof) return null;
      sos = true;
      partes.push(segmento);
      // Os dados da imagem vão até o próximo marcador que não é dado (FF00) nem reinício (RSTn), e como vieram: com
      // os 0xFF a mais antes de um RSTn (o preenchimento, que a norma permite antes de qualquer marcador) ou de um
      // FF00 (que o libjpeg lê como um 0xFF só). O preenchimento antes do marcador que encerra os dados sai no laço de
      // fora.
      const inicio = i;
      for (;;) {
        const f = b.indexOf(0xff, i);
        if (f < 0) return null;
        let j = f + 1;
        while (b[j] === 0xff) j++;
        if (j >= b.length) return null;
        if (!ehDadoDaImagem(b[j]!)) {
          i = f;
          break;
        }
        i = j + 1;
      }
      partes.push(b.subarray(inicio, i));
    } else if (SOF_ACEITOS.has(m)) {
      if (sof || sos) return null;
      sof = true;
      partes.push(segmento);
    } else if (TABELAS_JPEG.has(m)) partes.push(segmento);
    else if (m === 0xe0) {
      // Só o primeiro JFIF, com a versão, a unidade e a densidade, e a miniatura de 0 × 0.
      if (!jfif && dados.length >= 14 && texto(dados, 0, 5) === 'JFIF\0') {
        jfif = true;
        partes.push(Uint8Array.of(0xff, 0xe0, 0, 16, ...dados.subarray(0, 12), 0, 0));
      }
    } else if (m === 0xee) {
      // Só o primeiro Adobe, nos 12 bytes que ele define (a versão, os indicadores e a transformação das cores).
      if (!adobe && dados.length >= 12 && texto(dados, 0, 5) === 'Adobe') {
        adobe = true;
        partes.push(Uint8Array.of(0xff, 0xee, 0, 14, ...dados.subarray(0, 12)));
      }
    } else if (!((m >= 0xe1 && m <= 0xef) || m === 0xfe)) return null;
  }
  const limpo = new Uint8Array(partes.reduce((s, p) => s + p.length, 0));
  let k = 0;
  for (const p of partes) {
    limpo.set(p, k);
    k += p.length;
  }
  return limpo;
}

/**
 * Confere o arquivo do logotipo (a ordem está no começo deste arquivo) e devolve o arquivo a gravar e o que a trilha
 * guarda.
 */
export async function conferirLogotipo(tipo: TipoLogotipo, recebido: Uint8Array): Promise<LogotipoAceito> {
  const real = tipoDoLogotipo(recebido);
  if (!real) throw logotipoInvalido(MENSAGENS_LOGOTIPO.tipo);
  if (real !== tipo) throw logotipoInvalido(MENSAGENS_LOGOTIPO.tipoTrocado(real, tipo));
  if (recebido.length > LOGOTIPO_RELATORIOS.bytes) throw logotipoInvalido(MENSAGENS_LOGOTIPO.tamanho(recebido.length));
  // Uma cópia num ArrayBuffer só dela (o leitor de JPEG do pdf-lib lê o `buffer` desde o começo, sem o deslocamento).
  const conteudo = tipo === 'image/jpeg' ? jpegLimpo(recebido) : new Uint8Array(recebido);
  if (!conteudo) throw logotipoInvalido(MENSAGENS_LOGOTIPO.ilegivel);
  const pedacos = tipo === 'image/png' ? pedacosPng(conteudo) : null;
  const png = pedacos ? cabecalhoPng(pedacos) : null;
  const dimensoes = tipo === 'image/png' ? png : cabecalhoJpeg(conteudo);
  if (!dimensoes) throw logotipoInvalido(MENSAGENS_LOGOTIPO.ilegivel);
  if (Math.max(dimensoes.largura, dimensoes.altura) > LOGOTIPO_RELATORIOS.ladoMaximo) throw logotipoInvalido(MENSAGENS_LOGOTIPO.pixels(dimensoes.largura, dimensoes.altura));
  if (pedacos && png && !dadosDoPngConferem(pedacos, png)) throw logotipoInvalido(MENSAGENS_LOGOTIPO.ilegivel);
  try {
    const doc = await PDFDocument.create();
    const imagem = tipo === 'image/png' ? await doc.embedPng(conteudo) : await doc.embedJpg(conteudo);
    if (imagem.width !== dimensoes.largura || imagem.height !== dimensoes.altura) throw new Error('largura ou altura diferente do cabeçalho');
    await imagem.embed();
  } catch {
    throw logotipoInvalido(MENSAGENS_LOGOTIPO.ilegivel);
  }
  return { tipo, largura: dimensoes.largura, altura: dimensoes.altura, bytes: conteudo.length, sha256: createHash('sha256').update(conteudo).digest('hex'), conteudo };
}

/** O logotipo para o cabeçalho do PDF dos relatórios (null: a instituição não enviou). */
export async function lerLogotipo(db: Pick<TenantClient, 'institutionLogo'>): Promise<{ tipo: TipoLogotipo; conteudo: Uint8Array } | null> {
  const l = await db.institutionLogo.findUnique({ where: { id: 1 }, select: { mimeType: true, content: true } });
  return l ? { tipo: l.mimeType as TipoLogotipo, conteudo: l.content } : null;
}
