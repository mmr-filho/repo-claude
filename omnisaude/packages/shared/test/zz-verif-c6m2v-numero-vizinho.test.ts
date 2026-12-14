import { describe, expect, it } from 'vitest';
import { isValidCns } from '../src/documents';
import { catalogoPermitido, mascararPedido, recolocarValores, type EspecificacaoRelatorio } from '../src/relatorios';
import { ROLE_PERMISSIONS } from '../src/roles';

/*
 * Verificação c6m2v, achado C6M2V-G2 (grave): o telefone ou o CNS ao lado de outro número (data, ano, quantidade) ligado
 * por espaço, hífen ou barra vira um número só: o vizinho entra no marcador, o tipo e o valor mudam (o celular vira CPF e
 * voltaria no filtro de CPF), o dia ou o ano some do pedido e parte dos dígitos fica visível. Dados sintéticos (os CNS
 * têm os dígitos que conferem).
 */
const GESTOR = catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: { regulacao: true } });
const agendamentos = GESTOR.find((f) => f.chave === 'agendamentos')!;
const v1 = (filtros: EspecificacaoRelatorio['filtros']): EspecificacaoRelatorio => ({ v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente' }], filtros });

describe('C6M2V-G2: número sensível ao lado de data, ano ou quantidade', () => {
  it('o celular ligado ao período por " - " é telefone e volta no filtro de telefone; o período fica', () => {
    const m = mascararPedido('Agendamentos do celular 987654321 - 01/12/2026 a 13/12/2026');
    // Hoje: "Agendamentos do celular [CPF_1]/12/2026 a 13/12/2026", com [CPF_1] = 98765432101 (o celular e o dia).
    expect(m.texto).toBe('Agendamentos do celular [TELEFONE_1] - 01/12/2026 a 13/12/2026');
    const r = recolocarValores(v1([{ campo: 'paciente_telefone', operador: 'igual', valores: ['[TELEFONE_1]'] }]), m.substituicoes, agendamentos);
    expect(r.erros).toEqual([]);
    expect(r.especificacao.filtros![0]!.valores).toEqual(['987654321']);
  });

  it('o celular não volta como CPF no filtro de CPF', () => {
    const m = mascararPedido('Agendamentos do celular 987654321 - 01/12/2026 a 13/12/2026');
    const r = recolocarValores(v1([{ campo: 'paciente_cpf', operador: 'igual', valores: ['[CPF_1]'] }]), m.substituicoes, agendamentos);
    // Hoje: sem erro, o filtro de CPF recebe 98765432101 (os 9 dígitos do celular e o dia da data).
    expect(r.especificacao.filtros![0]!.valores).not.toEqual(['98765432101']);
  });

  it('com o DDD separado, o DDD vai no marcador do telefone e o dia fica na data', () => {
    const m = mascararPedido('Agendamentos do paciente com celular 63 987654321 - 01/12/2026 a 13/12/2026');
    // Hoje: "Agendamentos do paciente com celular 63 [CPF_1]/12/2026 a 13/12/2026", com [CPF_1] = 98765432101.
    expect(m.texto).toBe('Agendamentos do paciente com celular [TELEFONE_1] - 01/12/2026 a 13/12/2026');
    expect(m.substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '63987654321' }]);
  });

  it('o ano depois do telefone não entra no valor que volta ao filtro', () => {
    const m = mascararPedido('Agendamentos do telefone 3212-3456 - 2026');
    // Hoje: "Agendamentos do telefone [TELEFONE_1]", com [TELEFONE_1] = 321234562026.
    expect(m.texto).toBe('Agendamentos do telefone [TELEFONE_1] - 2026');
    expect(m.substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: '32123456' }]);
  });

  it('o fixo seguido de " - 2026" não fica pela metade no texto', () => {
    const m = mascararPedido('Agendamentos do paciente 3408-2845 - 2026');
    // Hoje: "Agendamentos do paciente 3408-[TELEFONE_1]", com [TELEFONE_1] = 28452026.
    expect(m.texto).toBe('Agendamentos do paciente [TELEFONE_1] - 2026');
    expect(m.substituicoes.map((s) => s.valor)).toEqual(['34082845']);
  });

  it('o CNS válido no formato do cartão, seguido de quantidade, vai inteiro no marcador', () => {
    expect(isValidCns('144020408400003')).toBe(true);
    const a = mascararPedido('agendamentos do paciente 144 0204 0840 0003 - 100 pacientes por unidade');
    // Hoje: "agendamentos do paciente 144 [CNS_1] pacientes por unidade", com [CNS_1] = 020408400003100.
    expect(a.texto).toBe('agendamentos do paciente [CNS_1] - 100 pacientes por unidade');
    expect(a.substituicoes).toEqual([{ marcador: '[CNS_1]', tipo: 'cns', valor: '144020408400003' }]);
  });

  it('o CNS provisório válido no formato do cartão, seguido de ano, é um CNS e não dois telefones', () => {
    expect(isValidCns('801241329114660')).toBe(true);
    const b = mascararPedido('agendamentos do paciente 801 2413 2911 4660 - 2026 por unidade');
    // Hoje: "agendamentos do paciente 801 [TELEFONE_1] [TELEFONE_2] por unidade" (24132911 e 46602026).
    expect(b.texto).toBe('agendamentos do paciente [CNS_1] - 2026 por unidade');
    expect(b.substituicoes).toEqual([{ marcador: '[CNS_1]', tipo: 'cns', valor: '801241329114660' }]);
  });
});
