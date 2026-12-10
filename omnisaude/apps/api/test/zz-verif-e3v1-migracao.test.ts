import { completarDemoNoBanco, createMasterClient, demoFixtures, envCredentials, migrateAllTenants, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { cnsFromBase, completeCpf, instanteLocal, type DetalheAgenda, type DetalheAgendamento, type TurnoDaGrade } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { MigracaoService } from '../src/modules/migracao/migracao.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

/*
 * Verificação e3v1 (adversarial): o caminho de atualização da produção. A instituição sobe na 0036 (a demonstração
 * semeada pela versão de hoje com a pasta das migrações sem a 0037), recebe agendas e agendamentos pelos serviços da
 * agenda e pelo importador do legado da entrega 2, e a 0037 entra pelo caminho do deploy (cli boot/migrate:
 * completarDemoNoBanco e migrateAllTenants, com o usuário da aplicação). Nenhuma linha de nenhuma tabela pode mudar,
 * as views precisam ler tudo (pelo papel de login do BI) e o motor precisa rodar sobre os dados de antes. CPF gerados
 * com dígitos válidos; nomes inventados.
 */

const esconder = vi.hoisted(() => ({ ativo: true }));
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const lista = real.readdirSync as unknown as (caminho: unknown, opcoes?: unknown) => unknown[];
  const readdirSync = ((caminho: unknown, opcoes?: unknown) => {
    const itens = lista(caminho, opcoes);
    if (!esconder.ativo || !String(caminho).replace(/\\/g, '/').endsWith('tenant/migrations')) return itens;
    return itens.filter((d) => (typeof d === 'string' ? d : (d as { name: string }).name) !== '0037_relatorios');
  }) as unknown as typeof real.readdirSync;
  return { ...real, default: { ...real, readdirSync }, readdirSync };
});

const enabled = await pgAvailable();
type Turno = Omit<TurnoDaGrade, 'id'>;
const LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const hm = (diaSemana: number, inicio: string, fim: string, duracaoMin: number): Turno => ({
  diaSemana,
  inicio,
  fim,
  modo: 'HORA_MARCADA',
  duracaoMin,
  vagasPorHorario: 1,
  fichas: null,
  cotas: LIVRES,
  reservas: [],
});
const todoDia = (t: (d: number) => Turno) => [0, 1, 2, 3, 4, 5, 6].map(t);
const VIEWS = ['rel_agenda_bloqueios', 'rel_agenda_dias', 'rel_agendamentos', 'rel_atendimentos', 'rel_conferencia', 'rel_encaminhamentos', 'rel_pessoas', 'rel_remarcacoes'];

/** Conteúdo de cada tabela do schema public (menos o registro das migrações): quantas linhas e o md5 delas. */
async function retrato(pg: Client) {
  const tabelas = (
    await pg.query<{ t: string }>(
      `SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> '_omni_migrations' ORDER BY 1`,
    )
  ).rows.map((r) => r.t);
  const r: Record<string, string> = {};
  for (const t of tabelas) {
    const x = (await pg.query(`SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM "${t}" t`)).rows[0];
    r[t] = `${x.n}:${x.h}`;
  }
  return r;
}

describe.runIf(enabled)('e3v1: a 0037 sobre a instituição na 0036 com a demonstração, a agenda e a importação do legado', () => {
  let t: TestApp;
  let tenant: TenantInfo;
  let db: TenantClient;
  let pg: Client;
  let fuso: string;
  const tk: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let antes: Record<string, string>;
  let viewsBiAntes: string[];
  let privilegiosAntes: string[];
  let resultadoDeploy: { slug: string; applied: string[]; error?: string }[];
  let deNovo: { slug: string; applied: string[]; error?: string }[];
  let relatorioNa0036: { status: number; body: unknown };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const ok = async <T = Record<string, unknown>>(req: PromiseLike<{ status: number; body: unknown }>): Promise<T> => {
    const r = await req;
    expect([200, 201], JSON.stringify(r.body)).toContain(r.status);
    return r.body as T;
  };
  const comRelogio = async (iso: string, fn: () => Promise<void>) => {
    const agendas = t.app.get(AgendasService) as unknown as { agora: () => Date };
    const antesRelogio = agendas.agora;
    agendas.agora = () => new Date(iso);
    try {
      await fn();
    } finally {
      agendas.agora = antesRelogio;
    }
  };
  const bi = async (sql: string) => {
    const url = new URL(TEST_PG);
    url.username = 'omni_bi_reader';
    url.password = 'omni_bi';
    url.pathname = `/${tenant.db.name}`;
    const c = new Client({ connectionString: url.toString() });
    await c.connect();
    try {
      return await c.query(sql);
    } finally {
      await c.end();
    }
  };

  beforeAll(async () => {
    t = await startTestApp('e3v1mig');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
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
    ids.medica = (await db.user.findUniqueOrThrow({ where: { cpf: cpf('medica') } })).id;
    ids.ubs2 = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Jardim das Flores' } })).id;

    // ── Pela agenda publicada (relógio em 28/12/2026 09:00; dias até a virada do ano e do mês) ──
    const pessoas: string[] = [];
    for (let i = 0; i < 6; i++) {
      const p = await ok<{ id: string }>(
        t
          .http()
          .post('/api/patients')
          .set(auth(tk.recepcao))
          .send({
            name: `Pessoa ${String.fromCharCode(65 + i)} Atualização Teste`,
            birthDate: `198${i}-03-1${i}`,
            sex: i % 2 ? 'F' : 'M',
            cpf: completeCpf(String(517_000_000 + i)),
            cns: cnsFromBase(`2517${String(i).padStart(7, '0')}`),
            motherName: 'Mae Atualizacao Teste',
            phone: `(63) 98000-01${String(i).padStart(2, '0')}`,
            address: { cep: '77405070', street: 'Rua da Atualização', number: String(10 + i), district: 'Setor Sul', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' },
            confirmNotDuplicate: true,
          }),
      );
      pessoas.push(p.id);
    }
    const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();
    await comRelogio(instante('2026-12-28', '09:00'), async () => {
      const agenda = await ok<DetalheAgenda>(
        t
          .http()
          .post('/api/agenda/agendas')
          .set(auth(tk.gestora))
          .send({ profissionalId: ids.medica, cbo: '225125', nome: 'Agenda da atualização (verif)', horizonteDias: 30, grade: { vigenciaDe: '2026-12-28', vigenciaAte: null, turnos: todoDia((d) => hm(d, '08:00', '10:00', 30)) } }),
      );
      ids.agenda = agenda.id;
      await ok(t.http().post('/api/agenda/bloqueios').set(auth(tk.gestora)).send({ escopo: 'AGENDA', tipo: 'BLOQUEIO', agendaId: agenda.id, diaInteiro: true, de: '2026-12-30', ate: '2026-12-30', motivo: 'Dedetização' }));
      const marcar = (pessoa: string, data: string, hora: string, extra: object = {}) =>
        ok<DetalheAgendamento>(
          t
            .http()
            .post('/api/agenda/agendamentos')
            .set(auth(tk.recepcao))
            .send({ agendaId: agenda.id, pacienteId: pessoa, inicio: instante(data, hora), tipo: 'PRIMEIRA_CONSULTA', ...extra }),
        );
      ids.m1 = (await marcar(pessoas[0]!, '2026-12-29', '08:00', { solicitanteId: ids.ubs2 })).id;
      ids.m2 = (await marcar(pessoas[1]!, '2026-12-29', '08:30', { canal: 'TELEFONE' })).id;
      ids.m3 = (await marcar(pessoas[2]!, '2026-12-31', '09:30')).id;
      ids.m4 = (await marcar(pessoas[3]!, '2027-01-04', '08:00')).id;
      ids.m5 = (await marcar(pessoas[4]!, '2026-12-29', '09:00')).id;
      await ok(t.http().post(`/api/agenda/agendamentos/${ids.m5}/cancelar`).set(auth(tk.recepcao)).send({ motivo: 'Desistência', canal: 'TELEFONE' }));
      const r = await ok<{ novo: DetalheAgendamento }>(
        t
          .http()
          .post(`/api/agenda/agendamentos/${ids.m3}/remarcar`)
          .set(auth(tk.recepcao))
          .send({ inicio: instante('2027-01-02', '08:30'), motivo: 'Pediu outra data', canal: 'WHATSAPP' }),
      );
      ids.m3n = r.novo.id;
      const lote = await ok<{ feitos: { novoId: string | null }[]; recusados: unknown[] }>(
        t
          .http()
          .post('/api/agenda/lotes/remanejar')
          .set(auth(tk.gestora))
          .send({ agendamentos: [ids.m4], destino: { agendaId: agenda.id, aPartirDe: '2027-01-05' }, motivo: 'Reorganização', canal: 'TELEFONE' }),
      );
      expect(lote.recusados).toEqual([]);
      ids.encaixe = (
        await ok<DetalheAgendamento>(
          t.http().post('/api/agenda/encaixes').set(auth(tk.recepcao)).send({ agendaId: agenda.id, pacienteId: pessoas[5]!, data: '2026-12-29', hora: '09:15', tipo: 'PRIMEIRA_CONSULTA', motivo: 'Dor aguda' }),
        )
      ).id;
    });
    await comRelogio(instante('2026-12-29', '08:05'), async () => {
      await ok(t.http().post(`/api/agenda/agendamentos/${ids.m1}/chegada`).set(auth(tk.recepcao)).send({}));
      await ok(t.http().post(`/api/agenda/agendamentos/${ids.encaixe}/chegada`).set(auth(tk.recepcao)).send({}));
    });
    await comRelogio(instante('2026-12-30', '07:00'), async () => {
      await ok(t.http().post(`/api/agenda/agendamentos/${ids.m2}/falta`).set(auth(tk.recepcao)).send({}));
    });
    ids.acolhido = (await ok<{ id: string }>(t.http().post('/api/reception/check-in').set(auth(tk.recepcao)).send({ patientId: pessoas[4]!, kind: 'AMBULATORIAL', semAgendamento: true }))).id;

    // ── Pelo importador do legado (pessoas, agenda, cotas do dia e agendamentos) ──
    const esperar = async (importacao: string) => {
      for (let i = 0; i < 600; i++) {
        const x = (await t.http().get(`/api/migracao/importacoes/${importacao}?acompanhar=1`).set(auth(tk.gestora)).expect(200)).body;
        if (!x.processamento) return (await t.http().get(`/api/migracao/importacoes/${importacao}`).set(auth(tk.gestora)).expect(200)).body;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('importação parada');
    };
    const importar = async (entidade: string, cabecalho: string, linhas: string[]) => {
      const r = await t
        .http()
        .post(`/api/migracao/importacoes?entidade=${entidade}&nome=${entidade.toLowerCase()}.csv`)
        .set(auth(tk.gestora))
        .set('content-type', 'application/octet-stream')
        .send(Buffer.from(`﻿${[cabecalho, ...linhas].join('\r\n')}\r\n`, 'utf8'));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const pr = await t.http().post(`/api/migracao/importacoes/${r.body.id}/previa`).set(auth(tk.gestora)).send({ mapeamento: r.body.mapeamento });
      expect([200, 202], JSON.stringify(pr.body)).toContain(pr.status);
      const prev = pr.status === 202 ? await esperar(r.body.id) : pr.body;
      expect(prev.status, JSON.stringify(prev.erro)).toBe('PREVIA');
      const ap = await t.http().post(`/api/migracao/importacoes/${r.body.id}/aplicar`).set(auth(tk.gestora));
      expect([200, 202], JSON.stringify(ap.body)).toContain(ap.status);
      const fim = ap.status === 202 ? await esperar(r.body.id) : ap.body;
      expect(fim.status, JSON.stringify(fim.erro)).toBe('APLICADA');
      return fim;
    };
    const cpfImp = (n: number) => completeCpf(String(862_000_000 + n));
    await importar('PESSOAS', 'codigo_legado;nome;data_nascimento;sexo;cpf;data_obito', [
      `P-801;Otto Importado Atualização;10/01/1970;M;${cpfImp(1)};`,
      `P-802;Olga Importada Atualização;11/02/1971;F;${cpfImp(2)};`,
      `P-803;Odete Importada Atualização;12/03/1972;F;${cpfImp(3)};`,
    ]);
    const DIAS = ['Domingo', 'Segunda-feira', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
    await importar(
      'AGENDAS',
      'codigo_agenda;unidade;unidade_cnes;cpf_profissional;codigo_profissional;nome_profissional;cbo;nome;situacao;vigencia_de;vigencia_ate;dia_semana;inicio;fim;duracao_min;fichas;vagas_por_horario;cotas;reservas',
      DIAS.map((dia) => `AG-8;U01;9000011;${cpf('medica')};PROF-08;Médica do Sistema Anterior;225125;Agenda importada (verif atualização);Ativa;01/10/2026;;${dia};08:00;12:00;30;;1;;`),
    );
    await importar('COTAS_DIA', 'codigo_agenda;data;cotas;solicitantes', ['AG-8;10/11/2026;6;9000028:2', 'AG-8;11/11/2026;7;']);
    const CAMPOS =
      'codigo_agendamento;codigo_agenda;codigo_paciente;data;hora_inicio;hora_fim;ficha;tipo;situacao;encaixe;observacao;prontuario;solicitante;solicitante_cnes;solicitante_nome;data_digitacao;usuario_cpf;usuario_nome;cancelado_em;motivo_cancelamento;remarcado_de';
    const linha = (v: Record<string, string>) =>
      CAMPOS.split(';')
        .map((c) => v[c] ?? '')
        .join(';');
    const base = (codigo: string, pessoa: string, data: string, hora: string, situacao: string, extra: Record<string, string> = {}) =>
      linha({ codigo_agendamento: codigo, codigo_agenda: 'AG-8', codigo_paciente: pessoa, data, hora_inicio: hora, tipo: 'Primeira consulta', situacao, data_digitacao: '05/11/2026 10:00', ...extra });
    await importar('AGENDAMENTOS', CAMPOS, [
      base('J-1', 'P-801', '10/11/2026', '08:00', 'Atendido', { prontuario: 'PR-801' }),
      base('J-2', 'P-802', '10/11/2026', '08:30', 'Faltou', { usuario_cpf: cpfImp(50), usuario_nome: 'Usuária Antiga Atualização' }),
      base('J-3', 'P-803', '11/11/2026', '08:00', 'Remarcado', { cancelado_em: '09/11/2026 23:30', motivo_cancelamento: 'Viagem' }),
      base('J-4', 'P-803', '11/11/2026', '09:00', 'Atendido', { remarcado_de: 'J-3', usuario_cpf: cpf('recepcao'), usuario_nome: 'Recepção do Sistema Anterior' }),
      base('J-5', 'P-801', '11/11/2026', '08:30', 'Cancelado', { cancelado_em: '10/11/2026 10:00', motivo_cancelamento: 'Desistiu' }),
      base('J-6', 'P-802', '10/11/2026', '09:00', 'Atendido', { encaixe: 'S' }),
    ]);
    await MigracaoService.aguardarTrabalhos();

    // ── Antes da 0037: o banco está na 0036, sem as views nem as tabelas dos relatórios ──
    relatorioNa0036 = await t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(tk.gestora))
      .send({ especificacao: { v: 1, fonte: 'agendamentos', periodo: { tipo: 'absoluto', de: '2026-11-01', ate: '2027-01-31' }, colunas: [{ campo: 'agendamento_codigo' }] } })
      .then((r) => ({ status: r.status, body: r.body }));
    viewsBiAntes = (await pg.query(`SELECT table_name FROM information_schema.views WHERE table_schema = 'bi' ORDER BY 1`)).rows.map((r) => r.table_name);
    privilegiosAntes = (
      await pg.query(`SELECT grantee || ' ' || table_schema || '.' || table_name || ' ' || privilege_type AS p FROM information_schema.role_table_grants WHERE grantee IN ('omni_bi', 'omni_bi_reader', 'omni_app') ORDER BY 1`)
    ).rows.map((r) => r.p);
    antes = await retrato(pg);

    // ── O deploy: a versão nova (a pasta com a 0037), cli boot: completarDemoNoBanco e migrateAllTenants (usuário da aplicação) ──
    esconder.ativo = false;
    const oltp = new URL(TEST_PG);
    oltp.username = 'omni_app';
    oltp.password = 'omni_app';
    oltp.pathname = `/${tenant.db.name}`;
    await completarDemoNoBanco(oltp.toString());
    const master = createMasterClient(process.env.MASTER_DATABASE_URL!);
    try {
      ids.versaoAntes = (await master.tenantDatabase.findFirstOrThrow({ where: { dbName: tenant.db.name } })).schemaVersion ?? '';
      resultadoDeploy = await migrateAllTenants(master, envCredentials());
      ids.versaoDepois = (await master.tenantDatabase.findFirstOrThrow({ where: { dbName: tenant.db.name } })).schemaVersion ?? '';
      deNovo = await migrateAllTenants(master, envCredentials());
    } finally {
      await master.$disconnect();
    }
  }, 600_000);

  afterAll(async () => {
    await pg?.end();
    await t?.close();
  });

  it('antes: o banco estava na 0036 (demonstração da versão de hoje sem a 0037)', async () => {
    expect(viewsBiAntes.filter((v) => v.startsWith('rel_'))).toEqual([]);
    expect(ids.versaoAntes).toBe('0036_agenda');
    expect(Object.keys(antes)).not.toContain('report_models');
    expect(Number(antes.appointments!.split(':')[0])).toBeGreaterThanOrEqual(17);
  });

  it('o deploy aplica só a 0037, atualiza a versão no mestre e, de novo, não faz nada', async () => {
    expect(resultadoDeploy).toEqual([{ slug: t.slug, applied: ['0037_relatorios'] }]);
    expect(ids.versaoDepois).toBe('0037_relatorios');
    expect(deNovo).toEqual([{ slug: t.slug, applied: [] }]);
  });

  it('nenhuma linha de nenhuma tabela muda; só entram as duas tabelas novas (vazias)', async () => {
    const depois = await retrato(pg);
    const novas = Object.keys(depois).filter((k) => !(k in antes));
    expect(novas.sort()).toEqual(['report_models', 'report_runs']);
    for (const k of novas) expect(depois[k]!.startsWith('0:'), k).toBe(true);
    for (const k of Object.keys(antes)) expect(depois[k], k).toBe(antes[k]);
  });

  it('as views antigas do BI e os grants de antes continuam; entram as oito views novas', async () => {
    const views = (await pg.query(`SELECT table_name FROM information_schema.views WHERE table_schema = 'bi' ORDER BY 1`)).rows.map((r) => r.table_name);
    expect(views).toEqual([...viewsBiAntes, ...VIEWS].sort());
    const privilegios = (
      await pg.query(`SELECT grantee || ' ' || table_schema || '.' || table_name || ' ' || privilege_type AS p FROM information_schema.role_table_grants WHERE grantee IN ('omni_bi', 'omni_bi_reader', 'omni_app') ORDER BY 1`)
    ).rows.map((r) => r.p);
    expect(privilegios.filter((p) => !privilegiosAntes.includes(p)).filter((p) => !/ (public\.report_models|public\.report_runs|bi\.rel_[a-z_]+) /.test(p))).toEqual([]);
    expect(privilegiosAntes.filter((p) => !privilegios.includes(p))).toEqual([]);
  });

  it('o papel de login do BI lê as oito views, e cada uma tem as linhas de antes (nada some pelos JOIN)', async () => {
    const n = async (sql: string) => (await pg.query(sql)).rows[0].n as number;
    const esperado: Record<string, number> = {
      rel_pessoas: await n(`SELECT count(*)::int AS n FROM patients WHERE merged_into_id IS NULL`),
      rel_agendamentos: await n(`SELECT count(*)::int AS n FROM appointments`),
      rel_remarcacoes: await n(`SELECT count(*)::int AS n FROM appointment_events WHERE kind IN ('REMARCADO', 'REMANEJADO')`),
      rel_agenda_dias: await n(`SELECT count(*)::int AS n FROM schedule_days`),
      rel_agenda_bloqueios: await n(`SELECT count(*)::int AS n FROM schedule_blocks WHERE undone_at IS NULL`),
      rel_atendimentos: await n(`SELECT count(*)::int AS n FROM encounters`),
      rel_encaminhamentos: await n(`SELECT count(*)::int AS n FROM regulation_requests`),
      rel_conferencia: await n(
        `SELECT (SELECT count(*) FROM appointments)::int + (SELECT count(*) FROM encounters WHERE appointment_id IS NULL AND kind IN ('AMBULATORIAL', 'ODONTOLOGICO') AND status <> 'CANCELADO')::int AS n`,
      ),
    };
    const lido: Record<string, number> = {};
    for (const v of VIEWS) lido[v] = (await bi(`SELECT count(*)::int AS n FROM bi.${v}`)).rows[0].n;
    expect(lido).toEqual(esperado);
    expect(esperado.rel_remarcacoes).toBeGreaterThanOrEqual(3);
  });

  it('o motor roda sobre os dados de antes (sem reiniciar a API): agendamentos importados e da agenda, remarcações e vagas', async () => {
    const rodar = async (especificacao: Record<string, unknown>) => {
      const r = await t.http().post('/api/relatorios/executar').set(auth(tk.gestora)).send({ especificacao });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.linhas as Record<string, unknown>[];
    };
    const ag = await rodar({
      v: 1,
      fonte: 'agendamentos',
      periodo: { tipo: 'absoluto', de: '2026-11-01', ate: '2027-01-31' },
      colunas: ['agendamento_codigo', 'agendamento_codigo_legado', 'data_agendada', 'situacao', 'canal', 'encaixe', 'marcado_por', 'prontuario', 'unidade_solicitante'].map((campo) => ({ campo })),
      ordenacao: [{ campo: 'data_hora_agendada' }, { campo: 'agendamento_codigo' }],
    });
    const nomes = ag.map((l) => String(l.marcado_por));
    expect(nomes).toContain('Usuária Antiga Atualização');
    expect(nomes).toContain('Importação do sistema anterior');
    expect(ag.filter((l) => String(l.data_agendada) >= '2026-12-29').length).toBe(8);
    expect(ag.filter((l) => l.agendamento_codigo_legado).map((l) => l.agendamento_codigo_legado)).toEqual(['J-1', 'J-2', 'J-6', 'J-3', 'J-5', 'J-4']);
    expect(ag.some((l) => l.prontuario === 'PR-801')).toBe(true);
    const rem = await rodar({
      v: 1,
      fonte: 'remarcacoes',
      periodo: { tipo: 'absoluto', de: '2026-11-01', ate: '2027-01-31' },
      colunas: ['tipo', 'canal', 'motivo'].map((campo) => ({ campo })),
      ordenacao: [{ campo: 'remarcado_em' }],
    });
    expect(rem.map((l) => `${l.tipo} ${l.canal}`).sort()).toEqual(['REMANEJADO TELEFONE', 'REMARCADO IMPORTACAO', 'REMARCADO WHATSAPP']);
    const vagas = await rodar({
      v: 1,
      fonte: 'vagas',
      periodo: { tipo: 'absoluto', de: '2026-11-10', ate: '2026-11-11' },
      colunas: ['data', 'agenda_codigo', 'cotas', 'utilizadas', 'encaixes', 'restante', 'unidades_solicitantes', 'origem'].map((campo) => ({ campo })),
      ordenacao: [{ campo: 'data' }],
    });
    expect(vagas.map((l) => [l.data, l.cotas, l.utilizadas, l.encaixes, l.restante, l.unidades_solicitantes, l.origem].join(' '))).toEqual([
      '2026-11-10 6 2 1 4 9000028-UBS Jardim das Flores (2) LEGADO',
      '2026-11-11 7 1 0 6  LEGADO',
    ]);
  });

  it('antes da 0037, a API nova (que só sobe depois do migrate) não derruba a tela dos relatórios com 500', () => {
    // Registro do que a tela vê se a migração de uma instituição falhar no deploy (o tenant segue na versão anterior).
    console.log(`relatório na 0036: ${relatorioNa0036.status} ${JSON.stringify(relatorioNa0036.body)}`);
    expect(relatorioNa0036.status, JSON.stringify(relatorioNa0036.body)).not.toBe(500);
  });
});
