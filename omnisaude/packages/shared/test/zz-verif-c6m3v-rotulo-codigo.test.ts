import { describe, expect, it } from 'vitest';
import { isValidCns, isValidCpf } from '../src/documents';
import { mascararPedido, type TipoMascaraIa } from '../src/relatorios';

/**
 * Verificação 2 da máscara (c6m3v), achado C6M3V-G1 (grave, regressão da correção 2): o rótulo do código ("agenda",
 * "sala", "CNES", "CBO", "código", "protocolo") seguido do qualificador do paciente ("do paciente", ", paciente",
 * ": paciente", " - paciente", "da paciente", "do usuário", "do cidadão", "da pessoa") faz o número do paciente ser
 * lido como código: o telefone e o CPF ou o CNS de dígito errado vão sem máscara ao provedor, e o celular com o DDD
 * perde o DDD no valor. Antes da correção 2, todos estes casos viravam o marcador esperado abaixo.
 */
describe('C6M3V-G1: o rótulo do código não engole o telefone nem o documento do paciente', () => {
  const casos: [texto: string, tipo: TipoMascaraIa, valor: string][] = [
    ['Mostrar a agenda do paciente 98765-4321 em março', 'telefone', '987654321'],
    ['Faltas na agenda, paciente 98765-4321', 'telefone', '987654321'],
    ['Consultas da agenda: paciente 98765-4321', 'telefone', '987654321'],
    ['Faltas na agenda - paciente 98765-4321', 'telefone', '987654321'],
    ['Mostrar a agenda do paciente 9 8765 4321', 'telefone', '987654321'],
    ['Mostrar a agenda do paciente 63987654321', 'telefone', '63987654321'],
    ['Mostrar a agenda do paciente 077979273759', 'telefone', '77979273759'],
    ['Agenda da paciente 6398765-4321', 'telefone', '63987654321'],
    ['Mostrar a agenda do paciente 3212-3456', 'telefone', '32123456'],
    ['Remarcações da sala, paciente 98765-4321', 'telefone', '987654321'],
    ['Agendas do usuário 98765 4321', 'telefone', '987654321'],
    ['Agenda do cidadão 98765-4321', 'telefone', '987654321'],
    ['Atendimentos do CNES da pessoa 98765-4321', 'telefone', '987654321'],
    ['código do paciente 98765-4321', 'telefone', '987654321'],
    ['protocolo do paciente 98765-4321', 'telefone', '987654321'],
    ['CBO do paciente 98765-4321', 'telefone', '987654321'],
    // O CPF e o CNS de dígito errado, colados (a rede de segurança só pega os válidos).
    ['Mostrar a agenda do paciente 12345678900', 'cpf', '12345678900'],
    ['Mostrar a agenda do paciente 879381891459137', 'cns', '879381891459137'],
    // O celular com o DDD: o marcador fica sem o DDD, e o filtro recebe o número incompleto.
    ['Faltas na agenda, paciente (63) 98765-4321', 'telefone', '63987654321'],
    ['Mostrar a agenda do paciente 63 98765-4321', 'telefone', '63987654321'],
  ];

  it('os documentos de dígito errado dos casos não são válidos (a rede de segurança não os pega)', () => {
    expect(isValidCpf('12345678900')).toBe(false);
    expect(isValidCns('879381891459137')).toBe(false);
  });

  it.each(casos)('%s', (texto, tipo, valor) => {
    expect(mascararPedido(texto).substituicoes).toEqual([{ marcador: `[${tipo.toUpperCase()}_1]`, tipo, valor }]);
  });
});
