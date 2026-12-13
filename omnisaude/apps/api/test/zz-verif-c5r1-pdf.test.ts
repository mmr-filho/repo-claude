import { AG02, AG03, AG04, AG05, AG07, AG08, AG09 } from '@omnisaude/shared/relatorios';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EscritorPdf } from '../src/modules/relatorios/exportacao/pdf';
import type { DadosExportacao } from '../src/modules/relatorios/exportacao/tipos';
import type { LinhaResultado, ResumoRelatorio } from '../src/modules/relatorios/motor';
// O escritor do PDF como estava no HEAD (antes da entrega 5), copiado de `git show HEAD:...` com os imports absolutos.
import { EscritorPdf as EscritorPdfAntigo } from '/tmp/claude-0/s/065726416307/scratchpad/fase1/construtor/reverificar-1/antigo/pdf';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, UNIDADE_A, type DadosRelatorios } from './helpers/relatorios';

/**
 * Reverificação (c5r1): o PDF dos relatórios fixos (AG, validados com o legado) e do construtor sem a lista longa dos
 * filtros sai igual ao do escritor de antes da entrega 5 (a conta das colunas foi para o pacote compartilhado). Grava as
 * entradas do escritor atual numa exportação pela API e as passa aos dois escritores; compara o conteúdo de cada página.
 */
const enabled = await pgAvailable();

interface Gravada {
  dados: DadosExportacao;
  resumo: ResumoRelatorio;
  lotes: LinhaResultado[][];
}
const gravadas: Gravada[] = [];
const clone = <T>(x: T): T => structuredClone(x);

async function paginas(arquivo: Buffer): Promise<string[]> {
  const doc = await PDFDocument.load(arquivo);
  return doc.getPages().map((p) => {
    const c = p.node.Contents();
    const streams = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c];
    return streams.map((s) => (s instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(s).decode()).toString('latin1') : String(s))).join('\n');
  });
}

async function gerar(Classe: new (d: DadosExportacao) => { inicio(r: ResumoRelatorio): unknown; linhas(l: LinhaResultado[]): unknown; arquivo(): Promise<Buffer> | Buffer }, g: Gravada) {
  const e = new Classe(clone(g.dados));
  await e.inicio(clone(g.resumo));
  for (const l of g.lotes) await e.linhas(clone(l));
  return paginas(await e.arquivo());
}

describe.runIf(enabled)('reverificação c5r1: o PDF de antes e o de agora', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const MARCO = { de: '2031-03-10', ate: '2031-03-21' };

  beforeAll(async () => {
    t = await startTestApp('zzc5r1pdf');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    const inicio = EscritorPdf.prototype.inicio;
    const linhas = EscritorPdf.prototype.linhas;
    EscritorPdf.prototype.inicio = async function (this: EscritorPdf, resumo: ResumoRelatorio) {
      gravadas.push({ dados: clone((this as unknown as { dados: DadosExportacao }).dados), resumo: clone(resumo), lotes: [] });
      return inicio.call(this, resumo);
    };
    EscritorPdf.prototype.linhas = function (this: EscritorPdf, lote: LinhaResultado[]) {
      gravadas.at(-1)!.lotes.push(clone(lote));
      return linhas.call(this, lote);
    };
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  const fixo = (id: string, valores: Record<string, unknown>) => t.http().post(`/api/relatorios/fixos/${id}/exportar`).set(auth(gestora)).send({ valores, formato: 'pdf' }).buffer(true).parse(binario).expect(200);
  const avulso = async (especificacao: unknown) => {
    const r = await t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao, formato: 'pdf' }).buffer(true).parse(binario);
    expect(r.status, r.body?.toString?.('utf8')).toBe(200);
    return r;
  };

  it('os AG (com e sem a lista longa dos filtros) saem iguais aos de antes', async () => {
    const antes = gravadas.length;
    await fixo(AG02.id, { periodo: MARCO, situacao: [] });
    await fixo(AG02.id, { periodo: MARCO, situacao: ['AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU', 'CANCELADO', 'REMARCADO'] });
    await fixo(AG03.id, { periodo: MARCO, situacao: [] });
    await fixo(AG04.id, { periodo: MARCO });
    await fixo(AG05.id, { periodo: MARCO });
    await fixo(AG07.id, { periodo: MARCO });
    await fixo(AG08.id, { periodo: MARCO, unidade: [], profissional: [], especialidade: [] });
    await fixo(AG08.id, { periodo: MARCO, unidade: [d.unidades.a, d.unidades.b], profissional: [d.profissionais.alice, d.profissionais.bento], especialidade: ['225125', '225124'] });
    await fixo(AG09.id, { periodo: MARCO });
    const novas = gravadas.slice(antes);
    expect(novas).toHaveLength(9);
    for (const g of novas) {
      expect(g.dados.fixo, g.dados.titulo).toBe(true);
      const [agora, antigo] = await Promise.all([gerar(EscritorPdf, g), gerar(EscritorPdfAntigo as never, g)]);
      expect(agora.length, g.dados.titulo).toBe(antigo.length);
      agora.forEach((p, i) => expect(p, `${g.dados.titulo}, página ${i + 1}`).toBe(antigo[i]));
    }
  }, 120_000);

  it('o construtor sem a lista longa dos filtros sai igual ao de antes (analítico, sintético e com grupos)', async () => {
    const antes = gravadas.length;
    const periodo = { campo: 'data_agendada', tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-21' };
    await avulso({
      v: 1,
      fonte: 'agendamentos',
      periodo,
      colunas: ['data_agendada', 'hora_inicial', 'paciente', 'paciente_cpf', 'profissional', 'agenda', 'situacao', 'tipo', 'marcado_em', 'paciente_idade', 'paciente_telefone', 'unidade_solicitante'].map((campo) => ({ campo })),
      agrupamentos: [{ campo: 'profissional' }],
      totalizadores: [{ id: 'n', funcao: 'contagem', rotulo: 'Agendamentos' }, { id: 'p', funcao: 'contagem_distinta', campo: 'paciente', rotulo: 'Pacientes' }],
      subtotais: true,
      totalGeral: true,
    });
    await avulso({ v: 1, fonte: 'agendamentos', modo: 'sintetico', periodo, agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'data_agendada', granularidade: 'mes' }], totalizadores: [{ id: 'n', funcao: 'contagem', rotulo: 'Agendamentos' }], totalGeral: true });
    await avulso({ v: 1, fonte: 'atendimentos', periodo: { campo: 'data', tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-21' }, colunas: ['data', 'hora', 'unidade', 'profissional', 'tipo', 'situacao', 'realizado', 'duracao_min'].map((campo) => ({ campo })) });
    const novas = gravadas.slice(antes);
    expect(novas).toHaveLength(3);
    for (const g of novas) {
      const [agora, antigo] = await Promise.all([gerar(EscritorPdf, g), gerar(EscritorPdfAntigo as never, g)]);
      expect(agora.length, g.dados.titulo).toBe(antigo.length);
      agora.forEach((p, i) => expect(p, `${g.dados.titulo}, página ${i + 1}`).toBe(antigo[i]));
    }
  }, 120_000);
});
