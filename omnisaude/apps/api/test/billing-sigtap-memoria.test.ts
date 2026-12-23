import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { applyMigrations } from '@omnisaude/database';
import { buildSync } from 'esbuild';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SIGTAP_MAX_CELLS, SIGTAP_MAX_LINE_CHARS, SIGTAP_MAX_LINES, SIGTAP_MAX_TABLE_BYTES } from '../src/modules/billing/sigtap-parser';
import { pgAvailable, TEST_PG } from './harness';

/**
 * Memória da carga do pacote da SIGTAP (entrega 7, o teto da carga), num processo filho com --max-old-space-size=512
 * (o heap da produção). O pico do heap é o maior heap usado logo antes de uma coleta (o que o --trace-gc imprime),
 * menos a base do filho; o retido é medido depois do coletor (gc()). O tempo de relógio sai só na medida impressa; a
 * asserção de "depressa" é pelo tempo de CPU do filho, que pouco muda com a máquina carregada.
 * - O caso da revisão: um zip honesto de uns 64 KB com 64 MiB de quebras de linha na tabela de procedimentos. Antes,
 *   derrubava o processo (todas as instituições) em uns 4 s; agora, recusado pelo teto da parte (24 MiB), sem
 *   descompactar. As mesmas quebras na tabela de CIDs (teto de 64 MiB) são descompactadas e recusadas na quebra
 *   1.500.001, com a parte descompactada fora do heap.
 * - O pior caso aceito, a carga inteira (a leitura e a gravação no banco, a mesma de loadSigtap), com um lastro de 66
 *   MB no filho (o que a API ocupa) além do cliente do Prisma: as quatro tabelas no teto de linhas, os layouts no teto
 *   de linhas × colunas (com colunas de largura 1, dentro da soma das larguras) e a de procedimentos no teto de bytes
 *   (24 MiB, com nomes largos). É o pior caso do heap: os procedimentos viram lista e os textos deles passam pelo
 *   Prisma; as tabelas de pares são lidas e gravadas em lotes (o texto delas fica fora do heap, e cada valor tem até 10
 *   caracteres), e os bytes delas além do teto de linhas não mudam o heap. Medido: de 142 a 146 MB de pico acima da
 *   base (de 251 a 255 MB de heap com o lastro e o Prisma), uns 35 MB retidos depois (os argumentos das últimas
 *   chamadas, que o Prisma guarda), em 22 a 24 s (uns 10 s de CPU). Antes da correção e7kc (createMany em lotes de
 *   5.000, com todas as listas), um pacote do tamanho do real (5 mil procedimentos, 200 mil ocupações e 300 mil CIDs)
 *   já chegava a 341 MB acima da base, e o pior caso derrubava o processo. O orçamento de uma carga do processo é de
 *   uns 250 MB (docs/RELATORIOS.md).
 * Dados sintéticos (códigos e nomes inventados).
 */

const RAIZ = resolve(__dirname, '../../..');
const SIGTAP = join(RAIZ, 'apps/api/src/modules/billing/sigtap-parser');
const CLIENTE = join(RAIZ, 'packages/database/src/generated/tenant/client');
const MB = 1024 * 1024;
const enabled = await pgAvailable();
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BANCO = `tenant_db_t_sigtapmemoria${SUFIXO}`;

/**
 * O que roda no processo filho: abre o pacote do arquivo e, com o banco, grava (writeSigtap, na transação da carga).
 * Antes da base: a conexão do Prisma e o lastro.
 */
const FILHO = `
import { readFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '${CLIENTE}';
import { openSigtapZip, writeSigtap } from '${SIGTAP}';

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
const [arquivo, banco, lastroMB] = process.argv.slice(2);
const db = banco ? new PrismaClient({ adapter: new PrismaPg({ connectionString: banco }) }) : null;
if (db) await db.$queryRawUnsafe('SELECT 1');
// O lastro: objetos pequenos até o heap crescer o pedido, conferido depois do coletor.
const lastro = [];
gc();
const vazio = process.memoryUsage().heapUsed;
const cresceu = () => process.memoryUsage().heapUsed - vazio >= Number(lastroMB) * MB;
while (Number(lastroMB) > 0 && !(cresceu() && (gc(), cresceu()))) for (let i = 0; i < 20000; i++) lastro.push({ i, s: 'lastro ' + lastro.length });
const zip = readFileSync(arquivo);
gc();
gc();
const base = process.memoryUsage();
const cpu = process.cpuUsage();
const t0 = performance.now();
let gravado = null;
let recusa = null;
try {
  const pacote = openSigtapZip(zip);
  if (db) gravado = await writeSigtap(db, pacote, '209912');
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
  gravado,
  segundos: +segundos.toFixed(2),
  cpuSegundos: +((user + system) / 1e6).toFixed(2),
  lastroMB: +((base.heapUsed - vazio) / MB).toFixed(1),
  baseMB: +(base.heapUsed / MB).toFixed(1),
  retidoMB: +((fim.heapUsed - base.heapUsed) / MB).toFixed(1),
  rssMB: picoRss() === null ? null : +((picoRss() - base.rss) / MB).toFixed(1),
  // O lastro é usado aqui, no fim: sem uso depois do laço, o V8 o deixaria para o coletor antes da base.
  objetosDoLastro: lastro.length,
}));
if (db) await db.$disconnect();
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

type Tabela = keyof typeof SIGTAP_MAX_LINES;
const L = SIGTAP_MAX_LINES;
const colunasNoTeto = (t: Tabela) => Math.floor(SIGTAP_MAX_CELLS / L[t]);

/** O layout com as colunas dadas e colunas de largura 1 espalhadas pela linha, até o teto de linhas × colunas. */
function layout(colunas: string[], t: Tabela, largura: number): Buffer {
  const extras = Array.from({ length: colunasNoTeto(t) - colunas.length }, (_, i) => `X${i},1,${1 + (i % largura)},${1 + (i % largura)},CHAR`);
  return Buffer.from(['Coluna,Tamanho,Inicio,Fim,Tipo', ...colunas, ...extras].join('\r\n'), 'latin1');
}

/** O pior caso aceito (ver o comentário do topo). */
function piorCaso(): { zip: Buffer; procMB: number; largura: number; somaLarguras: number } {
  const P = L.tb_procedimento;
  const porProc = (t: Tabela) => L[t] / P;
  const codigo = (i: number) => String(301_000_000 + i).padStart(10, '0');
  // A linha de procedimentos mais larga que cabe no teto de bytes da tabela, com o nome levando a sobra.
  const largura = Math.floor((SIGTAP_MAX_TABLE_BYTES.tb_procedimento - 1024) / P) - 2;
  const nome = largura - 86;
  const campos = ['TP_COMPLEXIDADE,1', 'TP_SEXO,1', 'QT_MAXIMA_EXECUCAO,4', 'QT_DIAS_PERMANENCIA,4', 'QT_PONTOS,4', 'VL_IDADE_MINIMA,4', 'VL_IDADE_MAXIMA,4'];
  const procCols = ['CO_PROCEDIMENTO,10,1,10,VARCHAR2', `NO_PROCEDIMENTO,${nome},11,${10 + nome},VARCHAR2`];
  let fim = 10 + nome;
  for (const c of [...campos, 'VL_SH,12', 'VL_SA,12', 'VL_SP,12', 'CO_FINANCIAMENTO,2', 'CO_RUBRICA,6', 'QT_TEMPO_PERMANENCIA,4', 'DT_COMPETENCIA,6']) {
    const [coluna, tamanho] = c.split(',') as [string, string];
    procCols.push(`${coluna},${tamanho},${fim + 1},${fim + Number(tamanho)},VARCHAR2`);
    fim += Number(tamanho);
  }
  // O nome com letras que variam de um procedimento para outro (um texto próprio por linha).
  const letras = (i: number) => Array.from({ length: nome }, (_, k) => String.fromCharCode(65 + ((i * 7 + k * 13) % 26))).join('');
  const zero = (n: number) => '0'.repeat(n);
  const partes: [string, Buffer][] = [
    ['tb_procedimento.txt', linhas(P, largura, (i) => codigo(i) + letras(i) + '2I0001' + zero(12) + '9999' + zero(12) + String(i % 100_000).padStart(12, '0') + zero(12) + '06' + zero(10) + '202611')],
    ['tb_procedimento_layout.txt', layout(procCols, 'tb_procedimento', largura)],
    ['rl_procedimento_ocupacao.txt', linhas(L.rl_procedimento_ocupacao, 16, (j) => codigo(Math.floor(j / porProc('rl_procedimento_ocupacao'))) + String(100_000 + (j % porProc('rl_procedimento_ocupacao'))))],
    ['rl_procedimento_ocupacao_layout.txt', layout(['CO_PROCEDIMENTO,10,1,10,VARCHAR2', 'CO_OCUPACAO,6,11,16,CHAR'], 'rl_procedimento_ocupacao', 16)],
    ['rl_procedimento_cid.txt', linhas(L.rl_procedimento_cid, 14, (j) => codigo(Math.floor(j / porProc('rl_procedimento_cid'))) + 'A' + String(j % porProc('rl_procedimento_cid')).padStart(3, '0'))],
    ['rl_procedimento_cid_layout.txt', layout(['CO_PROCEDIMENTO,10,1,10,VARCHAR2', 'CO_CID,4,11,14,VARCHAR2'], 'rl_procedimento_cid', 14)],
    ['rl_procedimento_registro.txt', linhas(L.rl_procedimento_registro, 12, (j) => codigo(Math.floor(j / porProc('rl_procedimento_registro'))) + '0' + (1 + (j % porProc('rl_procedimento_registro'))))],
    ['rl_procedimento_registro_layout.txt', layout(['CO_PROCEDIMENTO,10,1,10,VARCHAR2', 'CO_REGISTRO,2,11,12,VARCHAR2'], 'rl_procedimento_registro', 12)],
  ];
  return { zip: zipar(partes, 1), procMB: partes[0]![1].length / MB, largura, somaLarguras: largura + colunasNoTeto('tb_procedimento') - procCols.length };
}

/** As quebras de linha (64 MiB) na parte dada, com o resto do pacote de dois procedimentos. */
function bomba(arquivo: string): Buffer {
  const layoutProc = 'Coluna,Tamanho,Inicio,Fim,Tipo\nCO_PROCEDIMENTO,10,1,10,VARCHAR2\n';
  const partes: [string, Buffer][] = [
    ['tb_procedimento.txt', Buffer.from('0301060061\r\n0211020036\r\n')],
    ['tb_procedimento_layout.txt', Buffer.from(layoutProc)],
    ['rl_procedimento_cid_layout.txt', Buffer.from('Coluna,Tamanho,Inicio,Fim,Tipo\nCO_PROCEDIMENTO,10,1,10,VARCHAR2\nCO_CID,4,11,14,VARCHAR2\n')],
  ];
  const i = partes.findIndex(([nome]) => nome === arquivo);
  const quebras: [string, Buffer] = [arquivo, Buffer.alloc(64 * MB, 0x0a)];
  if (i >= 0) partes[i] = quebras;
  else partes.push(quebras);
  return zipar(partes, 9);
}

let pasta = '';
let filho = '';
let pior: ReturnType<typeof piorCaso>;
const urlDoBanco = () => {
  const url = new URL(TEST_PG);
  return `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${BANCO}`;
};

async function noCluster(sql: string): Promise<void> {
  const c = new Client({ connectionString: TEST_PG });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  pasta = mkdtempSync(join(tmpdir(), 'omni-sigtap-memoria-'));
  writeFileSync(join(pasta, 'filho.ts'), FILHO);
  filho = join(pasta, 'filho.mjs');
  buildSync({
    entryPoints: [join(pasta, 'filho.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile: filho,
    nodePaths: [join(RAIZ, 'node_modules')],
    logLevel: 'silent',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
  writeFileSync(join(pasta, 'bomba.zip'), bomba('tb_procedimento.txt'));
  writeFileSync(join(pasta, 'bomba-cid.zip'), bomba('rl_procedimento_cid.txt'));
  if (!enabled) return;
  pior = piorCaso();
  writeFileSync(join(pasta, 'pior.zip'), pior.zip);
  await noCluster(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
  await noCluster(`CREATE DATABASE ${BANCO} OWNER omni_app`);
  await applyMigrations(urlDoBanco(), 'tenant');
}, 240_000);

afterAll(async () => {
  if (pasta) rmSync(pasta, { recursive: true, force: true });
  if (enabled) await noCluster(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`);
});

interface Medida {
  recusa: string | null;
  objetosDoLastro: number;
  gravado: { procedures: number; cboLinks: number; cidLinks: number } | null;
  segundos: number;
  cpuSegundos: number;
  lastroMB: number;
  baseMB: number;
  retidoMB: number;
  /** O pico do RSS do filho (VmHWM) menos o RSS da base; null fora do Linux. */
  rssMB: number | null;
  /** O maior heap usado antes de uma coleta, menos a base; e o mesmo heap inteiro (com o lastro e o Prisma). */
  picoMB: number;
  picoTotalMB: number;
  coletas: number;
}

/** Uma linha do --trace-gc: o heap usado antes da coleta é o primeiro número (MB). */
const COLETA = /: (?:Scavenge|Mark-Compact|Mark-Sweep|Mark-sweep|Minor Mark-Sweep)[^\d]*([\d.]+) \(([\d.]+)\) ->/;

async function medir(arquivo: string, banco = '', lastroMB = 0): Promise<Medida> {
  const args = ['--max-old-space-size=512', '--expose-gc', '--trace-gc', filho, join(pasta, arquivo), banco, String(lastroMB)];
  const processo = spawn(process.execPath, args, { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  let erro = '';
  processo.stdout.on('data', (d: Buffer) => (saida += d.toString()));
  processo.stderr.on('data', (d: Buffer) => (erro += d.toString()));
  const prazo = setTimeout(() => processo.kill('SIGKILL'), 280_000);
  const [codigo, sinal] = (await new Promise((ok) => processo.on('close', (c, s) => ok([c, s])))) as [number | null, string | null];
  clearTimeout(prazo);
  if (codigo !== 0) throw new Error(`processo filho falhou (${codigo} ${sinal ?? ''}): ${erro.slice(-1500)}`);
  const linhasDaSaida = saida.split('\n');
  const resultado = linhasDaSaida.find((l) => l.startsWith('RESULTADO '));
  if (!resultado) throw new Error(`processo filho sem resultado: ${saida.slice(-1500)}`);
  const m = JSON.parse(resultado.slice('RESULTADO '.length)) as Omit<Medida, 'picoMB' | 'picoTotalMB' | 'coletas'>;
  let maior = 0;
  let coletas = 0;
  for (const l of linhasDaSaida) {
    const c = COLETA.exec(l);
    if (!c) continue;
    coletas++;
    maior = Math.max(maior, Number(c[1]));
  }
  const medida = { ...m, picoMB: +(maior - m.baseMB).toFixed(1), picoTotalMB: +maior.toFixed(1), coletas };
  console.log(`[memória da SIGTAP] ${arquivo} ${JSON.stringify(medida)}`);
  return medida;
}

describe('SIGTAP: a memória da carga do pacote (processo filho com 512 MB de heap)', () => {
  it('o caso da revisão (64 MiB de quebras de linha num zip de 64 KB) é recusado depressa e com pouca memória', async () => {
    // Na tabela de procedimentos: o teto da parte recusa sem descompactar.
    const m = await medir('bomba.zip');
    expect(m.recusa).toBe('Arquivo ZIP inválido: tb_procedimento.txt passa de 24 MB descompactado');
    expect(m.picoMB).toBeLessThan(32);
    if (m.rssMB !== null) expect(m.rssMB).toBeLessThan(32);
    expect(m.cpuSegundos).toBeLessThan(1);
    // Na de CIDs (teto de 64 MiB): descompactada (fora do heap) e recusada na quebra 1.500.001. Medido: menos de 1 MB a
    // mais de heap e uns 64 MB a mais de RSS, em menos de 0,1 s de CPU. Antes: o processo derrubado.
    const cid = await medir('bomba-cid.zip');
    expect(cid.recusa).toBe('rl_procedimento_cid.txt passa de 1.500.000 linhas');
    expect(cid.picoMB).toBeLessThan(32);
    if (cid.rssMB !== null) expect(cid.rssMB).toBeLessThan(128);
    expect(cid.cpuSegundos).toBeLessThan(1);
  }, 120_000);

  it.runIf(enabled)(
    'o pior caso aceito é carregado inteiro (leitura e gravação no banco), com o lastro da API, sem passar de 200 MB acima da base',
    async () => {
      // O pacote está mesmo no teto: os bytes da tabela de procedimentos, a soma das larguras (as linhas e as colunas
      // saem das constantes).
      expect(pior.procMB).toBeGreaterThan((SIGTAP_MAX_TABLE_BYTES.tb_procedimento / MB) * 0.99);
      expect(pior.somaLarguras).toBeLessThanOrEqual(SIGTAP_MAX_LINE_CHARS);
      const m = await medir('pior.zip', urlDoBanco(), 66);
      expect(m.recusa).toBeNull();
      expect(m.gravado).toEqual({ procedures: L.tb_procedimento, cboLinks: L.rl_procedimento_ocupacao, cidLinks: L.rl_procedimento_cid });
      const c = new Client({ connectionString: urlDoBanco() });
      await c.connect();
      try {
        const { rows } = await c.query<{ p: number; o: number; c: number; i: number; largo: number }>(
          `SELECT (SELECT count(*) FROM sigtap_procedures)::int AS p, (SELECT count(*) FROM sigtap_procedure_cbo)::int AS o,
                (SELECT count(*) FROM sigtap_procedure_cid)::int AS c, (SELECT sum(cardinality(instruments)) FROM sigtap_procedures)::int AS i,
                (SELECT max(length(name)) FROM sigtap_procedures)::int AS largo`,
        );
        // Três instrumentos por procedimento (os registros 01 a 04: BPA-C, BPA-I e AIH duas vezes) e o nome largo
        // inteiro.
        expect(rows[0]).toEqual({ p: L.tb_procedimento, o: L.rl_procedimento_ocupacao, c: L.rl_procedimento_cid, i: 3 * L.tb_procedimento, largo: pior.largura - 86 });
      } finally {
        await c.end();
      }
      expect(m.lastroMB).toBeGreaterThanOrEqual(66);
      expect(m.coletas).toBeGreaterThan(0);
      // O orçamento de uma carga do processo é de uns 250 MB; o heap inteiro (com o lastro e o Prisma) fica longe dos
      // 512.
      expect(m.picoMB).toBeLessThan(200);
      expect(m.picoTotalMB).toBeLessThan(446);
      expect(m.retidoMB).toBeLessThan(80);
    },
    300_000,
  );
});
