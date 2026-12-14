import { describe, expect, it } from 'vitest';
import { isValidCpf } from '../src/documents';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v), achado C6M4V-R2 (menor, regressão da correção 3): em "CPF do contato 97993521939",
 * o "contato" não entra no meio do rótulo do CPF, então o número fica com o rótulo do telefone, e a regra nova do G2
 * (celular com o DDD colado depois do rótulo do telefone é telefone mesmo com o dígito do CPF certo) tira o CPF da
 * pessoa de contato do filtro do CPF: sai [TELEFONE_1] e o valor só volta no filtro do telefone. Antes da correção 3
 * saía [CPF_1] (na sonda, 233 de 300 CPFs válidos com cara de celular).
 */
describe('C6M4V-R2: o CPF escrito depois de "CPF do contato" continua CPF', () => {
  it('"CPF do contato" seguido de um CPF válido com cara de celular sai [CPF_1]', () => {
    expect(isValidCpf('97993521939')).toBe(true);
    for (const t of ['CPF do contato 97993521939', 'Agendamentos pelo CPF do contato 97993521939']) {
      expect(mascararPedido(t).substituicoes, t).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: '97993521939' }]);
    }
  });
});
