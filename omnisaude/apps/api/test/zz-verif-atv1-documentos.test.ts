import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { cnsFromBase, completeCpf, localDateString, somarDias, type DocumentosDoAtendimento } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { textoDoPdf } from './helpers/relatorios';

/**
 * Verificação adversarial (atv1) dos documentos do atendimento (GET e POST /atendimento/encounters/:id/documentos): o que
 * a recepção (fila.emitir, sem prontuario.ler) recebe na lista dos documentos e a marca "Registrado depois" do registro
 * com data passada no PDF (docs/ATENDIMENTO.md, decisão (f)). Dados sintéticos (CPF e CNS com dígitos válidos, nomes
 * inventados).
 */
const enabled = await pgAvailable();

const endereco = { cep: '77405070', street: 'Rua da Verificacao', number: '9', district: 'Setor Norte', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

function binario(res: NodeJS.EventEmitter, cb: (err: Error | null, body: Buffer) => void) {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(c));
  res.on('end', () => cb(null, Buffer.concat(partes)));
}

describe.runIf(enabled)('verificação atv1: documentos do atendimento', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  const tk = { recepcao: '', medica: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);

  beforeAll(async () => {
    t = await startTestApp('zzv1doc');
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

  async function pessoa(nome: string) {
    seq++;
    const r = await post('/api/patients', tk.recepcao, {
      name: nome,
      birthDate: '1985-08-30',
      sex: 'M',
      cpf: completeCpf(`6925${String(seq).padStart(5, '0')}`),
      cns: cnsFromBase(`2925${String(seq).padStart(7, '0')}`),
      motherName: 'Mae Documentos Teste',
      address: endereco,
      confirmNotDuplicate: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  it('a recepção, que não lê o prontuário, recebe na lista dos documentos os exames pedidos e os medicamentos controlados da receita', async () => {
    const pacienteId = await pessoa('Lauro Verificacao Documentos');
    const r = await post('/api/reception/check-in', tk.recepcao, { patientId: pacienteId, kind: 'AMBULATORIAL', semAgendamento: true });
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
    // A recepção não abre o atendimento (painel e clínico pedem prontuario.ler) ...
    expect((await t.http().get(`/api/atendimento/encounters/${e}`).set(auth(tk.recepcao))).status).toBe(403);
    expect((await t.http().get(`/api/clinical/encounters/${e}`).set(auth(tk.recepcao))).status).toBe(403);
    // ... mas a lista dos documentos (que ela pede para o comprovante) traz o nome do exame e do controlado.
    const docs = await t.http().get(`/api/atendimento/encounters/${e}/documentos`).set(auth(tk.recepcao));
    expect(docs.status, JSON.stringify(docs.body)).toBe(200);
    const corpo = docs.body as DocumentosDoAtendimento;
    console.log('[atv1] documentos para a recepção:', JSON.stringify(corpo.disponiveis.map((d) => ({ tipo: d.tipo, descricao: d.descricao, itensFora: d.itensFora ?? null, disponivel: d.disponivel }))));
    const texto = JSON.stringify(corpo);
    expect(texto).not.toMatch(/anti-HIV/i);
    expect(texto).not.toMatch(/Diazepam/i);
  });

  it('o comprovante do registro com data passada não traz a marca "Registrado depois" (quando e por quem) que a decisão (f) pede no PDF', async () => {
    const pacienteId = await pessoa('Mauro Verificacao Data Passada');
    const ontem = somarDias(localDateString(new Date(), tenant.timeZone), -1);
    const r = await post('/api/atendimento/data-passada', tk.medica, { pacienteId, data: ontem, horario: '10:00', motivo: 'Queda de energia na unidade: atendimento anotado no papel' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.dataPassada).toMatchObject({ motivo: 'Queda de energia na unidade: atendimento anotado no papel' });
    const pdf = await t.http().post(`/api/atendimento/encounters/${r.body.id}/documentos`).set(auth(tk.medica)).send({ tipo: 'COMPROVANTE' }).buffer(true).parse(binario);
    expect(pdf.status).toBe(200);
    const texto = textoDoPdf(pdf.body as Buffer).replace(/\s+/g, ' ');
    console.log('[atv1] comprovante da data passada:', texto.slice(0, 600));
    expect(texto).toMatch(/registrado depois/i);
  });
});
