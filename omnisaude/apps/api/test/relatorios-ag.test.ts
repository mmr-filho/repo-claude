import { demoFixtures, type TenantPrisma } from '@omnisaude/database';
import { completeCpf, localDateString } from '@omnisaude/shared';
import {
  AG02,
  AG03,
  AG04,
  AG05,
  AG07,
  AG08,
  AG09,
  celulaCsv,
  colunasDoResultado,
  ERROS_RELATORIO,
  montarCsv,
  normalizarEspecificacao,
  totalizadoresDoResultado,
  type DefinicaoRelatorioFixo,
  type EspecificacaoNormalizada,
  type GrupoResultado,
  type ResultadoRelatorio,
  type ValorCelula,
} from '@omnisaude/shared/relatorios';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lerXlsx } from '../src/modules/migracao/leitura/xlsx';
import { EscritorXlsx } from '../src/modules/relatorios/exportacao/xlsx';
import { gruposDaPagina, montarGrupos, type GrupoLido, type GrupoMontado } from '../src/modules/relatorios/resultado';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, CODIGOS, criarDados, deBrasilia, FUSO, lerCsv, textoDoPdf, UNIDADE_A, UNIDADE_B, UNIDADE_EXTERNA, USUARIO_ANTIGO, type DadosRelatorios } from './helpers/relatorios';

/**
 * Os relatórios fixos AG02, AG03, AG04, AG05, AG07, AG08 e AG09 (Fase 1, entrega 4), como estão em RELATORIOS_FIXOS,
 * pela API (lista, detalhe, execução e exportação), sobre os dados sintéticos de helpers/relatorios.ts e mais a semana
 * de 24 a 28 de março de 2031 (`semanaDasDecisoes`), montada para as decisões da entrega 4: o cancelado que conta no
 * AG05 e no AG07 e fica fora do AG04 e do AG09; o remarcado só na data nova; a falta lançada nos "Não Executados"; o
 * realizado nos "Executados" e no "Atendido", com o acadêmico validado pelo preceptor (e o que ainda espera a validação,
 * "Não Atendido"); a situação em branco; o "Sem Agenda" só no total; o atendimento cancelado por engano fora de tudo e
 * a chegada desfeita devolvendo o agendamento; o dia de agenda sem agendado com os totais 0; o restante negativo e o
 * encaixe fora das utilizadas; a remarcação depois da falta no AG08; a situação "pendentes" do AG02 e do AG03; o escopo
 * de cada papel. Cada AG confere a tela com o PDF, o XLSX e o CSV (os mesmos números).
 *
 * A semana de 24 a 28 (agenda da manhã da Alice na A, 6 vagas nos dias 24, 25 e 26; solicitante A):
 *
 * | linha | código | dia | hora  | situação   | paciente | o quê                                                                        |
 * | ----- | ------ | --- | ----- | ---------- | -------- | ---------------------------------------------------------------------------- |
 * | x1    | 100021 | 24  | 08:00 | ATENDIDO   | 1        | atendimento encerrado, registro do acadêmico validado pela Alice (realizado) |
 * | x2    | 100022 | 24  | 08:20 | ATENDIDO   | 2        | atendimento encerrado, registro do acadêmico esperando o preceptor           |
 * | x3    | 100023 | 24  | 08:40 | CONFIRMADO | 3        | a chegada foi desfeita: o atendimento, cancelado, guarda de onde veio        |
 * | x4    | 100024 | 24  | 09:00 | FALTOU     | 4        | falta lançada; remarcado depois da falta para o x5 (evento em 25/03 10:00)   |
 * | x6    | 100026 | 24  | 09:20 | CANCELADO  | 5        | cancelado                                                                    |
 * | x7    | 100027 | 24  | 09:40 | AGENDADO   | 6        | encaixe                                                                      |
 * | x5    | 100025 | 26  | 09:00 | AGENDADO   | 4        | o novo do x4                                                                 |
 *
 * No dia 24, mais um atendimento sem agendamento da Alice (10:30, realizado) e um sem agendamento cancelado (11:00). O
 * dia 25 tem agenda e ninguém marcado.
 */

const enabled = await pgAvailable();

const MARCO = { de: '2031-03-10', ate: '2031-03-14' };
const SEMANA = { de: '2031-03-17', ate: '2031-03-21' };
const DECISOES = { de: '2031-03-24', ate: '2031-03-28' };
const MES = { de: '2031-03-01', ate: '2031-03-31' };
const INSTITUICAO = 'Consórcio Intermunicipal de Saúde Vale Verde';
const GESTORA = 'Íris Campos Gestora';
const SETE = ['AG02', 'AG03', 'AG04', 'AG05', 'AG07', 'AG08', 'AG09'];

/** Grava a semana de 24 a 28 de março (a tabela do comentário do arquivo); devolve os códigos dos atendimentos do x1 e do x2. */
async function semanaDasDecisoes(d: DadosRelatorios): Promise<{ x1: string; x2: string }> {
  const { db } = d;
  const dia = (data: string) => new Date(`${data}T00:00:00Z`);
  for (const data of ['2031-03-24', '2031-03-25', '2031-03-26']) await db.scheduleDay.create({ data: { scheduleId: d.agendas.manha, date: dia(data), capacity: 6, blocked: 0, offered: 6, source: 'GRADE' } });
  const academico = (await db.user.create({ data: { cpf: completeCpf('900000103'), name: 'Caio Acadêmico Teste', passwordHash: 'x' }, select: { id: true } })).id;
  const { recepcao, gestora } = d.usuarios;
  const marcar = async (code: number, data: string, hora: string, paciente: number, status: string, extra: Partial<TenantPrisma.AppointmentUncheckedCreateInput> = {}) => {
    const inicio = deBrasilia(data, hora);
    const ag = await db.appointment.create({
      data: {
        code,
        scheduleId: d.agendas.manha,
        unitId: d.unidades.a,
        requestingUnitId: d.unidades.a,
        patientId: d.pacientes[paciente]!.id,
        professionalId: d.profissionais.alice,
        date: dia(data),
        startsAt: inicio,
        endsAt: new Date(inicio.getTime() + 20 * 60_000),
        seat: 1,
        kind: 'PRIMEIRA_CONSULTA',
        status: status as 'AGENDADO',
        channel: 'RECEPCAO',
        createdBy: recepcao,
        createdAt: deBrasilia('2031-03-20', '09:00'),
        ...extra,
      },
      select: { id: true },
    });
    return ag.id;
  };
  const chegada = (hora: string) => ({ arrivedAt: deBrasilia('2031-03-24', hora), arrivedBy: recepcao });
  const x1 = await marcar(100021, '2031-03-24', '08:00', 0, 'ATENDIDO', chegada('07:50'));
  const x2 = await marcar(100022, '2031-03-24', '08:20', 1, 'ATENDIDO', chegada('08:10'));
  const x3 = await marcar(100023, '2031-03-24', '08:40', 2, 'CONFIRMADO', { confirmedAt: deBrasilia('2031-03-21', '10:00'), confirmedBy: recepcao, confirmationChannel: 'TELEFONE' });
  const x4 = await marcar(100024, '2031-03-24', '09:00', 3, 'FALTOU', { noShowAt: deBrasilia('2031-03-24', '18:00'), noShowBy: recepcao });
  await marcar(100026, '2031-03-24', '09:20', 4, 'CANCELADO', {
    cancelledAt: deBrasilia('2031-03-22', '10:00'),
    cancelledBy: recepcao,
    cancelChannel: 'TELEFONE',
    cancelReason: 'Pessoa pediu para desmarcar',
  });
  await marcar(100027, '2031-03-24', '09:40', 5, 'AGENDADO', { seat: null, extra: true, extraAuthorizedBy: gestora, extraReason: 'Encaixe autorizado pela coordenação' });
  const x5 = await marcar(100025, '2031-03-26', '09:00', 3, 'AGENDADO', { channel: 'TELEFONE', createdAt: deBrasilia('2031-03-25', '10:00'), rescheduledFromId: x4 });

  const atendimento = async (inicio: Date, extra: Partial<TenantPrisma.EncounterUncheckedCreateInput>) => {
    const e = await db.encounter.create({
      data: {
        unitId: d.unidades.a,
        patientId: d.pacientes[0]!.id,
        kind: 'AMBULATORIAL',
        status: 'ENCERRADO',
        responsibleId: d.profissionais.alice,
        startedAt: inicio,
        endedAt: new Date(inicio.getTime() + 20 * 60_000),
        createdBy: recepcao,
        ...extra,
      },
      select: { id: true, code: true },
    });
    return { id: e.id, codigo: String(e.code) };
  };
  // x1: o acadêmico registrou, enviou e a Alice (a preceptora, responsável pelo atendimento) validou: realizado.
  const a1 = await atendimento(deBrasilia('2031-03-24', '08:05'), { appointmentId: x1, academicId: academico });
  await db.clinicalNote.create({
    data: {
      encounterId: a1.id,
      authorId: d.profissionais.alice,
      academicId: academico,
      validatedBy: d.profissionais.alice,
      role: 'MEDICO',
      cbo: '225125',
      kind: 'SOAP',
      status: 'ASSINADO',
      submittedAt: deBrasilia('2031-03-24', '08:20'),
      signedAt: deBrasilia('2031-03-24', '08:30'),
    },
  });
  // x2: encerrado com o registro do acadêmico ainda com o preceptor (enviado e não validado): não realizado.
  const a2 = await atendimento(deBrasilia('2031-03-24', '08:25'), { appointmentId: x2, patientId: d.pacientes[1]!.id, academicId: academico });
  await db.clinicalNote.create({
    data: { encounterId: a2.id, authorId: academico, academicId: academico, role: 'ACADEMICO', cbo: '225125', kind: 'SOAP', status: 'RASCUNHO', submittedAt: deBrasilia('2031-03-24', '08:40') },
  });
  // x3: a chegada foi desfeita (o atendimento aberto na chegada, cancelado, guarda o agendamento em former_appointment_id;
  // o agendamento voltou a confirmado).
  await atendimento(deBrasilia('2031-03-24', '08:45'), {
    status: 'CANCELADO',
    endedAt: null,
    patientId: d.pacientes[2]!.id,
    formerAppointmentId: x3,
    cancelledAt: deBrasilia('2031-03-24', '08:50'),
    cancelledBy: recepcao,
    cancelReason: 'Chegada registrada na pessoa errada',
  });
  await db.appointmentEvent.create({
    data: {
      appointmentId: x3,
      kind: 'CHEGADA_ANULADA',
      at: deBrasilia('2031-03-24', '08:50'),
      userId: recepcao,
      role: 'RECEPCAO',
      unitId: d.unidades.a,
      channel: 'RECEPCAO',
      reason: 'Chegada registrada na pessoa errada',
    },
  });
  // x4 faltou e foi remarcado depois da falta (continua FALTOU; o novo é o x5).
  await db.appointmentEvent.create({
    data: {
      appointmentId: x4,
      kind: 'REMARCADO',
      at: deBrasilia('2031-03-25', '10:00'),
      userId: recepcao,
      role: 'RECEPCAO',
      unitId: d.unidades.a,
      channel: 'TELEFONE',
      reason: 'Pediu outro dia depois da falta',
      data: { de: deBrasilia('2031-03-24', '09:00').toISOString(), para: x5, novoInicio: deBrasilia('2031-03-26', '09:00').toISOString(), novaAgendaId: d.agendas.manha },
    },
  });
  // Sem agendamento no dia 24: um realizado (entra no "Sem Agenda") e um cancelado (não entra em nada).
  const avulso = await atendimento(deBrasilia('2031-03-24', '10:30'), { kind: 'DOMICILIAR', patientId: d.pacientes[5]!.id });
  await db.clinicalNote.create({ data: { encounterId: avulso.id, authorId: d.profissionais.alice, role: 'MEDICO', cbo: '225125', kind: 'SOAP', status: 'ASSINADO', signedAt: deBrasilia('2031-03-24', '10:50') } });
  await atendimento(deBrasilia('2031-03-24', '11:00'), {
    status: 'CANCELADO',
    patientId: d.pacientes[4]!.id,
    cancelledAt: deBrasilia('2031-03-24', '11:05'),
    cancelledBy: recepcao,
    cancelReason: 'Aberto por engano',
  });
  return { x1: a1.codigo, x2: a2.codigo };
}

/** As linhas de uma folha do XLSX (`xl/worksheets/<nome>`), célula a célula (o número como texto; a célula vazia, ''). */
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

/** O texto do total no rodapé (os números destes dados não passam de mil). */
const textoTotal = (v: ValorCelula | undefined) => (v === null || v === undefined ? '' : String(v));

/**
 * A tela do AG09 em páginas de 200 linhas (`gruposDaPagina`): o grupo que só tem linhas escondidas no detalhe (o "Sem
 * Agenda" e o dia de agenda sem agendado) aparece numa página e na mesma do grupo de fora, também quando o de fora não
 * tem linha que apareça e fica no fim do relatório ou na virada da página. O PDF, o XLSX e o CSV usam todos os grupos
 * (`montarGrupos`); a tela, só os da página. Grupos montados à mão (os valores, só o nome).
 */
describe('AG09 na tela: cada grupo aparece numa página, a do grupo de fora (gruposDaPagina)', () => {
  const spec = normalizarEspecificacao(AG09.especificacao);
  const PERIODO = { de: '2031-03-01', ate: '2031-03-31' };
  const tot = (agendados: number, naoCompareceram: number, semAgenda: number): Record<string, ValorCelula> => ({ agendados, nao_compareceram: naoCompareceram, sem_agenda: semAgenda });
  const id = (...partes: (string | null)[]) => partes.map((p) => JSON.stringify([p]));
  const grupo = (nivel: number, caminho: string[], linhas: number, totais: Record<string, ValorCelula>): GrupoLido => ({ nivel, caminho, valores: { nome: JSON.parse(caminho.at(-1) ?? '[null]')[0] }, linhas, totais });
  const chave = (g: { nivel: number; inicio: number; valores: Record<string, ValorCelula> }) => `${g.nivel}:${g.inicio}:${JSON.stringify(g.valores)}`;
  /** Cada grupo (nível e nome) com as páginas da tela em que ele aparece. */
  function naTela(contagens: GrupoLido[]): string[] {
    const { grupos, totalLinhas } = montarGrupos(spec, { niveis: 3, contagens, periodo: PERIODO });
    const paginas = Array.from({ length: Math.max(1, Math.ceil(totalLinhas / 200)) }, (_, p) => new Set(gruposDaPagina(grupos, p * 200, Math.min(p * 200 + 200, totalLinhas), totalLinhas).map(chave)));
    return grupos.map((g: GrupoMontado) => `${g.nivel} ${String(g.valores.nome)}: ${paginas.flatMap((s, p) => (s.has(chave(g)) ? [p + 1] : [])).join(' e ') || 'nenhuma'}`);
  }

  it('o "Sem profissional" no fim do relatório, só com o "Sem Agenda", aparece com o dia (e o total)', () => {
    expect(
      naTela([
        grupo(0, [], 2, tot(2, 1, 1)),
        grupo(1, id('UBS'), 2, tot(2, 1, 1)),
        grupo(2, id('UBS', 'Carlos'), 2, tot(2, 1, 0)),
        grupo(3, id('UBS', 'Carlos', '2031-03-13'), 2, tot(2, 1, 0)),
        // O atendimento sem agendamento e sem responsável: a linha não aparece no detalhe e conta no "Total Sem Agenda".
        grupo(2, id('UBS', null), 0, tot(0, 0, 1)),
        grupo(3, id('UBS', null, '2031-03-13'), 0, tot(0, 0, 1)),
      ]),
    ).toEqual(['1 UBS: 1', '2 Carlos: 1', '3 2031-03-13: 1', '2 null: 1', '3 2031-03-13: 1']);
  });

  it('a profissional sem agendado no fim, só com os dias de agenda (totais 0), aparece com os dias', () => {
    expect(
      naTela([
        grupo(0, [], 3, tot(3, 3, 0)),
        grupo(1, id('UBS'), 3, tot(3, 3, 0)),
        grupo(2, id('UBS', 'Helena'), 3, tot(3, 3, 0)),
        grupo(3, id('UBS', 'Helena', '2031-03-19'), 3, tot(3, 3, 0)),
        grupo(2, id('UBS', 'Zuleide'), 0, tot(0, 0, 0)),
        grupo(3, id('UBS', 'Zuleide', '2031-03-16'), 0, tot(0, 0, 0)),
        grupo(3, id('UBS', 'Zuleide', '2031-03-23'), 0, tot(0, 0, 0)),
      ]),
    ).toEqual(['1 UBS: 1', '2 Helena: 1', '3 2031-03-19: 1', '2 Zuleide: 1', '3 2031-03-16: 1', '3 2031-03-23: 1']);
  });

  it('a última unidade, só com o "Sem Agenda", aparece com o profissional e o dia', () => {
    expect(
      naTela([
        grupo(0, [], 1, tot(1, 0, 1)),
        grupo(1, id('Policlínica'), 1, tot(1, 0, 0)),
        grupo(2, id('Policlínica', 'Marcos'), 1, tot(1, 0, 0)),
        grupo(3, id('Policlínica', 'Marcos', '2031-03-13'), 1, tot(1, 0, 0)),
        grupo(1, id('UBS'), 0, tot(0, 0, 1)),
        grupo(2, id('UBS', 'Carlos'), 0, tot(0, 0, 1)),
        grupo(3, id('UBS', 'Carlos', '2031-03-13'), 0, tot(0, 0, 1)),
      ]),
    ).toEqual(['1 Policlínica: 1', '2 Marcos: 1', '3 2031-03-13: 1', '1 UBS: 1', '2 Carlos: 1', '3 2031-03-13: 1']);
  });

  it('na virada da página, os dias da profissional sem agendado saem na página do cabeçalho dela (a do fim da unidade)', () => {
    // A Policlínica termina na linha 200 (o fim da página 1) com a Zuleide sem agendado; a UBS começa na página 2. No meio
    // da unidade, o grupo sem linha vai para a página da linha seguinte (a Paula, na página 3).
    expect(
      naTela([
        grupo(0, [], 460, tot(460, 0, 0)),
        grupo(1, id('Policlínica'), 200, tot(200, 0, 0)),
        grupo(2, id('Policlínica', 'Marcos'), 200, tot(200, 0, 0)),
        grupo(3, id('Policlínica', 'Marcos', '2031-03-14'), 200, tot(200, 0, 0)),
        grupo(2, id('Policlínica', 'Zuleide'), 0, tot(0, 0, 0)),
        grupo(3, id('Policlínica', 'Zuleide', '2031-03-16'), 0, tot(0, 0, 0)),
        grupo(1, id('UBS'), 260, tot(260, 0, 0)),
        grupo(2, id('UBS', 'Carlos'), 200, tot(200, 0, 0)),
        grupo(3, id('UBS', 'Carlos', '2031-03-15'), 200, tot(200, 0, 0)),
        grupo(2, id('UBS', 'Olga'), 0, tot(0, 0, 0)),
        grupo(3, id('UBS', 'Olga', '2031-03-17'), 0, tot(0, 0, 0)),
        grupo(2, id('UBS', 'Paula'), 60, tot(60, 0, 0)),
        grupo(3, id('UBS', 'Paula', '2031-03-18'), 60, tot(60, 0, 0)),
      ]),
    ).toEqual(['1 Policlínica: 1', '2 Marcos: 1', '3 2031-03-14: 1', '2 Zuleide: 1', '3 2031-03-16: 1', '1 UBS: 2 e 3', '2 Carlos: 2', '3 2031-03-15: 2', '2 Olga: 3', '3 2031-03-17: 3', '2 Paula: 3', '3 2031-03-18: 3']);
  });
});

/** As linhas da aba Totais do AG09 com "Sem profissional" na coluna do profissional: o nível e o código. */
function semProfissional(folha: string[][]): string[][] {
  const colunas = colunasDoResultado(normalizarEspecificacao(AG09.especificacao));
  const titulo = (chave: string) => folha[0]!.indexOf(colunas.find((c) => c.chave === chave)!.rotulo);
  const nome = titulo('profissional');
  const codigo = titulo('profissional_codigo');
  return folha.slice(1).flatMap((l) => (l[nome] === 'Sem profissional' ? [[l[0] ?? '', l[codigo] ?? '']] : []));
}

/**
 * A aba Totais do XLSX do AG09 (PENDENCIAS-181): o grupo sem valor sai com o texto do PDF (o `semValor` do layout, sem
 * o "Profissional: " que a coluna já tem no título), pelo mesmo critério do PDF: nenhum campo do cabeçalho do grupo com
 * valor. Antes, a célula ficava vazia. Grupos montados à mão (nomes inventados), sem banco.
 */
describe('AG09 na aba Totais do XLSX: o grupo sem profissional com o texto do PDF', () => {
  const spec = normalizarEspecificacao(AG09.especificacao);
  const colunas = colunasDoResultado(spec);
  const rotulo = (chave: string) => colunas.find((c) => c.chave === chave)!.rotulo;
  const unidade = { unidade: 'UBS Sintética', unidade_codigo: '101' };
  const zero = { agendados: 0, nao_compareceram: 0, sem_agenda: 0 };
  const grupo = (nivel: number, valores: Record<string, ValorCelula>, totais: Record<string, ValorCelula> = zero) => ({ nivel, valores, inicio: 0, linhas: 0, totais, caminho: '', pai: { inicio: 0, fim: 0 } });
  const dia = (profissional: Record<string, ValorCelula>) => ({ ...unidade, ...profissional, 'data:dia': '2031-03-13' });

  it('o grupo sem nome e sem código (e o dia dentro dele): "Sem profissional" na coluna do profissional, o código vazio; só com o código, como no PDF, sem o texto', async () => {
    const carla = { profissional: 'Carla Sintética', profissional_codigo: '501' };
    const ninguem = { profissional: null, profissional_codigo: null };
    const soCodigo = { profissional: null, profissional_codigo: '777' };
    const sem = { ...zero, sem_agenda: 1 };
    const escritor = new EscritorXlsx({
      instituicao: 'Instituição Sintética',
      titulo: AG09.titulo,
      spec,
      colunas,
      totalizadores: totalizadoresDoResultado(spec),
      layout: AG09.layout,
      filtrosDescritos: ['Período: 01/03/2031 a 31/03/2031'],
      escopo: 'Rede',
      geradoEm: '22/12/2026 10:00',
      usuario: 'Pessoa Sintética Gestora',
      fixo: true,
    });
    escritor.inicio({
      totalLinhas: 0,
      grupos: [
        grupo(1, unidade, { ...zero, sem_agenda: 2 }),
        grupo(2, { ...unidade, ...carla }),
        grupo(3, dia(carla)),
        grupo(2, { ...unidade, ...ninguem }, sem),
        grupo(3, dia(ninguem), sem),
        grupo(2, { ...unidade, ...soCodigo }, sem),
        grupo(3, dia(soCodigo), sem),
      ] as never,
      totalGeral: null,
    });
    const totais = folhaXlsx(await escritor.arquivo(), 'sheet2.xml');
    const [titulos, ...linhas] = totais;
    const nome = titulos!.indexOf(rotulo('profissional'));
    const codigo = titulos!.indexOf(rotulo('profissional_codigo'));
    expect(nome).toBeGreaterThan(0);
    expect(codigo).toBeGreaterThan(0);
    expect(linhas.map((l) => [l[0], l[nome] ?? '', l[codigo] ?? ''])).toEqual([
      ['1', '', ''],
      ['2', 'Carla Sintética', '501'],
      ['3', 'Carla Sintética', '501'],
      ['2', 'Sem profissional', ''],
      ['3', 'Sem profissional', ''],
      // No PDF, "Profissional: 777": o cabeçalho tem valor, e o texto do grupo sem valor não sai.
      ['2', '', '777'],
      ['3', '', '777'],
    ]);
    expect(totais.flat().filter((c) => /Não informado|Profissional: /.test(c))).toEqual([]);
  });

  it('o critério é o do PDF, não o valor do campo do nível: o cabeçalho que repete a unidade tem valor, e o texto do grupo sem valor não sai', async () => {
    // Um layout sintético em que o cabeçalho do profissional repete a unidade (um campo do nível de fora): sem o
    // profissional, o PDF imprime "Profissional: UBS Sintética" e não o `semValor`; a aba Totais faz o mesmo.
    const [unidadeDoLayout, profissionalDoLayout, ...resto] = AG09.layout.grupos;
    const layout = { ...AG09.layout, grupos: [unidadeDoLayout!, { ...profissionalDoLayout!, cabecalho: [{ texto: 'Profissional: ' }, { campo: 'unidade', separador: ' - ' }, { campo: 'profissional' }] }, ...resto] };
    const escritor = new EscritorXlsx({
      instituicao: 'Instituição Sintética',
      titulo: AG09.titulo,
      spec,
      colunas,
      totalizadores: totalizadoresDoResultado(spec),
      layout,
      filtrosDescritos: [],
      escopo: 'Rede',
      geradoEm: '22/12/2026 10:00',
      usuario: 'Pessoa Sintética Gestora',
      fixo: true,
    });
    const ninguem = { profissional: null, profissional_codigo: null };
    escritor.inicio({ totalLinhas: 0, grupos: [grupo(1, unidade), grupo(2, { ...unidade, ...ninguem }), grupo(3, dia(ninguem))] as never, totalGeral: null });
    const [titulos, ...linhas] = folhaXlsx(await escritor.arquivo(), 'sheet2.xml');
    const nome = titulos!.indexOf(rotulo('profissional'));
    expect(linhas.map((l) => [l[0], l[nome] ?? ''])).toEqual([
      ['1', ''],
      ['2', ''],
      ['3', ''],
    ]);
  });
});

describe.runIf(enabled)('relatórios fixos AG02 a AG09 (entrega 4)', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  /** Códigos dos atendimentos do x1 e do x2 da semana de 24. */
  let codigos: { x1: string; x2: string };
  let gestora: string;
  let recepcao: string;
  let recepcaoB: string;
  let medica: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const executar = (token: string, id: string, valores: Record<string, unknown>) => t.http().post(`/api/relatorios/fixos/${id}/executar`).set(auth(token)).send({ valores });
  const exportar = (token: string, id: string, valores: Record<string, unknown>, formato: string) =>
    t.http().post(`/api/relatorios/fixos/${id}/exportar`).set(auth(token)).send({ valores, formato }).buffer(true).parse(binario);
  const hoje = () => localDateString(new Date(), FUSO);
  const mascara = (c: string) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
  const cpf = demoFixtures.STAFF.find((x) => x.key === 'recepcao')!.cpf;
  const resultado = async (token: string, def: DefinicaoRelatorioFixo, valores: Record<string, unknown>) => (await executar(token, def.id, valores).expect(200)).body as ResultadoRelatorio;
  const resumo = (grupos: GrupoResultado[], chaves: string[]) => grupos.map((g) => [g.nivel, g.inicio, g.linhas, ...chaves.map((k) => g.totais[k])]);

  /**
   * A tela, o PDF, o XLSX e o CSV do mesmo pedido: as mesmas linhas e os mesmos totais. No PDF: a orientação, o
   * cabeçalho (instituição, título, período e filtros, "Gerado em", "Página X de Y"), o usuário no rodapé e o rodapé de
   * cada grupo com os rótulos da definição e os números da tela; no XLSX, as linhas (Dados), os grupos com os totais
   * (Totais) e os filtros; no CSV, cada célula como a tela mostra.
   */
  async function conferirArquivos(token: string, def: DefinicaoRelatorioFixo, valores: Record<string, unknown>, usuario = GESTORA) {
    const tela = await resultado(token, def, valores);
    expect(tela.totalLinhas).toBeLessThanOrEqual(tela.tamanhoPagina);

    const pdfRes = await exportar(token, def.id, valores, 'pdf').expect(200);
    expect(pdfRes.headers['content-type']).toMatch(/^application\/pdf/);
    expect(Number(pdfRes.headers['x-total-rows'])).toBe(tela.totalLinhas);
    const pdf = await PDFDocument.load(pdfRes.body);
    const n = pdf.getPageCount();
    for (const pagina of pdf.getPages()) expect(pagina.getWidth() > pagina.getHeight(), def.id).toBe(def.layout.orientacao === 'paisagem');
    const texto = textoDoPdf(pdfRes.body);
    for (const trecho of [INSTITUICAO, def.titulo, ...tela.filtrosDescritos, 'Gerado em ', `Página 1 de ${n}`, `Página ${n} de ${n}`, `Usuário: ${usuario}`]) expect(texto, `${def.id}: ${trecho}`).toContain(trecho);
    for (const g of tela.grupos) {
      const rodape = def.layout.grupos[g.nivel - 1]?.rodape ?? [];
      if (rodape.length) expect(texto, def.id).toContain(rodape.map((x) => `${x.rotulo}: ${textoTotal(g.totais[x.totalizador])}`).join('     '));
    }
    if (def.layout.totaisGerais.length) expect(texto, def.id).toContain(def.layout.totaisGerais.map((x) => `${x.rotulo}: ${textoTotal(tela.totalGeral?.[x.totalizador])}`).join('     '));
    else expect(texto, def.id).not.toContain('Total geral');

    const xlsxRes = await exportar(token, def.id, valores, 'xlsx').expect(200);
    const xlsx = lerXlsx(new Uint8Array(xlsxRes.body));
    expect(xlsx.cabecalhos).toEqual(colunasDoResultado(tela.especificacao as EspecificacaoNormalizada).map((c) => c.rotulo));
    expect([...xlsx.linhas()]).toHaveLength(tela.totalLinhas);
    const totais = tela.grupos.length ? folhaXlsx(xlsxRes.body, 'sheet2.xml') : [];
    if (tela.grupos.length) {
      const titulos = totais[0]!;
      const coluna = (rotulo: string) => titulos.indexOf(rotulo);
      const linhas = totais.slice(1, 1 + tela.grupos.length);
      // Os mesmos grupos da tela (estes dados cabem numa página): nenhum fica só nos arquivos.
      expect(totais.length - 1, `${def.id}: os grupos da aba Totais`).toBe(tela.grupos.length + (tela.totalGeral ? 1 : 0));
      expect(linhas.map((l) => Number(l[0]))).toEqual(tela.grupos.map((g) => g.nivel));
      expect(linhas.map((l) => Number(l[coluna('Linhas')]))).toEqual(tela.grupos.map((g) => g.linhas));
      for (const tz of tela.totalizadores)
        expect(
          linhas.map((l) => Number(l[coluna(tz.rotulo)] || 0)),
          `${def.id}: ${tz.rotulo}`,
        ).toEqual(tela.grupos.map((g) => Number(g.totais[tz.chave] ?? 0)));
    }
    const filtros = folhaXlsx(xlsxRes.body, 'sheet3.xml').map((l) => l[1]);
    for (const f of [def.titulo, ...tela.filtrosDescritos, usuario]) expect(filtros, def.id).toContain(f);
    expect(
      filtros.find((f) => f?.startsWith(INSTITUICAO)),
      def.id,
    ).toBeDefined();
    expect(filtros[filtros.length - 1], def.id).toBe(String(tela.totalLinhas));

    const csv = lerCsv((await exportar(token, def.id, valores, 'csv').expect(200)).body.toString('utf8'));
    expect(csv[0]).toEqual(xlsx.cabecalhos);
    expect(csv.slice(1)).toEqual(tela.linhas.map((l) => lerCsv(montarCsv([tela.colunas.map((c) => celulaCsv(l[c.chave] ?? null, c))]))[0]));
    return { tela, texto, paginas: n, totais, cabecalhosXlsx: xlsx.cabecalhos, arquivo: pdfRes.headers['content-disposition'] as string };
  }

  beforeAll(async () => {
    t = await startTestApp('relatorios_ag');
    d = await criarDados(t);
    codigos = await semanaDasDecisoes(d);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcao = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
    recepcaoB = await t.login('recepcao', UNIDADE_B, 'RECEPCAO');
    medica = await t.login('medica', UNIDADE_A, 'MEDICO');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('a lista mostra os sete para a gestão e a recepção, com a busca; o médico não tem relatórios; o detalhe traz o formulário', async () => {
    const lista = async (token: string, busca = '') =>
      (
        await t
          .http()
          .get(`/api/relatorios/fixos${busca ? `?busca=${encodeURIComponent(busca)}` : ''}`)
          .set(auth(token))
          .expect(200)
      ).body.itens as Record<string, unknown>[];
    for (const token of [gestora, recepcao]) {
      const itens = await lista(token);
      expect(itens.map((i) => i.id)).toEqual(SETE);
      expect(itens.every((i) => i.disponivel === true && (i.motivos as string[]).length === 0 && i.categoria === 'Agenda')).toBe(true);
    }
    expect((await lista(gestora)).map((i) => [i.codigo, i.orientacao, i.fonte])).toEqual([
      ['AG02', 'paisagem', 'agendamentos'],
      ['AG03', 'paisagem', 'agendamentos'],
      ['AG04', 'retrato', 'vagas'],
      ['AG05', 'retrato', 'agendamentos'],
      ['AG07', 'retrato', 'agendamentos'],
      ['AG08', 'paisagem', 'remarcacoes'],
      ['AG09', 'retrato', 'conferencia'],
    ]);
    const busca = async (termo: string) => (await lista(recepcao, termo)).map((i) => i.id);
    expect(await busca('cotas')).toEqual(['AG04']);
    expect(await busca('faltosos')).toEqual(['AG07', 'AG09']);
    expect(await busca('conferência')).toEqual(['AG09']);
    expect(await busca('reagendamento')).toEqual(['AG08']);
    expect(await busca('marcadas x realizadas')).toEqual(['AG07']);
    expect(await busca('por unidade')).toContain('AG02');
    expect(await busca('por data')).toEqual(expect.arrayContaining(['AG03', 'AG05']));

    // O médico não tem relatorios.ler: nem a lista, nem o relatório.
    expect((await t.http().get('/api/relatorios/fixos').set(auth(medica)).expect(403)).body.code).toBe('PROIBIDO');
    await executar(medica, 'AG02', { periodo: MARCO }).expect(403);

    const detalhe = (await t.http().get('/api/relatorios/fixos/AG02').set(auth(recepcao)).expect(200)).body;
    expect(detalhe).toMatchObject({
      id: 'AG02',
      codigo: 'AG02',
      titulo: AG02.titulo,
      descricao: AG02.descricao,
      orientacao: 'paisagem',
      disponivel: true,
      valoresIniciais: { periodo: { de: hoje(), ate: hoje() }, digitacao: { de: null, ate: null }, situacao: ['AGENDADO', 'CONFIRMADO'] },
    });
    expect(detalhe.formulario.map((f: { rotulo: string }) => f.rotulo)).toEqual(['Dt. Agendamento', 'Dt. Digitação', 'Situação']);
    expect(detalhe.layout).toEqual(AG02.layout);
    const ag09 = (await t.http().get('/api/relatorios/fixos/AG09').set(auth(gestora)).expect(200)).body;
    expect(ag09.valoresIniciais.periodo.de).toBe(`${hoje().slice(0, 7)}-01`);
    // O formulário inválido: 400 por campo.
    const sem = await executar(gestora, 'AG04', {}).expect(400);
    expect(sem.body).toMatchObject({ code: 'FORMULARIO_INVALIDO', message: ERROS_RELATORIO.FORMULARIO_INVALIDO.mensagem });
    expect(sem.body.details.map((e: { campo: string }) => e.campo)).toEqual(['periodo']);
    const situacao = await executar(gestora, 'AG03', { periodo: MARCO, situacao: ['PENDENTE'] }).expect(400);
    expect(situacao.body.details.map((e: { campo: string }) => e.campo)).toEqual(['situacao']);
  });

  it('AG02: quatro níveis com os códigos, o prontuário, quem marcou e o formulário no cabeçalho; a recepção, sem o CPF', async () => {
    const r = await resultado(gestora, AG02, { periodo: MARCO, digitacao: { de: '2031-03-01', ate: null }, situacao: [] });
    expect(r).toMatchObject({ titulo: AG02.titulo, totalLinhas: 10, totalGeral: null, escopo: { tipo: 'rede' } });
    expect(r.filtrosDescritos).toEqual(['Dt. Agendamento: 10/03/2031 a 14/03/2031', 'Dt. Digitação: a partir de 01/03/2031']);
    expect(r.layout).toEqual(AG02.layout);
    // Na manhã da A, a solicitante A (4) e a B (o nº 1); na pediatria da B, a externa (o nº 8) e a própria B.
    expect(resumo(r.grupos, ['agendamentos'])).toEqual([
      [1, 0, 7, 7],
      [2, 0, 7, 7],
      [3, 0, 5, 5],
      [4, 0, 4, 4],
      [4, 4, 1, 1],
      [3, 5, 2, 2],
      [4, 5, 2, 2],
      [1, 7, 3, 3],
      [2, 7, 3, 3],
      [3, 7, 3, 3],
      [4, 7, 1, 1],
      [4, 8, 2, 2],
    ]);
    expect(r.grupos[1]!.valores).toEqual({
      unidade_realizadora: UNIDADE_A,
      unidade_realizadora_codigo: CODIGOS.unidadeA,
      profissional: 'Alice Teste Relatório',
      profissional_codigo: CODIGOS.alice,
      cbo: '225125',
      especialidade: '225125',
    });
    expect(r.grupos[3]!.valores).toMatchObject({ agenda: 'Clínica geral manhã', agenda_codigo: String(CODIGOS.agendas.manha), unidade_solicitante: UNIDADE_A, unidade_solicitante_codigo: CODIGOS.unidadeA });
    expect(r.grupos[4]!.valores).toMatchObject({ unidade_solicitante: UNIDADE_B, unidade_solicitante_codigo: '9990028' });
    expect(r.grupos[8]!.valores).toMatchObject({ profissional: 'Bento Teste Relatório', profissional_codigo: null });
    expect(r.grupos[10]!.valores).toMatchObject({ unidade_solicitante: UNIDADE_EXTERNA, unidade_solicitante_codigo: '9990044' });
    const linhas = r.linhas;
    // No grupo, pela data e pela hora.
    expect(linhas.map((l) => `${l.data_agendada} ${l.hora_inicial}`)).toEqual([
      '2031-03-10 08:20',
      '2031-03-10 08:40',
      '2031-03-12 09:00',
      '2031-03-14 22:00',
      '2031-03-10 08:00',
      '2031-03-10 14:00',
      '2031-03-12 15:00',
      '2031-03-10 10:00',
      '2031-03-11 10:00',
      '2031-03-13 10:00',
    ]);
    // O prontuário é o da unidade realizadora (o mais antigo); quem marcou: o usuário, o do sistema anterior ou o canal.
    expect(linhas[4]).toMatchObject({ prontuario: '000123', paciente_codigo: 'T0001', paciente: 'Ana Zulmira Teste', paciente_sexo: 'F', marcado_por: 'Ana Paula Recepção', marcado_por_cpf: cpf });
    expect(linhas[0]).toMatchObject({ paciente_codigo: 'T0002', prontuario: null });
    expect(linhas[6]).toMatchObject({ paciente_codigo: 'T0006', marcado_por: 'WhatsApp', marcado_por_cpf: null });
    expect(linhas[7]).toMatchObject({ paciente_codigo: 'T0002', prontuario: '777' });
    expect(linhas[9]).toMatchObject({ paciente_codigo: 'T0004', marcado_por: USUARIO_ANTIGO.nome, marcado_por_cpf: USUARIO_ANTIGO.cpf });
    // Data de digitação depois da marcação: nada.
    expect((await resultado(gestora, AG02, { periodo: MARCO, digitacao: { de: '2031-03-02' }, situacao: [] })).totalLinhas).toBe(0);
    const run = await d.db.reportRun.findUniqueOrThrow({ where: { id: r.execucaoId } });
    expect(run).toMatchObject({ origin: 'FIXO', reportId: 'AG02', modelId: null, title: AG02.titulo, rowCount: 10, ok: true });
    expect(await d.db.auditEntry.count({ where: { action: 'relatorio.executar', entityId: run.id } })).toBe(1);

    // A recepção: o CPF de quem marcou sai da especificação e do arquivo (o resto fica); o escopo é a unidade.
    const rec = await resultado(recepcao, AG02, { periodo: MARCO, situacao: [] });
    expect(rec).toMatchObject({ totalLinhas: 7, escopo: { tipo: 'unidade', unidade: { nome: UNIDADE_A } } });
    expect(rec.colunas.map((c) => c.chave)).not.toContain('marcado_por_cpf');
    expect(rec.especificacao.colunas.map((c) => c.campo)).not.toContain('marcado_por_cpf');
    expect(JSON.stringify(rec)).not.toContain(cpf);
  });

  it('AG02 e AG03: a situação abre com os pendentes (agendado e confirmado sem chegada) e troca para ver os outros', async () => {
    // A semana de 24: pendentes são o x3 (a chegada desfeita voltou a confirmado), o encaixe x7 e o x5 (o novo do faltoso).
    const pendentes = await resultado(gestora, AG02, { periodo: DECISOES, situacao: ['AGENDADO', 'CONFIRMADO'] });
    expect(pendentes.linhas.map((l) => `${l.data_agendada} ${l.hora_inicial} ${l.paciente_codigo}`)).toEqual(['2031-03-24 08:40 T0003', '2031-03-24 09:40 T0006', '2031-03-26 09:00 T0004']);
    expect(pendentes.filtrosDescritos).toEqual(['Dt. Agendamento: 24/03/2031 a 28/03/2031', 'Situação: Agendado ou Confirmado']);
    expect(resumo(pendentes.grupos, ['agendamentos']).filter((g) => (g[0] as number) <= 2)).toEqual([
      [1, 0, 3, 3],
      [2, 0, 3, 3],
    ]);
    const situacoes = async (valores: string[], periodo = DECISOES) => (await resultado(gestora, AG02, { periodo, situacao: valores })).linhas.map((l) => l.hora_inicial);
    // Sem escolha, todas: o atendido, o que espera o preceptor, a chegada desfeita, a falta, o cancelado e o encaixe.
    expect(await situacoes([])).toEqual(['08:00', '08:20', '08:40', '09:00', '09:20', '09:40', '09:00']);
    expect(await situacoes(['ATENDIDO'])).toEqual(['08:00', '08:20']);
    expect(await situacoes(['FALTOU'])).toEqual(['09:00']);
    expect(await situacoes(['CANCELADO'])).toEqual(['09:20']);
    expect(await situacoes(['REMARCADO'], SEMANA)).toEqual(['09:00', '10:00']);
    const cancelados = await resultado(gestora, AG02, { periodo: DECISOES, situacao: ['CANCELADO', 'REMARCADO'] });
    expect(cancelados.filtrosDescritos).toContain('Situação: Cancelado ou Remarcado');

    // AG03: por data, profissional e unidade, com os mesmos pendentes.
    const ag03 = await resultado(gestora, AG03, { periodo: DECISOES, situacao: ['AGENDADO', 'CONFIRMADO'] });
    expect(ag03.filtrosDescritos).toEqual(['Período: 24/03/2031 a 28/03/2031', 'Situação: Agendado ou Confirmado']);
    expect(ag03.grupos.map((g) => [g.nivel, g.valores['data_agendada:dia'], g.linhas, g.totais.agendamentos])).toEqual([
      [1, '2031-03-24', 2, 2],
      [2, '2031-03-24', 2, 2],
      [3, '2031-03-24', 2, 2],
      [1, '2031-03-26', 1, 1],
      [2, '2031-03-26', 1, 1],
      [3, '2031-03-26', 1, 1],
    ]);
    expect(ag03.linhas.map((l) => [l.agendamento_codigo, l.unidade_solicitante, l.paciente_codigo])).toEqual([
      ['100023', UNIDADE_A, 'T0003'],
      ['100027', UNIDADE_A, 'T0006'],
      ['100025', UNIDADE_A, 'T0004'],
    ]);
    expect((await resultado(gestora, AG03, { periodo: DECISOES, situacao: [] })).totalLinhas).toBe(7);
  });

  it('AG02 em PDF, XLSX e CSV: paisagem, os quatro níveis com os códigos, as colunas e os subtotais; a recepção sem o CPF', async () => {
    const { texto, arquivo } = await conferirArquivos(gestora, AG02, { periodo: MARCO, situacao: [] });
    expect(arquivo).toBe(`attachment; filename="relatorio-de-agendamentos-por-unidade-analitico_${hoje()}.pdf"`);
    for (const trecho of [
      'Dt. Agendamento: 10/03/2031 a 14/03/2031',
      `Unidade Realizadora: ${CODIGOS.unidadeA}-${UNIDADE_A}`,
      `Profissional: ${CODIGOS.alice}-Alice Teste Relatório    Especialidade: 225125-Médico clínico`,
      `Agenda: ${CODIGOS.agendas.manha}`,
      `Unid. Solicitante: ${CODIGOS.unidadeA}-${UNIDADE_A}`,
      `Unid. Solicitante: 9990044-${UNIDADE_EXTERNA}`,
      'Agendamentos por Profissional: 7',
      'Total por Unidade Realizadora: 7',
      'Profissional: Bento Teste Relatório    Especialidade: 225124-Médico pediatra',
      'Total por Unidade Realizadora: 3',
      '000123',
      'T0001-Ana Zulmira Teste',
      '(11) 3333-0001 / (11) 99999-0001',
      'São Paulo - SP',
      `${mascara(cpf)}-Ana Paula Recep`,
      `${mascara(USUARIO_ANTIGO.cpf)}-Usuária Antiga`,
      'WhatsApp',
      'Prontuário',
      'Horário',
      'Dt. Agendada',
      'Telefone/Cel',
    ])
      expect(texto, trecho).toContain(trecho);
    // A recepção: a coluna Usuário sai só com o nome; e só a unidade dela.
    const rec = await conferirArquivos(recepcao, AG02, { periodo: MARCO, situacao: [] }, 'Ana Paula Recepção');
    expect(rec.texto).toContain('Ana Paula Recep');
    expect(rec.texto).not.toContain(mascara(cpf));
    expect(rec.texto).not.toContain('Bento Teste Relatório');
    expect(rec.texto).toContain(`Unidade: ${UNIDADE_A}`);
    // Os pendentes, que é como o formulário abre.
    const pendentes = await conferirArquivos(gestora, AG02, { periodo: DECISOES, situacao: ['AGENDADO', 'CONFIRMADO'] });
    expect(pendentes.texto).toContain('Situação: Agendado ou Confirmado');
  });

  it('AG03 em PDF, XLSX e CSV: paisagem, a data, o profissional e a unidade, com o total por unidade e por data', async () => {
    const { texto } = await conferirArquivos(gestora, AG03, { periodo: MARCO, situacao: [] });
    for (const trecho of [
      'Período: 10/03/2031 a 14/03/2031',
      'Data: 10/03/2031',
      `Profissional: ${CODIGOS.alice}-Alice Teste Relatório`,
      `Unidade Realizadora: ${CODIGOS.unidadeA}-${UNIDADE_A}`,
      'Total por Unidade: 4',
      'Total por Data: 5',
      'Agendamento',
      'Unidade Solicitante',
      'Data de Nascimento',
      '100001',
      'T0001-Ana Zulmira Teste',
    ])
      expect(texto, trecho).toContain(trecho);
  });

  it('AG04: as cotas do dia por agenda, as utilizadas (sem cancelado, remarcado e encaixe), o restante por dia e unidade, que pode ser negativo', async () => {
    const linha = (l: Record<string, unknown>) => [l.unidade_codigo, l['data:dia'], l.agenda_codigo, l.profissional_codigo, l.total_cotas, l.total_utilizadas, l.total_restante];
    const manha = String(CODIGOS.agendas.manha);
    const tarde = String(CODIGOS.agendas.tarde);
    const pediatria = String(CODIGOS.agendas.pediatria);
    const r = await resultado(gestora, AG04, { periodo: MARCO });
    expect(r.linhas.map(linha)).toEqual([
      // O cancelado da tarde do dia 10 não ocupa vaga.
      [CODIGOS.unidadeA, '2031-03-10', manha, CODIGOS.alice, 6, 3, 3],
      [CODIGOS.unidadeA, '2031-03-10', tarde, CODIGOS.alice, 4, 0, 4],
      [CODIGOS.unidadeA, '2031-03-11', manha, CODIGOS.alice, 6, 0, 6],
      [CODIGOS.unidadeA, '2031-03-11', tarde, CODIGOS.alice, 4, 0, 4],
      [CODIGOS.unidadeA, '2031-03-12', manha, CODIGOS.alice, 6, 1, 5],
      [CODIGOS.unidadeA, '2031-03-12', tarde, CODIGOS.alice, 4, 1, 3],
      [CODIGOS.unidadeA, '2031-03-13', manha, CODIGOS.alice, 0, 0, 0],
      [CODIGOS.unidadeA, '2031-03-13', tarde, CODIGOS.alice, 4, 0, 4],
      [CODIGOS.unidadeA, '2031-03-14', manha, CODIGOS.alice, 6, 1, 5],
      [CODIGOS.unidadeA, '2031-03-14', tarde, CODIGOS.alice, 4, 0, 4],
      ['9990028', '2031-03-10', pediatria, null, 4, 1, 3],
      ['9990028', '2031-03-11', pediatria, null, 4, 1, 3],
      ['9990028', '2031-03-12', pediatria, null, 0, 0, 0],
      ['9990028', '2031-03-13', pediatria, null, 4, 1, 3],
      ['9990028', '2031-03-14', pediatria, null, 4, 0, 4],
    ]);
    // As reservas do dia por unidade solicitante (código-nome e a cota), na linha da agenda.
    expect(r.linhas[10]!.unidades_solicitantes).toBe(`9990044-${UNIDADE_EXTERNA} (1), 9990028-${UNIDADE_B} (2)`);
    expect(r.linhas[0]!.unidades_solicitantes).toBeNull();
    expect(r.grupos.filter((g) => g.nivel === 1).map((g) => g.totais)).toEqual([
      { total_cotas: 44, total_utilizadas: 6, total_restante: 38 },
      { total_cotas: 16, total_utilizadas: 3, total_restante: 13 },
    ]);
    expect(r.totalGeral).toBeNull();

    // A semana seguinte: o encaixe e o remarcado não contam; o dia que fechou com agendado fica com o restante negativo.
    const semana = await resultado(gestora, AG04, { periodo: SEMANA });
    expect(semana.linhas.map(linha)).toEqual([
      [CODIGOS.unidadeA, '2031-03-17', manha, CODIGOS.alice, 6, 0, 6],
      [CODIGOS.unidadeA, '2031-03-19', manha, CODIGOS.alice, 6, 1, 5],
      [CODIGOS.unidadeA, '2031-03-21', manha, CODIGOS.alice, 0, 1, -1],
      ['9990028', '2031-03-18', pediatria, null, 4, 0, 4],
      ['9990028', '2031-03-20', pediatria, null, 4, 1, 3],
    ]);
    // A semana de 24: as utilizadas do dia 24 são o atendido, o que espera o preceptor, a chegada desfeita e a falta (4);
    // o cancelado e o encaixe ficam fora. O dia 25, sem ninguém; o 26, o novo do remarcado.
    const decisoes = await resultado(gestora, AG04, { periodo: DECISOES });
    expect(decisoes.linhas.map(linha)).toEqual([
      [CODIGOS.unidadeA, '2031-03-24', manha, CODIGOS.alice, 6, 4, 2],
      [CODIGOS.unidadeA, '2031-03-25', manha, CODIGOS.alice, 6, 0, 6],
      [CODIGOS.unidadeA, '2031-03-26', manha, CODIGOS.alice, 6, 1, 5],
    ]);
    expect(decisoes.grupos.map((g) => [g.nivel, g.totais.total_cotas, g.totais.total_utilizadas, g.totais.total_restante])).toEqual([
      [1, 18, 5, 13],
      [2, 6, 4, 2],
      [2, 6, 0, 6],
      [2, 6, 1, 5],
    ]);
    // A recepção da B: só a pediatria.
    expect((await resultado(recepcaoB, AG04, { periodo: MARCO })).linhas.map(linha).map((l) => l[2])).toEqual(Array(5).fill(pediatria));
  });

  it('AG04 em PDF, XLSX e CSV: retrato, a linha da agenda com as solicitantes, o restante diário e os totais da unidade', async () => {
    const { texto } = await conferirArquivos(gestora, AG04, { periodo: SEMANA });
    for (const trecho of [
      `Unidade Realizadora  ${CODIGOS.unidadeA} - ${UNIDADE_A}`,
      'Período Solicitado: 17/03/2031 a 21/03/2031',
      `${CODIGOS.alice}-Alice Teste Relatório`,
      'Total Diário Restante: -1',
      'Total Cotas: 12     Total Cotas Utilizadas: 2     Total por Unidade Restante: 10',
      `Unidade Realizadora  9990028 - ${UNIDADE_B}`,
      'Unidades Solicitantes',
    ])
      expect(texto, trecho).toContain(trecho);
    // As solicitantes na coluna (cortada com reticências quando não cabe). No XLSX e no CSV, os totais com os títulos das
    // colunas do legado (não os rótulos genéricos do motor).
    const marco = await conferirArquivos(gestora, AG04, { periodo: MARCO });
    expect(marco.cabecalhosXlsx.slice(-3)).toEqual(['Cotas', 'Utilizadas', 'Restante']);
    expect(marco.texto).toContain(`9990044-${UNIDADE_EXTERNA} (1)`);
    expect(marco.texto).toContain('Total Cotas: 44     Total Cotas Utilizadas: 6     Total por Unidade Restante: 38');
    await conferirArquivos(recepcao, AG04, { periodo: DECISOES }, 'Ana Paula Recepção');
  });

  it('AG04: só os dias de agenda (turno na grade ou agendado que ocupa vaga); o fim de semana e o dia fora da grade, que a agenda também grava, ficam fora', async () => {
    // Uma agenda da Alice só de terça na A, com a linha de todo dia do período, como a agenda grava (VagasService.garantirDias:
    // capacidade 0 fora do turno). Na quarta, um agendado que ficou de uma grade antiga (ocupa vaga num dia sem turno); na
    // quinta, só um encaixe (não ocupa cota).
    const dia = (data: string) => new Date(`${data}T00:00:00Z`);
    const agenda = await d.db.schedule.create({ data: { code: 10777, unitId: d.unidades.a, professionalId: d.profissionais.alice, name: 'Clínica só terça', cbo: '225125' }, select: { id: true } });
    for (const data of ['2031-03-29', '2031-03-30', '2031-03-31', '2031-04-01', '2031-04-02', '2031-04-03', '2031-04-04', '2031-04-05']) {
      const vagas = data === '2031-04-01' ? 6 : 0;
      await d.db.scheduleDay.create({ data: { scheduleId: agenda.id, date: dia(data), capacity: vagas, blocked: 0, offered: vagas, source: 'GRADE' } });
    }
    for (const [code, data, encaixe] of [
      [100771, '2031-04-02', false],
      [100772, '2031-04-03', true],
    ] as const) {
      const inicio = deBrasilia(data, '08:00');
      await d.db.appointment.create({
        data: {
          code,
          scheduleId: agenda.id,
          unitId: d.unidades.a,
          requestingUnitId: d.unidades.a,
          patientId: d.pacientes[0]!.id,
          professionalId: d.profissionais.alice,
          date: dia(data),
          startsAt: inicio,
          endsAt: new Date(inicio.getTime() + 20 * 60_000),
          seat: encaixe ? null : 1,
          ...(encaixe ? { extra: true, extraAuthorizedBy: d.usuarios.gestora, extraReason: 'Encaixe autorizado pela coordenação' } : {}),
          kind: 'PRIMEIRA_CONSULTA',
          status: 'AGENDADO',
          channel: 'RECEPCAO',
          createdBy: d.usuarios.recepcao,
          createdAt: deBrasilia('2031-03-20', '09:00'),
        },
      });
    }
    const periodo = { de: '2031-03-29', ate: '2031-04-05' };
    const r = await resultado(gestora, AG04, { periodo });
    expect(r.linhas.map((l) => [l['data:dia'], l.agenda_codigo, l.total_cotas, l.total_utilizadas, l.total_restante])).toEqual([
      ['2031-04-01', '10777', 6, 0, 6],
      // O agendado da grade antiga: sem cota, com o restante negativo.
      ['2031-04-02', '10777', 0, 1, -1],
    ]);
    expect(r.grupos.filter((g) => g.nivel === 1).map((g) => g.totais)).toEqual([{ total_cotas: 6, total_utilizadas: 1, total_restante: 5 }]);
    const { texto } = await conferirArquivos(gestora, AG04, { periodo });
    expect(texto).toContain('01/04/2031');
    for (const fora of ['30/03/2031', '31/03/2031', '03/04/2031', '04/04/2031']) expect(texto, fora).not.toContain(fora);
  });

  it('AG05: todos os agendamentos do dia, com o cancelado; o remarcado só na data nova; agenda por agenda e hora a hora', async () => {
    const r = await resultado(gestora, AG05, { periodo: DECISOES });
    // Dia 24: o cancelado (09:20) conta; o dia 26 traz o novo do faltoso (que continua no dia 24, como falta).
    expect(r.linhas.map((l) => `${l['data_agendada:dia']} ${l.hora_inicial}-${l.hora_final} ${l.paciente_codigo}`)).toEqual([
      '2031-03-24 08:00-08:20 T0001',
      '2031-03-24 08:20-08:40 T0002',
      '2031-03-24 08:40-09:00 T0003',
      '2031-03-24 09:00-09:20 T0004',
      '2031-03-24 09:20-09:40 T0005',
      '2031-03-24 09:40-10:00 T0006',
      '2031-03-26 09:00-09:20 T0004',
    ]);
    expect(resumo(r.grupos, ['agendamentos'])).toEqual([
      [1, 0, 6, 6],
      [2, 0, 6, 6],
      [3, 0, 6, 6],
      [1, 6, 1, 1],
      [2, 6, 1, 1],
      [3, 6, 1, 1],
    ]);
    // A semana de 17: o remarcado (17 e 18) não aparece; o novo dele, sim (19 e 20).
    const semana = await resultado(gestora, AG05, { periodo: SEMANA });
    expect(semana.grupos.filter((g) => g.nivel === 1).map((g) => [g.valores['data_agendada:dia'], g.totais.agendamentos])).toEqual([
      ['2031-03-19', 2],
      ['2031-03-20', 1],
      ['2031-03-21', 1],
    ]);
    // Agenda por agenda, pelo código: no dia 10 da A, a manhã (9001) antes da tarde (10001); o cancelado da tarde entra.
    const marco = await resultado(gestora, AG05, { periodo: MARCO });
    expect(marco.totalLinhas).toBe(10);
    expect(marco.linhas.slice(0, 4).map((l) => `${l.unidade_solicitante_codigo} ${l.hora_inicial}`)).toEqual([`${CODIGOS.unidadeA} 08:20`, `${CODIGOS.unidadeA} 08:40`, `${CODIGOS.unidadeA} 14:00`, `9990028 08:00`]);
  });

  it('AG05 em PDF, XLSX e CSV: retrato, uma página por dia, a realizadora na linha da data e os três totais no fim do dia', async () => {
    const { texto, paginas } = await conferirArquivos(gestora, AG05, { periodo: DECISOES });
    expect(paginas).toBe(2);
    for (const trecho of [
      'Período Solicitado: 24/03/2031 a 28/03/2031',
      `Data: 24/03/2031`,
      `Unidade Realizadora: ${CODIGOS.unidadeA} ${UNIDADE_A}`,
      `Unidade Solicitante: ${CODIGOS.unidadeA} ${UNIDADE_A}`,
      'Total por Solicitante: 6',
      'Total por Realizadora: 6',
      'Total por Data: 6',
      'Total por Data: 1',
      'Hora Inicial',
      'Hora Final',
      'T0005 Érica Úrsula Ficção',
    ])
      expect(texto, trecho).toContain(trecho);
    // A data e a realizadora na mesma linha, como o legado.
    expect(texto).toContain(`Data: 24/03/2031  ·  Unidade Realizadora: ${CODIGOS.unidadeA} ${UNIDADE_A}`);
    // Uma página por dia com agendamento (10 a 14).
    const marco = await conferirArquivos(gestora, AG05, { periodo: MARCO });
    expect(marco.paginas).toBe(5);
  });

  it('AG07: a quantidade conta o cancelado; não executados é a falta lançada; executados, o atendimento realizado (com o acadêmico validado)', async () => {
    const r = await resultado(gestora, AG07, { periodo: MARCO });
    expect(r.linhas.map((l) => [l.unidade_solicitante_codigo, l.cbo, l['data_agendada:dia'], l.agendamentos, l.nao_executados, l.executados])).toEqual([
      ['9990044', '225124', '2031-03-10', 1, 0, 1],
      // O cancelado das 14:00 do dia 10 (tarde) conta na Qtde Agendamentos, como no legado.
      [CODIGOS.unidadeA, '225125', '2031-03-10', 3, 1, 0],
      [CODIGOS.unidadeA, '225125', '2031-03-12', 2, 0, 1],
      [CODIGOS.unidadeA, '225125', '2031-03-14', 1, 0, 1],
      ['9990028', '225125', '2031-03-10', 1, 0, 1],
      ['9990028', '225124', '2031-03-11', 1, 1, 0],
      ['9990028', '225124', '2031-03-13', 1, 0, 0],
    ]);
    expect(r.grupos.map((g) => [g.nivel, g.inicio, g.linhas, g.totais.agendamentos, g.totais.nao_executados, g.totais.executados])).toEqual([
      [1, 0, 1, 1, 0, 1],
      [2, 0, 1, 1, 0, 1],
      [1, 1, 3, 6, 1, 2],
      [2, 1, 3, 6, 1, 2],
      [1, 4, 3, 3, 1, 1],
      [2, 4, 1, 1, 0, 1],
      [2, 5, 2, 2, 1, 0],
    ]);
    expect(r.totalGeral).toEqual({ agendamentos: 10, nao_executados: 2, executados: 4 });
    expect(r.filtrosDescritos).toEqual(['Período: 10/03/2031 a 14/03/2031']);
    // O remarcado conta só na data nova: na semana de 17 a 21, o r1, o encaixe, o r3 e o do dia que fechou.
    expect((await resultado(gestora, AG07, { periodo: SEMANA })).totalGeral).toEqual({ agendamentos: 4, nao_executados: 0, executados: 0 });
    // A semana de 24: no dia 24, seis (com o cancelado), uma falta lançada (o x4, que depois foi remarcado) e um
    // executado (o x1, do acadêmico validado; o x2 espera o preceptor e não conta; a chegada desfeita não conta); no
    // dia 26, o novo do faltoso.
    const decisoes = await resultado(gestora, AG07, { periodo: DECISOES });
    expect(decisoes.linhas.map((l) => [l['data_agendada:dia'], l.agendamentos, l.nao_executados, l.executados])).toEqual([
      ['2031-03-24', 6, 1, 1],
      ['2031-03-26', 1, 0, 0],
    ]);
    expect(decisoes.totalGeral).toEqual({ agendamentos: 7, nao_executados: 1, executados: 1 });
    // A recepção da A: só a realizadora A (a solicitante B do nº 1 aparece como solicitante).
    const rec = await resultado(recepcao, AG07, { periodo: MARCO });
    expect(rec.totalGeral).toEqual({ agendamentos: 7, nao_executados: 1, executados: 3 });
  });

  it('AG07 em PDF, XLSX e CSV: retrato, a linha por dia, os totais da especialidade e os gerais com os rótulos do legado', async () => {
    const { texto } = await conferirArquivos(gestora, AG07, { periodo: MARCO });
    for (const trecho of [
      `Unidade Solicitante: 9990044 ${UNIDADE_EXTERNA}`,
      `Unidade Solicitante: ${CODIGOS.unidadeA} ${UNIDADE_A}`,
      'Especialidade: 225125 Médico clínico',
      'Especialidade: 225124 Médico pediatra',
      'Data Agendada',
      'Qtde Agendamentos',
      'Não Executados',
      'Total de Agendamentos por Especialidade: 6     Total Não Executados: 1     Total Executados: 2',
      'Total geral',
      'Total Geral por Especialidade: 10     Total Geral não Executados: 2     Total Geral Executados: 4',
    ])
      expect(texto, trecho).toContain(trecho);
    // XLSX: uma linha por dia, com os totais como número (e a soma das linhas é o total geral).
    const xlsx = lerXlsx(new Uint8Array((await exportar(gestora, 'AG07', { periodo: DECISOES }, 'xlsx').expect(200)).body));
    expect([...xlsx.linhas()].map((l) => l.valores.slice(-3))).toEqual([
      ['6', '1', '1'],
      ['1', '0', '0'],
    ]);
    const decisoes = await conferirArquivos(gestora, AG07, { periodo: DECISOES });
    expect(decisoes.texto).toContain('Total Geral por Especialidade: 7     Total Geral não Executados: 1     Total Geral Executados: 1');
    // No XLSX e no CSV, os títulos da data e das colunas dos totais são os do legado.
    expect(decisoes.cabecalhosXlsx.slice(-4)).toEqual(['Data Agendada', 'Qtde Agendamentos', 'Não Executados', 'Executados']);
    expect(decisoes.totais[0]!.slice(-3)).toEqual(['Qtde Agendamentos', 'Não Executados', 'Executados']);
  });

  it('AG08: as remarcações e os remanejamentos do histórico, inclusive a remarcação depois da falta', async () => {
    const r = await resultado(gestora, AG08, { periodo: MES });
    expect(r).toMatchObject({ totalLinhas: 3, totalGeral: { reagendamentos: 3 } });
    expect(r.filtrosDescritos).toEqual(['Período: 01/03/2031 a 31/03/2031']);
    expect(r.linhas.map((l) => [l.unidade_realizadora_codigo, l.profissional, l.remarcado_em, l.paciente_codigo, l.data_hora_anterior, l.nova_data_hora, l.tipo, l.motivo, l.canal, l.remarcado_por])).toEqual([
      [CODIGOS.unidadeA, 'Alice Teste Relatório', '2031-03-05T10:00', 'T0005', '2031-03-17T09:00', '2031-03-19T09:00', 'REMARCADO', 'Profissional em capacitação', 'TELEFONE', 'Ana Paula Recepção'],
      // O x4 faltou e foi remarcado depois: a remarcação entra (a falta fica na data antiga).
      [CODIGOS.unidadeA, 'Alice Teste Relatório', '2031-03-25T10:00', 'T0004', '2031-03-24T09:00', '2031-03-26T09:00', 'REMARCADO', 'Pediu outro dia depois da falta', 'TELEFONE', 'Ana Paula Recepção'],
      ['9990028', 'Bento Teste Relatório', '2031-03-06T14:00', 'T0006', '2031-03-18T10:00', '2031-03-20T10:00', 'REMANEJADO', 'Agenda do dia 18 suspensa', 'RECEPCAO', 'Íris Campos Gestora'],
    ]);
    // A linha inteira (as colunas e os campos dos grupos), com o nome que parece fórmula de planilha.
    expect(r.linhas[2]).toEqual({
      unidade_realizadora: UNIDADE_B,
      unidade_realizadora_codigo: '9990028',
      profissional: 'Bento Teste Relatório',
      profissional_codigo: null,
      especialidade: '225124',
      remarcado_em: '2031-03-06T14:00',
      paciente_codigo: 'T0006',
      paciente: '=Soma "Fictícia"; Júnior',
      data_hora_anterior: '2031-03-18T10:00',
      nova_data_hora: '2031-03-20T10:00',
      tipo: 'REMANEJADO',
      motivo: 'Agenda do dia 18 suspensa',
      canal: 'RECEPCAO',
      remarcado_por: 'Íris Campos Gestora',
    });
    expect(resumo(r.grupos, ['reagendamentos'])).toEqual([
      [1, 0, 2, 2],
      [2, 0, 2, 2],
      [1, 2, 1, 1],
      [2, 2, 1, 1],
    ]);
    // Os filtros do formulário (o profissional e a especialidade) e a recepção de cada unidade só com o dela.
    expect((await resultado(gestora, AG08, { periodo: MES, profissional: [d.profissionais.bento] })).totalLinhas).toBe(1);
    expect((await resultado(gestora, AG08, { periodo: MES, especialidade: ['225125'] })).linhas.map((l) => l.paciente_codigo)).toEqual(['T0005', 'T0004']);
    expect((await resultado(gestora, AG08, { periodo: MES, unidade: [d.unidades.b] })).linhas.map((l) => l.paciente_codigo)).toEqual(['T0006']);
    expect((await resultado(recepcao, AG08, { periodo: MES })).linhas.map((l) => l.paciente_codigo)).toEqual(['T0005', 'T0004']);
    expect((await resultado(recepcaoB, AG08, { periodo: MES })).linhas.map((l) => l.paciente_codigo)).toEqual(['T0006']);
    // O período é a data da remarcação: a semana das consultas não acha nada.
    expect((await resultado(gestora, AG08, { periodo: SEMANA })).totalLinhas).toBe(0);
    expect((await resultado(gestora, AG08, { periodo: { de: '2031-03-25', ate: '2031-03-25' } })).linhas.map((l) => l.paciente_codigo)).toEqual(['T0004']);
  });

  it('AG08 em PDF, XLSX e CSV: paisagem, a data anterior e a nova, o tipo, o motivo, o canal e quem reagendou', async () => {
    const { texto } = await conferirArquivos(gestora, AG08, { periodo: MES, unidade: [], profissional: [], especialidade: [] });
    for (const trecho of [
      'Período: 01/03/2031 a 31/03/2031',
      'Data e hora anteriores',
      'Nova data e hora',
      `Unidade Realizadora: ${CODIGOS.unidadeA}-${UNIDADE_A}`,
      `Profissional: ${CODIGOS.alice}-Alice Teste Relatório    Especialidade: Médico clínico`,
      '05/03/2031 10:00',
      '24/03/2031 09:00',
      '26/03/2031 09:00',
      'Remarcação',
      'Remanejamento em lote',
      'Pediu outro dia',
      'Telefone',
      'Recepção',
      'Reagendamentos por Profissional: 2',
      'Reagendamentos por Profissional: 1',
      'Total Geral: 3',
    ])
      expect(texto, trecho).toContain(trecho);
    const filtrado = await conferirArquivos(gestora, AG08, { periodo: MES, profissional: [d.profissionais.bento] });
    expect(filtrado.tela.filtrosDescritos).toEqual(['Período: 01/03/2031 a 31/03/2031', 'Profissional: Bento Teste Relatório']);
  });

  it('AG09: o detalhe só com os agendados, o grupo pelo dia de agenda, "Não Compareceram" sem atendimento realizado e o "Sem Agenda"', async () => {
    const r = await resultado(gestora, AG09, { periodo: MARCO });
    // As linhas do detalhe: só os agendados, sem o cancelado (o das 14:00 do dia 10). O atendimento sem agendamento (dia
    // 11) e os dias de agenda contam nos grupos e não viram linha.
    expect(r.totalLinhas).toBe(9);
    const valor = (g: GrupoResultado) => (g.nivel === 3 ? g.valores['data:dia'] : g.nivel === 2 ? g.valores.profissional : g.valores.unidade);
    expect(r.grupos.map((g) => [g.nivel, valor(g), g.inicio, g.linhas, g.totais.agendados, g.totais.nao_compareceram, g.totais.sem_agenda])).toEqual([
      [1, UNIDADE_A, 0, 6, 6, 3, 1],
      [2, 'Alice Teste Relatório', 0, 6, 6, 3, 1],
      // Não compareceram: a falta lançada (08:20) e o agendado sem baixa (08:40).
      [3, '2031-03-10', 0, 3, 3, 2, 0],
      [3, '2031-03-11', 3, 0, 0, 0, 1],
      [3, '2031-03-12', 3, 2, 2, 1, 0],
      // A manhã do dia 13 fechou; a tarde tinha agenda e ninguém marcado: o grupo aparece com os totais 0.
      [3, '2031-03-13', 5, 0, 0, 0, 0],
      [3, '2031-03-14', 5, 1, 1, 0, 0],
      [1, UNIDADE_B, 6, 3, 3, 2, 0],
      [2, 'Bento Teste Relatório', 6, 3, 3, 2, 0],
      [3, '2031-03-10', 6, 1, 1, 0, 0],
      [3, '2031-03-11', 7, 1, 1, 1, 0],
      // O dia 12 da pediatria fechou (feriado) sem agendado: sem grupo. O dia 14 tinha agenda e ninguém marcado.
      [3, '2031-03-13', 8, 1, 1, 1, 0],
      [3, '2031-03-14', 9, 0, 0, 0, 0],
    ]);
    expect(r.grupos[0]!.valores).toMatchObject({ unidade_codigo: CODIGOS.unidadeA });
    expect(r.grupos[1]!.valores).toMatchObject({ profissional_codigo: CODIGOS.alice });
    expect(r.totalGeral).toBeNull();
    const codigo = async (i: number) => String((await d.db.encounter.findFirstOrThrow({ where: { appointmentId: d.agendamentos[i] } })).code);
    // O código e a situação do atendimento: "Atendido" (realizado) ou vazios (o agendado sem atendimento).
    expect(r.linhas.map((l) => [l.hora, l.agenda_codigo, l.atendimento_codigo, l.resultado_atendimento])).toEqual([
      ['08:00', String(CODIGOS.agendas.manha), await codigo(0), 'ATENDIDO'],
      ['08:20', String(CODIGOS.agendas.manha), null, null],
      ['08:40', String(CODIGOS.agendas.manha), null, null],
      ['09:00', String(CODIGOS.agendas.manha), await codigo(4), 'ATENDIDO'],
      ['15:00', String(CODIGOS.agendas.tarde), null, null],
      ['22:00', String(CODIGOS.agendas.manha), await codigo(6), 'ATENDIDO'],
      ['10:00', String(CODIGOS.agendas.pediatria), await codigo(7), 'ATENDIDO'],
      ['10:00', String(CODIGOS.agendas.pediatria), null, null],
      ['10:00', String(CODIGOS.agendas.pediatria), null, null],
    ]);
  });

  it('AG09 na semana das decisões: "Atendido" e "Não Atendido" com o código, a situação em branco, o cancelado por engano fora e o dia sem ninguém', async () => {
    const r = await resultado(gestora, AG09, { periodo: DECISOES });
    expect(r.linhas.map((l) => [l['data:dia'] ?? l.data, l.hora, l.paciente_codigo, l.atendimento_codigo, l.resultado_atendimento])).toEqual([
      // O acadêmico validado pelo preceptor: atendido.
      ['2031-03-24', '08:00', 'T0001', codigos.x1, 'ATENDIDO'],
      // O registro ainda com o preceptor: o atendimento existe e não foi realizado.
      ['2031-03-24', '08:20', 'T0002', codigos.x2, 'NAO_ATENDIDO'],
      // A chegada desfeita: o atendimento cancelado não conta; o agendamento fica sem atendimento (em branco).
      ['2031-03-24', '08:40', 'T0003', null, null],
      // A falta lançada (remarcada depois): em branco, na data antiga.
      ['2031-03-24', '09:00', 'T0004', null, null],
      // O encaixe sem chegada (o cancelado das 09:20 não aparece).
      ['2031-03-24', '09:40', 'T0006', null, null],
      ['2031-03-26', '09:00', 'T0004', null, null],
    ]);
    const valor = (g: GrupoResultado) => (g.nivel === 3 ? g.valores['data:dia'] : g.nivel === 2 ? g.valores.profissional : g.valores.unidade);
    expect(r.grupos.map((g) => [g.nivel, valor(g), g.linhas, g.totais.agendados, g.totais.nao_compareceram, g.totais.sem_agenda])).toEqual([
      [1, UNIDADE_A, 6, 6, 5, 1],
      [2, 'Alice Teste Relatório', 6, 6, 5, 1],
      // Não Compareceram = o "Não Atendido" (x2) e os em branco (x3, x4 e o encaixe); Sem Agenda = o das 10:30 (o
      // cancelado das 11:00 e o da chegada desfeita não contam).
      [3, '2031-03-24', 5, 5, 4, 1],
      // Agenda aberta e ninguém marcado: o grupo aparece com os totais 0.
      [3, '2031-03-25', 0, 0, 0, 0],
      [3, '2031-03-26', 1, 1, 1, 0],
    ]);
    const { texto, paginas } = await conferirArquivos(gestora, AG09, { periodo: DECISOES });
    expect(paginas).toBe(3);
    for (const trecho of [
      'Período: 24/03/2031 a 28/03/2031',
      `Hora Agendamento: 08:00   Código da Agenda: ${CODIGOS.agendas.manha}   Código do Atendimento: ${codigos.x1}   Situação: Atendido`,
      `Hora Agendamento: 08:20   Código da Agenda: ${CODIGOS.agendas.manha}   Código do Atendimento: ${codigos.x2}   Situação: Não Atendido`,
      `Hora Agendamento: 08:40   Código da Agenda: ${CODIGOS.agendas.manha}   Código do Atendimento:    Situação:`,
      'Paciente: T0003 Célia Social Modelo',
      'Data Agendamento: 25/03/2031',
      'Total de Agendados: 5     Total Não Compareceram: 4     Total Sem Agenda: 1',
      'Total de Agendados: 0     Total Não Compareceram: 0     Total Sem Agenda: 0',
      'Total de Agendados: 1     Total Não Compareceram: 1     Total Sem Agenda: 0',
    ])
      expect(texto, trecho).toContain(trecho);
    expect(texto).not.toContain('Hora Agendamento: 09:20');
    expect(texto).not.toContain('Hora Agendamento: 10:30');
    expect(texto).not.toContain('Total Sem Atendimento');
  });

  it('AG09 em PDF, XLSX e CSV: uma página por profissional e dia, os dois níveis de cabeçalho e a recepção só com a unidade dela', async () => {
    const { texto, paginas, totais } = await conferirArquivos(gestora, AG09, { periodo: MARCO });
    // Uma página por profissional e dia: os cinco dias da Alice e os quatro do Bento (o dia 12 dele não tem grupo).
    expect(paginas).toBe(9);
    // A aba Totais do XLSX com os títulos do rodapé do legado.
    expect(totais[0]!.slice(-3)).toEqual(['Total de Agendados', 'Total Não Compareceram', 'Total Sem Agenda']);
    for (const trecho of [
      `Unidade Realizadora: ${CODIGOS.unidadeA} ${UNIDADE_A}`,
      `Profissional: ${CODIGOS.alice} Alice Teste Relatório`,
      'Profissional: Bento Teste Relatório',
      'Data Agendamento: 13/03/2031',
      'Total de Agendados: 3     Total Não Compareceram: 2     Total Sem Agenda: 0',
      'Total de Agendados: 0     Total Não Compareceram: 0     Total Sem Agenda: 1',
      'Paciente: T0001 Ana Zulmira Teste',
      `Unidade Realizadora: ${CODIGOS.unidadeA} ${UNIDADE_A} (continuação)`,
    ])
      expect(texto, trecho).toContain(trecho);
    expect(texto).not.toContain('Hora Agendamento: 09:30');
    // A recepção: só a unidade dela (cinco páginas, as linhas que aparecem no detalhe).
    const rec = await conferirArquivos(recepcao, AG09, { periodo: MARCO }, 'Ana Paula Recepção');
    expect(rec.paginas).toBe(5);
    expect(rec.texto).not.toContain('Bento Teste Relatório');
    const exportacao = await exportar(recepcao, 'AG09', { periodo: MARCO }, 'pdf').expect(200);
    const run = await d.db.reportRun.findUniqueOrThrow({ where: { id: exportacao.headers['x-execucao-id'] } });
    expect(run).toMatchObject({ action: 'EXPORTAR', origin: 'FIXO', reportId: 'AG09', format: 'pdf', scope: 'UNIDADE', rowCount: 6, ok: true });
    // A recepção da B na semana das decisões: nada (a semana é só da A).
    const b = await resultado(recepcaoB, AG09, { periodo: DECISOES });
    expect([b.totalLinhas, b.grupos.length]).toEqual([0, 0]);
  });

  it('AG09: o remarcado conta só na data nova, o dia fechado com agendado aparece, a chegada sem atendimento realizado e o atendimento sem profissional', async () => {
    // Por último: muda os dados da semana de 17. A chegada do r1 (19/03 09:00) com o atendimento ainda aberto: "Não
    // Atendido", com o código, e conta em "Não Compareceram". Mais um atendimento sem agendamento e sem profissional no
    // dia 19 (a urgência sem responsável).
    await d.db.appointment.update({ where: { id: d.semana.r1 }, data: { status: 'ATENDIDO', arrivedAt: new Date('2031-03-19T11:50:00Z'), arrivedBy: d.usuarios.recepcao } });
    const aberto = await d.db.encounter.create({
      data: {
        unitId: d.unidades.a,
        patientId: d.pacientes[4]!.id,
        kind: 'AMBULATORIAL',
        status: 'ABERTO',
        appointmentId: d.semana.r1,
        responsibleId: d.profissionais.alice,
        startedAt: new Date('2031-03-19T12:00:00Z'),
        createdBy: d.usuarios.recepcao,
      },
      select: { code: true },
    });
    await d.db.encounter.create({
      data: { unitId: d.unidades.a, patientId: d.pacientes[5]!.id, kind: 'URGENCIA', status: 'ABERTO', responsibleId: null, startedAt: new Date('2031-03-19T15:00:00Z'), createdBy: d.usuarios.recepcao },
    });
    const r = await resultado(gestora, AG09, { periodo: SEMANA });
    const valor = (g: GrupoResultado) => (g.nivel === 3 ? g.valores['data:dia'] : g.nivel === 2 ? g.valores.profissional : g.valores.unidade);
    expect(r.grupos.map((g) => [g.nivel, valor(g), g.linhas, g.totais.agendados, g.totais.nao_compareceram, g.totais.sem_agenda])).toEqual([
      [1, UNIDADE_A, 3, 3, 3, 3],
      [2, 'Alice Teste Relatório', 3, 3, 3, 2],
      // O dia 17 tinha agenda e só o remarcado (que conta na data nova, o dia 19): o grupo aparece com os totais 0.
      [3, '2031-03-17', 0, 0, 0, 0],
      // O novo do remarcado (r1, com a chegada e o atendimento aberto) e o encaixe; o odontológico e a urgência sem agendamento.
      [3, '2031-03-19', 2, 2, 2, 2],
      // A manhã do dia 21 fechou depois do agendamento: o agendado faz o grupo aparecer.
      [3, '2031-03-21', 1, 1, 1, 0],
      // O atendimento sem profissional fica num grupo próprio, com o texto do grupo sem valor no PDF.
      [2, null, 0, 0, 0, 1],
      [3, '2031-03-19', 0, 0, 0, 1],
      [1, UNIDADE_B, 1, 1, 1, 0],
      [2, 'Bento Teste Relatório', 1, 1, 1, 0],
      [3, '2031-03-18', 0, 0, 0, 0],
      [3, '2031-03-20', 1, 1, 1, 0],
    ]);
    expect(r.linhas.map((l) => [l.hora, l.atendimento_codigo, l.resultado_atendimento])).toEqual([
      ['09:00', String(aberto.code), 'NAO_ATENDIDO'],
      ['09:00', null, null],
      ['08:00', null, null],
      ['10:00', null, null],
    ]);
    const { texto, totais } = await conferirArquivos(gestora, AG09, { periodo: SEMANA });
    for (const trecho of [
      'Profissional: Sem profissional',
      `Código do Atendimento: ${aberto.code}   Situação: Não Atendido`,
      'Data Agendamento: 17/03/2031',
      'Total de Agendados: 2     Total Não Compareceram: 2     Total Sem Agenda: 2',
    ])
      expect(texto, trecho).toContain(trecho);
    expect(texto).not.toContain('Não informado');
    // Na aba Totais do XLSX, o grupo sem profissional e o dia dele com o texto do PDF (sem o "Profissional: "), o código vazio.
    expect(semProfissional(totais)).toEqual([
      ['2', ''],
      ['3', ''],
    ]);
    expect(totais.flat().filter((c) => /Não informado|Profissional: /.test(c))).toEqual([]);
    // A recepção da A: o "Sem profissional" fecha o relatório sem linha no detalhe e aparece na tela com o dia e o "Total
    // Sem Agenda", como no PDF e na aba Totais do XLSX.
    const rec = await conferirArquivos(recepcao, AG09, { periodo: SEMANA }, 'Ana Paula Recepção');
    expect(rec.tela.grupos.map((g) => [g.nivel, valor(g), g.linhas, g.totais.agendados, g.totais.nao_compareceram, g.totais.sem_agenda])).toEqual([
      [1, UNIDADE_A, 3, 3, 3, 3],
      [2, 'Alice Teste Relatório', 3, 3, 3, 2],
      [3, '2031-03-17', 0, 0, 0, 0],
      [3, '2031-03-19', 2, 2, 2, 2],
      [3, '2031-03-21', 1, 1, 1, 0],
      [2, null, 0, 0, 0, 1],
      [3, '2031-03-19', 0, 0, 0, 1],
    ]);
    expect(rec.texto).toContain('Profissional: Sem profissional');
    expect(semProfissional(rec.totais)).toEqual([
      ['2', ''],
      ['3', ''],
    ]);
    // O AG07 do mesmo dia: a chegada não é execução (o atendimento está aberto).
    expect((await resultado(gestora, AG07, { periodo: SEMANA })).totalGeral).toEqual({ agendamentos: 4, nao_executados: 0, executados: 0 });
  });

  it('AG04 de um ano no volume da UNIRG (36 agendas, uns 900 dias de agenda): só os dias de agenda, abaixo do teto da tela e em poucas páginas', async () => {
    // 36 agendas na A com a linha de todo dia de 2033, como a agenda grava (13.140 linhas): 6 vagas num dia da semana por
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
    const [{ comTurno, todas }] = await d.db.$queryRawUnsafe<{ comTurno: number; todas: number }[]>(
      `SELECT count(*) FILTER (WHERE d.capacity > 0)::int AS "comTurno", count(*)::int AS todas FROM schedule_days d JOIN schedules s ON s.id = d.schedule_id WHERE s.code BETWEEN 20001 AND 20036`,
    );
    expect(todas).toBe(36 * 365);
    const valores = { periodo: { de: '2033-01-01', ate: '2033-12-31' } };
    const r = await resultado(gestora, AG04, valores);
    expect({ totalLinhas: r.totalLinhas, truncado: r.truncado }).toEqual({ totalLinhas: comTurno, truncado: false });
    expect(r.totalLinhas).toBeLessThan(1_000);
    const pdf = await exportar(gestora, 'AG04', valores, 'pdf').expect(200);
    expect((await PDFDocument.load(pdf.body)).getPageCount()).toBeLessThanOrEqual(25);
  }, 120_000);
});
