import { type TenantClient } from '@omnisaude/database';
import { instanteLocal, localDateString, somarDias, type TurnoDaGrade } from '@omnisaude/shared';
import { type ResultadoRelatorio } from '@omnisaude/shared/relatorios';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * Reverificação (rodada 1, sufixo agr1) do AG04 pelo caminho real da agenda: a agenda criada pela API grava a linha de
 * todo dia do horizonte (garantirDias), com capacidade 0 fora do turno. O AG04 tem de listar só os dias de agenda e
 * bater com SQL direto nas tabelas (cotas = oferecidas; utilizadas = os que ocupam vaga, sem encaixe, cancelado e
 * remarcado), mesmo depois de bloqueio e de versão nova da grade. A fonte `vagas` do construtor continua com todos os dias.
 */
const enabled = await pgAvailable();

type Turno = Omit<TurnoDaGrade, 'id'>;
const turno = (diaSemana: number): Turno => ({
  diaSemana,
  inicio: '08:00',
  fim: '09:00',
  modo: 'HORA_MARCADA',
  duracaoMin: 30,
  vagasPorHorario: 1,
  fichas: null,
  cotas: [
    { tipo: 'PRIMEIRA_CONSULTA', cota: null },
    { tipo: 'RETORNO', cota: null },
  ],
  reservas: [],
});
const diaDaSemana = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

describe.runIf(enabled)('reverificação agr1: AG04 pelo caminho real da agenda (horizonte, bloqueio e versão nova) contra SQL', () => {
  let t: TestApp;
  let db: TenantClient;
  let fuso = '';
  let hoje = '';
  let gestora = '';
  let recepcao = '';
  let medica = '';
  let ubs = '';
  let pacientes: string[] = [];
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await startTestApp('zzagr1ag04');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    const lotada = await db.userAssignment.findFirstOrThrow({ where: { unitId: ubs, role: 'MEDICO' }, select: { userId: true } });
    medica = lotada.userId;
    pacientes = (await db.patient.findMany({ take: 6, orderBy: { createdAt: 'asc' }, select: { id: true } })).map((p) => p.id);
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  const ag04 = async (de: string, ate: string, token = gestora) => {
    const r = await t.http().post('/api/relatorios/fixos/AG04/executar').set(auth(token)).send({ valores: { periodo: { de, ate } }, pagina: 1 });
    expect(r.status, JSON.stringify(r.body).slice(0, 400)).toBe(200);
    return r.body as ResultadoRelatorio;
  };

  /** As linhas do AG04 por SQL direto nas tabelas (sem a view), da unidade. */
  const porSql = async (de: string, ate: string) =>
    (
      await db.$queryRawUnsafe<{ dia: string; agenda: string; cotas: number; utilizadas: number }[]>(
        `SELECT to_char(d.date, 'YYYY-MM-DD') AS dia, s.code::text AS agenda, d.offered AS cotas,
                (SELECT count(*)::int FROM appointments a WHERE a.schedule_id = d.schedule_id AND a.date = d.date AND NOT a.extra AND a.status NOT IN ('CANCELADO', 'REMARCADO')) AS utilizadas
           FROM schedule_days d JOIN schedules s ON s.id = d.schedule_id
          WHERE s.unit_id = $1::uuid AND d.date BETWEEN $2::date AND $3::date
            AND (d.capacity > 0 OR EXISTS (SELECT 1 FROM appointments a WHERE a.schedule_id = d.schedule_id AND a.date = d.date AND NOT a.extra AND a.status NOT IN ('CANCELADO', 'REMARCADO')))
          ORDER BY d.date, s.code`,
        ubs,
        de,
        ate,
      )
    ).map((l) => `${l.dia} ${l.agenda} ${l.cotas} ${l.utilizadas} ${l.cotas - l.utilizadas}`);

  it('só segunda e quarta (os dias do turno), o bloqueado com 0 cota e o agendado que ficou com restante negativo; nada do fim de semana; igual ao SQL', async () => {
    const criada = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(gestora))
      .send({ profissionalId: medica, cbo: '225125', nome: 'Agenda AG04 agr1', horizonteDias: 60, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: [turno(1), turno(3)] } });
    expect(criada.status, JSON.stringify(criada.body)).toBe(201);
    const agendaId = criada.body.id as string;
    const codigo = String((await db.schedule.findUniqueOrThrow({ where: { id: agendaId }, select: { code: true } })).code);

    // A agenda gravou a linha de todo dia do horizonte (o caso que o AG04 listava).
    const linhas = await db.scheduleDay.findMany({ where: { scheduleId: agendaId }, orderBy: { date: 'asc' }, select: { date: true, capacity: true } });
    const zeradas = linhas.filter((l) => l.capacity === 0).length;
    console.log(`AGR1 AG04: linhas do horizonte ${linhas.length}, com capacidade 0: ${zeradas}`);
    expect(zeradas).toBeGreaterThan(30);

    const fim = somarDias(hoje, 60);
    const dias: string[] = [];
    for (let d = somarDias(hoje, 1); d <= fim; d = somarDias(d, 1)) dias.push(d);
    const segundas = dias.filter((d) => diaDaSemana(d) === 1);
    const quartas = dias.filter((d) => diaDaSemana(d) === 3);
    const [d1, , d3, d4] = segundas;
    const [q1] = quartas;
    const marcar = async (data: string, hora: string, paciente: number) => {
      const r = await t
        .http()
        .post('/api/agenda/agendamentos')
        .set(auth(recepcao))
        .send({ agendaId, pacienteId: pacientes[paciente], inicio: instanteLocal(data, hora, fuso).toISOString(), tipo: 'PRIMEIRA_CONSULTA' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.id as string;
    };
    await marcar(d1!, '08:00', 0);
    await marcar(d4!, '08:30', 1);
    await marcar(q1!, '08:00', 2);
    const cancelado = await marcar(q1!, '08:30', 3);
    const canc = await t.http().post(`/api/agenda/agendamentos/${cancelado}/cancelar`).set(auth(recepcao)).send({ canal: 'TELEFONE', motivo: 'Pediu para desmarcar' });
    expect([201, 200]).toContain(canc.status);
    // Bloqueio do dia inteiro: a segunda com agendado (0 cota, 1 utilizada, -1) e a quarta seguinte sem ninguém (0 cota).
    for (const d of [d1!, quartas[1]!]) {
      const b = await t.http().post('/api/agenda/bloqueios').set(auth(gestora)).send({ escopo: 'AGENDA', agendaId, diaInteiro: true, de: d, ate: d, motivo: 'Reunião da equipe' });
      expect(b.status, JSON.stringify(b.body)).toBe(201);
    }
    // Versão nova a partir da terceira segunda, só com a quarta-feira: as segundas dali em diante saem (capacidade 0),
    // menos a d4, que tem agendado (fica com 0 cota e restante -1).
    const v = await t
      .http()
      .post(`/api/agenda/agendas/${agendaId}/versoes`)
      .set(auth(gestora))
      .send({ vigenciaDe: d3, vigenciaAte: null, motivo: 'Sem a segunda-feira', turnos: [turno(3)] });
    expect(v.status, JSON.stringify(v.body)).toBe(201);

    const r = await ag04(hoje, fim);
    const minhas = r.linhas.filter((l) => l.agenda_codigo === codigo);
    const esperado = [...segundas.filter((d) => d < d3! || d === d4), ...quartas].sort();
    // O dia de hoje entra se for segunda ou quarta.
    if ([1, 3].includes(diaDaSemana(hoje))) esperado.unshift(hoje);
    expect(minhas.map((l) => l['data:dia'])).toEqual(esperado);
    const linha = (l: Record<string, unknown>) => `${l['data:dia']} ${l.agenda_codigo} ${l.total_cotas} ${l.total_utilizadas} ${l.total_restante}`;
    expect(minhas.filter((l) => [d1, d4, q1, quartas[1]].includes(l['data:dia'] as string)).map(linha)).toEqual(
      [`${d1} ${codigo} 0 1 -1`, `${q1} ${codigo} 2 1 1`, `${quartas[1]} ${codigo} 0 0 0`, `${d4} ${codigo} 0 1 -1`].sort(),
    );
    // A unidade inteira (com as agendas da carga de demonstração) contra o SQL, linha a linha e no total da unidade.
    const daUbs = r.linhas.filter((l) => l.unidade === 'UBS Centro').map(linha);
    const sql = await porSql(hoje, fim);
    // (Na data, o AG04 ordena pela agenda; a comparação é sem a ordem dentro do dia.)
    expect([...daUbs].sort()).toEqual([...sql].sort());
    const nivel1 = r.grupos.find((g) => g.nivel === 1 && g.valores.unidade === 'UBS Centro')!;
    const soma = (i: number) => sql.reduce((n, l) => n + Number(l.split(' ')[i]), 0);
    expect(nivel1.totais).toEqual({ total_cotas: soma(2), total_utilizadas: soma(3), total_restante: soma(2) - soma(3) });

    // A fonte vagas do construtor continua com todo dia do horizonte (sem o filtro do AG04).
    const construtor = await t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(gestora))
      .send({
        especificacao: {
          v: 1,
          fonte: 'vagas',
          colunas: [{ campo: 'data' }, { campo: 'vagas' }, { campo: 'dia_de_agenda' }],
          filtros: [{ campo: 'agenda_codigo', operador: 'igual', valores: [codigo] }],
          periodo: { tipo: 'absoluto', campo: 'data', de: hoje, ate: fim },
        },
      });
    expect(construtor.status, JSON.stringify(construtor.body).slice(0, 400)).toBe(200);
    const todas = await db.scheduleDay.count({ where: { scheduleId: agendaId, date: { gte: new Date(`${hoje}T00:00:00Z`), lte: new Date(`${fim}T00:00:00Z`) } } });
    expect(construtor.body.totalLinhas).toBe(todas);
  });
});
