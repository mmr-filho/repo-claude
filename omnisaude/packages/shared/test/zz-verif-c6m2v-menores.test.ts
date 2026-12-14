import { describe, expect, it } from 'vitest';
import { isValidCpf } from '../src/documents';
import { mascararPedido, normalizarPedido } from '../src/relatorios';

/* Verificação c6m2v: os achados menores da máscara do pedido (C6M2V-M2 a C6M2V-M5). Pedidos sintéticos. */

describe('C6M2V-M2: o mês em mm/aa e o mês seguido de " - " e quantidade, depois do rótulo, ficam como vieram', () => {
  it.each([
    // Hoje: "Agendamentos sem telefone de [TELEFONE_1]" ([TELEFONE_1] = 03260526).
    'Agendamentos sem telefone de 03/26 - 05/26',
    // Hoje: "Pacientes sem celular: [TELEFONE_1]".
    'Pacientes sem celular: 03/26 - 05/26',
    // Hoje: "Pacientes sem CPF de [CPF_1] pacientes)" ([CPF_1] = 03260526100).
    'Pacientes sem CPF de 03/26 - 05/26 (100 pacientes)',
    // Hoje: "Agendamentos sem telefone fixo de [TELEFONE_1] pacientes" ([TELEFONE_1] = 032026100).
    'Agendamentos sem telefone fixo de 03/2026 - 100 pacientes',
    // Hoje: "Agendamentos sem CPF nº [CPF_1] pacientes" ([CPF_1] = 202603100).
    'Agendamentos sem CPF nº 2026-03 - 100 pacientes',
  ])('%s', (pedido) => {
    const r = mascararPedido(pedido);
    expect(r.substituicoes).toEqual([]);
    expect(r.texto).toBe(normalizarPedido(pedido));
  });
});

describe('C6M2V-M3: o CPF de dígito errado escrito com a palavra CPF, mas fora do rótulo reconhecido, ou com " . "', () => {
  it.each([
    // Hoje: os quatro saem como vieram ("do paciente" e "C.P.F." não são rótulo; " . " e ". " separam o número).
    'CPF do paciente 384,127,905,98',
    'C.P.F. 384,127,905,98',
    'agendamentos do paciente 384 . 127 . 905 - 98',
    'agendamentos do paciente 384. 127. 905-98',
  ])('%s', (pedido) => {
    expect(isValidCpf('38412790598')).toBe(false);
    const r = mascararPedido(pedido);
    expect(r.substituicoes).toEqual([{ marcador: '[CPF_1]', tipo: 'cpf', valor: '38412790598' }]);
  });
});

describe('C6M2V-M4: o fixo colado sem DDD depois de "telefones" ou como segundo item da lista do rótulo', () => {
  it('"telefones 32123456 e 32124567" e "telefone 32123456 e 32124567" mascaram os dois', () => {
    // Hoje: o primeiro sai como veio; no segundo, só o primeiro número vira marcador.
    for (const pedido of ['Agendamentos dos telefones 32123456 e 32124567', 'Agendamentos do telefone 32123456 e 32124567']) {
      expect(
        mascararPedido(pedido).substituicoes.map((s) => s.valor),
        pedido,
      ).toEqual(['32123456', '32124567']);
    }
  });
});

describe('C6M2V-M5: outros falsos positivos de grafia incomum', () => {
  it.each([
    // Hoje: "código no sistema anterior [TELEFONE_1]" ("no sistema" quebra o rótulo do código).
    'código no sistema anterior 912345678',
    // Hoje: "Encaminhamentos do protocolo ENC-[CPF_1]" (a sequência passa de 999.999).
    'Encaminhamentos do protocolo ENC-2026-1234567',
    // Hoje: "sem telefone [TELEFONE_1]" ([TELEFONE_1] = 202420252026).
    'Pacientes sem telefone 2024 2025 2026',
    // Hoje: "metas de 1000 [TELEFONE_1] atendimentos".
    'metas de 1000 2000 3000 atendimentos',
    // Hoje: "Agendamentos com contato de [TELEFONE_1]" (o horário sem os dois-pontos).
    'Agendamentos com contato de 0700-1300',
  ])('%s fica como veio', (pedido) => {
    const r = mascararPedido(pedido);
    expect(r.substituicoes).toEqual([]);
    expect(r.texto).toBe(pedido);
  });

  it('o rótulo colado ao e-mail ("e-mail=", "contato/") não entra no valor', () => {
    // Hoje: [EMAIL_1] = "e-mail=ana@exemplo.com" e "contato/ana@exemplo.com", e o rótulo some do texto.
    expect(mascararPedido('pessoas com e-mail=ana@exemplo.com').substituicoes.map((s) => s.valor)).toEqual(['ana@exemplo.com']);
    expect(mascararPedido('pessoas com contato/ana@exemplo.com').substituicoes.map((s) => s.valor)).toEqual(['ana@exemplo.com']);
  });
});
