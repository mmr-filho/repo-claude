import { ACOES_ACOMPANHAMENTO, PAGINA_ENCAMINHAMENTOS, PRIORIDADES, SITUACOES_EXIBIDAS_ENCAMINHAMENTO, type AcaoAcompanhamento, type PrioridadeRegulacao, type SituacaoExibidaEncaminhamento } from '@omnisaude/shared';
import { z } from 'zod';
import { textoSemControle } from '../../core/zod';
import { dataCivil } from '../agenda/agenda.schemas';

/**
 * Esquemas das rotas dos encaminhamentos e do catálogo de destinos (docs/ATENDIMENTO.md, seção 5.2). O formato é
 * conferido aqui (400 VALIDACAO com o caminho do campo); as regras com as do pacote compartilhado (validarDestino,
 * validarEncaminhamento, validarAcompanhamento, validarMotivo), no serviço, com as mesmas mensagens da tela; o que depende
 * do banco também fica no serviço, com os códigos de ERROS_ATENDIMENTO.
 */

const uuid = (mensagem = 'Identificador inválido') => z.string({ message: mensagem }).uuid(mensagem);
/** Caractere de controle num texto de várias linhas (o motivo, a observação, as orientações): a tabulação e a quebra passam. */
const CONTROLE_NO_TEXTO = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
/** Caractere de controle numa linha (o nome, o local, o código externo). */
const CONTROLE_NA_LINHA = /[\u0000-\u001f\u007f-\u009f]/;
const MSG_CONTROLE = 'Texto com caractere inválido (de controle)';

/** Texto de várias linhas, opcional (null ou vazio viram null); o tamanho de cada campo é da regra ou do `max`. */
const textoLivre = (max: number, mensagem: string) =>
  z
    .string()
    .max(max, mensagem)
    .refine((s) => !CONTROLE_NO_TEXTO.test(s), MSG_CONTROLE)
    .nullish()
    .transform((v) => (v?.trim() ? v.trim() : null));
/** Texto de uma linha, opcional (null ou vazio viram null). */
const linha = (max: number, mensagem: string) =>
  z
    .string()
    .max(max, mensagem)
    .refine((s) => !CONTROLE_NA_LINHA.test(s), MSG_CONTROLE)
    .nullish()
    .transform((v) => (v?.trim() ? v.trim() : null));

const booleano = (campo: string) =>
  z
    .enum(['true', 'false'], { message: `${campo}: true ou false` })
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true'));

const via = z.enum(['INTERNO', 'EXTERNO'], { message: 'Via: INTERNO ou EXTERNO' });
const prioridades = Object.keys(PRIORIDADES) as PrioridadeRegulacao[];
/** As orientações do destino e a observação para quem recebe: até 2000 (o mesmo limite da tela). */
export const MAX_TEXTO_LIVRE = 2000;

// ─── Catálogo de destinos ─────────────────────────────────────────────────────

/** GET /encaminhamentos/destinos (FiltroDestinos). Sem filtro: os ativos; `ativos=false`: só os desativados. */
export const filtroDestinosSchema = z.object({
  ativos: booleano('Ativos'),
  via: via.optional(),
  texto: textoSemControle(100).optional(),
});
export type FiltroDestinosEntrada = z.infer<typeof filtroDestinosSchema>;

/** Os campos do destino (validarDestino, no serviço, dá as mensagens de cada um). */
const camposDoDestino = {
  nome: z
    .string({ message: 'Informe o nome do destino' })
    .max(200, 'Até 80 caracteres')
    .refine((s) => !CONTROLE_NA_LINHA.test(s), MSG_CONTROLE),
  tipo: z.enum(['ESPECIALIDADE', 'SERVICO'], { message: 'Escolha o tipo: especialidade ou serviço' }),
  via: z.enum(['INTERNO', 'EXTERNO'], { message: 'Escolha a via: interno ou externo' }),
  cbo: linha(20, 'CBO de 6 dígitos'),
  unidadeId: uuid('Unidade inválida')
    .nullish()
    .transform((v) => v ?? null),
  tipoVaga: linha(30, 'Tipo de vaga inválido'),
  protocolo: linha(30, 'Protocolo de encaminhamento desconhecido'),
  orientacoes: textoLivre(MAX_TEXTO_LIVRE, `Até ${MAX_TEXTO_LIVRE} caracteres`),
  ordem: z.number({ message: 'Ordem de 0 a 9999' }).optional(),
};

/** POST /encaminhamentos/destinos (NovoDestino). */
export const novoDestinoSchema = z.object({
  codigo: z
    .string({ message: 'Código em maiúsculas, sem acento nem espaço (até 30)' })
    .max(60, 'Código em maiúsculas, sem acento nem espaço (até 30)')
    .transform((s) => s.trim()),
  ...camposDoDestino,
});
export type NovoDestinoEntrada = z.infer<typeof novoDestinoSchema>;

/** PATCH /encaminhamentos/destinos/:id (AlterarDestino): o código não muda; `ativo` desativa ou reativa. */
export const alterarDestinoSchema = z.object({
  nome: camposDoDestino.nome.optional(),
  tipo: camposDoDestino.tipo.optional(),
  via: camposDoDestino.via.optional(),
  cbo: camposDoDestino.cbo.optional(),
  unidadeId: uuid('Unidade inválida').nullish(),
  tipoVaga: camposDoDestino.tipoVaga.optional(),
  protocolo: camposDoDestino.protocolo.optional(),
  orientacoes: camposDoDestino.orientacoes.optional(),
  ordem: camposDoDestino.ordem,
  ativo: z.boolean({ message: 'Ativo: true ou false' }).optional(),
});
export type AlterarDestinoEntrada = z.infer<typeof alterarDestinoSchema>;

/** GET /encaminhamentos/destinos/:id/vagas (FiltroVagasDoDestino). */
export const filtroVagasDoDestinoSchema = z.object({
  pacienteId: uuid('Pessoa inválida').optional(),
  aPartirDe: z
    .string()
    .refine((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isNaN(new Date(s).getTime()), 'Data ou instante inválido')
    .optional(),
  limite: z.coerce.number().int('Limite inteiro').min(1, 'Limite de 1 a 50').max(50, 'Limite de 1 a 50').optional().default(10),
});
export type FiltroVagasDoDestinoEntrada = z.infer<typeof filtroVagasDoDestinoSchema>;

// ─── Encaminhamentos ──────────────────────────────────────────────────────────

const vaga = z
  .object(
    {
      agendaId: uuid('Escolha um horário da lista (ou o próximo livre)'),
      inicio: z.string({ message: 'Horário inválido' }).refine((s) => !Number.isNaN(new Date(s).getTime()), 'Horário inválido'),
    },
    { message: 'Escolha um horário da lista (ou o próximo livre)' },
  )
  .nullish()
  .transform((v) => v ?? null);

/** POST /encaminhamentos (NovoEncaminhamento): o formato; validarEncaminhamento, no serviço, a regra. */
export const novoEncaminhamentoSchema = z.object({
  atendimentoId: uuid('Escolha o atendimento'),
  destinoId: z
    .string({ message: 'Escolha o destino' })
    .max(60, 'Escolha o destino')
    .transform((s) => s.trim()),
  motivo: z
    .string({ message: 'Escreva o motivo do encaminhamento (a justificativa clínica)' })
    .max(4000, 'Até 2000 caracteres')
    .refine((s) => !CONTROLE_NO_TEXTO.test(s), MSG_CONTROLE),
  prioridade: z.string({ message: 'Escolha a prioridade' }).max(20, 'Escolha a prioridade'),
  cid: z
    .string()
    .max(10, 'CID inválido (letra e 2 ou 3 números, como J18 ou J189)')
    .nullish()
    .transform((v) => v?.trim() || null),
  criterios: z
    .array(z.string().max(60, 'Critério desconhecido para este protocolo'), { message: 'Critérios: lista de códigos' })
    .max(50, 'Critério desconhecido para este protocolo')
    .optional()
    .transform((v) => [...new Set(v ?? [])]),
  vaga,
  proximaVaga: z.boolean({ message: 'Próxima vaga: true ou false' }).optional(),
  observacao: textoLivre(MAX_TEXTO_LIVRE, `Até ${MAX_TEXTO_LIVRE} caracteres`),
});
export type NovoEncaminhamentoEntrada = z.infer<typeof novoEncaminhamentoSchema>;

/** POST /encaminhamentos/:id/agendar (AgendarEncaminhamento). */
export const agendarEncaminhamentoSchema = z.object({
  vaga,
  proximaVaga: z.boolean({ message: 'Próxima vaga: true ou false' }).optional(),
});
export type AgendarEncaminhamentoEntrada = z.infer<typeof agendarEncaminhamentoSchema>;

/** POST /encaminhamentos/:id/acompanhamento (RegistrarAcompanhamento): o formato; validarAcompanhamento, no serviço. */
export const acompanhamentoSchema = z.object({
  acao: z.enum(Object.keys(ACOES_ACOMPANHAMENTO) as [AcaoAcompanhamento, ...AcaoAcompanhamento[]], { message: 'Escolha o que registrar' }),
  em: z
    .string()
    .max(40, 'Data e hora inválidas')
    .nullish()
    .transform((v) => v?.trim() || null),
  local: linha(300, 'Até 300 caracteres'),
  codigoExterno: linha(100, 'Até 40 caracteres'),
  texto: textoLivre(4000, 'Até 2000 caracteres'),
});
export type AcompanhamentoEntrada = z.infer<typeof acompanhamentoSchema>;

/** POST /encaminhamentos/:id/cancelar (CancelarEncaminhamento): validarMotivo, no serviço. */
export const cancelarEncaminhamentoSchema = z.object({
  motivo: z
    .string({ message: 'Informe o motivo' })
    .max(2000, 'Até 500 caracteres')
    .refine((s) => !CONTROLE_NA_LINHA.test(s.trim()), MSG_CONTROLE),
});

const situacoesExibidas = Object.keys(SITUACOES_EXIBIDAS_ENCAMINHAMENTO) as SituacaoExibidaEncaminhamento[];

/**
 * GET /encaminhamentos (FiltroEncaminhamentos). Sem período: os últimos 30 dias; com pessoa, texto ou atendimento, sem
 * período. O período de mais de PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS é 422 PERIODO_LONGO, no serviço.
 */
export const filtroEncaminhamentosSchema = z
  .object({
    pacienteId: uuid('Pessoa inválida').optional(),
    atendimentoId: uuid('Atendimento inválido').optional(),
    texto: textoSemControle(100).optional(),
    de: dataCivil().optional(),
    ate: dataCivil().optional(),
    destinoId: uuid('Destino inválido').optional(),
    via: via.optional(),
    situacao: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(',').map((s) => s.trim().toUpperCase()) : undefined))
      .refine((v) => !v || v.every((s) => situacoesExibidas.includes(s as SituacaoExibidaEncaminhamento)), `Situação: ${situacoesExibidas.join(', ')}`)
      .transform((v) => v as SituacaoExibidaEncaminhamento[] | undefined),
    prioridade: z.enum(prioridades as [PrioridadeRegulacao, ...PrioridadeRegulacao[]], { message: `Prioridade: ${prioridades.join(', ')}` }).optional(),
    lado: z.enum(['ENVIADOS', 'RECEBIDOS'], { message: 'Lado: ENVIADOS ou RECEBIDOS' }).optional().default('ENVIADOS'),
    pagina: z.coerce.number().int('Página inteira').min(1, 'Página a partir de 1').optional().default(1),
    porPagina: z.coerce
      .number()
      .int('Itens por página inteiro')
      .min(1, `De 1 a ${PAGINA_ENCAMINHAMENTOS.maximo} por página`)
      .max(PAGINA_ENCAMINHAMENTOS.maximo, `De 1 a ${PAGINA_ENCAMINHAMENTOS.maximo} por página`)
      .optional()
      .default(PAGINA_ENCAMINHAMENTOS.padrao),
  })
  .refine((f) => !f.de || !f.ate || f.ate >= f.de, { message: 'A data final vem depois da inicial', path: ['ate'] });
export type FiltroEncaminhamentosEntrada = z.infer<typeof filtroEncaminhamentosSchema>;
