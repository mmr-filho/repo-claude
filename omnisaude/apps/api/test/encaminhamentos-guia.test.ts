import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { cnsFromBase, completeCpf, ESPECIALIDADE_POR_CODIGO, linhasDaAssinatura } from '@omnisaude/shared';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { modeloDaGuia, type EncaminhamentoDaGuia } from '../src/modules/encaminhamentos/guia';
import { renderDocument, type DocumentModel } from '../src/modules/signatures/pdf';
import { textoDoPdf } from './helpers/relatorios';

/**
 * A guia de referência do encaminhamento externo (docs/ATENDIMENTO.md, seção 5.4): com o protocolo, os critérios
 * marcados, os exames que faltam e a pendência da prioridade, a assinatura e o rodapé (o número da guia e a orientação
 * de apresentá-la na regulação) ficam na mesma página do conteúdo; com mais texto, a assinatura, a faixa e o rodapé
 * passam juntos para a folha seguinte (PENDENCIAS-153, só na guia: os outros documentos saem como antes). Sem banco: o
 * modelo com uma consulta simulada e o renderDocument. Dados sintéticos (CPF e CNS com dígitos válidos, nomes
 * inventados).
 */
const db = {
  cid10: { findUnique: async () => ({ description: 'Doença renal hipertensiva com insuficiência renal' }) },
  user: { findUnique: async () => ({ name: 'Clara Inventada Teste', socialName: null, assignments: [{ active: true, cbo: '225125', council: 'CRM-TO 00000', role: 'MEDICO' }] }) },
} as never;

const MOTIVO =
  'Hipertensão de difícil controle com três anti-hipertensivos em dose plena, creatinina em elevação nos últimos seis meses e proteinúria em fita; ' +
  'edema de membros inferiores desde o mês passado, sem melhora com a redução do sal. Pede avaliação e conduta da nefrologia.';

/** O motivo com o tamanho pedido (em caracteres): MOTIVO repetido e cortado. */
function motivoCom(tamanho: number): string {
  let m = '';
  while (m.length < tamanho) m += `${MOTIVO} `;
  return m.slice(0, tamanho).trim();
}

function encaminhamento(codigo: string, criterios: number, motivo = MOTIVO): EncaminhamentoDaGuia {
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
    reason: motivo,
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

function modelo(codigo: string, criterios: number, motivo = MOTIVO) {
  return modeloDaGuia(db, encaminhamento(codigo, criterios, motivo), {
    fuso: 'America/Araguaina',
    agora: new Date('2026-12-12T15:05:00Z'),
    unidade: { name: 'Policlínica Municipal', cnes: '9000044', address: 'Rua Inventada, 100, Centro, Gurupi/TO' },
    quemImprime: { name: 'Recepção Inventada Teste', cpf: completeCpf('692500002') },
  });
}

async function guia(codigo: string, criterios: number) {
  return renderDocument(await modelo(codigo, criterios));
}

/** O conteúdo de cada folha (os operadores de desenho, com o texto em hexadecimal), descomprimido. */
async function conteudoDasFolhas(pdf: Buffer): Promise<string[]> {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map((folha) => {
    const c = folha.node.Contents();
    const fluxos = c instanceof PDFArray ? c.asArray().map((ref) => doc.context.lookup(ref)) : [c];
    return fluxos
      .map((f) => {
        if (!(f instanceof PDFRawStream)) throw new Error('Conteúdo da folha sem fluxo');
        const bytes = Buffer.from(f.contents);
        return (f.dict.get(PDFName.of('Filter')) === PDFName.of('FlateDecode') ? inflateSync(bytes) : bytes).toString('latin1');
      })
      .join('\n');
  });
}

/** O texto de uma folha, numa linha só (como textoDoPdf, mas só daquela folha). */
const textoDaFolha = (conteudo: string) =>
  [...conteudo.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)]
    .map((t) => Buffer.from(t[1]!, 'hex').toString('latin1'))
    .join(' ')
    .replace(/\s+/g, ' ');

const textosDasFolhas = async (pdf: Buffer) => (await conteudoDasFolhas(pdf)).map(textoDaFolha);
const sha256 = (s: string) => createHash('sha256').update(s, 'latin1').digest('hex');

/** O fim da guia: a assinatura (o traço, o nome e o carimbo), a faixa de sem assinatura digital e o rodapé. */
const FIM = ['_____', 'CRM-TO 00000 · CBO 225125', 'Assinatura e carimbo', 'DOCUMENTO SEM ASSINATURA DIGITAL', 'Emitido pelo sistema por', 'Guia de referência ENC-2026-000002'];

/** A guia com o fim inteiro na última folha e nada dele nas outras. */
function fimJunto(folhas: string[], rotulo: string) {
  for (const trecho of [...FIM, `Página ${folhas.length} de ${folhas.length}`]) expect(folhas.at(-1), `${rotulo}: ${trecho}`).toContain(trecho);
  for (const folha of folhas.slice(0, -1)) for (const trecho of FIM) expect(folha, `${rotulo}: ${trecho} fora da última folha`).not.toContain(trecho);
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
      // A guia de uma folha sai igual com e sem a opção de levar a assinatura com o rodapé.
      const m = await modelo(codigo, criterios);
      expect(await conteudoDasFolhas(await renderDocument({ ...m, assinaturaComORodape: false })), codigo).toEqual(await conteudoDasFolhas(pdf));
    }
  });

  it('a guia longa leva a assinatura, a faixa e o rodapé juntos para a folha seguinte; sem a opção, o fim se partia entre as folhas', async () => {
    // [especialidade, critérios, tamanho do motivo, o fim se partia no desenho de antes (sem a opção)]
    for (const [codigo, criterios, tamanho, partia] of [
      ['NEFROLOGIA', 2, 700, true],
      ['NEFROLOGIA', 2, 800, true],
      ['NEFROLOGIA', 2, 1000, true],
      ['NEFROLOGIA', 2, 1300, true],
      ['NEFROLOGIA', 2, 1400, true],
      ['NEFROLOGIA', 2, 2000, false],
      ['CARDIOLOGIA', 4, 600, true],
      ['CARDIOLOGIA', 4, 800, true],
      ['CARDIOLOGIA', 4, 2000, false],
    ] as const) {
      const rotulo = `${codigo} com ${tamanho}`;
      const m = await modelo(codigo, criterios, motivoCom(tamanho));
      expect(m.assinaturaComORodape, rotulo).toBe(true);
      const folhas = await textosDasFolhas(await renderDocument(m));
      expect(folhas, rotulo).toHaveLength(2);
      fimJunto(folhas, rotulo);
      expect(folhas[0], rotulo).toContain('Página 1 de 2');
      // O desenho de antes, com o mesmo modelo: o fim (ou parte dele) ficava na primeira folha.
      const antes = await textosDasFolhas(await renderDocument({ ...m, assinaturaComORodape: false }));
      expect(antes, rotulo).toHaveLength(2);
      expect(
        FIM.some((t) => antes[0]!.includes(t)),
        rotulo,
      ).toBe(partia);
    }
  });

  it('perto do limite da folha: o que cabe numa folha sai igual ao de antes; o que não cabe leva o fim inteiro para a folha seguinte', async () => {
    let umaFolha = 0;
    let duas = 0;
    for (const [codigo, criterios, de, ate] of [
      ['NEFROLOGIA', 2, 560, 1500],
      ['CARDIOLOGIA', 4, 360, 1200],
    ] as const) {
      for (let tamanho = de; tamanho <= ate; tamanho += 20) {
        const rotulo = `${codigo} com ${tamanho}`;
        const m = await modelo(codigo, criterios, motivoCom(tamanho));
        const [com, sem] = await Promise.all([renderDocument(m), renderDocument({ ...m, assinaturaComORodape: false })]);
        const [conteudoCom, conteudoSem] = await Promise.all([conteudoDasFolhas(com), conteudoDasFolhas(sem)]);
        if (conteudoSem.length === 1) {
          umaFolha++;
          expect(conteudoCom, rotulo).toEqual(conteudoSem);
        } else {
          duas++;
          expect(conteudoCom, rotulo).toHaveLength(conteudoSem.length);
          fimJunto(conteudoCom.map(textoDaFolha), rotulo);
        }
      }
    }
    // A varredura passa pelos dois lados do limite, nas duas especialidades.
    expect(umaFolha).toBeGreaterThanOrEqual(4);
    expect(duas).toBeGreaterThanOrEqual(40);
  });
});

/**
 * Os outros documentos (sem a opção) saem exatamente como antes da PENDENCIAS-153: o sha256 do conteúdo descomprimido
 * de cada folha, calculado com o renderDocument de antes da mudança (o do commit 330b8bf), para um documento não
 * compacto com mais de uma folha (uma receita longa), o mesmo com o campo da assinatura digital (o ramo da faixa
 * "ASSINADO DIGITALMENTE") e a guia longa desenhada sem a opção.
 */
describe('sem a opção, os documentos não mudam', () => {
  const RECEITA: DocumentModel = {
    title: 'Receituário de controle especial',
    unit: { name: 'Policlínica Municipal', cnes: '9000044', address: 'Rua Inventada, 100, Centro, Gurupi/TO' },
    patient: { name: 'Rosilda Inventada da Guia Teste', cpf: completeCpf('692500001'), cns: cnsFromBase('29250000001'), birthDate: new Date('1961-04-09') },
    professional: { name: 'Clara Inventada Teste', council: 'CRM-TO 00000', cbo: '225125', roleLabel: 'Médico' },
    issuedAt: new Date('2026-12-12T15:05:00Z'),
    timeZone: 'America/Araguaina',
    sections: [
      { heading: '1ª via: farmácia', paragraphs: [] },
      {
        heading: 'Medicamentos',
        paragraphs: Array.from(
          { length: 40 },
          (_, n) => `${n + 1}. Medicamento inventado ${n + 1} 10 mg, comprimido · tomar 1 comprimido de 8 em 8 horas por 7 dias, com água, depois das refeições · quantidade: 21 comprimidos`,
        ),
      },
      { heading: 'Identificação do comprador', paragraphs: ['Nome: ____________________________________________', 'Identidade: ______________ Órgão emissor: ________'] },
      { paragraphs: linhasDaAssinatura({ nome: 'Clara Inventada Teste', conselho: 'CRM-TO 00000', cbo: '225125' }) },
    ],
    footer: ['Documento emitido pelo OmniSaúde · prescrição de 12/12/2026 12:05', 'Confira a autenticidade na área de auditoria do sistema'],
    signer: { name: 'Clara Inventada Teste', cpf: completeCpf('692500003') },
  };
  const ASSINATURA = { reason: 'Assinatura do documento clínico', location: 'Policlínica Municipal', contactInfo: 'Clara Inventada Teste' };

  it('o sha256 de cada folha da receita longa (com e sem o campo da assinatura digital) e da guia longa sem a opção é o de antes da mudança', async () => {
    const hashes = async (pdf: Buffer) => (await conteudoDasFolhas(pdf)).map(sha256);
    const guiaLonga = await modelo('NEFROLOGIA', 2, motivoCom(1400));
    const atual = {
      receita: await hashes(await renderDocument(RECEITA)),
      receitaAssinada: await hashes(await renderDocument(RECEITA, ASSINATURA)),
      guiaSemAOpcao: await hashes(await renderDocument({ ...guiaLonga, assinaturaComORodape: false })),
    };
    expect(atual).toEqual(HASHES_DE_ANTES);
  });
});

/** Calculados com o renderDocument de antes da PENDENCIAS-153 (apps/api/src/modules/signatures/pdf.ts do commit 330b8bf). */
const HASHES_DE_ANTES = {
  receita: ['27cd20a63099a9584bc18511d53ee489ce31c740ad2433946d5941368b1d7073', '4138efcf74b999c04435e5a7416cd8574a5152e97554c77e935877ddae499bf8', 'a685ca87a9c63c1f2fa47eab1a0fda5b879d53c8994fdcfddb430fe4bb41427f'],
  receitaAssinada: [
    '31c3f97ba0d0160928bd531162af1cd15ff1d9363b3e5cdcf3cb3fd13390585e',
    '57dd0399260dd58a09bc09d8583e9a4be2caf8a162f792ed87c8db3262d9090f',
    '49898f07c0b59dc216077dcf3ae193674de7da2e0c5b2bf881b202a9d4c76a23',
  ],
  guiaSemAOpcao: ['7e34d767be162c31e70a2033aa8bdcebcb6582e2762377322678f0cd3edc2425', '00d90bf1a60c6a438dd7f0fa0c5288972436a6b922f3c5d8f30d9cc011eda1a9'],
};
