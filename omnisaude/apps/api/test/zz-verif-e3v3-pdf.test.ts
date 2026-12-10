import { CATALOGO_RELATORIOS, colunasDoResultado, layoutPadrao, normalizarEspecificacao, totalizadoresDoResultado, type EspecificacaoNormalizada, type ValorCelula } from '@omnisaude/shared/relatorios';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { DadosExportacao } from '../src/modules/relatorios/exportacao/tipos';
import { EscritorPdf } from '../src/modules/relatorios/exportacao/pdf';
import type { GrupoMontado } from '../src/modules/relatorios/resultado';

/**
 * Verificação e3v3 (achados do PDF), direto no escritor, sem banco (dados sintéticos):
 * - docs/RELATORIOS.md ("PDF"): o cabeçalho do grupo é "repetido com '(continuação)' quando o grupo passa de página".
 *   O subtotal do grupo de dentro que cai na página seguinte sai sem o cabeçalho do grupo, logo abaixo da continuação
 *   do grupo de fora (como se fosse dele): `fechar()` tira o grupo da pilha antes de imprimir o rodapé.
 * - Com muitas colunas (paisagem), a hora (peso 1) não cabe e sai cortada ("08…"): 08:20 e 08:40 ficam iguais.
 * - Na fonte nova Remarcações, já com as 9 colunas padrão (paisagem), a data e hora (peso 2 em `layoutPadrao`) não cabe:
 *   "10/03/2031 07…" no lugar de 07:00 e de 07:40 (as duas iguais), na anterior, na nova e na do reagendamento.
 */

const dadosDoPdf = (spec: EspecificacaoNormalizada, titulo: string): DadosExportacao => ({
  instituicao: 'Instituição Sintética E3V3',
  titulo,
  spec,
  colunas: colunasDoResultado(spec),
  totalizadores: totalizadoresDoResultado(spec),
  layout: layoutPadrao(spec, titulo),
  filtrosDescritos: ['Data agendada: 01/03/2031 a 31/03/2031'],
  escopo: 'Rede',
  geradoEm: '10/12/2026 02:50',
  usuario: 'Pessoa Sintética Verificadora',
});

/** Os textos de cada página, na ordem em que foram desenhados (Helvetica do pdf-lib: hexadecimal, WinAnsi). */
async function textosPorPagina(pdf: Buffer): Promise<string[][]> {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map((p) => {
    const conteudo = p.node.Contents();
    const fluxos = (conteudo instanceof PDFArray ? conteudo.asArray().map((r) => doc.context.lookup(r)) : [conteudo]) as PDFStream[];
    const textos: string[] = [];
    for (const f of fluxos) {
      const bytes = f instanceof PDFRawStream ? decodePDFRawStream(f).decode() : new Uint8Array();
      for (const m of Buffer.from(bytes)
        .toString('latin1')
        .matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g))
        textos.push(Buffer.from(m[1]!, 'hex').toString('latin1'));
    }
    return textos;
  });
}

const UNIDADE = 'UBS Sintética Solicitante';
const SPEC_GRUPOS = normalizarEspecificacao({
  v: 1,
  fonte: 'agendamentos',
  colunas: [{ campo: 'data_agendada' }, { campo: 'paciente' }],
  periodo: { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' },
  agrupamentos: [{ campo: 'unidade_solicitante' }, { campo: 'data_agendada', granularidade: 'dia' }],
  totalizadores: [{ id: 'q', funcao: 'contagem' }],
  subtotais: true,
  totalGeral: true,
  ordenacao: [{ campo: 'paciente' }],
} as never);

/** PDF de uma unidade solicitante com um grupo por dia (`porDia[i]` agendamentos no dia 1 + i de março de 2031). */
async function pdfPorDia(porDia: number[]): Promise<string[][]> {
  const total = porDia.reduce((s, n) => s + n, 0);
  const pai = { inicio: 0, fim: total };
  const grupos: GrupoMontado[] = [{ nivel: 1, valores: { unidade_solicitante: UNIDADE }, inicio: 0, linhas: total, totais: { q: total }, caminho: UNIDADE, pai }];
  const linhas: Record<string, ValorCelula>[] = [];
  porDia.forEach((n, i) => {
    const dia = `2031-03-${String(i + 1).padStart(2, '0')}`;
    grupos.push({ nivel: 2, valores: { unidade_solicitante: UNIDADE, 'data_agendada:dia': dia }, inicio: linhas.length, linhas: n, totais: { q: n }, caminho: `${UNIDADE}|${dia}`, pai });
    for (let k = 0; k < n; k++) linhas.push({ data_agendada: dia, paciente: `Pessoa Sintética ${linhas.length + 1}` });
  });
  const escritor = new EscritorPdf(dadosDoPdf(SPEC_GRUPOS, 'Agendamentos por solicitante e dia'));
  await escritor.inicio({ totalLinhas: total, grupos, totalGeral: { q: total } });
  escritor.linhas(linhas);
  return textosPorPagina(await escritor.arquivo());
}

describe('e3v3: PDF do relatório', () => {
  it('o subtotal do dia que passa para a página seguinte sai com o cabeçalho do dia (continuação)', async () => {
    // Quantas linhas cabem na 1ª página, com o cabeçalho da unidade e o do dia.
    const cabem = (await pdfPorDia([200]))[0]!.filter((t) => t.startsWith('Pessoa Sintética')).length;
    expect(cabem).toBeGreaterThan(20);
    // Um dia com exatamente essas linhas e outro dia: o subtotal do primeiro já não cabe na 1ª página.
    const paginas = await pdfPorDia([cabem, 1]);
    const cabecalhoDoDia = /^Data agendada: \d\d\/\d\d\/\d{4}( \(continuação\))?$/;
    const segunda = paginas[1]!;
    const subtotal = segunda.indexOf(`Quantidade: ${cabem}`);
    expect(subtotal, `o subtotal "Quantidade: ${cabem}" do dia 01/03/2031 cai na 2ª página`).toBeGreaterThan(-1);
    const antes = segunda.slice(0, subtotal);
    // Hoje a 2ª página tem "Unidade solicitante: … (continuação)" e logo o "Quantidade: <cabem>" do dia 01/03/2031.
    expect(
      antes.some((t) => cabecalhoDoDia.test(t)),
      `antes do subtotal do dia, a 2ª página só tem ${JSON.stringify(antes.slice(-2))}`,
    ).toBe(true);
  });

  it('com 14 colunas (paisagem), a hora sai inteira', async () => {
    const campos = [
      'data_agendada',
      'hora_inicial',
      'situacao',
      'unidade_realizadora',
      'profissional',
      'paciente',
      'tipo',
      'tipo_nome',
      'canal',
      'unidade_solicitante',
      'dia_semana',
      'canal_confirmacao',
      'canal_cancelamento',
      'motivo_cancelamento',
    ];
    const spec = normalizarEspecificacao({
      v: 1,
      fonte: 'agendamentos',
      colunas: campos.map((campo) => ({ campo })),
      periodo: { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' },
      ordenacao: [{ campo: 'hora_inicial' }],
    } as never);
    const dados = dadosDoPdf(spec, 'Agendamentos do mês');
    expect(dados.layout.orientacao).toBe('paisagem');
    const horas = ['08:20', '08:40', '13:00', '13:01'];
    const linhas = horas.map((hora, i) => ({
      data_agendada: '2031-03-10',
      hora_inicial: hora,
      situacao: 'AGENDADO',
      unidade_realizadora: 'UBS Sintética Realizadora',
      profissional: 'Profissional Sintético',
      paciente: `Pessoa Sintética ${i + 1}`,
      tipo: 'PRIMEIRA_CONSULTA',
      tipo_nome: 'Primeira consulta',
      canal: 'RECEPCAO',
      unidade_solicitante: 'UBS Sintética Solicitante',
      dia_semana: null,
      canal_confirmacao: null,
      canal_cancelamento: null,
      motivo_cancelamento: null,
    }));
    const escritor = new EscritorPdf(dados);
    await escritor.inicio({ totalLinhas: linhas.length, grupos: [], totalGeral: null });
    escritor.linhas(linhas);
    const textos = (await textosPorPagina(await escritor.arquivo())).flat();
    const filtro = textos.findIndex((t) => t.startsWith('Data agendada: 01/03/2031'));
    const titulos = textos.slice(filtro + 1, filtro + 1 + campos.length);
    expect
      .soft(
        titulos.filter((t) => t.startsWith('Canal')),
        'títulos das três colunas de canal',
      )
      .toEqual(['Canal da marcação', 'Canal da confirmação', 'Canal do cancelamento']);
    for (const hora of horas) expect.soft(textos, `a hora ${hora} no PDF (saiu ${JSON.stringify(textos.filter((t) => t.startsWith(hora.slice(0, 2))))})`).toContain(hora);
  });

  it('Remarcações com as colunas padrão (9, paisagem): a data e hora anterior e a nova saem inteiras', async () => {
    // As colunas padrão da fonte nova, como o construtor abre (Novo relatório > Remarcações).
    const fonte = CATALOGO_RELATORIOS.find((f) => f.chave === 'remarcacoes')!;
    const campos = fonte.campos.filter((c) => c.padrao).map((c) => c.chave);
    expect(campos).toEqual(['remarcado_em', 'data_hora_anterior', 'nova_data_hora', 'motivo', 'canal', 'remarcado_por', 'unidade_realizadora', 'profissional', 'paciente']);
    const spec = normalizarEspecificacao({ v: 1, fonte: 'remarcacoes', colunas: campos.map((campo) => ({ campo })), periodo: { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' } } as never);
    const dados = dadosDoPdf(spec, 'Remarcações do mês');
    expect(dados.layout.orientacao).toBe('paisagem');
    // Duas remarcações do mesmo dia, às 07:00 e às 07:40 (data e hora no fuso, como o compilador entrega).
    const linhas = [
      { anterior: '2031-03-10T07:00', nova: '2031-03-14T07:00' },
      { anterior: '2031-03-10T07:40', nova: '2031-03-14T07:20' },
    ].map((r, i) => ({
      remarcado_em: '2031-03-09T23:22',
      data_hora_anterior: r.anterior,
      nova_data_hora: r.nova,
      motivo: 'Motivo sintético',
      canal: 'RECEPCAO',
      remarcado_por: 'Recepção Sintética',
      unidade_realizadora: 'UBS Sintética Realizadora',
      profissional: 'Profissional Sintético',
      paciente: `Pessoa Sintética ${i + 1}`,
    }));
    const escritor = new EscritorPdf(dados);
    await escritor.inicio({ totalLinhas: linhas.length, grupos: [], totalGeral: null });
    escritor.linhas(linhas);
    const textos = (await textosPorPagina(await escritor.arquivo())).flat();
    for (const esperado of ['10/03/2031 07:00', '10/03/2031 07:40', '14/03/2031 07:00', '14/03/2031 07:20', '09/03/2031 23:22'])
      expect.soft(textos, `"${esperado}" no PDF (saiu ${JSON.stringify([...new Set(textos.filter((t) => t.startsWith(esperado.slice(0, 10))))])})`).toContain(esperado);
  });
});
