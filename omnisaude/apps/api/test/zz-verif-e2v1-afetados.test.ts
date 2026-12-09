import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf, feriadoNacional, instanteLocal, localDateString, somarDias, type DetalheAgenda, type ListaAfetados, type TurnoDaGrade, type VagasDoDia } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/*
 * Verificação adversarial (e2v1): afetadosDoDia (packages/shared/src/agenda.ts) chama de ACIMA_DA_CAPACIDADE quem tem
 * a posição maior que as vagas do horário, mesmo com a posição de baixo livre (cancelada): a lista de afetados (e o total)
 * mostra quem cabe na grade nova. Dados sintéticos.
 */

const enabled = await pgAvailable();
type Turno = Omit<TurnoDaGrade, 'id'>;
const COTAS = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const todoDia = (vagasPorHorario: number): Turno[] =>
  [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, inicio: '08:00', fim: '10:00', modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario, fichas: null, cotas: COTAS, reservas: [] }));
const endereco = { cep: '77405070', street: 'Rua das Verificacoes', number: '12', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

describe.runIf(enabled)('verificação e2v1: afetados acima da capacidade com a posição de baixo livre', () => {
  let t: TestApp;
  let db: TenantClient;
  let fuso = '';
  let hoje = '';
  const tk = { recepcao: '', gestora: '' };
  let medica = '';
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  beforeAll(async () => {
    t = await startTestApp('zzverifafet');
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

  async function pessoa(nome: string) {
    seq++;
    const r = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: nome,
        birthDate: '1982-04-04',
        sex: 'F',
        cpf: completeCpf(`4782${String(seq).padStart(5, '0')}`),
        cns: cnsFromBase(`2782${String(seq).padStart(7, '0')}`),
        motherName: 'Mae Verificacao Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }
  const marcar = (agendaId: string, pacienteId: string, inicio: string) => t.http().post('/api/agenda/agendamentos').set(auth(tk.recepcao)).send({ agendaId, pacienteId, inicio, tipo: 'PRIMEIRA_CONSULTA' });

  it('duas por horário, a da posição 1 cancela, a grade passa a uma por horário: a da posição 2 (sozinha no horário) sai como afetada', async () => {
    let d = somarDias(hoje, 5);
    while (feriadoNacional(d)) d = somarDias(d, 1);
    const criada = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId: medica, cbo: '225125', nome: 'Verificacao e2v1 afetados', horizonteDias: 120, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia(2) } });
    expect(criada.status, JSON.stringify(criada.body)).toBe(201);
    const ag = criada.body as DetalheAgenda;
    const [a, b, c] = [await pessoa('Gema Verificacao Teste'), await pessoa('Hilda Verificacao Teste'), await pessoa('Iara Verificacao Teste')];
    const ma = await marcar(ag.id, a, instante(d, '08:00'));
    const mb = await marcar(ag.id, b, instante(d, '08:00'));
    expect([ma.status, ma.body.posicao, mb.status, mb.body.posicao]).toEqual([201, 1, 201, 2]);
    const cancelou = await t.http().post(`/api/agenda/agendamentos/${ma.body.id}/cancelar`).set(auth(tk.recepcao)).send({ motivo: 'Paciente desistiu', canal: 'RECEPCAO' });
    expect(cancelou.status, JSON.stringify(cancelou.body)).toBe(200);

    const versao = await t
      .http()
      .post(`/api/agenda/agendas/${ag.id}/versoes`)
      .set(auth(tk.gestora))
      .send({ vigenciaDe: d, vigenciaAte: null, motivo: 'Uma vaga por horario', turnos: todoDia(1) });
    expect(versao.status, JSON.stringify(versao.body)).toBe(201);
    const lista = (await t.http().get(`/api/agenda/afetados?agendaId=${ag.id}`).set(auth(tk.gestora))).body as ListaAfetados;
    const vagas = (await t.http().get(`/api/agenda/agendas/${ag.id}/vagas?data=${d}`).set(auth(tk.recepcao))).body as VagasDoDia;
    // Controle: o horário das 08:00 está cheio com uma pessoa (a terceira é recusada), então B cabe na grade nova.
    const controle = await marcar(ag.id, c, instante(d, '08:00'));
    const fatos = {
      afetadosDaVersao: (versao.body.afetados as { agendamento: { id: string }; motivo: string }[]).map((x) => [x.agendamento.id === mb.body.id ? 'B' : x.agendamento.id, x.motivo]),
      afetadosDaLista: { total: lista.total, motivos: lista.afetados.map((x) => [x.agendamento.id === mb.body.id ? 'B' : x.agendamento.id, x.motivo]) },
      as8: { ocupadas: vagas.ocupadas, capacidade: vagas.capacidade },
      controle: [controle.status, controle.body?.code ?? null],
    };
    console.log('[e2v1-afetados]', JSON.stringify(fatos));
    expect(fatos.controle).toEqual([409, 'VAGA_OCUPADA']);
    // O esperado: B é a única pessoa no horário de 1 vaga; ninguém está acima da capacidade.
    expect(fatos.afetadosDaVersao, JSON.stringify(fatos)).toEqual([]);
    expect(fatos.afetadosDaLista.total, JSON.stringify(fatos)).toBe(0);
  }, 60_000);
});
