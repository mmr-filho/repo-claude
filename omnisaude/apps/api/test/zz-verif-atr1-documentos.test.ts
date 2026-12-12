import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { cnsFromBase, completeCpf, localDateString, somarDias, type DocumentosDoAtendimento, type ListaAtendimentos } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { textoDoPdf } from './helpers/relatorios';

/**
 * Reverificação (atr1) dos achados A2 (a lista dos documentos para quem não lê o prontuário), telas-1 (a recepção
 * imprime o comprovante sem abrir o atendimento: aqui, o caminho da API que as telas novas usam) e A3 (a marca
 * "Registrado depois" no PDF). Primeiro os cenários originais do verificador (atv1), portados; depois um cenário novo
 * (as impressões já feitas, o atestado, a guia do externo e o comprovante do acolhido sem agendamento). Dados
 * sintéticos (CPF e CNS com dígitos válidos, nomes inventados).
 */
const enabled = await pgAvailable();

const endereco = { cep: '77405070', street: 'Rua da Reverificacao', number: '19', district: 'Setor Norte', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

function binario(res: NodeJS.EventEmitter, cb: (err: Error | null, body: Buffer) => void) {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(c));
  res.on('end', () => cb(null, Buffer.concat(partes)));
}

describe.runIf(enabled)('reverificação atr1: documentos do atendimento (A2, telas-1 e A3)', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  const tk = { recepcao: '', medica: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const get = (url: string, token: string) => t.http().get(url).set(auth(token));
  const pdf = (e: string, token: string, corpo: object) => t.http().post(`/api/atendimento/encounters/${e}/documentos`).set(auth(token)).send(corpo).buffer(true).parse(binario);

  beforeAll(async () => {
    t = await startTestApp('zzr1doc');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    void demoFixtures;
    tk.recepcao = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    tk.medica = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  async function pessoa(nome: string, sex: 'F' | 'M' = 'M') {
    seq++;
    const r = await post('/api/patients', tk.recepcao, {
      name: nome,
      birthDate: '1985-08-30',
      sex,
      cpf: completeCpf(`7026${String(seq).padStart(5, '0')}`),
      cns: cnsFromBase(`2026${String(seq).padStart(7, '0')}`),
      motherName: 'Mae Documentos Reverificacao',
      address: endereco,
      confirmNotDuplicate: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { id: r.body.id as string, cpf: r.body.cpf as string, cns: r.body.cns as string };
  }

  // ── Os cenários originais do verificador (atv1), portados ──

  it('[atv1 portado] a recepção não recebe na lista dos documentos os exames pedidos nem os controlados da receita (A2)', async () => {
    const p = await pessoa('Lauro Reverificacao Documentos');
    const r = await post('/api/reception/check-in', tk.recepcao, { patientId: p.id, kind: 'AMBULATORIAL', semAgendamento: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const e = r.body.id as string;
    expect((await post(`/api/clinical/encounters/${e}/start`, tk.medica)).status).toBe(200);
    const exame = await post(`/api/clinical/encounters/${e}/exams`, tk.medica, { items: [{ sigtapCode: '0202030300', name: 'Pesquisa de anticorpos anti-HIV-1 + HIV-2 (Elisa)' }] });
    expect(exame.status, JSON.stringify(exame.body)).toBe(201);
    const diazepam = await db.product.findFirstOrThrow({ where: { description: { startsWith: 'Diazepam' } }, select: { id: true, description: true } });
    const receita = await post(`/api/clinical/encounters/${e}/prescriptions`, tk.medica, {
      items: [
        { productId: diazepam.id, description: diazepam.description, dose: 1, doseUnit: 'CP', route: 'ORAL', frequencyHours: 24, durationDays: 10, quantity: 10 },
        { description: 'Dipirona 500 mg comprimido', dose: 1, doseUnit: 'CP', route: 'ORAL', frequencyHours: 6, durationDays: 3, quantity: 12 },
      ],
    });
    expect(receita.status, JSON.stringify(receita.body)).toBe(201);
    expect((await get(`/api/atendimento/encounters/${e}`, tk.recepcao)).status).toBe(403);
    expect((await get(`/api/clinical/encounters/${e}`, tk.recepcao)).status).toBe(403);
    const docs = await get(`/api/atendimento/encounters/${e}/documentos`, tk.recepcao);
    expect(docs.status, JSON.stringify(docs.body)).toBe(200);
    const corpo = docs.body as DocumentosDoAtendimento;
    console.log('[atr1] documentos para a recepção:', JSON.stringify(corpo));
    const texto = JSON.stringify(corpo);
    expect(texto).not.toMatch(/anti-HIV/i);
    expect(texto).not.toMatch(/Diazepam/i);
  });

  it('[atv1 portado] o comprovante do registro com data passada traz a marca "Registrado depois" (A3)', async () => {
    const p = await pessoa('Mauro Reverificacao Data Passada');
    const ontem = somarDias(localDateString(new Date(), tenant.timeZone), -1);
    const r = await post('/api/atendimento/data-passada', tk.medica, { pacienteId: p.id, data: ontem, horario: '10:00', motivo: 'Queda de energia na unidade: atendimento anotado no papel' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const doc = await pdf(r.body.id, tk.medica, { tipo: 'COMPROVANTE' });
    expect(doc.status).toBe(200);
    const texto = textoDoPdf(doc.body as Buffer).replace(/\s+/g, ' ');
    console.log('[atr1] comprovante da data passada:', texto.slice(0, 700));
    expect(texto).toMatch(/registrado depois/i);
    expect(texto).not.toMatch(/Queda de energia/i);
  });

  // ── Cenário novo ──

  it('[atr1] as impressões já feitas, o atestado e a guia não aparecem para a recepção além do que ela imprime; o comprovante do acolhido sem agendamento sai pela lista do dia', async () => {
    const p = await pessoa('Paula Reverificacao Impressoes', 'F');
    const r = await post('/api/reception/check-in', tk.recepcao, { patientId: p.id, kind: 'AMBULATORIAL', semAgendamento: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const e = r.body.id as string;
    expect((await post(`/api/clinical/encounters/${e}/start`, tk.medica)).status).toBe(200);
    const n = await post(`/api/clinical/encounters/${e}/notes`, tk.medica, {
      kind: 'SOAP',
      subjective: 'Corrimento e prurido vaginal',
      assessment: 'Candidíase vulvovaginal',
      plan: 'Fluconazol dose única',
      codes: [{ system: 'CID10', code: 'B37.3' }],
    });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect((await post(`/api/clinical/notes/${n.body.id}/sign`, tk.medica)).status).toBe(200);
    expect((await post(`/api/clinical/encounters/${e}/exams`, tk.medica, { items: [{ sigtapCode: '0202030300', name: 'Pesquisa de anticorpos anti-HIV-1 + HIV-2 (Elisa)' }] })).status).toBe(201);
    expect(
      (
        await post(`/api/clinical/encounters/${e}/prescriptions`, tk.medica, {
          items: [{ description: 'Fluconazol 150 mg cápsula', dose: 1, doseUnit: 'CP', route: 'ORAL', frequencyHours: 24, durationDays: 1, quantity: 1 }],
        })
      ).status,
    ).toBe(201);
    const at = await post(`/api/clinical/encounters/${e}/certificate`, tk.medica, { days: 2, includeCid: true, cid: 'B373' });
    expect(at.status, JSON.stringify(at.body)).toBeLessThan(300);
    // A médica imprime a receita, o pedido de exames e o atestado: entram nas impressões já feitas.
    const docsMedica = (await get(`/api/atendimento/encounters/${e}/documentos`, tk.medica)).body as DocumentosDoAtendimento;
    const corpoDoPedido = (tipo: string, ref: string | null) => (tipo === 'RECEITA' ? { tipo, prescricaoId: ref } : tipo === 'ATESTADO' ? { tipo, registroId: ref } : { tipo });
    for (const d of docsMedica.disponiveis.filter((x) => x.tipo !== 'COMPROVANTE' && x.disponivel)) {
      const impresso = await pdf(e, tk.medica, corpoDoPedido(d.tipo, d.referenciaId));
      expect(impresso.status, `${d.tipo} ${String(impresso.body).slice(0, 200)}`).toBe(200);
    }
    const daMedica = (await get(`/api/atendimento/encounters/${e}/documentos`, tk.medica)).body as DocumentosDoAtendimento;
    expect(new Set(daMedica.impressos.map((i) => i.tipo))).toEqual(new Set(['RECEITA', 'PEDIDO_EXAME', 'ATESTADO']));

    // A recepção: só o que imprime, nas duas listas, sem o nome do exame, do remédio nem o atestado.
    const docs = await get(`/api/atendimento/encounters/${e}/documentos`, tk.recepcao);
    expect(docs.status, JSON.stringify(docs.body)).toBe(200);
    const corpo = docs.body as DocumentosDoAtendimento;
    console.log('[atr1] documentos da recepção depois das impressões da médica:', JSON.stringify(corpo));
    expect(corpo.disponiveis.map((d) => d.tipo)).toEqual(['COMPROVANTE']);
    expect(corpo.impressos).toEqual([]);
    expect(JSON.stringify(corpo)).not.toMatch(/HIV|Fluconazol|Atestado|afastamento/i);

    // telas-1 (o caminho da API da aba Comprovantes): a lista de hoje traz o acolhido com o Comprovante, e o PDF sai para a recepção.
    const hoje = localDateString(new Date(), tenant.timeZone);
    const lista = await get(`/api/atendimento/lista?data=${hoje}&texto=${encodeURIComponent('Paula Reverificacao')}`, tk.recepcao);
    expect(lista.status, JSON.stringify(lista.body)).toBe(200);
    const item = (lista.body as ListaAtendimentos).itens.find((i) => i.id === e);
    expect(item?.acoes.comprovante).toBe(true);
    const comprovante = await pdf(e, tk.recepcao, { tipo: 'COMPROVANTE', acompanhante: 'Rita Acompanhante Inventada' });
    expect(comprovante.status, String(comprovante.body).slice(0, 300)).toBe(200);
    const texto = textoDoPdf(comprovante.body as Buffer).replace(/\s+/g, ' ');
    console.log('[atr1] comprovante pela recepção:', texto.slice(0, 700));
    expect(texto).toMatch(/Paula Reverificacao Impressoes/);
    expect(texto).toMatch(/Rita Acompanhante Inventada/);
    expect(texto).not.toContain(p.cns);
    expect(texto).not.toMatch(/Candid|B37/i);
    const depois = (await get(`/api/atendimento/encounters/${e}/documentos`, tk.recepcao)).body as DocumentosDoAtendimento;
    expect(depois.impressos.map((i) => i.tipo)).toEqual(['COMPROVANTE']);
  });
});
