import type { EventoDoAgendamento } from '@omnisaude/shared';
import { describe, expect, it } from 'vitest';

/*
 * Verificação adversarial (e2v1): o histórico do agendamento (detalhesDoEvento) com os dados que a API grava no
 * REMARCADO (agendamentos.service.ts: `dados: { de: a.id, para: novo.id, novoInicio, novaAgendaId }`) e no REMANEJADO
 * (lotes.service.ts: `{ lote, de: a.id, para: novo.id, novoInicio }`). Ids inventados no formato da API.
 */

const r = await import('../src/components/agenda/agendamentos-regras');

describe('verificação e2v1: o de e para do histórico com o que a API grava', () => {
  it('REMARCADO gravado pela API: o histórico mostra os ids no lugar da data e da hora', () => {
    const ids = { anterior: '01a25b52-0000-7000-8000-00000000a001', novo: '01a25b52-0000-7000-8000-00000000a002', agenda: '01a25b52-0000-7000-8000-00000000a003' };
    const evento: EventoDoAgendamento = {
      id: 'e1',
      tipo: 'REMARCADO',
      rotulo: 'Remarcado',
      em: '2026-12-09T13:00:00.000Z',
      usuario: { id: 'us1', nome: 'Recepcionista Inventada' },
      papel: 'RECEPCAO',
      unidade: null,
      canal: 'TELEFONE',
      motivo: 'A pessoa pediu outro dia',
      dados: { de: ids.anterior, para: ids.novo, novoInicio: '2026-12-16T11:30:00.000Z', novaAgendaId: ids.agenda },
    };
    const linhas = r.detalhesDoEvento(evento, 'America/Sao_Paulo');
    console.log('[e2v1-historico-web]', JSON.stringify(linhas));
    // O esperado: a data e a hora de antes e as novas, como no teste da etapa (dados com `inicio`), e nenhum id na tela.
    expect(linhas.join(' | ')).not.toContain(ids.anterior);
    expect(linhas.join(' | ')).not.toContain(ids.novo);
  });
});
