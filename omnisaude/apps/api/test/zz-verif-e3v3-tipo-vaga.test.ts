import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, lerCsv, textoDoPdf, TIPO_DA_INSTITUICAO, UNIDADE_A } from './helpers/relatorios';

/**
 * Verificação e3v3 (achado): o tipo de vaga criado pela instituição (slot_types; aqui GRUPO_TESTE, "Grupo de teste")
 * aparece pelo código cru na coluna "Tipo de vaga", no cabeçalho do grupo e nos filtros descritos (tela, PDF, XLSX). A
 * tela oferece o tipo pelo nome (lista tipos_vaga), mas `formatarValor` e `descreverFiltro` só conhecem os rótulos da
 * enumeração do catálogo (Primeira consulta e Retorno). No navegador: logs/r14.log e pdf-png/r14-1.png (verificar-telas).
 */
const enabled = await pgAvailable();

describe.runIf(enabled)('e3v3: o tipo de vaga da instituição no relatório', () => {
  let t: TestApp;
  let gestora: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const ESPEC = {
    v: 1,
    fonte: 'agendamentos',
    periodo: { tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-21' },
    colunas: [{ campo: 'agendamento_codigo' }, { campo: 'tipo' }, { campo: 'tipo_nome' }],
    filtros: [{ campo: 'tipo', operador: 'igual', valores: [TIPO_DA_INSTITUICAO.code] }],
    agrupamentos: [{ campo: 'tipo' }],
  };
  const exportar = (formato: string) => t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao: ESPEC, formato }).buffer(true).parse(binario).expect(200);

  beforeAll(async () => {
    t = await startTestApp('zzveriftipovaga');
    await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('a tela e os arquivos mostram o nome do tipo ("Grupo de teste"), não o código', async () => {
    const r = await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao: ESPEC }).expect(200);
    expect(r.body.linhas.length).toBeGreaterThan(0);
    expect(r.body.linhas[0].tipo_nome).toBe(TIPO_DA_INSTITUICAO.label);
    // Filtros descritos (tela, cabeçalho do PDF e folha Filtros do XLSX).
    expect.soft(r.body.filtrosDescritos.join(' | '), 'filtros descritos').toContain(`Tipo de vaga é ${TIPO_DA_INSTITUICAO.label}`);
    // CSV: a célula da coluna "Tipo de vaga" (a tela e o PDF usam o mesmo formatarValor).
    const csv = lerCsv((await exportar('csv')).body.toString('utf8'));
    const col = csv[0]!.indexOf('Tipo de vaga');
    expect.soft(csv[1]![col], 'célula "Tipo de vaga" no CSV').toBe(TIPO_DA_INSTITUICAO.label);
    // PDF: cabeçalho do grupo e a lista dos filtros no cabeçalho da página.
    const pdf = textoDoPdf((await exportar('pdf')).body);
    expect.soft(pdf, 'cabeçalho do grupo no PDF').toContain(`Tipo de vaga: ${TIPO_DA_INSTITUICAO.label}`);
    expect.soft(pdf, 'o código cru no PDF').not.toContain(TIPO_DA_INSTITUICAO.code);
  });
});
