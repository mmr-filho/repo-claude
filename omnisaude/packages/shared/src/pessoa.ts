/**
 * Cadastro da pessoa (Fase 1, entrega 1): situação do cadastro, óbito, responsável legal, sistema de origem (migração
 * do legado), as regras de formato que a API e as telas aplicam do mesmo jeito (NIS, CEP, telefone, etnia e
 * nacionalidade), as máscaras usadas ao digitar e a leitura do texto da busca de pessoas.
 *
 * Os campos e as regras que dependem do legado (sexo além de M/F, obrigatoriedades, o que a situação "inativo"
 * impede, a tabela de nacionalidades e a de etnias) esperam os prints da tela Pessoa do Assessor Público.
 */
import { isValidCns, isValidCpf, onlyDigits, personNameKey } from './documents';

/** Situação do cadastro. "Inativo" só marca e filtra: o que ele impede espera a regra do legado. */
export const SITUACAO_CADASTRO = { ATIVO: 'Ativo', INATIVO: 'Inativo' } as const;
export type SituacaoCadastro = keyof typeof SITUACAO_CADASTRO;

/** De onde veio a informação do óbito. */
export const FONTE_OBITO = {
  DECLARACAO_OBITO: 'Declaração de óbito (DO)',
  CERTIDAO_OBITO: 'Certidão de óbito',
  SIM: 'Sistema de Informações sobre Mortalidade (SIM)',
  ATENDIMENTO: 'Óbito em atendimento na rede',
  FAMILIA: 'Informação da família ou de conhecido',
  OUTRA: 'Outra fonte',
} as const;
export type FonteObito = keyof typeof FONTE_OBITO;

/** Vínculo do responsável legal (de menor de idade ou de pessoa incapaz) com a pessoa. */
export const VINCULO_RESPONSAVEL = {
  MAE: 'Mãe',
  PAI: 'Pai',
  AVO: 'Avó ou avô',
  IRMAO: 'Irmã ou irmão',
  TIO: 'Tia ou tio',
  TUTOR: 'Tutor(a)',
  CURADOR: 'Curador(a)',
  GUARDA_JUDICIAL: 'Guarda por decisão judicial',
  OUTRO: 'Outro vínculo',
} as const;
export type VinculoResponsavel = keyof typeof VINCULO_RESPONSAVEL;

/** Sistema de onde o cadastro veio (código e origem no legado, para a migração e a busca). */
export const SISTEMA_LEGADO = { ASSESSOR_PUBLICO: 'Assessor Público', OUTRO: 'Outro sistema' } as const;
export type SistemaLegado = keyof typeof SISTEMA_LEGADO;

/** Código de nacionalidade da coluna patients.nationality (BPA e e-SUS): 010 é a brasileira; os demais, estrangeira. */
export const NACIONALIDADE_BRASILEIRA = '010';

/** Idade a partir da qual o responsável legal deixa de ser esperado (menor de idade). */
export const MAIORIDADE = 18;

/** Mensagens das regras de formato, iguais na API (400 VALIDACAO) e no campo da tela. */
export const MSG_PESSOA = {
  nome: 'Informe o nome completo (ao menos 3 letras)',
  nomeLongo: 'Nome com mais de 150 caracteres',
  nascimento: 'Informe a data de nascimento',
  nascimentoInvalido: 'Data de nascimento inválida',
  nascimentoFuturo: 'A data de nascimento não pode ser depois de hoje',
  sexo: 'Informe o sexo',
  cpf: 'CPF inválido: confira os 11 dígitos',
  cns: 'CNS inválido: confira os 15 dígitos',
  nis: 'O NIS tem 11 dígitos',
  cep: 'O CEP tem 8 dígitos',
  telefone: 'Telefone inválido: informe o DDD e o número (10 ou 11 dígitos)',
  email: 'E-mail inválido',
  etnia: 'A etnia é o código de 4 dígitos da tabela do SUS',
  nacionalidade: 'A nacionalidade é um código de 3 dígitos (010 é a brasileira)',
  ibge: 'O código IBGE do município tem 6 ou 7 dígitos',
  cbo: 'A ocupação (CBO) tem 6 dígitos',
  responsavelNome: 'Informe o nome do responsável legal',
  responsavelCpf: 'CPF do responsável inválido: confira os 11 dígitos',
  responsavelMesmoCpf: 'O CPF do responsável é o da própria pessoa',
  responsavelVinculo: 'Informe o vínculo do responsável com a pessoa',
  codigoLegado: 'O código do sistema anterior tem até 40 caracteres, sem espaço nas pontas',
  textoLongo: (limite: number) => `Use até ${limite} caracteres`,
} as const;

/** DDDs em uso no Brasil (os mesmos do pacote de mensagens, que normaliza o número do WhatsApp). */
const DDDS = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85,
  86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

/** Caracteres de máscara aceitos em documentos e telefones digitados (ponto, traço, barra, espaço, parênteses e "+"). */
const MASCARA = /[\s.\-/()+]/g;

/** Só dígitos depois de tirar a máscara; null se sobrar outro caractere (letra, por exemplo). */
function digitosDaMascara(value: string): string | null {
  const s = value.replace(MASCARA, '');
  return /^\d*$/.test(s) ? s : null;
}

/**
 * Telefone com DDD em 10 ou 11 dígitos (o 55 do país e o 0 da discagem saem). Devolve null quando não é um telefone
 * válido: DDD fora da lista, celular de 11 dígitos sem o 9 na frente ou fixo de 10 começando por 0 ou 1.
 */
export function normalizarTelefone(value: string): string | null {
  let d = digitosDaMascara(value);
  if (d === null) return null;
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  else if ((d.length === 11 || d.length === 12) && d.startsWith('0')) d = d.slice(1);
  if (d.length !== 10 && d.length !== 11) return null;
  if (!DDDS.has(Number(d.slice(0, 2)))) return null;
  const numero = d.slice(2);
  if (numero.length === 9 ? numero[0] !== '9' : !/^[2-9]/.test(numero)) return null;
  return d;
}

export const isValidPhoneBr = (value: string): boolean => normalizarTelefone(value) !== null;

/** NIS (PIS/PASEP/NIT): 11 dígitos. O dígito verificador não é conferido (o e-SUS confere só o tamanho). */
export function isValidNis(value: string): boolean {
  const d = digitosDaMascara(value);
  return d !== null && d.length === 11;
}

export function isValidCep(value: string): boolean {
  const d = digitosDaMascara(value);
  return d !== null && d.length === 8 && d !== '00000000';
}

/** Código da etnia indígena (tabela do SUS, 4 dígitos). */
export const isValidEtnia = (value: string): boolean => /^\d{4}$/.test(value.trim());

/** Código de nacionalidade de 3 dígitos (010 = brasileira). */
export const isValidNacionalidade = (value: string): boolean => /^\d{3}$/.test(value.trim());

// ─── Máscaras ao digitar ──────────────────────────────────────────────────────

/** "52998224725" ou parte dele → "529.982.247-25" (só até onde foi digitado). */
export function mascaraCpf(value: string): string {
  const d = onlyDigits(value).slice(0, 11);
  let s = d.slice(0, 3);
  if (d.length > 3) s += `.${d.slice(3, 6)}`;
  if (d.length > 6) s += `.${d.slice(6, 9)}`;
  if (d.length > 9) s += `-${d.slice(9)}`;
  return s;
}

/** "123456789010000" ou parte dele → "123 4567 8901 0000". */
export function mascaraCns(value: string): string {
  const d = onlyDigits(value).slice(0, 15);
  return [d.slice(0, 3), d.slice(3, 7), d.slice(7, 11), d.slice(11, 15)].filter(Boolean).join(' ');
}

/**
 * "63999990001" → "(63) 99999-0001"; "6332150000" → "(63) 3215-0000"; parcial enquanto digita. O número gravado com o
 * 55 do país (12 ou 13 dígitos, como o do WhatsApp) aparece sem ele.
 */
export function mascaraTelefone(value: string): string {
  const todos = onlyDigits(value);
  const d = ((todos.length === 12 || todos.length === 13) && todos.startsWith('55') ? todos.slice(2) : todos).slice(0, 11);
  if (!d) return '';
  if (d.length <= 2) return `(${d}`;
  const resto = d.slice(2);
  const corte = d.length === 11 ? 5 : 4;
  return `(${d.slice(0, 2)}) ${resto.length > corte ? `${resto.slice(0, corte)}-${resto.slice(corte)}` : resto}`;
}

/** "77405070" → "77405-070". */
export function mascaraCep(value: string): string {
  const d = onlyDigits(value).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/** "12345678901" → "123.45678.90-1" (formato do NIS/PIS). */
export function mascaraNis(value: string): string {
  const d = onlyDigits(value).slice(0, 11);
  let s = d.slice(0, 3);
  if (d.length > 3) s += `.${d.slice(3, 8)}`;
  if (d.length > 8) s += `.${d.slice(8, 10)}`;
  if (d.length > 10) s += `-${d.slice(10)}`;
  return s;
}

// ─── Datas civis ──────────────────────────────────────────────────────────────

/** "AAAA-MM-DD" de uma data que existe no calendário (30/02 não passa). */
export function dataCivilValida(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1850 && dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** "01/02/1990", "1/2/1990", "01-02-1990", "01.02.1990" ou "1990-02-01" → "1990-02-01"; null se não for data válida. */
export function lerDataCivil(texto: string): string | null {
  const t = texto.trim();
  let iso: string | null = null;
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (br) iso = `${br[3]}-${br[2]!.padStart(2, '0')}-${br[1]!.padStart(2, '0')}`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(t)) iso = t;
  return iso && dataCivilValida(iso) ? iso : null;
}

// ─── Busca de pessoas ─────────────────────────────────────────────────────────

/**
 * Como a busca entende o texto digitado:
 * - DOCUMENTO: só números (com ou sem máscara): CPF (11 dígitos), CNS (15), telefone (8 a 11, também sem o DDD) e
 *   código do sistema anterior (igual);
 * - CODIGO: letras e números juntos ("AP-0012"), que nome não tem: só o código do sistema anterior (igual);
 * - NOME: nome civil ou social sem acento (cada palavra), ou código do sistema anterior (igual); uma data no meio do
 *   texto ("maria 01/02/1990") vira filtro de nascimento;
 * - NASCIMENTO: só a data de nascimento.
 */
export type BuscaPessoa =
  | { tipo: 'NASCIMENTO'; nascimento: string }
  | { tipo: 'DOCUMENTO'; digitos: string; texto: string }
  | { tipo: 'CODIGO'; texto: string }
  | { tipo: 'NOME'; chave: string; texto: string; nascimento: string | null }
  | { tipo: 'VAZIA' };

export function interpretarBusca(q: string): BuscaPessoa {
  const texto = q.trim().replace(/\s+/g, ' ');
  if (!texto) return { tipo: 'VAZIA' };
  const data = lerDataCivil(texto);
  if (data) return { tipo: 'NASCIMENTO', nascimento: data };
  const digitos = digitosDaMascara(texto);
  if (digitos) return { tipo: 'DOCUMENTO', digitos, texto };
  // Data no meio do nome: a primeira que for data válida vira o filtro de nascimento.
  let nascimento: string | null = null;
  const palavras = texto.split(' ').filter((p) => {
    if (nascimento) return true;
    const d = lerDataCivil(p);
    if (d) nascimento = d;
    return !d;
  });
  const resto = palavras.join(' ');
  if (/\d/.test(resto)) return { tipo: 'CODIGO', texto: resto };
  const chave = personNameKey(resto);
  if (!chave) return nascimento ? { tipo: 'NASCIMENTO', nascimento } : { tipo: 'VAZIA' };
  return { tipo: 'NOME', chave, texto: resto, nascimento };
}

/** O texto da busca é um CPF ou CNS completo e válido (busca exata, sem lista parcial). */
export function documentoCompleto(digitos: string): 'CPF' | 'CNS' | null {
  if (digitos.length === 11 && isValidCpf(digitos)) return 'CPF';
  if (digitos.length === 15 && isValidCns(digitos)) return 'CNS';
  return null;
}
