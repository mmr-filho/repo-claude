import { describe, expect, it } from 'vitest';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v), achados de telefone que vai inteiro sem máscara quando a metade "de ano" é lida
 * como data (já existiam antes da correção 3; regressões da correção 2 que a correção 3 não alcançou; antes da
 * correção 2, todos viravam o marcador esperado abaixo):
 * - C6M4V-P1 (menor): o celular com o DDD colado à primeira metade ("1499687-1979"), colado à data ou à hora seguinte,
 *   vaza inteiro, mesmo depois do rótulo do telefone. A decisão 100 diz que o telefone que termina em ano, colado à
 *   data, sai inteiro "com o DDD, com mais de 8 dígitos ou depois do rótulo do telefone": aqui há os três (na sonda, 28
 *   de 2.680). Não está na lista do que não pega (lá está só o fixo de 8 dígitos sem o DDD e sem o rótulo).
 * - C6M4V-P7 (menor): o fixo escrito com a linha seguinte depois da barra ("(63) 3212-2010/11", o 3212-2010 e o
 *   3212-2011), quando a segunda metade parece um ano e o fim depois da barra é um mês: "2010/11" vira data e o telefone
 *   inteiro vaza, com o DDD marcado e com o rótulo. A lista do que não pega fala só do resto ligado por hífen e sem DDD
 *   ("94053-2015-03").
 */
describe('C6M4V-P1 e P7: o telefone cuja segunda metade parece um ano não vaza por causa da data seguinte', () => {
  const casos: [texto: string, valor: string][] = [
    ['celular 1499687-1979-12/06/2026', '14996871979'],
    ['Remarcações 1499687-1979-12/06/2026', '14996871979'],
    ['agendamentos do paciente 6398765-2015-01/03/2026', '63987652015'],
    ['telefone (63) 3212-2010/11', '6332122010'],
    ['Agendamentos do paciente (63) 3212-1999/03', '6332121999'],
  ];
  for (const [t, valor] of casos) {
    it(t, () => {
      expect(mascararPedido(t).substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
    });
  }
});
