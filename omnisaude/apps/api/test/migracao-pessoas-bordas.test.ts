import type { DetalheMigracao } from '@omnisaude/shared';
import { strToU8, zipSync } from 'fflate';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MigracaoService } from '../src/modules/migracao/migracao.service';
import { cortarTexto } from '../src/modules/migracao/pessoas';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

const enabled = await pgAvailable();

/*
 * Fase 1, entrega 1 (migração do legado), bordas achadas na verificação: a importação intermediária sem uma coluna
 * (outro relatório do legado) e o texto cortado no meio de um emoji; da revisão do conjunto da entrega 7, a planilha
 * com 10 mil folhas de nome comprido. Dados sintéticos: nomes inventados.
 */

const csv = (cabecalho: string, linhas: string[]) => Buffer.from(`﻿${[cabecalho, ...linhas].join('\r\n')}\r\n`, 'utf8');

describe('migração do legado: corte de texto', () => {
  it('não parte o emoji (par UTF-16) no corte', () => {
    expect(cortarTexto(`${'a'.repeat(56)}\u{1F415}b`, 57)).toBe('a'.repeat(56));
    expect(cortarTexto(`${'a'.repeat(55)}\u{1F415}b`, 57)).toBe(`${'a'.repeat(55)}\u{1F415}`);
    expect(cortarTexto('curto', 57)).toBe('curto');
  });
});

describe.runIf(enabled)('migração do legado: coluna ausente, emoji e nomes de folha', () => {
  let t: TestApp;
  let gestora: string;
  let recepcao: string;
  let db: Client;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await startTestApp('migracaobordas');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    const url = new URL(TEST_PG);
    db = new Client({ connectionString: `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/tenant_db_${t.slug.replace(/-/g, '_')}` });
    await db.connect();
  });
  afterAll(async () => {
    await MigracaoService.aguardarTrabalhos();
    await db?.end();
    await t?.close();
  });

  const enviar = (conteudo: Buffer, nome: string) =>
    t
      .http()
      .post(`/api/migracao/importacoes?entidade=PESSOAS&nome=${encodeURIComponent(nome)}`)
      .set(auth(gestora))
      .set('content-type', 'application/octet-stream')
      .send(conteudo);
  const detalhe = async (id: string) => (await t.http().get(`/api/migracao/importacoes/${id}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
  /** Envio, prévia e aplicação, conferindo que a aplicação termina (200, APLICADA). */
  const importar = async (conteudo: Buffer, nome: string) => {
    const r = await enviar(conteudo, nome).expect(201);
    const p = (await t.http().post(`/api/migracao/importacoes/${r.body.id}/previa`).set(auth(gestora)).send({ mapeamento: r.body.mapeamento }).expect(200)).body as DetalheMigracao;
    const a = await t.http().post(`/api/migracao/importacoes/${r.body.id}/aplicar`).set(auth(gestora));
    const d = await detalhe(r.body.id);
    expect({ aplicar: a.status, status: d.status, erro: d.erro }).toEqual({ aplicar: 200, status: 'APLICADA', erro: null });
    return p;
  };
  const celular = async (codigo: string) => (await db.query('SELECT phone FROM patients WHERE legacy_code = $1', [codigo])).rows[0].phone as string | null;

  it('a importação sem a coluna do celular guarda o valor anterior: a seguinte, com a coluna, não passa por cima do que a recepção corrigiu', async () => {
    const comCelular = 'codigo_legado;nome;data_nascimento;sexo;telefone_celular';
    await importar(csv(comCelular, ['BC-1;Nina Bordas Coluna;01/01/1985;F;(63) 99999-1001']), 'com-celular-1.csv');
    const id = (await db.query("SELECT id::text AS id FROM patients WHERE legacy_code = 'BC-1'")).rows[0].id as string;
    await t.http().patch(`/api/patients/${id}`).set(auth(recepcao)).send({ phone: '(63) 98888-1001' }).expect(200);
    // Outro relatório do legado, sem a coluna do celular: nada muda.
    await importar(csv('codigo_legado;nome;data_nascimento;sexo', ['BC-1;Nina Bordas Coluna;01/01/1985;F']), 'sem-celular.csv');
    expect(await celular('BC-1')).toBe('63988881001');
    // O relatório completo de novo, com o celular do legado igual ao da primeira importação (não mudou lá).
    const p = await importar(csv(comCelular, ['BC-1;Nina Bordas Coluna;01/01/1985;F;(63) 99999-1001']), 'com-celular-2.csv');
    expect({ alterados: p.contagens!.alterados, celular: await celular('BC-1') }).toEqual({ alterados: 0, celular: '63988881001' });
    // Quando o legado muda o celular, a mudança chega.
    const q = await importar(csv(comCelular, ['BC-1;Nina Bordas Coluna;01/01/1985;F;(63) 99999-2002']), 'com-celular-3.csv');
    expect({ alterados: q.contagens!.alterados, celular: await celular('BC-1') }).toEqual({ alterados: 1, celular: '63999992002' });
  });

  it('o emoji no corte dos exemplos não derruba o envio, e o do corte do campo não trava a aplicação', async () => {
    const cabecalho = 'codigo_legado;nome;data_nascimento;sexo;complemento;ponto_referencia';
    const referencia = `${'a'.repeat(56)}\u{1F415}${'b'.repeat(10)}`; // o corte dos exemplos (57) cai no meio do emoji
    expect((await enviar(csv(cabecalho, [`BE-1;Joana Bordas Emoji;01/02/1983;F;;${referencia}`]), 'emoji-exemplo.csv')).status).toBe(201);
    const complemento = `${'c'.repeat(99)}\u{1F415}dd`; // o corte do complemento (100) cai no meio do emoji
    const p = await importar(csv(cabecalho, [`BE-2;Lara Bordas Corte;01/02/1983;F;${complemento};`]), 'emoji-corte.csv');
    expect(p.contagens!.novos).toBe(1);
    expect((await db.query("SELECT complement FROM patients WHERE legacy_code = 'BE-2'")).rows[0].complement).toBe('c'.repeat(99));
  });

  it('a planilha com 10 mil folhas de nome comprido: só 50 nomes curtos na estrutura, e o acompanhamento sem a lista e sem os avisos', async () => {
    // Um zip de uns 136 KB com 30 MB de pasta de trabalho: antes, a resposta do envio e cada detalhe levavam uns 30 MB.
    const nomes = ['Pessoas', ...Array.from({ length: 9_999 }, (_, k) => `F${k + 1}-${'N'.repeat(3_000)}`)];
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8(`<workbook xmlns:r="r"><sheets>${nomes.map((n, k) => `<sheet name="${n}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('')}</sheets></workbook>`),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>codigo_legado</t></is></c><c r="B1" t="inlineStr"><is><t>nome</t></is></c></row>' +
          '<row r="2"><c r="A2" t="inlineStr"><is><t>BF-1</t></is></c><c r="B2" t="inlineStr"><is><t>Lia Bordas Folhas</t></is></c></row></sheetData></worksheet>',
      ),
    });
    expect(xlsx.length).toBeLessThan(512 * 1024);
    const r = await enviar(Buffer.from(xlsx), 'folhas.xlsx').expect(201);
    const e = (r.body as DetalheMigracao).estrutura!;
    expect(e.planilha).toBe('Pessoas');
    expect(e.planilhas).toHaveLength(50);
    expect(e.planilhas.slice(0, 2)).toEqual(['Pessoas', `F1-${'N'.repeat(28)}`]);
    expect(e.avisos).toContain('A planilha tem 10000 folhas: foi lida a "Pessoas".');
    expect(JSON.stringify(r.body).length).toBeLessThan(20_000);
    const completo = (await t.http().get(`/api/migracao/importacoes/${r.body.id}`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
    expect(completo.estrutura!.planilhas).toEqual(e.planilhas);
    expect((await detalhe(r.body.id)).estrutura).toMatchObject({ planilha: 'Pessoas', planilhas: [], avisos: [] });
  });
});
