import { FakeLlmClient } from '@omnisaude/ai-engine';
import { MOCK_CITIZENS } from '@omnisaude/mocks';
import { CNES_PENDENTE } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AiService } from '../src/modules/integrations/ai.service';
import { RndsService } from '../src/modules/integrations/rnds.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { startMocks } from './mocks';

const enabled = await pgAvailable();
const JOBS_SECRET = 'segredo-dos-jobs-com-32-caracteres';
/** Os CNES citados no documento enviado à RNDS (identificadores do estabelecimento). */
const cnesDoDocumento = (bundle: unknown) => [...new Set([...JSON.stringify(bundle).matchAll(/NamingSystem\/cnes","value":"(\d+)"/g)].map((m) => m[1]))];

describe.runIf(enabled)('integrações: CADSUS, OCR e RNDS', () => {
  let t: TestApp;
  let mocks: Awaited<ReturnType<typeof startMocks>>;
  let recepcao: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    mocks = await startMocks();
    t = await startTestApp('integrations', { MOCKS_URL: mocks.url, RNDS_REQUESTER_CPF: '52998224725', JOBS_SECRET });
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
  });
  afterAll(async () => {
    await t?.close();
    await mocks?.close();
  });

  it('consulta o CADSUS pela RNDS', async () => {
    const citizen = MOCK_CITIZENS[0]!;
    const res = await t.http().get(`/api/integrations/cadsus?cpf=${citizen.cpf}`).set(auth(recepcao)).expect(200);
    expect(res.body.found).toBe(true);
    expect(res.body.citizen.name).toBe(citizen.name);
    expect(res.body.localMatches).toEqual([]);
  });

  it('lê documento a partir do texto do OCR e valida os dígitos', async () => {
    const citizen = MOCK_CITIZENS[0]!;
    const text = [
      'REPÚBLICA FEDERATIVA DO BRASIL',
      'CARTEIRA DE IDENTIDADE',
      `NOME ${citizen.name.toUpperCase()}`,
      `FILIAÇÃO ${citizen.motherName!.toUpperCase()}`,
      'DATA DE NASCIMENTO 17/05/1980',
      'CPF 529.982.247-25',
    ].join('\n');
    const res = await t.http().post('/api/integrations/ocr').set(auth(recepcao)).send({ text }).expect(200);
    expect(res.body.source).toBe('TEXTO');
    expect(res.body.extracted.cpf).toBe('52998224725');
    expect(res.body.extracted.birthDate).toBe('1980-05-17');
    expect(res.body.cadsus.found).toBe(true);
  });

  it('usa o modelo multimodal para imagens só quando há provedor configurado', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
    const off = await t.http().post('/api/integrations/ocr').set(auth(recepcao)).send({ image: png, mediaType: 'image/png' }).expect(503);
    expect(off.body.code).toBe('IA_INDISPONIVEL');
    t.app.get(AiService).client = new FakeLlmClient([
      { docType: 'CNH', fullName: 'MARIA DA SILVA SOUZA', motherName: 'JOANA DA SILVA', fatherName: null, birthDate: '1980-05-17', cpf: '529.982.247-25', cns: null, rg: '1234567', sex: 'F', confidence: 0.93 },
    ]);
    const res = await t.http().post('/api/integrations/ocr').set(auth(recepcao)).send({ image: png, mediaType: 'image/png' }).expect(200);
    expect(res.body.source).toBe('IA');
    expect(res.body.extracted.fullName).toBe('Maria da Silva Souza');
    t.app.get(AiService).client = null;
  });

  it('envia o registro clínico assinado para a RNDS pelo outbox', async () => {
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    const db = await tenants.client(tenant.id);
    const note = await db.clinicalNote.findFirstOrThrow({ where: { status: 'ASSINADO' }, orderBy: { signedAt: 'asc' } });
    const msg = await db.outboxMessage.create({ data: { kind: 'RNDS_RAC', aggregateId: note.id, payload: {} } });
    const result = await t.app.get(RndsService).dispatchDue({ tenant, db });
    expect(result.sent).toBe(1);
    const sent = await db.outboxMessage.findUniqueOrThrow({ where: { id: msg.id } });
    expect(sent.status).toBe('ENVIADO');
    expect(sent.externalId).toBeTruthy();
    expect(mocks.state.bundles.length).toBe(1);
  });

  it('dispara os jobs pelo endpoint externo só com o segredo (Cron Triggers da Cloudflare)', async () => {
    await t.http().post('/api/jobs/tick').expect(401);
    await t.http().post('/api/jobs/tick').set('x-omni-jobs', 'errado').expect(401);
    // Mesmo número de caracteres, mas não ASCII: bytes diferentes, recusa sem erro interno.
    await t.http().post('/api/jobs/tick').set('x-omni-jobs', 'é'.repeat(JOBS_SECRET.length)).expect(401);
    const res = await t.http().post('/api/jobs/tick?tasks=whatsapp,rnds,desconhecido').set('x-omni-jobs', JOBS_SECRET).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['rnds', 'whatsapp']);
    expect(res.body.rnds[t.slug]).toMatchObject({ failed: 0 });
  });

  it('a unidade com o CNES pendente não vai à RNDS: o documento dela espera, com o motivo à vista, e sai quando o número chega', async () => {
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    const db = await tenants.client(tenant.id);
    const rnds = t.app.get(RndsService);
    const gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    const centro = await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } });
    const jardim = await db.unit.findFirstOrThrow({ where: { name: 'UBS Jardim das Flores' } });
    const assinada = { status: 'ASSINADO' as const, codes: { isEmpty: false } };
    const doCentro = await db.clinicalNote.findFirstOrThrow({ where: { ...assinada, encounter: { unitId: centro.id } } });
    const doJardim = await db.clinicalNote.findFirstOrThrow({ where: { ...assinada, encounter: { unitId: jardim.id } } });
    const mensagem = 'A unidade UBS Centro está sem CNES: informe o número em Administração > Unidades ou importe do CNES.';
    const hora = 60 * 60_000;
    let agora = new Date();
    let pendente = '';
    await db.unit.update({ where: { id: centro.id }, data: { cnes: CNES_PENDENTE } });
    try {
      // O teste da conexão consulta o CNES da unidade da sessão: sem o número, recusa dizendo onde informar.
      const teste = await t.http().post('/api/integrations/rnds/test').set(auth(gestora)).expect(422);
      expect(teste.body).toMatchObject({ code: 'CNES_PENDENTE', message: mensagem });

      pendente = (await db.outboxMessage.create({ data: { kind: 'RNDS_RAC', aggregateId: doCentro.id, payload: {} } })).id;
      const outra = await db.outboxMessage.create({ data: { kind: 'RNDS_RAC', aggregateId: doJardim.id, payload: {} } });
      // A rodada do envio logo depois de os dois entrarem na fila (notBefore = hora da criação).
      agora = new Date(Date.now() + 1_000);
      const antes = mocks.state.bundles.length;
      // No envio em lote, o documento da outra unidade sai; o da unidade pendente fica, sem gastar tentativa.
      expect(await rnds.dispatchDue({ tenant, db }, agora)).toEqual({ sent: 1, failed: 1, discarded: 0 });
      expect((await db.outboxMessage.findUniqueOrThrow({ where: { id: outra.id } })).status).toBe('ENVIADO');
      const enviados = mocks.state.bundles.slice(antes).map((b) => cnesDoDocumento(b.bundle));
      expect(enviados).toEqual([[jardim.cnes]]);
      const parada = await db.outboxMessage.findUniqueOrThrow({ where: { id: pendente } });
      expect(parada).toMatchObject({ status: 'ERRO', attempts: 0, lastError: mensagem, externalId: null });
      expect(parada.notBefore.getTime()).toBe(agora.getTime() + hora);
      // O motivo aparece onde aparecem os outros erros de envio.
      const fila = (await t.http().get('/api/integrations/outbox?status=ERRO').set(auth(gestora)).expect(200)).body as { id: string; attempts: number; lastError: string | null }[];
      expect(fila.find((m) => m.id === pendente)).toMatchObject({ attempts: 0, lastError: mensagem });
      // Antes da espera nem tenta; depois, enquanto o número não chega, continua esperando e nunca é descartado (mais
      // vezes que o limite de tentativas).
      expect(await rnds.dispatchDue({ tenant, db }, new Date(agora.getTime() + hora / 2))).toEqual({ sent: 0, failed: 0, discarded: 0 });
      for (let i = 1; i <= 9; i++) {
        expect(await rnds.dispatchDue({ tenant, db }, new Date(agora.getTime() + i * (hora + 60_000)))).toEqual({ sent: 0, failed: 1, discarded: 0 });
      }
      expect(await db.outboxMessage.findUniqueOrThrow({ where: { id: pendente } })).toMatchObject({ status: 'ERRO', attempts: 0, lastError: mensagem });
    } finally {
      await db.unit.update({ where: { id: centro.id }, data: { cnes: centro.cnes } });
    }
    // Com o número informado, o documento sai na próxima rodada depois da espera.
    const antes = mocks.state.bundles.length;
    expect(await rnds.dispatchDue({ tenant, db }, new Date(agora.getTime() + 12 * hora))).toEqual({ sent: 1, failed: 0, discarded: 0 });
    expect(await db.outboxMessage.findUniqueOrThrow({ where: { id: pendente } })).toMatchObject({ status: 'ENVIADO', attempts: 1, lastError: null });
    expect(cnesDoDocumento(mocks.state.bundles[antes]!.bundle)).toEqual([centro.cnes]);
  });
});
