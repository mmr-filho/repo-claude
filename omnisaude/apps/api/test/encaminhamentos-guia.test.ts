import { cnsFromBase, completeCpf, ESPECIALIDADE_POR_CODIGO } from '@omnisaude/shared';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { modeloDaGuia, type EncaminhamentoDaGuia } from '../src/modules/encaminhamentos/guia';
import { renderDocument } from '../src/modules/signatures/pdf';
import { textoDoPdf } from './helpers/relatorios';

/**
 * A guia de referência do encaminhamento externo numa folha (docs/ATENDIMENTO.md, seção 5.4): com o protocolo, os
 * critérios marcados, os exames que faltam e a pendência da prioridade, a assinatura e o rodapé (o número da guia e a
 * orientação de apresentá-la na regulação) ficam na mesma página do conteúdo. Sem banco: o modelo com uma consulta
 * simulada e o renderDocument. Dados sintéticos (CPF e CNS com dígitos válidos, nomes inventados).
 */
const db = {
  cid10: { findUnique: async () => ({ description: 'Doença renal hipertensiva com insuficiência renal' }) },
  user: { findUnique: async () => ({ name: 'Clara Inventada Teste', socialName: null, assignments: [{ active: true, cbo: '225125', council: 'CRM-TO 00000', role: 'MEDICO' }] }) },
} as never;

const MOTIVO =
  'Hipertensão de difícil controle com três anti-hipertensivos em dose plena, creatinina em elevação nos últimos seis meses e proteinúria em fita; ' +
  'edema de membros inferiores desde o mês passado, sem melhora com a redução do sal. Pede avaliação e conduta da nefrologia.';

function encaminhamento(codigo: string, criterios: number): EncaminhamentoDaGuia {
  const p = ESPECIALIDADE_POR_CODIGO[codigo]!;
  return {
    id: 'enc-guia',
    code: 2,
    protocol: 'ENC-2026-000002',
    createdAt: new Date('2026-12-12T15:00:00Z'),
    unitId: 'unidade',
    route: 'EXTERNO',
    status: 'EMITIDO',
    patientId: 'pessoa',
    destinationName: p.nome,
    cbo: '225109',
    priority: 'AMARELA',
    reason: MOTIVO,
    cid: 'I120',
    criteria: p.criterios.slice(0, criterios).map((c) => c.codigo),
    // Sem exame no sistema (o comum no começo): todos os exames do protocolo e a prioridade sem justificativa.
    protocolIssues: [...p.examesMinimos.map((e) => `Sem ${e.nome} nos últimos 12 meses`), 'Prioridade urgência sem justificativa'],
    requesterId: 'medica',
    requesterCbo: '225125',
    patient: {
      name: 'Rosilda Inventada da Guia Teste',
      socialName: null,
      cpf: completeCpf('692500001'),
      cns: cnsFromBase('29250000001'),
      birthDate: new Date('1961-04-09'),
      sex: 'F',
      motherName: 'Mae Inventada da Guia',
      phone: '63988773150',
      city: 'Gurupi',
      uf: 'TO',
    },
    destination: { protocol: codigo, instructions: 'Levar os exames dos últimos 12 meses e a lista dos remédios em uso.' },
  } as unknown as EncaminhamentoDaGuia;
}

async function guia(codigo: string, criterios: number) {
  const modelo = await modeloDaGuia(db, encaminhamento(codigo, criterios), {
    fuso: 'America/Araguaina',
    agora: new Date('2026-12-12T15:05:00Z'),
    unidade: { name: 'Policlínica Municipal', cnes: '9000044', address: 'Rua Inventada, 100, Centro, Gurupi/TO' },
    quemImprime: { name: 'Recepção Inventada Teste', cpf: completeCpf('692500002') },
  });
  return renderDocument(modelo);
}

describe('a guia de referência', () => {
  it('com o protocolo (critérios, os exames que faltam e a pendência da prioridade) cabe numa folha, com a assinatura e o rodapé', async () => {
    for (const [codigo, criterios] of [
      ['NEFROLOGIA', 2],
      ['CARDIOLOGIA', 4],
      ['ENDOCRINOLOGIA', 3],
    ] as const) {
      const pdf = await guia(codigo, criterios);
      expect((await PDFDocument.load(pdf)).getPageCount(), codigo).toBe(1);
      const txt = textoDoPdf(pdf).replace(/\s+/g, ' ');
      for (const trecho of [
        'Sexo: Feminino · Nome da mãe: Mae Inventada da Guia',
        'Telefone: (63) 98877-3150 · Município: Gurupi/TO',
        'CID-10 I12.0 · Doença renal hipertensiva com insuficiência renal',
        `Exames: ${ESPECIALIDADE_POR_CODIGO[codigo]!.examesMinimos[0]!.nome}`,
        `Pendências na emissão: Sem ${ESPECIALIDADE_POR_CODIGO[codigo]!.examesMinimos[0]!.nome} nos últimos 12 meses`,
        'Prioridade urgência sem justificativa.',
        'Assinatura e carimbo',
        'DOCUMENTO SEM ASSINATURA DIGITAL',
        'Guia de referência ENC-2026-000002 · encaminhamento nº 2 · apresente esta guia na regulação do município',
        'Página 1 de 1',
      ])
        expect(txt, `${codigo}: ${trecho}`).toContain(trecho);
    }
  });
});
