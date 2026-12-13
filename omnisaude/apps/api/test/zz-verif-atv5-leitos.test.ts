import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf } from '@omnisaude/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';
import { travasDoBanco, type TravasDoBanco } from './helpers/travas';

// Verificação adversarial (atv5) da corrigir-4: só ficam os testes que provam achado (todos pré-existentes, código igual
// ao HEAD). P1-P3: o PATCH /api/beds/:id grava a situação e o isolamento lidos fora da transação. P4, P5 e C5: a
// internação e a transferência decidem pelo leito lido fora da transação (isolamento e reserva). C3 e C4: a central de
// leitos solta a reserva (liberarReserva) e muda a solicitação sem trava nem releitura. D1 (sequencial, só pela API): a
// internação com a solicitação noutro leito deixa o leito reservado preso. Dados sintéticos ("Verif5", CPF e CNS gerados).
// Cada teste falha mostrando o estado incoerente; a cópia com os testes que passaram está no relatório da verificação.
const enabled = await pgAvailable();
const endereco = { cep: '77405090', street: 'Rua da Verificacao Cinco', number: '50', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;

describe.runIf(enabled)('verificação atv5: leitos', () => {
  let t: TestApp;
  let db: TenantClient;
  let travas: TravasDoBanco;
  const tk = { nir: '', medica: '', recepcao: '', recepcaoUpa: '', medicaUbs: '', enfermeiroHosp: '' };
  const id = { nir: '', medica: '', hosp: '', upa: '' };
  let base: string[] = [];

  beforeAll(async () => {
    t = await startTestApp('zzatv5leitos');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    travas = await travasDoBanco(url.toString());
    for (const k of ['nir', 'medica'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === k)!.cpf } })).id;
    id.hosp = (await db.unit.findFirstOrThrow({ where: { name: 'Hospital Municipal São Lucas' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
    tk.nir = await t.login('nir', 'Hospital Municipal São Lucas', 'NIR');
    tk.medica = await t.login('medica', 'Hospital Municipal São Lucas', 'MEDICO');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    tk.medicaUbs = await t.login('medica', 'UBS Centro', 'MEDICO');
    tk.enfermeiroHosp = await t.login('enfermeiro', 'Hospital Municipal São Lucas', 'ENFERMAGEM');
    base = await invariantes();
  }, 120_000);
  afterAll(async () => {
    await travas?.fechar();
    await t?.close();
  });
  // Cada teste começa com os leitos do hospital livres: as internações das pessoas da verificação recebem alta direto no
  // banco, e os leitos de clínica sem internação ativa voltam a VAGO sem isolamento (menos os da carga, CM-08 e CC-06).
  async function limpar() {
    await db.$executeRaw`UPDATE admissions SET discharged_at = now() WHERE discharged_at IS NULL AND patient_id IN (SELECT id FROM patients WHERE name LIKE '%Verif5%')`;
    await db.$executeRaw`UPDATE bed_requests SET status = 'CANCELADA', reserved_bed_id = NULL WHERE status::text IN ('PENDENTE', 'EM_ANALISE', 'DEVOLVIDA', 'AUTORIZADA', 'EM_TRANSFERENCIA') AND patient_id IN (SELECT id FROM patients WHERE name LIKE '%Verif5%')`;
    await db.$executeRaw`
      UPDATE beds b SET status = 'VAGO', isolation = 'NENHUM'
       WHERE b.code NOT IN ('CM-08', 'CC-06') AND b.ward_id IN (SELECT w.id FROM wards w WHERE w.unit_id = ${id.hosp}::uuid AND w.kind IN ('CLINICA_MEDICA', 'CIRURGICA'))
         AND NOT EXISTS (SELECT 1 FROM admissions a WHERE a.bed_id = b.id AND a.discharged_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM bed_requests r WHERE r.reserved_bed_id = b.id AND r.status::text IN ('AUTORIZADA', 'EM_TRANSFERENCIA'))`;
  }
  beforeEach(limpar);
  afterEach(async () => {
    await travas?.soltarTodas();
  });

  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const alta = (admissaoId: string, token = tk.nir, corpo: object = {}) => post(`/api/admissions/${admissaoId}/discharge`, token, { summary: 'Evolucao favoravel; alta com retorno na UBS.', ...corpo });
  const transferir = (admissaoId: string, leitoId: string) => post(`/api/admissions/${admissaoId}/transfer`, tk.nir, { bedId: leitoId, reason: 'Verificacao atv5' });
  const internar = (corpo: object, token = tk.nir) => post('/api/admissions', token, { mainCid: 'J189', ...corpo });
  const resp = (r: Resposta) => [r.status, r.status >= 400 ? (r.body?.code ?? null) : null];
  const travaDoAtendimento = (atendimentoId: string) => travas.travaExterna('SELECT id FROM encounters WHERE id = $1::uuid FOR NO KEY UPDATE', [atendimentoId]);
  const travaDaTrilha = () => travas.travaExterna(`SELECT pg_advisory_xact_lock(hashtext('omnisaude_audit_chain'))`);
  let seq = 0;

  async function pessoa(nome: string) {
    seq++;
    const r = await post('/api/patients', tk.recepcao, {
      name: `${nome} Verif5`,
      birthDate: '1963-04-11',
      sex: 'F',
      cpf: completeCpf(`7254${String(seq).padStart(5, '0')}`),
      cns: cnsFromBase(`2725${String(seq).padStart(7, '0')}`),
      motherName: 'Mae Verificacao Cinco',
      address: endereco,
      confirmNotDuplicate: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  async function leitosVagos(n: number) {
    const l = await db.bed.findMany({ where: { status: 'VAGO', isolation: 'NENHUM', ward: { unitId: id.hosp, kind: { in: ['CLINICA_MEDICA', 'CIRURGICA'] } } }, orderBy: { code: 'asc' }, take: n });
    expect(l.length).toBe(n);
    return l.map((b) => b.id);
  }

  async function internada(nome: string, leitoId: string) {
    const r = await internar({ patientId: await pessoa(nome), bedId: leitoId });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { admissao: r.body.id as string, atendimento: r.body.encounterId as string, paciente: r.body.patientId as string, leito: leitoId };
  }

  /**
   * Os invariantes dos leitos do hospital: OCUPADO só com uma internação ativa, internação ativa só em leito OCUPADO,
   * uma internação ativa por pessoa. Devolve as violações (texto), para comparar com as que a carga já tinha.
   */
  async function invariantes() {
    const leitos = await db.bed.findMany({ where: { ward: { unitId: id.hosp } }, include: { admissions: { where: { dischargedAt: null } } }, orderBy: { code: 'asc' } });
    const out: string[] = [];
    for (const b of leitos) {
      if (b.status === 'OCUPADO' && b.admissions.length === 0) out.push(`${b.code} OCUPADO sem internação`);
      if (b.admissions.length > 1) out.push(`${b.code} com ${b.admissions.length} internações ativas`);
      if (b.admissions.length === 1 && b.status !== 'OCUPADO') out.push(`${b.code} ${b.status} com internação ativa`);
    }
    const ativas = await db.admission.groupBy({ by: ['patientId'], where: { dischargedAt: null }, _count: { _all: true } });
    for (const g of ativas) if (g._count._all > 1) out.push(`pessoa ${g.patientId} com ${g._count._all} internações ativas`);
    return out;
  }
  const novasViolacoes = async () => (await invariantes()).filter((v) => !base.includes(v));

  async function estado(admissaoId: string, leitos: Record<string, string>) {
    const adm = await db.admission.findUniqueOrThrow({ where: { id: admissaoId } });
    const nomes = Object.fromEntries(Object.entries(leitos).map(([k, v]) => [v, k]));
    const out: Record<string, unknown> = { internacao: { encerrada: adm.dischargedAt !== null, leito: adm.bedId ? (nomes[adm.bedId] ?? adm.bedId) : null } };
    for (const [k, v] of Object.entries(leitos)) {
      const b = await db.bed.findUniqueOrThrow({ where: { id: v }, include: { admissions: { where: { dischargedAt: null } } } });
      out[k] = { situacao: b.status, ocupantes: b.admissions.length };
    }
    return out;
  }

  // ───────── caminhos que mexem nos mesmos leitos sem a trava (hipóteses) ─────────

  it('P1 o PATCH de isolamento do leito lido antes da alta e gravado depois: o leito não pode ficar OCUPADO sem internação', async () => {
    const [l1] = await leitosVagos(1);
    const i = await internada('Wanda Isolamento', l1!);
    const x = await travaDaTrilha();
    const a = Promise.resolve(alta(i.admissao));
    expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    // O PATCH lê o leito OCUPADO (a alta ainda não confirmou) e para na linha do leito, que a alta já gravou.
    const b = Promise.resolve(t.http().patch(`/api/beds/${l1}`).set(auth(tk.nir)).send({ isolation: 'CONTATO', reason: 'Precaucao de contato (verif5)' }));
    expect(await travas.esperandoTrava(2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [ra, rb] = await Promise.all([a, b]);
    const leito = await db.bed.findUniqueOrThrow({ where: { id: l1 }, include: { admissions: { where: { dischargedAt: null } } } });
    const liberar = await t.http().patch(`/api/beds/${l1}`).set(auth(tk.nir)).send({ status: 'VAGO', reason: 'Liberar (verif5)' });
    const higienizar = await t.http().patch(`/api/beds/${l1}`).set(auth(tk.nir)).send({ status: 'HIGIENIZACAO', reason: 'Higienizar (verif5)' });
    const censo = await t.http().get('/api/beds/census').set(auth(tk.nir));
    const noCenso = censo.body.wards.flatMap((w: { beds: { id: string }[] }) => w.beds).find((b: { id: string }) => b.id === l1);
    const e = {
      alta: resp(ra),
      patch: resp(rb),
      leito: { situacao: leito.status, isolamento: leito.isolation, ocupantes: leito.admissions.length },
      patchParaVago: resp(liberar),
      patchParaHigienizacao: resp(higienizar),
      censo: { situacao: noCenso?.status, ocupante: noCenso?.occupant ?? null },
      violacoes: await novasViolacoes(),
    };
    console.log('ATV5 P1', JSON.stringify(e));
    expect(e.violacoes, JSON.stringify(e)).toEqual([]);
  });

  it('P2 o PATCH de isolamento do leito de origem lido antes da transferência e gravado depois', async () => {
    const [l1, l2] = await leitosVagos(2);
    const i = await internada('Xenia Isolamento', l1!);
    const x = await travaDaTrilha();
    const a = Promise.resolve(transferir(i.admissao, l2!));
    expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    const b = Promise.resolve(t.http().patch(`/api/beds/${l1}`).set(auth(tk.nir)).send({ isolation: 'GOTICULAS', reason: 'Precaucao (verif5)' }));
    expect(await travas.esperandoTrava(2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [ra, rb] = await Promise.all([a, b]);
    const e = { transferencia: resp(ra), patch: resp(rb), ...(await estado(i.admissao, { l1: l1!, l2: l2! })), violacoes: await novasViolacoes() };
    console.log('ATV5 P2', JSON.stringify(e));
    expect(e.violacoes, JSON.stringify(e)).toEqual([]);
  });

  it('P3 o PATCH que bloqueia o leito vago lido antes da internação e gravado depois', async () => {
    const [l1] = await leitosVagos(1);
    const p = await pessoa('Yara Bloqueio');
    const x = await travaDaTrilha();
    const a = Promise.resolve(internar({ patientId: p, bedId: l1 }));
    expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    const b = Promise.resolve(t.http().patch(`/api/beds/${l1}`).set(auth(tk.nir)).send({ status: 'BLOQUEADO', reason: 'Manutencao (verif5)' }));
    expect(await travas.esperandoTrava(2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [ra, rb] = await Promise.all([a, b]);
    const leito = await db.bed.findUniqueOrThrow({ where: { id: l1 }, include: { admissions: { where: { dischargedAt: null } } } });
    const e = { internacao: resp(ra), patch: resp(rb), leito: { situacao: leito.status, ocupantes: leito.admissions.length }, violacoes: await novasViolacoes() };
    console.log('ATV5 P3', JSON.stringify(e));
    expect(e.violacoes, JSON.stringify(e)).toEqual([]);
  });

  it('P4 o isolamento posto no leito vago enquanto a internação espera a trava da pessoa não pode se perder', async () => {
    const [l1] = await leitosVagos(1);
    const p = await pessoa('Zilda Isolamento');
    // A internação lê o leito (VAGO, sem isolamento) fora da transação e para na trava da pessoa (a primeira dela).
    const x = await travas.travaExterna('SELECT id FROM patients WHERE id = $1::uuid FOR UPDATE', [p]);
    const a = Promise.resolve(internar({ patientId: p, bedId: l1 }));
    expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    // A enfermagem põe o leito vago em precaução de contato e o PATCH confirma antes de a internação seguir.
    const rb = await t.http().patch(`/api/beds/${l1}`).set(auth(tk.nir)).send({ isolation: 'CONTATO', reason: 'Precaucao de contato (verif5)' });
    await x.soltar();
    const ra = await a;
    const leito = await db.bed.findUniqueOrThrow({ where: { id: l1 }, include: { admissions: { where: { dischargedAt: null } } } });
    const eventos = await db.bedEvent.findMany({ where: { bedId: l1 }, orderBy: { at: 'desc' }, take: 2, select: { status: true, isolation: true, reason: true } });
    const e = { patch: resp(rb), internacao: resp(ra), leito: { situacao: leito.status, isolamento: leito.isolation, ocupantes: leito.admissions.length }, eventos };
    console.log('ATV5 P4', JSON.stringify(e));
    // Com o leito relido, a internação recusaria (ISOLAMENTO_INCOMPATIVEL) e o leito seguiria em CONTATO.
    expect(e.leito.isolamento, JSON.stringify(e)).toBe('CONTATO');
  });

  it('P5 o isolamento posto no leito de destino enquanto a transferência espera a trava do atendimento não pode se perder', async () => {
    const [l1, l2] = await leitosVagos(2);
    const i = await internada('Zuleica Isolamento', l1!);
    const x = await travaDoAtendimento(i.atendimento);
    const a = Promise.resolve(transferir(i.admissao, l2!));
    expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    const rb = await t.http().patch(`/api/beds/${l2}`).set(auth(tk.nir)).send({ isolation: 'GOTICULAS', reason: 'Precaucao para goticulas (verif5)' });
    await x.soltar();
    const ra = await a;
    const leito = await db.bed.findUniqueOrThrow({ where: { id: l2 }, include: { admissions: { where: { dischargedAt: null } } } });
    const e = { patch: resp(rb), transferencia: resp(ra), destino: { situacao: leito.status, isolamento: leito.isolation, ocupantes: leito.admissions.length } };
    console.log('ATV5 P5', JSON.stringify(e));
    expect(e.destino.isolamento, JSON.stringify(e)).toBe('GOTICULAS');
  });

  // ───────── central de leitos x NIR ─────────

  /** Solicitação da UBS autorizada pelo NIR do hospital com o leito reservado. */
  async function autorizada(nome: string, leitoId: string) {
    const p = await pessoa(nome);
    const s = await post('/api/regulacao-leitos/solicitacoes', tk.medicaUbs, {
      patientId: p,
      bedKind: 'CLINICA_MEDICA',
      specialty: 'Clinica medica',
      cid: 'J18.9',
      clinicalSummary: 'Pneumonia comunitaria com necessidade de internacao (verificacao atv5).',
    });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const a = await post(`/api/regulacao-leitos/solicitacoes/${s.body.id}/autorizar`, tk.nir, { destinationUnitId: id.hosp, destinationKind: 'CLINICA_MEDICA', bedId: leitoId, notes: 'Leito reservado (verif5)' });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect((await db.bed.findUniqueOrThrow({ where: { id: leitoId } })).status).toBe('RESERVADO');
    return { paciente: p, solicitacao: s.body.id as string };
  }
  const internarPelaCentral = (solicitacaoId: string, corpo: object = {}) => post(`/api/regulacao-leitos/solicitacoes/${solicitacaoId}/internar`, tk.nir, corpo);
  const situacaoDaSolicitacao = async (solicitacaoId: string) => {
    const r = await db.bedRequest.findUniqueOrThrow({ where: { id: solicitacaoId } });
    return { status: r.status, reservedBedId: r.reservedBedId, admissionId: r.admissionId };
  };

  it('C3 a origem cancela a solicitação enquanto a central interna no leito reservado: o leito não pode ficar VAGO com internação', async () => {
    const [l1] = await leitosVagos(1);
    const s = await autorizada('Barbara Cancela', l1!);
    const x = await travaDaTrilha();
    const a = Promise.resolve(internarPelaCentral(s.solicitacao));
    expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    const b = Promise.resolve(post(`/api/regulacao-leitos/solicitacoes/${s.solicitacao}/cancelar`, tk.medicaUbs, { reason: 'Paciente melhorou (verif5)' }));
    expect(await travas.esperandoTrava(2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [ra, rb] = await Promise.all([a, b]);
    const leito = await db.bed.findUniqueOrThrow({ where: { id: l1 }, include: { admissions: { where: { dischargedAt: null } } } });
    const e = {
      central: resp(ra),
      cancelamento: resp(rb),
      solicitacao: await situacaoDaSolicitacao(s.solicitacao),
      leito: { situacao: leito.status, ocupantes: leito.admissions.length },
      violacoes: await novasViolacoes(),
    };
    console.log('ATV5 C3', JSON.stringify(e));
    expect(e.violacoes, JSON.stringify(e)).toEqual([]);
  });

  it('C4 o regulador troca o leito reservado enquanto a central interna no leito reservado', async () => {
    const [l1, l2] = await leitosVagos(2);
    const s = await autorizada('Celina Troca', l1!);
    const x = await travaDaTrilha();
    const a = Promise.resolve(internarPelaCentral(s.solicitacao));
    expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    const b = Promise.resolve(
      post(`/api/regulacao-leitos/solicitacoes/${s.solicitacao}/autorizar`, tk.nir, { destinationUnitId: id.hosp, destinationKind: 'CLINICA_MEDICA', bedId: l2, notes: 'Troca de leito (verif5)' }),
    );
    expect(await travas.esperandoTrava(2)).toBeGreaterThanOrEqual(2);
    await x.soltar();
    const [ra, rb] = await Promise.all([a, b]);
    const b1 = await db.bed.findUniqueOrThrow({ where: { id: l1 }, include: { admissions: { where: { dischargedAt: null } } } });
    const b2 = await db.bed.findUniqueOrThrow({ where: { id: l2 }, include: { admissions: { where: { dischargedAt: null } } } });
    const e = {
      central: resp(ra),
      troca: resp(rb),
      solicitacao: await situacaoDaSolicitacao(s.solicitacao),
      l1: { situacao: b1.status, ocupantes: b1.admissions.length },
      l2: { situacao: b2.status, ocupantes: b2.admissions.length },
      violacoes: await novasViolacoes(),
    };
    console.log('ATV5 C4', JSON.stringify({ ...e, l1id: l1, l2id: l2 }));
    expect(e.violacoes, JSON.stringify(e)).toEqual([]);
  });

  it('C5 a central interna noutro leito vago que o regulador reserva para outra solicitação no meio: a reserva alheia não pode ser tomada', async () => {
    const [l1, l2] = await leitosVagos(2);
    const s1 = await autorizada('Dalva Reserva', l2!);
    const pb = await pessoa('Edna Reserva');
    const s2 = await post('/api/regulacao-leitos/solicitacoes', tk.medicaUbs, {
      patientId: pb,
      bedKind: 'CLINICA_MEDICA',
      specialty: 'Clinica medica',
      cid: 'J18.9',
      clinicalSummary: 'Pneumonia comunitaria com necessidade de internacao (verificacao atv5).',
    });
    expect(s2.status, JSON.stringify(s2.body)).toBe(201);
    // A central interna a pessoa da 1a solicitação no leito l1 (vago na leitura) e para na trava da pessoa.
    const x = await travas.travaExterna('SELECT id FROM patients WHERE id = $1::uuid FOR UPDATE', [s1.paciente]);
    const a = Promise.resolve(internarPelaCentral(s1.solicitacao, { bedId: l1 }));
    expect(await travas.esperandoTrava(1)).toBeGreaterThanOrEqual(1);
    // O regulador autoriza a 2a solicitação reservando o mesmo l1, e confirma antes.
    const rb = await post(`/api/regulacao-leitos/solicitacoes/${s2.body.id}/autorizar`, tk.nir, { destinationUnitId: id.hosp, destinationKind: 'CLINICA_MEDICA', bedId: l1, notes: 'Leito reservado (verif5)' });
    const reservadoNoMeio = (await db.bed.findUniqueOrThrow({ where: { id: l1 } })).status;
    await x.soltar();
    const ra = await a;
    const b1 = await db.bed.findUniqueOrThrow({ where: { id: l1 }, include: { admissions: { where: { dischargedAt: null } } } });
    const ocupante = b1.admissions[0]?.patientId === s1.paciente ? 'pessoa da 1a solicitação' : (b1.admissions[0]?.patientId ?? null);
    const depois = await internarPelaCentral(s2.body.id);
    const e = {
      autorizacao2: resp(rb),
      reservadoNoMeio,
      central1: resp(ra),
      l1: { situacao: b1.status, ocupante },
      solicitacao1: await situacaoDaSolicitacao(s1.solicitacao),
      solicitacao2: await situacaoDaSolicitacao(s2.body.id),
      internarSolicitacao2: resp(depois),
    };
    console.log('ATV5 C5', JSON.stringify({ ...e, l1id: l1, l2id: l2 }));
    // Coerente: ou a 1a internação recusa o leito reservado para a 2a, ou a 2a não fica autorizada com o leito ocupado.
    const s2ReservaOcupado = e.solicitacao2.status === 'AUTORIZADA' && e.solicitacao2.reservedBedId === l1 && b1.status === 'OCUPADO';
    expect(s2ReservaOcupado, JSON.stringify(e)).toBe(false);
  });

  it('D1 (sequencial, só pela API) a internação com a solicitação noutro leito vago não pode deixar o leito reservado preso', async () => {
    const [l1, l2] = await leitosVagos(2);
    const s = await autorizada('Fabiana Reserva', l1!);
    const r = await internar({ patientId: s.paciente, bedId: l2, bedRequestId: s.solicitacao });
    const b1 = await db.bed.findUniqueOrThrow({ where: { id: l1 } });
    const reservasAbertas = await db.bedRequest.count({ where: { reservedBedId: l1, status: { in: ['AUTORIZADA', 'EM_TRANSFERENCIA'] } } });
    const patch = await t.http().patch(`/api/beds/${l1}`).set(auth(tk.nir)).send({ status: 'VAGO', reason: 'Liberar (verif5)' });
    const outra = await internar({ patientId: await pessoa('Gilda Reserva'), bedId: l1 });
    const e = { internacao: resp(r), l1: b1.status, reservasAbertas, solicitacao: await situacaoDaSolicitacao(s.solicitacao), patchParaVago: resp(patch), outraInternacao: resp(outra) };
    console.log('ATV5 D1', JSON.stringify({ ...e, l1id: l1, l2id: l2 }));
    expect(e.l1 === 'RESERVADO' && reservasAbertas === 0, JSON.stringify(e)).toBe(false);
  });
});
