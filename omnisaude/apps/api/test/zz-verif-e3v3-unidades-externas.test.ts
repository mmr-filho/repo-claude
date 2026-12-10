import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { criarDados, UNIDADE_A, UNIDADE_EXTERNA, type DadosRelatorios } from './helpers/relatorios';

/**
 * Verificação e3v3 (achado): docs/AGENDA.md, "Regra das unidades em operação: toda consulta de unidades 'em operação'
 * filtra external = false" e "A externa fica fora das listas de unidades em operação". docs/RELATORIOS.md: a lista
 * `unidades` serve à unidade, à realizadora e à executante; só a da solicitante (`unidades_solicitantes`) traz as
 * externas, marcadas. A lista `unidades` dos relatórios traz a unidade externa sem a marca, igual a uma unidade da rede.
 */
const enabled = await pgAvailable();

describe.runIf(enabled)('e3v3: lista de unidades dos relatórios e a unidade externa', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const opcoes = async (lista: string, consulta = '') =>
    (await t.http().get(`/api/relatorios/opcoes/${lista}${consulta}`).set(auth(gestora)).expect(200)).body.itens as { valor: string; rotulo: string; detalhe: string | null }[];

  beforeAll(async () => {
    t = await startTestApp('zzverifunidadesext');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('a unidade externa (só solicitante) fica fora da lista de unidades em operação, ou ao menos vem marcada como externa', async () => {
    const solicitante = (await opcoes('unidades_solicitantes', '?busca=externa')).find((i) => i.valor === d.unidades.externa);
    expect(solicitante?.detalhe).toContain('externa');
    const externa = (await opcoes('unidades', '?busca=externa')).find((i) => i.valor === d.unidades.externa);
    expect(externa === undefined || /externa/.test(externa.detalhe ?? ''), `"${UNIDADE_EXTERNA}" na lista unidades (unidade, realizadora, executante): ${JSON.stringify(externa)}`).toBe(true);
  });
});
