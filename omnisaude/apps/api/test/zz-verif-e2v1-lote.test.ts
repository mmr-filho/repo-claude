import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf, feriadoNacional, instanteLocal, localDateString, somarDias, type DetalheAgenda, type ResultadoLote, type TurnoDaGrade } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/*
 * Verificação adversarial (e2v1): o remanejamento em lote procura "a primeira vaga livre da agenda destino, a partir de
 * aPartirDe" (lotes.service.ts, docs/AGENDA.md seção 8.3) com vagasLivres(pacienteId), que pula os dias em que a pessoa
 * já tem horário na agenda e confere sem `ignorar`: o próprio agendamento que sai conta. Com a agenda destino igual à
 * de origem, o mesmo dia nunca é oferecido (o bloqueio de parte da manhã leva a pessoa para outro dia, com a tarde do
 * mesmo dia livre). Dados sintéticos.
 */

const enabled = await pgAvailable();
type Turno = Omit<TurnoDaGrade, 'id'>;
const COTAS = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const todoDia = (): Turno[] => [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, inicio: '08:00', fim: '12:00', modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario: 1, fichas: null, cotas: COTAS, reservas: [] }));
const endereco = { cep: '77405070', street: 'Rua das Verificacoes', number: '22', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

describe.runIf(enabled)('verificação e2v1: o remanejamento em lote e o mesmo dia', () => {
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
    t = await startTestApp('zzveriflote');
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
        birthDate: '1979-05-05',
        sex: 'M',
        cpf: completeCpf(`5792${String(seq).padStart(5, '0')}`),
        cns: cnsFromBase(`2792${String(seq).padStart(7, '0')}`),
        motherName: 'Mae Verificacao Lote',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  it('bloqueio das 08:00 às 09:00 e remanejar na mesma agenda a partir do mesmo dia: a pessoa vai para outro dia com a vaga das 09:00 livre', async () => {
    let d = somarDias(hoje, 4);
    while (feriadoNacional(d)) d = somarDias(d, 1);
    const criada = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId: medica, cbo: '225125', nome: 'Verificacao e2v1 lote', horizonteDias: 120, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia() } });
    expect(criada.status, JSON.stringify(criada.body)).toBe(201);
    const ag = criada.body as DetalheAgenda;
    const [a, b] = [await pessoa('Caio Verificacao Lote'), await pessoa('Davi Verificacao Lote')];
    const marcada = await t
      .http()
      .post('/api/agenda/agendamentos')
      .set(auth(tk.recepcao))
      .send({ agendaId: ag.id, pacienteId: a, inicio: instante(d, '08:00'), tipo: 'PRIMEIRA_CONSULTA' });
    expect(marcada.status, JSON.stringify(marcada.body)).toBe(201);

    // O médico chega às 09:00: a primeira hora do dia fecha (a vaga das 08:00 fica afetada).
    const bloqueio = await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(tk.gestora))
      .send({ escopo: 'AGENDA', agendaId: ag.id, diaInteiro: false, de: d, ate: d, horaInicio: '08:00', horaFim: '09:00', motivo: 'Profissional chega as 09:00' });
    expect(bloqueio.status, JSON.stringify(bloqueio.body)).toBe(201);
    const afetados = (bloqueio.body.afetados as { agendamento: { id: string } }[]).map((x) => x.agendamento.id);
    expect(afetados).toEqual([marcada.body.id]);

    // As vagas livres de agora, para outra pessoa: a primeira do dia é a das 09:00.
    const livres = await t.http().get(`/api/agenda/vagas-livres?agendaId=${ag.id}&tipo=PRIMEIRA_CONSULTA&aPartirDe=${d}&limite=3`).set(auth(tk.recepcao));
    expect(livres.status, JSON.stringify(livres.body)).toBe(200);
    const primeiraLivre = (livres.body as { inicio: string }[])[0]!.inicio;

    const lote = await t
      .http()
      .post('/api/agenda/lotes/remanejar')
      .set(auth(tk.recepcao))
      .send({ agendamentos: [marcada.body.id], destino: { agendaId: ag.id, aPartirDe: d }, motivo: 'Profissional chega as 09:00', canal: 'TELEFONE' });
    expect(lote.status, JSON.stringify(lote.body)).toBe(200);
    const r = lote.body as ResultadoLote;

    // Controle: outra pessoa marca às 09:00 do mesmo dia (a vaga continuou livre depois do lote).
    const controle = await t
      .http()
      .post('/api/agenda/agendamentos')
      .set(auth(tk.recepcao))
      .send({ agendaId: ag.id, pacienteId: b, inicio: instante(d, '09:00'), tipo: 'PRIMEIRA_CONSULTA' });
    const fatos = {
      primeiraVagaLivreDoDia: primeiraLivre,
      remanejadoPara: r.feitos[0]?.inicio ?? null,
      recusados: r.recusados.map((x) => x.codigo),
      controleAs9: [controle.status, controle.body?.code ?? null],
    };
    console.log('[e2v1-lote]', JSON.stringify(fatos));
    expect(primeiraLivre).toBe(instante(d, '09:00'));
    // O esperado: a primeira vaga livre a partir do dia pedido (09:00 do mesmo dia), não um dia seguinte.
    expect(fatos.remanejadoPara, JSON.stringify(fatos)).toBe(instante(d, '09:00'));
  }, 60_000);
});
