import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, deBrasilia, UNIDADE_A, type DadosRelatorios } from './helpers/relatorios';

/**
 * Verificação adversarial do motor de relatórios (sufixo f2rv1): textos longos que o próprio sistema aceita (o motivo do
 * cancelamento não tem tamanho máximo). Dados sintéticos de helpers/relatorios.ts.
 */

const enabled = await pgAvailable();

/** Texto inventado de `n` letras, com espaços (como um motivo colado de uma conversa). */
const textoLongo = (n: number) => 'Paciente pediu para cancelar porque vai viajar com a família e retorna no mês que vem '.repeat(Math.ceil(n / 86)).slice(0, n);

describe.runIf(enabled)('zz-verif f2rv1: textos longos', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let recepcao: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const exportar = (especificacao: unknown, formato: string) => t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao, formato }).buffer(true).parse(binario);

  /** Agendamento marcado na agenda da manhã da unidade A e cancelado pela recepção na rota da agenda, com o motivo dado. */
  async function canceladoComMotivo(dia: string, motivo: string): Promise<string> {
    const a = await d.db.appointment.create({
      data: {
        scheduleId: d.agendas.manha,
        unitId: d.unidades.a,
        patientId: d.pacientes[0]!.id,
        professionalId: d.profissionais.alice,
        startsAt: deBrasilia(dia, '08:00'),
        endsAt: deBrasilia(dia, '08:20'),
        kind: 'PRIMEIRA_CONSULTA',
        status: 'AGENDADO',
        createdBy: d.usuarios.recepcao,
      },
      select: { id: true },
    });
    await t.http().post(`/api/scheduling/appointments/${a.id}/cancel`).set(auth(recepcao)).send({ reason: motivo }).expect(200);
    return a.id;
  }

  beforeAll(async () => {
    t = await startTestApp('zzveriftexto');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcao = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('P1: PDF com o motivo do cancelamento (20.000 letras, aceito pela rota da agenda): a API não fica parada mais de 2 s', async () => {
    await canceladoComMotivo('2031-04-01', textoLongo(20_000));
    const spec = {
      v: 1,
      fonte: 'agendamentos',
      colunas: [{ campo: 'data_hora_agendada' }, { campo: 'paciente' }, { campo: 'situacao' }, { campo: 'motivo_cancelamento' }],
      periodo: { tipo: 'absoluto', de: '2031-04-01', ate: '2031-04-01' },
    };
    // A API roda neste processo: um relógio de 50 ms mede a maior pausa do event loop enquanto o PDF sai.
    const marcas: number[] = [Date.now()];
    const relogio = setInterval(() => marcas.push(Date.now()), 50);
    const inicio = Date.now();
    const r = await exportar(spec, 'pdf');
    const ms = Date.now() - inicio;
    clearInterval(relogio);
    marcas.push(Date.now());
    const maiorPausa = Math.max(...marcas.slice(1).map((m, i) => m - marcas[i]!));
    console.info(`P1: PDF de 1 linha com status ${r.status} em ${ms} ms; maior pausa do event loop: ${maiorPausa} ms`);
    expect(r.status).toBe(200);
    expect({ linhas: r.headers['x-total-rows'], apiParadaMaisDe2s: maiorPausa > 2000 }).toEqual({ linhas: '1', apiParadaMaisDe2s: false });
  }, 300_000);

  it('X1: XLSX com o motivo do cancelamento de 33.000 letras: nenhuma célula passa do limite do Excel (32.767 caracteres)', async () => {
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
    const maior = Math.max(...[...folha.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map((m) => m[1]!.length));
    expect(maior).toBeLessThanOrEqual(32_767);
  });
});
