import { describe, expect, it } from 'vitest';
import { mascararPedido } from '../src/relatorios-ia';

/**
 * Verificação c6v3 (achado F1): telefones escritos do jeito comum no Brasil saem do `mascararPedido` com os dígitos à
 * mostra. O texto mascarado é o que vai ao provedor e o que fica em report_ai_requests.request_text (decisão 5 do
 * orquestrador: o telefone vira [TELEFONE_1]). Cada caso abaixo deveria ter um [TELEFONE_1] e nenhum dígito do número.
 */
const CASOS: [string, string][] = [
  ['fixo com DDD e espaço, depois de "telefone fixo"', 'Agendamentos do paciente com telefone fixo 63 3312-0000 neste ano'],
  ['fixo com DDD e espaço, depois de "telefone residencial"', 'Agendamentos do paciente com telefone residencial 63 3312-0000'],
  ['fixo com DDD e espaço, depois de "telefone de recado"', 'Agendamentos do paciente com telefone de recado 63 3312-0000'],
  ['fixo com DDD e espaço, sem rótulo', 'Remarcações deste mês do paciente 63 3312-0000'],
  ['fixo com DDD colado (10 dígitos)', 'Agendamentos do paciente 6333120000 neste mês'],
  ['celular com o 9 separado, depois de "número"', 'Agendamentos deste mês do número 63 9 9123-4567'],
  ['celular sem DDD com o 9 separado', 'Agendamentos do paciente 9 9123-4567 neste ano'],
  ['celular sem DDD com espaço', 'Agendamentos do paciente de celular reserva 99123 4567'],
];

describe('c6v3 F1: telefone sem máscara no pedido que vai ao provedor', () => {
  it.each(CASOS)('%s', (_nome, pedido) => {
    const m = mascararPedido(pedido);
    const digitosQueSobraram = (m.texto.match(/\d[\d\s.-]{6,}\d/g) ?? []).map((x) => x.trim());
    expect({ telefone: m.mascaras.telefone, digitosQueSobraram }).toEqual({ telefone: 1, digitosQueSobraram: [] });
  });
});
