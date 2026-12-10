import { readFileSync, writeFileSync } from 'node:fs';
import { demoFixtures } from '@omnisaude/database';
import type { CampoFormulario, DefinicaoRelatorioFixo } from '@omnisaude/shared/relatorios';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { ExecucaoRelatorios } from '../src/modules/relatorios/execucao';
import { RegistroRelatoriosFixos } from '../src/modules/relatorios/fixos';
import { RelatoriosService } from '../src/modules/relatorios/relatorios.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

/*
 * Verificação e3v1 (temporário): tempo das consultas típicas do motor com volume sintético de dois anos (5 unidades, 60
 * agendas, 80 mil pessoas, ~400 mil agendamentos com o histórico de cada um, 200 mil atendimentos, 60 mil solicitações)
 * e EXPLAIN ANALYZE do SQL que o motor gerou, lido pelo papel do BI na transação do motor.
 */
const enabled = await pgAvailable();
const PASTA = '/tmp/claude-0/s/065726416307/scratchpad/fase1/relatorios/integracao/verificar-dados/perf';
const periodo = (campo: string): CampoFormulario => ({ chave: 'periodo', rotulo: 'Período', tipo: 'periodo', campo, obrigatorio: true, padrao: 'hoje' });
const colunas = (...campos: string[]) => campos.map((campo) => ({ campo }));
const SEM_CANCELADO = { campo: 'situacao', operador: 'diferente', valores: ['CANCELADO', 'REMARCADO'] } as const;
const def = (d: Pick<DefinicaoRelatorioFixo, 'id' | 'especificacao' | 'formulario' | 'camposOpcionais'> & { niveis: number; sintetico?: boolean }): DefinicaoRelatorioFixo => ({
  id: d.id,
  ...(d.camposOpcionais ? { camposOpcionais: d.camposOpcionais } : {}),
  codigo: d.id.replace('PERF_', 'P'),
  titulo: `${d.id} (desempenho)`,
  descricao: 'Desempenho e3v1.',
  categoria: 'Teste',
  palavrasChave: [],
  permissoes: [],
  especificacao: d.especificacao,
  formulario: d.formulario,
  layout: {
    orientacao: 'retrato',
    titulo: `${d.id} (desempenho)`,
    filtrosNoCabecalho: true,
    grupos: Array.from({ length: d.niveis }, (_, i) =>
      d.sintetico && i === d.niveis - 1 ? { cabecalho: null, rodape: [], linha: [{ titulo: 'Total', partes: [{ totalizador: d.especificacao.totalizadores![0]!.id }], largura: 1 }] } : { cabecalho: null, rodape: [] },
    ),
    detalhe: d.sintetico ? { modo: 'nenhum' } : { modo: 'colunas', colunas: [{ titulo: 'Paciente', partes: [{ campo: 'paciente' }], largura: 1 }] },
    totaisGerais: [],
  },
});
const FIXOS = [
  def({
    id: 'PERF_AG02',
    niveis: 4,
    camposOpcionais: ['marcado_por_cpf'],
    especificacao: {
      v: 1,
      fonte: 'agendamentos',
      colunas: colunas('agendamento_codigo', 'prontuario', 'hora_inicial', 'ficha', 'paciente_codigo', 'paciente', 'data_agendada', 'paciente_sexo', 'paciente_data_nascimento', 'paciente_telefone', 'paciente_municipio', 'marcado_por', 'marcado_por_cpf', 'marcado_em', 'situacao'),
      filtros: [SEM_CANCELADO],
      agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'profissional' }, { campo: 'agenda_codigo' }, { campo: 'unidade_solicitante' }],
      totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }],
      ordenacao: [{ campo: 'data_hora_agendada' }, { campo: 'posicao' }, { campo: 'agendamento_codigo' }],
    },
    formulario: [periodo('data_agendada')],
  }),
  def({
    id: 'PERF_AG04',
    niveis: 3,
    sintetico: true,
    especificacao: {
      v: 1,
      fonte: 'vagas',
      modo: 'sintetico',
      agrupamentos: [{ campo: 'unidade', exibir: ['unidade_codigo'] }, { campo: 'data', granularidade: 'dia' }, { campo: 'agenda_codigo', exibir: ['profissional', 'unidades_solicitantes', 'motivo_fechamento'] }],
      totalizadores: [
        { id: 'total_cotas', funcao: 'soma', campo: 'cotas' },
        { id: 'total_utilizadas', funcao: 'soma', campo: 'utilizadas' },
        { id: 'total_restante', funcao: 'derivado', operacao: 'subtracao', operandos: ['total_cotas', 'total_utilizadas'] },
      ],
      totalGeral: true,
    },
    formulario: [periodo('data')],
  }),
  def({
    id: 'PERF_AG07',
    niveis: 3,
    sintetico: true,
    especificacao: {
      v: 1,
      fonte: 'agendamentos',
      modo: 'sintetico',
      agrupamentos: [{ campo: 'unidade_solicitante' }, { campo: 'especialidade', exibir: ['cbo'] }, { campo: 'data_agendada', granularidade: 'dia' }],
      totalizadores: [
        { id: 'qtde', funcao: 'contagem', condicoes: [SEM_CANCELADO] },
        { id: 'nao_executados', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
        { id: 'com_atendimento', funcao: 'contagem', condicoes: [SEM_CANCELADO, { campo: 'atendimento_situacao', operador: 'nao_vazio', valores: [] }] },
        { id: 'executados', funcao: 'contagem', condicoes: [{ campo: 'executado', operador: 'igual', valores: [true] }] },
      ],
      totalGeral: true,
    },
    formulario: [periodo('data_agendada')],
  }),
  def({
    id: 'PERF_AG08',
    niveis: 2,
    especificacao: {
      v: 1,
      fonte: 'remarcacoes',
      colunas: colunas('remarcado_em', 'paciente', 'data_hora_anterior', 'nova_data_hora', 'tipo', 'motivo', 'canal', 'remarcado_por', 'agendamento_codigo', 'novo_agendamento_codigo'),
      agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'profissional' }],
      totalizadores: [{ id: 'reagendamentos', funcao: 'contagem' }],
      totalGeral: true,
      ordenacao: [{ campo: 'remarcado_em' }],
    },
    formulario: [periodo('remarcado_em')],
  }),
  def({
    id: 'PERF_AG09',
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
  }),
];
const absoluto = (de: string, ate: string) => ({ tipo: 'absoluto', de, ate });
const LIVRES: Record<string, Record<string, unknown>> = {
  atendimentos_mes: {
    v: 1,
    fonte: 'atendimentos',
    periodo: absoluto('2026-11-01', '2026-11-30'),
    colunas: colunas('data', 'hora', 'unidade', 'profissional', 'tipo', 'situacao', 'agendado', 'paciente', 'paciente_idade'),
    ordenacao: [{ campo: 'inicio' }],
  },
  pessoas_nome: { v: 1, fonte: 'pessoas', colunas: colunas('nome', 'cpf', 'data_nascimento', 'municipio'), filtros: [{ campo: 'nome', operador: 'contem', valores: ['sintética 1234'] }], ordenacao: [{ campo: 'nome' }] },
  encaminhamentos_mes: {
    v: 1,
    fonte: 'encaminhamentos',
    periodo: absoluto('2026-11-01', '2026-11-30'),
    colunas: colunas('protocolo', 'solicitado_em', 'situacao', 'unidade_solicitante', 'profissional_solicitante', 'paciente'),
    ordenacao: [{ campo: 'solicitado_em' }],
  },
  agendamentos_marcado_em: {
    v: 1,
    fonte: 'agendamentos',
    periodo: absoluto('2026-01-01', '2026-12-31'),
    colunas: colunas('agendamento_codigo', 'data_agendada', 'paciente', 'marcado_por', 'marcado_em', 'situacao'),
    filtros: [{ campo: 'marcado_em', operador: 'entre', valores: ['2026-11-01', '2026-11-07'] }],
    ordenacao: [{ campo: 'marcado_em' }],
  },
  ag07_ano: {
    v: 1,
    fonte: 'agendamentos',
    modo: 'sintetico',
    periodo: absoluto('2026-01-01', '2026-12-31'),
    agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'data_agendada', granularidade: 'mes' }],
    totalizadores: [
      { id: 'qtde', funcao: 'contagem', condicoes: [SEM_CANCELADO] },
      { id: 'faltas', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
    ],
    totalGeral: true,
  },
  conferencia_ano_rede: {
    v: 1,
    fonte: 'conferencia',
    modo: 'sintetico',
    periodo: absoluto('2026-01-01', '2026-12-31'),
    agrupamentos: [{ campo: 'unidade' }, { campo: 'data', granularidade: 'mes' }],
    totalizadores: [
      { id: 'agendados', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }] },
      { id: 'sem_agenda', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['SEM_AGENDAMENTO'] }] },
    ],
    totalGeral: true,
  },
};

type Q = { sql: string; valores: unknown[] };
describe.runIf(enabled)('e3v1: desempenho do motor com volume de dois anos', () => {
  let t: TestApp;
  let pg: Client;
  const capturadas: Q[] = [];
  const medidas: Record<string, unknown>[] = [];
  const ctx: Record<string, unknown> = {};
  let rel: RelatoriosService;
  let nomeBanco: string;

  beforeAll(async () => {
    t = await startTestApp('e3v1perf');
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    const db = await tenants.client(tenant.id);
    nomeBanco = tenant.db.name;
    const url = new URL(TEST_PG);
    url.pathname = `/${nomeBanco}`;
    pg = new Client({ connectionString: url.toString() });
    await pg.connect();
    const inicio = Date.now();
    await pg.query('BEGIN');
    await pg.query(readFileSync(`${PASTA}/volume-e3v1.sql`, 'utf8'));
    await pg.query('COMMIT');
    await pg.query('ANALYZE');
    const contagens = (
      await pg.query(
        `SELECT (SELECT count(*) FROM appointments)::int AS agendamentos, (SELECT count(*) FROM appointment_events)::int AS eventos, (SELECT count(*) FROM encounters)::int AS atendimentos,
                (SELECT count(*) FROM regulation_requests)::int AS solicitacoes, (SELECT count(*) FROM schedule_days)::int AS dias, (SELECT count(*) FROM patients)::int AS pessoas`,
      )
    ).rows[0];
    medidas.push({ volume: contagens, cargaSegundos: (Date.now() - inicio) / 1000 });
    const unidade = (await pg.query(`SELECT id FROM units WHERE name = 'Unidade Sintética 1'`)).rows[0].id as string;
    const gestora = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'gestora')!.cpf } })).id;
    const recepcao = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'recepcao')!.cpf } })).id;
    const contexto = (role: string, userId: string) => ({ session: { tenantId: tenant.id, tenantSlug: tenant.slug, userId, unitId: unidade, role, mfa: false }, tenant, db, ip: '127.0.0.1', cbo: '' });
    ctx.GESTOR = contexto('GESTOR', gestora);
    ctx.RECEPCAO = contexto('RECEPCAO', recepcao);
    const registro = t.app.get(RegistroRelatoriosFixos);
    for (const d of FIXOS) registro.registrar(d);
    rel = t.app.get(RelatoriosService);
    // O SQL que o motor manda ao banco (o mesmo texto e os mesmos valores), para o EXPLAIN.
    const exec = t.app.get(ExecucaoRelatorios) as unknown as { sessao: (...a: unknown[]) => { consultar: (q: Q) => Promise<unknown>; percorrer: (q: Q, f: unknown) => Promise<void> } };
    const original = exec.sessao.bind(exec);
    exec.sessao = (...a: unknown[]) => {
      const s = original(...a);
      return {
        consultar: (q: Q) => (capturadas.push(q), s.consultar(q)),
        percorrer: (q: Q, f: unknown) => (capturadas.push(q), s.percorrer(q, f)),
      };
    };
  }, 900_000);

  afterAll(async () => {
    writeFileSync(`${PASTA}/medidas.json`, JSON.stringify(medidas, null, 2));
    await pg?.end();
    await t?.close();
  });

  async function explicar(q: Q) {
    const url = new URL(TEST_PG);
    url.username = 'omni_bi_reader';
    url.password = 'omni_bi';
    url.pathname = `/${nomeBanco}`;
    const c = new Client({ connectionString: url.toString() });
    await c.connect();
    try {
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const r = await c.query({ text: `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${q.sql}`, values: q.valores });
      await c.query('ROLLBACK');
      const plano = r.rows[0]['QUERY PLAN'][0];
      const seq: string[] = [];
      const percorre = (n: Record<string, unknown>) => {
        if (n['Node Type'] === 'Seq Scan') seq.push(`${n['Relation Name']}(${n['Actual Rows']}x${n['Actual Loops']}, filtradas ${n['Rows Removed by Filter'] ?? 0})`);
        for (const f of (n.Plans as Record<string, unknown>[] | undefined) ?? []) percorre(f);
      };
      percorre(plano.Plan);
      return { ms: plano['Execution Time'] as number, seq, plano };
    } finally {
      await c.end();
    }
  }

  async function medir(nome: string, fn: () => Promise<unknown>) {
    capturadas.length = 0;
    const t0 = Date.now();
    const r = (await fn()) as { totalLinhas?: number };
    const ms = Date.now() - t0;
    const consultas = [...capturadas];
    const planos = [];
    for (const q of consultas) planos.push(await explicar(q));
    const m = { nome, ms, linhas: r?.totalLinhas, consultas: planos.map((p) => ({ ms: Math.round(p.ms * 10) / 10, seq: p.seq })) };
    medidas.push(m);
    writeFileSync(`${PASTA}/plano-${nome}.json`, JSON.stringify({ consultas, planos: planos.map((p) => p.plano) }, null, 1));
    console.log(JSON.stringify(m));
    return m;
  }

  it('mede as consultas típicas na tela (mês e ano; rede e unidade) e a exportação', async () => {
    const mes = { periodo: { de: '2026-11-01', ate: '2026-11-30' } };
    for (const papel of ['GESTOR', 'RECEPCAO'] as const) {
      for (const d of FIXOS) {
        if (papel === 'RECEPCAO' && d.id === 'PERF_AG02') continue;
        const m = await medir(`${d.id}-${papel}-mes`, () => rel.executarFixo(ctx[papel] as never, d.id, { valores: mes } as never));
        expect(m.ms, m.nome).toBeLessThan(15_000);
      }
    }
    for (const [nome, especificacao] of Object.entries(LIVRES)) {
      const m = await medir(`${nome}-GESTOR`, () => rel.executar(ctx.GESTOR as never, { especificacao, pagina: 1 } as never));
      expect(m.ms, m.nome).toBeLessThan(15_000);
    }
    const ano = { periodo: { de: '2026-01-01', ate: '2026-12-31' } };
    for (const id of ['PERF_AG07', 'PERF_AG09', 'PERF_AG02']) {
      const m = await medir(`${id}-GESTOR-ano`, () => rel.executarFixo(ctx.GESTOR as never, id, { valores: ano } as never));
      expect(m.ms, m.nome).toBeLessThan(15_000);
    }
    for (const id of ['PERF_AG02', 'PERF_AG09']) {
      const m = await medir(`${id}-GESTOR-exportacao-mes`, () => rel.exportarFixo(ctx.GESTOR as never, id, { valores: mes, formato: 'csv' } as never));
      expect(m.ms, m.nome).toBeLessThan(60_000);
    }
  }, 900_000);
});
