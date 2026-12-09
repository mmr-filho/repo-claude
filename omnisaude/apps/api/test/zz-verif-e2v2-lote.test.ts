import { cnsFromBase, completeCpf, feriadoNacional, instanteLocal, localDateString, somarDias, type DetalheAgenda, type TurnoDaGrade, type VagasDoDia } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { demoFixtures } from '@omnisaude/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/*
 * Verificação adversarial (e2v2, telas): o remanejamento em lote dos afetados (Manutenção da agenda) para a MESMA agenda
 * pula o dia do próprio agendamento. docs/AGENDA.md seção 8.3: "Remanejar leva cada um à primeira vaga livre da agenda
 * destino (a partir de `aPartirDe` ou de agora) com o mesmo tipo e solicitante". A busca das vagas (vagasLivres com
 * pacienteId) descarta o dia em que a pessoa já tem agendamento ativo, e o agendamento que está saindo ainda conta.
 * Caso típico: a grade nova faz a quinta começar às 08:00 em vez de 07:00; quem estava às 07:00 vai para outro dia,
 * com o próprio dia todo livre. Dados sintéticos.
 */

const enabled = await pgAvailable();
type Turno = Omit<TurnoDaGrade, 'id'>;
const COTAS = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const turno = (diaSemana: number, inicio: string): Turno => ({
  diaSemana,
  inicio,
  fim: '11:00',
  modo: 'HORA_MARCADA',
  duracaoMin: 20,
  vagasPorHorario: 1,
  fichas: null,
  cotas: COTAS,
  reservas: [],
});
const todoDia = (inicio: string) => [0, 1, 2, 3, 4, 5, 6].map((d) => turno(d, inicio));
const endereco = { cep: '77405070', street: 'Rua das Verificacoes', number: '20', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

function diaLivre(de: string) {
  let d = de;
  while (feriadoNacional(d)) d = somarDias(d, 1);
  return d;
}

describe.runIf(enabled)('verificação e2v2: o remanejamento em lote para a mesma agenda', () => {
  let t: TestApp;
  let fuso = '';
  let hoje = '';
  const tk = { recepcao: '', gestora: '' };
  let medica = '';
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  beforeAll(async () => {
    t = await startTestApp('zzveriflote');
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

  it('a pessoa que ficou fora da grade nova vai para a primeira vaga livre, que é no próprio dia', async () => {
    const ag = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId: medica, cbo: '225125', nome: 'Agenda do remanejamento e2v2', horizonteDias: 60, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia('07:00') } });
    expect(ag.status, JSON.stringify(ag.body)).toBe(201);
    const agenda = ag.body as DetalheAgenda;
    const pessoa = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: 'Rosana Remanejo Teste',
        birthDate: '1979-05-05',
        sex: 'F',
        cpf: completeCpf('529100001'),
        cns: cnsFromBase('29100000001'),
        motherName: 'Mae Remanejo Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(pessoa.status, JSON.stringify(pessoa.body)).toBe(201);

    // Marcada às 07:00 de um dia futuro; a grade nova, desse dia em diante, começa às 08:00.
    const d = diaLivre(somarDias(hoje, 3));
    const marcado = await t
      .http()
      .post('/api/agenda/agendamentos')
      .set(auth(tk.recepcao))
      .send({ agendaId: agenda.id, pacienteId: pessoa.body.id, inicio: instante(d, '07:00'), tipo: 'PRIMEIRA_CONSULTA' });
    expect(marcado.status, JSON.stringify(marcado.body)).toBe(201);
    const versao = await t
      .http()
      .post(`/api/agenda/agendas/${agenda.id}/versoes`)
      .set(auth(tk.gestora))
      .send({ vigenciaDe: d, vigenciaAte: null, turnos: todoDia('08:00'), motivo: 'A médica passa a começar às 8h' });
    expect(versao.status, JSON.stringify(versao.body)).toBe(201);
    expect(versao.body.afetados.map((a: { agendamento: { id: string } }) => a.agendamento.id)).toEqual([marcado.body.id]);

    // O dia tem as 9 vagas da grade nova livres (08:00 a 10:40).
    const dia = await t.http().get(`/api/agenda/agendas/${agenda.id}/vagas?data=${d}`).set(auth(tk.gestora));
    expect(dia.status).toBe(200);
    const livres = (dia.body as VagasDoDia).vagas.filter((v) => v.situacao === 'LIVRE').map((v) => v.rotulo);
    expect(livres[0]).toBe('08:00');
    expect(livres).toHaveLength(9);

    // Remanejar na mesma agenda a partir do próprio dia: a primeira vaga livre é d às 08:00.
    const lote = await t
      .http()
      .post('/api/agenda/lotes/remanejar')
      .set(auth(tk.gestora))
      .send({ agendamentos: [marcado.body.id], destino: { agendaId: agenda.id, aPartirDe: d }, motivo: 'A médica passou a começar às 8h', canal: 'TELEFONE' });
    expect(lote.status, JSON.stringify(lote.body)).toBe(200);
    expect(lote.body.recusados).toEqual([]);
    expect(lote.body.feitos[0].inicio, `remanejado para ${lote.body.feitos[0].inicio}; a primeira vaga livre era ${instante(d, '08:00')}`).toBe(instante(d, '08:00'));
  }, 120_000);
});
