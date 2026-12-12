import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * Reverificação (atr1) do achado A1 depois da correção: o CID principal do encerramento (POST
 * /clinical/encounters/:id/close) só de quem tem prontuario.encerrar e não é acadêmico. Primeiro o cenário original do
 * verificador (atv1), portado sem mudar as conferências; depois um cenário novo (a evasão, o código em minúsculas e com
 * espaço, a gestão e a validação depois da evasão). Dados sintéticos (CPF e CNS com dígitos válidos, nomes inventados).
 */
const enabled = await pgAvailable();

const endereco = { cep: '77405070', street: 'Rua da Reverificacao', number: '11', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

describe.runIf(enabled)('reverificação atr1: o CID principal no encerramento (A1)', () => {
  let t: TestApp;
  let db: TenantClient;
  const tk = { recepcao: '', medica: '', academica: '', gestora: '' };
  const id = { recepcao: '', medica: '', academica: '', gestora: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);

  beforeAll(async () => {
    t = await startTestApp('zzr1enc');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['recepcao', 'medica', 'academica', 'gestora'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    tk.academica = await t.login('academica', 'UBS Centro', 'ACADEMICO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  async function pessoa(nome: string) {
    seq++;
    const r = await post('/api/patients', tk.recepcao, {
      name: nome,
      birthDate: '1981-02-17',
      sex: 'F',
      cpf: completeCpf(`7016${String(seq).padStart(5, '0')}`),
      cns: cnsFromBase(`2016${String(seq).padStart(7, '0')}`),
      motherName: 'Mae Reverificacao Teste',
      address: endereco,
      confirmNotDuplicate: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  async function acolher(pacienteId: string) {
    const r = await post('/api/reception/check-in', tk.recepcao, { patientId: pacienteId, kind: 'AMBULATORIAL', semAgendamento: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  const notificacoesDe = (encounterId: string) => db.notification.findMany({ where: { encounterId }, select: { notifierId: true, conditionKey: true } });

  // ── O cenário original do verificador (atv1), portado ──

  it('[atv1 portado] a recepção (atendimento.gerar) não grava o CID principal nem notifica em nome dela', async () => {
    const pacienteId = await pessoa('Iolanda Reverificacao Encerramento');
    const e = await acolher(pacienteId);
    expect((await post(`/api/clinical/encounters/${e}/start`, tk.medica)).status).toBe(200);
    const n = await post(`/api/clinical/encounters/${e}/notes`, tk.medica, { kind: 'SOAP', subjective: 'Cefaleia', assessment: 'Hipertensão arterial', codes: [{ system: 'CID10', code: 'I10' }] });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect((await post(`/api/clinical/notes/${n.body.id}/sign`, tk.medica)).status).toBe(200);
    expect(await notificacoesDe(e)).toEqual([]);

    const r = await post(`/api/clinical/encounters/${e}/close`, tk.recepcao, { outcome: 'ALTA', mainCid: 'A90' });
    const depois = await db.encounter.findUniqueOrThrow({ where: { id: e }, select: { status: true, mainCid: true, endedBy: true } });
    const notificacoes = await notificacoesDe(e);
    console.log('[atr1] close pela recepção:', r.status, r.body?.code, JSON.stringify({ depois, notificacoes }));
    expect(depois.mainCid).not.toBe('A90');
    expect(notificacoes.filter((x) => x.notifierId === id.recepcao)).toEqual([]);
  });

  it('[atv1 portado] o acadêmico não grava o CID principal sem a validação nem notifica em nome dele', async () => {
    const pacienteId = await pessoa('Joana Reverificacao Academico');
    const e = await acolher(pacienteId);
    expect((await post(`/api/atendimento/encounters/${e}/academico`, tk.academica, { preceptorId: id.medica })).status).toBe(200);
    const n = await post(`/api/clinical/encounters/${e}/notes`, tk.academica, {
      kind: 'SOAP',
      subjective: 'Tosse há cinco dias',
      assessment: 'Pneumonia adquirida na comunidade',
      codes: [{ system: 'CID10', code: 'J18.9' }],
    });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect((await post(`/api/atendimento/notes/${n.body.id}/enviar`, tk.academica)).status).toBe(200);

    const r = await post(`/api/clinical/encounters/${e}/close`, tk.academica, { outcome: 'ALTA', mainCid: 'A90' });
    const depois = await db.encounter.findUniqueOrThrow({ where: { id: e }, select: { status: true, mainCid: true, endedBy: true, realizedAt: true } });
    const notificacoes = await notificacoesDe(e);
    console.log('[atr1] close pelo acadêmico:', r.status, r.body?.code, JSON.stringify({ depois, notificacoes }));
    expect(depois.mainCid).not.toBe('A90');
    expect(notificacoes.filter((x) => x.notifierId === id.academica)).toEqual([]);
  });

  // ── Cenário novo ──

  it('[atr1] a evasão com o CID em minúsculas e com espaço: o acadêmico e a gestão recebem 403; a evasão sem CID passa e a validação depois dela notifica em nome do preceptor', async () => {
    const pacienteId = await pessoa('Kátia Reverificacao Evasao');
    const e = await acolher(pacienteId);
    expect((await post(`/api/atendimento/encounters/${e}/academico`, tk.academica, { preceptorId: id.medica })).status).toBe(200);
    const n = await post(`/api/clinical/encounters/${e}/notes`, tk.academica, {
      kind: 'SOAP',
      subjective: 'Febre alta e mialgia há três dias',
      assessment: 'Dengue sem sinais de alarme',
      codes: [{ system: 'CID10', code: 'A90' }],
    });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect((await post(`/api/atendimento/notes/${n.body.id}/enviar`, tk.academica)).status).toBe(200);

    for (const [quem, token] of [
      ['acadêmica', tk.academica],
      ['gestora', tk.gestora],
      ['recepção', tk.recepcao],
    ] as const) {
      const r = await post(`/api/clinical/encounters/${e}/close`, token, { outcome: 'EVASAO', mainCid: ' a90 ' });
      console.log(`[atr1] evasão com ' a90 ' pela ${quem}:`, r.status, r.body?.code);
      expect([r.status, r.body?.code], quem).toEqual([403, 'PROIBIDO']);
    }
    expect(await db.encounter.findUniqueOrThrow({ where: { id: e }, select: { status: true, mainCid: true } })).toEqual({ status: 'EM_ATENDIMENTO', mainCid: null });
    expect(await notificacoesDe(e)).toEqual([]);

    // A recepção marca a evasão sem o CID (o registro da acadêmica está com a preceptora): 200, sem diagnóstico nem notificação.
    const ev = await post(`/api/clinical/encounters/${e}/close`, tk.recepcao, { outcome: 'EVASAO' });
    expect(ev.status, JSON.stringify(ev.body)).toBe(200);
    expect(await db.encounter.findUniqueOrThrow({ where: { id: e }, select: { status: true, mainCid: true, endedBy: true, realizedAt: true } })).toEqual({
      status: 'EVADIU',
      mainCid: null,
      endedBy: id.recepcao,
      realizedAt: null,
    });
    expect(await notificacoesDe(e)).toEqual([]);

    // A preceptora valida depois da evasão: a notificação do diagnóstico da acadêmica sai em nome dela, e o atendimento continua não realizado.
    const v = await post(`/api/atendimento/notes/${n.body.id}/validar`, tk.medica, {});
    console.log('[atr1] validação depois da evasão:', v.status, v.body?.code ?? '', JSON.stringify(await notificacoesDe(e)));
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(await notificacoesDe(e)).toEqual([{ notifierId: id.medica, conditionKey: 'dengue' }]);
    expect(await db.encounter.findUniqueOrThrow({ where: { id: e }, select: { status: true, realizedAt: true } })).toEqual({ status: 'EVADIU', realizedAt: null });
  });
});
