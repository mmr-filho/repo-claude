import { describe, expect, it } from 'vitest';
import { isValidCpf } from '../src/documents';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v), achado C6M4V-P4 (menor, já existia; o resto de C6M3V-G2): o desempate do rótulo do
 * telefone só vale quando entre o rótulo e o número vêm os qualificadores da lista. Com "do responsável", "da mãe" ou o
 * tipo entre parênteses ("telefone (celular)"), o número fica sem rótulo, e o celular colado com o DDD que por acaso
 * fecha um CPF válido (cerca de 1 em 100) sai [CPF_1]: o valor só volta no filtro do CPF, como no G2. Não está na lista
 * do que não pega.
 */
describe('C6M4V-P4: o celular colado com o DDD depois do rótulo do telefone e de um qualificador comum é telefone', () => {
  it('"celular do responsável", "telefone da mãe" e "telefone (celular)" seguidos de 97993521939 saem [TELEFONE_1]', () => {
    expect(isValidCpf('97993521939')).toBe(true);
    for (const t of ['celular do responsável 97993521939', 'telefone da mãe 97993521939', 'telefone (celular) 97993521939']) {
      expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '97993521939' }]);
    }
  });
});
