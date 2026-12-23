import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseCsv, tableFromCsv } from '../src/modules/admin/csv';

/**
 * Leitura das planilhas do CNES (profissionais e equipes, admin/csv.ts), com os tetos da conferência da entrega 7: cada
 * registro até 65.536 caracteres e até 50.000 linhas com valor (o cabeçalho conta), conferidos antes de montar os
 * valores, que saem de fatias do texto. Antes, cada valor era montado letra a letra e não havia teto: um valor entre
 * aspas de 7,4 milhões de "Ā" (o JSON de 14,1 MB que a rota aceita) usava uns 420 MB só na leitura e derrubava o
 * processo da API, de todas as instituições, com o heap de 512 MB da produção; 5 milhões de linhas curtas derrubavam a
 * leitura sozinha. A memória é medida num processo filho com --max-old-space-size=512: o pico é o maior heap usado logo
 * antes de uma coleta (o que o --trace-gc imprime) ou logo depois da leitura, menos a base do filho, que já tem o
 * texto. Dados sintéticos (nomes inventados, sem CPF nem CNS).
 */

const RAIZ = resolve(__dirname, '../../..');
const LEITOR = join(RAIZ, 'apps/api/src/modules/admin/csv');
const COLUNAS = { name: ['nome'], cbo: ['cbo'], cnes: ['cnes', 'unidade'], cns: ['cns', 'n_do_cartao_sus'] };

describe('CNES: a leitura da planilha', () => {
  it('lê como antes: separador da primeira linha, aspas (com separador, quebra e aspas dobradas), BOM, CRLF e CR', () => {
    expect(parseCsv('\uFEFFnome;cbo;cnes\r\n"Ana ""Bia""; Souza";225125;"1\n2"\r\n\r\n;;\nCaio,Lima;515105;3\rDora;223505')).toEqual([
      ['nome', 'cbo', 'cnes'],
      ['Ana "Bia"; Souza', '225125', '1\n2'],
      ['Caio,Lima', '515105', '3'],
      ['Dora', '223505'],
    ]);
    // O separador é o que mais aparece na primeira linha; no empate, ponto e vírgula, depois vírgula.
    expect(parseCsv('a,b;c\n1,2;3')).toEqual([
      ['a,b', 'c'],
      ['1,2', '3'],
    ]);
    expect(parseCsv('a\tb\tc,d\n1\t2\t3,4')).toEqual([
      ['a', 'b', 'c,d'],
      ['1', '2', '3,4'],
    ]);
    expect(parseCsv('a,b\tc\n1,2\t3')).toEqual([
      ['a', 'b\tc'],
      ['1', '2\t3'],
    ]);
    // Aspa sem fechar: o resto do texto é o valor, como antes.
    expect(parseCsv('nome;cbo\n"Eva;1\nFabio;2')).toEqual([['nome', 'cbo'], ['Eva;1\nFabio;2']]);
    const t = tableFromCsv('Nome;CBO;Unidade;Nº do Cartão SUS\n Gil Ramos ;225125;3331326;\n', COLUNAS);
    expect(t).toEqual({
      headers: ['nome', 'cbo', 'unidade', 'n_do_cartao_sus'],
      found: ['cbo', 'cnes', 'cns', 'name'],
      rows: [{ line: 2, values: { name: 'Gil Ramos', cbo: '225125', cnes: '3331326', cns: '' } }],
    });
  });

  it('o registro de 65.536 caracteres passa; o de 65.537 é recusado (422) com a linha em que começa, também entre aspas', () => {
    const nome = (n: number) => 'Ā'.repeat(n - ';225125;1'.length);
    expect(parseCsv(`nome;cbo;cnes\n${nome(65_536)};225125;1\n`)[1]![0]).toHaveLength(65_536 - 9);
    const recusa = (texto: string) => {
      try {
        parseCsv(texto);
      } catch (e) {
        return { code: (e as { code?: string }).code, status: (e as { status?: number }).status, message: (e as Error).message };
      }
      return null;
    };
    const mensagem = (linha: number) => `O registro da linha ${linha} passa de 65.536 caracteres: confira se falta a aspa que fecha um valor (sem ela, o resto da planilha vira um valor só).`;
    expect(recusa(`nome;cbo;cnes\n${nome(65_537)};225125;1\n`)).toEqual({ code: 'PLANILHA_INVALIDA', status: 422, message: mensagem(2) });
    // Um valor entre aspas com quebras de linha é um registro só: conta desde a linha em que começa.
    expect(recusa(`nome;cbo;cnes\nIris;1;2\n"${'linha\n'.repeat(11_000)}";1;2\n`)).toEqual({ code: 'PLANILHA_INVALIDA', status: 422, message: mensagem(3) });
    // O cabeçalho também.
    expect(recusa(';'.repeat(65_537))).toEqual({ code: 'PLANILHA_INVALIDA', status: 422, message: mensagem(1) });
  });

  it('até 50.000 linhas com valor (o cabeçalho conta; as em branco, não)', () => {
    const planilha = (n: number) => 'nome;cbo;cnes\n' + 'Joana Silva;225125;1\n\n;;\n'.repeat(n - 1);
    expect(parseCsv(planilha(50_000))).toHaveLength(50_000);
    expect(() => parseCsv(planilha(50_001))).toThrow('A planilha passa de 50.000 linhas: separe em arquivos menores.');
  });
});

const FILHO = `
import { tableFromCsv } from '${LEITOR}';

const MB = 1048576;
const gc = globalThis.gc;
const textos = {
  // O caso da conferência: um valor entre aspas de 7,4 milhões de "Ā" (o JSON da rota tem 14,1 MB, abaixo dos 15 MB).
  'aspas-7,4Mi': () => 'nome;cbo;cnes\\n"' + 'Ā'.repeat(7_400_000) + '";225125;1\\n',
  // 5 milhões de linhas curtas (10 milhões de caracteres, o teto da rota).
  'linhas-5Mi': () => 'nome;cbo;cnes\\n' + 'a\\n'.repeat(4_999_993),
};
const texto = textos[process.argv[2]]();
gc();
gc();
const base = process.memoryUsage().heapUsed;
const cpu = process.cpuUsage();
let recusa = null;
try {
  tableFromCsv(texto, { name: ['nome'], cbo: ['cbo'], cnes: ['cnes'] });
} catch (e) {
  recusa = { code: e.code, status: e.status, message: e.message };
}
const { user, system } = process.cpuUsage(cpu);
const depois = process.memoryUsage().heapUsed;
console.log('RESULTADO ' + JSON.stringify({ recusa, caracteres: texto.length, baseMB: +(base / MB).toFixed(1), depoisMB: +(depois / MB).toFixed(1), cpuSegundos: +((user + system) / 1e6).toFixed(2) }));
`;

let pasta = '';
let pacote = '';

beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'omni-cnes-csv-memoria-'));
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
  recusa: { code: string; status: number; message: string } | null;
  caracteres: number;
  baseMB: number;
  depoisMB: number;
  cpuSegundos: number;
  /** O maior heap usado antes de uma coleta ou logo depois da leitura, menos a base. */
  picoMB: number;
}

/** Uma linha do --trace-gc: o heap usado antes da coleta é o primeiro número (MB). */
const COLETA = /: (?:Scavenge|Mark-Compact|Mark-Sweep|Mark-sweep|Minor Mark-Sweep)[^\d]*([\d.]+) \(([\d.]+)\) ->/;

async function medir(texto: 'aspas-7,4Mi' | 'linhas-5Mi'): Promise<Medida> {
  const filho = spawn(process.execPath, ['--max-old-space-size=512', '--expose-gc', '--trace-gc', pacote, texto], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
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
  console.log(`[memória da planilha do CNES] ${texto} ${JSON.stringify(medida)}`);
  return medida;
}

describe('CNES: a memória da leitura da planilha (processo filho com 512 MB de heap)', () => {
  it('o valor entre aspas de 7,4 milhões de "Ā" é recusado sem montar o valor', async () => {
    const m = await medir('aspas-7,4Mi');
    expect(m.caracteres).toBe(7_400_026);
    expect(m.recusa).toEqual({
      code: 'PLANILHA_INVALIDA',
      status: 422,
      message: 'O registro da linha 2 passa de 65.536 caracteres: confira se falta a aspa que fecha um valor (sem ela, o resto da planilha vira um valor só).',
    });
    // Antes: uns 420 MB a mais e 2 s de CPU na leitura, sem recusa (pela rota, o processo caía).
    expect(m.picoMB).toBeLessThan(64);
    expect(m.cpuSegundos).toBeLessThan(1);
  }, 120_000);

  it('5 milhões de linhas curtas são recusadas pela quantidade de linhas', async () => {
    const m = await medir('linhas-5Mi');
    expect(m.caracteres).toBe(10_000_000);
    expect(m.recusa).toEqual({ code: 'PLANILHA_INVALIDA', status: 422, message: 'A planilha passa de 50.000 linhas: separe em arquivos menores.' });
    // Antes: o processo derrubado (heap esgotado).
    expect(m.picoMB).toBeLessThan(64);
    expect(m.cpuSegundos).toBeLessThan(1);
  }, 120_000);
});
