import {
  ABRANGENCIAS_FERIADO,
  codeIn,
  dataValida,
  ESCOPOS_BLOQUEIO,
  LIMITES_GRADE,
  SITUACOES_AGENDA,
  TIPOS_BLOQUEIO,
  TIPOS_FERIADO,
  UNIT_TYPES,
  type ModoAgenda,
  type TurnoDaGrade,
} from '@omnisaude/shared';
import { z } from 'zod';
import { textoSemControle } from '../../core/zod';

/**
 * Esquemas das rotas da etapa AGENDAS (docs/AGENDA.md, seção 8.1). O formato é conferido aqui (400 VALIDACAO com o
 * caminho do campo); as regras da grade (horários, modo, cotas, reservas, turnos sobrepostos) ficam em validarGrade,
 * que dá a mensagem de cada campo, e o que depende do banco, no serviço.
 */

const uuid = (mensagem = 'Identificador inválido') => z.string().uuid(mensagem);
export const dataCivil = (mensagem = 'Data inválida') =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data no formato AAAA-MM-DD')
    .refine(dataValida, mensagem);
const horario = (mensagem: string) => z.string().regex(/^\d{2}:\d{2}$/, mensagem);
const motivo = textoSemControle(500, { min: 3, mensagem: 'Texto com caractere inválido (de controle)' }).refine((s) => s.length >= 3, 'Informe o motivo');
const inteiro = (mensagem: string) => z.number({ message: mensagem }).int(mensagem);
const nuloOuNumero = z
  .number({ message: 'Informe um número' })
  .nullish()
  .transform((v) => v ?? null);
const nome = (max: number, mensagem: string) => textoSemControle(max, { min: 3 }).refine((s) => s.length >= 3, mensagem);
const cbo = z.string().regex(/^\d{6}$/, 'CBO com 6 dígitos');

const turnoSchema = z.object({
  id: z.string().uuid().nullish(),
  diaSemana: z.number({ message: 'Escolha o dia da semana' }),
  inicio: z.string({ message: 'Horário de início inválido (HH:MM)' }).max(5, 'Horário de início inválido (HH:MM)'),
  fim: z.string({ message: 'Horário de fim inválido (HH:MM)' }).max(5, 'Horário de fim inválido (HH:MM)'),
  modo: z
    .string({ message: 'Escolha hora marcada ou ordem de chegada' })
    .max(20)
    .transform((m) => m as ModoAgenda),
  duracaoMin: nuloOuNumero,
  vagasPorHorario: z.number({ message: 'Informe as vagas por horário' }).optional().default(1),
  fichas: nuloOuNumero,
  cotas: z
    .array(z.object({ tipo: z.string({ message: 'Escolha o tipo de vaga' }).max(30), cota: nuloOuNumero }))
    .max(30, 'No máximo 30 tipos de vaga por turno')
    .optional()
    .default([]),
  reservas: z
    .array(z.object({ unidadeId: uuid('Escolha a unidade solicitante'), vagas: z.number({ message: 'Informe as vagas reservadas' }) }))
    .max(100, 'No máximo 100 reservas por turno')
    .optional()
    .default([]),
});

/** A grade como a tela envia (EntradaGrade); os turnos vão para validarGrade. */
export const gradeSchema = z.object({
  vigenciaDe: z.string({ message: 'Informe a data de início da vigência' }).max(10),
  vigenciaAte: z
    .string()
    .max(10)
    .nullish()
    .transform((v) => v || null),
  turnos: z.array(turnoSchema).max(200, 'No máximo 200 turnos por grade'),
});
export type GradeEntrada = Omit<z.infer<typeof gradeSchema>, 'turnos'> & { turnos: TurnoDaGrade[] };

const horizonte = inteiro('Horizonte em dias inteiros')
  .min(LIMITES_GRADE.horizonteMin, `Horizonte de ${LIMITES_GRADE.horizonteMin} a ${LIMITES_GRADE.horizonteMax} dias`)
  .max(LIMITES_GRADE.horizonteMax, `Horizonte de ${LIMITES_GRADE.horizonteMin} a ${LIMITES_GRADE.horizonteMax} dias`);
const encaixes = inteiro('Encaixes por dia em número inteiro').min(0, 'Encaixes por dia não pode ser negativo').max(500, 'No máximo 500 encaixes por dia').nullish();
const orientacoes = textoSemControle(2000)
  .nullish()
  .transform((v) => v || null);

export const filtroAgendasSchema = z.object({
  situacao: z.enum([...codeIn(SITUACOES_AGENDA), 'TODAS'] as [string, ...string[]], { message: 'Situação inválida' }).optional(),
  profissionalId: uuid().optional(),
  cbo: cbo.optional(),
  texto: textoSemControle(100).optional(),
});

export const novaAgendaSchema = z.object({
  profissionalId: uuid('Escolha o profissional'),
  cbo,
  nome: textoSemControle(120)
    .nullish()
    .transform((v) => v || null),
  horizonteDias: horizonte.optional(),
  encaixesPorDia: encaixes,
  orientacoes,
  grade: gradeSchema,
});

export const alterarAgendaSchema = z.object({
  nome: nome(120, 'Nome da agenda com pelo menos 3 letras').optional(),
  horizonteDias: horizonte.optional(),
  encaixesPorDia: encaixes,
  orientacoes: textoSemControle(2000).nullish(),
});

export const novaVersaoSchema = gradeSchema.extend({ motivo });

export const encerrarSchema = z.object({ motivo, aPartirDe: dataCivil().nullish() });
export const reabrirSchema = z.object({ motivo });

export const copiarSchema = z.object({
  profissionalId: uuid('Escolha o profissional'),
  cbo: cbo.optional(),
  nome: textoSemControle(120)
    .nullish()
    .transform((v) => v || null),
  vigenciaDe: dataCivil('Data de início inválida'),
  vigenciaAte: dataCivil('Data de fim inválida').nullish(),
});

export const previaSchema = z
  .object({
    agendaId: uuid().nullish(),
    profissionalId: uuid().nullish(),
    grade: gradeSchema,
    de: dataCivil('Data inicial inválida'),
    ate: dataCivil('Data final inválida'),
  })
  .superRefine((v, c) => {
    if (v.ate < v.de) c.addIssue({ code: 'custom', path: ['ate'], message: 'A data final é antes da inicial' });
    else if ((Date.parse(v.ate) - Date.parse(v.de)) / 86_400_000 + 1 > LIMITES_GRADE.previaMaxDias)
      c.addIssue({ code: 'custom', path: ['ate'], message: `A prévia vai até ${LIMITES_GRADE.previaMaxDias} dias` });
  });

export const vagasDoDiaSchema = z.object({ data: dataCivil().optional() });
export const diasSchema = z
  .object({ de: dataCivil('Data inicial inválida'), ate: dataCivil('Data final inválida') })
  .superRefine((v, c) => {
    if (v.ate < v.de) c.addIssue({ code: 'custom', path: ['ate'], message: 'A data final é antes da inicial' });
    else if ((Date.parse(v.ate) - Date.parse(v.de)) / 86_400_000 + 1 > 62) c.addIssue({ code: 'custom', path: ['ate'], message: 'O calendário vai até 62 dias' });
  });

export const vagasLivresSchema = z.object({
  agendaId: uuid().optional(),
  cbo: cbo.optional(),
  profissionalId: uuid().optional(),
  tipo: z.string({ message: 'Escolha o tipo de vaga' }).min(1, 'Escolha o tipo de vaga').max(30),
  solicitanteId: uuid().optional(),
  pacienteId: uuid().optional(),
  aPartirDe: z
    .string()
    .refine((s) => !Number.isNaN(Date.parse(s)), 'Data ou instante inválido')
    .optional(),
  limite: z.coerce.number().int('Limite inteiro').min(1, 'Limite de 1 a 50').max(50, 'Limite de 1 a 50').optional(),
});

export const novoTipoVagaSchema = z.object({
  rotulo: nome(60, 'Rótulo com pelo menos 3 letras'),
  codigo: z.string().max(30, 'Código com até 30 caracteres').optional(),
  ordem: inteiro('Ordem em número inteiro').min(0).max(9999).optional(),
});
export const alterarTipoVagaSchema = z.object({
  rotulo: nome(60, 'Rótulo com pelo menos 3 letras').optional(),
  ativo: z.boolean().optional(),
  ordem: inteiro('Ordem em número inteiro').min(0).max(9999).optional(),
});

export const novaUnidadeSolicitanteSchema = z.object({
  nome: nome(120, 'Nome da unidade com pelo menos 3 letras'),
  cnes: z
    .string()
    .regex(/^\d{7}$/, 'CNES tem 7 dígitos')
    .nullish()
    .or(z.literal('').transform(() => null)),
  tipo: z.enum(UNIT_TYPES, { message: 'Tipo de unidade inválido' }).optional(),
  ibgeCode: z.string().regex(/^\d{6,7}$/, 'Código IBGE tem 6 ou 7 dígitos').optional(),
});
export const alterarUnidadeSolicitanteSchema = z.object({
  nome: nome(120, 'Nome da unidade com pelo menos 3 letras').optional(),
  cnes: z.string().regex(/^\d{7}$/, 'CNES tem 7 dígitos').optional(),
  tipo: z.enum(UNIT_TYPES, { message: 'Tipo de unidade inválido' }).optional(),
  ativa: z.boolean().optional(),
});

const abrangenciasCadastradas = codeIn(ABRANGENCIAS_FERIADO).filter((a) => a !== 'NACIONAL') as [string, ...string[]];
export const feriadosSchema = z.object({ ano: z.coerce.number().int('Ano inválido').min(1950, 'Ano inválido').max(2200, 'Ano inválido').optional() });
export const novoFeriadoSchema = z.object({
  data: dataCivil(),
  nome: nome(100, 'Nome do feriado com pelo menos 3 letras'),
  abrangencia: z.enum(abrangenciasCadastradas, { message: 'Escolha a abrangência (estadual, municipal ou da instituição)' }),
  tipo: z.enum(codeIn(TIPOS_FERIADO), { message: 'Escolha feriado ou ponto facultativo' }),
  fecha: z.boolean().optional(),
  unidadeId: uuid().nullish(),
  recorrente: z.boolean().optional(),
});
export const alterarFeriadoSchema = z.object({
  nome: nome(100, 'Nome do feriado com pelo menos 3 letras').optional(),
  tipo: z.enum(codeIn(TIPOS_FERIADO), { message: 'Escolha feriado ou ponto facultativo' }).optional(),
  fecha: z.boolean().optional(),
  recorrente: z.boolean().optional(),
});
export const removerSchema = z.object({ motivo });

const flag = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .optional();
export const filtroBloqueiosSchema = z.object({
  de: dataCivil().optional(),
  ate: dataCivil().optional(),
  agendaId: uuid().optional(),
  profissionalId: uuid().optional(),
  escopo: z.enum(codeIn(ESCOPOS_BLOQUEIO), { message: 'Escopo inválido' }).optional(),
  incluirDesfeitos: flag,
});

const periodoDoBloqueio = {
  diaInteiro: z.boolean({ message: 'Informe se é o dia inteiro' }),
  de: dataCivil('Data de início inválida'),
  ate: dataCivil('Data de fim inválida'),
  horaInicio: horario('Hora de início no formato HH:MM').nullish(),
  horaFim: horario('Hora de fim no formato HH:MM').nullish(),
};
export const novoBloqueioSchema = z.object({
  escopo: z.enum(codeIn(ESCOPOS_BLOQUEIO), { message: 'Escolha o escopo (agenda, profissional ou unidade)' }),
  tipo: z.enum(codeIn(TIPOS_BLOQUEIO), { message: 'Tipo inválido' }).optional(),
  agendaId: uuid('Escolha a agenda').nullish(),
  profissionalId: uuid('Escolha o profissional').nullish(),
  ...periodoDoBloqueio,
  motivo,
});
export const alterarBloqueioSchema = z.object({
  tipo: z.enum(codeIn(TIPOS_BLOQUEIO), { message: 'Tipo inválido' }).optional(),
  diaInteiro: periodoDoBloqueio.diaInteiro.optional(),
  de: periodoDoBloqueio.de.optional(),
  ate: periodoDoBloqueio.ate.optional(),
  horaInicio: periodoDoBloqueio.horaInicio,
  horaFim: periodoDoBloqueio.horaFim,
  motivo: motivo.optional(),
});
export const desfazerSchema = z.object({ motivo });

export const filtroAfetadosSchema = z.object({
  agendaId: uuid().optional(),
  profissionalId: uuid().optional(),
  de: dataCivil().optional(),
  ate: dataCivil().optional(),
});
