import { describe, expect, it } from 'vitest';
import { mascararPedido } from '../src/relatorios-ia';

/**
 * Reverificação 2 da entrega 6 (c6r2), achado menor: depois da segunda correção, o período escrito como intervalo de
 * datas com hífen logo depois de "sem CPF de" ou "sem cartão do SUS de" vira marcador de CPF ou de CNS (a leitura do
 * documento depois do rótulo junta os grupos ligados por até quatro caracteres que não sejam letra e, com 9 dígitos ou
 * mais, mascara). O pedido de qualidade de cadastro ("agendamentos de pacientes sem CPF de 01/03/2026 - 31/03/2026") vai
 * ao modelo sem o período. Com o código de antes da segunda correção, os mesmos textos saíam intactos.
 */
const u = (n: number) => String.fromCodePoint(n);
const PEDIDOS = [
  'agendamentos de pacientes sem CPF de 01/03/2026 - 31/03/2026',
  `agendamentos de pacientes sem CPF de 01/03/2026 ${u(0x2013)} 31/03/2026`,
  'pessoas cadastradas sem CPF, 01/01/2026 - 30/06/2026',
  'pacientes sem cartão do SUS de 01/03/2026 - 31/03/2026',
  'atendimentos de pacientes sem CNS de 01/12/2026 - 13/12/2026 por unidade',
];

describe('c6r2: o intervalo de datas depois de "sem CPF de" não é documento', () => {
  it.each(PEDIDOS)('%s: nada vira marcador e as datas chegam ao modelo', (pedido) => {
    const r = mascararPedido(pedido);
    expect(r.mascaras, `vai ao modelo: ${JSON.stringify(r.texto)}`).toEqual({ cpf: 0, cns: 0, telefone: 0, email: 0 });
    expect(r.texto).toMatch(/\d{2}\/\d{2}\/2026 - \d{2}\/\d{2}\/2026/);
  });
});
