import { SetMetadata } from '@nestjs/common';

export const PERMITE_ACADEMICO_KEY = 'omni:permite-academico';

/**
 * A rota aceita o papel ACADEMICO (docs/ATENDIMENTO.md, seção 5). Sem o decorador, a guarda recusa o acadêmico em toda
 * rota que não é @Public (403 PROIBIDO), mesmo que o papel tenha a permissão: ele só acessa o atendimento que conduz, as
 * rotas da sessão (ROTAS_DA_SESSAO_DO_ACADEMICO) e os POPs. Nas rotas com o decorador, o serviço confere o atendimento
 * (encounters.academic_id = a sessão; fora dele, 403 ACADEMICO_FORA_DO_ATENDIMENTO).
 */
export const PermiteAcademico = () => SetMetadata(PERMITE_ACADEMICO_KEY, true);

export const MSG_ACADEMICO_FORA = 'O acadêmico só acessa o atendimento que conduz';
