import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { cnsFromBase, completeCpf, isValidCns, isValidCpf } from '../src/documents';
import {
  caminhoNaRespostaIa,
  catalogoPermitido,
  converterRespostaIa,
  ERROS_RELATORIO,
  LIMITES_RELATORIO,
  marcadoresDoTexto,
  mascararPedido,
  normalizarPedido,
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
  type TipoMascaraIa,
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

  it('o número colado de PDF, Word ou página (hífen tipográfico, travessão, sinal de menos, espaço fino, tabulação, quebra de linha, caractere invisível) ou com " - " e dois espaços entre os grupos, com e sem o rótulo, vira marcador', () => {
    // As formas que passavam sem máscara (reverificação da entrega 6): cada separador, em cada jeito de escrever o número.
    const separadores = [
      '\u2010', // hífen
      '\u2011', // hífen inseparável
      '\u2012', // travessão de algarismo
      '\u2013', // travessão (meia-risca)
      '\u2014', // travessão (risca)
      '\u2212', // sinal de menos
      '\ufe63', // hífen pequeno
      '\uff0d', // hífen de largura total
      ' - ',
      ' \u2013 ',
      ' / ',
      '  ',
      '\n',
      '-\n',
      ' \n',
      '\r\n',
      '\t',
      '\u00a0', // espaço não separável
      '\u2009', // espaço fino
      '\u202f', // espaço fino não separável
      '\u3000', // espaço ideográfico
      '\u200b', // espaço de largura zero
      '-\u200b',
      '\u00ad', // hífen suave
    ];
    const cpf = (s: string) => `${CPF.slice(0, 3)}${s}${CPF.slice(3, 6)}${s}${CPF.slice(6, 9)}${s}${CPF.slice(9)}`;
    const cpfComDv = (s: string) => `${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}${s}${CPF.slice(9)}`;
    const cns = (s: string) => `${CNS.slice(0, 3)}${s}${CNS.slice(3, 7)}${s}${CNS.slice(7, 11)}${s}${CNS.slice(11)}`;
    for (const s of separadores) {
      const casos: [texto: string, tipo: TipoMascaraIa, valor: string][] = [
        [`agendamentos da paciente ${cpf(s)} em março`, 'cpf', CPF],
        [`agendamentos do CPF ${cpf(s)} em março`, 'cpf', CPF],
        [`agendamentos da paciente ${cpfComDv(s)} em março`, 'cpf', CPF],
        [`agendamentos do CPF: ${cpfComDv(s)} em março`, 'cpf', CPF],
        [`agendamentos do cartão SUS ${cns(s)} em março`, 'cns', CNS],
        [`agendamentos do paciente ${cns(s)} em março`, 'cns', CNS],
        [`quem tem o celular (63) 98765${s}4321 em março`, 'telefone', '63987654321'],
        [`quem tem o celular 63${s}98765${s}4321 em março`, 'telefone', '63987654321'],
        [`quem atende no 63 3212${s}3456 em março`, 'telefone', '6332123456'],
      ];
      for (const [texto, tipo, valor] of casos) {
        const r = mascararPedido(texto);
        expect(r.substituicoes, JSON.stringify(texto)).toEqual([{ marcador: `[${tipo.toUpperCase()}_1]`, tipo, valor }]);
        // Nenhum dígito fica fora do marcador.
        expect(r.texto.replace(/\[(?:CPF|CNS|TELEFONE)_\d+\]/g, ''), JSON.stringify(texto)).not.toMatch(/\d/);
      }
    }
  });

  it('propriedade: CPF, CNS e celular gerados, em cada formato, com cada separador do texto colado, com e sem o rótulo, não deixam pedaço do número fora do marcador', () => {
    const c = (n: number) => String.fromCodePoint(n);
    const separadores = ['.', '-', '/', ' ', '  ', ' - ', ' / ', '\n', '\r\n', '\t', c(0x2010), c(0x2011), c(0x2013), c(0x2014), c(0x2212), c(0xff0d), c(0xa0), c(0x2009), c(0x202f), c(0x200b), c(0xad), ` ${c(0x2013)} `];
    // Sequência fixa (a mesma a cada execução): números sintéticos, com os dígitos verificadores certos.
    let semente = 7;
    const sorteio = (n: number) => ((semente = (semente * 1103515245 + 12345) % 2147483648), semente % n);
    const digitos = (n: number, inicio = '') => inicio + Array.from({ length: n - inicio.length }, () => String(sorteio(10))).join('');
    // O número nos grupos do formato ("3,3,3,2": 529 982 247 25).
    const emGrupos = (v: string, formato: string) => {
      let i = 0;
      return formato.split(',').map((n) => v.slice(i, (i += Number(n))));
    };
    // Nenhum pedaço de 4 dígitos do número pode sobrar fora dos marcadores.
    const sobra = (texto: string, numero: string) => {
      const resto = mascararPedido(`agendamentos do ${texto} em março`)
        .texto.replace(/\[(?:CPF|CNS|TELEFONE)_\d+\]/g, '')
        .replace(/\D/g, '');
      return Array.from({ length: numero.length - 3 }, (_, i) => numero.slice(i, i + 4)).some((p) => resto.includes(p));
    };
    const falhas: string[] = [];
    let casos = 0;
    const conferir = (texto: string, numero: string) => {
      casos++;
      if (sobra(texto, numero)) falhas.push(JSON.stringify(texto));
    };
    for (let k = 0; k < 12; k++) {
      const cpf = completeCpf(digitos(9));
      const cns = cnsFromBase(digitos(11, String(1 + sorteio(2))));
      const celular = `9${digitos(8)}`;
      for (const s of separadores) {
        for (const rotulo of ['', 'CPF ', 'CPF: ', 'paciente ']) {
          for (const formato of ['3,3,3,2', '3,3,5', '9,2']) conferir(rotulo + emGrupos(cpf, formato).join(s), cpf);
        }
        for (const rotulo of ['', 'CNS ', 'cartão SUS ', 'carteirinha ']) {
          for (const formato of ['3,4,4,4', '4,4,4,3', '5,5,5']) conferir(rotulo + emGrupos(cns, formato).join(s), cns);
        }
        for (const rotulo of ['', 'celular ', 'telefone ']) {
          conferir(`${rotulo}(63) ${celular.slice(0, 5)}${s}${celular.slice(5)}`, celular);
          conferir(`${rotulo}63${s}${celular.slice(0, 5)}${s}${celular.slice(5)}`, celular);
          conferir(`${rotulo}${celular.slice(0, 5)}${s}${celular.slice(5)}`, celular);
        }
      }
    }
    expect(casos).toBe(12 * separadores.length * 33);
    expect(falhas).toEqual([]);
  });

  it('o CPF e o CNS válidos com outro separador (a vírgula do teclado numérico, o ponto e vírgula, a barra vertical) viram marcador; depois do rótulo, mesmo com o dígito errado', () => {
    const grupos = (v: string, s: string, tamanhos: number[]) => {
      let i = 0;
      return tamanhos.map((n) => v.slice(i, (i += n))).join(s);
    };
    for (const s of [',', ', ', ' , ', ';', '|', '*', '_', '),(']) {
      expect(mascararPedido(`agendamentos da paciente ${grupos(CPF, s, [3, 3, 3, 2])} em março`).texto, s).toBe('agendamentos da paciente [CPF_1] em março');
      expect(mascararPedido(`agendamentos do paciente ${grupos(CNS, s, [3, 4, 4, 4])} em março`).texto, s).toBe('agendamentos do paciente [CNS_1] em março');
      // Depois do rótulo, o documento é o que vem a seguir, até completar os dígitos, com qualquer separador que não seja letra.
      expect(mascararPedido(`agendamentos do CPF ${grupos('12345678900', s, [3, 3, 3, 2])} em março`).texto, s).toBe('agendamentos do CPF [CPF_1] em março');
      expect(mascararPedido(`agendamentos do cartão SUS ${grupos('123456789012345', s, [3, 4, 4, 4])} em março`).texto, s).toBe('agendamentos do cartão SUS [CNS_1] em março');
    }
    // Depois do documento, o resto se lê como sempre: o ano fica, o telefone vira marcador.
    expect(mascararPedido(`CPF ${grupos(CPF, ',', [3, 3, 3, 2])}, 2026 e 3212-3456`).texto).toBe('CPF [CPF_1], 2026 e [TELEFONE_1]');
    expect(mascararPedido(`CPF ${CPF}, (63) 98765-4321`).texto).toBe('CPF [CPF_1], [TELEFONE_1]');
    // O número colado a um sinal (o sublinhado, o expoente) também; o número de um marcador escrito à mão, não.
    expect(mascararPedido(`agendamentos do cpf_${CPF} e do n\u00ba\u00b2${CPF_2}`).texto).toBe('agendamentos do cpf_[CPF_1] e do n\u00ba\u00b2[CPF_2]');
    expect(mascararPedido('o (CPF_1) 2345678901 e o [EMAIL_2]').texto).toBe('o (CPF_1) 2345678901 e o (EMAIL_2)');
  });

  it('depois de "CPF", o CPF sem os dígitos verificadores (9 ou 10 dígitos) também vira marcador; depois de "CNS" ou "cartão", a partir de 11', () => {
    expect(mascararPedido(`agendamentos do CPF ${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)} em março`).texto).toBe('agendamentos do CPF [CPF_1] em março');
    expect(mascararPedido(`agendamentos do CPF ${CPF.slice(0, 10)} em março`).texto).toBe('agendamentos do CPF [CPF_1] em março');
    expect(mascararPedido(`agendamentos do cartão SUS ${CNS.slice(0, 12)} em março`).texto).toBe('agendamentos do cartão SUS [CNS_1] em março');
    // O resto como sempre: o telefone depois de "CPF" continua telefone, e o número curto continua como veio.
    expect(mascararPedido('CPF 3212-3456').texto).toBe('CPF [TELEFONE_1]');
    for (const t of ['CPF 123, CNS 1234 e cartão 2026', 'CPF 1234-5678']) expect(mascararPedido(t).texto, t).toBe(t);
  });

  it('o CPF em grupos de outro jeito (4-4-3) sai inteiro como CPF, não como um telefone e um resto', () => {
    expect(mascararPedido(`agendamentos do paciente ${CPF.slice(0, 4)} ${CPF.slice(4, 8)} ${CPF.slice(8)}`).texto).toBe('agendamentos do paciente [CPF_1]');
    expect(mascararPedido(`agendamentos do paciente ${CPF.slice(0, 4)}-${CPF.slice(4, 8)}-${CPF.slice(8)}`).substituicoes).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: CPF }]);
    // O telefone com o DDD (11 dígitos em três grupos) continua telefone.
    expect(mascararPedido('o paciente 63 98765 4321').texto).toBe('o paciente [TELEFONE_1]');
  });

  it('o e-mail com o acento combinado (NFD) e com os sinais que o padrão admite na parte local (apóstrofo, !, #, /, =) sai inteiro', () => {
    const nfd = mascararPedido('agendamentos de joa\u0303o.silva@exemplo.com.br');
    expect(nfd.texto).toBe('agendamentos de [EMAIL_1]');
    expect(nfd.substituicoes).toEqual([{ marcador: '[EMAIL_1]', tipo: 'email', valor: 'joão.silva@exemplo.com.br' }]);
    for (const email of ["maria.d'avila@exemplo.com.br", 'maria!silva#x@exemplo.com', 'ana+fila/2026=ok@exemplo.org', 'ma\u0301rio_{x}~y@exemplo.com']) {
      expect(mascararPedido(`agendamentos de ${email} em março`).texto, email).toBe('agendamentos de [EMAIL_1] em março');
    }
    // A aspa em volta do e-mail fica no texto.
    expect(mascararPedido("o e-mail 'ana@exemplo.com' cadastrado").texto).toBe("o e-mail '[EMAIL_1]' cadastrado");
  });

  it('o pedido sai normalizado (acento composto, sem caractere invisível, travessão como hífen, espaços repetidos como um só) e o que não é documento nem telefone continua como veio', () => {
    expect(normalizarPedido('agendamentos de joa\u0303o\u200b  em\tmarço \u2013 abril\r\nde 2026\u00a0(\uff11\uff15 dias)')).toBe('agendamentos de joão em março - abril\nde 2026 (15 dias)');
    expect(mascararPedido('agendamentos de joa\u0303o\u200b  em\tmarço \u2013 abril\r\nde 2026').texto).toBe('agendamentos de joão em março - abril\nde 2026');
    const textos: [texto: string, normalizado: string][] = [
      ['anos 2025 \u2013 2026 e 1990\u20132000, de 15 \u2013 20 dias', 'anos 2025 - 2026 e 1990-2000, de 15 - 20 dias'],
      ['de 01/03/2026 \u2013 31/03/2026, das 08:00 \u2013 12:00, em 13 / 12 / 2026', 'de 01/03/2026 - 31/03/2026, das 08:00 - 12:00, em 13 / 12 / 2026'],
      ['agendas 9001 \u2013 9010, CEP 77000 \u2013 000, CNES 2345678 / 2345679, CBO 2251\u201325', 'agendas 9001 - 9010, CEP 77000 - 000, CNES 2345678 / 2345679, CBO 2251-25'],
      ['códigos 0301010072 - 0301010073, CNPJ 12.345.678 / 0001 - 90, R$ 1.234,56 - R$ 2.000,00', 'códigos 0301010072 - 0301010073, CNPJ 12.345.678 / 0001 - 90, R$ 1.234,56 - R$ 2.000,00'],
      ['agendas 101, 102, 103, 104, 11, 12, 13, 14, 15, 16 e 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11', 'agendas 101, 102, 103, 104, 11, 12, 13, 14, 15, 16 e 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11'],
      ['agendas\n9001\n9002\n9003, 2026\n2025', 'agendas\n9001\n9002\n9003, 2026\n2025'],
    ];
    for (const [t, normalizado] of textos) {
      const r = mascararPedido(t);
      expect(r.texto, t).toBe(normalizado);
      expect(r.substituicoes, t).toEqual([]);
    }
  });

  it('C6R2-M1: data nunca é documento: a data e o intervalo de datas, logo depois do rótulo ou sem ele, chegam ao modelo como vieram', () => {
    const c = (n: number) => String.fromCodePoint(n);
    // Os casos da reverificação 2 (c6r2): o período depois de "sem CPF de", "sem CPF," ou "sem cartão do SUS de" virava marcador.
    const pedidos = [
      'agendamentos de pacientes sem CPF de 01/03/2026 - 31/03/2026',
      `agendamentos de pacientes sem CPF de 01/03/2026 ${c(0x2013)} 31/03/2026`,
      'pessoas cadastradas sem CPF, 01/01/2026 - 30/06/2026',
      'pacientes sem cartão do SUS de 01/03/2026 - 31/03/2026',
      'atendimentos de pacientes sem CNS de 01/12/2026 - 13/12/2026 por unidade',
    ];
    for (const pedido of pedidos) {
      const r = mascararPedido(pedido);
      expect(r.mascaras, `vai ao modelo: ${JSON.stringify(r.texto)}`).toEqual({ cpf: 0, cns: 0, telefone: 0, email: 0 });
      expect(r.texto, pedido).toMatch(/\d{2}\/\d{2}\/2026 - \d{2}\/\d{2}\/2026/);
    }
    // Cada forma de data e de intervalo, logo depois de cada rótulo, com "sem" e "com" antes e "de", "nº" ou pontuação no meio.
    const periodos = [
      '01/03/2026 - 31/03/2026',
      '01/03/2026-31/03/2026',
      `01/03/2026 ${c(0x2013)} 31/03/2026`,
      '01-03-2026 - 31-03-2026',
      '01.03.2026 - 31.03.2026',
      '01/03/2026 até 31/03/2026',
      '2026-03-01 - 2026-03-31',
      '2026-03-01 a 2026-03-31',
      '01/03 a 31/03',
      '01/03 - 31/03',
      '01/03/2026 - 31/03',
      '03/2026 - 05/2026',
      '1/3/2026 - 31/3/2026',
      '01/03/26 - 31/03/26',
      '13 / 12 / 2026',
      '01/03/2026',
    ];
    const rotulos = ['CPF', 'CNS', 'cartão do SUS', 'carteirinha', 'telefone', 'celular', 'telefone fixo', 'WhatsApp', 'e-mail'];
    for (const antes of ['sem', 'com'])
      for (const rotulo of rotulos)
        for (const meio of [' ', ' de ', ', ', ': ', ' nº '])
          for (const periodo of periodos) {
            const pedido = `agendamentos de pacientes ${antes} ${rotulo}${meio}${periodo} por unidade`;
            const r = mascararPedido(pedido);
            expect(r.substituicoes, pedido).toEqual([]);
            expect(r.texto, pedido).toBe(normalizarPedido(pedido));
          }
    // Sem rótulo, também; e os dois anos depois do rótulo do telefone continuam não sendo telefone.
    for (const t of ['nascidos entre 01/01/2000 e 31/12/2005', 'de 01/03 a 31/03', 'de 2026-03-01 - 2026-03-31', 'de 03/2026 - 05/2026', 'de 01/03/2026-31/03/2026 por unidade', 'pacientes sem telefone de 2025-2026']) {
      expect(mascararPedido(t).texto, t).toBe(t);
    }
    // O número que vem depois da data completa, de duas datas seguidas ou do fim da frase não se junta a elas.
    for (const t of [
      'sem CPF de 01/03/2026 - 31/03/2026 - 100 pacientes',
      'sem CNS de 2026-03-01 - 2026-03-31 - 100 pacientes',
      'sem CPF de 03/2026 - 05/2026 - 100 pacientes',
      'sem CPF de 01/03 - 31/03 - 100 pacientes',
      'sem CPF de 01/03/2026-31/03/2026-100 pacientes',
      'sem CPF de 01/03/2026. 100 pacientes',
      'sem CPF nº 3. 01/03/2026 - 31/03/2026',
    ]) {
      expect(mascararPedido(t).texto, t).toBe(t);
    }
    // O documento e o telefone de verdade ao lado de uma data continuam virando marcador, e a data fica.
    expect(completeCpf('384127905')).toBe('38412790588');
    const cns = `${CNS.slice(0, 3)} ${CNS.slice(3, 7)} ${CNS.slice(7, 11)} ${CNS.slice(11)}`;
    const casos: [texto: string, esperado: string][] = [
      ['CPF 384.127.905-88 em 01/03/2026', 'CPF [CPF_1] em 01/03/2026'],
      ['CPF 384.127.905-88 01/03/2026 - 31/03/2026', 'CPF [CPF_1] 01/03/2026 - 31/03/2026'],
      ['CPF 384.127.905-88 - 01/03/2026', 'CPF [CPF_1] - 01/03/2026'],
      ['de 01/03/2026 a 31/03/2026 do CPF 38412790588', 'de 01/03/2026 a 31/03/2026 do CPF [CPF_1]'],
      ['01/03/2026 384.127.905-88', '01/03/2026 [CPF_1]'],
      ['01/03/2026 384,127,905,88', '01/03/2026 [CPF_1]'],
      [`cartão SUS ${cns} em 01/03/2026`, 'cartão SUS [CNS_1] em 01/03/2026'],
      [`cartão SUS ${cns} 01/03/2026`, 'cartão SUS [CNS_1] 01/03/2026'],
      ['celular 63 98765-4321 01/03/2026', 'celular [TELEFONE_1] 01/03/2026'],
      ['01/03/2026 - 31/03/2026 (63) 98765-4321', '01/03/2026 - 31/03/2026 [TELEFONE_1]'],
      // Ligada por ponto, hífen ou barra a outro número, a data é parte dele; com o DDD, os dois "anos" são um fixo.
      ['paciente 384.127.905-88/03/2026', 'paciente [CPF_1]/03/2026'],
      ['telefone 11/2012-3456', 'telefone [TELEFONE_1]'],
      ['telefone 11/2012 - 3456', 'telefone [TELEFONE_1]'],
      ['em 01/03/2026 - 12/2034-5678', 'em 01/03/2026 - [TELEFONE_1]'],
      ['telefone (11) 2012-2034', 'telefone [TELEFONE_1]'],
      // O dia que fecha, com os grupos de antes, um CPF ou um CNS válido vai com o documento colado à data; senão, fica na data.
      [`paciente ${CPF.slice(0, 3)} ${CPF.slice(3, 6)} ${CPF.slice(6, 9)} ${CPF.slice(9)}/03/2026`, 'paciente [CPF_1]/03/2026'],
      [`paciente ${CPF.slice(0, 3)},${CPF.slice(3, 6)},${CPF.slice(6, 9)},${CPF.slice(9)}/03/2026`, 'paciente [CPF_1]/03/2026'],
      [`paciente ${CNS.slice(0, 3)} ${CNS.slice(3, 7)} ${CNS.slice(7, 11)} ${CNS.slice(11, 13)} ${CNS.slice(13)}/03/2026`, 'paciente [CNS_1]/03/2026'],
      ['CPF 384.127.905 01/03/2026', 'CPF [CPF_1] 01/03/2026'],
      ['agendas 101 102 103 04/05/2026', 'agendas 101 102 103 04/05/2026'],
    ];
    expect(isValidCpf('10110210304')).toBe(false);
    for (const [texto, esperado] of casos) expect(mascararPedido(texto).texto, texto).toBe(esperado);
  });

  it('C6R2-M2: o ponto do meio e o arroba de outra forma se leem como o ponto e o "@", e depois do rótulo do telefone os grupos ligados por sublinhado ou outro sinal que não seja letra se juntam', () => {
    const c = (n: number) => String.fromCodePoint(n);
    const cpfErrado = '38412790598'; // o certo é 384.127.905-88
    expect(isValidCpf(cpfErrado)).toBe(false);
    // Os casos da reverificação 2 (c6r2), que saíam sem máscara.
    const casos: [texto: string, esperado: string, tipo: TipoMascaraIa, valor: string][] = [
      [`quem tem o celular 63 98765${c(0xb7)}4321 em maio`, 'quem tem o celular [TELEFONE_1] em maio', 'telefone', '63987654321'],
      ['quem tem o celular 63 98765_4321 em maio', 'quem tem o celular [TELEFONE_1] em maio', 'telefone', '63987654321'],
      [`agendamentos de maria.souza${c(0xfe6b)}exemplo.com.br`, 'agendamentos de [EMAIL_1]', 'email', 'maria.souza@exemplo.com.br'],
      [`agendamentos do paciente 384${c(0xb7)}127${c(0xb7)}905-98 em maio`, 'agendamentos do paciente [CPF_1] em maio', 'cpf', cpfErrado],
    ];
    for (const [texto, esperado, tipo, valor] of casos) {
      const r = mascararPedido(texto);
      expect(r.texto, texto).toBe(esperado);
      expect(r.substituicoes, texto).toEqual([{ marcador: `[${tipo.toUpperCase()}_1]`, tipo, valor }]);
    }
    // Cada ponto do meio (U+00B7, U+2027, U+22C5, U+30FB, U+FF65) vira o ponto, e cada arroba de outra forma (U+FE6B, U+FF20), o "@".
    for (const p of [0xb7, 0x2027, 0x22c5, 0x30fb, 0xff65]) {
      const nome = `U+${p.toString(16)}`;
      expect(normalizarPedido(`384${c(p)}127${c(p)}905-98`), nome).toBe('384.127.905-98');
      expect(mascararPedido(`agendamentos do paciente 384${c(p)}127${c(p)}905-98`).texto, nome).toBe('agendamentos do paciente [CPF_1]');
      expect(mascararPedido(`quem tem o celular 63 98765${c(p)}4321`).texto, nome).toBe('quem tem o celular [TELEFONE_1]');
    }
    for (const a of [0xfe6b, 0xff20]) {
      expect(mascararPedido(`pacientes com o e-mail ana${c(a)}exemplo.org`).substituicoes, `U+${a.toString(16)}`).toEqual([{ marcador: '[EMAIL_1]', tipo: 'email', valor: 'ana@exemplo.org' }]);
    }
    // Depois do rótulo do telefone, como depois do de CPF e de CNS, os grupos ligados por até quatro sinais que não sejam letra.
    for (const s of ['_', ' _ ', '__', '*', ' * ', '|', ' | ', '~', '+', '#', '=', ')(']) {
      expect(mascararPedido(`quem tem o celular 63${s}98765${s}4321 em maio`).texto, s).toBe('quem tem o celular [TELEFONE_1] em maio');
      expect(mascararPedido(`telefone fixo 63 3212${s}3456 em maio`).texto, s).toBe('telefone fixo [TELEFONE_1] em maio');
    }
    // Sem falso positivo: a vírgula, o ponto e vírgula, os dois-pontos, a porcentagem e o fim da frase continuam separando
    // as listas, os horários e as quantidades depois do rótulo do telefone; os rótulos de código e o número sem rótulo leem
    // os grupos como antes.
    for (const t of [
      'pacientes sem telefone, 30 dias',
      'whatsapp: 100, 200, 300 mensagens',
      'contato de 08:00 - 12:00 e de 14:00 - 18:00',
      'celular 20%, 30% e 50%',
      'telefone nº 1; 2; 3',
      'contato nº 1, 2, 3',
      'remarcações por telefone. 1000 pacientes',
      'código 123_456_789',
      'protocolo 2026_0001_23',
      'prontuário 100*200*300',
      'agendas 101_102_103 e 3001|3010',
    ]) {
      const r = mascararPedido(t);
      expect(r.texto, t).toBe(t);
      expect(r.substituicoes, t).toEqual([]);
    }
  });

  it('C6M2V-G1: o código (CNES, agenda, CBO, CID, sala) ligado por " - ", "–" ou "/" à data, ao mês, ao ano ou ao intervalo fica como veio; o telefone escrito depois do código ainda vira marcador', () => {
    // Os casos da verificação 1 da máscara (c6m2v), que viravam CPF, CNS ou telefone e sumiam do pedido, e as variações
    // com a barra, colados e com o mês em mm/aa.
    for (const t of [
      'Atendimentos do CNES 2345678 - 01/03/2026 a 31/03/2026',
      'Produção do CNES 2345678 - 2026',
      'Produção do CNES 2345678 – 2026',
      'Agendamentos da agenda 10432 - 03/2026',
      'Agendamentos da agenda 101 - 01/03/2026 a 31/03/2026',
      'Atendimentos do CBO 225125 - 2026',
      'Atendimentos do CID J45.9 - 2025-2026',
      'Atendimentos da sala 101 - 01/03/2026',
      'Atendimentos do CNES 2345678 / 01/03/2026',
      'atendimentos do CNES 2345678-01/03 por profissional',
      'atendimentos do CNES 2345678-03/26 por profissional',
      'Atendimentos do CBO 2251-25 / 2026',
      'Agendamentos da agenda 101 2025-2026',
      'Atendimentos com CID Z00.0 - 2026',
    ]) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
    // O código não vira telefone; o telefone escrito depois dele, sim.
    expect(mascararPedido('Agendamentos do CNES 2345678 (63) 3212-3456').texto).toBe('Agendamentos do CNES 2345678 [TELEFONE_1]');
    expect(mascararPedido('agenda 9001 63 9 8765-4321').substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '63987654321' }]);
  });

  it('C6M2V-G2: o telefone e o CNS ao lado da data, do ano, da hora ou da quantidade saem inteiros no marcador e voltam ao campo certo; o vizinho chega ao modelo como veio', () => {
    const agendamentos = GESTOR.find((f) => f.chave === 'agendamentos')!;
    const filtro = (campo: string, marcador: string): EspecificacaoRelatorio => ({ v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente' }], filtros: [{ campo, operador: 'igual', valores: [marcador] }] });
    const celular = mascararPedido('Agendamentos do celular 987654321 - 01/12/2026 a 13/12/2026');
    expect(celular.texto).toBe('Agendamentos do celular [TELEFONE_1] - 01/12/2026 a 13/12/2026');
    const volta = recolocarValores(filtro('paciente_telefone', '[TELEFONE_1]'), celular.substituicoes, agendamentos);
    expect(volta.erros).toEqual([]);
    expect(volta.especificacao.filtros![0]!.valores).toEqual(['987654321']);
    // O celular não volta no filtro de CPF (antes: [CPF_1] = 98765432101, o celular e o dia da data).
    expect(celular.substituicoes.some((s) => s.tipo === 'cpf')).toBe(false);
    expect(recolocarValores(filtro('paciente_cpf', '[CPF_1]'), celular.substituicoes, agendamentos).especificacao.filtros![0]!.valores).not.toEqual(['98765432101']);
    expect(isValidCns('144020408400003') && isValidCns('801241329114660') && isValidCns('969123456783268')).toBe(true);
    const cnsDoCartao = `${CNS.slice(0, 3)} ${CNS.slice(3, 7)} ${CNS.slice(7, 11)} ${CNS.slice(11)}`;
    const casos: [texto: string, esperado: string, tipo: TipoMascaraIa, valor: string][] = [
      ['Agendamentos do paciente com celular 63 987654321 - 01/12/2026 a 13/12/2026', 'Agendamentos do paciente com celular [TELEFONE_1] - 01/12/2026 a 13/12/2026', 'telefone', '63987654321'],
      ['Agendamentos do telefone 3212-3456 - 2026', 'Agendamentos do telefone [TELEFONE_1] - 2026', 'telefone', '32123456'],
      ['Agendamentos do paciente 3408-2845 - 2026', 'Agendamentos do paciente [TELEFONE_1] - 2026', 'telefone', '34082845'],
      ['agendamentos do paciente 144 0204 0840 0003 - 100 pacientes por unidade', 'agendamentos do paciente [CNS_1] - 100 pacientes por unidade', 'cns', '144020408400003'],
      ['agendamentos do paciente 801 2413 2911 4660 - 2026 por unidade', 'agendamentos do paciente [CNS_1] - 2026 por unidade', 'cns', '801241329114660'],
      // Com espaço, colado, do outro lado e com a hora.
      ['agendamentos do paciente 801 2413 2911 4660 2026 por unidade', 'agendamentos do paciente [CNS_1] 2026 por unidade', 'cns', '801241329114660'],
      ['agendamentos do paciente 144 0204 0840 0003-100 pacientes', 'agendamentos do paciente [CNS_1]-100 pacientes', 'cns', '144020408400003'],
      [`agendamentos de 2026-${cnsDoCartao} por unidade`, 'agendamentos de 2026-[CNS_1] por unidade', 'cns', CNS],
      // O CNS cujo primeiro grupo se lê como o DDD e o 9 do celular, colado ao ano: o CNS, não um celular e um fixo com o ano.
      ['agendamentos do paciente 969 1234 5678 3268-2026 por unidade', 'agendamentos do paciente [CNS_1]-2026 por unidade', 'cns', '969123456783268'],
      ['agendamentos do paciente 969 1234 5678 3268/2026 por unidade', 'agendamentos do paciente [CNS_1]/2026 por unidade', 'cns', '969123456783268'],
      ['agendamentos de 2026 3408-2845 por unidade', 'agendamentos de 2026 [TELEFONE_1] por unidade', 'telefone', '34082845'],
      ['agendamentos de 2026-3408-2845 por unidade', 'agendamentos de 2026-[TELEFONE_1] por unidade', 'telefone', '34082845'],
      ['agendamentos do paciente (47) 94053-8609-2025-2026', 'agendamentos do paciente [TELEFONE_1]-2025-2026', 'telefone', '47940538609'],
      ['agendamentos do paciente 47 9 4053-8609-2026', 'agendamentos do paciente [TELEFONE_1]-2026', 'telefone', '47940538609'],
      ['agendamentos de 2025-2026-12 9 4502-3045 por unidade', 'agendamentos de 2025-2026-[TELEFONE_1] por unidade', 'telefone', '12945023045'],
      ['agendamentos do paciente (47) 94053-8609-01/03 por unidade', 'agendamentos do paciente [TELEFONE_1]-01/03 por unidade', 'telefone', '47940538609'],
      ['agendamentos do paciente 94053-8609 08:00 por unidade', 'agendamentos do paciente [TELEFONE_1] 08:00 por unidade', 'telefone', '940538609'],
    ];
    for (const [texto, esperado, tipo, valor] of casos) {
      const r = mascararPedido(texto);
      expect(r.texto, texto).toBe(esperado);
      expect(r.substituicoes, texto).toEqual([{ marcador: `[${tipo.toUpperCase()}_1]`, tipo, valor }]);
    }
  });

  it('C6M2V-G3: o fixo com o DDD entre parênteses ou depois do +55, com as metades que parecem anos, vira marcador também sem o rótulo; sem o DDD marcado, os dois anos ficam', () => {
    const casos: [texto: string, valor: string][] = [
      ['Agendamentos do paciente (11) 2012-2034', '1120122034'],
      ['Agendamentos do paciente +55 11 2012-2034', '1120122034'],
      ['Agendamentos do paciente (11) 2019-2020', '1120192020'],
      ['Faltas do paciente (11) 2012 2034', '1120122034'],
    ];
    for (const [texto, valor] of casos) {
      const r = mascararPedido(texto);
      expect(r.substituicoes, texto).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
      expect(r.texto, texto).toBe(texto.replace(/ [(+].*$/, ' [TELEFONE_1]'));
    }
    for (const t of ['Atendimentos de 2019-2020', 'Faltas por profissional 2012 2034', 'Atendimentos de 2025-2026 por unidade']) {
      const r = mascararPedido(t);
      expect(r.texto, t).toBe(t);
      expect(r.substituicoes, t).toEqual([]);
    }
  });

  it('C6M2V-M1 e C6M2V-M7: o CPF de dígito errado com espaços seguido de " / " e a data continua mascarado, e o DDD do celular colado à data continua no marcador', () => {
    expect(isValidCpf('07338595001')).toBe(false);
    for (const t of [
      'agendamentos do paciente 073 385 950 01 / 01/03/2026 por unidade',
      'agendamentos do paciente 073 385 950 01 / 03/2026 por unidade',
      'agendamentos do paciente 073 385 950 01 / 01/03/2026 - 31/03/2026 por unidade',
      'agendamentos do paciente 073385950 01 / 01/03/2026 por unidade',
    ]) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: '07338595001' }]);
      expect(r.texto, t).not.toMatch(/073 ?385 ?950/);
    }
    const casos: [texto: string, valor: string][] = [
      ['agendamentos de 01/03/2026-11 9 8765-4321 por unidade', '11987654321'],
      ['agendamentos de 01/03/2026/12 9 4502-3045 por unidade', '12945023045'],
      ['agendamentos de 2026-03-01/47 9 4053-8609 por unidade', '47940538609'],
    ];
    for (const [texto, valor] of casos) expect(mascararPedido(texto).substituicoes, texto).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
  });

  it('C6M2V-M2 a C6M2V-M5: o mês em mm/aa e o mês seguido de quantidade ficam como vieram; "C.P.F.", "CPF do paciente", " . ", "telefones" e os outros itens da lista são lidos; o código, os anos e o horário não viram telefone; o rótulo colado não entra no e-mail', () => {
    for (const t of [
      'Agendamentos sem telefone de 03/26 - 05/26',
      'Pacientes sem celular: 03/26 - 05/26',
      'Pacientes sem CPF de 03/26 - 05/26 (100 pacientes)',
      'Agendamentos sem telefone fixo de 03/2026 - 100 pacientes',
      'Agendamentos sem CPF nº 2026-03 - 100 pacientes',
      'código no sistema anterior 912345678',
      'Encaminhamentos do protocolo ENC-2026-1234567',
      'Pacientes sem telefone 2024 2025 2026',
      'Agendamentos com contato de 0700-1300',
    ]) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
    expect(isValidCpf('38412790598')).toBe(false);
    for (const t of ['CPF do paciente 384,127,905,98', 'C.P.F. 384,127,905,98', 'agendamentos do paciente 384 . 127 . 905 - 98']) {
      expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: '38412790598' }]);
    }
    const listas: [texto: string, valores: string[]][] = [
      ['Agendamentos dos telefones 32123456 e 32124567', ['32123456', '32124567']],
      ['Agendamentos do telefone 32123456 e 32124567', ['32123456', '32124567']],
      ['telefones 3212-3456, 3212-3457 ou 32123458', ['32123456', '32123457', '32123458']],
    ];
    for (const [texto, valores] of listas)
      expect(
        mascararPedido(texto).substituicoes.map((s) => s.valor),
        texto,
      ).toEqual(valores);
    for (const t of ['pessoas com e-mail=ana@exemplo.com', 'pessoas com contato/ana@exemplo.com']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([{ marcador: '[EMAIL_1]', tipo: 'email', valor: 'ana@exemplo.com' }]);
      expect(r.texto, t).toBe(t.replace('ana@exemplo.com', '[EMAIL_1]'));
    }
  });

  it('C6M3V-G1: o rótulo do código alcança só o código dele: o qualificador do paciente encerra o alcance e o número depois dele se lê como qualquer número; sem o qualificador, e ao lado da data, o código continua código', () => {
    expect(isValidCpf('12345678900')).toBe(false);
    expect(isValidCns('879381891459137')).toBe(false);
    const casos: [texto: string, tipo: TipoMascaraIa, valor: string][] = [
      ['Mostrar a agenda do paciente 98765-4321 em março', 'telefone', '987654321'],
      ['Faltas na agenda, paciente 98765-4321', 'telefone', '987654321'],
      ['Consultas da agenda: paciente 98765-4321', 'telefone', '987654321'],
      ['Faltas na agenda - paciente 98765-4321', 'telefone', '987654321'],
      ['Mostrar a agenda do paciente 9 8765 4321', 'telefone', '987654321'],
      ['Mostrar a agenda do paciente 63987654321', 'telefone', '63987654321'],
      ['Mostrar a agenda do paciente 077979273759', 'telefone', '77979273759'],
      ['Agenda da paciente 6398765-4321', 'telefone', '63987654321'],
      ['Mostrar a agenda do paciente 3212-3456', 'telefone', '32123456'],
      ['Remarcações da sala, paciente 98765-4321', 'telefone', '987654321'],
      ['Agendas do usuário 98765 4321', 'telefone', '987654321'],
      ['Agenda do cidadão 98765-4321', 'telefone', '987654321'],
      ['Atendimentos do CNES da pessoa 98765-4321', 'telefone', '987654321'],
      ['código do paciente 98765-4321', 'telefone', '987654321'],
      ['protocolo do paciente 98765-4321', 'telefone', '987654321'],
      ['CBO do paciente 98765-4321', 'telefone', '987654321'],
      // O CPF e o CNS de dígito errado, colados (a rede de segurança só pega os válidos), e o celular com o DDD inteiro no valor.
      ['Mostrar a agenda do paciente 12345678900', 'cpf', '12345678900'],
      ['Mostrar a agenda do paciente 879381891459137', 'cns', '879381891459137'],
      ['Faltas na agenda, paciente (63) 98765-4321', 'telefone', '63987654321'],
      ['Mostrar a agenda do paciente 63 98765-4321', 'telefone', '63987654321'],
    ];
    for (const [texto, tipo, valor] of casos) expect(mascararPedido(texto).substituicoes, texto).toEqual([{ marcador: `[${tipo.toUpperCase()}_1]`, tipo, valor }]);
    // O DDD marcado (entre parênteses ou depois do +55) começa o telefone também logo depois do rótulo do código.
    for (const t of ['agenda (63) 98765-4321', 'agenda +55 63 98765-4321']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '63987654321' }]);
      expect(r.texto, t).toBe('agenda [TELEFONE_1]');
    }
    // Documentado ("Não pega"): sem o qualificador, o número logo depois do rótulo do código é o código; e o código ao lado da data continua código.
    for (const t of [
      'agenda do 98765-4321',
      'agenda 98765-4321',
      'CNES: 3212-3456',
      'Produção do CNES 92059.2022 por profissional',
      'agendas 3001-3010',
      'Agenda do paciente 2345678-01/03',
      'agenda do paciente 101 - 01/03/2026',
    ]) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
  });

  it('C6M3V-G2: depois do rótulo do telefone, o celular colado com o DDD (o DDD, o 9 e mais 8 dígitos) é telefone mesmo quando fecha um CPF válido, e o valor volta no filtro do celular; depois do rótulo do CPF e sem rótulo, continua CPF', () => {
    const CELULAR = '97993521939';
    expect(isValidCpf(CELULAR)).toBe(true);
    for (const t of ['Agendamentos do celular 97993521939', 'telefone 97993521939', 'whatsapp 97993521939', 'celular: 97993521939']) {
      expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: CELULAR }]);
    }
    const ag = GESTOR.find((f) => f.chave === 'agendamentos')!;
    const filtro = (campo: string, operador: string, marcador: string) =>
      ({ v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente' }], filtros: [{ campo, operador, valores: [marcador] }] }) as unknown as EspecificacaoRelatorio;
    const m = mascararPedido('Agendamentos do celular 97993521939');
    const marcador = m.substituicoes[0]!.marcador;
    const noCelular = recolocarValores(filtro('paciente_telefone', 'contem', marcador), m.substituicoes, ag);
    expect({ valores: noCelular.especificacao.filtros?.[0]?.valores, erros: noCelular.erros.map((e) => e.codigo) }).toEqual({ valores: [CELULAR], erros: [] });
    expect(recolocarValores(filtro('paciente_cpf', 'igual', marcador), m.substituicoes, ag).especificacao.filtros?.[0]?.valores).not.toEqual([CELULAR]);
    // Depois do rótulo do CPF e sem rótulo, a regra de antes (o dígito do CPF confere: é CPF); o fixo com o 0 da discagem que fecha um CPF válido, também depois do rótulo do telefone.
    expect(isValidCpf('06756026968')).toBe(true);
    const cpfs: [texto: string, valor: string][] = [
      ['CPF 97993521939', CELULAR],
      ['Agendamentos 97993521939', CELULAR],
      ['contato 06756026968', '06756026968'],
    ];
    for (const [t, valor] of cpfs) expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor }]);
  });

  it('C6M3V-M1: o telefone que termina em "ano", colado à data ou à hora seguinte, sai inteiro no marcador (com o DDD, com mais de 8 dígitos ou depois do rótulo do telefone) e a data fica; o fixo de 8 dígitos sem o DDD e sem o rótulo, não', () => {
    const casos: [texto: string, valor: string][] = [
      ['agendamentos do paciente (47) 94053-2015–01/03/2026', '47940532015'],
      ['agendamentos do paciente 47 9 4053-2026-01/03/2026', '47940532026'],
      ['agendamentos do paciente 94053-1999-01/03', '940531999'],
      ['agendamentos do paciente (71) 5824-1918–11/02', '7158241918'],
      ['agendamentos do paciente 47 99605-2037–05:43', '47996052037'],
      ['agendamentos do paciente 94053 - 2015-01/03/2026', '940532015'],
      ['agendamentos do paciente 94053-2015/01/03/2026', '940532015'],
      ['telefone 4829-1983/06/01', '48291983'],
      ['celular 3212-2010-01/03', '32122010'],
    ];
    for (const [texto, valor] of casos) expect(mascararPedido(texto).substituicoes, texto).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
    expect(mascararPedido('agendamentos do paciente (47) 94053-2015-01/03 por unidade').texto).toBe('agendamentos do paciente [TELEFONE_1]-01/03 por unidade');
    expect(mascararPedido('telefone 4829-1983/06/01').texto).toBe('telefone [TELEFONE_1]/06/01');
    // Documentado ("Não pega"): o fixo de 8 dígitos sem o DDD e sem o rótulo se escreve como a quantidade colada à data
    // ("vagas 2781-2019-03/08"); e o resto com hífen ("-01-03", "-03") não é data sozinho. A data fica inteira, e o número também.
    for (const t of ['agendamentos do paciente 3212-2010-01/03', 'Vagas 2781-2019-03/08 por profissional', 'agendamentos do paciente 94053-2015-01-03', 'agendamentos do paciente 94053-2015-03']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(t);
    }
  });

  it('C6M3V-M2: o telefone seguido de outro número no mesmo trecho fica inteiro no marcador (o ano logo depois do DDD marcado ou separado por espaço é a primeira metade; " (" liga fraco; o telefone com o DDD marcado não vira documento com o vizinho)', () => {
    const fixo = mascararPedido('telefone (21) 2063-2918.1529.');
    expect(fixo.texto).not.toContain('2063');
    expect(fixo.substituicoes.map((s) => s.valor)).toContain('2120632918');
    const comBarra = mascararPedido('91 2051-4562/2704');
    expect(comBarra.texto).not.toContain('2051');
    expect(comBarra.substituicoes.map((s) => s.valor)).toContain('9120514562');
    expect(mascararPedido('celular (92) - 99797-4013 (100 pacientes)').substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '92997974013' }]);
    expect(mascararPedido('+55 91 99160-4791.08/2021').substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '91991604791' }]);
    // O ano colado por barra ou hífen ao grupo de antes não é a primeira metade do número, e "5534" não é o 55 e o DDD 34.
    expect(mascararPedido('Agendamentos 11/2024-3832-6803 por unidade').texto).toBe('Agendamentos 11/2024-[TELEFONE_1] por unidade');
    expect(mascararPedido('Faltas do paciente 6376; (62) 5534-2015').substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '6255342015' }]);
    // O telefone com o DDD marcado deixa o vizinho de fora em vez de virar CNS; sem formato conhecido, ou com o DDD que não
    // existe, a reserva continua mascarando tudo (na dúvida, mascara).
    const vizinho = mascararPedido('+55 91 99160-4791 08');
    expect({ texto: vizinho.texto, substituicoes: vizinho.substituicoes }).toEqual({ texto: '[TELEFONE_1] 08', substituicoes: [{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '91991604791' }] });
    for (const t of ['Agendamentos do paciente (63) 987-654-321', 'Agendamentos do paciente (63) 98 765 4321', 'Agendamentos do paciente (20) 98765-4321']) {
      const r = mascararPedido(t);
      expect(r.texto, t).toBe('Agendamentos do paciente [CPF_1]');
      expect(r.substituicoes, t).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: t.replace(/\D/g, '') }]);
    }
  });

  it('C6M3V-M3: sem rótulo, o CPF de dígito errado em 4-4-3 com o primeiro grupo "de ano" continua CPF quando os dois primeiros grupos fecham um fixo ("2015 3344"); o número que deixa de fora só o começo, não', () => {
    expect(isValidCpf('20153344725')).toBe(false);
    for (const t of ['2015 3344 725', 'agendamentos do paciente 2015 3344 725']) {
      expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: '20153344725' }]);
    }
    expect(mascararPedido('901.2068-6704').texto).toBe('901.[TELEFONE_1]');
  });

  it('C6M3V-M4 (preço da dúvida, documentado): sem o rótulo do código, o CNES e o CBO seguidos do ano saem como telefone, porque o telefone com o DDD colado à primeira metade e a segunda "de ano" se escreve igual; com o rótulo, ficam como vieram', () => {
    const casos: [texto: string, valor: string][] = [
      ['Atendimentos da unidade 3794130 - 2026', '37941302026'],
      ['Atendimentos da UBS 6391234 2026 por profissional', '63912342026'],
      ['Produção do estabelecimento 6391234 - 2025', '63912342025'],
      ['Produção por ocupação 225125 2026', '2251252026'],
      ['Agendamentos do paciente 6398765 2026', '63987652026'],
      ['Agendamentos do paciente 633212 - 2026', '6332122026'],
    ];
    for (const [t, valor] of casos) expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
    for (const t of ['Atendimentos do CNES 3794130 - 2026', 'Produção do CBO 225125 2026', 'Atendimentos da unidade 3794130 em 2026']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
  });

  it('C6M3V-M5: a faixa de quantidades redondas depois de "contatos" ou "recados" chega ao modelo como veio; o fixo de metades redondas e os 8 dígitos sem formato depois do rótulo continuam telefone', () => {
    for (const t of ['Meta de contatos 12000 - 15000', 'Contatos 12000 - 15000 por mês', 'Recados 10000 - 12000']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
    // Documentado ("Não pega").
    const fixos: [texto: string, valor: string][] = [
      ['contato 3000 | 4000', '30004000'],
      ['contatos 1234 5678', '12345678'],
    ];
    for (const [t, valor] of fixos) expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
  });

  // Verificação 3 da máscara (C6M4V): 13 menores aceitos sem mudar o código (decisão 100). Os testes afirmam a saída de
  // hoje, escrita em RELATORIOS.md ("Máscara do pedido"): no preço da dúvida (mascara demais, ou com o tipo ou o valor
  // errado) e na lista do que não pega.
  it('C6M4V-R1 (preço da dúvida): depois do qualificador da pessoa, o código com cara de telefone ou de 11 ou 15 dígitos se lê sem rótulo e vira marcador; escrito logo depois do rótulo, fica como veio', () => {
    const casos: [texto: string, saida: string, tipo: TipoMascaraIa, valor: string][] = [
      ['protocolo do paciente 20261213000', 'protocolo do paciente [CPF_1]', 'cpf', '20261213000'],
      ['protocolo do paciente 202612130001234', 'protocolo do paciente [CNS_1]', 'cns', '202612130001234'],
      ['protocolo, paciente 20261213000', 'protocolo, paciente [CPF_1]', 'cpf', '20261213000'],
      ['CBO do cidadão 20260215512 em março', 'CBO do cidadão [CPF_1] em março', 'cpf', '20260215512'],
      ['código do paciente 1234567890', 'código do paciente [TELEFONE_1]', 'telefone', '1234567890'],
      ['prontuário da paciente 912345678', 'prontuário da paciente [TELEFONE_1]', 'telefone', '912345678'],
      ['agendas do usuário 3001-3010', 'agendas do usuário [TELEFONE_1]', 'telefone', '30013010'],
      ['Remarcações da agenda do usuário 5282-5351 de 01/03/2026 a 31/03/2026', 'Remarcações da agenda do usuário [TELEFONE_1] de 01/03/2026 a 31/03/2026', 'telefone', '52825351'],
    ];
    for (const [texto, saida, tipo, valor] of casos) {
      const r = mascararPedido(texto);
      expect({ texto: r.texto, substituicoes: r.substituicoes }, texto).toEqual({ texto: saida, substituicoes: [{ marcador: `[${tipo.toUpperCase()}_1]`, tipo, valor }] });
    }
    // O conselho: o código escrito logo depois do rótulo fica como veio (com o qualificador depois dele, ou sem nenhum).
    for (const t of ['protocolo 20261213000 do paciente', 'agendas 3001-3010 do usuário', 'código 1234567890 do paciente', 'protocolo 20261213000', 'agendas 3001-3010', 'código 1234567890']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
  });

  it('C6M4V-R2 (Não pega): depois de "CPF do contato", o CPF válido com cara de celular com o DDD sai telefone (o "contato" é o rótulo do telefone, mais perto do número); depois de "CPF do paciente", sai CPF', () => {
    const celularCpf = completeCpf('979935219'); // 97993521939: o DDD 97, o 9 e mais 8, com o dígito do CPF certo
    for (const t of [`CPF do contato ${celularCpf}`, `Agendamentos pelo CPF do contato ${celularCpf}`]) {
      const r = mascararPedido(t);
      expect({ texto: r.texto, substituicoes: r.substituicoes }, t).toEqual({ texto: t.replace(celularCpf, '[TELEFONE_1]'), substituicoes: [{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: celularCpf }] });
    }
    expect(mascararPedido(`CPF do paciente ${celularCpf}`).substituicoes).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: celularCpf }]);
  });

  it('C6M4V-R3 (preço da dúvida): o telefone cuja segunda metade parece um ano, seguido de uma quantidade que completa 11 dígitos, sai como CPF com a quantidade dentro do marcador, como a sequência de ano, código e número', () => {
    const casos: [texto: string, saida: string, valor: string][] = [
      ['Faltas do paciente 98765-2015 26 vezes', 'Faltas do paciente [CPF_1] vezes', '98765201526'],
      ['Agendamentos 98765-2015 10 dias', 'Agendamentos [CPF_1] dias', '98765201510'],
      ['3212-2010 100 pacientes', '[CPF_1] pacientes', '32122010100'],
      ['Vagas 2026 3001 100', 'Vagas [CPF_1]', '20263001100'],
      ['Metas 2025 3000 100', 'Metas [CPF_1]', '20253000100'],
    ];
    for (const [texto, saida, valor] of casos) {
      const r = mascararPedido(texto);
      expect({ texto: r.texto, substituicoes: r.substituicoes }, texto).toEqual({ texto: saida, substituicoes: [{ marcador: '[CPF_1]', tipo: 'cpf', valor }] });
    }
  });

  it('C6M4V-R4 (Não pega): a quantidade de 5 dígitos começando por 9, colada ao ano e à data, sai como o celular cuja segunda metade parece um ano; quando ela, o ano e o dia fecham um CPF válido, o dia vai junto', () => {
    const casos: [texto: string, saida: string, valor: string][] = [
      ['Atendimentos 91413-2024-08/12/2026', 'Atendimentos [TELEFONE_1]-08/12/2026', '914132024'],
      ['Atendimentos 99080-2017-02/12/2026', 'Atendimentos [TELEFONE_1]-02/12/2026', '990802017'],
      ['Atendimentos 99889-2026-21/01/2026', 'Atendimentos [TELEFONE_1]-21/01/2026', '998892026'],
    ];
    for (const [texto, saida, valor] of casos) {
      const r = mascararPedido(texto);
      expect({ texto: r.texto, substituicoes: r.substituicoes }, texto).toEqual({ texto: saida, substituicoes: [{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }] });
    }
    const cpf = completeCpf('951492018'); // 95149201804: a quantidade, o ano e o dia
    const r = mascararPedido(`Atendimentos ${cpf.slice(0, 5)}-${cpf.slice(5, 9)}-${cpf.slice(9)}/05/2026`);
    expect({ texto: r.texto, substituicoes: r.substituicoes }).toEqual({ texto: 'Atendimentos [CPF_1]/05/2026', substituicoes: [{ marcador: '[CPF_1]', tipo: 'cpf', valor: cpf }] });
  });

  it('C6M4V-R5 (preço da dúvida): depois do rótulo do telefone, o número de 1 dígito depois do fixo escrito com "+55 (DD)" entra no marcador e no valor; nos outros casos, o "+55" fica fora do marcador, com o valor certo', () => {
    const casos: [texto: string, saida: string, valor: string][] = [
      ['telefone +55 (63) 3212-3456 2 vezes', 'telefone [TELEFONE_1] vezes', '63321234562'],
      ['telefone +55 (19) 3833-7537 3', 'telefone [TELEFONE_1]', '19383375373'],
      ['celular +55 (63) 98765-4321 3 faltas', 'celular +55 [TELEFONE_1] 3 faltas', '63987654321'],
      ['telefone +55 (63) 3212-3456 10 vezes', 'telefone +55 [TELEFONE_1] 10 vezes', '6332123456'],
      ['+55 (63) 3212-3456 3 vezes', '+55 [TELEFONE_1] 3 vezes', '6332123456'],
    ];
    for (const [texto, saida, valor] of casos) {
      const r = mascararPedido(texto);
      expect({ texto: r.texto, substituicoes: r.substituicoes }, texto).toEqual({ texto: saida, substituicoes: [{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }] });
    }
  });

  it('C6M4V-P1 (Não pega): o celular com o DDD colado à primeira metade e a segunda que parece um ano, colado à data ou à hora que começa por um número de 01 a 12, vai como veio, também depois do rótulo do telefone; com o DDD separado, ou sem o mês depois do ano, vira marcador', () => {
    for (const t of [
      'celular 1499687-1979-12/06/2026',
      'Remarcações 1499687-1979-12/06/2026',
      'agendamentos do paciente 6398765-2015-01/03/2026',
      'Faltas do paciente celular 8697774-1982–01-02-2027',
      'celular 1499687-1979-08:30',
    ]) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
    const casos: [texto: string, saida: string][] = [
      ['celular 14 99687-1979-12/06/2026', 'celular [TELEFONE_1]-12/06/2026'],
      ['celular 1499687-1979-13/06/2026', 'celular [TELEFONE_1]-13/06/2026'],
      ['celular 1499687-1979-14:30', 'celular [TELEFONE_1]-14:30'],
    ];
    for (const [texto, saida] of casos) {
      const r = mascararPedido(texto);
      expect({ texto: r.texto, substituicoes: r.substituicoes }, texto).toEqual({ texto: saida, substituicoes: [{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '14996871979' }] });
    }
  });

  it('C6M4V-P2 (Não pega): sem rótulo, o CPF de dígito errado em 4-4-3 com um grupo de ano vai como veio quando os dois primeiros grupos não fecham um fixo (o 19xx no primeiro grupo, o ano no segundo depois de um primeiro que não começa por 2 a 5, dois anos); depois de "CPF", vira marcador', () => {
    for (const t of ['1991 9698 793', 'Faltas do paciente 1995 3021 753 por unidade', 'agendamentos do paciente 1990.7473.045', '8350-1984-977', 'agendamentos do paciente 2021-2026-896']) {
      expect(isValidCpf(t.replace(/\D/g, '')), t).toBe(false);
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
    for (const t of ['CPF 1991 9698 793', 'CPF 8350-1984-977', 'CPF 2021-2026-896']) expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: t.replace(/\D/g, '') }]);
  });

  it('C6M4V-P3 (preço da dúvida): a faixa de quantidades redondas com o ponto de milhar depois de "contatos" ou "recados" sai como telefone; sem o ponto, fica como veio', () => {
    const casos: [texto: string, saida: string, valor: string][] = [
      ['contatos 12.000 - 15.000', 'contatos [TELEFONE_1]', '1200015000'],
      ['Meta de contatos 12.000 - 15.000', 'Meta de contatos [TELEFONE_1]', '1200015000'],
      ['Contatos 12.000 - 15.000 por mês', 'Contatos [TELEFONE_1] por mês', '1200015000'],
      ['Recados 10.000 - 12.000', 'Recados [TELEFONE_1]', '1000012000'],
      ['Unidades com contatos 7.000 - 6.000', 'Unidades com contatos [TELEFONE_1]', '70006000'],
    ];
    for (const [texto, saida, valor] of casos) {
      const r = mascararPedido(texto);
      expect({ texto: r.texto, substituicoes: r.substituicoes }, texto).toEqual({ texto: saida, substituicoes: [{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }] });
    }
    for (const t of ['contatos 12000 - 15000', 'contato 1000 | 2000']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
  });

  it('C6M4V-P4 (Não pega): depois do rótulo do telefone com um qualificador que a máscara não conhece, o celular com o DDD colado que fecha um CPF válido sai CPF; com "do paciente" ou "de contato", sai telefone', () => {
    const celularCpf = completeCpf('979935219'); // 97993521939
    for (const t of [`celular do responsável ${celularCpf}`, `telefone da mãe ${celularCpf}`, `telefone (celular) ${celularCpf}`]) {
      expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: celularCpf }]);
    }
    for (const t of [`celular do paciente ${celularCpf}`, `celular de contato ${celularCpf}`]) {
      expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: celularCpf }]);
    }
  });

  it('C6M4V-P5 (Não pega): o fixo de 8 dígitos ou a quantidade colada ao ano e à data ou à hora fica como veio só quando o número depois do ano é um mês; com o dia de 13 a 31 ou a hora "14:30", sai como o par "vagas 3001-3010"', () => {
    for (const t of ['vagas 2781-2019-03/08', 'vagas 2781-2019-12/04', 'agendamentos do paciente 3212-2010-08:15', 'Senha 2243-2021-08:15']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
    const casos: [texto: string, saida: string, valor: string][] = [
      ['vagas 2781-2019-16/04', 'vagas [TELEFONE_1]-16/04', '27812019'],
      ['Vagas 5547-2024-16/04 por profissional', 'Vagas [TELEFONE_1]-16/04 por profissional', '55472024'],
      ['vagas 2781-2019-14:30', 'vagas [TELEFONE_1]-14:30', '27812019'],
      ['Senha 2243-2021-00:15', 'Senha [TELEFONE_1]-00:15', '22432021'],
      ['agendamentos do paciente 3212-2010-16/04', 'agendamentos do paciente [TELEFONE_1]-16/04', '32122010'],
    ];
    for (const [texto, saida, valor] of casos) {
      const r = mascararPedido(texto);
      expect({ texto: r.texto, substituicoes: r.substituicoes }, texto).toEqual({ texto: saida, substituicoes: [{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }] });
    }
  });

  it('C6M4V-P6 (preço da dúvida): depois do rótulo do telefone, o número antes do telefone entra no marcador e no valor; sem o rótulo, o "55" do começo de um fixo seguido de um código de 4 dígitos se lê como o código do país', () => {
    const casos: [texto: string, saida: string, valor: string][] = [
      ['telefone 100 99955-4349', 'telefone [TELEFONE_1]', '100999554349'],
      ['telefone 3 (99) 2052-4745', 'telefone [TELEFONE_1]', '39920524745'],
      ['5571-5016 9001', '[TELEFONE_1]', '7150169001'],
    ];
    for (const [texto, saida, valor] of casos) {
      const r = mascararPedido(texto);
      expect({ texto: r.texto, substituicoes: r.substituicoes }, texto).toEqual({ texto: saida, substituicoes: [{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }] });
    }
  });

  it('C6M4V-P7 (Não pega): o telefone cuja segunda metade parece um ano, seguido de uma barra ou de um hífen e de um resto que sozinho não é data (a linha seguinte: "(63) 3212-2010/11"), vai como veio, também com o DDD entre parênteses (sem o "+55") e o rótulo; quando o ano e o resto não formam uma data, vira marcador', () => {
    for (const t of ['telefone (63) 3212-2010/11', 'Agendamentos do paciente (63) 3212-1999/03', 'telefone (47) 94053-2015-03']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
    const r = mascararPedido('(63) 3212-2010/13');
    expect({ texto: r.texto, substituicoes: r.substituicoes }).toEqual({ texto: '[TELEFONE_1]/13', substituicoes: [{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '6332122010' }] });
  });

  it('C6M4V-P8 (Não pega): o fixo com o 0 da discagem colado que fecha um CPF válido sai CPF também depois do rótulo do telefone, e o valor só volta no filtro do CPF; em grupos, sai telefone', () => {
    const fixoCpf = completeCpf('063321234'); // 06332123427: o 0 da discagem, o DDD 63 e o fixo 3212-3427
    expect(mascararPedido(`telefone ${fixoCpf}`).substituicoes).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: fixoCpf }]);
    expect(mascararPedido('telefone 063 3212-3427').substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '6332123427' }]);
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
