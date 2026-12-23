import { crc32, deflateSync } from 'node:zlib';

/**
 * Imagens sintéticas para os testes do logotipo da instituição (docs/RELATORIOS.md, decisão 104): PNG e JPEG montados
 * byte a byte, sem biblioteca de imagem e sem arquivo de fora (a UNIRG ainda não mandou o logotipo dela).
 */

const ASSINATURA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Um pedaço do PNG: tamanho, tipo, dados e o CRC do tipo com os dados. */
export function pedacoPng(tipo: string, dados: Uint8Array = Buffer.alloc(0)): Buffer {
  const corpo = Buffer.concat([Buffer.from(tipo, 'latin1'), dados]);
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tamanho, corpo, crc]);
}

/** O IHDR: largura, altura, 8 bits por canal, o tipo de cor (2 RGB, 6 RGBA) e o entrelaçamento (0 ou 1, Adam7). */
export function ihdr(largura: number, altura: number, cor = 6, entrelacamento = 0): Buffer {
  const d = Buffer.alloc(13);
  d.writeUInt32BE(largura, 0);
  d.writeUInt32BE(altura, 4);
  d[8] = 8;
  d[9] = cor;
  d[12] = entrelacamento;
  return pedacoPng('IHDR', d);
}

/** As linhas da imagem com o byte do filtro (0) no começo de cada uma: RGBA, a metade esquerda azul e a direita transparente. */
function linhasRgba(largura: number, altura: number): Buffer {
  const linha = 1 + largura * 4;
  const b = Buffer.alloc(altura * linha);
  for (let y = 0; y < altura; y++)
    for (let x = 0; x < largura; x++) {
      const i = y * linha + 1 + x * 4;
      if (x < largura / 2) b.set([0x1d, 0x4e, 0xd8, 0xff], i);
    }
  return b;
}

/** Um PNG de verdade (RGBA, sem entrelaçamento), que o pdf-lib e o navegador abrem. */
export function pngSintetico(largura: number, altura: number): Buffer {
  return Buffer.concat([ASSINATURA_PNG, ihdr(largura, altura), pedacoPng('IDAT', deflateSync(linhasRgba(largura, altura))), pedacoPng('IEND')]);
}

/** Só a assinatura, o IHDR e o IEND: o cabeçalho de uma imagem de largura × altura, sem os dados (nada para abrir). */
export function pngComCabecalho(largura: number, altura: number): Buffer {
  return Buffer.concat([ASSINATURA_PNG, ihdr(largura, altura), pedacoPng('IEND')]);
}

/**
 * O IHDR de largura × altura (RGBA; `entrelacamento` 1: Adam7) com dados (IDAT) que descomprimem em `bytes` zeros,
 * quantos forem: no tamanho das linhas, uma imagem transparente; muito além, a bomba de descompressão.
 */
export function pngComDados(largura: number, altura: number, bytes: number, entrelacamento = 0): Buffer {
  return Buffer.concat([ASSINATURA_PNG, ihdr(largura, altura, 6, entrelacamento), pedacoPng('IDAT', deflateSync(Buffer.alloc(bytes), { level: 9 })), pedacoPng('IEND')]);
}

/** O PNG de 120 × 40 com um pedaço privado (que os leitores pulam) para ter exatamente `bytes` bytes. */
export function pngComTamanho(bytes: number): Buffer {
  const imagem = pngSintetico(120, 40);
  const iend = pedacoPng('IEND');
  const corpo = imagem.subarray(0, imagem.length - iend.length);
  return Buffer.concat([corpo, pedacoPng('prVt', Buffer.alloc(bytes - imagem.length - 12)), iend]);
}

/**
 * O PNG de 120 × 40 com pedaços a mais: `antes` entre o IHDR e o IDAT e `depois` entre o IDAT e o IEND; com
 * `iend: false`, o arquivo acaba sem o IEND.
 */
export function pngComPedacos(o: { antes?: Buffer[]; depois?: Buffer[]; iend?: boolean }): Buffer {
  const imagem = pngSintetico(120, 40);
  const fimDoIhdr = ASSINATURA_PNG.length + ihdr(120, 40).length;
  const iend = pedacoPng('IEND');
  return Buffer.concat([imagem.subarray(0, fimDoIhdr), ...(o.antes ?? []), imagem.subarray(fimDoIhdr, imagem.length - iend.length), ...(o.depois ?? []), ...(o.iend === false ? [] : [iend])]);
}

const u32 = (...valores: number[]) =>
  Buffer.concat(
    valores.map((v) => {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(v);
      return b;
    }),
  );

/**
 * Um APNG de um quadro: o PNG de 120 × 40 com o acTL (1 quadro), o fcTL de `quadro` × `quadro` pixels (o número na
 * sequência, a largura, a altura, x e y, o atraso de 1/1 s, o descarte e a mistura) e o fdAT com `dadosDoQuadro` zeros.
 */
export function apngSintetico(quadro: number, dadosDoQuadro: number): Buffer {
  const fcTL = Buffer.concat([u32(0, quadro, quadro, 0, 0), Buffer.from([0, 1, 0, 1, 0, 0])]);
  const fdAT = Buffer.concat([u32(1), deflateSync(Buffer.alloc(dadosDoQuadro), { level: 9 })]);
  return pngComPedacos({ depois: [pedacoPng('acTL', u32(1, 0)), pedacoPng('fcTL', fcTL), pedacoPng('fdAT', fdAT)] });
}

/**
 * O PNG de 120 × 40 que acaba, sem o IEND, num tEXt sem o byte nulo (que separa a palavra-chave do texto) e com o CRC
 * sem zeros (o dos pedaços ancilares não é conferido): do começo do texto ao fim do arquivo, nenhum byte nulo.
 */
export function pngComTextoSemNulo(): Buffer {
  const texto = Buffer.from('Comentario'.repeat(4), 'latin1');
  return Buffer.concat([pngComPedacos({ iend: false }), u32(texto.length), Buffer.from('tEXt', 'latin1'), texto, Buffer.from([0xff, 0xff, 0xff, 0xff])]);
}

/**
 * Um JPEG de 1 × 1 cinza (baseline), em bytes fixos: SOI, APP0 (JFIF), a tabela de quantização, o SOF, as duas tabelas
 * de Huffman de um código só, o SOS, o bloco (DC 0 e o fim do bloco: "00" e o preenchimento) e o EOI. `largura`,
 * `altura` e `sof` trocam só o cabeçalho (a imagem de outro tamanho não abre num visualizador; o PDF e a conferência só
 * leem o cabeçalho). `precisao`: os bits por amostra do SOF.
 */
export function jpegSintetico(o: { largura?: number; altura?: number; sof?: number; precisao?: number } = {}): Buffer {
  const { largura = 1, altura = 1, sof = 0xc0, precisao = 8 } = o;
  const segmento = (marcador: number, dados: number[]) => [0xff, marcador, ((dados.length + 2) >> 8) & 0xff, (dados.length + 2) & 0xff, ...dados];
  const huffman = (classe: number) => segmento(0xc4, [classe, 1, ...Array<number>(15).fill(0), 0x00]);
  return Buffer.from([
    0xff,
    0xd8,
    ...segmento(0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
    ...segmento(0xdb, [0x00, ...Array<number>(64).fill(1)]),
    ...segmento(sof, [precisao, (altura >> 8) & 0xff, altura & 0xff, (largura >> 8) & 0xff, largura & 0xff, 1, 1, 0x11, 0]),
    ...huffman(0x00),
    ...huffman(0x10),
    ...segmento(0xda, [1, 1, 0x00, 0, 63, 0]),
    0x3f,
    0xff,
    0xd9,
  ]);
}

/** Um segmento do JPEG: o marcador, o tamanho (2 bytes, que contam a si mesmos) e os dados. */
export const segmentoJpeg = (marcador: number, dados: Buffer) => Buffer.concat([Buffer.from([0xff, marcador, ((dados.length + 2) >> 8) & 0xff, (dados.length + 2) & 0xff]), dados]);

/** As marcas dos metadados de `jpegComMetadados`: nenhuma chega ao arquivo gravado nem ao PDF. */
export const MARCAS_DOS_METADADOS = [
  'GPS:-10.18,-48.33',
  'Artist=Fulana Inventada',
  'Serial=CAM-INVENTADA-0001',
  'Autoria XMP Inventada',
  'Perfil de cor inventado',
  'Photoshop inventado',
  'Comentario inventado',
  'Miniatura inventada',
  'DEPOIS-DO-EOI',
];

/**
 * O JPEG de `jpegSintetico` com o que uma foto traz além da imagem: o APP0 JFIF com uma miniatura de 19 × 1, o APP1 com
 * o EXIF (a localização, o autor e o número de série da câmera) e com o XMP, o APP2 com o perfil de cor, o APP13 do
 * Photoshop, o APP14 Adobe com 4 bytes a mais, o comentário (COM) e 200 KB depois do EOI. `limpo` é o arquivo que a
 * conferência grava: o da base com o APP14 Adobe nos 12 bytes dele, depois do JFIF (que fica sem a miniatura).
 */
export function jpegComMetadados(): { sujo: Buffer; limpo: Buffer } {
  const base = jpegSintetico();
  // O SOI e o APP0 JFIF da base (2 + 18 bytes) são trocados; o resto (as tabelas, o SOF, o SOS e o EOI) fica.
  const jfif = base.subarray(2 + 4, 2 + 4 + 12);
  const resto = base.subarray(2 + 18);
  const adobe = Buffer.from([...Buffer.from('Adobe', 'latin1'), 0x00, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const texto = (s: string) => Buffer.from(s, 'latin1');
  const sujo = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segmentoJpeg(0xe0, Buffer.concat([jfif, Buffer.from([19, 1]), texto('Miniatura inventada'.repeat(3))])),
    segmentoJpeg(0xe1, texto('Exif\0\0GPS:-10.18,-48.33;Artist=Fulana Inventada;Serial=CAM-INVENTADA-0001')),
    segmentoJpeg(0xe1, texto('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><dc:creator>Autoria XMP Inventada</dc:creator></x:xmpmeta>')),
    segmentoJpeg(0xe2, Buffer.concat([texto('ICC_PROFILE\0'), Buffer.from([1, 1]), texto('Perfil de cor inventado')])),
    segmentoJpeg(0xed, texto('Photoshop 3.0\0Photoshop inventado')),
    segmentoJpeg(0xee, Buffer.concat([adobe, texto('xxxx')])),
    segmentoJpeg(0xfe, texto('Comentario inventado')),
    resto,
    texto('DEPOIS-DO-EOI'.repeat(16_000)),
  ]);
  const limpo = Buffer.concat([base.subarray(0, 2 + 18), segmentoJpeg(0xee, adobe), resto]);
  return { sujo, limpo };
}

/**
 * Um JPEG progressivo de 8 × 16 cinza com reinício a cada bloco, em bytes fixos: SOI, DQT, SOF2, o DHT do DC, DRI, a
 * varredura do DC (os dois blocos, com o FF00 e o RST0 nos dados), o DHT do AC, a varredura do AC (com o RST0) e o
 * EOI. O libjpeg (Pillow, ImageMagick) e o image/jpeg do Go o abrem: 160 nas 8 linhas de cima e 112 nas de baixo.
 * `antes`: segmentos logo depois do SOI; `entre`: bytes entre os dados da primeira varredura e o DHT da segunda;
 * `preenchimento`: quantos 0xFF a mais antes de cada RST0 (a norma permite) e de cada FF00 dos dados (o libjpeg lê
 * como um 0xFF só; o Go recusa).
 */
export function jpegProgressivoSintetico(o: { antes?: Buffer[]; entre?: Buffer[]; preenchimento?: number } = {}): Buffer {
  const { antes = [], entre = [], preenchimento = 0 } = o;
  // O 0xFF de um FF00 ou de um RST0 dos dados, com o preenchimento antes.
  const ff = (segundo: number) => [...Array<number>(1 + preenchimento).fill(0xff), segundo];
  const huffman = (classe: number, simbolo: number) => segmentoJpeg(0xc4, Buffer.from([classe, 1, ...Array<number>(15).fill(0), simbolo]));
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...antes,
    segmentoJpeg(0xdb, Buffer.from([0x00, ...Array<number>(64).fill(1)])),
    segmentoJpeg(0xc2, Buffer.from([8, 0, 16, 0, 8, 1, 1, 0x11, 0])),
    // O DC tem um código só, "0", para a categoria 8 (a diferença de 128 a 255, ou de -255 a -128, em mais 8 bits).
    huffman(0x00, 8),
    segmentoJpeg(0xdd, Buffer.from([0, 1])),
    segmentoJpeg(0xda, Buffer.from([1, 1, 0x00, 0, 0, 0])),
    // O bloco de cima, "0" e +255 (11111111), completado com 1 até o fim do byte: 7F FF, e o FF vira FF00; o RST0, que
    // zera a previsão do DC; o de baixo, "0" e -128 (01111111): 3F FF00. O DC 255 dá 160 em cada pixel; o -128, 112.
    Buffer.from([0x7f, ...ff(0x00), ...ff(0xd0), 0x3f, ...ff(0x00)]),
    ...entre,
    // O AC tem um código só, "0", para o fim do bloco: cada bloco é "0" completado com 1 (7F), e o RST0 entre os dois.
    huffman(0x10, 0x00),
    segmentoJpeg(0xda, Buffer.from([1, 1, 0x00, 1, 63, 0])),
    Buffer.from([0x7f, ...ff(0xd0), 0x7f]),
    Buffer.from([0xff, 0xd9]),
  ]);
}
