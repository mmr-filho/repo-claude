import { describe, expect, it } from 'vitest';
import { isValidCpf } from '../src/documents';
import { mascararPedido } from '../src/relatorios-ia';

/**
 * Reverificação 2 da entrega 6 (c6r2), achado menor: casos raros da mesma classe de C6R1-G1 que continuam saindo sem
 * máscara e que a lista do que não se pega (docs/RELATORIOS.md, "Máscara do pedido") não cita. O telefone não tem rede
 * de segurança e, depois do rótulo "celular", os grupos ligados por um sinal que não é espaço, ponto, hífen ou barra (o
 * ponto do meio U+00B7, o sublinhado) não se juntam (o rótulo do CPF e do CNS junta por até quatro caracteres que não
 * sejam letra; o do telefone, não). O arroba pequeno U+FE6B não vira "@" (a normalização só converte U+FF01 a U+FF5E).
 * O CPF de dígito errado sem rótulo com o ponto do meio (a lista fala só da vírgula). Dados sintéticos.
 */
const u = (n: number) => String.fromCodePoint(n);
const CPF_ERRADO = '38412790598'; // o certo é 384.127.905-88

const casos: [string, string, string][] = [
  ['celular com o ponto do meio U+00B7, depois do rótulo', `quem tem o celular 63 98765${u(0xb7)}4321 em maio`, '987654321'],
  ['celular com sublinhado, depois do rótulo', 'quem tem o celular 63 98765_4321 em maio', '987654321'],
  ['e-mail com o arroba pequeno U+FE6B', `agendamentos de maria.souza${u(0xfe6b)}exemplo.com.br`, 'maria.souza'],
  ['CPF de dígito errado com o ponto do meio, sem rótulo', `agendamentos do paciente 384${u(0xb7)}127${u(0xb7)}905-98 em maio`, CPF_ERRADO],
];

describe('c6r2: casos raros que ainda passam sem máscara', () => {
  it('o CPF do último caso tem mesmo o dígito errado', () => expect(isValidCpf(CPF_ERRADO)).toBe(false));

  it.each(casos)('%s', (_nome, pedido, sensivel) => {
    const r = mascararPedido(pedido);
    const semMarcadores = r.texto.replace(/\[(?:CPF|CNS|TELEFONE|EMAIL)_\d+\]/g, '');
    const vazou = /^\d+$/.test(sensivel) ? semMarcadores.replace(/\D/g, '').includes(sensivel) : semMarcadores.includes(sensivel);
    expect(vazou, `vai ao modelo: ${JSON.stringify(r.texto)} (máscaras ${JSON.stringify(r.mascaras)})`).toBe(false);
  });
});
