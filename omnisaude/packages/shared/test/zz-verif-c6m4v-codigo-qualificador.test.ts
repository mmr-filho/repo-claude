import { describe, expect, it } from 'vitest';
import { mascararPedido, normalizarPedido } from '../src/relatorios';

/**
 * Verificação 3 da máscara (c6m4v), achado C6M4V-R1 (menor, regressão da correção 3, o outro lado de C6M3V-G1): o
 * qualificador da pessoa agora encerra o alcance do rótulo do código, e o código da própria pessoa escrito depois dele
 * ("protocolo do paciente", "código do paciente", "prontuário da paciente", "agendas do usuário") se lê como número sem
 * rótulo: com cara de telefone ou com 11 dígitos, vira marcador e some do pedido. A doc diz que "protocolo 20261213000" e
 * "agendas 3001-3010" ficam como estão e não põe a versão com o qualificador no preço da dúvida. Antes da correção 3,
 * todos estes casos chegavam ao modelo como vieram (na sonda, 274 de 1.800 códigos assim).
 */
describe('C6M4V-R1: o código da pessoa depois do qualificador continua código', () => {
  it('o protocolo, o código, o prontuário e o par de agendas depois de "do paciente" ou "do usuário" chegam ao modelo como vieram', () => {
    for (const t of [
      'protocolo do paciente 20261213000',
      'CBO do cidadão 20260215512 em março',
      'código do paciente 1234567890',
      'prontuário da paciente 912345678',
      'agendas do usuário 3001-3010',
      'Remarcações da agenda do usuário 5282-5351 de 01/03/2026 a 31/03/2026',
    ]) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
      expect(r.texto, t).toBe(normalizarPedido(t));
    }
  });

  it('sem o qualificador, os mesmos códigos já ficam como vieram (o contraste da doc)', () => {
    for (const t of ['protocolo 20261213000', 'agendas 3001-3010', 'código 1234567890']) {
      const r = mascararPedido(t);
      expect(r.substituicoes, t).toEqual([]);
    }
  });
});
