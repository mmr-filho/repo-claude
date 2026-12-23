import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lerCnefe } from '../src/modules/territorio/leitor-malha';

/**
 * Leitura do CSV do CNEFE (a base de endereços do IBGE, territorio/leitor-malha.ts), com os tetos da conferência da
 * entrega 7: o CSV até 40 MB, cada linha até 4.096 bytes e até 250.000 linhas, conferidos nos bytes antes de virar
 * texto, e até 100 colunas no cabeçalho. Antes, os campos eram montados letra a letra e não havia teto: o zip de 98 KB
 * com uma linha de 100 MB e o zip só de quebras de linha (150 MB descompactados) derrubavam o processo da API, de todas
 * as instituições, mesmo com 1 GB de heap; e, só com o teto de linha, 37 mil linhas de 4 KB (num zip de 529 KB) também.
 * A memória é medida num processo filho com --max-old-space-size=512 (o heap da produção): o pico é o maior heap usado
 * logo antes de uma coleta (o que o --trace-gc imprime) ou logo depois da leitura, menos a base do filho. Dados
 * sintéticos (códigos e endereços inventados).
 */

const RAIZ = resolve(__dirname, '../../..');
const LEITOR = join(RAIZ, 'apps/api/src/modules/territorio/leitor-malha');

const CABECALHO =
  'COD_UNICO_ENDERECO;COD_UF;COD_MUNICIPIO;COD_DISTRITO;COD_SUBDISTRITO;COD_SETOR;NUM_QUADRA;NUM_FACE;CEP;DSC_LOCALIDADE;NOM_TIPO_SEGLOGR;NOM_TITULO_SEGLOGR;NOM_SEGLOGR;NUM_ENDERECO;DSC_MODIFICADOR;NOM_COMP_ELEM1;VAL_COMP_ELEM1;NOM_COMP_ELEM2;VAL_COMP_ELEM2;NOM_COMP_ELEM3;VAL_COMP_ELEM3;NOM_COMP_ELEM4;VAL_COMP_ELEM4;NOM_COMP_ELEM5;VAL_COMP_ELEM5;LATITUDE;LONGITUDE;NV_GEO_COORD;COD_ESPECIE;DSC_ESTABELECIMENTO;COD_INDICADOR_ESTAB_ENDERECO;COD_INDICADOR_CONST_ENDERECO;COD_INDICADOR_FINALIDADE_CONST;COD_TIPO_ESPECI';

/** Uma linha do CNEFE com os valores dados (o resto como no arquivo do IBGE). */
function linha(v: { id: string; rua?: string; num?: string; lat?: string; estabelecimento?: string; extras?: string[] }) {
  return [
    v.id,
    '17',
    '1709500',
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
    '1',
    '1',
    v.estabelecimento ?? '',
    '',
    '',
    '',
    '1',
    ...(v.extras ?? []),
  ].join(';');
}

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

const FILHO = `
import { zipSync } from 'fflate';
import { lerCnefe } from '${LEITOR}';

const MB = 1048576;
const gc = globalThis.gc;
const CABECALHO = 'COD_UNICO_ENDERECO;NOM_SEGLOGR;LATITUDE;LONGITUDE;NV_GEO_COORD';
const arquivos = {
  // O caso da conferência: uma linha só de 100 MB, num zip de uns 98 KB.
  'linha-100MB': () => zipSync({ 'cnefe.csv': Buffer.alloc(100_000_000, 'A') }, { level: 9 }),
  // Só quebras de linha: 150 milhões (143 MiB, dentro dos 150 MB descompactados do zip), num zip de uns 150 KB.
  'quebras-150MB': () => zipSync({ 'cnefe.csv': Buffer.alloc(150_000_000, '\\n') }, { level: 9 }),
  // O CSV no teto: 40 MB de linhas de uns 4 KB com um "€" no nome da rua (no V8, o texto, a rua e o JSON passam a 2
  // bytes por caractere), num zip de uns 150 KB. As linhas são montadas em bytes, fora do heap da base.
  'no-teto': () => {
    const rua = 'RUA € ' + 'SINTETICA '.repeat(394);
    const linhas = [Buffer.from(CABECALHO)];
    for (let i = 0; i < 10_500; i++) linhas.push(Buffer.from('\\n' + (100000 + i) + ';' + rua + i + ';-11.7;-49.0;1'));
    return zipSync({ 'cnefe.csv': Buffer.concat(linhas) }, { level: 9 });
  },
};
const zip = Buffer.from(arquivos[process.argv[2]]());
gc();
gc();
const base = process.memoryUsage().heapUsed;
const cpu = process.cpuUsage();
let recusa = null;
let enderecos = 0;
try {
  // Como a prévia (importacao.service.ts): a leitura e o JSON do conteúdo, que vai para o armazenamento.
  const r = lerCnefe('cnefe.zip', zip);
  enderecos = r.enderecos.length;
  Buffer.from(JSON.stringify(r.enderecos));
} catch (e) {
  recusa = e.message;
}
const { user, system } = process.cpuUsage(cpu);
const depois = process.memoryUsage().heapUsed;
console.log('RESULTADO ' + JSON.stringify({ recusa, enderecos, zipKB: Math.round(zip.length / 1024), baseMB: +(base / MB).toFixed(1), depoisMB: +(depois / MB).toFixed(1), cpuSegundos: +((user + system) / 1e6).toFixed(2) }));
`;

let pasta = '';
let pacote = '';

beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'omni-cnefe-memoria-'));
  writeFileSync(join(pasta, 'filho.ts'), FILHO);
  pacote = join(pasta, 'filho.cjs');
  buildSync({
    entryPoints: [join(pasta, 'filho.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: pacote,
    alias: { '@omnisaude/shared': join(RAIZ, 'packages/shared/src/index.ts') },
    nodePaths: [join(RAIZ, 'node_modules')],
    logLevel: 'silent',
  });
});

afterAll(() => {
  if (pasta) rmSync(pasta, { recursive: true, force: true });
});

interface Medida {
  recusa: string | null;
  enderecos: number;
  zipKB: number;
  baseMB: number;
  depoisMB: number;
  cpuSegundos: number;
  /** O maior heap usado antes de uma coleta ou logo depois da leitura, menos a base. */
  picoMB: number;
}

/** Uma linha do --trace-gc: o heap usado antes da coleta é o primeiro número (MB). */
const COLETA = /: (?:Scavenge|Mark-Compact|Mark-Sweep|Mark-sweep|Minor Mark-Sweep)[^\d]*([\d.]+) \(([\d.]+)\) ->/;

async function medir(arquivo: 'linha-100MB' | 'quebras-150MB' | 'no-teto'): Promise<Medida> {
  const filho = spawn(process.execPath, ['--max-old-space-size=512', '--expose-gc', '--trace-gc', pacote, arquivo], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  let erro = '';
  filho.stdout.on('data', (d: Buffer) => (saida += d.toString()));
  filho.stderr.on('data', (d: Buffer) => (erro += d.toString()));
  const prazo = setTimeout(() => filho.kill('SIGKILL'), 100_000);
  const [codigo, sinal] = (await new Promise((ok) => filho.on('close', (c, s) => ok([c, s])))) as [number | null, string | null];
  clearTimeout(prazo);
  if (codigo !== 0) throw new Error(`processo filho falhou (${codigo} ${sinal ?? ''}): ${(erro || saida).slice(-1500)}`);
  const linhas = saida.split('\n');
  const resultado = linhas.find((l) => l.startsWith('RESULTADO '));
  if (!resultado) throw new Error(`processo filho sem resultado: ${saida.slice(-1500)}`);
  const m = JSON.parse(resultado.slice('RESULTADO '.length)) as Omit<Medida, 'picoMB'>;
  let maior = Math.max(m.baseMB, m.depoisMB);
  for (const l of linhas) {
    const c = COLETA.exec(l);
    if (c) maior = Math.max(maior, Number(c[1]));
  }
  const medida = { ...m, picoMB: +(maior - m.baseMB).toFixed(1) };
  console.log(`[memória do CNEFE] ${arquivo} ${JSON.stringify(medida)}`);
  return medida;
}

describe('CNEFE: a memória da leitura (processo filho com 512 MB de heap)', () => {
  const grande = 'O CSV passa de 40 MB: a prévia lê o CNEFE de um município de até uns 200 mil endereços.';

  it('o zip de 98 KB com uma linha de 100 MB é recusado sem montar a linha', async () => {
    const m = await medir('linha-100MB');
    expect(m.zipKB).toBeLessThan(100);
    expect(m.recusa).toBe(grande);
    // O CSV descompactado fica fora do heap. Antes: o processo derrubado, mesmo com 1 GB de heap.
    expect(m.picoMB).toBeLessThan(64);
    expect(m.cpuSegundos).toBeLessThan(3);
  }, 120_000);

  it('o zip só de quebras de linha (150 MB descompactados) é recusado sem virar texto', async () => {
    const m = await medir('quebras-150MB');
    expect(m.zipKB).toBeLessThan(200);
    expect(m.recusa).toBe(grande);
    expect(m.picoMB).toBeLessThan(64);
    expect(m.cpuSegundos).toBeLessThan(3);
  }, 120_000);

  it('o CSV no teto de 40 MB (linhas de 4 KB com texto de 2 bytes por caractere) cabe no heap, com o JSON da prévia', async () => {
    const m = await medir('no-teto');
    expect(m.zipKB).toBeLessThan(200);
    expect(m.recusa).toBeNull();
    expect(m.enderecos).toBe(10_500);
    // Medido: uns 300 MB acima da base. Sem o teto de 40 MB, 37 mil dessas linhas (num zip de 529 KB) derrubavam o
    // processo; o CNEFE de uns 230 mil endereços sintéticos, em 40 MB, fica em uns 270 MB.
    expect(m.picoMB).toBeLessThan(350);
    expect(m.cpuSegundos).toBeLessThan(10);
  }, 120_000);
});
