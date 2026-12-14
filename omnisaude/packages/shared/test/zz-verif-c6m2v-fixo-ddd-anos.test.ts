import { describe, expect, it } from 'vitest';
import { mascararPedido } from '../src/relatorios';

/*
 * Verificação c6m2v, achado C6M2V-G3 (grave): o fixo com o DDD entre parênteses ou com o +55, cujas metades parecem anos,
 * vai sem máscara quando não vem logo depois do rótulo do telefone. docs/RELATORIOS.md: "Dois anos ("2025-2026") não são
 * telefone ...; com o DDD ("telefone (11) 2012-2034"), são", e a lista do que não pega só tem o fixo sem o DDD. Sintético.
 */
describe('C6M2V-G3: o fixo com DDD cujas metades parecem anos é telefone, também sem o rótulo', () => {
  it.each([
    // Hoje: os quatro saem como vieram, sem marcador.
    ['Agendamentos do paciente (11) 2012-2034', '1120122034'],
    ['Agendamentos do paciente +55 11 2012-2034', '1120122034'],
    ['Agendamentos do paciente (11) 2019-2020', '1120192020'],
    ['Faltas do paciente (11) 2012 2034', '1120122034'],
  ])('%s', (pedido, valor) => {
    const m = mascararPedido(pedido);
    expect(m.substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor }]);
    expect(m.texto).toBe(pedido.replace(/ [(+].*$/, ' [TELEFONE_1]'));
  });
});
