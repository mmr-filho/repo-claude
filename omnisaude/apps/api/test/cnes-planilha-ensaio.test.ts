import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { CargasDoProcesso } from '../src/core/raw-body';
import { pgAvailable, startTestApp, type TestApp } from './harness';

const enabled = await pgAvailable();

/**
 * A planilha de profissionais do ensaio da importação (docs/uso-real/ENSAIO-IMPORTACAO.md, seção 12.2) na prévia e na
 * aplicação das planilhas do CNES, com a leitura e a gravação da correção 7.1. A planilha sai das ferramentas do ensaio
 * (apps/api/ensaio/gerar.ts, com o CNES da UBS Centro da carga de demonstração): 60 profissionais fictícios, com a
 * marca do UTF-8 e quebras CRLF, como o ensaio pela tela envia. A prévia guarda as linhas no armazenamento (a
 * importação fica só com o marcador), a resposta traz as 60 linhas, a aplicação cria os 60 acessos e a vez do processo
 * fica livre depois de cada passo.
 */
describe.runIf(enabled)('planilha de profissionais do ensaio da importação (CNES)', () => {
  let t: TestApp;
  let gestora: string;
  let tenantId = '';
  let csv = '';
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    // Os arquivos do ensaio numa pasta temporária, com data e semente fixas (o mesmo comando gera os mesmos arquivos).
    const pasta = mkdtempSync(join(tmpdir(), 'omni-ensaio-'));
    try {
      const ensaio = resolve(__dirname, '../ensaio');
      const tsx = createRequire(import.meta.url).resolve('tsx/cli');
      execFileSync(process.execPath, [tsx, '--tsconfig', join(ensaio, 'tsconfig.json'), join(ensaio, 'gerar.ts'), '--saida', pasta, '--cnes', '9000011', '--hoje', '2026-12-22', '--pessoas', '300', '--anos', '1'], {
        stdio: 'pipe',
        timeout: 60_000,
      });
      csv = readFileSync(join(pasta, 'principal', 'profissionais-planilha.csv'), 'utf8');
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
    t = await startTestApp('ensaio71');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tenantId = (await t.app.get(TenantsService).resolve(t.slug)).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  it('passa na prévia e na aplicação com acessos, com as linhas da prévia no armazenamento e a vez solta', async () => {
    const cargas = CargasDoProcesso.atual;
    const livre = () => expect([cargas.total, cargas.porTenant.get(tenantId)]).toEqual([0, undefined]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.split('\r\n')).toHaveLength(62);

    const previa = await t.http().post('/api/admin/cnes/profissionais/previa').set(auth(gestora)).send({ csv }).expect(200);
    livre();
    expect(previa.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(previa.body.summary).toEqual({ linhas: 60, acessos: 60, existentes: 0, preCadastro: 0, erros: 0, semEquipe: 0 });
    const rows = previa.body.rows as { line: number; cpf: string | null; cnes: string; unitName: string | null; status: string; errors: string[] }[];
    expect(rows).toHaveLength(60);
    expect(rows.map((r) => r.line)).toEqual(Array.from({ length: 60 }, (_, i) => i + 2));
    expect(rows.every((r) => r.status === 'acesso' && r.errors.length === 0 && r.cnes === '9000011' && r.unitName === 'UBS Centro' && /^\d{11}$/.test(r.cpf ?? ''))).toBe(true);
    expect(rows[0]).toMatchObject({ name: 'Conceição Gonçalves Pinto', cbo: '225125', role: 'MEDICO' });

    // A importação não guarda as linhas: elas ficam no armazenamento, e o marcador é pequeno.
    const db = await t.app.get(TenantsService).client(tenantId);
    const imp = await db.cnesImport.findUniqueOrThrow({ where: { id: previa.body.importId } });
    expect(imp).toMatchObject({ kind: 'PROFISSIONAIS', source: 'planilha', status: 'PREVIA', summary: previa.body.summary });
    expect(imp.payload).not.toHaveProperty('rows');
    expect(JSON.stringify(imp.payload).length).toBeLessThan(500);

    const aplicado = await t.http().post(`/api/admin/cnes/imports/${previa.body.importId}/aplicar`).set(auth(gestora)).send({ createAccess: true }).expect(200);
    livre();
    expect(aplicado.body).toMatchObject({ linked: [], staged: [], warnings: [], errors: [] });
    expect(aplicado.body.access).toHaveLength(60);
    expect(new Set((aplicado.body.access as { cpf: string }[]).map((a) => a.cpf))).toEqual(new Set(rows.map((r) => r.cpf)));
    expect((await db.cnesImport.findUniqueOrThrow({ where: { id: previa.body.importId } })).status).toBe('APLICADA');
    expect(await db.user.count({ where: { cpf: { in: rows.map((r) => r.cpf!) } } })).toBe(60);
  }, 120_000);
});
