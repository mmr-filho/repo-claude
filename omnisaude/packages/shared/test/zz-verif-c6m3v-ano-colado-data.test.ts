import { describe, expect, it } from 'vitest';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 2 da máscara (c6m3v), achado C6M3V-M1 (menor, regressão da correção 2): o telefone cujo último grupo
 * parece um ano (19xx ou 20xx), colado por hífen, travessão ou barra a uma data ou hora seguinte, vai inteiro sem
 * máscara: a data curta nova ("2015-01", "1983/06") começa logo depois de "dígito + separador" e leva o último grupo
 * do telefone; o resto não fecha formato nenhum. O caso irmão com o último grupo que não é ano ("(47) 94053-8609-01/03",
 * da correção 2) passa. Antes da correção 2, todos estes casos viravam o marcador esperado abaixo.
 */
describe('C6M3V-M1: o telefone que termina em "ano" e vem colado à data ou à hora continua mascarado', () => {
  const casos: [texto: string, valor: string][] = [
    ['agendamentos do paciente (47) 94053-2015–01/03/2026', '47940532015'],
    ['agendamentos do paciente 47 9 4053-2026-01/03/2026', '47940532026'],
    ['agendamentos do paciente 94053-1999-01/03', '940531999'],
    ['agendamentos do paciente (71) 5824-1918–11/02', '7158241918'],
    ['agendamentos do paciente 47 99605-2037–05:43', '47996052037'],
    ['agendamentos do paciente 3212-2010-01/03', '32122010'],
    ['telefone 4829-1983/06/01', '48291983'],
  ];

  it.each(casos)('%s', (texto, valor) => {
    expect(mascararPedido(texto).substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
  });

  it('o caso da correção 2 com o último grupo de ano ("2015" no lugar de "8609") não fica fora do marcador', () => {
    expect(mascararPedido('agendamentos do paciente (47) 94053-2015-01/03 por unidade').texto).toBe('agendamentos do paciente [TELEFONE_1]-01/03 por unidade');
  });
});
