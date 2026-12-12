import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { BedsService } from '../src/modules/beds/beds.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

// Verificação adversarial (atv4) da corrigir-3: alta, internação e transferência (beds.service.ts). Dados sintéticos.
const enabled = await pgAvailable();
const endereco = { cep: '77405090', street: 'Rua da Verificacao', number: '40', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;

/** A alta como estava no HEAD (antes da corrigir-3), copiada de git show HEAD:.../beds.service.ts, para comparar. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function dischargeDoHead(this: any, ctx: any, admissionId: string, input: any) {
  const adm = await this.activeAdmission(ctx, admissionId);
  const now = new Date();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await ctx.db.$transaction(async (tx: any) => {
    await tx.admission.update({ where: { id: adm.id }, data: { dischargedAt: now } });
    await tx.encounter.update({ where: { id: adm.encounterId }, data: { status: 'ENCERRADO', outcome: input.outcome, endedAt: now, mainCid: adm.encounter.mainCid ?? adm.mainCid } });
    if (adm.bedId) {
      await tx.bed.update({ where: { id: adm.bedId }, data: { status: 'HIGIENIZACAO' } });
      await this.event(tx, ctx, adm.bedId, 'HIGIENIZACAO', adm.bed?.isolation ?? 'NENHUM', `Alta (${input.outcome})`);
    }
    await tx.prescription.updateMany({ where: { encounterId: adm.encounterId, status: 'ATIVA' }, data: { status: 'ENCERRADA' } });
    await this.outbox.enqueue(tx, 'RNDS_SUMARIO_ALTA', adm.id, {
      outcome: input.outcome,
      summary: input.summary,
      diagnoses: [adm.mainCid, ...input.diagnoses.filter((d: string) => d !== adm.mainCid)],
      procedures: input.procedures,
      followUp: input.followUp ?? null,
      admittedAt: adm.admittedAt.toISOString(),
      dischargedAt: now.toISOString(),
    });
    await this.audit.record(ctx, tx, { action: 'internacao.alta', entityType: 'Admission', entityId: adm.id, payload: input });
  });
  if (adm.bed) this.emit(ctx, adm.bed.ward.unitId, { bedId: adm.bedId, code: adm.bed.code, status: 'HIGIENIZACAO', admissionId: adm.id });
  return { admissionId: adm.id, dischargedAt: now, bedId: adm.bedId, pendingUnitDoses: await this.pendingDoses(ctx, adm.encounterId, adm.encounter.unitId) };
}

describe.runIf(enabled)('verificação atv4: alta, internação e transferência', () => {
  let t: TestApp;
  let db: TenantClient;
  let urlDoTenant = '';
  let nir: string;
  let medica: string;
  let medicaUpa: string;
  let recepcao: string;
  let recepcaoUpa: string;
  let enfermeiroUpa: string;
  const id = { nir: '', medica: '', hosp: '', upa: '' };

  beforeAll(async () => {
    t = await startTestApp('zzalta');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    urlDoTenant = url.toString();
    for (const k of ['nir', 'medica'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === k)!.cpf } })).id;
    id.hosp = (await db.unit.findFirstOrThrow({ where: { name: 'Hospital Municipal São Lucas' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
    nir = await t.login('nir', 'Hospital Municipal São Lucas', 'NIR');
    medica = await t.login('medica', 'Hospital Municipal São Lucas', 'MEDICO');
    medicaUpa = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    enfermeiroUpa = await t.login('enfermeiro', 'UPA 24h Norte', 'ENFERMAGEM');
  });
  afterAll(async () => {
    await t?.close();
  });
  // Os leitos da alta vão para a higienização: a limpeza devolve os do hospital (sem internação ativa) a VAGO.
  beforeEach(async () => {
    await db.bed.updateMany({ where: { status: 'HIGIENIZACAO', ward: { unitId: id.hosp }, admissions: { none: { dischargedAt: null } } }, data: { status: 'VAGO' } });
  });

  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const alta = (admissaoId: string, token: string, corpo: object = {}) => post(`/api/admissions/${admissaoId}/discharge`, token, { summary: 'Evolucao favoravel; alta com retorno na UBS.', ...corpo });
  const transferir = (admissaoId: string, token: string, leitoId: string) => post(`/api/admissions/${admissaoId}/transfer`, token, { bedId: leitoId, reason: 'Verificacao atv4' });
  const leitosVagos = async (n: number) => {
    const l = await db.bed.findMany({ where: { status: 'VAGO', isolation: 'NENHUM', ward: { unitId: id.hosp, kind: { in: ['CLINICA_MEDICA', 'CIRURGICA'] } } }, orderBy: { code: 'asc' }, take: n });
    expect(l.length).toBe(n);
    return l;
  };
  const enc = (encId: string) => db.encounter.findUniqueOrThrow({ where: { id: encId } });
  const campos = async (encId: string) => {
    const e = await enc(encId);
    return { status: e.status, outcome: e.outcome, endedAt: e.endedAt?.toISOString() ?? null, endedBy: e.endedBy, realizedAt: e.realizedAt?.toISOString() ?? null, mainCid: e.mainCid };
  };
  let seq = 0;

  async function pessoa(nome: string) {
    seq++;
    const r = await post('/api/patients', recepcao, {
      name: nome,
      birthDate: '1961-03-14',
      sex: 'F',
      cpf: completeCpf(`7153${String(seq).padStart(5, '0')}`),
      cns: cnsFromBase(`2715${String(seq).padStart(7, '0')}`),
      motherName: 'Mae Verificacao Teste',
      address: endereco,
      confirmNotDuplicate: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  async function assinarEvolucao(encId: string, token: string) {
    const ev = await post(`/api/clinical/encounters/${encId}/notes`, token, { kind: 'EVOLUCAO', subjective: 'Estavel, afebril, sem queixas.' });
    expect(ev.status, JSON.stringify(ev.body)).toBe(201);
    const s = await post(`/api/clinical/notes/${ev.body.id}/sign`, token);
    expect(s.status, JSON.stringify(s.body)).toBe(200);
  }

  async function internada(nome: string, leitoId?: string) {
    const leito = leitoId ?? (await leitosVagos(1))[0]!.id;
    const internou = await post('/api/admissions', nir, { patientId: await pessoa(nome), bedId: leito, mainCid: 'J189' });
    expect(internou.status, JSON.stringify(internou.body)).toBe(201);
    await assinarEvolucao(internou.body.encounterId, medica);
    return { admissao: internou.body.id as string, atendimento: internou.body.encounterId as string, leito, paciente: internou.body.patientId as string };
  }

  async function esperandoTrava(c: Client, quantos: number) {
    let n = 0;
    for (let i = 0; i < 250 && n < quantos; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const q = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`);
      n = q.rows[0]!.n;
    }
    return n;
  }

  /** Abre uma transação noutra conexão e trava com `sql` (a trava fica até `soltar`). */
  async function travaExterna(sql: string, params: unknown[]) {
    const c = new Client({ connectionString: urlDoTenant });
    await c.connect();
    await c.query('BEGIN');
    await c.query(sql, params);
    return {
      c,
      soltar: async () => {
        await c.query('COMMIT').catch(() => undefined);
        await c.end();
      },
    };
  }

  const resp = (r: Resposta) => [r.status, r.status >= 400 ? (r.body?.code ?? null) : null];

  // ───────── cenários originais ─────────

  it('A1 alta depois da evasão pela médica: o atendimento fica intacto (situação, desfecho, hora, quem, realizado)', async () => {
    const i = await internada('Alda Evasao Verif');
    const ev = await post(`/api/clinical/encounters/${i.atendimento}/close`, medica, { outcome: 'EVASAO' });
    expect(ev.status, JSON.stringify(ev.body)).toBe(200);
    const antes = await campos(i.atendimento);
    expect(antes).toMatchObject({ status: 'EVADIU', outcome: 'EVASAO', endedBy: id.medica, realizedAt: null });
    const r = await alta(i.admissao, nir);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await campos(i.atendimento)).toEqual(antes);
    expect((await db.admission.findUniqueOrThrow({ where: { id: i.admissao } })).dischargedAt).not.toBeNull();
    expect((await db.bed.findUniqueOrThrow({ where: { id: i.leito } })).status).toBe('HIGIENIZACAO');
    expect(await db.prescription.count({ where: { encounterId: i.atendimento, status: 'ATIVA' } })).toBe(0);
  });

  it('A2 alta depois do encerramento pela médica (óbito): fica o óbito, a hora, a médica e o realizado', async () => {
    const i = await internada('Berta Obito Verif');
    const ok = await post(`/api/clinical/encounters/${i.atendimento}/close`, medica, { outcome: 'OBITO' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const antes = await campos(i.atendimento);
    expect(antes).toMatchObject({ status: 'ENCERRADO', outcome: 'OBITO', endedBy: id.medica });
    expect(antes.realizedAt).not.toBeNull();
    const r = await alta(i.admissao, nir);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await campos(i.atendimento)).toEqual(antes);
  });

  it('A3 alta do atendimento aberto: ENCERRADO com o desfecho da alta, ended_by de quem deu, realizado = hora da alta', async () => {
    const i = await internada('Celia Aberta Verif');
    const r = await alta(i.admissao, nir, { outcome: 'TRANSFERENCIA' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const depois = await campos(i.atendimento);
    const adm = await db.admission.findUniqueOrThrow({ where: { id: i.admissao } });
    expect(depois).toMatchObject({ status: 'ENCERRADO', outcome: 'TRANSFERENCIA', endedBy: id.nir, mainCid: 'J189' });
    expect(depois.endedAt).toBe(adm.dischargedAt!.toISOString());
    expect(depois.realizedAt).toBe(depois.endedAt);
    expect(await db.auditEntry.count({ where: { action: 'internacao.alta', entityId: i.admissao, userId: id.nir } })).toBe(1);
  });

  it('A3b óbito na alta (aberto): encerra com óbito e não aciona a vigilância (como no HEAD; pergunta 13)', async () => {
    const leito = (await leitosVagos(1))[0]!;
    const internou = await post('/api/admissions', nir, { patientId: await pessoa('Dalva Dengue Verif'), bedId: leito.id, mainCid: 'A90' });
    expect(internou.status, JSON.stringify(internou.body)).toBe(201);
    const notifAntes = await db.notification.count({ where: { patientId: internou.body.patientId } });
    const r = await alta(internou.body.id, nir, { outcome: 'OBITO' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await campos(internou.body.encounterId)).toMatchObject({ status: 'ENCERRADO', outcome: 'OBITO', endedBy: id.nir, realizedAt: null });
    expect(await db.notification.count({ where: { patientId: internou.body.patientId } })).toBe(notifAntes);
  });

  // ───────── concorrência da alta ─────────

  it('A4 duas altas ao mesmo tempo (trava externa no atendimento): uma 200, outra 422; um sumário, uma auditoria, um evento', async () => {
    const i = await internada('Dora Dupla Verif');
    const eventosAntes = await db.bedEvent.count({ where: { bedId: i.leito, reason: { startsWith: 'Alta' } } });
    const x = await travaExterna('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [i.atendimento]);
    const a = Promise.resolve(alta(i.admissao, nir));
    const b = Promise.resolve(alta(i.admissao, medica));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const rs = (await Promise.all([a, b])).map(resp).sort();
    expect(rs).toEqual([
      [200, null],
      [422, 'INTERNACAO_ENCERRADA'],
    ]);
    expect(await db.outboxMessage.count({ where: { kind: 'RNDS_SUMARIO_ALTA', aggregateId: i.admissao } })).toBe(1);
    expect(await db.auditEntry.count({ where: { action: 'internacao.alta', entityId: i.admissao } })).toBe(1);
    expect(await db.bedEvent.count({ where: { bedId: i.leito, reason: { startsWith: 'Alta' } } })).toBe(eventosAntes + 1);
  });

  it('A4b duas altas ao mesmo tempo sem trava externa (Promise.all)', async () => {
    const i = await internada('Edna Dupla Verif');
    const rs = (await Promise.all([alta(i.admissao, nir), alta(i.admissao, nir)])).map(resp).sort();
    expect(rs).toEqual([
      [200, null],
      [422, 'INTERNACAO_ENCERRADA'],
    ]);
    expect(await db.outboxMessage.count({ where: { kind: 'RNDS_SUMARIO_ALTA', aggregateId: i.admissao } })).toBe(1);
  });

  it('A5 alta antes do encerramento pela médica (os dois esperando a mesma trava): a alta encerra, a médica recebe 422', async () => {
    const i = await internada('Fabia Corrida Verif');
    const x = await travaExterna('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [i.atendimento]);
    const a = Promise.resolve(alta(i.admissao, nir));
    expect(await esperandoTrava(x.c, 1)).toBeGreaterThanOrEqual(1);
    const b = Promise.resolve(post(`/api/clinical/encounters/${i.atendimento}/close`, medica, { outcome: 'EVASAO' }));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [ra, rb] = await Promise.all([a, b]);
    expect(resp(ra)).toEqual([200, null]);
    expect(resp(rb)).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
    expect(await campos(i.atendimento)).toMatchObject({ status: 'ENCERRADO', outcome: 'ALTA', endedBy: id.nir });
  });

  it('A6 encerramento pela médica antes da alta (os dois esperando a mesma trava): fica a evasão, a alta libera o leito', async () => {
    const i = await internada('Gilda Corrida Verif');
    const x = await travaExterna('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [i.atendimento]);
    const b = Promise.resolve(post(`/api/clinical/encounters/${i.atendimento}/close`, medica, { outcome: 'EVASAO' }));
    expect(await esperandoTrava(x.c, 1)).toBeGreaterThanOrEqual(1);
    const a = Promise.resolve(alta(i.admissao, nir));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [rb, ra] = await Promise.all([b, a]);
    expect([rb.status, rb.body?.status]).toEqual([200, 'EVADIU']);
    expect(resp(ra)).toEqual([200, null]);
    expect(await campos(i.atendimento)).toMatchObject({ status: 'EVADIU', outcome: 'EVASAO', endedBy: id.medica, realizedAt: null });
    expect((await db.bed.findUniqueOrThrow({ where: { id: i.leito } })).status).toBe('HIGIENIZACAO');
  });

  // ───────── alta x transferência ─────────

  /** Conta os pedidos parados numa trava (pg_stat_activity), sem esperar. */
  async function contarEsperando(c: Client) {
    const q = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`);
    return q.rows[0]!.n;
  }

  /**
   * A alta sai e fica esperando a trava do atendimento (outra conexão o trava, como o encerramento, a assinatura ou outra
   * alta fazem); a transferência sai em seguida e termina ou para numa trava; a conexão solta o atendimento.
   */
  async function altaETransferenciaComAtendimentoTravado(nomeDaPessoa: string) {
    const [l1, l2] = await leitosVagos(2);
    const i = await internada(nomeDaPessoa, l1!.id);
    const x = await travaExterna('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [i.atendimento]);
    const a = Promise.resolve(alta(i.admissao, nir));
    expect(await esperandoTrava(x.c, 1)).toBeGreaterThanOrEqual(1);
    let terminou = false;
    const b = Promise.resolve(transferir(i.admissao, nir, l2!.id)).finally(() => {
      terminou = true;
    });
    for (let k = 0; k < 250 && !terminou; k++) {
      await new Promise((r) => setTimeout(r, 20));
      if ((await contarEsperando(x.c)) >= 2) break;
    }
    const transferenciaAntesDeSoltar = terminou;
    await x.soltar();
    const [ra, tr] = await Promise.all([a, b]);
    const adm = await db.admission.findUniqueOrThrow({ where: { id: i.admissao } });
    const destino = await db.bed.findUniqueOrThrow({ where: { id: l2!.id }, include: { admissions: { where: { dischargedAt: null } } } });
    return {
      i,
      destinoId: l2!.id,
      estado: {
        transferenciaAntesDeSoltar,
        transferencia: resp(tr),
        alta: resp(ra),
        internacaoEncerrada: adm.dischargedAt !== null,
        leitoDaInternacao: adm.bedId === l2!.id ? 'destino' : 'origem',
        destino: destino.status,
        ocupantesDoDestino: destino.admissions.length,
      },
    };
  }

  it('T1 transferência enquanto a alta espera a trava do atendimento: o leito de destino não pode ficar OCUPADO sem internação', async () => {
    const { estado, destinoId } = await altaETransferenciaComAtendimentoTravado('Helena Transfere Verif');
    console.log('T1 (corrigido)', JSON.stringify(estado));
    // O leito preso: o censo o mostra OCUPADO sem ocupante e nada o libera (PATCH recusa; não há internação para alta).
    const patch = await t.http().patch(`/api/beds/${destinoId}`).set(auth(nir)).send({ status: 'VAGO', reason: 'Liberar' });
    const censo = await t.http().get('/api/beds/census').set(auth(nir));
    const noCenso = censo.body.wards.flatMap((w: { beds: { id: string }[] }) => w.beds).find((b: { id: string }) => b.id === destinoId);
    console.log('T1 leito preso', JSON.stringify({ patch: [patch.status, patch.body?.code], censo: { status: noCenso?.status, occupant: noCenso?.occupant ?? null } }));
    expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1, JSON.stringify(estado)).toBe(1);
  });

  it('T1-HEAD a mesma corrida com a alta do HEAD (sem a trava nova): o resultado de antes da corrigir-3', async () => {
    const original = BedsService.prototype.discharge;
    BedsService.prototype.discharge = dischargeDoHead as typeof original;
    try {
      const { estado } = await altaETransferenciaComAtendimentoTravado('Ivone Transfere Head Verif');
      console.log('T1 (HEAD)', JSON.stringify(estado));
      expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1, JSON.stringify(estado)).toBe(1);
    } finally {
      BedsService.prototype.discharge = original;
    }
  });

  /** A alta trava o leito por último e a transferência espera esse leito (a outra conexão segura o leito de origem). */
  async function altaETransferenciaComLeitoTravado(nomeDaPessoa: string) {
    const [l1, l2] = await leitosVagos(2);
    const i = await internada(nomeDaPessoa, l1!.id);
    const x = await travaExterna('SELECT id FROM beds WHERE id = $1::uuid FOR UPDATE', [l1!.id]);
    const a = Promise.resolve(alta(i.admissao, nir));
    expect(await esperandoTrava(x.c, 1)).toBeGreaterThanOrEqual(1);
    const b = Promise.resolve(transferir(i.admissao, nir, l2!.id));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [ra, tr] = await Promise.all([a, b]);
    const adm = await db.admission.findUniqueOrThrow({ where: { id: i.admissao } });
    const destino = await db.bed.findUniqueOrThrow({ where: { id: l2!.id }, include: { admissions: { where: { dischargedAt: null } } } });
    return { alta: resp(ra), transferencia: resp(tr), internacaoEncerrada: adm.dischargedAt !== null, leitoDaInternacao: adm.bedId === l2!.id ? 'destino' : 'origem', destino: destino.status, ocupantesDoDestino: destino.admissions.length };
  }

  it('T2 transferência que espera o leito da alta (alta primeiro): o leito de destino não pode ficar OCUPADO sem internação', async () => {
    const estado = await altaETransferenciaComLeitoTravado('Iara Transfere Verif');
    console.log('T2 (corrigido)', JSON.stringify(estado));
    expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1, JSON.stringify(estado)).toBe(1);
  });

  it('T2-HEAD a mesma corrida com a alta do HEAD', async () => {
    const original = BedsService.prototype.discharge;
    BedsService.prototype.discharge = dischargeDoHead as typeof original;
    try {
      const estado = await altaETransferenciaComLeitoTravado('Ilda Transfere Head Verif');
      console.log('T2 (HEAD)', JSON.stringify(estado));
      expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1, JSON.stringify(estado)).toBe(1);
    } finally {
      BedsService.prototype.discharge = original;
    }
  });

  /**
   * A transferência grava o leito e a internação e para na trilha de auditoria (a outra conexão segura a cadeia); a alta
   * lê a internação (ainda no leito de origem), trava o atendimento e espera a linha da internação; a cadeia é solta.
   */
  async function transferenciaEmCursoEAlta(nomeDaPessoa: string) {
    const [l1, l2] = await leitosVagos(2);
    const i = await internada(nomeDaPessoa, l1!.id);
    const x = await travaExterna(`SELECT pg_advisory_xact_lock(hashtext('omnisaude_audit_chain'))`, []);
    const b = Promise.resolve(transferir(i.admissao, nir, l2!.id));
    expect(await esperandoTrava(x.c, 1)).toBeGreaterThanOrEqual(1);
    const a = Promise.resolve(alta(i.admissao, nir));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [tr, ra] = await Promise.all([b, a]);
    const adm = await db.admission.findUniqueOrThrow({ where: { id: i.admissao } });
    const destino = await db.bed.findUniqueOrThrow({ where: { id: l2!.id }, include: { admissions: { where: { dischargedAt: null } } } });
    return { transferencia: resp(tr), alta: resp(ra), internacaoEncerrada: adm.dischargedAt !== null, leitoDaInternacao: adm.bedId === l2!.id ? 'destino' : 'origem', destino: destino.status, ocupantesDoDestino: destino.admissions.length };
  }

  it('T4 alta pedida com a transferência em curso: o leito de destino não pode ficar OCUPADO sem internação', async () => {
    const estado = await transferenciaEmCursoEAlta('Kelly Transfere Verif');
    console.log('T4 (corrigido)', JSON.stringify(estado));
    expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1, JSON.stringify(estado)).toBe(1);
  });

  it('T4-HEAD a mesma corrida com a alta do HEAD', async () => {
    const original = BedsService.prototype.discharge;
    BedsService.prototype.discharge = dischargeDoHead as typeof original;
    try {
      const estado = await transferenciaEmCursoEAlta('Kiara Transfere Head Verif');
      console.log('T4 (HEAD)', JSON.stringify(estado));
      expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1, JSON.stringify(estado)).toBe(1);
    } finally {
      BedsService.prototype.discharge = original;
    }
  });

  it('T3 impasse alta x transferência (a internação travada por fora): um recebe 409, nenhum 500, estado coerente', async () => {
    const [l1, l2] = await leitosVagos(2);
    const i = await internada('Joana Impasse Verif', l1!.id);
    const x = await travaExterna('SELECT id FROM admissions WHERE id = $1::uuid FOR UPDATE', [i.admissao]);
    const a = Promise.resolve(alta(i.admissao, nir));
    expect(await esperandoTrava(x.c, 1)).toBeGreaterThanOrEqual(1);
    const b = Promise.resolve(transferir(i.admissao, nir, l2!.id));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [ra, tr] = await Promise.all([a, b]);
    const adm = await db.admission.findUniqueOrThrow({ where: { id: i.admissao } });
    const destino = await db.bed.findUniqueOrThrow({ where: { id: l2!.id }, include: { admissions: { where: { dischargedAt: null } } } });
    const estado = { alta: resp(ra), transferencia: resp(tr), internacaoEncerrada: adm.dischargedAt !== null, leitoDaInternacao: adm.bedId === l2!.id ? 'destino' : 'origem', destino: destino.status, ocupantesDoDestino: destino.admissions.length };
    console.log('T3', JSON.stringify(estado));
    expect([ra.status, tr.status]).not.toContain(500);
    expect(destino.status === 'OCUPADO' ? destino.admissions.length : 1, JSON.stringify(estado)).toBe(1);
  });

  // ───────── internação ─────────

  it('I1 internação de origem da UPA com evolução assinada: a origem fica ENCERRADO/INTERNACAO, ended_by do NIR e realizada', async () => {
    const p = await pessoa('Lara Upa Verif');
    const acolheu = await post('/api/reception/check-in', recepcaoUpa, { patientId: p, kind: 'URGENCIA', semAgendamento: true });
    expect(acolheu.status, JSON.stringify(acolheu.body)).toBe(201);
    await assinarEvolucao(acolheu.body.id, medicaUpa);
    const leito = (await leitosVagos(1))[0]!;
    const r = await post('/api/admissions', nir, { encounterId: acolheu.body.id, bedId: leito.id, mainCid: 'J189' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const origem = await campos(acolheu.body.id);
    expect(origem).toMatchObject({ status: 'ENCERRADO', outcome: 'INTERNACAO', endedBy: id.nir });
    expect(origem.realizedAt).toBe(origem.endedAt);
    expect(await enc(r.body.encounterId)).toMatchObject({ unitId: id.hosp, kind: 'INTERNACAO', status: 'EM_ATENDIMENTO', endedBy: null });
  });

  it('I2 duas internações ao mesmo tempo da mesma origem da UPA em leitos diferentes: uma 201, outra 422; um leito só', async () => {
    const p = await pessoa('Mara Dupla Upa Verif');
    const acolheu = await post('/api/reception/check-in', recepcaoUpa, { patientId: p, kind: 'URGENCIA', semAgendamento: true });
    expect(acolheu.status, JSON.stringify(acolheu.body)).toBe(201);
    const [l1, l2] = await leitosVagos(2);
    const x = await travaExterna('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [acolheu.body.id]);
    const a = Promise.resolve(post('/api/admissions', nir, { encounterId: acolheu.body.id, bedId: l1!.id, mainCid: 'J189' }));
    const b = Promise.resolve(post('/api/admissions', nir, { encounterId: acolheu.body.id, bedId: l2!.id, mainCid: 'J189' }));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const rs = (await Promise.all([a, b])).map(resp).sort();
    expect(rs).toEqual([
      [201, null],
      [422, 'ATENDIMENTO_ENCERRADO'],
    ]);
    expect(await db.admission.count({ where: { patientId: p } })).toBe(1);
    expect(await db.bed.count({ where: { id: { in: [l1!.id, l2!.id] }, status: 'OCUPADO' } })).toBe(1);
  });

  it('I3 duas internações ao mesmo tempo da mesma origem do hospital em leitos diferentes: nenhum 500, um leito só', async () => {
    const p = await pessoa('Nair Dupla Hosp Verif');
    const origem = await db.encounter.create({ data: { unitId: id.hosp, patientId: p, kind: 'URGENCIA', status: 'ABERTO', createdBy: id.medica } });
    const [l1, l2] = await leitosVagos(2);
    const x = await travaExterna('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [origem.id]);
    const a = Promise.resolve(post('/api/admissions', nir, { encounterId: origem.id, bedId: l1!.id, mainCid: 'J189' }));
    const b = Promise.resolve(post('/api/admissions', nir, { encounterId: origem.id, bedId: l2!.id, mainCid: 'J189' }));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const rs = (await Promise.all([a, b])).map(resp).sort();
    console.log('I3', JSON.stringify(rs));
    expect(rs.map((r) => r[0])).not.toContain(500);
    expect(await db.admission.count({ where: { patientId: p } })).toBe(1);
    expect(await db.bed.count({ where: { id: { in: [l1!.id, l2!.id] }, status: 'OCUPADO' } })).toBe(1);
  });

  it('I4 duas internações ao mesmo tempo da mesma pessoa sem atendimento de origem, em leitos diferentes', async () => {
    const p = await pessoa('Olga Sem Origem Verif');
    const [l1, l2] = await leitosVagos(2);
    // A trilha de auditoria é a última trava das duas: segura a cadeia por fora para as duas passarem pela checagem.
    const x = await travaExterna(`SELECT pg_advisory_xact_lock(hashtext('omnisaude_audit_chain'))`, []);
    const a = Promise.resolve(post('/api/admissions', nir, { patientId: p, bedId: l1!.id, mainCid: 'J189' }));
    const b = Promise.resolve(post('/api/admissions', nir, { patientId: p, bedId: l2!.id, mainCid: 'J189' }));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const rs = (await Promise.all([a, b])).map(resp).sort();
    const ativas = await db.admission.count({ where: { patientId: p, dischargedAt: null } });
    console.log('I4', JSON.stringify({ rs, ativas }));
    expect(ativas).toBe(1);
  });

  it('I5 classificação de risco na UPA enquanto a internação encerra a origem: a origem não pode reabrir', async () => {
    const p = await pessoa('Paula Triagem Verif');
    const acolheu = await post('/api/reception/check-in', recepcaoUpa, { patientId: p, kind: 'URGENCIA', semAgendamento: true });
    expect(acolheu.status, JSON.stringify(acolheu.body)).toBe(201);
    const leito = (await leitosVagos(1))[0]!;
    const x = await travaExterna('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [acolheu.body.id]);
    const a = Promise.resolve(post('/api/admissions', nir, { encounterId: acolheu.body.id, bedId: leito.id, mainCid: 'J189' }));
    expect(await esperandoTrava(x.c, 1)).toBeGreaterThanOrEqual(1);
    const b = Promise.resolve(post(`/api/triage/encounters/${acolheu.body.id}`, enfermeiroUpa, { complaint: 'Dispneia e febre', spo2: 95, heartRate: 98, riskColor: 'AMARELO', overrideReason: 'Verificacao' }));
    expect(await esperandoTrava(x.c, 2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [ra, rb] = await Promise.all([a, b]);
    const origem = await campos(acolheu.body.id);
    console.log('I5', JSON.stringify({ internacao: resp(ra), triagem: resp(rb), origem }));
    expect(ra.status).toBe(201);
    expect(origem.status, JSON.stringify(origem)).toBe('ENCERRADO');
  });
});
