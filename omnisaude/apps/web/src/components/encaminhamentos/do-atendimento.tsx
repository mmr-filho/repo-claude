'use client';

import { RegulationPanel } from '@/components/clinical/regulation-panel';
import type { EncounterDetail } from '@/components/clinical/types';

/**
 * A aba Encaminhamentos do atendimento (Fase 1, entrega 3). Contrato entre as etapas (docs/ATENDIMENTO.md, §Telas): a
 * tela do atendimento (TELAS-ATENDIMENTO) usa este componente com estas propriedades; o conteúdo é da etapa
 * TELAS-FLUXOS (os encaminhamentos do atendimento, Encaminhar e, com a regulação no atendimento, a solicitação à
 * regulação). Até lá, mostra o painel da regulação de hoje.
 */
export interface EncaminhamentosDoAtendimentoProps {
  encounter: EncounterDetail;
  /** O CID do último registro (ou o principal), para pré-preencher. */
  cid: string | null;
  /** Avaliação e plano do último registro, para o motivo. */
  resumo: string | null;
  /** acoesDoAtendimento(...).encaminhar: falso esconde Encaminhar (o acadêmico, o atendimento fechado). */
  podeEncaminhar: boolean;
  /** Depois de encaminhar, cancelar ou marcar (o painel recarrega). */
  onChanged?: () => void;
}

export function EncaminhamentosDoAtendimento({ encounter, cid, resumo }: EncaminhamentosDoAtendimentoProps) {
  return <RegulationPanel encounter={encounter} cid={cid} resumo={resumo} />;
}
