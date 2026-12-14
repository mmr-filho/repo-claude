import { describe, expect, it } from 'vitest';
import { isValidCpf } from '../src/documents';
import { mascararPedido } from '../src/relatorios';

/*
 * Verificação c6m2v, achado C6M2V-M1 (menor, regressão da correção de C6R2-M1): o CPF de dígito errado escrito com espaços
 * (3-3-3-2 ou 9-2), sem o rótulo, seguido de " / " e uma data, vai inteiro sem máscara. O código de antes da correção dava
 * "[CPF_1] / 01/03/2026": agora "01 / 01/03" se lê como data (dd/mm/aa) e leva os dois últimos dígitos. Sintético.
 */
describe('C6M2V-M1: o CPF de dígito errado com espaços, seguido de " / " e uma data, continua mascarado', () => {
  it.each([
    'agendamentos do paciente 073 385 950 01 / 01/03/2026 por unidade',
    'agendamentos do paciente 073 385 950 01 / 03/2026 por unidade',
    'agendamentos do paciente 073 385 950 01 / 01/03/2026 - 31/03/2026 por unidade',
    'agendamentos do paciente 073385950 01 / 01/03/2026 por unidade',
  ])('%s', (pedido) => {
    expect(isValidCpf('07338595001')).toBe(false);
    const m = mascararPedido(pedido);
    // Hoje: o texto sai como veio, sem marcador.
    expect(m.substituicoes).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: '07338595001' }]);
    expect(m.texto).not.toMatch(/073 ?385 ?950/);
  });
});

/*
 * Achado C6M2V-M7 (menor, regressão da mesma correção): o DDD do celular colado à data por hífen ou barra vira o fim da
 * data ("01/03" + "/" + "2026-11", um intervalo até novembro de 2026; ou o ano de dois dígitos de "01/03/47"), fica no
 * texto e sai do valor que volta ao filtro. O código de antes dava "01/03/2026-[TELEFONE_1]" com o DDD no valor.
 */
describe('C6M2V-M7: o DDD do celular colado à data continua no marcador do telefone', () => {
  it.each([
    // Hoje: "agendamentos de 01/03/2026-11 [TELEFONE_1] por unidade", com [TELEFONE_1] = 987654321.
    ['agendamentos de 01/03/2026-11 9 8765-4321 por unidade', '11987654321'],
    // Hoje: "agendamentos de 01/03/2026/12 [TELEFONE_1] por unidade", com [TELEFONE_1] = 945023045.
    ['agendamentos de 01/03/2026/12 9 4502-3045 por unidade', '12945023045'],
  ])('%s', (pedido, valor) => {
    const m = mascararPedido(pedido);
    expect(m.substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
  });
});
