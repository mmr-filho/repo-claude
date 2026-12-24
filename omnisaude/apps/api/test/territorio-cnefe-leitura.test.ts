import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { atalhos } from '../../../vitest.atalhos';
import { lerCnefe, MAX_ID_CNEFE, MAX_MUNICIPIOS_CNEFE, type EnderecoCnefe } from '../src/modules/territorio/leitor-malha';

/**
 * Leitura do CSV do CNEFE (a base de endereços do IBGE, territorio/leitor-malha.ts). Nos bytes, antes de virar texto:
 * o CSV até 40 MB, cada linha até 4.096 bytes, até 250.000 linhas e nenhum caractere de controle; no cabeçalho, até 100
 * colunas. A leitura vai linha a linha (percorrerCnefe): a linha com nível fora de 0 a 9 ou com código de mais de 40
 * caracteres fica de fora, e o código do município fora dos 7 algarismos ou mais de 100 municípios recusam o arquivo.
 * A leitura por linha dá os mesmos valores que a leitura do texto inteiro (a da entrega 7), fixados nos casos de borda.
 * A memória é medida num processo filho com --max-old-space-size=512 (o heap da produção), que chama a prévia e a
 * aplicação do serviço da importação (importacao.service.ts) com um banco falso: o pico de cada uma é o maior heap
 * usado logo antes de uma coleta (o que o GCProfiler do V8 registra) ou no fim dela, menos a base do filho. Dados
 * sintéticos (códigos e endereços inventados).
 */

const RAIZ = resolve(__dirname, '../../..');
/** O serviço da importação do território, que lê o CNEFE com o leitor de leitor-malha.ts. */
const SERVICO = join(RAIZ, 'apps/api/src/modules/territorio/importacao.service');

const CABECALHO =
  'COD_UNICO_ENDERECO;COD_UF;COD_MUNICIPIO;COD_DISTRITO;COD_SUBDISTRITO;COD_SETOR;NUM_QUADRA;NUM_FACE;CEP;DSC_LOCALIDADE;NOM_TIPO_SEGLOGR;NOM_TITULO_SEGLOGR;NOM_SEGLOGR;NUM_ENDERECO;DSC_MODIFICADOR;NOM_COMP_ELEM1;VAL_COMP_ELEM1;NOM_COMP_ELEM2;VAL_COMP_ELEM2;NOM_COMP_ELEM3;VAL_COMP_ELEM3;NOM_COMP_ELEM4;VAL_COMP_ELEM4;NOM_COMP_ELEM5;VAL_COMP_ELEM5;LATITUDE;LONGITUDE;NV_GEO_COORD;COD_ESPECIE;DSC_ESTABELECIMENTO;COD_INDICADOR_ESTAB_ENDERECO;COD_INDICADOR_CONST_ENDERECO;COD_INDICADOR_FINALIDADE_CONST;COD_TIPO_ESPECI';

/** Uma linha do CNEFE com os valores dados (o resto como no arquivo do IBGE). */
function linha(v: { id: string; mun?: string; rua?: string; num?: string; lat?: string; nivel?: string; estabelecimento?: string; extras?: string[] }) {
  return [
    v.id,
    '17',
    v.mun ?? '1709500',
    '170950005',
    '17095000500',
    '170950005000001P',
    '001',
    '001',
    '77400000',
    'SETOR CENTRAL',
    'AVENIDA',
    '',
    v.rua ?? 'GOIAS',
    v.num ?? '1500',
    '',
    ...Array<string>(10).fill(''),
    v.lat ?? '-11.729800',
    '-49.068600',
    v.nivel ?? '1',
    '1',
    v.estabelecimento ?? '',
    '',
    '',
    '',
    '1',
    ...(v.extras ?? []),
  ].join(';');
}

/** O CSV com o cabeçalho e as linhas dadas, em CRLF. */
const csvDe = (linhas: string[]) => Buffer.from([CABECALHO, ...linhas].join('\r\n') + '\r\n');
const zipDe = (csv: Buffer) => Buffer.from(zipSync({ '1709500_GURUPI.csv': csv }));

describe('CNEFE: a leitura do CSV', () => {
  it('lê como antes: aspas com ";" e aspas dobradas, CRLF, marca do UTF-8, linha repetida e linha sem coordenada; o zip também', () => {
    const csv = [CABECALHO, linha({ id: '11' }), linha({ id: '11', rua: 'OUTRA' }), linha({ id: '12', lat: '' }), linha({ id: '13', rua: '"PARA ""NOVA""; CENTRO"', num: '"7"' }), ''].join('\r\n');
    const esperado = {
      municipios: ['1709500'],
      ignorados: 1,
      enderecos: [
        { externalId: '11', street: 'AVENIDA GOIAS', number: '1500', latitude: -11.7298, longitude: -49.0686, level: 1 },
        { externalId: '13', street: 'AVENIDA PARA "NOVA"; CENTRO', number: '7' },
      ],
    };
    const doCsv = lerCnefe('1709500_GURUPI.csv', Buffer.from('\ufeff' + csv));
    expect(doCsv).toMatchObject(esperado);
    expect(doCsv.enderecos).toHaveLength(2);
    expect(lerCnefe('1709500_GURUPI.zip', Buffer.from(zipSync({ '1709500_GURUPI.csv': Buffer.from(csv) })))).toEqual(doCsv);
  });

  it('a linha de 4.096 bytes passa (o CR do fim não conta); a de 4.097 é recusada com o número da linha, antes de virar texto', () => {
    // O nome do estabelecimento com acentos (2 bytes cada no UTF-8) completa a linha até o tamanho pedido, em bytes.
    const com = (bytes: number) => {
      const falta = bytes - Buffer.byteLength(linha({ id: '21' }));
      return linha({ id: '21', estabelecimento: 'É'.repeat(Math.floor(falta / 2)) + (falta % 2 ? 'x' : '') });
    };
    expect(Buffer.byteLength(com(4096))).toBe(4096);
    expect(Buffer.byteLength(com(4097))).toBe(4097);
    const noTeto = lerCnefe('c.csv', Buffer.from([CABECALHO, linha({ id: '20' }), com(4096)].join('\r\n') + '\r\n'));
    expect(noTeto.enderecos.map((e) => e.externalId)).toEqual(['20', '21']);
    expect(() => lerCnefe('c.csv', Buffer.from([CABECALHO, linha({ id: '20' }), com(4097)].join('\n')))).toThrow(
      'A linha 3 do CSV passa de 4.096 bytes: confira se o arquivo é o CSV do CNEFE do município (uma linha por endereço).',
    );
  });

  it('até 40 MB e 250.000 linhas (contadas pelas quebras); o cabeçalho com mais de 100 colunas é recusado; campos a mais na linha são ignorados', () => {
    const quebras = (n: number) => Buffer.concat([Buffer.from(CABECALHO), Buffer.alloc(n, '\n')]);
    expect(lerCnefe('c.csv', quebras(250_000))).toEqual({ enderecos: [], municipios: [], ignorados: 0 });
    expect(() => lerCnefe('c.csv', quebras(250_001))).toThrow('O CSV passa de 250.000 linhas: a prévia lê o CNEFE de um município de até uns 200 mil endereços.');
    // O CSV do zip com 40 MB exatos é lido (linhas de 4.000 bytes sem coordenada, ignoradas); com um byte a mais, não.
    const comTamanho = (bytes: number) => {
      const corpo = bytes - CABECALHO.length - 1;
      const n = Math.floor(corpo / 4001);
      const csv = Buffer.concat([Buffer.from(CABECALHO + '\n'), Buffer.from(('A'.repeat(4000) + '\n').repeat(n)), Buffer.alloc(corpo - n * 4001, 'A')]);
      expect(csv).toHaveLength(bytes);
      return Buffer.from(zipSync({ 'cnefe.csv': csv }, { level: 1 }));
    };
    const noTeto = lerCnefe('cnefe.zip', comTamanho(40 * 1048576));
    expect(noTeto.enderecos).toEqual([]);
    expect(noTeto.ignorados).toBe(10_484);
    expect(() => lerCnefe('cnefe.zip', comTamanho(40 * 1048576 + 1))).toThrow('O CSV passa de 40 MB: a prévia lê o CNEFE de um município de até uns 200 mil endereços.');
    const largo = CABECALHO + ';' + Array.from({ length: 67 }, (_, i) => `EXTRA_${i}`).join(';');
    expect(() => lerCnefe('c.csv', Buffer.from(`${largo}\n${linha({ id: '30' })}\n`))).toThrow('O cabeçalho do CSV tem 101 colunas: o do CNEFE 2022 tem 34.');
    const r = lerCnefe('c.csv', Buffer.from(`${CABECALHO}\n${linha({ id: '31', extras: ['sobra', '"mais; outra"', ...Array<string>(2000).fill('')] })}\n`));
    expect(r.enderecos).toMatchObject([{ externalId: '31', street: 'AVENIDA GOIAS' }]);
  });
});

describe('CNEFE: as recusas e as linhas de fora da correção 7.1', () => {
  it('o caractere de controle recusa o arquivo com o número da linha (o cabeçalho é a 1), no CSV e no zip; TAB e CR solto passam', () => {
    const controle = (n: number) => `A linha ${n} do CSV tem um caractere de controle: confira se o arquivo é o CSV do CNEFE do município, em UTF-8.`;
    const comByte = (b: number) => csvDe([linha({ id: '11' }), linha({ id: '12', rua: `GO${String.fromCharCode(b)}IAS` })]);
    const recusados = [...Array.from({ length: 9 }, (_, b) => b), 0x0b, 0x0c, ...Array.from({ length: 18 }, (_, i) => 0x0e + i), 0x7f];
    expect(recusados).toHaveLength(30);
    for (const b of recusados) {
      expect(() => lerCnefe('c.csv', comByte(b)), `byte 0x${b.toString(16)}`).toThrow(controle(3));
      expect(() => lerCnefe('c.zip', zipDe(comByte(b))), `byte 0x${b.toString(16)} no zip`).toThrow(controle(3));
    }
    expect(() => lerCnefe('c.csv', Buffer.from(`${CABECALHO.replace('CEP', 'C\x01EP')}\n${linha({ id: '11' })}\n`))).toThrow(controle(1));
    expect(() => lerCnefe('c.csv', csvDe([linha({ id: '11', estabelecimento: '\x00' })]))).toThrow(controle(2));
    // Antes do caractere de controle vem a conferência do tamanho da linha, com a mensagem de sempre.
    expect(() => lerCnefe('c.csv', csvDe([linha({ id: '11', estabelecimento: '\x7f' + 'x'.repeat(4000) })]))).toThrow('A linha 2 do CSV passa de 4.096 bytes');
    // TAB e CR solto (no meio, no fim de um campo e no fim do arquivo) passam, com a leitura de antes.
    const tabCr = Buffer.from([CABECALHO, linha({ id: '11', rua: 'GO\tIAS', num: '15\r' }), linha({ id: '12', rua: '\tPARA\r', estabelecimento: 'LOJA\rA' })].join('\r\n') + '\r');
    for (const r of [lerCnefe('c.csv', tabCr), lerCnefe('c.zip', zipDe(tabCr))])
      expect(r).toMatchObject({
        municipios: ['1709500'],
        ignorados: 0,
        enderecos: [
          { externalId: '11', street: 'AVENIDA GO\tIAS', streetKey: 'GO IAS', number: '15' },
          { externalId: '12', street: 'AVENIDA PARA', streetKey: 'PARA', number: '1500' },
        ],
      });
  });

  it('o código do município fora dos 7 algarismos numa linha aceita recusa o arquivo; 100 municípios passam e o 101º recusa', () => {
    const fora = (n: number) => `A linha ${n} do CSV tem o código do município fora do formato do IBGE (7 algarismos): confira se o arquivo é o CSV do CNEFE.`;
    for (const mun of ['17095', '17095A0', '170950000', '1709 500', '１７０９５００']) expect(() => lerCnefe('c.csv', csvDe([linha({ id: '11' }), linha({ id: '12' }), linha({ id: '13', mun })])), mun).toThrow(fora(4));
    expect(() => lerCnefe('c.zip', zipDe(csvDe([linha({ id: '11', mun: '17095' })])))).toThrow(fora(2));
    // Numa linha ignorada (sem coordenada) ou repetida, o código não é lido; o vazio continua aceito, sem município.
    const r = lerCnefe('c.csv', csvDe([linha({ id: '11' }), linha({ id: '12', mun: '17095', lat: '' }), linha({ id: '11', mun: 'X' }), linha({ id: '13', mun: ' 1709500 ' }), linha({ id: '14', mun: '' })]));
    expect(r).toMatchObject({ municipios: ['1709500'], ignorados: 1 });
    expect(r.enderecos.map((e) => [e.externalId, e.ibgeCode])).toEqual([
      ['11', '1709500'],
      ['13', '1709500'],
      ['14', ''],
    ]);
    const cem = Array.from({ length: MAX_MUNICIPIOS_CNEFE }, (_, i) => linha({ id: String(100 + i), mun: String(1700000 + i) }));
    expect(lerCnefe('c.csv', csvDe(cem)).municipios).toEqual(Array.from({ length: 100 }, (_, i) => String(1700000 + i)));
    // Um município já visto, ou um novo numa linha ignorada, não conta.
    expect(lerCnefe('c.csv', csvDe([...cem, linha({ id: '900', mun: '1700000' }), linha({ id: '901', mun: '1799999', nivel: '10' })])).enderecos).toHaveLength(101);
    expect(() => lerCnefe('c.csv', csvDe([...cem, linha({ id: '900', mun: '1799999' })]))).toThrow('O CSV tem endereços de mais de 100 municípios: envie o CNEFE do município, como o IBGE publica.');
  });

  it('o nível fora de 0 a 9 e o código de mais de 40 caracteres ficam de fora e contam em ignorados; o nível vazio continua 0', () => {
    const [quarenta, quarentaEUm] = [MAX_ID_CNEFE, MAX_ID_CNEFE + 1].map((n) => '€'.repeat(n));
    const linhas = [
      linha({ id: '11', nivel: '10' }),
      linha({ id: '12', nivel: '-1' }),
      linha({ id: '13', nivel: '' }),
      linha({ id: '14', nivel: '9' }),
      linha({ id: '15', nivel: '0' }),
      linha({ id: quarenta }),
      linha({ id: quarentaEUm }),
      // O mesmo código de uma linha que ficou de fora entra.
      linha({ id: '11', nivel: '3' }),
    ];
    for (const r of [lerCnefe('c.csv', csvDe(linhas)), lerCnefe('c.zip', zipDe(csvDe(linhas)))]) {
      expect(r.ignorados).toBe(3);
      expect(r.enderecos.map((e) => [e.externalId, e.level])).toEqual([
        ['13', 0],
        ['14', 9],
        ['15', 0],
        [quarenta, 1],
        ['11', 3],
      ]);
    }
  });
});

describe('CNEFE: a leitura por linha dá os valores da leitura do texto inteiro', () => {
  const CAB = 'COD_UNICO_ENDERECO;COD_MUNICIPIO;NOM_SEGLOGR;NUM_ENDERECO;NOM_COMP_ELEM1;LATITUDE;LONGITUDE;NV_GEO_COORD';
  const CAB_UTF8 = 'COD_UNICO_ENDERECO;COD_MUNICIPIO;NOM_SEGLOGR;NUM_ENDERECO;LATITUDE;LONGITUDE;NV_GEO_COORD;NOM_COMP_ELEM1';
  const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
  const b = (s: string) => Buffer.from(s, 'utf8');
  /** Os casos de borda, em bytes (o zip leva o mesmo CSV). */
  const CASOS: Record<string, Buffer> = {
    // Três marcas do UTF-8 no começo: confere só que elas não mudam os valores, no zip e no CSV. Quantas cada formato
    // tira não aparece aqui, porque o trim dos nomes do cabeçalho também tira a que sobra no primeiro.
    marcas: Buffer.concat([BOM, BOM, BOM, b(`${CAB}\r\n11;1709500;GOIAS;1500;QUADRA 12 LOTE 7;-11.7298;-49.0686;1\r\n12;1709500;PARA;S/N;;-11.73;-49.07;\r\n`)]),
    // CR solto no meio de um campo, no fim de uma linha (CR CR LF) e no fim do arquivo, sem LF.
    cr: b(`${CAB}\n21;1709500;RUA\rNOVA;7;Q\r3;-11.7;-49.0;2\r\r\n22;1709500;\rBELA;8\r;;-11.8;-49.1;3\n23;1709500;FIM;9;;-11.9;-49.2;1\r`),
    // UTF-8 inválido antes de ';', no fim da linha (antes do CRLF e do LF) e no fim do arquivo, sem quebra.
    utf8: Buffer.concat([
      b(`${CAB_UTF8}\r\n31;1709500;RUA `),
      Buffer.from([0xe2, 0x82]),
      b(';10;-11.7;-49.0;1;COMPL '),
      Buffer.from([0xc3]),
      b('\r\n32;1709500;AV;11;-11.7;-49.0;1;X'),
      Buffer.from([0xed, 0xa0, 0x80]),
      b('\n33;1709500;BECO'),
      Buffer.from([0xc0, 0xaf]),
      b(';12;-11.7;-49.0;1;'),
      Buffer.from([0xf0, 0x9f]),
      b('\r\n34;1709500;TRAVESSA '),
      Buffer.from([0xe2, 0x82, 0xac]),
      b(';13;-11.7;-49.0;1;FIM '),
      Buffer.from([0xf0, 0x9f, 0x98]),
    ]),
    // Aspas: com ';' e aspas dobradas dentro, um campo só com uma aspa e uma aspa que não fecha.
    aspas: b(`${CAB}\r\n41;1709500;"PARA ""NOVA""; CENTRO";"7";"QUADRA ""3""";-11.7;-49.0;1\r\n42;1709500;"""";8;"a""b;c";-11.7;-49.0;1\r\n43;1709500;"ABERTA;9;;-11.7;-49.0;1\r\n`),
    // Linha repetida (o mesmo código, outro conteúdo) e o mesmo código depois de uma linha ignorada (sem coordenada).
    repetida: b(`${CAB}\n51;1709500;UM;1;;-11.7;-49.0;1\n51;1709500;DOIS;2;;-11.8;-49.1;2\n52;1709500;TRES;3;;;-49.0;1\n52;1709500;QUATRO;4;;-11.9;-49.2;4\n`),
    // Linhas em branco: vazia, só espaços, só TAB, só CR e só separadores (esta conta como ignorada).
    brancas: b(`${CAB}\r\n\r\n   \r\n\t\r\n\r\r\n61;1709500;CINCO;5;;-11.7;-49.0;5\r\n ; ;\r\n\r\n`),
    // Sem quebra de linha no fim.
    semquebra: b(`${CAB}\r\n71;1709500;SEIS;6;;-11.7;-49.0;6\r\n72;1709500;SETE;7;;-11.71;-49.01;7`),
    // Campos a mais (ignorados) e a menos (vazios) na linha.
    colunas: b(`${CAB}\n81;1709500;OITO;8;LOTE 4;-11.7;-49.0;8;sobra;"mais; outra";;\n82;1709500;NOVE;9;;-11.7;-49.0\n83;1709500;DEZ\n`),
  };
  // Os valores da leitura do texto inteiro (a da entrega 7), no CSV e no zip, nesta ordem dos campos; o resto é null.
  const CHAVES = ['externalId', 'ibgeCode', 'street', 'streetKey', 'number', 'complement', 'quadraKey', 'loteKey', 'latitude', 'longitude', 'level'] as const;
  const LIDOS: Record<string, { municipios: string[]; ignorados: number; enderecos: (string | number | null)[][] }> = {
    marcas: {
      municipios: ['1709500'],
      ignorados: 0,
      enderecos: [
        ['11', '1709500', 'GOIAS', 'GOIAS', '1500', 'QUADRA 12 LOTE 7', '12', '7', -11.7298, -49.0686, 1],
        ['12', '1709500', 'PARA', 'PARA', null, null, null, null, -11.73, -49.07, 0],
      ],
    },
    cr: {
      municipios: ['1709500'],
      ignorados: 0,
      enderecos: [
        ['21', '1709500', 'RUA\rNOVA', 'NOVA', '7', 'Q\r3', '3', null, -11.7, -49, 2],
        ['22', '1709500', 'BELA', 'BELA', '8', null, null, null, -11.8, -49.1, 3],
        ['23', '1709500', 'FIM', 'FIM', '9', null, null, null, -11.9, -49.2, 1],
      ],
    },
    utf8: {
      municipios: ['1709500'],
      ignorados: 0,
      enderecos: [
        ['31', '1709500', 'RUA \uFFFD', 'RUA', '10', 'COMPL \uFFFD', null, null, -11.7, -49, 1],
        ['32', '1709500', 'AV', 'AV', '11', 'X\uFFFD\uFFFD\uFFFD', null, null, -11.7, -49, 1],
        ['33', '1709500', 'BECO\uFFFD\uFFFD', 'BECO', '12', '\uFFFD', null, null, -11.7, -49, 1],
        ['34', '1709500', 'TRAVESSA €', 'TRAVESSA', '13', 'FIM \uFFFD', null, null, -11.7, -49, 1],
      ],
    },
    aspas: {
      municipios: ['1709500'],
      ignorados: 1,
      enderecos: [
        ['41', '1709500', 'PARA "NOVA"; CENTRO', 'PARA NOVA CENTRO', '7', 'QUADRA "3"', null, null, -11.7, -49, 1],
        ['42', '1709500', '"', '', '8', 'a"b;c', null, null, -11.7, -49, 1],
      ],
    },
    repetida: {
      municipios: ['1709500'],
      ignorados: 1,
      enderecos: [
        ['51', '1709500', 'UM', 'UM', '1', null, null, null, -11.7, -49, 1],
        ['52', '1709500', 'QUATRO', 'QUATRO', '4', null, null, null, -11.9, -49.2, 4],
      ],
    },
    brancas: { municipios: ['1709500'], ignorados: 1, enderecos: [['61', '1709500', 'CINCO', 'CINCO', '5', null, null, null, -11.7, -49, 5]] },
    semquebra: {
      municipios: ['1709500'],
      ignorados: 0,
      enderecos: [
        ['71', '1709500', 'SEIS', 'SEIS', '6', null, null, null, -11.7, -49, 6],
        ['72', '1709500', 'SETE', 'SETE', '7', null, null, null, -11.71, -49.01, 7],
      ],
    },
    colunas: {
      municipios: ['1709500'],
      ignorados: 1,
      enderecos: [
        ['81', '1709500', 'OITO', 'OITO', '8', 'LOTE 4', null, '4', -11.7, -49, 8],
        ['82', '1709500', 'NOVE', 'NOVE', '9', null, null, null, -11.7, -49, 0],
      ],
    },
  };

  it.each(Object.keys(CASOS))('%s', (nome) => {
    const lido = LIDOS[nome]!;
    const esperado = {
      municipios: lido.municipios,
      ignorados: lido.ignorados,
      enderecos: lido.enderecos.map(
        (valores): EnderecoCnefe => ({ ...Object.fromEntries(CHAVES.map((k, i) => [k, valores[i]])), sector: null, quadra: null, face: null, cep: null, locality: null, species: null }) as unknown as EnderecoCnefe,
      ),
    };
    expect(lerCnefe('1709500_GURUPI.csv', CASOS[nome]!)).toStrictEqual(esperado);
    expect(lerCnefe('1709500_GURUPI.zip', zipDe(CASOS[nome]!))).toStrictEqual(esperado);
  });
});

/** Os CSVs medidos, em bytes (o zip vai para o filho num arquivo, para a montagem não entrar no heap dele). */
const pad = (i: number, n: number) => String(i).padStart(n, '0');
function montar(cab: string, n: number, linha: (i: number) => string) {
  const partes = [Buffer.from(cab)];
  for (let i = 0; i < n; i++) partes.push(Buffer.from('\n' + linha(i)));
  return Buffer.concat(partes);
}
/** 250 mil linhas comuns, só em ASCII, com o município de cada uma; `fim` vai no fim do nome da rua da última. */
const comuns = (municipio: (i: number) => string, fim = '') =>
  montar('COD_UNICO_ENDERECO;COD_MUNICIPIO;NOM_SEGLOGR;LATITUDE;LONGITUDE;NV_GEO_COORD', 250_000, (i) => `${pad(i, 6)};${municipio(i)};RUA ${i}${i === 249_999 ? fim : ''};-11.7;-49.0;1`);
const CASOS_MEMORIA = {
  // Uma linha só de 100 MB, num zip de uns 98 KB.
  'linha-100MB': () => zipSync({ 'cnefe.csv': Buffer.alloc(100_000_000, 'A') }, { level: 9 }),
  // Só quebras de linha: 150 milhões (143 MiB, dentro dos 150 MB descompactados do zip), num zip de uns 150 KB.
  'quebras-150MB': () => zipSync({ 'cnefe.csv': Buffer.alloc(150_000_000, '\n') }, { level: 9 }),
  // 250 mil linhas curtas (o teto de linhas) com todos os campos que viram texto e um "€" em cada uma: o texto de cada
  // linha fica com 2 bytes por caractere.
  'compactas-euro': () =>
    zipSync(
      {
        'cnefe.csv': montar(CABECALHO, 250_000, (i) =>
          [
            pad(i, 15),
            '17',
            '1709500',
            '',
            '',
            pad(i, 16),
            pad(i % 999, 3),
            pad(i % 99, 3),
            pad(77400000 + i, 8),
            'SET€' + pad(i, 10),
            'AV',
            'DR',
            'G€' + pad(i, 11),
            pad(i, 6),
            '',
            'Q',
            pad(i % 999, 3),
            'L',
            pad(i % 99, 2),
            ...Array<string>(6).fill(''),
            '-11.' + pad(i, 6),
            '-49.' + pad(i, 6),
            '1',
            '1',
            '',
            '',
            '',
            '',
            '',
          ].join(';'),
        ),
      },
      { level: 6 },
    ),
  // 250 mil códigos de 40 caracteres com "€": o conjunto dos códigos já vistos no maior tamanho aceito.
  'ids-longos': () => zipSync({ 'cnefe.csv': montar('COD_UNICO_ENDERECO;COD_MUNICIPIO;NOM_SEGLOGR;LATITUDE;LONGITUDE;NV_GEO_COORD', 250_000, (i) => `€${pad(i, 39)};1709500;R${i};-11.7;-49.0;1`) }, { level: 6 }),
  // 10.500 linhas de uns 4 KB com "€" e barras invertidas (que dobram no JSON), quase 40 MB.
  longas: () =>
    zipSync(
      { 'cnefe.csv': montar('COD_UNICO_ENDERECO;COD_MUNICIPIO;NOM_SEGLOGR;LATITUDE;LONGITUDE;NV_GEO_COORD', 10_500, (i) => `${100000 + i};1709500;RUA € ${'SINTE\\TICA '.repeat(357)}${i};-11.7;-49.0;1`) },
      { level: 6 },
    ),
  // 250 mil linhas comuns e um caractere de controle (0x01) só na última: a conferência dos bytes passa pelo arquivo
  // inteiro antes de recusar.
  controle: () => zipSync({ 'cnefe.csv': comuns(() => '1709500', '\x01') }, { level: 6 }),
  // 250 mil linhas comuns com o código do município de 5 algarismos.
  'municipio-curto': () => zipSync({ 'cnefe.csv': comuns(() => '17095') }, { level: 6 }),
  // 250 mil linhas comuns: as 101 primeiras de municípios diferentes, com os 7 algarismos, e as outras do primeiro.
  'municipios-101': () => zipSync({ 'cnefe.csv': comuns((i) => String(1_700_000 + (i <= 100 ? i : 0))) }, { level: 6 }),
};

/**
 * O processo filho da medida: chama a prévia e a aplicação do serviço, com o arquivo no corpo do pedido, como a rota.
 * O banco falso guarda as importações num mapa e, como o Prisma 7 (que guarda os argumentos das últimas 100 chamadas,
 * mesmo sem DEBUG), as últimas 100 chamadas, cada uma com os argumentos e o texto deles em JSON: os lotes da aplicação
 * que ficam presos entram na medida. Sem o driver do banco nem o Nest.
 */
const FILHO = `
import { readFileSync } from 'node:fs';
import { GCProfiler } from 'node:v8';
import { ImportacaoTerritorioService } from '${SERVICO}';

const MB = 1048576;
const gc = globalThis.gc;
const zip = readFileSync(process.argv[2]);
const anel = [];
const anotar = (nome, args) => {
  anel.push([nome, args, 'prisma.' + nome + '(' + JSON.stringify(args) + ')']);
  if (anel.length > 100) anel.shift();
};
let gravados = 0;
const importacoes = new Map();
const escolher = (linha, select) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, linha[k]])) : { ...linha });
const db = {
  unit: { findMany: async (args) => (anotar('unit.findMany', args), []) },
  territoryImport: {
    create: async (args) => {
      anotar('territoryImport.create', args);
      const id = '00000000-0000-7000-8000-' + String(importacoes.size + 1).padStart(12, '0');
      const linha = { id, status: 'PREVIA', storageKey: null, result: null, createdAt: new Date(), appliedAt: null, ...args.data };
      importacoes.set(id, linha);
      return escolher(linha, args.select);
    },
    update: async (args) => (anotar('territoryImport.update', args), escolher(Object.assign(importacoes.get(args.where.id), args.data), args.select)),
    updateMany: async (args) => {
      anotar('territoryImport.updateMany', args);
      const linha = importacoes.get(args.where.id);
      if (linha) Object.assign(linha, args.data);
      return { count: linha ? 1 : 0 };
    },
    findUnique: async (args) => {
      anotar('territoryImport.findUnique', args);
      const linha = importacoes.get(args.where.id);
      return linha ? escolher(linha, args.select) : null;
    },
  },
  addressPoint: { deleteMany: async (args) => (anotar('addressPoint.deleteMany', args), { count: 0 }) },
  $executeRaw: async (sql, ...valores) => {
    anotar('$executeRaw', [sql.join('?'), ...valores]);
    if (sql[0].includes('INSERT INTO address_points')) gravados += valores[0].length;
    return 0;
  },
  $queryRaw: async (sql, ...valores) => (anotar('$queryRaw', [sql.join('?'), ...valores]), []),
  $transaction: async (trabalho) => trabalho(db),
};
const guardados = new Map();
const storage = { put: async (chave, dados) => void guardados.set(chave, dados), get: async (chave) => guardados.get(chave) };
const audit = { recordStandalone: async (_ctx, args) => anotar('auditLog.create', args) };
const servico = new ImportacaoTerritorioService(storage, audit, {}, {});
const ctx = { tenant: { id: 'instituicao-da-medida', slug: 'medida', settings: {} }, session: { userId: '00000000-0000-7000-8000-000000000001' }, db, ip: '127.0.0.1', cbo: '' };
// O corpo do pedido, como a rota o recebe: o texto do JSON, com o arquivo em base64, e o objeto lido dele.
const pedido = () => JSON.parse('{"tipo":"ENDERECOS","nomeArquivo":"cnefe.zip","arquivoBase64":"' + zip.toString('base64') + '"}');

gc();
gc();
const base = process.memoryUsage().heapUsed;
const cpu = process.cpuUsage();
let perfil = new GCProfiler();
// O maior heap usado numa fase: o de antes de cada coleta (o que o GCProfiler do V8 registra) e o do fim dela.
const pico = () => {
  const fim = process.memoryUsage().heapUsed;
  return perfil.stop().statistics.reduce((maior, c) => Math.max(maior, c.beforeGC.heapStatistics.usedHeapSize), fim);
};
let recusa = null;
let previa = null;
let aplicacao = null;
perfil.start();
try {
  previa = await servico.previa(ctx, pedido());
} catch (e) {
  recusa = e.message;
}
const picoPrevia = pico();
// A aplicação começa sem o lixo da prévia, como num pedido seguinte.
gc();
perfil = new GCProfiler();
perfil.start();
if (previa) {
  try {
    aplicacao = await servico.aplicar(ctx, previa.id, {});
  } catch (e) {
    recusa = e.message;
  }
}
const picoAplicacao = pico();
const { user, system } = process.cpuUsage(cpu);
gc();
gc();
const fim = process.memoryUsage().heapUsed;
console.log(
  'RESULTADO ' +
    JSON.stringify({
      recusa,
      enderecos: previa?.total ?? 0,
      aplicados: aplicacao?.enderecos ?? 0,
      gravados,
      municipios: aplicacao?.municipios ?? [],
      anel: anel.length,
      zipKB: Math.round(zip.length / 1024),
      baseMB: +(base / MB).toFixed(1),
      previaMB: +((picoPrevia - base) / MB).toFixed(1),
      aplicacaoMB: +((picoAplicacao - base) / MB).toFixed(1),
      retidoMB: +((fim - base) / MB).toFixed(1),
      cpuSegundos: +((user + system) / 1e6).toFixed(2),
    }),
);
`;

let pasta = '';
let pacote = '';

interface Medida {
  recusa: string | null;
  /** Os endereços contados na prévia, os da resposta da aplicação e os dos INSERTs no banco falso. */
  enderecos: number;
  aplicados: number;
  gravados: number;
  municipios: string[];
  /** As chamadas no anel do banco falso no fim. */
  anel: number;
  zipKB: number;
  baseMB: number;
  /** O maior heap usado na prévia e na aplicação, menos a base. */
  previaMB: number;
  aplicacaoMB: number;
  /** O heap depois das duas, com as coletas completas, menos a base: o anel e o que mais ficar preso. */
  retidoMB: number;
  cpuSegundos: number;
}

async function medir(caso: keyof typeof CASOS_MEMORIA): Promise<Medida> {
  const arquivo = join(pasta, `${caso}.zip`);
  writeFileSync(arquivo, CASOS_MEMORIA[caso]());
  const filho = spawn(process.execPath, ['--max-old-space-size=512', '--expose-gc', pacote, arquivo], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  let erro = '';
  filho.stdout.on('data', (d: Buffer) => (saida += d.toString()));
  filho.stderr.on('data', (d: Buffer) => (erro += d.toString()));
  const prazo = setTimeout(() => filho.kill('SIGKILL'), 100_000);
  const [codigo, sinal] = (await new Promise((ok) => filho.on('close', (c, s) => ok([c, s])))) as [number | null, string | null];
  clearTimeout(prazo);
  rmSync(arquivo, { force: true });
  const resultado = saida.split('\n').find((l) => l.startsWith('RESULTADO '));
  if (codigo !== 0 || !resultado) throw new Error(`processo filho falhou (${codigo} ${sinal ?? ''}): ${(erro || saida).slice(-1500)}`);
  const medida = JSON.parse(resultado.slice('RESULTADO '.length)) as Medida;
  console.log(`[memória do CNEFE] ${caso} ${JSON.stringify(medida)}`);
  return medida;
}

describe('CNEFE: a memória da prévia e da aplicação do serviço (processo filho com 512 MB de heap)', () => {
  beforeAll(() => {
    pasta = mkdtempSync(join(tmpdir(), 'omni-cnefe-memoria-'));
    writeFileSync(join(pasta, 'filho.ts'), FILHO);
    pacote = join(pasta, 'filho.mjs');
    // Em ESM, como o cliente do Prisma; o require do código em CommonJS vem do createRequire.
    buildSync({
      entryPoints: [join(pasta, 'filho.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      outfile: pacote,
      alias: atalhos,
      nodePaths: [join(RAIZ, 'node_modules')],
      // Dependências opcionais do NestJS, que o serviço não usa.
      external: ['class-transformer', 'class-validator'],
      banner: { js: "import { createRequire as criarRequire } from 'node:module'; const require = criarRequire(import.meta.url);" },
      logLevel: 'silent',
    });
  });

  afterAll(() => {
    if (pasta) rmSync(pasta, { recursive: true, force: true });
  });

  const grande = 'O CSV passa de 40 MB: a prévia lê o CNEFE de um município de até uns 200 mil endereços.';

  it('o zip de 98 KB com uma linha de 100 MB é recusado sem montar a linha', async () => {
    const m = await medir('linha-100MB');
    expect(m.zipKB).toBeLessThan(100);
    expect(m.recusa).toBe(grande);
    // O CSV descompactado fica fora do heap.
    expect(m.previaMB).toBeLessThan(64);
    expect(m.cpuSegundos).toBeLessThan(3);
  }, 120_000);

  it('o zip só de quebras de linha (150 MB descompactados) é recusado sem virar texto', async () => {
    const m = await medir('quebras-150MB');
    expect(m.zipKB).toBeLessThan(200);
    expect(m.recusa).toBe(grande);
    expect(m.previaMB).toBeLessThan(64);
    expect(m.cpuSegundos).toBeLessThan(3);
  }, 120_000);

  // No teto aceito, a prévia guarda só o conjunto dos códigos já vistos e o endereço da vez; a aplicação, também o
  // lote, e o anel, os últimos lotes. Medido: a prévia usa uns 42 MB acima da base nas linhas curtas, 47 nos códigos de
  // 40 caracteres e 9 nas linhas de 4 KB, com o corpo do pedido; a aplicação, uns 76, 90 e 66 MB; depois, ficam presos
  // uns 8 MB, quase todos do anel. Pela rota, com o Prisma de verdade, o driver do banco e o Nest, a aplicação usa mais
  // (uns 105 a 147 MiB, no comentário de aplicarEnderecos, em importacao.service.ts): o alvo de uns 130 MiB por
  // operação da correção 7.1 vale na API compilada, que roda na produção (lá, uns 90 a 100), e este teste não o cobre.
  it.each([
    ['compactas-euro', 250_000],
    ['ids-longos', 250_000],
    ['longas', 10_500],
  ] as const)(
    '%s: aceito, com a prévia abaixo de 64 MB, a aplicação abaixo de 100 MB e menos de 40 MB presos depois',
    async (caso, total) => {
      const m = await medir(caso);
      expect(m.recusa).toBeNull();
      expect([m.enderecos, m.aplicados, m.gravados]).toEqual([total, total, total]);
      expect(m.municipios).toEqual(['1709500']);
      expect(m.anel).toBe(100);
      expect(m.previaMB).toBeLessThan(64);
      expect(m.aplicacaoMB).toBeLessThan(100);
      expect(m.retidoMB).toBeLessThan(40);
      expect(m.cpuSegundos).toBeLessThan(30);
    },
    120_000,
  );

  // As recusas novas saem na conferência dos bytes (o controle, mesmo na última linha), na primeira linha com o código
  // do município fora do formato ou no 101º município, com uns poucos MB.
  it.each([
    ['controle', 'A linha 250.001 do CSV tem um caractere de controle: confira se o arquivo é o CSV do CNEFE do município, em UTF-8.'],
    ['municipio-curto', 'A linha 2 do CSV tem o código do município fora do formato do IBGE (7 algarismos): confira se o arquivo é o CSV do CNEFE.'],
    ['municipios-101', 'O CSV tem endereços de mais de 100 municípios: envie o CNEFE do município, como o IBGE publica.'],
  ] as const)(
    '%s: recusado na prévia com a mensagem nova, abaixo de 64 MB',
    async (caso, mensagem) => {
      const m = await medir(caso);
      expect(m.recusa).toBe(mensagem);
      expect(m.gravados).toBe(0);
      expect(m.previaMB).toBeLessThan(64);
      expect(m.cpuSegundos).toBeLessThan(3);
    },
    120_000,
  );
});
