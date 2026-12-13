import {
  aplicarFormulario,
  avisoDasColunasNoPdf,
  CATALOGO_RELATORIOS,
  colunasDoResultado,
  colunasNoPdf,
  cortarTextoPdf,
  larguraSemColisaoPdf,
  layoutPadrao,
  medirTextoPdf,
  normalizarEspecificacao,
  PAGINA_PDF,
  RELATORIOS_FIXOS,
  textoWinAnsi,
  valoresIniciaisFormulario,
  type ColunasNoPdf,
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
    const primeiras = (n: number) =>
      colunasNoPdf(
        especificacao(
          'referencias',
          CATALOGO_RELATORIOS.find((f) => f.chave === 'referencias')!
            .campos.slice(0, n)
            .map((c) => c.chave),
        ),
      )!;
    // 15 colunas dos encaminhamentos: no construtor, os valores de texto ficam inteiros ou legíveis, e quem cede são os
    // títulos (cortados na segunda linha).
    const quinze = primeiras(15);
    expect(quinze).toMatchObject({ situacao: 'titulos_cortados', minimas: 'do_valor' });
    expect(quinze.colunas.some((c) => c.espremida || c.valoresIguais)).toBe(false);
    // 17 e 18 colunas: o valor sem colisão de todas as colunas não cabe, e cedem só as que pedem mais largura para ele (a
    // especialidade e, com 18, também o protocolo): o texto delas sai cortado e pode sair igual, e os outros textos ficam
    // legíveis. Antes da reverificação 2, a página inteira caía na divisão só com os títulos, e onze colunas ficavam
    // estreitas.
    for (const [n, cederam] of [
      [17, ['especialidade']],
      [18, ['protocolo', 'especialidade']],
    ] as const) {
      const r = primeiras(n);
      expect(r, `${n} colunas`).toMatchObject({ situacao: 'valores_iguais', minimas: 'do_valor' });
      expect(
        r.colunas.filter((c) => c.valoresIguais).map((c) => c.chave),
        `${n} colunas`,
      ).toEqual(cederam);
      expect(
        r.colunas.some((c) => c.espremida),
        `${n} colunas`,
      ).toBe(false);
    }
    // 19 colunas: nem os valores legíveis cabem, e os textos livres ficam estreitos (as enumerações curtas, como a via, não).
    const dezenove = primeiras(19);
    expect(dezenove.situacao).toBe('espremidas');
    const estreitas = dezenove.colunas.filter((c) => c.espremida);
    expect(estreitas.length).toBeGreaterThan(0);
    expect(estreitas.every((c) => c.textoLivre)).toBe(true);
    expect(dezenove.colunas.find((c) => c.chave === 'via')!.espremida).toBe(false);
    expect(avisoDasColunasNoPdf(dezenove)).toMatch(
      /^No PDF, .+ (fica estreita|ficam estreitas): o texto sai cortado em poucas letras\.( O de .+ também sai cortado, e valores diferentes podem sair iguais\.)? Tire colunas ou exporte em XLSX ou CSV\.$/,
    );
    if (estreitas.length > 4) expect(avisoDasColunasNoPdf(dezenove)).toContain(`e mais ${estreitas.length - 4}`);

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

describe('o valor de texto no PDF do construtor: inteiro quando cabe, nunca igual a outro sem aviso', () => {
  /** O texto da célula como o PDF da API imprime (`cortarTextoPdf` com a medida do pdf-lib). */
  const naCelula = (texto: string, largura: number) => cortarTextoPdf(texto, largura - 2 * PAGINA_PDF.espacoCelula, (t) => pdfLib(t, 'regular', PAGINA_PDF.corpo));
  const campo = (fonte: string, chave: string) => CATALOGO_RELATORIOS.find((f) => f.chave === fonte)!.campos.find((c) => c.chave === chave)!;
  const rotulos = (fonte: string, chave: string) => campo(fonte, chave).valores!.map((v) => v.rotulo);
  const coluna = (pdf: ColunasNoPdf, chave: string) => pdf.colunas.find((c) => c.chave === chave)!;
  const PESSOAS = ['codigo', 'nome', 'cpf', 'cns', 'data_nascimento', 'sexo'];
  const ENCAMINHAMENTOS = ['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'agendado_para'];
  const PROTOCOLOS = Array.from({ length: 13 }, (_, i) => `ENC-2026-${String(i + 1).padStart(6, '0')}`);

  it('Pessoas com as 6 colunas padrão e a escolaridade (e o município): as escolaridades não saem iguais, e as de até um quarto da página saem inteiras', () => {
    const escolaridades = rotulos('pessoas', 'escolaridade');
    expect(escolaridades).toContain('Ensino fundamental EJA, séries iniciais');
    for (const extra of [['escolaridade'], ['escolaridade', 'municipio'], ['nome_mae', 'escolaridade', 'municipio']]) {
      const pdf = colunasNoPdf(especificacao('pessoas', [...PESSOAS, ...extra]), { medir: pdfLib })!;
      const esc = coluna(pdf, 'escolaridade');
      const textos = escolaridades.map((r) => naCelula(r, esc.largura));
      expect(new Set(textos).size, extra.join('+')).toBe(escolaridades.length);
      // Inteiras: todas menos a "Superior, aperfeiçoamento, especialização, mestrado, doutorado", maior que o teto.
      expect(
        textos.filter((t, i) => t !== escolaridades[i]),
        extra.join('+'),
      ).toEqual(['Superior, aperfeiçoamento, especialização, mestr…']);
      expect(pdf.situacao, extra.join('+')).toBe('cabem');
      expect(avisoDasColunasNoPdf(pdf)).toBeNull();
    }
  });

  it('Encaminhamentos com as 8 colunas padrão e mais 2 a 5: o protocolo sai inteiro, e a situação também', () => {
    const extras = ['unidade_solicitante', 'profissional_solicitante', 'paciente_cpf', 'unidade_destino', 'cbo_solicitante'];
    const situacoes = rotulos('referencias', 'situacao');
    for (let n = 0; n <= extras.length; n++) {
      const pdf = colunasNoPdf(especificacao('referencias', [...ENCAMINHAMENTOS, ...extras.slice(0, n)]), { medir: pdfLib })!;
      const nome = `${ENCAMINHAMENTOS.length + n} colunas`;
      expect(
        PROTOCOLOS.map((p) => naCelula(p, coluna(pdf, 'protocolo').largura)),
        nome,
      ).toEqual(PROTOCOLOS);
      expect(
        situacoes.map((r) => naCelula(r, coluna(pdf, 'situacao').largura)),
        nome,
      ).toEqual(situacoes);
      expect(pdf.situacao, nome).toBe('cabem');
    }
    // O protocolo da regulação também tem o maior valor no catálogo.
    expect(campo('encaminhamentos', 'protocolo').maiorValor).toBe('REG-0000-000000');
    expect(campo('referencias', 'protocolo').maiorValor).toBe('ENC-0000-000000');
  });

  it('Atendimentos com 13 colunas: "Aguardando" e "Aguardando o preceptor" (a situação na tela) não saem iguais', () => {
    const campos = ['data', 'hora', 'unidade', 'tipo', 'situacao', 'profissional', 'paciente', 'situacao_tela', 'academico', 'validado_por', 'revisao_preceptor', 'lancado_em', 'encerrado_por'];
    const pdf = colunasNoPdf(especificacao('atendimentos', campos), { medir: pdfLib })!;
    for (const chave of ['situacao_tela', 'revisao_preceptor', 'situacao', 'tipo']) {
      const lista = rotulos('atendimentos', chave);
      expect(new Set(lista.map((r) => naCelula(r, coluna(pdf, chave).largura))).size, chave).toBe(lista.length);
    }
    expect(pdf.situacao).toBe('cabem');
  });

  it('sem a largura do valor (o layout dos AG) ou sem espaço, o aviso nomeia a coluna em que valores diferentes saem iguais', () => {
    // O layout padrão sem `valorInteiro` divide a página só pelos pesos, como antes da correção: a escolaridade e o
    // protocolo saíam cortados sem aviso. Agora a conta marca as colunas e o construtor avisa.
    const semValorInteiro = (spec: EspecificacaoNormalizada): LayoutRelatorio => {
      const l = layoutPadrao(spec, '');
      return { ...l, detalhe: l.detalhe.modo === 'colunas' ? { modo: 'colunas', colunas: l.detalhe.colunas.map(({ valorInteiro: _, ...c }) => c) } : l.detalhe };
    };
    const pessoas = especificacao('pessoas', [...PESSOAS, 'escolaridade']);
    const comPesos = colunasNoPdf(pessoas, { layout: semValorInteiro(pessoas), medir: pdfLib })!;
    const esc = coluna(comPesos, 'escolaridade');
    expect(naCelula('Ensino fundamental EJA, séries iniciais', esc.largura)).toBe(naCelula('Ensino fundamental EJA, séries finais', esc.largura));
    expect(comPesos).toMatchObject({ situacao: 'valores_iguais' });
    expect(comPesos.colunas.filter((c) => c.valoresIguais).map((c) => c.chave)).toEqual(['escolaridade']);
    expect(avisoDasColunasNoPdf(comPesos)).toBe('No PDF, o texto de Escolaridade sai cortado, e valores diferentes podem sair iguais. Tire colunas ou exporte em XLSX ou CSV.');

    const dez = especificacao('referencias', [...ENCAMINHAMENTOS, 'unidade_solicitante', 'profissional_solicitante']);
    const protocolo = colunasNoPdf(dez, { layout: semValorInteiro(dez), medir: pdfLib })!;
    expect(new Set(PROTOCOLOS.map((p) => naCelula(p, coluna(protocolo, 'protocolo').largura))).size).toBe(1);
    expect(protocolo.colunas.filter((c) => c.valoresIguais).map((c) => c.titulo)).toEqual(['Protocolo']);
    expect(avisoDasColunasNoPdf(protocolo)).toBe('No PDF, o texto de Protocolo sai cortado, e valores diferentes podem sair iguais. Tire colunas ou exporte em XLSX ou CSV.');
  });

  it('em toda fonte, das colunas padrão a 24 colunas: o valor de enumeração ou o protocolo que sai igual a outro no PDF sempre tem aviso', () => {
    let conferidas = 0;
    for (const f of CATALOGO_RELATORIOS) {
      const todos = f.campos.map((c) => c.chave);
      const padrao = f.campos.filter((c) => c.padrao).map((c) => c.chave);
      const enums = f.campos.filter((c) => c.tipo === 'enumeracao' && (c.valores?.length ?? 0) > 1).map((c) => c.chave);
      const listas = [
        ...Array.from({ length: 19 }, (_, i) => todos.slice(0, 6 + i)),
        ...enums.map((e) => [...new Set([...padrao, e])]),
        ...enums.map((e) => [...new Set([...padrao, e, ...todos.filter((c) => !padrao.includes(c)).slice(0, 6)])]),
      ];
      for (const campos of listas) {
        const pdf = colunasNoPdf(especificacao(f.chave, campos), { medir: pdfLib })!;
        const aviso = avisoDasColunasNoPdf(pdf);
        for (const c of pdf.colunas) {
          const def = c.chave ? f.campos.find((x) => x.chave === c.chave) : undefined;
          if (!def) continue;
          const valores = def.tipo === 'enumeracao' ? (def.valores ?? []).map((v) => v.rotulo) : def.maiorValor ? [def.maiorValor] : [];
          if (!valores.length) continue;
          conferidas++;
          const iguais = def.maiorValor ? naCelula(def.maiorValor, c.largura) !== def.maiorValor : new Set(valores.map((v) => naCelula(v, c.largura))).size < new Set(valores).size;
          const nome = `${f.chave} (${campos.length} colunas): ${def.chave}`;
          expect(c.valoresIguais, nome).toBe(iguais);
          if (iguais) {
            expect(aviso, nome).not.toBeNull();
            expect(['valores_iguais', 'espremidas', 'colunas_demais'], nome).toContain(pdf.situacao);
          }
        }
      }
    }
    expect(conferidas).toBeGreaterThan(500);
  });

  it('os relatórios fixos não pedem a largura do valor: as colunas dos AG têm as larguras de antes da correção', () => {
    for (const def of RELATORIOS_FIXOS) {
      const colunas = [...(def.layout.detalhe.modo === 'colunas' ? def.layout.detalhe.colunas : []), ...def.layout.grupos.flatMap((g) => g.linha ?? [])];
      expect(
        colunas.some((c) => c.valorInteiro),
        def.id,
      ).toBe(false);
    }
    // As larguras (pontos) na orientação de cada AG, medidas antes da correção (o PDF dos AG, validado com o legado).
    const antes: Record<string, number[] | null> = {
      AG02: [58.53, 45.023, 135.068, 63.032, 27.014, 63.032, 135.068, 85.543, 157.58],
      AG03: [76.227, 228.68, 304.907, 45.736, 114.34],
      AG04: [65.378, 43.585, 163.444, 43.585, 43.844, 163.444],
      AG05: [57.503, 57.503, 287.516, 34.502, 86.255],
      AG07: [130.82, 130.82, 130.82, 130.82],
      AG08: [100.42, 117.157, 100.42, 83.684, 100.42, 125.526, 46.026, 96.236],
      AG09: null,
    };
    expect(Object.keys(antes).sort()).toEqual(RELATORIOS_FIXOS.map((d) => d.id).sort());
    for (const def of RELATORIOS_FIXOS) {
      const spec = normalizarEspecificacao(aplicarFormulario(def, valoresIniciaisFormulario(def, '2031-03-15')) as never);
      const larguras = colunasNoPdf(spec, { layout: def.layout, medir: pdfLib })?.colunas.map((c) => c.largura) ?? null;
      if (antes[def.id] === null) expect(larguras, def.id).toBeNull();
      else {
        expect(larguras, def.id).toHaveLength(antes[def.id]!.length);
        larguras!.forEach((l, i) => expect(l, `${def.id}, coluna ${i + 1}`).toBeCloseTo(antes[def.id]![i]!, 2));
      }
    }
  });

  it('cortarTextoPdf corta como o legado (o PDF da API usa a mesma função) e larguraSemColisaoPdf é a menor largura sem dois textos iguais', () => {
    const largura = (t: string) => pdfLib(t, 'regular', 8);
    expect(cortarTextoPdf('Agendado', 100, largura)).toBe('Agendado');
    expect(cortarTextoPdf('Ensino fundamental EJA, séries iniciais', largura('Ensino fundamental EJA…'), largura)).toBe('Ensino fundamental EJA…');
    expect(cortarTextoPdf('Ensino fundamental EJA, séries iniciais', 100, largura)).toBe('Ensino fundamental EJA,…');
    // O espaço antes das reticências sai ("Ensino fundamental…", não "Ensino fundamental …").
    expect(cortarTextoPdf('Ensino fundamental EJA', largura('Ensino fundamental …'), largura)).toBe('Ensino fundamental…');
    expect(cortarTextoPdf('Linha 1\nLinha 2', 200, largura)).toBe('Linha 1 Linha 2');
    expect(cortarTextoPdf('Agendado', 2, largura)).toBe('');
    expect(cortarTextoPdf('x'.repeat(20_000), 50, largura)).toMatch(/^x+…$/);
    const escolaridades = rotulos('pessoas', 'escolaridade');
    const semColisao = larguraSemColisaoPdf(escolaridades, pdfLib);
    expect(semColisao).toBe(larguraSemColisaoPdf(escolaridades));
    // A largura do texto, sem o espaço da célula (a coluna soma o espaço e a folga, como as outras mínimas).
    const textos = (max: number) => new Set(escolaridades.map((r) => cortarTextoPdf(r, max, largura)));
    expect(textos(semColisao).size).toBe(escolaridades.length);
    expect(textos(semColisao - 0.01).size).toBeLessThan(escolaridades.length);
    expect(naCelula('Ensino fundamental EJA, séries iniciais', semColisao + 2 * PAGINA_PDF.espacoCelula + PAGINA_PDF.folgaAmostra)).not.toBe(
      naCelula('Ensino fundamental EJA, séries finais', semColisao + 2 * PAGINA_PDF.espacoCelula + PAGINA_PDF.folgaAmostra),
    );
    expect(larguraSemColisaoPdf(['Brasileira'])).toBe(0);
    expect(larguraSemColisaoPdf(['Sim', 'Sim'])).toBe(0);
  });
});

describe('os tipos de vaga da instituição no PDF do construtor (a reverificação 2 da entrega 5)', () => {
  /** O texto da célula como o PDF da API imprime (`cortarTextoPdf` com a medida do pdf-lib). */
  const naCelula = (texto: string, largura: number) => cortarTextoPdf(texto, largura - 2 * PAGINA_PDF.espacoCelula, (t) => pdfLib(t, 'regular', PAGINA_PDF.corpo));
  // Tipos inventados de começo igual, como uma instituição cadastra pela agenda.
  const CONJUNTOS: Record<string, string[]> = {
    enfermagem: ['Fisioterapia - avaliação', 'Fisioterapia - sessão', 'Consulta de enfermagem', 'Consulta de enfermagem - puericultura', 'Consulta de enfermagem - pré-natal'],
    odontologia: ['Atendimento odontológico - urgência', 'Atendimento odontológico - eletivo'],
    retorno: ['Retorno pós-operatório - cirurgia geral', 'Retorno pós-operatório - ortopedia'],
    fisioterapia: ['Fisioterapia - avaliação', 'Fisioterapia - sessão'],
  };
  /** Os itens da lista de opções `tipos_vaga` (o que o construtor lê da API), com códigos inventados. */
  const opcoes = (rotulos: readonly string[]) => rotulos.map((rotulo, i) => ({ valor: `TIPO_TESTE_${i + 1}`, rotulo, detalhe: null }));
  /** As colunas do PDF da API: os tipos da instituição juntados aos valores da coluna do tipo de vaga (relatorios.service.ts). */
  const daApi = (spec: EspecificacaoNormalizada, tipos: readonly { valor: string; rotulo: string }[]) =>
    colunasDoResultado(spec).map((c) => (c.chave === 'tipo' ? { ...c, valores: [...(c.valores ?? []), ...tipos.map(({ valor, rotulo }) => ({ valor, rotulo }))] } : c));
  // As listas da reverificação 2: no construtor, sem os tipos da instituição, cabem (16) ou só cortam títulos (17).
  const DEZESSEIS = [
    'data_agendada',
    'hora_inicial',
    'situacao',
    'unidade_realizadora',
    'profissional',
    'paciente',
    'tipo',
    'canal_cancelamento',
    'atendimento_situacao',
    'protocolo_regulacao',
    'hora_final',
    'posicao',
    'falta_em',
    'paciente_faixa_etaria',
    'paciente_idade',
    'data_hora_agendada',
  ];
  const DEZESSETE = [
    'data_agendada',
    'hora_inicial',
    'situacao',
    'unidade_realizadora',
    'profissional',
    'paciente',
    'tipo',
    'cbo',
    'ficha',
    'chegada_em',
    'hora_final',
    'protocolo_regulacao',
    'unidade_solicitante_cnes',
    'paciente_uf',
    'remarcacao',
    'canal',
    'atendimento_codigo',
  ];

  it('Agendamentos com 16 e 17 colunas: a tela, com a lista de opções, conta o que o PDF da API conta, e só a coluna do tipo cede', () => {
    const tipos = opcoes(CONJUNTOS.enfermagem!);
    for (const campos of [DEZESSEIS, DEZESSETE]) {
      const spec = especificacao('agendamentos', campos);
      const nome = `${campos.length} colunas`;
      const api = colunasNoPdf(spec, { colunas: daApi(spec, tipos), medir: pdfLib })!;
      const tela = colunasNoPdf(spec, { cadastro: { tipos_vaga: tipos } })!;
      expect(tela, nome).toEqual(api);
      expect(api.situacao, nome).toBe('valores_iguais');
      expect(
        api.colunas.filter((c) => c.valoresIguais).map((c) => c.chave),
        nome,
      ).toEqual(['tipo']);
      expect(
        api.colunas.some((c) => c.espremida),
        nome,
      ).toBe(false);
      // A conta diz o que o PDF imprime: dois tipos diferentes saem iguais; o protocolo da regulação sai inteiro.
      const tipo = api.colunas.find((c) => c.chave === 'tipo')!;
      expect(new Set(tipos.map((t) => naCelula(t.rotulo, tipo.largura))).size, nome).toBeLessThan(tipos.length);
      expect(naCelula('REG-2026-000123', api.colunas.find((c) => c.chave === 'protocolo_regulacao')!.largura), nome).toBe('REG-2026-000123');
      expect(avisoDasColunasNoPdf(tela), nome).toBe('No PDF, o texto de Tipo de vaga sai cortado, e valores diferentes podem sair iguais. Tire colunas ou exporte em XLSX ou CSV.');
    }
    // A coluna do tipo cede sozinha: com 16 colunas, a página fica como sem os tipos da instituição.
    const spec = especificacao('agendamentos', DEZESSEIS);
    expect(colunasNoPdf(spec, { cadastro: { tipos_vaga: tipos } })!.colunas.map((c) => c.largura)).toEqual(colunasNoPdf(spec)!.colunas.map((c) => c.largura));
  });

  it('em especificações sorteadas de Agendamentos com o tipo de vaga: a tela conta o mesmo que o PDF da API, e o tipo que sai igual a outro sempre tem aviso', () => {
    const f = CATALOGO_RELATORIOS.find((x) => x.chave === 'agendamentos')!;
    const padrao = f.campos.filter((c) => c.padrao).map((c) => c.chave);
    const outros = f.campos.map((c) => c.chave).filter((c) => !padrao.includes(c) && c !== 'tipo');
    const doCatalogo = f.campos.find((c) => c.chave === 'tipo')!.valores!.map((v) => v.rotulo);
    let semente = 2026;
    const sorteio = () => (semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648;
    const embaralhar = (xs: readonly string[]) => {
      const a = [...xs];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(sorteio() * (i + 1));
        [a[i], a[j]] = [a[j]!, a[i]!];
      }
      return a;
    };
    let iguais = 0;
    for (const rotulos of Object.values(CONJUNTOS)) {
      const tipos = opcoes(rotulos);
      for (let k = 0; k < 60; k++) {
        const campos = [...padrao, 'tipo', ...embaralhar(outros).slice(0, Math.floor(sorteio() * 15))];
        const spec = especificacao('agendamentos', campos);
        const nome = `${rotulos[0]} (${campos.length} colunas): ${campos.join(', ')}`;
        const api = colunasNoPdf(spec, { colunas: daApi(spec, tipos), medir: pdfLib })!;
        const tela = colunasNoPdf(spec, { cadastro: { tipos_vaga: tipos } })!;
        expect(tela, nome).toEqual(api);
        const tipo = api.colunas.find((c) => c.chave === 'tipo')!;
        const todos = [...doCatalogo, ...rotulos];
        const saemIguais = new Set(todos.map((r) => naCelula(r, tipo.largura))).size < new Set(todos).size;
        expect(tipo.valoresIguais, nome).toBe(saemIguais);
        if (saemIguais) {
          iguais++;
          expect(avisoDasColunasNoPdf(tela), nome).not.toBeNull();
          expect(['valores_iguais', 'espremidas', 'colunas_demais'], nome).toContain(tela.situacao);
        }
      }
    }
    expect(iguais).toBeGreaterThan(20);
  });
});
