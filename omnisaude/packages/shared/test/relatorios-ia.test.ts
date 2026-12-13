import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { cnsFromBase, completeCpf } from '../src/documents';
import {
  caminhoNaRespostaIa,
  catalogoPermitido,
  converterRespostaIa,
  ERROS_RELATORIO,
  LIMITES_RELATORIO,
  marcadoresDoTexto,
  mascararPedido,
  pedidoExecutarSchema,
  pedidoExportarSchema,
  pedidoMontarIaSchema,
  recolocarValores,
  respostaIaSchema,
  retirarMarcadores,
  ROTAS_RELATORIOS,
  validarEspecificacao,
  type EspecificacaoIa,
  type EspecificacaoRelatorio,
  type FonteCatalogo,
  type RespostaIa,
} from '../src/relatorios';
import { ROLE_PERMISSIONS } from '../src/roles';

/**
 * Contrato da IA que monta a especificação (entrega 6): a máscara do pedido e os casos de borda (o que não pode virar
 * marcador), a volta dos valores só nos filtros, o formato da resposta do modelo (todas as propriedades, null só em
 * motivo e especificacao) e a conversão para a v1. Dados sintéticos (CPF e CNS gerados com dígitos válidos).
 */

const CPF = completeCpf('529982247');
const CPF_2 = completeCpf('123456789');
const CNS = cnsFromBase('16485987320');
const cpfFormatado = (c: string) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
const GESTOR = catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: { regulacao: true } });
const HOJE = '2026-12-13';

/** A especificação no formato da resposta, com os vazios preenchidos. */
function especificacaoIa(parcial: Partial<EspecificacaoIa> & Pick<EspecificacaoIa, 'fonte'>): EspecificacaoIa {
  return {
    modo: 'analitico',
    colunas: [],
    filtros: [],
    filtrosDoDetalhe: [],
    periodo: { tipo: 'nenhum', campo: '', unidade: '', de: 0, ate: 0, dataInicial: '', dataFinal: '' },
    agrupamentos: [],
    totalizadores: [],
    subtotais: false,
    totalGeral: false,
    ordenacao: [],
    limite: 0,
    ...parcial,
  };
}

describe('máscara do pedido (mascararPedido)', () => {
  it('troca CPF formatado e só com dígitos pelo mesmo marcador, e guarda os dígitos no servidor', () => {
    const r = mascararPedido(`agendamentos do CPF ${cpfFormatado(CPF)} e de novo ${CPF}, e o ${cpfFormatado(CPF_2)}`);
    expect(r.texto).toBe('agendamentos do CPF [CPF_1] e de novo [CPF_1], e o [CPF_2]');
    expect(r.substituicoes).toEqual([
      { marcador: '[CPF_1]', tipo: 'cpf', valor: CPF },
      { marcador: '[CPF_2]', tipo: 'cpf', valor: CPF_2 },
    ]);
    expect(r.mascaras).toEqual({ cpf: 2, cns: 0, telefone: 0, email: 0 });
  });

  it('mascara o CPF formatado mesmo com dígito verificador errado, e o de 11 dígitos que não é celular', () => {
    expect(mascararPedido('cpf 123.456.789-00 digitado errado').texto).toBe('cpf [CPF_1] digitado errado');
    expect(mascararPedido('o número 12345678901 sem rótulo').texto).toBe('o número [CPF_1] sem rótulo');
  });

  it('troca o CNS formatado, só com dígitos e depois de "cartão do SUS"', () => {
    const formatado = `${CNS.slice(0, 3)} ${CNS.slice(3, 7)} ${CNS.slice(7, 11)} ${CNS.slice(11)}`;
    const r = mascararPedido(`atendimentos do CNS ${formatado}, cartão do SUS ${CNS} e ${CNS}`);
    expect(r.texto).toBe('atendimentos do CNS [CNS_1], cartão do SUS [CNS_1] e [CNS_1]');
    expect(r.substituicoes).toEqual([{ marcador: '[CNS_1]', tipo: 'cns', valor: CNS }]);
    expect(r.mascaras.cns).toBe(1);
  });

  it('troca o telefone em cada forma, com e sem o código do país, pelo mesmo marcador, numerado pela ordem no texto', () => {
    const r = mascararPedido('celular (63) 98765-4321, 63 98765-4321, +55 63 98765-4321 ou 63987654321; whatsapp 5563987654321');
    expect(r.texto).toBe('celular [TELEFONE_1], [TELEFONE_1], [TELEFONE_1] ou [TELEFONE_1]; whatsapp [TELEFONE_1]');
    expect(r.substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '63987654321' }]);
    const fixo = mascararPedido('fone: 3212-3456, tel 3212 3457 e o celular 98765-4321');
    expect(fixo.texto).toBe('fone: [TELEFONE_1], tel [TELEFONE_2] e o celular [TELEFONE_3]');
    expect(fixo.substituicoes.map((s) => s.valor)).toEqual(['32123456', '32123457', '987654321']);
  });

  it('troca o e-mail', () => {
    const r = mascararPedido('pacientes com o e-mail maria.souza+teste@exemplo.com.br cadastrado');
    expect(r.texto).toBe('pacientes com o e-mail [EMAIL_1] cadastrado');
    expect(r.substituicoes).toEqual([{ marcador: '[EMAIL_1]', tipo: 'email', valor: 'maria.souza+teste@exemplo.com.br' }]);
  });

  it('não mexe em data, hora, quantidade, idade, código de agenda, CBO, CID, CNES, SIGTAP, CEP, dinheiro, CNPJ nem intervalo de anos', () => {
    const textos = [
      'atendimentos de 01/03/2026 a 31/03/2026, de 2026-03-01 a 2026-03-31, às 08:30 e às 14h',
      'mais de 100 atendimentos, 1.000 vagas, 10 mil pessoas, os 10 que mais faltaram, últimos 30 dias, 12 meses',
      'pacientes maiores de 60 anos e menores de 2 anos, nascidos em 1950',
      'agendas 9001 a 9010, a agenda 9001-9010, a 10002 e o agendamento 100001 e o 55501',
      'anos 2025-2026, CBO 225125, CID J45.9 e Z00.0, CNES 2345678, procedimento 0301010072',
      'CEP 77000-000, R$ 1.234,56, CNPJ 12.345.678/0001-90, versão 1.2.3, 20% de faltas',
    ];
    for (const t of textos) {
      const r = mascararPedido(t);
      expect(r.texto, t).toBe(t);
      expect(r.substituicoes, t).toEqual([]);
    }
  });

  it('o texto que já parece marcador vira parênteses e não se confunde com os de verdade', () => {
    const r = mascararPedido(`pedido com [CPF_1] e [cns_2] escritos à mão e o CPF ${CPF}`);
    expect(r.texto).toBe('pedido com (CPF_1) e (cns_2) escritos à mão e o CPF [CPF_1]');
    expect(r.substituicoes).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: CPF }]);
  });

  it('nenhum número de documento sobra no texto mascarado', () => {
    const r = mascararPedido(`CPF ${cpfFormatado(CPF)}, CNS ${CNS}, telefone (63) 98765-4321, e-mail fulano@exemplo.com`);
    for (const valor of [CPF, CNS, '98765', '4321', 'fulano@exemplo.com']) expect(r.texto).not.toContain(valor);
    expect(r.mascaras).toEqual({ cpf: 1, cns: 1, telefone: 1, email: 1 });
    expect(marcadoresDoTexto(r.texto)).toEqual(['[CPF_1]', '[CNS_1]', '[TELEFONE_1]', '[EMAIL_1]']);
  });

  it('CPF, CNS e telefone escritos de qualquer jeito (espaço, ponto, hífen, barra, nono dígito separado, DDD, +55, 0 da discagem, fixo) viram marcador', () => {
    // As formas que passavam sem máscara (verificação de segurança e de qualidade da entrega 6).
    const casos: [texto: string, tipo: 'cpf' | 'cns' | 'telefone', valores: string[]][] = [
      [`CPF ${CPF.slice(0, 3)} ${CPF.slice(3, 6)} ${CPF.slice(6, 9)} ${CPF.slice(9)}`, 'cpf', [CPF]],
      [`paciente ${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}.${CPF.slice(9)}`, 'cpf', [CPF]],
      [`paciente ${CPF.slice(0, 3)}-${CPF.slice(3, 6)}-${CPF.slice(6, 9)}-${CPF.slice(9)}`, 'cpf', [CPF]],
      [`paciente ${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}/${CPF.slice(9)}`, 'cpf', [CPF]],
      [`paciente ${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6)}`, 'cpf', [CPF]],
      [`cartão ${CNS.slice(0, 3)}-${CNS.slice(3, 7)}-${CNS.slice(7, 11)}-${CNS.slice(11)}`, 'cns', [CNS]],
      [`cartão ${CNS.slice(0, 4)} ${CNS.slice(4, 8)} ${CNS.slice(8, 12)} ${CNS.slice(12)}`, 'cns', [CNS]],
      [`carteirinha ${CNS.slice(0, 5)} ${CNS.slice(5, 10)} ${CNS.slice(10)}`, 'cns', [CNS]],
      [`paciente ${CNS.slice(0, 4)} ${CNS.slice(4, 8)} ${CNS.slice(8, 12)} ${CNS.slice(12)}`, 'cns', [CNS]],
      ['atende no 63 9 8765-4321', 'telefone', ['63987654321']],
      ['número 63-98765-4321 ou 63.98765.4321', 'telefone', ['63987654321']],
      ['número 9 8765-4321, 98765 4321 ou 987654321', 'telefone', ['987654321']],
      ['número 063987654321', 'telefone', ['63987654321']],
      ['fixo 63 3212-3456, 6332123456 ou +55 63 3212-3456', 'telefone', ['6332123456']],
      ['fixo 3212-3456', 'telefone', ['32123456']],
      ['tel: 3212-3456 - 3212-3457', 'telefone', ['32123456', '32123457']],
      ['Agendamentos do paciente com telefone fixo 63 3312-0000 neste ano', 'telefone', ['6333120000']],
      ['Telefone residencial 63 3312-0000 e telefone de recado 63 3312-0000', 'telefone', ['6333120000']],
      ['Remarcações deste mês do paciente 63 3312-0000', 'telefone', ['6333120000']],
      ['Agendamentos do paciente 6333120000 neste mês', 'telefone', ['6333120000']],
      ['Agendamentos deste mês do número 63 9 9123-4567', 'telefone', ['63991234567']],
      ['Agendamentos do paciente 9 9123-4567 neste ano', 'telefone', ['991234567']],
      ['Agendamentos do paciente de celular reserva 99123 4567', 'telefone', ['991234567']],
    ];
    for (const [texto, tipo, valores] of casos) {
      const r = mascararPedido(texto);
      expect(
        r.substituicoes.map((s) => [s.tipo, s.valor]),
        texto,
      ).toEqual(valores.map((v) => [tipo, v]));
      // Nenhum pedaço do número fica no texto (os dígitos que sobram são os dos marcadores).
      expect(r.texto.replace(/\[(?:CPF|CNS|TELEFONE)_\d+\]/g, ''), texto).not.toMatch(/\d{2}/);
    }
    // O CPF seguido do ano: o CPF vira marcador, o ano fica.
    expect(mascararPedido(`CPF ${CPF.slice(0, 3)} ${CPF.slice(3, 6)} ${CPF.slice(6, 9)} ${CPF.slice(9)} 2026`).texto).toBe('CPF [CPF_1] 2026');
  });

  it('o código de 11 dígitos depois de "código", "protocolo" ou "prontuário" fica como veio (só o CPF ou o CNS válido vira marcador)', () => {
    for (const t of ['encaminhamentos com código externo 20261234567', 'agendamentos do código 12345678901 do sistema anterior', 'protocolo 20261213000', 'prontuário nº 12345678901']) {
      const r = mascararPedido(t);
      expect(r.texto, t).toBe(t);
      expect(r.substituicoes, t).toEqual([]);
    }
    expect(mascararPedido(`código ${CPF}`).texto).toBe('código [CPF_1]');
    expect(mascararPedido(`código ${CNS}`).texto).toBe('código [CNS_1]');
    // Sem o rótulo, os 11 dígitos continuam saindo como CPF (na dúvida, mascara).
    expect(mascararPedido('o 20261234567 do sistema anterior').texto).toBe('o [CPF_1] do sistema anterior');
  });

  it('o e-mail com acento sai inteiro', () => {
    const r = mascararPedido('pacientes com o e-mail maria.joão@exemplo.com');
    expect(r.texto).toBe('pacientes com o e-mail [EMAIL_1]');
    expect(r.substituicoes).toEqual([{ marcador: '[EMAIL_1]', tipo: 'email', valor: 'maria.joão@exemplo.com' }]);
  });

  it('número separado por espaço, ponto ou barra que não é documento nem telefone continua como veio', () => {
    const textos = [
      'agendas 101 102 103 104, 11 12 13 14 15 16 e 1 2 3 4 5 6 7 8 9 10 11',
      'em 13.12.2026 às 08:30, de 13/12/2026 08:30 a 31/12/2026 23:59, em 2026.12.13',
      'anos 2025 2026 e 1990-2000, de 15 a 20 dias, 30 60 90 dias, 1 000 000 de reais',
      'agenda 9001 9010, CNS 1234, CPF 123, telefone 12, código 0301010072, protocolo ENC-2026-000123',
    ];
    for (const t of textos) {
      const r = mascararPedido(t);
      expect(r.texto, t).toBe(t);
      expect(r.substituicoes, t).toEqual([]);
    }
  });

  it('retirarMarcadores troca o marcador pelo nome do dado, sem o valor', () => {
    expect(retirarMarcadores('Agendamentos do [CPF_1], [CNS_2], [TELEFONE_1] e [EMAIL_3]')).toBe('Agendamentos do [CPF], [CNS], [TELEFONE] e [E-MAIL]');
    expect(retirarMarcadores('sem marcador')).toBe('sem marcador');
  });
});

describe('volta dos valores (recolocarValores)', () => {
  const agendamentos = GESTOR.find((f) => f.chave === 'agendamentos')!;
  const mascarado = mascararPedido(`agendamentos do CPF ${CPF} e do telefone (63) 98765-4321`);
  const v1 = (parcial: Partial<EspecificacaoRelatorio>): EspecificacaoRelatorio => ({ v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente' }], ...parcial });

  it('o marcador sozinho, num campo da mesma máscara, volta a ser o número (filtros, detalhe e condições)', () => {
    const r = recolocarValores(
      v1({
        filtros: [{ campo: 'paciente_cpf', operador: 'igual', valores: ['[CPF_1]'] }],
        filtrosDoDetalhe: [{ campo: 'paciente_telefone', operador: 'igual', valores: ['[TELEFONE_1]'] }],
        totalizadores: [{ id: 'do_cpf', funcao: 'contagem', condicoes: [{ campo: 'paciente_cpf', operador: 'igual', valores: [' [CPF_1] '] }] }],
      }),
      mascarado.substituicoes,
      agendamentos,
    );
    expect(r.erros).toEqual([]);
    expect(r.especificacao.filtros![0]!.valores).toEqual([CPF]);
    expect(r.especificacao.filtrosDoDetalhe![0]!.valores).toEqual(['63987654321']);
    expect(r.especificacao.totalizadores![0]!.condicoes![0]!.valores).toEqual([CPF]);
  });

  it('o marcador fora do lugar não volta: vira erro com o caminho da v1 (para o laço de correção)', () => {
    const r = recolocarValores(
      v1({
        filtros: [
          { campo: 'paciente', operador: 'contem', valores: ['[CPF_1]'] },
          { campo: 'paciente_cpf', operador: 'igual', valores: ['CPF [CPF_1]'] },
          { campo: 'paciente_cpf', operador: 'igual', valores: ['[CPF_9]'] },
          { campo: 'paciente_cpf', operador: 'igual', valores: ['[TELEFONE_1]'] },
        ],
      }),
      mascarado.substituicoes,
      agendamentos,
    );
    expect(r.erros.map((e) => [e.codigo, e.caminho])).toEqual([
      ['VALOR_INVALIDO', 'filtros.0.valores.0'],
      ['VALOR_INVALIDO', 'filtros.1.valores.0'],
      ['VALOR_INVALIDO', 'filtros.2.valores.0'],
      ['VALOR_INVALIDO', 'filtros.3.valores.0'],
    ]);
    expect(r.erros[0]!.mensagem).toBe('[CPF_1] só pode ser valor de um campo de CPF (paciente_cpf, marcado_por_cpf).');
    expect(r.erros[2]!.mensagem).toBe('O marcador [CPF_9] não existe no pedido.');
    expect(JSON.stringify(r.especificacao)).not.toContain(CPF);
  });

  it('o marcador sem campo que o receba pede para tirar o filtro; nos rótulos ele sai', () => {
    const semCpf: Pick<FonteCatalogo, 'campos'> = { campos: agendamentos.campos.filter((c) => c.mascara !== 'cpf') };
    const r = recolocarValores(
      v1({ colunas: [{ campo: 'paciente', rotulo: 'Paciente [CPF_1]' }], filtros: [{ campo: 'paciente', operador: 'igual', valores: ['[CPF_1]'] }], agrupamentos: [{ campo: 'situacao', rotulo: 'do [CNS_1]' }] }),
      mascarado.substituicoes,
      semCpf,
    );
    expect(r.erros[0]!.mensagem).toBe('[CPF_1]: nenhum campo desta fonte recebe CPF; tire esse filtro e explique nas pendências.');
    expect(r.especificacao.colunas![0]!.rotulo).toBe('Paciente [CPF]');
    expect(r.especificacao.agrupamentos![0]!.rotulo).toBe('do [CNS]');
  });

  it('o e-mail só volta num campo de e-mail', () => {
    const comEmail: Pick<FonteCatalogo, 'campos'> = { campos: [{ ...agendamentos.campos[0]!, chave: 'email', tipo: 'texto', mascara: null }] as FonteCatalogo['campos'] };
    const m = mascararPedido('pessoas com o e-mail fulano@exemplo.com');
    const r = recolocarValores(v1({ filtros: [{ campo: 'email', operador: 'igual', valores: ['[EMAIL_1]'] }] }), m.substituicoes, comEmail);
    expect(r.erros).toEqual([]);
    expect(r.especificacao.filtros![0]!.valores).toEqual(['fulano@exemplo.com']);
  });
});

describe('formato da resposta do modelo (respostaIaSchema)', () => {
  const montada: RespostaIa = {
    situacao: 'montado',
    titulo: 'Faltas por profissional',
    explicacao: 'Agendamentos do mês passado por profissional, com as faltas.',
    pendencias: [],
    motivo: null,
    especificacao: especificacaoIa({ fonte: 'agendamentos', modo: 'sintetico' }),
  };

  it('todo objeto tem additionalProperties false, todas as propriedades obrigatórias e nenhuma recursão', () => {
    const esquema = z.toJSONSchema(respostaIaSchema) as Record<string, unknown>;
    const objetos: Record<string, unknown>[] = [];
    const visitar = (no: unknown) => {
      if (!no || typeof no !== 'object') return;
      if (Array.isArray(no)) return no.forEach(visitar);
      const o = no as Record<string, unknown>;
      if (o.type === 'object') objetos.push(o);
      Object.values(o).forEach(visitar);
    };
    visitar(esquema);
    expect(objetos.length).toBeGreaterThanOrEqual(9);
    for (const o of objetos) {
      expect(o.additionalProperties).toBe(false);
      expect([...((o.required as string[]) ?? [])].sort()).toEqual(Object.keys(o.properties as object).sort());
    }
    expect(JSON.stringify(esquema)).not.toMatch(/"\$ref"|"\$defs"|"oneOf"|"allOf"/);
  });

  it('aceita a resposta inteira, com null só em motivo e especificacao, e recusa propriedade ausente, a mais ou null fora deles', () => {
    expect(respostaIaSchema.safeParse(montada).success).toBe(true);
    expect(respostaIaSchema.safeParse({ ...montada, situacao: 'fora_do_escopo', motivo: 'Não há dados de estoque.', especificacao: null }).success).toBe(true);
    const { explicacao: _sem, ...semExplicacao } = montada;
    expect(respostaIaSchema.safeParse(semExplicacao).success).toBe(false);
    expect(respostaIaSchema.safeParse({ ...montada, extra: 1 }).success).toBe(false);
    expect(respostaIaSchema.safeParse({ ...montada, titulo: null }).success).toBe(false);
    expect(respostaIaSchema.safeParse({ ...montada, especificacao: { ...montada.especificacao, limite: null } }).success).toBe(false);
    expect(respostaIaSchema.safeParse({ ...montada, especificacao: { ...montada.especificacao, sql: 'select 1' } }).success).toBe(false);
  });
});

describe('conversão para a v1 (converterRespostaIa)', () => {
  it('o vazio vira ausência, os valores vão para o tipo do campo, e a especificação passa na validação com o catálogo', () => {
    const e = especificacaoIa({
      fonte: 'agendamentos',
      modo: 'sintetico',
      filtros: [
        { campo: 'nao_compareceu', operador: 'igual', valores: ['sim'] },
        { campo: 'paciente_idade', operador: 'maior_igual', valores: ['60'] },
      ],
      periodo: { tipo: 'relativo', campo: '', unidade: 'mes', de: -1, ate: -1, dataInicial: '', dataFinal: '' },
      agrupamentos: [{ campo: 'profissional', granularidade: '', exibir: [], rotulo: '', incluirVazios: false }],
      totalizadores: [
        { id: 'agendamentos', funcao: 'contagem', campo: '', condicoes: [], operacao: '', operandos: [], rotulo: 'Agendamentos', casasDecimais: -1 },
        { id: 'faltas', funcao: 'contagem', campo: '', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: ['true'] }], operacao: '', operandos: [], rotulo: 'Faltas', casasDecimais: -1 },
        { id: 'pct', funcao: 'derivado', campo: '', condicoes: [], operacao: 'percentual', operandos: ['faltas', 'agendamentos'], rotulo: '% faltas', casasDecimais: 1 },
      ],
      totalGeral: true,
      ordenacao: [{ campo: 'faltas', direcao: 'desc' }],
    });
    const v1 = converterRespostaIa(e, GESTOR);
    expect(v1).toMatchObject({ v: 1, fonte: 'agendamentos', modo: 'sintetico', filtrosDoDetalhe: null, limite: null, periodo: { tipo: 'relativo', campo: null, unidade: 'mes', de: -1, ate: -1 } });
    expect(v1.filtros!.map((f) => f.valores)).toEqual([[true], [60]]);
    expect(v1.agrupamentos![0]).toEqual({ campo: 'profissional', granularidade: null, exibir: [], rotulo: null, incluirVazios: false });
    expect(v1.totalizadores!.map((t) => [t.campo, t.operacao, t.casasDecimais])).toEqual([
      [null, null, null],
      [null, null, null],
      [null, 'percentual', 1],
    ]);
    const r = validarEspecificacao(v1, GESTOR, { hoje: HOJE, chaves: { regulacao: true } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it('o período absoluto usa dataInicial e dataFinal; o "nenhum" vira null; o relativo sem unidade não passa no esquema', () => {
    const abs = converterRespostaIa(especificacaoIa({ fonte: 'vagas', periodo: { tipo: 'absoluto', campo: '', unidade: '', de: 0, ate: 0, dataInicial: '2026-03-01', dataFinal: '2026-03-31' } }), GESTOR);
    expect(abs.periodo).toEqual({ tipo: 'absoluto', campo: null, de: '2026-03-01', ate: '2026-03-31' });
    expect(converterRespostaIa(especificacaoIa({ fonte: 'pessoas' }), GESTOR).periodo).toBeNull();
    const semUnidade = converterRespostaIa(
      especificacaoIa({ fonte: 'agendamentos', colunas: [{ campo: 'paciente', rotulo: '' }], periodo: { tipo: 'relativo', campo: '', unidade: '', de: 0, ate: 0, dataInicial: '', dataFinal: '' } }),
      GESTOR,
    );
    const r = validarEspecificacao(semUnidade, GESTOR, { hoje: HOJE });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.erros.some((x) => x.codigo === 'ESQUEMA' && x.caminho === 'periodo')).toBe(true);
  });

  it('fonte e campo fora do catálogo ficam como vieram: a validação recusa (a IA nunca abre o que o papel não vê)', () => {
    const recepcao = catalogoPermitido(ROLE_PERMISSIONS.RECEPCAO, { chaves: { regulacao: false } });
    const v1 = converterRespostaIa(especificacaoIa({ fonte: 'encaminhamentos', colunas: [{ campo: 'paciente', rotulo: '' }] }), recepcao);
    expect(v1.fonte).toBe('encaminhamentos');
    const r = validarEspecificacao(v1, recepcao, { hoje: HOJE, chaves: { regulacao: false } });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.erros[0]!.codigo).toBe('FONTE_NAO_PERMITIDA');
  });

  it('caminhoNaRespostaIa leva o caminho da v1 para o formato da resposta', () => {
    const abs = especificacaoIa({ fonte: 'vagas', periodo: { tipo: 'absoluto', campo: '', unidade: '', de: 0, ate: 0, dataInicial: 'x', dataFinal: 'y' } });
    expect(caminhoNaRespostaIa('filtros.0.valores.1', abs)).toBe('especificacao.filtros.0.valores.1');
    expect(caminhoNaRespostaIa('periodo.de', abs)).toBe('especificacao.periodo.dataInicial');
    expect(caminhoNaRespostaIa('periodo.ate', abs)).toBe('especificacao.periodo.dataFinal');
    expect(caminhoNaRespostaIa('periodo.de', especificacaoIa({ fonte: 'vagas' }))).toBe('especificacao.periodo.de');
    expect(caminhoNaRespostaIa('', null)).toBe('especificacao');
  });
});

describe('pedidos da rota e da execução', () => {
  it('POST /relatorios/ia/montar: de 5 a 1.000 caracteres, aparado, sem caractere de controle (a quebra de linha passa)', () => {
    expect(ROTAS_RELATORIOS.montarComIa).toEqual({ metodo: 'POST', caminho: '/relatorios/ia/montar', permissoes: ['relatorios.personalizar'] });
    expect(pedidoMontarIaSchema.parse({ pedido: '  faltas por profissional\neste mês  ' })).toEqual({ pedido: 'faltas por profissional\neste mês' });
    expect(pedidoMontarIaSchema.safeParse({ pedido: '  abc  ' }).success).toBe(false);
    expect(pedidoMontarIaSchema.safeParse({ pedido: 'x'.repeat(LIMITES_RELATORIO.ia.pedido) }).success).toBe(true);
    expect(pedidoMontarIaSchema.safeParse({ pedido: 'x'.repeat(LIMITES_RELATORIO.ia.pedido + 1) }).success).toBe(false);
    expect(pedidoMontarIaSchema.safeParse({ pedido: 'faltas\u0007 do mês' }).success).toBe(false);
    expect(pedidoMontarIaSchema.safeParse({ pedido: 'faltas do mês', extra: 1 }).success).toBe(false);
  });

  it('executar e exportar: a origem IA vai com o pedidoIa, e o pedidoIa só com a origem IA', () => {
    const id = '01970000-0000-7000-8000-000000000001';
    for (const schema of [pedidoExecutarSchema, pedidoExportarSchema]) {
      const base = schema === pedidoExportarSchema ? { especificacao: {}, formato: 'csv' } : { especificacao: {} };
      expect(schema.safeParse({ ...base, origem: 'IA', pedidoIa: id }).success).toBe(true);
      expect(schema.safeParse({ ...base }).success).toBe(true);
      expect(schema.safeParse({ ...base, origem: 'AVULSO' }).success).toBe(true);
      expect(schema.safeParse({ ...base, origem: 'IA' }).success).toBe(false);
      expect(schema.safeParse({ ...base, pedidoIa: id }).success).toBe(false);
      expect(schema.safeParse({ ...base, origem: 'AVULSO', pedidoIa: id }).success).toBe(false);
      expect(schema.safeParse({ ...base, origem: 'IA', pedidoIa: 'nao-e-uuid' }).success).toBe(false);
    }
  });

  it('os códigos de erro da IA têm o status do contrato', () => {
    expect(Object.fromEntries((['IA_DESATIVADA', 'IA_INDISPONIVEL', 'LIMITE_IA', 'IA_NAO_MONTOU', 'IA_RECUSOU', 'IA_DEMOROU', 'PEDIDO_IA_INVALIDO'] as const).map((c) => [c, ERROS_RELATORIO[c].status]))).toEqual({
      IA_DESATIVADA: 403,
      IA_INDISPONIVEL: 503,
      LIMITE_IA: 429,
      IA_NAO_MONTOU: 422,
      IA_RECUSOU: 422,
      IA_DEMOROU: 503,
      PEDIDO_IA_INVALIDO: 400,
    });
  });
});
