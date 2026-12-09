import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExecucaoRelatorios, type SessaoLeitura } from '../src/modules/relatorios/execucao';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, deBrasilia, lerCsv, textoDoPdf, UNIDADE_A, UNIDADE_B, type DadosRelatorios } from './helpers/relatorios';

/**
 * Verificação adversarial do motor de relatórios (sufixo f2rv1). Cada teste afirma o comportamento certo; o que falha
 * prova um achado. Dados sintéticos de helpers/relatorios.ts (março de 2031, nomes inventados).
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

/** Textos do PDF com a posição (x, y) de cada um (pdf-lib: "1 0 0 1 x y Tm" e "<hex> Tj"); abaixo de 0 não aparece. */
function textosComPosicao(pdf: Buffer): { y: number; texto: string }[] {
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

/** 50 valores de ~190 letras que não aparecem em nome nenhum (o "não contém" deixa passar todas as linhas). */
const valoresLongos = (prefixo: string) => Array.from({ length: 50 }, (_, i) => `${prefixo}${String.fromCharCode(65 + (i % 26))} ${'Quorvantel Zibrequesto Valdomirxa '.repeat(6)}`.slice(0, 190).trim());

describe.runIf(enabled)('zz-verif f2rv1: motor de relatórios', () => {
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

  beforeAll(async () => {
    t = await startTestApp('zzverifmotor');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('H1: agrupado pela data por mês e ordenado pela mesma data, as linhas do mês saem na ordem da data', async () => {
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
    expect(datas).toEqual([...datas].sort());
  });

  it('H5a: PDF com filtros longos no cabeçalho (sem grupo): as linhas aparecem dentro da página, sem uma página por linha', async () => {
    const spec = {
      v: 1,
      fonte: 'agendamentos',
      colunas: [{ campo: 'data_hora_agendada' }, { campo: 'paciente' }, { campo: 'situacao' }],
      periodo: MARCO,
      filtros: [
        { campo: 'paciente', operador: 'nao_contem', valores: valoresLongos('Pa') },
        { campo: 'paciente_municipio', operador: 'nao_contem', valores: valoresLongos('Mu') },
      ],
      ordenacao: [{ campo: 'data_hora_agendada' }],
    };
    const tela = await executar(spec);
    expect(tela.status).toBe(200);
    expect(tela.body.totalLinhas).toBe(10);
    const r = await exportar(spec, 'pdf');
    expect(r.status).toBe(200);
    const pdf = r.body as Buffer;
    const paginas = (await PDFDocument.load(pdf)).getPageCount();
    const textos = textosComPosicao(pdf);
    const linhaVisivel = (nome: string) => textos.some((x) => x.texto.includes(nome) && x.y > 36);
    const visiveis = (tela.body.linhas as Linha[]).filter((l) => linhaVisivel(String(l.paciente).slice(0, 12)));
    expect({ paginas, linhasVisiveis: visiveis.length }).toEqual({ paginas: expect.any(Number), linhasVisiveis: 10 });
    expect(paginas).toBeLessThanOrEqual(3);
  }, 120_000);

  it('H5b: PDF com filtros longos no cabeçalho e um grupo: o arquivo sai (sem 422 nem travar a API)', async () => {
    const spec = {
      v: 1,
      fonte: 'agendamentos',
      colunas: [{ campo: 'data_hora_agendada' }, { campo: 'paciente' }, { campo: 'situacao' }],
      periodo: MARCO,
      filtros: [
        { campo: 'paciente', operador: 'nao_contem', valores: valoresLongos('Pa') },
        { campo: 'paciente_municipio', operador: 'nao_contem', valores: valoresLongos('Mu') },
      ],
      agrupamentos: [{ campo: 'unidade_realizadora' }],
      ordenacao: [{ campo: 'data_hora_agendada' }],
    };
    // O PDF é montado no mesmo processo da API: um relógio de 50 ms mede a maior pausa do event loop enquanto ele sai.
    const marcas: number[] = [Date.now()];
    const relogio = setInterval(() => marcas.push(Date.now()), 50);
    const inicio = Date.now();
    const r = await exportar(spec, 'pdf');
    const ms = Date.now() - inicio;
    clearInterval(relogio);
    marcas.push(Date.now());
    const maiorPausa = Math.max(...marcas.slice(1).map((m, i) => m - marcas[i]!));
    const codigo = r.status === 200 ? null : (JSON.parse((r.body as Buffer).toString('utf8')) as { code: string }).code;
    console.info(`H5b: status ${r.status} ${String(codigo)} em ${ms} ms; maior pausa do event loop: ${maiorPausa} ms`);
    expect({ status: r.status, codigo, eventLoopParadoMaisDe2s: maiorPausa > 2000 }).toEqual({ status: 200, codigo: null, eventLoopParadoMaisDe2s: false });
  }, 300_000);

  it('G1: a execução que falha depois de ler (página além da última, com o número de páginas na resposta) fica em report_runs mesmo com a página 2.147.483.648', async () => {
    const spec = { v: 1, fonte: 'agendamentos', colunas: [{ campo: 'data_agendada' }], periodo: MARCO };
    const antes = await d.db.reportRun.count({ where: { ok: false, error: 'PAGINA_INVALIDA' } });
    const pequena = await executar(spec, { pagina: 2_147_483_647 });
    expect(pequena.status).toBe(400);
    expect(pequena.body.code).toBe('PAGINA_INVALIDA');
    const meio = await d.db.reportRun.count({ where: { ok: false, error: 'PAGINA_INVALIDA' } });
    expect(meio).toBe(antes + 1);
    const grande = await executar(spec, { pagina: 2_147_483_648 });
    expect(grande.status).toBe(400);
    expect(grande.body.code).toBe('PAGINA_INVALIDA');
    // A resposta traz o número de páginas, apurado na consulta (contagem em blocos de 200 linhas).
    expect(grande.body.details).toEqual({ pagina: 2_147_483_648, paginas: 1 });
    const depois = await d.db.reportRun.count({ where: { ok: false, error: 'PAGINA_INVALIDA' } });
    expect(depois).toBe(meio + 1);
  });

  describe('R1: a contagem (grupos e totais) e as linhas vêm de consultas diferentes na mesma transação', () => {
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
    let novo: string | null = null;
    /** Entre a primeira consulta do relatório (a contagem) e a seguinte, outra pessoa marca um agendamento na unidade A. */
    const comAgendamentoNoMeio = async <T>(fn: () => Promise<T>): Promise<T> => {
      const exec = t.app.get(ExecucaoRelatorios) as unknown as { sessao: (...a: unknown[]) => SessaoLeitura };
      const original = exec.sessao;
      exec.sessao = (...a: unknown[]): SessaoLeitura => {
        const s = original.apply(exec, a);
        let primeira = true;
        const depoisDaPrimeira = async () => {
          if (!primeira) return;
          primeira = false;
          novo = (
            await d.db.appointment.create({
              data: {
                scheduleId: d.agendas.manha,
                unitId: d.unidades.a,
                patientId: d.pacientes[4]!.id,
                professionalId: d.profissionais.alice,
                startsAt: deBrasilia('2031-03-10', '07:00'),
                endsAt: deBrasilia('2031-03-10', '07:20'),
                kind: 'PRIMEIRA_CONSULTA',
                status: 'AGENDADO',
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
        return await fn();
      } finally {
        exec.sessao = original;
        if (novo) await d.db.appointment.delete({ where: { id: novo } });
        novo = null;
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
      expect({ fora, linhas: linhas.length, totalLinhas: r.body.totalLinhas, total: r.body.totalGeral }).toEqual({ fora: [], linhas: r.body.totalLinhas, totalLinhas: 10, total: { qtd: 10 } });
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
      expect(linhas.length).toBe(Number(r.headers['x-total-rows']));
    });
  });
});
