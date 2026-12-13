import {
  aplicarFormulario,
  avisoDasColunasNoPdf,
  CATALOGO_RELATORIOS,
  colunasNoPdf,
  layoutPadrao,
  medirTextoPdf,
  normalizarEspecificacao,
  PAGINA_PDF,
  RELATORIOS_FIXOS,
  textoWinAnsi,
  valoresIniciaisFormulario,
  type EspecificacaoNormalizada,
  type LayoutRelatorio,
  type MedidaTextoPdf,
} from '@omnisaude/shared/relatorios';
import { PDFDocument, StandardFonts, type PDFFont } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { toWinAnsi } from '../src/modules/signatures/pdf';

/**
 * As colunas no PDF (entrega 5): a conta das larguras saiu do PDF da API para o shared (`colunasNoPdf`), com a medida do
 * texto do pdf-lib reproduzida sem o pdf-lib (`medirTextoPdf`: as larguras das letras e os pares de kerning da Helvetica
 * e da Helvetica-Bold), para o construtor avisar antes de exportar. O PDF da API passa a medida do próprio pdf-lib; as
 * duas dão o mesmo número, bit a bit, e a mesma conta.
 */
const PERIODO = { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' } as const;
/** Os 218 caracteres que a WinAnsi (a codificação das fontes padrão do PDF) imprime. */
const WIN_ANSI = [...new Set(Array.from({ length: 0x10000 }, (_, i) => textoWinAnsi(String.fromCharCode(i))).filter((t) => t.length === 1 && t !== '?' && t !== '\n'))].concat('?');

let regular: PDFFont;
let negrito: PDFFont;
let pdfLib: MedidaTextoPdf;

beforeAll(async () => {
  const doc = await PDFDocument.create();
  regular = await doc.embedFont(StandardFonts.Helvetica);
  negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  pdfLib = (texto, fonte, tamanho) => (fonte === 'negrito' ? negrito : regular).widthOfTextAtSize(texto, tamanho);
});

const especificacao = (fonte: string, campos: readonly string[], extra: object = {}): EspecificacaoNormalizada => {
  const f = CATALOGO_RELATORIOS.find((x) => x.chave === fonte)!;
  return normalizarEspecificacao({ v: 1, fonte, periodo: { ...PERIODO, campo: f.campoPeriodo }, colunas: campos.map((campo) => ({ campo })), ...extra } as never);
};
const casos = (): { nome: string; spec: EspecificacaoNormalizada; layout?: LayoutRelatorio }[] => [
  ...CATALOGO_RELATORIOS.flatMap((f) => {
    const todos = f.campos.map((c) => c.chave);
    return [
      {
        nome: `${f.chave}: padrão`,
        spec: especificacao(
          f.chave,
          todos.filter((c) => f.campos.find((x) => x.chave === c)!.padrao),
        ),
      },
      { nome: `${f.chave}: 10 primeiros`, spec: especificacao(f.chave, todos.slice(0, 10)) },
      { nome: `${f.chave}: 15 primeiros`, spec: especificacao(f.chave, todos.slice(0, 15)) },
      { nome: `${f.chave}: 40 primeiros`, spec: especificacao(f.chave, todos.slice(0, 40)) },
    ];
  }),
  ...RELATORIOS_FIXOS.flatMap((def) => {
    const spec = normalizarEspecificacao(aplicarFormulario(def, valoresIniciaisFormulario(def, '2031-03-15')) as never);
    return [
      { nome: def.id, spec, layout: def.layout },
      { nome: `${def.id} (outra orientação)`, spec, layout: { ...def.layout, orientacao: def.layout.orientacao === 'paisagem' ? ('retrato' as const) : ('paisagem' as const) } },
    ];
  }),
];

describe('medirTextoPdf: a medida do pdf-lib sem o pdf-lib', () => {
  it('cada caractere da WinAnsi e cada par (o kerning), nas duas fontes e em vários tamanhos, bit a bit', () => {
    expect(WIN_ANSI).toHaveLength(218);
    for (const fonte of ['regular', 'negrito'] as const)
      for (const tamanho of [8, 7, 9.5, 12]) {
        for (const a of WIN_ANSI) {
          expect(medirTextoPdf(a, fonte, tamanho), `${fonte} ${tamanho} ${a}`).toBe(pdfLib(a, fonte, tamanho));
          if (tamanho === 8) for (const b of WIN_ANSI) expect(medirTextoPdf(a + b, fonte, tamanho)).toBe(pdfLib(a + b, fonte, tamanho));
        }
      }
  });

  it('textos de relatório e textos sorteados (semente fixa), também com acento e o que a WinAnsi não tem (vira "?")', () => {
    let semente = 20261213;
    const sorteio = () => (semente = (semente * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const textos = [
      'Unidade realizadora',
      'Situação na tela',
      'Revisão do preceptor',
      'Não compareceu',
      'Agendamento cancelado',
      'Contrarreferência recebida',
      'Dias até a realização (dias)',
      'ENC-2027-000123',
      '13/12/2026 08:40',
      'AV. JOSÉ – “TESTE” • 1º ANDAR',
      'Ação 🙂 ✓ ∞',
      ...Array.from({ length: 300 }, () => Array.from({ length: 1 + Math.floor(sorteio() * 40) }, () => WIN_ANSI[Math.floor(sorteio() * WIN_ANSI.length)]).join('')),
    ];
    for (const fonte of ['regular', 'negrito'] as const)
      for (const t of textos) {
        const ansi = textoWinAnsi(t);
        expect(medirTextoPdf(ansi, fonte, 8), t).toBe(pdfLib(ansi, fonte, 8));
        // O caractere fora da tabela mede como o "?" que o PDF imprime no lugar dele.
        expect(medirTextoPdf(t, fonte, 8), t).toBe(pdfLib(ansi, fonte, 8));
      }
  });

  it('textoWinAnsi é a conversão do PDF da API (toWinAnsi), em todo caractere do plano básico e em textos compostos', () => {
    for (let i = 0; i < 0x10000; i++) {
      const ch = String.fromCharCode(i);
      expect(textoWinAnsi(ch), `U+${i.toString(16)}`).toBe(toWinAnsi(ch));
    }
    for (const t of ['João', 'linha 1\r\nlinha 2\rlinha 3', 'col\tuna', 'emoji 🙂 fora', 'São José – nº 12', '']) expect(textoWinAnsi(t)).toBe(toWinAnsi(t));
  });
});

describe('colunasNoPdf: a conta das colunas do PDF', () => {
  it('a medida do shared dá a mesma conta que a do pdf-lib (que o PDF da API usa) em todas as fontes e nos AG', () => {
    const lista = casos();
    expect(lista.length).toBeGreaterThan(40);
    for (const caso of lista) expect(colunasNoPdf(caso.spec, { layout: caso.layout }), caso.nome).toEqual(colunasNoPdf(caso.spec, { layout: caso.layout, medir: pdfLib }));
  });

  it('as colunas somam a largura útil da página; a paisagem com mais de 6 colunas', () => {
    for (const caso of casos()) {
      const r = colunasNoPdf(caso.spec, { layout: caso.layout });
      if (!r) continue;
      const util = (r.orientacao === 'paisagem' ? PAGINA_PDF.a4.maior : PAGINA_PDF.a4.menor) - 2 * PAGINA_PDF.margem;
      expect(r.util, caso.nome).toBe(util);
      expect(
        r.colunas.reduce((s, c) => s + c.largura, 0),
        caso.nome,
      ).toBeCloseTo(util, 6);
    }
    expect(colunasNoPdf(especificacao('atendimentos', ['data', 'hora', 'paciente', 'profissional', 'unidade', 'tipo']))!.orientacao).toBe('retrato');
    expect(colunasNoPdf(especificacao('atendimentos', ['data', 'hora', 'paciente', 'profissional', 'unidade', 'tipo', 'situacao']))!.orientacao).toBe('paisagem');
  });

  it('as colunas padrão de toda fonte e os sete AG cabem, sem aviso; o sintético sem grupo não sai em colunas', () => {
    for (const f of CATALOGO_RELATORIOS) {
      const r = colunasNoPdf(
        especificacao(
          f.chave,
          f.campos.filter((c) => c.padrao).map((c) => c.chave),
        ),
      )!;
      expect(r.situacao, f.chave).toBe('cabem');
      expect(avisoDasColunasNoPdf(r), f.chave).toBeNull();
    }
    for (const def of RELATORIOS_FIXOS) {
      const spec = normalizarEspecificacao(aplicarFormulario(def, valoresIniciaisFormulario(def, '2031-03-15')) as never);
      const r = colunasNoPdf(spec, { layout: def.layout });
      expect(r?.situacao ?? 'sem colunas', def.id).toBe(def.id === 'AG09' ? 'sem colunas' : 'cabem');
    }
    const semGrupo = normalizarEspecificacao({ v: 1, fonte: 'atendimentos', modo: 'sintetico', periodo: { ...PERIODO, campo: 'data' }, totalizadores: [{ id: 'n', funcao: 'contagem' }], totalGeral: true } as never);
    expect(colunasNoPdf(semGrupo)).toBeNull();
    expect(avisoDasColunasNoPdf(null)).toBeNull();
  });

  it('as situações e os avisos: título cortado, colunas estreitas e colunas demais', () => {
    // 15 colunas dos encaminhamentos: os textos livres ficam estreitos (as enumerações curtas, como a via, não).
    const quinze = colunasNoPdf(
      especificacao(
        'referencias',
        CATALOGO_RELATORIOS.find((f) => f.chave === 'referencias')!
          .campos.slice(0, 15)
          .map((c) => c.chave),
      ),
    )!;
    expect(quinze.situacao).toBe('espremidas');
    const estreitas = quinze.colunas.filter((c) => c.espremida);
    expect(estreitas.length).toBeGreaterThan(0);
    expect(estreitas.every((c) => c.textoLivre)).toBe(true);
    expect(quinze.colunas.find((c) => c.chave === 'via')!.espremida).toBe(false);
    expect(avisoDasColunasNoPdf(quinze)).toMatch(/^No PDF, .+ (fica estreita|ficam estreitas): o texto sai cortado em poucas letras\. Tire colunas ou exporte em XLSX ou CSV\.$/);
    if (estreitas.length > 4) expect(avisoDasColunasNoPdf(quinze)).toContain(`e mais ${estreitas.length - 4}`);

    // 40 colunas: nem as mínimas dos valores cabem.
    const quarenta = colunasNoPdf(
      especificacao(
        'agendamentos',
        CATALOGO_RELATORIOS.find((f) => f.chave === 'agendamentos')!
          .campos.slice(0, 40)
          .map((c) => c.chave),
      ),
    )!;
    expect(quarenta).toMatchObject({ situacao: 'colunas_demais', minimas: 'nenhuma' });
    expect(quarenta.colunas.some((c) => c.valorCortado)).toBe(true);
    expect(avisoDasColunasNoPdf(quarenta)).toBe('No PDF, as 40 colunas não cabem na página: as datas e os números também saem cortados. Tire colunas ou exporte em XLSX ou CSV.');

    // O título só sai cortado quando nem as mínimas com os títulos cabem: datas, números e sim ou não no retrato. O
    // título longo sozinho não corta (a coluna dele alarga para o título caber em duas linhas).
    const longo = 'Data e hora em que o encaminhamento foi registrado na unidade solicitante';
    const sozinho = colunasNoPdf(especificacao('referencias', ['encaminhado_em', 'protocolo', 'via', 'prioridade', 'situacao', 'agendado_para'], { colunas: [{ campo: 'encaminhado_em', rotulo: longo }] }));
    expect(sozinho).toMatchObject({ situacao: 'cabem', minimas: 'com_titulo' });
    const fixas = ['data', 'hora', 'inicio', 'fim', 'realizado_em', 'validado_em', 'lancado_em', 'data_passada', 'duracao_min', 'procedimentos', 'realizado', 'agendado'];
    const noRetrato = (n: number) => {
      const spec = especificacao('atendimentos', fixas.slice(0, n));
      return colunasNoPdf(spec, { layout: { ...layoutPadrao(spec, ''), orientacao: 'retrato' } })!;
    };
    expect(noRetrato(9)).toMatchObject({ situacao: 'cabem', minimas: 'com_titulo' });
    const cortado = noRetrato(10);
    expect(cortado).toMatchObject({ situacao: 'titulos_cortados', minimas: 'do_valor' });
    expect(cortado.colunas.filter((c) => c.tituloCortado).map((c) => c.titulo)).toEqual(['Lançado com data passada', 'Duração (min)', 'Procedimentos registrados']);
    expect(cortado.colunas.some((c) => c.valorCortado || c.espremida)).toBe(false);
    expect(avisoDasColunasNoPdf(cortado)).toBe('No PDF, os títulos de Lançado com data passada, Duração (min) e Procedimentos registrados saem cortados.');
    expect(avisoDasColunasNoPdf({ ...cortado, colunas: cortado.colunas.map((c) => ({ ...c, tituloCortado: c.titulo === 'Duração (min)' })) })).toBe('No PDF, o título de Duração (min) sai cortado.');
    expect(noRetrato(12)).toMatchObject({ situacao: 'colunas_demais', minimas: 'nenhuma' });
  });

  it('o título leva a unidade do número, como no PDF ("Dias até a realização (dias)")', () => {
    const r = colunasNoPdf(especificacao('referencias', ['protocolo', 'dias_ate_realizacao']))!;
    expect(r.colunas.map((c) => [c.chave, c.titulo])).toEqual([
      ['protocolo', 'Protocolo'],
      ['dias_ate_realizacao', 'Dias até a realização (dias)'],
    ]);
  });
});
