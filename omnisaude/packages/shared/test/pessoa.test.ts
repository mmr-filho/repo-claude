import { describe, expect, it } from 'vitest';
import {
  cnsFromBase,
  completeCpf,
  dataCivilValida,
  documentoCompleto,
  interpretarBusca,
  isValidCep,
  isValidEtnia,
  isValidNacionalidade,
  isValidNis,
  isValidPhoneBr,
  lerDataCivil,
  mascaraCep,
  mascaraCns,
  mascaraCpf,
  mascaraNis,
  mascaraTelefone,
  normalizarTelefone,
} from '@omnisaude/shared';

// Documentos sintéticos (dígitos verificadores calculados), nunca de pessoa real.
const CPF = completeCpf('481516234');
const CNS = cnsFromBase('19876543210');

describe('formato dos campos da pessoa', () => {
  it('NIS: 11 dígitos, com ou sem máscara; letras e outros tamanhos não passam', () => {
    expect(isValidNis('12345678901')).toBe(true);
    expect(isValidNis('123.45678.90-1')).toBe(true);
    expect(isValidNis('1234567890')).toBe(false);
    expect(isValidNis('123456789012345')).toBe(false);
    expect(isValidNis('1234567890a')).toBe(false);
  });

  it('CEP: 8 dígitos, com ou sem traço; zeros não valem', () => {
    expect(isValidCep('77405-070')).toBe(true);
    expect(isValidCep('77405070')).toBe(true);
    expect(isValidCep('7740507')).toBe(false);
    expect(isValidCep('774050700')).toBe(false);
    expect(isValidCep('00000-000')).toBe(false);
    expect(isValidCep('7740A-070')).toBe(false);
  });

  it('telefone: DDD válido e 10 ou 11 dígitos (celular com 9 na frente); tira o 55 e o 0', () => {
    expect(normalizarTelefone('(63) 99999-0001')).toBe('63999990001');
    expect(normalizarTelefone('(63) 3215-0000')).toBe('6332150000');
    expect(normalizarTelefone('+55 63 99999-0001')).toBe('63999990001');
    expect(normalizarTelefone('063 99999-0001')).toBe('63999990001');
    expect(isValidPhoneBr('(20) 99999-0001')).toBe(false); // DDD inexistente
    expect(isValidPhoneBr('(63) 89999-0001')).toBe(false); // 11 dígitos sem o 9
    expect(isValidPhoneBr('(63) 1215-0000')).toBe(false); // fixo começando por 1
    expect(isValidPhoneBr('99999-0001')).toBe(false); // sem DDD
    expect(isValidPhoneBr('6399999000123456')).toBe(false);
    expect(isValidPhoneBr('63 9999A-0001')).toBe(false);
  });

  it('etnia (4 dígitos) e nacionalidade (3 dígitos)', () => {
    expect(isValidEtnia('0001')).toBe(true);
    expect(isValidEtnia('1')).toBe(false);
    expect(isValidEtnia('00011')).toBe(false);
    expect(isValidNacionalidade('010')).toBe(true);
    expect(isValidNacionalidade('10')).toBe(false);
    expect(isValidNacionalidade('BRA')).toBe(false);
  });
});

describe('máscaras ao digitar', () => {
  it('CPF, CNS, CEP e NIS só até onde foi digitado', () => {
    expect(mascaraCpf('529')).toBe('529');
    expect(mascaraCpf('5299')).toBe('529.9');
    expect(mascaraCpf('52998224725')).toBe('529.982.247-25');
    expect(mascaraCpf('529.982.247-2599')).toBe('529.982.247-25');
    expect(mascaraCns('1234')).toBe('123 4');
    expect(mascaraCns('123456789010000')).toBe('123 4567 8901 0000');
    expect(mascaraCep('77405')).toBe('77405');
    expect(mascaraCep('77405070')).toBe('77405-070');
    expect(mascaraNis('12345678901')).toBe('123.45678.90-1');
  });

  it('telefone fixo e celular', () => {
    expect(mascaraTelefone('')).toBe('');
    expect(mascaraTelefone('6')).toBe('(6');
    expect(mascaraTelefone('639')).toBe('(63) 9');
    expect(mascaraTelefone('6332150000')).toBe('(63) 3215-0000');
    expect(mascaraTelefone('63999990001')).toBe('(63) 99999-0001');
    // Apagar o último dígito volta ao formato do fixo, sem deixar traço solto.
    expect(mascaraTelefone('(63) 99999-000')).toBe('(63) 9999-9000');
    // O gravado com o 55 do país (WhatsApp) aparece sem ele.
    expect(mascaraTelefone('5511990000005')).toBe('(11) 99000-0005');
    expect(mascaraTelefone('551132150000')).toBe('(11) 3215-0000');
  });
});

describe('datas civis', () => {
  it('aceita dd/mm/aaaa, d/m/aaaa e AAAA-MM-DD; recusa data que não existe', () => {
    expect(lerDataCivil('01/02/1990')).toBe('1990-02-01');
    expect(lerDataCivil('1/2/1990')).toBe('1990-02-01');
    expect(lerDataCivil('01-02-1990')).toBe('1990-02-01');
    expect(lerDataCivil('1990-02-01')).toBe('1990-02-01');
    expect(lerDataCivil('30/02/1990')).toBeNull();
    expect(lerDataCivil('01/13/1990')).toBeNull();
    expect(dataCivilValida('2024-02-29')).toBe(true);
    expect(dataCivilValida('2023-02-29')).toBe(false);
  });
});

describe('leitura do texto da busca', () => {
  it('nome sem acento, com data de nascimento no meio', () => {
    expect(interpretarBusca('  Antônia   Ferreira ')).toEqual({ tipo: 'NOME', chave: 'ANTONIA FERREIRA', texto: 'Antônia Ferreira', nascimento: null });
    expect(interpretarBusca('maria 01/02/1990')).toEqual({ tipo: 'NOME', chave: 'MARIA', texto: 'maria', nascimento: '1990-02-01' });
  });

  it('só a data vira busca por nascimento', () => {
    expect(interpretarBusca('01/02/1990')).toEqual({ tipo: 'NASCIMENTO', nascimento: '1990-02-01' });
  });

  it('números (com máscara) viram documento: CPF, CNS, telefone ou código do sistema anterior', () => {
    expect(interpretarBusca(CPF.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'))).toEqual({ tipo: 'DOCUMENTO', digitos: CPF, texto: expect.any(String) });
    expect(interpretarBusca('(63) 99999-0001')).toMatchObject({ tipo: 'DOCUMENTO', digitos: '63999990001' });
    expect(documentoCompleto(CPF)).toBe('CPF');
    expect(documentoCompleto(CNS)).toBe('CNS');
    expect(documentoCompleto('12345678901')).toBeNull();
  });

  it('letras com números são código do sistema anterior (nome não tem número)', () => {
    expect(interpretarBusca(' AP-0012 ')).toEqual({ tipo: 'CODIGO', texto: 'AP-0012' });
    expect(interpretarBusca('m-11')).toEqual({ tipo: 'CODIGO', texto: 'm-11' });
  });

  it('texto vazio ou só pontuação não busca nada', () => {
    expect(interpretarBusca('   ')).toEqual({ tipo: 'VAZIA' });
    expect(interpretarBusca(' - ')).toEqual({ tipo: 'VAZIA' });
  });
});
