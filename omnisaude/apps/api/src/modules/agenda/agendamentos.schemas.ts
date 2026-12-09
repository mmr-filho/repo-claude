import { CANAIS_AGENDAMENTO, CANAIS_DA_EQUIPE, codeIn, diasEntre, SITUACOES_AGENDAMENTO, type SituacaoAgendamento } from '@omnisaude/shared';
import { z } from 'zod';
import { textoSemControle } from '../../core/zod';
import { dataCivil } from './agenda.schemas';

/**
 * Esquemas das rotas da etapa AGENDAMENTOS (docs/AGENDA.md, seção 8.2). O formato é conferido aqui (400 VALIDACAO com o
 * caminho do campo); as regras (situação, prazo, vaga, cota) ficam no serviço, com os códigos de ERROS_AGENDA.
 */

const uuid = (mensagem = 'Identificador inválido') => z.string().uuid(mensagem);
/** Caractere de controle, menos a tabulação e a quebra de linha (a observação pode ter linhas). */
const CONTROLE_NO_TEXTO = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
/** O motivo das ações da equipe (CHECK appointment_events_motivo): de 3 a 500 caracteres, numa linha. */
const motivo = textoSemControle(500, { mensagem: 'Texto com caractere inválido (de controle)' }).refine((s) => s.length >= 3, 'Informe o motivo');
const observacao = z
  .string()
  .trim()
  .max(2000, 'Observação com até 2000 caracteres')
  .refine((s) => !CONTROLE_NO_TEXTO.test(s), 'Texto com caractere inválido (de controle)')
  .nullish()
  .transform((v) => v || null);
const instante = z.string({ message: 'Informe o horário' }).datetime({ offset: true, message: 'Horário inválido (ISO 8601)' });
const tipo = z.string({ message: 'Escolha o tipo de vaga' }).trim().min(1, 'Escolha o tipo de vaga').max(30, 'Tipo de vaga inválido');
const canalDaEquipe = z.enum(CANAIS_DA_EQUIPE, { message: 'Escolha o canal: recepção, telefone ou WhatsApp' });
const solicitante = uuid('Escolha a unidade solicitante')
  .nullish()
  .transform((v) => v ?? null);
/** Corpo opcional (POST sem corpo chega sem nada). */
const corpo = <T extends z.ZodRawShape>(forma: T) => z.preprocess((v) => v ?? {}, z.object(forma));

export const marcarSchema = z.object({
  agendaId: uuid('Escolha a agenda'),
  pacienteId: uuid('Escolha a pessoa'),
  inicio: instante,
  tipo,
  solicitanteId: solicitante,
  canal: canalDaEquipe.optional(),
  observacao,
  listaEsperaId: uuid()
    .nullish()
    .transform((v) => v ?? null),
});
export type MarcarEntrada = z.infer<typeof marcarSchema>;

export const encaixeSchema = z.object({
  agendaId: uuid('Escolha a agenda'),
  pacienteId: uuid('Escolha a pessoa'),
  data: dataCivil(),
  hora: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora no formato HH:MM')
    .nullish()
    .transform((v) => v ?? null),
  tipo,
  solicitanteId: solicitante,
  canal: canalDaEquipe.optional(),
  motivo,
  observacao,
});
export type EncaixeEntrada = z.infer<typeof encaixeSchema>;

export const confirmarSchema = corpo({ canal: canalDaEquipe.optional() });

export const cancelarSchema = z.object({ motivo, canal: canalDaEquipe });

export const desfazerFaltaSchema = z.object({ motivo });

export const remarcarSchema = z.object({
  agendaId: uuid('Escolha a agenda').optional(),
  inicio: instante,
  tipo: tipo.optional(),
  solicitanteId: uuid('Escolha a unidade solicitante').nullish(),
  motivo,
  canal: canalDaEquipe,
  observacao: z
    .string()
    .trim()
    .max(2000, 'Observação com até 2000 caracteres')
    .refine((s) => !CONTROLE_NO_TEXTO.test(s), 'Texto com caractere inválido (de controle)')
    .nullish(),
});
export type RemarcarEntrada = z.infer<typeof remarcarSchema>;

export const baixaDeFaltasSchema = z.object({
  data: dataCivil(),
  agendaId: uuid('Escolha a agenda')
    .nullish()
    .transform((v) => v ?? null),
});

/** Os ids do lote: o limite (LOTE_GRANDE, 422) é do serviço; aqui só o formato. */
const idsDoLote = z.array(uuid('Agendamento inválido'), { message: 'Escolha os agendamentos' }).min(1, 'Escolha os agendamentos').max(5000, 'Até 200 agendamentos por lote');

export const remanejarLoteSchema = z.object({
  agendamentos: idsDoLote,
  destino: z.object({
    agendaId: uuid('Escolha a agenda destino'),
    aPartirDe: z
      .string()
      .refine((s) => !Number.isNaN(Date.parse(s)), 'Data ou instante inválido')
      .nullish()
      .transform((v) => v ?? null),
  }),
  motivo,
  canal: canalDaEquipe,
});

export const cancelarLoteSchema = z.object({ agendamentos: idsDoLote, motivo, canal: canalDaEquipe });

const situacoes = Object.keys(SITUACOES_AGENDAMENTO) as SituacaoAgendamento[];

export const filtroAgendamentosSchema = z
  .object({
    data: dataCivil().optional(),
    de: dataCivil().optional(),
    ate: dataCivil().optional(),
    agendaId: uuid().optional(),
    profissionalId: uuid().optional(),
    cbo: z
      .string()
      .regex(/^\d{6}$/, 'CBO com 6 dígitos')
      .optional(),
    pacienteId: uuid().optional(),
    solicitanteId: uuid().optional(),
    situacao: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(',').map((s) => s.trim().toUpperCase()) : undefined))
      .refine((v) => !v || v.every((s) => situacoes.includes(s as SituacaoAgendamento)), `Situação: ${situacoes.join(', ')}`)
      .transform((v) => v as SituacaoAgendamento[] | undefined),
    canal: z.enum(codeIn(CANAIS_AGENDAMENTO), { message: 'Canal inválido' }).optional(),
    encaixe: z
      .enum(['true', 'false'], { message: 'Encaixe: true ou false' })
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    texto: textoSemControle(100).optional(),
    pagina: z.coerce.number().int('Página inteira').min(1, 'Página a partir de 1').optional().default(1),
    porPagina: z.coerce.number().int('Itens por página inteiro').min(1, 'De 1 a 200 por página').max(200, 'De 1 a 200 por página').optional().default(50),
  })
  .refine((f) => !(f.data && (f.de || f.ate)), { message: 'Informe a data ou o período (de, até), não os dois', path: ['data'] })
  .refine((f) => !f.ate || !!f.de, { message: 'Informe o início do período', path: ['de'] })
  .refine((f) => !f.de || !f.ate || f.ate >= f.de, { message: 'O fim do período vem depois do início', path: ['ate'] })
  .refine((f) => !f.de || !f.ate || diasEntre(f.de, f.ate) < 92, { message: 'Período de até 92 dias', path: ['ate'] });
export type FiltroAgendamentosEntrada = z.infer<typeof filtroAgendamentosSchema>;

export const comprovanteSchema = z.object({ formato: z.enum(['pdf'], { message: 'Formato: pdf' }).optional() });

export const listaEsperaFiltroSchema = z.object({
  situacao: z.enum(['AGUARDANDO', 'OFERTADO', 'AGENDADO', 'DESISTIU'], { message: 'Situação: AGUARDANDO, OFERTADO, AGENDADO ou DESISTIU' }).optional(),
});

export const novoItemListaEsperaSchema = z.object({
  pacienteId: uuid('Escolha a pessoa'),
  cbo: z.string({ message: 'Escolha a especialidade (CBO)' }).regex(/^\d{6}$/, 'CBO com 6 dígitos'),
  prioridade: z.number({ message: 'Prioridade de 0 a 10' }).int('Prioridade de 0 a 10').min(0, 'Prioridade de 0 a 10').max(10, 'Prioridade de 0 a 10').optional(),
  motivo: textoSemControle(500)
    .nullish()
    .transform((v) => v || null),
});

export const absenteismoSchema = z
  .object({ de: dataCivil(), ate: dataCivil() })
  .refine((f) => f.ate >= f.de, { message: 'O fim do período vem depois do início', path: ['ate'] })
  .refine((f) => diasEntre(f.de, f.ate) <= 366, { message: 'Período de até um ano', path: ['ate'] });

export const vagasDaSolicitacaoSchema = z.object({ agendaId: uuid('Escolha a agenda'), data: dataCivil().optional() });
