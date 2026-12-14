import { describe, expect, it } from 'vitest';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v), achado C6M4V-R3 (menor, regressão da correção 3, efeito da correção de C6M3V-M3): a
 * reserva do CPF que aceita o grupo de ano quando o telefone achado começa no primeiro grupo e só sobra o fim
 * (`sobraOFim`) vale para qualquer telefone com metade de ano seguido de uma quantidade que completa 11 dígitos, e não
 * só para o CPF escrito em 4-4-3. O telefone vira [CPF_1] e a quantidade some do pedido. Antes da correção 3, o
 * telefone saía [TELEFONE_1] e a quantidade ficava (na sonda, 300 de 300 "9XXXX-AAAA NN vezes"). A doc já põe no preço
 * da dúvida "3408-2845 100 pacientes" (sem ano); a correção 3 levou o mesmo preço aos telefones de metade de ano e aos
 * pares "ano + código" da lista de números ("Vagas 2026 3001 100").
 */
describe('C6M4V-R3: o telefone de metade de ano seguido de uma quantidade continua telefone, e a quantidade fica', () => {
  const casos: [texto: string, esperado: string, valor: string][] = [
    ['Faltas do paciente 98765-2015 26 vezes', 'Faltas do paciente [TELEFONE_1] 26 vezes', '987652015'],
    ['3212-2010 100 pacientes', '[TELEFONE_1] 100 pacientes', '32122010'],
    ['Agendamentos 98765-2015 10 dias', 'Agendamentos [TELEFONE_1] 10 dias', '987652015'],
  ];
  for (const [t, esperado, valor] of casos) {
    it(t, () => {
      const r = mascararPedido(t);
      expect(r.texto).toBe(esperado);
      expect(r.substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
    });
  }

  it('o número depois do par "ano + código" não entra num CPF', () => {
    for (const t of ['Vagas 2026 3001 100', 'Metas 2025 3000 100']) {
      const r = mascararPedido(t);
      expect(
        r.substituicoes.map((s) => s.tipo),
        t,
      ).not.toContain('cpf');
      expect(r.texto.endsWith(' 100'), t).toBe(true);
    }
  });
});
