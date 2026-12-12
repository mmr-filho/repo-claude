import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * Verificação adversarial (atv1) da troca de preceptor (POST /atendimento/encounters/:id/preceptor). A decisão (c) diz
 * "troca de preceptor enquanto há registro não validado (o acadêmico ou a gestão, com motivo)" e a rota exige o motivo
 * (3 a 500 caracteres), mas o serviço não o grava em lugar nenhum: a trilha não pode guardá-lo (seção 5.6) e não há
 * coluna nem evento para ele. O teste procura o motivo em todas as tabelas do banco da instituição depois da troca.
 * Dados sintéticos (CPF e CNS com dígitos válidos, nomes inventados).
 */
const enabled = await pgAvailable();

const endereco = { cep: '77405070', street: 'Rua da Verificacao', number: '9', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

describe.runIf(enabled)('verificação atv1: o motivo da troca de preceptor', () => {
  let t: TestApp;
  let db: TenantClient;
  const tk = { recepcao: '', academica: '' };
  const id = { medica: '', cardiologista: '', ubs: '' };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);

  beforeAll(async () => {
    t = await startTestApp('zzv1pre');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['medica', 'cardiologista'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    // Um segundo preceptor de medicina na UBS, como no teste da entrega (atendimento-preceptoria.test.ts).
    await db.userAssignment.create({ data: { userId: id.cardiologista, unitId: id.ubs, role: 'MEDICO', cbo: '225120', preceptor: true } });
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.academica = await t.login('academica', 'UBS Centro', 'ACADEMICO');
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  /** Em quais tabelas (de todos os esquemas do banco da instituição) alguma linha contém o texto. */
  async function ondeEsta(texto: string): Promise<{ tabela: string; n: number }[]> {
    const rows = await db.$queryRawUnsafe<{ tabela: string; n: number }[]>(
      `SELECT table_schema || '.' || table_name AS tabela,
              (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I t WHERE t::text ILIKE %L', table_schema, table_name, '%' || $1 || '%'), false, true, '')))[1]::text::int AS n
         FROM information_schema.tables
        WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
      texto,
    );
    return rows.filter((r) => r.n > 0);
  }

  it('o motivo obrigatório da troca de preceptor não fica gravado em nenhuma tabela', async () => {
    const p = await post('/api/patients', tk.recepcao, {
      name: 'Lavinia Verificacao Preceptoria',
      birthDate: '1985-09-03',
      sex: 'F',
      cpf: completeCpf('691700001'),
      cns: cnsFromBase('29170000001'),
      motherName: 'Mae Verificacao Teste',
      address: endereco,
      confirmNotDuplicate: true,
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const ac = await post('/api/reception/check-in', tk.recepcao, { patientId: p.body.id, kind: 'AMBULATORIAL', semAgendamento: true });
    expect(ac.status, JSON.stringify(ac.body)).toBe(201);
    const e = ac.body.id as string;
    expect((await post(`/api/atendimento/encounters/${e}/academico`, tk.academica, { preceptorId: id.medica })).status).toBe(200);
    const n = await post(`/api/clinical/encounters/${e}/notes`, tk.academica, {
      kind: 'SOAP',
      subjective: 'ZZCONTROLEATV1 tosse há cinco dias',
      assessment: 'Pneumonia adquirida na comunidade',
      codes: [{ system: 'CID10', code: 'J18.9' }],
    });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    const enviado = await post(`/api/atendimento/notes/${n.body.id}/enviar`, tk.academica);
    expect(enviado.status, JSON.stringify(enviado.body)).toBe(200);

    const marca = 'ZZVERIFATV1MOTIVO';
    const motivo = `${marca}: a preceptora foi chamada para a sala de urgência`;
    expect(await ondeEsta(marca)).toEqual([]);
    const r = await post(`/api/atendimento/encounters/${e}/preceptor`, tk.academica, { preceptorId: id.cardiologista, motivo });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ responsavel: { id: id.cardiologista } });
    const trilha = await db.auditEntry.count({ where: { action: 'atendimento.preceptor', entityId: e } });
    const achado = await ondeEsta(marca);
    // Controle: a busca acha o que foi gravado (o texto do registro, em clinical_notes).
    const controle = await ondeEsta('ZZCONTROLEATV1');
    console.log('[atv1] troca de preceptor:', JSON.stringify({ status: r.status, trilha, tabelasComOMotivo: achado, controle }));
    expect(controle.length).toBeGreaterThan(0);
    // O motivo pedido (e validado) na troca tem de ficar em algum lugar do histórico do atendimento.
    expect(achado.length).toBeGreaterThan(0);
  });
});
