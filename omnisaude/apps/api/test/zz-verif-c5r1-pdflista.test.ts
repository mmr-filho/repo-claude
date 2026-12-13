import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, UNIDADE_A, type DadosRelatorios } from './helpers/relatorios';

/**
 * Reverificação (c5r1): o PDF do construtor com a lista longa dos filtros (a faixa antes dos títulos das colunas, mudança
 * da entrega 5), com a lista passando de várias páginas e as linhas depois: todas as linhas do CSV no PDF, na ordem, o
 * total igual e nenhum texto abaixo do rodapé.
 */
const enabled = await pgAvailable();
const SAIDA = '/tmp/claude-0/s/065726416307/scratchpad/fase1/construtor/reverificar-1';

interface Texto {
  pagina: number;
  x: number;
  y: number;
  texto: string;
}

async function textos(arquivo: Buffer): Promise<{ textos: Texto[]; paginas: number; altura: number }> {
  const doc = await PDFDocument.load(arquivo);
  const out: Texto[] = [];
  doc.getPages().forEach((p, i) => {
    const c = p.node.Contents();
    const streams = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c];
    const s = streams.map((x) => (x instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(x).decode()).toString('latin1') : String(x))).join('\n');
    const re = /([-\d.]+) ([-\d.]+) Tm\s*(?:<([0-9A-Fa-f]*)>|\(((?:\\.|[^\\)])*)\)) Tj/g;
    for (const m of s.matchAll(re)) {
      const texto = m[3] !== undefined ? Buffer.from(m[3], 'hex').toString('latin1') : m[4]!;
      out.push({ pagina: i + 1, x: Number(m[1]), y: Number(m[2]), texto });
    }
  });
  return { textos: out, paginas: doc.getPageCount(), altura: doc.getPage(0).getHeight() };
}

describe.runIf(enabled)('reverificação c5r1: PDF do construtor com a lista longa dos filtros', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await startTestApp('zzc5r1pl');
    d = await criarDados(t, { volume: true });
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
  }, 300_000);
  afterAll(async () => {
    await t?.close();
  });

  for (const [nome, extra] of [
    ['analítico sem grupos', {}],
    ['analítico com grupos e subtotais', { agrupamentos: [{ campo: 'situacao' }], subtotais: true }],
  ] as const) {
    it(`lista dos filtros de várias páginas, ${nome}: as linhas do CSV todas no PDF, na ordem, e nada abaixo do rodapé`, async () => {
      const junk = (k: number, i: number) => `Filtro longo ${k} valor ${i} sem correspondência alguma xx`;
      const filtros = [
        { campo: 'posicao', operador: 'maior', valores: [1] },
        ...Array.from({ length: 19 }, (_, k) => ({ campo: 'paciente', operador: 'contem', valores: ['Pessoa', ...Array.from({ length: 49 }, (_, i) => junk(k + 1, i))] })),
      ];
      const especificacao = {
        v: 1,
        fonte: 'agendamentos',
        periodo: { campo: 'data_agendada', tipo: 'absoluto', de: '2031-07-01', ate: '2031-07-01' },
        colunas: ['agendamento_codigo', 'data_agendada', 'hora_inicial', 'paciente', 'situacao', 'tipo'].map((campo) => ({ campo })),
        filtros,
        ordenacao: [{ campo: 'agendamento_codigo' }],
        totalizadores: [{ id: 'n', funcao: 'contagem', rotulo: 'Agendamentos' }],
        totalGeral: true,
        ...extra,
      };
      const csv = await t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao, formato: 'csv' }).buffer(true).parse(binario);
      expect(csv.status, csv.body?.toString?.('utf8').slice(0, 300)).toBe(200);
      const linhasCsv = csv.body.toString('utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
      const sep = linhasCsv[0]!.includes(';') ? ';' : ',';
      const codigos = linhasCsv.slice(1).map((l: string) => l.split(sep)[0]!.replace(/"/g, ''));
      console.log('linhas no CSV:', codigos.length);
      expect(codigos.length).toBeGreaterThan(100);

      const pdf = await t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao, formato: 'pdf' }).buffer(true).parse(binario);
      expect(pdf.status, (pdf.body as Buffer).toString('utf8').slice(0, 400)).toBe(200);
      writeFileSync(`${SAIDA}/zz-pdflista-${nome.replace(/\W+/g, '-')}.pdf`, pdf.body as Buffer);
      const { textos: tx, paginas } = await textos(pdf.body as Buffer);
      const setCodigos = new Set(codigos);
      const noPdf = tx.filter((x) => setCodigos.has(x.texto)).map((x) => x.texto);
      // Todas as linhas, uma vez cada, na ordem do CSV.
      expect(noPdf).toEqual(codigos);
      // O total geral (e, com grupos, a soma dos subtotais) com o número do CSV.
      const totais = tx.filter((x) => /^Agendamentos: \d+$/.test(x.texto)).map((x) => Number(x.texto.split(': ')[1]));
      expect(totais.at(-1)).toBe(codigos.length);
      if ('agrupamentos' in extra) expect(totais.slice(0, -1).reduce((s, n) => s + n, 0)).toBe(codigos.length);
      // Nada abaixo do rodapé (o "Usuário" a 29 pt; o corpo acaba acima de 36 + 7 × 2,5 pt) nem acima do topo.
      const usuario = tx.filter((x) => x.texto.startsWith('Usuário:'));
      expect(usuario).toHaveLength(paginas);
      const corpo = tx.filter((x) => !x.texto.startsWith('Usuário:'));
      const baixos = corpo.filter((x) => x.y < 36 + 7 * 2.5 - 8);
      const filtrosNoPdf = tx.filter((x) => x.texto.startsWith('Filtro longo') || x.texto.includes('Filtro longo')).length;
      writeFileSync(`${SAIDA}/zz-pdflista-${nome.replace(/\W+/g, '-')}.json`, JSON.stringify({ paginas, linhas: codigos.length, totais, filtrosNoPdf, baixos: baixos.slice(0, 10), paginasDasLinhas: [...new Set(tx.filter((x) => setCodigos.has(x.texto)).map((x) => x.pagina))] }, null, 1));
      expect(baixos).toEqual([]);
      expect(paginas).toBeGreaterThan(5);
    }, 180_000);
  }
});
