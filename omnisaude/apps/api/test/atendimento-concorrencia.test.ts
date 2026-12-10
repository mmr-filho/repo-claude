import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { cnsFromBase, completeCpf, instanteLocal, localDateString, type DetalheAgenda, type DetalheAgendamento, type TurnoDaGrade } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * Pedidos simultâneos de verdade (Promise.all: cada requisição na sua conexão do pool), docs/ATENDIMENTO.md, seção 5.8:
 * a chegada e o acolhimento da mesma pessoa abrem um atendimento só; duas chegadas da mesma pessoa não ligam o mesmo
 * avulso; a validação e o encerramento juntos deixam o realizado; dois preceptores ao mesmo tempo (a validação de um e a
 * troca para o outro) dão uma validação e uma produção só; o pedido de exame e a prescrição que chegam durante o
 * cancelamento não ficam no cancelado. Cada corrida se repete com pessoas novas: a ordem entre os pedidos varia, e as
 * conferências valem para qualquer ordem.
 */
const enabled = await pgAvailable();

type Turno = Omit<TurnoDaGrade, 'id'>;
type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;
const COTAS_LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const todoDia = (inicio: string, fim: string): Turno[] =>
  [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, inicio, fim, modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario: 1, fichas: null, cotas: COTAS_LIVRES, reservas: [] }));
const endereco = { cep: '77405070', street: 'Rua da Concorrência', number: '60', district: 'Setor Leste', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const SOAP = { kind: 'SOAP', subjective: 'Febre há dois dias', objective: 'Orofaringe hiperemiada', assessment: 'Faringite aguda', codes: [{ system: 'CID10', code: 'J02.9' }] };
const VEZES = 4;

describe.runIf(enabled)('atendimento: pedidos simultâneos (API-ATENDIMENTO)', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  const tk = { recepcao: '', gestora: '', medica: '', academica: '', recepcaoUpa: '', medicaUpa: '', cardiologistaUpa: '', gestoraUpa: '', academicaUpa: '' };
  const id = { medica: '', social: '', academica: '', cardiologista: '', ubs: '', upa: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  beforeAll(async () => {
    t = await startTestApp('atendconcorrencia');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['medica', 'social', 'academica', 'cardiologista'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
    // Na UPA: a acadêmica em estágio, a médica e o cardiologista preceptores (da mesma profissão).
    await db.userAssignment.create({ data: { userId: id.academica, unitId: id.upa, role: 'ACADEMICO', cbo: '225125' } });
    await db.userAssignment.create({ data: { userId: id.cardiologista, unitId: id.upa, role: 'MEDICO', cbo: '225120', preceptor: true } });
    await db.userAssignment.updateMany({ where: { userId: id.medica, unitId: id.upa, role: 'MEDICO' }, data: { preceptor: true } });
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    tk.academica = await t.login('academica', 'UBS Centro', 'ACADEMICO');
    tk.recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    tk.medicaUpa = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    tk.cardiologistaUpa = await t.login('cardiologista', 'UPA 24h Norte', 'MEDICO');
    tk.gestoraUpa = await t.login('gestora', 'UPA 24h Norte', 'GESTOR');
    tk.academicaUpa = await t.login('academica', 'UPA 24h Norte', 'ACADEMICO');
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  async function pessoa(nome: string) {
    seq++;
    const r = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: nome,
        birthDate: '1982-05-21',
        sex: 'M',
        cpf: completeCpf(`4789${String(seq).padStart(5, '0')}`),
        cns: cnsFromBase(`2789${String(seq).padStart(7, '0')}`),
        motherName: 'Mae Concorrencia Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  async function criarAgenda(nome: string, profissionalId: string, cbo: string) {
    const r = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId, cbo, nome, horizonteDias: 30, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia('08:00', '18:00') } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgenda;
  }

  /** Troca o relógio da agenda e do atendimento (AgendasService.agora) enquanto `fn` roda. */
  async function comRelogio<T>(quando: string, fn: () => Promise<T>): Promise<T> {
    const agendas = t.app.get(AgendasService);
    const antes = agendas.agora;
    const fixo = new Date(quando).getTime();
    agendas.agora = () => new Date(fixo);
    try {
      return await fn();
    } finally {
      agendas.agora = antes;
    }
  }

  async function marcado(agendaId: string, pacienteId: string, hora: string) {
    return comRelogio(instante(hoje, '06:00'), async () => {
      const r = await t
        .http()
        .post('/api/agenda/agendamentos')
        .set(auth(tk.recepcao))
        .send({ agendaId, pacienteId, inicio: instante(hoje, hora), tipo: 'PRIMEIRA_CONSULTA' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body as DetalheAgendamento;
    });
  }

  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const chegada = (agendamentoId: string) => post(`/api/agenda/agendamentos/${agendamentoId}/chegada`, tk.recepcao);
  const acolher = (pacienteId: string, token = tk.recepcao, kind = 'AMBULATORIAL') => post('/api/reception/check-in', token, { patientId: pacienteId, kind, semAgendamento: true });
  const erro = (r: Resposta) => [r.status, r.body?.code];
  const naoCancelados = (pacienteId: string) => db.encounter.findMany({ where: { patientId: pacienteId, status: { not: 'CANCELADO' } }, select: { id: true, appointmentId: true } });
  const horario = (n: number) => `${String(8 + Math.floor(n / 2)).padStart(2, '0')}:${n % 2 ? '30' : '00'}`;

  it('a chegada e o acolhimento sem agendamento da mesma pessoa ao mesmo tempo abrem um atendimento só, ligado ao agendamento', async () => {
    const ag = await criarAgenda('Clínica médica da chegada simultânea', id.medica, '225125');
    for (let n = 0; n < VEZES; n++) {
      const p = await pessoa(`Antonio Chegada Simultanea ${n} Teste`);
      const g = await marcado(ag.id, p, horario(n));
      const [c, a] = await comRelogio(instante(hoje, '07:30'), () => Promise.all([chegada(g.id), acolher(p)]));
      // A chegada sempre registra: abre, ou liga o avulso que o acolhimento abriu antes; o acolhimento depois dela recusa.
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      if (a.status === 201) expect(c.body.atendimentoId).toBe(a.body.id);
      else expect(erro(a)).toEqual([409, 'ATENDIMENTO_ABERTO']);
      expect(await naoCancelados(p)).toEqual([{ id: c.body.atendimentoId, appointmentId: g.id }]);
      expect((await db.appointment.findUniqueOrThrow({ where: { id: g.id } })).status).toBe('ATENDIDO');
    }
  });

  it('duas chegadas da mesma pessoa (duas agendas no dia) ao mesmo tempo: o avulso de hoje é ligado a uma só, e cada agendamento fica com o seu atendimento', async () => {
    const agMedica = await criarAgenda('Clínica médica das duas chegadas', id.medica, '225125');
    const agSocial = await criarAgenda('Serviço social das duas chegadas', id.social, '251605');
    for (let n = 0; n < VEZES; n++) {
      const p = await pessoa(`Bento Duas Chegadas ${n} Teste`);
      const g1 = await marcado(agMedica.id, p, horario(n));
      const g2 = await marcado(agSocial.id, p, horario(n + 1));
      const avulso = await comRelogio(instante(hoje, '07:00'), () => acolher(p));
      expect(avulso.status, JSON.stringify(avulso.body)).toBe(201);
      const [r1, r2] = await comRelogio(instante(hoje, '07:30'), () => Promise.all([chegada(g1.id), chegada(g2.id)]));
      expect([r1.status, r2.status], JSON.stringify([r1.body, r2.body])).toEqual([200, 200]);
      expect(r1.body.atendimentoId).not.toBe(r2.body.atendimentoId);
      expect([r1.body.atendimentoId, r2.body.atendimentoId].filter((x) => x === avulso.body.id)).toHaveLength(1);
      const e1 = await db.encounter.findUniqueOrThrow({ where: { appointmentId: g1.id }, select: { id: true } });
      const e2 = await db.encounter.findUniqueOrThrow({ where: { appointmentId: g2.id }, select: { id: true } });
      expect([e1.id, e2.id]).toEqual([r1.body.atendimentoId, r2.body.atendimentoId]);
      expect((await naoCancelados(p)).length).toBe(2);
      expect((await db.appointment.findMany({ where: { id: { in: [g1.id, g2.id] } }, select: { status: true } })).map((x) => x.status)).toEqual(['ATENDIDO', 'ATENDIDO']);
    }
  });

  it('a validação do preceptor e o encerramento pelo acadêmico ao mesmo tempo: encerrado, validado e realizado, em qualquer ordem', async () => {
    for (let n = 0; n < VEZES; n++) {
      const p = await pessoa(`Caio Validacao Simultanea ${n} Teste`);
      const e = (await acolher(p)).body.id as string;
      expect((await post(`/api/atendimento/encounters/${e}/academico`, tk.academica, { preceptorId: id.medica })).status).toBe(200);
      const nota = await post(`/api/clinical/encounters/${e}/notes`, tk.academica, SOAP);
      expect(nota.status, JSON.stringify(nota.body)).toBe(201);
      expect((await post(`/api/atendimento/notes/${nota.body.id}/enviar`, tk.academica)).status).toBe(200);
      const [fim, validado] = await Promise.all([post(`/api/clinical/encounters/${e}/close`, tk.academica, { outcome: 'ALTA' }), post(`/api/atendimento/notes/${nota.body.id}/validar`, tk.medica)]);
      expect([fim.status, validado.status], JSON.stringify([fim.body, validado.body])).toEqual([200, 200]);
      const enc = await db.encounter.findUniqueOrThrow({ where: { id: e } });
      const registro = await db.clinicalNote.findUniqueOrThrow({ where: { id: nota.body.id } });
      expect(enc).toMatchObject({ status: 'ENCERRADO', endedBy: id.academica });
      expect(registro).toMatchObject({ status: 'ASSINADO', validatedBy: id.medica, authorId: id.medica, academicId: id.academica });
      // O realizado: a data mais tarde entre o encerramento e a assinatura da validação.
      expect(enc.realizedAt).toEqual(new Date(Math.max(enc.endedAt!.getTime(), registro.signedAt!.getTime())));
    }
  });

  it('dois preceptores ao mesmo tempo (a validação de um e a troca para o outro, que valida): uma validação e uma produção só, em nome de quem validou', async () => {
    const motivo = 'A preceptora foi chamada para a sala vermelha';
    for (let n = 0; n < VEZES; n++) {
      const p = await pessoa(`Davi Dois Preceptores ${n} Teste`);
      const e = (await acolher(p, tk.recepcaoUpa)).body.id as string;
      expect((await post(`/api/atendimento/encounters/${e}/academico`, tk.academicaUpa, { preceptorId: id.medica })).status).toBe(200);
      const nota = await post(`/api/clinical/encounters/${e}/notes`, tk.academicaUpa, { ...SOAP, data: { procedimentos: [{ codigo: '0301100039', quantidade: 2 }] } });
      expect(nota.status, JSON.stringify(nota.body)).toBe(201);
      expect((await post(`/api/atendimento/notes/${nota.body.id}/enviar`, tk.academicaUpa)).status).toBe(200);
      const validar = (token: string) => post(`/api/atendimento/notes/${nota.body.id}/validar`, token);
      const [daMedica, outro] = await Promise.all([
        validar(tk.medicaUpa),
        (async () => {
          const troca = await post(`/api/atendimento/encounters/${e}/preceptor`, tk.gestoraUpa, { preceptorId: id.cardiologista, motivo });
          return { troca, validacao: troca.status === 200 ? await validar(tk.cardiologistaUpa) : null };
        })(),
      ]);
      // Uma validação só: a da médica (a troca chega depois e recusa, ou troca e o cardiologista não acha o registro enviado),
      // ou a do cardiologista (a troca chegou antes e a médica não é mais a responsável).
      const validacoes = [daMedica, outro.validacao].filter((r): r is Resposta => !!r && r.status === 200);
      expect(validacoes, JSON.stringify([daMedica.body, outro.troca.body, outro.validacao?.body])).toHaveLength(1);
      if (daMedica.status !== 200) expect(erro(daMedica)).toEqual([403, 'PROIBIDO']);
      if (outro.troca.status !== 200) expect(erro(outro.troca)).toEqual([422, 'TROCA_DE_PRECEPTOR']);
      else if (outro.validacao!.status !== 200) expect(erro(outro.validacao!)).toEqual([409, 'REGISTRO_NAO_ENVIADO']);
      const registro = await db.clinicalNote.findUniqueOrThrow({ where: { id: nota.body.id } });
      const quem = registro.validatedBy!;
      expect([id.medica, id.cardiologista]).toContain(quem);
      expect(registro).toMatchObject({ status: 'ASSINADO', authorId: quem, academicId: id.academica, cbo: quem === id.medica ? '225125' : '225120' });
      const producao = await db.productionRecord.findMany({ where: { encounterId: e }, orderBy: { procedureCode: 'asc' }, select: { procedureCode: true, quantity: true, professionalId: true, cbo: true, noteId: true } });
      const cbo = quem === id.medica ? '225125' : '225120';
      expect(producao).toEqual([
        { procedureCode: '0301010072', quantity: 1, professionalId: quem, cbo, noteId: nota.body.id },
        { procedureCode: '0301100039', quantity: 2, professionalId: quem, cbo, noteId: nota.body.id },
      ]);
      expect(await db.auditEntry.count({ where: { action: 'prontuario.validar', entityId: nota.body.id } })).toBe(1);
    }
  });

  it('o pedido de exame e a prescrição que chegam durante o cancelamento não ficam no atendimento cancelado', async () => {
    for (let n = 0; n < VEZES; n++) {
      const p = await pessoa(`Elias Cancelamento Simultaneo ${n} Teste`);
      const e = (await acolher(p)).body.id as string;
      expect((await post(`/api/clinical/encounters/${e}/start`, tk.medica)).status).toBe(200);
      const [cancelado, exame] = await Promise.all([
        post(`/api/atendimento/encounters/${e}/cancelar`, tk.medica, { motivo: 'Pessoa errada no atendimento' }),
        post(`/api/clinical/encounters/${e}/exams`, tk.medica, { items: [{ sigtapCode: '0202020380', name: 'Hemograma completo' }] }),
      ]);
      // O cancelamento sempre passa (o exame só solicitado não impede); o pedido antes dele é cancelado junto.
      expect(cancelado.status, JSON.stringify(cancelado.body)).toBe(200);
      if (exame.status === 201) expect(cancelado.body.examesCancelados).toBe(1);
      else expect(erro(exame)).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
      expect((await db.encounter.findUniqueOrThrow({ where: { id: e } })).status).toBe('CANCELADO');
      expect(await db.examRequest.count({ where: { encounterId: e, status: { not: 'CANCELADO' } } })).toBe(0);

      // A prescrição: ou ela chega antes (o cancelamento recusa: houve prescrição) ou depois (recusada no cancelado).
      const q = await pessoa(`Fabio Prescricao Simultanea ${n} Teste`);
      const e2 = (await acolher(q)).body.id as string;
      expect((await post(`/api/clinical/encounters/${e2}/start`, tk.medica)).status).toBe(200);
      const [cancelado2, receita] = await Promise.all([
        post(`/api/atendimento/encounters/${e2}/cancelar`, tk.medica, { motivo: 'Pessoa errada no atendimento' }),
        post(`/api/clinical/encounters/${e2}/prescriptions`, tk.medica, { items: [{ description: 'Dipirona 500 mg comprimido', dose: 1, doseUnit: 'CP', frequencyHours: 6, durationDays: 3 }] }),
      ]);
      const situacao = (await db.encounter.findUniqueOrThrow({ where: { id: e2 } })).status;
      const prescricoes = await db.prescription.count({ where: { encounterId: e2 } });
      if (receita.status === 201) {
        expect(erro(cancelado2)).toEqual([422, 'CANCELAMENTO_PRESCRICAO']);
        expect([situacao, prescricoes]).toEqual(['EM_ATENDIMENTO', 1]);
      } else {
        expect(erro(receita)).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
        expect(cancelado2.status).toBe(200);
        expect([situacao, prescricoes]).toEqual(['CANCELADO', 0]);
      }
    }
  });
});
