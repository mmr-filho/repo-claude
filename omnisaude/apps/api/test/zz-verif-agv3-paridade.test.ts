import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lerXlsx } from '../src/modules/migracao/leitura/xlsx';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, deBrasilia, textoDoPdf, UNIDADE_A, type DadosRelatorios } from './helpers/relatorios';

/**
 * Verificação adversarial da entrega 4 (agv3, paridade com o legado). Cada teste prova uma diferença entre o que o PDF
 * do legado mostra (estrutura em fase1/legado/relatorios-ag.md) e o que o OmniSaúde entrega, fora das decisões:
 *
 * 1. No Excel (XLSX), os títulos das colunas e dos totais do AG07, do AG09 e do AG04 não são os do relatório (os do
 *    legado, que a tela e o PDF usam): saem os rótulos genéricos do motor ("Quantidade (Falta lançada é Sim)").
 * 2. Especialidade (CBO) fora das 27 sugestões: o cabeçalho do grupo repete o código no lugar do nome da ocupação
 *    ("Especialidade: 225275 225275" no AG07; "225275-225275" no AG02); o legado imprime "<CBO> <nome da ocupação>".
 * 3. AG04: o legado lista só a agenda no dia com cota (881 linhas em 194 datas no ano); o OmniSaúde lista toda linha
 *    do dia que a agenda grava (também o fim de semana e o dia fora do turno, com Cotas 0 e Utilizadas 0): no ano da
 *    UNIRG (36 agendas), 13.140 linhas, a tela trunca e o PDF passa de 200 páginas.
 * 4. Documentos que contradizem as decisões e o código da entrega 4.
 *
 * Dados sintéticos (helpers/relatorios.ts) e mais uma agenda da Alice com o CBO 225275 (otorrinolaringologista, fora de
 * CBO_SUGESTOES) com um agendado em 07/04/2031.
 */

const enabled = await pgAvailable();
const MARCO = { de: '2031-03-10', ate: '2031-03-14' };
const ABRIL = { de: '2031-04-07', ate: '2031-04-07' };
const CBO_FORA = '225275';
const RAIZ = resolve(__dirname, '../../..');

/** As linhas de uma folha do XLSX (`xl/worksheets/<nome>`), célula a célula (como em relatorios-ag.test.ts). */
function folhaXlsx(arquivo: Buffer, nome: string): string[][] {
  const xml = strFromU8(unzipSync(new Uint8Array(arquivo))[`xl/worksheets/${nome}`]!);
  const coluna = (letras: string) => [...letras].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const texto = (s: string) =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
  return [...xml.matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map(([, linha]) => {
    const celulas: string[] = [];
    for (const [, ref, corpo] of linha!.matchAll(/<c r="([A-Z]+)\d+"[^>]*>(.*?)<\/c>/gs)) celulas[coluna(ref!)] = texto(/<v>(.*?)<\/v>/.exec(corpo!)?.[1] ?? /<t[^>]*>(.*?)<\/t>/s.exec(corpo!)?.[1] ?? '');
    return Array.from(celulas, (c) => c ?? '');
  });
}

describe.runIf(enabled)('verificação agv3: paridade dos AG com o legado', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const exportar = (token: string, id: string, valores: Record<string, unknown>, formato: string) =>
    t.http().post(`/api/relatorios/fixos/${id}/exportar`).set(auth(token)).send({ valores, formato }).buffer(true).parse(binario);

  beforeAll(async () => {
    t = await startTestApp('zz_agv3_paridade');
    d = await criarDados(t);
    // Uma agenda da Alice na unidade A com um CBO fora das sugestões (o importador das agendas aceita qualquer CBO de 6
    // dígitos do legado) e um agendado na segunda 07/04/2031.
    const dia = (data: string) => new Date(`${data}T00:00:00Z`);
    const agenda = await d.db.schedule.create({ data: { code: 10901, unitId: d.unidades.a, professionalId: d.profissionais.alice, name: 'Otorrino manhã', cbo: CBO_FORA }, select: { id: true } });
    await d.db.scheduleDay.create({ data: { scheduleId: agenda.id, date: dia(ABRIL.de), capacity: 4, blocked: 0, offered: 4, source: 'GRADE' } });
    // O sábado e o domingo antes: a linha do dia que a agenda grava para todo dia do horizonte (VagasService.garantirDias,
    // datasDoPeriodo), com a capacidade da grade (0 fora do turno).
    for (const data of ['2031-04-05', '2031-04-06']) await d.db.scheduleDay.create({ data: { scheduleId: agenda.id, date: dia(data), capacity: 0, blocked: 0, offered: 0, source: 'GRADE' } });
    const inicio = deBrasilia(ABRIL.de, '08:00');
    await d.db.appointment.create({
      data: {
        code: 100901,
        scheduleId: agenda.id,
        unitId: d.unidades.a,
        requestingUnitId: d.unidades.a,
        patientId: d.pacientes[0]!.id,
        professionalId: d.profissionais.alice,
        date: dia(ABRIL.de),
        startsAt: inicio,
        endsAt: new Date(inicio.getTime() + 20 * 60_000),
        seat: 1,
        kind: 'PRIMEIRA_CONSULTA',
        status: 'AGENDADO',
        channel: 'RECEPCAO',
        createdBy: d.usuarios.recepcao,
        createdAt: deBrasilia('2031-04-01', '09:00'),
      },
    });
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('XLSX do AG07, do AG09 e do AG04: as colunas e os totais com os rótulos do legado (os da tela e do PDF)', async () => {
    // AG07: a linha do legado é "Data Agendada | Qtde Agendamentos | Não Executados | Executados" (a tela e o PDF usam).
    const ag07 = await exportar(gestora, 'AG07', { periodo: MARCO }, 'xlsx').expect(200);
    const dados07 = lerXlsx(new Uint8Array(ag07.body)).cabecalhos;
    console.log('AG07 XLSX Dados:', JSON.stringify(dados07));
    console.log('AG07 XLSX Totais:', JSON.stringify(folhaXlsx(ag07.body, 'sheet2.xml')[0]));
    expect.soft(dados07, 'AG07, folha Dados').toEqual(expect.arrayContaining(['Data Agendada', 'Qtde Agendamentos', 'Não Executados', 'Executados']));

    // AG09: o rodapé do legado (profissional e dia) é "Total de Agendados", "Total Não Compareceram", "Total Sem Agenda".
    const ag09 = await exportar(gestora, 'AG09', { periodo: MARCO }, 'xlsx').expect(200);
    const totais09 = folhaXlsx(ag09.body, 'sheet2.xml')[0]!;
    console.log('AG09 XLSX Dados:', JSON.stringify(lerXlsx(new Uint8Array(ag09.body)).cabecalhos));
    console.log('AG09 XLSX Totais:', JSON.stringify(totais09));
    expect.soft(totais09, 'AG09, folha Totais').toEqual(expect.arrayContaining(['Total de Agendados', 'Total Não Compareceram', 'Total Sem Agenda']));

    // AG04: as colunas do legado são "Cotas" e "Utilizadas" (e o restante, "Total ... Restante").
    const ag04 = await exportar(gestora, 'AG04', { periodo: MARCO }, 'xlsx').expect(200);
    const dados04 = lerXlsx(new Uint8Array(ag04.body)).cabecalhos;
    console.log('AG04 XLSX Dados:', JSON.stringify(dados04));
    console.log('AG04 XLSX Totais:', JSON.stringify(folhaXlsx(ag04.body, 'sheet2.xml')[0]));
    expect.soft(dados04, 'AG04, folha Dados').toEqual(expect.arrayContaining(['Cotas', 'Utilizadas']));

    // Para a tabela de paridade (sem conferir): os outros AG no XLSX.
    for (const id of ['AG02', 'AG03', 'AG05', 'AG08']) {
      const r = await exportar(gestora, id, { periodo: MARCO, ...(id === 'AG02' || id === 'AG03' ? { situacao: [] } : {}) }, 'xlsx').expect(200);
      console.log(`${id} XLSX Dados:`, JSON.stringify(lerXlsx(new Uint8Array(r.body)).cabecalhos));
      console.log(`${id} XLSX Totais:`, JSON.stringify(folhaXlsx(r.body, 'sheet2.xml')[0]));
    }
  });

  it('CBO fora das sugestões: o cabeçalho da especialidade traz o nome da ocupação, como o legado, e não o código repetido', async () => {
    // AG07: "Especialidade: <CBO> <nome da ocupação>" (ex.: 225125 MEDICO CLINICO).
    const pdf07 = textoDoPdf((await exportar(gestora, 'AG07', { periodo: ABRIL }, 'pdf').expect(200)).body);
    const linha07 = pdf07.split('\n').find((l) => l.startsWith(`Especialidade: ${CBO_FORA}`));
    console.log('AG07 PDF:', JSON.stringify(linha07));
    expect.soft(linha07, 'AG07').toMatch(new RegExp(`^Especialidade: ${CBO_FORA} \\D`));

    // AG02: "Profissional: <código>-<nome>    Especialidade: <CBO>-<ocupação>".
    const pdf02 = textoDoPdf((await exportar(gestora, 'AG02', { periodo: ABRIL }, 'pdf').expect(200)).body);
    const linha02 = pdf02.split('\n').find((l) => l.includes(`Especialidade: ${CBO_FORA}`));
    console.log('AG02 PDF:', JSON.stringify(linha02));
    expect.soft(linha02, 'AG02').toMatch(new RegExp(`Especialidade: ${CBO_FORA}-\\D`));
  });

  it('AG04: só os dias com cota (o legado lista 881 linhas de agenda e dia em 194 datas no ano: nenhum fim de semana)', async () => {
    const r = (
      await t
        .http()
        .post('/api/relatorios/fixos/AG04/executar')
        .set(auth(gestora))
        .send({ valores: { periodo: { de: '2031-04-05', ate: ABRIL.ate } } })
        .expect(200)
    ).body as {
      linhas: Record<string, unknown>[];
    };
    const linhas = r.linhas.map((l) => [l['data:dia'] ?? l.data, l.agenda_codigo, l.total_cotas, l.total_utilizadas]);
    console.log('AG04 linhas:', JSON.stringify(linhas));
    // Sem cota e sem agendado (o sábado e o domingo, fora do turno), a linha não existe no legado.
    expect(linhas.filter((l) => l[2] === 0 && l[3] === 0)).toEqual([]);
  });

  it('AG04 de um ano no volume da UNIRG (36 agendas, uns 900 dias com cota): as linhas do legado cabem na tela; as do OmniSaúde passam do teto', async () => {
    // 36 agendas na unidade A, com a linha de todo dia de 2033 (como garantirDias grava): cota 6 num dia da semana por
    // agenda, semana sim, semana não (perto dos 880 dias de agenda da UNIRG num ano); 0 nos outros dias.
    await d.db.schedule.createMany({
      data: Array.from({ length: 36 }, (_, i) => ({ code: 20001 + i, unitId: d.unidades.a, professionalId: i % 2 ? d.profissionais.alice : d.profissionais.bento, name: `Volume ${i + 1}`, cbo: '225125' })),
    });
    await d.db.$executeRawUnsafe(
      `INSERT INTO schedule_days (id, schedule_id, date, capacity, blocked, offered, source)
       SELECT gen_random_uuid(), s.id, g::date, x.c, 0, x.c, 'GRADE'
         FROM schedules s
        CROSS JOIN generate_series(date '2033-01-01', date '2033-12-31', interval '1 day') g
        CROSS JOIN LATERAL (SELECT CASE WHEN extract(isodow FROM g)::int = 1 + s.code % 5 AND extract(week FROM g)::int % 2 = 0 THEN 6 ELSE 0 END AS c) x
        WHERE s.code BETWEEN 20001 AND 20036`,
    );
    const [{ comCota, todas }] = await d.db.$queryRawUnsafe<{ comCota: number; todas: number }[]>(
      `SELECT count(*) FILTER (WHERE d.offered > 0)::int AS "comCota", count(*)::int AS todas FROM schedule_days d JOIN schedules s ON s.id = d.schedule_id WHERE s.code BETWEEN 20001 AND 20036`,
    );
    const valores = { periodo: { de: '2033-01-01', ate: '2033-12-31' } };
    const inicio = Date.now();
    const r = (await t.http().post('/api/relatorios/fixos/AG04/executar').set(auth(gestora)).send({ valores }).expect(200)).body as { totalLinhas: number; truncado: boolean };
    const msTela = Date.now() - inicio;
    const pdf = await exportar(gestora, 'AG04', valores, 'pdf').expect(200);
    const paginas = (await PDFDocument.load(pdf.body)).getPageCount();
    console.log('AG04 2033:', JSON.stringify({ comCota, todas, totalLinhas: r.totalLinhas, truncado: r.truncado, msTela, paginasPdf: paginas }));
    // O legado: só as linhas com cota (881 linhas, 20 páginas no ano da UNIRG).
    expect.soft({ totalLinhas: r.totalLinhas, truncado: r.truncado }).toEqual({ totalLinhas: comCota, truncado: false });
  }, 120_000);
});

describe('verificação agv3: os documentos dizem o que as definições e o código fazem', () => {
  const ler = (arquivo: string) => readFileSync(resolve(RAIZ, arquivo), 'utf8');
  const linhaQueComeca = (texto: string, inicio: string) => texto.split('\n').find((l) => l.startsWith(inicio)) ?? '';
  /** Os trechos que ainda estão no texto (só eles saem na falha, e não o documento inteiro). */
  const presentes = (texto: string, trechos: string[]) => trechos.filter((x) => texto.includes(x));

  it('AGENDA.md (seção 13): a Qtde Agendamentos do AG07 conta o cancelado; o executado é o realizado; o "Não Compareceram" já foi escolhido', () => {
    const agenda = ler('docs/AGENDA.md');
    const linhas = ['| Qtde Agendamentos (AG07)', '| Executados (AG07)', '| Não Compareceram (AG09)'].map((x) => linhaQueComeca(agenda, x));
    // Decisões 52 e 59 (RELATORIOS.md), a definição do AG07 (sem filtro de cancelado) e a 0039 (executado = realized_at).
    expect(linhas.filter((l) => /sem os cancelados|atendimento encerrado|a entrega 4 escolhe/.test(l))).toEqual([]);
  });

  it('ATENDIMENTO.md (seção 11): o Código do Atendimento do AG09 fica vazio sem atendimento (decisão 53), e o aviso "até a entrega 4 refazer as visões" já não vale', () => {
    const atendimento = ler('docs/ATENDIMENTO.md');
    const codigo = linhaQueComeca(atendimento, '| Código do Atendimento (AG09)');
    expect.soft([codigo].filter((l) => l.includes('0, como o legado'))).toEqual([]);
    expect.soft(presentes(atendimento, ['**Até a entrega 4 refazer as visões**', '`PENDENCIA.codigoAtendimento`'])).toEqual([]);
  });

  it('RELATORIOS.md (pendências da entrega 4): a tela já usa o semValor e o aviso do detalhe escondido', () => {
    const relatorios = ler('docs/RELATORIOS.md');
    const web = ler('apps/web/src/components/relatorios/resultado-tabela.ts') + ler('apps/web/src/components/relatorios/resultado.tsx');
    // O código da tela já faz os dois (layout.semValor; o aviso "os grupos aparecem só com os totais").
    expect(web).toContain('layout.semValor');
    expect(web).toContain('os grupos aparecem só com os totais');
    expect(presentes(relatorios, ['a tabela do resultado mostra "Não informado" no grupo sem valor em vez do `semValor`', 'não vale quando as linhas só estão escondidas'])).toEqual([]);
  });

  it('PENDENCIAS.md: as perguntas e os riscos que a entrega 4 resolveu não continuam abertos com a regra antiga', () => {
    const pendencias = ler('docs/PENDENCIAS.md');
    const abertas = pendencias.split('\n').filter((l) => l.startsWith('- [ ]'));
    const antigas = abertas
      .filter((l) => l.includes('a "Qtde Agendamentos" fica sem os cancelados') || l.includes('Refazer as visões dos relatórios com o atendimento realizado') || l.includes('se "Não Compareceram" é a falta lançada'))
      .map((l) => l.slice(0, 140));
    expect(antigas).toEqual([]);
  });
});
