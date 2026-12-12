import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf, type PainelAtendimento } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { RealtimeService } from '../src/core/realtime.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

const enabled = await pgAvailable();
const endereco = { cep: '77405090', street: 'Rua dos Leitos', number: '25', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;

describe.runIf(enabled)('leitos e NIR', () => {
  let t: TestApp;
  let db: TenantClient;
  let urlDoTenant = '';
  let nir: string;
  let medica: string;
  let recepcao: string;
  let recepcaoUpa: string;
  const id = { nir: '', medica: '', hosp: '' };
  const nome = { nir: '', medica: '' };
  const bed = (code: string) => db.bed.findFirstOrThrow({ where: { code } });
  const patient = (name: string) => db.patient.findFirstOrThrow({ where: { name } });

  beforeAll(async () => {
    t = await startTestApp('beds');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    urlDoTenant = url.toString();
    for (const k of ['nir', 'medica'] as const) {
      const u = await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === k)!.cpf } });
      [id[k], nome[k]] = [u.id, u.name];
    }
    id.hosp = (await db.unit.findFirstOrThrow({ where: { name: 'Hospital Municipal São Lucas' } })).id;
    nir = await t.login('nir', 'Hospital Municipal São Lucas', 'NIR');
    medica = await t.login('medica', 'Hospital Municipal São Lucas', 'MEDICO');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
  });
  afterAll(async () => {
    await t?.close();
  });

  it('mostra o censo com ocupante, totais e taxa de ocupação', async () => {
    const res = await t.http().get('/api/beds/census').set('authorization', `Bearer ${nir}`).expect(200);
    expect(res.body.unit.name).toBe('Hospital Municipal São Lucas');
    expect(res.body.totals.total).toBe(25);
    expect(res.body.totals.BLOQUEADO).toBe(1);
    const cm03 = res.body.wards.flatMap((w: { beds: unknown[] }) => w.beds).find((b: { code: string }) => b.code === 'CM-03');
    expect(cm03.occupant).toMatchObject({ name: 'Francisco Souza Santos', mainCid: 'J18' });
    expect(cm03.occupant.daysAdmitted).toBeGreaterThanOrEqual(1);
    expect(res.body.occupancyRate).toBeCloseTo((res.body.totals.OCUPADO / 24) * 100, 0);
    await t.http().get('/api/beds/census').set('authorization', `Bearer ${recepcao}`).expect(403);
  });

  it('controla as transições manuais de situação', async () => {
    const cm05 = await bed('CM-05');
    const ok = await t.http().patch(`/api/beds/${cm05.id}`).set('authorization', `Bearer ${nir}`).send({ status: 'VAGO', reason: 'Higienização concluída' }).expect(200);
    expect(ok.body.status).toBe('VAGO');
    const toOccupied = await t.http().patch(`/api/beds/${cm05.id}`).set('authorization', `Bearer ${nir}`).send({ status: 'OCUPADO' }).expect(422);
    expect(toOccupied.body.code).toBe('LEITO_TRANSICAO');
    const cm03 = await bed('CM-03');
    const occupied = await t.http().patch(`/api/beds/${cm03.id}`).set('authorization', `Bearer ${nir}`).send({ status: 'VAGO' }).expect(422);
    expect(occupied.body.code).toBe('LEITO_OCUPADO');
    // Isolamento pode ser marcado em leito ocupado.
    await t.http().patch(`/api/beds/${cm03.id}`).set('authorization', `Bearer ${nir}`).send({ isolation: 'GOTICULAS', reason: 'Suspeita de influenza' }).expect(200);
    const history = await t.http().get(`/api/beds/${cm05.id}/history`).set('authorization', `Bearer ${nir}`).expect(200);
    expect(history.body[0].reason).toBe('Higienização concluída');
    const realtime = t.app.get(RealtimeService);
    expect(realtime.recent.some((e) => e.event === 'censo')).toBe(true);
  });

  it('interna a partir do atendimento da UPA, transfere de leito e dá alta', async () => {
    const carlos = await patient('Carlos Eduardo Martins');
    const upaEncounter = await db.encounter.findFirstOrThrow({ where: { patientId: carlos.id, kind: 'URGENCIA' } });
    const cm04 = await bed('CM-04');
    const adm = await t.http().post('/api/admissions').set('authorization', `Bearer ${nir}`).send({ encounterId: upaEncounter.id, bedId: cm04.id, mainCid: 'I20', regulationCode: 'SISREG-2026-0001' }).expect(201);
    expect((await bed('CM-04')).status).toBe('OCUPADO');
    // O atendimento da UPA se encerra em nome de quem internou (ended_by: o cabeçalho do atendimento mostra).
    const upa = await db.encounter.findUniqueOrThrow({ where: { id: upaEncounter.id } });
    expect(upa).toMatchObject({ status: 'ENCERRADO', outcome: 'INTERNACAO', endedBy: id.nir });
    const internacao = await db.encounter.findUniqueOrThrow({ where: { id: adm.body.encounterId } });
    expect(internacao.kind).toBe('INTERNACAO');

    const twice = await t
      .http()
      .post('/api/admissions')
      .set('authorization', `Bearer ${nir}`)
      .send({ patientId: carlos.id, bedId: (await bed('CM-06')).id, mainCid: 'I20' })
      .expect(409);
    expect(twice.body.code).toBe('CONFLITO');
    const busy = await t
      .http()
      .post('/api/admissions')
      .set('authorization', `Bearer ${nir}`)
      .send({ patientId: (await patient('Thiago Nascimento')).id, bedId: cm04.id, mainCid: 'R50' })
      .expect(422);
    expect(busy.body.code).toBe('LEITO_INDISPONIVEL');

    const cm06 = await bed('CM-06');
    await t.http().post(`/api/admissions/${adm.body.id}/transfer`).set('authorization', `Bearer ${nir}`).send({ bedId: cm06.id, reason: 'Proximidade do posto' }).expect(200);
    expect((await bed('CM-04')).status).toBe('HIGIENIZACAO');
    expect((await bed('CM-06')).status).toBe('OCUPADO');

    const outbox = await db.outboxMessage.count({ where: { kind: 'RNDS_SUMARIO_ALTA' } });
    const alta = await t
      .http()
      .post(`/api/admissions/${adm.body.id}/discharge`)
      .set('authorization', `Bearer ${medica}`)
      .send({ summary: 'Dor torácica investigada, sem lesão miocárdica. Alta com seguimento ambulatorial.', diagnoses: ['I20', 'I10'], followUp: 'Cardiologia em 30 dias' })
      .expect(200);
    expect(alta.body.pendingUnitDoses).toEqual([]);
    expect((await bed('CM-06')).status).toBe('HIGIENIZACAO');
    // A alta encerra o atendimento da internação em nome de quem a deu (aqui, a médica).
    expect(await db.encounter.findUniqueOrThrow({ where: { id: adm.body.encounterId } })).toMatchObject({ status: 'ENCERRADO', outcome: 'ALTA', endedBy: id.medica });
    const msg = await db.outboxMessage.findFirstOrThrow({ where: { kind: 'RNDS_SUMARIO_ALTA', aggregateId: adm.body.id } });
    expect((msg.payload as { diagnoses: string[] }).diagnoses).toEqual(['I20', 'I10']);
    expect(await db.outboxMessage.count({ where: { kind: 'RNDS_SUMARIO_ALTA' } })).toBe(outbox + 1);
    await t.http().post(`/api/admissions/${adm.body.id}/discharge`).set('authorization', `Bearer ${medica}`).send({ summary: 'Duplicada para teste' }).expect(422);
  });

  it('respeita o isolamento do leito', async () => {
    const raimunda = await patient('Raimunda Oliveira');
    const cm08 = await bed('CM-08');
    const wrong = await t.http().post('/api/admissions').set('authorization', `Bearer ${nir}`).send({ patientId: raimunda.id, bedId: cm08.id, mainCid: 'E11' }).expect(422);
    expect(wrong.body.code).toBe('ISOLAMENTO_INCOMPATIVEL');
    await t.http().post('/api/admissions').set('authorization', `Bearer ${nir}`).send({ patientId: raimunda.id, bedId: cm08.id, mainCid: 'E11', isolation: 'CONTATO' }).expect(201);
    const list = await t.http().get('/api/admissions').set('authorization', `Bearer ${nir}`).expect(200);
    expect(list.body.map((a: { patientName: string }) => a.patientName)).toContain('Raimunda Oliveira');
  });

  it('na alta lista as doses unitárias pendentes no posto', async () => {
    const francisco = await patient('Francisco Souza Santos');
    const adm = await db.admission.findFirstOrThrow({ where: { patientId: francisco.id, dischargedAt: null } });
    const res = await t.http().post(`/api/admissions/${adm.id}/discharge`).set('authorization', `Bearer ${nir}`).send({ summary: 'Pneumonia tratada com boa evolução clínica.' }).expect(200);
    expect(res.body.pendingUnitDoses.length).toBe(12);
    expect(await db.prescription.count({ where: { patientId: francisco.id, kind: 'HOSPITALAR', status: 'ATIVA' } })).toBe(0);
  });

  // Reverificação 2 (atr2): a alta não gravava quem encerrou (ended_by, da 0038) e, depois do encerramento ou da evasão
  // pelo médico (pergunta 13 do docs/ATENDIMENTO.md), reescrevia o atendimento: a evasão virava alta realizada, com a
  // hora da alta e o médico como quem a deu. A internação vinda de outra unidade encerrava a origem sem quem encerrou.
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const alta = (admissaoId: string, token: string, corpo: object = {}) => post(`/api/admissions/${admissaoId}/discharge`, token, { summary: 'Evolução favorável; alta com retorno na UBS de referência.', ...corpo });
  const leitoVago = () => db.bed.findFirstOrThrow({ where: { status: 'VAGO', isolation: 'NENHUM', ward: { unitId: id.hosp, kind: { in: ['CLINICA_MEDICA', 'CIRURGICA'] } } }, orderBy: { code: 'asc' } });
  let seq = 0;

  /** Pessoa sintética (CPF e CNS gerados com dígitos válidos, nome inventado). */
  async function pessoa(nomeDaPessoa: string) {
    seq++;
    const r = await post('/api/patients', recepcao, {
      name: nomeDaPessoa,
      birthDate: '1957-08-21',
      sex: 'M',
      cpf: completeCpf(`6142${String(seq).padStart(5, '0')}`),
      cns: cnsFromBase(`2614${String(seq).padStart(7, '0')}`),
      motherName: 'Mae Leito Teste',
      address: endereco,
      confirmNotDuplicate: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  /** Pessoa sintética internada pelo NIR num leito vago do hospital, com a evolução assinada da médica. */
  async function internada(nomeDaPessoa: string) {
    const leito = await leitoVago();
    const internou = await post('/api/admissions', nir, { patientId: await pessoa(nomeDaPessoa), bedId: leito.id, mainCid: 'J189' });
    expect(internou.status, JSON.stringify(internou.body)).toBe(201);
    const ev = await post(`/api/clinical/encounters/${internou.body.encounterId}/notes`, medica, { kind: 'EVOLUCAO', subjective: 'Primeiro dia de internação: estável e afebril.' });
    expect(ev.status, JSON.stringify(ev.body)).toBe(201);
    const assinou = await post(`/api/clinical/notes/${ev.body.id}/sign`, medica);
    expect(assinou.status, JSON.stringify(assinou.body)).toBe(200);
    return { admissao: internou.body.id as string, atendimento: internou.body.encounterId as string, leito: leito.id };
  }

  /** O encerramento como o cabeçalho do atendimento mostra (GET /atendimento/encounters/:id, pela médica do hospital). */
  async function encerramento(atendimentoId: string) {
    const r = await t.http().get(`/api/atendimento/encounters/${atendimentoId}`).set(auth(medica));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const p = r.body as PainelAtendimento;
    return { situacao: p.situacao, desfecho: p.desfecho, encerradoEm: p.encerradoEm, encerradoPor: p.encerradoPor?.nome ?? null, realizadoEm: p.realizadoEm };
  }

  /** Espera até `quantos` pedidos da API estarem parados numa trava do banco do teste (pg_stat_activity). */
  async function esperandoTrava(c: Client, quantos: number) {
    let n = 0;
    for (let i = 0; i < 500 && n < quantos; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const q = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`);
      n = q.rows[0]!.n;
    }
    return n;
  }

  /**
   * Outra conexão trava o atendimento (a trava do encerramento, FOR NO KEY UPDATE), o pedido sai e fica esperando; com
   * ele parado, a conexão grava o que o encerramento grava e libera a trava. Devolve a resposta do pedido.
   */
  async function comEncerramentoNoMeio(atendimentoId: string, gravacao: { status: string; outcome: string; endedBy: string }, pedido: () => PromiseLike<Resposta>) {
    const c = new Client({ connectionString: urlDoTenant });
    await c.connect();
    let enviado: Promise<Resposta> | undefined;
    try {
      await c.query('BEGIN');
      expect((await c.query('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [atendimentoId])).rowCount).toBe(1);
      enviado = Promise.resolve(pedido());
      expect(await esperandoTrava(c, 1)).toBeGreaterThanOrEqual(1);
      await c.query(`UPDATE encounters SET status = $2::"EncounterStatus", outcome = $3::"EncounterOutcome", ended_at = now(), ended_by = $4::uuid WHERE id = $1::uuid`, [
        atendimentoId,
        gravacao.status,
        gravacao.outcome,
        gravacao.endedBy,
      ]);
      await c.query('COMMIT');
      return await enviado;
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      await c.end();
      if (enviado) await enviado.catch(() => undefined);
    }
  }

  it('a alta do atendimento aberto o encerra em nome de quem a deu: o cabeçalho mostra o NIR, com o realizado', async () => {
    const i = await internada('Quirino Alta Teste');
    const r = await alta(i.admissao, nir);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const depois = await encerramento(i.atendimento);
    expect(depois).toMatchObject({ situacao: 'ENCERRADO', desfecho: 'ALTA', encerradoPor: nome.nir });
    expect(depois.realizadoEm).not.toBeNull();
    expect((await db.encounter.findUniqueOrThrow({ where: { id: i.atendimento } })).endedBy).toBe(id.nir);
  });

  it('a alta depois da evasão marcada pela médica (pergunta 13) libera o leito e encerra a internação sem mexer no atendimento', async () => {
    const i = await internada('Plinio Evadido Teste');
    const evadiu = await post(`/api/clinical/encounters/${i.atendimento}/close`, medica, { outcome: 'EVASAO' });
    expect([evadiu.status, evadiu.body?.status], JSON.stringify(evadiu.body)).toEqual([200, 'EVADIU']);
    const comoAMedicaDeixou = await encerramento(i.atendimento);
    expect(comoAMedicaDeixou).toMatchObject({ situacao: 'EVADIU', desfecho: 'EVASAO', encerradoPor: nome.medica, realizadoEm: null });
    // O leito e a internação continuam até a alta em Leitos, que ainda não tem a evasão entre os desfechos (backlog).
    expect((await db.bed.findUniqueOrThrow({ where: { id: i.leito } })).status).toBe('OCUPADO');
    expect((await db.admission.findUniqueOrThrow({ where: { id: i.admissao } })).dischargedAt).toBeNull();

    const r = await alta(i.admissao, nir, { summary: 'Paciente evadiu da enfermaria durante a noite.' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // O atendimento fica como a médica o deixou: a evasão, a hora, quem a marcou e sem o realizado.
    expect(await encerramento(i.atendimento)).toEqual(comoAMedicaDeixou);
    // A alta fez o resto, em nome do NIR: a internação, o leito, o sumário de alta e a auditoria.
    expect((await db.admission.findUniqueOrThrow({ where: { id: i.admissao } })).dischargedAt).not.toBeNull();
    expect((await db.bed.findUniqueOrThrow({ where: { id: i.leito } })).status).toBe('HIGIENIZACAO');
    expect(await db.outboxMessage.count({ where: { kind: 'RNDS_SUMARIO_ALTA', aggregateId: i.admissao } })).toBe(1);
    expect((await db.auditEntry.findFirstOrThrow({ where: { action: 'internacao.alta', entityId: i.admissao } })).userId).toBe(id.nir);
    // A segunda alta da mesma internação continua recusada.
    expect((await alta(i.admissao, nir)).body?.code).toBe('INTERNACAO_ENCERRADA');
  });

  it('a alta depois do encerramento pela médica mantém o desfecho, a hora, quem encerrou e o realizado', async () => {
    const i = await internada('Rogerio Transferido Teste');
    const encerrou = await post(`/api/clinical/encounters/${i.atendimento}/close`, medica, { outcome: 'TRANSFERENCIA' });
    expect([encerrou.status, encerrou.body?.status], JSON.stringify(encerrou.body)).toEqual([200, 'ENCERRADO']);
    const comoAMedicaDeixou = await encerramento(i.atendimento);
    expect(comoAMedicaDeixou).toMatchObject({ situacao: 'ENCERRADO', desfecho: 'TRANSFERENCIA', encerradoPor: nome.medica });
    expect(comoAMedicaDeixou.realizadoEm).not.toBeNull();
    // O NIR libera o leito com o desfecho padrão da alta.
    const r = await alta(i.admissao, nir);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await encerramento(i.atendimento)).toEqual(comoAMedicaDeixou);
    expect((await db.bed.findUniqueOrThrow({ where: { id: i.leito } })).status).toBe('HIGIENIZACAO');
  });

  it('a evasão gravada enquanto a alta espera: a alta trava o atendimento, relê e não a reescreve', async () => {
    const i = await internada('Saulo Simultaneo Teste');
    const r = await comEncerramentoNoMeio(i.atendimento, { status: 'EVADIU', outcome: 'EVASAO', endedBy: id.medica }, () => alta(i.admissao, nir));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await db.encounter.findUniqueOrThrow({ where: { id: i.atendimento } })).toMatchObject({ status: 'EVADIU', outcome: 'EVASAO', endedBy: id.medica, realizedAt: null });
    expect((await db.admission.findUniqueOrThrow({ where: { id: i.admissao } })).dischargedAt).not.toBeNull();
    expect((await db.bed.findUniqueOrThrow({ where: { id: i.leito } })).status).toBe('HIGIENIZACAO');
  });

  it('o atendimento de origem encerrado enquanto a internação espera: a internação recusa (422), sem ocupar o leito', async () => {
    const pessoaId = await pessoa('Teodoro Origem Teste');
    const acolheu = await post('/api/reception/check-in', recepcaoUpa, { patientId: pessoaId, kind: 'URGENCIA', semAgendamento: true });
    expect(acolheu.status, JSON.stringify(acolheu.body)).toBe(201);
    const leito = await leitoVago();
    const r = await comEncerramentoNoMeio(acolheu.body.id, { status: 'ENCERRADO', outcome: 'ALTA', endedBy: id.medica }, () =>
      post('/api/admissions', nir, { encounterId: acolheu.body.id, bedId: leito.id, mainCid: 'J189' }),
    );
    expect([r.status, r.body?.code], JSON.stringify(r.body)).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
    expect(await db.encounter.findUniqueOrThrow({ where: { id: acolheu.body.id } })).toMatchObject({ status: 'ENCERRADO', outcome: 'ALTA', endedBy: id.medica });
    expect((await db.bed.findUniqueOrThrow({ where: { id: leito.id } })).status).toBe('VAGO');
    expect(await db.admission.count({ where: { patientId: pessoaId } })).toBe(0);
    expect(await db.encounter.count({ where: { patientId: pessoaId } })).toBe(1);
  });
});
