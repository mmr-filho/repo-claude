import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf, instanteLocal, type DetalheAgenda, type DetalheAgendamento, type TurnoDaGrade } from '@omnisaude/shared';
import { AG04, AG09, type DefinicaoRelatorioFixo, type GrupoResultado, type ResultadoRelatorio } from '@omnisaude/shared/relatorios';
import { strFromU8, unzipSync } from 'fflate';
import { mkdirSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, lerCsv, textoDoPdf } from './helpers/relatorios';

/**
 * Verificação adversarial da entrega 4 (AG): os dados sintéticos montados pelos caminhos reais da API (agenda gerada,
 * marcação, encaixe, remarcação, remarcação depois da falta, cancelamento, chegada em lote, fechamento do dia com
 * faltas, atendimento realizado, acadêmico validado e não validado, evasão, cancelado por engano, chegada desfeita,
 * data passada, sem agendamento de vários tipos, dia de agenda sem agendado, duas unidades), os totais esperados de
 * cada AG calculados por SQL próprio nas tabelas (não nas views bi.rel_*) e comparados com a tela, o XLSX, o CSV e o PDF.
 */
const enabled = await pgAvailable();
const SAIDA = '/tmp/claude-0/s/065726416307/scratchpad/fase1/relatorios-ag/verificar-dados/saida';

type Turno = Omit<TurnoDaGrade, 'id'>;
const COTAS_LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
/** Segunda a sexta (o fim de semana sem turno). */
const diasUteis = (inicio: string, fim: string): Turno[] =>
  [1, 2, 3, 4, 5].map((diaSemana) => ({ diaSemana, inicio, fim, modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario: 1, fichas: null, cotas: COTAS_LIVRES, reservas: [] }));
const endereco = { cep: '77405080', street: 'Rua da Verificacao', number: '10', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const UBS = 'UBS Centro';
const UPA = 'UPA 24h Norte';
const HOSP = 'Hospital Municipal São Lucas';
const PERIODO = { de: '2026-11-23', ate: '2026-11-27' };
const SOAP = { kind: 'SOAP', subjective: 'Queixa sintetica de verificacao', objective: 'Exame sintetico sem alteracoes', assessment: 'Avaliacao sintetica', codes: [{ system: 'CID10', code: 'J06.9' }] };

type Linha = Record<string, unknown>;

/** As linhas de uma folha do XLSX (`xl/worksheets/<nome>`), célula a célula (o número como texto; a célula vazia, ''). */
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

describe.runIf(enabled)('verificação AG (agv1): dados pela API x SQL próprio x tela, XLSX, CSV e PDF', () => {
  let t: TestApp;
  let db: TenantClient;
  let fuso = '';
  const tk = { recepcao: '', gestora: '', medica: '', academica: '', recepcaoUpa: '', gestoraUpa: '', medicaUpa: '' };
  const id = { medica: '', enfermeiro: '', ubs: '', upa: '' };
  const ag = { a1: null as unknown as DetalheAgenda, a2: null as unknown as DetalheAgenda, b1: null as unknown as DetalheAgenda, b2: null as unknown as DetalheAgenda };
  /** Ids dos agendamentos e atendimentos montados (para conferir no fim). */
  const g: Record<string, string> = {};
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  async function ok(r: Promise<{ status: number; body: unknown }> | { status: number; body: unknown }, esperado = [200, 201]) {
    const res = await r;
    expect(esperado, JSON.stringify(res.body)).toContain(res.status);
    return res.body as Record<string, unknown>;
  }

  /** Troca o relógio da agenda (AgendasService.agora: o da agenda, do atendimento, da recepção e do dia) enquanto `fn` roda. */
  async function comRelogio<T>(data: string, hora: string, fn: () => Promise<T>): Promise<T> {
    const agendas = t.app.get(AgendasService);
    const antes = agendas.agora;
    const fixo = instanteLocal(data, hora, fuso).getTime();
    agendas.agora = () => new Date(fixo);
    try {
      return await fn();
    } finally {
      agendas.agora = antes;
    }
  }

  async function criarAgenda(token: string, profissionalId: string, cbo: string, nome: string, turnos: Turno[]) {
    return (await ok(post('/api/agenda/agendas', token, { profissionalId, cbo, nome, horizonteDias: 30, grade: { vigenciaDe: '2026-11-16', vigenciaAte: null, turnos } }))) as unknown as DetalheAgenda;
  }

  /** Pessoa sintética (CPF e CNS gerados com dígitos válidos; nome inventado). */
  async function pessoa(nome: string, sexo: 'F' | 'M' = 'F') {
    seq++;
    const cpf = completeCpf(`5814${String(seq).padStart(5, '0')}`);
    const cns = cnsFromBase(`2814${String(seq).padStart(7, '0')}`);
    const r = await ok(post('/api/patients', tk.recepcao, { name: nome, birthDate: '1970-05-20', sex: sexo, cpf, cns, motherName: 'Mae Sintetica Verificacao', address: endereco, confirmNotDuplicate: true }));
    return r.id as string;
  }

  const marcar = async (agenda: DetalheAgenda, token: string, pacienteId: string, data: string, hora: string) =>
    (await ok(post('/api/agenda/agendamentos', token, { agendaId: agenda.id, pacienteId, inicio: instante(data, hora), tipo: 'PRIMEIRA_CONSULTA' }))) as unknown as DetalheAgendamento;
  const chegada = async (agendamentoId: string, token: string) => (await ok(post(`/api/agenda/agendamentos/${agendamentoId}/chegada`, token))).atendimentoId as string;

  /** O médico conduz e realiza: inicia, registra, assina e encerra (alta). */
  async function realizar(atendimentoId: string, token: string) {
    await ok(post(`/api/clinical/encounters/${atendimentoId}/start`, token));
    const n = await ok(post(`/api/clinical/encounters/${atendimentoId}/notes`, token, SOAP));
    await ok(post(`/api/clinical/notes/${n.id as string}/sign`, token));
    await ok(post(`/api/clinical/encounters/${atendimentoId}/close`, token, { outcome: 'ALTA' }));
  }
  /** O acadêmico conduz (preceptora: a médica), registra, envia e encerra; com `validar`, a preceptora valida. */
  async function academico(atendimentoId: string, validar: boolean) {
    await ok(post(`/api/atendimento/encounters/${atendimentoId}/academico`, tk.academica, { preceptorId: id.medica }));
    const n = await ok(post(`/api/clinical/encounters/${atendimentoId}/notes`, tk.academica, SOAP));
    await ok(post(`/api/atendimento/notes/${n.id as string}/enviar`, tk.academica));
    await ok(post(`/api/clinical/encounters/${atendimentoId}/close`, tk.academica, { outcome: 'ALTA' }));
    if (validar) await ok(post(`/api/atendimento/notes/${n.id as string}/validar`, tk.medica, {}));
  }
  const acolher = async (pacienteId: string, token: string, kind: string) => (await ok(post('/api/reception/check-in', token, { patientId: pacienteId, kind, semAgendamento: true }))).id as string;

  beforeAll(async () => {
    t = await startTestApp('agv1dados');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    const usuario = async (key: string) => (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === key)!.cpf } })).id;
    id.medica = await usuario('medica');
    id.enfermeiro = await usuario('enfermeiro');
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: UBS } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: UPA } })).id;
    tk.recepcao = await t.login('recepcao', UBS, 'RECEPCAO');
    tk.gestora = await t.login('gestora', UBS, 'GESTOR');
    tk.medica = await t.login('medica', UBS, 'MEDICO');
    tk.academica = await t.login('academica', UBS, 'ACADEMICO');
    tk.recepcaoUpa = await t.login('recepcao', UPA, 'RECEPCAO');
    tk.gestoraUpa = await t.login('gestora', UPA, 'GESTOR');
    tk.medicaUpa = await t.login('medica', UPA, 'MEDICO');

    // Segunda, 16/11/2026: as agendas (de segunda a sexta; a A2 e a B2 ficam sem ninguém marcado na semana).
    await comRelogio('2026-11-16', '07:00', async () => {
      ag.a1 = await criarAgenda(tk.gestora, id.medica, '225125', 'Clinica A1 verificacao', diasUteis('07:00', '10:00'));
      ag.a2 = await criarAgenda(tk.gestora, id.enfermeiro, '223505', 'Enfermagem A2 verificacao', diasUteis('13:00', '14:00'));
      ag.b1 = await criarAgenda(tk.gestoraUpa, id.medica, '225125', 'Clinica B1 verificacao', diasUteis('07:00', '09:00'));
      ag.b2 = await criarAgenda(tk.gestoraUpa, id.enfermeiro, '223505', 'Enfermagem B2 verificacao', diasUteis('13:00', '14:00'));
    });

    const p: Record<string, string> = {};
    for (const [k, nome, sexo] of [
      ['p1', 'Abigail Realizada Verif', 'F'],
      ['p2', 'Benedita Academica Validada Verif', 'F'],
      ['p3', 'Celeste Academica Pendente Verif', 'F'],
      ['p4', 'Doralice Cancelada Verif', 'F'],
      ['p5', 'Edite Remarcada Verif', 'F'],
      ['p6', 'Fausto Falta Remarcada Verif', 'M'],
      ['p7', 'Gilda Encaixe Verif', 'F'],
      ['p8', 'Heitor Urgencia Sem Agenda Verif', 'M'],
      ['p9', 'Iolanda Sem Profissional Verif', 'F'],
      ['p10', 'Jandira Cancelado Engano Verif', 'F'],
      ['p11', 'Lauro Chegada Desfeita Verif', 'M'],
      ['p12', 'Marcio Evasao Verif', 'M'],
      ['p13', 'Nadir Data Passada Verif', 'F'],
      ['p14', 'Otilia Atendimento Cancelado Verif', 'F'],
      ['p15', 'Pietra Pendente Verif', 'F'],
      ['p16', 'Quiteria Lote Verif', 'F'],
      ['p17', 'Rosalvo Domiciliar Verif', 'M'],
      ['q1', 'Silvana Upa Realizada Verif', 'F'],
      ['q2', 'Tadeu Upa Falta Verif', 'M'],
      ['q3', 'Ursula Upa Cancelada Verif', 'F'],
      ['q4', 'Valdo Upa Remarcado Verif', 'M'],
      ['q5', 'Wanda Upa Sem Profissional Verif', 'F'],
      ['q6', 'Xenia Upa Noite Verif', 'F'],
    ] as const)
      p[k] = await pessoa(nome, sexo);

    // Sexta, 20/11: as marcações da semana de 23 a 27.
    await comRelogio('2026-11-20', '08:00', async () => {
      const seg = '2026-11-23';
      const ter = '2026-11-24';
      const qui = '2026-11-26';
      g.p1 = (await marcar(ag.a1, tk.recepcao, p.p1!, seg, '07:00')).id;
      g.p2 = (await marcar(ag.a1, tk.recepcao, p.p2!, seg, '07:30')).id;
      g.p3 = (await marcar(ag.a1, tk.recepcao, p.p3!, seg, '08:00')).id;
      g.p4 = (await marcar(ag.a1, tk.recepcao, p.p4!, seg, '08:30')).id;
      g.p5 = (await marcar(ag.a1, tk.recepcao, p.p5!, seg, '09:00')).id;
      g.p6 = (await marcar(ag.a1, tk.recepcao, p.p6!, seg, '09:30')).id;
      g.p11 = (await marcar(ag.a1, tk.recepcao, p.p11!, ter, '07:00')).id;
      g.p12 = (await marcar(ag.a1, tk.recepcao, p.p12!, ter, '07:30')).id;
      g.p13 = (await marcar(ag.a1, tk.recepcao, p.p13!, ter, '08:00')).id;
      g.p14 = (await marcar(ag.a1, tk.recepcao, p.p14!, ter, '08:30')).id;
      g.p16 = (await marcar(ag.a1, tk.recepcao, p.p16!, '2026-11-25', '07:00')).id;
      g.p15 = (await marcar(ag.a1, tk.recepcao, p.p15!, qui, '07:00')).id;
      g.q1 = (await marcar(ag.b1, tk.recepcaoUpa, p.q1!, seg, '07:00')).id;
      g.q2 = (await marcar(ag.b1, tk.recepcaoUpa, p.q2!, seg, '07:30')).id;
      g.q3 = (await marcar(ag.b1, tk.recepcaoUpa, p.q3!, seg, '08:00')).id;
      g.q4 = (await marcar(ag.b1, tk.recepcaoUpa, p.q4!, ter, '07:00')).id;
    });

    // Segunda, 23/11.
    await comRelogio('2026-11-23', '06:50', async () => {
      g.e1 = await chegada(g.p1!, tk.recepcao);
      await ok(post(`/api/agenda/agendamentos/${g.p2}/confirmar`, tk.recepcao, { canal: 'TELEFONE' }));
      const lote = await ok(post('/api/atendimento/dia/chegadas', tk.recepcao, { agendamentoIds: [g.p2, g.p3] }), [200]);
      g.lote = JSON.stringify(lote);
      await ok(post(`/api/agenda/agendamentos/${g.p4}/cancelar`, tk.recepcao, { motivo: 'Pediu para desmarcar', canal: 'TELEFONE' }));
      g.q1e = await chegada(g.q1!, tk.recepcaoUpa);
      await ok(post(`/api/agenda/agendamentos/${g.q3}/cancelar`, tk.recepcaoUpa, { motivo: 'Pediu para desmarcar', canal: 'TELEFONE' }));
    });
    const atendimentoDe = async (agendamentoId: string) => (await db.encounter.findFirstOrThrow({ where: { appointmentId: agendamentoId } })).id;
    g.e2 = await atendimentoDe(g.p2!);
    g.e3 = await atendimentoDe(g.p3!);
    await comRelogio('2026-11-23', '07:05', async () => {
      await realizar(g.e1!, tk.medica);
      await academico(g.e2!, true);
      await academico(g.e3!, false);
      await realizar(g.q1e!, tk.medicaUpa);
    });
    await comRelogio('2026-11-23', '07:40', async () => {
      // Remarcação: o anterior passa a Remarcado e o novo fica na quarta.
      const r = await ok(post(`/api/agenda/agendamentos/${g.p5}/remarcar`, tk.recepcao, { inicio: instante('2026-11-25', '09:00'), motivo: 'Pediu outro dia', canal: 'TELEFONE' }));
      g.p5n = (r.novo as { id: string }).id;
      // UPA: remarca o de terça para quinta.
      const r2 = await ok(post(`/api/agenda/agendamentos/${g.q4}/remarcar`, tk.recepcaoUpa, { inicio: instante('2026-11-26', '07:00'), motivo: 'Pediu outro dia', canal: 'TELEFONE' }));
      g.q4n = (r2.novo as { id: string }).id;
      // Encaixe na segunda às 09:45 (no turno, fora dos horários da grade).
      const enc = await ok(post('/api/agenda/encaixes', tk.recepcao, { agendaId: ag.a1.id, pacienteId: p.p7, data: '2026-11-23', hora: '09:45', tipo: 'PRIMEIRA_CONSULTA', motivo: 'Encaixe de verificacao' }));
      g.p7 = enc.id as string;
    });
    await comRelogio('2026-11-23', '09:50', async () => {
      g.e7 = await chegada(g.p7!, tk.recepcao);
      await realizar(g.e7!, tk.medica);
    });
    // Sem agendamento: urgência realizada pela médica; ambulatorial que ninguém iniciou (sem profissional); um cancelado por engano.
    await comRelogio('2026-11-23', '10:30', async () => {
      g.e8 = await acolher(p.p8!, tk.recepcao, 'URGENCIA');
      await realizar(g.e8!, tk.medica);
    });
    await comRelogio('2026-11-23', '11:00', async () => {
      g.e9 = await acolher(p.p9!, tk.recepcao, 'AMBULATORIAL');
    });
    await comRelogio('2026-11-23', '11:15', async () => {
      g.e10 = await acolher(p.p10!, tk.recepcao, 'AMBULATORIAL');
      await ok(post(`/api/atendimento/encounters/${g.e10}/cancelar`, tk.recepcao, { motivo: 'Aberto por engano' }));
    });
    await comRelogio('2026-11-23', '10:40', async () => {
      g.q5e = await acolher(p.q5!, tk.recepcaoUpa, 'URGENCIA');
    });

    // Terça, 24/11: o fechamento da segunda (faltas), a chegada desfeita, a evasão, o atendimento cancelado por engano.
    await comRelogio('2026-11-24', '06:30', async () => {
      g.fech1 = JSON.stringify(await ok(post('/api/atendimento/dia/fechamento', tk.recepcao, { data: '2026-11-23' }), [200]));
      g.fech1upa = JSON.stringify(await ok(post('/api/atendimento/dia/fechamento', tk.recepcaoUpa, { data: '2026-11-23' }), [200]));
    });
    await comRelogio('2026-11-24', '06:50', async () => {
      g.e11 = await chegada(g.p11!, tk.recepcao);
      await ok(post(`/api/atendimento/agendamentos/${g.p11}/desfazer-chegada`, tk.recepcao, { motivo: 'Chegada na pessoa errada' }), [200]);
      g.e12 = await chegada(g.p12!, tk.recepcao);
      g.e14 = await chegada(g.p14!, tk.recepcao);
      await ok(post(`/api/atendimento/encounters/${g.e14}/cancelar`, tk.recepcao, { motivo: 'Aberto por engano' }), [200]);
    });
    await comRelogio('2026-11-24', '07:35', async () => {
      await ok(post(`/api/clinical/encounters/${g.e12}/start`, tk.medica));
      await ok(post(`/api/clinical/encounters/${g.e12}/close`, tk.medica, { outcome: 'EVASAO' }));
    });
    await comRelogio('2026-11-24', '10:00', async () => {
      // Remarcação depois da falta: a falta continua na segunda; o novo fica na sexta.
      const r = await ok(post(`/api/agenda/agendamentos/${g.p6}/remarcar`, tk.recepcao, { inicio: instante('2026-11-27', '07:00'), motivo: 'Faltou e pediu outro dia', canal: 'TELEFONE' }));
      g.p6n = (r.novo as { id: string }).id;
    });

    // Quarta, 25/11: o fechamento da terça; o remarcado chega na data nova; a chegada em lote do confirmado.
    await comRelogio('2026-11-25', '06:30', async () => {
      g.fech2 = JSON.stringify(await ok(post('/api/atendimento/dia/fechamento', tk.recepcao, { data: '2026-11-24' }), [200]));
    });
    await comRelogio('2026-11-25', '06:50', async () => {
      await ok(post(`/api/agenda/agendamentos/${g.p16}/confirmar`, tk.recepcao, { canal: 'TELEFONE' }));
      await ok(post('/api/atendimento/dia/chegadas', tk.recepcao, { agendamentoIds: [g.p16] }), [200]);
      g.e16 = await atendimentoDe(g.p16!);
      await realizar(g.e16, tk.medica);
    });
    await comRelogio('2026-11-25', '08:55', async () => {
      g.e5 = await chegada(g.p5n!, tk.recepcao);
      await realizar(g.e5!, tk.medica);
    });

    // Quinta, 26/11: a data passada do agendado de terça (que faltou) e a domiciliar sem agendamento de quarta.
    await comRelogio('2026-11-26', '09:00', async () => {
      const dp = await ok(post('/api/atendimento/data-passada', tk.medica, { pacienteId: p.p13, data: '2026-11-24', agendamentoId: g.p13, motivo: 'Registro em atraso de verificacao' }));
      g.e13 = ((dp.atendimento as { id?: string } | undefined)?.id ?? (dp.id as string)) as string;
      const n = await ok(post(`/api/clinical/encounters/${g.e13}/notes`, tk.medica, SOAP));
      await ok(post(`/api/clinical/notes/${n.id as string}/sign`, tk.medica));
      await ok(post(`/api/clinical/encounters/${g.e13}/close`, tk.medica, { outcome: 'ALTA' }));
      const dp2 = await ok(post('/api/atendimento/data-passada', tk.medica, { pacienteId: p.p17, data: '2026-11-25', horario: '14:00', tipo: 'DOMICILIAR', motivo: 'Visita domiciliar registrada depois' }));
      g.e17 = ((dp2.atendimento as { id?: string } | undefined)?.id ?? (dp2.id as string)) as string;
      const n2 = await ok(post(`/api/clinical/encounters/${g.e17}/notes`, tk.medica, SOAP));
      await ok(post(`/api/clinical/notes/${n2.id as string}/sign`, tk.medica));
      await ok(post(`/api/clinical/encounters/${g.e17}/close`, tk.medica, { outcome: 'ALTA' }));
    });
    // Sexta, 27/11 às 23:30 (02:30 de sábado em UTC): urgência sem agendamento na UPA que ninguém iniciou.
    await comRelogio('2026-11-27', '23:30', async () => {
      g.q6e = await acolher(p.q6!, tk.recepcaoUpa, 'URGENCIA');
    });
    mkdirSync(SAIDA, { recursive: true });
    writeFileSync(`${SAIDA}/ids.json`, JSON.stringify({ g, p, ag: Object.fromEntries(Object.entries(ag).map(([k, v]) => [k, { id: v.id, codigo: (v as unknown as { codigo: unknown }).codigo }])) }, null, 2));
  }, 600_000);
  afterAll(async () => {
    await t?.close();
  });

  const executar = async (token: string, def: DefinicaoRelatorioFixo, valores: Record<string, unknown>, pagina = 1) => {
    const r = await t.http().post(`/api/relatorios/fixos/${def.id}/executar`).set(auth(token)).send({ valores, pagina });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as ResultadoRelatorio;
  };
  /** Todas as páginas da tela: as linhas e os grupos que cada página traz (como a web mostra). */
  async function tela(token: string, def: DefinicaoRelatorioFixo, valores: Record<string, unknown>) {
    const primeira = await executar(token, def, valores);
    const paginas = [primeira];
    for (let n = 2; n <= primeira.paginas; n++) paginas.push(await executar(token, def, valores, n));
    return { primeira, linhas: paginas.flatMap((x) => x.linhas), grupos: paginas.flatMap((x) => x.grupos) };
  }
  const exportar = (token: string, def: DefinicaoRelatorioFixo, valores: Record<string, unknown>, formato: string) =>
    t.http().post(`/api/relatorios/fixos/${def.id}/exportar`).set(auth(token)).send({ valores, formato }).buffer(true).parse(binario);

  async function despejar(nome: string, token: string, def: DefinicaoRelatorioFixo, valores: Record<string, unknown>) {
    const tl = await tela(token, def, valores);
    const xlsx = await exportar(token, def, valores, 'xlsx');
    const csv = await exportar(token, def, valores, 'csv');
    const pdf = await exportar(token, def, valores, 'pdf');
    const totais = xlsx.status === 200 ? folhaXlsx(xlsx.body as Buffer, 'sheet2.xml') : [];
    const dados = xlsx.status === 200 ? folhaXlsx(xlsx.body as Buffer, 'sheet1.xml') : [];
    const texto = pdf.status === 200 ? textoDoPdf(pdf.body as Buffer) : '';
    writeFileSync(
      `${SAIDA}/${nome}.json`,
      JSON.stringify(
        { tela: { ...tl.primeira, linhas: tl.linhas, grupos: tl.grupos }, xlsxTotais: totais, xlsxDados: dados, csv: csv.status === 200 ? lerCsv((csv.body as Buffer).toString('utf8')) : csv.status },
        null,
        1,
      ),
    );
    writeFileSync(`${SAIDA}/${nome}.pdf.txt`, texto);
    return { tl, totais, dados, texto, csv: lerCsv((csv.body as Buffer).toString('utf8')), xlsxStatus: xlsx.status, pdfStatus: pdf.status };
  }

  // ─── O esperado por SQL próprio, nas tabelas ────────────────────────────────

  type Grupo = (string | number)[];
  const ordenar = (gs: Grupo[]) => [...gs].map((x) => JSON.stringify(x)).sort();
  /** Data serial do Excel (dias desde 30/12/1899) → aaaa-mm-dd; o resto como veio. */
  const dataDoExcel = (s: string) => (/^\d{5}$/.test(s) ? new Date(Date.UTC(1899, 11, 30) + Number(s) * 86_400_000).toISOString().slice(0, 10) : s);
  /** Os grupos da tela: [nível, chave de cada nível até o dele, totais]. */
  const gruposDaTela = (gs: GrupoResultado[], chaves: string[], totais: string[]): Grupo[] =>
    gs.map((x) => [x.nivel, ...chaves.slice(0, x.nivel).map((k) => String(x.valores[k] ?? '')), ...totais.map((k) => Number(x.totais[k] ?? 0))]);
  /** Os mesmos grupos lidos da folha Totais do XLSX (as colunas pelos títulos; os totais depois de "Linhas"). */
  function gruposDoXlsx(folha: string[][], titulos: string[], nTotais: number): Grupo[] {
    const [cab, ...linhas] = folha;
    const idx = titulos.map((x) => cab!.indexOf(x));
    expect(
      idx.every((i) => i >= 0),
      `títulos ${titulos.join(', ')} em ${cab!.join(' | ')}`,
    ).toBe(true);
    const iLinhas = cab!.indexOf('Linhas');
    return linhas
      .filter((l) => /^\d+$/.test(l[0] ?? ''))
      .map((l) => {
        const nivel = Number(l[0]);
        return [nivel, ...idx.slice(0, nivel).map((i) => dataDoExcel(l[i] ?? '')), ...l.slice(iLinhas + 1, iLinhas + 1 + nTotais).map((v) => Number(v || 0))];
      });
  }
  /** Soma os totais das folhas (o último nível do SQL) por prefixo de chave, para os níveis de fora. */
  function comNiveisDeFora(folhas: Grupo[], niveis: number, nTotais: number): Grupo[] {
    const saida = new Map<string, Grupo>();
    for (const f of folhas) {
      const chaves = f.slice(0, niveis);
      const totais = f.slice(niveis) as number[];
      for (let n = 1; n <= niveis; n++) {
        const k = JSON.stringify(chaves.slice(0, n));
        const atual = saida.get(k) ?? [n, ...chaves.slice(0, n), ...Array(nTotais).fill(0)];
        for (let i = 0; i < nTotais; i++) (atual[1 + n + i] as number) += totais[i]!;
        saida.set(k, atual);
      }
    }
    return [...saida.values()];
  }
  const sql = <T = Linha>(texto: string, ...params: unknown[]) => db.$queryRawUnsafe<T[]>(texto, ...params);

  /** AG09 pelo SQL próprio: [unidade, profissional, dia, agendados, não compareceram, sem agenda] por profissional e dia. */
  async function esperadoAg09(de: string, ate: string, unidadeId: string | null): Promise<Grupo[]> {
    const linhas = await sql<{ unidade: string; profissional: string; dia: string; agendados: number; nao_comp: number; sem_agenda: number }>(
      `WITH ag AS (
         SELECT a.unit_id, a.professional_id AS prof, a.date AS dia, count(*)::int AS agendados,
                count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM encounters e WHERE e.appointment_id = a.id AND e.status <> 'CANCELADO' AND e.realized_at IS NOT NULL))::int AS nao_comp
           FROM appointments a
          WHERE a.date BETWEEN $1::date AND $2::date AND a.status NOT IN ('CANCELADO', 'REMARCADO')
          GROUP BY 1, 2, 3),
       sa AS (
         SELECT e.unit_id, e.responsible_id AS prof, (e.started_at AT TIME ZONE 'UTC' AT TIME ZONE $3)::date AS dia, count(*)::int AS sem_agenda
           FROM encounters e
          WHERE e.appointment_id IS NULL AND e.status <> 'CANCELADO' AND (e.started_at AT TIME ZONE 'UTC' AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
          GROUP BY 1, 2, 3),
       dias AS (
         SELECT DISTINCT s.unit_id, s.professional_id AS prof, d.date AS dia
           FROM schedule_days d JOIN schedules s ON s.id = d.schedule_id
          WHERE d.offered > 0 AND d.date BETWEEN $1::date AND $2::date),
       k AS (SELECT unit_id, prof, dia FROM ag UNION SELECT unit_id, prof, dia FROM sa UNION SELECT unit_id, prof, dia FROM dias)
       SELECT u.name AS unidade, coalesce(pr.social_name, pr.name, '') AS profissional, k.dia::text AS dia,
              coalesce(ag.agendados, 0)::int AS agendados, coalesce(ag.nao_comp, 0)::int AS nao_comp, coalesce(sa.sem_agenda, 0)::int AS sem_agenda
         FROM k JOIN units u ON u.id = k.unit_id LEFT JOIN users pr ON pr.id = k.prof
         LEFT JOIN ag ON ag.unit_id = k.unit_id AND ag.prof IS NOT DISTINCT FROM k.prof AND ag.dia = k.dia
         LEFT JOIN sa ON sa.unit_id = k.unit_id AND sa.prof IS NOT DISTINCT FROM k.prof AND sa.dia = k.dia
        WHERE ($4::uuid IS NULL OR k.unit_id = $4::uuid)`,
      de,
      ate,
      fuso,
      unidadeId,
    );
    return comNiveisDeFora(
      linhas.map((l) => [l.unidade, l.profissional, l.dia, l.agendados, l.nao_comp, l.sem_agenda]),
      3,
      3,
    );
  }

  const VALORES = { periodo: PERIODO };

  it('AG09 (gestão, rede): o SQL próprio, a folha Totais do XLSX e o PDF batem; a tela traz todos os grupos com os totais', async () => {
    const esperado = await esperadoAg09(PERIODO.de, PERIODO.ate, null);
    const r = await despejar('AG09', tk.gestora, AG09, VALORES);
    const xlsx = gruposDoXlsx(r.totais, ['Unidade', 'Profissional', 'Data'], 3);
    expect(ordenar(xlsx)).toEqual(ordenar(esperado));
    // O PDF: cada rodapé do profissional no dia sai uma vez por grupo esperado.
    const rodape = (x: Grupo) => `Total de Agendados: ${x[4]}     Total Não Compareceram: ${x[5]}     Total Sem Agenda: ${x[6]}`;
    const contar = (texto: string, trecho: string) => texto.split(trecho).length - 1;
    for (const x of esperado.filter((y) => y[0] === 3)) expect(contar(r.texto, rodape(x)), rodape(x)).toBe(esperado.filter((y) => y[0] === 3 && rodape(y) === rodape(x)).length);
    expect(r.texto).toContain('Profissional: Sem profissional');
    // A tela (todas as páginas, como a web mostra): os mesmos grupos.
    const tela = gruposDaTela(r.tl.grupos, ['unidade', 'profissional', 'data:dia'], ['agendados', 'nao_compareceram', 'sem_agenda']);
    const faltam = ordenar(esperado).filter((x) => !ordenar(tela).includes(x));
    writeFileSync(`${SAIDA}/AG09-faltam-na-tela.json`, JSON.stringify(faltam, null, 1));
    expect(faltam, 'grupos do PDF/XLSX que a tela não traz').toEqual([]);
  });

  it('AG09 (recepção da UPA): só a unidade dela, com os números do SQL; a tela traz todos os grupos', async () => {
    const esperado = await esperadoAg09(PERIODO.de, PERIODO.ate, id.upa);
    const r = await despejar('AG09-recepcao-upa', tk.recepcaoUpa, AG09, VALORES);
    expect(r.tl.linhas.every((l) => l.unidade === UPA)).toBe(true);
    expect(ordenar(gruposDoXlsx(r.totais, ['Unidade', 'Profissional', 'Data'], 3))).toEqual(ordenar(esperado));
    const tela = gruposDaTela(r.tl.grupos, ['unidade', 'profissional', 'data:dia'], ['agendados', 'nao_compareceram', 'sem_agenda']);
    expect(ordenar(tela)).toEqual(ordenar(esperado));
  });

  it('AG04 sem os dias sem grade: o fim de semana e o dia da semana fora da grade (sem cota e sem agendado) não viram linha, como no legado', async () => {
    // Uma agenda só de terça no hospital, pelo caminho real: a criação grava a linha de todo dia do horizonte (capacidade 0
    // no dia sem turno), como o job de hora em hora (VagasService.recalcularDias → garantirDias).
    const tkHosp = await t.login('gestora', HOSP, 'GESTOR');
    await comRelogio('2026-11-16', '07:00', async () => {
      await criarAgenda(tkHosp, id.medica, '225125', 'Ambulatorio H1 so terca verificacao', [
        { diaSemana: 2, inicio: '08:00', fim: '10:00', modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario: 1, fichas: null, cotas: COTAS_LIVRES, reservas: [] },
      ]);
    });
    const semana = { periodo: { de: '2026-11-21', ate: '2026-11-29' } };
    const r = await despejar('AG04-semana', tk.gestora, AG04, semana);
    const semGrade = r.tl.linhas.filter((l) => Number(l.total_cotas) === 0 && Number(l.total_utilizadas) === 0);
    const capacidade = await sql<{ dia: string; agenda: string; capacidade: number }>(
      `SELECT d.date::text AS dia, s.code::text AS agenda, d.capacity AS capacidade FROM schedule_days d JOIN schedules s ON s.id = d.schedule_id
        WHERE d.date BETWEEN '2026-11-21' AND '2026-11-29' AND d.capacity = 0 AND s.name LIKE '%verificacao'`,
    );
    expect(capacidade.length).toBeGreaterThan(0);
    const linhas = semGrade
      .filter((l) => capacidade.some((x) => x.dia === l['data:dia'] && x.agenda === l.agenda_codigo))
      .map((l) => `${String(l.unidade)} ${String(l['data:dia'])} agenda ${String(l.agenda_codigo)} (${String(l.profissional ?? '')})`);
    writeFileSync(`${SAIDA}/AG04-dias-sem-grade.json`, JSON.stringify(linhas, null, 1));
    expect(linhas, 'linhas de dia sem grade no AG04').toEqual([]);
    // No PDF, nenhum dia do sábado 28/11 (nenhuma agenda tem turno nem agendado no sábado).
    expect(r.texto, 'o sábado 28/11 no PDF').not.toContain('28/11/2026');
  });

  it('conferência: a especificação v1 de antes da entrega 4 (a lista do período, sem filtro de registro, como um modelo salvo) não muda de sentido com a 0039', async () => {
    // A mesma especificação do teste publicado (relatorios-api: "fonte conferencia, colunas paciente"), que dava 8 linhas e
    // na entrega 4 passou a 17: a v1 "nunca muda de sentido" (RELATORIOS.md, tabela da especificação).
    const especificacao = { v: 1, fonte: 'conferencia', periodo: { tipo: 'absoluto', de: PERIODO.de, ate: PERIODO.ate }, colunas: [{ campo: 'registro' }, { campo: 'paciente' }, { campo: 'hora' }] };
    const r = await t.http().post('/api/relatorios/executar').set(auth(tk.gestora)).send({ especificacao });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const corpo = r.body as ResultadoRelatorio;
    const semPessoa = corpo.linhas.filter((l) => !l.paciente).map((l) => `${String(l.registro)} | paciente "${String(l.paciente ?? '')}" | hora "${String(l.hora ?? '')}"`);
    writeFileSync(`${SAIDA}/conferencia-v1-sem-pessoa.json`, JSON.stringify({ totalLinhas: corpo.totalLinhas, semPessoa }, null, 1));
    expect(semPessoa, 'linhas sem pessoa (o dia de agenda) na especificação v1 da conferência').toEqual([]);
  });
});
