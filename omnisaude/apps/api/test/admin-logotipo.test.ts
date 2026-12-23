import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { payloadMatches, type TenantClient } from '@omnisaude/database';
import { LOGOTIPO_RELATORIOS, MENSAGENS_LOGOTIPO, pedidoLogotipoSchema } from '@omnisaude/shared/relatorios';
import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AdminService } from '../src/modules/admin/admin.service';
import { conferirLogotipo, jpegLimpo } from '../src/modules/admin/logotipo';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import {
  apngSintetico,
  ihdr,
  jpegComMetadados,
  jpegProgressivoSintetico,
  jpegSintetico,
  MARCAS_DOS_METADADOS,
  pedacoPng,
  pngComCabecalho,
  pngComDados,
  pngComPedacos,
  pngComTamanho,
  pngComTextoSemNulo,
  pngSintetico,
  segmentoJpeg,
} from './helpers/imagens';
import { binario } from './helpers/relatorios';

/*
 * O logotipo da instituição no cabeçalho do PDF dos relatórios (PENDENCIAS-116; docs/RELATORIOS.md, decisão 104): a
 * conferência do arquivo (sem banco) e as rotas GET, PUT e DELETE /admin/logo com a trilha e o PDF exportado. Só
 * imagens sintéticas, montadas byte a byte (test/helpers/imagens.ts).
 */

const enabled = await pgAvailable();

const invalido = (message: string) => ({ code: 'LOGOTIPO_INVALIDO', message });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/**
 * Abre o PNG no pdf-lib numa thread à parte e diz se terminou (abrindo ou recusando) em `ms`; a que não termina é
 * encerrada no prazo, e o laço sem fim do pdf-lib não trava o teste.
 */
async function pdfLibTermina(png: Buffer, ms: number): Promise<boolean> {
  const codigo = [
    "const { parentPort, workerData } = require('node:worker_threads');",
    'const fim = () => parentPort.postMessage(true);',
    'require(workerData.pdfLib).PDFDocument.create().then((d) => d.embedPng(workerData.png)).then(fim, fim);',
  ].join('\n');
  const thread = new Worker(codigo, { eval: true, workerData: { pdfLib: createRequire(import.meta.url).resolve('pdf-lib'), png } });
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const prazo = setTimeout(() => resolve(false), ms);
      thread.once('message', () => {
        clearTimeout(prazo);
        resolve(true);
      });
      thread.once('error', (e) => {
        clearTimeout(prazo);
        reject(e);
      });
    });
  } finally {
    await thread.terminate();
  }
}

describe('conferirLogotipo: o arquivo pelo conteúdo, na ordem (tipo, tamanho, estrutura do PNG, pixels, dados, PDF)', () => {
  it('aceita o PNG e o JPEG de verdade e devolve os pixels do cabeçalho, o tamanho, o sha256 e o arquivo a gravar', async () => {
    const png = pngSintetico(120, 40);
    expect(await conferirLogotipo('image/png', png)).toEqual({ tipo: 'image/png', largura: 120, altura: 40, bytes: png.length, sha256: sha(png), conteudo: new Uint8Array(png) });
    // O JPEG só com o que a imagem usa sai igual.
    const jpeg = jpegSintetico();
    expect(await conferirLogotipo('image/jpeg', jpeg)).toEqual({ tipo: 'image/jpeg', largura: 1, altura: 1, bytes: jpeg.length, sha256: sha(jpeg), conteudo: new Uint8Array(jpeg) });
  });

  it('o JPEG é regravado só com o que a imagem usa: sem o EXIF, o XMP, o perfil de cor, o Photoshop, o comentário, a miniatura e o que vem depois do EOI', async () => {
    const { sujo, limpo } = jpegComMetadados();
    const c = await conferirLogotipo('image/jpeg', sujo);
    // O tamanho e o sha256 são os do arquivo limpo, o que vai para a tabela, a trilha e o PDF.
    expect(c).toEqual({ tipo: 'image/jpeg', largura: 1, altura: 1, bytes: limpo.length, sha256: sha(limpo), conteudo: new Uint8Array(limpo) });
    expect(sujo.length).toBeGreaterThan(200_000);
    expect(limpo.length).toBeLessThan(250);
    const gravado = Buffer.from(c.conteudo).toString('latin1');
    for (const marca of MARCAS_DOS_METADADOS) expect(gravado).not.toContain(marca);
    // O APP14 Adobe (como converter as cores) fica nos 12 bytes dele; o JFIF, sem a miniatura (16 bytes).
    expect(gravado).toContain('Adobe');
    expect(c.conteudo.subarray(2, 6)).toEqual(new Uint8Array([0xff, 0xe0, 0x00, 0x10]));
  });

  it('o JPEG malformado é recusado: sem o EOI, o segmento que sai do arquivo, o marcador de outro tipo de JPEG e o SOF repetido', async () => {
    const jpeg = jpegSintetico();
    const sof = segmentoJpeg(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]));
    const comSegmento = (segmento: Buffer) => Buffer.concat([jpeg.subarray(0, 20), segmento, jpeg.subarray(20)]);
    for (const ruim of [
      jpeg.subarray(0, jpeg.length - 2),
      Buffer.concat([jpeg.subarray(0, 20), Buffer.from([0xff, 0xe1, 0xff, 0xff, 0x00])]),
      comSegmento(segmentoJpeg(0xcc, Buffer.from([0, 0]))),
      comSegmento(segmentoJpeg(0xdf, Buffer.from([0]))),
      comSegmento(sof),
    ]) {
      await expect(conferirLogotipo('image/jpeg', ruim)).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
    }
    // Os bytes de preenchimento (0xFF) antes de um marcador são aceitos e saem do arquivo.
    const preenchido = Buffer.concat([jpeg.subarray(0, 20), Buffer.from([0xff, 0xff]), jpeg.subarray(20)]);
    expect((await conferirLogotipo('image/jpeg', preenchido)).conteudo).toEqual(new Uint8Array(jpeg));
  });

  it('o JPEG progressivo com reinício: as tabelas e as duas varreduras, com o FF00, o RST0 e o DHT entre elas, ficam como vieram; o que não é da imagem sai, também entre as varreduras', async () => {
    const jpeg = jpegProgressivoSintetico();
    // Já limpo, sai igual, byte a byte.
    expect(jpegLimpo(jpeg)).toEqual(new Uint8Array(jpeg));
    expect(await conferirLogotipo('image/jpeg', jpeg)).toEqual({ tipo: 'image/jpeg', largura: 8, altura: 16, bytes: jpeg.length, sha256: sha(jpeg), conteudo: new Uint8Array(jpeg) });
    // O EXIF e um comentário antes da primeira varredura; o preenchimento, o XMP e outro comentário entre as duas.
    const texto = (s: string) => Buffer.from(s, 'latin1');
    const sujo = jpegProgressivoSintetico({
      antes: [segmentoJpeg(0xe1, texto('Exif\0\0Artist=Fulana Inventada')), segmentoJpeg(0xfe, texto('Comentario inventado'))],
      entre: [Buffer.from([0xff, 0xff]), segmentoJpeg(0xe1, texto('http://ns.adobe.com/xap/1.0/\0Autoria XMP Inventada')), segmentoJpeg(0xfe, texto('Comentario inventado'))],
    });
    expect(jpegLimpo(sujo)).toEqual(new Uint8Array(jpeg));
    expect((await conferirLogotipo('image/jpeg', sujo)).conteudo).toEqual(new Uint8Array(jpeg));
    // Os 0xFF a mais dentro dos dados, antes do RST0 (o preenchimento, que a norma permite) e do FF00 (que o libjpeg lê
    // como um 0xFF só): aceitos e copiados como vieram, como o resto dos dados da imagem.
    const preenchido = jpegProgressivoSintetico({ preenchimento: 2 });
    expect(jpegLimpo(preenchido)).toEqual(new Uint8Array(preenchido));
    expect(await conferirLogotipo('image/jpeg', preenchido)).toMatchObject({ largura: 8, altura: 16, bytes: preenchido.length });
  });

  it('aceita o JPEG no meio de um buffer maior (o leitor de JPEG do pdf-lib lê o buffer desde o começo, sem o deslocamento)', async () => {
    const jpeg = jpegSintetico();
    const maior = new Uint8Array(jpeg.length + 16);
    maior.set(jpeg, 16);
    const vista = maior.subarray(16);
    // Direto no pdf-lib, a mesma vista não abre: o começo do buffer são os 16 zeros.
    await expect((await PDFDocument.create()).embedJpg(vista)).rejects.toThrow('SOI not found');
    expect(await conferirLogotipo('image/jpeg', vista)).toMatchObject({ largura: 1, altura: 1, bytes: jpeg.length });
  });

  it('recusa pela assinatura: o GIF, o PNG enviado como JPEG e o JPEG enviado como PNG', async () => {
    const gif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1');
    await expect(conferirLogotipo('image/png', gif)).rejects.toMatchObject(invalido('Envie um arquivo PNG ou JPEG.'));
    await expect(conferirLogotipo('image/jpeg', pngSintetico(120, 40))).rejects.toMatchObject(invalido('O arquivo é PNG, mas foi enviado como JPEG. Envie com o tipo do arquivo.'));
    await expect(conferirLogotipo('image/png', jpegSintetico())).rejects.toMatchObject(invalido('O arquivo é JPEG, mas foi enviado como PNG. Envie com o tipo do arquivo.'));
  });

  it('o tamanho: 307.200 bytes passam; 307.201 não, com o tamanho na mensagem', async () => {
    const limite = pngComTamanho(LOGOTIPO_RELATORIOS.bytes);
    expect(limite.length).toBe(307_200);
    expect(await conferirLogotipo('image/png', limite)).toMatchObject({ largura: 120, altura: 40, bytes: 307_200 });
    await expect(conferirLogotipo('image/png', pngComTamanho(307_201))).rejects.toMatchObject(invalido('O arquivo tem 301 KB; o limite é 300 KB.'));
  });

  it('os pixels pelo cabeçalho, sem abrir a imagem: 600 no lado maior passa; 601 e o IHDR de 4.000 × 4.000 sem dados, não', async () => {
    expect(await conferirLogotipo('image/png', pngSintetico(600, 600))).toMatchObject({ largura: 600, altura: 600 });
    await expect(conferirLogotipo('image/png', pngSintetico(1, 601))).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.pixels(1, 601)));
    // Só o cabeçalho, sem IDAT: a mensagem é a dos pixels, não a do arquivo ilegível (a imagem não chega a ser aberta).
    await expect(conferirLogotipo('image/png', pngComCabecalho(4000, 4000))).rejects.toMatchObject(invalido('A imagem tem 4.000 × 4.000 pixels; o limite é 600 pixels no lado maior. Reduza a imagem e envie de novo.'));
    await expect(conferirLogotipo('image/jpeg', jpegSintetico({ largura: 2000, altura: 800 }))).rejects.toMatchObject(
      invalido('A imagem tem 2.000 × 800 pixels; o limite é 600 pixels no lado maior. Reduza a imagem e envie de novo.'),
    );
  });

  it('a bomba de descompressão: 64 MB de dados num PNG de 600 × 600 que o pdf-lib sozinho abre; aqui, recusada', async () => {
    const bomba = pngComDados(600, 600, 64 * 1024 * 1024);
    expect(bomba.length).toBeLessThan(LOGOTIPO_RELATORIOS.bytes);
    const imagem = await (await PDFDocument.create()).embedPng(new Uint8Array(bomba));
    expect([imagem.width, imagem.height]).toEqual([600, 600]);
    await expect(conferirLogotipo('image/png', bomba)).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
    // Os dados no tamanho exato das linhas (600 × (1 + 600 × 4) bytes) passam.
    expect(await conferirLogotipo('image/png', pngComDados(600, 600, 600 * 2401))).toMatchObject({ largura: 600, altura: 600 });
  });

  it('o PNG entrelaçado (Adam7): os dados no tamanho das sete passadas passam; no tamanho sem entrelaçamento, não', async () => {
    // 10 × 10 RGBA: as sete passadas somam 18 + 10 + 13 + 27 + 42 + 105 + 205 = 420 bytes; sem entrelaçamento, 410.
    expect(await conferirLogotipo('image/png', pngComDados(10, 10, 420, 1))).toMatchObject({ largura: 10, altura: 10 });
    await expect(conferirLogotipo('image/png', pngComDados(10, 10, 410, 1))).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
  });

  it('a estrutura do PNG, que o leitor do pdf-lib não confere, antes de abrir a imagem: um IHDR só, a paleta de até 256 cores, sem a animação (APNG) e com o IEND no fim', async () => {
    const paleta = (bytes: number) => pedacoPng('PLTE', Buffer.alloc(bytes, 7));
    const apngQuadro = apngSintetico(2000, 16);
    const apngDados = apngSintetico(1, 64 * 1024 * 1024);
    const doisIhdr = pngComPedacos({ depois: [ihdr(700, 700)] });
    const paleta257 = pngComPedacos({ antes: [paleta(257 * 3)] });
    // O pdf-lib sozinho abre todos: o APNG de um quadro com a largura do IHDR (depois de abrir o quadro do fcTL, de
    // 2.000 × 2.000, e de descomprimir os 64 MB do fdAT), o de dois IHDR pelo último e a paleta de 257 cores.
    const largura = async (png: Buffer) => (await (await PDFDocument.create()).embedPng(new Uint8Array(png))).width;
    expect([await largura(apngQuadro), await largura(apngDados), await largura(doisIhdr), await largura(paleta257)]).toEqual([120, 120, 700, 120]);
    const abrir = vi.spyOn(PDFDocument.prototype, 'embedPng');
    try {
      for (const png of [
        apngQuadro,
        apngDados,
        doisIhdr,
        paleta257,
        pngComPedacos({ antes: [paleta(0)] }),
        pngComPedacos({ antes: [paleta(767)] }),
        pngComPedacos({ antes: [paleta(6), paleta(6)] }),
        // A paleta de 150 KB com 12.000 hIST (294 KB): o pdf-lib percorria a paleta a cada hIST, 18 s a cada PDF.
        pngComPedacos({ antes: [paleta(150_000), ...Array<Buffer>(12_000).fill(pedacoPng('hIST'))] }),
        pngComPedacos({ iend: false }),
        // Depois do anterior: se o IEND faltando passasse, este travaria o processo (o teste de baixo).
        pngComTextoSemNulo(),
      ])
        await expect(conferirLogotipo('image/png', png)).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
      // Recusados antes de o pdf-lib abrir o arquivo.
      expect(abrir).not.toHaveBeenCalled();
      // A paleta de 256 cores (a sugerida de uma imagem RGBA) passa.
      expect(await conferirLogotipo('image/png', pngComPedacos({ antes: [paleta(768)] }))).toMatchObject({ largura: 120, altura: 40 });
      expect(abrir).toHaveBeenCalledTimes(1);
    } finally {
      abrir.mockRestore();
    }
  });

  it('o PNG que acaba num tEXt sem o byte nulo e sem o IEND trava o pdf-lib, que procura o nulo sem parar; sem o tEXt, não', async () => {
    expect(await pdfLibTermina(pngComPedacos({ iend: false }), 10_000)).toBe(true);
    // Se uma versão nova do pdf-lib deixar de travar, este teste falha: é a hora de rever as regras de `pedacosPng`.
    expect(await pdfLibTermina(pngComTextoSemNulo(), 1_000)).toBe(false);
  });

  it('a assinatura certa e o resto quebrado: o PNG cortado, o CRC errado no IHDR, o JPEG sem SOF, o sem perda e o de 12 bits', async () => {
    const png = pngSintetico(120, 40);
    await expect(conferirLogotipo('image/png', png.subarray(0, 40))).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
    const crcErrado = Buffer.from(png);
    crcErrado[8 + 8 + 13] ^= 0xff; // o primeiro byte do CRC do IHDR
    await expect(conferirLogotipo('image/png', crcErrado)).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
    // O IHDR com profundidade que o tipo de cor não aceita (RGB com 4 bits).
    const ihdrRuim = Buffer.concat([png.subarray(0, 8), pedacoPng('IHDR', Buffer.from([0, 0, 0, 120, 0, 0, 0, 40, 4, 2, 0, 0, 0])), png.subarray(8 + ihdr(1, 1).length)]);
    await expect(conferirLogotipo('image/png', ihdrRuim)).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
    const semSof = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]);
    await expect(conferirLogotipo('image/jpeg', semSof)).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
    // O pdf-lib aceita o SOF3 (sem perda), que os leitores de PDF não abrem; aqui, recusado.
    expect((await (await PDFDocument.create()).embedJpg(new Uint8Array(jpegSintetico({ sof: 0xc3 })))).width).toBe(1);
    await expect(conferirLogotipo('image/jpeg', jpegSintetico({ sof: 0xc3 }))).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
    await expect(conferirLogotipo('image/jpeg', jpegSintetico({ precisao: 12 }))).rejects.toMatchObject(invalido(MENSAGENS_LOGOTIPO.ilegivel));
    // O progressivo (SOF2) passa.
    expect(await conferirLogotipo('image/jpeg', jpegSintetico({ sof: 0xc2 }))).toMatchObject({ largura: 1, altura: 1 });
  });

  it('o corpo do PUT: o tipo da lista e o base64 sem quebras, até 420.000 caracteres (mensagem do limite em KB)', () => {
    const ok = { tipo: 'image/png', conteudoBase64: pngSintetico(120, 40).toString('base64') };
    expect(pedidoLogotipoSchema.safeParse(ok).success).toBe(true);
    expect(pedidoLogotipoSchema.safeParse({ ...ok, tipo: 'image/gif' }).success).toBe(false);
    expect(pedidoLogotipoSchema.safeParse({ ...ok, conteudoBase64: `${ok.conteudoBase64.slice(0, 40)}\n${ok.conteudoBase64.slice(40)}` }).success).toBe(false);
    const grande = pedidoLogotipoSchema.safeParse({ ...ok, conteudoBase64: 'A'.repeat(420_004) });
    expect(grande.success ? null : grande.error.issues[0]?.message).toBe('O arquivo passa de 300 KB, o limite.');
    // O arquivo pouco acima do limite passa pela validação e recebe, na conferência, a mensagem com o tamanho dele.
    expect(pedidoLogotipoSchema.safeParse({ ...ok, conteudoBase64: pngComTamanho(307_201).toString('base64') }).success).toBe(true);
  });
});

/** Os logotipos desenhados em cada página do PDF: a referência e os pixels do XObject `Logotipo` (null: sem logotipo). */
async function logotiposDoPdf(arquivo: Buffer) {
  const pdf = await PDFDocument.load(arquivo);
  return pdf.getPages().map((pagina) => {
    const xobjetos = pagina.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    const ref = xobjetos?.get(PDFName.of('Logotipo'));
    if (!(ref instanceof PDFRef)) return null;
    const imagem = pdf.context.lookup(ref);
    if (!(imagem instanceof PDFRawStream)) throw new Error('o Logotipo da página não é uma imagem');
    const n = (chave: string) => imagem.dict.lookup(PDFName.of(chave), PDFNumber).asNumber();
    return { ref: ref.toString(), largura: n('Width'), altura: n('Height') };
  });
}

describe.runIf(enabled)('/admin/logo: GET, PUT e DELETE com parametros.gerir, a trilha e o PDF dos relatórios', () => {
  let t: TestApp;
  let db: TenantClient;
  let gestora: string;
  let recepcao: string;
  let gestoraId: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const pedido = (tipo: string, conteudo: Buffer) => ({ tipo, conteudoBase64: conteudo.toString('base64') });
  const trilha = (acao: string) => db.auditEntry.findMany({ where: { action: `instituicao.logotipo.${acao}` }, orderBy: { seq: 'asc' } });
  /** Uma página de agendamentos da UBS Centro (sem dados: o PDF sai só com o cabeçalho e o aviso). */
  const exportarPdf = () =>
    t
      .http()
      .post('/api/relatorios/exportar')
      .set(auth(gestora))
      .send({ especificacao: { v: 1, fonte: 'agendamentos', colunas: [{ campo: 'data_agendada' }, { campo: 'paciente' }], periodo: { tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-14' } }, formato: 'pdf' })
      .buffer(true)
      .parse(binario)
      .expect(200);

  beforeAll(async () => {
    t = await startTestApp('adminlogo');
    const tenants = t.app.get(TenantsService);
    db = await tenants.client((await tenants.resolve(t.slug)).id);
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    gestoraId = (await db.user.findFirstOrThrow({ where: { name: 'Íris Campos Gestora' }, select: { id: true } })).id;
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('sem logotipo, o GET responde null; sem parametros.gerir (a recepção), 403 no GET, no PUT e no DELETE', async () => {
    expect((await t.http().get('/api/admin/logo').set(auth(gestora)).expect(200)).body).toEqual({ logotipo: null });
    await t.http().get('/api/admin/logo').set(auth(recepcao)).expect(403);
    await t
      .http()
      .put('/api/admin/logo')
      .set(auth(recepcao))
      .send(pedido('image/png', pngSintetico(120, 40)))
      .expect(403);
    await t.http().delete('/api/admin/logo').set(auth(recepcao)).expect(403);
    expect(await db.institutionLogo.count()).toBe(0);
  });

  it('a trilha falha: nada é gravado (o logotipo e a trilha na mesma transação)', async () => {
    const falha = vi.spyOn(AdminService.prototype as unknown as { audit: (...a: unknown[]) => Promise<unknown> }, 'audit').mockRejectedValueOnce(new Error('trilha indisponível'));
    try {
      await t
        .http()
        .put('/api/admin/logo')
        .set(auth(gestora))
        .send(pedido('image/png', pngSintetico(120, 40)))
        .expect(500);
      expect(falha).toHaveBeenCalledTimes(1);
    } finally {
      falha.mockRestore();
    }
    expect(await db.institutionLogo.count()).toBe(0);
    expect(await trilha('salvar')).toHaveLength(0);
  });

  it('o PUT grava o PNG conferido e o GET devolve o mesmo arquivo, com os pixels, o tamanho, o sha256, quando e quem; a trilha guarda o resumo, nunca o conteúdo', async () => {
    const png = pngSintetico(120, 40);
    const resumo = { tipo: 'image/png', largura: 120, altura: 40, bytes: png.length, sha256: sha(png) };
    const salvo = (await t.http().put('/api/admin/logo').set(auth(gestora)).send(pedido('image/png', png)).expect(200)).body;
    expect(salvo.logotipo).toEqual({ ...resumo, atualizadoEm: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), atualizadoPor: { id: gestoraId, nome: 'Íris Campos Gestora' }, conteudoBase64: png.toString('base64') });
    expect((await t.http().get('/api/admin/logo').set(auth(gestora)).expect(200)).body).toEqual(salvo);
    const linha = await db.institutionLogo.findUniqueOrThrow({ where: { id: 1 } });
    expect(linha).toMatchObject({ mimeType: 'image/png', width: 120, height: 40, sha256: sha(png), updatedBy: gestoraId });
    expect(Buffer.from(linha.content).equals(png)).toBe(true);
    const [entrada, ...outras] = await trilha('salvar');
    expect(outras).toHaveLength(0);
    expect(entrada).toMatchObject({ entityType: 'InstitutionLogo', userId: gestoraId, role: 'GESTOR' });
    expect(payloadMatches(resumo, entrada!.payloadHash)).toBe(true);
    expect(payloadMatches({ ...resumo, conteudoBase64: png.toString('base64') }, entrada!.payloadHash)).toBe(false);
  });

  it('o PDF dos relatórios sai com o logotipo em toda página (o mesmo XObject, nos pixels do arquivo)', async () => {
    const logos = await logotiposDoPdf((await exportarPdf()).body);
    expect(logos.length).toBeGreaterThanOrEqual(1);
    expect(logos.every((l) => l?.largura === 120 && l.altura === 40 && l.ref === logos[0]?.ref)).toBe(true);
  });

  it('o arquivo inválido: 400 LOGOTIPO_INVALIDO com a mensagem, sem mexer no gravado nem na trilha; o corpo fora do formato: 400 VALIDACAO', async () => {
    const antes = (await trilha('salvar')).length;
    const r = await t
      .http()
      .put('/api/admin/logo')
      .set(auth(gestora))
      .send(pedido('image/png', pngComCabecalho(4000, 4000)))
      .expect(400);
    expect(r.body).toMatchObject(invalido(MENSAGENS_LOGOTIPO.pixels(4000, 4000)));
    const enviadoComoJpeg = await t
      .http()
      .put('/api/admin/logo')
      .set(auth(gestora))
      .send(pedido('image/jpeg', pngSintetico(10, 10)))
      .expect(400);
    expect(enviadoComoJpeg.body).toMatchObject(invalido(MENSAGENS_LOGOTIPO.tipoTrocado('image/png', 'image/jpeg')));
    const gif = await t.http().put('/api/admin/logo').set(auth(gestora)).send({ tipo: 'image/gif', conteudoBase64: 'R0lGODlhAQABAAAAADs=' }).expect(400);
    expect(gif.body.code).toBe('VALIDACAO');
    expect((await db.institutionLogo.findUniqueOrThrow({ where: { id: 1 } })).width).toBe(120);
    expect(await trilha('salvar')).toHaveLength(antes);
  });

  it('o PUT troca o logotipo (a linha única): o JPEG no lugar do PNG, gravado e levado ao PDF sem os metadados da foto', async () => {
    const { sujo, limpo } = jpegComMetadados();
    const resumo = { tipo: 'image/jpeg', largura: 1, altura: 1, bytes: limpo.length, sha256: sha(limpo) };
    const r = (await t.http().put('/api/admin/logo').set(auth(gestora)).send(pedido('image/jpeg', sujo)).expect(200)).body;
    expect(r.logotipo).toMatchObject({ ...resumo, conteudoBase64: limpo.toString('base64') });
    expect(await db.institutionLogo.count()).toBe(1);
    expect(Buffer.from((await db.institutionLogo.findUniqueOrThrow({ where: { id: 1 } })).content).equals(limpo)).toBe(true);
    const salvos = await trilha('salvar');
    expect(salvos).toHaveLength(2);
    expect(payloadMatches(resumo, salvos[1]!.payloadHash)).toBe(true);
    const pdf = (await exportarPdf()).body as Buffer;
    expect((await logotiposDoPdf(pdf))[0]).toMatchObject({ largura: 1, altura: 1 });
    // O JPEG vai cru para o PDF (DCTDecode): o arquivo limpo está nele, e nenhuma das marcas dos metadados.
    expect(pdf.includes(limpo)).toBe(true);
    for (const marca of MARCAS_DOS_METADADOS) expect(pdf.toString('latin1')).not.toContain(marca);
  });

  it('o DELETE tira o logotipo e registra a trilha uma vez; repetir responde o mesmo, sem trilha nova; o PDF volta a sair sem a imagem', async () => {
    const jpeg = jpegComMetadados().limpo;
    expect((await t.http().delete('/api/admin/logo').set(auth(gestora)).expect(200)).body).toEqual({ logotipo: null });
    expect((await t.http().get('/api/admin/logo').set(auth(gestora)).expect(200)).body).toEqual({ logotipo: null });
    expect(await db.institutionLogo.count()).toBe(0);
    expect((await t.http().delete('/api/admin/logo').set(auth(gestora)).expect(200)).body).toEqual({ logotipo: null });
    const remocoes = await trilha('remover');
    expect(remocoes).toHaveLength(1);
    expect(remocoes[0]).toMatchObject({ entityType: 'InstitutionLogo', userId: gestoraId });
    expect(payloadMatches({ tipo: 'image/jpeg', largura: 1, altura: 1, bytes: jpeg.length, sha256: sha(jpeg) }, remocoes[0]!.payloadHash)).toBe(true);
    expect(await logotiposDoPdf((await exportarPdf()).body)).toEqual([null]);
  });
});
