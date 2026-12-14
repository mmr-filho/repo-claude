import { describe, expect, it } from 'vitest';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v), achado C6M4V-P6 (menor, já existia): na divisão dos grupos vizinhos, depois do
 * rótulo do telefone, o número que vem ANTES do telefone, só com um espaço, entra no marcador: o telefone achado não
 * começa no primeiro grupo e a regra dos 8 a 13 dígitos junta tudo, também antes do DDD entre parênteses. O valor que
 * volta no filtro não é o telefone e a quantidade some do pedido. Sem rótulo, o "55" do começo de um fixo seguido de
 * um código de 4 dígitos é lido como o código do país, e o valor perde o começo do fixo. O preço da dúvida da doc fala
 * só do vizinho que vem DEPOIS e da reserva de 11 ou 15 dígitos. Iguais antes da correção 3.
 */
describe('C6M4V-P6: o número antes do telefone fica fora do marcador', () => {
  const casos: [texto: string, esperado: string, valor: string][] = [
    ['telefone 100 99955-4349', 'telefone 100 [TELEFONE_1]', '999554349'],
    ['telefone 3 (99) 2052-4745', 'telefone 3 [TELEFONE_1]', '9920524745'],
    ['5571-5016 9001', '[TELEFONE_1] 9001', '55715016'],
  ];
  for (const [t, esperado, valor] of casos) {
    it(t, () => {
      const r = mascararPedido(t);
      expect(r.substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
      expect(r.texto).toBe(esperado);
    });
  }
});
