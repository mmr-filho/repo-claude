import {
  avisoDasColunasNoPdf,
  CATALOGO_RELATORIOS,
  colunasDoResultado,
  colunasNoPdf,
  layoutPadrao,
  normalizarEspecificacao,
  totalizadoresDoResultado,
  type EspecificacaoNormalizada,
  type ValorCelula,
} from '@omnisaude/shared/relatorios';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { EscritorPdf } from '../src/modules/relatorios/exportacao/pdf';
import type { DadosExportacao } from '../src/modules/relatorios/exportacao/tipos';
import type { GrupoMontado } from '../src/modules/relatorios/resultado';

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

/** Os textos de cada página, na ordem em que foram desenhados, com a posição (pdf-lib: "1 0 0 1 x y Tm" e "<hex> Tj", WinAnsi). */
async function textosPorPagina(pdf: Buffer): Promise<TextoNaPagina[][]> {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map((p) => {
    const conteudo = p.node.Contents();
    const fluxos = (conteudo instanceof PDFArray ? conteudo.asArray().map((r) => doc.context.lookup(r)) : [conteudo]) as PDFStream[];
    const textos: TextoNaPagina[] = [];
    for (const f of fluxos) {
      const bytes = f instanceof PDFRawStream ? decodePDFRawStream(f).decode() : new Uint8Array();
      for (const m of Buffer.from(bytes)
        .toString('latin1')
        .matchAll(/(-?[\d.]+) (-?[\d.]+) Tm\s*<([0-9A-Fa-f]*)>\s*Tj/g))
        textos.push({ x: Number(m[1]), y: Number(m[2]), texto: Buffer.from(m[3]!, 'hex').toString('latin1').replace(/\x85/g, '…') });
    }
    return textos;
  });
}

async function pdfDe(spec: EspecificacaoNormalizada, titulo: string, linhas: Record<string, ValorCelula>[]) {
  const escritor = new EscritorPdf(dadosDoPdf(spec, titulo));
  await escritor.inicio({ totalLinhas: linhas.length, grupos: [], totalGeral: null });
  escritor.linhas(linhas);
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
      escritor.linhas(linhas);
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
      escritor.linhas(LINHAS);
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
