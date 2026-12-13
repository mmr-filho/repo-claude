import { randomUUID } from 'node:crypto';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import {
  cnsFromBase,
  completeCpf,
  instanteLocal,
  localDateString,
  roleHasPermission,
  ROTAS_ALTERADAS,
  ROTAS_ATENDIMENTO,
  ROTAS_DA_SESSAO_DO_ACADEMICO,
  type DetalheAgenda,
  type DetalheAgendamento,
  type Role,
  type TurnoDaGrade,
} from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MSG_ACADEMICO_FORA } from '../src/core/academico';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * As permissões por papel em cada rota da etapa API-ATENDIMENTO (as 24 novas e as que mudam) e o escopo da unidade
 * (docs/ATENDIMENTO.md, seções 5 e 6): cada papel da demonstração chama cada rota; quem não tem nenhuma das permissões
 * recebe 403 da guarda, o acadêmico só passa nas rotas com @PermiteAcademico, e quem tem a permissão passa da guarda (o
 * serviço responde o resto). Depois, as rotas com id chamadas da UPA com o atendimento, o agendamento, o registro e a
 * lotação da UBS: 404 em todas, sem mudar nada; e a leitura clínica do atendimento só com os campos da ficha que a tela usa.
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
const endereco = { cep: '77405070', street: 'Rua das Permissões', number: '50', district: 'Setor Oeste', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

/** Os papéis da demonstração na UBS Centro (a chave do profissional e o papel da lotação). */
const PAPEIS: readonly { chave: string; papel: Role }[] = [
  { chave: 'recepcao', papel: 'RECEPCAO' },
  { chave: 'gestora', papel: 'GESTOR' },
  { chave: 'medica', papel: 'MEDICO' },
  { chave: 'enfermeiro', papel: 'ENFERMAGEM' },
  { chave: 'academica', papel: 'ACADEMICO' },
  { chave: 'social', papel: 'SERVICO_SOCIAL' },
  { chave: 'faturamento', papel: 'FATURAMENTO' },
  { chave: 'acs', papel: 'ACS' },
];

/** A rota recusada pela guarda: o acadêmico fora das rotas dele, ou o papel sem nenhuma das permissões. */
function recusaDaGuarda(r: Resposta): 'ACADEMICO' | 'PERMISSAO' | null {
  if (r.status !== 403 || r.body?.code !== 'PROIBIDO') return null;
  if (r.body.message === MSG_ACADEMICO_FORA) return 'ACADEMICO';
  return /não tem permissão para esta ação/.test(String(r.body.message)) ? 'PERMISSAO' : null;
}

describe.runIf(enabled)('atendimento: permissões por papel em cada rota e o escopo da unidade (API-ATENDIMENTO)', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  const tk: Record<string, string> = {};
  const upa = { recepcao: '', medica: '', gestora: '', academica: '' };
  const id = { medica: '', academica: '', ubs: '', upa: '' };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  beforeAll(async () => {
    t = await startTestApp('atendpermissoes');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['medica', 'academica'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
    // O estágio da acadêmica também na UPA (para chamar da outra unidade as rotas dela).
    await db.userAssignment.create({ data: { userId: id.academica, unitId: id.upa, role: 'ACADEMICO', cbo: '225125' } });
    for (const p of PAPEIS) tk[p.papel] = await t.login(p.chave, 'UBS Centro', p.papel);
    upa.recepcao = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    upa.medica = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    upa.gestora = await t.login('gestora', 'UPA 24h Norte', 'GESTOR');
    upa.academica = await t.login('academica', 'UPA 24h Norte', 'ACADEMICO');
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  const chamar = (metodo: string, caminho: string, token: string, corpo?: object) => {
    const url = `/api${caminho}`;
    const h = t.http();
    const req = metodo === 'GET' ? h.get(url) : metodo === 'POST' ? h.post(url) : metodo === 'PATCH' ? h.patch(url) : h.delete(url);
    req.set(auth(token));
    return corpo === undefined || metodo === 'GET' || metodo === 'DELETE' ? req : req.send(corpo);
  };

  it('cada papel em cada rota da etapa: a guarda recusa quem não tem a permissão, e o acadêmico fora das rotas dele', async () => {
    const rotas = [...ROTAS_ATENDIMENTO, ...ROTAS_ALTERADAS].filter((r) => r.etapa === 'API-ATENDIMENTO');
    expect(rotas.length).toBe(24 + 15);
    const divergencias: string[] = [];
    for (const rota of rotas) {
      const caminho = rota.caminho.replace(':id', randomUUID());
      for (const { papel } of PAPEIS) {
        const r = await chamar(rota.metodo, caminho, tk[papel]!, {});
        const recusa = recusaDaGuarda(r);
        const esperado = papel === 'ACADEMICO' && !rota.academico ? 'ACADEMICO' : rota.permissoes.some((p) => roleHasPermission(papel, p)) ? null : 'PERMISSAO';
        if (recusa !== esperado) divergencias.push(`${rota.metodo} ${rota.caminho} ${papel}: esperado ${esperado ?? 'passar da guarda'}, veio ${r.status} ${r.body?.code ?? ''} ${r.body?.message ?? ''}`);
      }
    }
    expect(divergencias).toEqual([]);

    // As rotas da sessão do acadêmico passam pela guarda; o resto da API (ex.: pessoas, recepção, agenda), não.
    for (const rota of ROTAS_DA_SESSAO_DO_ACADEMICO) {
      const r = await chamar(rota.metodo, rota.caminho, tk.ACADEMICO!, {});
      expect(recusaDaGuarda(r), `${rota.metodo} ${rota.caminho}`).toBeNull();
    }
    for (const caminho of ['/patients?q=Maria', '/reception/tickets', '/agenda/agendas', '/regulacao/solicitacoes', '/signatures/sign']) {
      const r = await chamar(caminho === '/signatures/sign' ? 'POST' : 'GET', caminho, tk.ACADEMICO!, {});
      expect(recusaDaGuarda(r), caminho).toBe('ACADEMICO');
    }
  });

  it('da outra unidade, as rotas com o atendimento, o agendamento, o registro e a lotação da UBS respondem 404, sem mudar nada; a leitura clínica só com os campos da ficha que a tela usa', async () => {
    // Na UBS: a pessoa, a agenda da médica, a chegada de hoje, o atendimento iniciado e o rascunho do registro.
    const pessoa = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.RECEPCAO!))
      .send({
        name: 'Noemia Escopo Unidade Teste',
        birthDate: '1968-11-02',
        sex: 'F',
        cpf: completeCpf('478800001'),
        cns: cnsFromBase('27880000001'),
        motherName: 'Mae Escopo Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(pessoa.status, JSON.stringify(pessoa.body)).toBe(201);
    const pacienteId = pessoa.body.id as string;
    const agenda = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.GESTOR!))
      .send({ profissionalId: id.medica, cbo: '225125', nome: 'Clínica médica do escopo', horizonteDias: 30, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia('08:00', '12:00') } });
    expect(agenda.status, JSON.stringify(agenda.body)).toBe(201);
    const agendas = t.app.get(AgendasService);
    const relogio = agendas.agora;
    let g: DetalheAgendamento;
    let encontro: string;
    try {
      agendas.agora = () => new Date(instante(hoje, '06:00'));
      const m = await t
        .http()
        .post('/api/agenda/agendamentos')
        .set(auth(tk.RECEPCAO!))
        .send({ agendaId: (agenda.body as DetalheAgenda).id, pacienteId, inicio: instante(hoje, '09:00'), tipo: 'PRIMEIRA_CONSULTA' });
      expect(m.status, JSON.stringify(m.body)).toBe(201);
      g = m.body as DetalheAgendamento;
      agendas.agora = () => new Date(instante(hoje, '08:40'));
      const c = await t.http().post(`/api/agenda/agendamentos/${g.id}/chegada`).set(auth(tk.RECEPCAO!)).send({});
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      encontro = c.body.atendimentoId as string;
    } finally {
      agendas.agora = relogio;
    }
    expect((await t.http().post(`/api/clinical/encounters/${encontro}/start`).set(auth(tk.MEDICO!))).status).toBe(200);
    const nota = await t.http().post(`/api/clinical/encounters/${encontro}/notes`).set(auth(tk.MEDICO!)).send({ kind: 'SOAP', subjective: 'Dor lombar há uma semana' });
    expect(nota.status, JSON.stringify(nota.body)).toBe(201);
    const notaId = nota.body.id as string;
    const lotacao = (await db.userAssignment.findFirstOrThrow({ where: { userId: id.medica, unitId: id.ubs, role: 'MEDICO' } })).id;
    const antes = {
      atendimento: await db.encounter.findUniqueOrThrow({ where: { id: encontro } }),
      registro: await db.clinicalNote.findUniqueOrThrow({ where: { id: notaId } }),
      agendamento: await db.appointment.findUniqueOrThrow({ where: { id: g.id } }),
      lotacao: await db.userAssignment.findUniqueOrThrow({ where: { id: lotacao } }),
      exames: await db.examRequest.count(),
      prescricoes: await db.prescription.count(),
    };

    const motivo = { motivo: 'Chamada da unidade errada' };
    const chamadas: [string, string, string, object?][] = [
      ['GET', `/atendimento/encounters/${encontro}`, upa.medica],
      ['POST', `/atendimento/encounters/${encontro}/cancelar`, upa.recepcao, motivo],
      ['POST', `/atendimento/agendamentos/${g.id}/desfazer-chegada`, upa.recepcao, motivo],
      ['POST', `/atendimento/agendamentos/${g.id}/chegada-tardia`, upa.recepcao, motivo],
      ['PATCH', `/atendimento/notes/${notaId}/procedimentos`, upa.medica, { procedimentos: [{ codigo: '0301100039', quantidade: 1 }] }],
      ['POST', '/atendimento/procedimentos/critica', upa.medica, { atendimentoId: encontro, procedimentos: [{ codigo: '0301100039', quantidade: 1 }] }],
      ['GET', `/atendimento/encounters/${encontro}/documentos`, upa.medica],
      ['POST', `/atendimento/encounters/${encontro}/documentos`, upa.medica, { tipo: 'COMPROVANTE' }],
      ['GET', `/atendimento/preceptores?atendimentoId=${encontro}`, upa.medica],
      ['POST', `/atendimento/encounters/${encontro}/academico`, upa.academica, { preceptorId: id.medica }],
      ['POST', `/atendimento/encounters/${encontro}/preceptor`, upa.gestora, { preceptorId: id.medica, motivo: 'Troca pedida da unidade errada' }],
      ['POST', `/atendimento/notes/${notaId}/enviar`, upa.academica],
      ['POST', `/atendimento/notes/${notaId}/devolver`, upa.medica, { comentario: 'Complete o exame físico' }],
      ['POST', `/atendimento/notes/${notaId}/validar`, upa.medica, {}],
      ['PATCH', `/atendimento/preceptoria/lotacoes/${lotacao}`, upa.gestora, { preceptor: false }],
      ['POST', `/agenda/agendamentos/${g.id}/chegada`, upa.recepcao, {}],
      ['GET', `/clinical/encounters/${encontro}`, upa.medica],
      ['POST', `/clinical/encounters/${encontro}/start`, upa.medica, {}],
      ['POST', `/clinical/encounters/${encontro}/notes`, upa.medica, { kind: 'SOAP', subjective: 'Escrito da unidade errada' }],
      ['PATCH', `/clinical/notes/${notaId}`, upa.medica, { plan: 'Plano escrito da unidade errada' }],
      ['DELETE', `/clinical/notes/${notaId}`, upa.medica],
      ['POST', `/clinical/notes/${notaId}/sign`, upa.medica, {}],
      ['POST', `/clinical/encounters/${encontro}/close`, upa.medica, { outcome: 'ALTA' }],
      ['POST', `/clinical/encounters/${encontro}/certificate`, upa.medica, { days: 1, includeCid: false }],
      ['POST', `/clinical/encounters/${encontro}/prescriptions`, upa.medica, { items: [{ description: 'Dipirona 500 mg', dose: 1, doseUnit: 'CP' }] }],
      ['POST', `/clinical/encounters/${encontro}/exams`, upa.medica, { items: [{ sigtapCode: '0202020380', name: 'Hemograma completo' }] }],
      ['POST', `/clinical/encounters/${encontro}/protocol-exams`, upa.medica, { system: 'CID10', code: 'I10' }],
      ['POST', '/reception/check-in', upa.recepcao, { patientId: pacienteId, kind: 'AMBULATORIAL', agendamentoId: g.id }],
    ];
    const respostas: string[] = [];
    for (const [metodo, caminho, token, corpo] of chamadas) {
      const r = await chamar(metodo, caminho, token, corpo);
      respostas.push(`${metodo} ${caminho.replace(/[0-9a-f-]{36}/g, ':id')} ${r.status}${r.status === 404 ? '' : ` ${r.body?.code ?? ''}`}`);
    }
    // O acolhimento com o agendamento de outra unidade recusa como o da entrega 2 (o escolhido não é "desta pessoa, de
    // hoje, nesta unidade"), sem dizer nada do agendamento.
    const esperado = (caminho: string) => (caminho === '/reception/check-in' ? '409 SITUACAO_NAO_PERMITE' : '404');
    expect(respostas).toEqual(chamadas.map(([metodo, caminho]) => `${metodo} ${caminho.replace(/[0-9a-f-]{36}/g, ':id')} ${esperado(caminho)}`));

    // Nada mudou na UBS.
    expect(await db.encounter.findUniqueOrThrow({ where: { id: encontro } })).toEqual(antes.atendimento);
    expect(await db.clinicalNote.findUniqueOrThrow({ where: { id: notaId } })).toEqual(antes.registro);
    expect(await db.appointment.findUniqueOrThrow({ where: { id: g.id } })).toEqual(antes.agendamento);
    expect(await db.userAssignment.findUniqueOrThrow({ where: { id: lotacao } })).toEqual(antes.lotacao);
    expect(await db.examRequest.count()).toBe(antes.exames);
    expect(await db.prescription.count()).toBe(antes.prescricoes);
    expect(await db.encounter.count({ where: { patientId: pacienteId } })).toBe(1);

    // A leitura clínica na UBS: a pessoa só com os campos que a tela do atendimento usa (sem filiação, contatos, endereço).
    const clinico = await t.http().get(`/api/clinical/encounters/${encontro}`).set(auth(tk.MEDICO!));
    expect(clinico.status, JSON.stringify(clinico.body)).toBe(200);
    expect(Object.keys(clinico.body.patient).sort()).toEqual(['age', 'allergies', 'birthDate', 'cns', 'conditions', 'cpf', 'id', 'name', 'sex', 'socialName']);
    expect(clinico.body).toMatchObject({ code: antes.atendimento.code, realizedAt: null, academicId: null, cancelReason: null, lateEntryReason: null });
  });
});
