import { describe, expect, it } from 'vitest';
import { isValidCpf } from '../src/documents';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v), achado C6M4V-P2 (menor, já existia; correção parcial de C6M3V-M3): sem rótulo, o
 * CPF de dígito errado em 4-4-3 com um grupo "de ano" só volta a ser CPF quando os dois primeiros grupos fecham um fixo
 * ("2015 3344 725"). Com o ano 19xx no primeiro grupo, ou com o ano no segundo, vai inteiro sem máscara. A decisão 100 e
 * o título do teste C6M3V-M3 dizem, sem essa condição, que "o CPF de dígito errado em 4-4-3 com o primeiro grupo de ano
 * volta a ser CPF". Antes da correção 2, todos estes casos saíam [CPF_1] (na sonda, 69 de 600).
 */
describe('C6M4V-P2: o CPF de dígito errado em 4-4-3 com um grupo de ano continua CPF', () => {
  const casos: [texto: string, valor: string][] = [
    ['1991 9698 793', '19919698793'],
    ['Faltas do paciente 1995 3021 753 por unidade', '19953021753'],
    ['agendamentos do paciente 1990.7473.045', '19907473045'],
    ['8350-1984-977', '83501984977'],
  ];
  for (const [t, valor] of casos) {
    it(t, () => {
      expect(isValidCpf(valor)).toBe(false);
      expect(mascararPedido(t).substituicoes).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor }]);
    });
  }
});
