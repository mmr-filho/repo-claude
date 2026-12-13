import { describe, expect, it } from 'vitest';
import { cnsFromBase, completeCpf } from '../src/documents';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação adversarial da entrega 6 (c6v1): a máscara do pedido que vai ao provedor e ao registro. Cada pedido abaixo
 * traz um CPF, um CNS, um telefone ou um e-mail escrito de um jeito comum (com espaço, ponto, hífen, sem o DDD, fixo) e
 * o texto mascarado não pode trazer os dígitos (ou o endereço) de volta. Dados sintéticos (CPF e CNS com dígitos válidos).
 */
const CPF = completeCpf('529982247'); // 52998224725
const CNS = cnsFromBase('16485987320'); // 164859873200008
const digitos = (s: string) => s.replace(/\D/g, '');

const vazamentos: [string, string, string][] = [
  ['CPF com espaços', 'agendamentos do paciente 529 982 247 25 em março', CPF],
  ['CPF só com pontos', 'agendamentos do paciente 529.982.247.25 em março', CPF],
  ['CPF com hífens', 'agendamentos do paciente 529-982-247-25 em março', CPF],
  ['CPF com barra no dígito', 'agendamentos do paciente 529.982.247/25 em março', CPF],
  ['CPF com o dígito colado', 'agendamentos do paciente 529.982.24725 em março', CPF],
  ['CPF com rótulo e espaços, seguido de ano', 'agendamentos do CPF 529 982 247 25 2026', CPF],
  ['CNS com hífens', 'agendamentos do cartão 164-8598-7320-0008', CNS],
  ['CNS em grupos de 4 do começo', 'agendamentos do cartão 1648 5987 3200 008', CNS],
  ['CNS em grupos de 5', 'agendamentos do cartão 16485 98732 00008', CNS],
  ['celular com DDD e o 9 separado (o jeito mais comum)', 'agendamentos do paciente 63 9 8765-4321', '63987654321'],
  ['celular com DDD e hífens', 'agendamentos do paciente 63-98765-4321', '63987654321'],
  ['celular com DDD e pontos', 'agendamentos do paciente 63.98765.4321', '63987654321'],
  ['celular com o 9 separado, sem DDD', 'agendamentos de quem tem o número 9 8765-4321', '987654321'],
  ['celular sem hífen, com espaço', 'agendamentos de quem tem o número 98765 4321', '987654321'],
  ['celular só dígitos, sem DDD', 'agendamentos de quem tem o número 987654321', '987654321'],
  ['celular com 0 e DDD', 'agendamentos de quem tem o número 063987654321', '63987654321'],
  ['fixo com DDD sem parênteses', 'agendamentos de quem tem o fixo 63 3212-3456', '6332123456'],
  ['fixo com DDD só dígitos', 'agendamentos de quem tem o fixo 6332123456', '6332123456'],
  ['fixo sem DDD', 'agendamentos de quem tem o fixo 3212-3456', '32123456'],
  ['fixo com +55', 'agendamentos de quem tem o fixo +55 63 3212-3456', '6332123456'],
  ['segundo telefone depois do rotulado', 'agendamentos do tel: 3212-3456 - 3212-3457', '32123457'],
];

describe('zz-verif c6v1: a máscara do pedido (o que vai ao provedor e ao registro)', () => {
  it.each(vazamentos)('%s: o número não sai no texto mascarado', (_caso, pedido, numero) => {
    const { texto } = mascararPedido(pedido);
    expect(digitos(texto), `texto mascarado: ${texto}`).not.toContain(numero);
  });

  it('e-mail com acento na parte local: o começo do endereço (o nome) sai no texto mascarado', () => {
    const { texto } = mascararPedido('agendamentos de maria.joão@exemplo.com');
    expect(texto).not.toContain('maria.jo');
  });

  it('código de 11 dígitos que não é CPF (código externo, protocolo, código do sistema anterior) não vira [CPF_1]', () => {
    for (const pedido of ['encaminhamentos com código externo 20261234567', 'agendamentos do código 12345678901 do sistema anterior']) {
      const { texto, substituicoes } = mascararPedido(pedido);
      expect(substituicoes, texto).toEqual([]);
    }
  });
});
