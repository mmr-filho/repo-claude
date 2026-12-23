import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Memória da leitura do CSV da importação do legado (a revisão do conjunto da entrega 7), num processo filho com
 * --max-old-space-size=512 (o heap da produção). Os três arquivos da revisão têm 59 MB, abaixo do teto do envio
 * (60 MB):
 * - uma linha de dados com 59 milhões de separadores;
 * - um valor entre aspas com 59 MB de aspas dobradas;
 * - o cabeçalho com 59 milhões de colunas.
 * Antes, o leitor guardava todas as colunas do registro (o corte em 200 vinha depois) e juntava o valor entre aspas a
 * cada aspa dobrada: os três derrubavam o processo da API, de todas as instituições (o primeiro, também pelo envio).
 * Agora, o registro de mais de 8 Mi caracteres (uns 8 MB) é recusado antes de montar os valores. O pico do heap é o
 * maior heap usado logo antes de uma coleta (o que o --trace-gc imprime) ou logo depois da leitura, menos a base do
 * filho, que já tem os bytes do arquivo (fora do heap); o texto do arquivo (59 MB) entra no pico. Medido: de 59 a 67 MB
 * nos três, com menos de 1 s de CPU; o registro de 8 Mi caracteres no teto, uns 40 MB. Na busca do cabeçalho, 199
 * linhas de 300 mil separadores antes dele (57 MB): o separador de cada linha era contado na linha inteira, letra a
 * letra, com de 2 a 5 s de CPU; agora, nos 64 KB do começo, menos de 1 s. Dados sintéticos.
 */

const RAIZ = resolve(__dirname, '../../..');
const LEITURA = join(RAIZ, 'apps/api/src/modules/migracao/leitura');

const FILHO = `
import { lerTabela } from '${LEITURA}';

const MB = 1048576;
const gc = globalThis.gc;
const cabecalho = Buffer.from('nome;cpf;data_nascimento;sexo\\n');
const arquivos = {
  separadores: () => Buffer.concat([cabecalho, Buffer.from('Pessoa Sintetica;'), Buffer.alloc(59 * MB, ';'), Buffer.from('\\n')]),
  aspas: () => Buffer.concat([cabecalho, Buffer.from('"'), Buffer.alloc(59 * MB, '"'), Buffer.from('";1;2;3\\n')]),
  cabecalho: () => Buffer.concat([Buffer.from('nome;cpf'), Buffer.alloc(59 * MB, ';'), Buffer.from('\\nA;1\\n')]),
  // O registro legítimo de 8 MB (no teto): um valor entre aspas só de aspas dobradas (4 MB depois de juntadas).
  'aspas-no-teto': () => Buffer.concat([cabecalho, Buffer.from('"'), Buffer.alloc(8 * MB - 8, '"'), Buffer.from('";1;2;3\\n')]),
  // 199 linhas de 300 mil separadores antes do cabeçalho (57 MB): a busca do cabeçalho mede cada uma.
  'separadores-antes-do-cabecalho': () => Buffer.from((';'.repeat(300_000) + '\\n').repeat(199) + 'nome;cpf\\nA;1\\n'),
};
const bytes = arquivos[process.argv[2]]();
gc();
gc();
const base = process.memoryUsage().heapUsed;
const cpu = process.cpuUsage();
let recusa = null;
let lidas = null;
try {
  lidas = [...lerTabela(bytes).linhas()].map((l) => ({ linha: l.linha, colunas: l.valores.length, tamanho: l.valores[0].length }));
} catch (e) {
  recusa = e.message;
}
const { user, system } = process.cpuUsage(cpu);
// O heap logo depois da leitura, antes de qualquer coleta: o texto do arquivo ainda conta, mesmo sem coleta no meio.
const depois = process.memoryUsage().heapUsed;
console.log('RESULTADO ' + JSON.stringify({ recusa, lidas, baseMB: +(base / MB).toFixed(1), depoisMB: +(depois / MB).toFixed(1), cpuSegundos: +((user + system) / 1e6).toFixed(2) }));
`;

let pasta = '';
let pacote = '';

beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'omni-csv-memoria-'));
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
    // O erro de regra (DomainError) vem do @nestjs/common, que só pede estes dois pacotes quando usados.
    external: ['class-transformer', 'class-validator'],
    nodePaths: [join(RAIZ, 'node_modules')],
    logLevel: 'silent',
  });
});

afterAll(() => {
  if (pasta) rmSync(pasta, { recursive: true, force: true });
});

interface Medida {
  recusa: string | null;
  lidas: { linha: number; colunas: number; tamanho: number }[] | null;
  baseMB: number;
  depoisMB: number;
  cpuSegundos: number;
  /** O maior heap usado antes de uma coleta ou logo depois da leitura, menos a base. */
  picoMB: number;
}

/** Uma linha do --trace-gc: o heap usado antes da coleta é o primeiro número (MB). */
const COLETA = /: (?:Scavenge|Mark-Compact|Mark-Sweep|Mark-sweep|Minor Mark-Sweep)[^\d]*([\d.]+) \(([\d.]+)\) ->/;

async function medir(arquivo: 'separadores' | 'aspas' | 'cabecalho' | 'aspas-no-teto' | 'separadores-antes-do-cabecalho'): Promise<Medida> {
  const filho = spawn(process.execPath, ['--max-old-space-size=512', '--expose-gc', '--trace-gc', pacote, arquivo], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  let erro = '';
  filho.stdout.on('data', (d: Buffer) => (saida += d.toString()));
  filho.stderr.on('data', (d: Buffer) => (erro += d.toString()));
  const prazo = setTimeout(() => filho.kill('SIGKILL'), 100_000);
  const [codigo, sinal] = (await new Promise((ok) => filho.on('close', (c, s) => ok([c, s])))) as [number | null, string | null];
  clearTimeout(prazo);
  if (codigo !== 0) throw new Error(`processo filho falhou (${codigo} ${sinal ?? ''}): ${erro.slice(-1500)}`);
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
  console.log(`[memória do CSV] ${arquivo} ${JSON.stringify(medida)}`);
  return medida;
}

describe('migração: a memória da leitura do CSV (processo filho com 512 MB de heap)', () => {
  it('os três arquivos de 59 MB da revisão são recusados pelo teto do registro, depressa e com pouca memória', async () => {
    const recusa = (linha: number) => `O registro da linha ${linha} passa de 8 Mi caracteres (uns 8 MB): confira se falta a aspa que fecha um valor (sem ela, o resto do arquivo vira um valor só).`;
    for (const [arquivo, linha] of [
      ['separadores', 2],
      ['aspas', 2],
      ['cabecalho', 1],
    ] as const) {
      const m = await medir(arquivo);
      expect(m.recusa).toBe(recusa(linha));
      // O texto do arquivo (59 MB) e pouco mais. Antes: o processo derrubado.
      expect(m.picoMB).toBeLessThan(128);
      expect(m.cpuSegundos).toBeLessThan(2);
    }
  }, 300_000);

  it('o registro de 8 MB (no teto) de aspas dobradas é lido inteiro, com o valor juntado uma vez só', async () => {
    const m = await medir('aspas-no-teto');
    expect(m.recusa).toBeNull();
    expect(m.lidas).toEqual([{ linha: 2, colunas: 4, tamanho: 4 * 1024 * 1024 - 4 }]);
    expect(m.picoMB).toBeLessThan(128);
    expect(m.cpuSegundos).toBeLessThan(2);
  }, 120_000);

  it('199 linhas de 300 mil separadores antes do cabeçalho: o separador de cada uma sai do começo da linha', async () => {
    const m = await medir('separadores-antes-do-cabecalho');
    expect(m.recusa).toBeNull();
    expect(m.lidas).toEqual([{ linha: 201, colunas: 2, tamanho: 1 }]);
    expect(m.picoMB).toBeLessThan(128);
    // Medido: uns 0,5 s. Antes, de 2,1 a 3,9 s aqui (4,8 s na conferência): o processo parado nesse tempo.
    expect(m.cpuSegundos).toBeLessThan(1.5);
  }, 120_000);
});
