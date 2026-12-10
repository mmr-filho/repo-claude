import { mkdirSync, writeFileSync } from 'node:fs';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { cnsFromBase, completeCpf, instanteLocal, type DetalheAgenda, type DetalheAgendamento, type TurnoDaGrade } from '@omnisaude/shared';
import type { CampoFormulario, DefinicaoRelatorioFixo } from '@omnisaude/shared/relatorios';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendamentosService } from '../src/modules/agenda/agendamentos.service';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { semSessao } from '../src/modules/agenda/eventos';
import { MigracaoService } from '../src/modules/migracao/migracao.service';
import { RegistroRelatoriosFixos } from '../src/modules/relatorios/fixos';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

/*
 * Verificação e3v1 (adversarial): as provas que ficaram da comparação dos AG02, AG03, AG04, AG05, AG07, AG08 e AG09
 * montados no motor (registrar()) com as consultas validadas da e2v3 (consultas-ag.sql), nos mesmos dados. Os dados são
 * criados pelos serviços da agenda (relógio da agenda trocado), pelo assistente do WhatsApp (o serviço, sem sessão), pela
 * recepção (acolhimento sem agendamento) e pelo importador do legado; só os instantes que o banco grava com now() são
 * acertados por SQL (perto da meia-noite e na virada do mês). As comparações que bateram (linhas, grupos, subtotais,
 * totais, CSV e XLSX) saíram daqui; ficam as duas diferenças: a Qtde do rascunho do AG07 e o Sem Agenda do AG09. CPF e
 * CNS gerados com dígitos válidos; nomes inventados.
 */

const enabled = await pgAvailable();
const DUMP = process.env.E3V1_DUMP ? '/tmp/claude-0/s/065726416307/scratchpad/fase1/relatorios/integracao/verificar-dados/dump' : null;
const dump = (nome: string, v: unknown) => {
  if (!DUMP) return;
  mkdirSync(DUMP, { recursive: true });
  writeFileSync(`${DUMP}/${nome}.json`, JSON.stringify(v, null, 2));
};

type Turno = Omit<TurnoDaGrade, 'id'>;
type Linha = Record<string, unknown>;
type Grupo = { nivel: number; inicio: number; linhas: number; totais: Record<string, unknown>; valores: Record<string, unknown> };

const LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const hm = (diaSemana: number, inicio: string, fim: string, duracaoMin: number, extra: Partial<Turno> = {}): Turno => ({
  diaSemana,
  inicio,
  fim,
  modo: 'HORA_MARCADA',
  duracaoMin,
  vagasPorHorario: 1,
  fichas: null,
  cotas: LIVRES,
  reservas: [],
  ...extra,
});
const fichas = (diaSemana: number, inicio: string, fim: string, n: number): Turno => ({
  diaSemana,
  inicio,
  fim,
  modo: 'ORDEM_CHEGADA',
  duracaoMin: null,
  vagasPorHorario: 1,
  fichas: n,
  cotas: LIVRES,
  reservas: [],
});
const todoDia = (...turnos: ((d: number) => Turno)[]) => [0, 1, 2, 3, 4, 5, 6].flatMap((d) => turnos.map((t) => t(d)));
const endereco = { cep: '77405070', street: 'Rua da Verificação', number: '33', district: 'Setor Sul', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

// Datas do cenário (sem feriado nacional): 26 e 27/01 com marcação, 28/01 feriado municipal, 29/01 bloqueio de uma hora,
// 30/01 bloqueio do dia, 31/01 (domingo) às 23:29 (02:29 UTC de 01/02), 01/02 grade nova, 02/02 férias do dentista.
const D1 = '2027-01-26';
const D2 = '2027-01-27';
const DH = '2027-01-28';
const DB = '2027-01-29';
const DX = '2027-01-30';
const DM = '2027-01-31';
const DF = '2027-02-01';
const DA = '2027-02-02';

// ─── As consultas validadas (e2v3), sem mudança: $1 de, $2 até, $3 unidade ou NULL, $4 fuso ─────────────────────────
const SQL_AG07 = `SELECT su.name AS unidade_solicitante, s.cbo AS especialidade, a.date::text AS data_agendada,
       count(*) FILTER (WHERE a.status NOT IN ('CANCELADO', 'REMARCADO'))::int AS qtde,
       count(*) FILTER (WHERE a.status = 'FALTOU')::int AS nao_executados,
       count(e.id) FILTER (WHERE a.status NOT IN ('CANCELADO', 'REMARCADO'))::int AS executados
  FROM appointments a
  JOIN schedules s ON s.id = a.schedule_id
  JOIN units su ON su.id = a.requesting_unit_id
  LEFT JOIN encounters e ON e.appointment_id = a.id
 WHERE a.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR a.unit_id = $3::uuid) AND $4::text IS NOT NULL
 GROUP BY su.name, s.cbo, a.date
 ORDER BY su.name, s.cbo, a.date`;
const SQL_AG09_TOTAIS = `WITH ag AS (
  SELECT a.unit_id, s.professional_id, a.date, count(*)::int AS agendados,
         count(*) FILTER (WHERE a.status = 'FALTOU' OR e.id IS NULL)::int AS nao_compareceram
    FROM appointments a JOIN schedules s ON s.id = a.schedule_id LEFT JOIN encounters e ON e.appointment_id = a.id
   WHERE a.date BETWEEN $1::date AND $2::date AND a.status NOT IN ('CANCELADO', 'REMARCADO') GROUP BY 1, 2, 3
), sem AS (
  SELECT e.unit_id, e.responsible_id AS professional_id, ((e.started_at AT TIME ZONE 'UTC') AT TIME ZONE $4)::date AS date, count(*)::int AS sem_agenda
    FROM encounters e
   WHERE e.appointment_id IS NULL AND ((e.started_at AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $1::date AND $2::date GROUP BY 1, 2, 3
)
SELECT u.name AS unidade_realizadora, coalesce(pr.social_name, pr.name, '(sem profissional)') AS profissional, coalesce(ag.date, sem.date)::text AS data,
       coalesce(ag.agendados, 0) AS agendados, coalesce(ag.nao_compareceram, 0) AS nao_compareceram, coalesce(sem.sem_agenda, 0) AS sem_agenda
  FROM ag FULL JOIN sem ON sem.unit_id = ag.unit_id AND sem.professional_id IS NOT DISTINCT FROM ag.professional_id AND sem.date = ag.date
  JOIN units u ON u.id = coalesce(ag.unit_id, sem.unit_id)
  LEFT JOIN users pr ON pr.id = coalesce(ag.professional_id, sem.professional_id)
 WHERE ($3::uuid IS NULL OR u.id = $3::uuid)
 ORDER BY u.name, profissional, data`;

// ─── Os AG no motor, fiéis às consultas validadas ─────────────────────────────────────────────────────────────────────
const periodo = (campo: string): CampoFormulario => ({ chave: 'periodo', rotulo: 'Período', tipo: 'periodo', campo, obrigatorio: true, padrao: 'hoje' });
const colunas = (...campos: string[]) => campos.map((campo) => ({ campo }));
const def = (d: Pick<DefinicaoRelatorioFixo, 'id' | 'especificacao' | 'formulario' | 'camposOpcionais'> & { niveis: number; sintetico?: boolean }): DefinicaoRelatorioFixo => ({
  id: d.id,
  ...(d.camposOpcionais ? { camposOpcionais: d.camposOpcionais } : {}),
  codigo: d.id.replace('VERIF_', 'V'),
  titulo: `${d.id} (verificação)`,
  descricao: 'Verificação e3v1.',
  categoria: 'Teste',
  palavrasChave: [],
  permissoes: [],
  especificacao: d.especificacao,
  formulario: d.formulario,
  layout: {
    orientacao: 'retrato',
    titulo: `${d.id} (verificação)`,
    filtrosNoCabecalho: true,
    grupos: Array.from({ length: d.niveis }, (_, i) =>
      d.sintetico && i === d.niveis - 1 ? { cabecalho: null, rodape: [], linha: [{ titulo: 'Total', partes: [{ totalizador: d.especificacao.totalizadores![0]!.id }], largura: 1 }] } : { cabecalho: null, rodape: [] },
    ),
    detalhe: d.sintetico ? { modo: 'nenhum' } : { modo: 'colunas', colunas: [{ titulo: 'Paciente', partes: [{ campo: 'paciente' }], largura: 1 }] },
    totaisGerais: [],
  },
});

const AG09 = def({
  id: 'VERIF_AG09',
  niveis: 3,
  especificacao: {
    v: 1,
    fonte: 'conferencia',
    colunas: colunas('registro', 'paciente', 'hora', 'agenda_codigo', 'situacao_agendamento', 'agendamento_codigo', 'atendimento_situacao'),
    filtros: [{ campo: 'situacao_agendamento', operador: 'diferente', valores: ['CANCELADO', 'REMARCADO'] }],
    agrupamentos: [{ campo: 'unidade' }, { campo: 'profissional' }, { campo: 'data', granularidade: 'dia' }],
    totalizadores: [
      { id: 'agendados', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }] },
      { id: 'nao_compareceram', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu_sem_atendimento', operador: 'igual', valores: [true] }] },
      { id: 'sem_agenda', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['SEM_AGENDAMENTO'] }] },
    ],
    ordenacao: [{ campo: 'hora' }, { campo: 'agendamento_codigo' }],
  },
  formulario: [periodo('data')],
});
/** O rascunho do AG07 (packages/shared/test/relatorios.test.ts e docs/RELATORIOS.md): Qtde é a contagem sem condição. */
const AG07_RASCUNHO = def({
  id: 'VERIF_AG07R',
  niveis: 3,
  sintetico: true,
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    modo: 'sintetico',
    agrupamentos: [{ campo: 'unidade_solicitante', exibir: ['unidade_solicitante_codigo'] }, { campo: 'especialidade', exibir: ['cbo'] }, { campo: 'data_agendada' }],
    totalizadores: [
      { id: 'agendamentos', funcao: 'contagem' },
      { id: 'nao_executados', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
      { id: 'executados', funcao: 'contagem', condicoes: [{ campo: 'executado', operador: 'igual', valores: [true] }] },
    ],
  },
  formulario: [periodo('data_agendada')],
});
describe.runIf(enabled)('verificação e3v1: os AG no motor contra as consultas validadas, nos mesmos dados', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let pg: Client;
  let fuso = '';
  let seq = 0;
  const tk = { gestora: '', gestoraUpa: '', recepcao: '', recepcaoUpa: '', medica: '' };
  const id = { medica: '', recepcao: '', ubs: '', ubs2: '', upa: '', dentista: '', clinicoUpa: '' };
  const ag: Record<string, string> = {};
  const agenda: Record<string, DetalheAgenda> = {};
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  async function comRelogio<T>(quando: string, fn: () => Promise<T>): Promise<T> {
    const agendas = t.app.get(AgendasService);
    const antes = agendas.agora;
    const fixo = new Date(quando).getTime();
    agendas.agora = () => new Date(fixo);
    try {
      return await fn();
    } finally {
      agendas.agora = antes;
    }
  }
  async function ok<T = Record<string, unknown>>(p: PromiseLike<{ status: number; body: unknown }>, status = [200, 201]): Promise<T> {
    const r = await p;
    expect(status, JSON.stringify(r.body)).toContain(r.status);
    return r.body as T;
  }
  async function profissional(nome: string, cbo: string, unidadeId: string, token: string) {
    seq++;
    const b = await ok<{ user: { id: string } }>(
      t
        .http()
        .post('/api/admin/users')
        .set(auth(token))
        .send({ cpf: completeCpf(`5133${String(seq).padStart(5, '0')}`), name: nome, assignments: [{ unitId: unidadeId, role: 'MULTIPROFISSIONAL', cbo }] }),
    );
    return b.user.id;
  }
  async function pessoa(nome: string, extra: Record<string, unknown> = {}) {
    seq++;
    const b = await ok<{ id: string }>(
      t
        .http()
        .post('/api/patients')
        .set(auth(tk.recepcao))
        .send({
          name: nome,
          birthDate: '1979-04-0' + ((seq % 9) + 1),
          sex: seq % 2 ? 'F' : 'M',
          cpf: completeCpf(`5134${String(seq).padStart(5, '0')}`),
          cns: cnsFromBase(`2513${String(seq).padStart(7, '0')}`),
          motherName: 'Mae Verificacao Teste',
          address: endereco,
          confirmNotDuplicate: true,
          ...extra,
        }),
    );
    return b.id;
  }
  async function criarAgenda(token: string, profissionalId: string, cbo: string, nome: string, turnos: Turno[], vigenciaDe: string) {
    return ok<DetalheAgenda>(
      t
        .http()
        .post('/api/agenda/agendas')
        .set(auth(token))
        .send({ profissionalId, cbo, nome, horizonteDias: 60, grade: { vigenciaDe, vigenciaAte: null, turnos } }),
    );
  }
  const marcar = (agendaId: string, pacienteId: string, inicio: string, o: { canal?: string; solicitanteId?: string; tipo?: string; token?: string } = {}) =>
    ok<DetalheAgendamento>(
      t
        .http()
        .post('/api/agenda/agendamentos')
        .set(auth(o.token ?? tk.recepcao))
        .send({ agendaId, pacienteId, inicio, tipo: o.tipo ?? 'PRIMEIRA_CONSULTA', ...(o.canal ? { canal: o.canal } : {}), ...(o.solicitanteId ? { solicitanteId: o.solicitanteId } : {}) }),
    );
  const acao = <T = Record<string, unknown>>(agendamentoId: string, nome: string, corpo: object = {}, token = tk.recepcao) =>
    ok<T>(t.http().post(`/api/agenda/agendamentos/${agendamentoId}/${nome}`).set(auth(token)).send(corpo));
  const consulta = async (sql: string, de: string, ate: string, unidade: string | null = null) => (await pg.query(sql, [de, ate, unidade, fuso])).rows as Linha[];
  const executar = async (rel: string, de: string, ate: string, token = tk.gestora) => {
    const r = await t
      .http()
      .post(`/api/relatorios/fixos/${rel}/executar`)
      .set(auth(token))
      .send({ valores: { periodo: { de, ate } } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.totalLinhas, 'a tela cabe numa página').toBeLessThanOrEqual(200);
    return r.body as { linhas: Linha[]; grupos: Grupo[]; totalLinhas: number; totalGeral: Record<string, unknown> | null; colunas: { chave: string; rotulo: string }[] };
  };
  beforeAll(async () => {
    t = await startTestApp('e3v1ag');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tk.gestoraUpa = await t.login('gestora', 'UPA 24h Norte', 'GESTOR');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    pg = new Client({ connectionString: url.toString() });
    await pg.connect();
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    id.medica = (await db.user.findUniqueOrThrow({ where: { cpf: cpf('medica') } })).id;
    id.recepcao = (await db.user.findUniqueOrThrow({ where: { cpf: cpf('recepcao') } })).id;
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    id.ubs2 = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Jardim das Flores' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
    const registro = t.app.get(RegistroRelatoriosFixos);
    for (const d of [AG07_RASCUNHO, AG09]) registro.registrar(d);

    // ── Pela agenda (relógio em 25/01/2027 09:00) ──
    id.dentista = await profissional('Dentista Verificação Teste', '223208', id.ubs, tk.gestora);
    id.clinicoUpa = await profissional('Clínico UPA Verificação', '225125', id.upa, tk.gestoraUpa);
    const p: string[] = [];
    for (let i = 0; i < 20; i++)
      p.push(
        await pessoa(
          `Pessoa ${String.fromCharCode(65 + i)} Verificação Teste`,
          i === 3 ? { messagePhone: '(63) 98111-0003' } : i === 4 ? { landlinePhone: '(63) 3311-0004' } : { phone: `(63) 98000-00${String(i).padStart(2, '0')}` },
        ),
      );
    const T0 = instanteLocal('2027-01-25', '09:00', fuso).toISOString();
    await comRelogio(T0, async () => {
      agenda.hm = await criarAgenda(
        tk.gestora,
        id.medica,
        '225125',
        'Zeta clínica hora marcada (verif)',
        todoDia(
          (d) => hm(d, '08:00', '10:00', 30, { reservas: [{ unidadeId: id.ubs2, vagas: 1 }] }),
          (d) => hm(d, '23:00', '23:58', 29),
        ),
        '2027-01-25',
      );
      agenda.fi = await criarAgenda(
        tk.gestora,
        id.dentista,
        '223208',
        'Alfa odonto fichas (verif)',
        todoDia((d) => fichas(d, '07:00', '11:00', 4)),
        '2027-01-25',
      );
      agenda.upa = await criarAgenda(
        tk.gestoraUpa,
        id.clinicoUpa,
        '225125',
        'Clínica UPA (verif)',
        todoDia((d) => hm(d, '08:00', '10:00', 30)),
        '2027-01-25',
      );
      await ok(t.http().post('/api/agenda/feriados').set(auth(tk.gestora)).send({ data: DH, nome: 'Aniversário da cidade verificação', abrangencia: 'MUNICIPAL', tipo: 'FERIADO', fecha: true }));
      await ok(
        t
          .http()
          .post('/api/agenda/bloqueios')
          .set(auth(tk.gestora))
          .send({ escopo: 'AGENDA', tipo: 'BLOQUEIO', agendaId: agenda.hm.id, diaInteiro: false, de: DB, ate: DB, horaInicio: '08:00', horaFim: '09:00', motivo: 'Manutenção da sala' }),
      );
      await ok(t.http().post('/api/agenda/bloqueios').set(auth(tk.gestora)).send({ escopo: 'AGENDA', tipo: 'BLOQUEIO', agendaId: agenda.hm.id, diaInteiro: true, de: DX, ate: DX, motivo: 'Reforma geral' }));
      await ok(t.http().post('/api/agenda/bloqueios').set(auth(tk.gestora)).send({ escopo: 'PROFISSIONAL', tipo: 'FERIAS', profissionalId: id.dentista, diaInteiro: true, de: DA, ate: DA, motivo: 'Férias programadas' }));
      await ok(
        t
          .http()
          .post(`/api/agenda/agendas/${agenda.hm.id}/versoes`)
          .set(auth(tk.gestora))
          .send({
            vigenciaDe: DF,
            vigenciaAte: null,
            motivo: 'Ampliação do horário',
            turnos: todoDia(
              (d) => hm(d, '08:00', '11:00', 30),
              (d) => hm(d, '23:00', '23:58', 29),
            ),
          }),
      );

      ag.a1 = (await marcar(agenda.hm.id, p[0]!, instante(D1, '08:00'), { solicitanteId: id.ubs2 })).id;
      ag.a2 = (await marcar(agenda.hm.id, p[1]!, instante(D1, '08:30'), { canal: 'TELEFONE' })).id;
      ag.a3 = (await marcar(agenda.hm.id, p[2]!, instante(D1, '09:00'))).id;
      ag.a4 = (await marcar(agenda.hm.id, p[3]!, instante(D1, '09:30'))).id;
      ag.a5 = (await marcar(agenda.hm.id, p[4]!, instante(D1, '23:29'))).id;
      ag.a6 = (await marcar(agenda.hm.id, p[5]!, instante(DM, '23:29'), { tipo: 'RETORNO' })).id;
      ag.a7 = (await marcar(agenda.hm.id, p[6]!, instante(D2, '08:00'))).id;
      ag.a8 = (await marcar(agenda.hm.id, p[7]!, instante(DB, '09:00'))).id;
      ag.a11 = (await marcar(agenda.hm.id, p[14]!, instante(D2, '09:00'))).id;
      // O assistente do WhatsApp marca sem sessão (como assistant.service): canal WHATSAPP, sem usuário.
      const whats = await t.app.get(AgendamentosService).marcar(semSessao({ tenant, db }), {
        agendaId: agenda.hm.id,
        pacienteId: p[8]!,
        inicio: instante(D2, '08:30'),
        tipo: 'PRIMEIRA_CONSULTA',
        solicitanteId: id.ubs,
        canal: 'WHATSAPP',
        observacao: null,
      });
      ag.a9 = whats.id;
      ag.e1 = (
        await ok<DetalheAgendamento>(
          t.http().post('/api/agenda/encaixes').set(auth(tk.recepcao)).send({ agendaId: agenda.hm.id, pacienteId: p[9]!, data: D1, hora: '09:15', tipo: 'PRIMEIRA_CONSULTA', motivo: 'Dor aguda' }),
        )
      ).id;
      ag.f1 = (await marcar(agenda.fi.id, p[10]!, instante(D1, '07:00'))).id;
      ag.f2 = (await marcar(agenda.fi.id, p[11]!, instante(D1, '07:00'))).id;
      ag.f3 = (await marcar(agenda.fi.id, p[0]!, instante(D2, '07:00'))).id;
      ag.f4 = (await marcar(agenda.fi.id, p[12]!, instante(DF, '07:00'))).id;
      ag.u1 = (await marcar(agenda.upa.id, p[13]!, instante(D1, '08:00'), { token: tk.recepcaoUpa })).id;

      await acao(ag.a3, 'cancelar', { motivo: 'Paciente desistiu', canal: 'TELEFONE' });
      const r7 = await acao<{ novo: DetalheAgendamento }>(ag.a7, 'remarcar', { inicio: instante(DF, '08:30'), motivo: 'Paciente pediu outra data', canal: 'TELEFONE' });
      ag.a7n = r7.novo.id;
      const r7b = await acao<{ novo: DetalheAgendamento }>(ag.a7n, 'remarcar', { inicio: instante(DF, '09:00'), motivo: 'Pediu de novo', canal: 'RECEPCAO' });
      ag.a7m = r7b.novo.id;
      const r2 = await acao<{ novo: DetalheAgendamento }>(ag.a2, 'remarcar', { inicio: instante(D2, '09:30'), motivo: 'Pedido por mensagem', canal: 'WHATSAPP' });
      ag.a2n = r2.novo.id;
      const lote = await ok<{ feitos: { id: string; novoId: string | null }[]; recusados: unknown[] }>(
        t
          .http()
          .post('/api/agenda/lotes/remanejar')
          .set(auth(tk.gestora))
          .send({ agendamentos: [ag.a11], destino: { agendaId: agenda.hm.id, aPartirDe: DF }, motivo: 'Agenda reorganizada', canal: 'TELEFONE' }),
      );
      expect(lote.recusados).toEqual([]);
      ag.a11n = lote.feitos[0]!.novoId!;
    });
    // Chegadas no dia (D1 e D2), faltas depois do horário.
    await comRelogio(instanteLocal(D1, '08:05', fuso).toISOString(), async () => {
      ag.enc_a1 = (await acao<{ atendimentoId: string }>(ag.a1, 'chegada')).atendimentoId;
      ag.enc_f1 = (await acao<{ atendimentoId: string }>(ag.f1, 'chegada')).atendimentoId;
      ag.enc_e1 = (await acao<{ atendimentoId: string }>(ag.e1, 'chegada')).atendimentoId;
      ag.enc_u1 = (await acao<{ atendimentoId: string }>(ag.u1, 'chegada', {}, tk.recepcaoUpa)).atendimentoId;
    });
    await comRelogio(instanteLocal(D2, '07:00', fuso).toISOString(), async () => {
      await acao(ag.a4, 'falta');
      await acao(ag.a5, 'falta');
      await acao(ag.f2, 'falta');
    });
    await comRelogio(instanteLocal(D2, '08:10', fuso).toISOString(), async () => {
      ag.enc_f3 = (await acao<{ atendimentoId: string }>(ag.f3, 'chegada')).atendimentoId;
      ag.enc_a9 = (await acao<{ atendimentoId: string }>(ag.a9, 'chegada')).atendimentoId;
    });
    // Atendimentos sem agendamento (acolhimento da recepção): com e sem responsável, de tipos diferentes.
    const acolher = async (pacienteId: string, kind: string) => (await ok<{ id: string }>(t.http().post('/api/reception/check-in').set(auth(tk.recepcao)).send({ patientId: pacienteId, kind, semAgendamento: true }))).id;
    ag.s1 = await acolher(p[15]!, 'AMBULATORIAL');
    await ok(t.http().post(`/api/clinical/encounters/${ag.s1}/start`).set(auth(tk.medica)));
    ag.s2 = await acolher(p[16]!, 'ODONTOLOGICO');
    await ok(t.http().post(`/api/clinical/encounters/${ag.s2}/start`).set(auth(tk.medica)));
    ag.s3 = await acolher(p[17]!, 'URGENCIA');
    await ok(t.http().post(`/api/clinical/encounters/${ag.s3}/start`).set(auth(tk.medica)));
    ag.s4 = await acolher(p[18]!, 'AMBULATORIAL');

    // Os instantes que o banco grava com o relógio dele (now()): para o cenário (perto da meia-noite e na virada do mês).
    const em = (data: string, hora: string) => instanteLocal(data, hora, fuso);
    const inicioDe = async (encontro: string, quando: Date) => pg.query("UPDATE encounters SET started_at = $2 AT TIME ZONE 'UTC' WHERE id = $1", [encontro, quando.toISOString()]);
    await inicioDe(ag.s1, em(D1, '10:40'));
    await inicioDe(ag.s2, em(DM, '23:40'));
    await inicioDe(ag.s3, em(D2, '10:00'));
    await inicioDe(ag.s4, em(D1, '23:50'));
    for (const e of [ag.enc_a1, ag.enc_f1, ag.enc_e1, ag.enc_u1, ag.enc_f3, ag.enc_a9])
      await pg.query('UPDATE encounters SET started_at = (SELECT a.arrived_at FROM appointments a WHERE a.id = encounters.appointment_id) WHERE id = $1', [e]);
    // O atendimento encerrado (o "executado" do motor): o de a1 e o de f3.
    await pg.query("UPDATE encounters SET status = 'ENCERRADO', ended_at = started_at + interval '20 minutes' WHERE id = ANY($1::uuid[])", [[ag.enc_a1, ag.enc_f3]]);
    const eventoEm = async (agendamento: string, kind: string, quando: Date) =>
      pg.query("UPDATE appointment_events SET at = $3 AT TIME ZONE 'UTC' WHERE appointment_id = $1 AND kind = $2", [agendamento, kind, quando.toISOString()]);
    await eventoEm(ag.a7, 'REMARCADO', em('2027-01-24', '23:50'));
    await eventoEm(ag.a7n, 'REMARCADO', em('2027-01-25', '00:10'));
    await eventoEm(ag.a2, 'REMARCADO', em(DM, '23:59'));
    await eventoEm(ag.a11, 'REMANEJADO', em(DF, '00:01'));
    const digitadoEm = async (agendamento: string, quando: Date) => pg.query("UPDATE appointments SET created_at = $2 AT TIME ZONE 'UTC' WHERE id = $1", [agendamento, quando.toISOString()]);
    for (const [k, v] of Object.entries(ag)) if (/^[aefu]\d+n?m?$/.test(k)) await digitadoEm(v, em('2027-01-25', '09:00'));
    await digitadoEm(ag.a5, em('2027-01-24', '23:30'));

    // ── Pelo importador do legado (passado do relógio real): pessoas, uma agenda e os agendamentos ──
    const gestoraImp = tk.gestora;
    const esperar = async (importacao: string) => {
      for (let i = 0; i < 600; i++) {
        const x = (await t.http().get(`/api/migracao/importacoes/${importacao}?acompanhar=1`).set(auth(gestoraImp)).expect(200)).body;
        if (!x.processamento) return (await t.http().get(`/api/migracao/importacoes/${importacao}`).set(auth(gestoraImp)).expect(200)).body;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('importação parada');
    };
    const importar = async (entidade: string, cabecalho: string, linhas: string[]) => {
      const r = await t
        .http()
        .post(`/api/migracao/importacoes?entidade=${entidade}&nome=${entidade.toLowerCase()}.csv`)
        .set(auth(gestoraImp))
        .set('content-type', 'application/octet-stream')
        .send(Buffer.from(`﻿${[cabecalho, ...linhas].join('\r\n')}\r\n`, 'utf8'));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const pr = await t.http().post(`/api/migracao/importacoes/${r.body.id}/previa`).set(auth(gestoraImp)).send({ mapeamento: r.body.mapeamento });
      expect([200, 202], JSON.stringify(pr.body)).toContain(pr.status);
      const prev = pr.status === 202 ? await esperar(r.body.id) : pr.body;
      expect(prev.status, JSON.stringify(prev.erro)).toBe('PREVIA');
      const ap = await t.http().post(`/api/migracao/importacoes/${r.body.id}/aplicar`).set(auth(gestoraImp));
      expect([200, 202], JSON.stringify(ap.body)).toContain(ap.status);
      const fim = ap.status === 202 ? await esperar(r.body.id) : ap.body;
      expect(fim.status, JSON.stringify(fim.erro)).toBe('APLICADA');
      return fim;
    };
    const cpfImp = (n: number) => completeCpf(String(861_000_000 + n));
    await importar('PESSOAS', 'codigo_legado;nome;data_nascimento;sexo;cpf;data_obito', [
      `P-901;Ivo Importado Verificação;10/01/1970;M;${cpfImp(1)};`,
      `P-902;Iara Importada Verificação;11/02/1971;F;${cpfImp(2)};`,
      `P-903;Ilda Importada Verificação;12/03/1972;F;${cpfImp(3)};`,
    ]);
    const DIAS = ['Domingo', 'Segunda-feira', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
    await importar(
      'AGENDAS',
      'codigo_agenda;unidade;unidade_cnes;cpf_profissional;codigo_profissional;nome_profissional;cbo;nome;situacao;vigencia_de;vigencia_ate;dia_semana;inicio;fim;duracao_min;fichas;vagas_por_horario;cotas;reservas',
      DIAS.map((dia) => `AG-9;U01;9000011;${cpf('medica')};PROF-09;Médica do Sistema Anterior;225125;Beta clínica importada (verif);Ativa;01/10/2026;;${dia};08:00;12:00;30;;1;;`),
    );
    const CAMPOS =
      'codigo_agendamento;codigo_agenda;codigo_paciente;data;hora_inicio;hora_fim;ficha;tipo;situacao;encaixe;observacao;prontuario;solicitante;solicitante_cnes;solicitante_nome;data_digitacao;usuario_cpf;usuario_nome;cancelado_em;motivo_cancelamento;remarcado_de';
    const linhaImp = (v: Record<string, string>) =>
      CAMPOS.split(';')
        .map((c) => v[c] ?? '')
        .join(';');
    const base = (codigo: string, pessoaLegado: string, data: string, hora: string, situacao: string, extra: Record<string, string> = {}) =>
      linhaImp({ codigo_agendamento: codigo, codigo_agenda: 'AG-9', codigo_paciente: pessoaLegado, data, hora_inicio: hora, tipo: 'Primeira consulta', situacao, data_digitacao: '05/11/2026 10:00', ...extra });
    await importar('AGENDAMENTOS', CAMPOS, [
      base('I-1', 'P-901', '10/11/2026', '08:00', 'Atendido', { prontuario: 'PR-901' }),
      base('I-2', 'P-902', '10/11/2026', '08:30', 'Faltou', { usuario_cpf: cpfImp(50), usuario_nome: 'Usuária Antiga Verificação' }),
      base('I-3', 'P-903', '11/11/2026', '08:00', 'Remarcado', { cancelado_em: '09/11/2026 23:30', motivo_cancelamento: 'Viagem do paciente' }),
      base('I-4', 'P-903', '12/11/2026', '08:00', 'Atendido', { remarcado_de: 'I-3', usuario_cpf: cpf('recepcao'), usuario_nome: 'Recepção do Sistema Anterior' }),
      base('I-5', 'P-901', '12/11/2026', '08:30', 'Cancelado', { cancelado_em: '10/11/2026 10:00', motivo_cancelamento: 'Desistiu' }),
      base('I-6', 'P-902', '12/11/2026', '09:00', 'Atendido', { encaixe: 'S' }),
      base('I-7', 'P-901', '30/11/2026', '11:30', 'Agendado', { data_digitacao: '30/11/2026 23:45' }),
    ]);
    await MigracaoService.aguardarTrabalhos();
    dump('ids', { ag, id, agendas: Object.fromEntries(Object.entries(agenda).map(([k, v]) => [k, v.id])) });
  }, 600_000);

  afterAll(async () => {
    await pg?.end();
    await t?.close();
  });

  it('AG07, rascunho: a Qtde Agendamentos do rascunho (contagem sem condição) igual à da consulta validada e da seção 13 do AGENDA.md', async () => {
    const motor = await executar('VERIF_AG07R', D1, D2);
    const sql = await consulta(SQL_AG07, D1, D2);
    dump('ag07r-motor', motor);
    const m = motor.linhas.map((l) => `${l.unidade_solicitante}|${l.cbo}|${l['data_agendada:dia']}|${l.agendamentos}`).sort();
    const s = sql.map((l) => `${l.unidade_solicitante}|${l.especialidade}|${l.data_agendada}|${l.qtde}`).sort();
    expect(m).toEqual(s);
  });

  it('AG09, Sem Agenda: o motor deixa de fora o atendimento sem agendamento de urgência que a seção 13 do AGENDA.md conta', async () => {
    const motor = await executar('VERIF_AG09', D2, D2);
    const tot = await consulta(SQL_AG09_TOTAIS, D2, D2);
    const g = motor.grupos.find((x) => x.nivel === 3 && x.valores.profissional === 'Carla Menezes Médica')!;
    const s = tot.find((l) => l.profissional === 'Carla Menezes Médica')!;
    expect({ motor: g.totais.sem_agenda, agendaSecao13: s.sem_agenda }).toEqual({ motor: 1, agendaSecao13: 1 });
  });
});
