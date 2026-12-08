import {
  ageInYears,
  dataCivilValida,
  isValidCep,
  isValidCns,
  isValidCpf,
  isValidEtnia,
  isValidNacionalidade,
  isValidNis,
  isValidPhoneBr,
  MAIORIDADE,
  MSG_PESSOA,
  NACIONALIDADE_BRASILEIRA,
  onlyDigits,
  type RacaCor,
} from '@omnisaude/shared';
import { ApiError, errorMessage } from '@/lib/api';
import type { PatientSummary } from '@/lib/types';

/**
 * Regras do formulário da pessoa (novo cadastro e edição): valores, validação no campo com as mesmas mensagens da API,
 * corpo enviado, leitura dos erros da API para o campo certo e o 409 de duplicidade separado dos outros conflitos.
 * Sem React, para os testes da web.
 */

export interface PatientFormValues {
  name: string;
  socialName: string;
  birthDate: string;
  sex: '' | 'M' | 'F';
  cpf: string;
  cns: string;
  motherName: string;
  fatherName: string;
  racaCor: string;
  /** Código da etnia (4 dígitos), só com raça/cor indígena. */
  etnia: string;
  /** Código de nacionalidade (010 = brasileira). */
  nationality: string;
  phone: string;
  landlinePhone: string;
  messagePhone: string;
  messageContact: string;
  whatsappOptIn: boolean;
  email: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  uf: string;
  ibgeCode: string;
  referencePoint: string;
  rg: string;
  rgIssuer: string;
  rgUf: string;
  nis: string;
  birthIbgeCode: string;
  education: string;
  workSituation: string;
  occupationCbo: string;
  homeless: boolean;
  bolsaFamilia: boolean;
  guardianName: string;
  guardianCpf: string;
  guardianRelationship: string;
  legacyCode: string;
  legacySource: string;
}

export type CampoPessoa = keyof PatientFormValues;
export type ErrosPessoa = Partial<Record<CampoPessoa, string>>;

export const EMPTY_PATIENT: PatientFormValues = {
  name: '',
  socialName: '',
  birthDate: '',
  sex: '',
  cpf: '',
  cns: '',
  motherName: '',
  fatherName: '',
  racaCor: '99',
  etnia: '',
  nationality: NACIONALIDADE_BRASILEIRA,
  phone: '',
  landlinePhone: '',
  messagePhone: '',
  messageContact: '',
  whatsappOptIn: false,
  email: '',
  cep: '',
  street: '',
  number: '',
  complement: '',
  district: '',
  city: '',
  uf: '',
  ibgeCode: '',
  referencePoint: '',
  rg: '',
  rgIssuer: '',
  rgUf: '',
  nis: '',
  birthIbgeCode: '',
  education: '',
  workSituation: '',
  occupationCbo: '',
  homeless: false,
  bolsaFamilia: false,
  guardianName: '',
  guardianCpf: '',
  guardianRelationship: '',
  legacyCode: '',
  legacySource: 'ASSESSOR_PUBLICO',
};

/** Ordem dos campos na tela: o foco vai para o primeiro com erro ao salvar. */
export const ORDEM_CAMPOS: CampoPessoa[] = [
  'name',
  'socialName',
  'birthDate',
  'sex',
  'racaCor',
  'etnia',
  'nationality',
  'cpf',
  'cns',
  'motherName',
  'fatherName',
  'phone',
  'landlinePhone',
  'messagePhone',
  'messageContact',
  'email',
  'guardianName',
  'guardianCpf',
  'guardianRelationship',
  'rg',
  'rgIssuer',
  'rgUf',
  'nis',
  'birthIbgeCode',
  'education',
  'workSituation',
  'occupationCbo',
  'cep',
  'street',
  'number',
  'complement',
  'district',
  'city',
  'uf',
  'ibgeCode',
  'referencePoint',
  'legacyCode',
  'legacySource',
];

/** Id do controle de cada campo (o rótulo, a mensagem e o foco usam o mesmo). */
export const idDoCampo = (campo: CampoPessoa, prefixo = 'pf') => `${prefixo}-${campo}`;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Menor de idade pela data de nascimento (o responsável legal passa a ser esperado). */
export function menorDeIdade(birthDate: string, hoje: Date = new Date()): boolean {
  return dataCivilValida(birthDate) && ageInYears(new Date(`${birthDate}T00:00:00Z`), hoje) < MAIORIDADE;
}

/** Erros de cada campo, com as mensagens da API. `hoje` (AAAA-MM-DD) decide o nascimento no futuro. */
export function validarPessoa(v: PatientFormValues, hoje: string): ErrosPessoa {
  const e: ErrosPessoa = {};
  const nome = v.name.trim();
  if (nome.length < 3) e.name = MSG_PESSOA.nome;
  else if (nome.length > 150) e.name = MSG_PESSOA.nomeLongo;
  if (!v.birthDate) e.birthDate = MSG_PESSOA.nascimento;
  else if (!dataCivilValida(v.birthDate)) e.birthDate = MSG_PESSOA.nascimentoInvalido;
  else if (v.birthDate > hoje) e.birthDate = MSG_PESSOA.nascimentoFuturo;
  if (!v.sex) e.sex = MSG_PESSOA.sexo;
  if (v.cpf.trim() && !isValidCpf(v.cpf)) e.cpf = MSG_PESSOA.cpf;
  if (v.cns.trim() && !isValidCns(v.cns)) e.cns = MSG_PESSOA.cns;
  for (const campo of ['phone', 'landlinePhone', 'messagePhone'] as const) if (v[campo].trim() && !isValidPhoneBr(v[campo])) e[campo] = MSG_PESSOA.telefone;
  if (v.email.trim() && !EMAIL.test(v.email.trim())) e.email = MSG_PESSOA.email;
  if (v.nis.trim() && !isValidNis(v.nis)) e.nis = MSG_PESSOA.nis;
  if (v.cep.trim() && !isValidCep(v.cep)) e.cep = MSG_PESSOA.cep;
  if (v.racaCor === '05' && v.etnia.trim() && !isValidEtnia(v.etnia)) e.etnia = MSG_PESSOA.etnia;
  if (!isValidNacionalidade(v.nationality)) e.nationality = MSG_PESSOA.nacionalidade;
  if (v.birthIbgeCode.trim() && !/^\d{6,7}$/.test(v.birthIbgeCode.trim())) e.birthIbgeCode = MSG_PESSOA.ibge;
  if (v.ibgeCode.trim() && !/^\d{6,7}$/.test(v.ibgeCode.trim())) e.ibgeCode = MSG_PESSOA.ibge;
  if (v.occupationCbo.trim() && !/^\d{6}$/.test(v.occupationCbo.trim())) e.occupationCbo = MSG_PESSOA.cbo;
  // Responsável legal: basta começar a preencher para o nome e o vínculo passarem a ser pedidos.
  if (v.guardianName.trim() || v.guardianCpf.trim() || v.guardianRelationship) {
    if (v.guardianName.trim().length < 3) e.guardianName = MSG_PESSOA.responsavelNome;
    if (!v.guardianRelationship) e.guardianRelationship = MSG_PESSOA.responsavelVinculo;
    if (v.guardianCpf.trim() && !isValidCpf(v.guardianCpf)) e.guardianCpf = MSG_PESSOA.responsavelCpf;
    else if (v.guardianCpf.trim() && onlyDigits(v.guardianCpf) === onlyDigits(v.cpf)) e.guardianCpf = MSG_PESSOA.responsavelMesmoCpf;
  }
  if (v.legacyCode.trim().length > 40) e.legacyCode = MSG_PESSOA.codigoLegado;
  return e;
}

/**
 * Campos cuja mensagem aparece enquanto se digita, sem esperar sair do campo: o documento completo (CPF com 11
 * dígitos, CNS com 15, CEP com 8, NIS com 11) já pode ser conferido. Os demais aparecem ao sair do campo ou ao salvar.
 */
export function conferirAoDigitar(campo: CampoPessoa, v: PatientFormValues): boolean {
  const n = (s: string) => onlyDigits(s).length;
  switch (campo) {
    case 'cpf':
      return n(v.cpf) >= 11;
    case 'guardianCpf':
      return n(v.guardianCpf) >= 11;
    case 'cns':
      return n(v.cns) >= 15;
    case 'cep':
      return n(v.cep) >= 8;
    case 'nis':
      return n(v.nis) >= 11;
    default:
      return false;
  }
}

/** Corpo do POST /patients e do PATCH /patients/:id. */
export function toPatientPayload(v: PatientFormValues) {
  const opt = (s: string) => (s.trim() ? s.trim() : null);
  const digitos = (s: string) => opt(onlyDigits(s));
  const temResponsavel = !!v.guardianName.trim();
  const codigo = opt(v.legacyCode);
  return {
    name: v.name.trim(),
    socialName: opt(v.socialName),
    birthDate: v.birthDate,
    sex: v.sex as 'M' | 'F',
    cpf: digitos(v.cpf),
    cns: digitos(v.cns),
    motherName: opt(v.motherName),
    fatherName: opt(v.fatherName),
    racaCor: v.racaCor as RacaCor,
    etnia: v.racaCor === '05' ? opt(v.etnia) : null,
    nationality: opt(v.nationality) ?? NACIONALIDADE_BRASILEIRA,
    phone: digitos(v.phone),
    landlinePhone: digitos(v.landlinePhone),
    messagePhone: digitos(v.messagePhone),
    messageContact: opt(v.messageContact),
    whatsappOptIn: v.whatsappOptIn,
    email: opt(v.email),
    rg: opt(v.rg),
    rgIssuer: opt(v.rgIssuer),
    rgUf: opt(v.rgUf),
    nis: digitos(v.nis),
    birthIbgeCode: digitos(v.birthIbgeCode),
    education: opt(v.education),
    workSituation: opt(v.workSituation),
    occupationCbo: digitos(v.occupationCbo),
    homeless: v.homeless,
    bolsaFamilia: v.bolsaFamilia,
    guardian: temResponsavel ? { name: v.guardianName.trim(), cpf: digitos(v.guardianCpf), relationship: v.guardianRelationship } : null,
    legacyCode: codigo,
    legacySource: codigo ? v.legacySource || 'ASSESSOR_PUBLICO' : null,
    address: {
      cep: digitos(v.cep),
      street: opt(v.street),
      number: opt(v.number),
      complement: opt(v.complement),
      district: opt(v.district),
      city: opt(v.city),
      uf: opt(v.uf),
      ibgeCode: digitos(v.ibgeCode),
      referencePoint: opt(v.referencePoint),
    },
  };
}

/** Caminho do erro de validação da API (details[].path) que não tem o mesmo nome do campo da tela. */
const CAMPO_DO_CAMINHO: Record<string, CampoPessoa> = {
  'address.cep': 'cep',
  'address.street': 'street',
  'address.number': 'number',
  'address.complement': 'complement',
  'address.district': 'district',
  'address.city': 'city',
  'address.uf': 'uf',
  'address.ibgeCode': 'ibgeCode',
  'address.referencePoint': 'referencePoint',
  'guardian.name': 'guardianName',
  'guardian.cpf': 'guardianCpf',
  'guardian.relationship': 'guardianRelationship',
  guardian: 'guardianName',
};

/** Códigos de erro da API que são de um campo só. */
const CAMPO_DO_CODIGO: Record<string, [CampoPessoa, string]> = {
  CPF_INVALIDO: ['cpf', MSG_PESSOA.cpf],
  CNS_INVALIDO: ['cns', MSG_PESSOA.cns],
  NASCIMENTO_INVALIDO: ['birthDate', MSG_PESSOA.nascimentoInvalido],
};

/**
 * Erro da API levado ao campo: a validação (400, com o caminho de cada campo), o CPF, CNS ou nascimento recusados
 * (422) e o código do sistema anterior já usado (409). O que não for de campo vira a mensagem geral do formulário.
 */
export function errosDaApi(err: unknown): { campos: ErrosPessoa; geral: string | null } {
  const campos: ErrosPessoa = {};
  if (!(err instanceof ApiError)) return { campos, geral: errorMessage(err) };
  if (err.code === 'VALIDACAO' && Array.isArray(err.details)) {
    const soltos: string[] = [];
    for (const d of err.details as { path?: string; message?: string }[]) {
      const caminho = d.path ?? '';
      const campo = CAMPO_DO_CAMINHO[caminho] ?? (caminho in EMPTY_PATIENT ? (caminho as CampoPessoa) : null);
      if (campo && d.message) campos[campo] ??= d.message;
      else if (d.message) soltos.push(d.message);
    }
    return { campos, geral: soltos.length ? soltos.join('; ') : null };
  }
  const doCodigo = err.code ? CAMPO_DO_CODIGO[err.code] : undefined;
  if (doCodigo) return { campos: { [doCodigo[0]]: doCodigo[1] }, geral: null };
  if (err.code === 'CODIGO_LEGADO_EM_USO') return { campos: { legacyCode: err.message }, geral: null };
  return { campos, geral: errorMessage(err) };
}

export type Duplicate = PatientSummary & { reason: 'CPF' | 'CNS' | 'NOME_NASCIMENTO' };

/**
 * O 409 é de duplicidade (a tela mostra os cadastros parecidos e, no caso do nome com nascimento, pede a confirmação)
 * ou é outro conflito (operação simultânea, cadastro unificado, código antigo em uso), que vira mensagem.
 */
export function conflitoDeDuplicidade(err: unknown): { list: Duplicate[]; needsConfirmation: boolean } | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const d = (err.details ?? {}) as { duplicates?: Duplicate[]; needsConfirmation?: boolean };
  const deDuplicidade = err.code === 'PACIENTE_DUPLICADO' || err.code === 'POSSIVEL_DUPLICIDADE' || (Array.isArray(d.duplicates) && d.duplicates.length > 0);
  if (!deDuplicidade) return null;
  return { list: d.duplicates ?? [], needsConfirmation: err.code === 'POSSIVEL_DUPLICIDADE' || !!d.needsConfirmation };
}

/**
 * Critério que já permite conferir a duplicidade enquanto se digita (o mesmo da API): CPF ou CNS completos e válidos,
 * ou nome (3 letras ou mais) com a data de nascimento. Devolve a chave da consulta (a mesma chave, a mesma resposta)
 * ou null quando ainda não há o que conferir.
 */
export function criterioDeDuplicidade(v: PatientFormValues): { chave: string; corpo: { name?: string; birthDate?: string; cpf?: string; cns?: string } } | null {
  const corpo: { name?: string; birthDate?: string; cpf?: string; cns?: string } = {};
  if (isValidCpf(v.cpf)) corpo.cpf = onlyDigits(v.cpf);
  if (isValidCns(v.cns)) corpo.cns = onlyDigits(v.cns);
  if (v.name.trim().length >= 3 && dataCivilValida(v.birthDate)) {
    corpo.name = v.name.trim();
    corpo.birthDate = v.birthDate;
  }
  if (!corpo.cpf && !corpo.cns && !corpo.name) return null;
  return { chave: JSON.stringify(corpo), corpo };
}

/** O documento digitado já é de outro cadastro: a mensagem aparece no próprio campo do CPF ou do CNS. */
export function errosDeDuplicidade(lista: Duplicate[]): ErrosPessoa {
  const e: ErrosPessoa = {};
  const cpf = lista.find((d) => d.reason === 'CPF');
  const cns = lista.find((d) => d.reason === 'CNS');
  if (cpf) e.cpf = `CPF já cadastrado para ${cpf.name}`;
  if (cns) e.cns = `CNS já cadastrado para ${cns.name}`;
  return e;
}
