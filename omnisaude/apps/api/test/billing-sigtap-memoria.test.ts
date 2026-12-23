import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SIGTAP_MAX_CELLS, SIGTAP_MAX_LINES, SIGTAP_MAX_TABLE_BYTES, SIGTAP_MAX_TOTAL_BYTES } from '../src/modules/billing/sigtap-parser';

/**
 * Memória da leitura do pacote da SIGTAP (entrega 7, o teto da carga), num processo filho com --max-old-space-size=512
 * (o heap da produção). A leitura é síncrona: o pico do heap é o maior heap usado logo antes de uma coleta (o que o
 * --trace-gc imprime), menos a base do filho; o retido é medido depois do coletor (gc()), com o resultado ainda na
 * memória (é o que a carga segura enquanto grava no banco). O tempo de relógio sai só na medida impressa; a asserção
 * de "depressa" é pelo tempo de CPU do filho, que pouco muda com a máquina carregada.
 * - O caso da revisão: um zip honesto de uns 64 KB com 64 MiB de quebras de linha na tabela de procedimentos. Antes,
 *   derrubava o processo (todas as instituições) em uns 4 s; agora, recusado na quebra 50.001, com cerca de 1 MB a
 *   mais de heap e a parte descompactada (64 MiB fora do heap).
 * - O pior caso aceito, no teto de tudo: as linhas das quatro tabelas, as linhas × colunas do layout (8 milhões em três
 *   delas, 7,5 na de CIDs), os bytes da parte de CIDs (98% dos 64 MB) e da soma (99% dos 96 MB), com 1,5 milhão de
 *   CIDs de 32 letras minúsculas (o toUpperCase copia cada um para o heap: o pior caso da memória). Medido: de 272 a
 *   283 MB de pico e 212 a 215 MB retidos, em uns 3,4 s; antes, o mesmo pacote derrubava o processo. O orçamento:
 *   abaixo de 320 MB (a API ocupa uns 66 MB dos 512).
 * Dados sintéticos (códigos e nomes inventados).
 */

const RAIZ = resolve(__dirname, '../../..');
const SIGTAP = join(RAIZ, 'apps/api/src/modules/billing/sigtap-parser');
const MB = 1024 * 1024;

/** O que roda no processo filho: lê o pacote do arquivo e mede. */
const FILHO = `
import { readFileSync } from 'node:fs';
import { readSigtapZip } from '${SIGTAP}';

const MB = 1048576;
const gc = globalThis.gc;
// O pico do RSS deste processo (VmHWM, do Linux): o maxRSS do getrusage herda o do processo que fez o fork (o teste).
const picoRss = () => {
  try {
    return Number(/VmHWM:\\s+(\\d+) kB/.exec(readFileSync('/proc/self/status', 'latin1'))[1]) * 1024;
  } catch {
    return null;
  }
};
const zip = readFileSync(process.argv[2]);
gc();
gc();
const base = process.memoryUsage();
const cpu = process.cpuUsage();
const t0 = performance.now();
let lido = null;
let recusa = null;
try {
  lido = readSigtapZip(zip);
} catch (e) {
  recusa = e.message;
}
const segundos = (performance.now() - t0) / 1000;
const { user, system } = process.cpuUsage(cpu);
gc();
gc();
const fim = process.memoryUsage();
console.log('RESULTADO ' + JSON.stringify({
  recusa,
  procedimentos: lido ? lido.procedures.length : null,
  ocupacoes: lido ? lido.cbo.length : null,
  cids: lido ? lido.cid.length : null,
  instrumentos: lido ? [...lido.instruments.values()].reduce((s, v) => s + v.size, 0) : null,
  segundos: +segundos.toFixed(2),
  cpuSegundos: +((user + system) / 1e6).toFixed(2),
  baseMB: +(base.heapUsed / MB).toFixed(1),
  retidoMB: +((fim.heapUsed - base.heapUsed) / MB).toFixed(1),
  rssMB: picoRss() === null ? null : +((picoRss() - base.rss) / MB).toFixed(1),
}));
`;

/** Zip (deflate) das partes, no formato do pacote do DATASUS. */
function zipar(partes: [string, Buffer][], nivel: number): Buffer {
  const locais: Buffer[] = [];
  const centrais: Buffer[] = [];
  let pos = 0;
  for (const [nome, dados] of partes) {
    const fluxo = deflateRawSync(dados, { level: nivel });
    const nomeBuf = Buffer.from(nome, 'latin1');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(dados), 14);
    local.writeUInt32LE(fluxo.length, 18);
    local.writeUInt32LE(dados.length, 22);
    local.writeUInt16LE(nomeBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(dados), 16);
    central.writeUInt32LE(fluxo.length, 20);
    central.writeUInt32LE(dados.length, 24);
    central.writeUInt16LE(nomeBuf.length, 28);
    central.writeUInt32LE(pos, 42);
    locais.push(local, nomeBuf, fluxo);
    centrais.push(central, nomeBuf);
    pos += 30 + nomeBuf.length + fluxo.length;
  }
  const diretorio = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(partes.length, 8);
  fim.writeUInt16LE(partes.length, 10);
  fim.writeUInt32LE(diretorio.length, 12);
  fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, diretorio, fim]);
}

/** `n` linhas de `largura` caracteres com CRLF, montadas em blocos de 10 mil (sem um texto de 100 MB no heap). */
function linhas(n: number, largura: number, linha: (i: number) => string): Buffer {
  const out = Buffer.alloc(n * (largura + 2));
  let pos = 0;
  for (let i = 0; i < n; i += 10_000) {
    let bloco = '';
    for (let j = i; j < Math.min(n, i + 10_000); j++) bloco += linha(j).padEnd(largura).slice(0, largura) + '\r\n';
    pos += out.write(bloco, pos, 'latin1');
  }
  return out;
}

/** O layout com as colunas dadas e mais colunas sobre a linha inteira, até `total` colunas. */
function layout(colunas: string[], total: number, largura: number): Buffer {
  const extras = Array.from({ length: total - colunas.length }, (_, i) => `X${i},${largura},1,${largura},CHAR`);
  return Buffer.from(['Coluna,Tamanho,Inicio,Fim,Tipo', ...colunas, ...extras].join('\r\n'), 'latin1');
}

/** O pacote no teto de tudo (ver o comentário do topo). */
function pacoteNoTeto(): { zip: Buffer; somaMB: number; cidMB: number; largCid: number } {
  type Tabela = keyof typeof SIGTAP_MAX_LINES;
  const L = SIGTAP_MAX_LINES;
  const P = L.tb_procedimento;
  const colunas = (t: Tabela) => Math.floor(SIGTAP_MAX_CELLS / L[t]);
  const porProc = (t: Tabela) => L[t] / P;
  const codigo = (i: number) => String(301_000_000 + i).padStart(10, '0');
  const procCols = [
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
    'CO_FINANCIAMENTO,2,319,320,VARCHAR2',
    'CO_RUBRICA,6,321,326,VARCHAR2',
    'QT_TEMPO_PERMANENCIA,4,327,330,NUMBER',
    'DT_COMPETENCIA,6,331,336,VARCHAR2',
  ];
  const zero = (n: number) => '0'.repeat(n);
  const partes: [string, Buffer][] = [
    [
      'tb_procedimento.txt',
      linhas(P, 336, (i) => codigo(i) + `PROCEDIMENTO SINTÉTICO NÚMERO ${i}`.padEnd(250) + '2I0001' + zero(12) + '9999' + zero(12) + String(i % 100_000).padStart(12, '0') + zero(12) + '06' + zero(10) + '202611'),
    ],
    ['tb_procedimento_layout.txt', layout(procCols, colunas('tb_procedimento'), 336)],
    ['rl_procedimento_ocupacao.txt', linhas(L.rl_procedimento_ocupacao, 16, (j) => codigo(Math.floor(j / porProc('rl_procedimento_ocupacao'))) + String(100_000 + (j % porProc('rl_procedimento_ocupacao'))))],
    ['rl_procedimento_ocupacao_layout.txt', layout(['CO_PROCEDIMENTO,10,1,10,VARCHAR2', 'CO_OCUPACAO,6,11,16,CHAR'], colunas('rl_procedimento_ocupacao'), 16)],
    ['rl_procedimento_registro.txt', linhas(L.rl_procedimento_registro, 12, (j) => codigo(Math.floor(j / porProc('rl_procedimento_registro'))) + '0' + (1 + (j % porProc('rl_procedimento_registro'))))],
    ['rl_procedimento_registro_layout.txt', layout(['CO_PROCEDIMENTO,10,1,10,VARCHAR2', 'CO_REGISTRO,2,11,12,VARCHAR2'], colunas('rl_procedimento_registro'), 12)],
  ];
  // A largura do CID: o que cabe no teto da parte e no que sobra da soma (com 1 KB para o layout dela).
  const outras = partes.reduce((s, [, dados]) => s + dados.length, 0) + 1024;
  const largCid = Math.floor(Math.min(SIGTAP_MAX_TABLE_BYTES, SIGTAP_MAX_TOTAL_BYTES - outras) / L.rl_procedimento_cid) - 12;
  const cid = (j: number) => ('cid' + (j % porProc('rl_procedimento_cid'))).padEnd(largCid, 'x');
  partes.push(
    ['rl_procedimento_cid.txt', linhas(L.rl_procedimento_cid, 10 + largCid, (j) => codigo(Math.floor(j / porProc('rl_procedimento_cid'))) + cid(j))],
    ['rl_procedimento_cid_layout.txt', layout(['CO_PROCEDIMENTO,10,1,10,VARCHAR2', `CO_CID,${largCid},11,${10 + largCid},VARCHAR2`], colunas('rl_procedimento_cid'), 10 + largCid)],
  );
  const soma = partes.reduce((s, [, dados]) => s + dados.length, 0);
  return { zip: zipar(partes, 1), somaMB: soma / MB, cidMB: partes[6]![1].length / MB, largCid };
}

let pasta = '';
let pacote = '';
let teto: ReturnType<typeof pacoteNoTeto>;

beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'omni-sigtap-memoria-'));
  writeFileSync(join(pasta, 'filho.ts'), FILHO);
  pacote = join(pasta, 'filho.cjs');
  buildSync({
    entryPoints: [join(pasta, 'filho.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: pacote,
    nodePaths: [join(RAIZ, 'node_modules')],
    logLevel: 'silent',
  });
  const bomba = Buffer.alloc(64 * MB, 0x0a);
  writeFileSync(
    join(pasta, 'bomba.zip'),
    zipar(
      [
        ['tb_procedimento.txt', bomba],
        ['tb_procedimento_layout.txt', Buffer.from('Coluna,Tamanho,Inicio,Fim,Tipo\nCO_PROCEDIMENTO,10,1,10,VARCHAR2\n')],
      ],
      9,
    ),
  );
  teto = pacoteNoTeto();
  writeFileSync(join(pasta, 'teto.zip'), teto.zip);
}, 120_000);

afterAll(() => {
  if (pasta) rmSync(pasta, { recursive: true, force: true });
});

interface Medida {
  recusa: string | null;
  procedimentos: number | null;
  ocupacoes: number | null;
  cids: number | null;
  instrumentos: number | null;
  segundos: number;
  cpuSegundos: number;
  baseMB: number;
  retidoMB: number;
  /** O pico do RSS do filho (VmHWM) menos o RSS da base; null fora do Linux. */
  rssMB: number | null;
  /** O maior heap usado antes de uma coleta, menos a base. */
  picoMB: number;
  coletas: number;
}

/** Uma linha do --trace-gc: o heap usado antes da coleta é o primeiro número (MB). */
const COLETA = /: (?:Scavenge|Mark-Compact|Mark-Sweep|Mark-sweep|Minor Mark-Sweep)[^\d]*([\d.]+) \(([\d.]+)\) ->/;

async function medir(arquivo: string): Promise<Medida> {
  const filho = spawn(process.execPath, ['--max-old-space-size=512', '--expose-gc', '--trace-gc', pacote, join(pasta, arquivo)], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  let erro = '';
  filho.stdout.on('data', (d: Buffer) => (saida += d.toString()));
  filho.stderr.on('data', (d: Buffer) => (erro += d.toString()));
  const prazo = setTimeout(() => filho.kill('SIGKILL'), 170_000);
  const [codigo, sinal] = (await new Promise((ok) => filho.on('close', (c, s) => ok([c, s])))) as [number | null, string | null];
  clearTimeout(prazo);
  if (codigo !== 0) throw new Error(`processo filho falhou (${codigo} ${sinal ?? ''}): ${erro.slice(-1500)}`);
  const linhasDaSaida = saida.split('\n');
  const resultado = linhasDaSaida.find((l) => l.startsWith('RESULTADO '));
  if (!resultado) throw new Error(`processo filho sem resultado: ${saida.slice(-1500)}`);
  const m = JSON.parse(resultado.slice('RESULTADO '.length)) as Omit<Medida, 'picoMB' | 'coletas'>;
  let maior = 0;
  let coletas = 0;
  for (const l of linhasDaSaida) {
    const c = COLETA.exec(l);
    if (!c) continue;
    coletas++;
    maior = Math.max(maior, Number(c[1]));
  }
  const medida = { ...m, picoMB: +(maior - m.baseMB).toFixed(1), coletas };
  console.log(`[memória da SIGTAP] ${arquivo} ${JSON.stringify(medida)}`);
  return medida;
}

describe('SIGTAP: a memória da leitura do pacote (processo filho com 512 MB de heap)', () => {
  it('o caso da revisão (64 MiB de quebras de linha num zip de 64 KB) é recusado depressa e com pouca memória', async () => {
    const m = await medir('bomba.zip');
    expect(m.recusa).toBe('tb_procedimento.txt passa de 50.000 linhas');
    // Medido: cerca de 1 MB a mais de heap e uns 76 MB a mais de RSS (a parte descompactada, fora do heap), em 0,06 a
    // 0,08 s de CPU. Antes: mais de 512 MB de heap e o processo derrubado.
    expect(m.picoMB).toBeLessThan(32);
    if (m.rssMB !== null) expect(m.rssMB).toBeLessThan(128);
    expect(m.cpuSegundos).toBeLessThan(1);
  }, 180_000);

  it('o pior caso aceito, no teto de tudo, é lido sem derrubar o processo, com o pico do heap abaixo de 320 MB', async () => {
    const L = SIGTAP_MAX_LINES;
    // O pacote está mesmo no teto: os bytes da parte de CIDs e da soma (as linhas e as colunas saem das constantes).
    expect(teto.largCid).toBe(32);
    expect(teto.cidMB).toBeGreaterThan((SIGTAP_MAX_TABLE_BYTES / MB) * 0.98);
    expect(teto.somaMB).toBeGreaterThan((SIGTAP_MAX_TOTAL_BYTES / MB) * 0.99);
    expect(teto.somaMB).toBeLessThanOrEqual(SIGTAP_MAX_TOTAL_BYTES / MB);
    const m = await medir('teto.zip');
    expect(m.recusa).toBeNull();
    expect(m).toMatchObject({ procedimentos: L.tb_procedimento, ocupacoes: L.rl_procedimento_ocupacao, cids: L.rl_procedimento_cid, instrumentos: 3 * L.tb_procedimento });
    expect(m.coletas).toBeGreaterThan(0);
    expect(m.picoMB).toBeLessThan(320);
    expect(m.retidoMB).toBeLessThan(256);
  }, 180_000);
});
