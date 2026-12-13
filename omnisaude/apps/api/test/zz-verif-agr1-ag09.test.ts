import { completeCpf } from '@omnisaude/shared';
import { formatarValor, type GrupoResultado, type ResultadoRelatorio, type ValorCelula } from '@omnisaude/shared/relatorios';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { montarTabela } from '../../web/src/components/relatorios/resultado-tabela';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, deBrasilia, FUSO, textoDoPdf, UNIDADE_A, UNIDADE_B, UNIDADE_VOLUME, type DadosRelatorios } from './helpers/relatorios';

/**
 * Reverificação (rodada 1, sufixo agr1) da correção da entrega 4: o AG09 na tela com várias páginas (A1), a conferência
 * v1 sem o dia de agenda (A3) e os totais do AG09 contra SQL direto nas tabelas. Dados sintéticos em maio de 2032.
 *
 * Semana de 03/05/2032 (segunda) a 09/05/2032 (domingo):
 * - A (primeira unidade): Alice com 195 agendados no dia 03 e 5 no dia 05 (2 realizados, 1 aberto, 1 falta, 1 sem
 *   atendimento): 200 linhas, o fim da página 1; dia 04 só com o dia de agenda; dia 07 só com um atendimento sem
 *   agendamento. Zélia sem agendado, com dois dias de agenda (04 e 06) e um dia fechado (08). "Sem profissional" com
 *   atendimentos sem agendamento nos dias 03 e 08 (e um cancelado no 03, que não conta).
 * - B (no meio, sem linha no detalhe): Bento com dias de agenda de 03 a 07, um cancelado no 04 e um remarcado no 05 (que
 *   não contam) e um atendimento sem agendamento no 05; "Sem profissional" com um atendimento sem agendamento no 06.
 * - Volume (a última): Alice com 210 agendados no dia 04 (linhas 200 a 409: as páginas 2 e 3); Zuleica sem agendado, com
 *   dias de agenda 05 e 06; "Sem profissional" com um atendimento sem agendamento no domingo, 09.
 */

const enabled = await pgAvailable();
const PERIODO = { de: '2032-05-03', ate: '2032-05-09' };

/** As linhas de uma folha do XLSX (o número como texto; a célula vazia, ''). */
function folhaXlsx(arquivo: Buffer, nome: string): string[][] {
  const xml = strFromU8(unzipSync(new Uint8Array(arquivo))[`xl/worksheets/${nome}`]!);
  const coluna = (letras: string) => [...letras].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const texto = (s: string) =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
  return [...xml.matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map(([, linha]) => {
    const celulas: string[] = [];
    for (const [, ref, corpo] of linha!.matchAll(/<c r="([A-Z]+)\d+"[^>]*>(.*?)<\/c>/gs)) celulas[coluna(ref!)] = texto(/<v>(.*?)<\/v>/.exec(corpo!)?.[1] ?? /<t[^>]*>(.*?)<\/t>/s.exec(corpo!)?.[1] ?? '');
    return Array.from(celulas, (c) => c ?? '');
  });
}

/** Data serial do Excel → AAAA-MM-DD. */
const daSerial = (v: string) => (v ? new Date(Date.UTC(1899, 11, 30) + Number(v) * 86_400_000).toISOString().slice(0, 10) : '');

describe.runIf(enabled)('reverificação agr1: AG09 em várias páginas, a conferência v1 e os totais contra SQL', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let recepcaoA: string;
  let recepcaoB: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const pagina = async (token: string, n: number) => {
    const r = await t.http().post('/api/relatorios/fixos/AG09/executar').set(auth(token)).send({ valores: { periodo: PERIODO }, pagina: n });
    expect(r.status, JSON.stringify(r.body).slice(0, 500)).toBe(200);
    return r.body as ResultadoRelatorio;
  };
  const exportar = (token: string, formato: string) => t.http().post('/api/relatorios/fixos/AG09/exportar').set(auth(token)).send({ valores: { periodo: PERIODO }, formato }).buffer(true).parse(binario);

  beforeAll(async () => {
    t = await startTestApp('zzagr1ag09');
    d = await criarDados(t);
    const { db } = d;
    const dia = (data: string) => new Date(`${data}T00:00:00Z`);
    const { recepcao } = d.usuarios;
    const usuario = async (cpf: string, name: string) => (await db.user.create({ data: { cpf: completeCpf(cpf), name, passwordHash: 'x' }, select: { id: true } })).id;
    const zelia = await usuario('900000301', 'Zélia Teste Vazia');
    const zuleica = await usuario('900000302', 'Zuleica Teste Vazia');
    const agenda = async (code: number, unitId: string, professionalId: string, name: string) => (await db.schedule.create({ data: { code, unitId, professionalId, name, cbo: '225125' }, select: { id: true } })).id;
    const agZelia = await agenda(30001, d.unidades.a, zelia, 'Zélia manhã');
    const agZuleica = await agenda(30002, d.unidades.volume, zuleica, 'Zuleica manhã');
    const linha = (scheduleId: string, data: string, vagas: number, fechadas = 0) =>
      db.scheduleDay.create({ data: { scheduleId, date: dia(data), capacity: vagas, blocked: fechadas, offered: vagas - fechadas, closedReason: fechadas ? 'Bloqueio: teste' : null, source: 'GRADE' } });
    for (const data of ['2032-05-03', '2032-05-04', '2032-05-05']) await linha(d.agendas.manha, data, data === '2032-05-03' ? 300 : 6);
    await linha(agZelia, '2032-05-04', 6);
    await linha(agZelia, '2032-05-06', 6);
    await linha(agZelia, '2032-05-08', 6, 6);
    for (const data of ['2032-05-03', '2032-05-04', '2032-05-05', '2032-05-06', '2032-05-07']) await linha(d.agendas.pediatria, data, 4);
    await linha(d.agendas.volume, '2032-05-04', 300);
    await linha(agZuleica, '2032-05-05', 4);
    await linha(agZuleica, '2032-05-06', 4);

    // Os agendados em lote (um por minuto, a partir das 07:00 de Brasília = 10:00 UTC).
    const lote = (scheduleId: string, unitId: string, data: string, quantos: number) =>
      db.$executeRawUnsafe(
        `INSERT INTO appointments (id, schedule_id, unit_id, requesting_unit_id, patient_id, professional_id, date, starts_at, ends_at, seat, kind, status, channel, created_by, created_at)
         SELECT gen_random_uuid(), $1::uuid, $2::uuid, $2::uuid, (array[${d.pacientes.map((_, i) => `$${5 + i}::uuid`).join(',')}])[1 + g % ${d.pacientes.length}], $3::uuid, $4::date,
                $4::date + time '10:00' + g * interval '1 minute', $4::date + time '10:00' + g * interval '1 minute' + interval '20 minutes', 1, 'PRIMEIRA_CONSULTA', 'AGENDADO', 'RECEPCAO', $${5 + d.pacientes.length}::uuid, timestamp '2032-04-20 12:00'
           FROM generate_series(0, ${quantos - 1}) g`,
        scheduleId,
        unitId,
        d.profissionais.alice,
        data,
        ...d.pacientes.map((p) => p.id),
        recepcao,
      );
    await lote(d.agendas.manha, d.unidades.a, '2032-05-03', 195);
    await lote(d.agendas.volume, d.unidades.volume, '2032-05-04', 210);

    const marcar = async (scheduleId: string, unitId: string, professionalId: string, data: string, hora: string, paciente: number, status: string, extra: Record<string, unknown> = {}) => {
      const inicio = deBrasilia(data, hora);
      return (
        await db.appointment.create({
          data: {
            scheduleId,
            unitId,
            requestingUnitId: unitId,
            patientId: d.pacientes[paciente]!.id,
            professionalId,
            date: dia(data),
            startsAt: inicio,
            endsAt: new Date(inicio.getTime() + 20 * 60_000),
            seat: 1,
            kind: 'PRIMEIRA_CONSULTA',
            status: status as 'AGENDADO',
            channel: 'RECEPCAO',
            createdBy: recepcao,
            createdAt: deBrasilia('2032-04-20', '09:00'),
            ...extra,
          },
          select: { id: true },
        })
      ).id;
    };
    const atendimento = async (unitId: string, responsibleId: string | null, inicio: Date, extra: { appointmentId?: string; status?: 'ENCERRADO' | 'ABERTO' | 'CANCELADO'; realizado?: boolean } = {}) => {
      const status = extra.status ?? 'ENCERRADO';
      const e = await db.encounter.create({
        data: {
          unitId,
          patientId: d.pacientes[0]!.id,
          kind: 'AMBULATORIAL',
          status,
          appointmentId: extra.appointmentId ?? null,
          responsibleId,
          startedAt: inicio,
          endedAt: status === 'ABERTO' ? null : new Date(inicio.getTime() + 20 * 60_000),
          createdBy: recepcao,
          ...(status === 'CANCELADO' ? { cancelledAt: new Date(inicio.getTime() + 5 * 60_000), cancelledBy: recepcao, cancelReason: 'Aberto por engano' } : {}),
        },
        select: { id: true },
      });
      if (extra.realizado)
        await db.clinicalNote.create({ data: { encounterId: e.id, authorId: responsibleId ?? d.profissionais.alice, role: 'MEDICO', cbo: '225125', kind: 'SOAP', status: 'ASSINADO', signedAt: new Date(inicio.getTime() + 20 * 60_000) } });
    };
    const chegou = (data: string, hora: string) => ({ arrivedAt: deBrasilia(data, hora), arrivedBy: recepcao });
    // A, Alice, dia 05: 2 realizados, 1 aberto ("Não Atendido"), 1 falta e 1 sem atendimento.
    for (const [hora, tipo] of [
      ['08:00', 'realizado'],
      ['08:20', 'realizado'],
      ['08:40', 'aberto'],
    ] as const) {
      const id = await marcar(d.agendas.manha, d.unidades.a, d.profissionais.alice, '2032-05-05', hora, 1, 'ATENDIDO', chegou('2032-05-05', '07:50'));
      await atendimento(d.unidades.a, d.profissionais.alice, deBrasilia('2032-05-05', hora), { appointmentId: id, status: tipo === 'aberto' ? 'ABERTO' : 'ENCERRADO', realizado: tipo === 'realizado' });
    }
    await marcar(d.agendas.manha, d.unidades.a, d.profissionais.alice, '2032-05-05', '09:00', 2, 'FALTOU', { noShowAt: deBrasilia('2032-05-05', '18:00'), noShowBy: recepcao });
    await marcar(d.agendas.manha, d.unidades.a, d.profissionais.alice, '2032-05-05', '09:20', 3, 'AGENDADO');
    // Cancelado na A (não conta) no dia 03.
    await marcar(d.agendas.manha, d.unidades.a, d.profissionais.alice, '2032-05-03', '06:00', 4, 'CANCELADO', {
      cancelledAt: deBrasilia('2032-05-01', '10:00'),
      cancelledBy: recepcao,
      cancelChannel: 'TELEFONE',
      cancelReason: 'Pediu para desmarcar',
    });
    // Sem agendamento: Alice no 07 (o último dia dela), "Sem profissional" na A (03 e 08; o cancelado do 03 não conta).
    await atendimento(d.unidades.a, d.profissionais.alice, deBrasilia('2032-05-07', '10:00'), { realizado: true });
    await atendimento(d.unidades.a, null, deBrasilia('2032-05-03', '15:00'), { status: 'ABERTO' });
    await atendimento(d.unidades.a, null, deBrasilia('2032-05-08', '15:00'), { status: 'ABERTO' });
    await atendimento(d.unidades.a, null, deBrasilia('2032-05-03', '16:00'), { status: 'CANCELADO' });
    // B: o cancelado e o remarcado não contam; Bento com um sem agendamento no 05; "Sem profissional" no 06.
    await marcar(d.agendas.pediatria, d.unidades.b, d.profissionais.bento, '2032-05-04', '10:00', 1, 'CANCELADO', {
      cancelledAt: deBrasilia('2032-05-01', '10:00'),
      cancelledBy: recepcao,
      cancelChannel: 'TELEFONE',
      cancelReason: 'Pediu para desmarcar',
    });
    await marcar(d.agendas.pediatria, d.unidades.b, d.profissionais.bento, '2032-05-05', '10:00', 2, 'REMARCADO');
    await atendimento(d.unidades.b, d.profissionais.bento, deBrasilia('2032-05-05', '11:00'), { realizado: true });
    await atendimento(d.unidades.b, null, deBrasilia('2032-05-06', '11:00'), { status: 'ABERTO' });
    // Volume: "Sem profissional" no domingo.
    await atendimento(d.unidades.volume, null, deBrasilia('2032-05-09', '11:00'), { status: 'ABERTO' });

    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcaoA = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
    recepcaoB = await t.login('recepcao', UNIDADE_B, 'RECEPCAO');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  /** Os totais de cada grupo (profissional e dia) por SQL direto nas tabelas (sem as views), no escopo dado. */
  async function totaisPorSql(unidades: string[] | null): Promise<string[]> {
    const linhas = await d.db.$queryRawUnsafe<{ unidade: string; prof: string | null; dia: string; ag: number; nc: number; sa: number }[]>(
      `WITH loc AS (SELECT $1::date AS de, $2::date AS ate, $3::text AS fuso),
       ag AS (
         SELECT a.unit_id, a.professional_id AS prof, ((a.starts_at AT TIME ZONE 'UTC') AT TIME ZONE (SELECT fuso FROM loc))::date AS dia, count(*)::int AS ag,
                count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM encounters e WHERE e.appointment_id = a.id AND e.status <> 'CANCELADO' AND e.realized_at IS NOT NULL))::int AS nc
           FROM appointments a
          WHERE a.status NOT IN ('CANCELADO', 'REMARCADO')
          GROUP BY 1, 2, 3),
       sa AS (
         SELECT e.unit_id, e.responsible_id AS prof, ((e.started_at AT TIME ZONE 'UTC') AT TIME ZONE (SELECT fuso FROM loc))::date AS dia, count(*)::int AS sa
           FROM encounters e WHERE e.appointment_id IS NULL AND e.status <> 'CANCELADO' GROUP BY 1, 2, 3),
       dias AS (SELECT DISTINCT s.unit_id, s.professional_id AS prof, dd.date AS dia FROM schedule_days dd JOIN schedules s ON s.id = dd.schedule_id WHERE dd.offered > 0),
       k AS (SELECT unit_id, prof, dia FROM ag UNION SELECT unit_id, prof, dia FROM sa UNION SELECT unit_id, prof, dia FROM dias)
       SELECT u.name AS unidade, coalesce(p.social_name, p.name) AS prof, to_char(k.dia, 'YYYY-MM-DD') AS dia, coalesce(ag.ag, 0) AS ag, coalesce(ag.nc, 0) AS nc, coalesce(sa.sa, 0) AS sa
         FROM k JOIN units u ON u.id = k.unit_id LEFT JOIN users p ON p.id = k.prof
         LEFT JOIN ag ON ag.unit_id = k.unit_id AND ag.prof IS NOT DISTINCT FROM k.prof AND ag.dia = k.dia
         LEFT JOIN sa ON sa.unit_id = k.unit_id AND sa.prof IS NOT DISTINCT FROM k.prof AND sa.dia = k.dia
        WHERE k.dia BETWEEN (SELECT de FROM loc) AND (SELECT ate FROM loc) AND ($4::uuid[] IS NULL OR k.unit_id = ANY($4::uuid[]))
        ORDER BY 1, 2 NULLS LAST, 3`,
      PERIODO.de,
      PERIODO.ate,
      FUSO,
      unidades,
    );
    return linhas.map((l) => `${l.unidade} | ${l.prof ?? ''} | ${l.dia} | ${l.ag} ${l.nc} ${l.sa}`);
  }

  /** Os grupos do dia (nível 3) da aba Totais do XLSX e os rodapés do PDF. */
  async function arquivos(token: string) {
    const xlsx = (await exportar(token, 'xlsx').expect(200)).body as Buffer;
    const totais = folhaXlsx(xlsx, 'sheet2.xml');
    const titulos = totais[0]!;
    const col = (r: string) => titulos.indexOf(r);
    const dias = totais
      .slice(1)
      .filter((l) => l[0] === '3')
      .map((l) => `${l[col('Unidade')]} | ${l[col('Profissional')]} | ${daSerial(l[col('Data')]!)} | ${l[col('Total de Agendados')]} ${l[col('Total Não Compareceram')]} ${l[col('Total Sem Agenda')]}`);
    const pdf = textoDoPdf((await exportar(token, 'pdf').expect(200)).body as Buffer);
    const rodapes = [...pdf.matchAll(/Total de Agendados: (\d+) {5}Total Não Compareceram: (\d+) {5}Total Sem Agenda: (\d+)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
    return { dias, rodapes, todas: totais.length - 1 };
  }

  /** Todas as páginas da tela: os grupos (sem repetir, na ordem) e as linhas da tabela que a web monta (montarTabela). */
  async function tela(token: string) {
    const primeira = await pagina(token, 1);
    const paginas = [primeira];
    for (let n = 2; n <= primeira.paginas; n++) paginas.push(await pagina(token, n));
    const vistos = new Map<string, { g: GrupoResultado; paginas: number[] }>();
    const rodapesWeb: string[] = [];
    for (const r of paginas) {
      for (const g of r.grupos) {
        const k = `${g.nivel}|${g.inicio}|${JSON.stringify(g.valores)}`;
        vistos.set(k, { g, paginas: [...(vistos.get(k)?.paginas ?? []), r.pagina] });
      }
      for (const l of montarTabela(r).linhas) if (l.tipo === 'subtotal' && l.nivel === 3) rodapesWeb.push(l.itens.map((i) => i.valor).join(' '));
    }
    const fmt = (v: ValorCelula) => (v === null || v === undefined ? '' : String(v));
    const dias = [...vistos.values()]
      .filter(({ g }) => g.nivel === 3)
      .map(({ g }) => `${fmt(g.valores.unidade)} | ${fmt(g.valores.profissional)} | ${fmt(g.valores['data:dia'])} | ${fmt(g.totais.agendados)} ${fmt(g.totais.nao_compareceram)} ${fmt(g.totais.sem_agenda)}`);
    const linhasDetalhe = paginas.reduce((n, r) => n + r.linhas.length, 0);
    return { primeira, paginas, grupos: vistos.size, dias, rodapesWeb, linhasDetalhe, ondeAparece: [...vistos.values()].map(({ g, paginas: p }) => `${g.nivel} ${fmt(g.valores.unidade ?? null)}/${fmt(g.valores.profissional ?? null)}/${fmt(g.valores['data:dia'] ?? null)}: ${p.join(',')}`) };
  }

  it('gestão (rede), três páginas: cada grupo do PDF e do XLSX aparece na tela (e o rodapé na tabela da web), com os totais do SQL', async () => {
    const sql = await totaisPorSql(null);
    const s = await tela(gestora);
    const f = await arquivos(gestora);
    expect(s.primeira.totalLinhas).toBe(410);
    expect(s.primeira.paginas).toBe(3);
    expect(s.linhasDetalhe).toBe(410);
    expect(f.dias, 'XLSX x SQL').toEqual(sql);
    expect(s.dias, 'tela x XLSX').toEqual(f.dias);
    expect(s.grupos, 'quantos grupos na tela x na aba Totais').toBe(f.todas);
    expect(f.rodapes, 'PDF x SQL').toEqual(sql.map((l) => l.split(' | ')[3]));
    expect(s.rodapesWeb, 'rodapés da tabela da web x SQL').toEqual(sql.map((l) => l.split(' | ')[3]));
    // Onde cada grupo vazio caiu (para o relatório da reverificação).
    console.log(`AGR1 onde cada grupo aparece (gestão):\n${s.ondeAparece.join('\n')}`);
  });

  it('recepção da A (uma página, o "Sem profissional" e a Zélia no fim) e recepção da B (sem linha no detalhe): a tela tem os grupos dos arquivos', async () => {
    for (const [token, unidade] of [
      [recepcaoA, d.unidades.a],
      [recepcaoB, d.unidades.b],
    ] as const) {
      const sql = await totaisPorSql([unidade]);
      const s = await tela(token);
      const f = await arquivos(token);
      expect(f.dias).toEqual(sql);
      expect(s.dias).toEqual(f.dias);
      expect(s.grupos).toBe(f.todas);
      expect(s.rodapesWeb).toEqual(sql.map((l) => l.split(' | ')[3]));
    }
  });

  it('conferência v1 (sem o filtro do registro, como um modelo salvo antes da 0039): sem o dia de agenda, na tela, no modelo e no sintético', async () => {
    const spec = { v: 1, fonte: 'conferencia', colunas: [{ campo: 'registro' }, { campo: 'paciente' }, { campo: 'hora' }], periodo: { tipo: 'absoluto', campo: 'data', de: PERIODO.de, ate: PERIODO.ate } };
    const [{ ag, sa }] = await d.db.$queryRawUnsafe<{ ag: number; sa: number }[]>(
      `SELECT (SELECT count(*)::int FROM appointments a WHERE ((a.starts_at AT TIME ZONE 'UTC') AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date) AS ag,
              (SELECT count(*)::int FROM encounters e WHERE e.appointment_id IS NULL AND e.status <> 'CANCELADO' AND ((e.started_at AT TIME ZONE 'UTC') AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date) AS sa`,
      PERIODO.de,
      PERIODO.ate,
      FUSO,
    );
    const executar = async (especificacao: unknown) => {
      const r = await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao });
      expect(r.status, JSON.stringify(r.body).slice(0, 400)).toBe(200);
      return r.body as ResultadoRelatorio;
    };
    const r = await executar(spec);
    expect(r.totalLinhas).toBe(ag + sa);
    // O modelo salvo com a mesma especificação.
    const modelo = await t.http().post('/api/relatorios/modelos').set(auth(gestora)).send({ nome: 'Conferência v1 agr1', especificacao: spec }).expect(201);
    const doModelo = (await t.http().post(`/api/relatorios/modelos/${modelo.body.id}/executar`).set(auth(gestora)).send({}).expect(200)).body as ResultadoRelatorio;
    expect(doModelo.totalLinhas).toBe(ag + sa);
    // O sintético pelo registro e o "diferente": nenhum dia de agenda.
    const sint = await executar({ v: 1, fonte: 'conferencia', modo: 'sintetico', agrupamentos: [{ campo: 'registro' }], periodo: spec.periodo });
    expect(sint.linhas.map((l) => [l.registro, l.quantidade])).toEqual([
      ['AGENDAMENTO', ag],
      ['SEM_AGENDAMENTO', sa],
    ]);
    const dif = await executar({ ...spec, filtros: [{ campo: 'registro', operador: 'diferente', valores: ['AGENDAMENTO'] }] });
    expect(dif.totalLinhas).toBe(sa);
    // O filtro do detalhe não pede o dia de agenda; o filtro igual pede.
    const det = await executar({ ...spec, filtrosDoDetalhe: [{ campo: 'registro', operador: 'igual', valores: ['DIA_AGENDA'] }] });
    expect(det.totalLinhas).toBe(0);
    const [{ dias }] = await d.db.$queryRawUnsafe<{ dias: number }[]>(`SELECT count(*)::int AS dias FROM schedule_days WHERE offered > 0 AND date BETWEEN $1::date AND $2::date`, PERIODO.de, PERIODO.ate);
    const pedido = await executar({ ...spec, filtros: [{ campo: 'registro', operador: 'igual', valores: ['DIA_AGENDA'] }] });
    expect(pedido.totalLinhas).toBe(dias);
    expect(formatarValor('DIA_AGENDA', pedido.colunas.find((c) => c.chave === 'registro')!)).toBe('Dia de agenda');
  });
});
