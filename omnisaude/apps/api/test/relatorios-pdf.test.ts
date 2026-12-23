import {
  avisoDasColunasNoPdf,
  CATALOGO_RELATORIOS,
  colunasDoResultado,
  colunasNoPdf,
  layoutPadrao,
  normalizarEspecificacao,
  PAGINA_PDF,
  TETO_LINHAS_RELATORIO,
  totalizadoresDoResultado,
  type EspecificacaoNormalizada,
  type ValorCelula,
} from '@omnisaude/shared/relatorios';
import { decodePDFRawStream, PDFArray, PDFContentStream, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts, type PDFPage, type PDFStream } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { EscritorPdf } from '../src/modules/relatorios/exportacao/pdf';
import type { DadosExportacao } from '../src/modules/relatorios/exportacao/tipos';
import type { GrupoMontado } from '../src/modules/relatorios/resultado';
import { jpegSintetico, pngSintetico } from './helpers/imagens';

/**
 * O PDF do relatório (docs/RELATORIOS.md, "Exportação"), direto no escritor, sem banco (dados sintéticos, nomes
 * inventados): as colunas com o valor de formato fixo (data e hora, hora, número) nunca cortadas no layout padrão do
 * construtor, os títulos das colunas em até duas linhas, o subtotal do grupo que passa para a página seguinte com o
 * cabeçalho do grupo como continuação, a lista de filtros longa (no construtor, numa faixa antes da tabela da primeira
 * página, com os títulos das colunas logo acima das linhas; no relatório fixo, como antes) e o valor de texto do
 * construtor inteiro quando cabe (a enumeração e o protocolo nunca saem iguais a outro valor sem aviso).
 */

const PERIODO = { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' } as const;

const dadosDoPdf = (spec: EspecificacaoNormalizada, titulo: string): DadosExportacao => ({
  instituicao: 'Instituição Sintética dos Relatórios',
  titulo,
  spec,
  colunas: colunasDoResultado(spec),
  totalizadores: totalizadoresDoResultado(spec),
  layout: layoutPadrao(spec, titulo),
  filtrosDescritos: ['Período: 01/03/2031 a 31/03/2031'],
  escopo: 'Rede',
  geradoEm: '10/12/2026 08:00',
  usuario: 'Pessoa Sintética Gestora',
});

interface TextoNaPagina {
  x: number;
  y: number;
  texto: string;
}

/** Os operadores da página (os fluxos de conteúdo descomprimidos, em ordem), como texto latin1. */
function conteudoDaPagina(doc: PDFDocument, p: PDFPage): string {
  const conteudo = p.node.Contents();
  const fluxos = (conteudo instanceof PDFArray ? conteudo.asArray().map((r) => doc.context.lookup(r)) : [conteudo]) as PDFStream[];
  return fluxos.map((f) => Buffer.from(f instanceof PDFRawStream ? decodePDFRawStream(f).decode() : new Uint8Array()).toString('latin1')).join('\n');
}

/** Os textos de cada página, na ordem em que foram desenhados, com a posição (pdf-lib: "1 0 0 1 x y Tm" e "<hex> Tj", WinAnsi). */
async function textosPorPagina(pdf: Buffer): Promise<TextoNaPagina[][]> {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map((p) =>
    [...conteudoDaPagina(doc, p).matchAll(/(-?[\d.]+) (-?[\d.]+) Tm\s*<([0-9A-Fa-f]*)>\s*Tj/g)].map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      texto: Buffer.from(m[3]!, 'hex').toString('latin1').replace(/\x85/g, '…'),
    })),
  );
}

async function pdfDe(spec: EspecificacaoNormalizada, titulo: string, linhas: Record<string, ValorCelula>[]) {
  const escritor = new EscritorPdf(dadosDoPdf(spec, titulo));
  await escritor.inicio({ totalLinhas: linhas.length, grupos: [], totalGeral: null });
  await escritor.linhas(linhas);
  return textosPorPagina(await escritor.arquivo());
}

/**
 * Os títulos das colunas da 1ª página (entre os filtros do cabeçalho e o rodapé "Usuário"), com as linhas de cada um
 * juntadas: o escritor desenha coluna a coluna, alinhadas pelo topo, e cada título começa na linha de cima.
 */
function titulosDasColunas(pagina: TextoNaPagina[]): string[] {
  const inicio = pagina.findIndex((t) => t.texto.startsWith('Período: ')) + 1;
  const fim = pagina.findIndex((t) => t.texto.startsWith('Usuário: '));
  const textos = pagina.slice(inicio, fim);
  const topo = Math.max(...textos.map((t) => t.y));
  const titulos: string[][] = [];
  for (const t of textos) {
    if (Math.abs(t.y - topo) < 0.01) titulos.push([t.texto]);
    else titulos[titulos.length - 1]!.push(t.texto);
  }
  return titulos.map((linhas) => linhas.join(' '));
}

const especificacao = (fonte: string, campos: readonly string[]) => normalizarEspecificacao({ v: 1, fonte, colunas: campos.map((campo) => ({ campo })), periodo: PERIODO } as never);
const rotuloDoCampo = (fonte: string, campo: string) => CATALOGO_RELATORIOS.find((f) => f.chave === fonte)!.campos.find((c) => c.chave === campo)!.rotulo;

describe('relatórios: o PDF', () => {
  it('Remarcações com as colunas padrão (9, paisagem): a data e hora do reagendamento, a anterior e a nova saem inteiras, e os títulos também', async () => {
    // As colunas padrão da fonte, como o construtor abre (Novo relatório > Remarcações).
    const fonte = CATALOGO_RELATORIOS.find((f) => f.chave === 'remarcacoes')!;
    const campos = fonte.campos.filter((c) => c.padrao).map((c) => c.chave);
    expect(campos).toEqual(['remarcado_em', 'data_hora_anterior', 'nova_data_hora', 'motivo', 'canal', 'remarcado_por', 'unidade_realizadora', 'profissional', 'paciente']);
    const spec = especificacao('remarcacoes', campos);
    expect(layoutPadrao(spec, 'Remarcações').orientacao).toBe('paisagem');
    // Duas remarcações do mesmo dia, às 07:00 e às 07:40 (data e hora no fuso, como o compilador entrega).
    const linhas = [
      { anterior: '2031-03-10T07:00', nova: '2031-03-14T07:00' },
      { anterior: '2031-03-10T07:40', nova: '2031-03-14T07:20' },
    ].map((r, i) => ({
      remarcado_em: '2031-03-09T23:22',
      data_hora_anterior: r.anterior,
      nova_data_hora: r.nova,
      motivo: 'Motivo sintético da remarcação',
      canal: 'RECEPCAO',
      remarcado_por: 'Recepção Sintética',
      unidade_realizadora: 'UBS Sintética Realizadora',
      profissional: 'Profissional Sintético',
      paciente: `Pessoa Sintética ${i + 1}`,
    }));
    const [pagina] = await pdfDe(spec, 'Remarcações do mês', linhas);
    const textos = pagina!.map((t) => t.texto);
    for (const esperado of ['10/03/2031 07:00', '10/03/2031 07:40', '14/03/2031 07:00', '14/03/2031 07:20', '09/03/2031 23:22']) expect(textos).toContain(esperado);
    expect(textos.filter((t) => /^\d\d\/\d\d\/\d{4} \d\d…?$/.test(t))).toEqual([]);
    // Os títulos em até duas linhas, inteiros ("Data do" e "reagendamento").
    expect(titulosDasColunas(pagina!)).toEqual(campos.map((c) => rotuloDoCampo('remarcacoes', c)));
  });

  it('com 14 colunas (paisagem), a hora sai inteira e os títulos inteiros (em duas linhas) distinguem as três colunas de canal', async () => {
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
    const spec = especificacao('agendamentos', campos);
    expect(layoutPadrao(spec, 'Agendamentos').orientacao).toBe('paisagem');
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
      dia_semana: 1,
      canal_confirmacao: null,
      canal_cancelamento: null,
      motivo_cancelamento: null,
    }));
    const [pagina] = await pdfDe(spec, 'Agendamentos do mês', linhas);
    const textos = pagina!.map((t) => t.texto);
    for (const hora of horas) expect(textos).toContain(hora);
    expect(textos.filter((t) => t === '10/03/2031')).toHaveLength(4);
    const titulos = titulosDasColunas(pagina!);
    expect(titulos.filter((t) => t.startsWith('Canal'))).toEqual(['Canal da marcação', 'Canal da confirmação', 'Canal do cancelamento']);
    expect(titulos).toEqual(campos.map((c) => rotuloDoCampo('agendamentos', c)));
  });

  it('Vagas com 16 colunas: os números e as datas inteiros, e os títulos das colunas de vagas se distinguem', async () => {
    const campos = [
      'data',
      'dia_semana',
      'unidade',
      'agenda',
      'agenda_codigo',
      'profissional',
      'especialidade',
      'vagas',
      'vagas_fechadas',
      'cotas',
      'utilizadas',
      'encaixes',
      'restante',
      'dia_fechado',
      'vagas_reservadas',
      'origem',
    ];
    const spec = especificacao('vagas', campos);
    const linhas = [
      {
        data: '2031-03-10',
        dia_semana: 1,
        unidade: 'UBS Sintética Realizadora',
        agenda: 'Clínica geral manhã',
        agenda_codigo: '9001',
        profissional: 'Profissional Sintético',
        especialidade: '225125',
        vagas: 12345,
        vagas_fechadas: 0,
        cotas: 12345,
        utilizadas: 9876,
        encaixes: 2,
        restante: -1234,
        dia_fechado: false,
        vagas_reservadas: 3,
        origem: 'GRADE',
      },
    ];
    const [pagina] = await pdfDe(spec, 'Vagas do mês', linhas);
    const textos = pagina!.map((t) => t.texto);
    for (const esperado of ['10/03/2031', '12.345', '9.876', '-1.234', 'Não']) expect(textos).toContain(esperado);
    const titulos = titulosDasColunas(pagina!);
    expect(titulos.filter((t) => t.startsWith('Vagas'))).toEqual(['Vagas da grade', 'Vagas fechadas', 'Vagas reservadas']);
    expect(titulos).toEqual(campos.map((c) => rotuloDoCampo('vagas', c)));
  });

  it('em retrato (6 colunas), a data e hora também sai inteira', async () => {
    const spec = especificacao('agendamentos', ['data_hora_agendada', 'paciente', 'profissional', 'unidade_realizadora', 'agenda', 'unidade_solicitante']);
    expect(layoutPadrao(spec, 'Agendamentos').orientacao).toBe('retrato');
    const [pagina] = await pdfDe(spec, 'Agendamentos', [
      {
        data_hora_agendada: '2031-03-10T07:40',
        paciente: 'Pessoa Sintética de Nome Comprido Demais Para a Coluna',
        profissional: 'Profissional Sintético',
        unidade_realizadora: 'UBS Sintética Realizadora',
        agenda: 'Clínica geral manhã',
        unidade_solicitante: 'UBS Sintética Solicitante',
      },
    ]);
    expect(pagina!.map((t) => t.texto)).toContain('10/03/2031 07:40');
  });

  it('com colunas demais para as mínimas (40), valem os pesos: cada coluna com a sua parte da página, nada fora dela', async () => {
    const campos = CATALOGO_RELATORIOS.find((f) => f.chave === 'agendamentos')!
      .campos.map((c) => c.chave)
      .slice(0, 40);
    expect(campos).toHaveLength(40);
    const spec = especificacao('agendamentos', campos);
    const [pagina] = await pdfDe(spec, 'Agendamentos com todas as colunas', [{ data_agendada: '2031-03-10', hora_inicial: '07:40', paciente: 'Pessoa Sintética 1' }]);
    const titulos = pagina!.slice(
      pagina!.findIndex((t) => t.texto.startsWith('Período: ')) + 1,
      pagina!.findIndex((t) => t.texto.startsWith('Usuário: ')),
    );
    expect(titulos.length).toBeGreaterThanOrEqual(40);
    for (const t of pagina!) expect(t.x).toBeLessThan(841.89 - 36);
    expect(Number.isFinite(Math.max(...pagina!.map((t) => t.x)))).toBe(true);
  });

  describe('grupo que passa de página', () => {
    const UNIDADE = 'UBS Sintética Solicitante';
    const SPEC = normalizarEspecificacao({
      v: 1,
      fonte: 'agendamentos',
      colunas: [{ campo: 'data_agendada' }, { campo: 'paciente' }],
      periodo: PERIODO,
      agrupamentos: [{ campo: 'unidade_solicitante' }, { campo: 'data_agendada', granularidade: 'dia' }],
      totalizadores: [{ id: 'q', funcao: 'contagem' }],
      subtotais: true,
      totalGeral: true,
      ordenacao: [{ campo: 'paciente' }],
    } as never);

    /** Uma unidade solicitante com um grupo por dia (`porDia[i]` agendamentos no dia 1 + i de março de 2031). */
    async function pdfPorDia(porDia: number[]) {
      const total = porDia.reduce((s, n) => s + n, 0);
      const pai = { inicio: 0, fim: total };
      const grupos: GrupoMontado[] = [{ nivel: 1, valores: { unidade_solicitante: UNIDADE }, inicio: 0, linhas: total, totais: { q: total }, caminho: UNIDADE, pai }];
      const linhas: Record<string, ValorCelula>[] = [];
      porDia.forEach((n, i) => {
        const dia = `2031-03-${String(i + 1).padStart(2, '0')}`;
        grupos.push({ nivel: 2, valores: { unidade_solicitante: UNIDADE, 'data_agendada:dia': dia }, inicio: linhas.length, linhas: n, totais: { q: n }, caminho: `${UNIDADE}|${dia}`, pai });
        for (let k = 0; k < n; k++) linhas.push({ data_agendada: dia, paciente: `Pessoa Sintética ${linhas.length + 1}` });
      });
      const escritor = new EscritorPdf(dadosDoPdf(SPEC, 'Agendamentos por solicitante e dia'));
      await escritor.inicio({ totalLinhas: total, grupos, totalGeral: { q: total } });
      await escritor.linhas(linhas);
      return (await textosPorPagina(await escritor.arquivo())).map((p) => p.map((t) => t.texto));
    }

    it('o subtotal do dia que cai na página seguinte sai com o cabeçalho do dia (continuação)', async () => {
      // Quantas linhas cabem na 1ª página, com o cabeçalho da unidade e o do dia.
      const cabem = (await pdfPorDia([200]))[0]!.filter((t) => t.startsWith('Pessoa Sintética')).length;
      expect(cabem).toBeGreaterThan(20);
      // Um dia com exatamente essas linhas e outro dia: o subtotal do primeiro já não cabe na 1ª página.
      const paginas = await pdfPorDia([cabem, 1]);
      const segunda = paginas[1]!;
      const subtotal = segunda.indexOf(`Quantidade: ${cabem}`);
      expect(subtotal).toBeGreaterThan(-1);
      // Entre o rodapé da página ("Usuário") e o subtotal: a continuação da unidade e a do dia.
      const usuario = segunda.indexOf('Usuário: Pessoa Sintética Gestora');
      expect(segunda.slice(usuario + 1, subtotal)).toEqual([`Unidade solicitante: ${UNIDADE} (continuação)`, 'Data agendada: 01/03/2031 (continuação)']);
      // O dia seguinte abre depois do subtotal, e os totais da unidade e o geral fecham o relatório.
      expect(segunda.slice(subtotal + 1)).toEqual([
        'Data agendada: 02/03/2031',
        '02/03/2031',
        `Pessoa Sintética ${cabem + 1}`,
        'Quantidade: 1',
        `Quantidade: ${cabem + 1}`,
        'Total geral',
        `Quantidade: ${cabem + 1}`,
        'Página 2 de 2',
      ]);
    });
  });

  describe('a lista de filtros que não cabe nas duas linhas do cabeçalho', () => {
    const CAMPOS = ['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'agendado_para'];
    const TITULOS = CAMPOS.map((c) => rotuloDoCampo('referencias', c));
    const SPEC = especificacao('referencias', CAMPOS);
    const USUARIO = 'Usuário: Pessoa Sintética Gestora';
    const POUCOS = ['Período: 01/03/2031 a 31/03/2031', 'Via é Interno'];
    const LONGOS = [
      'Período: 01/03/2031 a 31/03/2031',
      'Unidade solicitante é UBS Sintética Norte, UBS Sintética Sul, UBS Sintética Leste, UPA Sintética ou Policlínica Sintética',
      'Situação é Aguardando vaga, Guia emitida, Agendado, Não compareceu ou Agendamento cancelado',
      'Prioridade é Emergência, Urgência ou Prioridade',
      'Destino contém "logia"',
      'Profissional solicitante é Ana Sintética Primeira, Bruno Sintético Segundo, Carla Sintética Terceira ou Davi Sintético Quarto',
    ];
    // A lista que passa de uma página (paisagem): cada filtro numa linha.
    const ENORME = Array.from({ length: 70 }, (_, i) => `Filtro sintético ${i + 1} é o valor sintético número ${i + 1}`);
    const LINHAS = Array.from({ length: 60 }, (_, i) => ({
      protocolo: `ENC-2031-${String(i + 1).padStart(6, '0')}`,
      encaminhado_em: '2031-03-10T08:00',
      destino: 'Cardiologia (Policlínica Sintética)',
      via: 'INTERNO',
      prioridade: 'VERDE',
      situacao: 'AGENDADO',
      paciente: `Pessoa Sintética ${i + 1}`,
      agendado_para: '2031-03-20T09:00',
    }));

    async function paginas(filtros: string[], fixo = false) {
      const escritor = new EscritorPdf({ ...dadosDoPdf(SPEC, 'Encaminhamentos do mês'), filtrosDescritos: filtros, ...(fixo ? { fixo } : {}) });
      await escritor.inicio({ totalLinhas: LINHAS.length, grupos: [], totalGeral: null });
      await escritor.linhas(LINHAS);
      return textosPorPagina(await escritor.arquivo());
    }
    /** Onde estão, na ordem do desenho da página, os títulos das colunas e a primeira linha (-1: não estão). */
    const posicoes = (pagina: TextoNaPagina[]) => {
      const textos = pagina.map((t) => t.texto);
      const titulos = textos.indexOf(TITULOS[0]!);
      const linha = textos.findIndex((t) => t.startsWith('ENC-2031-'));
      return { textos, titulos, linha, filtros: textos.indexOf('Filtros') };
    };
    /** Da base dos títulos até a primeira linha (a distância que a tabela tem em toda página). */
    const distancia = (pagina: TextoNaPagina[]) => {
      const { titulos, linha } = posicoes(pagina);
      return pagina[titulos]!.y - pagina[linha]!.y;
    };

    it('no construtor, a lista inteira sai numa faixa antes da tabela da 1ª página, com os títulos logo acima das linhas; as outras páginas não mudam', async () => {
      const [primeira, segunda] = await paginas(LONGOS);
      const p1 = posicoes(primeira!);
      // O cabeçalho avisa; a faixa "Filtros" vem logo abaixo dele, com a lista inteira, e depois a tabela.
      expect(p1.textos.find((t) => t.endsWith('(lista completa na 1ª página)'))).toBeDefined();
      expect(p1.textos.slice(p1.filtros + 1, p1.filtros + 1 + LONGOS.length)).toEqual(LONGOS);
      expect(p1.titulos).toBe(p1.filtros + 1 + LONGOS.length);
      expect(p1.textos.slice(p1.titulos, p1.titulos + TITULOS.length)).toEqual(TITULOS);
      expect(p1.linha).toBe(p1.titulos + TITULOS.length);
      expect(primeira![p1.titulos]!.y).toBeLessThan(primeira![p1.filtros + LONGOS.length]!.y);
      // Os títulos ficam logo acima das linhas, como nas outras páginas.
      expect(distancia(primeira!)).toBeCloseTo(distancia(segunda!), 5);
      // A 2ª página: o cabeçalho, os títulos, o rodapé e as linhas, sem a lista.
      const p2 = posicoes(segunda!);
      expect(p2.filtros).toBe(-1);
      expect(p2.textos.slice(p2.titulos + TITULOS.length, p2.linha)).toEqual([USUARIO]);
      // A faixa só troca de lugar com os títulos: cada página leva as linhas que levava (o relatório fixo segue como era).
      const linhasDe = (ps: TextoNaPagina[][]) => ps.map((p) => p.filter((t) => t.texto.startsWith('ENC-2031-')).length);
      const comoEra = linhasDe(await paginas(LONGOS, true));
      expect(linhasDe(await paginas(LONGOS))).toEqual(comoEra);
      expect(linhasDe(await paginas(POUCOS))[0]).toBeGreaterThan(comoEra[0]!);
    });

    it('a lista que passa de uma página segue na seguinte, ainda sem os títulos, que saem uma vez, logo antes das linhas', async () => {
      const ps = await paginas(ENORME);
      const [p1, p2] = ps.map(posicoes);
      expect(p1!.titulos).toBe(-1);
      expect(p1!.linha).toBe(-1);
      expect(p1!.filtros).toBeGreaterThan(-1);
      // A lista inteira, uma vez (o cabeçalho de cada página leva o começo dela, junto, numa linha).
      const lista = ps.flatMap((p) => p.map((t) => t.texto)).filter((t) => /^Filtro sintético \d+ é o valor sintético número \d+$/.test(t));
      expect(lista).toEqual(ENORME);
      expect(p2!.textos[p2!.titulos - 1]).toBe(ENORME.at(-1));
      expect(p2!.linha).toBe(p2!.titulos + TITULOS.length);
      expect(distancia(ps[1]!)).toBeCloseTo(distancia(ps[2]!), 5);
    });

    it('com poucos filtros e no relatório fixo, como antes: os títulos logo abaixo do cabeçalho (no fixo, a lista depois deles)', async () => {
      const [poucos] = await paginas(POUCOS);
      const p = posicoes(poucos!);
      expect(p.filtros).toBe(-1);
      expect(p.textos[p.titulos - 1]).toBe(POUCOS.join(' · '));
      expect(p.textos.slice(p.titulos + TITULOS.length, p.linha)).toEqual([USUARIO]);

      const [fixo] = await paginas(LONGOS, true);
      const f = posicoes(fixo!);
      expect(f.textos[f.titulos - 1]!.endsWith('(lista completa na 1ª página)')).toBe(true);
      expect(f.textos.slice(f.titulos + TITULOS.length, f.filtros)).toEqual([USUARIO]);
      expect(f.textos.slice(f.filtros + 1, f.linha)).toEqual(LONGOS);
    });
  });

  describe('o valor de texto que a tela mostra inteiro (a reverificação da entrega 5)', () => {
    const rotulos = (fonte: string, campo: string) =>
      new Map(
        CATALOGO_RELATORIOS.find((f) => f.chave === fonte)!
          .campos.find((c) => c.chave === campo)!
          .valores!.map((v) => [v.valor, v.rotulo]),
      );
    const ESCOLARIDADE = rotulos('pessoas', 'escolaridade');
    const PESSOAS = ['codigo', 'nome', 'cpf', 'cns', 'data_nascimento', 'sexo'];
    const pessoas = (campos: string[]) => normalizarEspecificacao({ v: 1, fonte: 'pessoas', colunas: campos.map((campo) => ({ campo })) } as never);
    // Pessoas inventadas, sem CPF nem CNS (as colunas ficam vazias).
    const pessoa = (i: number, escolaridade: string) => ({
      codigo: null,
      nome: `Pessoa Sintética ${i}`,
      cpf: null,
      cns: null,
      data_nascimento: `1970-01-${String(i + 1).padStart(2, '0')}`,
      sexo: i % 2 ? 'F' : 'M',
      escolaridade,
      municipio: 'Município Sintético',
    });
    const ENCAMINHAMENTOS = ['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'agendado_para'];
    const PROTOCOLOS = Array.from({ length: 13 }, (_, i) => `ENC-2026-${String(i + 1).padStart(6, '0')}`);
    const encaminhamentos = PROTOCOLOS.map((protocolo, i) => ({
      protocolo,
      encaminhado_em: '2026-12-01T08:00',
      destino: 'Cardiologia (Policlínica Sintética)',
      via: 'INTERNO',
      prioridade: 'VERDE',
      situacao: i % 2 ? 'CONTRARREFERENCIA' : 'AGENDAMENTO_CANCELADO',
      paciente: `Pessoa Sintética ${i + 1}`,
      agendado_para: '2026-12-10T09:00',
      unidade_solicitante: 'UBS Sintética Solicitante',
      profissional_solicitante: 'Profissional Sintético',
      paciente_cpf: null,
      unidade_destino: 'Policlínica Sintética',
      cbo_solicitante: '225142',
    }));

    it('Pessoas com as 6 colunas padrão e a escolaridade: "séries iniciais" e "séries finais" saem inteiras, e não iguais', async () => {
      const spec = pessoas([...PESSOAS, 'escolaridade']);
      const [pagina] = await pdfDe(spec, 'Pessoas', [pessoa(1, '08'), pessoa(2, '09')]);
      const textos = pagina!.map((t) => t.texto);
      expect(textos).toContain('Ensino fundamental EJA, séries iniciais');
      expect(textos).toContain('Ensino fundamental EJA, séries finais');
      expect(avisoDasColunasNoPdf(colunasNoPdf(spec))).toBeNull();
    });

    it('com o município (8 colunas), as seis escolaridades do ensino fundamental (04 a 09) saem inteiras', async () => {
      const codigos = ['04', '05', '06', '07', '08', '09'];
      const spec = pessoas([...PESSOAS, 'escolaridade', 'municipio']);
      const [pagina] = await pdfDe(
        spec,
        'Pessoas',
        codigos.map((c, i) => pessoa(i, c)),
      );
      expect(pagina!.map((t) => t.texto).filter((t) => t.startsWith('Ensino fundamental'))).toEqual(codigos.map((c) => ESCOLARIDADE.get(c)));
      expect(avisoDasColunasNoPdf(colunasNoPdf(spec))).toBeNull();
    });

    it('Encaminhamentos com as 8 colunas padrão e mais 2 a 5: os 13 protocolos e as situações saem inteiros', async () => {
      const extras = ['unidade_solicitante', 'profissional_solicitante', 'paciente_cpf', 'unidade_destino', 'cbo_solicitante'];
      const situacoes = rotulos('referencias', 'situacao');
      for (const n of [2, 5]) {
        const spec = especificacao('referencias', [...ENCAMINHAMENTOS, ...extras.slice(0, n)]);
        const [pagina] = await pdfDe(spec, 'Encaminhamentos', encaminhamentos);
        const textos = pagina!.map((t) => t.texto);
        expect(
          textos.filter((t) => t.startsWith('ENC-')),
          `${8 + n} colunas`,
        ).toEqual(PROTOCOLOS);
        expect(
          textos.filter((t) => t === situacoes.get('CONTRARREFERENCIA') || t === situacoes.get('AGENDAMENTO_CANCELADO')),
          `${8 + n} colunas`,
        ).toHaveLength(13);
        expect(avisoDasColunasNoPdf(colunasNoPdf(spec))).toBeNull();
      }
    });

    it('sem espaço nem para o valor sem colisão (18 colunas), o protocolo sai cortado no PDF, e o construtor avisa antes', async () => {
      const campos = CATALOGO_RELATORIOS.find((f) => f.chave === 'referencias')!
        .campos.slice(0, 18)
        .map((c) => c.chave);
      const spec = especificacao('referencias', campos);
      const [pagina] = await pdfDe(spec, 'Encaminhamentos', encaminhamentos);
      const protocolos = pagina!.map((t) => t.texto).filter((t) => t.startsWith('ENC'));
      expect(protocolos).toHaveLength(13);
      expect(new Set(protocolos).size).toBeLessThan(13);
      const pdf = colunasNoPdf(spec)!;
      expect(pdf.colunas.find((c) => c.chave === 'protocolo')).toMatchObject({ valoresIguais: true });
      expect(avisoDasColunasNoPdf(pdf)).toMatch(/Protocolo/);
    });
  });
});

describe('relatórios: o PDF grande (PENDENCIAS-178)', () => {
  const SPEC = especificacao('agendamentos', ['data_agendada', 'hora_inicial', 'paciente', 'situacao']);
  const linhas = (n: number, de = 0) => Array.from({ length: n }, (_, i) => ({ data_agendada: '2031-03-10', hora_inicial: '08:00', paciente: `Pessoa Sintética ${de + i + 1}`, situacao: 'AGENDADO' }));
  /** O escritor com um nível de grupo (`grupos`: os grupos do nível 1, cada um com `inicio` e `linhas`). */
  const comGrupos = (grupos: { inicio: number; linhas: number }[]) => {
    const spec = normalizarEspecificacao({ v: 1, fonte: 'agendamentos', colunas: SPEC.colunas, periodo: PERIODO, agrupamentos: [{ campo: 'unidade_solicitante' }] } as never);
    const montados: GrupoMontado[] = grupos.map((g, i) => {
      const caminho = `Unidade Sintética ${i + 1}`;
      return { nivel: 1, valores: { unidade_solicitante: caminho }, inicio: g.inicio, linhas: g.linhas, totais: {}, caminho, pai: { inicio: 0, fim: 0 } };
    });
    return { escritor: new EscritorPdf(dadosDoPdf(spec, 'Grupos sintéticos')), resumo: { totalLinhas: grupos.reduce((s, g) => s + g.linhas, 0), grupos: montados, totalGeral: null } };
  };
  /** As voltas que o laço de eventos deu enquanto `fn` rodava (um setImmediate atrás do outro). */
  async function voltasDoLaco(fn: () => Promise<unknown>): Promise<number> {
    let voltas = 0;
    let ativo = true;
    const girar = () => {
      if (!ativo) return;
      voltas++;
      setImmediate(girar);
    };
    setImmediate(girar);
    await fn();
    ativo = false;
    return voltas;
  }

  it('cada folha usa as três fontes com a chave fixa (o nome delas), não uma chave nova por texto', async () => {
    const escritor = new EscritorPdf(dadosDoPdf(SPEC, 'Agendamentos sintéticos'));
    await escritor.inicio({ totalLinhas: 300, grupos: [], totalGeral: null });
    await escritor.linhas(linhas(300));
    const doc = await PDFDocument.load(await escritor.arquivo());
    expect(doc.getPageCount()).toBeGreaterThan(3);
    for (const pagina of doc.getPages()) {
      const fontes = pagina.node.Resources()!.lookup(PDFName.of('Font'), PDFDict);
      expect(fontes.keys().map((k) => k.decodeText())).toEqual(['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique']);
    }
    // E o conteúdo só chama essas chaves ("/Helvetica-Bold 9 Tf"); com o drawText, seria uma chave por texto.
    const conteudo = Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1');
    expect(conteudo).not.toMatch(/\/Helvetica(-Bold|-Oblique)?-\d+/);
  });

  it('a folha pronta sai compactada: só a folha em desenho guarda os operadores do pdf-lib, e o texto de cada folha não muda', async () => {
    const escritor = new EscritorPdf(dadosDoPdf(SPEC, 'Agendamentos sintéticos'));
    await escritor.inicio({ totalLinhas: 400, grupos: [], totalGeral: null });
    await escritor.linhas(linhas(400));
    const doc = (escritor as unknown as { doc: PDFDocument }).doc;
    const objetos = doc.context.enumerateIndirectObjects().map(([, o]) => o);
    expect(doc.getPageCount()).toBeGreaterThan(5);
    expect(objetos.filter((o) => o instanceof PDFContentStream)).toHaveLength(1);
    expect(objetos.filter((o) => o instanceof PDFRawStream).length).toBeGreaterThanOrEqual(doc.getPageCount() - 1);
    // As linhas em ordem, todas, uma vez cada, folha a folha (o conteúdo compactado é o mesmo do desenho).
    const paginas = await textosPorPagina(await escritor.arquivo());
    const pessoas = paginas.flatMap((p) => p.map((t) => t.texto).filter((t) => t.startsWith('Pessoa Sintética ')));
    expect(pessoas).toEqual(linhas(400).map((l) => l.paciente));
    expect(paginas.map((p) => p.find((t) => t.texto.startsWith('Página '))?.texto)).toEqual(paginas.map((_, i) => `Página ${i + 1} de ${paginas.length}`));
  });

  it('a recusa pelo peso (TETO_PESO_PDF) usa o layout do relatório: o construtor com 40 colunas vai até 4.878 linhas', () => {
    const campos = CATALOGO_RELATORIOS.find((f) => f.chave === 'agendamentos')!
      .campos.slice(0, 40)
      .map((c) => c.chave);
    const escritor = new EscritorPdf(dadosDoPdf(especificacao('agendamentos', campos), 'Quarenta colunas'));
    expect(escritor.recusa({ totalLinhas: 4878, grupos: [], totalGeral: null })).toBeNull();
    expect(escritor.recusa({ totalLinhas: TETO_LINHAS_RELATORIO.pdf, grupos: [], totalGeral: null })).toEqual({ teto: 4878, motivo: 'peso' });
    expect(new EscritorPdf(dadosDoPdf(SPEC, 'Quatro colunas')).recusa({ totalLinhas: TETO_LINHAS_RELATORIO.pdf, grupos: [], totalGeral: null })).toBeNull();
  });

  it('o desenho cede a vez ao laço de eventos a cada 100 linhas, grupos ou folhas (os outros pedidos não ficam parados)', async () => {
    // Um lote de 1.000 linhas (o do cursor): dez vezes.
    const escritor = new EscritorPdf(dadosDoPdf(SPEC, 'Agendamentos sintéticos'));
    await escritor.inicio({ totalLinhas: 1000, grupos: [], totalGeral: null });
    expect(await voltasDoLaco(() => escritor.linhas(linhas(1000)))).toBeGreaterThanOrEqual(9);
    // 1.000 grupos sem linhas antes da primeira linha (como os dias sem agendados do AG09), dentro do `linhas`.
    const antes = comGrupos([...Array.from({ length: 1000 }, () => ({ inicio: 0, linhas: 0 })), { inicio: 0, linhas: 5 }]);
    await antes.escritor.inicio(antes.resumo);
    expect(await voltasDoLaco(() => antes.escritor.linhas(linhas(5)))).toBeGreaterThanOrEqual(9);
    // E 1.000 depois da última, no `arquivo` (com as folhas numeradas).
    const depois = comGrupos([{ inicio: 0, linhas: 5 }, ...Array.from({ length: 1000 }, () => ({ inicio: 5, linhas: 0 }))]);
    await depois.escritor.inicio(depois.resumo);
    await depois.escritor.linhas(linhas(5));
    expect(await voltasDoLaco(() => depois.escritor.arquivo())).toBeGreaterThanOrEqual(9);
  });
});

describe('relatórios: o logotipo da instituição no cabeçalho do PDF (PENDENCIAS-116)', () => {
  const SPEC = especificacao('agendamentos', ['data_agendada', 'hora_inicial', 'paciente', 'situacao']);
  const linhas = (n: number) => Array.from({ length: n }, (_, i) => ({ data_agendada: '2031-03-10', hora_inicial: '08:00', paciente: `Pessoa Sintética ${i + 1}`, situacao: 'AGENDADO' }));
  const MARGEM = 36;
  const INSTITUICAO = 'Instituição Sintética dos Relatórios';
  // 482,8 pt em negrito 13: cabe numa linha com a largura toda (523,28 pt), não ao lado de um logotipo de 96 pt (419,28).
  const TITULO_LONGO = 'Agendamentos sintéticos da rede por unidade, profissional e situação do mês';
  // 846 pt em 8 pt: cabe em duas linhas com a largura toda, não em duas recuadas (2 × 419,28 = 838,56).
  const FILTROS = [
    'Período: 01/03/2031 a 31/03/2031',
    'Unidade solicitante é UBS Sintética Norte, UBS Sintética Sul ou UBS Sintética Leste',
    'Situação é Aguardando vaga, Guia emitida ou Agendado',
    'Prioridade é Emergência ou Urgência',
    'Via é Interno',
  ];

  async function pdfComLogotipo(extra: Partial<DadosExportacao>, n = 5) {
    const escritor = new EscritorPdf({ ...dadosDoPdf(SPEC, 'Agendamentos sintéticos'), ...extra });
    await escritor.inicio({ totalLinhas: n, grupos: [], totalGeral: null });
    await escritor.linhas(linhas(n));
    // Antes do `arquivo`, que compacta a última: só a folha em desenho guarda os operadores do pdf-lib.
    const objetos = () => (escritor as unknown as { doc: PDFDocument }).doc.context.enumerateIndirectObjects().map(([, o]) => o);
    const emDesenho = objetos().filter((o) => o instanceof PDFContentStream).length;
    return { arquivo: await escritor.arquivo(), emDesenho, objetos };
  }

  /** Onde cada página desenha o logotipo (a posição e o tamanho dos `cm` antes do `/Logotipo Do`) e a imagem da chave. */
  async function logotiposDasPaginas(pdf: Buffer) {
    const doc = await PDFDocument.load(pdf);
    return doc.getPages().map((p) => {
      const m = /1 0 0 1 (\S+) (\S+) cm\s+\S+ \S+ \S+ \S+ 0 0 cm\s+(\S+) 0 0 (\S+) 0 0 cm\s+\S+ \S+ \S+ \S+ 0 0 cm\s+\/Logotipo Do/.exec(conteudoDaPagina(doc, p));
      const xobjetos = p.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
      const ref = xobjetos?.get(PDFName.of('Logotipo'));
      if (!m) return ref ? 'chave sem desenho' : null;
      return { x: Number(m[1]), y: Number(m[2]), largura: Number(m[3]), altura: Number(m[4]), chaves: xobjetos!.keys().map((k) => k.decodeText()), ref: String(ref) };
    });
  }

  it('em toda página, no canto de cima à esquerda e no maior tamanho que cabe em 110 × 32 pt (120 × 40 px: 96 × 32), a mesma imagem, com a instituição e o título ao lado', async () => {
    const { arquivo, emDesenho, objetos } = await pdfComLogotipo({ logotipo: { tipo: 'image/png', conteudo: pngSintetico(120, 40) } }, 150);
    // As folhas prontas com o logotipo saem compactadas como as outras: um só fluxo de operadores, o da folha em desenho.
    expect(emDesenho).toBe(1);
    const altura = (await PDFDocument.load(arquivo)).getPage(0).getHeight();
    const logos = await logotiposDasPaginas(arquivo);
    expect(logos.length).toBeGreaterThan(2);
    for (const l of logos) {
      expect(l).toMatchObject({ x: MARGEM, largura: 96, altura: 32, chaves: ['Logotipo'], ref: (logos[0] as { ref: string }).ref });
      expect((l as { y: number }).y).toBeCloseTo(altura - MARGEM - 32, 2);
    }
    // A imagem entra uma vez no arquivo, para todas as páginas: ela e a máscara da transparência (SMask) do PNG RGBA.
    const imagens = objetos().filter((o) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))?.toString() === '/Image');
    expect(imagens).toHaveLength(2);
    // O texto ao lado começa 8 pt depois da imagem: 36 + 96 + 8 = 140.
    for (const pagina of await textosPorPagina(arquivo)) {
      expect(pagina.find((t) => t.texto === INSTITUICAO)?.x).toBe(140);
      expect(pagina.find((t) => t.texto === 'Agendamentos sintéticos')?.x).toBe(140);
      expect(pagina.find((t) => t.texto.startsWith('Gerado em '))?.x).toBe(140);
    }
  });

  it('só as linhas que começam ao lado do logotipo ficam recuadas: o título de duas linhas, sim; o "Gerado em" e os filtros, abaixo da base dele, quebram com a largura toda e não são cortados', async () => {
    const doc = await PDFDocument.create();
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
    const util = PAGINA_PDF.a4.menor - 2 * MARGEM;
    const recuo = 96 + 8;
    expect(negrito.widthOfTextAtSize(TITULO_LONGO, 13)).toBeGreaterThan(util - recuo);
    expect(negrito.widthOfTextAtSize(TITULO_LONGO, 13)).toBeLessThan(util);
    // Recuados os filtros (o desenho), não caberiam nas duas linhas e sairiam cortados, com o aviso.
    expect(regular.widthOfTextAtSize(FILTROS.join('  ·  '), 8)).toBeGreaterThan(2 * (util - recuo));

    const { arquivo } = await pdfComLogotipo({ titulo: TITULO_LONGO, filtrosDescritos: FILTROS, logotipo: { tipo: 'image/png', conteudo: pngSintetico(120, 40) } });
    const [pagina] = await textosPorPagina(arquivo);
    const fim = pagina!.findIndex((t) => t.texto === 'Data agendada');
    const cabecalho = pagina!.slice(0, fim).filter((t) => !t.texto.startsWith('Página '));
    expect(cabecalho.map((t) => [t.texto.slice(0, 12), t.x])).toEqual([
      ['Instituição ', 140],
      ['Agendamentos', 140],
      [expect.any(String), 140],
      ['Gerado em 10', MARGEM],
      ['Período: 01/', MARGEM],
      [expect.any(String), MARGEM],
    ]);
    expect(
      cabecalho
        .slice(1, 3)
        .map((t) => t.texto)
        .join(' '),
    ).toBe(TITULO_LONGO);
    // A lista inteira, sem o aviso de lista cortada e sem a faixa "Filtros" antes da tabela.
    expect(
      cabecalho
        .slice(4)
        .map((t) => t.texto)
        .join(' '),
    ).toBe(FILTROS.join(' · '));
    expect(pagina!.some((t) => t.texto === 'Filtros' || t.texto.endsWith('(lista completa na 1ª página)'))).toBe(false);
  });

  it('o logotipo mais largo que alto (600 × 100 px) sai com 110 pt de largura e 18,3 de altura: só a instituição e a 1ª linha do título ficam ao lado dele', async () => {
    const { arquivo } = await pdfComLogotipo({ titulo: `${TITULO_LONGO} com a segunda linha`, logotipo: { tipo: 'image/png', conteudo: pngSintetico(600, 100) } });
    const [logo] = (await logotiposDasPaginas(arquivo)) as { x: number; largura: number; altura: number }[];
    expect(logo!.x).toBe(MARGEM);
    expect(logo!.largura).toBeCloseTo(110, 6);
    expect(logo!.altura).toBeCloseTo(18.333, 2);
    const [pagina] = await textosPorPagina(arquivo);
    const x = (inicio: string) => pagina!.filter((t) => t.texto.startsWith(inicio)).map((t) => t.x);
    expect(x(INSTITUICAO)).toEqual([MARGEM + 110 + 8]);
    // A 2ª linha do título começa a 29,9 pt do alto do cabeçalho, abaixo da base do logotipo (18,3): na margem.
    const titulo = pagina!.slice(1, 3);
    expect(titulo.map((t) => t.x)).toEqual([154, MARGEM]);
    expect(titulo.map((t) => t.texto).join(' ')).toBe(`${TITULO_LONGO} com a segunda linha`);
  });

  it('o JPEG entra como veio (DCTDecode, os mesmos bytes), também no meio de um buffer maior; sem logotipo, o cabeçalho fica como antes', async () => {
    const jpeg = jpegSintetico();
    // Como o Buffer pequeno que o Postgres devolve, num pedaço de um maior: o leitor de JPEG do pdf-lib ignora o deslocamento.
    const maior = new Uint8Array(jpeg.length + 16);
    maior.set(jpeg, 16);
    const { arquivo } = await pdfComLogotipo({ logotipo: { tipo: 'image/jpeg', conteudo: maior.subarray(16) } });
    const doc = await PDFDocument.load(arquivo);
    const ref = doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict).get(PDFName.of('Logotipo'))!;
    const imagem = doc.context.lookup(ref);
    if (!(imagem instanceof PDFRawStream)) throw new Error('o Logotipo da página não é uma imagem');
    expect(imagem.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode');
    expect(Buffer.from(imagem.getContents()).equals(jpeg)).toBe(true);
    // 1 × 1 px: o maior tamanho que cabe é 32 × 32 pt.
    expect((await logotiposDasPaginas(arquivo))[0]).toMatchObject({ largura: 32, altura: 32 });
    expect((await textosPorPagina(arquivo))[0]!.find((t) => t.texto === INSTITUICAO)?.x).toBe(MARGEM + 32 + 8);

    const sem = await pdfComLogotipo({ logotipo: null });
    expect(await logotiposDasPaginas(sem.arquivo)).toEqual([null]);
    expect((await textosPorPagina(sem.arquivo))[0]!.find((t) => t.texto === INSTITUICAO)?.x).toBe(MARGEM);
  });

  it('o pdf-lib não abre o arquivo gravado: o PDF sai sem o logotipo, como sem ele, e o aoFalhar recebe o erro (para o log)', async () => {
    const aoFalhar = vi.fn();
    const quebrado = Buffer.concat([pngSintetico(120, 40).subarray(0, 33), Buffer.from('dados que não são de um PNG')]);
    const { arquivo } = await pdfComLogotipo({ logotipo: { tipo: 'image/png', conteudo: quebrado, aoFalhar } });
    expect(aoFalhar).toHaveBeenCalledTimes(1);
    expect(aoFalhar.mock.calls[0]![0]).toBeInstanceOf(Error);
    expect(await logotiposDasPaginas(arquivo)).toEqual([null]);
    expect((await textosPorPagina(arquivo))[0]!.find((t) => t.texto === INSTITUICAO)?.x).toBe(MARGEM);
  });
});
