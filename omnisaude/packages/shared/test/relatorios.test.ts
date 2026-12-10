import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { completeCpf, PERMISSIONS, ROLE_PERMISSIONS, type Permission } from '../src';
import {
  ACOES_AUDITORIA_RELATORIO,
  aplicarFormulario,
  ARIDADE_OPERADOR,
  CABECALHOS_EXPORTACAO,
  camposDaDefinicao,
  CAMPOS_QUE_SAIRAM,
  camposUsados,
  CATALOGO_RELATORIOS,
  catalogoPermitido,
  celulaCsv,
  chaveDaParte,
  chaveDeBusca,
  chaveDoGrupo,
  colunasDoResultado,
  correspondeBusca,
  descreverFiltros,
  descreverFormulario,
  descreverPeriodo,
  erroDaValidacao,
  ERROS_RELATORIO,
  especificacaoSchema,
  FONTES_RELATORIO,
  formatarData,
  formatarValor,
  FUNCOES_POR_TIPO,
  layoutPadrao,
  LIMITES_RELATORIO,
  mensagemDoCampoDesconhecido,
  mensagemDosErros,
  montarCsv,
  nomeArquivoRelatorio,
  normalizarEspecificacao,
  OPERADORES,
  OPERADORES_POR_TIPO,
  PERIODOS_RAPIDOS,
  pedidoCriarModeloSchema,
  pedidoExecutarFixoSchema,
  pedidoExecutarSchema,
  consultaHistoricoSchema,
  PAGINA_MAXIMA_RELATORIO,
  pendenciasDaDefinicao,
  podeUsarRota,
  RELATORIOS_FIXOS,
  resolverPeriodo,
  resumoParaAuditoria,
  ROTAS_RELATORIOS,
  rotuloDoCampo,
  rotuloOperador,
  rotuloTotalizador,
  semCamposOpcionais,
  situacaoDoFixo,
  textoCsv,
  tipoDoTotalizador,
  TOTALIZADOR_QUANTIDADE,
  totalizadoresDoResultado,
  validarDefinicaoFixa,
  validarEspecificacao,
  validarFormulario,
  validarLayout,
  valoresIniciaisFormulario,
  type CampoFormulario,
  type DefinicaoRelatorioFixo,
  type EspecificacaoNormalizada,
  type EspecificacaoRelatorio,
  type ErroEspecificacao,
  type FontePermitida,
  type RotaRelatorio,
} from '../src/relatorios';

/** Terça-feira. */
const HOJE = '2026-12-08';
const GESTOR = catalogoPermitido(ROLE_PERMISSIONS.GESTOR);
const RECEPCAO = catalogoPermitido(ROLE_PERMISSIONS.RECEPCAO);
const TUDO = { hoje: HOJE, incluirPendentes: true };
/** Ids sintéticos (não existem em banco nenhum). */
const UNIDADE_A = '00000000-0000-4000-8000-00000000000a';
const UNIDADE_B = '00000000-0000-4000-8000-00000000000b';
/** CPF sintético (dígitos calculados). */
const CPF = completeCpf('123456789');
const CPF_FORMATADO = `${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}-${CPF.slice(9)}`;

const MES_PASSADO = { tipo: 'relativo', unidade: 'mes', de: -1, ate: -1 } as const;
const base = (extra: Partial<EspecificacaoRelatorio> = {}): EspecificacaoRelatorio => ({ v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente' }], periodo: MES_PASSADO, ...extra });

function valida(entrada: unknown, fontes: readonly FontePermitida[] | typeof CATALOGO_RELATORIOS = GESTOR, opcoes = { hoje: HOJE }): EspecificacaoNormalizada {
  const r = validarEspecificacao(entrada, fontes, opcoes);
  if (!r.ok) throw new Error(JSON.stringify(r.erros));
  return r.especificacao;
}

function erros(entrada: unknown, fontes: readonly FontePermitida[] | typeof CATALOGO_RELATORIOS = GESTOR, opcoes: { hoje: string; incluirPendentes?: boolean } = { hoje: HOJE }): ErroEspecificacao[] {
  const r = validarEspecificacao(entrada, fontes, opcoes);
  if (r.ok) throw new Error('Esperava erro de validação');
  return r.erros;
}

const codigos = (lista: ErroEspecificacao[]) => lista.map((e) => `${e.codigo}@${e.caminho}`);

describe('catálogo', () => {
  it('tem as fontes da lista, cada uma com campos de chave única e no padrão', () => {
    expect(CATALOGO_RELATORIOS.map((f) => f.chave)).toEqual([...FONTES_RELATORIO]);
    for (const fonte of CATALOGO_RELATORIOS) {
      const chaves = fonte.campos.map((c) => c.chave);
      expect(new Set(chaves).size, fonte.chave).toBe(chaves.length);
      for (const c of fonte.campos) {
        expect(c.chave, `${fonte.chave}.${c.chave}`).toMatch(/^[a-z][a-z0-9_]{0,59}$/);
        expect(c.rotulo.trim(), c.chave).not.toBe('');
        expect(c.descricao.trim(), c.chave).not.toBe('');
      }
    }
  });

  it('o contrato da especificação (docs/RELATORIOS.md) cita toda fonte do catálogo na linha `fonte`', () => {
    const linha = readFileSync(join(__dirname, '../../../docs/RELATORIOS.md'), 'utf-8')
      .split('\n')
      .find((l) => l.startsWith('| `fonte`'));
    expect(FONTES_RELATORIO.filter((f) => !linha?.includes(`\`${f}\``))).toEqual([]);
  });

  it('cada campo usa só operadores do seu tipo, e enumeração e referência trazem valores e lista', () => {
    for (const fonte of CATALOGO_RELATORIOS) {
      for (const c of fonte.campos) {
        const nome = `${fonte.chave}.${c.chave}`;
        for (const op of c.operadores) expect(OPERADORES_POR_TIPO[c.tipo], nome).toContain(op);
        if (c.tipo === 'enumeracao') {
          expect(c.valores?.length, nome).toBeGreaterThan(0);
          const valores = c.valores!.map((v) => v.valor);
          expect(new Set(valores).size, nome).toBe(valores.length);
        }
        if (c.tipo === 'referencia') expect(c.lista, nome).toBeDefined();
        if (c.pendencia) expect([2, 3], nome).toContain(c.pendencia.entrega);
      }
    }
  });

  it('período e escopo apontam para campos que existem, do tipo certo', () => {
    for (const fonte of CATALOGO_RELATORIOS) {
      expect(fonte.camposPeriodo, fonte.chave).toContain(fonte.campoPeriodo);
      for (const chave of fonte.camposPeriodo) expect(['data', 'data_hora'], `${fonte.chave}.${chave}`).toContain(fonte.campos.find((c) => c.chave === chave)?.tipo);
      for (const chave of fonte.escopoUnidade) expect(fonte.campos.find((c) => c.chave === chave)?.lista, `${fonte.chave}.${chave}`).toBe('unidades');
    }
  });

  it('pessoal pede paciente.ler, clínico pede prontuario.ler, e nenhum texto clínico livre entra', () => {
    const todos = CATALOGO_RELATORIOS.flatMap((f) => f.campos);
    for (const c of todos.filter((c) => c.sensibilidade === 'clinico')) expect(c.permissoes).toEqual(['prontuario.ler']);
    for (const c of todos.filter((c) => c.sensibilidade === 'pessoal')) expect(c.permissoes.length, c.chave).toBeGreaterThan(0);
    expect(todos.filter((c) => c.sensibilidade === 'clinico').map((c) => c.chave)).toEqual(['desfecho', 'cid_principal', 'classificacao_risco', 'cid']);
    const chaves = todos.map((c) => c.chave);
    for (const proibido of ['resumo_clinico', 'justificativa', 'motivo_decisao', 'criterios', 'observacoes', 'notas', 'anotacoes']) expect(chaves).not.toContain(proibido);
  });

  it('as fontes seguem a permissão da tela equivalente', () => {
    const fonte = (chave: string) => CATALOGO_RELATORIOS.find((f) => f.chave === chave)!;
    expect(fonte('pessoas').permissoes).toEqual(['paciente.cadastrar', 'paciente.unificar', 'prontuario.ler']);
    expect(fonte('agendamentos').permissoes).toEqual(['agenda.ler']);
    expect(fonte('encaminhamentos').redeTambemCom).toEqual(['regulacao.regular']);
    expect(fonte('pessoas').escopoUnidade).toEqual([]);
  });
});

describe('permissões e catálogo do usuário', () => {
  it('recepção lê e baixa; a gestão também monta, compartilha e vê a rede; os outros papéis não têm relatório', () => {
    for (const p of ['relatorios.ler', 'relatorios.exportar', 'relatorios.personalizar', 'relatorios.compartilhar', 'relatorios.rede'] as const) {
      expect(PERMISSIONS).toContain(p);
      expect(ROLE_PERMISSIONS.GESTOR).toContain(p);
    }
    expect(ROLE_PERMISSIONS.RECEPCAO).toEqual(expect.arrayContaining(['relatorios.ler', 'relatorios.exportar']));
    expect(ROLE_PERMISSIONS.RECEPCAO).not.toContain('relatorios.personalizar');
    expect(ROLE_PERMISSIONS.RECEPCAO).not.toContain('relatorios.rede');
    const comRelatorio = Object.entries(ROLE_PERMISSIONS)
      .filter(([, ps]) => ps.some((p) => p.startsWith('relatorios.')))
      .map(([papel]) => papel)
      .sort();
    expect(comRelatorio).toEqual(['GESTOR', 'RECEPCAO']);
  });

  it('recepção vê a unidade dela; a gestão, a rede; o cadastro de pessoas é da rede', () => {
    const escopo = (cat: FontePermitida[]) => Object.fromEntries(cat.map((f) => [f.chave, f.escopo]));
    expect(escopo(RECEPCAO)).toEqual({ pessoas: 'rede', agendamentos: 'unidade', remarcacoes: 'unidade', vagas: 'unidade', atendimentos: 'unidade', encaminhamentos: 'unidade', conferencia: 'unidade' });
    expect(new Set(GESTOR.map((f) => f.escopo))).toEqual(new Set(['rede']));
  });

  it('quem regula vê os encaminhamentos da rede, como na tela da regulação', () => {
    const cat = catalogoPermitido(['regulacao.ler', 'regulacao.regular', 'agenda.ler']);
    expect(cat.find((f) => f.chave === 'encaminhamentos')?.escopo).toBe('rede');
    expect(cat.find((f) => f.chave === 'agendamentos')?.escopo).toBe('unidade');
  });

  it('sem a permissão da tela, a fonte some; sem prontuario.ler, os campos clínicos somem', () => {
    expect(catalogoPermitido(['regulacao.ler']).map((f) => f.chave)).toEqual(['encaminhamentos']);
    expect(catalogoPermitido([])).toEqual([]);
    const atendimentos = (ps: readonly Permission[]) =>
      catalogoPermitido(ps)
        .find((f) => f.chave === 'atendimentos')!
        .campos.map((c) => c.chave);
    expect(atendimentos(ROLE_PERMISSIONS.GESTOR)).not.toContain('cid_principal');
    expect(atendimentos(['agenda.ler', 'prontuario.ler', 'paciente.ler'])).toEqual(expect.arrayContaining(['cid_principal', 'desfecho', 'classificacao_risco']));
  });

  it('o CPF de quem marcou fica com auditoria e cadastro de profissionais; os pendentes ficam de fora', () => {
    const campos = (cat: FontePermitida[]) => cat.find((f) => f.chave === 'agendamentos')!.campos.map((c) => c.chave);
    expect(campos(GESTOR)).toContain('marcado_por_cpf');
    expect(campos(RECEPCAO)).not.toContain('marcado_por_cpf');
    expect(campos(RECEPCAO)).toContain('marcado_por');
    // Desde a agenda da entrega 2, a unidade solicitante, a remarcação e os códigos existem; o código do atendimento, não.
    expect(campos(RECEPCAO)).toEqual(expect.arrayContaining(['unidade_solicitante', 'prontuario', 'agendamento_codigo', 'agenda_codigo', 'profissional_codigo']));
    expect(campos(GESTOR)).not.toContain('atendimento_codigo');
    expect(campos(catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { incluirPendentes: true }))).toContain('atendimento_codigo');
  });
});

describe('operadores e totalizadores', () => {
  it('cada operador tem aridade e rótulo; datas falam em antes e depois', () => {
    for (const op of OPERADORES) expect(ARIDADE_OPERADOR[op]).toBeDefined();
    expect(rotuloOperador('maior_igual', 'data')).toBe('a partir de');
    expect(rotuloOperador('menor', 'hora')).toBe('antes de');
    expect(rotuloOperador('maior_igual', 'numero')).toBe('maior ou igual a');
    expect(rotuloOperador('diferente', 'enumeracao')).toBe('não é');
  });

  it('soma e média só em número; contagem distinta em todos', () => {
    expect(FUNCOES_POR_TIPO.numero).toEqual(expect.arrayContaining(['soma', 'media']));
    expect(FUNCOES_POR_TIPO.texto).toEqual(['contagem_distinta']);
  });

  it('rótulos padrão dos totalizadores', () => {
    const fonte = CATALOGO_RELATORIOS.find((f) => f.chave === 'vagas');
    const t = (extra: Partial<typeof TOTALIZADOR_QUANTIDADE>) => ({ ...TOTALIZADOR_QUANTIDADE, rotulo: null, ...extra });
    const cotas = t({ id: 'c', funcao: 'soma', campo: 'cotas' });
    const usadas = t({ id: 'u', funcao: 'soma', campo: 'utilizadas' });
    expect(rotuloTotalizador(cotas, fonte)).toBe('Total de cotas');
    expect(rotuloTotalizador(t({ funcao: 'contagem_distinta', campo: 'profissional' }), fonte)).toBe('Profissional (sem repetir)');
    expect(rotuloTotalizador(t({ id: 'r', funcao: 'derivado', operacao: 'subtracao', operandos: ['c', 'u'] }), fonte, [cotas, usadas])).toBe('Total de cotas menos total de utilizadas');
    expect(rotuloTotalizador(t({ rotulo: 'Restante' }), fonte)).toBe('Restante');
  });

  it('a contagem com condição diz a condição; o rótulo padrão repetido leva o número da vez (tela, cálculo e arquivos)', () => {
    const spec = normalizarEspecificacao({
      v: 1,
      fonte: 'agendamentos',
      modo: 'sintetico',
      periodo: { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' },
      agrupamentos: [{ campo: 'profissional' }],
      totalizadores: [
        { id: 'agendados', funcao: 'contagem' },
        { id: 'faltas', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
        { id: 'pct_faltas', funcao: 'derivado', operacao: 'percentual', operandos: ['faltas', 'agendados'] },
        { id: 'de_novo', funcao: 'contagem' },
        { id: 'dela', funcao: 'contagem', condicoes: [{ campo: 'profissional', operador: 'igual', valores: [UNIDADE_A] }] },
        { id: 'longo', funcao: 'contagem', condicoes: [{ campo: 'paciente', operador: 'contem', valores: ['x'.repeat(100)] }] },
      ],
      totalGeral: true,
    });
    const rotulos = totalizadoresDoResultado(spec).map((t) => t.rotulo);
    expect(rotulos.slice(0, 5)).toEqual(['Quantidade', 'Quantidade (Não compareceu é Sim)', 'Quantidade (Não compareceu é Sim) em % de quantidade', 'Quantidade (2)', 'Quantidade (Profissional é o escolhido)']);
    // O texto longo da condição não toma o título da coluna.
    expect(rotulos[5]).toMatch(/^Quantidade \(Paciente contém x+…\)$/);
    expect(rotulos[5]!.length).toBeLessThanOrEqual('Quantidade ()'.length + 60);
    expect(new Set(rotulos).size).toBe(rotulos.length);
    expect(layoutPadrao(spec, 'Agendamentos').totaisGerais.map((t) => t.rotulo)).toEqual(rotulos);
  });
});

describe('esquema da especificação', () => {
  it('é de profundidade fixa: o JSON Schema não tem referência nem oneOf, e todo objeto é fechado', () => {
    const schema = z.toJSONSchema(especificacaoSchema);
    const texto = JSON.stringify(schema);
    expect(texto).not.toContain('$ref');
    expect(texto).not.toContain('oneOf');
    const objetos: Record<string, unknown>[] = [];
    const andar = (no: unknown) => {
      if (Array.isArray(no)) no.forEach(andar);
      else if (no && typeof no === 'object') {
        const o = no as Record<string, unknown>;
        if (o.type === 'object') objetos.push(o);
        Object.values(o).forEach(andar);
      }
    };
    andar(schema);
    expect(objetos.length).toBeGreaterThan(5);
    for (const o of objetos) expect(o.additionalProperties).toBe(false);
  });

  it('aceita a saída da IA com todos os opcionais em null', () => {
    const daIa = {
      v: 1,
      fonte: 'pessoas',
      modo: 'sintetico',
      colunas: null,
      filtros: null,
      periodo: null,
      agrupamentos: [{ campo: 'sexo', granularidade: null, exibir: null, rotulo: null, incluirVazios: null }],
      totalizadores: null,
      subtotais: null,
      totalGeral: null,
      ordenacao: null,
      limite: null,
    };
    const spec = valida(daIa);
    expect(spec.totalizadores).toEqual([TOTALIZADOR_QUANTIDADE]);
    expect(spec.agrupamentos[0]).toEqual({ campo: 'sexo', granularidade: null, exibir: [], rotulo: null, incluirVazios: false });
  });

  it('recusa versão, propriedade desconhecida e tipo errado, com o caminho', () => {
    expect(codigos(erros({ v: 2, fonte: 'pessoas' }))).toEqual(['ESQUEMA@v']);
    expect(codigos(erros(base({ colunas: [{ campo: 'paciente', largura: 3 } as never] })))).toEqual(['ESQUEMA@colunas.0']);
    expect(erros(base({ colunas: [{ campo: 'paciente', largura: 3 } as never] }))[0]?.mensagem).toBe('Propriedade desconhecida: largura.');
    expect(codigos(erros({ ...base(), limite: 'dez' }))).toEqual(['ESQUEMA@limite']);
    expect(codigos(erros({ ...base(), periodo: { tipo: 'semana' } }))).toEqual(['ESQUEMA@periodo']);
    expect(codigos(erros('texto'))).toEqual(['ESQUEMA@']);
  });
});

describe('validação contra o catálogo', () => {
  it('fonte desconhecida ou sem acesso', () => {
    expect(codigos(erros(base({ fonte: 'prontuarios' })))).toEqual(['FONTE_DESCONHECIDA@fonte']);
    expect(codigos(erros(base(), catalogoPermitido(['regulacao.ler'])))).toEqual(['FONTE_NAO_PERMITIDA@fonte']);
  });

  it('distingue campo desconhecido, sem acesso e pendente, e junta todos os erros', () => {
    const lista = erros(
      base({
        colunas: [{ campo: 'paciente' }, { campo: 'nome_do_gato' }, { campo: 'marcado_por_cpf' }, { campo: 'atendimento_codigo' }, { campo: 'paciente' }, { campo: 'remarcado_por' }],
      }),
      RECEPCAO,
    );
    expect(codigos(lista)).toEqual([
      'CAMPO_DESCONHECIDO@colunas.1.campo',
      'CAMPO_NAO_PERMITIDO@colunas.2.campo',
      'CAMPO_INDISPONIVEL@colunas.3.campo',
      'CAMPO_REPETIDO@colunas.4.campo',
      'CAMPO_DESCONHECIDO@colunas.5.campo',
    ]);
    expect(lista[0]?.mensagem).toBe('Campo desconhecido em Agendamentos: nome_do_gato.');
    expect(lista[2]?.mensagem).toBe('Código do atendimento: ainda não disponível. Os atendimentos ainda não têm número (o do sistema anterior, nos migrados). Previsto na entrega 3.');
    // O campo que saiu do catálogo (modelo salvo antes da agenda da entrega 2) diz o que usar no lugar.
    expect(lista[4]?.mensagem).toBe('Remarcado por saiu de Agendamentos: a remarcação tem fonte própria, Remarcações (com quem remarcou, o motivo e o canal).');
  });

  it('os campos que saíram do catálogo não voltam com o mesmo nome e explicam o que usar', () => {
    for (const [chave, campos] of Object.entries(CAMPOS_QUE_SAIRAM)) {
      const fonte = CATALOGO_RELATORIOS.find((f) => f.chave === chave)!;
      for (const [campo, saiu] of Object.entries(campos ?? {})) {
        expect(fonte.campos.some((c) => c.chave === campo)).toBe(false);
        expect(mensagemDoCampoDesconhecido(fonte, campo)).toBe(`${saiu.rotulo} saiu de ${fonte.rotulo}: ${saiu.dica}`);
        expect(rotuloDoCampo(fonte, campo)).toBe(saiu.rotulo);
      }
    }
    expect(Object.keys(CAMPOS_QUE_SAIRAM.vagas ?? {}).sort()).toEqual(['bloqueado', 'cotas_primeira', 'cotas_retorno', 'hora_final', 'hora_inicial', 'horarios', 'turno', 'utilizadas_primeira', 'utilizadas_retorno']);
    expect(
      rotuloDoCampo(
        CATALOGO_RELATORIOS.find((f) => f.chave === 'vagas'),
        'cotas',
      ),
    ).toBe('Cotas');
  });

  it('confere operador, quantidade e formato dos valores', () => {
    const lista = erros(
      base({
        filtros: [
          { campo: 'paciente_cpf', operador: 'contem', valores: ['123'] },
          { campo: 'data_agendada', operador: 'entre', valores: ['2026-03-01'] },
          { campo: 'situacao', operador: 'vazio', valores: ['AGENDADO'] },
          { campo: 'situacao', operador: 'igual', valores: [] },
          { campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'MARCADO'] },
          { campo: 'data_agendada', operador: 'maior', valores: ['2026-02-30'] },
          { campo: 'unidade_realizadora', operador: 'igual', valores: ['UBS Centro'] },
          { campo: 'paciente_idade', operador: 'maior', valores: ['60'] },
          { campo: 'hora_inicial', operador: 'menor', valores: ['25:00'] },
          { campo: 'remarcacao', operador: 'igual', valores: ['sim'] },
          { campo: 'paciente', operador: 'contem', valores: ['x'.repeat(201)] },
          { campo: 'data_agendada', operador: 'entre', valores: ['2026-03-10', '2026-03-01'] },
          { campo: 'situacao', operador: 'igual', valores: Array.from({ length: 51 }, () => 'AGENDADO') },
        ],
      }),
    );
    expect(codigos(lista)).toEqual([
      'OPERADOR_INVALIDO@filtros.0.operador',
      'QUANTIDADE_VALORES@filtros.1.valores',
      'QUANTIDADE_VALORES@filtros.2.valores',
      'QUANTIDADE_VALORES@filtros.3.valores',
      'VALOR_INVALIDO@filtros.4.valores.1',
      'VALOR_INVALIDO@filtros.5.valores.0',
      'VALOR_INVALIDO@filtros.6.valores.0',
      'VALOR_INVALIDO@filtros.7.valores.0',
      'VALOR_INVALIDO@filtros.8.valores.0',
      'VALOR_INVALIDO@filtros.9.valores.0',
      'VALOR_INVALIDO@filtros.10.valores.0',
      'ENTRE_INVERTIDO@filtros.11.valores',
      'QUANTIDADE_EXCEDIDA@filtros.12.valores',
    ]);
    expect(lista[0]?.mensagem).toBe('CPF do paciente não aceita o operador "contém".');
  });

  it('aceita a enumeração aberta (CBO fora da lista) e a referência pelo id', () => {
    const spec = valida(
      base({
        filtros: [
          { campo: 'especialidade', operador: 'igual', valores: ['999999'] },
          { campo: 'unidade_realizadora', operador: 'igual', valores: [UNIDADE_A, UNIDADE_B] },
          { campo: 'paciente_cpf', operador: 'igual', valores: [` ${CPF_FORMATADO} `] },
        ],
      }),
    );
    expect(spec.filtros.map((f) => f.valores)).toEqual([['999999'], [UNIDADE_A, UNIDADE_B], [CPF]]);
  });

  it('período: obrigatório na fonte de agenda, campo aceito, datas, ordem e até 2 anos', () => {
    expect(codigos(erros(base({ periodo: null })))).toEqual(['PERIODO_OBRIGATORIO@periodo']);
    expect(valida({ v: 1, fonte: 'pessoas', colunas: [{ campo: 'nome' }] }).periodo).toBeNull();
    expect(codigos(erros(base({ periodo: { tipo: 'absoluto', campo: 'hora_inicial', de: '2026-01-01', ate: '2026-01-31' } })))).toEqual(['PERIODO_INVALIDO@periodo.campo']);
    expect(codigos(erros(base({ periodo: { tipo: 'absoluto', de: '2026-13-01', ate: '01/02/2026' } })))).toEqual(['PERIODO_INVALIDO@periodo.de', 'PERIODO_INVALIDO@periodo.ate']);
    expect(codigos(erros(base({ periodo: { tipo: 'absoluto', de: '2026-03-02', ate: '2026-03-01' } })))).toEqual(['PERIODO_INVALIDO@periodo.ate']);
    expect(codigos(erros(base({ periodo: { tipo: 'absoluto', de: '2024-01-01', ate: '2026-01-05' } })))).toEqual(['PERIODO_LONGO@periodo']);
    expect(codigos(erros(base({ periodo: { tipo: 'relativo', unidade: 'ano', de: -2, ate: 0 } })))).toEqual(['PERIODO_LONGO@periodo']);
    expect(codigos(erros(base({ periodo: { tipo: 'relativo', unidade: 'mes', de: 0, ate: -1 } })))).toEqual(['PERIODO_INVALIDO@periodo.ate']);
    expect(valida(base({ periodo: { tipo: 'absoluto', de: '2025-01-01', ate: '2026-12-31' } })).periodo).toEqual({ tipo: 'absoluto', campo: 'data_agendada', de: '2025-01-01', ate: '2026-12-31' });
    expect(valida(base({ periodo: { tipo: 'relativo', campo: 'marcado_em', unidade: 'semana', de: -1, ate: 0 } })).periodo?.campo).toBe('marcado_em');
  });

  it('agrupamento: até 4 níveis, campo que agrupa, granularidade só em data e vazios só na data do período', () => {
    const lista = erros(
      base({
        agrupamentos: [
          { campo: 'paciente' },
          { campo: 'situacao', granularidade: 'mes' },
          { campo: 'marcado_em', incluirVazios: true },
          { campo: 'situacao' },
          { campo: 'profissional', exibir: ['profissional', 'cbo', 'cbo'] },
        ],
      }),
    );
    expect(codigos(lista)).toEqual([
      'QUANTIDADE_EXCEDIDA@agrupamentos',
      'CAMPO_NAO_AGRUPA@agrupamentos.0.campo',
      'GRANULARIDADE_INVALIDA@agrupamentos.1.granularidade',
      'VAZIOS_NAO_SUPORTADOS@agrupamentos.2.incluirVazios',
      'CAMPO_REPETIDO@agrupamentos.3.campo',
      'CAMPO_REPETIDO@agrupamentos.4.exibir.0',
      'CAMPO_REPETIDO@agrupamentos.4.exibir.2',
    ]);
    const ok = valida(base({ agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'data_agendada', incluirVazios: true }] }));
    expect(ok.agrupamentos[1]).toEqual({ campo: 'data_agendada', granularidade: 'dia', exibir: [], rotulo: null, incluirVazios: true });
  });

  it('totalizadores: contagem sem campo, função do tipo, cálculo com dois simples, ids únicos e fora dos campos', () => {
    const lista = erros(
      base({
        totalizadores: [
          { id: 'qtd', funcao: 'contagem', campo: 'paciente' },
          { id: 'soma_nomes', funcao: 'soma', campo: 'paciente' },
          { id: 'media', funcao: 'media' },
          { id: 'qtd', funcao: 'contagem' },
          { id: 'Quantidade Total', funcao: 'contagem' },
          { id: 'situacao', funcao: 'contagem' },
          { id: 'calc', funcao: 'derivado', operacao: 'subtracao', operandos: ['qtd'] },
          { id: 'calc2', funcao: 'derivado', operandos: ['calc', 'desconhecido'], campo: 'paciente' },
          { id: 'cond', funcao: 'contagem', condicoes: [{ campo: 'situacao', operador: 'igual', valores: ['NAO_EXISTE'] }], casasDecimais: 9 },
        ],
      }),
    );
    expect(codigos(lista)).toEqual([
      'TOTALIZADOR_REPETIDO@totalizadores.3.id',
      'TOTALIZADOR_INVALIDO@totalizadores.4.id',
      'TOTALIZADOR_INVALIDO@totalizadores.5.id',
      'TOTALIZADOR_INVALIDO@totalizadores.0.campo',
      'TOTALIZADOR_INVALIDO@totalizadores.1.funcao',
      'TOTALIZADOR_INVALIDO@totalizadores.2.campo',
      'TOTALIZADOR_INVALIDO@totalizadores.6.operandos',
      'TOTALIZADOR_INVALIDO@totalizadores.7.operacao',
      'TOTALIZADOR_INVALIDO@totalizadores.7.operandos.0',
      'TOTALIZADOR_INVALIDO@totalizadores.7.operandos.1',
      'TOTALIZADOR_INVALIDO@totalizadores.7.campo',
      'VALOR_INVALIDO@totalizadores.8.condicoes.0.valores.0',
      'TOTALIZADOR_INVALIDO@totalizadores.8.casasDecimais',
    ]);
  });

  it('contagem condicional e medida derivada passam e normalizam', () => {
    const spec = valida({
      v: 1,
      fonte: 'vagas',
      modo: 'sintetico',
      periodo: MES_PASSADO,
      agrupamentos: [{ campo: 'unidade' }, { campo: 'agenda' }],
      totalizadores: [
        { id: 'total_cotas', funcao: 'soma', campo: 'cotas' },
        { id: 'total_usadas', funcao: 'soma', campo: 'utilizadas' },
        { id: 'sobra', funcao: 'derivado', operacao: 'subtracao', operandos: ['total_cotas', 'total_usadas'], rotulo: '  Restante  ' },
        { id: 'fechados', funcao: 'contagem', condicoes: [{ campo: 'dia_fechado', operador: 'igual', valores: [true, true] }] },
      ],
      ordenacao: [{ campo: 'sobra', direcao: 'desc' }],
    });
    expect(spec.totalizadores[2]).toEqual({ id: 'sobra', funcao: 'derivado', campo: null, condicoes: [], operacao: 'subtracao', operandos: ['total_cotas', 'total_usadas'], rotulo: 'Restante', casasDecimais: null });
    expect(spec.totalizadores[3]?.condicoes).toEqual([{ campo: 'dia_fechado', operador: 'igual', valores: [true] }]);
    expect(spec.ordenacao).toEqual([{ campo: 'sobra', direcao: 'desc' }]);
  });

  it('menor e maior de data têm o tipo da data e não entram no cálculo; o sintético sem grupo precisa do total geral', () => {
    const totalizadores = [
      { id: 'primeira', funcao: 'minimo', campo: 'data_agendada' },
      { id: 'ultima_digitacao', funcao: 'maximo', campo: 'marcado_em' },
      { id: 'qtd', funcao: 'contagem' },
      { id: 'conta', funcao: 'derivado', operacao: 'adicao', operandos: ['qtd', 'primeira'] },
    ] as const;
    expect(codigos(erros(base({ totalizadores: [...totalizadores] })))).toEqual(['TOTALIZADOR_INVALIDO@totalizadores.3.operandos.1']);
    expect(
      totalizadores.map((t) =>
        tipoDoTotalizador(
          t,
          CATALOGO_RELATORIOS.find((f) => f.chave === 'agendamentos'),
        ),
      ),
    ).toEqual(['data', 'data_hora', 'numero', 'numero']);
    expect(valida(base({ totalizadores: totalizadores.slice(0, 3).map((t) => ({ ...t })) })).totalizadores.map((t) => t.funcao)).toEqual(['minimo', 'maximo', 'contagem']);
    const soTotal = { v: 1, fonte: 'agendamentos', modo: 'sintetico', periodo: MES_PASSADO } as const;
    expect(codigos(erros({ ...soTotal, totalGeral: false }))).toEqual(['SEM_COLUNAS@totalGeral']);
    expect(valida(soTotal)).toMatchObject({ agrupamentos: [], totalizadores: [TOTALIZADOR_QUANTIDADE], totalGeral: true });
  });

  it('ordenação: no sintético por grupo ou totalizador; no analítico por campo', () => {
    expect(codigos(erros(base({ modo: 'sintetico', agrupamentos: [{ campo: 'situacao' }], ordenacao: [{ campo: 'paciente' }] })))).toEqual(['ORDENACAO_INVALIDA@ordenacao.0.campo']);
    expect(valida(base({ modo: 'sintetico', agrupamentos: [{ campo: 'situacao' }], ordenacao: [{ campo: 'quantidade', direcao: 'desc' }] })).ordenacao).toEqual([{ campo: 'quantidade', direcao: 'desc' }]);
    expect(codigos(erros(base({ totalizadores: [{ id: 'qtd', funcao: 'contagem' }], ordenacao: [{ campo: 'qtd' }, { campo: 'hora_inicial' }, { campo: 'hora_inicial' }] })))).toEqual([
      'ORDENACAO_INVALIDA@ordenacao.0.campo',
      'CAMPO_REPETIDO@ordenacao.2.campo',
    ]);
  });

  it('colunas, limite e rótulos', () => {
    expect(codigos(erros(base({ colunas: [] })))).toEqual(['SEM_COLUNAS@colunas']);
    expect(codigos(erros(base({ colunas: Array.from({ length: 41 }, () => ({ campo: 'paciente' })) })))[0]).toBe('QUANTIDADE_EXCEDIDA@colunas');
    expect(codigos(erros(base({ limite: 0 })))).toEqual(['LIMITE_INVALIDO@limite']);
    expect(codigos(erros(base({ colunas: [{ campo: 'paciente', rotulo: 'x'.repeat(81) }] })))).toEqual(['ROTULO_INVALIDO@colunas.0.rotulo']);
    const r = validarEspecificacao(base({ limite: 50_000 }), GESTOR, { hoje: HOJE });
    expect(r.ok && r.avisos).toEqual(['A tela mostra até 10.000 linhas; exporte para ver todas.']);
  });
});

describe('normalização', () => {
  it('preenche os padrões, tira repetidos e é idempotente', () => {
    const spec = valida(
      base({
        colunas: [
          { campo: 'paciente', rotulo: '  ' },
          { campo: 'data_agendada', rotulo: ' Dia ' },
        ],
        filtros: [{ campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'AGENDADO', 'CONFIRMADO'] }],
      }),
    );
    expect(spec).toEqual({
      v: 1,
      fonte: 'agendamentos',
      modo: 'analitico',
      colunas: [
        { campo: 'paciente', rotulo: null },
        { campo: 'data_agendada', rotulo: 'Dia' },
      ],
      filtros: [{ campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'CONFIRMADO'] }],
      periodo: { tipo: 'relativo', campo: 'data_agendada', unidade: 'mes', de: -1, ate: -1 },
      agrupamentos: [],
      totalizadores: [],
      subtotais: false,
      totalGeral: true,
      ordenacao: [],
      limite: null,
    });
    expect(normalizarEspecificacao(spec)).toEqual(spec);
    expect(valida(spec)).toEqual(spec);
  });

  it('no sintético, as colunas saem (com aviso) e entra a contagem', () => {
    const r = validarEspecificacao(base({ modo: 'sintetico', agrupamentos: [{ campo: 'situacao' }] }), GESTOR, { hoje: HOJE });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.especificacao.colunas).toEqual([]);
    expect(r.especificacao.totalizadores).toEqual([TOTALIZADOR_QUANTIDADE]);
    expect(r.especificacao.subtotais).toBe(true);
    expect(r.avisos).toHaveLength(1);
  });
});

describe('período', () => {
  it('resolve dia, semana (segunda a domingo), mês e ano', () => {
    expect(resolverPeriodo({ tipo: 'relativo', unidade: 'dia', de: -6, ate: 0 }, HOJE)).toEqual({ de: '2026-12-02', ate: '2026-12-08', dias: 7 });
    expect(resolverPeriodo({ tipo: 'relativo', unidade: 'semana', de: 0, ate: 0 }, HOJE)).toEqual({ de: '2026-12-07', ate: '2026-12-13', dias: 7 });
    expect(resolverPeriodo({ tipo: 'relativo', unidade: 'semana', de: 0, ate: 0 }, '2026-12-13')).toEqual({ de: '2026-12-07', ate: '2026-12-13', dias: 7 });
    expect(resolverPeriodo({ tipo: 'relativo', unidade: 'mes', de: -1, ate: -1 }, '2026-01-15')).toEqual({ de: '2025-12-01', ate: '2025-12-31', dias: 31 });
    expect(resolverPeriodo({ tipo: 'relativo', unidade: 'mes', de: 1, ate: 1 }, '2028-01-31')).toEqual({ de: '2028-02-01', ate: '2028-02-29', dias: 29 });
    expect(resolverPeriodo({ tipo: 'relativo', unidade: 'ano', de: -1, ate: 0 }, HOJE)).toEqual({ de: '2025-01-01', ate: '2026-12-31', dias: 730 });
    expect(resolverPeriodo({ tipo: 'absoluto', de: '2026-03-01', ate: '2026-03-31' }, HOJE)).toEqual({ de: '2026-03-01', ate: '2026-03-31', dias: 31 });
    expect(() => resolverPeriodo(MES_PASSADO, '08/12/2026')).toThrow();
  });

  it('os atalhos cabem no limite e se descrevem', () => {
    for (const p of PERIODOS_RAPIDOS) expect(resolverPeriodo(p.periodo, HOJE).dias, p.chave).toBeLessThanOrEqual(LIMITES_RELATORIO.diasPeriodo);
    expect(descreverPeriodo(MES_PASSADO, HOJE)).toBe('Mês passado (01/11/2026 a 30/11/2026)');
    expect(descreverPeriodo({ tipo: 'relativo', unidade: 'dia', de: 0, ate: 0 }, HOJE)).toBe('Hoje (08/12/2026)');
    expect(descreverPeriodo({ tipo: 'absoluto', de: '2026-03-01', ate: '2026-03-31' }, HOJE)).toBe('01/03/2026 a 31/03/2026');
  });
});

describe('layout', () => {
  it('padrão do analítico: colunas do detalhe, cabeçalho e subtotal por grupo, paisagem com mais de 6 colunas', () => {
    const spec = valida(
      base({
        colunas: ['paciente', 'paciente_idade', 'hora_inicial'].map((campo) => ({ campo })),
        agrupamentos: [{ campo: 'profissional', exibir: ['cbo', 'especialidade'] }],
        totalizadores: [{ id: 'qtd', funcao: 'contagem', rotulo: 'Agendamentos' }],
      }),
    );
    const layout = layoutPadrao(spec, 'Agendamentos do mês');
    expect(layout.orientacao).toBe('retrato');
    expect(layout.grupos[0]?.cabecalho).toEqual([{ texto: 'Profissional: ' }, { campo: 'cbo', sufixo: '-' }, { campo: 'profissional' }, { campo: 'especialidade', prefixo: ' · ' }]);
    expect(layout.grupos[0]?.rodape).toEqual([{ rotulo: 'Agendamentos', totalizador: 'qtd' }]);
    expect(layout.detalhe.modo === 'colunas' && layout.detalhe.colunas.map((c) => [c.titulo, c.alinhamento ?? 'esquerda'])).toEqual([
      ['Paciente', 'esquerda'],
      ['Idade', 'direita'],
      ['Hora inicial', 'esquerda'],
    ]);
    expect(validarLayout(layout, spec)).toEqual([]);
    const largo = valida(base({ colunas: ['paciente', 'paciente_sexo', 'paciente_idade', 'hora_inicial', 'hora_final', 'situacao', 'tipo'].map((campo) => ({ campo })) }));
    expect(layoutPadrao(largo, 'Largo').orientacao).toBe('paisagem');
  });

  it('padrão do sintético: o último nível vira linha', () => {
    const spec = valida(base({ modo: 'sintetico', agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'data_agendada', granularidade: 'mes' }] }));
    const layout = layoutPadrao(spec, 'Por mês');
    expect(layout.detalhe).toEqual({ modo: 'nenhum' });
    expect(layout.grupos[1]?.linha?.map((c) => c.titulo)).toEqual(['Data agendada', 'Quantidade']);
    expect(validarLayout(layout, spec)).toEqual([]);
  });

  it('recusa layout que não bate com a especificação', () => {
    const spec = valida(base({ agrupamentos: [{ campo: 'situacao' }], subtotais: false, totalGeral: false, totalizadores: [{ id: 'qtd', funcao: 'contagem' }] }));
    const lista = validarLayout(
      {
        orientacao: 'retrato',
        titulo: ' ',
        filtrosNoCabecalho: true,
        grupos: [
          { cabecalho: [{ campo: 'profissional' }], rodape: [{ rotulo: 'Total', totalizador: 'qtd' }], juntoAoAnterior: true },
          { cabecalho: null, rodape: [] },
        ],
        detalhe: { modo: 'linhas', linhas: [[{ campo: 'paciente' }], [{ totalizador: 'qtd' }], [], []] },
        totaisGerais: [{ rotulo: 'Geral', totalizador: 'nada' }],
      },
      spec,
    );
    expect(codigos(lista)).toEqual([
      'LAYOUT_INVALIDO@layout.grupos',
      'LAYOUT_INVALIDO@layout.grupos.0.cabecalho.0',
      'LAYOUT_INVALIDO@layout.grupos.0.rodape',
      'LAYOUT_INVALIDO@layout.grupos.0.juntoAoAnterior',
      'LAYOUT_INVALIDO@layout.detalhe.linhas',
      'LAYOUT_INVALIDO@layout.detalhe.linhas.1.0',
      'LAYOUT_INVALIDO@layout.totaisGerais',
      'LAYOUT_INVALIDO@layout.totaisGerais.0',
      'LAYOUT_INVALIDO@layout.titulo',
    ]);
  });
});

// ─── Rascunhos dos AG (entrega 4 confirma com a UNIRG e cadastra) ─────────────
// Seguem a estrutura levantada dos PDFs do legado (só a estrutura; nada dos dados). Mostram que o contrato expressa
// cada relatório sobre a agenda da entrega 2; o campo pendente (o código do atendimento, entrega 3) entra aqui pelo
// catálogo inteiro. As larguras são as conferidas no PDF pelos testes da API (relatorios-fixos.test.ts).

const periodo = (campo: string, rotulo: string, padrao = 'este_mes'): CampoFormulario => ({ chave: 'periodo', rotulo, tipo: 'periodo', campo, obrigatorio: true, padrao });
const colunas = (...campos: string[]) => campos.map((campo) => ({ campo }));
const fixo = (d: Omit<DefinicaoRelatorioFixo, 'descricao' | 'categoria' | 'palavrasChave' | 'permissoes' | 'codigo'>): DefinicaoRelatorioFixo => ({
  codigo: d.id,
  descricao: d.titulo,
  categoria: 'Agenda',
  palavrasChave: [],
  permissoes: [],
  ...d,
});

const AG02 = fixo({
  id: 'AG02',
  titulo: 'Relatório de Agendamentos por Unidade - Analítico',
  camposOpcionais: ['marcado_por_cpf'],
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas(
      'prontuario',
      'hora_inicial',
      'paciente_codigo',
      'paciente',
      'data_agendada',
      'paciente_sexo',
      'paciente_data_nascimento',
      'paciente_telefone_fixo',
      'paciente_telefone',
      'paciente_municipio',
      'paciente_uf',
      'marcado_por_cpf',
      'marcado_por',
    ),
    agrupamentos: [
      { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] },
      { campo: 'profissional', exibir: ['profissional_codigo', 'cbo', 'especialidade'] },
      { campo: 'agenda', exibir: ['agenda_codigo'] },
      { campo: 'unidade_solicitante', exibir: ['unidade_solicitante_codigo'] },
    ],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }],
    totalGeral: false,
    ordenacao: [{ campo: 'hora_inicial' }],
  },
  formulario: [periodo('data_agendada', 'Data do agendamento', 'hoje'), { chave: 'digitacao', rotulo: 'Data de digitação', tipo: 'datas', campo: 'marcado_em', obrigatorio: false }],
  layout: {
    orientacao: 'paisagem',
    titulo: 'Relatório de Agendamentos por Unidade - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      {
        cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_realizadora_codigo', sufixo: '-' }, { campo: 'unidade_realizadora' }],
        rodape: [{ rotulo: 'Total por Unidade Realizadora', totalizador: 'agendamentos' }],
      },
      {
        cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional_codigo', sufixo: '-' }, { campo: 'profissional' }, { texto: '    Especialidade: ' }, { campo: 'cbo', sufixo: '-' }, { campo: 'especialidade' }],
        rodape: [{ rotulo: 'Agendamentos por Profissional', totalizador: 'agendamentos' }],
      },
      { cabecalho: [{ texto: 'Agenda: ' }, { campo: 'agenda_codigo' }], rodape: [] },
      { cabecalho: [{ texto: 'Unid. Solicitante: ' }, { campo: 'unidade_solicitante_codigo', sufixo: '-' }, { campo: 'unidade_solicitante' }], rodape: [] },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        { titulo: 'Prontuário', partes: [{ campo: 'prontuario' }], largura: 1.3 },
        { titulo: 'Horário', partes: [{ campo: 'hora_inicial' }], largura: 1 },
        { titulo: 'Paciente', partes: [{ campo: 'paciente_codigo', sufixo: '-' }, { campo: 'paciente' }], largura: 3 },
        { titulo: 'Dt. Agendada', partes: [{ campo: 'data_agendada' }], largura: 1.4 },
        { titulo: 'Sexo', partes: [{ campo: 'paciente_sexo', formato: 'valor' }], largura: 0.6 },
        { titulo: 'Dt. Nasc.', partes: [{ campo: 'paciente_data_nascimento' }], largura: 1.4 },
        { titulo: 'Telefone/Cel', partes: [{ campo: 'paciente_telefone_fixo', sufixo: ' / ' }, { campo: 'paciente_telefone' }], largura: 3 },
        { titulo: 'Município', partes: [{ campo: 'paciente_municipio' }, { campo: 'paciente_uf', prefixo: ' - ' }], largura: 1.9 },
        { titulo: 'Usuário', partes: [{ campo: 'marcado_por_cpf', sufixo: '-' }, { campo: 'marcado_por' }], largura: 3.5 },
      ],
    },
    totaisGerais: [],
  },
});

const AG03 = fixo({
  id: 'AG03',
  titulo: 'Relatório de Agendamentos por Data - Analítico',
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas('agendamento_codigo', 'unidade_solicitante', 'paciente_codigo', 'paciente', 'paciente_sexo', 'paciente_data_nascimento'),
    agrupamentos: [{ campo: 'data_agendada' }, { campo: 'profissional', exibir: ['profissional_codigo'] }, { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] }],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }],
    totalGeral: false,
    ordenacao: [{ campo: 'hora_inicial' }],
  },
  formulario: [periodo('data_agendada', 'Período')],
  layout: {
    orientacao: 'paisagem',
    titulo: 'Relatório de Agendamentos por Data - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Data: ' }, { campo: 'data_agendada' }], rodape: [{ rotulo: 'Total por Data', totalizador: 'agendamentos' }] },
      { cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional_codigo', sufixo: '-' }, { campo: 'profissional' }], rodape: [] },
      {
        cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_realizadora_codigo', sufixo: '-' }, { campo: 'unidade_realizadora' }],
        rodape: [{ rotulo: 'Total por Unidade', totalizador: 'agendamentos' }],
      },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        { titulo: 'Agendamento', partes: [{ campo: 'agendamento_codigo' }], largura: 1 },
        { titulo: 'Unidade Solicitante', partes: [{ campo: 'unidade_solicitante' }], largura: 3 },
        { titulo: 'Paciente', partes: [{ campo: 'paciente_codigo', sufixo: '-' }, { campo: 'paciente' }], largura: 4 },
        { titulo: 'Sexo', partes: [{ campo: 'paciente_sexo', formato: 'valor' }], largura: 0.6 },
        { titulo: 'Data de Nascimento', partes: [{ campo: 'paciente_data_nascimento' }], largura: 1.5 },
      ],
    },
    totaisGerais: [],
  },
});

const AG04 = fixo({
  id: 'AG04',
  titulo: 'Relatório de Cotas para Agendamentos - Analítico',
  especificacao: {
    v: 1,
    fonte: 'vagas',
    modo: 'sintetico',
    agrupamentos: [{ campo: 'unidade', exibir: ['unidade_codigo'] }, { campo: 'data' }, { campo: 'agenda', exibir: ['agenda_codigo', 'profissional_codigo', 'profissional', 'unidades_solicitantes'] }],
    totalizadores: [
      { id: 'total_cotas', funcao: 'soma', campo: 'cotas' },
      { id: 'total_utilizadas', funcao: 'soma', campo: 'utilizadas' },
      { id: 'total_restante', funcao: 'derivado', operacao: 'subtracao', operandos: ['total_cotas', 'total_utilizadas'] },
    ],
    totalGeral: false,
  },
  formulario: [periodo('data', 'Período Solicitado')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Relatório de Cotas para Agendamentos - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      {
        cabecalho: [{ texto: 'Unidade Realizadora  ' }, { campo: 'unidade_codigo', sufixo: ' - ' }, { campo: 'unidade' }],
        rodape: [
          { rotulo: 'Total Cotas', totalizador: 'total_cotas' },
          { rotulo: 'Total Cotas Utilizadas', totalizador: 'total_utilizadas' },
          { rotulo: 'Total por Unidade Restante', totalizador: 'total_restante' },
        ],
      },
      { cabecalho: null, rodape: [{ rotulo: 'Total Diário Restante', totalizador: 'total_restante' }] },
      {
        cabecalho: null,
        rodape: [],
        linha: [
          { titulo: 'Data', partes: [{ campo: 'data' }], largura: 1.2 },
          { titulo: 'Agenda', partes: [{ campo: 'agenda_codigo' }], largura: 0.8 },
          { titulo: 'Profissional', partes: [{ campo: 'profissional_codigo', sufixo: '-' }, { campo: 'profissional' }], largura: 3 },
          { titulo: 'Cotas', partes: [{ totalizador: 'total_cotas' }], largura: 0.8, alinhamento: 'direita' },
          { titulo: 'Utilizadas', partes: [{ totalizador: 'total_utilizadas' }], largura: 0.8, alinhamento: 'direita' },
          { titulo: 'Unidades Solicitantes', partes: [{ campo: 'unidades_solicitantes' }], largura: 3 },
        ],
      },
    ],
    detalhe: { modo: 'nenhum' },
    totaisGerais: [],
  },
});

const AG05 = fixo({
  id: 'AG05',
  titulo: 'Relatório de Agendamentos por Data e Hora',
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    colunas: colunas('hora_inicial', 'hora_final', 'paciente_codigo', 'paciente', 'paciente_sexo', 'paciente_data_nascimento'),
    agrupamentos: [{ campo: 'data_agendada' }, { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] }, { campo: 'unidade_solicitante', exibir: ['unidade_solicitante_codigo'] }],
    totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }],
    totalGeral: false,
    ordenacao: [{ campo: 'hora_inicial' }],
  },
  formulario: [periodo('data_agendada', 'Período Solicitado')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Relatório de Agendamentos por Data e Hora',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Data: ' }, { campo: 'data_agendada' }], quebraPagina: true, rodape: [{ rotulo: 'Total por Data', totalizador: 'agendamentos' }] },
      {
        cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_realizadora_codigo', sufixo: ' ' }, { campo: 'unidade_realizadora' }],
        juntoAoAnterior: true,
        rodape: [{ rotulo: 'Total por Realizadora', totalizador: 'agendamentos' }],
      },
      {
        cabecalho: [{ texto: 'Unidade Solicitante: ' }, { campo: 'unidade_solicitante_codigo', sufixo: ' ' }, { campo: 'unidade_solicitante' }],
        rodape: [{ rotulo: 'Total por Solicitante', totalizador: 'agendamentos' }],
      },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        { titulo: 'Hora Inicial', partes: [{ campo: 'hora_inicial' }], largura: 1 },
        { titulo: 'Hora Final', partes: [{ campo: 'hora_final' }], largura: 1 },
        { titulo: 'Paciente', partes: [{ campo: 'paciente_codigo', sufixo: ' ' }, { campo: 'paciente' }], largura: 5 },
        { titulo: 'Sexo', partes: [{ campo: 'paciente_sexo', formato: 'valor' }], largura: 0.6 },
        { titulo: 'Dt. Nasc.', partes: [{ campo: 'paciente_data_nascimento' }], largura: 1.5 },
      ],
    },
    totaisGerais: [],
  },
});

const AG07 = fixo({
  id: 'AG07',
  titulo: 'Relatório de Agendas Marcadas x Realizadas - Analítico',
  especificacao: {
    v: 1,
    fonte: 'agendamentos',
    modo: 'sintetico',
    agrupamentos: [{ campo: 'unidade_solicitante', exibir: ['unidade_solicitante_codigo'] }, { campo: 'especialidade', exibir: ['cbo'] }, { campo: 'data_agendada' }],
    totalizadores: [
      // Qtde Agendamentos: sem os cancelados e os remarcados (docs/AGENDA.md, seção 13; a confirmar com o PDF na entrega 4).
      { id: 'agendamentos', funcao: 'contagem', condicoes: [{ campo: 'situacao', operador: 'diferente', valores: ['CANCELADO', 'REMARCADO'] }] },
      { id: 'nao_executados', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
      { id: 'executados', funcao: 'contagem', condicoes: [{ campo: 'executado', operador: 'igual', valores: [true] }] },
    ],
  },
  formulario: [periodo('data_agendada', 'Período')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Relatório de Agendas Marcadas x Realizadas - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Unidade Solicitante: ' }, { campo: 'unidade_solicitante_codigo', sufixo: ' ' }, { campo: 'unidade_solicitante' }], rodape: [] },
      {
        cabecalho: [{ texto: 'Especialidade: ' }, { campo: 'cbo', sufixo: ' ' }, { campo: 'especialidade' }],
        rodape: [
          { rotulo: 'Total de Agendamentos por Especialidade', totalizador: 'agendamentos' },
          { rotulo: 'Total Não Executados', totalizador: 'nao_executados' },
          { rotulo: 'Total Executados', totalizador: 'executados' },
        ],
      },
      {
        cabecalho: null,
        rodape: [],
        linha: [
          { titulo: 'Data Agendada', partes: [{ campo: 'data_agendada' }], largura: 1 },
          { titulo: 'Qtde Agendamentos', partes: [{ totalizador: 'agendamentos' }], largura: 1, alinhamento: 'direita' },
          { titulo: 'Não Executados', partes: [{ totalizador: 'nao_executados' }], largura: 1, alinhamento: 'direita' },
          { titulo: 'Executados', partes: [{ totalizador: 'executados' }], largura: 1, alinhamento: 'direita' },
        ],
      },
    ],
    detalhe: { modo: 'nenhum' },
    totaisGerais: [
      { rotulo: 'Total Geral por Especialidade', totalizador: 'agendamentos' },
      { rotulo: 'Total Geral não Executados', totalizador: 'nao_executados' },
      { rotulo: 'Total Geral Executados', totalizador: 'executados' },
    ],
  },
});

/**
 * Desenhado na etapa dos relatórios (o legado não tem dados de remarcação): o usuário liberou e ajusta com o sistema em
 * produção. Lê a fonte Remarcações (o histórico do agendamento: a remarcação e o remanejamento em lote).
 */
const AG08 = fixo({
  id: 'AG08',
  titulo: 'Relatório de Reagendamento de Pacientes',
  especificacao: {
    v: 1,
    fonte: 'remarcacoes',
    colunas: colunas('remarcado_em', 'paciente_codigo', 'paciente', 'data_hora_anterior', 'nova_data_hora', 'tipo', 'motivo', 'canal', 'remarcado_por'),
    agrupamentos: [
      { campo: 'unidade_realizadora', exibir: ['unidade_realizadora_codigo'] },
      { campo: 'profissional', exibir: ['profissional_codigo', 'especialidade'] },
    ],
    totalizadores: [{ id: 'reagendamentos', funcao: 'contagem' }],
    ordenacao: [{ campo: 'remarcado_em' }],
  },
  formulario: [
    periodo('remarcado_em', 'Data do reagendamento'),
    { chave: 'unidade', rotulo: 'Unidade realizadora', tipo: 'lista', campo: 'unidade_realizadora', obrigatorio: false, multiplo: true },
    { chave: 'profissional', rotulo: 'Profissional', tipo: 'lista', campo: 'profissional', obrigatorio: false, multiplo: true },
    { chave: 'especialidade', rotulo: 'Especialidade', tipo: 'lista', campo: 'especialidade', obrigatorio: false, multiplo: true },
  ],
  layout: {
    orientacao: 'paisagem',
    titulo: 'Relatório de Reagendamento de Pacientes',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_realizadora_codigo', sufixo: '-' }, { campo: 'unidade_realizadora' }], rodape: [] },
      {
        cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional_codigo', sufixo: '-' }, { campo: 'profissional' }, { campo: 'especialidade', prefixo: '    Especialidade: ' }],
        rodape: [{ rotulo: 'Reagendamentos por Profissional', totalizador: 'reagendamentos' }],
      },
    ],
    detalhe: {
      modo: 'colunas',
      colunas: [
        { titulo: 'Data do reagendamento', partes: [{ campo: 'remarcado_em' }], largura: 2.4 },
        { titulo: 'Paciente', partes: [{ campo: 'paciente_codigo', sufixo: '-' }, { campo: 'paciente' }], largura: 2.8 },
        { titulo: 'Data e hora anteriores', partes: [{ campo: 'data_hora_anterior' }], largura: 2.4 },
        { titulo: 'Nova data e hora', partes: [{ campo: 'nova_data_hora' }], largura: 2 },
        { titulo: 'Tipo', partes: [{ campo: 'tipo' }], largura: 2.4 },
        { titulo: 'Motivo', partes: [{ campo: 'motivo' }], largura: 3 },
        { titulo: 'Canal', partes: [{ campo: 'canal' }], largura: 1.1 },
        { titulo: 'Usuário', partes: [{ campo: 'remarcado_por' }], largura: 2.3 },
      ],
    },
    totaisGerais: [{ rotulo: 'Total Geral', totalizador: 'reagendamentos' }],
  },
});

const AG09 = fixo({
  id: 'AG09',
  titulo: 'Relatório de Conferência de Agendamentos e Atendimentos - Analítico',
  especificacao: {
    v: 1,
    fonte: 'conferencia',
    colunas: colunas('paciente_codigo', 'paciente', 'hora', 'agenda_codigo', 'atendimento_codigo', 'situacao_agendamento'),
    agrupamentos: [
      { campo: 'unidade', exibir: ['unidade_codigo'] },
      { campo: 'profissional', exibir: ['profissional_codigo'] },
      { campo: 'data', incluirVazios: true },
    ],
    totalizadores: [
      { id: 'agendados', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }] },
      { id: 'nao_compareceram', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
      { id: 'sem_atendimento', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu_sem_atendimento', operador: 'igual', valores: [true] }] },
      { id: 'sem_agenda', funcao: 'contagem', condicoes: [{ campo: 'registro', operador: 'igual', valores: ['SEM_AGENDAMENTO'] }] },
    ],
    totalGeral: false,
    ordenacao: [{ campo: 'hora' }],
  },
  formulario: [periodo('data', 'Período')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Relatório de Conferência de Agendamentos e Atendimentos - Analítico',
    filtrosNoCabecalho: true,
    grupos: [
      { cabecalho: [{ texto: 'Unidade Realizadora: ' }, { campo: 'unidade_codigo', sufixo: ' ' }, { campo: 'unidade' }], rodape: [] },
      { cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional_codigo', sufixo: ' ' }, { campo: 'profissional' }], rodape: [] },
      {
        cabecalho: [{ texto: 'Data Agendamento: ' }, { campo: 'data' }],
        quebraPagina: true,
        rodape: [
          { rotulo: 'Total de Agendados', totalizador: 'agendados' },
          // As duas leituras de "Não Compareceram" (a entrega 4 escolhe com a UNIRG): a falta lançada e quem ficou sem atendimento.
          { rotulo: 'Total Não Compareceram', totalizador: 'nao_compareceram' },
          { rotulo: 'Total Sem Atendimento', totalizador: 'sem_atendimento' },
          { rotulo: 'Total Sem Agenda', totalizador: 'sem_agenda' },
        ],
      },
    ],
    detalhe: {
      modo: 'linhas',
      linhas: [
        [{ texto: 'Paciente: ' }, { campo: 'paciente_codigo', sufixo: ' ' }, { campo: 'paciente' }],
        [
          { campo: 'hora', prefixo: 'Hora Agendamento: ' },
          { campo: 'agenda_codigo', prefixo: '   Código da Agenda: ' },
          { campo: 'atendimento_codigo', prefixo: '   Código do Atendimento: ' },
          { campo: 'situacao_agendamento', prefixo: '   Situação: ' },
        ],
      ],
    },
    totaisGerais: [],
  },
});

const RASCUNHOS_AG = [AG02, AG03, AG04, AG05, AG07, AG08, AG09];

describe('relatórios fixos: os sete AG cabem no contrato', () => {
  it.each(RASCUNHOS_AG.map((d) => [d.id, d] as const))('%s: especificação, formulário e layout batem', (_id, def) => {
    expect(validarDefinicaoFixa(def, HOJE)).toEqual([]);
  });

  it('cobrem o que o motor precisa oferecer', () => {
    const specs = RASCUNHOS_AG.map((d) => d.especificacao);
    const layouts = RASCUNHOS_AG.map((d) => d.layout);
    expect(Math.max(...specs.map((s) => s.agrupamentos?.length ?? 0))).toBe(LIMITES_RELATORIO.niveisGrupo);
    expect(layouts.some((l) => l.grupos.some((g) => g.juntoAoAnterior))).toBe(true);
    expect(layouts.some((l) => l.grupos.some((g) => g.quebraPagina))).toBe(true);
    expect(specs.some((s) => s.agrupamentos?.some((g) => g.incluirVazios))).toBe(true);
    expect(specs.some((s) => s.totalizadores?.some((t) => t.funcao === 'derivado'))).toBe(true);
    expect(specs.filter((s) => s.totalizadores?.some((t) => t.condicoes?.length)).length).toBe(2);
    expect(layouts.some((l) => l.detalhe.modo === 'linhas')).toBe(true);
    expect(new Set(layouts.map((l) => l.orientacao))).toEqual(new Set(['retrato', 'paisagem']));
    expect(AG02.formulario.map((f) => f.campo)).toEqual(['data_agendada', 'marcado_em']);
  });

  it('com a agenda da entrega 2, a única pendência é o código do atendimento (entrega 3), no AG09', () => {
    const pendencias = Object.fromEntries(
      RASCUNHOS_AG.map((d) => [
        d.id,
        pendenciasDaDefinicao(d)
          .map((p) => p.campo)
          .sort(),
      ]),
    );
    expect(pendencias).toEqual({ AG02: [], AG03: [], AG04: [], AG05: [], AG07: [], AG08: [], AG09: ['atendimento_codigo'] });
    const entregas = new Set(RASCUNHOS_AG.flatMap((d) => pendenciasDaDefinicao(d).map((p) => p.pendencia.entrega)));
    expect(entregas).toEqual(new Set([3]));
  });

  it('o campo do formulário também conta: o filtro pelo código do atendimento deixa o AG03 pendente', () => {
    const comAtendimento: DefinicaoRelatorioFixo = {
      ...AG03,
      formulario: [...AG03.formulario, { chave: 'atendimento', rotulo: 'Código do atendimento', tipo: 'texto', campo: 'atendimento_codigo', obrigatorio: false }],
    };
    const campos = camposDaDefinicao(comAtendimento);
    expect(campos[campos.length - 1]).toBe('atendimento_codigo');
    expect(new Set(campos).size).toBe(campos.length);
    expect(validarDefinicaoFixa(comAtendimento, HOJE)).toEqual([]);
    expect(pendenciasDaDefinicao(comAtendimento).map((p) => p.campo)).toEqual(['atendimento_codigo']);
    expect(pendenciasDaDefinicao(AG03)).toEqual([]);
  });

  it('situação para cada papel: quem vê, e por que ainda não roda', () => {
    const { RECEPCAO: recepcao, GESTOR: gestor, MEDICO: medico } = ROLE_PERMISSIONS;
    expect(situacaoDoFixo(AG09, recepcao)).toEqual({ visivel: true, disponivel: false, motivos: ['Código do atendimento: previsto na entrega 3.'] });
    expect(situacaoDoFixo(AG05, recepcao)).toEqual({ visivel: true, disponivel: true, motivos: [] });
    expect(situacaoDoFixo(AG08, recepcao)).toEqual({ visivel: true, disponivel: true, motivos: [] });
    expect(situacaoDoFixo(AG05, medico)).toEqual({ visivel: false });
    expect(situacaoDoFixo({ ...AG05, permissoes: ['regulacao.regular'] }, recepcao)).toEqual({ visivel: false });
    expect(situacaoDoFixo({ ...AG05, permissoes: ['regulacao.regular'] }, gestor)).toMatchObject({ visivel: true });
    const semPendencia: DefinicaoRelatorioFixo = { ...AG05, especificacao: { ...AG05.especificacao, agrupamentos: [{ campo: 'data_agendada' }, { campo: 'unidade_realizadora' }] } };
    expect(situacaoDoFixo(semPendencia, recepcao)).toEqual({ visivel: true, disponivel: true, motivos: [] });
    const comCpf: DefinicaoRelatorioFixo = { ...semPendencia, especificacao: { ...semPendencia.especificacao, colunas: colunas('paciente', 'marcado_por_cpf') } };
    expect(situacaoDoFixo(comCpf, recepcao)).toEqual({ visivel: true, disponivel: false, motivos: ['Seu papel não tem acesso ao campo CPF de quem marcou.'] });
    expect(situacaoDoFixo({ ...comCpf, camposOpcionais: ['marcado_por_cpf'] }, recepcao)).toEqual({ visivel: true, disponivel: true, motivos: [] });
    // O AG02 tem o CPF de quem marcou como opcional: roda para a recepção (sem a coluna).
    expect(situacaoDoFixo(AG02, recepcao)).toEqual({ visivel: true, disponivel: true, motivos: [] });
  });

  it('o registro ainda está vazio (entrega 4) e o que entrar nele precisa validar', () => {
    expect(RELATORIOS_FIXOS).toEqual([]);
    for (const def of RELATORIOS_FIXOS) expect(validarDefinicaoFixa(def, HOJE), def.id).toEqual([]);
  });

  it('recusa definição com formulário fora do catálogo ou campo opcional em filtro', () => {
    const ruim: DefinicaoRelatorioFixo = {
      ...AG03,
      id: 'AG 03',
      camposOpcionais: ['data_agendada'],
      formulario: [periodo('hora_inicial', 'Hora'), { chave: 'periodo', rotulo: 'De novo', tipo: 'sim_nao', campo: 'situacao', obrigatorio: false }],
    };
    expect(codigos(validarDefinicaoFixa(ruim, HOJE))).toEqual([
      'DEFINICAO_INVALIDA@id',
      'DEFINICAO_INVALIDA@formulario.0.tipo',
      'DEFINICAO_INVALIDA@formulario.1.chave',
      'DEFINICAO_INVALIDA@formulario.1.tipo',
      'DEFINICAO_INVALIDA@camposOpcionais.0',
      'PERIODO_INVALIDO@periodo.campo',
    ]);
  });
});

describe('chaves e colunas do resultado', () => {
  const comFormulario = (def: DefinicaoRelatorioFixo) => valida(aplicarFormulario(def, valoresIniciaisFormulario(def, HOJE)), CATALOGO_RELATORIOS, TUDO);

  it('analítico: os grupos primeiro, por nível, sem repetir as colunas do detalhe; a data agrupada não colide com a coluna', () => {
    const spec = valida(
      base({
        colunas: colunas('data_agendada', 'paciente', 'profissional'),
        agrupamentos: [{ campo: 'data_agendada', granularidade: 'mes' }, { campo: 'profissional', exibir: ['cbo'] }, { campo: 'marcado_em' }],
      }),
    );
    expect(spec.agrupamentos.map(chaveDoGrupo)).toEqual(['data_agendada:mes', 'profissional', 'marcado_em:dia']);
    expect(colunasDoResultado(spec).map((c) => [c.chave, c.rotulo, c.origem, c.nivel, c.tipo, c.granularidade])).toEqual([
      ['data_agendada:mes', 'Data agendada (mês)', 'grupo', 1, 'data', 'mes'],
      ['cbo', 'CBO', 'grupo', 2, 'codigo', null],
      ['marcado_em:dia', 'Data de digitação (dia)', 'grupo', 3, 'data', 'dia'],
      ['data_agendada', 'Data agendada', 'campo', null, 'data', null],
      ['paciente', 'Paciente', 'campo', null, 'texto', null],
      ['profissional', 'Profissional', 'campo', null, 'referencia', null],
    ]);
    expect(chaveDaParte({ campo: 'data_agendada' }, spec, 1)).toBe('data_agendada:mes');
    expect(chaveDaParte({ campo: 'data_agendada' }, spec, null)).toBe('data_agendada');
    expect(chaveDaParte({ campo: 'marcado_em', prefixo: 'Digitado em ' }, spec, null)).toBe('marcado_em:dia');
    expect(chaveDaParte({ campo: 'cbo', sufixo: ' ' }, spec, 2)).toBe('cbo');
    expect(chaveDaParte({ totalizador: 'qtd' }, spec, 2)).toBe('qtd');
    expect(chaveDaParte({ texto: 'Data: ' }, spec, 1)).toBeNull();
  });

  it('sintético: os grupos e depois os totalizadores, que a linha lê pela chave (AG04)', () => {
    const spec = comFormulario(AG04);
    const chaves = colunasDoResultado(spec).map((c) => c.chave);
    expect(chaves).toEqual(['unidade', 'unidade_codigo', 'data:dia', 'agenda', 'agenda_codigo', 'profissional_codigo', 'profissional', 'unidades_solicitantes', 'total_cotas', 'total_utilizadas', 'total_restante']);
    expect(colunasDoResultado(spec).find((c) => c.chave === 'data:dia')?.rotulo).toBe('Data');
    const linha = AG04.layout.grupos[2]?.linha ?? [];
    const lidas = linha.flatMap((c) => c.partes.map((p) => chaveDaParte(p, spec, 3)));
    expect(lidas).toEqual(['data:dia', 'agenda_codigo', 'profissional_codigo', 'profissional', 'total_cotas', 'total_utilizadas', 'unidades_solicitantes']);
    expect(lidas.every((c) => c !== null && chaves.includes(c))).toBe(true);
  });

  it('toda parte dos sete AG lê uma coluna do resultado ou um totalizador', () => {
    for (const def of RASCUNHOS_AG) {
      const spec = comFormulario(def);
      const chaves = new Set([...colunasDoResultado(spec).map((c) => c.chave), ...spec.totalizadores.map((t) => t.id)]);
      const partes = [
        ...def.layout.grupos.flatMap((g, i) => [...(g.cabecalho ?? []), ...(g.linha ?? []).flatMap((c) => c.partes)].map((p) => chaveDaParte(p, spec, i + 1))),
        ...(def.layout.detalhe.modo === 'colunas' ? def.layout.detalhe.colunas.flatMap((c) => c.partes) : def.layout.detalhe.modo === 'linhas' ? def.layout.detalhe.linhas.flat() : []).map((p) =>
          chaveDaParte(p, spec, null),
        ),
      ];
      expect(
        partes.filter((c) => c !== null && !chaves.has(c)),
        def.id,
      ).toEqual([]);
    }
  });

  it('formato dos totais: casas, unidade e tipo', () => {
    const spec = valida(
      {
        v: 1,
        fonte: 'atendimentos',
        modo: 'sintetico',
        periodo: MES_PASSADO,
        agrupamentos: [{ campo: 'unidade' }],
        totalizadores: [
          { id: 'qtd', funcao: 'contagem' },
          { id: 'pacientes', funcao: 'contagem_distinta', campo: 'paciente' },
          { id: 'tempo', funcao: 'soma', campo: 'duracao_min' },
          { id: 'tempo_medio', funcao: 'media', campo: 'duracao_min' },
          { id: 'primeiro', funcao: 'minimo', campo: 'inicio' },
          { id: 'por_paciente', funcao: 'derivado', operacao: 'divisao', operandos: ['qtd', 'pacientes'], casasDecimais: 1 },
          { id: 'pct', funcao: 'derivado', operacao: 'percentual', operandos: ['pacientes', 'qtd'] },
        ],
      },
      CATALOGO_RELATORIOS,
      TUDO,
    );
    const formatos = totalizadoresDoResultado(spec).map(({ chave, tipo, casasDecimais, unidadeMedida, origem }) => ({ chave, tipo, casasDecimais, unidadeMedida, origem }));
    expect(formatos).toEqual([
      { chave: 'qtd', tipo: 'numero', casasDecimais: 0, unidadeMedida: undefined, origem: 'totalizador' },
      { chave: 'pacientes', tipo: 'numero', casasDecimais: 0, unidadeMedida: undefined, origem: 'totalizador' },
      { chave: 'tempo', tipo: 'numero', casasDecimais: 0, unidadeMedida: 'min', origem: 'totalizador' },
      { chave: 'tempo_medio', tipo: 'numero', casasDecimais: 2, unidadeMedida: 'min', origem: 'totalizador' },
      { chave: 'primeiro', tipo: 'data_hora', casasDecimais: undefined, unidadeMedida: undefined, origem: 'totalizador' },
      { chave: 'por_paciente', tipo: 'numero', casasDecimais: 1, unidadeMedida: undefined, origem: 'totalizador' },
      { chave: 'pct', tipo: 'numero', casasDecimais: 2, unidadeMedida: '%', origem: 'totalizador' },
    ]);
    expect(colunasDoResultado(spec).map((c) => c.chave)).toEqual(['unidade', 'qtd', 'pacientes', 'tempo', 'tempo_medio', 'primeiro', 'por_paciente', 'pct']);
    expect(formatarValor('2026-11-03T07:05', totalizadoresDoResultado(spec)[4]!)).toBe('03/11/2026 07:05');
  });
});

describe('formulário dos relatórios fixos', () => {
  const def = {
    especificacao: { v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente' }], filtros: [{ campo: 'remarcacao', operador: 'igual', valores: [true] }] } satisfies EspecificacaoRelatorio,
    formulario: [
      periodo('data_agendada', 'Período', 'mes_passado'),
      { chave: 'digitacao', rotulo: 'Data de digitação', tipo: 'datas', campo: 'marcado_em', obrigatorio: false },
      { chave: 'unidade', rotulo: 'Unidade', tipo: 'lista', campo: 'unidade_realizadora', obrigatorio: false },
      { chave: 'situacoes', rotulo: 'Situação', tipo: 'lista', campo: 'situacao', obrigatorio: true, multiplo: true },
      { chave: 'nome', rotulo: 'Paciente', tipo: 'texto', campo: 'paciente', obrigatorio: false },
      { chave: 'regulacao', rotulo: 'Veio da regulação', tipo: 'sim_nao', campo: 'veio_da_regulacao', obrigatorio: false },
    ] satisfies CampoFormulario[],
  };

  it('valores iniciais com o período padrão resolvido', () => {
    expect(valoresIniciaisFormulario(def, HOJE)).toEqual({
      periodo: { de: '2026-11-01', ate: '2026-11-30' },
      digitacao: { de: null, ate: null },
      unidade: [],
      situacoes: [],
      nome: null,
      regulacao: null,
    });
  });

  it('mensagens por campo, para a validação em tempo real', () => {
    expect(validarFormulario(def, valoresIniciaisFormulario(def, HOJE))).toEqual({ situacoes: 'Escolha ao menos um.' });
    expect(
      validarFormulario(def, {
        periodo: { de: '2026-03-10', ate: '2026-03-01' },
        digitacao: { de: '2026-02-31' },
        unidade: [UNIDADE_A, UNIDADE_B],
        situacoes: ['AGENDADO'],
        nome: 'x'.repeat(201),
        regulacao: 'sim',
      }),
    ).toEqual({
      periodo: 'A data final é anterior à inicial.',
      digitacao: 'Data inválida.',
      unidade: 'Escolha só um.',
      nome: 'Até 200 caracteres.',
      regulacao: 'Escolha sim ou não.',
    });
    expect(validarFormulario(def, { periodo: { de: '2026-03-01' }, situacoes: ['AGENDADO'] })).toEqual({ periodo: 'Informe a data inicial e a final.' });
    expect(validarFormulario(def, { periodo: { de: '2023-01-01', ate: '2026-01-01' }, situacoes: ['AGENDADO'] })).toEqual({ periodo: 'O período vai até 2 anos.' });
    expect(validarFormulario(def, { periodo: { de: '2026-03-01', ate: '2026-03-31' }, situacoes: ['AGENDADO', 'INEXISTENTE'], unidade: 'abc' })).toEqual({
      situacoes: 'Valor fora da lista: INEXISTENTE.',
      unidade: 'Escolha um item da lista.',
    });
    const cpf = { ...def, formulario: [{ chave: 'cpf', rotulo: 'CPF', tipo: 'texto', campo: 'paciente_cpf', obrigatorio: false } satisfies CampoFormulario] };
    expect(validarFormulario(cpf, { cpf: 'sem números' })).toEqual({ cpf: 'Informe os números.' });
    expect(validarFormulario(cpf, { cpf: CPF_FORMATADO })).toEqual({});
  });

  it('descreve o formulário preenchido, com os rótulos dele, para o cabeçalho do fixo', () => {
    const valores = {
      periodo: { de: '2026-03-01', ate: '2026-03-31' },
      digitacao: { de: '2026-02-01' },
      unidade: [UNIDADE_A],
      situacoes: ['AGENDADO', 'CONFIRMADO'],
      nome: '  Fulana ',
      regulacao: false,
    };
    expect(descreverFormulario(def, valores, { hoje: HOJE, nomes: { [UNIDADE_A]: 'UBS Exemplo' } })).toEqual([
      'Período: 01/03/2026 a 31/03/2026',
      'Data de digitação: a partir de 01/02/2026',
      'Unidade: UBS Exemplo',
      'Situação: Agendado ou Confirmado',
      'Paciente: Fulana',
      'Veio da regulação: Não',
    ]);
    const semNome = { ...def, formulario: def.formulario.map((f) => (f.chave === 'nome' ? { ...f, noCabecalho: false } : f)) };
    expect(descreverFormulario(semNome, { periodo: { de: '2026-03-05', ate: '2026-03-05' }, digitacao: { ate: '2026-03-04' }, nome: 'Fulana' }, { hoje: HOJE })).toEqual([
      'Período: 05/03/2026',
      'Data de digitação: até 04/03/2026',
    ]);
    const comPeriodo = { ...def, especificacao: { ...def.especificacao, periodo: MES_PASSADO } };
    expect(descreverFormulario(comPeriodo, {}, { hoje: HOJE })).toEqual(['Período: Mês passado (01/11/2026 a 30/11/2026)']);
  });

  it('aplica período e filtros, mantendo os filtros da definição', () => {
    const spec = aplicarFormulario(def, {
      periodo: { de: '2026-03-01', ate: '2026-03-31' },
      digitacao: { ate: '2026-02-28' },
      unidade: UNIDADE_A,
      situacoes: ['AGENDADO', 'CONFIRMADO'],
      nome: '  Fulana  ',
      regulacao: false,
    });
    expect(spec.periodo).toEqual({ tipo: 'absoluto', campo: 'data_agendada', de: '2026-03-01', ate: '2026-03-31' });
    expect(spec.filtros).toEqual([
      { campo: 'remarcacao', operador: 'igual', valores: [true] },
      { campo: 'marcado_em', operador: 'menor_igual', valores: ['2026-02-28'] },
      { campo: 'unidade_realizadora', operador: 'igual', valores: [UNIDADE_A] },
      { campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'CONFIRMADO'] },
      { campo: 'paciente', operador: 'contem', valores: ['Fulana'] },
      { campo: 'veio_da_regulacao', operador: 'igual', valores: [false] },
    ]);
    expect(valida(spec, RECEPCAO).filtros).toHaveLength(6);
    expect(aplicarFormulario(def, { digitacao: { de: '2026-02-01', ate: '2026-02-28' } }).filtros?.[1]).toEqual({ campo: 'marcado_em', operador: 'entre', valores: ['2026-02-01', '2026-02-28'] });
  });

  it('campo opcional sai para quem não o vê (e enquanto está pendente), sem recusar o relatório', () => {
    const espec: EspecificacaoRelatorio = {
      ...base({ colunas: colunas('paciente', 'atendimento_codigo', 'marcado_por_cpf', 'marcado_por') }),
      agrupamentos: [{ campo: 'profissional', exibir: ['atendimento_codigo', 'cbo'] }],
    };
    const opcionais = ['atendimento_codigo', 'marcado_por_cpf'];
    const agendamentos = (cat: FontePermitida[]) => cat.find((f) => f.chave === 'agendamentos')!;
    const naRecepcao = semCamposOpcionais(espec, agendamentos(RECEPCAO), opcionais);
    expect(naRecepcao.colunas).toEqual(colunas('paciente', 'marcado_por'));
    expect(naRecepcao.agrupamentos?.[0]?.exibir).toEqual(['cbo']);
    expect(valida(naRecepcao, RECEPCAO).colunas.map((c) => c.campo)).toEqual(['paciente', 'marcado_por']);
    expect(semCamposOpcionais(espec, agendamentos(GESTOR), opcionais).colunas).toEqual(colunas('paciente', 'marcado_por_cpf', 'marcado_por'));
    expect(codigos(erros(espec, RECEPCAO))).toEqual(['CAMPO_INDISPONIVEL@colunas.1.campo', 'CAMPO_NAO_PERMITIDO@colunas.2.campo', 'CAMPO_INDISPONIVEL@agrupamentos.0.exibir.0']);
  });
});

describe('valores, filtros descritos, arquivo e busca', () => {
  it('formata como as telas', () => {
    expect(formatarValor('2026-03-01', { tipo: 'data' })).toBe('01/03/2026');
    expect(formatarValor('2026-03', { tipo: 'data' })).toBe('03/2026');
    expect(formatarValor('2026-03-01T07:05', { tipo: 'data_hora' })).toBe('01/03/2026 07:05');
    expect(formatarValor(true, { tipo: 'booleano' })).toBe('Sim');
    expect(formatarValor(1234.5, { tipo: 'numero' })).toBe('1.234,50');
    expect(formatarValor(1234, { tipo: 'numero' })).toBe('1.234');
    expect(formatarValor(2.5, { tipo: 'numero', casasDecimais: 0 })).toBe('3');
    const sexo = CATALOGO_RELATORIOS.find((f) => f.chave === 'pessoas')!.campos.find((c) => c.chave === 'sexo')!;
    expect(formatarValor('F', sexo)).toBe('Feminino');
    expect(formatarValor('F', sexo, { comoValor: true })).toBe('F');
    expect(formatarValor('XX', sexo)).toBe('XX');
    expect(formatarValor(CPF, { tipo: 'codigo', mascara: 'cpf' })).toBe(CPF_FORMATADO);
    expect(formatarValor('63999990001', { tipo: 'texto', mascara: 'telefone' })).toBe('(63) 99999-0001');
    expect(formatarValor(null, { tipo: 'texto' })).toBe('');
    expect(formatarData('2026')).toBe('2026');
  });

  it('descreve período e filtros em português', () => {
    const spec = valida(
      base({
        filtros: [
          { campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'CONFIRMADO', 'ATENDIDO'] },
          { campo: 'marcado_em', operador: 'entre', valores: ['2026-02-01', '2026-02-28'] },
          { campo: 'paciente_telefone', operador: 'nao_vazio' },
          { campo: 'unidade_realizadora', operador: 'diferente', valores: [UNIDADE_A, UNIDADE_B] },
          { campo: 'paciente_idade', operador: 'maior_igual', valores: [60] },
          { campo: 'remarcacao', operador: 'igual', valores: [false] },
        ],
      }),
    );
    expect(descreverFiltros(spec, { hoje: HOJE, nomes: { [UNIDADE_A]: 'UBS Modelo' } })).toEqual([
      'Data agendada: Mês passado (01/11/2026 a 30/11/2026)',
      'Situação é Agendado, Confirmado ou Chegou',
      'Data de digitação entre 01/02/2026 e 28/02/2026',
      'Celular está preenchido',
      'Unidade realizadora não é UBS Modelo ou item removido',
      'Idade maior ou igual a 60',
      'É remarcação é Não',
    ]);
  });

  it('o tipo de vaga da instituição (fora da enumeração do catálogo) sai pelo nome do cadastro, quando ele veio', () => {
    const spec = valida(base({ filtros: [{ campo: 'tipo', operador: 'igual', valores: ['RETORNO', 'GRUPO_X'] }] }));
    expect(descreverFiltros(spec, { hoje: HOJE, nomes: { GRUPO_X: 'Grupo de gestantes', RETORNO: 'Outro nome' } })[1]).toBe('Tipo de vaga é Retorno ou Grupo de gestantes');
    // Sem o nome (o cadastro não respondeu), o código.
    expect(descreverFiltros(spec, { hoje: HOJE })[1]).toBe('Tipo de vaga é Retorno ou GRUPO_X');
  });

  it('nome do arquivo sem acento, com a data e a extensão', () => {
    expect(nomeArquivoRelatorio('Relatório de Agendamentos por Unidade - Analítico', 'pdf', '2026-03-01')).toBe('relatorio-de-agendamentos-por-unidade-analitico_2026-03-01.pdf');
    expect(nomeArquivoRelatorio('???', 'csv', '2026-03-01')).toBe('relatorio_2026-03-01.csv');
    expect(nomeArquivoRelatorio('a'.repeat(100), 'xlsx', '2026-03-01')).toBe(`${'a'.repeat(60)}_2026-03-01.xlsx`);
  });

  it('CSV para o Excel em português: fórmula com apóstrofo, aspas, vírgula decimal e BOM com CRLF', () => {
    expect(textoCsv('=HIPERLINK("x")')).toBe(`"'=HIPERLINK(""x"")"`);
    for (const perigoso of ['+1', '-1', '@SOMA(A1)', '\tx', '\rx', '−5']) expect(textoCsv(perigoso).replace(/^"/, '')).toMatch(/^'/);
    expect(textoCsv('Rua A; casa 2')).toBe('"Rua A; casa 2"');
    expect(textoCsv('linha 1\nlinha 2')).toBe('"linha 1\nlinha 2"');
    expect(textoCsv('Maria')).toBe('Maria');
    expect(celulaCsv(-3, { tipo: 'numero' })).toBe('-3');
    expect(celulaCsv(1234.5, { tipo: 'numero' })).toBe('1234,50');
    expect(celulaCsv(2.456, { tipo: 'numero', casasDecimais: 1 })).toBe('2,5');
    expect(celulaCsv(null, { tipo: 'numero' })).toBe('');
    expect(celulaCsv('2026-03-01', { tipo: 'data' })).toBe('01/03/2026');
    expect(celulaCsv(CPF, { tipo: 'codigo', mascara: 'cpf' })).toBe(CPF_FORMATADO);
    expect(celulaCsv('-alguma coisa', { tipo: 'texto' })).toBe(`'-alguma coisa`);
    expect(celulaCsv(false, { tipo: 'booleano' })).toBe('Não');
    expect(
      montarCsv([
        ['Paciente', 'Idade'],
        ['Maria', '30'],
      ]),
    ).toBe('﻿Paciente;Idade\r\nMaria;30\r\n');
  });

  it('busca sem acento e sem caixa, com todos os termos', () => {
    expect(chaveDeBusca('  Conferência  da AGENDA! ')).toBe('conferencia da agenda');
    expect(correspondeBusca(['AG09', 'Conferência de Agendamentos e Atendimentos'], 'conferencia ag09')).toBe(true);
    expect(correspondeBusca(['AG09', 'Conferência de Agendamentos e Atendimentos'], 'conferencia cotas')).toBe(false);
    expect(correspondeBusca([null, 'Cotas'], '   ')).toBe(true);
  });
});

describe('erros e rotas da API', () => {
  it('falta de acesso vira 403; o resto, 400 com a mensagem do primeiro erro', () => {
    expect(erroDaValidacao(erros(base({ colunas: [{ campo: 'marcado_por_cpf' }, { campo: 'nada' }] }), RECEPCAO))).toEqual({
      codigo: 'CAMPO_NAO_PERMITIDO',
      status: 403,
      mensagem: 'Seu papel não tem acesso ao campo CPF de quem marcou.',
    });
    expect(erroDaValidacao(erros(base(), []))).toMatchObject({ codigo: 'FONTE_NAO_PERMITIDA', status: 403 });
    expect(erroDaValidacao(erros(base({ colunas: [{ campo: 'nada' }, { campo: 'outro' }] })))).toEqual({
      codigo: 'ESPECIFICACAO_INVALIDA',
      status: 400,
      mensagem: 'Campo desconhecido em Agendamentos: nada. (e mais 1 item a corrigir)',
    });
    expect(mensagemDosErros([])).toBe(ERROS_RELATORIO.ESPECIFICACAO_INVALIDA.mensagem);
  });

  it('rotas com permissões que existem, sem repetir método e caminho', () => {
    const vistas = new Set<string>();
    for (const [nome, rota] of Object.entries(ROTAS_RELATORIOS) as [string, RotaRelatorio][]) {
      expect(rota.caminho, nome).toMatch(/^\/relatorios(\/|$)/);
      for (const p of [...rota.permissoes, ...(rota.exigeTambem ?? [])]) expect(PERMISSIONS, nome).toContain(p);
      const chave = `${rota.metodo} ${rota.caminho}`;
      expect(vistas.has(chave), chave).toBe(false);
      vistas.add(chave);
    }
  });

  it('a recepção usa os fixos e os modelos compartilhados; a exportação avulsa pede também o construtor', () => {
    const pode = (papel: keyof typeof ROLE_PERMISSIONS) =>
      Object.entries(ROTAS_RELATORIOS)
        .filter(([, rota]) => podeUsarRota(rota, ROLE_PERMISSIONS[papel]))
        .map(([nome]) => nome)
        .sort();
    expect(pode('RECEPCAO')).toEqual(['catalogo', 'executarFixo', 'executarModelo', 'exportarFixo', 'exportarModelo', 'fixo', 'fixos', 'historico', 'modelo', 'modelos', 'opcoes']);
    expect(pode('GESTOR')).toEqual(Object.keys(ROTAS_RELATORIOS).sort());
    expect(pode('MEDICO')).toEqual([]);
    expect(podeUsarRota(ROTAS_RELATORIOS.exportar, ['relatorios.exportar'])).toBe(false);
    expect(podeUsarRota(ROTAS_RELATORIOS.exportar, ['relatorios.exportar', 'relatorios.personalizar'])).toBe(true);
    expect(podeUsarRota(ROTAS_RELATORIOS.exportarFixo, ['relatorios.exportar'])).toBe(false);
    expect(CABECALHOS_EXPORTACAO).toEqual({ linhas: 'X-Total-Rows', execucao: 'X-Execucao-Id' });
  });

  it('esquemas dos pedidos', () => {
    expect(pedidoExecutarSchema.parse({ especificacao: base(), pagina: 2 })).toMatchObject({ pagina: 2 });
    expect(pedidoExecutarSchema.safeParse({ especificacao: base(), pagina: 0 }).success).toBe(false);
    // A página vai até a última que o teto da tela permite (50); o número sem fim nem chega à consulta.
    expect(PAGINA_MAXIMA_RELATORIO).toBe(50);
    expect(pedidoExecutarSchema.safeParse({ especificacao: base(), pagina: 50 }).success).toBe(true);
    for (const pagina of [51, 2_147_483_648, 1e20]) expect(pedidoExecutarSchema.safeParse({ especificacao: base(), pagina }).success, String(pagina)).toBe(false);
    expect(consultaHistoricoSchema.safeParse({ pagina: '100000000000000000000' }).success).toBe(false);
    expect(pedidoExecutarSchema.safeParse({ especificacao: base(), extra: 1 }).success).toBe(false);
    expect(pedidoCriarModeloSchema.parse({ nome: '  Faltosos do mês  ', especificacao: base() }).nome).toBe('Faltosos do mês');
    expect(pedidoCriarModeloSchema.safeParse({ nome: '   ', especificacao: base() }).success).toBe(false);
    expect(pedidoCriarModeloSchema.safeParse({ nome: 'Linha\u0000', especificacao: base() }).success).toBe(false);
    expect(pedidoExecutarFixoSchema.parse({ valores: { periodo: { de: '2026-03-01', ate: '2026-03-31' }, unidade: [UNIDADE_A], regulacao: true, nome: null } })).toBeTruthy();
    expect(consultaHistoricoSchema.parse({ pagina: '2' })).toEqual({ pagina: 2 });
  });
});

describe('auditoria', () => {
  it('ações no padrão da trilha', () => {
    for (const acao of Object.values(ACOES_AUDITORIA_RELATORIO)) expect(acao).toMatch(/^relatorio(\.[a-z_]+)+$/);
  });

  it('campos usados, sem repetir e sem os ids de totalizador', () => {
    const spec = valida(
      base({
        modo: 'sintetico',
        filtros: [{ campo: 'situacao', operador: 'igual', valores: ['FALTOU'] }],
        agrupamentos: [{ campo: 'profissional', exibir: ['cbo'] }],
        totalizadores: [{ id: 'faltas', funcao: 'contagem', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] }],
        ordenacao: [{ campo: 'faltas', direcao: 'desc' }, { campo: 'profissional' }],
      }),
    );
    expect(camposUsados(spec)).toEqual(['situacao', 'data_agendada', 'profissional', 'cbo', 'nao_compareceu']);
  });

  it('o resumo leva fonte, período resolvido, campos sensíveis e filtros sem os valores pessoais', () => {
    const spec = valida(
      base({
        colunas: colunas('paciente', 'paciente_cpf', 'situacao'),
        filtros: [
          { campo: 'paciente_cpf', operador: 'igual', valores: [CPF] },
          { campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'CONFIRMADO'] },
        ],
      }),
    );
    const resumo = resumoParaAuditoria(spec, {
      execucaoId: '00000000-0000-4000-8000-0000000000e1',
      acao: 'EXPORTAR',
      origem: 'AVULSO',
      relatorioId: null,
      modeloId: null,
      escopo: 'unidade',
      unidadeEscopo: UNIDADE_A,
      periodo: { de: '2026-11-01', ate: '2026-11-30' },
      formato: 'csv',
      pagina: null,
      linhas: 12,
      truncado: false,
      ok: true,
      erro: null,
      ms: 40,
      especificacaoHash: 'f'.repeat(64),
    });
    expect(resumo).toMatchObject({
      fonte: 'agendamentos',
      modo: 'analitico',
      periodo: { campo: 'data_agendada', de: '2026-11-01', ate: '2026-11-30' },
      filtros: [
        { campo: 'paciente_cpf', operador: 'igual', valores: null, quantidade: 1 },
        { campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'CONFIRMADO'], quantidade: 2 },
      ],
      campos: ['paciente', 'paciente_cpf', 'situacao', 'data_agendada'],
      camposSensiveis: ['paciente', 'paciente_cpf'],
      formato: 'csv',
      linhas: 12,
    });
    expect(JSON.stringify(resumo)).not.toContain(CPF);
  });
});
