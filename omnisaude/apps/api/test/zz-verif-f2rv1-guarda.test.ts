import { validateBiQuery } from '@omnisaude/ai-engine';
import {
  ARIDADE_OPERADOR,
  CATALOGO_RELATORIOS,
  FUNCOES_POR_TIPO,
  LIMITES_RELATORIO,
  validarEspecificacao,
  type CampoCatalogo,
  type EspecificacaoNormalizada,
  type FonteCatalogo,
  type ValorFiltro,
} from '@omnisaude/shared';
import { describe, expect, it } from 'vitest';
import { RELACOES_RELATORIOS } from '../src/modules/relatorios/catalogo';
import { CompiladorRelatorio, FUNCOES_RELATORIOS, type ConsultaSql, type ContextoCompilacao } from '../src/modules/relatorios/compilador';
import { TAMANHO_MAXIMO_SQL } from '../src/modules/relatorios/execucao';

/**
 * zz-verif f2rv1 (cópia do gerador de relatorios-seguranca.test.ts, com o grupo de dentro pela data do período e os
 * vazios). Segurança do motor sem banco: o compilador nunca põe texto da especificação no SQL (os valores vão como parâmetros,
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
const politica = { allowedRelations: RELACOES_RELATORIOS, allowedFunctions: FUNCOES_RELATORIOS, maxRows: 200_001, maxLength: TAMANHO_MAXIMO_SQL, allowParams: true };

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

/** A maior especificação da fonte: tudo no limite, com ataque em todo texto que a validação aceita. */
function maiorEspecificacaoBase(fonte: FonteCatalogo, modo: 'analitico' | 'sintetico') {
  const campos = fonte.campos.filter((c) => !c.pendencia);
  const L = LIMITES_RELATORIO;
  const grupos = campos.filter((c) => c.agrupa).slice(0, L.niveisGrupo);
  const deGrupo = new Set(grupos.map((g) => g.chave));
  const outros = campos.filter((c) => !deGrupo.has(c.chave));
  const agrupamentos = grupos.map((g, i) => ({
    campo: g.chave,
    rotulo: ATAQUES[i % ATAQUES.length],
    ...(g.tipo === 'data' || g.tipo === 'data_hora' ? { granularidade: i % 2 ? 'mes' : 'dia' } : {}),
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

/** A maior especificação com o grupo de dentro pela data do período, com os vazios (o que a base não cobre). */
function comVazios(fonte: FonteCatalogo, modo: 'analitico' | 'sintetico', limite: boolean) {
  const base = maiorEspecificacaoBase(fonte, modo) as Record<string, unknown> & { agrupamentos: Record<string, unknown>[] };
  const campoData = fonte.campoPeriodo;
  const outros = base.agrupamentos.filter((g) => g.campo !== campoData).slice(0, LIMITES_RELATORIO.niveisGrupo - 1);
  const usados = new Set([...outros.map((g) => g.campo as string), ...outros.flatMap((g) => g.exibir as string[]), campoData]);
  const exibir = fonte.campos
    .filter((c) => !c.pendencia && !usados.has(c.chave))
    .slice(0, LIMITES_RELATORIO.exibirPorGrupo)
    .map((c) => c.chave);
  const agrupamentos = [...outros, { campo: campoData, granularidade: 'dia', incluirVazios: true, exibir }];
  const ordenacao = modo === 'sintetico' ? [{ campo: 't_razao', direcao: 'desc' }, { campo: 't_todos' }] : base.ordenacao;
  return { ...base, agrupamentos, ordenacao, limite: limite ? 5000 : null };
}

describe('zz-verif f2rv1: a maior especificação válida do sintético, com grupos vazios e limite, passa no guarda', () => {
  // Vagas cabe; as outras quatro fontes com período passam dos 5.000 nós do guarda (422 CONSULTA_FALHOU na execução).
  for (const fonte of CATALOGO_RELATORIOS.filter((f) => f.periodoObrigatorio && f.chave !== 'vagas'))
    it(fonte.chave, async () => {
      const r0 = validarEspecificacao(comVazios(fonte, 'sintetico', true), CATALOGO_RELATORIOS, { hoje: HOJE });
      if (!r0.ok) throw new Error(JSON.stringify(r0.erros.map((e) => `${e.codigo} ${e.caminho} ${e.mensagem}`)));
      const erros: string[] = [];
      for (const q of consultas(r0.especificacao)) {
        const r = await validateBiQuery(q.sql, politica);
        if (!r.ok) erros.push(`${q.sql.length} caracteres: ${r.errors.join('; ')}`);
      }
      expect(erros).toEqual([]);
    });
});
