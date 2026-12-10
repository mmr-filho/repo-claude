import { inflateSync } from 'node:zlib';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument, PDFFont } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ExecucaoRelatorios, type SessaoLeitura } from '../src/modules/relatorios/execucao';
import { RelatoriosService } from '../src/modules/relatorios/relatorios.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, deBrasilia, lerCsv, textoDoPdf, UNIDADE_A, UNIDADE_B, type DadosRelatorios } from './helpers/relatorios';

/**
 * O motor de relatórios sob pressão: uma gravação no meio da execução, filtros e textos longos nos arquivos, a página
 * fora do formato, a falha ao gravar a execução e a ordem das linhas. Dados sintéticos de helpers/relatorios.ts (março
 * de 2031, nomes inventados); os textos longos são inventados e ficam gravados como os cancelamentos de antes da 0036,
 * que a migração da agenda guardou sem limite (a rota nova aceita até 500 letras).
 */

const enabled = await pgAvailable();

const MARCO = { tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-14' } as const;
type Linha = Record<string, unknown>;
interface Grupo {
  nivel: number;
  valores: Record<string, unknown>;
  inicio: number;
  linhas: number;
  totais: Record<string, unknown>;
}

/** Textos do PDF com a altura (y) de cada um (pdf-lib: "1 0 0 1 x y Tm" e "<hex> Tj"); abaixo da margem, fora da página útil. */
function textosComAltura(pdf: Buffer): { y: number; texto: string }[] {
  const bin = pdf.toString('latin1');
  const saida: { y: number; texto: string }[] = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bin))) {
    const ini = m.index + m[0].length;
    const fim = bin.indexOf('endstream', ini);
    if (fim < 0) break;
    const bruto = Buffer.from(bin.slice(ini, fim).replace(/\r?\n$/, ''), 'latin1');
    let conteudo: string;
    try {
      conteudo = inflateSync(bruto).toString('latin1');
    } catch {
      conteudo = bruto.toString('latin1');
    }
    for (const t of conteudo.matchAll(/(-?[\d.]+) (-?[\d.]+) Tm\s*<([0-9A-Fa-f]*)>\s*Tj/g)) saida.push({ y: Number(t[2]), texto: Buffer.from(t[3]!, 'hex').toString('latin1') });
  }
  return saida;
}

/** 50 valores de 190 letras inventadas, que não aparecem em nome nenhum (o "não contém" deixa passar todas as linhas). */
const valoresLongos = (prefixo: string) => Array.from({ length: 50 }, (_, i) => `${prefixo}${String.fromCharCode(65 + (i % 26))} ${'Quorvantel Zibrequesto Valdomirxa '.repeat(6)}`.slice(0, 190).trim());

/** Texto inventado de `n` letras, com espaços (como um motivo colado de uma conversa). */
const textoLongo = (n: number) => 'Paciente pediu para cancelar porque vai viajar com a família e retorna no mês que vem '.repeat(Math.ceil(n / 86)).slice(0, n);

/** Mede a maior pausa do event loop (a API roda neste processo) enquanto `fn` roda: um relógio de 50 ms. */
async function comRelogio<T>(fn: () => Promise<T>): Promise<{ r: T; maiorPausa: number }> {
  const marcas: number[] = [Date.now()];
  const relogio = setInterval(() => marcas.push(Date.now()), 50);
  try {
    const r = await fn();
    marcas.push(Date.now());
    return { r, maiorPausa: Math.max(...marcas.slice(1).map((m, i) => m - marcas[i]!)) };
  } finally {
    clearInterval(relogio);
  }
}

describe.runIf(enabled)('relatórios: um retrato só, textos longos nos arquivos e falhas no registro', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const executar = (especificacao: unknown, extra: Record<string, unknown> = {}) =>
    t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(gestora))
      .send({ especificacao, ...extra });
  const exportar = (especificacao: unknown, formato: string) => t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao, formato }).buffer(true).parse(binario);

  /**
   * Agendamento cancelado na agenda da manhã da unidade A com o motivo dado, gravado como os de antes da 0036 (a migração
   * da agenda manteve o motivo inteiro; a rota de hoje recusa mais de 500 letras), com a linha do dia.
   */
  async function canceladoComMotivo(dia: string, motivo: string): Promise<string> {
    await d.db.scheduleDay.create({ data: { scheduleId: d.agendas.manha, date: new Date(`${dia}T00:00:00Z`), capacity: 6, offered: 6 } });
    const a = await d.db.appointment.create({
      data: {
        scheduleId: d.agendas.manha,
        unitId: d.unidades.a,
        requestingUnitId: d.unidades.a,
        patientId: d.pacientes[0]!.id,
        professionalId: d.profissionais.alice,
        date: new Date(`${dia}T00:00:00Z`),
        startsAt: deBrasilia(dia, '08:00'),
        endsAt: deBrasilia(dia, '08:20'),
        seat: 1,
        kind: 'PRIMEIRA_CONSULTA',
        status: 'CANCELADO',
        channel: 'RECEPCAO',
        createdBy: d.usuarios.recepcao,
        cancelledAt: deBrasilia(dia, '07:00'),
        cancelledBy: d.usuarios.recepcao,
        cancelChannel: 'RECEPCAO',
        cancelReason: motivo,
      },
      select: { id: true },
    });
    return a.id;
  }

  beforeAll(async () => {
    t = await startTestApp('relmotor');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
  }, 240_000);
  afterAll(async () => {
    vi.restoreAllMocks();
    await t?.close();
  });

  describe('uma gravação no meio da execução não entra: contagem, grupos, totais e linhas saem do mesmo retrato do banco', () => {
    const spec = {
      v: 1,
      fonte: 'agendamentos',
      colunas: [{ campo: 'data_hora_agendada' }, { campo: 'paciente' }, { campo: 'unidade_realizadora' }],
      periodo: MARCO,
      agrupamentos: [{ campo: 'unidade_realizadora' }],
      totalizadores: [{ id: 'qtd', funcao: 'contagem' }],
      subtotais: true,
      totalGeral: true,
      ordenacao: [{ campo: 'data_hora_agendada' }],
    };
    /** Logo depois da primeira consulta do relatório (a contagem), a recepção marca um agendamento na unidade A (com commit). */
    const comAgendamentoNoMeio = async <T>(fn: () => Promise<T>): Promise<T> => {
      const exec = t.app.get(ExecucaoRelatorios) as unknown as { sessao: (...a: unknown[]) => SessaoLeitura };
      const original = exec.sessao;
      let novo: string | null = null;
      exec.sessao = (...a: unknown[]): SessaoLeitura => {
        const s = original.apply(exec, a);
        const depoisDaPrimeira = async () => {
          if (novo) return;
          novo = (
            await d.db.appointment.create({
              data: {
                scheduleId: d.agendas.manha,
                unitId: d.unidades.a,
                requestingUnitId: d.unidades.a,
                patientId: d.pacientes[4]!.id,
                professionalId: d.profissionais.alice,
                date: new Date('2031-03-10T00:00:00Z'),
                startsAt: deBrasilia('2031-03-10', '07:00'),
                endsAt: deBrasilia('2031-03-10', '07:20'),
                seat: 1,
                kind: 'PRIMEIRA_CONSULTA',
                status: 'AGENDADO',
                channel: 'RECEPCAO',
                createdBy: d.usuarios.recepcao,
              },
              select: { id: true },
            })
          ).id;
        };
        return {
          consultar: async (q) => {
            const linhas = await s.consultar(q);
            await depoisDaPrimeira();
            return linhas;
          },
          percorrer: (q, porLote) => s.percorrer(q, porLote),
        };
      };
      try {
        const r = await fn();
        expect(novo, 'o agendamento do meio foi gravado').not.toBeNull();
        return r;
      } finally {
        exec.sessao = original;
        if (novo) await d.db.appointment.delete({ where: { id: novo } });
      }
    };

    it('tela: cada grupo da página só tem linhas dele, e as linhas batem com o total', async () => {
      const r = await comAgendamentoNoMeio(() => executar(spec));
      expect(r.status).toBe(200);
      const linhas = r.body.linhas as Linha[];
      const grupos = r.body.grupos as Grupo[];
      const fora = grupos.flatMap((g) =>
        linhas
          .slice(g.inicio, g.inicio + g.linhas)
          .filter((l) => l.unidade_realizadora !== g.valores.unidade_realizadora)
          .map((l) => `${String(l.unidade_realizadora)} sob o grupo ${String(g.valores.unidade_realizadora)}`),
      );
      expect({ fora, linhas: linhas.length, totalLinhas: r.body.totalLinhas, total: r.body.totalGeral }).toEqual({ fora: [], linhas: 10, totalLinhas: 10, total: { qtd: 10 } });
    });

    it('PDF: depois do cabeçalho de um grupo só vêm linhas dele', async () => {
      const r = await comAgendamentoNoMeio(() => exportar(spec, 'pdf'));
      expect(r.status).toBe(200);
      const texto = textoDoPdf(r.body as Buffer);
      const cabecalhoB = texto.indexOf(`: ${UNIDADE_B}`);
      expect(cabecalhoB).toBeGreaterThan(0);
      const depois = texto
        .slice(cabecalhoB + UNIDADE_B.length + 2)
        .split('\n')
        .filter((x) => x.startsWith('UBS Teste'));
      expect(depois.slice(0, 3)).toEqual([UNIDADE_B, UNIDADE_B, UNIDADE_B]);
    });

    it('CSV: o arquivo tem as linhas que o cabeçalho X-Total-Rows diz', async () => {
      const r = await comAgendamentoNoMeio(() => exportar(spec, 'csv'));
      expect(r.status).toBe(200);
      const linhas = lerCsv((r.body as Buffer).toString('utf8')).slice(1);
      expect({ linhas: linhas.length, cabecalho: r.headers['x-total-rows'] }).toEqual({ linhas: 10, cabecalho: '10' });
    });
  });

  describe('PDF com os filtros no tamanho máximo da validação (dois filtros de 50 valores de 190 letras)', () => {
    const filtros = [
      { campo: 'paciente', operador: 'nao_contem', valores: valoresLongos('Pa') },
      { campo: 'paciente_municipio', operador: 'nao_contem', valores: valoresLongos('Mu') },
    ];
    const base = { v: 1, fonte: 'agendamentos', colunas: [{ campo: 'data_hora_agendada' }, { campo: 'paciente' }, { campo: 'situacao' }], periodo: MARCO, filtros, ordenacao: [{ campo: 'data_hora_agendada' }] };
    const normalizar = (s: string) => s.replace(/\s+/g, ' ').trim();

    it('sem grupo: o cabeçalho tem altura limitada, as 10 linhas aparecem na página e os filtros saem inteiros uma vez, no corpo', async () => {
      const tela = await executar(base);
      expect(tela.status).toBe(200);
      expect(tela.body.totalLinhas).toBe(10);
      const r = await exportar(base, 'pdf');
      expect(r.status).toBe(200);
      const pdf = r.body as Buffer;
      const paginas = (await PDFDocument.load(pdf)).getPageCount();
      const textos = textosComAltura(pdf);
      const visiveis = (tela.body.linhas as Linha[]).filter((l) => textos.some((x) => x.texto.includes(String(l.paciente).slice(0, 12)) && x.y > 36));
      expect({ linhasVisiveis: visiveis.length, ateQuatroPaginas: paginas <= 4 }).toEqual({ linhasVisiveis: 10, ateQuatroPaginas: true });
      // A lista completa: cada filtro descrito por inteiro (a tela manda os mesmos textos).
      const texto = normalizar(textoDoPdf(pdf).replace(/\n/g, ' '));
      for (const f of tela.body.filtrosDescritos as string[]) expect(texto).toContain(normalizar(f));
      expect(texto).toContain('lista completa na 1ª página');
    }, 120_000);

    it('com um grupo: o arquivo sai, sem 422 e sem parar a API (antes: recursão até estourar a pilha)', async () => {
      const spec = { ...base, agrupamentos: [{ campo: 'unidade_realizadora' }] };
      const { r, maiorPausa } = await comRelogio(() => exportar(spec, 'pdf'));
      const codigo = r.status === 200 ? null : (JSON.parse((r.body as Buffer).toString('utf8')) as { code: string }).code;
      expect({ status: r.status, codigo, apiParadaMaisDe2s: maiorPausa > 2000 }).toEqual({ status: 200, codigo: null, apiParadaMaisDe2s: false });
      const texto = textoDoPdf(r.body as Buffer);
      expect(texto).toContain(`: ${UNIDADE_A}`);
      expect(texto).toContain(`: ${UNIDADE_B}`);
      expect((await PDFDocument.load(r.body as Buffer)).getPageCount()).toBeLessThanOrEqual(4);
    }, 120_000);
  });

  it('PDF com um motivo de cancelamento de 20.000 letras (gravado antes da 0036): o corte mede pouco texto e a API não para', async () => {
    await canceladoComMotivo('2031-04-01', textoLongo(20_000));
    const spec = {
      v: 1,
      fonte: 'agendamentos',
      colunas: [{ campo: 'data_hora_agendada' }, { campo: 'paciente' }, { campo: 'situacao' }, { campo: 'motivo_cancelamento' }],
      periodo: { tipo: 'absoluto', de: '2031-04-01', ate: '2031-04-01' },
    };
    // Quanto texto o PDF mede para cortar: o corte que tirava uma letra por vez media o prefixo inteiro a cada uma.
    const medir = PDFFont.prototype.widthOfTextAtSize;
    let medidos = 0;
    vi.spyOn(PDFFont.prototype, 'widthOfTextAtSize').mockImplementation(function (this: PDFFont, texto: string, tamanho: number) {
      medidos += texto.length;
      return medir.call(this, texto, tamanho);
    });
    try {
      const { r, maiorPausa } = await comRelogio(() => exportar(spec, 'pdf'));
      expect(r.status).toBe(200);
      expect({ linhas: r.headers['x-total-rows'], apiParadaMaisDe2s: maiorPausa > 2000 }).toEqual({ linhas: '1', apiParadaMaisDe2s: false });
      expect(medidos).toBeGreaterThan(0);
      expect(medidos).toBeLessThan(200_000);
      // O motivo sai cortado na coluna (as reticências, em WinAnsi, são o byte 0x85).
      expect(textoDoPdf(r.body as Buffer)).toMatch(/\nPaciente pediu para cancelar[^\n]*\x85\n/);
    } finally {
      vi.restoreAllMocks();
    }
  }, 120_000);

  it('XLSX com um motivo de cancelamento de 33.000 letras: a célula fica no limite do Excel (32.767), cortada com reticências', async () => {
    await canceladoComMotivo('2031-04-02', textoLongo(33_000));
    const spec = {
      v: 1,
      fonte: 'agendamentos',
      colunas: [{ campo: 'data_hora_agendada' }, { campo: 'motivo_cancelamento' }],
      periodo: { tipo: 'absoluto', de: '2031-04-02', ate: '2031-04-02' },
    };
    const r = await exportar(spec, 'xlsx');
    expect(r.status).toBe(200);
    const folha = strFromU8(unzipSync(new Uint8Array(r.body as Buffer))['xl/worksheets/sheet1.xml']!);
    const textos = [...folha.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map((m) => m[1]!);
    const motivo = textos.find((x) => x.startsWith('Paciente pediu para cancelar'))!;
    expect(Math.max(...textos.map((x) => x.length))).toBeLessThanOrEqual(32_767);
    expect({ tamanho: motivo.length, fim: motivo.slice(-1) }).toEqual({ tamanho: 32_767, fim: '…' });
  });

  describe('página fora do formato e falha ao gravar a execução', () => {
    const spec = { v: 1, fonte: 'agendamentos', colunas: [{ campo: 'data_agendada' }], periodo: MARCO };

    it('a página acima da última possível da tela (50 de 200 linhas) é recusada na validação, antes de qualquer consulta', async () => {
      const antes = await d.db.reportRun.count();
      for (const pagina of [51, 2_147_483_648, 1e20]) {
        const r = await executar(spec, { pagina });
        expect({ pagina, status: r.status, code: r.body.code, details: JSON.stringify(r.body.details ?? null).includes('paginas') }).toEqual({ pagina, status: 400, code: 'VALIDACAO', details: false });
      }
      expect(await d.db.reportRun.count()).toBe(antes);
      // A 50 passa na validação, roda e, fora do relatório (1 página), fica em report_runs como PAGINA_INVALIDA.
      const r = await executar(spec, { pagina: 50 });
      expect({ status: r.status, code: r.body.code, details: r.body.details }).toEqual({ status: 400, code: 'PAGINA_INVALIDA', details: { pagina: 50, paginas: 1 } });
      expect(await d.db.reportRun.count({ where: { ok: false, error: 'PAGINA_INVALIDA', page: 50 } })).toBe(1);
      // O histórico também não aceita página sem fim.
      const h = await t.http().get('/api/relatorios/historico').query({ pagina: '100000000000000000000' }).set(auth(gestora));
      expect({ status: h.status, code: h.body.code }).toEqual({ status: 400, code: 'VALIDACAO' });
    });

    it('se a execução não fica gravada (report_runs e trilha), a resposta é o erro genérico, sem nada do que a consulta apurou', async () => {
      const servico = t.app.get(RelatoriosService) as unknown as { registrar: (...a: unknown[]) => Promise<void> };
      const registrar = vi.spyOn(servico, 'registrar').mockRejectedValue(new Error('primário fora do ar'));
      try {
        const falha = await executar(spec, { pagina: 2 });
        expect({ status: falha.status, code: falha.body.code, details: falha.body.details }).toEqual({ status: 422, code: 'CONSULTA_FALHOU', details: undefined });
        // Como no caminho certo: sem o registro, o resultado também não sai (500 sem detalhe).
        const certo = await executar(spec);
        expect({ status: certo.status, linhas: certo.body.linhas, details: certo.body.details }).toEqual({ status: 500, linhas: undefined, details: undefined });
        expect(registrar).toHaveBeenCalledTimes(2);
      } finally {
        registrar.mockRestore();
      }
    });
  });

  describe('ordem das linhas', () => {
    it('agrupado pela data por mês e ordenado pela mesma data: dentro do mês, as linhas seguem a data', async () => {
      const spec = {
        v: 1,
        fonte: 'agendamentos',
        colunas: [{ campo: 'data_agendada' }, { campo: 'hora_inicial' }, { campo: 'unidade_realizadora' }],
        periodo: MARCO,
        agrupamentos: [{ campo: 'data_agendada', granularidade: 'mes' }],
        ordenacao: [
          { campo: 'data_agendada', direcao: 'asc' },
          { campo: 'hora_inicial', direcao: 'asc' },
        ],
      };
      const r = await executar(spec);
      expect(r.status).toBe(200);
      const datas = (r.body.linhas as Linha[]).map((l) => `${String(l.data_agendada)} ${String(l.hora_inicial)}`);
      expect(datas).toHaveLength(10);
      expect(datas).toEqual([...datas].sort());
    });

    it('sem critério de ordem, as linhas seguem a data e a hora do período (e não a ordem de cadastro)', async () => {
      const spec = { v: 1, fonte: 'agendamentos', colunas: [{ campo: 'data_hora_agendada' }, { campo: 'unidade_realizadora' }], periodo: MARCO };
      const r = await executar(spec);
      expect(r.status).toBe(200);
      const datas = (r.body.linhas as Linha[]).map((l) => String(l.data_hora_agendada));
      expect(datas).toHaveLength(10);
      expect(datas).toEqual([...datas].sort());
      // E o limite pega os primeiros pela data.
      const tres = await executar({ ...spec, limite: 3 });
      expect((tres.body.linhas as Linha[]).map((l) => String(l.data_hora_agendada))).toEqual([...datas].sort().slice(0, 3));
    });
  });
});
