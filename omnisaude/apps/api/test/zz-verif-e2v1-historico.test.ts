import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf, feriadoNacional, instanteLocal, localDateString, somarDias, type DetalheAgenda, type EventoDoAgendamento, type TurnoDaGrade } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/*
 * Verificação adversarial (e2v1): o evento REMARCADO que a API grava traz em `data.de` o id do próprio agendamento, e não
 * a data e a hora anteriores (docs/AGENDA.md, seção 7: "O AG08 lê ... data e hora anteriores (`data.de`)"; a 0036 grava
 * `de` = starts_at nos remarcados antigos). Dados sintéticos.
 */

const enabled = await pgAvailable();
type Turno = Omit<TurnoDaGrade, 'id'>;
const COTAS = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const todoDia = (vagasPorHorario: number): Turno[] =>
  [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, inicio: '08:00', fim: '10:00', modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario, fichas: null, cotas: COTAS, reservas: [] }));
const endereco = { cep: '77405070', street: 'Rua das Verificacoes', number: '14', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

describe.runIf(enabled)('verificação e2v1: o de e para do evento de remarcação', () => {
  let t: TestApp;
  let db: TenantClient;
  let fuso = '';
  let hoje = '';
  const tk = { recepcao: '', gestora: '' };
  let medica = '';
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  beforeAll(async () => {
    t = await startTestApp('zzverifhist');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    medica = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'medica')!.cpf } })).id;
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  it('remarcar pela API: o REMARCADO guarda em data.de o id do agendamento, não a data e a hora de antes', async () => {
    let d = somarDias(hoje, 5);
    while (feriadoNacional(d)) d = somarDias(d, 1);
    let d2 = somarDias(d, 1);
    while (feriadoNacional(d2)) d2 = somarDias(d2, 1);
    const criada = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId: medica, cbo: '225125', nome: 'Verificacao e2v1 historico', horizonteDias: 120, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia(1) } });
    expect(criada.status, JSON.stringify(criada.body)).toBe(201);
    const ag = criada.body as DetalheAgenda;
    const p = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: 'Joana Verificacao Teste',
        birthDate: '1983-05-05',
        sex: 'F',
        cpf: completeCpf('478300001'),
        cns: cnsFromBase('27830000001'),
        motherName: 'Mae Verificacao Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const marcado = await t
      .http()
      .post('/api/agenda/agendamentos')
      .set(auth(tk.recepcao))
      .send({ agendaId: ag.id, pacienteId: p.body.id, inicio: instante(d, '08:00'), tipo: 'PRIMEIRA_CONSULTA' });
    expect(marcado.status, JSON.stringify(marcado.body)).toBe(201);
    const remarcou = await t
      .http()
      .post(`/api/agenda/agendamentos/${marcado.body.id}/remarcar`)
      .set(auth(tk.recepcao))
      .send({ inicio: instante(d2, '08:30'), motivo: 'A pessoa pediu outro dia', canal: 'TELEFONE' });
    expect(remarcou.status, JSON.stringify(remarcou.body)).toBe(201);
    const historico = (await t.http().get(`/api/agenda/agendamentos/${marcado.body.id}/historico`).set(auth(tk.recepcao))).body as EventoDoAgendamento[];
    const evento = historico.find((e) => e.tipo === 'REMARCADO')!;
    const dados = evento.dados as Record<string, unknown>;
    const fatos = {
      dados: Object.fromEntries(Object.entries(dados).map(([k, v]) => [k, v === marcado.body.id ? '<id do agendamento que saiu>' : v === remarcou.body.novo.id ? '<id do novo>' : v === ag.id ? '<id da agenda>' : v])),
      inicioAnterior: instante(d, '08:00'),
    };
    console.log('[e2v1-historico]', JSON.stringify(fatos));
    // O esperado (AGENDA.md, seção 7, e a 0036): data.de é a data e a hora de antes.
    expect(dados.de, JSON.stringify(fatos)).toBe(instante(d, '08:00'));
  }, 60_000);
});
