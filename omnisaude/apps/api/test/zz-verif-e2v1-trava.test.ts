import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { cnsFromBase, completeCpf, feriadoNacional, instanteLocal, localDateString, somarDias, type DetalheAgenda, type TurnoDaGrade, type VagasDoDia } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendaJobs } from '../src/modules/agenda/agenda.jobs';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

/*
 * Verificação adversarial (e2v1): a marcação lê a agenda (as versões da grade) ANTES de travar a linha do dia
 * (agendamentos.service.ts, marcarNaTransacao: carregarAgenda e só depois travarDias; diaGerado usa agenda.versoes
 * lidas antes da trava), contra docs/AGENDA.md seção 4, passo 4 ("Lê as versões ... depois da trava"). Se a versão nova
 * (ou o encerramento) grava e solta a linha do dia enquanto a marcação espera nela, a marcação confere com a grade velha.
 * Dados sintéticos.
 */

const enabled = await pgAvailable();
type Turno = Omit<TurnoDaGrade, 'id'>;
type Pedido = ReturnType<ReturnType<TestApp['http']>['get']>;
type Resposta = Awaited<Pedido>;
const COTAS = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const turno = (diaSemana: number, vagasPorHorario: number): Turno => ({
  diaSemana,
  inicio: '08:00',
  fim: '10:00',
  modo: 'HORA_MARCADA',
  duracaoMin: 30,
  vagasPorHorario,
  fichas: null,
  cotas: COTAS,
  reservas: [],
});
const todoDia = (vagasPorHorario: number) => [0, 1, 2, 3, 4, 5, 6].map((d) => turno(d, vagasPorHorario));
const endereco = { cep: '77405070', street: 'Rua das Verificacoes', number: '10', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

describe.runIf(enabled)('verificação e2v1: a marcação confere com a grade lida antes da trava do dia', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  let urlDoTenant = '';
  const tk = { recepcao: '', gestora: '' };
  let medica = '';
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();
  const ir = (p: Pedido): Promise<Resposta> => p.then((r) => r);

  beforeAll(async () => {
    t = await startTestApp('zzverifava');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    urlDoTenant = url.toString();
    medica = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'medica')!.cpf } })).id;
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  async function criarAgenda(nome: string, vagasPorHorario: number) {
    const r = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId: medica, cbo: '225125', nome, horizonteDias: 120, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia(vagasPorHorario) } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgenda;
  }

  async function pessoa(nome: string) {
    seq++;
    const r = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: nome,
        birthDate: '1981-03-03',
        sex: 'F',
        cpf: completeCpf(`4781${String(seq).padStart(5, '0')}`),
        cns: cnsFromBase(`2781${String(seq).padStart(7, '0')}`),
        motherName: 'Mae Verificacao Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  const marcar = (agendaId: string, pacienteId: string, inicio: string) => t.http().post('/api/agenda/agendamentos').set(auth(tk.recepcao)).send({ agendaId, pacienteId, inicio, tipo: 'PRIMEIRA_CONSULTA' });

  async function esperandoTrava(c: Client, quantos: number) {
    let n = 0;
    for (let i = 0; i < 500 && n < quantos; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const q = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`);
      n = q.rows[0]!.n;
    }
    return n;
  }

  /** Outra conexão trava a linha do dia; os pedidos saem em ordem (cada um depois de o anterior esperar a trava). */
  async function emOrdemNaTrava(agendaId: string, data: string, pedidos: (() => Pedido)[]) {
    const c = new Client({ connectionString: urlDoTenant });
    await c.connect();
    const enviados: Promise<Resposta>[] = [];
    try {
      await c.query('BEGIN');
      const travada = await c.query('SELECT 1 FROM schedule_days WHERE schedule_id = $1::uuid AND date = $2::date FOR UPDATE', [agendaId, data]);
      expect(travada.rowCount).toBe(1);
      let n = 0;
      for (const [i, p] of pedidos.entries()) {
        enviados.push(ir(p()));
        n = await esperandoTrava(c, i + 1);
      }
      await c.query('COMMIT');
      const rs = await Promise.all(enviados);
      expect(n, `pedidos esperando a trava: ${JSON.stringify(rs.map((r) => [r.status, r.body?.code]))}`).toBeGreaterThanOrEqual(pedidos.length);
      return rs;
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      await c.end();
      await Promise.allSettled(enviados);
    }
  }

  const linhaDoDia = async (agendaId: string, data: string) =>
    (
      await db.$queryRaw<{ versao: string | null; capacidade: number; oferecidas: number }[]>`
        SELECT version_id::text AS versao, capacity AS capacidade, offered AS oferecidas FROM schedule_days WHERE schedule_id = ${agendaId}::uuid AND date = ${data}::date`
    )[0]!;

  it('versão nova (2 → 1 por horário) grava enquanto a marcação espera a linha do dia: a marcação passa na grade velha e a linha volta à versão velha', async () => {
    let d = somarDias(hoje, 3);
    while (feriadoNacional(d)) d = somarDias(d, 1);
    const ag = await criarAgenda('Verificacao e2v1 versao', 2);
    const [a, b, c] = [await pessoa('Ana Verificacao Teste'), await pessoa('Bia Verificacao Teste'), await pessoa('Cida Verificacao Teste')];
    const primeira = await marcar(ag.id, a, instante(d, '08:00'));
    expect(primeira.status, JSON.stringify(primeira.body)).toBe(201);

    const [versao, marcacao] = await emOrdemNaTrava(ag.id, d, [
      () =>
        t
          .http()
          .post(`/api/agenda/agendas/${ag.id}/versoes`)
          .set(auth(tk.gestora))
          .send({ vigenciaDe: d, vigenciaAte: null, motivo: 'Uma vaga por horario', turnos: todoDia(1) }),
      () => marcar(ag.id, b, instante(d, '08:00')),
    ]);
    expect(versao!.status, JSON.stringify(versao!.body)).toBe(201);
    const v2 = versao!.body.versao as { id: string; numero: number };
    // A versão nova não listou B nos afetados: B foi marcada depois (na grade velha).
    const afetadosDaResposta = (versao!.body.afetados as { agendamento: { id: string } }[]).map((x) => x.agendamento.id);

    // Controle: a mesma marcação feita agora, com a versão nova em vigor, é recusada.
    const controle = await marcar(ag.id, c, instante(d, '08:00'));
    const vagas = (await t.http().get(`/api/agenda/agendas/${ag.id}/vagas?data=${d}`).set(auth(tk.recepcao))).body as VagasDoDia;
    const linha = await linhaDoDia(ag.id, d);
    const ativosAs8 = await db.appointment.count({ where: { scheduleId: ag.id, startsAt: new Date(instante(d, '08:00')), status: { in: ['AGENDADO', 'CONFIRMADO'] } } });
    const listaDepois = (await t.http().get(`/api/agenda/afetados?agendaId=${ag.id}`).set(auth(tk.gestora))).body as { total: number; afetados: { agendamento: { id: string }; motivo: string }[] };

    const fatos = {
      marcacaoDuranteAVersao: [marcacao!.status, marcacao!.body?.code ?? null, marcacao!.body?.posicao ?? null],
      controleDepois: [controle.status, controle.body?.code ?? null],
      ativosAs8,
      afetadosDaResposta: afetadosDaResposta.length,
      listaDeAfetadosDepois: listaDepois.afetados.map((x) => [x.agendamento.id === marcacao!.body?.id ? 'B' : x.agendamento.id === primeira.body.id ? 'A' : '?', x.motivo]),
      linhaDoDia: { versaoEhANova: linha.versao === v2.id, capacidade: linha.capacidade, oferecidas: linha.oferecidas },
      telaDoDia: { versao: vagas.versao, capacidade: vagas.capacidade, ocupadas: vagas.ocupadas },
    };
    console.log('[e2v1-trava/versao]', JSON.stringify(fatos));
    // O esperado (seção 4): a marcação que esperou a trava relê a grade e recebe a mesma recusa do controle.
    expect(fatos.marcacaoDuranteAVersao.slice(0, 2), JSON.stringify(fatos)).toEqual(fatos.controleDepois);
    expect(ativosAs8, JSON.stringify(fatos)).toBe(1);
    // E a linha do dia (o retrato do AG04) fica com a versão em vigor (4 vagas: 08:00 a 10:00, 30 min, 1 por horário).
    expect(fatos.linhaDoDia, JSON.stringify(fatos)).toEqual({ versaoEhANova: true, capacidade: 4, oferecidas: 4 });
  }, 60_000);

  it('a tarefa de hora em hora (agenda) espera a linha do dia da versão nova: grava por cima os totais da grade velha', async () => {
    let d = somarDias(hoje, 6);
    while (feriadoNacional(d)) d = somarDias(d, 1);
    const ag = await criarAgenda('Verificacao e2v1 tarefa', 2);
    // A linha do dia existe (a marcação a cria).
    const primeira = await marcar(ag.id, await pessoa('Gilda Verificacao Teste'), instante(d, '08:00'));
    expect(primeira.status, JSON.stringify(primeira.body)).toBe(201);
    const c = new Client({ connectionString: urlDoTenant });
    await c.connect();
    let versao: Promise<Resposta> | null = null;
    let tarefa: Promise<unknown> | null = null;
    try {
      await c.query('BEGIN');
      await c.query('SELECT 1 FROM schedule_days WHERE schedule_id = $1::uuid AND date = $2::date FOR UPDATE', [ag.id, d]);
      versao = ir(
        t
          .http()
          .post(`/api/agenda/agendas/${ag.id}/versoes`)
          .set(auth(tk.gestora))
          .send({ vigenciaDe: d, vigenciaAte: null, motivo: 'Uma vaga por horario', turnos: todoDia(1) }),
      );
      expect(await esperandoTrava(c, 1)).toBeGreaterThanOrEqual(1);
      tarefa = t.app.get(AgendaJobs).tarefa({ tenant, db });
      expect(await esperandoTrava(c, 2)).toBeGreaterThanOrEqual(2);
      await c.query('COMMIT');
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      await c.end();
    }
    const rv = await versao!;
    expect(rv.status, JSON.stringify(rv.body)).toBe(201);
    const resultadoDaTarefa = await tarefa!;
    const v2 = rv.body.versao as { id: string };
    const linha = await linhaDoDia(ag.id, d);
    // Controle: a mesma tarefa rodada de novo, sem a corrida, grava a versão nova (só se corrige na rodada seguinte).
    await t.app.get(AgendaJobs).tarefa({ tenant, db });
    const depois = await linhaDoDia(ag.id, d);
    const fatos = {
      tarefa: resultadoDaTarefa,
      linhaDoDia: { versaoEhANova: linha.versao === v2.id, capacidade: linha.capacidade, oferecidas: linha.oferecidas },
      controleNaRodadaSeguinte: { versaoEhANova: depois.versao === v2.id, capacidade: depois.capacidade, oferecidas: depois.oferecidas },
    };
    console.log('[e2v1-trava/tarefa]', JSON.stringify(fatos));
    expect(fatos.linhaDoDia, JSON.stringify(fatos)).toEqual({ versaoEhANova: true, capacidade: 4, oferecidas: 4 });
  }, 60_000);

  it('encerrar a partir de um dia futuro enquanto a marcação espera a linha do dia: a marcação entra num dia sem grade', async () => {
    let d = somarDias(hoje, 4);
    while (feriadoNacional(d)) d = somarDias(d, 1);
    const ag = await criarAgenda('Verificacao e2v1 encerrar', 1);
    const [a, b, c] = [await pessoa('Dalva Verificacao Teste'), await pessoa('Edna Verificacao Teste'), await pessoa('Flora Verificacao Teste')];
    // A linha do dia existe (a primeira marcação a cria).
    const primeira = await marcar(ag.id, a, instante(d, '09:00'));
    expect(primeira.status, JSON.stringify(primeira.body)).toBe(201);

    const [encerrou, marcacao] = await emOrdemNaTrava(ag.id, d, [
      () => t.http().post(`/api/agenda/agendas/${ag.id}/encerrar`).set(auth(tk.gestora)).send({ motivo: 'Profissional sai da unidade', aPartirDe: d }),
      () => marcar(ag.id, b, instante(d, '08:00')),
    ]);
    expect(encerrou!.status, JSON.stringify(encerrou!.body)).toBe(200);
    const controle = await marcar(ag.id, c, instante(d, '08:30'));
    const linha = await linhaDoDia(ag.id, d);
    const ativosNoDia = await db.appointment.count({ where: { scheduleId: ag.id, date: new Date(`${d}T00:00:00Z`), status: { in: ['AGENDADO', 'CONFIRMADO'] } } });
    const fatos = {
      marcacaoDuranteOEncerramento: [marcacao!.status, marcacao!.body?.code ?? null],
      controleDepois: [controle.status, controle.body?.code ?? null],
      ativosNoDia,
      linhaDoDia: linha,
    };
    console.log('[e2v1-trava/encerrar]', JSON.stringify(fatos));
    expect(fatos.marcacaoDuranteOEncerramento, JSON.stringify(fatos)).toEqual(fatos.controleDepois);
    // Só a marcação de antes do encerramento (que fica afetada) ocupa o dia.
    expect(ativosNoDia, JSON.stringify(fatos)).toBe(1);
    expect(fatos.linhaDoDia, JSON.stringify(fatos)).toEqual({ versao: null, capacidade: 0, oferecidas: 0 });
  }, 60_000);
});
