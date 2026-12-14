import { describe, expect, it } from 'vitest';
import { mascararPedido } from '../src/relatorios';

/**
 * Verificação 2 da máscara (c6m3v), achado C6M3V-M2 (menor, regressão da correção 2): a divisão nova dos grupos
 * (anos dentro do telefone valendo menos, força do separador contando o parêntese de fora) deixa parte do telefone de
 * fora do marcador quando ele vem seguido de outro número no mesmo trecho: o DDD e a primeira metade do fixo vão ao
 * provedor, ou o DDD sai do valor que volta ao filtro, ou o celular vira CNS levando os dígitos do mês. Antes da
 * correção 2, os quatro primeiros casos saíam com o telefone inteiro no marcador.
 */
describe('C6M3V-M2: o telefone seguido de outro número no mesmo trecho fica inteiro no marcador', () => {
  it('fixo com o DDD entre parênteses e a primeira metade "de ano" seguido de ".1529": nada do telefone fica no texto', () => {
    const r = mascararPedido('telefone (21) 2063-2918.1529.');
    expect(r.texto).not.toContain('2063');
    expect(r.substituicoes.map((s) => s.valor)).toContain('2120632918');
  });

  it('fixo com o DDD seguido de "/2704": nada do telefone fica no texto', () => {
    const r = mascararPedido('91 2051-4562/2704');
    expect(r.texto).not.toContain('2051');
    expect(r.substituicoes.map((s) => s.valor)).toContain('9120514562');
  });

  it('celular com " - " depois do DDD e "(100 pacientes)" depois: o DDD fica no valor', () => {
    expect(mascararPedido('celular (92) - 99797-4013 (100 pacientes)').substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '92997974013' }]);
  });

  it('celular com +55 colado por ponto ao mês: sai telefone, e o mês não entra no marcador', () => {
    expect(mascararPedido('+55 91 99160-4791.08/2021').substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '91991604791' }]);
  });
});
