import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { criarDados, deBrasilia, UNIDADE_A, UNIDADE_B, type DadosRelatorios } from './helpers/relatorios';

const enabled = await pgAvailable();

/*
 * Verificação (e3v2): a remarcação importada do sistema anterior liga a origem ao novo pelo código (finalizarAgendamentos,
 * sem conferir a unidade). Quando o novo é de outra unidade, a linha da fonte Remarcações (escopo: a unidade do
 * agendamento que saiu) mostra à recepção da unidade de origem a agenda, o código e a situação atual do agendamento da
 * outra unidade, que a tela da agenda dela não mostra.
 */

const MARCO = { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' } as const;
type Linha = Record<string, unknown>;

describe.runIf(enabled)('zz-verif e3v2: remarcação importada entre unidades', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let recepcaoA: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await startTestApp('zzverife3v2rem');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcaoA = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('a recepção da A não vê, pela remarcação, dado do agendamento da B', async () => {
    // O agendamento 100003 (A) remarcado no sistema anterior para a pediatria da B, como a importação grava: a origem
    // passa a REMARCADO, o novo aponta para ela e a origem ganha o evento REMARCADO (canal IMPORTACAO, data.para).
    const origem = await d.db.appointment.update({ where: { id: d.agendamentos[2]! }, data: { status: 'REMARCADO' } });
    const novoInicio = deBrasilia('2031-03-20', '11:00');
    const novo = await d.db.appointment.create({
      data: {
        code: 100099,
        scheduleId: d.agendas.pediatria,
        unitId: d.unidades.b,
        requestingUnitId: d.unidades.b,
        patientId: origem.patientId,
        professionalId: d.profissionais.bento,
        date: new Date('2031-03-20T00:00:00Z'),
        startsAt: novoInicio,
        endsAt: new Date(novoInicio.getTime() + 20 * 60_000),
        seat: 1,
        kind: 'RETORNO',
        status: 'ATENDIDO',
        channel: 'IMPORTACAO',
        rescheduledFromId: origem.id,
      },
    });
    await d.db.appointmentEvent.create({
      data: {
        appointmentId: origem.id,
        kind: 'REMARCADO',
        at: deBrasilia('2031-03-09', '10:00'),
        channel: 'IMPORTACAO',
        reason: 'Remarcado no sistema anterior',
        data: { importacao: randomUUID(), de: origem.startsAt.toISOString(), para: novo.id, novoInicio: novoInicio.toISOString(), novaAgendaId: d.agendas.pediatria },
      },
    });

    // A gestão compartilha o modelo; a recepção da A (sem relatorios.personalizar) roda pelo modelo, como na tela.
    const criado = await t
      .http()
      .post('/api/relatorios/modelos')
      .set(auth(gestora))
      .send({
        nome: 'Remarcações do mês',
        especificacao: {
          v: 1,
          fonte: 'remarcacoes',
          periodo: MARCO,
          colunas: ['agendamento_codigo', 'unidade_realizadora', 'nova_data_hora', 'nova_agenda', 'novo_agendamento_codigo', 'nova_situacao'].map((campo) => ({ campo })),
        },
      })
      .expect(201);
    await t.http().post(`/api/relatorios/modelos/${criado.body.id}/compartilhar`).set(auth(gestora)).send({ compartilhado: true }).expect(200);
    const r = await t.http().post(`/api/relatorios/modelos/${criado.body.id}/executar`).set(auth(recepcaoA)).send({}).expect(200);
    expect(r.body.escopo).toMatchObject({ tipo: 'unidade', unidade: { id: d.unidades.a } });
    const linha = (r.body.linhas as Linha[]).find((l) => l.agendamento_codigo === '100003');
    expect(linha, JSON.stringify(r.body.linhas)).toMatchObject({ unidade_realizadora: UNIDADE_A });
    // A agenda, o código e a situação atual (a pessoa foi atendida na B) são da unidade B.
    expect(await d.db.schedule.findUniqueOrThrow({ where: { id: d.agendas.pediatria }, select: { unitId: true, name: true } })).toEqual({ unitId: d.unidades.b, name: 'Pediatria' });
    expect(UNIDADE_B).not.toBe(UNIDADE_A);
    expect(linha, 'a linha da A traz o agendamento novo da B').toMatchObject({ nova_agenda: null, novo_agendamento_codigo: null, nova_situacao: null });
  });
});
