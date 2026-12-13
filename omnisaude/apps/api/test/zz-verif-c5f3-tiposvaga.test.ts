import { avisoDasColunasNoPdf, colunasNoPdf } from '@omnisaude/shared/relatorios';
import { writeFileSync } from 'node:fs';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, UNIDADE_A, type DadosRelatorios } from './helpers/relatorios';

/**
 * Reverificação 2 (c5r2): com a correção 2, o PDF do construtor dá à coluna do tipo de vaga a largura sem colisão dos
 * rótulos, e o PDF da API conta também os tipos da instituição (relatorios.service.ts, `colunas`), mas o aviso da tela
 * (`colunasNoPdf(spec)`, sem as colunas da API) conta só os rótulos do catálogo. Com tipos da instituição de começo
 * comum ("Fisioterapia - avaliação" e "Fisioterapia - sessão"), a largura sem colisão deles não cabe, o PDF cai para a
 * divisão só pelos pesos (a de antes da correção: situação, tipo de vaga e faixa etária espremidas, os tipos iguais) e a
 * tela, que fica na divisão nova, não avisa (ou avisa só dos títulos). Antes da correção 2, a tela e o PDF davam a mesma
 * divisão, e a tela avisava "ficam estreitas".
 */
const enabled = await pgAvailable();
const SAIDA = '/tmp/claude-0/s/065726416307/scratchpad/fase1/construtor/corrigir-3';
const ANTES = '/tmp/claude-0/s/065726416307/scratchpad/fase1/construtor/reverificar-2';
/**
 * O contrato como estava antes da correção 2 (cópia de corrigir-2/antes, md5 conferido), só para registrar o aviso de
 * antes; sem a cópia (pasta de trabalho apagada), o teste segue sem essa conferência. Na reverificação, o aviso de antes
 * era "No PDF, Situação, Tipo de vaga e Faixa etária ficam estreitas: o texto sai cortado em poucas letras. Tire colunas
 * ou exporte em XLSX ou CSV." (16 colunas) e "No PDF, Situação, Tipo de vaga, CBO e UF ficam estreitas: ..." (17 colunas).
 */
type Contrato = { colunasNoPdf: typeof colunasNoPdf; avisoDasColunasNoPdf: typeof avisoDasColunasNoPdf };
const antes = (await import(`${ANTES}/shared-antes/src/relatorios`).catch(() => null)) as Contrato | null;

/** Os textos de cada página (o PDF da API escreve cada célula com Tm e Tj, em WinAnsi: 0x85 é a reticência). */
async function textos(arquivo: Buffer): Promise<string[]> {
  const doc = await PDFDocument.load(arquivo);
  const out: string[] = [];
  for (const p of doc.getPages()) {
    const c = p.node.Contents();
    const streams = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c];
    const s = streams.map((x) => (x instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(x).decode()).toString('latin1') : String(x))).join('\n');
    for (const m of s.matchAll(/([-\d.]+) ([-\d.]+) Tm\s*(?:<([0-9A-Fa-f]*)>|\(((?:\\.|[^\\)])*)\)) Tj/g)) {
      const bruto = m[3] !== undefined ? Buffer.from(m[3], 'hex').toString('latin1') : m[4]!;
      out.push(bruto.replace(/\x85/g, '…'));
    }
  }
  return out;
}

const TIPOS = [
  { codigo: 'FISIO_AVALIACAO', rotulo: 'Fisioterapia - avaliação' },
  { codigo: 'FISIO_SESSAO', rotulo: 'Fisioterapia - sessão' },
  { codigo: 'ENF_CONSULTA', rotulo: 'Consulta de enfermagem' },
  { codigo: 'ENF_PUERICULTURA', rotulo: 'Consulta de enfermagem - puericultura' },
  { codigo: 'ENF_PRE_NATAL', rotulo: 'Consulta de enfermagem - pré-natal' },
];
// Listas achadas por scripts/casos-teste.ts: a tela diz "cabem" (16 colunas) ou só "títulos cortados" (17 colunas).
const CASOS: Record<string, string[]> = {
  cabem: [
    'data_agendada',
    'hora_inicial',
    'situacao',
    'unidade_realizadora',
    'profissional',
    'paciente',
    'tipo',
    'canal_cancelamento',
    'atendimento_situacao',
    'protocolo_regulacao',
    'hora_final',
    'posicao',
    'falta_em',
    'paciente_faixa_etaria',
    'paciente_idade',
    'data_hora_agendada',
  ],
  titulos: [
    'data_agendada',
    'hora_inicial',
    'situacao',
    'unidade_realizadora',
    'profissional',
    'paciente',
    'tipo',
    'cbo',
    'ficha',
    'chegada_em',
    'hora_final',
    'protocolo_regulacao',
    'unidade_solicitante_cnes',
    'paciente_uf',
    'remarcacao',
    'canal',
    'atendimento_codigo',
  ],
};

describe.runIf(enabled)('reverificação c5r2: tipos de vaga da instituição no PDF do construtor', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const registro: Record<string, unknown> = {};

  beforeAll(async () => {
    t = await startTestApp('zzc5f3tv');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    for (const tipo of TIPOS) {
      const r = await t.http().post('/api/agenda/tipos-vaga').set(auth(gestora)).send(tipo);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    // Quatro agendamentos sintéticos de março da unidade A passam para os tipos novos.
    for (const [i, kind] of ['FISIO_AVALIACAO', 'FISIO_SESSAO', 'ENF_PUERICULTURA', 'ENF_PRE_NATAL'].entries()) await d.db.appointment.update({ where: { id: d.agendamentos[i]! }, data: { kind } });
  }, 300_000);

  afterAll(async () => {
    writeFileSync(`${SAIDA}/zz-tiposvaga-registro.json`, JSON.stringify(registro, null, 1));
    await t?.close();
  });

  const especificacao = (campos: string[]) => ({
    v: 1,
    fonte: 'agendamentos',
    periodo: { tipo: 'absoluto', campo: 'data_agendada', de: '2031-03-01', ate: '2031-03-31' },
    colunas: campos.map((campo) => ({ campo })),
    filtros: [{ campo: 'tipo', operador: 'igual', valores: ['FISIO_AVALIACAO', 'FISIO_SESSAO', 'ENF_PUERICULTURA', 'ENF_PRE_NATAL'] }],
    ordenacao: [{ campo: 'data_agendada' }, { campo: 'hora_inicial' }],
  });

  async function exportar(especificacao: object, formato: 'pdf' | 'csv') {
    const r = await t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao, formato }).buffer(true).parse(binario);
    expect(r.status, (r.body as Buffer).toString('utf8').slice(0, 400)).toBe(200);
    return r.body as Buffer;
  }

  for (const [nome, campos] of Object.entries(CASOS)) {
    it(`Agendamentos com ${campos.length} colunas (${nome}): os tipos de vaga da instituição saem iguais no PDF, e o construtor não avisa`, async () => {
      const spec = especificacao(campos);
      // A tela avisa com a especificação normalizada que a API aceitou (como o construtor: avisoDoPdf → colunasNoPdf(spec)).
      const executar = await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao: spec });
      expect(executar.status, JSON.stringify(executar.body).slice(0, 300)).toBe(200);
      const normalizada = executar.body.especificacao;
      // Depois da correção 3, o construtor lê a lista de opções dos tipos de vaga (useCadastroDoPdf) e passa ao aviso.
      const itens = (await t.http().get('/api/relatorios/opcoes/tipos_vaga?limite=200').set(auth(gestora)).expect(200)).body.itens;
      const tela = colunasNoPdf(normalizada, { cadastro: { tipos_vaga: itens } })!;
      const aviso = avisoDasColunasNoPdf(tela);
      const avisoAntes = antes ? antes.avisoDasColunasNoPdf(antes.colunasNoPdf(normalizada)!) : null;

      const csv = (await exportar(spec, 'csv')).toString('utf8').replace(/^﻿/, '');
      const pdf = await exportar(spec, 'pdf');
      writeFileSync(`${SAIDA}/zz-tiposvaga-${nome}.pdf`, pdf);
      const tx = await textos(pdf);
      // As células do tipo (sem o nome da instituição do cabeçalho, "Consórcio…").
      const tiposNoPdf = tx.filter((x) => /^(Fis|Con)/.test(x) && !x.startsWith('Consórcio'));
      const situacoesNoPdf = tx.filter((x) => /^(Agend|Falt|Cancel|Atend|Confirm)[^ ]*$/.test(x));
      registro[nome] = { campos: campos.length, telaSituacao: tela.situacao, aviso, avisoAntes, tiposNoCsv: TIPOS.filter((x) => csv.includes(x.rotulo)).map((x) => x.rotulo), tiposNoPdf, situacoesNoPdf };

      // A tela e o CSV têm os quatro tipos inteiros.
      for (const r of ['Fisioterapia - avaliação', 'Fisioterapia - sessão', 'Consulta de enfermagem - puericultura', 'Consulta de enfermagem - pré-natal']) expect(csv).toContain(r);
      expect(executar.body.totalLinhas ?? executar.body.linhas?.length).toBe(4);
      // No PDF, os quatro saem em dois textos (os dois de fisioterapia iguais, os dois de enfermagem iguais).
      expect(tiposNoPdf).toHaveLength(4);
      expect(new Set(tiposNoPdf).size).toBe(2);
      // Antes da correção 2, a tela avisava que colunas ficavam estreitas (o PDF é o mesmo de antes).
      if (antes) expect(avisoAntes).toMatch(/ficam estreitas/);
      // O esperado: o construtor avisa que o texto sai cortado (como avisava antes) quando valores diferentes saem iguais.
      expect({ avisaDoTextoCortado: aviso !== null && /estreita|valores diferentes/.test(aviso), telaSituacao: tela.situacao, aviso, tiposNoPdf }).toMatchObject({ avisaDoTextoCortado: true });
    }, 180_000);
  }
});
