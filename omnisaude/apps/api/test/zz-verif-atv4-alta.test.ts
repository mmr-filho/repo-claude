import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { BedsService } from '../src/modules/beds/beds.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

// Verificação adversarial (atv4) da corrigir-3 (beds.service.ts): só os testes que provam achado. Dados sintéticos.
// Os testes T1, T2, T4, I4 e I5 falham com o código de agora; o bloco "comparação com a alta do HEAD" passa e documenta
// o que a alta de antes da corrigir-3 fazia nas mesmas corridas (a alta do HEAD entra por monkeypatch e sai no afterEach).
const enabled = await pgAvailable();
const endereco = { cep: '77405090', street: 'Rua da Verificacao', number: '40', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;

/** A alta como estava no HEAD (antes da corrigir-3), copiada de git show HEAD:omnisaude/apps/api/src/modules/beds/beds.service.ts. */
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

describe.runIf(enabled)('verificação atv4 (achados): alta, internação e transferência', () => {
  let t: TestApp;
  let db: TenantClient;
  let urlDoTenant = '';
  let mon: Client;
  let nir: string;
  let medica: string;
  let recepcao: string;
  let recepcaoUpa: string;
  let enfermeiroUpa: string;
  const id = { nir: '', hosp: '' };

  beforeAll(async () => {
    t = await startTestApp('zzalta');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    urlDoTenant = url.toString();
    // O monitor das travas fica fora de transação: dentro de uma, o Postgres congela a lista de pg_stat_activity.
    mon = new Client({ connectionString: urlDoTenant });
    await mon.connect();
    id.nir = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'nir')!.cpf } })).id;
    id.hosp = (await db.unit.findFirstOrThrow({ where: { name: 'Hospital Municipal São Lucas' } })).id;
    nir = await t.login('nir', 'Hospital Municipal São Lucas', 'NIR');
    medica = await t.login('medica', 'Hospital Municipal São Lucas', 'MEDICO');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    enfermeiroUpa = await t.login('enfermeiro', 'UPA 24h Norte', 'ENFERMAGEM');
  });
  afterAll(async () => {
    await mon?.end();
    await t?.close();
  });
  // Os leitos da alta vão para a higienização: a limpeza devolve os do hospital (sem internação ativa) a VAGO.
  beforeEach(async () => {
    await db.bed.updateMany({ where: { status: 'HIGIENIZACAO', ward: { unitId: id.hosp }, admissions: { none: { dischargedAt: null } } }, data: { status: 'VAGO' } });
  });

  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const alta = (admissaoId: string, token: string) => post(`/api/admissions/${admissaoId}/discharge`, token, { summary: 'Evolucao favoravel; alta com retorno na UBS.' });
  const transferir = (admissaoId: string, token: string, leitoId: string) => post(`/api/admissions/${admissaoId}/transfer`, token, { bedId: leitoId, reason: 'Verificacao atv4' });
  const resp = (r: Resposta) => [r.status, r.status >= 400 ? (r.body?.code ?? null) : null];
  const leitosVagos = async (n: number) => {
    const l = await db.bed.findMany({ where: { status: 'VAGO', isolation: 'NENHUM', ward: { unitId: id.hosp, kind: { in: ['CLINICA_MEDICA', 'CIRURGICA'] } } }, orderBy: { code: 'asc' }, take: n });
    expect(l.length).toBe(n);
    return l;
  };
  const campos = async (encId: string) => {
    const e = await db.encounter.findUniqueOrThrow({ where: { id: encId } });
    return { status: e.status, outcome: e.outcome, endedAt: e.endedAt?.toISOString() ?? null, endedBy: e.endedBy, realizedAt: e.realizedAt?.toISOString() ?? null };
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

  /** Pessoa sintética internada pelo NIR no leito dado, com a evolução assinada da médica. */
  async function internada(nome: string, leitoId: string) {
    const internou = await post('/api/admissions', nir, { patientId: await pessoa(nome), bedId: leitoId, mainCid: 'J189' });
    expect(internou.status, JSON.stringify(internou.body)).toBe(201);
    const ev = await post(`/api/clinical/encounters/${internou.body.encounterId}/notes`, medica, { kind: 'EVOLUCAO', subjective: 'Estavel, afebril, sem queixas.' });
    expect(ev.status, JSON.stringify(ev.body)).toBe(201);
    expect((await post(`/api/clinical/notes/${ev.body.id}/sign`, medica)).status).toBe(200);
    return { admissao: internou.body.id as string, atendimento: internou.body.encounterId as string };
  }

  const contarEsperando = async () =>
    (await mon.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`)).rows[0]!.n;

  /** Espera até `quantos` pedidos estarem parados numa trava do banco (até 3 s, abaixo do timeout de 5 s das transações). */
  async function esperandoTrava(quantos: number) {
    let n = 0;
    for (let i = 0; i < 150 && n < quantos; i++) {
      await new Promise((r) => setTimeout(r, 20));
      n = await contarEsperando();
    }
    return n;
  }

  /** Abre uma transação noutra conexão e trava com `sql` (a trava fica até `soltar`; o afterEach solta a esquecida). */
  const abertas = new Set<Client>();
  afterEach(async () => {
    for (const c of abertas) {
      await c.query('ROLLBACK').catch(() => undefined);
      await c.end().catch(() => undefined);
    }
    abertas.clear();
  });
  async function travaExterna(sql: string, params: unknown[]) {
    const c = new Client({ connectionString: urlDoTenant });
    await c.connect();
    abertas.add(c);
    await c.query('BEGIN');
    await c.query(sql, params);
    return async () => {
      abertas.delete(c);
      await c.query('COMMIT').catch(() => undefined);
      await c.end();
    };
  }

  async function estadoFinal(admissaoId: string, destinoId: string, alta: Resposta, transferencia: Resposta) {
    const adm = await db.admission.findUniqueOrThrow({ where: { id: admissaoId } });
    const destino = await db.bed.findUniqueOrThrow({ where: { id: destinoId }, include: { admissions: { where: { dischargedAt: null } } } });
    return {
      alta: resp(alta),
      transferencia: resp(transferencia),
      internacaoEncerrada: adm.dischargedAt !== null,
      leitoDaInternacao: adm.bedId === destinoId ? 'destino' : 'origem',
      destino: destino.status,
      ocupantesDoDestino: destino.admissions.length,
    };
  }

  // ───────── Achado 1: alta e transferência ao mesmo tempo deixam o leito de destino OCUPADO sem internação ─────────

  /**
   * T1: a alta sai e espera a trava do atendimento (a conexão de fora faz o papel do encerramento, da assinatura ou de
   * outra alta em curso); a transferência sai em seguida e termina ou para numa trava; a conexão solta o atendimento.
   */
  async function corridaT1(nome: string) {
    const [l1, l2] = await leitosVagos(2);
    const i = await internada(nome, l1!.id);
    const soltar = await travaExterna('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [i.atendimento]);
    const a = Promise.resolve(alta(i.admissao, nir));
    expect(await esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    let terminou = false;
    const b = Promise.resolve(transferir(i.admissao, nir, l2!.id)).finally(() => {
      terminou = true;
    });
    for (let k = 0; k < 150 && !terminou; k++) {
      await new Promise((r) => setTimeout(r, 20));
      if ((await contarEsperando()) >= 2) break;
    }
    const transferenciaAntesDeSoltar = terminou;
    await soltar();
    const [ra, tr] = await Promise.all([a, b]);
    return { destinoId: l2!.id, estado: { transferenciaAntesDeSoltar, ...(await estadoFinal(i.admissao, l2!.id, ra, tr)) } };
  }

  /** T2: a alta trava o leito de origem por último e a transferência espera esse leito (a conexão de fora o segura). */
  async function corridaT2(nome: string) {
    const [l1, l2] = await leitosVagos(2);
    const i = await internada(nome, l1!.id);
    const soltar = await travaExterna('SELECT id FROM beds WHERE id = $1::uuid FOR UPDATE', [l1!.id]);
    const a = Promise.resolve(alta(i.admissao, nir));
    expect(await esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    const b = Promise.resolve(transferir(i.admissao, nir, l2!.id));
    expect(await esperandoTrava(2)).toBeGreaterThanOrEqual(2);
    await soltar();
    const [ra, tr] = await Promise.all([a, b]);
    return estadoFinal(i.admissao, l2!.id, ra, tr);
  }

  /**
   * T4: a transferência grava os leitos e a internação e para na trilha de auditoria (a conexão de fora segura a cadeia);
   * a alta pedida nesse meio lê a internação ainda no leito de origem e espera a linha da internação; a cadeia é solta.
   */
  async function corridaT4(nome: string) {
    const [l1, l2] = await leitosVagos(2);
    const i = await internada(nome, l1!.id);
    const soltar = await travaExterna(`SELECT pg_advisory_xact_lock(hashtext('omnisaude_audit_chain'))`, []);
    const b = Promise.resolve(transferir(i.admissao, nir, l2!.id));
    expect(await esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    const a = Promise.resolve(alta(i.admissao, nir));
    expect(await esperandoTrava(2)).toBeGreaterThanOrEqual(2);
    await soltar();
    const [tr, ra] = await Promise.all([b, a]);
    return estadoFinal(i.admissao, l2!.id, ra, tr);
  }

  it('T1 transferência enquanto a alta espera a trava do atendimento: o leito de destino não pode ficar OCUPADO sem internação', async () => {
    const { estado, destinoId } = await corridaT1('Helena Transfere Verif');
    // O leito preso: o censo o mostra OCUPADO sem ocupante e nada o libera (o PATCH recusa; não há internação ativa).
    const patch = await t.http().patch(`/api/beds/${destinoId}`).set(auth(nir)).send({ status: 'VAGO', reason: 'Liberar' });
    const censo = await t.http().get('/api/beds/census').set(auth(nir));
    const noCenso = censo.body.wards.flatMap((w: { beds: { id: string }[] }) => w.beds).find((b: { id: string }) => b.id === destinoId);
    console.log('T1 (corrigido)', JSON.stringify({ ...estado, patch: resp(patch), censo: { status: noCenso?.status, ocupante: noCenso?.occupant ?? null } }));
    expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1, JSON.stringify(estado)).toBe(1);
  });

  it('T2 transferência que espera o leito da alta: o leito de destino não pode ficar OCUPADO sem internação (pré-existente)', async () => {
    const estado = await corridaT2('Iara Transfere Verif');
    console.log('T2 (corrigido)', JSON.stringify(estado));
    expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1, JSON.stringify(estado)).toBe(1);
  });

  it('T4 alta pedida com a transferência em curso: o leito de destino não pode ficar OCUPADO sem internação (pré-existente)', async () => {
    const estado = await corridaT4('Kelly Transfere Verif');
    console.log('T4 (corrigido)', JSON.stringify(estado));
    expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1, JSON.stringify(estado)).toBe(1);
  });

  describe('comparação com a alta do HEAD (monkeypatch; documenta o HEAD, não é requisito)', () => {
    let original: BedsService['discharge'];
    beforeEach(() => {
      original = BedsService.prototype.discharge;
      BedsService.prototype.discharge = dischargeDoHead as typeof original;
    });
    afterEach(() => {
      BedsService.prototype.discharge = original;
    });

    it('T1-HEAD: a transferência esperava a linha da internação que a alta já segurava; impasse, 409 e estado coerente', async () => {
      const { estado } = await corridaT1('Ivone Transfere Head Verif');
      console.log('T1 (HEAD)', JSON.stringify(estado));
      expect(estado.transferenciaAntesDeSoltar).toBe(false);
      expect([estado.alta[0], estado.transferencia[0]]).not.toContain(500);
      expect(estado.destino === 'OCUPADO' ? estado.ocupantesDoDestino : 1).toBe(1);
    });

    it('T2-HEAD: o mesmo leito preso (pré-existente)', async () => {
      const estado = await corridaT2('Ilda Transfere Head Verif');
      console.log('T2 (HEAD)', JSON.stringify(estado));
      expect(estado).toMatchObject({ alta: [200, null], transferencia: [200, null], destino: 'OCUPADO', ocupantesDoDestino: 0 });
    });

    it('T4-HEAD: o mesmo leito preso (pré-existente)', async () => {
      const estado = await corridaT4('Kiara Transfere Head Verif');
      console.log('T4 (HEAD)', JSON.stringify(estado));
      expect(estado).toMatchObject({ alta: [200, null], transferencia: [200, null], destino: 'OCUPADO', ocupantesDoDestino: 0 });
    });
  });

  // ───────── Achado 2: duas internações da mesma pessoa sem atendimento de origem (pré-existente) ─────────

  it('I4 duas internações ao mesmo tempo da mesma pessoa sem atendimento de origem, em leitos diferentes: uma só pode valer', async () => {
    const p = await pessoa('Olga Sem Origem Verif');
    const [l1, l2] = await leitosVagos(2);
    // A trilha de auditoria é a última trava das duas: a conexão de fora segura a cadeia para as duas passarem da checagem
    // "Paciente já está internado" (feita fora da transação) antes de alguma gravar.
    const soltar = await travaExterna(`SELECT pg_advisory_xact_lock(hashtext('omnisaude_audit_chain'))`, []);
    const a = Promise.resolve(post('/api/admissions', nir, { patientId: p, bedId: l1!.id, mainCid: 'J189' }));
    const b = Promise.resolve(post('/api/admissions', nir, { patientId: p, bedId: l2!.id, mainCid: 'J189' }));
    expect(await esperandoTrava(2)).toBeGreaterThanOrEqual(2);
    await soltar();
    const rs = (await Promise.all([a, b])).map(resp).sort();
    const ativas = await db.admission.count({ where: { patientId: p, dischargedAt: null } });
    const ocupados = await db.bed.count({ where: { id: { in: [l1!.id, l2!.id] }, status: 'OCUPADO' } });
    console.log('I4', JSON.stringify({ respostas: rs, internacoesAtivas: ativas, leitosOcupados: ocupados }));
    expect(ativas).toBe(1);
  });

  // ───────── Achado 3: a classificação de risco reabre a origem que a internação encerrou (pré-existente) ─────────

  it('I5 classificação de risco lida antes da internação e gravada depois: a origem encerrada pela internação não pode reabrir', async () => {
    const p = await pessoa('Paula Triagem Verif');
    const acolheu = await post('/api/reception/check-in', recepcaoUpa, { patientId: p, kind: 'URGENCIA', semAgendamento: true });
    expect(acolheu.status, JSON.stringify(acolheu.body)).toBe(201);
    const [leito] = await leitosVagos(1);
    // A classificação lê o atendimento (ABERTO) e para na gravação da triagem (a conexão de fora segura a tabela).
    const soltar = await travaExterna('LOCK TABLE triages IN EXCLUSIVE MODE', []);
    const b = Promise.resolve(post(`/api/triage/encounters/${acolheu.body.id}`, enfermeiroUpa, { complaint: 'Dispneia e febre', spo2: 95, heartRate: 98, riskColor: 'AMARELO', overrideReason: 'Verificacao' }));
    expect(await esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    // A internação trava a origem, relê (ABERTO) e a encerra em nome do NIR.
    const ra = await post('/api/admissions', nir, { encounterId: acolheu.body.id, bedId: leito!.id, mainCid: 'J189' });
    expect(ra.status, JSON.stringify(ra.body)).toBe(201);
    const encerrada = await campos(acolheu.body.id);
    await soltar();
    const rb = await b;
    const depois = await campos(acolheu.body.id);
    console.log('I5', JSON.stringify({ internacao: resp(ra), triagem: resp(rb), encerradaPelaInternacao: encerrada, depoisDaTriagem: depois }));
    expect(encerrada).toMatchObject({ status: 'ENCERRADO', outcome: 'INTERNACAO', endedBy: id.nir });
    expect(depois.status, JSON.stringify(depois)).toBe('ENCERRADO');
  });
});
