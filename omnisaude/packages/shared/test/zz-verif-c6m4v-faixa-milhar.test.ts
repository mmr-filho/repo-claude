import { describe, expect, it } from 'vitest';
import { mascararPedido, normalizarPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v), achado C6M4V-P3 (menor, já existia; correção parcial de C6M3V-M5): a exceção nova da
 * faixa de quantidades redondas depois do rótulo do telefone só reconhece os dois grupos sem o ponto de milhar
 * ("contatos 12000 - 15000"). Escrita do jeito mais comum, com o ponto ("contatos 12.000 - 15.000"), a faixa ainda vira
 * [TELEFONE_1] e some do pedido, também nos plurais que a correção 2 trouxe. Antes da correção 2, com o plural, a faixa
 * ficava como veio (na sonda, 369 de 2.200 faixas depois dos rótulos do telefone).
 */
describe('C6M4V-P3: a faixa de quantidades com o ponto de milhar depois de "contatos" chega ao modelo como veio', () => {
  for (const t of ['Meta de contatos 12.000 - 15.000', 'Contatos 12.000 - 15.000 por mês', 'Recados 10.000 - 12.000', 'Unidades com contatos 7.000 - 6.000']) {
    it(t, () => {
      const r = mascararPedido(t);
      expect(r.substituicoes).toEqual([]);
      expect(r.texto).toBe(normalizarPedido(t));
    });
  }
});
