import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * Verificação adversarial (atv1) do encerramento (POST /clinical/encounters/:id/close), que nesta entrega passou a aceitar
 * quem só fecha o dia (atendimento.gerar: a recepção e a gestão) e o acadêmico (prontuario.encerrar_proprio), com os
 * desfechos administrativos. O corpo continua aceitando `mainCid`: o CID principal do atendimento é diagnóstico (dado
 * clínico) e, quando notificável, abre o rascunho da notificação compulsória com quem encerrou de notificador.
 * Dados sintéticos (CPF e CNS com dígitos válidos, nomes inventados).
 */
const enabled = await pgAvailable();

const endereco = { cep: '77405070', street: 'Rua da Verificacao', number: '7', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

describe.runIf(enabled)('verificação atv1: o CID principal no encerramento por quem não é o profissional', () => {
  let t: TestApp;
  let db: TenantClient;
  const tk = { recepcao: '', medica: '', academica: '' };
  const id = { recepcao: '', medica: '', academica: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);

  beforeAll(async () => {
    t = await startTestApp('zzv1enc');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['recepcao', 'medica', 'academica'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    tk.academica = await t.login('academica', 'UBS Centro', 'ACADEMICO');
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  async function pessoa(nome: string) {
    seq++;
    const r = await post('/api/patients', tk.recepcao, {
      name: nome,
      birthDate: '1979-04-12',
      sex: 'F',
      cpf: completeCpf(`6915${String(seq).padStart(5, '0')}`),
      cns: cnsFromBase(`2915${String(seq).padStart(7, '0')}`),
      motherName: 'Mae Verificacao Teste',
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

  it('a recepção (atendimento.gerar) encerra com alta e grava o CID principal do atendimento, abrindo a notificação compulsória em nome dela', async () => {
    const pacienteId = await pessoa('Iolanda Verificacao Encerramento');
    const e = await acolher(pacienteId);
    // A médica atende e assina com um CID não notificável (hipertensão).
    expect((await post(`/api/clinical/encounters/${e}/start`, tk.medica)).status).toBe(200);
    const n = await post(`/api/clinical/encounters/${e}/notes`, tk.medica, { kind: 'SOAP', subjective: 'Cefaleia', assessment: 'Hipertensão arterial', codes: [{ system: 'CID10', code: 'I10' }] });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect((await post(`/api/clinical/notes/${n.body.id}/sign`, tk.medica)).status).toBe(200);
    expect(await notificacoesDe(e)).toEqual([]);

    // A recepção, no fechamento do dia, encerra com alta e manda um CID principal (dengue) que ninguém registrou.
    const r = await post(`/api/clinical/encounters/${e}/close`, tk.recepcao, { outcome: 'ALTA', mainCid: 'A90' });
    const depois = await db.encounter.findUniqueOrThrow({ where: { id: e }, select: { status: true, mainCid: true, endedBy: true } });
    const notificacoes = await notificacoesDe(e);
    console.log('[atv1] close pela recepção:', r.status, JSON.stringify({ depois, notificacoes, respostaNotificacoes: r.body?.notificacoes?.length ?? null }));
    // Quem não é o profissional não grava diagnóstico nem notifica agravo: o CID fica o do profissional (nenhum) e não há notificação da recepção.
    expect(depois.mainCid).not.toBe('A90');
    expect(notificacoes.filter((x) => x.notifierId === id.recepcao)).toEqual([]);
  });

  it('o acadêmico encerra o que conduz e grava o CID principal sem a validação do preceptor, abrindo a notificação compulsória em nome dele', async () => {
    const pacienteId = await pessoa('Joana Verificacao Academico');
    const e = await acolher(pacienteId);
    expect((await post(`/api/atendimento/encounters/${e}/academico`, tk.academica, { preceptorId: id.medica })).status).toBe(200);
    const n = await post(`/api/clinical/encounters/${e}/notes`, tk.academica, {
      kind: 'SOAP',
      subjective: 'Tosse há cinco dias',
      assessment: 'Pneumonia adquirida na comunidade',
      codes: [{ system: 'CID10', code: 'J18.9' }],
    });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    const enviado = await post(`/api/atendimento/notes/${n.body.id}/enviar`, tk.academica);
    expect(enviado.status, JSON.stringify(enviado.body)).toBe(200);

    const r = await post(`/api/clinical/encounters/${e}/close`, tk.academica, { outcome: 'ALTA', mainCid: 'A90' });
    const depois = await db.encounter.findUniqueOrThrow({ where: { id: e }, select: { status: true, mainCid: true, endedBy: true, realizedAt: true } });
    const notificacoes = await notificacoesDe(e);
    console.log('[atv1] close pelo acadêmico:', r.status, JSON.stringify({ depois, notificacoes }));
    // O registro do acadêmico ainda está com o preceptor: o diagnóstico dele não vale sozinho nem notifica em nome dele.
    expect(depois.mainCid).not.toBe('A90');
    expect(notificacoes.filter((x) => x.notifierId === id.academica)).toEqual([]);
  });
});
