import type { FonteRelatorio } from '@omnisaude/shared/relatorios';
import { AGENDAMENTOS_SQL } from './agendamentos';
import { ATENDIMENTOS_SQL } from './atendimentos';
import { CONFERENCIA_SQL } from './conferencia';
import { ENCAMINHAMENTOS_SQL } from './encaminhamentos';
import { PESSOAS_SQL } from './pessoas';
import { REFERENCIAS_SQL } from './referencias';
import { REMARCACOES_SQL } from './remarcacoes';
import type { FonteSql } from './tipos';
import { VAGAS_SQL } from './vagas';

export { colunasDoCampo, type CampoSql, type ContextoFrom, type DerivadoSql, type FonteSql } from './tipos';

/** O SQL fixo de cada fonte (um arquivo por fonte). */
export const CATALOGO_SQL: Readonly<Record<FonteRelatorio, FonteSql>> = {
  pessoas: PESSOAS_SQL,
  agendamentos: AGENDAMENTOS_SQL,
  remarcacoes: REMARCACOES_SQL,
  vagas: VAGAS_SQL,
  atendimentos: ATENDIMENTOS_SQL,
  referencias: REFERENCIAS_SQL,
  encaminhamentos: ENCAMINHAMENTOS_SQL,
  conferencia: CONFERENCIA_SQL,
};

/** As views dos relatórios: a lista de relações do validador (allowedRelations). O BI não as alcança (BI_RELATIONS não muda). */
export const RELACOES_RELATORIOS: readonly string[] = [...new Set(Object.values(CATALOGO_SQL).flatMap((f) => f.relacoes))].sort();
