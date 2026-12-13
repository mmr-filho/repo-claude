import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * O BI conversacional saiu da API (decisão 8 da entrega 6): era a única rota que recebia SQL do navegador. As rotas
 * /api/bi/* não existem mais (404), para a gestão (que tem bi.consultar, sem efeito) e com o módulo "bi" ligado (a
 * demonstração tem todos). A chave do módulo, a permissão, as views bi.* e a tabela do histórico ficam (o que fazer
 * com elas está em docs/BACKLOG-FASE-2.md).
 */
const enabled = await pgAvailable();

const ROTAS: [string, string, object?][] = [
  ['get', '/api/bi/catalog'],
  ['get', '/api/bi/history'],
  ['post', '/api/bi/ask', { question: 'Quantos pacientes hipertensos há na rede?' }],
  ['post', '/api/bi/run', { sql: 'SELECT nome, cns FROM bi.pacientes ORDER BY nome', page: 0 }],
  ['post', '/api/bi/export', { sql: 'SELECT nome, cns FROM bi.pacientes', format: 'csv' }],
];

describe.runIf(enabled)('BI conversacional fora da API (decisão 8 da entrega 6)', () => {
  let t: TestApp;
  let gestora: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const pedir = (metodo: string, rota: string, corpo?: object) =>
    metodo === 'get'
      ? t.http().get(rota)
      : t
          .http()
          .post(rota)
          .send(corpo ?? {});

  beforeAll(async () => {
    t = await startTestApp('bi');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
  });
  afterAll(async () => {
    await t?.close();
  });

  it('as rotas /api/bi/* respondem 404 para a gestão, com o módulo "bi" ligado, e sem sessão', async () => {
    const me = await t.http().get('/api/auth/me').set(auth(gestora)).expect(200);
    expect(me.body.modulos).toContain('bi');
    for (const [metodo, rota, corpo] of ROTAS) {
      const res = await pedir(metodo, rota, corpo).set(auth(gestora)).expect(404);
      expect(res.body, rota).toEqual({ statusCode: 404, message: `Cannot ${metodo.toUpperCase()} ${rota}` });
      await pedir(metodo, rota, corpo).expect(404);
    }
  });

  it('o SQL que chegaria pelo BI não roda: o comando de escrita mandado à rota antiga não muda nada', async () => {
    const tenants = t.app.get(TenantsService);
    const db = await tenants.client((await tenants.resolve(t.slug)).id);
    const antes = await db.unit.count();
    await t.http().post('/api/bi/run').set(auth(gestora)).send({ sql: 'DELETE FROM units' }).expect(404);
    expect(await db.unit.count()).toBe(antes);
  });

  it('o papel só de leitura (o dos relatórios, que o BI também usava) segue sem ler tabelas base nem escrever', async () => {
    const tenants = t.app.get(TenantsService);
    const pool = await tenants.readonlyPool((await tenants.resolve(t.slug)).id);
    await expect(pool.query('SELECT * FROM public.patients LIMIT 1')).rejects.toThrow(/permission denied/);
    await expect(pool.query('SELECT * FROM public.users LIMIT 1')).rejects.toThrow(/permission denied/);
    await expect(pool.query("UPDATE bi.unidades SET nome = 'x'")).rejects.toThrow();
  });
});
