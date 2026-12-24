import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseCsv, tableFromCsv } from '../src/modules/admin/csv';

/**
 * Leitura das planilhas do CNES (profissionais e equipes, admin/csv.ts), com os tetos da conferência da entrega 7: cada
 * registro até 65.536 caracteres e até 30.000 linhas com valor (o cabeçalho conta), conferidos antes de montar os
 * valores, que saem de fatias do texto. Depois do cabeçalho, só as colunas conhecidas viram texto. A memória é medida
 * num processo filho com --max-old-space-size=512, o heap da produção: o pico é o maior heap usado logo antes de uma
 * coleta (o que o --trace-gc imprime) ou logo depois da leitura, menos a base do filho, que já tem o texto. Dados
 * sintéticos (nomes inventados, sem CPF nem CNS).
 */

const RAIZ = resolve(__dirname, '../../..');
const LEITOR = join(RAIZ, 'apps/api/src/modules/admin/csv');
const COLUNAS = { name: ['nome'], cbo: ['cbo'], cnes: ['cnes', 'unidade'], cns: ['cns', 'n_do_cartao_sus'] };
/**
 * Limites dos picos medidos nos filhos (MiB acima da base), com folga sobre o medido no código de hoje e abaixo do alvo
 * de uns 130 MiB por operação pesada da correção 7.1, conferido na API compilada (que conta também o corpo do pedido e
 * o Nest).
 */
const LIMITE_CELULAS_MB = 32;
const LIMITE_PREVIA_MB = 50;
const LIMITE_APLICACAO_MB = 100;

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
    // Só as colunas conhecidas viram texto, e duas delas podem ser a mesma coluna da planilha. A linha que só tem valor
    // numa coluna que não é conhecida conta como antes (o line é a ordem entre as linhas com valor).
    expect(tableFromCsv('x;nome;y\n;Hugo Lima;\n;;z\n;;\n;Ivo Reis\n', { name: ['nome'], apelido: ['apelido', 'nome'], cbo: ['cbo'] })).toEqual({
      headers: ['x', 'nome', 'y'],
      found: ['apelido', 'name'],
      rows: [
        { line: 2, values: { apelido: 'Hugo Lima', name: 'Hugo Lima' } },
        { line: 3, values: { apelido: '', name: '' } },
        { line: 4, values: { apelido: 'Ivo Reis', name: 'Ivo Reis' } },
      ],
    });
    // A linha só com espaços não conta: os mesmos espaços do trim(), em todas as 65.536 unidades do UTF-16 (menos as
    // que a leitura recusa ou trata: os caracteres de controle, as quebras, a aspa e o separador).
    const especiais = new Set([0x0a, 0x0d, 0x22, 0x3b]);
    const unidades = Array.from({ length: 0x10000 }, (_, c) => String.fromCharCode(c)).filter((c) => !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(c) && !especiais.has(c.charCodeAt(0)));
    for (let i = 0; i < unidades.length; i += 20_000) {
      const parte = unidades.slice(i, i + 20_000);
      expect(parseCsv(`h\n${parte.join('\n')}`).slice(1)).toEqual(parte.filter((c) => c.trim() !== '').map((c) => [c]));
    }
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

  it('até 30.000 linhas com valor (o cabeçalho conta; as em branco, não)', () => {
    const planilha = (n: number) => 'nome;cbo;cnes\n' + 'Joana Silva;225125;1\n\n;;\n'.repeat(n - 1);
    expect(parseCsv(planilha(30_000))).toHaveLength(30_000);
    expect(tableFromCsv(planilha(30_000), COLUNAS).rows).toHaveLength(29_999);
    expect(() => parseCsv(planilha(30_001))).toThrow('A planilha passa de 30.000 linhas: separe em arquivos menores.');
    expect(() => tableFromCsv(planilha(30_001), COLUNAS)).toThrow('A planilha passa de 30.000 linhas: separe em arquivos menores.');
  });

  it('recusa (422) a planilha com caractere de controle, citando a linha física; TAB, CR e LF passam como antes', () => {
    const recusa = (texto: string) => {
      try {
        parseCsv(texto);
      } catch (e) {
        return { code: (e as { code?: string }).code, status: (e as { status?: number }).status, message: (e as Error).message };
      }
      return null;
    };
    const mensagem = (linha: string) => ({ code: 'PLANILHA_INVALIDA', status: 422, message: `A linha ${linha} da planilha tem um caractere de controle: salve de novo como CSV e envie.` });
    expect(recusa('nome;cbo;cnes\nAna Lima;225125;1\nBia\x01 Souza;225125;2\n')).toEqual(mensagem('3'));
    expect(recusa('nome;cbo;cnes\nAna\x00 Lima;225125;1\n')).toEqual(mensagem('2'));
    expect(recusa('no\x1Fme;cbo;cnes\nAna Lima;225125;1\n')).toEqual(mensagem('1'));
    // A linha física: CR+LF conta uma quebra, o CR sozinho também conta; dentro das aspas também.
    expect(recusa('nome;cbo\r\nAna;1\r\nBia;2\r\n\x7F;3')).toEqual(mensagem('4'));
    expect(recusa('nome;cbo\rAna;1\r"Bia\nCa\x0Bio";2')).toEqual(mensagem('4'));
    expect(recusa('nome;cbo;cnes\n' + 'Ana Lima;225125;1\n'.repeat(1232) + 'Bia\x0C;1;2\n')).toEqual(mensagem('1.234'));
    // TAB (separador ou dentro do valor), CR e LF não são recusados: a leitura é a de antes.
    expect(parseCsv('nome\tcbo\tcnes\r\nAna Lima\t225125\t1\rBia\t223505\t2\n')).toEqual([
      ['nome', 'cbo', 'cnes'],
      ['Ana Lima', '225125', '1'],
      ['Bia', '223505', '2'],
    ]);
    expect(parseCsv('nome;cbo\n"Ana\tLima\r\nSouza";225125\n')).toEqual([
      ['nome', 'cbo'],
      ['Ana\tLima\r\nSouza', '225125'],
    ]);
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
  // 29.999 linhas de 100 células de um "Ā" (6 milhões de caracteres), com 3 colunas conhecidas e 97 desconhecidas.
  'celulas-30mil': () => ['nome', 'cbo', 'cnes', ...Array(97).fill('x')].join(';') + '\\n' + (Array(100).fill('Ā').join(';') + '\\n').repeat(29_999),
};
const texto = textos[process.argv[2]]();
gc();
gc();
const base = process.memoryUsage().heapUsed;
const cpu = process.cpuUsage();
let recusa = null;
let tabela = null;
try {
  tabela = tableFromCsv(texto, { name: ['nome'], cbo: ['cbo'], cnes: ['cnes'] });
} catch (e) {
  recusa = { code: e.code, status: e.status, message: e.message };
}
const { user, system } = process.cpuUsage(cpu);
// Com a tabela lida ainda guardada.
const depois = process.memoryUsage().heapUsed;
console.log('RESULTADO ' + JSON.stringify({ recusa, linhas: tabela && tabela.rows.length, caracteres: texto.length, baseMB: +(base / MB).toFixed(1), depoisMB: +(depois / MB).toFixed(1), cpuSegundos: +((user + system) / 1e6).toFixed(2) }));
`;

/**
 * O serviço das planilhas de verdade (admin/cnes.service.ts) num processo filho, com o banco, o armazenamento, o
 * cadastro de usuários e o uuidv7 falsos: a prévia dos profissionais (a resposta lida até o fim, como a rota a escreve)
 * e a aplicação de uma prévia (a resposta em JSON, como o Nest a escreve). O banco falso guarda os argumentos das
 * últimas 100 chamadas, como o anel do Prisma, e a trilha é a de verdade (o hash do conteúdo). As planilhas ficam no
 * teto de linhas, perto dos 10 milhões de caracteres e dos 15 MB do corpo da rota.
 */
const SERVICO = `
import 'reflect-metadata';
import { CnesService } from '${join(RAIZ, 'apps/api/src/modules/admin/cnes.service')}';
import { AdminService } from './falsos/admin';
import { StorageService } from './falsos/storage';

const MB = 1048576;
const gc = globalThis.gc;
const [caso, nomePlanilha] = process.argv.slice(2);
const num = (i, w) => String(i).padStart(w, '0');
const PROF = 'nome;cbo;cnes;cpf;cns;ine;papel;conselho;email;telefone';
const linha = (i, nome) => nome + ' ' + num(i, 6) + ';225125;9000011;;;;;CRM ' + num(i, 6) + ';p' + num(i, 6) + '@exemplo.test;6399' + num(i, 7);
const planilhas = {
  // 29.999 linhas de 317 caracteres: o nome com 100 "Ā" e 70 colunas a mais com um "Ā" cada (14,7 MB de corpo).
  'celulas-nome': () => {
    const partes = [PROF + ';x'.repeat(70)];
    for (let i = 0; i < 29_999; i++) partes.push(linha(i, 'Pessoa ' + 'Ā'.repeat(100)) + ';Ā'.repeat(70));
    return partes.join('\\n') + '\\n';
  },
  // 29.999 linhas de 287 caracteres: o nome com 210 "Ā" (15,0 MB de corpo), todas válidas (pré-cadastros).
  'nome-longo': () => {
    const partes = [PROF];
    for (let i = 0; i < 29_999; i++) partes.push(linha(i, 'Pessoa ' + 'Ā'.repeat(210)));
    return partes.join('\\n') + '\\n';
  },
};
const csv = planilhas[nomePlanilha]();

const anel = [];
const guardar = (args) => {
  anel.push(args);
  if (anel.length > 100) anel.shift();
};
const importacoes = new Map();
let ids = 0;
const db = {
  unit: { findMany: async (a) => (guardar(a), [{ id: 'unidade-centro', cnes: '9000011', name: 'UBS Centro' }]) },
  team: { findMany: async (a) => (guardar(a), []), findUnique: async (a) => (guardar(a), null) },
  user: { findMany: async (a) => (guardar(a), []), findUnique: async (a) => (guardar(a), null) },
  cnesImport: {
    create: async (a) => {
      guardar(a);
      const imp = { id: 'importacao-' + ++ids, ...a.data, status: 'PREVIA' };
      importacoes.set(imp.id, imp);
      return imp;
    },
    findUnique: async (a) => {
      guardar(a);
      const imp = importacoes.get(a.where.id);
      if (!imp) return null;
      return a.select ? Object.fromEntries(Object.keys(a.select).map((k) => [k, imp[k]])) : imp;
    },
    update: async (a) => {
      guardar(a);
      Object.assign(importacoes.get(a.where.id), a.data);
      return { id: a.where.id };
    },
  },
  cnesProfessional: { create: async (a) => (guardar(a), { id: 'pre-cadastro-' + ++ids }), findMany: async (a) => (guardar(a), []) },
  teamMember: { findFirst: async () => null, create: async () => ({}), update: async () => ({}) },
  auditEntry: { findFirst: async () => null, create: async (a) => (guardar(a), { hash: a.data.hash, seq: 1n }) },
  $executeRaw: async () => 0,
  // O marcador da prévia e as páginas do payload das prévias de antes do armazenamento.
  $queryRaw: async (partes, ...valores) => {
    guardar(valores);
    const sql = partes.join('?');
    const payload = importacoes.get(valores[0]).payload;
    if (sql.includes('jsonb_array_length')) return [{ storageKey: payload.storageKey ?? null, linhas: payload.linhas ?? null, antigas: payload.rows ? payload.rows.length : null }];
    if (sql.includes('jsonb_array_elements')) return payload.rows.slice(valores[1], valores[2]).map((l) => ({ linha: l }));
    throw new Error('consulta desconhecida: ' + sql);
  },
};
db.$transaction = async (fn) => fn(db);
const ctx = { db, tenant: { id: 'instituicao-teste', slug: 'teste' }, session: { userId: 'gestora', unitId: 'unidade-centro', role: 'GESTOR', mfa: false }, ip: '127.0.0.1' };
const service = new CnesService({ CNES_API_URL: 'http://cnes.invalido' }, new AdminService(), new StorageService());

async function previa() {
  const r = await service.previewProfessionals(ctx, csv);
  let bytes = 0;
  let inicio = '';
  if (r.corpo) {
    for await (const pedaco of r.corpo) {
      if (!inicio) inicio = pedaco.toString('utf8', 0, 300);
      bytes += pedaco.length;
    }
  } else {
    // A prévia de antes da 7.1 devolvia o objeto, e o Nest o escrevia com JSON.stringify.
    const tudo = Buffer.from(JSON.stringify(r));
    bytes = tudo.length;
    inicio = tudo.toString('utf8', 0, 300);
  }
  return { bytes, importId: /"importId":"([^"]+)"/.exec(inicio)[1], summary: JSON.parse(/"summary":(\\{[^}]*\\})/.exec(inicio)[1]) };
}

async function aplicar(importId) {
  const r = await service.applyProfessionals(ctx, importId, { createAccess: false });
  return { staged: r.staged.length, errors: r.errors.length, bytes: Buffer.byteLength(JSON.stringify(r)) };
}

async function principal() {
  const importId = caso === 'aplicar' ? (await previa()).importId : '';
  gc();
  gc();
  const base = process.memoryUsage().heapUsed;
  const cpu = process.cpuUsage();
  console.log('MARCA inicio');
  const resultado = caso === 'previa' ? await previa() : await aplicar(importId);
  console.log('MARCA fim');
  const { user, system } = process.cpuUsage(cpu);
  const depois = process.memoryUsage().heapUsed;
  console.log('RESULTADO ' + JSON.stringify({ resultado, caracteres: csv.length, baseMB: +(base / MB).toFixed(1), depoisMB: +(depois / MB).toFixed(1), cpuSegundos: +((user + system) / 1e6).toFixed(2) }));
}
principal().catch((e) => {
  console.error(e);
  process.exit(1);
});
`;

/** Os falsos do filho do serviço: o banco e a trilha (o hash de verdade), o armazenamento, os usuários e o uuidv7. */
const FALSOS: Record<string, string> = {
  'database.ts': `export { appendAudit } from '${join(RAIZ, 'packages/database/src/audit')}';
export class TenantNotFoundError extends Error {}
export class TenantUnavailableError extends Error {}
`,
  'storage.ts': `export class StorageService {
  objetos = new Map();
  async put(key, body) {
    this.objetos.set(key, body);
  }
  async get(key) {
    const b = this.objetos.get(key);
    if (!b) throw new Error('objeto ausente: ' + key);
    return b;
  }
}
`,
  'admin.ts': `export class AdminService {
  async addAssignment() {}
  async createUser(_ctx, input) {
    return { user: { id: 'usuario-' + input.cpf }, provisionalPassword: 'provisoria' };
  }
}
`,
  'pessoas-banco.ts': `import { randomUUID } from 'node:crypto';
export const uuidv7 = () => randomUUID();
`,
};

let pasta = '';
let pacote = '';
let pacoteServico = '';

beforeAll(async () => {
  pasta = mkdtempSync(join(tmpdir(), 'omni-cnes-csv-memoria-'));
  writeFileSync(join(pasta, 'filho.ts'), FILHO);
  pacote = join(pasta, 'filho.cjs');
  const comum = {
    bundle: true,
    platform: 'node' as const,
    format: 'cjs' as const,
    target: 'node22',
    alias: { '@omnisaude/shared': join(RAIZ, 'packages/shared/src/index.ts') },
    // O erro de regra (DomainError) vem do @nestjs/common, que só pede estes dois pacotes quando usados.
    external: ['class-transformer', 'class-validator'],
    nodePaths: [join(RAIZ, 'node_modules')],
    logLevel: 'silent' as const,
  };
  buildSync({ ...comum, entryPoints: [join(pasta, 'filho.ts')], outfile: pacote });
  mkdirSync(join(pasta, 'falsos'));
  for (const [nome, codigo] of Object.entries(FALSOS)) writeFileSync(join(pasta, 'falsos', nome), codigo);
  writeFileSync(join(pasta, 'servico.ts'), SERVICO);
  pacoteServico = join(pasta, 'servico.cjs');
  const falso = (nome: string) => () => ({ path: join(pasta, 'falsos', nome) });
  await build({
    ...comum,
    entryPoints: [join(pasta, 'servico.ts')],
    outfile: pacoteServico,
    // Os decoradores do Nest (experimentalDecorators).
    tsconfig: join(RAIZ, 'apps/api/tsconfig.json'),
    plugins: [
      {
        name: 'falsos-do-cnes',
        setup(b) {
          b.onResolve({ filter: /^@omnisaude\/database$/ }, falso('database.ts'));
          b.onResolve({ filter: /(^|\/)storage\.service$/ }, falso('storage.ts'));
          b.onResolve({ filter: /(^|\/)admin\.service$/ }, falso('admin.ts'));
          b.onResolve({ filter: /(^|\/)pessoas-banco$/ }, falso('pessoas-banco.ts'));
        },
      },
    ],
  });
}, 60_000);

afterAll(() => {
  if (pasta) rmSync(pasta, { recursive: true, force: true });
});

interface Medida {
  recusa: { code: string; status: number; message: string } | null;
  linhas: number | null;
  caracteres: number;
  baseMB: number;
  depoisMB: number;
  cpuSegundos: number;
  /** O maior heap usado antes de uma coleta ou logo depois da leitura, menos a base. */
  picoMB: number;
}

/** Uma linha do --trace-gc: o heap usado antes da coleta é o primeiro número (MB). */
const COLETA = /: (?:Scavenge|Mark-Compact|Mark-Sweep|Mark-sweep|Minor Mark-Sweep)[^\d]*([\d.]+) \(([\d.]+)\) ->/;

/** Roda um pacote num processo filho com 512 MB de heap e --trace-gc; devolve as linhas da saída e o RESULTADO. */
async function rodar(arquivo: string, args: string[]) {
  const filho = spawn(process.execPath, ['--max-old-space-size=512', '--expose-gc', '--trace-gc', arquivo, ...args], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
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
  return { linhas, resultado: JSON.parse(resultado.slice('RESULTADO '.length)) as Record<string, unknown> };
}

async function medir(texto: 'aspas-7,4Mi' | 'linhas-5Mi' | 'celulas-30mil'): Promise<Medida> {
  const { linhas, resultado } = await rodar(pacote, [texto]);
  const m = resultado as unknown as Omit<Medida, 'picoMB'>;
  let maior = Math.max(m.baseMB, m.depoisMB);
  for (const l of linhas) {
    const c = COLETA.exec(l);
    if (c) maior = Math.max(maior, Number(c[1]));
  }
  const medida = { ...m, picoMB: +(maior - m.baseMB).toFixed(1) };
  console.log(`[memória da planilha do CNES] ${texto} ${JSON.stringify(medida)}`);
  return medida;
}

interface MedidaDoServico {
  resultado: { bytes: number; summary?: Record<string, number>; staged?: number; errors?: number };
  caracteres: number;
  baseMB: number;
  depoisMB: number;
  cpuSegundos: number;
  /** O maior heap usado antes de uma coleta entre as marcas da operação, ou logo depois dela, menos a base. */
  picoMB: number;
}

async function medirServico(caso: 'previa' | 'aplicar', planilha: 'celulas-nome' | 'nome-longo'): Promise<MedidaDoServico> {
  const { linhas, resultado } = await rodar(pacoteServico, [caso, planilha]);
  const m = resultado as unknown as Omit<MedidaDoServico, 'picoMB'>;
  let maior = m.depoisMB;
  for (const l of linhas.slice(linhas.indexOf('MARCA inicio') + 1, linhas.indexOf('MARCA fim'))) {
    const c = COLETA.exec(l);
    if (c) maior = Math.max(maior, Number(c[1]));
  }
  const medida = { ...m, picoMB: +(maior - m.baseMB).toFixed(1) };
  console.log(`[memória das planilhas do CNES] ${caso} ${planilha} ${JSON.stringify(medida)}`);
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
    // A recusa vem antes de montar o valor: pico de uns 14 MiB e uns 0,02 s de CPU.
    expect(m.picoMB).toBeLessThan(64);
    expect(m.cpuSegundos).toBeLessThan(1);
  }, 120_000);

  it('5 milhões de linhas curtas são recusadas pela quantidade de linhas', async () => {
    const m = await medir('linhas-5Mi');
    expect(m.caracteres).toBe(10_000_000);
    expect(m.recusa).toEqual({ code: 'PLANILHA_INVALIDA', status: 422, message: 'A planilha passa de 30.000 linhas: separe em arquivos menores.' });
    // A recusa vem na linha 30.001: pico de uns 14 MiB.
    expect(m.picoMB).toBeLessThan(64);
    expect(m.cpuSegundos).toBeLessThan(1);
  }, 120_000);

  it('29.999 linhas de 100 células de um caractere de 2 bytes: só as 3 colunas conhecidas viram texto', async () => {
    const m = await medir('celulas-30mil');
    expect(m.caracteres).toBe(6_000_008);
    expect(m.recusa).toBeNull();
    expect(m.linhas).toBe(29_999);
    // As 97 células desconhecidas de cada linha só são olhadas (se a linha tem valor), sem virar texto.
    expect(m.picoMB).toBeLessThan(LIMITE_CELULAS_MB);
  }, 120_000);
});

describe('CNES: a memória da prévia e da aplicação das planilhas no teto (processo filho com 512 MB de heap)', () => {
  it('a prévia lê a planilha duas vezes sem guardar as linhas, e a aplicação de 29.999 pré-cadastros cabe', async () => {
    // A resposta da prévia (de 15 a 22 MB) sai em bytes, fora do heap, os mesmos que vão para o armazenamento.
    for (const planilha of ['nome-longo', 'celulas-nome'] as const) {
      const m = await medirServico('previa', planilha);
      expect(m.resultado.summary).toEqual({ linhas: 29_999, acessos: 0, existentes: 0, preCadastro: 29_999, erros: 0, semEquipe: 0 });
      expect(m.resultado.bytes).toBeGreaterThan(15_000_000);
      expect(m.picoMB).toBeLessThan(LIMITE_PREVIA_MB);
    }
    // A aplicação lê as linhas guardadas e cria os pré-cadastros um a um; a resposta tem os 29.999 nomes.
    const a = await medirServico('aplicar', 'nome-longo');
    expect(a.resultado).toMatchObject({ staged: 29_999, errors: 0 });
    expect(a.picoMB).toBeLessThan(LIMITE_APLICACAO_MB);
  }, 240_000);
});
