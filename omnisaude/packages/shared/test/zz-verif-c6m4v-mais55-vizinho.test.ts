import { describe, expect, it } from 'vitest';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v), achado C6M4V-R5 (menor, regressão da correção 3, efeito da correção de
 * C6M3V-M2): depois do rótulo do telefone, o fixo com "+55 (DD)" seguido de um número de 1 dígito separado por espaço
 * leva o vizinho para dentro do marcador: o " (" do DDD agora liga fraco, o "+55" deixa de ser coerente com o resto, a
 * divisão acha o telefone a partir do DDD e a regra dos 8 a 13 dígitos depois do rótulo junta tudo (55 + DDD + 8 + 1 =
 * 13). O valor que volta no filtro tem um dígito a mais e a quantidade some do pedido. Antes da correção 3, saía
 * "[TELEFONE_1] 2 vezes" com o valor certo (na sonda, 3 de 2.600).
 */
describe('C6M4V-R5: o vizinho de 1 dígito do "+55 (DD) fixo" fica fora do marcador', () => {
  const casos: [texto: string, esperado: string, valor: string][] = [
    ['telefone +55 (63) 3212-3456 2 vezes', 'telefone [TELEFONE_1] 2 vezes', '6332123456'],
    ['telefone +55 (19) 3833-7537 3', 'telefone [TELEFONE_1] 3', '1938337537'],
  ];
  for (const [t, esperado, valor] of casos) {
    it(t, () => {
      const r = mascararPedido(t);
      expect(r.substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
      expect(r.texto).toBe(esperado);
    });
  }
});
