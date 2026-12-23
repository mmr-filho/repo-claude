import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { completeCpf, PERMISSIONS, PRIORIDADES, ROLE_PERMISSIONS, SITUACOES_EXIBIDAS_ENCAMINHAMENTO, type Permission } from '../src';
import {
  ACOES_AUDITORIA_RELATORIO,
  AG02,
  AG03,
  AG04,
  AG05,
  AG07,
  AG08,
  AG09,
  aplicarFormulario,
  ARIDADE_OPERADOR,
  CABECALHOS_EXPORTACAO,
  campoDaFonte,
  camposDaDefinicao,
  CAMPOS_QUE_SAIRAM,
  camposUsados,
  CATALOGO_RELATORIOS,
  catalogoPermitido,
  CHAVES_DO_CATALOGO,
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
  fonteDoCatalogo,
  FONTES_RELATORIO,
  fontesDesligadas,
  formatarData,
  formularioDaExecucao,
  formatarValor,
  FUNCOES_POR_TIPO,
  largurasDasColunasPdf,
  layoutPadrao,
  LIMITES_RELATORIO,
  mensagemDaFonteDesligada,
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
  pesoDoPdf,
  podeUsarRota,
  recusaDoPdf,
  RELATORIOS_AG,
  RELATORIOS_FIXOS,
  relatorioFixo,
  resolverPeriodo,
  resumoParaAuditoria,
  ROTAS_RELATORIOS,
  rotuloDoCampo,
  rotuloOperador,
  rotuloTotalizador,
  semCamposOpcionais,
  situacaoDoFixo,
  textoCsv,
  TETO_LINHAS_RELATORIO,
  TETO_PESO_PDF,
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

/**
 * Desde a entrega 4 nenhum campo do catálogo está pendente (o código do atendimento, o último, entrou nas views na
 * 0039). O mecanismo continua, para o próximo dado que o contrato pedir antes do modelo: o teste marca o campo só
 * enquanto roda (os catálogos por papel guardam os mesmos objetos de campo).
 */
const PENDENCIA_TESTE = { entrega: 5, motivo: 'O dado ainda não existe no modelo (teste).' };
function comPendencia<T>(fonte: string, chave: string, fn: () => T): T {
  const campo = CATALOGO_RELATORIOS.find((f) => f.chave === fonte)!.campos.find((c) => c.chave === chave)!;
  campo.pendencia = PENDENCIA_TESTE;
  try {
    return fn();
  } finally {
    delete campo.pendencia;
  }
}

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
      }
    }
    // Nenhum pendente desde a entrega 4.
    expect(CATALOGO_RELATORIOS.flatMap((f) => f.campos.filter((c) => c.pendencia).map((c) => `${f.chave}.${c.chave}`))).toEqual([]);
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
    expect(CATALOGO_RELATORIOS.flatMap((f) => f.campos.filter((c) => c.sensibilidade === 'clinico').map((c) => `${f.chave}.${c.chave}`))).toEqual([
      'atendimentos.desfecho',
      'atendimentos.cid_principal',
      'atendimentos.classificacao_risco',
      'referencias.cid',
      'encaminhamentos.cid',
    ]);
    const chaves = todos.map((c) => c.chave);
    for (const proibido of ['resumo_clinico', 'justificativa', 'motivo_decisao', 'criterios', 'observacoes', 'notas', 'anotacoes']) expect(chaves).not.toContain(proibido);
    // Os textos que as fontes da entrega 5 deixam de fora (o motivo da remarcação e o do cancelamento do agendamento
    // são da agenda, de antes).
    const da = (fonte: string) => CATALOGO_RELATORIOS.find((f) => f.chave === fonte)!.campos.map((c) => c.chave);
    for (const proibido of ['motivo', 'motivo_cancelamento', 'contrarreferencia', 'pendencias_protocolo', 'orientacoes', 'codigo_legado']) expect(da('referencias')).not.toContain(proibido);
    for (const proibido of ['motivo_data_passada', 'comentario_devolucao', 'motivo_cancelamento']) expect(da('atendimentos')).not.toContain(proibido);
    for (const proibido of ['observacoes_obito', 'motivo_situacao']) expect(da('pessoas')).not.toContain(proibido);
  });

  it('o atendimento ligado (0039): código, resultado, executado e as duas leituras da falta, com os rótulos novos', () => {
    const campo = (fonte: string, chave: string) => CATALOGO_RELATORIOS.find((f) => f.chave === fonte)!.campos.find((c) => c.chave === chave);
    for (const fonte of ['agendamentos', 'conferencia']) {
      expect(campo(fonte, 'atendimento_codigo'), fonte).toMatchObject({ tipo: 'codigo', rotulo: 'Código do atendimento' });
      expect(campo(fonte, 'resultado_atendimento'), fonte).toMatchObject({ tipo: 'enumeracao', rotulo: 'Resultado do atendimento' });
      expect(campo(fonte, 'resultado_atendimento')!.valores).toEqual([
        { valor: 'ATENDIDO', rotulo: 'Atendido' },
        { valor: 'NAO_ATENDIDO', rotulo: 'Não Atendido' },
      ]);
      // A leitura do usuário ("agendado que não virou atendimento") é a "Não compareceu"; a falta lançada ficou com o nome dela.
      expect(campo(fonte, 'nao_compareceu_sem_atendimento')!.rotulo, fonte).toBe('Não compareceu');
      expect(campo(fonte, 'nao_compareceu')!.rotulo, fonte).toBe('Falta lançada');
      expect(campo(fonte, 'executado')!.descricao, fonte).toMatch(/realizado/);
    }
    expect(campo('atendimentos', 'atendimento_codigo')).toMatchObject({ tipo: 'codigo' });
    expect(campo('atendimentos', 'realizado')).toMatchObject({ tipo: 'booleano', rotulo: 'Realizado' });
    expect(campo('conferencia', 'registro')!.valores!.map((v) => v.valor)).toEqual(['AGENDAMENTO', 'SEM_AGENDAMENTO', 'DIA_AGENDA']);
    expect(formatarValor('NAO_ATENDIDO', campo('conferencia', 'resultado_atendimento')!)).toBe('Não Atendido');
  });

  it('as fontes seguem a permissão da tela equivalente', () => {
    const fonte = (chave: string) => CATALOGO_RELATORIOS.find((f) => f.chave === chave)!;
    expect(fonte('pessoas').permissoes).toEqual(['paciente.cadastrar', 'paciente.unificar', 'prontuario.ler']);
    expect(fonte('agendamentos').permissoes).toEqual(['agenda.ler']);
    expect(fonte('encaminhamentos').redeTambemCom).toEqual(['regulacao.regular']);
    expect(fonte('pessoas').escopoUnidade).toEqual([]);
    // Os encaminhamentos da entrega 3: a permissão e o escopo da tela de Encaminhamentos (os enviados e os recebidos).
    expect(fonte('referencias')).toMatchObject({ rotulo: 'Encaminhamentos', permissoes: ['encaminhamento.ler', 'encaminhamento.registrar'], escopoUnidade: ['unidade_solicitante', 'unidade_destino'], redeTambemCom: [] });
    // A chave de antes continua (modelos salvos e histórico), com o nome do que ela é; sai com a regulação desligada.
    expect(fonte('encaminhamentos')).toMatchObject({ rotulo: 'Solicitações à regulação', permissoes: ['regulacao.ler'], exigeChave: 'regulacao' });
    expect(CATALOGO_RELATORIOS.filter((f) => f.exigeChave).map((f) => f.chave)).toEqual(['encaminhamentos']);
  });

  it('o que as telas mostram e entrou na correção da entrega 5: os campos codificados da pessoa, o importado e a agenda', () => {
    const campo = (fonte: string, chave: string) => CATALOGO_RELATORIOS.find((f) => f.chave === fonte)!.campos.find((c) => c.chave === chave);
    // Pessoas: os campos codificados que o cadastro pede (os textos livres, o endereço completo e o responsável, não).
    expect(campo('pessoas', 'etnia')).toMatchObject({ tipo: 'codigo', sensibilidade: 'pessoal', agrupa: true });
    expect(campo('pessoas', 'nacionalidade')).toMatchObject({ tipo: 'enumeracao', sensibilidade: 'pessoal', valoresAbertos: true, valores: [{ valor: '010', rotulo: 'Brasileira' }] });
    expect(formatarValor('010', campo('pessoas', 'nacionalidade')!)).toBe('Brasileira');
    expect(formatarValor('045', campo('pessoas', 'nacionalidade')!)).toBe('045');
    expect(campo('pessoas', 'escolaridade')).toMatchObject({ tipo: 'enumeracao', rotulo: 'Escolaridade', sensibilidade: 'pessoal' });
    expect(formatarValor('15', campo('pessoas', 'escolaridade')!)).toBe('Nenhum');
    expect(campo('pessoas', 'situacao_trabalho')).toMatchObject({ tipo: 'enumeracao', rotulo: 'Situação no mercado de trabalho', sensibilidade: 'pessoal' });
    expect(formatarValor('07', campo('pessoas', 'situacao_trabalho')!)).toBe('Desempregado');
    expect(campo('pessoas', 'ocupacao')).toMatchObject({ tipo: 'codigo', rotulo: 'Ocupação (CBO)', sensibilidade: 'pessoal' });
    expect(campo('pessoas', 'situacao_rua')).toMatchObject({ tipo: 'booleano', rotulo: 'Em situação de rua', sensibilidade: 'pessoal' });
    for (const fora of ['responsavel', 'ponto_referencia', 'logradouro', 'email']) expect(campo('pessoas', fora), fora).toBeUndefined();
    // Atendimentos: o "Importado do sistema anterior" do painel e a agenda do agendamento.
    expect(campo('atendimentos', 'importado')).toMatchObject({ tipo: 'booleano', rotulo: 'Importado do sistema anterior' });
    expect(campo('atendimentos', 'agenda')).toMatchObject({ tipo: 'referencia', lista: 'agendas' });
    expect(campo('atendimentos', 'agenda_codigo')).toMatchObject({ tipo: 'codigo' });
    // Encaminhamentos: o CBO é o do destino (ao lado do CBO do solicitante); a agenda e o profissional do agendamento do interno.
    expect(campo('referencias', 'cbo')).toMatchObject({ rotulo: 'CBO do destino', descricao: expect.stringMatching(/do destino/) });
    expect(campo('referencias', 'cbo_solicitante')!.rotulo).toBe('CBO do solicitante');
    expect(campo('agendamentos', 'cbo')!.rotulo).toBe('CBO');
    expect(campo('referencias', 'agenda')).toMatchObject({ tipo: 'referencia', lista: 'agendas' });
    expect(campo('referencias', 'profissional_agendamento')).toMatchObject({ tipo: 'referencia', lista: 'profissionais', rotulo: 'Profissional do agendamento' });
    expect(campo('referencias', 'profissional_agendamento_codigo')).toMatchObject({ tipo: 'codigo' });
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
    expect(escopo(RECEPCAO)).toEqual({
      pessoas: 'rede',
      agendamentos: 'unidade',
      remarcacoes: 'unidade',
      vagas: 'unidade',
      atendimentos: 'unidade',
      referencias: 'unidade',
      encaminhamentos: 'unidade',
      conferencia: 'unidade',
    });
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
    // Desde a agenda da entrega 2, a unidade solicitante, a remarcação e os códigos existem; o código do atendimento e o
    // resultado dele, desde a 0039 (entrega 4).
    expect(campos(RECEPCAO)).toEqual(expect.arrayContaining(['unidade_solicitante', 'prontuario', 'agendamento_codigo', 'agenda_codigo', 'profissional_codigo', 'atendimento_codigo', 'resultado_atendimento']));
    comPendencia('agendamentos', 'atendimento_codigo', () => {
      expect(campos(catalogoPermitido(ROLE_PERMISSIONS.GESTOR))).not.toContain('atendimento_codigo');
      expect(campos(catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { incluirPendentes: true }))).toContain('atendimento_codigo');
    });
    expect(campos(catalogoPermitido(ROLE_PERMISSIONS.GESTOR))).toContain('atendimento_codigo');
  });
});

describe('a fonte Encaminhamentos (referencias, entrega 3) e a chave da regulação', () => {
  const campo = (chave: string) => fonteDoCatalogo('referencias').campos.find((c) => c.chave === chave)!;

  it('a situação e a prioridade com os rótulos e a ordem da tela de Encaminhamentos; a via, o tipo do destino e as datas', () => {
    expect(campo('situacao').valores).toEqual(
      ['AGUARDANDO_VAGA', 'EMITIDO', 'AGENDADO', 'NAO_COMPARECEU', 'AGENDAMENTO_CANCELADO', 'REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO'].map((valor) => ({
        valor,
        rotulo: SITUACOES_EXIBIDAS_ENCAMINHAMENTO[valor as keyof typeof SITUACOES_EXIBIDAS_ENCAMINHAMENTO],
      })),
    );
    expect(campo('prioridade').valores).toEqual(
      Object.entries(PRIORIDADES)
        .sort(([, a], [, b]) => a.ordem - b.ordem)
        .map(([valor, p]) => ({ valor, rotulo: p.label })),
    );
    expect(campo('via').valores).toEqual([
      { valor: 'INTERNO', rotulo: 'Interno' },
      { valor: 'EXTERNO', rotulo: 'Externo' },
    ]);
    expect(campo('tipo_destino').valores).toEqual([
      { valor: 'ESPECIALIDADE', rotulo: 'Especialidade' },
      { valor: 'SERVICO', rotulo: 'Serviço' },
    ]);
    const fonte = fonteDoCatalogo('referencias');
    expect(fonte.campos.filter((c) => c.padrao).map((c) => c.chave)).toEqual(['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'agendado_para']);
    expect(fonte.camposPeriodo).toEqual(['encaminhado_em', 'agendado_para', 'realizado_em', 'contrarreferencia_em', 'cancelado_em']);
    expect(fonte.periodoObrigatorio).toBe(true);
    for (const chave of ['dias_ate_agendamento', 'dias_ate_realizacao']) expect(campo(chave)).toMatchObject({ tipo: 'numero', unidadeMedida: 'dias' });
    for (const chave of ['pendencia_protocolo', 'importado']) expect(campo(chave).tipo).toBe('booleano');
    // O CID é clínico: nem a recepção nem a gestão (sem prontuario.ler) o veem.
    for (const cat of [RECEPCAO, GESTOR]) expect(cat.find((f) => f.chave === 'referencias')!.campos.map((c) => c.chave)).not.toContain('cid');
    expect(
      catalogoPermitido(['encaminhamento.ler', 'prontuario.ler'])
        .find((f) => f.chave === 'referencias')!
        .campos.map((c) => c.chave),
    ).toContain('cid');
  });

  it('quem lê ou registra encaminhamentos vê a fonte (sem a rede, a unidade dela); quem só regula, não', () => {
    expect(catalogoPermitido(['encaminhamento.ler']).map((f) => f.chave)).toEqual(['referencias']);
    expect(catalogoPermitido(['encaminhamento.registrar']).map((f) => [f.chave, f.escopo])).toEqual([['referencias', 'unidade']]);
    expect(catalogoPermitido(['encaminhamento.ler', 'relatorios.rede']).find((f) => f.chave === 'referencias')!.escopo).toBe('rede');
    expect(catalogoPermitido(['regulacao.ler', 'regulacao.regular']).map((f) => f.chave)).toEqual(['encaminhamentos']);
    expect(GESTOR.find((f) => f.chave === 'referencias')!.escopo).toBe('rede');
  });

  it('a regulação desligada tira as Solicitações à regulação do catálogo, da validação e dos fixos, com a mensagem; a chave ausente é ligada', () => {
    const desligada = { regulacao: false };
    const comChave = (ps: readonly Permission[], chaves?: { regulacao?: boolean }) => catalogoPermitido(ps, { chaves }).map((f) => f.chave);
    expect(comChave(ROLE_PERMISSIONS.GESTOR)).toContain('encaminhamentos');
    expect(comChave(ROLE_PERMISSIONS.GESTOR, { regulacao: true })).toContain('encaminhamentos');
    expect(comChave(ROLE_PERMISSIONS.GESTOR, desligada)).toEqual(['pessoas', 'agendamentos', 'remarcacoes', 'vagas', 'atendimentos', 'referencias', 'conferencia']);
    expect(comChave(ROLE_PERMISSIONS.RECEPCAO, desligada)).not.toContain('encaminhamentos');

    const mensagem = 'A fonte Solicitações à regulação não está disponível: a regulação própria está desligada na instituição.';
    expect(mensagemDaFonteDesligada(fonteDoCatalogo('encaminhamentos'))).toBe(mensagem);
    expect(CHAVES_DO_CATALOGO.regulacao).toBe('a regulação própria está desligada na instituição');
    expect(fontesDesligadas(ROLE_PERMISSIONS.GESTOR, desligada)).toEqual([{ chave: 'encaminhamentos', rotulo: 'Solicitações à regulação', motivo: mensagem }]);
    expect(fontesDesligadas(ROLE_PERMISSIONS.GESTOR)).toEqual([]);
    // Quem não teria a fonte (sem regulacao.ler) não é avisado dela.
    expect(fontesDesligadas(['encaminhamento.ler'], desligada)).toEqual([]);

    // Na validação, a chave vem antes da permissão: o mesmo erro (FONTE_NAO_PERMITIDA) com a mensagem da chave, mesmo
    // com o catálogo inteiro.
    const pedido = { v: 1, fonte: 'encaminhamentos', periodo: MES_PASSADO, colunas: [{ campo: 'protocolo' }] };
    for (const fontes of [catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: desligada }), GESTOR, CATALOGO_RELATORIOS]) {
      const r = validarEspecificacao(pedido, fontes, { hoje: HOJE, chaves: desligada });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.erros).toEqual([{ codigo: 'FONTE_NAO_PERMITIDA', caminho: 'fonte', mensagem }]);
    }
    expect(validarEspecificacao(pedido, GESTOR, { hoje: HOJE, chaves: { regulacao: true } }).ok).toBe(true);
    // As outras fontes não pedem chave.
    expect(validarEspecificacao({ ...pedido, fonte: 'referencias' }, GESTOR, { hoje: HOJE, chaves: desligada }).ok).toBe(true);

    // O relatório fixo da fonte desligada some da lista (como a fonte sem permissão).
    const fixo: DefinicaoRelatorioFixo = {
      ...AG02,
      codigo: 'TESTE_REGULACAO',
      especificacao: { ...AG02.especificacao, fonte: 'encaminhamentos', colunas: [{ campo: 'protocolo' }], filtros: [], ordenacao: [], agrupamentos: [] } as never,
    };
    expect(situacaoDoFixo(fixo, ROLE_PERMISSIONS.GESTOR, { chaves: desligada })).toEqual({ visivel: false });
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
    expect(rotulos.slice(0, 5)).toEqual(['Quantidade', 'Quantidade (Falta lançada é Sim)', 'Quantidade (Falta lançada é Sim) em % de quantidade', 'Quantidade (2)', 'Quantidade (Profissional é o escolhido)']);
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
      filtrosDoDetalhe: null,
    };
    const spec = valida(daIa);
    expect(spec).not.toHaveProperty('filtrosDoDetalhe');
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
    const lista = comPendencia('agendamentos', 'atendimento_codigo', () =>
      erros(
        base({
          colunas: [{ campo: 'paciente' }, { campo: 'nome_do_gato' }, { campo: 'marcado_por_cpf' }, { campo: 'atendimento_codigo' }, { campo: 'paciente' }, { campo: 'remarcado_por' }],
        }),
        RECEPCAO,
      ),
    );
    expect(codigos(lista)).toEqual([
      'CAMPO_DESCONHECIDO@colunas.1.campo',
      'CAMPO_NAO_PERMITIDO@colunas.2.campo',
      'CAMPO_INDISPONIVEL@colunas.3.campo',
      'CAMPO_REPETIDO@colunas.4.campo',
      'CAMPO_DESCONHECIDO@colunas.5.campo',
    ]);
    expect(lista[0]?.mensagem).toBe('Campo desconhecido em Agendamentos: nome_do_gato.');
    expect(lista[2]?.mensagem).toBe('Código do atendimento: ainda não disponível. O dado ainda não existe no modelo (teste). Previsto na entrega 5.');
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

  it('filtros do detalhe: só no analítico e sem limite, com as regras dos filtros, no limite de quantidade', () => {
    const detalhe = [{ campo: 'situacao', operador: 'igual', valores: ['AGENDADO'] }];
    const spec = valida(base({ filtrosDoDetalhe: detalhe }));
    expect(spec.filtrosDoDetalhe).toEqual(detalhe);
    expect(camposUsados(spec)).toEqual(['paciente', 'situacao', 'data_agendada']);
    expect(codigos(erros(base({ modo: 'sintetico', agrupamentos: [{ campo: 'situacao' }], filtrosDoDetalhe: detalhe })))).toEqual(['DETALHE_INVALIDO@filtrosDoDetalhe']);
    expect(codigos(erros(base({ limite: 10, filtrosDoDetalhe: detalhe })))).toEqual(['DETALHE_INVALIDO@filtrosDoDetalhe']);
    expect(erros(base({ limite: 10, filtrosDoDetalhe: detalhe }))[0]?.mensagem).toBe('Os filtros do detalhe não combinam com o limite de linhas.');
    expect(codigos(erros(base({ filtrosDoDetalhe: [{ campo: 'situacao', operador: 'igual', valores: ['NAO_EXISTE'] }] })))).toEqual(['VALOR_INVALIDO@filtrosDoDetalhe.0.valores.0']);
    expect(codigos(erros(base({ filtrosDoDetalhe: [{ campo: 'marcado_por_cpf', operador: 'vazio' }] }), RECEPCAO))).toEqual(['CAMPO_NAO_PERMITIDO@filtrosDoDetalhe.0.campo']);
    const muitos = Array.from({ length: LIMITES_RELATORIO.filtros + 1 }, () => ({ campo: 'paciente', operador: 'vazio' }));
    expect(codigos(erros(base({ filtrosDoDetalhe: muitos })))[0]).toBe('QUANTIDADE_EXCEDIDA@filtrosDoDetalhe');
    // Vazio ou nulo: some da especificação normalizada (o modelo salvo antes da entrega 4 continua com o mesmo hash).
    expect(valida(base({ filtrosDoDetalhe: [] }))).not.toHaveProperty('filtrosDoDetalhe');
    expect(valida(base({ filtrosDoDetalhe: null }))).toEqual(valida(base()));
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
    expect(layout.grupos[0]?.cabecalho).toEqual([{ texto: 'Profissional: ' }, { campo: 'cbo', separador: '-' }, { campo: 'profissional' }, { campo: 'especialidade', prefixo: ' · ' }]);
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

  it('as colunas do layout do construtor pedem, no PDF, a largura do valor de texto; as dos relatórios fixos não (dividem a página como o validado com o legado)', () => {
    const analitico = layoutPadrao(valida(base({ colunas: ['paciente', 'situacao', 'hora_inicial'].map((campo) => ({ campo })) })), 'Agendamentos');
    expect(analitico.detalhe.modo === 'colunas' && analitico.detalhe.colunas.map((c) => c.valorInteiro)).toEqual([true, true, true]);
    const sintetico = layoutPadrao(valida(base({ modo: 'sintetico', agrupamentos: [{ campo: 'situacao' }] })), 'Por situação');
    expect(sintetico.grupos[0]?.linha?.map((c) => c.valorInteiro)).toEqual([true, true]);
    for (const def of RELATORIOS_FIXOS) {
      const colunas = [...(def.layout.detalhe.modo === 'colunas' ? def.layout.detalhe.colunas : []), ...def.layout.grupos.flatMap((g) => g.linha ?? [])];
      expect(
        colunas.filter((c) => c.valorInteiro).map((c) => c.titulo),
        def.id,
      ).toEqual([]);
    }
    // O protocolo (o do encaminhamento e o da regulação) e o código SIGTAP (char(10) no banco) têm formato fixo: o maior
    // valor dá a largura da coluna.
    expect(campoDaFonte(fonteDoCatalogo('referencias'), 'protocolo')?.maiorValor).toBe('ENC-0000-000000');
    expect(campoDaFonte(fonteDoCatalogo('encaminhamentos'), 'protocolo')?.maiorValor).toBe('REG-0000-000000');
    expect(campoDaFonte(fonteDoCatalogo('agendamentos'), 'protocolo_regulacao')?.maiorValor).toBe('REG-0000-000000');
    expect(campoDaFonte(fonteDoCatalogo('encaminhamentos'), 'procedimento_codigo')?.maiorValor).toBe('0000000000');
    const comMaiorValor = CATALOGO_RELATORIOS.flatMap((f) => f.campos.filter((c) => c.maiorValor).map((c) => `${f.chave}.${c.chave}`));
    expect(comMaiorValor.sort()).toEqual(['agendamentos.protocolo_regulacao', 'encaminhamentos.procedimento_codigo', 'encaminhamentos.protocolo', 'referencias.protocolo']);
  });

  it('o texto do grupo sem valor substitui um cabeçalho e não fica vazio', () => {
    const spec = valida(base({ agrupamentos: [{ campo: 'profissional' }, { campo: 'situacao' }] }));
    const grupo = (extra: object) => ({ cabecalho: [{ texto: 'Profissional: ' }, { campo: 'profissional' }], rodape: [], ...extra });
    const layout = (g0: object, g1: object) => ({ ...layoutPadrao(spec, 'Agendamentos'), grupos: [grupo(g0), { cabecalho: [{ campo: 'situacao' }], rodape: [], ...g1 }] });
    expect(validarLayout(layout({ semValor: 'Profissional: Sem profissional' }, {}), spec)).toEqual([]);
    expect(codigos(validarLayout(layout({ semValor: '  ' }, { cabecalho: null, semValor: 'Sem situação' }), spec))).toEqual(['LAYOUT_INVALIDO@layout.grupos.0.semValor', 'LAYOUT_INVALIDO@layout.grupos.1.semValor']);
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

// ─── Os AG (entrega 4) ────────────────────────────────────────────────────────
// As definições de packages/shared/src/relatorios-ag.ts, registradas em RELATORIOS_FIXOS (docs/RELATORIOS.md, "Os AG do
// legado"): o que o usuário vê na lista, no formulário e no cabeçalho. Os números (tela, PDF, XLSX e CSV) estão nos
// testes da API (relatorios-ag.test.ts). Os helpers abaixo montam as definições de teste dos outros blocos.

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
const rodapes = (def: DefinicaoRelatorioFixo) => def.layout.grupos.map((g) => g.rodape.map((t) => `${t.rotulo}=${t.totalizador}`));
const totaisGerais = (def: DefinicaoRelatorioFixo) => def.layout.totaisGerais.map((t) => `${t.rotulo}=${t.totalizador}`);

describe('relatórios fixos: os sete AG', () => {
  it.each(RELATORIOS_FIXOS.map((d) => [d.id, d] as const))('%s: especificação, formulário e layout batem', (_id, def) => {
    expect(validarDefinicaoFixa(def, HOJE)).toEqual([]);
  });

  it('o registro tem os sete, com o código e o título do PDF do legado, a categoria e a orientação', () => {
    expect(RELATORIOS_FIXOS).toBe(RELATORIOS_AG);
    expect(RELATORIOS_FIXOS.map((d) => [d.id, d.codigo, d.titulo, d.layout.orientacao, d.categoria, d.especificacao.fonte, d.especificacao.modo ?? 'analitico'])).toEqual([
      ['AG02', 'AG02', 'Relatório de Agendamentos por Unidade - Analítico', 'paisagem', 'Agenda', 'agendamentos', 'analitico'],
      ['AG03', 'AG03', 'Relatório de Agendamentos por Data - Analítico', 'paisagem', 'Agenda', 'agendamentos', 'analitico'],
      ['AG04', 'AG04', 'Relatório de Cotas para Agendamentos - Analítico', 'retrato', 'Agenda', 'vagas', 'sintetico'],
      ['AG05', 'AG05', 'Relatório de Agendamentos por Data e Hora', 'retrato', 'Agenda', 'agendamentos', 'analitico'],
      ['AG07', 'AG07', 'Relatório de Agendas Marcadas x Realizadas - Analítico', 'retrato', 'Agenda', 'agendamentos', 'sintetico'],
      ['AG08', 'AG08', 'Relatório de Reagendamento de Pacientes', 'paisagem', 'Agenda', 'remarcacoes', 'analitico'],
      ['AG09', 'AG09', 'Relatório de Conferência de Agendamentos e Atendimentos - Analítico', 'retrato', 'Agenda', 'conferencia', 'analitico'],
    ]);
    for (const def of RELATORIOS_FIXOS) {
      // O título do PDF é o da lista; a descrição diz o que conta, sem passar do tamanho de um cartão.
      expect(def.layout.titulo, def.id).toBe(def.titulo);
      expect(def.descricao.length, def.id).toBeLessThanOrEqual(260);
      expect(def.permissoes, def.id).toEqual([]);
      expect(def.layout.filtrosNoCabecalho, def.id).toBe(true);
      expect(relatorioFixo(def.id)).toBe(def);
    }
    expect(AG04.descricao).toMatch(/encaixe não ocupa cota/);
    expect(AG09.descricao).toMatch(/Não Compareceram: o agendado que não virou atendimento realizado/);
    expect(AG05.descricao).toMatch(/Conta o cancelado/);
    expect(AG07.descricao).toMatch(/Não Executados: falta lançada; Executados: atendimento realizado/);
    // Só o AG02 tem campo opcional: o CPF de quem marcou, que a recepção não vê.
    expect(RELATORIOS_FIXOS.filter((d) => d.camposOpcionais?.length).map((d) => [d.id, d.camposOpcionais])).toEqual([['AG02', ['marcado_por_cpf']]]);
  });

  it('a busca da lista acha cada um pelo jeito que a recepção procura (sem acento e sem caixa)', () => {
    const achados = (busca: string) => RELATORIOS_FIXOS.filter((d) => correspondeBusca([d.titulo, d.codigo, d.descricao, d.categoria, ...d.palavrasChave], busca)).map((d) => d.id);
    expect(achados('cotas')).toEqual(['AG04']);
    expect(achados('encaixe')).toEqual(['AG04']);
    expect(achados('faltosos')).toEqual(['AG07', 'AG09']);
    expect(achados('conferencia')).toEqual(['AG09']);
    expect(achados('Conferência')).toEqual(['AG09']);
    expect(achados('reagendamento')).toEqual(['AG08']);
    expect(achados('remarcacao')).toEqual(['AG08']);
    expect(achados('marcadas x realizadas')).toEqual(['AG07']);
    expect(achados('pendentes')).toEqual(['AG02', 'AG03']);
    expect(achados('ag05')).toEqual(['AG05']);
    expect(achados('por unidade')).toContain('AG02');
    expect(achados('por data')).toEqual(expect.arrayContaining(['AG03', 'AG05']));
    expect(achados('não compareceram')).toEqual(['AG09']);
  });

  it('o formulário de cada um: os rótulos do PDF do legado, o tipo, o campo e o padrão', () => {
    const formulario = (def: DefinicaoRelatorioFixo) => def.formulario.map((f) => [f.chave, f.rotulo, f.tipo, f.campo, f.obrigatorio, f.padrao ?? null, f.multiplo ?? false]);
    const pendentes = ['situacao', 'Situação', 'lista', 'situacao', false, ['AGENDADO', 'CONFIRMADO'], true];
    expect(formulario(AG02)).toEqual([['periodo', 'Dt. Agendamento', 'periodo', 'data_agendada', true, 'hoje', false], ['digitacao', 'Dt. Digitação', 'datas', 'marcado_em', false, null, false], pendentes]);
    expect(formulario(AG03)).toEqual([['periodo', 'Período', 'periodo', 'data_agendada', true, 'este_mes', false], pendentes]);
    expect(formulario(AG04)).toEqual([['periodo', 'Período Solicitado', 'periodo', 'data', true, 'este_mes', false]]);
    expect(formulario(AG05)).toEqual([['periodo', 'Período Solicitado', 'periodo', 'data_agendada', true, 'este_mes', false]]);
    expect(formulario(AG07)).toEqual([['periodo', 'Período', 'periodo', 'data_agendada', true, 'este_mes', false]]);
    expect(formulario(AG08)).toEqual([
      ['periodo', 'Período', 'periodo', 'remarcado_em', true, 'este_mes', false],
      ['unidade', 'Unidade Realizadora', 'lista', 'unidade_realizadora', false, null, true],
      ['profissional', 'Profissional', 'lista', 'profissional', false, null, true],
      ['especialidade', 'Especialidade', 'lista', 'especialidade', false, null, true],
    ]);
    expect(formulario(AG09)).toEqual([['periodo', 'Período', 'periodo', 'data', true, 'este_mes', false]]);
    // O período do AG08 é a data do reagendamento (a ajuda diz); a situação explica o padrão.
    expect(AG08.formulario[0]?.ajuda).toBe('Data em que o reagendamento foi feito.');
    expect(AG02.formulario[2]?.ajuda).toMatch(/^Abre com os pendentes/);
    expect(RELATORIOS_FIXOS.every((d) => d.formulario.every((f) => f.noCabecalho !== false))).toBe(true);
  });

  it('os valores iniciais e o cabeçalho: o período padrão, a situação "pendentes" e o filtro que fica vazio', () => {
    const iniciais = Object.fromEntries(RELATORIOS_FIXOS.map((d) => [d.id, valoresIniciaisFormulario(d, HOJE)]));
    const mes = { de: '2026-12-01', ate: '2026-12-31' };
    expect(iniciais).toEqual({
      AG02: { periodo: { de: HOJE, ate: HOJE }, digitacao: { de: null, ate: null }, situacao: ['AGENDADO', 'CONFIRMADO'] },
      AG03: { periodo: mes, situacao: ['AGENDADO', 'CONFIRMADO'] },
      AG04: { periodo: mes },
      AG05: { periodo: mes },
      AG07: { periodo: mes },
      AG08: { periodo: mes, unidade: [], profissional: [], especialidade: [] },
      AG09: { periodo: mes },
    });
    for (const def of RELATORIOS_FIXOS) expect(validarFormulario(def, iniciais[def.id]!), def.id).toEqual({});
    const cabecalho = (def: DefinicaoRelatorioFixo, valores = iniciais[def.id]!) => descreverFormulario(def, valores, { hoje: HOJE });
    expect(cabecalho(AG02)).toEqual(['Dt. Agendamento: 08/12/2026', 'Situação: Agendado ou Confirmado']);
    expect(cabecalho(AG03)).toEqual(['Período: 01/12/2026 a 31/12/2026', 'Situação: Agendado ou Confirmado']);
    expect(cabecalho(AG04)).toEqual(['Período Solicitado: 01/12/2026 a 31/12/2026']);
    expect(cabecalho(AG05)).toEqual(['Período Solicitado: 01/12/2026 a 31/12/2026']);
    expect(cabecalho(AG07)).toEqual(['Período: 01/12/2026 a 31/12/2026']);
    expect(cabecalho(AG08)).toEqual(['Período: 01/12/2026 a 31/12/2026']);
    expect(cabecalho(AG09)).toEqual(['Período: 01/12/2026 a 31/12/2026']);
    // A digitação (só a data inicial) e a troca da situação; sem situação, vêm todas (nenhum filtro, nada no cabeçalho).
    const outras = { ...iniciais.AG02!, digitacao: { de: '2026-12-01', ate: null }, situacao: ['ATENDIDO', 'FALTOU', 'CANCELADO', 'REMARCADO'] };
    expect(cabecalho(AG02, outras)).toEqual(['Dt. Agendamento: 08/12/2026', 'Dt. Digitação: a partir de 01/12/2026', 'Situação: Chegou, Faltou, Cancelado ou Remarcado']);
    expect(aplicarFormulario(AG02, outras).filtros).toEqual([
      { campo: 'marcado_em', operador: 'maior_igual', valores: ['2026-12-01'] },
      { campo: 'situacao', operador: 'igual', valores: ['ATENDIDO', 'FALTOU', 'CANCELADO', 'REMARCADO'] },
    ]);
    const todas = { ...iniciais.AG03!, situacao: [] };
    expect(aplicarFormulario(AG03, todas).filtros).toEqual([]);
    expect(cabecalho(AG03, todas)).toEqual(['Período: 01/12/2026 a 31/12/2026']);
    for (const def of [AG02, AG03]) expect(aplicarFormulario(def, iniciais[def.id]!).filtros).toContainEqual({ campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'CONFIRMADO'] });
    // A situação recusa valor que não existe; o AG08 filtra pelos escolhidos.
    expect(validarFormulario(AG02, { ...iniciais.AG02!, situacao: ['PENDENTE'] })).toEqual({ situacao: expect.stringMatching(/PENDENTE/) });
    expect(aplicarFormulario(AG08, { ...iniciais.AG08!, especialidade: ['225125'] }).filtros).toEqual([{ campo: 'especialidade', operador: 'igual', valores: ['225125'] }]);
  });

  it('as regras de contagem ficam na definição: o remarcado só na data nova, o cancelado no AG05 e no AG07, fora do AG09', () => {
    const filtros = (def: DefinicaoRelatorioFixo) => aplicarFormulario(def, valoresIniciaisFormulario(def, HOJE)).filtros;
    const semRemarcado = { campo: 'situacao', operador: 'diferente', valores: ['REMARCADO'] };
    // O AG05 e o AG07 só tiram o remarcado: o cancelado conta, como o legado.
    expect(filtros(AG05)).toEqual([semRemarcado]);
    expect(filtros(AG07)).toEqual([semRemarcado]);
    // O AG09 tira o cancelado e o remarcado e pede o dia de agenda (que a conferência só traz a pedido); o detalhe só
    // lista os agendados.
    expect(filtros(AG09)).toEqual([
      { campo: 'situacao_agendamento', operador: 'diferente', valores: ['CANCELADO', 'REMARCADO'] },
      { campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO', 'SEM_AGENDAMENTO', 'DIA_AGENDA'] },
    ]);
    expect(AG09.especificacao.filtrosDoDetalhe).toEqual([{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }]);
    // O AG04 lê as utilizadas da fonte (sem cancelado, remarcado e encaixe), só nos dias de agenda (a agenda guarda uma
    // linha para todo dia); o AG08, o histórico (sem filtro fixo).
    expect(filtros(AG04)).toEqual([{ campo: 'dia_de_agenda', operador: 'igual', valores: [true] }]);
    expect(filtros(AG08)).toEqual([]);
    expect(campoDaFonte(fonteDoCatalogo('vagas'), 'utilizadas')?.descricao).toMatch(/o encaixe não ocupa cota/);
    // Os totalizadores condicionais: a falta lançada e o realizado (AG07); o agendado, quem não veio e o sem agenda (AG09).
    expect(AG07.especificacao.totalizadores?.map((t) => [t.id, t.funcao, t.condicoes ?? []])).toEqual([
      ['agendamentos', 'contagem', []],
      ['nao_executados', 'contagem', [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }]],
      ['executados', 'contagem', [{ campo: 'executado', operador: 'igual', valores: [true] }]],
    ]);
    expect(AG09.especificacao.totalizadores?.map((t) => [t.id, t.condicoes?.[0]?.campo, t.condicoes?.[0]?.valores])).toEqual([
      ['agendados', 'registro', ['AGENDAMENTO']],
      ['nao_compareceram', 'nao_compareceu_sem_atendimento', [true]],
      ['sem_agenda', 'registro', ['SEM_AGENDAMENTO']],
    ]);
    expect(AG04.especificacao.totalizadores?.find((t) => t.id === 'total_restante')).toEqual({
      id: 'total_restante',
      funcao: 'derivado',
      operacao: 'subtracao',
      operandos: ['total_cotas', 'total_utilizadas'],
      rotulo: 'Restante',
    });
  });

  it('os grupos, os rodapés com os rótulos do legado (na ordem), as quebras de página e a ordem das linhas', () => {
    const grupos = (def: DefinicaoRelatorioFixo) => (def.especificacao.agrupamentos ?? []).map((g) => [g.campo, ...(g.exibir ?? [])].join('+'));
    expect(grupos(AG02)).toEqual(['unidade_realizadora+unidade_realizadora_codigo', 'profissional+profissional_codigo+cbo+especialidade', 'agenda+agenda_codigo', 'unidade_solicitante+unidade_solicitante_codigo']);
    expect(rodapes(AG02)).toEqual([['Total por Unidade Realizadora=agendamentos'], ['Agendamentos por Profissional=agendamentos'], [], []]);
    expect(grupos(AG03)).toEqual(['data_agendada', 'profissional+profissional_codigo', 'unidade_realizadora+unidade_realizadora_codigo']);
    expect(rodapes(AG03)).toEqual([['Total por Data=agendamentos'], [], ['Total por Unidade=agendamentos']]);
    expect(grupos(AG04)).toEqual(['unidade+unidade_codigo', 'data', 'agenda+agenda_codigo+profissional_codigo+profissional+unidades_solicitantes']);
    expect(rodapes(AG04)).toEqual([['Total Cotas=total_cotas', 'Total Cotas Utilizadas=total_utilizadas', 'Total por Unidade Restante=total_restante'], ['Total Diário Restante=total_restante'], []]);
    expect(grupos(AG05)).toEqual(['data_agendada', 'unidade_realizadora+unidade_realizadora_codigo', 'unidade_solicitante+unidade_solicitante_codigo']);
    expect(rodapes(AG05)).toEqual([['Total por Data=agendamentos'], ['Total por Realizadora=agendamentos'], ['Total por Solicitante=agendamentos']]);
    expect(grupos(AG07)).toEqual(['unidade_solicitante+unidade_solicitante_codigo', 'especialidade+cbo', 'data_agendada']);
    expect(rodapes(AG07)).toEqual([[], ['Total de Agendamentos por Especialidade=agendamentos', 'Total Não Executados=nao_executados', 'Total Executados=executados'], []]);
    expect(totaisGerais(AG07)).toEqual(['Total Geral por Especialidade=agendamentos', 'Total Geral não Executados=nao_executados', 'Total Geral Executados=executados']);
    expect(grupos(AG08)).toEqual(['unidade_realizadora+unidade_realizadora_codigo', 'profissional+profissional_codigo+especialidade']);
    expect(rodapes(AG08)).toEqual([[], ['Reagendamentos por Profissional=reagendamentos']]);
    expect(totaisGerais(AG08)).toEqual(['Total Geral=reagendamentos']);
    expect(grupos(AG09)).toEqual(['unidade+unidade_codigo', 'profissional+profissional_codigo', 'data']);
    expect(rodapes(AG09)).toEqual([[], [], ['Total de Agendados=agendados', 'Total Não Compareceram=nao_compareceram', 'Total Sem Agenda=sem_agenda']]);
    // Sem total geral nos outros (o legado não tem); o AG07 e o AG08 têm.
    expect(RELATORIOS_FIXOS.filter((d) => d.layout.totaisGerais.length).map((d) => d.id)).toEqual(['AG07', 'AG08']);
    expect(RELATORIOS_FIXOS.filter((d) => d.especificacao.totalGeral !== false).map((d) => d.id)).toEqual(['AG07', 'AG08']);
    // Quebra de página: o dia do AG05 (com a realizadora na mesma linha) e o profissional e o dia do AG09.
    const quebras = Object.fromEntries(RELATORIOS_FIXOS.map((d) => [d.id, d.layout.grupos.flatMap((g, i) => (g.quebraPagina ? [i + 1] : []))]));
    expect(quebras).toEqual({ AG02: [], AG03: [], AG04: [], AG05: [1], AG07: [], AG08: [], AG09: [2, 3] });
    expect(RELATORIOS_FIXOS.flatMap((d) => d.layout.grupos.flatMap((g, i) => (g.juntoAoAnterior ? [`${d.id}.${i + 1}`] : [])))).toEqual(['AG05.2']);
    expect(AG09.layout.grupos[1]?.semValor).toBe('Profissional: Sem profissional');
    expect(RELATORIOS_FIXOS.filter((d) => d.layout.grupos.some((g) => g.semValor)).map((d) => d.id)).toEqual(['AG09']);
    // A ordem no grupo: a data e a hora (AG02), a hora (AG03, AG09), a agenda e a hora (AG05), a remarcação (AG08).
    const ordem = Object.fromEntries(RELATORIOS_FIXOS.map((d) => [d.id, (d.especificacao.ordenacao ?? []).map((o) => o.campo)]));
    expect(ordem).toEqual({ AG02: ['data_agendada', 'hora_inicial'], AG03: ['hora_inicial'], AG04: [], AG05: ['agenda_codigo', 'hora_inicial'], AG07: [], AG08: ['remarcado_em'], AG09: ['hora'] });
  });

  it('as colunas do detalhe (ou da linha do sintético) com os títulos do legado', () => {
    const titulos = (def: DefinicaoRelatorioFixo) => (def.layout.detalhe.modo === 'colunas' ? def.layout.detalhe.colunas.map((c) => c.titulo) : (def.layout.grupos.at(-1)?.linha ?? []).map((c) => c.titulo));
    expect(titulos(AG02)).toEqual(['Prontuário', 'Horário', 'Paciente', 'Dt. Agendada', 'Sexo', 'Dt. Nasc.', 'Telefone/Cel', 'Município', 'Usuário']);
    expect(titulos(AG03)).toEqual(['Agendamento', 'Unidade Solicitante', 'Paciente', 'Sexo', 'Data de Nascimento']);
    expect(titulos(AG04)).toEqual(['Data', 'Agenda', 'Profissional', 'Cotas', 'Utilizadas', 'Unidades Solicitantes']);
    expect(titulos(AG05)).toEqual(['Hora Inicial', 'Hora Final', 'Paciente', 'Sexo', 'Dt. Nasc.']);
    expect(titulos(AG07)).toEqual(['Data Agendada', 'Qtde Agendamentos', 'Não Executados', 'Executados']);
    expect(titulos(AG08)).toEqual(['Data do reagendamento', 'Paciente', 'Data e hora anteriores', 'Nova data e hora', 'Tipo', 'Motivo', 'Canal', 'Usuário']);
    // O AG09 em duas linhas por agendado.
    expect(AG09.layout.detalhe.modo).toBe('linhas');
    const linhas = AG09.layout.detalhe.modo === 'linhas' ? AG09.layout.detalhe.linhas : [];
    expect(linhas.map((l) => l.map((p) => ('texto' in p ? p.texto : 'campo' in p ? `${p.prefixo ?? ''}<${p.campo}>${p.sufixo ?? ''}${p.separador ?? ''}` : '')).join(''))).toEqual([
      'Paciente: <paciente_codigo> <paciente>',
      'Hora Agendamento: <hora>   Código da Agenda: <agenda_codigo>   Código do Atendimento: <atendimento_codigo>   Situação: <resultado_atendimento>',
    ]);
    // O sexo sai como "M"/"F", como o legado.
    for (const def of [AG02, AG03, AG05])
      expect(def.layout.detalhe.modo === 'colunas' && def.layout.detalhe.colunas.find((c) => c.titulo === 'Sexo')?.partes, def.id).toEqual([{ campo: 'paciente_sexo', formato: 'valor' }]);
  });

  it('cobrem o que o motor precisa oferecer', () => {
    const specs = RELATORIOS_FIXOS.map((d) => d.especificacao);
    const layouts = RELATORIOS_FIXOS.map((d) => d.layout);
    expect(Math.max(...specs.map((s) => s.agrupamentos?.length ?? 0))).toBe(LIMITES_RELATORIO.niveisGrupo);
    // O grupo do AG09 sem nenhum agendado vem do dia de agenda (fonte), não dos grupos vazios (que dariam todo dia do período).
    expect(specs.some((s) => s.agrupamentos?.some((g) => g.incluirVazios))).toBe(false);
    expect(specs.filter((s) => s.filtrosDoDetalhe?.length).length).toBe(1);
    expect(specs.some((s) => s.totalizadores?.some((t) => t.funcao === 'derivado'))).toBe(true);
    expect(specs.filter((s) => s.totalizadores?.some((t) => t.condicoes?.length)).length).toBe(2);
    expect(layouts.some((l) => l.detalhe.modo === 'linhas')).toBe(true);
    expect(new Set(layouts.map((l) => l.orientacao))).toEqual(new Set(['retrato', 'paisagem']));
  });

  it('desde a entrega 4 nenhum AG tem pendência; o campo pendente (o mecanismo continua) deixa o AG indisponível', () => {
    const pendencias = () =>
      Object.fromEntries(
        RELATORIOS_FIXOS.map((d) => [
          d.id,
          pendenciasDaDefinicao(d)
            .map((p) => p.campo)
            .sort(),
        ]),
      );
    expect(pendencias()).toEqual({ AG02: [], AG03: [], AG04: [], AG05: [], AG07: [], AG08: [], AG09: [] });
    comPendencia('conferencia', 'atendimento_codigo', () => {
      expect(pendencias()).toEqual({ AG02: [], AG03: [], AG04: [], AG05: [], AG07: [], AG08: [], AG09: ['atendimento_codigo'] });
      expect(new Set(RELATORIOS_FIXOS.flatMap((d) => pendenciasDaDefinicao(d).map((p) => p.pendencia.entrega)))).toEqual(new Set([5]));
      // A definição continua válida (a conferência das definições usa o catálogo inteiro, com os pendentes).
      expect(validarDefinicaoFixa(AG09, HOJE)).toEqual([]);
    });
  });

  it('o campo do formulário também conta: o filtro por um campo pendente deixa o AG03 pendente', () => {
    const comAtendimento: DefinicaoRelatorioFixo = {
      ...AG03,
      formulario: [...AG03.formulario, { chave: 'atendimento', rotulo: 'Código do atendimento', tipo: 'texto', campo: 'atendimento_codigo', obrigatorio: false }],
    };
    const campos = camposDaDefinicao(comAtendimento);
    expect(campos[campos.length - 1]).toBe('atendimento_codigo');
    expect(new Set(campos).size).toBe(campos.length);
    expect(validarDefinicaoFixa(comAtendimento, HOJE)).toEqual([]);
    expect(pendenciasDaDefinicao(comAtendimento)).toEqual([]);
    comPendencia('agendamentos', 'atendimento_codigo', () => {
      expect(pendenciasDaDefinicao(comAtendimento).map((p) => p.campo)).toEqual(['atendimento_codigo']);
      expect(pendenciasDaDefinicao(AG03)).toEqual([]);
    });
  });

  it('quem vê: a recepção e a gestão veem e rodam os sete (a recepção sem o CPF de quem marcou); os outros papéis, nenhum', () => {
    const { RECEPCAO: recepcao, GESTOR: gestor, MEDICO: medico, ENFERMAGEM: enfermagem, FATURAMENTO: faturamento } = ROLE_PERMISSIONS;
    for (const def of RELATORIOS_FIXOS) {
      expect(situacaoDoFixo(def, recepcao), def.id).toEqual({ visivel: true, disponivel: true, motivos: [] });
      expect(situacaoDoFixo(def, gestor), def.id).toEqual({ visivel: true, disponivel: true, motivos: [] });
      for (const outro of [medico, enfermagem, faturamento]) expect(situacaoDoFixo(def, outro), def.id).toEqual({ visivel: false });
    }
    // O AG02 sem o campo opcional: a recepção perderia o relatório inteiro por causa do CPF de quem marcou.
    expect(situacaoDoFixo({ ...AG02, camposOpcionais: [] }, recepcao)).toEqual({ visivel: true, disponivel: false, motivos: ['Seu papel não tem acesso ao campo CPF de quem marcou.'] });
    const especificacao = (permissoes: readonly Permission[]) => {
      const fonte = catalogoPermitido(permissoes).find((f) => f.chave === 'agendamentos')!;
      return semCamposOpcionais(aplicarFormulario(AG02, valoresIniciaisFormulario(AG02, HOJE)), fonte, AG02.camposOpcionais);
    };
    expect(especificacao(recepcao).colunas?.map((c) => c.campo)).not.toContain('marcado_por_cpf');
    expect(especificacao(gestor).colunas?.map((c) => c.campo)).toContain('marcado_por_cpf');
    expect(valida(especificacao(recepcao), RECEPCAO).colunas.map((c) => c.campo)).toContain('marcado_por');
  });

  it('situação para cada papel com definição mexida: a permissão a mais, o campo que o papel não vê e o pendente', () => {
    const { RECEPCAO: recepcao, GESTOR: gestor, MEDICO: medico } = ROLE_PERMISSIONS;
    comPendencia('conferencia', 'atendimento_codigo', () => expect(situacaoDoFixo(AG09, recepcao)).toEqual({ visivel: true, disponivel: false, motivos: ['Código do atendimento: previsto na entrega 5.'] }));
    expect(situacaoDoFixo(AG05, medico)).toEqual({ visivel: false });
    expect(situacaoDoFixo({ ...AG05, permissoes: ['regulacao.regular'] }, recepcao)).toEqual({ visivel: false });
    expect(situacaoDoFixo({ ...AG05, permissoes: ['regulacao.regular'] }, gestor)).toMatchObject({ visivel: true });
    const semPendencia: DefinicaoRelatorioFixo = { ...AG05, especificacao: { ...AG05.especificacao, agrupamentos: [{ campo: 'data_agendada' }, { campo: 'unidade_realizadora' }] } };
    expect(situacaoDoFixo(semPendencia, recepcao)).toEqual({ visivel: true, disponivel: true, motivos: [] });
    const comCpf: DefinicaoRelatorioFixo = { ...semPendencia, especificacao: { ...semPendencia.especificacao, colunas: colunas('paciente', 'marcado_por_cpf') } };
    expect(situacaoDoFixo(comCpf, recepcao)).toEqual({ visivel: true, disponivel: false, motivos: ['Seu papel não tem acesso ao campo CPF de quem marcou.'] });
    expect(situacaoDoFixo({ ...comCpf, camposOpcionais: ['marcado_por_cpf'] }, recepcao)).toEqual({ visivel: true, disponivel: true, motivos: [] });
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
    for (const def of RELATORIOS_FIXOS) {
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

  it('com o cadastro da instituição, a enumeração aberta que lê a lista leva os valores dele (o tipo de vaga pelo nome), como a API monta o resultado', () => {
    // Tipos inventados (o PRIMEIRA_CONSULTA do cadastro é o do sistema: fica o rótulo do catálogo).
    const tipos = [
      { valor: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta (cadastro)', detalhe: null },
      { valor: 'FISIO_AVALIACAO', rotulo: 'Fisioterapia - avaliação', detalhe: null },
      { valor: 'FISIO_SESSAO', rotulo: 'Fisioterapia - sessão', detalhe: 'inativo' },
    ];
    const doCatalogo = campoDaFonte(fonteDoCatalogo('agendamentos'), 'tipo')!.valores!;
    const analitico = valida(base({ colunas: colunas('data_agendada', 'tipo', 'situacao', 'tipo_nome') }));
    const comCadastro = colunasDoResultado(analitico, { tipos_vaga: tipos });
    expect(comCadastro.find((c) => c.chave === 'tipo')?.valores).toEqual([...doCatalogo, { valor: 'FISIO_AVALIACAO', rotulo: 'Fisioterapia - avaliação' }, { valor: 'FISIO_SESSAO', rotulo: 'Fisioterapia - sessão' }]);
    // As outras colunas (a situação é enumeração sem lista; o nome do tipo é texto) não mudam; sem cadastro, como antes.
    expect(comCadastro.filter((c) => c.chave !== 'tipo')).toEqual(colunasDoResultado(analitico).filter((c) => c.chave !== 'tipo'));
    expect(colunasDoResultado(analitico, {})).toEqual(colunasDoResultado(analitico));
    expect(colunasDoResultado(analitico, { tipos_vaga: [] })).toEqual(colunasDoResultado(analitico));
    // O grupo pelo tipo (no sintético, a linha do último nível) também.
    const sintetico = valida(base({ modo: 'sintetico', colunas: [], agrupamentos: [{ campo: 'tipo' }], totalizadores: [{ id: 'qtd', funcao: 'contagem' }] }));
    expect(colunasDoResultado(sintetico, { tipos_vaga: tipos }).find((c) => c.chave === 'tipo')?.valores).toHaveLength(doCatalogo.length + 2);
  });
});

describe('a divisão da página do PDF entre as colunas', () => {
  // Quatro colunas inventadas: uma de formato fixo, duas enumerações (uma pede muito para o valor sem colisão) e um texto.
  const colunasDoTeste = (tituloDaData = 40) => [
    { peso: 1, minimas: { doValor: 40, comTitulo: tituloDaData } },
    { peso: 1, minimas: { doValor: 20, comTitulo: 30 }, texto: { inteiro: 120, distinto: 110, legivel: 40 } },
    { peso: 0.5, minimas: { doValor: 20, comTitulo: 30 }, texto: { inteiro: 60, distinto: 50, legivel: 40 } },
    { peso: 3, minimas: { doValor: 20, comTitulo: 30 }, texto: { inteiro: 40, distinto: 40, legivel: 40 } },
  ];

  it('quando o valor sem colisão de uma coluna não cabe, só ela cede (fica legível) e as outras ficam com a largura delas', () => {
    // Sem a enumeração cara, tudo caberia com o valor sem colisão; com ela, não. Antes, a página inteira caía na divisão
    // só com os títulos, e a outra enumeração ficava com 30 (abaixo dos 50 sem colisão) e o texto, pelo peso.
    const r = largurasDasColunasPdf(colunasDoTeste(), 200);
    expect(r.minimas).toBe('com_titulo');
    expect(r.larguras).toEqual([40, 40, 50, 70]);
  });

  it('com o mesmo número de colunas cedendo, o título antes do valor; ceder mais uma coluna vem depois de cortar os títulos', () => {
    // Em 180: com uma coluna cedendo, os títulos (60 na data) não cabem, e o valor sem colisão das outras cabe; cortar o
    // título vem antes de a segunda enumeração também sair com valores iguais.
    const r = largurasDasColunasPdf(colunasDoTeste(60), 180);
    expect(r.minimas).toBe('do_valor');
    expect(r.larguras[2]).toBeGreaterThanOrEqual(50);
    expect(r.larguras[1]).toBeLessThan(110);
    expect(r.larguras.reduce((s, l) => s + l, 0)).toBeCloseTo(180, 9);
  });

  it('sem as mínimas do valor de texto (o layout dos AG), a divisão é a de antes: o título e, sem espaço, só o valor de formato fixo', () => {
    const semTexto = colunasDoTeste().map(({ peso, minimas }) => ({ peso, minimas }));
    expect(largurasDasColunasPdf(semTexto, 200)).toEqual({ larguras: [40, 32.5, 30, 97.5], minimas: 'com_titulo' });
    expect(largurasDasColunasPdf(semTexto, 100).minimas).toBe('do_valor');
    expect(largurasDasColunasPdf(semTexto, 50).minimas).toBe('nenhuma');
  });
});

describe('o peso do PDF (TETO_PESO_PDF, PENDENCIAS-178)', () => {
  const grupos = (n: number, nivel = 1) => Array.from({ length: n }, () => ({ nivel }));
  /** O AG09 de uma unidade: `profissionais` grupos de profissional, cada um com `dias` grupos de dia, e as linhas. */
  const ag09 = (profissionais: number, dias: number, totalLinhas = 0) => ({ totalLinhas, grupos: [...grupos(1, 1), ...Array.from({ length: profissionais }, () => [...grupos(1, 2), ...grupos(dias, 3)]).flat()] });
  /** Um layout do construtor com `n` colunas no detalhe. */
  const colunasNoDetalhe = (n: number) => ({
    grupos: [],
    detalhe: { modo: 'colunas' as const, colunas: Array.from({ length: n }, (_, i) => ({ titulo: `Coluna ${i + 1}`, partes: [{ campo: 'paciente' }], largura: 1 })) },
  });

  it('a conta: cada linha com os textos dela mais um, o grupo que começa folha com 18 e o outro com 3', () => {
    // AG02: 9 colunas no detalhe (10 por linha), grupos sem folha própria. O ano da decisão 66 (6.864 linhas, 150 grupos).
    expect(pesoDoPdf(AG02.layout, { totalLinhas: 6864, grupos: grupos(150) })).toBe(69_090);
    expect(recusaDoPdf(AG02.layout, { totalLinhas: 6864, grupos: grupos(150) })).toBeNull();
    // AG09: duas linhas de texto (3 por linha); o profissional e o dia começam folha (18), a unidade não (3).
    expect(pesoDoPdf(AG09.layout, ag09(2, 5, 7))).toBe(7 * 3 + 3 + 2 * 18 + 10 * 18);
    // Sintético (AG04): as linhas são os grupos do último nível, com as 6 colunas da linha dele; os grupos de cima, 3.
    expect(AG04.layout.grupos.at(-1)?.linha).toHaveLength(6);
    expect(pesoDoPdf(AG04.layout, { totalLinhas: 100, grupos: [...grupos(2, 1), ...grupos(10, 2)] })).toBe(100 * 7 + 12 * 3);
    // O layout padrão do construtor no sintético: a linha com o grupo e o totalizador (3 por linha).
    const sintetico = valida(base({ modo: 'sintetico', agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'profissional' }], totalizadores: [{ id: 'q', funcao: 'contagem' }] }));
    expect(pesoDoPdf(layoutPadrao(sintetico, 'Teste'), { totalLinhas: 40, grupos: grupos(4) })).toBe(40 * 3 + 4 * 3);
  });

  it('acima do teto, o PDF vai até menos linhas, na proporção (motivo "peso"): o mesmo relatório num período menor', () => {
    // O AG02 no teto das linhas do PDF passa do peso: 300.450 > 200.000; na proporção, 19.970 linhas.
    expect(recusaDoPdf(AG02.layout, { totalLinhas: TETO_LINHAS_RELATORIO.pdf, grupos: grupos(150) })).toEqual({ teto: 19_970, motivo: 'peso' });
    // Com as linhas e os grupos na mesma proporção (o período menor), cabe.
    expect(recusaDoPdf(AG02.layout, { totalLinhas: 19_970, grupos: grupos(99) })).toBeNull();
    // Com os mesmos 150 grupos, vai até 19.955 linhas (199.550 + 450); o teto da mensagem é a proporção, aproximada.
    expect(recusaDoPdf(AG02.layout, { totalLinhas: 19_955, grupos: grupos(150) })).toBeNull();
    expect(recusaDoPdf(AG02.layout, { totalLinhas: 19_956, grupos: grupos(150) })).toEqual({ teto: 19_955, motivo: 'peso' });
    // O construtor com 40 colunas vai até 4.878 linhas (41 por linha); com 5, o teto das linhas vem antes do peso.
    expect(recusaDoPdf(colunasNoDetalhe(40), { totalLinhas: 4878, grupos: [] })).toBeNull();
    expect(recusaDoPdf(colunasNoDetalhe(40), { totalLinhas: 4879, grupos: [] })).toEqual({ teto: 4878, motivo: 'peso' });
    expect(recusaDoPdf(colunasNoDetalhe(5), { totalLinhas: TETO_LINHAS_RELATORIO.pdf, grupos: [] })).toBeNull();
    // O teto nunca passa do teto das linhas do PDF.
    expect(recusaDoPdf(colunasNoDetalhe(5), { totalLinhas: 60_000, grupos: [] })).toEqual({ teto: TETO_LINHAS_RELATORIO.pdf, motivo: 'peso' });
  });

  it('páginas demais (teto 0): os grupos sozinhos passam do teto, ou com eles a proporção não chega a uma linha', () => {
    // O AG09 de um profissional sem agendados (o mais pesado que cabe é o da medida: 11.109 folhas de dia).
    expect(pesoDoPdf(AG09.layout, ag09(1, 11_109))).toBe(199_983);
    expect(recusaDoPdf(AG09.layout, ag09(1, 11_109))).toBeNull();
    expect(recusaDoPdf(AG09.layout, ag09(1, 11_110))).toEqual({ teto: 0, motivo: 'paginas' });
    // Os grupos dentro do teto (199.998) e uma linha que passa dele: na proporção, nenhuma linha caberia. Antes saía
    // "1 linha e o PDF vai até 1", que não faz sentido.
    const quaseSoGrupos = { totalLinhas: 1, grupos: [...grupos(6, 1), ...grupos(1, 2), ...grupos(11_109, 3)] };
    expect(pesoDoPdf(AG09.layout, { ...quaseSoGrupos, totalLinhas: 0 })).toBe(199_998);
    expect(recusaDoPdf(AG09.layout, quaseSoGrupos)).toEqual({ teto: 0, motivo: 'paginas' });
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

  it('a lista abre com um valor ou com vários (o padrão "pendentes" da situação), e a definição confere o padrão', () => {
    const comPadrao = (padrao: CampoFormulario['padrao'], multiplo = true): DefinicaoRelatorioFixo => ({
      ...fixo({
        id: 'TESTE_PADRAO',
        titulo: 'Padrão da lista',
        especificacao: { v: 1, fonte: 'agendamentos', colunas: colunas('paciente') },
        formulario: [periodo('data_agendada', 'Período'), { chave: 'situacao', rotulo: 'Situação', tipo: 'lista', campo: 'situacao', obrigatorio: false, multiplo, padrao }],
        layout: {
          orientacao: 'retrato',
          titulo: 'Padrão da lista',
          filtrosNoCabecalho: true,
          grupos: [],
          detalhe: { modo: 'colunas', colunas: [{ titulo: 'Paciente', partes: [{ campo: 'paciente' }], largura: 1 }] },
          totaisGerais: [],
        },
      }),
    });
    expect(valoresIniciaisFormulario(comPadrao(['AGENDADO', 'CONFIRMADO']), HOJE).situacao).toEqual(['AGENDADO', 'CONFIRMADO']);
    expect(valoresIniciaisFormulario(comPadrao('AGENDADO', false), HOJE).situacao).toEqual(['AGENDADO']);
    expect(validarDefinicaoFixa(comPadrao(['AGENDADO', 'CONFIRMADO']), HOJE)).toEqual([]);
    const erro = (padrao: CampoFormulario['padrao'], multiplo = true) => validarDefinicaoFixa(comPadrao(padrao, multiplo), HOJE).map((e) => `${e.caminho}: ${e.mensagem}`);
    expect(erro(['AGENDADO', 'CONFIRMADO'], false)).toEqual(['formulario.1.padrao: A lista de um valor só abre com um valor.']);
    expect(erro(['AGENDADO', 'AGENDADO'])).toEqual(['formulario.1.padrao: Padrão com valor repetido ou com valores demais.']);
    expect(erro([])).toEqual(['formulario.1.padrao: O padrão da lista é um valor ou uma lista de valores.']);
    expect(erro(true)).toEqual(['formulario.1.padrao: O padrão da lista é um valor ou uma lista de valores.']);
    expect(erro(['NAO_EXISTE'])[0]).toMatch(/^formulario\.1\.padrao: Padrão inválido: /);
    const periodoComLista: DefinicaoRelatorioFixo = { ...comPadrao(null), formulario: [{ ...periodo('data_agendada', 'Período'), padrao: ['hoje'] }] };
    expect(validarDefinicaoFixa(periodoComLista, HOJE).map((e) => e.caminho)).toContain('formulario.0.padrao');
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
    comPendencia('agendamentos', 'atendimento_codigo', () => {
      const recepcao = catalogoPermitido(ROLE_PERMISSIONS.RECEPCAO);
      const naRecepcao = semCamposOpcionais(espec, agendamentos(recepcao), opcionais);
      expect(naRecepcao.colunas).toEqual(colunas('paciente', 'marcado_por'));
      expect(naRecepcao.agrupamentos?.[0]?.exibir).toEqual(['cbo']);
      expect(valida(naRecepcao, recepcao).colunas.map((c) => c.campo)).toEqual(['paciente', 'marcado_por']);
      expect(semCamposOpcionais(espec, agendamentos(catalogoPermitido(ROLE_PERMISSIONS.GESTOR)), opcionais).colunas).toEqual(colunas('paciente', 'marcado_por_cpf', 'marcado_por'));
      expect(codigos(erros(espec, recepcao))).toEqual(['CAMPO_INDISPONIVEL@colunas.1.campo', 'CAMPO_NAO_PERMITIDO@colunas.2.campo', 'CAMPO_INDISPONIVEL@agrupamentos.0.exibir.0']);
    });
    // Sem a pendência, o código do atendimento fica para todos; o CPF de quem marcou continua saindo na recepção.
    expect(semCamposOpcionais(espec, agendamentos(RECEPCAO), opcionais).colunas).toEqual(colunas('paciente', 'atendimento_codigo', 'marcado_por'));
  });
});

describe('repetir o relatório fixo pelo histórico (formularioDaExecucao, PENDENCIAS-179)', () => {
  const def = {
    especificacao: { v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente' }], filtros: [{ campo: 'remarcacao', operador: 'igual', valores: [true] }] } satisfies EspecificacaoRelatorio,
    formulario: [
      periodo('data_agendada', 'Período', 'mes_passado'),
      { chave: 'digitacao', rotulo: 'Data de digitação', tipo: 'datas', campo: 'marcado_em', obrigatorio: false },
      { chave: 'unidade', rotulo: 'Unidade', tipo: 'lista', campo: 'unidade_realizadora', obrigatorio: false },
      { chave: 'situacoes', rotulo: 'Situação', tipo: 'lista', campo: 'situacao', obrigatorio: true, multiplo: true },
      { chave: 'nome', rotulo: 'Paciente', tipo: 'texto', campo: 'paciente', obrigatorio: false },
      { chave: 'celular', rotulo: 'Celular', tipo: 'texto', campo: 'paciente_telefone', obrigatorio: false },
      { chave: 'regulacao', rotulo: 'Veio da regulação', tipo: 'sim_nao', campo: 'veio_da_regulacao', obrigatorio: false },
    ] satisfies CampoFormulario[],
  };
  /** A execução como a API grava (report_runs): o formulário aplicado, validado e normalizado. */
  const execucao = (d: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'formulario'>, valores: Parameters<typeof aplicarFormulario>[1]) => valida(aplicarFormulario(d, valores), CATALOGO_RELATORIOS);
  const VALORES = {
    periodo: { de: '2026-03-01', ate: '2026-03-31' },
    digitacao: { de: '2026-02-01', ate: '2026-02-28' },
    unidade: [UNIDADE_A],
    situacoes: ['AGENDADO', 'CONFIRMADO'],
    nome: 'Fulana',
    celular: null,
    regulacao: false,
  };

  it('volta com todos os filtros da execução, cada um no seu campo (o caminho de volta do aplicarFormulario)', () => {
    expect(formularioDaExecucao(def, execucao(def, VALORES))).toEqual({ valores: VALORES, completo: true });
    // As datas só com o início ou só com o fim; o texto volta como foi gravado (sem os espaços das pontas).
    const r = formularioDaExecucao(def, execucao(def, { ...VALORES, digitacao: { de: '2026-02-01' }, nome: '  Fulana  ', regulacao: true }));
    expect(r.valores).toMatchObject({ digitacao: { de: '2026-02-01', ate: null }, nome: 'Fulana', regulacao: true });
    expect(formularioDaExecucao(def, execucao(def, { ...VALORES, digitacao: { ate: '2026-02-28' } })).valores.digitacao).toEqual({ de: null, ate: '2026-02-28' });
  });

  it('o texto sobre um campo com máscara volta só com os dígitos (a execução gravou o valor normalizado)', () => {
    const gravada = execucao(def, { ...VALORES, celular: '(63) 99999-0001' });
    expect(gravada.filtros).toContainEqual({ campo: 'paciente_telefone', operador: 'contem', valores: ['63999990001'] });
    expect(formularioDaExecucao(def, gravada)).toEqual({ valores: { ...VALORES, celular: '63999990001' }, completo: true });
  });

  it('o campo vazio na execução volta vazio, não no padrão da definição', () => {
    // O AG02 abre com a situação nas pendentes; a execução sem situação (todas) volta sem situação.
    expect(valoresIniciaisFormulario(AG02, HOJE).situacao).toEqual(['AGENDADO', 'CONFIRMADO']);
    const valores = { ...valoresIniciaisFormulario(AG02, HOJE), digitacao: { de: '2026-11-01', ate: null }, situacao: [] };
    expect(formularioDaExecucao(AG02, execucao(AG02, valores))).toEqual({ valores, completo: true });
    expect(formularioDaExecucao(def, execucao(def, { periodo: VALORES.periodo, situacoes: ['FALTOU'] })).valores).toEqual({
      periodo: VALORES.periodo,
      digitacao: { de: null, ate: null },
      unidade: [],
      situacoes: ['FALTOU'],
      nome: null,
      celular: null,
      regulacao: null,
    });
  });

  it('os filtros fixos da definição saem antes, mesmo no campo de um filtro do formulário ("diferente" e "é")', () => {
    const fixos = [
      { campo: 'situacao', operador: 'diferente', valores: ['CANCELADO'] },
      { campo: 'situacao', operador: 'igual', valores: ['AGENDADO', 'CONFIRMADO', 'FALTOU'] },
    ] satisfies EspecificacaoRelatorio['filtros'];
    const comFixos = { ...def, especificacao: { ...def.especificacao, filtros: [...def.especificacao.filtros, ...fixos] } };
    const gravada = execucao(comFixos, { ...VALORES, situacoes: ['FALTOU'] });
    // O "é" fixo vem antes do da Situação na execução: sem tirar os fixos, a Situação voltaria com os três valores.
    expect(gravada.filtros.filter((f) => f.campo === 'situacao').map((f) => f.valores)).toEqual([['CANCELADO'], ['AGENDADO', 'CONFIRMADO', 'FALTOU'], ['FALTOU']]);
    expect(formularioDaExecucao(comFixos, gravada)).toEqual({ valores: { ...VALORES, situacoes: ['FALTOU'] }, completo: true });
  });

  it('a definição que mudou desde a execução: os valores que dá para ler voltam, e completo é false (a tela pede para conferir)', () => {
    const gravada = execucao(def, VALORES);
    // Ganhou um filtro fixo, que a execução não tem.
    const comEncaixe = { ...def, especificacao: { ...def.especificacao, filtros: [...def.especificacao.filtros, { campo: 'encaixe', operador: 'igual', valores: [false] }] } };
    expect(formularioDaExecucao(comEncaixe, gravada)).toEqual({ valores: VALORES, completo: false });
    // Perdeu um campo do formulário: o filtro dele sobra.
    const semNome = { ...def, formulario: def.formulario.filter((f) => f.chave !== 'nome') };
    const { nome: _nome, ...semONome } = VALORES;
    expect(formularioDaExecucao(semNome, gravada)).toEqual({ valores: semONome, completo: false });
    // Outra fonte, e o período obrigatório que não está mais no campo da definição.
    expect(formularioDaExecucao(def, { ...gravada, fonte: 'atendimentos' }).completo).toBe(false);
    const outroPeriodo = { ...def, formulario: def.formulario.map((f) => (f.chave === 'periodo' ? { ...f, campo: 'marcado_em' } : f)) };
    expect(formularioDaExecucao(outroPeriodo, gravada)).toEqual({ valores: { ...VALORES, periodo: { de: null, ate: null } }, completo: false });
  });

  it('todos os relatórios fixos: os valores iniciais vão e voltam iguais (com os filtros fixos de cada um)', () => {
    for (const d of RELATORIOS_FIXOS) {
      const valores = valoresIniciaisFormulario(d, HOJE);
      expect(formularioDaExecucao(d, execucao(d, valores)), d.id).toEqual({ valores, completo: true });
    }
    // O AG08 com as três listas, uma delas com dois itens.
    const ag08 = { periodo: { de: '2026-11-01', ate: '2026-11-30' }, unidade: [UNIDADE_A, UNIDADE_B], profissional: ['00000000-0000-4000-8000-0000000000c1'], especialidade: ['225125'] };
    expect(formularioDaExecucao(AG08, execucao(AG08, ag08))).toEqual({ valores: ag08, completo: true });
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

  it('os filtros do detalhe saem descritos depois dos outros, com "No detalhe:"', () => {
    const spec = valida({
      v: 1,
      fonte: 'conferencia',
      colunas: [{ campo: 'paciente' }],
      periodo: { tipo: 'absoluto', de: '2026-03-01', ate: '2026-03-31' },
      filtros: [{ campo: 'situacao_agendamento', operador: 'diferente', valores: ['CANCELADO', 'REMARCADO'] }],
      filtrosDoDetalhe: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO'] }],
    });
    expect(descreverFiltros(spec, { hoje: HOJE })).toEqual(['Data: 01/03/2026 a 31/03/2026', 'Situação do agendamento não é Cancelado ou Remarcado', 'No detalhe: Registro é Agendamento']);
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
