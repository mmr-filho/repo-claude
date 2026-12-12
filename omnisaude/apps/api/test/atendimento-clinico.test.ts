import { createHash, randomUUID } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import {
  cnsFromBase,
  competencia,
  completeCpf,
  type DocumentosDoAtendimento,
  type PainelAtendimento,
  type ProcedimentosDoRegistro,
  type RespostaCid,
  type RespostaCritica,
  type RespostaSigtap,
  type ResultadoCargaCid,
  type SituacaoTabelaCid,
} from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * O atendimento no clínico (docs/ATENDIMENTO.md, seção 9.1), na UPA (com a produção do BPA): a enfermagem encerra só o
 * dela, com os desfechos administrativos, e pede exames; quem fecha o dia encerra; o encerrado e a evasão não recebem
 * nada; os procedimentos do registro com a crítica pré-glosa, a assinatura bloqueada e a consulta automática pelo CBO;
 * os documentos impressos; a SIGTAP e a carga e a busca da CID-10.
 */
const enabled = await pgAvailable();

type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;
const endereco = { cep: '77405070', street: 'Rua do Clínico', number: '30', district: 'Setor Norte', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

/** Gera um zip (deflate) em memória, no formato do pacote do DATASUS (os nomes e o texto em ISO-8859-1). */
function zipar(arquivos: Record<string, string>): Buffer {
  const locais: Buffer[] = [];
  const centrais: Buffer[] = [];
  let offset = 0;
  for (const [nome, texto] of Object.entries(arquivos)) {
    const dados = Buffer.from(texto, 'latin1');
    const comprimido = deflateRawSync(dados);
    const nomeBuf = Buffer.from(nome, 'latin1');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(dados), 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(dados.length, 22);
    local.writeUInt16LE(nomeBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(dados), 16);
    central.writeUInt32LE(comprimido.length, 20);
    central.writeUInt32LE(dados.length, 24);
    central.writeUInt16LE(nomeBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locais.push(local, nomeBuf, comprimido);
    centrais.push(central, nomeBuf);
    offset += local.length + nomeBuf.length + comprimido.length;
  }
  const cd = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(Object.keys(arquivos).length, 8);
  fim.writeUInt16LE(Object.keys(arquivos).length, 10);
  fim.writeUInt32LE(cd.length, 12);
  fim.writeUInt32LE(offset, 16);
  return Buffer.concat([...locais, cd, fim]);
}

/** Algumas linhas da CID-10 oficial (CID10CSV do DATASUS: CID-10-CATEGORIAS.CSV e CID-10-SUBCATEGORIAS.CSV, separados por ";"). */
const CATEGORIAS = [
  'CAT;CLASSIF;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;',
  'A00;;Cólera;A00   Colera;;;',
  'J18;;Pneumonia por microorganismo não especificada;J18   Pneumonia p/microorg NE;;;',
  'N45;;Orquite e epididimite;N45   Orquite e epididimite;;;',
  'O80;;Parto único espontâneo;O80   Parto unico espontaneo;;;',
];
const SUBCATEGORIAS = [
  'SUBCAT;CLASSIF;RESTRSEXO;CAUSAOBITO;DESCRICAO;DESCRABREV;REFER;EXCLUIDOS;',
  'A000;;;;Cólera devida a Vibrio cholerae 01, biótipo cholerae;A00.0 Colera dev Vibrio cholerae 01 biot cholerae;;;',
  'J189;;;;Pneumonia não especificada;J18.9 Pneumonia NE;;;',
  'N450;;M;;Orquite, epididimite e epidídimo-orquite, com menção de abscesso;N45.0 Orquite epididimite epid-orq c/abscesso;;;',
  'O800;;F;;Parto espontâneo cefálico;O80.0 Parto espontaneo cefalico;;;',
];
const cidZip = (categorias: string[], subcategorias: string[]) => zipar({ 'CID10CSV/CID-10-CATEGORIAS.CSV': `${categorias.join('\r\n')}\r\n`, 'CID10CSV/CID-10-SUBCATEGORIAS.CSV': `${subcategorias.join('\r\n')}\r\n` });

/** O corpo binário da resposta (o PDF). */
function binario(res: NodeJS.EventEmitter, cb: (err: Error | null, body: Buffer) => void) {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(c));
  res.on('end', () => cb(null, Buffer.concat(partes)));
}

describe.runIf(enabled)('atendimento no clínico: encerramento, procedimentos, documentos, SIGTAP e CID-10 (API-ATENDIMENTO)', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  const tk = { recepcao: '', enfermeiro: '', medica: '', gestora: '', faturamento: '' };
  const id = { recepcao: '', enfermeiro: '', medica: '', gestora: '', upa: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await startTestApp('atendclinico');
    tk.recepcao = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    tk.enfermeiro = await t.login('enfermeiro', 'UPA 24h Norte', 'ENFERMAGEM');
    tk.medica = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    tk.gestora = await t.login('gestora', 'UPA 24h Norte', 'GESTOR');
    tk.faturamento = await t.login('faturamento', 'UPA 24h Norte', 'FATURAMENTO');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['recepcao', 'enfermeiro', 'medica', 'gestora'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  /** Pessoa sintética (CPF e CNS gerados com dígitos válidos). */
  async function pessoa(nome: string, sex: 'F' | 'M' = 'F') {
    seq++;
    const r = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: nome,
        birthDate: '1968-11-21',
        sex,
        cpf: completeCpf(`4785${String(seq).padStart(5, '0')}`),
        cns: cnsFromBase(`2785${String(seq).padStart(7, '0')}`),
        motherName: 'Mae Clinico Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  /** O atendimento avulso aberto pela recepção da UPA. */
  async function atendimento(nome: string, kind: 'AMBULATORIAL' | 'URGENCIA' = 'AMBULATORIAL') {
    const pacienteId = await pessoa(nome);
    const r = await t.http().post('/api/reception/check-in').set(auth(tk.recepcao)).send({ patientId: pacienteId, kind, semAgendamento: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { id: r.body.id as string, pacienteId };
  }

  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const iniciar = (e: string, token: string) => post(`/api/clinical/encounters/${e}/start`, token);
  const nota = (e: string, token: string, corpo: object) => post(`/api/clinical/encounters/${e}/notes`, token, corpo);
  const assinar = (n: string, token: string) => post(`/api/clinical/notes/${n}/sign`, token);
  const encerrar = (e: string, token: string, outcome: string) => post(`/api/clinical/encounters/${e}/close`, token, { outcome });
  const exames = (e: string, token: string) => post(`/api/clinical/encounters/${e}/exams`, token, { items: [{ sigtapCode: '0202020380', name: 'Hemograma completo' }] });
  const erro = (r: Resposta) => [r.status, r.body?.code];
  const caminhos = (r: Resposta) => ((r.body?.details ?? []) as { path: string }[]).map((x) => x.path).sort();
  const SOAP = { kind: 'SOAP', subjective: 'Dor de cabeça há dois dias', assessment: 'Hipertensão arterial', codes: [{ system: 'CID10', code: 'I10' }] };
  const producao = (noteId: string) =>
    db.productionRecord.findMany({
      where: { noteId },
      orderBy: { procedureCode: 'asc' },
      select: { procedureCode: true, instrument: true, cbo: true, cid: true, quantity: true, origin: true, professionalId: true, competencia: true, encounterId: true },
    });

  it('enfermagem: assume, pede exame, assina e encerra o dela com desfecho administrativo; não encerra o da médica nem emite atestado', async () => {
    const e1 = await atendimento('Neide Enfermagem Clinico Teste');
    expect(erro(await encerrar(e1.id, tk.enfermeiro, 'ALTA'))).toEqual([403, 'PROIBIDO']);
    expect((await iniciar(e1.id, tk.enfermeiro)).status).toBe(200);
    expect((await exames(e1.id, tk.enfermeiro)).status).toBe(201);
    const n = await nota(e1.id, tk.enfermeiro, SOAP);
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    // Sem o registro assinado, nem a alta: o rascunho pendente recusa.
    expect(erro(await encerrar(e1.id, tk.enfermeiro, 'ALTA'))).toEqual([422, 'RASCUNHOS_PENDENTES']);
    expect((await assinar(n.body.id, tk.enfermeiro)).status).toBe(200);
    // A consulta automática da enfermagem (nível superior que não é médico), com a origem e o registro.
    const inicio = (await db.encounter.findUniqueOrThrow({ where: { id: e1.id } })).startedAt;
    expect(await producao(n.body.id)).toEqual([
      {
        procedureCode: '0301010048',
        instrument: 'BPA_I',
        cbo: '223505',
        cid: 'I10',
        quantity: 1,
        origin: 'REGISTRO',
        professionalId: id.enfermeiro,
        competencia: competencia(inicio, tenant.timeZone),
        encounterId: e1.id,
      },
    ]);
    for (const desfecho of ['OBITO', 'INTERNACAO', 'TRANSFERENCIA']) expect(erro(await encerrar(e1.id, tk.enfermeiro, desfecho))).toEqual([403, 'DESFECHO_NAO_PERMITIDO']);
    const fim = await encerrar(e1.id, tk.enfermeiro, 'ALTA');
    expect(fim.status, JSON.stringify(fim.body)).toBe(200);
    const encerrado = await db.encounter.findUniqueOrThrow({ where: { id: e1.id } });
    expect(encerrado).toMatchObject({ status: 'ENCERRADO', outcome: 'ALTA', endedBy: id.enfermeiro });
    expect(encerrado.realizedAt).not.toBeNull();
    expect(erro(await exames(e1.id, tk.enfermeiro))).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
    expect(erro(await encerrar(e1.id, tk.enfermeiro, 'ALTA'))).toEqual([422, 'ATENDIMENTO_ENCERRADO']);

    // O da médica (responsável) a enfermagem não encerra; o atestado é do médico e da equipe multiprofissional.
    const e2 = await atendimento('Olga Medica Clinico Teste');
    expect((await iniciar(e2.id, tk.medica)).status).toBe(200);
    expect(erro(await encerrar(e2.id, tk.enfermeiro, 'EVASAO'))).toEqual([403, 'PROIBIDO']);
    expect(erro(await post(`/api/clinical/encounters/${e2.id}/certificate`, tk.enfermeiro, { days: 1, includeCid: false }))).toEqual([403, 'PROIBIDO']);
    const painel = (await t.http().get(`/api/atendimento/encounters/${e2.id}`).set(auth(tk.enfermeiro))).body as PainelAtendimento;
    expect(painel.acoes).toMatchObject({ encerrar: false, evasao: false, solicitarExame: true, prescrever: false, atestado: false, comprovante: true });
  });

  it('quem fecha o dia encerra (evasão e alta, sem óbito); o encerrado e a evasão não recebem registro, exame, prescrição nem início', async () => {
    const e = await atendimento('Paula Evasao Clinico Teste');
    expect(erro(await encerrar(e.id, tk.recepcao, 'OBITO'))).toEqual([403, 'DESFECHO_NAO_PERMITIDO']);
    expect(erro(await encerrar(e.id, tk.recepcao, 'ALTA'))).toEqual([422, 'SEM_REGISTRO']);
    const r = await encerrar(e.id, tk.recepcao, 'EVASAO');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await db.encounter.findUniqueOrThrow({ where: { id: e.id } })).toMatchObject({ status: 'EVADIU', outcome: 'EVASAO', endedBy: id.recepcao, realizedAt: null });
    expect(erro(await iniciar(e.id, tk.medica))).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
    expect(erro(await nota(e.id, tk.medica, SOAP))).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
    expect(erro(await exames(e.id, tk.medica))).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
    expect(erro(await post(`/api/clinical/encounters/${e.id}/prescriptions`, tk.medica, { items: [{ description: 'Dipirona 500 mg', dose: 1, doseUnit: 'CP' }] }))).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
    expect(erro(await post(`/api/atendimento/encounters/${e.id}/cancelar`, tk.recepcao, { motivo: 'Aberto por engano' }))).toEqual([422, 'CANCELAMENTO_NAO_ABERTO']);
    // O faturamento lê o prontuário, mas não encerra.
    expect(erro(await encerrar(e.id, tk.faturamento, 'ALTA'))).toEqual([403, 'PROIBIDO']);
  });

  it('o CID principal do encerramento é do profissional: a recepção, a gestão e a enfermagem encerram sem ele; o código vai conferido e sem ponto', async () => {
    const notificacoesDe = (encounterId: string) => db.notification.findMany({ where: { encounterId }, select: { notifierId: true, conditionKey: true } });
    const comCid = (e: string, token: string, mainCid: string) => post(`/api/clinical/encounters/${e}/close`, token, { outcome: 'ALTA', mainCid });
    // A médica atende e assina com um CID não notificável; no fechamento do dia, a recepção e a gestão mandam um notificável (dengue).
    const e = await atendimento('Iolanda Cid Principal Clinico Teste');
    expect((await iniciar(e.id, tk.medica)).status).toBe(200);
    const n = await nota(e.id, tk.medica, SOAP);
    expect((await assinar(n.body.id, tk.medica)).status).toBe(200);
    for (const token of [tk.recepcao, tk.gestora]) {
      const r = await comCid(e.id, token, 'A90');
      expect(erro(r)).toEqual([403, 'PROIBIDO']);
      expect(r.body.message).toContain('CID principal');
    }
    expect(await db.encounter.findUniqueOrThrow({ where: { id: e.id }, select: { status: true, mainCid: true } })).toEqual({ status: 'EM_ATENDIMENTO', mainCid: null });
    // Sem o CID, quem fecha o dia encerra: nem diagnóstico nem notificação compulsória em nome da recepção.
    expect((await encerrar(e.id, tk.recepcao, 'ALTA')).status).toBe(200);
    expect(await db.encounter.findUniqueOrThrow({ where: { id: e.id }, select: { status: true, mainCid: true, endedBy: true } })).toEqual({ status: 'ENCERRADO', mainCid: null, endedBy: id.recepcao });
    expect(await notificacoesDe(e.id)).toEqual([]);

    // A enfermagem encerra o dela sem o CID principal (o CID fica nos registros que ela assina).
    const e2 = await atendimento('Joana Cid Enfermagem Clinico Teste');
    expect((await iniciar(e2.id, tk.enfermeiro)).status).toBe(200);
    const n2 = await nota(e2.id, tk.enfermeiro, SOAP);
    expect((await assinar(n2.body.id, tk.enfermeiro)).status).toBe(200);
    expect(erro(await comCid(e2.id, tk.enfermeiro, 'I10'))).toEqual([403, 'PROIBIDO']);
    expect((await encerrar(e2.id, tk.enfermeiro, 'ALTA')).status).toBe(200);

    // O médico informa: o texto que não é código da CID-10 responde 400 no campo; o válido grava sem ponto e em maiúsculas.
    const e3 = await atendimento('Kelly Cid Medica Clinico Teste');
    expect((await iniciar(e3.id, tk.medica)).status).toBe(200);
    const n3 = await nota(e3.id, tk.medica, SOAP);
    expect((await assinar(n3.body.id, tk.medica)).status).toBe(200);
    for (const ruim of ['XYZ', 'dengue', 'A9']) {
      const r = await comCid(e3.id, tk.medica, ruim);
      expect(erro(r), ruim).toEqual([400, 'VALIDACAO']);
      expect(caminhos(r), ruim).toEqual(['mainCid']);
    }
    const fim = await comCid(e3.id, tk.medica, ' j18.9 ');
    expect(fim.status, JSON.stringify(fim.body)).toBe(200);
    expect(await db.encounter.findUniqueOrThrow({ where: { id: e3.id }, select: { mainCid: true, endedBy: true } })).toEqual({ mainCid: 'J189', endedBy: id.medica });
  });

  it('procedimentos: data.procedimentos conferido, a crítica, a assinatura bloqueada e a produção do registro (consulta automática pelo CBO)', async () => {
    const e = await atendimento('Quiteria Procedimentos Clinico Teste');
    expect((await iniciar(e.id, tk.medica)).status).toBe(200);
    const invalido = await nota(e.id, tk.medica, { ...SOAP, data: { procedimentos: [{ codigo: '123', quantidade: 0, cid: 'XX' }] } });
    expect(erro(invalido)).toEqual([400, 'VALIDACAO']);
    expect(caminhos(invalido)).toEqual(['data.procedimentos.0.cid', 'data.procedimentos.0.codigo', 'data.procedimentos.0.quantidade']);
    expect(caminhos(await nota(e.id, tk.medica, { ...SOAP, data: { procedimentos: 'nada' } }))).toEqual(['data.procedimentos']);
    const n = await nota(e.id, tk.medica, { ...SOAP, data: { procedimentos: [{ codigo: '0301100039', quantidade: 1, cid: 'i10' }], escala: 'dor 3' } });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect(n.body.data).toEqual({ procedimentos: [{ codigo: '0301100039', quantidade: 1, cid: 'I10' }], escala: 'dor 3' });
    const notaId = n.body.id as string;

    // PATCH dos procedimentos com a crítica: o que não está na SIGTAP bloqueia.
    const alterar = (procedimentos: object[], token = tk.medica) => t.http().patch(`/api/atendimento/notes/${notaId}/procedimentos`).set(auth(token)).send({ procedimentos });
    const r1 = await alterar([
      { codigo: '0301100039', quantidade: 1 },
      { codigo: '0999999999', quantidade: 1 },
    ]);
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    const p1 = r1.body as ProcedimentosDoRegistro;
    expect(p1.bloqueado).toBe(true);
    expect(p1.procedimentos[0]).toMatchObject({ codigo: '0301100039', nome: 'AFERIÇÃO DE PRESSÃO ARTERIAL', instrumento: 'BPA_C', lancado: false });
    expect(p1.procedimentos[0]!.critica.filter((c) => c.bloqueia)).toEqual([]);
    expect(p1.procedimentos[1]).toMatchObject({ codigo: '0999999999', nome: null, instrumento: null });
    expect(p1.procedimentos[1]!.critica).toContainEqual(expect.objectContaining({ regra: 'PROCEDIMENTO_INEXISTENTE', bloqueia: true }));
    expect(
      caminhos(
        await alterar([
          { codigo: '0301100039', quantidade: 1 },
          { codigo: '0301100039', quantidade: 2 },
        ]),
      ),
    ).toEqual(['procedimentos.1.codigo']);
    expect(erro(await alterar([{ codigo: '0301100039', quantidade: 1 }], tk.enfermeiro))).toEqual([403, 'PROIBIDO']);
    // O PATCH do registro sem procedimentos mantém os que ele tem.
    const semProcedimentos = await t
      .http()
      .patch(`/api/clinical/notes/${notaId}`)
      .set(auth(tk.medica))
      .send({ data: { escala: 'dor 2' } });
    expect(semProcedimentos.status, JSON.stringify(semProcedimentos.body)).toBe(200);
    expect(semProcedimentos.body.data).toEqual({
      escala: 'dor 2',
      procedimentos: [
        { codigo: '0301100039', quantidade: 1, cid: null },
        { codigo: '0999999999', quantidade: 1, cid: null },
      ],
    });
    const bloqueada = await assinar(notaId, tk.medica);
    expect(erro(bloqueada)).toEqual([422, 'PROCEDIMENTO_BLOQUEADO']);
    expect(bloqueada.body.details.procedimentos).toEqual([{ codigo: '0999999999', critica: [expect.objectContaining({ regra: 'PROCEDIMENTO_INEXISTENTE', bloqueia: true })] }]);
    // A crítica enquanto digita, sem gravar.
    const critica = await post('/api/atendimento/procedimentos/critica', tk.medica, { atendimentoId: e.id, procedimentos: [{ codigo: '0999999999', quantidade: 1 }], cid: 'I10' });
    expect(critica.status, JSON.stringify(critica.body)).toBe(200);
    expect((critica.body as RespostaCritica).bloqueado).toBe(true);

    expect((await alterar([{ codigo: '0301100039', quantidade: 1 }])).body).toMatchObject({ bloqueado: false });
    const assinada = await assinar(notaId, tk.medica);
    expect(assinada.status, JSON.stringify(assinada.body)).toBe(200);
    const inicio = (await db.encounter.findUniqueOrThrow({ where: { id: e.id } })).startedAt;
    const comp = competencia(inicio, tenant.timeZone);
    expect(await producao(notaId)).toEqual([
      { procedureCode: '0301010072', instrument: 'BPA_I', cbo: '225125', cid: 'I10', quantity: 1, origin: 'REGISTRO', professionalId: id.medica, competencia: comp, encounterId: e.id },
      { procedureCode: '0301100039', instrument: 'BPA_C', cbo: '225125', cid: 'I10', quantity: 1, origin: 'REGISTRO', professionalId: id.medica, competencia: comp, encounterId: e.id },
    ]);
    expect(erro(await alterar([{ codigo: '0301100039', quantidade: 2 }]))).toEqual([422, 'REGISTRO_ASSINADO']);
    const painel = (await t.http().get(`/api/atendimento/encounters/${e.id}`).set(auth(tk.medica))).body as PainelAtendimento;
    expect(painel.registros).toMatchObject([{ id: notaId, situacao: 'ASSINADO', procedimentos: [{ codigo: '0301100039', lancado: true }] }]);
    // Encerrado com o registro assinado: realizado (o banco).
    expect((await encerrar(e.id, tk.medica, 'ALTA')).status).toBe(200);
    const depois = (await t.http().get(`/api/atendimento/encounters/${e.id}`).set(auth(tk.medica))).body as PainelAtendimento;
    expect(depois).toMatchObject({ situacao: 'ENCERRADO', exibida: 'REALIZADO', desfecho: 'ALTA', encerradoPor: { id: id.medica } });
    expect(depois.realizadoEm).not.toBeNull();

    // Na urgência, a consulta automática é o atendimento de urgência.
    const u = await atendimento('Rosa Urgencia Clinico Teste', 'URGENCIA');
    await iniciar(u.id, tk.medica);
    const nu = await nota(u.id, tk.medica, SOAP);
    expect((await assinar(nu.body.id, tk.medica)).status).toBe(200);
    expect((await producao(nu.body.id)).map((p) => [p.procedureCode, p.origin])).toEqual([['0301060061', 'REGISTRO']]);
  });

  it('documentos: a lista, o comprovante e o atestado em PDF com o sha256 na trilha; o que não existe ou não é de quem imprime', async () => {
    const e = await atendimento('Sonia Documentos Clinico Teste');
    await iniciar(e.id, tk.medica);
    await exames(e.id, tk.medica);
    const imprimir = (corpo: object, token = tk.medica) => t.http().post(`/api/atendimento/encounters/${e.id}/documentos`).set(auth(token)).send(corpo).buffer(true).parse(binario);
    const listar = async (token = tk.medica) => {
      const r = await t.http().get(`/api/atendimento/encounters/${e.id}/documentos`).set(auth(token));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body as DocumentosDoAtendimento;
    };
    expect((await listar()).disponiveis.map((d) => [d.tipo, d.disponivel])).toEqual([
      ['PEDIDO_EXAME', true],
      ['COMPROVANTE', true],
    ]);
    const comprovante = await imprimir({ tipo: 'COMPROVANTE', acompanhante: 'Acompanhante Inventado Teste' });
    expect(comprovante.status).toBe(200);
    expect(comprovante.headers['content-type']).toContain('application/pdf');
    const pdf = comprovante.body as Buffer;
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const sha256 = createHash('sha256').update(pdf).digest('hex');
    expect(comprovante.headers['x-documento-sha256']).toBe(sha256);
    expect(await db.auditEntry.count({ where: { action: 'documento.imprimir', entityType: 'Documento', entityId: `${e.id}:COMPROVANTE::${sha256}` } })).toBe(1);
    expect((await listar()).impressos).toMatchObject([{ tipo: 'COMPROVANTE', referenciaId: null, sha256, por: { id: id.medica } }]);
    expect((await imprimir({ tipo: 'PEDIDO_EXAME' })).status).toBe(200);
    // O atestado: o do registro emitido; o inexistente responde 422.
    expect(erro(await post(`/api/atendimento/encounters/${e.id}/documentos`, tk.medica, { tipo: 'ATESTADO', registroId: randomUUID() }))).toEqual([422, 'DOCUMENTO_INDISPONIVEL']);
    const atestado = await post(`/api/clinical/encounters/${e.id}/certificate`, tk.medica, { days: 2, includeCid: false });
    expect(atestado.status, JSON.stringify(atestado.body)).toBe(201);
    const pdfAtestado = await imprimir({ tipo: 'ATESTADO', registroId: atestado.body.noteId });
    expect(pdfAtestado.status).toBe(200);
    expect(pdfAtestado.headers['x-documento-sha256']).toBe(
      createHash('sha256')
        .update(pdfAtestado.body as Buffer)
        .digest('hex'),
    );
    // A recepção imprime o comprovante, não o atestado; o formato errado responde 400.
    expect((await imprimir({ tipo: 'COMPROVANTE' }, tk.recepcao)).status).toBe(200);
    expect(erro(await post(`/api/atendimento/encounters/${e.id}/documentos`, tk.recepcao, { tipo: 'ATESTADO', registroId: atestado.body.noteId }))).toEqual([422, 'DOCUMENTO_INDISPONIVEL']);
    expect(erro(await post(`/api/atendimento/encounters/${e.id}/documentos`, tk.medica, { tipo: 'GUIA' }))).toEqual([400, 'VALIDACAO']);
    // O atendimento cancelado não imprime nada.
    const c = await atendimento('Tereza Cancelada Clinico Teste');
    expect((await post(`/api/atendimento/encounters/${c.id}/cancelar`, tk.recepcao, { motivo: 'Aberto por engano' })).status).toBe(200);
    expect(erro(await post(`/api/atendimento/encounters/${c.id}/documentos`, tk.recepcao, { tipo: 'COMPROVANTE' }))).toEqual([422, 'DOCUMENTO_INDISPONIVEL']);
  });

  it('documentos: quem não lê o prontuário (a recepção) vê só o que imprime; o nome do exame e o controlado da receita ficam com quem atende', async () => {
    const e = await atendimento('Lauro Documentos Recepcao Clinico Teste', 'URGENCIA');
    expect((await iniciar(e.id, tk.medica)).status).toBe(200);
    const exame = await post(`/api/clinical/encounters/${e.id}/exams`, tk.medica, { items: [{ sigtapCode: '0202030300', name: 'Pesquisa de anticorpos anti-HIV-1 + HIV-2 (Elisa)' }] });
    expect(exame.status, JSON.stringify(exame.body)).toBe(201);
    const diazepam = await db.product.findFirstOrThrow({ where: { description: { startsWith: 'Diazepam' } }, select: { id: true, description: true } });
    const receita = await post(`/api/clinical/encounters/${e.id}/prescriptions`, tk.medica, {
      items: [
        { productId: diazepam.id, description: diazepam.description, dose: 1, doseUnit: 'CP', route: 'ORAL', frequencyHours: 24, durationDays: 10, quantity: 10 },
        { description: 'Dipirona 500 mg comprimido', dose: 1, doseUnit: 'CP', route: 'ORAL', frequencyHours: 6, durationDays: 3, quantity: 12 },
      ],
    });
    expect(receita.status, JSON.stringify(receita.body)).toBe(201);
    const listar = async (token: string) => {
      const r = await t.http().get(`/api/atendimento/encounters/${e.id}/documentos`).set(auth(token));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body as DocumentosDoAtendimento;
    };
    const imprimir = (corpo: object, token: string) => t.http().post(`/api/atendimento/encounters/${e.id}/documentos`).set(auth(token)).send(corpo).buffer(true).parse(binario);
    // A médica vê tudo: a receita (o controlado fora dela, com o nome), o pedido com o nome do exame e o comprovante.
    const daMedica = await listar(tk.medica);
    expect(daMedica.disponiveis.map((d) => d.tipo)).toEqual(['RECEITA', 'PEDIDO_EXAME', 'COMPROVANTE']);
    expect(daMedica.disponiveis[0]!.itensFora).toEqual([expect.stringMatching(/^Diazepam.*\(lista B1\)$/)]);
    expect(daMedica.disponiveis[1]!.descricao).toContain('anti-HIV');
    expect((await imprimir({ tipo: 'PEDIDO_EXAME' }, tk.medica)).status).toBe(200);
    expect((await imprimir({ tipo: 'COMPROVANTE' }, tk.recepcao)).status).toBe(200);
    // A recepção (fila.emitir, sem o prontuário, 403 no painel) vê só o comprovante e, das impressões, só as do comprovante.
    expect((await t.http().get(`/api/atendimento/encounters/${e.id}`).set(auth(tk.recepcao))).status).toBe(403);
    const daRecepcao = await listar(tk.recepcao);
    expect(daRecepcao.disponiveis.map((d) => [d.tipo, d.disponivel])).toEqual([['COMPROVANTE', true]]);
    expect(daRecepcao.impressos.map((d) => d.tipo)).toEqual(['COMPROVANTE']);
    const texto = JSON.stringify(daRecepcao);
    expect(texto).not.toMatch(/anti-HIV/i);
    expect(texto).not.toMatch(/Diazepam/i);
    expect(texto).not.toMatch(/Dipirona|Prescrita em/i);
    // Quem atende continua vendo as duas impressões.
    expect((await listar(tk.medica)).impressos.map((d) => d.tipo).sort()).toEqual(['COMPROVANTE', 'PEDIDO_EXAME']);
  });

  it('SIGTAP: busca por código e por palavra, sem acento, com a compatibilidade do CBO da sessão', async () => {
    const buscar = async (q: string, token = tk.medica) => {
      const r = await t.http().get('/api/atendimento/sigtap').query({ q }).set(auth(token));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body as RespostaSigtap;
    };
    const porCodigo = await buscar('0301010');
    expect(porCodigo.tabelaCarregada).toBe(true);
    expect(porCodigo.itens.find((i) => i.codigo === '0301010072')).toMatchObject({ instrumento: 'BPA_I', compativelComCbo: true, quantidadeMaxima: 1 });
    expect((await buscar('afericao pressao')).itens.map((i) => i.codigo)).toEqual(['0301100039']);
    expect((await buscar('0301010072', tk.enfermeiro)).itens[0]).toMatchObject({ codigo: '0301010072', compativelComCbo: false });
    expect((await t.http().get('/api/atendimento/sigtap').query({ q: 'consulta' }).set(auth(tk.recepcao))).status).toBe(403);
  });

  it('CID-10: sem a tabela a busca volta vazia; a carga do zip do DATASUS (cru e em JSON), a repetição, a situação e a busca sem acento e por sexo', async () => {
    const buscar = async (q: string, sexo?: 'M' | 'F') => {
      const r = await t
        .http()
        .get('/api/atendimento/cid')
        .query({ q, ...(sexo ? { sexo } : {}) })
        .set(auth(tk.medica));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body as RespostaCid;
    };
    const situacao = async () => {
      const r = await t.http().get('/api/atendimento/cid/situacao').set(auth(tk.gestora));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body as SituacaoTabelaCid;
    };
    expect(await buscar('J18')).toEqual({ itens: [], tabelaCarregada: false });
    expect(await situacao()).toMatchObject({ carregada: false, categorias: 0, subcategorias: 0, carregadaEm: null, arquivo: null, sha256: null });

    const zip = cidZip(CATEGORIAS, SUBCATEGORIAS);
    const sha = createHash('sha256').update(zip).digest('hex');
    const cru = (corpo: Buffer, token = tk.gestora) =>
      t.http().post('/api/atendimento/cid/carga').set(auth(token)).set('Content-Type', 'application/zip').set('Content-Disposition', 'attachment; filename="CID10CSV.ZIP"').send(corpo);
    expect((await cru(zip, tk.medica)).status).toBe(403);
    const r1 = await cru(zip);
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    expect(r1.body as ResultadoCargaCid).toEqual({ categorias: 4, subcategorias: 4, novas: 8, alteradas: 0, removidas: 0, sha256: sha });
    expect(await db.auditEntry.count({ where: { action: 'cid10.carregar', entityType: 'Cid10', entityId: `${sha}:CID10CSV.ZIP` } })).toBe(1);
    expect(await situacao()).toMatchObject({ carregada: true, categorias: 4, subcategorias: 4, arquivo: 'CID10CSV.ZIP', sha256: sha, carregadaPor: { id: id.gestora } });
    // Repetir o mesmo arquivo não muda nada.
    expect((await cru(zip)).body).toMatchObject({ novas: 0, alteradas: 0, removidas: 0 });

    // A busca: por código (com ou sem ponto), pelas palavras sem acento e sem os códigos do outro sexo.
    expect((await buscar('j18.9')).itens).toEqual([{ codigo: 'J189', exibicao: 'J18.9', descricao: 'Pneumonia não especificada', categoria: false, sexo: null }]);
    expect((await buscar('J18')).itens.map((i) => i.codigo)).toEqual(['J18', 'J189']);
    expect((await buscar('colera vibrio')).itens.map((i) => i.codigo)).toEqual(['A000']);
    expect((await buscar('pneumonia')).itens.map((i) => i.codigo)).toEqual(['J18', 'J189']);
    expect((await buscar('orquite', 'M')).itens.map((i) => [i.codigo, i.sexo])).toEqual([
      ['N45', 'M'],
      ['N450', 'M'],
    ]);
    expect((await buscar('orquite', 'F')).itens).toEqual([]);
    expect((await buscar('parto', 'F')).itens.map((i) => [i.codigo, i.sexo])).toEqual([
      ['O80', 'F'],
      ['O800', 'F'],
    ]);

    // Em JSON, com o nome: sai o que não veio e muda o que mudou.
    const segundo = cidZip(
      CATEGORIAS.filter((l) => !l.startsWith('A00')),
      SUBCATEGORIAS.filter((l) => !l.startsWith('A000')).map((l) => (l.startsWith('J189') ? l.replace('J18.9 Pneumonia NE', 'J18.9 Pneumonia nao especificada') : l)),
    );
    const r2 = await post('/api/atendimento/cid/carga', tk.gestora, { fileBase64: segundo.toString('base64'), arquivo: 'C:\\Downloads\\CID10CSV-2.ZIP' });
    expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    expect(r2.body).toMatchObject({ categorias: 3, subcategorias: 3, novas: 0, alteradas: 1, removidas: 2 });
    expect(await situacao()).toMatchObject({ categorias: 3, subcategorias: 3, arquivo: 'CID10CSV-2.ZIP' });
    expect((await buscar('colera')).itens).toEqual([]);

    // O arquivo que não é a CID-10 do DATASUS: nada muda.
    const semSub = zipar({ 'CID-10-CATEGORIAS.CSV': CATEGORIAS.join('\r\n') });
    const r3 = await cru(semSub);
    expect(erro(r3)).toEqual([422, 'CARGA_CID_INVALIDA']);
    expect(r3.body.message).toContain('CID-10-SUBCATEGORIAS.CSV');
    const codigoRuim = cidZip(CATEGORIAS, [...SUBCATEGORIAS, 'J18X;;;;Linha quebrada;;;;']);
    expect(erro(await cru(codigoRuim))).toEqual([422, 'CARGA_CID_INVALIDA']);
    expect(erro(await cru(Buffer.from('isto nao e um zip, so texto puro para o teste')))).toEqual([422, 'CARGA_CID_INVALIDA']);
    expect(erro(await post('/api/atendimento/cid/carga', tk.gestora, { arquivo: 'x' }))).toEqual([400, 'VALIDACAO']);
    expect((await situacao()).categorias).toBe(3);
  });
});
