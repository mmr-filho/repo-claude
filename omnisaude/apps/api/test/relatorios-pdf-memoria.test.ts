import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { TETO_PESO_PDF } from '@omnisaude/shared/relatorios';
import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Memória do PDF dos relatórios (PENDENCIAS-178, docs/RELATORIOS.md, decisão 101), num processo filho com
 * --max-old-space-size=512 (o heap da produção). O orçamento de um PDF é de uns 150 MB (a API ocupa uns 66 MB e outra
 * carga do processo, como a importação da vigilância, chega a uns 250 MB). As medidas descontam a base do filho; o
 * retido é medido depois do coletor (gc()), e o pico, com o lixo, amostrado a cada 5 ms do início ao arquivo pronto.
 * - O mais pesado que o teto do peso aceita: o AG09 de um profissional sem agendados, 11.109 folhas de dia (peso
 *   199.983 de 200.000). Medido: retido no fim uns 0,32 KB por unidade; pico de 87 a 104 MB. Antes da folha
 *   compactada, 3.600 folhas já passavam de 200 MB, e o AG09 com 29.808 linhas em 7.452 folhas estourava o heap.
 * - O AG02 do ano da decisão 66 (6.864 linhas, 112 grupos): o que fica depois do desenho. Antes, uns 2,1 KB por unidade
 *   (144 MB: o pdf-lib guardava os operadores de cada texto até o `save`); com a folha compactada, uns 0,03 KB.
 * Dados sintéticos (nomes inventados).
 */

const RAIZ = resolve(__dirname, '../../..');
const PDF = join(RAIZ, 'apps/api/src/modules/relatorios/exportacao/pdf');

const FILHO = `
import { AG02, AG09, colunasDoResultado, normalizarEspecificacao, pesoDoPdf, totalizadoresDoResultado } from '@omnisaude/shared/relatorios';
import { EscritorPdf } from '${PDF}';

const MB = 1048576;
const pad = (n, t) => String(n).padStart(t, '0');
const gc = globalThis.gc;

function dados(def) {
  const spec = normalizarEspecificacao(def.especificacao);
  return {
    instituicao: 'Instituição Sintética dos Relatórios',
    titulo: def.titulo,
    spec,
    colunas: colunasDoResultado(spec),
    totalizadores: totalizadoresDoResultado(spec),
    layout: def.layout,
    filtrosDescritos: ['Período: 01/01/2033 a 31/12/2033'],
    escopo: 'Rede',
    geradoEm: '22/12/2026 10:00',
    usuario: 'Pessoa Sintética Gestora',
    fixo: true,
  };
}

/** AG02: n linhas e prof profissionais (cada um com uma agenda e uma unidade solicitante). */
function ag02(n, prof) {
  const porProf = Math.ceil(n / prof);
  const base = { unidade_realizadora: 'Unidade Sintética Central', unidade_realizadora_codigo: '101' };
  const grupos = [{ nivel: 1, inicio: 0, linhas: n, valores: base, totais: { agendamentos: n } }];
  for (let p = 0; p * porProf < n; p++) {
    const inicio = p * porProf;
    const linhas = Math.min(porProf, n - inicio);
    const profissional = { ...base, profissional: 'Profissional Sintético ' + pad(p, 2), profissional_codigo: String(500 + p), cbo: '225125', especialidade: '225125' };
    const agenda = { ...profissional, agenda: 'Agenda ' + p, agenda_codigo: String(9000 + p) };
    grupos.push({ nivel: 2, inicio, linhas, valores: profissional, totais: { agendamentos: linhas } });
    grupos.push({ nivel: 3, inicio, linhas, valores: agenda, totais: { agendamentos: linhas } });
    grupos.push({ nivel: 4, inicio, linhas, valores: { ...agenda, unidade_solicitante: 'Unidade Sintética Solicitante', unidade_solicitante_codigo: '202' }, totais: { agendamentos: linhas } });
  }
  const linha = (i) => ({
    prontuario: pad(100000 + i, 7),
    hora_inicial: pad(7 + (i % 10), 2) + ':' + pad((i * 15) % 60, 2),
    paciente_codigo: 'T' + pad(i, 6),
    paciente: 'Paciente Sintético Nome Composto ' + pad(i, 6),
    data_agendada: '2033-' + pad(1 + (i % 12), 2) + '-' + pad(1 + (i % 28), 2),
    paciente_sexo: i % 2 ? 'F' : 'M',
    paciente_data_nascimento: '19' + pad(40 + (i % 60), 2) + '-' + pad(1 + (i % 12), 2) + '-' + pad(1 + (i % 28), 2),
    paciente_telefone_fixo: '6333' + pad(i % 10000, 6),
    paciente_telefone: '639' + pad(i % 100000000, 8),
    paciente_municipio: 'Município Sintético',
    paciente_uf: 'TO',
    marcado_por: 'Pessoa Sintética da Recepção',
  });
  return { d: dados(AG02), grupos, linha, total: n };
}

/** AG09: um profissional com dias grupos de dia (cada um na sua folha), sem agendados. */
function ag09(dias) {
  const base = { unidade: 'Unidade Sintética Central', unidade_codigo: '101' };
  const zero = { agendados: 0, nao_compareceram: 0, sem_agenda: 0 };
  const profissional = { ...base, profissional: 'Profissional Sintético', profissional_codigo: '500' };
  const grupos = [
    { nivel: 1, inicio: 0, linhas: 0, valores: base, totais: zero },
    { nivel: 2, inicio: 0, linhas: 0, valores: profissional, totais: zero },
  ];
  for (let d = 0; d < dias; d++) grupos.push({ nivel: 3, inicio: 0, linhas: 0, valores: { ...profissional, 'data:dia': '2033-' + pad(1 + (d % 12), 2) + '-' + pad(1 + (d % 28), 2) }, totais: zero });
  return { d: dados(AG09), grupos, linha: () => ({}), total: 0 };
}

async function main() {
  const [cenario] = process.argv.slice(2);
  const caso = cenario === 'ag02-ano' ? ag02(6864, 37) : ag09(11109);
  let pico = 0;
  let maiorPausa = 0;
  let ultimo = performance.now();
  const amostrar = () => {
    const m = process.memoryUsage();
    if (m.heapUsed + m.arrayBuffers > pico) pico = m.heapUsed + m.arrayBuffers;
    const agora = performance.now();
    if (agora - ultimo - 5 > maiorPausa) maiorPausa = agora - ultimo - 5;
    ultimo = agora;
  };
  gc();
  gc();
  const base = process.memoryUsage();
  const relogio = setInterval(amostrar, 5);
  const t0 = performance.now();
  const escritor = new EscritorPdf(caso.d);
  const resumo = { totalLinhas: caso.total, grupos: caso.grupos, totalGeral: null };
  const out = { cenario, linhas: caso.total, grupos: caso.grupos.length, peso: pesoDoPdf(caso.d.layout, resumo), recusa: escritor.recusa(resumo) };
  await escritor.inicio(resumo);
  for (let de = 0; de < caso.total; de += 1000) {
    const lote = [];
    for (let k = de; k < Math.min(caso.total, de + 1000); k++) lote.push(caso.linha(k));
    await escritor.linhas(lote);
  }
  gc();
  gc();
  const desenhado = process.memoryUsage();
  const pdf = await escritor.arquivo();
  amostrar();
  clearInterval(relogio);
  const segundos = (performance.now() - t0) / 1000;
  // No fim, com o escritor (o documento) e o arquivo ainda na memória, depois do coletor.
  gc();
  gc();
  const fim = process.memoryUsage();
  const total = (m) => m.heapUsed + m.arrayBuffers;
  Object.assign(out, {
    segundos: +segundos.toFixed(1),
    baseMB: +(total(base) / MB).toFixed(1),
    retidoDesenhoMB: +((total(desenhado) - total(base)) / MB).toFixed(1),
    retidoFimMB: +((total(fim) - total(base)) / MB).toFixed(1),
    picoMB: +((pico - total(base)) / MB).toFixed(1),
    maiorPausaMs: Math.round(maiorPausa),
    arquivoMB: +(pdf.length / MB).toFixed(2),
    folhas: escritor.doc.getPageCount(),
  });
  console.log(JSON.stringify(out));
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
`;

let pasta = '';
let pacote = '';

beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), 'omni-pdf-memoria-'));
  writeFileSync(join(pasta, 'filho.ts'), FILHO);
  pacote = join(pasta, 'filho.cjs');
  buildSync({
    entryPoints: [join(pasta, 'filho.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: pacote,
    alias: { '@omnisaude/shared': join(RAIZ, 'packages/shared/src') },
    nodePaths: [join(RAIZ, 'node_modules')],
    logLevel: 'silent',
  });
});

afterAll(() => {
  if (pasta) rmSync(pasta, { recursive: true, force: true });
});

interface Medida {
  linhas: number;
  grupos: number;
  peso: number;
  recusa: unknown;
  segundos: number;
  baseMB: number;
  retidoDesenhoMB: number;
  retidoFimMB: number;
  picoMB: number;
  maiorPausaMs: number;
  arquivoMB: number;
  folhas: number;
}

async function medir(cenario: 'ag09-folhas' | 'ag02-ano'): Promise<Medida> {
  const filho = spawn(process.execPath, ['--max-old-space-size=512', '--expose-gc', pacote, cenario], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  let erro = '';
  filho.stdout.on('data', (d: Buffer) => (saida += d.toString()));
  filho.stderr.on('data', (d: Buffer) => (erro += d.toString()));
  const prazo = setTimeout(() => filho.kill('SIGKILL'), 170_000);
  const [codigo, sinal] = (await new Promise((ok) => filho.on('close', (c, s) => ok([c, s])))) as [number | null, string | null];
  clearTimeout(prazo);
  if (codigo !== 0) throw new Error(`processo filho falhou (${codigo} ${sinal ?? ''}): ${erro.slice(-1500)}`);
  const medida = JSON.parse(saida.trim().split('\n').pop()!) as Medida;
  console.log(`[memória do PDF] ${cenario} ${JSON.stringify(medida)}`);
  return medida;
}

describe('relatórios: a memória do PDF (processo filho com 512 MB de heap)', () => {
  it('o mais pesado que o teto do peso aceita (11.109 folhas de dia do AG09) cabe no orçamento de 150 MB, com folga', async () => {
    const m = await medir('ag09-folhas');
    expect(m.recusa).toBeNull();
    expect(m.peso).toBeLessThanOrEqual(TETO_PESO_PDF);
    expect(m.peso).toBeGreaterThan(TETO_PESO_PDF * 0.99);
    expect(m.folhas).toBeGreaterThanOrEqual(11_109);
    // A calibração por unidade, depois do coletor: o documento inteiro e o arquivo, uns 0,32 KB por unidade.
    expect((m.retidoFimMB * 1024) / m.peso).toBeLessThan(0.5);
    // O pico com o lixo, do desenho ao arquivo pronto: de 87 a 104 MB nas medidas (o maior com a suíte da API ao lado).
    expect(m.picoMB).toBeLessThanOrEqual(150);
    // A maior pausa do laço de eventos sai só na medida impressa: é tempo de relógio e depende da carga da máquina (uns
    // 0,3 s com ela livre, 0,8 s com a suíte da API ao lado). Que o desenho cede a vez a cada 100 linhas, grupos ou
    // folhas, o relatorios-pdf.test.ts confere pela contagem das voltas do laço, sem relógio.
  }, 180_000);

  it('o AG02 do ano da decisão 66: depois do desenho, fica pouco por unidade (antes, uns 2,1 KB: 144 MB)', async () => {
    const m = await medir('ag02-ano');
    expect(m.recusa).toBeNull();
    expect(m.linhas).toBe(6864);
    expect((m.retidoDesenhoMB * 1024) / m.peso).toBeLessThan(0.25);
    expect(m.picoMB).toBeLessThan(75);
  }, 180_000);
});
