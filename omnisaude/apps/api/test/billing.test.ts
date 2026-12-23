import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { constants, crc32, deflateRawSync } from 'node:zlib';
import { CNES_PENDENTE, competencia as competenciaOf } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { CargasDoProcesso, MSG_ENVIO_DO_TENANT } from '../src/core/raw-body';
import { lerCid10 } from '../src/modules/atendimento/cid.service';
import { BillingService } from '../src/modules/billing/billing.service';
import { BPA_C_LINE, BPA_HEADER, BPA_I_LINE, controlField, lineWidth } from '../src/modules/billing/bpa-layout';
import { isFirstBusinessDay } from '../src/modules/billing/calendar';
import {
  readSigtapZip,
  SIGTAP_MAX_CELLS,
  SIGTAP_MAX_LAYOUT_BYTES,
  SIGTAP_MAX_LINE_CHARS,
  SIGTAP_MAX_LINES,
  SIGTAP_MAX_TABLE_BYTES,
  SIGTAP_MAX_TOTAL_BYTES,
  SIGTAP_ZIP_MAX_BYTES,
} from '../src/modules/billing/sigtap-parser';
import { readZip, tamanhoLegivel, ZipError } from '../src/modules/billing/zip';
import { pgAvailable, startTestApp, type TestApp } from './harness';

const enabled = await pgAvailable();

/** Gera um zip (deflate) em memória, no mesmo formato do pacote do DATASUS (o texto em latin1, ou os bytes). */
function makeZip(files: Record<string, string | Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = typeof text === 'string' ? Buffer.from(text, 'latin1') : text;
    const compressed = deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'latin1');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, compressed);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const pad = (v: string, n: number) => v.padEnd(n, ' ').slice(0, n);
const num = (v: number | string, n: number) => String(v).padStart(n, '0');

const layoutProc = [
  'Coluna,Tamanho,Inicio,Fim,Tipo',
  'CO_PROCEDIMENTO,10,1,10,VARCHAR2',
  'NO_PROCEDIMENTO,250,11,260,VARCHAR2',
  'TP_COMPLEXIDADE,1,261,261,VARCHAR2',
  'TP_SEXO,1,262,262,VARCHAR2',
  'QT_MAXIMA_EXECUCAO,4,263,266,NUMBER',
  'QT_DIAS_PERMANENCIA,4,267,270,NUMBER',
  'QT_PONTOS,4,271,274,NUMBER',
  'VL_IDADE_MINIMA,4,275,278,NUMBER',
  'VL_IDADE_MAXIMA,4,279,282,NUMBER',
  'VL_SH,12,283,294,NUMBER',
  'VL_SA,12,295,306,NUMBER',
  'VL_SP,12,307,318,NUMBER',
  'DT_COMPETENCIA,6,319,324,VARCHAR2',
].join('\r\n');
const proc = (code: string, name: string, sex: string, max: number, minAge: number, maxAge: number, sa: number) =>
  code + pad(name, 250) + '1' + sex + num(max, 4) + num(0, 4) + num(0, 4) + num(minAge, 4) + num(maxAge, 4) + num(0, 12) + num(Math.round(sa * 100), 12) + num(0, 12) + '202611';
const layoutOcupacao = 'Coluna,Tamanho,Inicio,Fim,Tipo\r\nCO_PROCEDIMENTO,10,1,10,VARCHAR2\r\nCO_OCUPACAO,6,11,16,CHAR';
const layoutCid = 'Coluna,Tamanho,Inicio,Fim,Tipo\r\nCO_PROCEDIMENTO,10,1,10,VARCHAR2\r\nCO_CID,4,11,14,VARCHAR2\r\nST_PRINCIPAL,1,15,15,CHAR';
const layoutRegistro = 'Coluna,Tamanho,Inicio,Fim,Tipo\r\nCO_PROCEDIMENTO,10,1,10,VARCHAR2\r\nCO_REGISTRO,2,11,12,VARCHAR2\r\nDT_COMPETENCIA,6,13,18,VARCHAR2';

/** As partes do pacote da SIGTAP de dois procedimentos, na ordem do zip: cada tabela seguida do layout dela. */
function sigtapFiles(): Record<string, string> {
  return {
    'tb_procedimento.txt': [proc('0301060061', 'ATENDIMENTO DE URGÊNCIA EM ATENÇÃO ESPECIALIZADA', 'I', 1, 0, 9999, 11), proc('0211020036', 'ELETROCARDIOGRAMA', 'I', 1, 0, 9999, 5.15)].join('\r\n'),
    'tb_procedimento_layout.txt': layoutProc,
    'rl_procedimento_ocupacao.txt': ['0301060061225125', '0301060061225142', '0211020036225125'].join('\r\n'),
    'rl_procedimento_ocupacao_layout.txt': layoutOcupacao,
    'rl_procedimento_cid.txt': ['0301060061I10 S', '0301060061R51 N'].join('\r\n'),
    'rl_procedimento_cid_layout.txt': layoutCid,
    'rl_procedimento_registro.txt': ['030106006102202611', '021102003601202611', '021102003602202611'].join('\r\n'),
    'rl_procedimento_registro_layout.txt': layoutRegistro,
  };
}

function sigtapZip(): Buffer {
  return makeZip(sigtapFiles());
}

describe('calendário da SIGTAP', () => {
  it('reconhece o primeiro dia útil considerando feriados nacionais', () => {
    expect(isFirstBusinessDay(new Date('2026-11-03T12:00:00Z'))).toBe(true); // 02/11 é Finados
    expect(isFirstBusinessDay(new Date('2026-11-02T12:00:00Z'))).toBe(false);
    expect(isFirstBusinessDay(new Date('2026-08-03T12:00:00Z'))).toBe(true); // 01/08 é sábado
    expect(isFirstBusinessDay(new Date('2027-01-04T12:00:00Z'))).toBe(true); // 01/01 é feriado (sexta)
  });

  it('lê o zip gerado', () => {
    const entries = readZip(sigtapZip());
    expect(entries.map((e) => e.name)).toContain('tb_procedimento.txt');
  });
});

/** Onde começa, no diretório central, o registro da entrada `k`. */
function noCentral(zip: Buffer, k: number): number {
  let q = zip.readUInt32LE(zip.length - 22 + 16);
  for (let i = 0; i < k; i++) q += 46 + zip.readUInt16LE(q + 28) + zip.readUInt16LE(q + 30) + zip.readUInt16LE(q + 32);
  return q;
}

/** O zip com os campos do diretório central da entrada `k` trocados: o tamanho descompactado que ela declara. */
function declarar(zip: Buffer, k: number, tamanho: number): Buffer {
  const out = Buffer.from(zip);
  out.writeUInt32LE(tamanho, noCentral(out, k) + 24);
  return out;
}

/** O zip com o fluxo deflate da entrada `k` estragado: o primeiro bloco vira um de tipo inválido, que o zlib recusa. */
function estragar(zip: Buffer, k: number): Buffer {
  const out = Buffer.from(zip);
  const local = out.readUInt32LE(noCentral(out, k) + 42);
  out[local + 30 + out.readUInt16LE(local + 26) + out.readUInt16LE(local + 28)] = 0xff;
  return out;
}

/** Zip de uma entrada, com os bytes gravados como vêm (o fluxo deflate, ou o conteúdo guardado com o método 0). */
function umaEntrada(nome: string, dados: Buffer, tamanho: number, metodo = 8): Buffer {
  const nomeBuf = Buffer.from(nome, 'latin1');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(metodo, 8);
  local.writeUInt32LE(dados.length, 18);
  local.writeUInt32LE(tamanho, 22);
  local.writeUInt16LE(nomeBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(metodo, 10);
  central.writeUInt32LE(dados.length, 20);
  central.writeUInt32LE(tamanho, 24);
  central.writeUInt16LE(nomeBuf.length, 28);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(1, 8);
  fim.writeUInt16LE(1, 10);
  fim.writeUInt32LE(46 + nomeBuf.length, 12);
  fim.writeUInt32LE(30 + nomeBuf.length + dados.length, 16);
  return Buffer.concat([local, nomeBuf, dados, central, nomeBuf, fim]);
}

/** Um fluxo deflate só, com o cabeçalho local, e várias entradas do diretório central apontando para ele. */
function sobrepostas(fluxo: Buffer, entradas: { nome: string; tamanho: number }[]): Buffer {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(fluxo.length, 18);
  const diretorio = Buffer.concat(
    entradas.map(({ nome, tamanho }) => {
      const nomeBuf = Buffer.from(nome, 'latin1');
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(20, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(8, 10);
      central.writeUInt32LE(fluxo.length, 20);
      central.writeUInt32LE(tamanho, 24);
      central.writeUInt16LE(nomeBuf.length, 28);
      return Buffer.concat([central, nomeBuf]);
    }),
  );
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(entradas.length, 8);
  fim.writeUInt16LE(entradas.length, 10);
  fim.writeUInt32LE(diretorio.length, 12);
  fim.writeUInt32LE(30 + fluxo.length, 16);
  return Buffer.concat([local, fluxo, diretorio, fim]);
}

describe('leitor de zip da SIGTAP e da CID-10', () => {
  const texto = 'CO_PROCEDIMENTO;NO_PROCEDIMENTO;TP_COMPLEXIDADE\r\n'.repeat(100);
  const maior = 'Arquivo ZIP inválido: tb_procedimento.txt descompacta mais do que o tamanho declarado';

  it('a entrada que descompacta mais do que o diretório central declara é recusada no primeiro byte a mais, sem descompactar o resto', () => {
    const zip = makeZip({ 'tb_procedimento.txt': texto });
    expect(readZip(zip)[0]!.data.toString('latin1')).toBe(texto);
    // A que declara mais do que tem continua lida, como antes.
    expect(readZip(declarar(zip, 0, texto.length + 100))[0]!.data.length).toBe(texto.length);
    expect(() => readZip(declarar(zip, 0, texto.length - 1))).toThrow(new ZipError(maior));
    expect(() => readZip(umaEntrada('tb_procedimento.txt', Buffer.from(texto, 'latin1'), texto.length - 1, 0))).toThrow(new ZipError('Arquivo ZIP inválido: tb_procedimento.txt maior do que o tamanho declarado'));
    // O fluxo segue válido muito além do declarado e acaba em bytes inválidos: com o tamanho de verdade, o zlib chega a
    // eles; declarando 1.000 bytes, a leitura para antes e recusa pelo tamanho.
    const longo = Buffer.from(texto.repeat(20), 'latin1');
    const fluxo = Buffer.concat([deflateRawSync(longo, { finishFlush: constants.Z_SYNC_FLUSH }), Buffer.alloc(16, 0xff)]);
    expect(() => readZip(umaEntrada('tb_procedimento.txt', fluxo, longo.length))).toThrow('invalid block type');
    expect(() => readZip(umaEntrada('tb_procedimento.txt', fluxo, 1000))).toThrow(new ZipError(maior));
  });

  it('o teto da soma declarada recusa antes de descompactar; a carga da CID-10 usa o de 16 MB', () => {
    // A entrada declara 2.000 bytes e tem bytes inválidos: com o teto de 1.999, a recusa vem antes do zlib.
    const lixo = umaEntrada('a.txt', Buffer.alloc(16, 0xff), 2000);
    expect(() => readZip(lixo)).toThrow('invalid block type');
    expect(() => readZip(lixo, { maxTotal: 1999 })).toThrow(new ZipError('Arquivo ZIP inválido: os arquivos lidos do zip passam de 1.999 bytes descompactados'));
    const dois = makeZip({ 'a.txt': 'x'.repeat(1000), 'b.txt': 'y'.repeat(1000) });
    expect(readZip(dois, { maxTotal: 2000 }).map((e) => e.data.length)).toEqual([1000, 1000]);
    expect(() => readZip(dois, { maxTotal: 1999 })).toThrow(ZipError);

    const cid = makeZip({
      'CID10CSV/CID-10-CATEGORIAS.CSV': 'CAT;CLASSIF;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;\r\nA00;;Cólera;A00   Colera;;;\r\n',
      'CID10CSV/CID-10-SUBCATEGORIAS.CSV':
        'SUBCAT;CLASSIF;RESTRSEXO;CAUSAOBITO;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;\r\nA000;;;;Cólera devida a Vibrio cholerae 01, biótipo cholerae;A00.0 Colera dev Vibrio cholerae 01 biot cholerae;;;\r\n',
    });
    const mb = 1024 * 1024;
    const codigos = (zip: Buffer) => lerCid10(zip).map((l) => l.code);
    expect(codigos(cid)).toEqual(['A00', 'A000']);
    // As duas planilhas declarando 8 MB cada (os 16 MB do teto) são lidas; 8 MB e um byte, recusadas sem descompactar.
    expect(codigos(declarar(declarar(cid, 0, 8 * mb), 1, 8 * mb))).toEqual(['A00', 'A000']);
    expect(() => codigos(declarar(declarar(cid, 0, 8 * mb), 1, 8 * mb + 1))).toThrow('O arquivo não é a CID-10 do DATASUS: o zip não abriu');
  });

  it('a carga da CID-10 conta as quebras de linha nos bytes: a planilha só de quebras é recusada antes de virar texto', () => {
    const cabecalho = 'CAT;CLASSIF;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;\r\n';
    const sub = 'SUBCAT;CLASSIF;RESTRSEXO;CAUSAOBITO;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;\r\nA000;;;;Cólera;A00.0 Colera;;;\r\n';
    const cid = (categorias: string) => makeZip({ 'CID-10-CATEGORIAS.CSV': categorias, 'CID-10-SUBCATEGORIAS.CSV': sub });
    const codigos = (zip: Buffer) => lerCid10(zip).map((l) => l.code);
    // 100.000 quebras (o cabeçalho e 99.999 linhas repetidas, das quais vale a última) são lidas; uma a mais, recusada.
    const linha = 'A00;;Cólera;A00   Colera;;;\r\n';
    expect(codigos(cid(cabecalho + linha.repeat(99_999)))).toEqual(['A00', 'A000']);
    expect(() => codigos(cid(cabecalho + linha.repeat(100_000)))).toThrow('O arquivo não é a CID-10 do DATASUS: CID-10-CATEGORIAS.CSV passa de 100.000 linhas');
    // Quase 16 MB de quebras de linha cabem no teto do zip: a contagem recusa sem montar 16 milhões de linhas (antes,
    // mais de 400 MB para recusar no fim por falta de códigos).
    expect(() => codigos(cid(cabecalho + '\n'.repeat(16 * 1024 * 1024 - 4096)))).toThrow('CID-10-CATEGORIAS.CSV passa de 100.000 linhas');
  });

  it('a carga da CID-10 confere cada linha nos bytes (até 4.096): o campo entre aspas de quase 16 MB é recusado antes de virar texto', () => {
    const categorias = 'CAT;CLASSIF;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;\r\nA00;;Cólera;A00   Colera;;;\r\n';
    const cid = (subcategorias: Buffer | string) => makeZip({ 'CID-10-CATEGORIAS.CSV': categorias, 'CID-10-SUBCATEGORIAS.CSV': subcategorias });
    // O caso da revisão: um zip de uns 16 KB com o cabeçalho de quase 16 MB, num campo entre aspas. Antes, o campo era
    // montado letra a letra (16 milhões de pedaços de texto) e o processo caía com o heap de 512 MB da produção.
    const grande = Buffer.concat([Buffer.from('"'), Buffer.alloc(Math.floor(15.8 * 1024 * 1024), 'x'), Buffer.from('";SUBCAT;RESTRSEXO;DESCRICAO;DESCRABREV\n')]);
    const zip = cid(grande);
    expect(zip.length).toBeLessThan(32 * 1024);
    const cpu = process.cpuUsage();
    expect(() => lerCid10(zip)).toThrow('O arquivo não é a CID-10 do DATASUS: a linha 1 de CID-10-SUBCATEGORIAS.CSV passa de 4.096 caracteres');
    // Com quase 16 MB de ";" no lugar das aspas, também (antes, recusado só no fim, com uns 300 MB de heap).
    expect(() => lerCid10(cid(Buffer.concat([Buffer.alloc(Math.floor(15.8 * 1024 * 1024), ';'), Buffer.from('SUBCAT;RESTRSEXO;DESCRICAO;DESCRABREV\n')])))).toThrow(
      'a linha 1 de CID-10-SUBCATEGORIAS.CSV passa de 4.096 caracteres',
    );
    const { user, system } = process.cpuUsage(cpu);
    expect((user + system) / 1e6).toBeLessThan(2);
    // A linha conta com o \r: 4.096 bytes passam, 4.097 não; a última linha, sem quebra no fim, também é conferida.
    const cabecalho = 'SUBCAT;CLASSIF;RESTRSEXO;CAUSAOBITO;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;\r\n';
    const linha = (tamanho: number, fim: string) => {
      const inicio = 'A000;;;;"Cólera ';
      return inicio + 'x'.repeat(tamanho - inicio.length - '";A00.0 Colera;;;'.length - fim.length) + '";A00.0 Colera;;;' + fim;
    };
    expect(lerCid10(cid(cabecalho + linha(4096, '\r'))).map((l) => l.code)).toEqual(['A00', 'A000']);
    expect(() => lerCid10(cid(cabecalho + linha(4097, '\r')))).toThrow('a linha 2 de CID-10-SUBCATEGORIAS.CSV passa de 4.096 caracteres');
    expect(() => lerCid10(cid(cabecalho + linha(4096, '\r\n') + linha(4097, '')))).toThrow('a linha 3 de CID-10-SUBCATEGORIAS.CSV passa de 4.096 caracteres');
  });

  it('os campos entre aspas da CID-10 seguem lidos como antes: o ";" dentro das aspas e as aspas dobradas', () => {
    const zip = makeZip({
      'CID-10-CATEGORIAS.CSV': 'CAT;CLASSIF;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;\r\n"A00";;"Cólera; com ""aspas"" dentro";A00   Colera;;;\r\n',
      'CID-10-SUBCATEGORIAS.CSV': '"SUBCAT";CLASSIF;RESTRSEXO;CAUSAOBITO;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;\r\nA000;;"F";;Có"lera" devida;"A00.0 ""Colera"" dev";;;\r\n',
    });
    expect(lerCid10(zip)).toEqual([
      { code: 'A00', description: 'Cólera; com "aspas" dentro', shortDescription: 'Colera', category: true, sexRestriction: 'F' },
      { code: 'A000', description: 'Cólera devida', shortDescription: '"Colera" dev', category: false, sexRestriction: 'F' },
    ]);
  });

  it('com `select`, só as entradas escolhidas são abertas, cada uma com o teto do tamanho declarado dela', () => {
    // A entrada b.txt tem o fluxo estragado: lida, quebra o zip inteiro; deixada de fora, nem é aberta.
    const zip = estragar(makeZip({ 'a.txt': 'aaaa', 'b.txt': 'bbbb', 'c.txt': 'cccc' }), 1);
    expect(() => readZip(zip)).toThrow('invalid block type');
    const sem = (fora: string, teto: number) => (nome: string) => (nome === fora ? null : teto);
    expect(readZip(zip, { select: sem('b.txt', 4) }).map((e) => [e.name, e.data.toString('latin1')])).toEqual([
      ['a.txt', 'aaaa'],
      ['c.txt', 'cccc'],
    ]);
    // A que fica de fora não conta na soma, nem declarando 4 GB.
    expect(readZip(declarar(zip, 1, 0xffffffff), { select: sem('b.txt', 4), maxTotal: 8 })).toHaveLength(2);
    // Acima do teto dela, a entrada é recusada antes de descompactar (a mensagem é a do teto, e não a do fluxo
    // estragado).
    expect(() => readZip(estragar(zip, 0), { select: sem('b.txt', 3) })).toThrow(new ZipError('Arquivo ZIP inválido: a.txt passa de 3 bytes descompactado'));
  });

  it('as entradas lidas não dividem bytes: as sobrepostas são recusadas antes de descompactar qualquer uma, na SIGTAP e na CID-10', () => {
    // Um fluxo só, estragado no fim (descompactado, daria "corrompido"), sob várias entradas do diretório central.
    // Antes, cada entrada descompactava o fluxo inteiro: com blocos deflate vazios, que não geram saída, 65.535
    // entradas num zip de 10 MB travavam o processo da API por quase uma hora (a revisão da entrega 7).
    const fluxo = Buffer.concat([deflateRawSync(Buffer.from('x'.repeat(100)), { finishFlush: constants.Z_SYNC_FLUSH }), Buffer.alloc(16, 0xff)]);
    const duas = sobrepostas(fluxo, [
      { nome: 'a.txt', tamanho: 100 },
      { nome: 'b.txt', tamanho: 100 },
    ]);
    expect(() => readZip(duas)).toThrow(new ZipError('Arquivo ZIP inválido: b.txt divide os dados com a.txt'));
    // Só uma das duas lida: não divide nada com outra lida, e o fluxo é descompactado (e recusado como corrompido).
    expect(() => readZip(duas, { select: (nome) => (nome === 'a.txt' ? 100 : null) })).toThrow(new ZipError('Arquivo ZIP inválido: a.txt está corrompido (invalid block type)'));
    const muitas = sobrepostas(
      fluxo,
      Array.from({ length: 65_535 }, (_, i) => ({ nome: `CID-10-${i}.CSV`, tamanho: 100 })),
    );
    const cpu = process.cpuUsage();
    expect(() => readZip(muitas, { maxTotal: 16 * 1024 * 1024 })).toThrow('divide os dados com');
    expect(() => lerCid10(muitas)).toThrow('O arquivo não é a CID-10 do DATASUS: o zip não abriu');
    const { user, system } = process.cpuUsage(cpu);
    expect((user + system) / 1e6).toBeLessThan(2);
    // As oito partes da SIGTAP sobre o mesmo fluxo.
    const partes = Object.keys(sigtapFiles()).map((nome) => ({ nome, tamanho: 100 }));
    expect(() => readSigtapZip(sobrepostas(fluxo, partes))).toThrow(new ZipError('Arquivo ZIP inválido: tb_procedimento_layout.txt divide os dados com tb_procedimento.txt'));
  });

  it('o fluxo de cada entrada cabe no tamanho declarado: os blocos deflate vazios, que não geram saída, não passam', () => {
    // Blocos guardados vazios (5 bytes cada, nenhum byte de saída) antes do bloco final com os dados (8.192 bytes): o
    // teto do fluxo é o tamanho declarado + 1/8 + 1 KB, 10.240 bytes. O deflate de verdade cresce no máximo uns 0,03%.
    const dados = Buffer.alloc(8192, 0x61);
    const vazio = (n: number) => Buffer.concat(Array.from({ length: n }, () => Buffer.from([0x00, 0x00, 0x00, 0xff, 0xff])));
    // O bloco final guardado: o bit do último bloco, o tamanho (8.192) e o complemento dele, seguidos dos dados.
    const fluxo = (vazios: number) => Buffer.concat([vazio(vazios), Buffer.from([0x01, 0x00, 0x20, 0xff, 0xdf]), dados]);
    expect(fluxo(408).length).toBe(10_237);
    expect(readZip(umaEntrada('a.txt', fluxo(408), 8192))[0]!.data).toEqual(dados);
    expect(() => readZip(umaEntrada('a.txt', fluxo(409), 8192))).toThrow(new ZipError('Arquivo ZIP inválido: a.txt tem mais dados compactados do que o tamanho declarado comporta'));
    // 1 MiB de blocos vazios sob uma entrada que declara 0 byte: recusada antes do zlib.
    expect(() => readZip(umaEntrada('a.txt', vazio(209_715), 0))).toThrow(new ZipError('Arquivo ZIP inválido: a.txt tem mais dados compactados do que o tamanho declarado comporta'));
  });

  it('o nome da entrada nas mensagens: sem a pasta, sem caracteres de controle e com até 120 caracteres; os tamanhos em MB, KB ou bytes', () => {
    const tres = Buffer.from('abc');
    expect(() => readZip(umaEntrada('pasta\u0000/a\u0001b.csv', tres, 3, 99))).toThrow(new ZipError('Método de compressão não suportado (99) em a?b.csv'));
    expect(() => readZip(umaEntrada(`${'n'.repeat(200)}.csv`, tres, 3, 99))).toThrow(new ZipError(`Método de compressão não suportado (99) em ${'n'.repeat(120)}…`));
    expect([64 * 1024 * 1024, 24 * 1024 * 1024, 65_536, 1536, 1999, 1].map(tamanhoLegivel)).toEqual(['64 MB', '24 MB', '64 KB', '1.536 bytes', '1.999 bytes', '1 byte']);
  });
});

/**
 * O caso da revisão (entrega 7): um zip honesto de uns 64 KB, com 64 MiB de quebras de linha nos procedimentos (hoje,
 * acima do teto da parte, de 24 MiB); com `mb`, as quebras no tamanho dado.
 */
function bombaDaRevisao(mb = 64): Buffer {
  return makeZip({ 'tb_procedimento.txt': Buffer.alloc(mb * 1024 * 1024, 0x0a), 'tb_procedimento_layout.txt': 'Coluna,Tamanho,Inicio,Fim,Tipo\nCO_PROCEDIMENTO,10,1,10,VARCHAR2\n' });
}

const MB = 1024 * 1024;

describe('o teto da carga da SIGTAP (pacotes sintéticos)', () => {
  const base = () => readSigtapZip(sigtapZip());
  type Tabela = keyof typeof SIGTAP_MAX_LINES;

  it('lê só as partes que a carga usa, a primeira de cada nome: as outras nem são abertas, e o resultado é o de antes', () => {
    const pasta = 'TabelaUnificada_202611_v2611/';
    // As arestas do formato: quebras CRLF e LF, linhas em branco, código fora do formato ou da tabela, pares repetidos,
    // CBO e CID inválidos, CID em minúsculas, instrumento sem correspondência e nomes em maiúsculas numa pasta.
    const partes = {
      [pasta]: '',
      [`${pasta}LEIAME.TXT`]: 'Tabela Unificada sintética',
      [`${pasta}TB_PROCEDIMENTO.TXT`]:
        [
          proc('0301060061', 'ATENDIMENTO DE URGÊNCIA EM ATENÇÃO ESPECIALIZADA', 'I', 1, 0, 9999, 11),
          '',
          proc('03010600AB', 'CÓDIGO COM LETRAS', 'I', 1, 0, 9999, 1),
          proc('0211020036', 'ELETROCARDIOGRAMA', 'I', 1, 0, 9999, 5.15),
        ].join('\n') + '\r\n   \r\n',
      [`${pasta}tb_procedimento_layout.txt`]: layoutProc,
      [`${pasta}tb_descricao.txt`]: '0301060061DESCRIÇÃO SINTÉTICA',
      [`${pasta}rl_procedimento_ocupacao.txt`]: ['0301060061225125', '0301060061225142', '0301060061225125', '0211020036225125', '9999999999225125', '03010600612251', '0211020036 22512'].join('\r\n'),
      [`${pasta}rl_procedimento_ocupacao_layout.txt`]: layoutOcupacao,
      [`${pasta}rl_procedimento_cid.txt`]: ['0301060061I10 S', '0301060061i10 N', '0301060061R51 N', '0301060061R5  N', '0211020036r074S'].join('\n'),
      [`${pasta}rl_procedimento_cid_layout.txt`]: layoutCid,
      [`${pasta}rl_procedimento_registro.txt`]: ['030106006102202611', '021102003601202611', '021102003602202611', '021102003605202611', '021102003601202611', '999999999903202611'].join('\r\n'),
      [`${pasta}rl_procedimento_registro_layout.txt`]: layoutRegistro,
      'copia/tb_procedimento.txt': sigtapFiles()['tb_procedimento.txt']!,
      'copia/rl_procedimento_cid_layout.txt': layoutCid,
    };
    const limpo = makeZip(partes);
    // Com o fluxo estragado: as que a carga não lê (o leia-me, a descrição) e as segundas com o nome de uma parte lida.
    const nomes = Object.keys(partes);
    const estragadas = [`${pasta}LEIAME.TXT`, `${pasta}tb_descricao.txt`, 'copia/tb_procedimento.txt', 'copia/rl_procedimento_cid_layout.txt'];
    const zip = estragadas.reduce((z, nome) => estragar(z, nomes.indexOf(nome)), limpo);
    // Antes, a carga abria todas as partes do zip (readZip sem teto nem escolha) e recusava este pacote.
    expect(() => readZip(zip)).toThrow('invalid block type');
    const lido = readSigtapZip(zip);
    expect(lido).toEqual(readSigtapZip(limpo));
    const procedimento = (code: string, name: string, valueSa: number) => ({
      code,
      name,
      complexity: '1',
      sex: 'I',
      minAgeMonths: 0,
      maxAgeMonths: 9999,
      maxQuantity: 1,
      valueSh: 0,
      valueSa,
      valueSp: 0,
      competencia: '202611',
    });
    // O resultado de antes (readSigtapTables sobre todas as partes do zip limpo), conferido à mão.
    expect(lido).toEqual({
      competencia: '202611',
      procedures: [procedimento('0301060061', 'ATENDIMENTO DE URGÊNCIA EM ATENÇÃO ESPECIALIZADA', 11), procedimento('0211020036', 'ELETROCARDIOGRAMA', 5.15)],
      cbo: [
        { procedureCode: '0301060061', cbo: '225125' },
        { procedureCode: '0301060061', cbo: '225142' },
        { procedureCode: '0211020036', cbo: '225125' },
      ],
      cid: [
        { procedureCode: '0301060061', cid: 'I10' },
        { procedureCode: '0301060061', cid: 'R51' },
        { procedureCode: '0211020036', cid: 'R074' },
      ],
      instruments: new Map([
        ['0301060061', new Set(['BPA_I'])],
        ['0211020036', new Set(['BPA_C', 'BPA_I'])],
      ]),
    });
  });

  it('os tetos do tamanho declarado de cada parte lida e da soma recusam antes de descompactar', () => {
    const zip = sigtapZip();
    const nomes = Object.keys(sigtapFiles());
    const k = (nome: string) => nomes.indexOf(nome);
    // A parte que declara mais do que tem continua lida, como antes: a tabela de procedimentos até 24 MB, as outras até
    // 64 MB, cada layout até 64 KB. Um byte a mais, é recusada sem abrir o fluxo (estragado aqui: aberto, daria
    // "invalid block type").
    expect(() => readSigtapZip(estragar(zip, k('tb_procedimento.txt')))).toThrow('invalid block type');
    for (const [tabela, teto] of Object.entries(SIGTAP_MAX_TABLE_BYTES)) {
      const i = k(`${tabela}.txt`);
      expect(readSigtapZip(declarar(zip, i, teto))).toEqual(base());
      expect(() => readSigtapZip(estragar(declarar(zip, i, teto + 1), i))).toThrow(new ZipError(`Arquivo ZIP inválido: ${tabela}.txt passa de ${tamanhoLegivel(teto)} descompactado`));
    }
    expect(SIGTAP_MAX_TABLE_BYTES).toEqual({ tb_procedimento: 24 * MB, rl_procedimento_ocupacao: 64 * MB, rl_procedimento_cid: 64 * MB, rl_procedimento_registro: 64 * MB });
    expect(() => readSigtapZip(estragar(declarar(zip, k('tb_procedimento.txt'), 24 * MB + 1), k('tb_procedimento.txt')))).toThrow(new ZipError('Arquivo ZIP inválido: tb_procedimento.txt passa de 24 MB descompactado'));
    expect(readSigtapZip(declarar(zip, k('rl_procedimento_cid_layout.txt'), SIGTAP_MAX_LAYOUT_BYTES))).toEqual(base());
    expect(() => readSigtapZip(estragar(declarar(zip, k('rl_procedimento_cid_layout.txt'), SIGTAP_MAX_LAYOUT_BYTES + 1), k('rl_procedimento_cid_layout.txt')))).toThrow(
      new ZipError('Arquivo ZIP inválido: rl_procedimento_cid_layout.txt passa de 64 KB descompactado'),
    );
    // A soma das partes lidas vai até 96 MB: as de procedimentos e de ocupações declarando 24 MB cada, e a de CIDs, o
    // que falta.
    const tamanho = (nome: string) => sigtapFiles()[nome]!.length;
    const declaradas = ['tb_procedimento.txt', 'rl_procedimento_ocupacao.txt', 'rl_procedimento_cid.txt'];
    const outras = nomes.reduce((s, nome) => s + tamanho(nome), 0) - declaradas.reduce((s, nome) => s + tamanho(nome), 0);
    const somando = (mais: number) =>
      declarar(declarar(declarar(zip, k('tb_procedimento.txt'), 24 * MB), k('rl_procedimento_ocupacao.txt'), 24 * MB), k('rl_procedimento_cid.txt'), SIGTAP_MAX_TOTAL_BYTES - 48 * MB - outras + mais);
    expect(readSigtapZip(somando(0))).toEqual(base());
    // Um byte a mais: a soma passa na última parte (estragada), recusada antes de abrir.
    expect(() => readSigtapZip(estragar(somando(1), nomes.length - 1))).toThrow(new ZipError('Arquivo ZIP inválido: os arquivos lidos do zip passam de 96 MB descompactados'));
    // As partes que a carga não lê não contam na soma: o leia-me declarando 4 GB.
    expect(readSigtapZip(declarar(makeZip({ ...sigtapFiles(), 'LEIAME.TXT': 'x' }), nomes.length, 0xffffffff))).toEqual(base());
  });

  it('as linhas de cada tabela e do layout são contadas nos bytes, antes de virar texto: no teto, lidas; uma a mais, recusadas', () => {
    const recusa: Record<Tabela, string> = {
      tb_procedimento: 'tb_procedimento.txt passa de 50.000 linhas',
      rl_procedimento_ocupacao: 'rl_procedimento_ocupacao.txt passa de 800.000 linhas',
      rl_procedimento_cid: 'rl_procedimento_cid.txt passa de 1.500.000 linhas',
      rl_procedimento_registro: 'rl_procedimento_registro.txt passa de 200.000 linhas',
    };
    // A parte completada com linhas em branco até `total` linhas: a em branco também conta, e não muda o resultado.
    const ate = (texto: string, total: number) => texto + '\r\n'.repeat(total - texto.split('\r\n').length + 1);
    for (const [tabela, teto] of Object.entries(SIGTAP_MAX_LINES) as [Tabela, number][]) {
      const arquivo = `${tabela}.txt`;
      const noTeto = ate(sigtapFiles()[arquivo]!, teto);
      expect(readSigtapZip(makeZip({ ...sigtapFiles(), [arquivo]: noTeto }))).toEqual(base());
      // A linha a mais pode ser a última, sem a quebra no fim.
      expect(() => readSigtapZip(makeZip({ ...sigtapFiles(), [arquivo]: noTeto + ' ' }))).toThrow(recusa[tabela]);
    }
    const layout = ate(layoutProc, 1_000);
    expect(readSigtapZip(makeZip({ ...sigtapFiles(), 'tb_procedimento_layout.txt': layout }))).toEqual(base());
    expect(() => readSigtapZip(makeZip({ ...sigtapFiles(), 'tb_procedimento_layout.txt': layout + '\r\n' }))).toThrow('tb_procedimento_layout.txt passa de 1.000 linhas');
    // O caso da revisão (64 MiB de quebras) passa do teto da parte e é recusado sem descompactar; com 24 MiB (o teto),
    // para na quebra 50.001, sem montar 24 milhões de linhas (o custo dos dois, no processo filho de
    // billing-sigtap-memoria.test.ts).
    expect(() => readSigtapZip(bombaDaRevisao())).toThrow(new ZipError('Arquivo ZIP inválido: tb_procedimento.txt passa de 24 MB descompactado'));
    expect(() => readSigtapZip(bombaDaRevisao(24))).toThrow(recusa.tb_procedimento);
  });

  it('as linhas × colunas do layout de cada tabela vão até 8 milhões (cada linha vira um registro com todas as colunas)', () => {
    const linhas = SIGTAP_MAX_LINES.tb_procedimento;
    const colunas = SIGTAP_MAX_CELLS / linhas;
    // Os dois procedimentos e linhas em branco até o teto; o layout com colunas a mais, que a carga não usa.
    const texto = sigtapFiles()['tb_procedimento.txt']! + '\r\n'.repeat(linhas - 1);
    const layout = (n: number) => layoutProc + Array.from({ length: n - 13 }, (_, i) => `\r\nCOLUNA_${i},1,1,1,CHAR`).join('');
    const pacote = (n: number) => makeZip({ ...sigtapFiles(), 'tb_procedimento.txt': texto, 'tb_procedimento_layout.txt': layout(n) });
    expect(colunas).toBe(160);
    expect(readSigtapZip(pacote(colunas))).toEqual(base());
    expect(() => readSigtapZip(pacote(colunas + 1))).toThrow('tb_procedimento.txt tem linhas e colunas demais: 50.000 linhas × 161 colunas do layout passam de 8.000.000');
  });

  it('as colunas do layout ficam dentro da linha, e a soma das larguras e cada linha vão até 4.096 caracteres', () => {
    const ler = (partes: Record<string, string | Buffer>) => () => readSigtapZip(makeZip({ ...sigtapFiles(), ...partes }));
    expect(SIGTAP_MAX_LINE_CHARS).toBe(4096);
    // 999 colunas em branco sobrepostas sobre a linha: na revisão, 60 s de CPU com o laço de eventos parado (cada
    // coluna percorre a linha no trim). Agora, recusado antes de ler uma linha.
    const sobrepostas = layoutProc + Array.from({ length: 986 }, (_, i) => `\r\nX${i},4000,1,4000,CHAR`).join('');
    expect(ler({ 'tb_procedimento_layout.txt': sobrepostas })).toThrow('tb_procedimento_layout.txt tem colunas largas demais: a soma das larguras passa de 4.096 caracteres');
    // A soma no teto é lida (o layout real com uma coluna a mais, que a carga não usa, até 4.096).
    expect(ler({ 'tb_procedimento_layout.txt': `${layoutProc}\r\nX,${4096 - 324},1,${4096 - 324},CHAR` })()).toEqual(base());
    expect(ler({ 'tb_procedimento_layout.txt': `${layoutProc}\r\nX,${4097 - 324},1,${4097 - 324},CHAR` })).toThrow('a soma das larguras passa de 4.096 caracteres');
    // A coluna fora da linha: depois de 4.096, começando em 0, acabando antes de começar, ou sem posição inteira.
    for (const coluna of ['X,1,4097,4097,CHAR', 'X,1,0,1,CHAR', 'X,1,5,4,CHAR', 'X,1,1.5,2,CHAR', 'X,1,a,2,CHAR']) {
      expect(ler({ 'rl_procedimento_cid_layout.txt': `${layoutCid}\r\n${coluna}` })).toThrow('rl_procedimento_cid_layout.txt tem a coluna X fora da linha (início e fim de 1 a 4.096)');
    }
    // A linha: até 4.096 caracteres sem a quebra (em branco aqui, para não mudar o resultado), lida; um a mais,
    // recusada nos bytes, antes de virar texto, com quebra ou na última linha.
    const procs = sigtapFiles()['tb_procedimento.txt']!;
    expect(ler({ 'tb_procedimento.txt': `${procs}\r\n${' '.repeat(4096)}\r\n` })()).toEqual(base());
    expect(ler({ 'tb_procedimento.txt': `${procs}\r\n${' '.repeat(4097)}\r\n` })).toThrow('tb_procedimento.txt tem linha com mais de 4.096 caracteres');
    expect(ler({ 'tb_procedimento.txt': `${procs}\r\n${' '.repeat(4097)}` })).toThrow('tb_procedimento.txt tem linha com mais de 4.096 caracteres');
    // O nome de procedimento de 20 MiB (na revisão, 60 MiB gravados no banco e devolvidos inteiros em cada busca).
    expect(ler({ 'tb_procedimento.txt': `${procs}\r\n0301060118${'N'.repeat(20 * MB)}` })).toThrow('tb_procedimento.txt tem linha com mais de 4.096 caracteres');
    // O byte nulo, que o texto do Postgres não aceita.
    expect(ler({ 'rl_procedimento_cid.txt': '0301060061I10\u0000S' })).toThrow('rl_procedimento_cid.txt tem bytes nulos: não é um arquivo de texto');
  });

  it('o que o banco não guardaria fica de fora (CID, competência e números fora da coluna) ou recusa o pacote (procedimento repetido)', () => {
    const layoutCidDe = (largura: number) => `Coluna,Tamanho,Inicio,Fim,Tipo\r\nCO_PROCEDIMENTO,10,1,10,VARCHAR2\r\nCO_CID,${largura},11,${10 + largura},VARCHAR2`;
    const cids = (linhas: string[]) => readSigtapZip(makeZip({ ...sigtapFiles(), 'rl_procedimento_cid.txt': linhas.join('\r\n'), 'rl_procedimento_cid_layout.txt': layoutCidDe(5) })).cid;
    // O CID com 3 ou 4 letras ou algarismos (VARCHAR(4) no banco), em maiúsculas. Antes, 'ÿ12' virava 'Ÿ12' (fora do
    // latin1), 'ß10' virava 'SS10', e com a coluna larga passava o CID de 5 letras ou mais (o banco recusava a carga
    // inteira com 500, sem o ERRO no histórico).
    const linhas = ['\u00ff12', '\u00df10', '\u00b512', 'A0000', 'R5', 'I10.', 'r074', 'I10'].map((cid) => `0301060061${cid}`);
    expect(cids(linhas)).toEqual([
      { procedureCode: '0301060061', cid: 'R074' },
      { procedureCode: '0301060061', cid: 'I10' },
    ]);
    // A competência do procedimento com 6 algarismos (senão, vazia: na carga, vale a do pacote, a primeira válida); o
    // inteiro até o máximo do INTEGER e o valor até 9.999.999.999,99 (DECIMAL(12,2)): fora disso, 0.
    const layout = ['Coluna,Tamanho,Inicio,Fim,Tipo', 'CO_PROCEDIMENTO,10,1,10,VARCHAR2', 'QT_MAXIMA_EXECUCAO,10,11,20,NUMBER', 'VL_SA,13,21,33,NUMBER', 'DT_COMPETENCIA,8,34,41,VARCHAR2'].join('\r\n');
    const procs = ['0301060061' + '2147483648' + '1000000000000' + '20261299', '0211020036' + '2147483647' + '0999999999999' + '202612'].join('\r\n');
    const lido = readSigtapZip(makeZip({ ...sigtapFiles(), 'tb_procedimento.txt': procs, 'tb_procedimento_layout.txt': layout }));
    const vazio = { name: '', complexity: null, sex: 'I', minAgeMonths: 0, maxAgeMonths: 0, valueSh: 0, valueSp: 0 };
    expect(lido.procedures).toEqual([
      { ...vazio, code: '0301060061', maxQuantity: 0, valueSa: 0, competencia: '' },
      { ...vazio, code: '0211020036', maxQuantity: 2_147_483_647, valueSa: 9_999_999_999.99, competencia: '202612' },
    ]);
    expect(lido.competencia).toBe('202612');
    // O procedimento repetido (o código é a chave da tabela no banco: antes, 500 na gravação).
    const repetido = [sigtapFiles()['tb_procedimento.txt']!, proc('0301060061', 'OUTRO NOME', 'I', 1, 0, 9999, 1)].join('\r\n');
    expect(() => readSigtapZip(makeZip({ ...sigtapFiles(), 'tb_procedimento.txt': repetido }))).toThrow('tb_procedimento.txt repete o procedimento 0301060061');
  });
});

describe.runIf(enabled)('faturamento SUS', () => {
  let t: TestApp;
  let faturamento: string;
  let upaId: string;
  let server: Server;
  const comp = competenciaOf(new Date());
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const bomba = bombaDaRevisao();
    server = createServer((req, res) => {
      if (req.url === '/sigtap/TabelaUnificada_202611.zip') {
        res.writeHead(200, { 'content-type': 'application/zip' }).end(sigtapZip());
      } else if (req.url === '/sigtap/TabelaUnificada_209901.zip') {
        res.writeHead(200, { 'content-type': 'application/zip' }).end(bomba);
      } else if (req.url === '/sigtap/TabelaUnificada_209902.zip') {
        // Declara 60 MB e um byte e manda só o começo: a recusa é pelo cabeçalho, sem esperar o corpo.
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(SIGTAP_ZIP_MAX_BYTES + 1) }).write(Buffer.alloc(1024));
      } else if (req.url === '/sigtap/TabelaUnificada_209903.zip') {
        // Sem Content-Length (em pedaços): 61 pedaços de 1 MB, até a API desistir.
        res.writeHead(200, { 'content-type': 'application/zip' });
        const pedaco = Buffer.alloc(1024 * 1024);
        let enviados = 0;
        const enviar = () => {
          while (enviados < 61 && !res.destroyed) {
            enviados++;
            if (!res.write(pedaco)) return void res.once('drain', enviar);
          }
          if (!res.destroyed) res.end();
        };
        enviar();
      } else res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    t = await startTestApp('billing', { SIGTAP_ZIP_URL: `http://127.0.0.1:${port}/sigtap/TabelaUnificada_{competencia}.zip` });
    faturamento = await t.login('faturamento', 'UPA 24h Norte', 'FATURAMENTO');
    const me = await t.http().get('/api/auth/me').set(auth(faturamento)).expect(200);
    upaId = me.body.context.unitId;
  });
  afterAll(async () => {
    await t?.close();
    server?.closeAllConnections();
    server?.close();
  });

  it('só o faturamento acessa', async () => {
    const medica = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    await t.http().get(`/api/billing/production?competencia=${comp}`).set(auth(medica)).expect(403);
  });

  it('a crítica pré-glosa aponta CBO, CID e sexo incompatíveis', async () => {
    const res = await t.http().post('/api/billing/critique').set(auth(faturamento)).send({ competencia: comp }).expect(200);
    expect(res.body.total).toBe(6);
    expect(res.body.validated).toBe(3);
    expect(res.body.glosas).toBe(3);
    expect(res.body.byRule).toEqual({ CBO_INCOMPATIVEL: 1, CID_INCOMPATIVEL: 1, SEXO_INCOMPATIVEL: 1 });
    const list = await t.http().get(`/api/billing/production?competencia=${comp}&status=GLOSA_PREVISTA`).set(auth(faturamento)).expect(200);
    expect(list.body.items).toHaveLength(3);
    expect(list.body.items.find((i: { cbo: string }) => i.cbo === '422105').issues[0].rule).toBe('CBO_INCOMPATIVEL');
  });

  it('lançamento manual com idade e sexo fora da regra vira glosa prevista', async () => {
    const recepcao = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    const pedro = (await t.http().get('/api/patients?q=pedro henrique').set(auth(recepcao)).expect(200)).body[0];
    await t
      .http()
      .post('/api/billing/production')
      .set(auth(faturamento))
      .send({ procedureCode: '02.01.02.003-3', patientId: pedro.id, cbo: '223505', quantity: 1, performedAt: new Date().toISOString(), instrument: 'BPA_C', unitId: upaId })
      .expect(201);
    const res = await t.http().post('/api/billing/critique').set(auth(faturamento)).send({ competencia: comp, unitId: upaId }).expect(200);
    const rules = res.body.records.filter((r: { procedureCode: string }) => r.procedureCode === '0201020033').flatMap((r: { issues: { rule: string }[] }) => r.issues.map((i) => i.rule));
    expect(rules).toEqual(expect.arrayContaining(['SEXO_INCOMPATIVEL', 'IDADE_INCOMPATIVEL']));
  });

  it('exporta o BPA-I com layout de largura fixa e campo de controle', async () => {
    const res = await t.http().post('/api/billing/export/bpa').set(auth(faturamento)).send({ competencia: comp, unitId: upaId, instrument: 'BPA_I' }).expect(201);
    expect(res.body.lines).toBe(2);
    expect(res.body.controlField).toBe(
      controlField([
        { procedureCode: '0301060061', quantity: 1 },
        { procedureCode: '0301060061', quantity: 1 },
      ]),
    );
    const file = await t.http().get(`/api/billing/exports/${res.body.id}/download`).set(auth(faturamento)).buffer(true).expect(200);
    expect(file.headers['content-type']).toContain('ISO-8859-1');
    const lines = file.text.split('\r\n').filter(Boolean);
    expect(lines).toHaveLength(3);
    expect(lines[0]!.startsWith(`01#BPA#${comp}000002000001${res.body.controlField}`)).toBe(true);
    expect(lines[0]!.length).toBe(lineWidth(BPA_HEADER));
    expect(res.body.validation).toMatchObject({ ok: true, errors: 0 });
    for (const l of lines.slice(1)) {
      expect(l.length).toBe(350);
      expect(l.startsWith('039000036')).toBe(true);
      // Um só documento do paciente (CNS ou CPF) e situação de rua S/N/branco na última posição.
      const cns = l.slice(59, 74).trim();
      const cpf = l.slice(338, 349).trim();
      expect(cns && cpf).toBeFalsy();
      expect([' ', 'N', 'S']).toContain(l[349]);
    }
    const check = await t.http().get(`/api/billing/exports/${res.body.id}/validation`).set(auth(faturamento)).expect(200);
    expect(check.body).toMatchObject({ ok: true, records: { bpaI: 2, bpaC: 0 } });
    // Conferência de um arquivo externo: campo de controle adulterado.
    const tampered = file.text.replace(res.body.controlField, '1234');
    const bad = await t.http().post('/api/billing/bpa/validate').set(auth(faturamento)).set('content-type', 'text/plain').send(tampered).expect(200);
    expect(bad.body.ok).toBe(false);
    expect(bad.body.issues.some((i: { field?: string }) => i.field === 'cbc-smt-vrf')).toBe(true);
    // Já exportado: não sai de novo.
    await t.http().post('/api/billing/export/bpa').set(auth(faturamento)).send({ competencia: comp, unitId: upaId, instrument: 'BPA_I' }).expect(422);
    const exports = await t.http().get(`/api/billing/exports?competencia=${comp}`).set(auth(faturamento)).expect(200);
    expect(exports.body[0].fileName).toBe(`BPA_9000036_${comp}_BPA_I.txt`);
  });

  it('exporta o BPA-C consolidado', async () => {
    const res = await t.http().post('/api/billing/export/bpa').set(auth(faturamento)).send({ competencia: comp, unitId: upaId, instrument: 'BPA_C' }).expect(201);
    expect(res.body.lines).toBe(1);
    const e = await t.http().get(`/api/billing/exports/${res.body.id}/download`).set(auth(faturamento)).buffer(true).expect(200);
    const line = e.text.split('\r\n')[1]!;
    expect(line.length).toBe(lineWidth(BPA_C_LINE));
    expect(line.slice(0, 2)).toBe('02');
    expect(line).toContain('0301060118');
  });

  it('mostra o espelho das internações', async () => {
    const res = await t
      .http()
      .get(`/api/billing/aih-mirror?competencia=${competenciaOf(new Date(Date.now() - 2 * 86_400_000))}`)
      .set(auth(faturamento))
      .expect(200);
    expect(res.body.items.some((i: { patient: string; mainCid: string }) => i.patient === 'Francisco Souza Santos' && i.mainCid === 'J18')).toBe(true);
  });

  it('importa o pacote da SIGTAP por upload e por sincronização', async () => {
    const zip = sigtapZip();
    const up = await t.http().post('/api/billing/sigtap/import').set(auth(faturamento)).set('content-type', 'application/zip').send(zip).expect(201);
    expect(up.body).toMatchObject({ competencia: '202611', procedures: 2, cboLinks: 3, cidLinks: 2 });
    const procs = await t.http().get('/api/billing/sigtap/procedures?q=0211').set(auth(faturamento)).expect(200);
    expect(procs.body[0]).toMatchObject({ code: '0211020036', name: 'ELETROCARDIOGRAMA', instruments: ['BPA_C', 'BPA_I'] });
    const viaJson = await t
      .http()
      .post('/api/billing/sigtap/import')
      .set(auth(faturamento))
      .send({ fileBase64: zip.toString('base64') })
      .expect(201);
    expect(viaJson.body.procedures).toBe(2);
    const sync = await t.http().post('/api/billing/sigtap/sync').set(auth(faturamento)).send({ competencia: '202611' }).expect(201);
    expect(sync.body.procedures).toBe(2);
    await t.http().post('/api/billing/sigtap/sync').set(auth(faturamento)).send({ competencia: '202612' }).expect(502);
    await t.http().post('/api/billing/sigtap/import').set(auth(faturamento)).set('content-type', 'application/zip').send(Buffer.from('não é zip nenhum, só texto')).expect(422);
    const history = await t.http().get('/api/billing/sigtap/syncs').set(auth(faturamento)).expect(200);
    expect(history.body.some((s: { status: string }) => s.status === 'ERRO')).toBe(true);
    // Com a nova tabela, procedimentos que saíram dela viram glosa prevista.
    const res = await t.http().post('/api/billing/critique').set(auth(faturamento)).send({ competencia: comp }).expect(200);
    expect(res.body.byRule.PROCEDIMENTO_INEXISTENTE).toBeGreaterThan(0);
  });

  it('o pacote fora dos tetos é recusado como inválido, antes do banco: o caso da revisão, por upload e por sincronização', async () => {
    await t.http().post('/api/billing/sigtap/import').set(auth(faturamento)).set('content-type', 'application/zip').send(sigtapZip()).expect(201);
    // Os 64 MiB de quebras de linha num zip de uns 64 KB derrubavam o processo (todas as instituições) em 4 s. Agora,
    // passam do teto da parte (24 MB), sem descompactar; a resposta e o histórico, sem o "Arquivo ZIP inválido" do
    // leitor.
    const bomba = bombaDaRevisao();
    expect(bomba.length).toBeLessThan(128 * 1024);
    const recusa = 'tb_procedimento.txt passa de 24 MB descompactado';
    const up = await t.http().post('/api/billing/sigtap/import').set(auth(faturamento)).set('content-type', 'application/zip').send(bomba).expect(422);
    expect(up.body).toMatchObject({ code: 'SIGTAP_INVALIDA', message: `Pacote SIGTAP inválido: ${recusa}` });
    const sync = await t.http().post('/api/billing/sigtap/sync').set(auth(faturamento)).send({ competencia: '209901' }).expect(422);
    expect(sync.body).toMatchObject({ code: 'SIGTAP_INVALIDA', message: `Pacote SIGTAP inválido: ${recusa}` });
    const history = await t.http().get('/api/billing/sigtap/syncs').set(auth(faturamento)).expect(200);
    const recusados = history.body.filter((s: { error: string | null }) => s.error === recusa);
    expect(recusados.map((s: { source: string; status: string }) => [s.source, s.status])).toEqual([
      ['DATASUS', 'ERRO'],
      ['UPLOAD', 'ERRO'],
    ]);
    // A tabela carregada antes continua lá.
    const procs = await t.http().get('/api/billing/sigtap/procedures?q=0211').set(auth(faturamento)).expect(200);
    expect(procs.body[0]).toMatchObject({ code: '0211020036', name: 'ELETROCARDIOGRAMA', instruments: ['BPA_C', 'BPA_I'] });
  });

  it('a recusa com caractere de controle no nome da parte é 422 com o ERRO no histórico; a gravação que falha também fica com o ERRO', async () => {
    // O NUL na pasta da parte (na revisão: a mensagem com o NUL não entrava no histórico, e o 422 virava 500).
    const partes = Object.entries(sigtapFiles()).map(([nome, texto]) => [nome === 'tb_procedimento.txt' ? `a\u0000${'x'.repeat(2000)}/${nome}` : nome, texto]);
    const zip = declarar(makeZip(Object.fromEntries(partes)), 0, SIGTAP_MAX_TABLE_BYTES.tb_procedimento + 1);
    const recusa = 'tb_procedimento.txt passa de 24 MB descompactado';
    const tenants = t.app.get(TenantsService);
    const db = await tenants.client((await tenants.resolve(t.slug)).id);
    const recusas = () => db.sigtapSync.count({ where: { source: 'UPLOAD', status: 'ERRO', error: recusa } });
    const antes = await recusas();
    const up = await t.http().post('/api/billing/sigtap/import').set(auth(faturamento)).set('content-type', 'application/zip').send(zip).expect(422);
    expect(up.body).toMatchObject({ code: 'SIGTAP_INVALIDA', message: `Pacote SIGTAP inválido: ${recusa}` });
    expect(await recusas()).toBe(antes + 1);
    // A transação que falha (o banco caiu no meio da carga): a falha sobe como veio, e o histórico fica com o ERRO, sem
    // os caracteres de controle.
    const falha = new Proxy(db, { get: (alvo, chave) => (chave === '$transaction' ? () => Promise.reject(new Error('a conexão caiu\u0000 no meio')) : Reflect.get(alvo, chave)) });
    await expect(t.app.get(BillingService).loadSigtap(falha, sigtapZip(), 'UPLOAD')).rejects.toThrow('a conexão caiu');
    const erro = await db.sigtapSync.findFirst({ where: { error: { startsWith: 'Gravação falhou' } } });
    expect(erro).toMatchObject({ source: 'UPLOAD', status: 'ERRO', competencia: '202611', error: 'Gravação falhou: a conexão caiu  no meio' });
    // A tabela carregada antes continua lá.
    const procs = await t.http().get('/api/billing/sigtap/procedures?q=0211').set(auth(faturamento)).expect(200);
    expect(procs.body[0]).toMatchObject({ code: '0211020036', name: 'ELETROCARDIOGRAMA' });
  });

  it('a sincronização reserva a carga do processo, como o envio, e baixa só até 60 MB', async () => {
    const tenants = t.app.get(TenantsService);
    const tenantId = (await tenants.resolve(t.slug)).id;
    const db = await tenants.client(tenantId);
    const cargas = CargasDoProcesso.atual;
    // Com outra carga da instituição em andamento (um envio sendo recebido): 409, sem baixar, e o ERRO no histórico (a
    // tarefa mensal não falha calada).
    const soltar = cargas.reservar(tenantId);
    try {
      const ocupado = await t.http().post('/api/billing/sigtap/sync').set(auth(faturamento)).send({ competencia: '202611' }).expect(409);
      expect(ocupado.body).toMatchObject({ code: 'IMPORTACAO_SERVIDOR_OCUPADO', message: MSG_ENVIO_DO_TENANT });
    } finally {
      soltar();
    }
    expect(await db.sigtapSync.findFirst({ where: { error: `Não iniciada: ${MSG_ENVIO_DO_TENANT}` } })).toMatchObject({ source: 'DATASUS', status: 'ERRO', competencia: '202611' });
    // A reserva é solta no fim, com a carga feita ou não.
    const livre = () => expect([cargas.total, cargas.porTenant.get(tenantId)]).toEqual([0, undefined]);
    await t.http().post('/api/billing/sigtap/sync').set(auth(faturamento)).send({ competencia: '202611' }).expect(201);
    livre();
    await t.http().post('/api/billing/sigtap/sync').set(auth(faturamento)).send({ competencia: '209901' }).expect(422);
    livre();
    // O pacote acima de 60 MB: pelo Content-Length, antes de ler o corpo; sem ele, no pedaço que passa do teto.
    for (const competencia of ['209902', '209903']) {
      const grande = await t.http().post('/api/billing/sigtap/sync').set(auth(faturamento)).send({ competencia }).expect(502);
      expect(grande.body).toMatchObject({ code: 'SIGTAP_DOWNLOAD', message: `Não foi possível baixar a SIGTAP de ${competencia}: o pacote passa de 60 MB` });
      expect(await db.sigtapSync.findFirst({ where: { competencia }, orderBy: { startedAt: 'desc' } })).toMatchObject({ status: 'ERRO', error: 'Download falhou: o pacote passa de 60 MB' });
      livre();
    }
  });

  it('a unidade com o CNES pendente não gera o BPA (422 CNES_PENDENTE) até o número ser informado', async () => {
    const tenants = t.app.get(TenantsService);
    const db = await tenants.client((await tenants.resolve(t.slug)).id);
    // A unidade inicial da instituição criada sem o número do CNES.
    const pendente = await db.unit.create({ data: { name: 'UPA Provisória do Sul', type: 'UPA', cnes: CNES_PENDENTE, ibgeCode: '1709500' } });
    for (const instrument of ['BPA_I', 'BPA_C'] as const) {
      const res = await t.http().post('/api/billing/export/bpa').set(auth(faturamento)).send({ competencia: comp, unitId: pendente.id, instrument }).expect(422);
      expect(res.body).toMatchObject({
        code: 'CNES_PENDENTE',
        message: 'A unidade UPA Provisória do Sul está sem CNES: informe o número em Administração > Unidades ou importe do CNES.',
      });
    }
    expect(await db.billingExport.count({ where: { unitId: pendente.id } })).toBe(0);
    // Com o número informado, a trava sai: o que falta agora é a produção validada.
    await db.unit.update({ where: { id: pendente.id }, data: { cnes: '9000990' } });
    const depois = await t.http().post('/api/billing/export/bpa').set(auth(faturamento)).send({ competencia: comp, unitId: pendente.id, instrument: 'BPA_I' }).expect(422);
    expect(depois.body.code).toBe('SEM_PRODUCAO_VALIDADA');
  });
});
