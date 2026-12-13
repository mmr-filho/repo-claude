import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf } from '@omnisaude/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { RealtimeService } from '../src/core/realtime.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';
import { travasDoBanco, type TravasDoBanco } from './helpers/travas';

const enabled = await pgAvailable();

describe.runIf(enabled)('recepção, senhas e classificação de risco', () => {
  let t: TestApp;
  let db: TenantClient;
  let travas: TravasDoBanco;
  let recepcao: string;
  let enfermeiro: string;
  let medicaUpa: string;
  let nir: string;
  const id = { nir: '', hosp: '' };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await startTestApp('reception');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    travas = await travasDoBanco(url.toString());
    id.nir = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'nir')!.cpf } })).id;
    id.hosp = (await db.unit.findFirstOrThrow({ where: { name: 'Hospital Municipal São Lucas' } })).id;
    recepcao = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    enfermeiro = await t.login('enfermeiro', 'UPA 24h Norte', 'ENFERMAGEM');
    medicaUpa = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    nir = await t.login('nir', 'Hospital Municipal São Lucas', 'NIR');
  });
  afterAll(async () => {
    await travas?.fechar();
    await t?.close();
  });
  afterEach(async () => {
    await travas?.soltarTodas();
  });

  it('emite senhas, chama a prioridade primeiro e publica no painel com texto para voz', async () => {
    const n = await t.http().post('/api/reception/tickets').set(auth(recepcao)).send({ kind: 'NORMAL' }).expect(201);
    const p = await t.http().post('/api/reception/tickets').set(auth(recepcao)).send({ kind: 'PRIORIDADE' }).expect(201);
    expect(n.body.code).toBe('N004'); // a carga de demonstração já usou N001-N003 hoje
    expect(p.body.code).toBe('P001');
    const called = await t.http().post('/api/reception/tickets/call-next').set(auth(recepcao)).send({ desk: 'Guichê 2' }).expect(200);
    expect(called.body.code).toBe('P001');
    expect(called.body.speech).toBe('Senha P, 0, 0, 1. Guichê 2.');
    const events = t.app.get(RealtimeService).recent.filter((e) => e.event === 'senha.chamada');
    expect(events.at(-1)?.payload).toMatchObject({ code: 'P001', desk: 'Guichê 2' });

    const { body: panel } = await t.http().post('/api/reception/panel-token').set(auth(recepcao)).expect(201);
    const state = await t.http().get(`/api/reception/panel?token=${panel.token}`).expect(200);
    expect(state.body.unitName).toBe('UPA 24h Norte');
    expect(state.body.lastCalls[0].code).toBe('P001');
    // O token do painel não abre a API.
    await t.http().get('/api/patients?q=maria').set(auth(panel.token)).expect(401);
  });

  it('acolhe, classifica e ordena a fila por gravidade', async () => {
    const [pedro] = (await t.http().get('/api/patients?q=pedro henrique').set(auth(recepcao))).body;
    const ticket = await t.http().post('/api/reception/tickets').set(auth(recepcao)).send({ kind: 'NORMAL' }).expect(201);
    const enc = await t.http().post('/api/reception/check-in').set(auth(recepcao)).send({ patientId: pedro.id, kind: 'URGENCIA', ticketId: ticket.body.id }).expect(201);
    await t.http().post('/api/reception/check-in').set(auth(recepcao)).send({ patientId: pedro.id, kind: 'URGENCIA' }).expect(409);

    let queue = (await t.http().get('/api/triage/queue').set(auth(enfermeiro)).expect(200)).body;
    expect(queue.awaitingTriage.map((r: { encounterId: string }) => r.encounterId)).toContain(enc.body.id);

    const sug = await t.http().post('/api/triage/suggest').set(auth(enfermeiro)).send({ spo2: 88, respiratoryRate: 28 }).expect(200);
    expect(sug.body.color).toBe('LARANJA');

    const base = {
      complaint: 'Falta de ar há 2 horas',
      spo2: 88,
      respiratoryRate: 28,
      heartRate: 120,
      glucose: 110,
      painMap: [{ view: 'FRENTE', region: 'torax', x: 0.5, y: 0.32, intensity: 4 }],
    };
    const refused = await t
      .http()
      .post(`/api/triage/encounters/${enc.body.id}`)
      .set(auth(enfermeiro))
      .send({ ...base, riskColor: 'VERDE' })
      .expect(422);
    expect(refused.body.code).toBe('JUSTIFICATIVA_OBRIGATORIA');
    const ok = await t.http().post(`/api/triage/encounters/${enc.body.id}`).set(auth(enfermeiro)).send(base).expect(201);
    expect(ok.body.triage.riskColor).toBe('LARANJA');
    expect(ok.body.maxWaitMinutes).toBe(10);
    expect(ok.body.triage.painScore).toBe(4);

    queue = (await t.http().get('/api/triage/queue').set(auth(enfermeiro)).expect(200)).body;
    const colors = queue.awaitingDoctor.map((r: { triage: { color: string } }) => r.triage.color);
    expect(colors).toEqual(['LARANJA', 'LARANJA', 'AMARELO']);
    expect(queue.awaitingDoctor[1].encounterId).toBe(enc.body.id); // mesma cor: quem chegou antes vem primeiro

    // A recepção não classifica risco.
    await t.http().post(`/api/triage/encounters/${enc.body.id}`).set(auth(recepcao)).send(base).expect(403);
  });

  // Verificação da alta (atv4): a classificação lia o atendimento fora da transação e gravava TRIADO sem trava nem
  // condição. Lida antes da internação (ou do encerramento, ou da evasão) e gravada depois, reabria a origem encerrada:
  // TRIADO, com o desfecho INTERNACAO e o NIR como quem encerrou. Agora ela trava o atendimento e relê (seção 5.8): o
  // que não está aberto recusa com 422 ATENDIMENTO_ENCERRADO, e só o que ainda está ABERTO passa a TRIADO.
  describe('a classificação trava o atendimento (seção 5.8)', () => {
    const endereco = { cep: '77405090', street: 'Rua da Triagem', number: '12', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
    type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;
    const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
    const resp = (r: Resposta) => [r.status, r.status >= 400 ? (r.body?.code ?? null) : null];
    const classificar = (atendimentoId: string) => post(`/api/triage/encounters/${atendimentoId}`, enfermeiro, { complaint: 'Dispneia e febre desde ontem', spo2: 95, heartRate: 98 });
    const internar = (atendimentoId: string, leitoId: string) => post('/api/admissions', nir, { encounterId: atendimentoId, bedId: leitoId, mainCid: 'J189' });
    // A trilha de auditoria é o último passo da internação e da classificação: segurá-la para quem já gravou o resto.
    const travaDaTrilha = () => travas.travaExterna(`SELECT pg_advisory_xact_lock(hashtext('omnisaude_audit_chain'))`);
    let seq = 0;

    /** Pessoa sintética acolhida na UPA (urgência, sem agendamento), e um leito vago do hospital para a internação. */
    async function acolhidaNaUpa(nome: string) {
      seq++;
      const p = await post('/api/patients', recepcao, {
        name: nome,
        birthDate: '1968-05-09',
        sex: 'F',
        cpf: completeCpf(`6143${String(seq).padStart(5, '0')}`),
        cns: cnsFromBase(`2615${String(seq).padStart(7, '0')}`),
        motherName: 'Mae Triagem Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
      expect(p.status, JSON.stringify(p.body)).toBe(201);
      const acolheu = await post('/api/reception/check-in', recepcao, { patientId: p.body.id, kind: 'URGENCIA', semAgendamento: true });
      expect(acolheu.status, JSON.stringify(acolheu.body)).toBe(201);
      const leito = await db.bed.findFirstOrThrow({ where: { status: 'VAGO', isolation: 'NENHUM', ward: { unitId: id.hosp, kind: { in: ['CLINICA_MEDICA', 'CIRURGICA'] } } }, orderBy: { code: 'asc' } });
      return { atendimento: acolheu.body.id as string, leito: leito.id };
    }

    it('a classificação lida antes da internação e gravada depois espera a trava do atendimento e recusa (422): a origem fica encerrada', async () => {
      const { atendimento, leito } = await acolhidaNaUpa('Paula Triagem Teste');
      const trava = await travaDaTrilha();
      // A internação trava a origem, a encerra em nome do NIR e para na trilha de auditoria, ainda sem confirmar.
      const a = Promise.resolve(internar(atendimento, leito));
      expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
      // A classificação lê a origem ainda aberta e para na trava do atendimento.
      const b = Promise.resolve(classificar(atendimento));
      expect(await travas.esperandoTrava(2)).toBeGreaterThanOrEqual(2);
      await trava.soltar();
      const [ra, rb] = await Promise.all([a, b]);
      expect([resp(ra), resp(rb)]).toEqual([
        [201, null],
        [422, 'ATENDIMENTO_ENCERRADO'],
      ]);
      expect(await db.encounter.findUniqueOrThrow({ where: { id: atendimento } })).toMatchObject({ status: 'ENCERRADO', outcome: 'INTERNACAO', endedBy: id.nir });
      expect(await db.triage.count({ where: { encounterId: atendimento } })).toBe(0);
      expect(await db.productionRecord.count({ where: { encounterId: atendimento } })).toBe(0);
    });

    it('a classificação que trava o atendimento antes fica, e a internação espera, relê (TRIADO) e encerra a origem', async () => {
      const { atendimento, leito } = await acolhidaNaUpa('Priscila Triagem Teste');
      const trava = await travaDaTrilha();
      const b = Promise.resolve(classificar(atendimento));
      expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
      const a = Promise.resolve(internar(atendimento, leito));
      expect(await travas.esperandoTrava(2)).toBeGreaterThanOrEqual(2);
      await trava.soltar();
      const [rb, ra] = await Promise.all([b, a]);
      expect([resp(rb), resp(ra)]).toEqual([
        [201, null],
        [201, null],
      ]);
      expect(await db.encounter.findUniqueOrThrow({ where: { id: atendimento } })).toMatchObject({ status: 'ENCERRADO', outcome: 'INTERNACAO', endedBy: id.nir });
      expect(await db.triage.count({ where: { encounterId: atendimento } })).toBe(1);
    });

    it('a classificação recusa o atendimento que não está aberto, também a evasão (422 ATENDIMENTO_ENCERRADO)', async () => {
      const { atendimento } = await acolhidaNaUpa('Quiteria Evadiu Teste');
      const evadiu = await post(`/api/clinical/encounters/${atendimento}/close`, medicaUpa, { outcome: 'EVASAO' });
      expect([evadiu.status, evadiu.body?.status], JSON.stringify(evadiu.body)).toEqual([200, 'EVADIU']);
      expect(resp(await classificar(atendimento))).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
      expect(await db.triage.count({ where: { encounterId: atendimento } })).toBe(0);
      expect((await db.encounter.findUniqueOrThrow({ where: { id: atendimento } })).status).toBe('EVADIU');
    });
  });
});
