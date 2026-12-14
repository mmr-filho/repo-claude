import { describe, expect, it } from 'vitest';
import { mascararPedido, normalizarPedido } from '../src/relatorios';

/**
 * Verificação 2 da máscara (c6m3v), achado C6M3V-M5 (menor, regressão da correção 2 dentro de um preço da dúvida
 * documentado): o plural novo do rótulo do telefone ("contatos", "recados") leva a faixa de quantidades de 5 dígitos
 * ("12000 - 15000", 10 dígitos) para a regra "de 8 a 13 dígitos depois do rótulo do telefone é telefone": a faixa vira
 * [TELEFONE_1] e some do que vai ao modelo. Antes da correção 2, estes pedidos iam como vieram.
 */
describe('C6M3V-M5: a faixa de quantidades depois de "contatos" ou "recados" chega ao modelo como veio', () => {
  it.each(['Meta de contatos 12000 - 15000', 'Contatos 12000 - 15000 por mês', 'Recados 10000 - 12000'])('%s', (texto) => {
    const r = mascararPedido(texto);
    expect(r.substituicoes).toEqual([]);
    expect(r.texto).toBe(normalizarPedido(texto));
  });
});
