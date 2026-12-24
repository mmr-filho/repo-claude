import { GCProfiler, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { CargasDoProcesso } from '../src/core/raw-body';
import { pgAvailable, startTestApp, type TestApp } from './harness';

const enabled = await pgAvailable();
const MiB = 1048576;

const CABECALHO =
  'COD_UNICO_ENDERECO;COD_UF;COD_MUNICIPIO;COD_DISTRITO;COD_SUBDISTRITO;COD_SETOR;NUM_QUADRA;NUM_FACE;CEP;DSC_LOCALIDADE;NOM_TIPO_SEGLOGR;NOM_TITULO_SEGLOGR;NOM_SEGLOGR;NUM_ENDERECO;DSC_MODIFICADOR;NOM_COMP_ELEM1;VAL_COMP_ELEM1;NOM_COMP_ELEM2;VAL_COMP_ELEM2;NOM_COMP_ELEM3;VAL_COMP_ELEM3;NOM_COMP_ELEM4;VAL_COMP_ELEM4;NOM_COMP_ELEM5;VAL_COMP_ELEM5;LATITUDE;LONGITUDE;NV_GEO_COORD;COD_ESPECIE;DSC_ESTABELECIMENTO;COD_INDICADOR_ESTAB_ENDERECO;COD_INDICADOR_CONST_ENDERECO;COD_INDICADOR_FINALIDADE_CONST;COD_TIPO_ESPECI';
const RUAS = ['DAS ACÁCIAS', 'DOS IPÊS', 'GOIÁS', 'SÃO JOÃO', 'DAS PALMEIRAS', 'BEIRA-RIO', 'DOS BURITIS', 'PARANÁ'];
const SETORES = ['CENTRO', 'VILA NOVA', 'SETOR SUL', 'JARDIM SINTÉTICO'];
const pad = (i: number, n: number) => String(i).padStart(n, '0');

/**
 * Um CNEFE inventado de Gurupi no teto de linhas aceito (250 mil endereços, com os campos que viram texto preenchidos e
 * acentos como nos nomes de rua; uns 38 MB, abaixo dos 40 MB do CSV), compactado.
 */
function cnefeNoTetoDeLinhas() {
  const partes = [Buffer.from(CABECALHO)];
  for (let i = 0; i < 250_000; i++) {
    const quadra = Math.floor(i / 40);
    partes.push(
      Buffer.from(
        '\n' +
          [
            pad(170950000000000 + i, 15),
            '17',
            '1709500',
            '',
            '',
            pad(170950005000000 + (quadra % 300), 15) + 'P',
            pad(quadra % 999, 3),
            pad(i % 4, 3),
            pad(77400000 + (i % 900), 8),
            SETORES[quadra % SETORES.length],
            i % 5 ? 'RUA' : 'AVENIDA',
            '',
            `${RUAS[i % RUAS.length]} ${(quadra % 120) + 1}`,
            String((i % 40) * 10 + 2),
            '',
            'QUADRA',
            String(quadra % 999),
            'LOTE',
            String(i % 40),
            ...Array<string>(6).fill(''),
            (-11.7 - (i % 1000) / 100_000).toFixed(5),
            (-49.06 - Math.floor(i / 1000) / 100_000).toFixed(5),
            String((i % 6) + 1),
            '1',
            '',
            '',
            '',
            '',
            '',
          ].join(';'),
      ),
    );
  }
  return zipSync({ '1709500_GURUPI.csv': Buffer.concat(partes) }, { level: 6 });
}

/**
 * Seis prévias seguidas do mesmo CNEFE no teto de linhas, pela rota (critério 5 da correção 7.1): a prévia lê o arquivo
 * em fluxo, linha a linha, e guarda o arquivo como veio; cada uma usa pouco heap (o pico é o maior heap visto,
 * amostrado a cada 5 ms e logo antes de cada coleta, menos o heap de antes do pedido) e, com o coletor, a base depois
 * das seis fica no máximo 40 MiB acima da de antes.
 */
describe.runIf(enabled)('prévias seguidas do CNEFE', () => {
  let t: TestApp;
  let gestora: string;
  let tenantId = '';

  beforeAll(async () => {
    t = await startTestApp('cnefeprevias');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tenantId = (await t.app.get(TenantsService).resolve(t.slug)).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  it('seis prévias no teto de linhas: cada uma usa pouco heap, a vez fica livre e a base não sobe', async () => {
    const cargas = CargasDoProcesso.atual;
    const livre = () => expect([cargas.total, cargas.porTenant.get(tenantId)]).toEqual([0, undefined]);
    const arquivoBase64 = Buffer.from(cnefeNoTetoDeLinhas()).toString('base64');
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const limpo = () => {
      gc();
      gc();
      return process.memoryUsage().heapUsed;
    };

    const base = limpo();
    const picos: number[] = [];
    for (let i = 0; i < 6; i++) {
      const antes = limpo();
      let pico = antes;
      const amostra = setInterval(() => (pico = Math.max(pico, process.memoryUsage().heapUsed)), 5);
      const coletas = new GCProfiler();
      coletas.start();
      const res = await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set({ authorization: `Bearer ${gestora}` })
        .send({ tipo: 'ENDERECOS', nomeArquivo: '1709500_GURUPI.zip', arquivoBase64 });
      clearInterval(amostra);
      for (const c of coletas.stop()?.statistics ?? []) pico = Math.max(pico, c.beforeGC.heapStatistics.usedHeapSize);
      expect(res.status, res.body?.message).toBe(200);
      expect(res.body).toMatchObject({ tipo: 'ENDERECOS', total: 250_000, ignorados: 0, municipios: ['1709500'] });
      livre();
      picos.push((pico - antes) / MiB);
    }
    const subiu = (limpo() - base) / MiB;
    console.log('[prévias seguidas do CNEFE]', JSON.stringify({ picosMiB: picos.map((p) => Math.round(p)), baseSubiuMiB: +subiu.toFixed(1) }));
    expect(subiu).toBeLessThan(40);
    expect(Math.max(...picos)).toBeLessThan(100);
  }, 180_000);
});
