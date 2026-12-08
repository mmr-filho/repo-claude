import { cnsFromBase, completeCpf, MSG_PESSOA } from '@omnisaude/shared';
import { describe, expect, it } from 'vitest';
import {
  conferirAoDigitar,
  conflitoDeDuplicidade,
  criterioDeDuplicidade,
  EMPTY_PATIENT,
  errosDaApi,
  errosDeDuplicidade,
  menorDeIdade,
  toPatientPayload,
  validarPessoa,
  type Duplicate,
  type PatientFormValues,
} from '../src/components/patients/pessoa-regras';
import { ApiError } from '../src/lib/api';

/*
 * Fase 1, entrega 1 (Pessoa): o formulário confere no próprio campo, com as mensagens da API, e não com um toast
 * genérico ou o botão desabilitado; o erro da API vai para o campo certo; o 409 de duplicidade fica separado dos
 * outros conflitos. Documentos sintéticos (dígitos calculados).
 */

const CPF = completeCpf('550123987');
const CNS = cnsFromBase('16677788899');
const HOJE = '2026-12-08';
const pessoa = (v: Partial<PatientFormValues> = {}): PatientFormValues => ({ ...EMPTY_PATIENT, name: 'Maria Teste da Silva', birthDate: '1980-05-10', sex: 'F', ...v });

describe('validação no campo', () => {
  it('obrigatórios: nome, nascimento e sexo, com a mensagem de cada um', () => {
    expect(validarPessoa(EMPTY_PATIENT, HOJE)).toMatchObject({ name: MSG_PESSOA.nome, birthDate: MSG_PESSOA.nascimento, sex: MSG_PESSOA.sexo });
    expect(validarPessoa(pessoa(), HOJE)).toEqual({});
    expect(validarPessoa(pessoa({ birthDate: '2027-01-01' }), HOJE).birthDate).toBe(MSG_PESSOA.nascimentoFuturo);
    expect(validarPessoa(pessoa({ birthDate: '1990-02-30' }), HOJE).birthDate).toBe(MSG_PESSOA.nascimentoInvalido);
  });

  it('documentos, telefones, NIS, CEP, e-mail e códigos com as mensagens da API', () => {
    const e = validarPessoa(
      pessoa({
        cpf: '123.456.789-00',
        cns: '123 4567 8901 0001',
        phone: '(63) 8999-00011',
        landlinePhone: '3215-0000',
        messagePhone: '(20) 99999-0000',
        nis: '123',
        cep: '7740',
        email: 'a@b',
        occupationCbo: '12',
        ibgeCode: '12',
      }),
      HOJE,
    );
    expect(e).toMatchObject({
      cpf: MSG_PESSOA.cpf,
      cns: MSG_PESSOA.cns,
      phone: MSG_PESSOA.telefone,
      landlinePhone: MSG_PESSOA.telefone,
      messagePhone: MSG_PESSOA.telefone,
      nis: MSG_PESSOA.nis,
      cep: MSG_PESSOA.cep,
      email: MSG_PESSOA.email,
      occupationCbo: MSG_PESSOA.cbo,
      ibgeCode: MSG_PESSOA.ibge,
    });
    expect(validarPessoa(pessoa({ cpf: CPF, cns: CNS, phone: '(63) 99999-0001', landlinePhone: '(63) 3215-0000', nis: '123.45678.90-1', cep: '77405-070' }), HOJE)).toEqual({});
  });

  it('etnia só com raça/cor indígena; nacionalidade estrangeira pede o código', () => {
    expect(validarPessoa(pessoa({ racaCor: '05', etnia: '12' }), HOJE).etnia).toBe(MSG_PESSOA.etnia);
    expect(validarPessoa(pessoa({ racaCor: '01', etnia: '12' }), HOJE).etnia).toBeUndefined();
    expect(validarPessoa(pessoa({ nationality: '' }), HOJE).nationality).toBe(MSG_PESSOA.nacionalidade);
    expect(validarPessoa(pessoa({ nationality: '045' }), HOJE).nationality).toBeUndefined();
  });

  it('responsável legal: ao começar a preencher, nome e vínculo passam a ser pedidos; CPF conferido', () => {
    expect(validarPessoa(pessoa({ guardianCpf: '111' }), HOJE)).toMatchObject({ guardianName: MSG_PESSOA.responsavelNome, guardianRelationship: MSG_PESSOA.responsavelVinculo, guardianCpf: MSG_PESSOA.responsavelCpf });
    expect(validarPessoa(pessoa({ cpf: CPF, guardianName: 'Rosa Teste', guardianRelationship: 'MAE', guardianCpf: CPF }), HOJE).guardianCpf).toBe(MSG_PESSOA.responsavelMesmoCpf);
    expect(validarPessoa(pessoa({ guardianName: 'Rosa Teste', guardianRelationship: 'MAE' }), HOJE)).toEqual({});
  });

  it('o documento completo é conferido enquanto digita; o incompleto, só ao sair do campo', () => {
    expect(conferirAoDigitar('cpf', pessoa({ cpf: '123.456.789-0' }))).toBe(false);
    expect(conferirAoDigitar('cpf', pessoa({ cpf: '123.456.789-00' }))).toBe(true);
    expect(conferirAoDigitar('cns', pessoa({ cns: '123 4567 8901 000' }))).toBe(false);
    expect(conferirAoDigitar('cep', pessoa({ cep: '77405-070' }))).toBe(true);
    expect(conferirAoDigitar('name', pessoa({ name: 'Ma' }))).toBe(false);
  });

  it('menor de idade pela data de nascimento', () => {
    expect(menorDeIdade('2015-01-01', new Date('2026-12-08T12:00:00Z'))).toBe(true);
    expect(menorDeIdade('2008-12-08', new Date('2026-12-08T12:00:00Z'))).toBe(false);
    expect(menorDeIdade('', new Date('2026-12-08T12:00:00Z'))).toBe(false);
  });
});

describe('corpo enviado', () => {
  it('sem as máscaras, com responsável, código anterior e ponto de referência', () => {
    const corpo = toPatientPayload(
      pessoa({
        cpf: mascara(CPF),
        phone: '(63) 99999-0001',
        landlinePhone: '(63) 3215-0000',
        messagePhone: '(63) 99999-0002',
        messageContact: ' Vizinha ',
        nis: '123.45678.90-1',
        cep: '77405-070',
        racaCor: '01',
        etnia: '0123',
        guardianName: 'Rosa Teste',
        guardianCpf: '',
        guardianRelationship: 'MAE',
        legacyCode: ' AP-1 ',
        legacySource: '',
        referencePoint: 'Perto da praça',
      }),
    );
    expect(corpo).toMatchObject({
      cpf: CPF,
      phone: '63999990001',
      landlinePhone: '6332150000',
      messagePhone: '63999990002',
      messageContact: 'Vizinha',
      nis: '12345678901',
      etnia: null,
      nationality: '010',
      guardian: { name: 'Rosa Teste', cpf: null, relationship: 'MAE' },
      legacyCode: 'AP-1',
      legacySource: 'ASSESSOR_PUBLICO',
      address: { cep: '77405070', referencePoint: 'Perto da praça' },
    });
    // Sem nome do responsável, sem responsável; sem código, sem sistema de origem.
    expect(toPatientPayload(pessoa()).guardian).toBeNull();
    expect(toPatientPayload(pessoa()).legacySource).toBeNull();
    expect(toPatientPayload(pessoa({ racaCor: '05', etnia: '0123' })).etnia).toBe('0123');
  });
});

describe('erros da API no campo', () => {
  it('a validação (400) leva cada mensagem ao campo da tela', () => {
    const err = new ApiError(400, 'Dados inválidos', 'VALIDACAO', [
      { path: 'address.cep', message: MSG_PESSOA.cep },
      { path: 'guardian.cpf', message: MSG_PESSOA.responsavelCpf },
      { path: 'nis', message: MSG_PESSOA.nis },
      { path: 'outro.campo', message: 'Algo fora do formulário' },
    ]);
    expect(errosDaApi(err)).toEqual({ campos: { cep: MSG_PESSOA.cep, guardianCpf: MSG_PESSOA.responsavelCpf, nis: MSG_PESSOA.nis }, geral: 'Algo fora do formulário' });
  });

  it('CPF e CNS recusados (422) e o código anterior em uso (409) também vão ao campo', () => {
    expect(errosDaApi(new ApiError(422, 'CPF inválido', 'CPF_INVALIDO')).campos).toEqual({ cpf: MSG_PESSOA.cpf });
    expect(errosDaApi(new ApiError(422, 'CNS inválido', 'CNS_INVALIDO')).campos).toEqual({ cns: MSG_PESSOA.cns });
    expect(errosDaApi(new ApiError(409, 'O código AP-1 já está no cadastro de Fulana', 'CODIGO_LEGADO_EM_USO')).campos).toEqual({ legacyCode: 'O código AP-1 já está no cadastro de Fulana' });
    expect(errosDaApi(new ApiError(0, 'Sem conexão com o servidor.'))).toEqual({ campos: {}, geral: 'Sem conexão com o servidor.' });
  });

  it('o 409 de duplicidade (com código próprio ou com a lista) não se confunde com outros conflitos', () => {
    const lista = [{ id: 'a', name: 'Fulana', reason: 'CPF' }] as unknown as Duplicate[];
    expect(conflitoDeDuplicidade(new ApiError(409, 'Já existe', 'PACIENTE_DUPLICADO', { duplicates: lista }))).toEqual({ list: lista, needsConfirmation: false });
    expect(conflitoDeDuplicidade(new ApiError(409, 'Possível', 'POSSIVEL_DUPLICIDADE', { duplicates: lista, needsConfirmation: true }))).toEqual({ list: lista, needsConfirmation: true });
    expect(conflitoDeDuplicidade(new ApiError(409, 'Outra operação alterou os mesmos dados', 'OPERACAO_SIMULTANEA'))).toBeNull();
    expect(conflitoDeDuplicidade(new ApiError(409, 'Este cadastro foi unificado', 'PACIENTE_UNIFICADO', { mergedIntoId: 'x' }))).toBeNull();
    expect(conflitoDeDuplicidade(new ApiError(422, 'x', 'CPF_INVALIDO'))).toBeNull();
  });
});

describe('duplicidade enquanto digita', () => {
  it('só confere com CPF ou CNS completos e válidos, ou nome com nascimento', () => {
    expect(criterioDeDuplicidade(pessoa({ birthDate: '' }))).toBeNull();
    expect(criterioDeDuplicidade(pessoa({ birthDate: '', cpf: CPF.slice(0, 7) }))).toBeNull();
    expect(criterioDeDuplicidade(pessoa({ birthDate: '', cpf: mascara(CPF) }))?.corpo).toEqual({ cpf: CPF });
    expect(criterioDeDuplicidade(pessoa({ cns: CNS }))?.corpo).toEqual({ cns: CNS, name: 'Maria Teste da Silva', birthDate: '1980-05-10' });
    // A mesma consulta tem a mesma chave (não repete a ida à API).
    expect(criterioDeDuplicidade(pessoa())?.chave).toBe(criterioDeDuplicidade(pessoa())?.chave);
  });

  it('o CPF ou CNS de outro cadastro aparece no próprio campo', () => {
    const lista = [
      { id: 'a', name: 'Fulana', reason: 'CPF' },
      { id: 'b', name: 'Beltrana', reason: 'NOME_NASCIMENTO' },
    ] as unknown as Duplicate[];
    expect(errosDeDuplicidade(lista)).toEqual({ cpf: 'CPF já cadastrado para Fulana' });
  });
});

function mascara(cpf: string) {
  return `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
}
