import { isValidCpf, ROLE_PERMISSIONS } from '@omnisaude/shared';
import {
  catalogoPermitido,
  converterRespostaIa,
  ERROS_RELATORIO,
  LIMITES_RELATORIO,
  mascararPedido,
  MENSAGENS_IA_INDISPONIVEL,
  pedidoExecutarSchema,
  pedidoExportarSchema,
  pedidoMontarIaSchema,
  validarEspecificacao,
  type DisponibilidadeIa,
  type EspecificacaoIa,
  type EspecificacaoNormalizada,
  type FonteCatalogo,
  type PendenciaRespostaIa,
  type RespostaMontarIa,
} from '@omnisaude/shared/relatorios';
import { describe, expect, it } from 'vitest';
import { especificacaoDoEstado, estadoInicial, novoFiltro, periodoDoAtalho, type EstadoConstrutor } from '../src/components/relatorios/construtor-estado';
import {
  aberturaDoEndereco,
  alvosDaPendencia,
  anuncioDaResposta,
  anuncioDoErro,
  aplicacaoDaResposta,
  AVISO_PRIVACIDADE_TELA,
  avisoDaMascara,
  confirmarAntesDeTrocar,
  contadorDoPedido,
  corpoDaExecucao,
  ENDERECO_IA_RELATORIOS,
  erroDaIa,
  erroDoPedido,
  exemplosDePedido,
  iaAtivaNoCatalogo,
  notaDasMascaras,
  painelDaIa,
  pedidoIaRecusado,
  pedidoLongo,
  pedidoParaEnviar,
  pendenciaAberta,
  pendenciasNaTela,
  textoDasMascaras,
} from '../src/components/relatorios/ia-regras';
import { ROTULOS_ORIGEM } from '../src/components/relatorios/relatorios-regras';
import { ApiError, MENSAGEM_SEM_CONEXAO, MENSAGEM_SERVIDOR_DEMOROU } from '../src/lib/api';

/*
 * Painel "Montar com a IA" do construtor (entrega 6), nas regras puras da tela: quando aparece, o pedido (tamanho, aviso
 * da máscara, exemplos), a resposta no construtor com as pendências, a origem da execução (IA enquanto a especificação é
 * a que a IA montou, AVULSO depois de qualquer mudança) e a mensagem de cada recusa. As respostas imitam as do modelo
 * simulado (packages/ai-engine, relatorios-ia-simulado.ts), convertidas e validadas pelo contrato como a API faz. Dados
 * inventados; o CPF e o CNS são sintéticos, com os dígitos certos.
 */

const HOJE = '2026-12-13';
const PEDIDO_ID = '0d4f7b4e-8c1a-4c3e-9a51-2b7f6c9d1e23';
const CPF = '384.172.950-97';
const CNS = '702 4581 9305 6202';
const fontesGestor = catalogoPermitido([...ROLE_PERMISSIONS.GESTOR]);
const fonte = (chave: string): FonteCatalogo => {
  const f = fontesGestor.find((x) => x.chave === chave);
  if (!f) throw new Error(`fonte ${chave} fora do catálogo do gestor`);
  return f;
};
const limites = { pedidoMinimo: 5, pedido: 1000, porUsuarioPorHora: 20, porInstituicaoPorDia: 300 };
const disponibilidade = (parcial: Partial<DisponibilidadeIa>): DisponibilidadeIa => ({ disponivel: true, motivo: null, mensagem: null, limites, ...parcial });

// A especificação no formato da resposta do modelo (como o construtorIa do modelo simulado), convertida e validada como na API.
const periodo = (tipo: 'nenhum' | 'relativo', unidade: '' | 'mes' = '', de = 0, ate = 0) => ({ tipo, campo: '', unidade, de, ate, dataInicial: '', dataFinal: '' });
const filtroIa = (campo: string, operador: EspecificacaoIa['filtros'][number]['operador'], valores: string[] = []) => ({ campo, operador, valores });
const grupo = (campo: string) => ({ campo, granularidade: '' as const, exibir: [], rotulo: '', incluirVazios: false });
const total = (id: string, parcial: Partial<EspecificacaoIa['totalizadores'][number]> = {}): EspecificacaoIa['totalizadores'][number] => ({
  id,
  funcao: 'contagem',
  campo: '',
  condicoes: [],
  operacao: '',
  operandos: [],
  rotulo: '',
  casasDecimais: -1,
  ...parcial,
});
const ordem = (campo: string, direcao: 'asc' | 'desc' = 'asc') => ({ campo, direcao });
const especificacaoIa = (fonteChave: string, parcial: Partial<EspecificacaoIa>): EspecificacaoIa => ({
  fonte: fonteChave,
  modo: 'sintetico',
  colunas: [],
  filtros: [],
  filtrosDoDetalhe: [],
  periodo: periodo('nenhum'),
  agrupamentos: [],
  totalizadores: [],
  subtotais: true,
  totalGeral: true,
  ordenacao: [],
  limite: 0,
  ...parcial,
});
function normalizada(e: EspecificacaoIa): EspecificacaoNormalizada {
  const r = validarEspecificacao(converterRespostaIa(e, fontesGestor), fontesGestor, { hoje: HOJE });
  if (!r.ok) throw new Error(`especificação inválida: ${JSON.stringify(r.erros)}`);
  return r.especificacao;
}
const COLUNAS = ['data_agendada', 'hora_inicial', 'situacao', 'profissional', 'unidade_realizadora'].map((campo) => ({ campo, rotulo: '' }));

/** As especificações que o modelo simulado monta, já normalizadas (o que a API devolve em `especificacao`). */
const MONTADAS: Record<string, EspecificacaoNormalizada> = {
  mesPassado: normalizada(
    especificacaoIa('agendamentos', {
      periodo: periodo('relativo', 'mes', -1, -1),
      agrupamentos: [grupo('profissional')],
      totalizadores: [
        total('agendamentos', { rotulo: 'Agendamentos' }),
        total('faltas', { condicoes: [filtroIa('nao_compareceu', 'igual', ['true'])], rotulo: 'Faltas' }),
        total('percentual_faltas', { funcao: 'derivado', operacao: 'percentual', operandos: ['faltas', 'agendamentos'], rotulo: '% de faltas', casasDecimais: 1 }),
      ],
      ordenacao: [ordem('profissional')],
    }),
  ),
  faltas: normalizada(
    especificacaoIa('agendamentos', {
      filtros: [filtroIa('nao_compareceu', 'igual', ['true'])],
      periodo: periodo('relativo', 'mes', 0, 0),
      agrupamentos: [grupo('profissional')],
      totalizadores: [total('faltas', { rotulo: 'Faltas' })],
      ordenacao: [ordem('faltas', 'desc')],
    }),
  ),
  destino: normalizada(
    especificacaoIa('referencias', {
      periodo: periodo('relativo', 'mes', 0, 0),
      agrupamentos: [grupo('destino'), grupo('situacao')],
      totalizadores: [total('encaminhamentos', { rotulo: 'Total' })],
    }),
  ),
  cotas: normalizada(
    especificacaoIa('vagas', {
      periodo: periodo('relativo', 'mes', 0, 0),
      agrupamentos: [grupo('unidade')],
      totalizadores: [
        total('total_cotas', { funcao: 'soma', campo: 'cotas', rotulo: 'Cotas' }),
        total('total_utilizadas', { funcao: 'soma', campo: 'utilizadas', rotulo: 'Utilizadas' }),
        total('total_restante', { funcao: 'soma', campo: 'restante', rotulo: 'Restante' }),
      ],
    }),
  ),
  doutora: normalizada(especificacaoIa('agendamentos', { modo: 'analitico', colunas: COLUNAS, periodo: periodo('relativo', 'mes', 0, 0), subtotais: false, ordenacao: [ordem('data_agendada'), ordem('hora_inicial')] })),
  // O CPF do pedido volta só no valor do filtro (a API recoloca o número no lugar do [CPF_1]).
  cpf: normalizada(
    especificacaoIa('agendamentos', {
      modo: 'analitico',
      colunas: COLUNAS,
      filtros: [filtroIa('paciente_cpf', 'igual', [CPF.replace(/\D/g, '')])],
      periodo: periodo('relativo', 'mes', -11, 0),
      subtotais: false,
      ordenacao: [ordem('data_agendada'), ordem('hora_inicial')],
    }),
  ),
};

const PENDENCIA_PROFISSIONAL: PendenciaRespostaIa = {
  campo: 'profissional',
  rotulo: 'Profissional',
  mensagem: 'Escolha a pessoa citada no pedido no filtro Profissional (a IA não recebe a lista de profissionais).',
};

function resposta(parcial: Partial<RespostaMontarIa>): RespostaMontarIa {
  return {
    pedidoId: PEDIDO_ID,
    situacao: 'montado',
    titulo: 'Agendamentos do mês passado por profissional',
    explicacao: 'Agendamentos do mês passado por profissional, com as faltas lançadas e o percentual de faltas.',
    pendencias: [],
    motivo: null,
    especificacao: MONTADAS.mesPassado!,
    avisos: [],
    mascaras: { cpf: 0, cns: 0, telefone: 0, email: 0 },
    pedidoEnviado: 'agendamentos do mês passado por profissional, com as faltas',
    tentativas: 1,
    modelo: 'fake',
    ...parcial,
  };
}

/** A resposta no construtor e a especificação que o construtor monta dela (a ida e a volta da tela). */
function aplicada(r: RespostaMontarIa) {
  const a = aplicacaoDaResposta(r, fontesGestor);
  if (!a) throw new Error('a resposta não montou');
  return { ...a, fonte: fonte(a.estado.fonte), especificacaoDaTela: (e: EstadoConstrutor = a.estado) => especificacaoDoEstado(e, fonte(e.fonte)) };
}

describe('disponibilidade do painel', () => {
  it('pelo catálogo: some sem permissão e com a IA desligada; sem provedor, aparece desativado com a mensagem', () => {
    expect(painelDaIa(disponibilidade({}))).toEqual({ visivel: true, ativo: true, mensagem: null });
    expect(painelDaIa(disponibilidade({ disponivel: false, motivo: 'SEM_PERMISSAO', mensagem: MENSAGENS_IA_INDISPONIVEL.SEM_PERMISSAO }))).toEqual({ visivel: false });
    expect(painelDaIa(disponibilidade({ disponivel: false, motivo: 'DESLIGADA', mensagem: MENSAGENS_IA_INDISPONIVEL.DESLIGADA }))).toEqual({ visivel: false });
    expect(painelDaIa(disponibilidade({ disponivel: false, motivo: 'SEM_PROVEDOR', mensagem: MENSAGENS_IA_INDISPONIVEL.SEM_PROVEDOR }))).toEqual({
      visivel: true,
      ativo: false,
      mensagem: 'A IA de relatórios não está configurada neste servidor. Monte o relatório pelos campos.',
    });
    // Sem a mensagem da API, a do contrato.
    expect(painelDaIa(disponibilidade({ disponivel: false, motivo: 'SEM_PROVEDOR', mensagem: null }))).toMatchObject({ mensagem: MENSAGENS_IA_INDISPONIVEL.SEM_PROVEDOR });
    // O catálogo da API de antes da entrega 6 (sem `ia`) esconde o painel.
    expect(painelDaIa(undefined)).toEqual({ visivel: false });
    expect(painelDaIa(null)).toEqual({ visivel: false });
  });

  it('o atalho da lista e o endereço antigo do BI só abrem o painel com a IA ativa', () => {
    expect(iaAtivaNoCatalogo(disponibilidade({}))).toBe(true);
    for (const motivo of ['SEM_PERMISSAO', 'DESLIGADA', 'SEM_PROVEDOR'] as const) expect(iaAtivaNoCatalogo(disponibilidade({ disponivel: false, motivo })), motivo).toBe(false);
    expect(iaAtivaNoCatalogo(undefined)).toBe(false);
  });

  it('o endereço pede a aba dos personalizados e o painel da IA (o /bi leva para lá)', () => {
    expect(ENDERECO_IA_RELATORIOS).toBe('/relatorios?aba=personalizados&ia=1');
    expect(aberturaDoEndereco(ENDERECO_IA_RELATORIOS.slice(ENDERECO_IA_RELATORIOS.indexOf('?')))).toEqual({ aba: 'personalizados', ia: true });
    expect(aberturaDoEndereco('?aba=personalizados')).toEqual({ aba: 'personalizados', ia: false });
    expect(aberturaDoEndereco('?ia=1')).toEqual({ aba: 'personalizados', ia: true });
    expect(aberturaDoEndereco('')).toBeNull();
    expect(aberturaDoEndereco('?aba=relatorios')).toBeNull();
    expect(aberturaDoEndereco('?ia=0')).toBeNull();
  });
});

describe('o pedido', () => {
  it('o aviso fixo de não escrever nomes de pacientes', () => {
    expect(AVISO_PRIVACIDADE_TELA).toBe('Não escreva nomes de pacientes. CPF, CNS, telefone e e-mail são trocados por marcadores antes de ir para a IA.');
  });

  it('contador e tamanho: de 5 a 1.000 caracteres, como a API confere', () => {
    expect(contadorDoPedido('')).toBe('0 de 1.000 caracteres');
    expect(contadorDoPedido('x'.repeat(1234))).toBe('1.234 de 1.000 caracteres');
    expect(contadorDoPedido('abc', { pedidoMinimo: 5, pedido: 300 })).toBe('3 de 300 caracteres');
    expect(erroDoPedido('')).toBe('Descreva o relatório (ao menos 5 caracteres).');
    expect(erroDoPedido('   abcd   ')).toBe('Descreva o relatório (ao menos 5 caracteres).');
    expect(erroDoPedido('x'.repeat(1001))).toBe('O pedido vai até 1.000 caracteres. Encurte o texto.');
    expect(erroDoPedido('x'.repeat(1000))).toBeNull();
    expect(pedidoLongo('x'.repeat(1001))).toBe(true);
    expect(pedidoLongo('x'.repeat(1000))).toBe(false);
    // O que passa na tela passa no esquema da API (o texto colado com caractere de controle vai sem ele).
    for (const texto of ['faltas por profissional', '  agendamentos\tdo mês\npor unidade  ', 'cotas por\u000cunidade\u0000', 'x'.repeat(1000)]) {
      expect(erroDoPedido(texto), texto).toBeNull();
      expect(pedidoMontarIaSchema.safeParse({ pedido: pedidoParaEnviar(texto) }).success, texto).toBe(true);
    }
    for (const texto of ['abc', 'x'.repeat(1001)]) {
      expect(erroDoPedido(texto)).not.toBeNull();
      expect(pedidoMontarIaSchema.safeParse({ pedido: pedidoParaEnviar(texto) }).success, texto).toBe(false);
    }
    expect(pedidoParaEnviar(' a\u0000b\tc\nd\u000c ')).toBe('a b\tc\nd');
  });

  it('o aviso da máscara aparece quando o texto tem CPF, CNS, telefone ou e-mail (a mesma máscara da API)', () => {
    expect(isValidCpf(CPF)).toBe(true);
    expect(avisoDaMascara(`agendamentos do paciente de CPF ${CPF}`)).toBe('Antes de ir para a IA, serão trocados por marcadores: 1 CPF.');
    expect(avisoDaMascara(`atendimentos do CNS ${CNS}, telefone (63) 98765-4321, celular 63 99123-4567 e e-mail maria.teste@exemplo.com.br`)).toBe(
      'Antes de ir para a IA, serão trocados por marcadores: 1 CNS, 2 telefones e 1 e-mail.',
    );
    // O número colado do Word ou de um PDF (travessão, dois espaços) também: a tela avisa o que a API vai trocar.
    expect(avisoDaMascara(`agendamentos do paciente ${CPF.replace('-', '\u2013')} e do cartão SUS ${CNS.replace(/ /g, '  ')}`)).toBe('Antes de ir para a IA, serão trocados por marcadores: 1 CPF e 1 CNS.');
    // O mesmo valor duas vezes conta uma.
    expect(avisoDaMascara(`CPF ${CPF} ou ${CPF.replace(/\D/g, '')}`)).toBe('Antes de ir para a IA, serão trocados por marcadores: 1 CPF.');
    // Datas, CNES, CBO, código de agenda e quantidades não são mascarados.
    expect(avisoDaMascara('agendamentos de 01/12/2026 a 31/12/2026 do CNES 2345678, CBO 225125, agenda 10432, mais de 30 faltas')).toBeNull();
    expect(avisoDaMascara('')).toBeNull();
    // A conta é a da máscara do contrato.
    const texto = `CPF ${CPF} e CNS ${CNS}`;
    expect(mascararPedido(texto).mascaras).toEqual({ cpf: 1, cns: 1, telefone: 0, email: 0 });
    expect(textoDasMascaras({ cpf: 0, cns: 2, telefone: 1, email: 2 })).toBe('2 CNS, 1 telefone e 2 e-mails');
    expect(textoDasMascaras({ cpf: 0, cns: 0, telefone: 0, email: 0 })).toBe('');
  });

  it('C6M2V-M6: o aviso da máscara conta o que a API vai trocar: a máscara do texto como vai à API (pedidoParaEnviar), com o caractere de controle colado no número já trocado por espaço', () => {
    const daApi = (texto: string) => textoDasMascaras(mascararPedido(pedidoParaEnviar(texto)).mascaras);
    for (const texto of [
      'Agendamentos do telefone 63.\u000198765.\u00014321',
      'Agendamentos do celular 3212.\u001f3456',
      'Agendamentos do telefone 529.\u0001982.\u0001248.\u000126',
      'Agendamentos do paciente 529\u0001982\u0001248\u000126',
    ]) {
      const quais = daApi(texto);
      expect(avisoDaMascara(texto), JSON.stringify(texto)).toBe(quais ? `Antes de ir para a IA, serão trocados por marcadores: ${quais}.` : null);
    }
    // A tela não avisa o telefone que a API manda como veio ("63. 98765. 4321": o ponto seguido de espaço é o fim da
    // frase) e avisa o CPF que a API troca (o caractere de controle vira espaço e junta os grupos).
    expect(avisoDaMascara('Agendamentos do telefone 63.\u000198765.\u00014321')).toBeNull();
    expect(avisoDaMascara('Agendamentos do paciente 529\u0001982\u0001248\u000126')).toBe('Antes de ir para a IA, serão trocados por marcadores: 1 CPF.');
  });

  it('depois da resposta, o que foi trocado (as máscaras da resposta)', () => {
    expect(notaDasMascaras({ cpf: 1, cns: 0, telefone: 0, email: 0 })).toBe('Trocados por marcadores antes de ir para a IA: 1 CPF.');
    expect(notaDasMascaras({ cpf: 2, cns: 0, telefone: 1, email: 0 })).toBe('Trocados por marcadores antes de ir para a IA: 2 CPFs e 1 telefone.');
    expect(notaDasMascaras({ cpf: 0, cns: 0, telefone: 0, email: 0 })).toBeNull();
  });

  it('os exemplos: só os das fontes do papel, com o nome da fonte do catálogo, até quatro', () => {
    const gestor = exemplosDePedido(fontesGestor);
    expect(gestor).toHaveLength(4);
    expect(gestor[0]).toBe('Agendamentos do mês passado por profissional, com as faltas');
    expect(gestor[1]).toBe(`${fonte('referencias').rotulo} deste mês por destino e situação`);
    expect(gestor).toContain('Cotas, utilizadas e restante de cada unidade neste mês');
    expect(gestor).toContain(`${fonte('atendimentos').rotulo} com acadêmico pela situação da revisão do preceptor`);
    // Sem as outras fontes, o exemplo das faltas entra.
    expect(exemplosDePedido([fonte('agendamentos')])).toEqual(['Agendamentos do mês passado por profissional, com as faltas', 'Faltas deste mês por profissional, das mais para as menos']);
    expect(exemplosDePedido([])).toEqual([]);
    // Nenhum exemplo leva nome de pessoa nem dado mascarado, e todos cabem no pedido.
    for (const e of gestor) {
      expect(avisoDaMascara(e), e).toBeNull();
      expect(erroDoPedido(e), e).toBeNull();
      expect(e).not.toMatch(/\b(dra?\.|doutora?)\s/i);
    }
  });
});

describe('a resposta no construtor', () => {
  it('"montado" preenche o construtor com a especificação e o título sugerido, e guarda a especificação da IA sem transformar', () => {
    const r = resposta({});
    const a = aplicada(r);
    expect(a.estado.fonte).toBe('agendamentos');
    expect(a.estado.titulo).toBe('Agendamentos do mês passado por profissional');
    expect(a.estado.modo).toBe('sintetico');
    expect(a.estado.agrupamentos.map((g) => g.campo)).toEqual(['profissional']);
    expect(a.estado.totalizadores.map((t) => t.id)).toEqual(['agendamentos', 'faltas', 'percentual_faltas']);
    expect(a.estado.periodo).toMatchObject({ tipo: 'relativo', unidade: 'mes', de: -1, ate: -1 });
    expect(a.vinculo.pedidoId).toBe(PEDIDO_ID);
    expect(a.vinculo.especificacao).toBe(r.especificacao);
    expect(a.pendencias).toEqual([]);
  });

  it('a ida e a volta da tela não mudam nenhuma das especificações do modelo simulado: a execução sai com a origem IA', () => {
    for (const [nome, especificacao] of Object.entries(MONTADAS)) {
      const r = resposta({ especificacao, titulo: nome });
      const a = aplicada(r);
      const corpo = corpoDaExecucao(a.vinculo, a.especificacaoDaTela());
      expect(corpo.origem, nome).toBe('IA');
      // Vai a especificação recebida, o mesmo objeto (a API confere o hash da montada).
      expect(corpo.especificacao, nome).toBe(especificacao);
      expect(corpo.origem === 'IA' && corpo.pedidoIa, nome).toBe(PEDIDO_ID);
    }
  });

  it('o título: o sugerido até o limite, ou o nome da fonte', () => {
    expect(aplicada(resposta({ titulo: 'x'.repeat(300) })).estado.titulo).toHaveLength(LIMITES_RELATORIO.titulo);
    expect(aplicada(resposta({ titulo: '  ' })).estado.titulo).toBe(fonte('agendamentos').rotulo);
  });

  it('fora do escopo e esclarecer não mexem no construtor', () => {
    expect(aplicacaoDaResposta(resposta({ situacao: 'fora_do_escopo', especificacao: null, motivo: 'Esse pedido não cabe nos relatórios.' }), fontesGestor)).toBeNull();
    expect(aplicacaoDaResposta(resposta({ situacao: 'esclarecer', especificacao: null, motivo: 'Quais dados você quer ver?' }), fontesGestor)).toBeNull();
  });

  it('com mudanças da pessoa no construtor, pergunta antes de trocar; o que a IA montou e ninguém mexeu troca direto', () => {
    const estado = estadoInicial(fonte('agendamentos'));
    expect(confirmarAntesDeTrocar(null, new Set())).toBe(false);
    expect(confirmarAntesDeTrocar(estado, new Set())).toBe(false);
    expect(confirmarAntesDeTrocar(estado, new Set(['periodo']))).toBe(true);
    expect(confirmarAntesDeTrocar(estado, new Set([`filtro:f1`]))).toBe(true);
  });
});

describe('a origem da execução: IA enquanto a especificação é a montada, AVULSO depois de qualquer mudança', () => {
  const r = resposta({});
  const a = aplicada(r);

  it('sem mudança, IA com o pedido; o título não conta', () => {
    expect(corpoDaExecucao(a.vinculo, a.especificacaoDaTela())).toEqual({ especificacao: r.especificacao, origem: 'IA', pedidoIa: PEDIDO_ID });
    expect(corpoDaExecucao(a.vinculo, a.especificacaoDaTela({ ...a.estado, titulo: 'Outro título' })).origem).toBe('IA');
  });

  it('qualquer mudança na especificação volta para AVULSO, com a especificação do construtor e sem o pedido', () => {
    const mudancas: Record<string, EstadoConstrutor> = {
      periodo: { ...a.estado, periodo: periodoDoAtalho('este_mes', a.estado.periodo.campo)! },
      filtro: { ...a.estado, filtros: [{ ...novoFiltro(fonte('agendamentos').campos.find((c) => c.chave === 'nao_compareceu')!), valores: ['true'] }] },
      modo: { ...a.estado, modo: 'analitico' },
      grupo: { ...a.estado, agrupamentos: [] },
      total: { ...a.estado, totalizadores: a.estado.totalizadores.slice(0, 1) },
      rotuloDoTotal: { ...a.estado, totalizadores: a.estado.totalizadores.map((t, i) => (i === 0 ? { ...t, rotulo: 'Marcados' } : t)) },
      ordem: { ...a.estado, ordenacao: [] },
      limite: { ...a.estado, limite: '10' },
      totalGeral: { ...a.estado, totalGeral: false },
    };
    for (const [nome, estado] of Object.entries(mudancas)) {
      const especificacao = a.especificacaoDaTela(estado);
      const corpo = corpoDaExecucao(a.vinculo, especificacao);
      expect(corpo, nome).toEqual({ especificacao, origem: 'AVULSO' });
      expect(corpo, nome).not.toHaveProperty('pedidoIa');
    }
  });

  it('desfeita a mudança, a especificação volta a ser a montada (a API confere a mesma conta)', () => {
    const mudado = { ...a.estado, limite: '10' };
    expect(corpoDaExecucao(a.vinculo, a.especificacaoDaTela(mudado)).origem).toBe('AVULSO');
    expect(corpoDaExecucao(a.vinculo, a.especificacaoDaTela({ ...mudado, limite: '' })).origem).toBe('IA');
  });

  it('sem vínculo (construtor montado à mão, cópia, histórico ou a API recusou o pedido), AVULSO', () => {
    const especificacao = a.especificacaoDaTela();
    expect(corpoDaExecucao(null, especificacao)).toEqual({ especificacao, origem: 'AVULSO' });
    expect(corpoDaExecucao(undefined, especificacao).origem).toBe('AVULSO');
  });

  it('os corpos passam nos esquemas da execução e da exportação (a origem IA vai só com o pedido)', () => {
    const ia = corpoDaExecucao(a.vinculo, a.especificacaoDaTela());
    const avulso = corpoDaExecucao(null, a.especificacaoDaTela());
    for (const corpo of [ia, avulso]) {
      expect(pedidoExecutarSchema.safeParse({ ...corpo, pagina: 1, titulo: 'Agendamentos' }).success).toBe(true);
      expect(pedidoExportarSchema.safeParse({ ...corpo, formato: 'xlsx', titulo: 'Agendamentos' }).success).toBe(true);
    }
    expect(pedidoExecutarSchema.safeParse({ ...ia, pedidoIa: undefined, pagina: 1 }).success).toBe(false);
  });

  it('a recusa do pedido à IA (400 PEDIDO_IA_INVALIDO) manda repetir como AVULSO; as outras recusas, não', () => {
    expect(pedidoIaRecusado(new ApiError(400, ERROS_RELATORIO.PEDIDO_IA_INVALIDO.mensagem, 'PEDIDO_IA_INVALIDO', { motivo: 'ESPECIFICACAO_DIFERENTE' }))).toBe(true);
    expect(pedidoIaRecusado(new ApiError(400, ERROS_RELATORIO.PEDIDO_IA_INVALIDO.mensagem, 'PEDIDO_IA_INVALIDO', { motivo: 'NAO_ENCONTRADO' }))).toBe(true);
    expect(pedidoIaRecusado(new ApiError(400, 'Dados inválidos', 'VALIDACAO'))).toBe(false);
    expect(pedidoIaRecusado(new ApiError(422, ERROS_RELATORIO.LINHAS_DEMAIS.mensagem, 'LINHAS_DEMAIS'))).toBe(false);
    expect(pedidoIaRecusado(new Error('rede'))).toBe(false);
  });

  it('o histórico chama a origem IA de "Montado com a IA"', () => {
    expect(ROTULOS_ORIGEM.IA).toBe('Montado com a IA');
    expect(ROTULOS_ORIGEM.AVULSO).toBe('Construtor');
  });
});

describe('as pendências no lugar delas no construtor', () => {
  const r = resposta({ especificacao: MONTADAS.doutora!, titulo: 'Agendamentos do mês', pendencias: [PENDENCIA_PROFISSIONAL] });
  const a = aplicada(r);
  const profissional = a.fonte.campos.find((c) => c.chave === 'profissional')!;

  it('a pessoa citada pelo nome: o filtro Profissional a adicionar, destacado no cartão Filtros', () => {
    expect(a.pendencias).toEqual([PENDENCIA_PROFISSIONAL]);
    const [p] = pendenciasNaTela(a.pendencias, a.estado, a.fonte);
    expect(p).toMatchObject({ campo: 'profissional', rotulo: 'Profissional', mensagem: PENDENCIA_PROFISSIONAL.mensagem, lugar: { tipo: 'novo_filtro', campo: { chave: 'profissional' } } });
    expect(pendenciaAberta(p!)).toBe(true);
    expect(alvosDaPendencia(p!)).toEqual(['construtor-pendencias']);
    // A especificação continua a montada: a pendência não muda nada sozinha.
    expect(corpoDaExecucao(a.vinculo, a.especificacaoDaTela()).origem).toBe('IA');
  });

  it('com o filtro adicionado, o destaque vai para a linha dele até ter valor; escolher a pessoa resolve (e a origem vira AVULSO)', () => {
    const vazio = novoFiltro(profissional);
    const comFiltro = { ...a.estado, filtros: [vazio] };
    const [p] = pendenciasNaTela(a.pendencias, comFiltro, a.fonte);
    expect(p!.lugar).toEqual({ tipo: 'filtro', uid: vazio.uid, resolvida: false });
    expect(pendenciaAberta(p!)).toBe(true);
    expect(alvosDaPendencia(p!)).toEqual([`filtro-${vazio.uid}-valor-0`, `filtro-${vazio.uid}-campo`]);
    const escolhido = { ...a.estado, filtros: [{ ...vazio, valores: ['3c1f2a9e-5b7d-4e8f-9a0b-1c2d3e4f5a6b'] }] };
    const [resolvida] = pendenciasNaTela(a.pendencias, escolhido, a.fonte);
    expect(resolvida!.lugar).toMatchObject({ tipo: 'filtro', resolvida: true });
    expect(pendenciaAberta(resolvida!)).toBe(false);
    expect(corpoDaExecucao(a.vinculo, a.especificacaoDaTela(escolhido)).origem).toBe('AVULSO');
    // A condição sem valor (vazio, não vazio) já resolve.
    const naoVazio = { ...a.estado, filtros: [{ ...vazio, operador: 'nao_vazio' as const, valores: [] }] };
    expect(pendenciasNaTela(a.pendencias, naoVazio, a.fonte)[0]!.lugar).toMatchObject({ tipo: 'filtro', resolvida: true });
  });

  it('sem campo, ou com um campo que não filtra nesta fonte, a pendência fica só na lista do painel', () => {
    const outras: PendenciaRespostaIa[] = [
      { campo: '', rotulo: '', mensagem: 'Confira o período: o pedido fala de "semana que vem".' },
      { campo: 'campo_que_nao_existe', rotulo: '', mensagem: 'Escolha o campo.' },
    ];
    const lista = pendenciasNaTela(outras, a.estado, a.fonte);
    expect(lista.map((p) => p.lugar.tipo)).toEqual(['geral', 'geral']);
    expect(lista.map((p) => alvosDaPendencia(p))).toEqual([[], []]);
    expect(lista.every(pendenciaAberta)).toBe(true);
    // O rótulo vem do catálogo quando a resposta não traz.
    expect(pendenciasNaTela([{ ...PENDENCIA_PROFISSIONAL, rotulo: '' }], a.estado, a.fonte)[0]!.rotulo).toBe(profissional.rotulo);
    // Sem fonte (o construtor ainda vazio), também só na lista.
    expect(pendenciasNaTela([PENDENCIA_PROFISSIONAL], null, undefined)[0]!.lugar).toEqual({ tipo: 'geral' });
  });
});

describe('mensagens das recusas de POST /relatorios/ia/montar', () => {
  const api = (status: number, codigo: keyof typeof ERROS_RELATORIO | 'VALIDACAO' | 'PROIBIDO' | null, detalhes?: unknown, mensagem?: string) =>
    new ApiError(status, mensagem ?? (codigo && codigo in ERROS_RELATORIO ? ERROS_RELATORIO[codigo as keyof typeof ERROS_RELATORIO].mensagem : 'Erro'), codigo ?? undefined, detalhes);

  it('desligada e sem provedor: montar à mão', () => {
    expect(erroDaIa(api(403, 'IA_DESATIVADA'))).toEqual({
      codigo: 'IA_DESATIVADA',
      titulo: 'A IA de relatórios está desligada',
      mensagem: 'A IA de relatórios está desligada nesta instituição. Monte o relatório pelos campos.',
      erros: [],
      acao: 'manual',
    });
    expect(erroDaIa(api(503, 'IA_INDISPONIVEL', { motivo: 'SEM_PROVEDOR' }, MENSAGENS_IA_INDISPONIVEL.SEM_PROVEDOR))).toMatchObject({
      titulo: 'A IA de relatórios não está configurada',
      mensagem: MENSAGENS_IA_INDISPONIVEL.SEM_PROVEDOR,
      acao: 'manual',
    });
  });

  it('provedor fora e demora: tentar de novo', () => {
    expect(erroDaIa(api(503, 'IA_INDISPONIVEL', { motivo: 'PROVEDOR', pedidoId: PEDIDO_ID }))).toMatchObject({
      titulo: 'A IA está fora do ar',
      mensagem: 'A IA de relatórios está indisponível no momento. Tente de novo em instantes.',
      acao: 'tentar',
    });
    expect(erroDaIa(api(503, 'IA_DEMOROU', { pedidoId: PEDIDO_ID }))).toMatchObject({ titulo: 'A IA demorou demais', mensagem: 'A IA demorou demais para responder. Tente de novo em instantes.', acao: 'tentar' });
    // A borda (proxy, Cloudflare) cortou antes da API responder.
    expect(erroDaIa(new ApiError(524, MENSAGEM_SERVIDOR_DEMOROU))).toMatchObject({ titulo: 'A IA demorou demais', mensagem: MENSAGEM_SERVIDOR_DEMOROU, acao: 'tentar' });
    expect(erroDaIa(new ApiError(0, MENSAGEM_SEM_CONEXAO))).toMatchObject({ mensagem: MENSAGEM_SEM_CONEXAO, acao: 'tentar' });
  });

  it('limite: a mensagem da API diz quando tentar de novo; sem ela, a tela monta pelos detalhes, no fuso da instituição', () => {
    const daApi = 'Você chegou ao limite de 20 pedidos à IA por hora. Tente de novo às 14:35.';
    expect(erroDaIa(api(429, 'LIMITE_IA', { limite: 'usuario', maximo: 20, tenteDeNovoEm: '2026-12-13T17:35:00.000Z', segundos: 600 }, daApi))).toMatchObject({
      titulo: 'Limite de pedidos à IA',
      mensagem: daApi,
      acao: 'manual',
    });
    expect(erroDaIa(api(429, 'LIMITE_IA', { limite: 'usuario', maximo: 20, tenteDeNovoEm: '2026-12-13T17:35:00.000Z' }), { fuso: 'America/Araguaina' }).mensagem).toBe(daApi);
    expect(erroDaIa(api(429, 'LIMITE_IA', { limite: 'instituicao', maximo: 300, tenteDeNovoEm: '2026-12-14T03:00:00.000Z' })).mensagem).toBe(
      'A instituição chegou ao limite de 300 pedidos à IA por dia. Tente de novo amanhã.',
    );
    expect(erroDaIa(api(429, 'LIMITE_IA')).mensagem).toBe('Você chegou ao limite de 20 pedidos à IA por hora. Tente de novo mais tarde.');
  });

  it('recusa: reescrever o pedido; não montou: os erros da última tentativa e montar à mão', () => {
    expect(erroDaIa(api(422, 'IA_RECUSOU', { pedidoId: PEDIDO_ID }))).toMatchObject({
      titulo: 'A IA não atendeu a esse pedido',
      mensagem: 'A IA não pôde atender a esse pedido. Descreva só o relatório que você quer: os dados, os filtros e o período.',
      acao: null,
    });
    const erros = [
      { codigo: 'CAMPO_DESCONHECIDO', caminho: 'especificacao.totalizadores.0.campo', mensagem: 'Campo desconhecido: cotas_totais.' },
      { codigo: 'CAMPO_DESCONHECIDO', caminho: 'especificacao.totalizadores.0.campo', mensagem: 'Campo desconhecido: cotas_totais.' },
      { codigo: 'OPERADOR_INVALIDO', caminho: 'especificacao.filtros.0.operador', mensagem: 'O operador não vale para este campo.' },
      { lixo: true },
    ];
    expect(erroDaIa(api(422, 'IA_NAO_MONTOU', { pedidoId: PEDIDO_ID, tentativas: 3, erros }))).toEqual({
      codigo: 'IA_NAO_MONTOU',
      titulo: 'A IA não conseguiu montar o relatório',
      mensagem: 'A IA não conseguiu montar um relatório válido com esse pedido. Reformule o pedido ou monte pelos campos.',
      erros: ['Campo desconhecido: cotas_totais.', 'O operador não vale para este campo.'],
      acao: 'manual',
    });
  });

  it('pedido inválido, sem permissão, módulo desligado e o resto', () => {
    expect(erroDaIa(api(400, 'VALIDACAO', [{ path: 'pedido', message: 'Descreva o relatório (ao menos 5 caracteres).' }], 'Dados inválidos'))).toMatchObject({
      titulo: 'Confira o pedido',
      mensagem: 'Descreva o relatório (ao menos 5 caracteres).',
      acao: null,
    });
    expect(erroDaIa(api(403, 'PROIBIDO', undefined, 'O papel RECEPCAO não tem permissão para esta ação')).mensagem).toBe(MENSAGENS_IA_INDISPONIVEL.SEM_PERMISSAO);
    expect(erroDaIa(new ApiError(403, 'Módulo desligado', 'MODULO_DESLIGADO')).mensagem).toBe('O módulo Relatórios está desligado nesta instituição. Fale com a administração do sistema.');
    expect(erroDaIa(new ApiError(500, 'Erro interno'))).toMatchObject({ titulo: 'Não foi possível montar com a IA', mensagem: 'Erro interno', acao: 'tentar' });
    expect(erroDaIa(new Error('Falhou'))).toMatchObject({ mensagem: 'Falhou', acao: 'tentar' });
    expect(anuncioDoErro(erroDaIa(api(503, 'IA_DEMOROU')))).toBe('A IA demorou demais. A IA demorou demais para responder. Tente de novo em instantes.');
  });
});

describe('o que a região viva anuncia', () => {
  it('a resposta: montou e preencheu (com as pendências), espera a confirmação, fora do escopo ou esclarecer', () => {
    expect(anuncioDaResposta(resposta({ titulo: 'Faltas por profissional' }), true)).toBe('A IA montou o relatório "Faltas por profissional" e preencheu o construtor. Confira os campos e gere a prévia.');
    expect(anuncioDaResposta(resposta({ titulo: 'Agendamentos do mês', pendencias: [PENDENCIA_PROFISSIONAL] }), true)).toBe(
      'A IA montou o relatório "Agendamentos do mês" e preencheu o construtor. Falta 1 item para você decidir. Confira os campos e gere a prévia.',
    );
    expect(anuncioDaResposta(resposta({ titulo: 'X', pendencias: [PENDENCIA_PROFISSIONAL, PENDENCIA_PROFISSIONAL] }), true)).toContain('Faltam 2 itens para você decidir.');
    expect(anuncioDaResposta(resposta({ titulo: 'X' }), false)).toBe('A IA montou o relatório "X". O construtor tem mudanças: escolha se quer substituir.');
    expect(anuncioDaResposta(resposta({ situacao: 'fora_do_escopo', especificacao: null, motivo: 'Esse pedido não cabe nos relatórios.' }), false)).toBe(
      'Esse pedido não dá para montar. Esse pedido não cabe nos relatórios.',
    );
    expect(anuncioDaResposta(resposta({ situacao: 'esclarecer', especificacao: null, motivo: 'Quais dados você quer ver?' }), false)).toBe('A IA precisa de mais detalhes. Quais dados você quer ver?');
  });
});
