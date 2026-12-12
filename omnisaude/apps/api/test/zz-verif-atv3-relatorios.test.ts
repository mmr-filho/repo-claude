import { readFileSync, writeFileSync } from 'node:fs';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { cnsFromBase, completeCpf, feriadoNacional, instanteLocal, localDateString, somarDias, type DetalheAgenda, type DetalheAgendamento, type TurnoDaGrade } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * Verificação adversarial da entrega 3 (foco: legado, decisões do usuário e relatórios). Monta pela API, numa unidade
 * que não é UBS (a Policlínica da demonstração, como a UNIRG: o SOAP vai ao BPA-I), um dia com agendados que chegam no
 * lote, que faltam no fechamento, o atendimento sem agendamento, o cancelado, a evasão, o acadêmico validado e o não
 * validado, a data passada (ligando agendamento agendado e agendamento que faltou) e os encaminhamentos interno e
 * externo. Deixa o banco para as consultas do AG07 e do AG09 (consultas-ag-e3.sql) e grava o contexto em JSON.
 */
const enabled = await pgAvailable();
const PASTA = '/tmp/claude-0/s/065726416307/scratchpad/fase1/atendimento/verificar-legado';

type Turno = Omit<TurnoDaGrade, 'id'>;
const COTAS = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const todoDia = (inicio: string, fim: string): Turno[] =>
  [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, inicio, fim, modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario: 1, fichas: null, cotas: COTAS, reservas: [] }));
const endereco = { cep: '77405090', street: 'Rua da Verificação', number: '90', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const POLI = 'Policlínica Municipal';

function diaUtilAntes(de: string) {
  let d = de;
  while (feriadoNacional(d)) d = somarDias(d, -1);
  return d;
}

describe.runIf(enabled)('verificação atv3: o dia sintético para o AG07 e o AG09', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  let d2 = '';
  let d3 = '';
  const tk = { recepcao: '', gestora: '', medica: '', academica: '', enfermeiro: '', cardiologista: '' };
  const id = { poli: '', medica: '', academica: '', enfermeiro: '', recepcao: '', gestora: '', cardiologista: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const patch = (url: string, token: string, corpo: object = {}) => t.http().patch(url).set(auth(token)).send(corpo);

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

  async function ok<T = Record<string, unknown>>(r: Promise<{ status: number; body: unknown }> | { status: number; body: unknown }, status = [200, 201]): Promise<T> {
    const x = await r;
    expect(status, JSON.stringify(x.body)).toContain(x.status);
    return x.body as T;
  }

  async function pessoa(nome: string, sexo: 'F' | 'M' = 'F') {
    seq++;
    const r = await post('/api/patients', tk.recepcao, {
      name: nome,
      birthDate: '1980-05-20',
      sex: sexo,
      cpf: completeCpf(`5793${String(seq).padStart(5, '0')}`),
      cns: cnsFromBase(`2893${String(seq).padStart(7, '0')}`),
      motherName: 'Mae Verificacao Teste',
      address: endereco,
      confirmNotDuplicate: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  async function criarAgenda(nome: string, profissionalId: string, cbo: string, vigenciaDe: string) {
    return ok<DetalheAgenda>(post('/api/agenda/agendas', tk.gestora, { profissionalId, cbo, nome, horizonteDias: 30, grade: { vigenciaDe, vigenciaAte: null, turnos: todoDia('07:00', '18:00') } }));
  }

  async function marcar(agendaId: string, pacienteId: string, data: string, hora: string) {
    return comRelogio(instante(data, '06:00'), () => ok<DetalheAgendamento>(post('/api/agenda/agendamentos', tk.recepcao, { agendaId, pacienteId, inicio: instante(data, hora), tipo: 'PRIMEIRA_CONSULTA' })));
  }

  async function soapAssinado(encounterId: string, token: string) {
    const n = await ok<{ id: string }>(
      post(`/api/clinical/encounters/${encounterId}/notes`, token, {
        kind: 'SOAP',
        subjective: 'Tosse há 3 dias',
        objective: 'Bom estado geral',
        assessment: 'Resfriado comum',
        plan: 'Sintomáticos',
        codes: [{ system: 'CID10', code: 'J00' }],
      }),
    );
    await ok(post(`/api/clinical/notes/${n.id}/sign`, token));
    return n.id;
  }

  beforeAll(async () => {
    t = await startTestApp('zzrel');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    d2 = diaUtilAntes(somarDias(hoje, -2));
    d3 = diaUtilAntes(somarDias(d2, -1));
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['medica', 'academica', 'enfermeiro', 'recepcao', 'gestora', 'cardiologista'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    id.poli = (await db.unit.findFirstOrThrow({ where: { name: POLI } })).id;
    // A Policlínica é a UNIRG do teste (POLICLINICA: o SOAP assinado vai ao BPA-I): as lotações que a demonstração não tem.
    await db.userAssignment.createMany({
      data: [
        { userId: id.recepcao, unitId: id.poli, role: 'RECEPCAO', cbo: '422105' },
        { userId: id.gestora, unitId: id.poli, role: 'GESTOR', cbo: '131205' },
        { userId: id.medica, unitId: id.poli, role: 'MEDICO', cbo: '225125', preceptor: true, council: 'CRM-TO 100003' },
        { userId: id.enfermeiro, unitId: id.poli, role: 'ENFERMAGEM', cbo: '223505', council: 'COREN-TO 100002' },
        { userId: id.academica, unitId: id.poli, role: 'ACADEMICO', cbo: '225125', defaultPreceptorId: id.medica },
      ],
    });
    tk.recepcao = await t.login('recepcao', POLI, 'RECEPCAO');
    tk.gestora = await t.login('gestora', POLI, 'GESTOR');
    tk.medica = await t.login('medica', POLI, 'MEDICO');
    tk.academica = await t.login('academica', POLI, 'ACADEMICO');
    tk.enfermeiro = await t.login('enfermeiro', POLI, 'ENFERMAGEM');
    tk.cardiologista = await t.login('cardiologista', POLI, 'MEDICO');
  }, 180_000);
  afterAll(async () => {
    await t?.close();
  });

  it('monta o dia (hoje), dois dias passados e os encaminhamentos pela API', async () => {
    const clinica = await comRelogio(instante(d3, '05:00'), () => criarAgenda('Clínica médica da verificação', id.medica, '225125', d3));
    const cardio = await comRelogio(instante(d3, '05:00'), () => criarAgenda('Cardiologia da verificação', id.cardiologista, '225120', d3));
    const nomes = {
      a1: 'Alice Realizada Verif',
      a2: 'Bia Evasao Verif',
      a3: 'Cris Academico Sem Validar Verif',
      a4: 'Dora Academico Validado Verif',
      a5: 'Eva Cancelado Verif',
      a6: 'Fabi Faltou Verif',
      a7: 'Gabi Agendamento Cancelado Verif',
      a8: 'Hana Remarcada Verif',
      a9: 'Iris Enfermagem Verif',
      a10: 'Joana Aberto Verif',
      a12: 'Laura Chegada Desfeita Verif',
      s1: 'Mara Sem Agenda Verif',
      s2: 'Nina Sem Agenda Cancelado Verif',
      s3: 'Olga Data Passada Sem Agenda Verif',
      s4: 'Paula Sem Agenda Evasao Verif',
      p1: 'Quiteria Data Passada Agendada Verif',
      p2: 'Rosa Data Passada Faltou Verif',
      p3: 'Sara Faltou Passado Verif',
    };
    const pac: Record<string, string> = {};
    for (const [k, nome] of Object.entries(nomes)) pac[k] = await pessoa(nome);

    // ─── Dias passados: d3 (sem fechamento) e d2 (fechado às 23:00 do dia) ───
    const p1 = await marcar(clinica.id, pac.p1!, d3, '08:00');
    const p2 = await marcar(clinica.id, pac.p2!, d2, '08:30');
    const p3 = await marcar(clinica.id, pac.p3!, d2, '09:00');
    const fechD2 = await comRelogio(instante(d2, '23:00'), () => ok<{ faltasLancadas: number }>(post('/api/atendimento/dia/fechamento', tk.recepcao, { data: d2 })));
    expect(fechD2.faltasLancadas).toBe(2);

    // ─── Hoje ───
    const g: Record<string, DetalheAgendamento> = {};
    const horas: Record<string, string> = { a1: '07:00', a2: '07:30', a3: '08:00', a4: '08:30', a5: '09:00', a6: '09:30', a7: '10:00', a8: '10:30', a9: '11:30', a10: '12:00', a12: '13:00' };
    for (const [k, h] of Object.entries(horas)) g[k] = await marcar(clinica.id, pac[k]!, hoje, h);
    await comRelogio(instante(hoje, '06:30'), async () => {
      await ok(post(`/api/agenda/agendamentos/${g.a7!.id}/cancelar`, tk.recepcao, { motivo: 'A pessoa pediu para desmarcar', canal: 'TELEFONE' }));
      const rem = await ok<{ novo: DetalheAgendamento }>(
        post(`/api/agenda/agendamentos/${g.a8!.id}/remarcar`, tk.recepcao, { inicio: instante(hoje, '11:00'), motivo: 'A pessoa pediu outro horário', canal: 'TELEFONE' }),
      );
      g.a8b = rem.novo;
    });
    // A chegada em lote às 07:00 dos que vieram (os outros: o cancelado, a falta e o remarcado de antes ficam fora).
    const lote = await comRelogio(instante(hoje, '07:00'), () =>
      ok<{ itens: { agendamentoId: string; resultado: string; atendimento: { id: string } | null }[]; registradas: number }>(
        post('/api/atendimento/dia/chegadas', tk.recepcao, { agendamentoIds: ['a1', 'a2', 'a3', 'a4', 'a5', 'a8b', 'a9', 'a10', 'a12'].map((k) => g[k]!.id) }),
        [200],
      ),
    );
    expect(lote.registradas).toBe(9);
    const enc: Record<string, string> = {};
    for (const k of ['a1', 'a2', 'a3', 'a4', 'a5', 'a8b', 'a9', 'a10', 'a12']) enc[k] = lote.itens.find((i) => i.agendamentoId === g[k]!.id)!.atendimento!.id;

    // a1: a médica assume, encaminha (interno e externo), assina e encerra (realizado).
    await ok(post(`/api/clinical/encounters/${enc.a1}/start`, tk.medica));
    const cardioDest = await db.referralDestination.findUniqueOrThrow({ where: { code: 'CARDIOLOGIA' } });
    await ok(patch(`/api/encaminhamentos/destinos/${cardioDest.id}`, tk.gestora, { via: 'INTERNO', tipoVaga: 'PRIMEIRA_CONSULTA', unidadeId: id.poli }));
    const neuro = await db.referralDestination.findUniqueOrThrow({ where: { code: 'NEUROLOGIA' } });
    const interno = await ok<{ encaminhamento: { id: string; protocolo: string; situacao: string }; agendamento: { id: string } | null }>(
      post('/api/encaminhamentos', tk.medica, { atendimentoId: enc.a1, destinoId: cardioDest.id, motivo: 'Sopro cardíaco a esclarecer, avaliação do especialista', prioridade: 'AZUL', proximaVaga: true }),
    );
    expect(interno.encaminhamento.situacao).toBe('AGENDADO');
    const externo = await ok<{ encaminhamento: { id: string; protocolo: string; situacao: string } }>(
      post('/api/encaminhamentos', tk.medica, { atendimentoId: enc.a1, destinoId: neuro.id, motivo: 'Cefaleia crônica refratária, avaliação neurológica', prioridade: 'VERDE', cid: 'G44' }),
    );
    expect(externo.encaminhamento.situacao).toBe('EMITIDO');
    const guia = await t.http().post(`/api/encaminhamentos/${externo.encaminhamento.id}/guia`).set(auth(tk.recepcao)).send({});
    expect(guia.status).toBe(200);
    await ok(
      post(`/api/encaminhamentos/${externo.encaminhamento.id}/acompanhamento`, tk.recepcao, {
        acao: 'MARCADO_FORA',
        em: instante(somarDias(hoje, 10), '08:00'),
        local: 'Ambulatório de neurologia do município',
        codigoExterno: 'SISREG-123',
      }),
    );
    await soapAssinado(enc.a1!, tk.medica);
    await ok(post(`/api/clinical/encounters/${enc.a1}/close`, tk.medica, { outcome: 'ENCAMINHAMENTO' }));

    // a2: a médica assume e a pessoa vai embora (evasão).
    await ok(post(`/api/clinical/encounters/${enc.a2}/start`, tk.medica));
    await ok(post(`/api/clinical/encounters/${enc.a2}/close`, tk.medica, { outcome: 'EVASAO' }));

    // a3: a acadêmica assume com a preceptora, registra, envia e encerra; ninguém valida.
    // a4: o mesmo, e a preceptora valida.
    for (const k of ['a3', 'a4']) {
      await ok(post(`/api/atendimento/encounters/${enc[k]}/academico`, tk.academica, { preceptorId: id.medica }));
      const n = await ok<{ id: string }>(
        post(`/api/clinical/encounters/${enc[k]}/notes`, tk.academica, {
          kind: 'SOAP',
          subjective: 'Dor lombar',
          objective: 'Lasègue negativo',
          assessment: 'Lombalgia mecânica',
          plan: 'Analgesia',
          codes: [{ system: 'CID10', code: 'M54.5' }],
        }),
      );
      await ok(post(`/api/atendimento/notes/${n.id}/enviar`, tk.academica));
      await ok(post(`/api/clinical/encounters/${enc[k]}/close`, tk.academica, { outcome: 'ALTA' }));
      if (k === 'a4') await ok(post(`/api/atendimento/notes/${n.id}/validar`, tk.medica, {}));
    }

    // a5: aberto por engano e cancelado (a chegada se desfaz junto).
    await ok(post(`/api/atendimento/encounters/${enc.a5}/cancelar`, tk.recepcao, { motivo: 'Aberto por engano na recepção' }));
    // a8b (a remarcada): realizada pela médica.
    await ok(post(`/api/clinical/encounters/${enc.a8b}/start`, tk.medica));
    await soapAssinado(enc.a8b!, tk.medica);
    await ok(post(`/api/clinical/encounters/${enc.a8b}/close`, tk.medica, { outcome: 'ALTA' }));
    // a9: a enfermagem assume, assina e encerra (o atendimento dela).
    await ok(post(`/api/clinical/encounters/${enc.a9}/start`, tk.enfermeiro));
    await soapAssinado(enc.a9!, tk.enfermeiro);
    await ok(post(`/api/clinical/encounters/${enc.a9}/close`, tk.enfermeiro, { outcome: 'ALTA' }));
    // a10: a médica assume e o atendimento fica aberto (esquecido).
    await ok(post(`/api/clinical/encounters/${enc.a10}/start`, tk.medica));
    // a12: a chegada é desfeita.
    await comRelogio(instante(hoje, '07:10'), () => ok(post(`/api/atendimento/agendamentos/${g.a12!.id}/desfazer-chegada`, tk.recepcao, { motivo: 'Chegada registrada na pessoa errada' })));

    // Sem agenda: s1 realizado; s2 cancelado; s4 evasão marcada pela recepção sem ninguém assumir.
    const s1 = await ok<{ id: string }>(post('/api/reception/check-in', tk.recepcao, { patientId: pac.s1, kind: 'AMBULATORIAL', semAgendamento: true }));
    await ok(post(`/api/clinical/encounters/${s1.id}/start`, tk.medica));
    await soapAssinado(s1.id, tk.medica);
    await ok(post(`/api/clinical/encounters/${s1.id}/close`, tk.medica, { outcome: 'ALTA' }));
    const s2 = await ok<{ id: string }>(post('/api/reception/check-in', tk.recepcao, { patientId: pac.s2, kind: 'AMBULATORIAL', semAgendamento: true }));
    await ok(post(`/api/atendimento/encounters/${s2.id}/cancelar`, tk.recepcao, { motivo: 'Pessoa errada no acolhimento' }));
    const s4 = await ok<{ id: string }>(post('/api/reception/check-in', tk.recepcao, { patientId: pac.s4, kind: 'AMBULATORIAL', semAgendamento: true }));
    const evasaoRecepcao = await post(`/api/clinical/encounters/${s4.id}/close`, tk.recepcao, { outcome: 'EVASAO' });

    // Data passada: s3 sem agendamento em d2; p1 (agendado em d3, sem baixa) e p2 (faltou em d2) ligados.
    const s3 = await ok<{ id: string }>(post('/api/atendimento/data-passada', tk.medica, { pacienteId: pac.s3, data: d2, horario: '10:00', motivo: 'Registrado do papel: queda da rede' }));
    await soapAssinado(s3.id, tk.medica);
    await ok(post(`/api/clinical/encounters/${s3.id}/close`, tk.medica, { outcome: 'ALTA' }));
    const dp1 = await ok<{ id: string }>(post('/api/atendimento/data-passada', tk.medica, { pacienteId: pac.p1, data: d3, agendamentoId: p1.id, motivo: 'Registrado do papel: queda da rede' }));
    await soapAssinado(dp1.id, tk.medica);
    await ok(post(`/api/clinical/encounters/${dp1.id}/close`, tk.medica, { outcome: 'ALTA' }));
    const dp2 = await ok<{ id: string }>(post('/api/atendimento/data-passada', tk.medica, { pacienteId: pac.p2, data: d2, agendamentoId: p2.id, motivo: 'Registrado do papel: queda da rede' }));
    await soapAssinado(dp2.id, tk.medica);
    await ok(post(`/api/clinical/encounters/${dp2.id}/close`, tk.medica, { outcome: 'ALTA' }));

    // O fechamento do dia, às 23:00: a falta de quem não veio (a6), do cancelado (a5) e da chegada desfeita (a12).
    const fech = await comRelogio(instante(hoje, '23:00'), () => ok<{ faltasLancadas: number; fechamento: { resumo: Record<string, number> } }>(post('/api/atendimento/dia/fechamento', tk.recepcao, { data: hoje })));

    const contexto = {
      tenantDb: `tenant_db_${t.slug.replace(/-/g, '_')}`,
      fuso,
      hoje,
      d2,
      d3,
      unidade: id.poli,
      profissional: { medica: id.medica, cardiologista: id.cardiologista, enfermeiro: id.enfermeiro, academica: id.academica },
      agendas: { clinica: clinica.id, cardio: cardio.id },
      agendamentos: Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.id])),
      passados: { p1: p1.id, p2: p2.id, p3: p3.id },
      atendimentos: { ...enc, s1: s1.id, s2: s2.id, s3: s3.id, s4: s4.id, dp1: dp1.id, dp2: dp2.id },
      evasaoRecepcao: { status: evasaoRecepcao.status, body: evasaoRecepcao.body },
      encaminhamentos: { interno: interno.encaminhamento, internoAgendamento: interno.agendamento, externo: externo.encaminhamento },
      fechamento: fech,
      fechamentoD2: fechD2,
    };
    writeFileSync(`${PASTA}/contexto-relatorios.json`, JSON.stringify(contexto, null, 2));
  }, 300_000);

  // Achado: o construtor de relatórios publicado (fontes agendamentos e conferência, visões bi.rel_agendamentos e
  // bi.rel_conferencia da 0037) ainda conta como "Executado" o atendimento ENCERRADO, sem olhar o realized_at da entrega 3:
  // o atendimento do acadêmico que o preceptor não validou sai como executado (decisão do usuário: só conta depois que o
  // preceptor confere e assina). A descrição do campo promete: "o campo passa a seguir essa regra".
  it('o "Executado" do construtor segue o atendimento realizado (o acadêmico sem validação não é executado)', async () => {
    const r = await t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(tk.gestora))
      .send({
        especificacao: {
          v: 1,
          fonte: 'agendamentos',
          periodo: { tipo: 'absoluto', de: hoje, ate: hoje },
          colunas: [{ campo: 'paciente' }, { campo: 'situacao' }, { campo: 'atendimento_situacao' }, { campo: 'executado' }],
          ordenacao: [{ campo: 'paciente' }],
        },
      });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const linhas = (r.body.linhas as Record<string, unknown>[]).map((l) => `${l.paciente} | ${l.situacao} | ${l.atendimento_situacao ?? ''} | executado=${l.executado}`);
    writeFileSync(`${PASTA}/construtor-executado.txt`, linhas.join('\n') + '\n');
    expect(linhas).toContain('Cris Academico Sem Validar Verif | ATENDIDO | ENCERRADO | executado=false');
  });

  // Achado (o mesmo L1): o "Código do atendimento" do construtor continua pendente "da entrega 3" ("Os atendimentos ainda
  // não têm número"), embora a 0038 tenha criado encounters.code (o "Código do Atendimento" do AG09).
  it('o "Código do atendimento" (AG09) sai no construtor depois da entrega 3', async () => {
    const r = await t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(tk.gestora))
      .send({ especificacao: { v: 1, fonte: 'agendamentos', periodo: { tipo: 'absoluto', de: hoje, ate: hoje }, colunas: [{ campo: 'paciente' }, { campo: 'atendimento_codigo' }] } });
    writeFileSync(`${PASTA}/construtor-codigo-atendimento.json`, JSON.stringify({ status: r.status, body: r.body }, null, 2));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  });

  // Achado (inventário, Encaminhamentos, item 4): a contrarreferência estruturada do executante, visível a quem
  // encaminhou, só existe no externo (digitada no acompanhamento); no interno, o especialista que atende não tem como
  // devolver a contrarreferência ligada ao encaminhamento (e nada disso foi para o BACKLOG-FASE-2.md).
  it('encaminhamento interno: o executante (o cardiologista) registra a contrarreferência e quem encaminhou a vê', async () => {
    const ctx = JSON.parse(readFileSync(`${PASTA}/contexto-relatorios.json`, 'utf8')) as { encaminhamentos: { interno: { id: string } } };
    const r = await post(`/api/encaminhamentos/${ctx.encaminhamentos.interno.id}/acompanhamento`, tk.cardiologista, {
      acao: 'CONTRARREFERENCIA',
      texto: 'Ecocardiograma normal; sopro inocente. Retorno à clínica médica.',
    });
    writeFileSync(`${PASTA}/contrarreferencia-interno.json`, JSON.stringify({ status: r.status, body: r.body }, null, 2));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const visto = await t.http().get(`/api/encaminhamentos/${ctx.encaminhamentos.interno.id}`).set(auth(tk.medica));
    expect(visto.body.contrarreferencia).not.toBeNull();
  });

  // Achado: a seção 11 do docs/ATENDIMENTO.md define o "Não Compareceram" do AG09 como o agendado sem atendimento ligado
  // não cancelado ("a evasão conta como compareceu"); a análise do PDF do legado (19 "Não Atendido" + 5 sem atendimento =
  // 24) e a decisão de 12/12/2026 para a entrega 4 dizem: agendado sem atendimento REALIZADO. No mesmo dia sintético, a
  // regra do documento dá 3 e a do legado dá 6 (a evasão, o acadêmico sem validação e o aberto somem do total).
  it('AG09: o "Não Compareceram" da seção 11 do ATENDIMENTO.md bate com o do legado (agendado sem atendimento realizado)', async () => {
    const [linha] = await db.$queryRawUnsafe<{ doc: number; legado: number }[]>(
      `SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM encounters e WHERE e.appointment_id = a.id AND e.status <> 'CANCELADO'))::int AS doc,
              count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM encounters e WHERE e.appointment_id = a.id AND e.realized_at IS NOT NULL))::int AS legado
         FROM appointments a
        WHERE a.unit_id = $1::uuid AND a.professional_id = $2::uuid AND a.date = $3::date AND a.status NOT IN ('CANCELADO', 'REMARCADO')`,
      id.poli,
      id.medica,
      hoje,
    );
    expect({ regraDoDocumento: linha!.doc }).toEqual({ regraDoDocumento: linha!.legado });
  });

  // Achado (menor, seção 11): o "Sem Agenda" do AG09 é "do profissional (responsible_id)", mas a evasão que a recepção
  // marca no avulso que ninguém assumiu (permitida: atendimento.gerar) fica sem responsável e não cai no grupo de
  // profissional nenhum; a decisão de 12/12 diz "Sem Agenda de todo tipo, fora os cancelados". O documento não diz o
  // que fazer com ele.
  it('AG09: todo atendimento sem agendamento (fora o cancelado) do dia tem o profissional do "Sem Agenda"', async () => {
    const semResponsavel = await db.$queryRawUnsafe<{ code: number; status: string }[]>(
      `SELECT e.code, e.status::text AS status FROM encounters e
        WHERE e.unit_id = $1::uuid AND e.appointment_id IS NULL AND e.status <> 'CANCELADO' AND e.responsible_id IS NULL
          AND (e.started_at AT TIME ZONE 'UTC' AT TIME ZONE $2)::date = $3::date`,
      id.poli,
      fuso,
      hoje,
    );
    expect(semResponsavel).toEqual([]);
  });
});
