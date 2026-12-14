import { describe, expect, it } from 'vitest';
import { isValidCpf } from '../src/documents';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 2 da máscara (c6m3v), achado C6M3V-M3 (menor, regressão da correção 2, grafia rara): sem rótulo, o CPF
 * de dígito errado em 4-4-3 cujo primeiro grupo parece um ano ("2015 3344 725") deixou de ser CPF (a reserva agora
 * exclui grupos de ano) e sai como um fixo de 8 dígitos e um resto: "725" vai ao provedor e o tipo fica errado. Antes da
 * correção 2 saía "[CPF_1]" (como "5299 8224 725", o exemplo da documentação).
 */
describe('C6M3V-M3: o CPF de dígito errado em 4-4-3 com o primeiro grupo "de ano" continua CPF', () => {
  it.each(['2015 3344 725', 'agendamentos do paciente 2015 3344 725'])('%s', (texto) => {
    expect(isValidCpf('20153344725')).toBe(false);
    expect(mascararPedido(texto).substituicoes).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: '20153344725' }]);
  });
});
