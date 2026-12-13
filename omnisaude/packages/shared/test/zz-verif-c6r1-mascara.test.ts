import { describe, expect, it } from 'vitest';
import { cnsFromBase, completeCpf, isValidCns, isValidCpf } from '../src/documents';
import { mascararPedido } from '../src/relatorios-ia';

/**
 * Reverificação 1 da entrega 6 (c6r1): a máscara refeita na correção ainda deixa passar CPF, CNS e telefone escritos
 * com o hífen tipográfico (o que sai de PDF, Word e páginas: U+2010, U+2011, U+2013, U+2212), com " - " depois do
 * rótulo CPF (o contrato diz "os 11 primeiros dígitos, escritos de qualquer jeito") e com dois espaços ou quebra de linha
 * entre os grupos. Dados sintéticos: CPF e CNS gerados com dígitos válidos.
 */
const CPF = completeCpf('529982247'); // 52998224725, sintético
const CNS = cnsFromBase('16485987320');
const fmtCpf = (sep: string) => `${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}${sep}${CPF.slice(9)}`;
const gruposCns = (sep: string) => `${CNS.slice(0, 3)}${sep}${CNS.slice(3, 7)}${sep}${CNS.slice(7, 11)}${sep}${CNS.slice(11)}`;

const casos: [string, string, string][] = [
  ['CPF com hífen tipográfico U+2010', `agendamentos do paciente ${fmtCpf('‐')} em março`, CPF],
  ['CPF com hífen inseparável U+2011', `agendamentos do paciente ${fmtCpf('‑')} em março`, CPF],
  ['CPF com travessão U+2013', `agendamentos do paciente ${fmtCpf('–')} em março`, CPF],
  ['CPF com sinal de menos U+2212', `agendamentos do paciente ${fmtCpf('−')} em março`, CPF],
  ['rótulo CPF e " - " antes do dígito', `agendamentos do CPF ${fmtCpf(' - ')} em março`, CPF],
  ['CPF com dois espaços entre os grupos', `agendamentos do paciente ${CPF.slice(0, 3)}  ${CPF.slice(3, 6)}  ${CPF.slice(6, 9)}  ${CPF.slice(9)} em março`, CPF],
  ['CPF quebrado em duas linhas', `agendamentos do paciente ${fmtCpf('-\n')} em março`, CPF],
  ['CNS com travessão U+2013', `agendamentos do cartão SUS ${gruposCns('–')} em março`, CNS],
  ['CNS com dois espaços', `agendamentos do cartão SUS ${gruposCns('  ')} em março`, CNS],
  ['celular com travessão U+2013', 'agendamentos de quem tem o celular (63) 98765–4321', '987654321'],
  ['celular com hífen tipográfico U+2010', 'agendamentos de quem tem o celular 63 98765‐4321', '987654321'],
];

describe('c6r1: a máscara do pedido com separadores comuns fora da lista', () => {
  it('os documentos sintéticos são válidos', () => {
    expect(isValidCpf(CPF)).toBe(true);
    expect(isValidCns(CNS)).toBe(true);
  });

  it.each(casos)('%s: nenhum dígito do documento sobra no texto mascarado', (_nome, pedido, digitos) => {
    const r = mascararPedido(pedido);
    // O que vai ao provedor e ao registro é r.texto: o número não pode sobrar nele, nem com os separadores tirados.
    expect(r.texto.replace(/\D/g, ''), `sai ao provedor: ${JSON.stringify(r.texto)} (máscaras ${JSON.stringify(r.mascaras)})`).not.toContain(digitos);
  });

  it('e-mail em NFD (acento combinado) e com apóstrofo: a parte local não pode sobrar fora do marcador', () => {
    const nfd = mascararPedido('agendamentos de joão.silva@exemplo.com.br');
    const apostrofo = mascararPedido("agendamentos de maria.d'avila@exemplo.com.br");
    expect(nfd.texto).toBe('agendamentos de [EMAIL_1]');
    expect(apostrofo.texto).toBe('agendamentos de [EMAIL_1]');
  });
});
