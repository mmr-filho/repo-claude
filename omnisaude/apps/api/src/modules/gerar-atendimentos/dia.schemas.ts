import { z } from 'zod';
import { dataCivil } from '../agenda/agenda.schemas';

/**
 * Esquemas das rotas de Gerar Atendimentos (docs/ATENDIMENTO.md, seção 5.2): o formato é conferido aqui (400 VALIDACAO
 * com o caminho do campo); as regras do lote e do dia que se fecha, no serviço, com as do pacote compartilhado
 * (conferirLoteDeChegadas, validarFechamento) e os códigos de ERROS_ATENDIMENTO.
 */

const uuid = (mensagem = 'Identificador inválido') => z.string({ message: mensagem }).uuid(mensagem);

/** GET /atendimento/dia (FiltroDia). Sem data: hoje. */
export const filtroDiaSchema = z.object({
  data: dataCivil().optional(),
  agendaId: uuid('Agenda inválida').optional(),
  profissionalId: uuid('Profissional inválido').optional(),
});
export type FiltroDiaEntrada = z.infer<typeof filtroDiaSchema>;

/**
 * POST /atendimento/dia/chegadas (ChegadaEmLote): só o formato de cada id. O lote vazio (400) e o grande (422
 * LOTE_GRANDE) são de conferirLoteDeChegadas, no serviço, depois de tirar as repetições.
 */
export const chegadaEmLoteSchema = z.object({
  agendamentoIds: z.array(uuid('Agendamento inválido'), { message: 'Escolha ao menos um agendado' }),
});
export type ChegadaEmLoteEntrada = z.infer<typeof chegadaEmLoteSchema>;

/** GET /atendimento/dia/fechamento (a prévia). Sem data: hoje. */
export const filtroFechamentoSchema = z.object({ data: dataCivil().optional() });

/** POST /atendimento/dia/fechamento (FecharDia): o dia vazio ou inválido é de validarFechamento (400, a mensagem da tela). */
export const fecharDiaSchema = z.object({
  data: z
    .string({ message: 'Informe o dia' })
    .max(10, 'Informe o dia')
    .optional()
    .transform((v) => v ?? ''),
});
export type FecharDiaEntrada = z.infer<typeof fecharDiaSchema>;
