import { describe, expect, it } from 'vitest';
import { mascararPedido, normalizarPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v):
 * - achado C6M4V-R4 (menor, regressão da correção 3, efeito da correção de C6M3V-M1): a quantidade de 5 dígitos que
 *   começa por 9, colada ao ano e à data, agora se lê como celular de 9 dígitos que termina no ano ("mais de 8
 *   dígitos") e vira marcador; quando a quantidade, o ano e o dia fecham um CPF válido, a data é cortada ("[CPF_1]/05/2026").
 *   Antes da correção 3, os dois chegavam ao modelo como vieram (na sonda, 10 de 1.500).
 * - achado C6M4V-P5 (menor, já existia): o exemplo da lista do que não pega ("vagas 2781-2019-03/08" fica como veio)
 *   só vale quando o dia logo depois do ano é um mês válido (até 12): com o dia 13 a 31, a quantidade e o ano viram
 *   [TELEFONE_1] (na sonda, 93 de 1.500, como "Vagas 5547-2024-16/04" e "Senha 2243-2021-00:15").
 */
describe('C6M4V-R4 e P5: a quantidade colada ao ano e à data chega ao modelo como veio', () => {
  it('a quantidade de 5 dígitos começando por 9 não vira celular (R4)', () => {
    for (const t of ['Atendimentos 91413-2024-08/12/2026', 'Atendimentos 99080-2017-02/12/2026']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
  });

  it('a data não é cortada pelo CPF que fecha com o dia (R4)', () => {
    const t = 'Atendimentos 95149-2018-04/05/2026';
    const r = mascararPedido(t);
    expect(r.texto).toContain('04/05/2026');
    expect(r.substituicoes.map((s) => s.tipo)).not.toContain('cpf');
  });

  it('o exemplo da doc vale com qualquer dia (P5)', () => {
    for (const t of ['vagas 2781-2019-03/08', 'vagas 2781-2019-16/04', 'Vagas 5547-2024-16/04 por profissional']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
  });
});
