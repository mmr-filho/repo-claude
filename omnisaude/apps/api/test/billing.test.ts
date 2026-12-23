import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { constants, crc32, deflateRawSync } from 'node:zlib';
import { CNES_PENDENTE, competencia as competenciaOf } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { lerCid10 } from '../src/modules/atendimento/cid.service';
import { BPA_C_LINE, BPA_HEADER, BPA_I_LINE, controlField, lineWidth } from '../src/modules/billing/bpa-layout';
import { isFirstBusinessDay } from '../src/modules/billing/calendar';
import { readSigtapZip, SIGTAP_MAX_CELLS, SIGTAP_MAX_LAYOUT_BYTES, SIGTAP_MAX_LINES, SIGTAP_MAX_TABLE_BYTES, SIGTAP_MAX_TOTAL_BYTES } from '../src/modules/billing/sigtap-parser';
import { readZip, ZipError } from '../src/modules/billing/zip';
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
    expect(() => readZip(lixo, { maxTotal: 1999 })).toThrow(new ZipError('Arquivo ZIP inválido: passa de 1999 bytes descompactado'));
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
});

/** O caso da revisão (entrega 7): um zip honesto de uns 64 KB, com 64 MiB de quebras de linha nos procedimentos. */
function bombaDaRevisao(): Buffer {
  return makeZip({ 'tb_procedimento.txt': Buffer.alloc(64 * 1024 * 1024, 0x0a), 'tb_procedimento_layout.txt': 'Coluna,Tamanho,Inicio,Fim,Tipo\nCO_PROCEDIMENTO,10,1,10,VARCHAR2\n' });
}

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
    // A parte que declara mais do que tem continua lida, como antes: cada tabela até 64 MB, cada layout até 64 KB. Um
    // byte a mais, é recusada sem abrir o fluxo (estragado aqui: aberto, daria "invalid block type").
    expect(() => readSigtapZip(estragar(zip, k('tb_procedimento.txt')))).toThrow('invalid block type');
    expect(readSigtapZip(declarar(zip, k('tb_procedimento.txt'), SIGTAP_MAX_TABLE_BYTES))).toEqual(base());
    expect(() => readSigtapZip(estragar(declarar(zip, k('tb_procedimento.txt'), SIGTAP_MAX_TABLE_BYTES + 1), k('tb_procedimento.txt')))).toThrow(
      new ZipError('Arquivo ZIP inválido: tb_procedimento.txt passa de 67108864 bytes descompactado'),
    );
    expect(readSigtapZip(declarar(zip, k('rl_procedimento_cid_layout.txt'), SIGTAP_MAX_LAYOUT_BYTES))).toEqual(base());
    expect(() => readSigtapZip(estragar(declarar(zip, k('rl_procedimento_cid_layout.txt'), SIGTAP_MAX_LAYOUT_BYTES + 1), k('rl_procedimento_cid_layout.txt')))).toThrow(
      new ZipError('Arquivo ZIP inválido: rl_procedimento_cid_layout.txt passa de 65536 bytes descompactado'),
    );
    // A soma das partes lidas vai até 96 MB: a de procedimentos declarando 48 MB e a de CIDs, o que falta.
    const tamanho = (nome: string) => sigtapFiles()[nome]!.length;
    const outras = nomes.reduce((s, nome) => s + tamanho(nome), 0) - tamanho('tb_procedimento.txt') - tamanho('rl_procedimento_cid.txt');
    const metade = SIGTAP_MAX_TOTAL_BYTES / 2;
    const somando = (mais: number) => declarar(declarar(zip, k('tb_procedimento.txt'), metade), k('rl_procedimento_cid.txt'), SIGTAP_MAX_TOTAL_BYTES - metade - outras + mais);
    expect(readSigtapZip(somando(0))).toEqual(base());
    // Um byte a mais: a soma passa na última parte (estragada), recusada antes de abrir.
    expect(() => readSigtapZip(estragar(somando(1), nomes.length - 1))).toThrow(new ZipError('Arquivo ZIP inválido: passa de 100663296 bytes descompactado'));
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
    // O caso da revisão para na quebra 50.001, sem montar 64 milhões de linhas (o custo dele, no processo filho de
    // billing-sigtap-memoria.test.ts).
    expect(() => readSigtapZip(bombaDaRevisao())).toThrow(recusa.tb_procedimento);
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
    // Os 64 MiB de quebras de linha num zip de uns 64 KB derrubavam o processo (todas as instituições) em 4 s.
    const bomba = bombaDaRevisao();
    expect(bomba.length).toBeLessThan(128 * 1024);
    const recusa = 'tb_procedimento.txt passa de 50.000 linhas';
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
