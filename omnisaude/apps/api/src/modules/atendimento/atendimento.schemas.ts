import { diasEntre, SITUACOES_EXIBIDAS_ATENDIMENTO, validarComentarioDevolucao, validarMotivo, type ErroDeCampo, type SituacaoExibidaAtendimento } from '@omnisaude/shared';
import { z } from 'zod';
import { textoSemControle } from '../../core/zod';
import { dataCivil } from '../agenda/agenda.schemas';

/**
 * Esquemas das rotas do atendimento e da preceptoria (docs/ATENDIMENTO.md, seção 5.1). O formato é conferido aqui (400
 * VALIDACAO com o caminho do campo); os textos com as regras do pacote compartilhado (validarMotivo,
 * validarComentarioDevolucao, validarProcedimentos, validarDataPassada), com as mesmas mensagens da tela; o que depende do
 * banco fica no serviço, com os códigos de ERROS_ATENDIMENTO.
 */

const uuid = (mensagem = 'Identificador inválido') => z.string({ message: mensagem }).uuid(mensagem);
/** Caractere de controle numa linha (o motivo). */
const CONTROLE_NA_LINHA = /[\u0000-\u001f\u007f-\u009f]/;
/** Caractere de controle num texto de várias linhas (o comentário e o texto clínico): a tabulação e a quebra passam. */
const CONTROLE_NO_TEXTO = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const MSG_CONTROLE = 'Texto com caractere inválido (de controle)';

/** As regras de texto do pacote compartilhado como problemas do zod (a mesma mensagem, no mesmo campo). */
const comRegra = (regra: (s: string) => ErroDeCampo[]) => (s: string, c: z.RefinementCtx) => {
  for (const e of regra(s)) c.addIssue({ code: 'custom', message: e.mensagem });
};

/** O motivo (cancelar, desfazer a chegada, chegada tardia, data passada, troca de preceptor): de 3 a 500, numa linha. */
const motivo = z
  .string({ message: 'Informe o motivo' })
  .max(2000, 'Até 500 caracteres')
  .trim()
  .refine((s) => !CONTROLE_NA_LINHA.test(s), MSG_CONTROLE)
  .superRefine(comRegra((s) => validarMotivo(s)));

const comentario = z
  .string({ message: 'Diga ao acadêmico o que corrigir' })
  .max(4000, 'Até 2000 caracteres')
  .trim()
  .refine((s) => !CONTROLE_NO_TEXTO.test(s), MSG_CONTROLE)
  .superRefine(comRegra(validarComentarioDevolucao));

const booleano = (campo: string) =>
  z
    .enum(['true', 'false'], { message: `${campo}: true ou false` })
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true'));

/** Período máximo da lista (docs/ATENDIMENTO.md, seção 5.4). */
export const PERIODO_MAXIMO_LISTA_DIAS = 31;
const situacoesExibidas = Object.keys(SITUACOES_EXIBIDAS_ATENDIMENTO) as SituacaoExibidaAtendimento[];

/** GET /atendimento/lista (FiltroAtendimentos). */
export const filtroAtendimentosSchema = z
  .object({
    data: dataCivil().optional(),
    de: dataCivil().optional(),
    ate: dataCivil().optional(),
    situacao: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(',').map((s) => s.trim().toUpperCase()) : undefined))
      .refine((v) => !v || v.every((s) => situacoesExibidas.includes(s as SituacaoExibidaAtendimento)), `Situação: ${situacoesExibidas.join(', ')}`)
      .transform((v) => v as SituacaoExibidaAtendimento[] | undefined),
    abertos: booleano('Abertos'),
    semInternacao: booleano('Sem internação'),
    responsavelId: uuid().optional(),
    academicoId: uuid().optional(),
    agendaId: uuid().optional(),
    pacienteId: uuid().optional(),
    dataPassada: booleano('Data passada'),
    texto: textoSemControle(100).optional(),
    pagina: z.coerce.number().int('Página inteira').min(1, 'Página a partir de 1').optional().default(1),
    porPagina: z.coerce.number().int('Itens por página inteiro').min(1, 'De 1 a 200 por página').max(200, 'De 1 a 200 por página').optional().default(50),
  })
  .refine((f) => !(f.data && (f.de || f.ate)), { message: 'Informe a data ou o período (de, até), não os dois', path: ['data'] })
  .refine((f) => !f.ate || !!f.de, { message: 'Informe o início do período', path: ['de'] })
  .refine((f) => !f.de || !f.ate || f.ate >= f.de, { message: 'O fim do período vem depois do início', path: ['ate'] })
  .refine((f) => !f.de || !f.ate || diasEntre(f.de, f.ate) < PERIODO_MAXIMO_LISTA_DIAS, { message: `Período de até ${PERIODO_MAXIMO_LISTA_DIAS} dias`, path: ['ate'] });
export type FiltroAtendimentosEntrada = z.infer<typeof filtroAtendimentosSchema>;

/** Cancelar, desfazer a chegada e a chegada tardia: só o motivo. */
export const motivoSchema = z.object({ motivo });
export type MotivoEntrada = z.infer<typeof motivoSchema>;

const procedimento = z.object({
  codigo: z.string({ message: 'Escolha o procedimento na SIGTAP (10 dígitos)' }).trim().max(20, 'Escolha o procedimento na SIGTAP (10 dígitos)'),
  quantidade: z.number({ message: 'Informe a quantidade' }),
  cid: z
    .string({ message: 'CID inválido (letra e 2 ou 3 números, como J18 ou J189)' })
    .trim()
    .max(10, 'CID inválido (letra e 2 ou 3 números, como J18 ou J189)')
    .nullish()
    .transform((v) => v || null),
});
/** Os itens (validarProcedimentos, no serviço, confere o código, a quantidade, o CID, a repetição e o limite). */
const procedimentos = z.array(procedimento, { message: 'Informe os procedimentos' }).max(100, 'Até 20 procedimentos por registro');

/** PATCH /atendimento/notes/:id/procedimentos (AlterarProcedimentos). */
export const alterarProcedimentosSchema = z.object({ procedimentos });
export type AlterarProcedimentosEntrada = z.infer<typeof alterarProcedimentosSchema>;

/** POST /atendimento/procedimentos/critica (PedidoCritica). */
export const pedidoCriticaSchema = z.object({
  atendimentoId: uuid('Escolha o atendimento'),
  procedimentos,
  cid: z
    .string()
    .trim()
    .max(10, 'CID inválido (letra e 2 ou 3 números, como J18 ou J189)')
    .nullish()
    .transform((v) => v || null),
});

const limite = z.coerce.number().int('Limite inteiro').min(1, 'Limite de 1 a 50').max(50, 'Limite de 1 a 50').optional();

/** GET /atendimento/sigtap (FiltroSigtap). */
export const filtroSigtapSchema = z.object({
  q: textoSemControle(100),
  cbo: z
    .string()
    .regex(/^\d{6}$/, 'CBO com 6 dígitos')
    .optional(),
  limite,
});

/** GET /atendimento/cid (FiltroCid). */
export const filtroCidSchema = z.object({
  q: textoSemControle(100),
  sexo: z.enum(['M', 'F'], { message: 'Sexo: M ou F' }).optional(),
  limite,
});

/** POST /atendimento/cid/carga em JSON: o zip em base64 e, se quiser, o nome do arquivo (o zip cru leva o nome no Content-Disposition). */
export const cargaCidJsonSchema = z.object({
  fileBase64: z.string({ message: 'Envie { fileBase64 } com o zip da CID-10 do DATASUS' }).min(10, 'Envie { fileBase64 } com o zip da CID-10 do DATASUS'),
  arquivo: z.string().max(300).nullish(),
});

/** POST /atendimento/encounters/:id/documentos (PedidoDocumento). */
export const pedidoDocumentoSchema = z.discriminatedUnion(
  'tipo',
  [
    z.object({ tipo: z.literal('RECEITA'), prescricaoId: uuid('Escolha a prescrição') }),
    z.object({ tipo: z.literal('PEDIDO_EXAME'), exameIds: z.array(uuid('Pedido de exame inválido')).min(1, 'Escolha ao menos um pedido de exame').max(50, 'Até 50 pedidos de exame').optional() }),
    z.object({ tipo: z.literal('ATESTADO'), registroId: uuid('Escolha o atestado') }),
    z.object({
      tipo: z.literal('COMPROVANTE'),
      acompanhante: textoSemControle(120)
        .nullish()
        .transform((v) => v || null),
    }),
  ],
  { message: 'Tipo: RECEITA, PEDIDO_EXAME, ATESTADO ou COMPROVANTE (a guia de referência sai pelo encaminhamento)' },
);

/** GET /atendimento/data-passada/agendamentos. */
export const filtroDataPassadaSchema = z.object({ pacienteId: uuid('Escolha a pessoa'), data: dataCivil() });

/** POST /atendimento/data-passada (RegistrarDataPassada): o formato; validarDataPassada, no serviço, a regra. */
export const dataPassadaSchema = z.object({
  pacienteId: uuid('Escolha a pessoa'),
  data: z.string({ message: 'Informe a data do atendimento' }).max(10, 'Informe a data do atendimento'),
  horario: z
    .string({ message: 'Informe o horário do atendimento (HH:MM)' })
    .max(5, 'Informe o horário do atendimento (HH:MM)')
    .nullish()
    .transform((v) => v || null),
  agendamentoId: uuid('Escolha o agendamento')
    .nullish()
    .transform((v) => v ?? null),
  tipo: z.enum(['AMBULATORIAL', 'ODONTOLOGICO', 'DOMICILIAR'], { message: 'Tipo: ambulatorial, odontológico ou domiciliar' }).optional(),
  motivo: z
    .string({ message: 'Informe o motivo' })
    .max(2000, 'Até 500 caracteres')
    .refine((s) => !CONTROLE_NA_LINHA.test(s.trim()), MSG_CONTROLE),
});
export type DataPassadaEntrada = z.infer<typeof dataPassadaSchema>;

// ─── Preceptoria ──────────────────────────────────────────────────────────────

export const opcoesPreceptorSchema = z.object({ atendimentoId: uuid('Escolha o atendimento') });
export const assumirComoAcademicoSchema = z.object({ preceptorId: uuid('Escolha o preceptor') });
export const trocarPreceptorSchema = z.object({ preceptorId: uuid('Escolha o preceptor'), motivo });
export const devolverRegistroSchema = z.object({ comentario });

const textoClinico = z
  .string()
  .max(20_000, 'Até 20.000 caracteres')
  .refine((s) => !CONTROLE_NO_TEXTO.test(s), MSG_CONTROLE)
  .optional();
const codigo = z.object({
  system: z.enum(['CID10', 'CIAP2'], { message: 'Código: CID10 ou CIAP2' }),
  code: z.string().regex(/^[A-Za-z]\d{2}(\.?\d{1,2})?$/, 'Código inválido (como J18 ou J18.9)'),
});

/** POST /atendimento/notes/:id/validar (ValidarRegistro): os mesmos campos de PATCH /clinical/notes/:id e os procedimentos. */
export const validarRegistroSchema = z.preprocess(
  (v) => v ?? {},
  z.object({
    subjective: textoClinico,
    objective: textoClinico,
    assessment: textoClinico,
    plan: textoClinico,
    codes: z.array(codigo).max(20, 'Até 20 códigos').optional(),
    procedimentos: procedimentos.optional(),
  }),
);
export type ValidarRegistroEntrada = z.infer<typeof validarRegistroSchema>;

/** PATCH /atendimento/preceptoria/lotacoes/:id (AlterarPreceptoria). */
export const alterarPreceptoriaSchema = z
  .object({
    preceptor: z.boolean({ message: 'Preceptor: sim ou não' }).optional(),
    preceptorPadraoId: uuid('Escolha o preceptor padrão').nullable().optional(),
  })
  .refine((b) => b.preceptor !== undefined || b.preceptorPadraoId !== undefined, { message: 'Informe o que muda: preceptor ou preceptor padrão', path: ['preceptor'] });
export type AlterarPreceptoriaEntrada = z.infer<typeof alterarPreceptoriaSchema>;
