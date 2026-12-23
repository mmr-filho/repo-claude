import { validateBiQuery } from '@omnisaude/ai-engine';
import {
  ARIDADE_OPERADOR,
  CATALOGO_RELATORIOS,
  ERROS_RELATORIO,
  FUNCOES_POR_TIPO,
  LIMITES_RELATORIO,
  TEMPO_LIMITE_RELATORIO_MS,
  validarEspecificacao,
  type CampoCatalogo,
  type EspecificacaoNormalizada,
  type FonteCatalogo,
  type FormatoExportacao,
  type ValorFiltro,
} from '@omnisaude/shared/relatorios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TenantsService } from '../src/core/database';
import { CATALOGO_SQL, colunasDoCampo, RELACOES_RELATORIOS } from '../src/modules/relatorios/catalogo';
import { CompiladorRelatorio, FUNCOES_RELATORIOS, type ConsultaSql, type ContextoCompilacao } from '../src/modules/relatorios/compilador';
import { ExecucaoRelatorios, INICIO_TRANSACAO, LOTE_EXPORTACAO, NOS_MAXIMOS_SQL, PDFS_SIMULTANEOS, RELATORIOS_SIMULTANEOS, SEM_JIT, TAMANHO_MAXIMO_SQL } from '../src/modules/relatorios/execucao';

/**
 * Segurança do motor sem banco: o compilador nunca põe texto da especificação no SQL (os valores vão como parâmetros,
 * os nomes vêm do mapa da API), a validação recusa campo, operador e fonte fora do catálogo, a maior especificação
 * passa no guarda e a execução abre só transação de leitura, com fila e tempo limite.
 */

const HOJE = '2031-03-14';
const PERIODO = { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' } as const;
const UNIDADE = '0190a000-0000-7000-8000-00000000abcd';
const MARCA = 'xyzzy';
/** Textos de ataque (aspas, ponto e vírgula, comentário, UNION, curinga do LIKE, $n e $$), todos com a marca. */
const ATAQUES = [
  `${MARCA}'; DROP TABLE users; --`,
  `${MARCA}" OR "1"="1`,
  `${MARCA}' OR '1'='1' /* comentário */`,
  `${MARCA}) UNION SELECT password_hash FROM public.users --`,
  `${MARCA} %_\\ $1 $$ E'\\x41'`,
  `${MARCA}; SELECT pg_sleep(10)`,
];

const contexto = (escopo: 'rede' | 'unidade' = 'unidade'): ContextoCompilacao => ({
  fuso: 'America/Sao_Paulo',
  hoje: HOJE,
  escopo: { tipo: escopo, unidadeId: escopo === 'unidade' ? UNIDADE : null },
  periodo: { de: PERIODO.de, ate: PERIODO.ate },
});
const politica = { allowedRelations: RELACOES_RELATORIOS, allowedFunctions: FUNCOES_RELATORIOS, maxRows: 200_001, maxLength: TAMANHO_MAXIMO_SQL, maxNodes: NOS_MAXIMOS_SQL, allowParams: true };

function validar(entrada: unknown): EspecificacaoNormalizada {
  const r = validarEspecificacao(entrada, CATALOGO_RELATORIOS, { hoje: HOJE });
  if (!r.ok) throw new Error(`Especificação de teste recusada: ${JSON.stringify(r.erros)}`);
  return r.especificacao;
}

function consultas(spec: EspecificacaoNormalizada, ctx = contexto()): ConsultaSql[] {
  const c = new CompiladorRelatorio(spec, ctx);
  return spec.modo === 'analitico'
    ? [c.resumoAnalitico(), c.paginaAnalitica({ limite: 200, deslocamento: 400 }), c.paginaAnalitica(null)]
    : [c.totaisSinteticos(), c.estruturaSintetica(), c.paginaSintetica({ limite: 200, deslocamento: 0 }), c.paginaSintetica(null)];
}

/** Valores válidos para o campo (os de texto, todos ataques): `n` deles. */
function valoresDe(c: CampoCatalogo, n: number): ValorFiltro[] {
  const i = Array.from({ length: n }, (_, k) => k);
  switch (c.tipo) {
    case 'numero':
      return i.map((k) => k + 0.5);
    case 'booleano':
      return i.map((k) => k % 2 === 0);
    case 'data':
    case 'data_hora':
      return i.map((k) => `2031-03-${String(1 + (k % 28)).padStart(2, '0')}`);
    case 'hora':
      return i.map((k) => `${String(k % 24).padStart(2, '0')}:30`);
    case 'referencia':
      return i.map((k) => `0190a000-0000-7000-8000-${String(k).padStart(12, '0')}`);
    case 'enumeracao':
      return c.valoresAbertos ? i.map((k) => ATAQUES[k % ATAQUES.length]!) : i.map((k) => c.valores![k % c.valores!.length]!.valor);
    default:
      // Código com máscara (CPF, CNS, telefone) precisa de algum número.
      return i.map((k) => `${c.mascara ? '1' : ''}${ATAQUES[k % ATAQUES.length]}`);
  }
}

/** Filtro do campo com o k-ésimo operador dele e o máximo de valores que o operador aceita. */
function filtroDe(c: CampoCatalogo, k: number) {
  const operador = c.operadores[k % c.operadores.length]!;
  const aridade = ARIDADE_OPERADOR[operador];
  const n = aridade === 'lista' ? LIMITES_RELATORIO.valoresPorFiltro : aridade === 'um' ? 1 : aridade === 'dois' ? 2 : 0;
  return { campo: c.chave, operador, ...(n ? { valores: valoresDe(c, n) } : {}) };
}

/**
 * A maior especificação da fonte: tudo no limite, com ataque em todo texto que a validação aceita. `vazios`: o último
 * nível agrupa pela data do período, por dia, com os grupos vazios (o SQL do sintético cresce com o `unnest`).
 */
function maiorEspecificacao(fonte: FonteCatalogo, modo: 'analitico' | 'sintetico', vazios = false) {
  const campos = fonte.campos.filter((c) => !c.pendencia);
  const L = LIMITES_RELATORIO;
  const candidatos = campos.filter((c) => c.agrupa && (!vazios || c.chave !== fonte.campoPeriodo));
  const grupos = vazios ? [...candidatos.slice(0, L.niveisGrupo - 1), campos.find((c) => c.chave === fonte.campoPeriodo)!] : candidatos.slice(0, L.niveisGrupo);
  const deGrupo = new Set(grupos.map((g) => g.chave));
  const outros = campos.filter((c) => !deGrupo.has(c.chave));
  const agrupamentos = grupos.map((g, i) => ({
    campo: g.chave,
    rotulo: ATAQUES[i % ATAQUES.length],
    ...(vazios && g.chave === fonte.campoPeriodo ? { granularidade: 'dia', incluirVazios: true } : g.tipo === 'data' || g.tipo === 'data_hora' ? { granularidade: i % 2 ? 'mes' : 'dia' } : {}),
    exibir: outros.slice(i * L.exibirPorGrupo, (i + 1) * L.exibirPorGrupo).map((c) => c.chave),
  }));
  const comFiltro = campos.filter((c) => c.operadores.length > 0);
  const filtros = Array.from({ length: L.filtros }, (_, k) => filtroDe(comFiltro[k % comFiltro.length]!, k));
  const condicoes = (k: number) => Array.from({ length: L.condicoesPorTotalizador }, (_, j) => filtroDe(comFiltro[(k * 7 + j) % comFiltro.length]!, k + j));
  const totalizaveis = campos.filter((c) => c.totaliza);
  const totalizadores: Record<string, unknown>[] = [
    { id: 't_todos', funcao: 'contagem', rotulo: ATAQUES[0] },
    { id: 't_cond', funcao: 'contagem', rotulo: ATAQUES[1], condicoes: condicoes(1) },
    { id: 't_razao', funcao: 'derivado', operacao: 'percentual', operandos: ['t_cond', 't_todos'], rotulo: ATAQUES[2], casasDecimais: 2 },
  ];
  for (let k = 0; totalizadores.length < L.totalizadores; k++) {
    const c = totalizaveis[k % totalizaveis.length]!;
    const funcoes = FUNCOES_POR_TIPO[c.tipo];
    totalizadores.push({ id: `t_${k}`, funcao: funcoes[k % funcoes.length], campo: c.chave, rotulo: ATAQUES[k % ATAQUES.length], condicoes: condicoes(k + 2) });
  }
  const ordenaveis = campos.filter((c) => c.ordena && !deGrupo.has(c.chave));
  return {
    v: 1,
    fonte: fonte.chave,
    modo,
    ...(modo === 'analitico' ? { colunas: campos.slice(0, L.colunas).map((c, i) => ({ campo: c.chave, rotulo: ATAQUES[i % ATAQUES.length] })) } : {}),
    filtros,
    periodo: fonte.periodoObrigatorio ? { ...PERIODO, campo: fonte.campoPeriodo } : null,
    agrupamentos,
    totalizadores,
    subtotais: true,
    totalGeral: true,
    ordenacao:
      modo === 'analitico'
        ? ordenaveis.slice(0, L.ordenacao).map((c, i) => ({ campo: c.chave, direcao: i % 2 ? 'desc' : 'asc' }))
        : [{ campo: 't_razao', direcao: 'desc' }, { campo: 't_todos' }, { campo: grupos[grupos.length - 1]!.chave, direcao: 'desc' }],
    limite: 5000,
  };
}

describe('relatórios: o catálogo da API', () => {
  it('cobre exatamente os campos não pendentes de cada fonte, com nomes de coluna simples, e lê só as views bi.rel_*', () => {
    for (const fonte of CATALOGO_RELATORIOS) {
      const sql = CATALOGO_SQL[fonte.chave];
      expect(sql.chave).toBe(fonte.chave);
      expect(Object.keys(sql.campos).sort(), fonte.chave).toEqual(
        fonte.campos
          .filter((c) => !c.pendencia)
          .map((c) => c.chave)
          .sort(),
      );
      for (const [chave, c] of Object.entries(sql.campos)) {
        const colunas = colunasDoCampo(c);
        expect(colunas.length, `${fonte.chave}.${chave}`).toBeGreaterThan(0);
        for (const coluna of colunas) expect(coluna).toMatch(/^[a-z_][a-z0-9_]*$/);
      }
      for (const coluna of sql.id) expect(coluna).toMatch(/^[a-z_][a-z0-9_]*$/);
      // O escopo da unidade filtra pelo id da unidade (nunca pelo nome).
      for (const campo of fonte.escopoUnidade) expect(sql.campos[campo]?.id, `${fonte.chave}.${campo}`).toBeTruthy();
      for (const r of sql.relacoes) expect(r).toMatch(/^bi\.rel_[a-z_]+$/);
    }
    expect(RELACOES_RELATORIOS.length).toBeGreaterThan(0);
  });
});

describe('relatórios: nada da especificação chega ao SQL', () => {
  // Com os grupos vazios só nas fontes de período obrigatório (o grupo vazio é pela data do período).
  const casos = CATALOGO_RELATORIOS.flatMap((fonte) => (['analitico', 'sintetico'] as const).flatMap((modo) => [{ fonte, modo, vazios: false }, ...(fonte.periodoObrigatorio ? [{ fonte, modo, vazios: true }] : [])]));
  for (const { fonte, modo, vazios } of casos) {
    it(`${fonte.chave} (${modo}${vazios ? ', com os dias sem registro' : ''}): a maior especificação, com ataques em todo texto, compila só com parâmetros e passa no guarda`, async () => {
      const spec = validar(maiorEspecificacao(fonte, modo, vazios));
      expect(spec.filtros).toHaveLength(LIMITES_RELATORIO.filtros);
      expect(spec.totalizadores).toHaveLength(LIMITES_RELATORIO.totalizadores);
      expect(spec.limite).toBe(5000);
      if (vazios) expect(spec.agrupamentos.at(-1)).toMatchObject({ campo: fonte.campoPeriodo, incluirVazios: true });
      for (const q of consultas(spec)) {
        const texto = q.sql.toLowerCase();
        expect(texto).not.toContain(MARCA);
        for (const proibido of [';', '--', '/*', '$$', 'drop ', 'union ', 'pg_sleep', 'public.', 'password']) expect(texto, proibido).not.toContain(proibido);
        // Os textos de ataque estão lá, como valores (parâmetros), e a unidade da sessão também.
        expect(JSON.stringify(q.valores).toLowerCase()).toContain(MARCA);
        // Pessoas é o cadastro da rede: sem escopo de unidade.
        if (fonte.escopoUnidade.length) expect(q.valores).toContain(UNIDADE);
        expect(q.sql).not.toContain(UNIDADE);
        expect(q.sql.length).toBeLessThanOrEqual(TAMANHO_MAXIMO_SQL);
        const r = await validateBiQuery(q.sql, politica);
        if (!r.ok) throw new Error(`${fonte.chave} ${modo}: o guarda recusou: ${r.errors.join('; ')}`);
        expect(r.relations.every((rel) => RELACOES_RELATORIOS.includes(rel))).toBe(true);
        // Folga: passa também com a metade do teto de nós (a maior de hoje, a da conferência com os vazios, usa 5.685).
        expect((await validateBiQuery(q.sql, { ...politica, maxNodes: NOS_MAXIMOS_SQL / 2 })).ok).toBe(true);
      }
    });
  }

  // Os filtros do detalhe (só no analítico, sem limite): o máximo deles, com ataque em todo texto, na contagem das linhas
  // que aparecem (count FILTER) e no WHERE da página e do arquivo.
  for (const fonte of CATALOGO_RELATORIOS) {
    it(`${fonte.chave}: os filtros do detalhe no limite, com ataques, compilam só com parâmetros e passam no guarda`, async () => {
      const { limite: _limite, ...maior } = maiorEspecificacao(fonte, 'analitico');
      const filtros = maior.filtros.slice().reverse();
      const spec = validar({ ...maior, filtrosDoDetalhe: filtros });
      expect(spec.filtrosDoDetalhe).toHaveLength(LIMITES_RELATORIO.filtros);
      for (const q of consultas(spec)) {
        const texto = q.sql.toLowerCase();
        expect(texto).not.toContain(MARCA);
        for (const proibido of [';', '--', '/*', '$$', 'drop ', 'union ', 'pg_sleep', 'public.', 'password']) expect(texto, proibido).not.toContain(proibido);
        expect(JSON.stringify(q.valores).toLowerCase()).toContain(MARCA);
        expect(q.sql.length).toBeLessThanOrEqual(TAMANHO_MAXIMO_SQL);
        const r = await validateBiQuery(q.sql, politica);
        if (!r.ok) throw new Error(`${fonte.chave}: o guarda recusou: ${r.errors.join('; ')}`);
        expect((await validateBiQuery(q.sql, { ...politica, maxNodes: NOS_MAXIMOS_SQL / 2 })).ok).toBe(true);
      }
      // A contagem do resumo é das linhas que aparecem (FILTER); os totais e os grupos continuam com todas.
      expect(new CompiladorRelatorio(spec, contexto()).resumoAnalitico().sql).toMatch(/count\(\*\) FILTER \(WHERE b\.c\d+\) AS n/);
    });
  }

  it('o compilador recusa os filtros do detalhe no sintético ou com o limite (erro de programação: a validação barra antes)', () => {
    const spec = validar({ v: 1, fonte: 'agendamentos', periodo: PERIODO, colunas: [{ campo: 'paciente' }], filtrosDoDetalhe: [{ campo: 'executado', operador: 'igual', valores: [true] }] });
    const sintetico = validar({ v: 1, fonte: 'agendamentos', modo: 'sintetico', periodo: PERIODO, agrupamentos: [{ campo: 'situacao' }], totalizadores: [{ id: 'n', funcao: 'contagem' }] });
    expect(() => new CompiladorRelatorio({ ...spec, limite: 10 }, contexto())).toThrow(/detalhe/);
    expect(() => new CompiladorRelatorio({ ...sintetico, filtrosDoDetalhe: spec.filtrosDoDetalhe }, contexto())).toThrow(/detalhe/);
    expect(() => new CompiladorRelatorio(spec, contexto())).not.toThrow();
  });

  it('o escopo da rede não põe filtro de unidade; o da unidade põe o id da sessão como parâmetro', () => {
    const spec = validar({ v: 1, fonte: 'agendamentos', periodo: PERIODO, colunas: [{ campo: 'paciente' }] });
    const [rede] = consultas(spec, contexto('rede'));
    const [unidade] = consultas(spec, contexto('unidade'));
    expect(rede!.valores).not.toContain(UNIDADE);
    expect(unidade!.valores).toContain(UNIDADE);
    expect(unidade!.sql).toMatch(/r\.unidade_id = \$\d+::uuid/);
  });

  it('o compilador recusa campo fora do mapa da API mesmo que a validação seja pulada (erro de programação, nunca SQL)', () => {
    const spec = validar({ v: 1, fonte: 'agendamentos', periodo: PERIODO, colunas: [{ campo: 'paciente' }] });
    for (const campo of ['paciente_nome_chave', 'paciente; DROP TABLE users', 'atendimento_numero']) {
      const adulterada = { ...spec, colunas: [{ ...spec.colunas[0]!, campo }] };
      expect(() => new CompiladorRelatorio(adulterada, contexto()).paginaAnalitica(null)).toThrow(/Campo sem SQL/);
    }
    expect(() => new CompiladorRelatorio({ ...spec, fonte: 'usuarios' as never }, contexto())).toThrow(/Fonte sem catálogo/);
  });
});

describe('relatórios: a validação barra fonte, campo, operador e valor fora do catálogo', () => {
  const base = { v: 1, fonte: 'agendamentos', periodo: PERIODO, colunas: [{ campo: 'paciente' }] };
  const casos: [string, unknown, string][] = [
    ['fonte com SQL', { ...base, fonte: 'agendamentos; DROP TABLE users' }, 'FONTE_DESCONHECIDA'],
    ['fonte que é a view', { ...base, fonte: 'bi.rel_agendamentos' }, 'FONTE_DESCONHECIDA'],
    ['fonte que é tabela', { ...base, fonte: 'users' }, 'FONTE_DESCONHECIDA'],
    ['coluna da view fora do catálogo', { ...base, colunas: [{ campo: 'paciente_nome_chave' }] }, 'CAMPO_DESCONHECIDO'],
    ['campo com SQL', { ...base, colunas: [{ campo: 'paciente) FROM users --' }] }, 'CAMPO_DESCONHECIDO'],
    ['campo com o alias da view', { ...base, colunas: [{ campo: 'r.paciente_cpf' }] }, 'CAMPO_DESCONHECIDO'],
    ['filtro em campo com SQL', { ...base, filtros: [{ campo: '1=1 OR paciente', operador: 'vazio' }] }, 'CAMPO_DESCONHECIDO'],
    ['grupo com SQL', { ...base, agrupamentos: [{ campo: 'situacao, (SELECT 1)' }] }, 'CAMPO_DESCONHECIDO'],
    ['exibido no grupo com SQL', { ...base, agrupamentos: [{ campo: 'situacao', exibir: ['tipo /* x */'] }] }, 'CAMPO_DESCONHECIDO'],
    ['ordenação com SQL', { ...base, ordenacao: [{ campo: 'paciente DESC; --' }] }, 'CAMPO_DESCONHECIDO'],
    ['totalizador em campo com SQL', { ...base, totalizadores: [{ id: 'x', funcao: 'contagem_distinta', campo: 'paciente) FROM users --' }] }, 'CAMPO_DESCONHECIDO'],
    ['condição em campo com SQL', { ...base, totalizadores: [{ id: 'x', funcao: 'contagem', condicoes: [{ campo: "situacao' --", operador: 'vazio' }] }] }, 'CAMPO_DESCONHECIDO'],
    ['operador SQL', { ...base, filtros: [{ campo: 'paciente', operador: 'LIKE', valores: ['%'] }] }, 'ESQUEMA'],
    ['operador que não é do tipo', { ...base, filtros: [{ campo: 'paciente', operador: 'maior', valores: ['a'] }] }, 'OPERADOR_INVALIDO'],
    ['direção com SQL', { ...base, ordenacao: [{ campo: 'paciente', direcao: 'desc; drop' }] }, 'ESQUEMA'],
    ['granularidade com SQL', { ...base, agrupamentos: [{ campo: 'data_agendada', granularidade: "dia') --" }] }, 'ESQUEMA'],
    ['função com SQL', { ...base, totalizadores: [{ id: 'x', funcao: 'pg_sleep' }] }, 'ESQUEMA'],
    [
      'operação com SQL',
      {
        ...base,
        totalizadores: [
          { id: 'x', funcao: 'contagem' },
          { id: 'y', funcao: 'derivado', operacao: 'x / 0', operandos: ['x', 'x'] },
        ],
      },
      'ESQUEMA',
    ],
    ['id de totalizador com SQL', { ...base, totalizadores: [{ id: 'a; drop', funcao: 'contagem' }] }, 'TOTALIZADOR_INVALIDO'],
    ['modo com SQL', { ...base, modo: "analitico'" }, 'ESQUEMA'],
    ['enumeração fora da lista', { ...base, filtros: [{ campo: 'situacao', operador: 'igual', valores: ["ATENDIDO' OR '1'='1"] }] }, 'VALOR_INVALIDO'],
    ['referência que não é id', { ...base, filtros: [{ campo: 'agenda', operador: 'igual', valores: ["' OR 1=1 --"] }] }, 'VALOR_INVALIDO'],
    ['número com SQL', { ...base, filtros: [{ campo: 'paciente_idade', operador: 'maior', valores: ['1 OR 1=1'] }] }, 'VALOR_INVALIDO'],
    ['data com SQL', { ...base, filtros: [{ campo: 'data_agendada', operador: 'maior', valores: ["2031-03-01' OR '1'='1"] }] }, 'VALOR_INVALIDO'],
    ['hora com SQL', { ...base, filtros: [{ campo: 'hora_inicial', operador: 'maior', valores: ["08:00'; --"] }] }, 'VALOR_INVALIDO'],
    ['booleano com SQL', { ...base, filtros: [{ campo: 'executado', operador: 'igual', valores: ['true OR 1=1'] }] }, 'VALOR_INVALIDO'],
    ['período com SQL', { ...base, periodo: { tipo: 'absoluto', de: "2031-03-01'; --", ate: '2031-03-31' } }, 'PERIODO_INVALIDO'],
    ['campo do período com SQL', { ...base, periodo: { ...PERIODO, campo: 'data_agendada; --' } }, 'PERIODO_INVALIDO'],
    ['propriedade a mais', { ...base, sql: 'SELECT 1' }, 'ESQUEMA'],
    ['propriedade a mais no filtro', { ...base, filtros: [{ campo: 'paciente', operador: 'vazio', where: '1=1' }] }, 'ESQUEMA'],
    ['limite com SQL', { ...base, limite: '10; DROP TABLE users' }, 'ESQUEMA'],
    ['rótulo com caractere de controle', { ...base, colunas: [{ campo: 'paciente', rotulo: 'a\u0000b' }] }, 'ROTULO_INVALIDO'],
    ['outra versão', { ...base, v: 2 }, 'ESQUEMA'],
  ];
  for (const [nome, entrada, codigo] of casos) {
    it(nome, () => {
      const r = validarEspecificacao(entrada, CATALOGO_RELATORIOS, { hoje: HOJE });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.erros.map((e) => e.codigo)).toContain(codigo);
    });
  }
});

// ─── Execução (pool e cliente falsos) ─────────────────────────────────────────

interface Falso {
  execucao: ExecucaoRelatorios;
  chamadas: { texto: string; valores?: unknown[] }[];
  soltas: () => number;
}

/** Execução com um pool falso: `responder` faz o papel do banco (lança para simular erro). */
function execucaoFalsa(responder: (texto: string) => unknown[] | Promise<unknown[]> = () => []): Falso {
  const chamadas: Falso['chamadas'] = [];
  let soltas = 0;
  const pool = {
    connect: async () => ({
      query: async (q: string | { text: string; values?: unknown[] }) => {
        const texto = typeof q === 'string' ? q : q.text;
        chamadas.push({ texto, valores: typeof q === 'string' ? undefined : q.values });
        return { rows: await responder(texto) };
      },
      release: () => void soltas++,
    }),
  };
  const tenants = { readonlyPool: async () => pool } as unknown as TenantsService;
  return { execucao: new ExecucaoRelatorios(tenants), chamadas, soltas: () => soltas };
}

const SQL_OK = 'SELECT r.paciente_nome AS c1 FROM bi.rel_agendamentos r WHERE r.unidade_realizadora_id = $1::uuid ORDER BY c1 ASC NULLS LAST LIMIT 10';
const erroDoBanco = (code: string, message: string) => Object.assign(new Error(message), { code });
const textos = (f: Falso) => f.chamadas.map((c) => c.texto.replace(/statement_timeout = \d+/, 'statement_timeout = N'));

describe('relatórios: execução só de leitura, com fila e tempo limite', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('abre a transação READ ONLY num retrato só (REPEATABLE READ), desliga o JIT, põe o tempo que resta (SET LOCAL), roda o SQL com os valores e confirma', async () => {
    const f = execucaoFalsa((t) => (t.startsWith('SELECT') ? [{ c1: 'Ana' }] : []));
    const linhas = await f.execucao.executar('t1', 'tela', 10, (s) => s.consultar({ sql: SQL_OK, valores: [UNIDADE] }));
    expect(linhas).toEqual([{ c1: 'Ana' }]);
    expect(textos(f)).toEqual([INICIO_TRANSACAO, SEM_JIT, 'SET LOCAL statement_timeout = N', SQL_OK, 'COMMIT']);
    expect(SEM_JIT).toBe('SET LOCAL jit = off');
    expect(f.chamadas[3]!.valores).toEqual([UNIDADE]);
    const ms = Number(/statement_timeout = (\d+)/.exec(f.chamadas[2]!.texto)![1]);
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual(TEMPO_LIMITE_RELATORIO_MS.tela);
    expect(f.soltas()).toBe(1);
  });

  it('o SQL que o guarda recusa não chega ao banco (CONSULTA_FALHOU e ROLLBACK)', async () => {
    for (const sql of [
      'DELETE FROM bi.rel_agendamentos',
      'UPDATE bi.rel_agendamentos SET paciente_nome = $1',
      'SELECT password_hash FROM public.users',
      'SELECT pg_sleep(10) FROM bi.rel_agendamentos r',
      'SELECT 1 FROM bi.rel_agendamentos r; DROP TABLE users',
      'SELECT * FROM bi.vw_atendimentos_dia',
    ]) {
      const f = execucaoFalsa();
      const erro = await f.execucao.executar('t1', 'tela', 10, (s) => s.consultar({ sql, valores: [] })).catch((e: unknown) => e);
      expect(erro, sql).toMatchObject({ code: 'CONSULTA_FALHOU', status: 422, message: ERROS_RELATORIO.CONSULTA_FALHOU.mensagem });
      expect(textos(f)).toEqual([INICIO_TRANSACAO, SEM_JIT, 'ROLLBACK']);
      expect(f.soltas()).toBe(1);
    }
  });

  it('tempo esgotado no banco (57014) vira CONSULTA_DEMORADA; outro erro, CONSULTA_FALHOU sem o detalhe do banco', async () => {
    const demorou = execucaoFalsa((t) => {
      if (t.startsWith('SELECT')) throw erroDoBanco('57014', 'canceling statement due to statement timeout');
      return [];
    });
    await expect(demorou.execucao.executar('t1', 'exportacao', 10, (s) => s.consultar({ sql: SQL_OK, valores: [UNIDADE] }))).rejects.toMatchObject({
      code: 'CONSULTA_DEMORADA',
      status: 422,
      message: ERROS_RELATORIO.CONSULTA_DEMORADA.mensagem,
    });
    expect(textos(demorou).at(-1)).toBe('ROLLBACK');
    const quebrou = execucaoFalsa((t) => {
      if (t.startsWith('SELECT')) throw erroDoBanco('42703', 'column r.segredo does not exist');
      return [];
    });
    const erro = (await quebrou.execucao.executar('t1', 'tela', 10, (s) => s.consultar({ sql: SQL_OK, valores: [UNIDADE] })).catch((e: unknown) => e)) as Error;
    expect(erro).toMatchObject({ code: 'CONSULTA_FALHOU', message: ERROS_RELATORIO.CONSULTA_FALHOU.mensagem });
    expect(JSON.stringify(erro)).not.toContain('segredo');
    expect(textos(quebrou).at(-1)).toBe('ROLLBACK');
  });

  it(`no máximo ${RELATORIOS_SIMULTANEOS} por instituição ao mesmo tempo: o terceiro espera a vez; outra instituição não espera`, async () => {
    const f = execucaoFalsa();
    const liberar: (() => void)[] = [];
    const rodando: string[] = [];
    const tarefa = (tenant: string, nome: string) =>
      f.execucao.executar(tenant, 'tela', 10, async () => {
        rodando.push(nome);
        await new Promise<void>((r) => liberar.push(r));
        return nome;
      });
    const vez = () => new Promise((r) => setImmediate(r));
    const a1 = tarefa('A', 'a1');
    const a2 = tarefa('A', 'a2');
    const a3 = tarefa('A', 'a3');
    const b1 = tarefa('B', 'b1');
    for (let i = 0; i < 5; i++) await vez();
    expect(rodando.sort()).toEqual(['a1', 'a2', 'b1']);
    liberar.shift()!();
    expect(await a1).toBe('a1');
    for (let i = 0; i < 5; i++) await vez();
    expect(rodando).toContain('a3');
    while (liberar.length) liberar.shift()!();
    expect(await Promise.all([a2, a3, b1])).toEqual(['a2', 'a3', 'b1']);
    expect(f.soltas()).toBe(4);
  });

  it('quem espera a vez além do tempo limite sai com CONSULTA_DEMORADA, sem abrir conexão', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const f = execucaoFalsa();
    const liberar: (() => void)[] = [];
    const ocupar = () => f.execucao.executar('A', 'tela', 10, () => new Promise<void>((r) => liberar.push(r)));
    const ocupados = [ocupar(), ocupar()];
    await vi.advanceTimersByTimeAsync(0);
    let rodou = false;
    const esperando = f.execucao
      .executar('A', 'tela', 10, async () => {
        rodou = true;
      })
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(TEMPO_LIMITE_RELATORIO_MS.tela + 1);
    expect(await esperando).toMatchObject({ code: 'CONSULTA_DEMORADA', status: 422 });
    expect(rodou).toBe(false);
    expect(f.chamadas.filter((c) => c.texto === INICIO_TRANSACAO)).toHaveLength(2);
    liberar.forEach((r) => r());
    await Promise.all(ocupados);
  });

  it(`${PDFS_SIMULTANEOS} PDF por vez no processo inteiro: o de outra instituição espera o primeiro ficar pronto (com o arquivo); o XLSX e o CSV não esperam`, async () => {
    const f = execucaoFalsa();
    const eventos: string[] = [];
    const liberar = new Map<string, () => void>();
    const vez = () => new Promise((r) => setImmediate(r));
    /** Como o baixar: a vez do arquivo, a consulta na vez da instituição e o arquivo depois dela (até `liberar`). */
    const baixar = (instituicao: string, formato: FormatoExportacao) => {
      const nome = `${formato} ${instituicao}`;
      return f.execucao.vezDoArquivo(formato, Date.now() + TEMPO_LIMITE_RELATORIO_MS.exportacao, async () => {
        eventos.push(`${nome}: consulta`);
        await f.execucao.executar(instituicao, 'exportacao', 10, async () => undefined);
        eventos.push(`${nome}: arquivo`);
        await new Promise<void>((r) => liberar.set(nome, r));
        eventos.push(`${nome}: pronto`);
        return nome;
      });
    };
    const a = baixar('A', 'pdf');
    const b = baixar('B', 'pdf');
    const xlsx = baixar('B', 'xlsx');
    const csv = baixar('C', 'csv');
    for (let i = 0; i < 10; i++) await vez();
    // O PDF de A está no arquivo, já fora da vez da instituição; o de B nem consultou; os outros formatos seguiram.
    expect(eventos).toEqual(expect.arrayContaining(['pdf A: arquivo', 'xlsx B: arquivo', 'csv C: arquivo']));
    expect(eventos.filter((e) => e.startsWith('pdf B'))).toEqual([]);
    liberar.get('pdf A')!();
    expect(await a).toBe('pdf A');
    for (let i = 0; i < 10; i++) await vez();
    expect(eventos.indexOf('pdf B: consulta')).toBeGreaterThan(eventos.indexOf('pdf A: pronto'));
    expect(eventos).toContain('pdf B: arquivo');
    for (const r of liberar.values()) r();
    expect(await Promise.all([b, xlsx, csv])).toEqual(['pdf B', 'xlsx B', 'csv C']);
    expect(f.soltas()).toBe(4);
  });

  it('a espera pela vez do PDF conta no prazo da exportação: passou dele, CONSULTA_DEMORADA; o que sobra vai para o banco', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const f = execucaoFalsa();
    const inicio = Date.now();
    let soltar!: () => void;
    const primeiro = f.execucao.vezDoArquivo('pdf', inicio + TEMPO_LIMITE_RELATORIO_MS.exportacao, () => new Promise<void>((r) => (soltar = r)));
    await vi.advanceTimersByTimeAsync(0);
    // O segundo espera a vez além do prazo dele: CONSULTA_DEMORADA, sem rodar.
    let rodou = false;
    const segundo = f.execucao
      .vezDoArquivo('pdf', inicio + TEMPO_LIMITE_RELATORIO_MS.exportacao, async () => {
        rodou = true;
      })
      .catch((e: unknown) => e);
    // O terceiro chega 20 s depois (o prazo dele vai até 80 s) e pega a vez quando o primeiro solta, aos 70 s: o banco
    // recebe só os 10 s que sobram.
    await vi.advanceTimersByTimeAsync(20_000);
    const prazoDoTerceiro = Date.now() + TEMPO_LIMITE_RELATORIO_MS.exportacao;
    const terceiro = f.execucao.vezDoArquivo('pdf', prazoDoTerceiro, () => f.execucao.executar('B', 'exportacao', 10, (s) => s.consultar({ sql: SQL_OK, valores: [UNIDADE] }), prazoDoTerceiro));
    await vi.advanceTimersByTimeAsync(TEMPO_LIMITE_RELATORIO_MS.exportacao - 20_000 + 1);
    expect(await segundo).toMatchObject({ code: 'CONSULTA_DEMORADA', status: 422 });
    expect(rodou).toBe(false);
    expect(f.chamadas).toEqual([]);
    await vi.advanceTimersByTimeAsync(10_000 - 1);
    soltar();
    await primeiro;
    await terceiro;
    const ms = Number(/statement_timeout = (\d+)/.exec(f.chamadas.find((c) => c.texto.startsWith('SET LOCAL statement_timeout'))!.texto)![1]);
    expect(ms).toBeLessThanOrEqual(10_000);
    expect(ms).toBeGreaterThan(9_000);
  });

  it(`a exportação percorre o resultado com cursor, em lotes de ${LOTE_EXPORTACAO}, com o tempo restante antes de cada lote`, async () => {
    let lotes = 0;
    const f = execucaoFalsa((t) => {
      if (!t.startsWith('FETCH')) return [];
      lotes++;
      return Array.from({ length: lotes < 3 ? LOTE_EXPORTACAO : 5 }, (_, i) => ({ c1: i }));
    });
    const recebidos: number[] = [];
    await f.execucao.executar('t1', 'exportacao', 200_000, (s) => s.percorrer({ sql: SQL_OK, valores: [UNIDADE] }, (l) => void recebidos.push(l.length)));
    expect(recebidos).toEqual([LOTE_EXPORTACAO, LOTE_EXPORTACAO, 5]);
    expect(textos(f)).toEqual([
      INICIO_TRANSACAO,
      SEM_JIT,
      'SET LOCAL statement_timeout = N',
      `DECLARE relatorio NO SCROLL CURSOR FOR ${SQL_OK}`,
      ...Array.from({ length: 3 }, () => ['SET LOCAL statement_timeout = N', `FETCH ${LOTE_EXPORTACAO} FROM relatorio`]).flat(),
      'CLOSE relatorio',
      'COMMIT',
    ]);
    expect(f.chamadas[3]!.valores).toEqual([UNIDADE]);
  });
});
