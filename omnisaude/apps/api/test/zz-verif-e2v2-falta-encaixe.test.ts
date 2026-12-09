import { cnsFromBase, completeCpf, instanteLocal, localDateString, type DetalheAgenda, type TurnoDaGrade } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { demoFixtures } from '@omnisaude/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/*
 * Verificação adversarial (e2v2, telas): a falta do encaixe num turno de ordem de chegada (fichas). docs/AGENDA.md e a
 * revisão do desenho (item 7, faltaPodeSerLancada): "a ficha só depois do fim do turno; a baixa de faltas usa a mesma
 * regra". O encaixe sem hora num turno de fichas nasce no início do turno, sem ficha (ticket nulo), e a regra o trata
 * como hora marcada: a falta (e a baixa de faltas) passa logo depois do início do turno, com o turno ainda correndo,
 * enquanto a ficha comum do mesmo turno é recusada (FALTA_ANTES_DO_HORARIO). Dados sintéticos.
 */

const enabled = await pgAvailable();
type Turno = Omit<TurnoDaGrade, 'id'>;
const COTAS = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
// O turno de fichas do dia inteiro: está sempre correndo enquanto o teste roda.
const fichasODiaTodo = (diaSemana: number): Turno => ({ diaSemana, inicio: '00:00', fim: '24:00', modo: 'ORDEM_CHEGADA', duracaoMin: null, vagasPorHorario: 1, fichas: 20, cotas: COTAS, reservas: [] });
const endereco = { cep: '77405070', street: 'Rua das Verificacoes', number: '21', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

describe.runIf(enabled)('verificação e2v2: a falta do encaixe num turno de fichas', () => {
  let t: TestApp;
  let fuso = '';
  let hoje = '';
  const tk = { recepcao: '', gestora: '' };
  let medica = '';
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  async function pessoa(n: number) {
    const r = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: `Pessoa Encaixe Ficha ${['Um', 'Dois', 'Tres'][n]} Teste`,
        birthDate: `198${n}-03-0${n + 1}`,
        sex: 'F',
        cpf: completeCpf(`52920000${n}`),
        cns: cnsFromBase(`2920000000${n}`),
        motherName: 'Mae Encaixe Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  beforeAll(async () => {
    t = await startTestApp('zzveriffalta');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    const db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    medica = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'medica')!.cpf } })).id;
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  it('com o turno de fichas ainda correndo, a falta do encaixe é recusada como a da ficha', async () => {
    const ag = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId: medica, cbo: '225125', nome: 'Fichas do dia e2v2', horizonteDias: 30, encaixesPorDia: 3, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: [0, 1, 2, 3, 4, 5, 6].map(fichasODiaTodo) } });
    expect(ag.status, JSON.stringify(ag.body)).toBe(201);
    const agenda = ag.body as DetalheAgenda;
    const [p1, p2] = [await pessoa(1), await pessoa(2)];

    // A ficha comum do turno que está correndo: a falta é recusada (só depois do fim do turno).
    const ficha = await t.http().post('/api/agenda/agendamentos').set(auth(tk.recepcao)).send({ agendaId: agenda.id, pacienteId: p1, inicio: instanteLocal(hoje, '00:00', fuso).toISOString(), tipo: 'PRIMEIRA_CONSULTA' });
    expect(ficha.status, JSON.stringify(ficha.body)).toBe(201);
    expect(ficha.body.ficha).toBe(1);
    const faltaDaFicha = await t.http().post(`/api/agenda/agendamentos/${ficha.body.id}/falta`).set(auth(tk.recepcao));
    expect(faltaDaFicha.status).toBe(422);
    expect(faltaDaFicha.body.code).toBe('FALTA_ANTES_DO_HORARIO');

    // O encaixe sem hora no mesmo turno (o da tela de encaixe com a hora em branco).
    const encaixe = await t
      .http()
      .post('/api/agenda/encaixes')
      .set(auth(tk.recepcao))
      .send({ agendaId: agenda.id, pacienteId: p2, data: hoje, hora: null, tipo: 'PRIMEIRA_CONSULTA', motivo: 'Pessoa chegou com encaminhamento urgente' });
    expect(encaixe.status, JSON.stringify(encaixe.body)).toBe(201);
    expect.soft(encaixe.body.acoes.falta, 'a tela oferece "Lançar falta" ao encaixe com o turno de fichas correndo').toBe(false);

    // A baixa de faltas do dia não pode lançar a falta de ninguém do turno que ainda corre.
    const baixa = await t.http().post('/api/agenda/faltas').set(auth(tk.recepcao)).send({ data: hoje, agendaId: agenda.id });
    expect(baixa.status, JSON.stringify(baixa.body)).toBe(200);
    const situacao = await t.http().get(`/api/agenda/agendamentos/${encaixe.body.id}`).set(auth(tk.recepcao));
    expect(situacao.body.situacao, `baixa: ${JSON.stringify(baixa.body)}`).not.toBe('FALTOU');
  }, 120_000);
});
