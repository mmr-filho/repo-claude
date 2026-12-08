import {
  codeIn,
  dataCivilValida,
  ESCOLARIDADE,
  FONTE_OBITO,
  isValidCep,
  isValidEtnia,
  isValidNacionalidade,
  isValidNis,
  isValidPhoneBr,
  lerDataCivil,
  MSG_PESSOA,
  RACA_COR,
  SISTEMA_LEGADO,
  SITUACAO_CADASTRO,
  SITUACAO_TRABALHO,
  UFS,
  VINCULO_RESPONSAVEL,
} from '@omnisaude/shared';
import { z } from 'zod';
import { textoSemControle } from '../../core/zod';

/** Texto opcional com teto de tamanho (o banco aceitaria mais, mas nenhum campo do cadastro precisa disso). */
const texto = (max: number) => z.string().trim().max(max, MSG_PESSOA.textoLongo(max));
/** Campo com regra de formato: vazio vale como "não informado"; o que vier preenchido tem de passar na regra. */
const formato = (max: number, valido: (v: string) => boolean, mensagem: string) =>
  z
    .string()
    .trim()
    .max(max, mensagem)
    .refine((v) => v === '' || valido(v), mensagem);
const data = (mensagem: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data no formato AAAA-MM-DD')
    .refine(dataCivilValida, mensagem);
const telefone = formato(30, isValidPhoneBr, MSG_PESSOA.telefone);

export const guardianSchema = z.object({
  name: z.string().trim().min(3, MSG_PESSOA.responsavelNome).max(150, MSG_PESSOA.textoLongo(150)),
  cpf: z.string().trim().max(20, MSG_PESSOA.responsavelCpf).nullish(),
  relationship: z.enum(codeIn(VINCULO_RESPONSAVEL), { message: MSG_PESSOA.responsavelVinculo }),
});

export const patientSchema = z.object({
  name: z.string().trim().min(3, MSG_PESSOA.nome).max(150, MSG_PESSOA.nomeLongo),
  socialName: texto(150).nullish(),
  birthDate: data(MSG_PESSOA.nascimentoInvalido),
  sex: z.enum(['M', 'F'], { message: MSG_PESSOA.sexo }),
  // CPF e CNS: o dígito é conferido no serviço (422 CPF_INVALIDO e CNS_INVALIDO); aqui só o teto de tamanho.
  cpf: z.string().max(20, MSG_PESSOA.cpf).nullish(),
  cns: z.string().max(25, MSG_PESSOA.cns).nullish(),
  motherName: texto(150).nullish(),
  fatherName: texto(150).nullish(),
  racaCor: z.enum(Object.keys(RACA_COR) as [keyof typeof RACA_COR]).nullish(),
  /** Código da etnia (4 dígitos), guardado só com raça/cor indígena (05). */
  etnia: formato(4, isValidEtnia, MSG_PESSOA.etnia).nullish(),
  /** Código de nacionalidade (3 dígitos; 010 = brasileira, o padrão). */
  nationality: formato(3, isValidNacionalidade, MSG_PESSOA.nacionalidade).nullish(),
  phone: telefone.nullish(),
  /** Telefone fixo e telefone de recado (com quem falar). */
  landlinePhone: telefone.nullish(),
  messagePhone: telefone.nullish(),
  messageContact: texto(80).nullish(),
  whatsappOptIn: z.boolean().nullish(),
  email: z.string().trim().max(254, MSG_PESSOA.email).email(MSG_PESSOA.email).nullish(),
  /** Documentos e dados sociais (cadastro individual do e-SUS). */
  rg: z.string().trim().max(20).nullish(),
  rgIssuer: z.string().trim().max(20).nullish(),
  rgUf: z.enum(UFS).nullish(),
  nis: formato(20, isValidNis, MSG_PESSOA.nis).nullish(),
  birthIbgeCode: z
    .string()
    .regex(/^\d{6,7}$/, MSG_PESSOA.ibge)
    .nullish(),
  education: z.enum(codeIn(ESCOLARIDADE)).nullish(),
  workSituation: z.enum(codeIn(SITUACAO_TRABALHO)).nullish(),
  occupationCbo: z
    .string()
    .regex(/^\d{6}$/, MSG_PESSOA.cbo)
    .nullish(),
  homeless: z.boolean().nullish(),
  /** Família beneficiária do Bolsa Família (condicionalidades de saúde acompanhadas pela APS). */
  bolsaFamilia: z.boolean().nullish(),
  /** Responsável legal de menor de idade ou de pessoa incapaz; null apaga. */
  guardian: guardianSchema.nullish(),
  /** Código da pessoa no sistema anterior e o sistema de origem (padrão: Assessor Público). */
  legacyCode: z.string().trim().max(40, MSG_PESSOA.codigoLegado).nullish(),
  legacySource: z.enum(codeIn(SISTEMA_LEGADO)).nullish(),
  address: z
    .object({
      cep: formato(12, isValidCep, MSG_PESSOA.cep).nullish(),
      street: texto(150).nullish(),
      number: texto(20).nullish(),
      complement: texto(100).nullish(),
      district: texto(100).nullish(),
      city: texto(100).nullish(),
      uf: z.enum(UFS).nullish(),
      ibgeCode: formato(7, (v) => /^\d{6,7}$/.test(v), MSG_PESSOA.ibge).nullish(),
      /** Ponto de referência para chegar ao endereço. */
      referencePoint: texto(200).nullish(),
    })
    .nullish(),
  /** A recepção confirma que não é a mesma pessoa de um cadastro com mesmo nome e nascimento. */
  confirmNotDuplicate: z.boolean().optional(),
  /** Dados conferidos com o CADSUS no momento do cadastro. */
  cadsusValidated: z.boolean().optional(),
});
export type PatientInput = z.infer<typeof patientSchema>;

/**
 * Conferência de duplicidade enquanto a recepção digita: vale com o que já houver (CPF ou CNS completos, ou nome com
 * nascimento). `excludeId` tira da resposta o próprio cadastro que está sendo editado.
 */
export const duplicatesSchema = z.object({
  name: z.string().trim().max(150).nullish(),
  birthDate: z.string().nullish(),
  cpf: z.string().max(20).nullish(),
  cns: z.string().max(25).nullish(),
  motherName: z.string().trim().max(150).nullish(),
  excludeId: z.string().uuid().nullish(),
});
export type DuplicatesInput = z.infer<typeof duplicatesSchema>;

/** Óbito: data (não futura, não antes do nascimento), fonte da informação e observação (o número da DO, por exemplo). */
export const obitoSchema = z.object({
  data: data('Data do óbito inválida'),
  fonte: z.enum(codeIn(FONTE_OBITO), { message: 'Informe a fonte da informação do óbito' }),
  observacao: texto(500).nullish(),
});
export type ObitoInput = z.infer<typeof obitoSchema>;

export const desfazerObitoSchema = z.object({ motivo: z.string().trim().min(5, 'Informe o motivo (ao menos 5 letras)').max(300, MSG_PESSOA.textoLongo(300)) });

/** Situação do cadastro: o motivo é obrigatório para inativar. */
export const situacaoSchema = z
  .object({
    situacao: z.enum(codeIn(SITUACAO_CADASTRO) as ['ATIVO', 'INATIVO'], { message: 'Situação deve ser ATIVO ou INATIVO' }),
    motivo: texto(300).nullish(),
  })
  .refine((v) => v.situacao === 'ATIVO' || (v.motivo?.length ?? 0) >= 3, { path: ['motivo'], message: 'Informe o motivo da inativação (ao menos 3 letras)' });
export type SituacaoInput = z.infer<typeof situacaoSchema>;

/** Lista de pessoas: busca livre, filtros da busca avançada e dos atalhos (situação e falecidos), ordem e página. */
export const listaSchema = z.object({
  busca: textoSemControle(100).optional(),
  mae: textoSemControle(100).optional(),
  nascimento: z
    .string()
    .trim()
    .max(10)
    .optional()
    .refine((v) => !v || lerDataCivil(v) !== null, 'Nascimento: use dd/mm/aaaa'),
  telefone: z
    .string()
    .trim()
    .max(20)
    .optional()
    .refine((v) => !v || /^[\d\s()+.-]{8,20}$/.test(v), 'Telefone: informe ao menos 8 dígitos'),
  codigoLegado: textoSemControle(40).optional(),
  situacao: z.enum(['ATIVO', 'INATIVO']).optional(),
  falecidos: z.enum(['incluir', 'excluir', 'somente']).default('incluir'),
  ordem: z.enum(['nome', 'recentes']).default('nome'),
  pagina: z.coerce.number().int().min(1).max(100_000).default(1),
  porPagina: z.coerce.number().int().min(5).max(100).default(25),
});
export type ListaInput = z.infer<typeof listaSchema>;

export const allergySchema = z.object({ substance: z.string().min(2), reaction: z.string().optional(), severity: z.string().optional() });
export const conditionSchema = z.object({
  system: z.enum(['CID10', 'CID11', 'CIAP2']),
  code: z.string().min(2),
  description: z.string().min(2),
  lineOfCare: z.enum(['HIPERTENSAO', 'DIABETES', 'GESTANTE', 'ONCOLOGIA', 'SAUDE_MENTAL', 'TUBERCULOSE', 'HANSENIASE', 'CRIANCA', 'IDOSO', 'MULHER', 'BOLSA_FAMILIA', 'SISVAN']).optional(),
  /** Início da condição (na gestação, a DUM), usado nos indicadores da APS. */
  onsetAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data no formato AAAA-MM-DD')
    .optional(),
});
export const conditionUpdateSchema = z.object({
  active: z.boolean().optional(),
  /** Data do desfecho (fim da gestação, resolução); ao inativar sem informar, usa a data de hoje. */
  resolvedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data no formato AAAA-MM-DD')
    .nullable()
    .optional(),
});
