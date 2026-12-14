import { describe, expect, it } from 'vitest';
import { mascararPedido, normalizarPedido } from '../src/relatorios';

/*
 * Verificação c6m2v, achado C6M2V-G1 (grave): o código de estabelecimento (CNES), de agenda, de ocupação (CBO), de doença
 * (CID) ou de sala ligado por hífen, travessão ou barra a uma data, um mês, um ano ou um intervalo vira CPF, CNS ou
 * telefone e some do que vai ao modelo. docs/RELATORIOS.md ("Máscara do pedido") diz que a máscara não mexe em data,
 * intervalo de datas, código de agenda, CBO, CNES nem CID. Pedidos sintéticos.
 */
describe('C6M2V-G1: código ligado a data, ano ou intervalo fica como veio', () => {
  it.each([
    // Hoje: "Atendimentos do CNES [CNS_1] a 31/03/2026" ([CNS_1] = 234567801032026).
    'Atendimentos do CNES 2345678 - 01/03/2026 a 31/03/2026',
    // Hoje: "Produção do CNES [CPF_1]" ([CPF_1] = 23456782026).
    'Produção do CNES 2345678 - 2026',
    // Hoje: o mesmo, com o travessão do Word.
    'Produção do CNES 2345678 – 2026',
    // Hoje: "Agendamentos da agenda [CPF_1]" ([CPF_1] = 10432032026).
    'Agendamentos da agenda 10432 - 03/2026',
    // Hoje: "Agendamentos da agenda [CPF_1] a 31/03/2026" ([CPF_1] = 10101032026).
    'Agendamentos da agenda 101 - 01/03/2026 a 31/03/2026',
    // Hoje: "Atendimentos do CBO [TELEFONE_1]" ([TELEFONE_1] = 2251252026).
    'Atendimentos do CBO 225125 - 2026',
    // Hoje: "Atendimentos do CID J[TELEFONE_1]" ([TELEFONE_1] = 45920252026).
    'Atendimentos do CID J45.9 - 2025-2026',
    // Hoje: "Atendimentos da sala [CPF_1]" ([CPF_1] = 10101032026).
    'Atendimentos da sala 101 - 01/03/2026',
  ])('%s', (pedido) => {
    const r = mascararPedido(pedido);
    expect(r.substituicoes).toEqual([]);
    expect(r.texto).toBe(normalizarPedido(pedido));
  });
});
