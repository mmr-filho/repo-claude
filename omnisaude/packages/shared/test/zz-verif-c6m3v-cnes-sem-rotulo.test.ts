import { describe, expect, it } from 'vitest';
import { mascararPedido, normalizarPedido } from '../src/relatorios';

/**
 * Verificação 2 da máscara (c6m3v), achado C6M3V-M4 (menor, já existia antes da correção 2): sem o rótulo "CNES" ou
 * "CBO", o CNES (7 dígitos) ou o CBO (6) seguido do ano, só com espaço ou " - " entre eles, vira um telefone (o CNES
 * cujos dois primeiros dígitos são um DDD e o terceiro é 9, mais o ano, fecha um celular com o DDD; o CBO mais o ano
 * fecha 10 dígitos) e some do que vai ao modelo. A documentação diz que a máscara não mexe em CNES nem em CBO.
 */
describe('C6M3V-M4: o CNES e o CBO sem rótulo seguidos do ano chegam ao modelo como vieram', () => {
  it.each(['Atendimentos da unidade 3794130 - 2026', 'Atendimentos da UBS 6391234 2026 por profissional', 'Produção do estabelecimento 6391234 - 2025', 'Produção por ocupação 225125 2026'])('%s', (texto) => {
    const r = mascararPedido(texto);
    expect(r.substituicoes).toEqual([]);
    expect(r.texto).toBe(normalizarPedido(texto));
  });
});
