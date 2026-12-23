import { demoFixtures } from '@omnisaude/database';
import {
  completeCpf,
  feriadoNacional,
  instanteLocal,
  localDateString,
  MOTIVOS_AVISO,
  MOTIVOS_RECUSA,
  somarDias,
  type ConferenciaMigracao,
  type DetalheMigracao,
  type EntidadeMigracaoInfo,
  type ResumoMigracao,
  type TabelaConferencia,
} from '@omnisaude/shared';
import { strFromU8, unzipSync } from 'fflate';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { MigracaoService } from '../src/modules/migracao/migracao.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

const enabled = await pgAvailable();

/*
 * Fase 1, entrega 2 (migração do legado, docs/AGENDA.md seção 12): a importação das agendas, das cotas do dia e dos
 * agendamentos de ponta a ponta. A ordem (pessoas, agendas, cotas do dia, agendamentos) com a mensagem do que falta; os
 * modelos; o de-para dos valores na prévia (o dia da semana em número, o tipo e a situação do legado) guardado para a
 * próxima vez; o de-para das referências (o profissional pelo CPF, a unidade pelo CNES ou pelo código, a pessoa e a
 * agenda pelo código importado antes); as recusas por linha com o motivo; o passado sem trava (a posição seguinte à
 * maior ocupada, o encaixe, a linha do dia sem grade com 0 vagas) e o futuro conferindo a vaga (os conflitos entram e
 * vão para as pendências); o canal e o evento da importação, a data de digitação, quem marcou, o cancelamento, a
 * remarcação, o prontuário e a unidade solicitante externa; a aplicação interrompida e retomada; a conferência (por
 * mês, situação e unidade, e as tabelas do AG07 e do AG04); a reimportação sem duplicar e só com o que mudou; os
 * arquivos com acento em UTF-8 e em Latin-1. Dados sintéticos: CPF com dígitos calculados, nomes inventados.
 */

const SISTEMA = 'ASSESSOR_PUBLICO';
const cpf = (n: number) => completeCpf(String(850_000_000 + n));
const staffCpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
const CPF_MEDICA = staffCpf('medica');
const CPF_ENFERMEIRO = staffCpf('enfermeiro');
const br = (d: string) => d.split('-').reverse().join('/');
const utf8 = (cabecalho: string, linhas: string[]) => Buffer.from(`﻿${[cabecalho, ...linhas].join('\r\n')}\r\n`, 'utf8');
/** O mesmo texto em Latin-1 (um byte por caractere; o teste não usa caractere fora da tabela). */
const latin1 = (cabecalho: string, linhas: string[]) =>
  Uint8Array.from(
    [...`${[cabecalho, ...linhas].join('\r\n')}\r\n`].map((ch) => {
      const c = ch.charCodeAt(0);
      if (c > 0xff) throw new Error(`Caractere fora do Latin-1: ${ch}`);
      return c;
    }),
  );

const CAB_PESSOAS = 'codigo_legado;nome;data_nascimento;sexo;cpf;data_obito';
const CAB_AGENDAS =
  'codigo_agenda;unidade;unidade_cnes;cpf_profissional;codigo_profissional;nome_profissional;cbo;nome;situacao;vigencia_de;vigencia_ate;dia_semana;inicio;fim;duracao_min;fichas;vagas_por_horario;cotas;reservas';
const CAB_COTAS = 'codigo_agenda;data;cotas;solicitantes';
const CAMPOS_AG = [
  'codigo_agendamento',
  'codigo_agenda',
  'codigo_paciente',
  'data',
  'hora_inicio',
  'hora_fim',
  'ficha',
  'tipo',
  'situacao',
  'encaixe',
  'observacao',
  'prontuario',
  'solicitante',
  'solicitante_cnes',
  'solicitante_nome',
  'data_digitacao',
  'usuario_cpf',
  'usuario_nome',
  'cancelado_em',
  'motivo_cancelamento',
  'remarcado_de',
] as const;
type LinhaAg = Partial<Record<(typeof CAMPOS_AG)[number], string>>;
const CAB_AGENDAMENTOS = CAMPOS_AG.join(';');
const linhaAg = (v: LinhaAg) => CAMPOS_AG.map((c) => v[c] ?? '').join(';');

describe.runIf(enabled)('migração do legado: agendas, cotas do dia e agendamentos', () => {
  let t: TestApp;
  let gestora: string;
  let db: Client;
  let fuso = '';
  let hoje = '';
  const d = { vig: '', pA: '', pB: '', pC: '', antigo1: '', antigo2: '', f1: '', f2: '' };
  const id = { medica: '', enfermeiro: '', gestora: '', recepcao: '', ubs: '', ubs2: '', ag1: '', ag2: '' };
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const esperaPadrao = MigracaoService.esperaMs;
  const lotePadrao = MigracaoService.loteAplicacao;

  /** O dia útil para o teste: sem feriado nacional (anda para trás no passado e para a frente no futuro). */
  const semFeriado = (x: string, passo: 1 | -1) => {
    let y = x;
    while (feriadoNacional(y)) y = somarDias(y, passo);
    return y;
  };

  beforeAll(async () => {
    t = await startTestApp('migracaoagenda');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    const tenant = await t.app.get(TenantsService).resolve(t.slug);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    d.vig = somarDias(hoje, -60);
    d.pA = semFeriado(somarDias(hoje, -10), -1);
    d.pB = semFeriado(somarDias(d.pA, -1), -1);
    d.pC = semFeriado(somarDias(d.pB, -1), -1);
    d.antigo1 = somarDias(hoje, -90);
    d.antigo2 = somarDias(hoje, -95);
    d.f1 = semFeriado(somarDias(hoje, 5), 1);
    d.f2 = semFeriado(somarDias(d.f1, 1), 1);
    const url = new URL(TEST_PG);
    db = new Client({ connectionString: `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/tenant_db_${t.slug.replace(/-/g, '_')}` });
    await db.connect();
    const usuario = async (c: string) => (await db.query('SELECT id FROM users WHERE cpf = $1', [c])).rows[0].id as string;
    id.medica = await usuario(CPF_MEDICA);
    id.enfermeiro = await usuario(CPF_ENFERMEIRO);
    id.gestora = await usuario(staffCpf('gestora'));
    id.recepcao = await usuario(staffCpf('recepcao'));
    id.ubs = (await db.query("SELECT id FROM units WHERE cnes = '9000011'")).rows[0].id;
    id.ubs2 = (await db.query("SELECT id FROM units WHERE cnes = '9000028'")).rows[0].id;
  });
  afterEach(() => {
    MigracaoService.esperaMs = esperaPadrao;
    MigracaoService.loteAplicacao = lotePadrao;
    MigracaoService.ganchoDeTeste = null;
  });
  afterAll(async () => {
    await MigracaoService.aguardarTrabalhos();
    await db?.end();
    await t?.close();
  });

  // ─── A API como a tela usa ─────────────────────────────────────────────────

  const enviar = (entidade: string, conteudo: Buffer | Uint8Array, nome: string) =>
    t
      .http()
      .post(`/api/migracao/importacoes?entidade=${entidade}&nome=${encodeURIComponent(nome)}`)
      .set(auth(gestora))
      .set('content-type', 'application/octet-stream')
      .send(Buffer.from(conteudo));
  const detalhe = async (importacao: string) => (await t.http().get(`/api/migracao/importacoes/${importacao}`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
  /** Espera o segundo plano terminar (a resposta 202 de uma etapa longa) e devolve o detalhe completo. */
  const esperar = async (importacao: string) => {
    for (let i = 0; i < 600; i++) {
      const x = (await t.http().get(`/api/migracao/importacoes/${importacao}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
      if (!x.processamento) return detalhe(importacao);
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error('O trabalho em segundo plano não terminou');
  };
  type DePara = Record<string, Record<string, string | null>>;
  const previa = async (importacao: string, mapeamento: Record<string, number | null>, extra: { dePara?: DePara } = {}) => {
    const r = await t
      .http()
      .post(`/api/migracao/importacoes/${importacao}/previa`)
      .set(auth(gestora))
      .send({ mapeamento, ...extra });
    expect([200, 202], JSON.stringify(r.body)).toContain(r.status);
    const x = r.status === 202 ? await esperar(importacao) : (r.body as DetalheMigracao);
    expect(x.status, JSON.stringify(x.erro)).toBe('PREVIA');
    return x;
  };
  const aplicar = async (importacao: string) => {
    const r = await t.http().post(`/api/migracao/importacoes/${importacao}/aplicar`).set(auth(gestora));
    expect([200, 202], JSON.stringify(r.body)).toContain(r.status);
    const x = r.status === 202 ? await esperar(importacao) : (r.body as DetalheMigracao);
    expect(x.status, JSON.stringify(x.erro)).toBe('APLICADA');
    return x;
  };
  /** Envio, prévia com o mapeamento sugerido (e o de-para) e, sem `aplicar: false`, a aplicação. */
  const importar = async (entidade: string, conteudo: Buffer | Uint8Array, nome: string, opcoes: { dePara?: DePara; aplicar?: boolean } = {}) => {
    const r = await enviar(entidade, conteudo, nome);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const p = await previa(r.body.id, r.body.mapeamento, opcoes.dePara ? { dePara: opcoes.dePara } : {});
    return opcoes.aplicar === false ? p : aplicar(p.id);
  };
  const entidades = async () => (await t.http().get('/api/migracao/entidades').set(auth(gestora)).expect(200)).body as EntidadeMigracaoInfo[];

  // ─── O banco ──────────────────────────────────────────────────────────────

  const contar = async (sql: string, params: unknown[] = []) => Number((await db.query(sql, params)).rows[0].n);
  const hm = (col: string) => `to_char(${col}, 'YYYY-MM-DD HH24:MI')`;
  /** O agendamento importado pelo código do legado, com os instantes em UTC ("AAAA-MM-DD HH:MM") e a data em texto. */
  const agendamento = async (codigo: string) =>
    (
      await db.query(
        `SELECT a.id, a.code, a.schedule_id, a.unit_id, a.requesting_unit_id, a.status::text AS status, a.kind, a.channel, a.seat, a.ticket, a.extra,
                a.extra_authorized_by, a.extra_reason, a.confirmation_channel, a.cancel_channel, a.cancel_reason, a.notes, a.created_by,
                a.rescheduled_from_id, a.legacy_data, a.date::text AS dia, ${hm('a.starts_at')} AS inicio, ${hm('a.ends_at')} AS fim,
                ${hm('a.created_at')} AS criado, ${hm('a.cancelled_at')} AS cancelado, p.legacy_code AS pessoa
           FROM appointments a JOIN patients p ON p.id = a.patient_id
          WHERE a.legacy_source = $1 AND a.legacy_code = $2`,
        [SISTEMA, codigo],
      )
    ).rows[0] as Record<string, unknown> | undefined;
  /** O instante local da instituição em UTC, como `hm` mostra. */
  const utc = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString().slice(0, 16).replace('T', ' ');
  const importados = () => contar('SELECT count(*) AS n FROM appointments WHERE legacy_source = $1', [SISTEMA]);
  const eventosImportados = () => contar("SELECT count(*) AS n FROM appointment_events e JOIN appointments a ON a.id = e.appointment_id WHERE a.legacy_source = $1 AND e.kind = 'IMPORTADO'", [SISTEMA]);
  const linhaDoDia = async (agenda: string, data: string) =>
    (await db.query('SELECT source, capacity, blocked, offered FROM schedule_days WHERE schedule_id = $1 AND date = $2::date', [agenda, data])).rows[0] as
      | { source: string; capacity: number; blocked: number; offered: number }
      | undefined;
  /** O valor da coluna (pela chave) no total da tabela da conferência. */
  const total = (tab: TabelaConferencia, coluna: string) => tab.total[tab.colunas.findIndex((c) => c.chave === coluna)];

  // ─── Os arquivos ──────────────────────────────────────────────────────────

  /** A digitação dois dias antes do agendamento (ou de hoje, no futuro). */
  const dig = (data: string) => `${br(somarDias(data < hoje ? data : hoje, -2))} 08:00`;
  const ag = (codigo: string, agenda: string, pessoa: string, data: string, hora: string, tipo: string, situacao: string, extra: LinhaAg = {}): LinhaAg => ({
    codigo_agendamento: codigo,
    codigo_agenda: agenda,
    codigo_paciente: pessoa,
    data: /^\d{4}-/.test(data) ? br(data) : data,
    hora_inicio: hora,
    tipo,
    situacao,
    data_digitacao: /^\d{4}-/.test(data) ? dig(data) : '',
    ...extra,
  });
  /** O arquivo principal dos agendamentos: um caso por linha (o comentário diz a linha no arquivo). */
  const agendamentosBase = (): LinhaAg[] => [
    // 2: passado, atendido, com quem marcou (o CPF de um usuário), a digitação, o prontuário e acentos.
    ag('A-001', 'AG-1', 'P-001', d.pA, '08:00', 'Primeira consulta', 'Atendido', {
      observacao: 'Pressão alta: orientação dada',
      prontuario: 'PR-7781',
      data_digitacao: `${br(somarDias(d.pA, -3))} 09:15`,
      usuario_cpf: CPF_MEDICA,
      usuario_nome: 'Médica do Sistema Anterior',
    }),
    ag('A-002', 'AG-1', 'P-002', d.pA, '08:00', 'Retorno', 'Faltou'), // 3: mesmo horário: a posição seguinte (2)
    ag('A-003', 'AG-1', 'P-003', d.pA, '14:00', 'Primeira consulta', 'Agendado', { hora_fim: '14:20', data_digitacao: '' }), // 4: fora da grade no passado; sem digitação
    ag('A-004', 'AG-1', 'P-004', d.pA, '09:00', 'Primeira consulta', 'Cancelado', { cancelado_em: `${br(somarDias(d.pA, -1))} 10:00`, motivo_cancelamento: 'Paciente desistiu' }), // 5
    // 6: remarcado no legado, com a data e o motivo (nas colunas do cancelamento)
    ag('A-005', 'AG-1', 'P-005', d.pB, '09:00', 'Retorno', 'Remarcado', { cancelado_em: `${br(somarDias(d.pB, -1))} 10:00`, motivo_cancelamento: 'Paciente pediu outra data' }),
    // 7: futuro, remarcação da linha 6, digitada pela recepção
    ag('A-006', 'AG-1', 'P-005', d.f1, '09:00', 'Retorno', 'Agendado', { remarcado_de: 'A-005', usuario_cpf: staffCpf('recepcao'), usuario_nome: 'Recepção do Sistema Anterior' }),
    ag('A-007', 'AG-1', 'P-001', d.pA, '10:00', 'Primeira consulta', 'Atendido', { encaixe: 'S' }), // 8: encaixe do passado
    ag('A-008', 'AG-2', 'P-002', d.pA, '13:00', 'Primeira consulta', 'Atendido', { ficha: '2' }), // 9: ordem de chegada, ficha 2
    ag('A-009', 'AG-2', 'P-003', d.pA, '13:00', 'Retorno', 'Atendido'), // 10: ordem de chegada, a ficha pelo horário
    ag('A-010', 'AG-1', 'P-002', d.f1, '08:00', 'Primeira consulta', 'Agendado'), // 11: futuro na vaga
    ag('A-011', 'AG-1', 'P-003', d.f1, '08:00', 'Retorno', 'Confirmado'), // 12: futuro acima das vagas (conflito)
    ag('A-012', 'AG-1', 'P-004', d.f1, '13:00', 'Primeira consulta', 'Agendado'), // 13: futuro fora da grade (conflito)
    ag('A-013', 'AG-1', 'P-006', d.f1, '10:00', 'Retorno', 'Agendado'), // 14: pessoa com óbito
    ag('A-014', 'AG-1', 'P-001', d.f2, '08:00', 'Primeira consulta', 'Atendido'), // 15: atendido no futuro
    ag('A-015', 'AG-X', 'P-001', d.pA, '08:30', 'Primeira consulta', 'Atendido'), // 16: agenda não importada
    ag('A-016', 'AG-1', 'P-999', d.pA, '08:30', 'Primeira consulta', 'Atendido'), // 17: pessoa não importada
    ag('A-017', 'AG-1', 'P-002', d.f2, '09:00', '1a vez', '7', { solicitante: 'U99', solicitante_nome: 'Posto Rural Teste' }), // 18: de-para; solicitante nova
    ag('A-018', 'AG-1', 'P-003', d.f2, '10:00', 'Retorno', 'Agendado', { solicitante: 'U02', solicitante_cnes: '9000028' }), // 19: solicitante pelo CNES
    ag('880050', 'AG-1', 'P-004', d.pB, '10:00', 'Primeira consulta', 'Atendido'), // 20: código numérico livre
    ag('A-022', 'AG-1', 'P-002', d.antigo2, '08:00', 'Primeira consulta', 'Atendido'), // 21: antes da grade
    ag('A-030', 'AG-1', 'P-001', '31/02/2026', '08:00', 'Retorno', 'Atendido'), // 22: data inválida
    ag('A-031', 'AG-1', 'P-001', d.pA, '25:00', 'Retorno', 'Atendido'), // 23: hora inválida
    ag('', 'AG-1', 'P-001', d.pA, '11:30', 'Retorno', 'Atendido'), // 24: sem código
    ag('EXEMPLO-0001', 'AG-1', 'P-001', d.pA, '11:00', 'Primeira consulta', 'Atendido'), // 25: linha de exemplo
    ag('A-032', 'AG-1', 'P-001', d.pA, '11:00', 'Retorno', 'Atendido', { encaixe: 'talvez' }), // 26: encaixe inválido
    ag('A-001', 'AG-1', 'P-001', d.pA, '08:30', 'Primeira consulta', 'Atendido'), // 27: código repetido, com outros dados
    ag('A-020', 'AG-1', 'P-004', d.f2, '08:00', 'Primeira consulta', 'Agendado', { encaixe: 'S' }), // 28: encaixe do futuro
  ];
  const linhaDe = (codigo: string) => 2 + agendamentosBase().findIndex((x) => x.codigo_agendamento === codigo);
  const DIAS = ['Domingo', 'Segunda-feira', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  /** AG-1: hora marcada todos os dias, das 08:00 ao `fim`, de 30 em 30 minutos, 1 vaga; a unidade pelo código e pelo CNES. */
  const turnosAg1 = (de: string, ate: string, fim = '12:00') =>
    DIAS.map((dia) => `AG-1;U01;9000011;${CPF_MEDICA};PROF-01;Médica do Sistema Anterior;225125;Clínica médica (importada);Ativa;${br(de)};${ate && br(ate)};${dia};08:00;${fim};30;;1;;`);
  /** AG-2: ordem de chegada (3 fichas) todos os dias; o dia da semana em número (1 a 7, 1 é domingo): só pelo de-para. */
  const turnosAg2 = (situacao: string) => [1, 2, 3, 4, 5, 6, 7].map((n) => `AG-2;9000011;;${CPF_ENFERMEIRO};;;223505;Curativos (importada);${situacao};${br(d.vig)};;${n};13:00;17:00;;3;;;`);
  const agendasBase = () => [
    ...turnosAg1(d.vig, ''),
    ...turnosAg2('A'),
    `AG-BAD;U01;9000011;${CPF_MEDICA};;;12345;;;${br(d.vig)};;Segunda;08:00;12:00;30;;1;;`, // CBO inválido
    `AG-SEMPROF;U01;9000011;${cpf(999)};;Fulano Sem Cadastro;225125;;;${br(d.vig)};;Segunda;08:00;12:00;30;;1;;`, // ninguém com o CPF
  ];
  const DE_PARA_AG: DePara = { tipo: { '1A VEZ': 'PRIMEIRA_CONSULTA' }, situacao: { '7': 'AGENDADO' } };

  let principal = '';

  it('a ordem da migração: agendas pedem as pessoas, as cotas do dia e os agendamentos pedem as agendas; os modelos', async () => {
    const e = await entidades();
    expect(e.filter((x) => x.entrega === 2).map((x) => [x.entidade, x.disponivel, x.depende, x.dependenciaAplicadaEm])).toEqual([
      ['AGENDAS', true, 'PESSOAS', []],
      ['COTAS_DIA', true, 'AGENDAS', []],
      ['AGENDAMENTOS', true, 'AGENDAS', []],
    ]);
    const r1 = await enviar('AGENDAS', utf8(CAB_AGENDAS, []), 'agendas.csv').expect(422);
    expect(r1.body).toMatchObject({ code: 'DEPENDENCIA_PENDENTE', message: expect.stringMatching(/^Aplique antes a importação de pessoas \(.+\)\. A ordem da migração é pessoas, agendas/) });
    for (const entidade of ['COTAS_DIA', 'AGENDAMENTOS']) {
      const r = await enviar(entidade, utf8(CAB_COTAS, []), 'x.csv').expect(422);
      expect(r.body).toMatchObject({ code: 'DEPENDENCIA_PENDENTE', message: expect.stringMatching(/^Aplique antes a importação de agendas/) });
    }
    expect(await contar('SELECT count(*) AS n FROM legacy_imports')).toBe(0);

    // Os modelos: o CSV com as explicações em comentário, o cabeçalho e a linha de exemplo; o XLSX com as duas folhas.
    for (const [entidade, cabecalho] of [
      ['AGENDAS', CAB_AGENDAS],
      ['COTAS_DIA', CAB_COTAS],
      ['AGENDAMENTOS', CAB_AGENDAMENTOS],
    ] as const) {
      const c = await t.http().get(`/api/migracao/entidades/${entidade}/modelo?formato=csv`).set(auth(gestora)).buffer(true).expect(200);
      expect(c.headers['content-disposition']).toContain(`modelo-migracao-${entidade.toLowerCase()}.csv`);
      const linhas = c.text.replace(/^﻿/, '').split('\r\n');
      expect(linhas.find((l) => !l.startsWith('#'))).toBe(cabecalho);
      expect(linhas[linhas.findIndex((l) => l === cabecalho) + 1]).toMatch(/^EXEMPLO-/);
      const x = await t
        .http()
        .get(`/api/migracao/entidades/${entidade}/modelo?formato=xlsx`)
        .set(auth(gestora))
        .buffer(true)
        .parse((res, cb) => {
          const partes: Buffer[] = [];
          res.on('data', (p: Buffer) => partes.push(p));
          res.on('end', () => cb(null, Buffer.concat(partes)));
        })
        .expect(200);
      const zip = unzipSync(new Uint8Array(x.body as Buffer));
      const dados = strFromU8(zip['xl/worksheets/sheet1.xml']!);
      for (const campo of cabecalho.split(';')) expect(dados).toContain(`>${campo}<`);
      expect(dados).toContain('>EXEMPLO-');
      expect(strFromU8(zip['xl/workbook.xml']!)).toContain('Instruções');
    }
  });

  it('pessoas e agendas: o de-para do dia da semana na prévia, o profissional pelo CPF e a unidade pelo CNES (que ganha o código do legado)', async () => {
    const pessoas = [
      `P-001;Paciente Agenda Um;10/01/1980;F;${cpf(1)};`,
      `P-002;Paciente Agenda Dois;11/02/1981;M;${cpf(2)};`,
      `P-003;Paciente Agenda Três;12/03/1982;F;${cpf(3)};`,
      `P-004;Paciente Agenda Quatro;13/04/1983;M;${cpf(4)};`,
      `P-005;Paciente Agenda Cinco;14/05/1984;F;${cpf(5)};`,
      `P-006;Paciente Agenda Seis;15/06/1950;M;${cpf(6)};${br(somarDias(hoje, -100))}`,
    ];
    const p = await importar('PESSOAS', utf8(CAB_PESSOAS, pessoas), 'pessoas-agenda.csv');
    expect(p.resultado).toMatchObject({ novos: 6, recusados: 0 });
    expect((await entidades()).find((x) => x.entidade === 'AGENDAS')!.dependenciaAplicadaEm).toEqual([SISTEMA]);

    const r = await enviar('AGENDAS', utf8(CAB_AGENDAS, agendasBase()), 'agendas.csv').expect(201);
    const p1 = await previa(r.body.id, r.body.mapeamento);
    expect(p1.contagens).toMatchObject({ linhas: 16, novos: 1, recusados: 3 });
    expect(p1.contagens!.motivosRecusa).toMatchObject({ VALOR_SEM_DE_PARA: 7, CBO_INVALIDO: 1, PROFISSIONAL_NAO_ENCONTRADO: 1 });
    const dia = p1.previa!.dePara!.find((c) => c.campo === 'dia_semana')!;
    expect(dia.opcoes.map((o) => o.codigo)).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    expect(dia.valores.find((v) => v.chave === 'SEGUNDA-FEIRA')).toMatchObject({ codigo: '1', automatico: true });
    expect(dia.valores.find((v) => v.chave === 'SABADO')).toMatchObject({ codigo: '6', automatico: true });
    expect(dia.valores.filter((v) => /^\d$/.test(v.chave)).map((v) => [v.chave, v.codigo])).toEqual(['1', '2', '3', '4', '5', '6', '7'].map((n) => [n, null]));
    expect(p1.avisos.join(' ')).toMatch(/7 valor\(es\) do arquivo sem correspondência no de-para/);

    // O de-para escolhido na prévia: 1 é domingo no sistema anterior.
    const p2 = await previa(r.body.id, r.body.mapeamento, { dePara: { dia_semana: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), String(n - 1)])) } });
    expect(p2.contagens).toMatchObject({ linhas: 16, novos: 2, recusados: 2 });
    expect(p2.contagens!.extras).toMatchObject({ linhasDeTurno: 14, versoesNovas: 2 });
    expect(await contar('SELECT count(*) AS n FROM schedules WHERE legacy_source IS NOT NULL')).toBe(0);
    const a = await aplicar(p2.id);
    expect(a.resultado).toMatchObject({ novos: 2, recusados: 2 });
    expect(a.conferencia!.totais).toMatchObject({ origem: 4, destino: 2, naoExplicada: 0, confere: true });

    const ag1 = (await db.query("SELECT id, unit_id, professional_id, cbo FROM schedules WHERE legacy_source = $1 AND legacy_code = 'AG-1'", [SISTEMA])).rows[0];
    const ag2 = (await db.query("SELECT id, unit_id, professional_id, cbo FROM schedules WHERE legacy_source = $1 AND legacy_code = 'AG-2'", [SISTEMA])).rows[0];
    expect(ag1).toMatchObject({ unit_id: id.ubs, professional_id: id.medica, cbo: '225125' });
    expect(ag2).toMatchObject({ unit_id: id.ubs, professional_id: id.enfermeiro, cbo: '223505' });
    id.ag1 = ag1.id;
    id.ag2 = ag2.id;
    expect((await db.query('SELECT legacy_source, legacy_code FROM units WHERE id = $1', [id.ubs])).rows[0]).toEqual({ legacy_source: SISTEMA, legacy_code: 'U01' });
    // O domingo do arquivo (1) é o domingo da grade; o passado da grade tem as linhas dos dias.
    expect(await contar('SELECT count(*) AS n FROM schedule_rules r JOIN schedule_versions v ON v.id = r.version_id WHERE v.schedule_id = $1 AND r.weekday = 0', [id.ag2])).toBe(1);
    expect(await linhaDoDia(id.ag1, d.pA)).toMatchObject({ source: 'GRADE', capacity: 8 });
    expect(await linhaDoDia(id.ag2, d.pA)).toMatchObject({ source: 'GRADE', capacity: 3 });
    expect(await linhaDoDia(id.ag1, d.antigo1)).toBeUndefined();
    expect((await entidades()).find((x) => x.entidade === 'AGENDAMENTOS')!.dependenciaAplicadaEm).toEqual([SISTEMA]);
  });

  it('cotas do dia: a linha do dia que passou com as cotas e as solicitantes do legado; futuro, agenda desconhecida e repetida recusadas', async () => {
    const linhas = [
      `AG-1;${br(d.pA)};6;9000028:2`, // 2: o dia da grade dá lugar ao do legado, com a solicitante pelo CNES
      `AG-1;${br(d.antigo1)};4;U77:1`, // 3: dia antes da grade; solicitante que não existe (externa)
      `AG-1;${br(d.f1)};5;`, // 4: de hoje em diante
      `AG-X;${br(d.pA)};3;`, // 5: agenda não importada
      `AG-1;${br(d.pA)};6;9000028:2`, // 6: repetida
      `AG-1;;3;`, // 7: sem data
      `AG-2;${br(d.pA)};abc;`, // 8: cotas inválidas
    ];
    const p = await importar('COTAS_DIA', utf8(CAB_COTAS, linhas), 'cotas.csv', { aplicar: false });
    expect(p.contagens).toMatchObject({ linhas: 7, novos: 1, alterados: 1, recusados: 4, duplicadosNoArquivo: 1 });
    expect(p.contagens!.motivosRecusa).toEqual({ COTAS_DE_DIA_FUTURO: 1, AGENDA_NAO_IMPORTADA: 1, CAMPO_OBRIGATORIO: 1, VALOR_INVALIDO: 1 });
    expect(p.contagens!.extras).toMatchObject({ diasAtualizados: 1, unidadesNovas: 1 });
    expect(p.previa!.listas!.find((l) => l.chave === 'diasAlterados')!.itens[0]!.valores).toEqual(['AG-1', br(d.pA), 8, 'Grade', 6]);
    const a = await aplicar(p.id);
    expect(a.conferencia!.totais).toMatchObject({ origem: 7, destino: 2, confere: true });
    expect(await linhaDoDia(id.ag1, d.pA)).toEqual({ source: 'LEGADO', capacity: 6, blocked: 0, offered: 6 });
    expect(await linhaDoDia(id.ag1, d.antigo1)).toEqual({ source: 'LEGADO', capacity: 4, blocked: 0, offered: 4 });
    const solicitantes = async (data: string) =>
      (
        await db.query(
          'SELECT u.cnes, u.name, u.external, u.legacy_code, r.quota FROM schedule_day_requesters r JOIN schedule_days d ON d.id = r.day_id JOIN units u ON u.id = r.requesting_unit_id WHERE d.schedule_id = $1 AND d.date = $2::date',
          [id.ag1, data],
        )
      ).rows;
    expect(await solicitantes(d.pA)).toEqual([{ cnes: '9000028', name: 'UBS Jardim das Flores', external: false, legacy_code: null, quota: 2 }]);
    expect(await solicitantes(d.antigo1)).toMatchObject([{ external: true, legacy_code: 'U77', quota: 1 }]);
  });

  it('agendamentos, prévia: nada gravado; o de-para do tipo e da situação; as recusas por linha com o motivo; os conflitos dos futuros', async () => {
    const r = await enviar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, agendamentosBase().map(linhaAg)), 'agendamentos.csv').expect(201);
    expect(r.body.estrutura).toMatchObject({ codificacao: 'UTF8', separador: ';' });
    expect(Object.values(r.body.mapeamento).every((v) => v !== null)).toBe(true);
    principal = r.body.id;

    // Sem o de-para, a linha com o tipo e a situação que o OmniSaúde não reconhece fica de fora.
    const p1 = await previa(principal, r.body.mapeamento);
    expect(p1.contagens).toMatchObject({ linhas: 27, novos: 16, recusados: 10, duplicadosNoArquivo: 1 });
    expect(p1.contagens!.motivosRecusa).toEqual({
      VALOR_SEM_DE_PARA: 2,
      PESSOA_FALECIDA: 1,
      SITUACAO_FUTURA_INVALIDA: 1,
      AGENDA_NAO_IMPORTADA: 1,
      PESSOA_NAO_IMPORTADA: 1,
      DATA_INVALIDA: 1,
      HORARIO_INVALIDO: 1,
      SEM_CODIGO: 1,
      LINHA_EXEMPLO: 1,
      VALOR_INVALIDO: 1,
    });
    const tipo = p1.previa!.dePara!.find((c) => c.campo === 'tipo')!;
    expect(tipo.valores.find((v) => v.chave === 'PRIMEIRA CONSULTA')).toMatchObject({ codigo: 'PRIMEIRA_CONSULTA', automatico: true });
    expect(tipo.valores.find((v) => v.chave === '1A VEZ')).toMatchObject({ exemplo: '1a vez', codigo: null, linhas: 1 });
    const situacao = p1.previa!.dePara!.find((c) => c.campo === 'situacao')!;
    expect(situacao.valores.find((v) => v.chave === 'ATENDIDO')).toMatchObject({ codigo: 'ATENDIDO', automatico: true });
    expect(situacao.valores.find((v) => v.chave === 'FALTOU')).toMatchObject({ codigo: 'FALTOU', automatico: true });
    expect(situacao.valores.find((v) => v.chave === '7')).toMatchObject({ codigo: null });
    expect(p1.avisos.join(' ')).toMatch(/2 valor\(es\) do arquivo sem correspondência no de-para/);

    // Com o de-para escolhido (e guardado para a instituição): a linha entra, com a solicitante nova.
    const p = await previa(principal, r.body.mapeamento, { dePara: DE_PARA_AG });
    expect(p.contagens).toMatchObject({ linhas: 27, novos: 17, alterados: 0, iguais: 0, recusados: 9, duplicadosNoArquivo: 1, comAviso: 4 });
    expect(p.contagens!.extras).toEqual({ passados: 10, futuros: 7, encaixes: 2, conflitos: 2, unidadesNovas: 1, remarcacoesLigadas: 1 });
    expect(p.contagens!.motivosAviso).toEqual({ DIGITACAO_DESCONHECIDA: 1, ACIMA_DAS_VAGAS: 1, FORA_DA_GRADE: 1, UNIDADE_SOLICITANTE_CRIADA: 1 });
    expect(p.previa!.dePara!.find((c) => c.campo === 'tipo')!.valores.find((v) => v.chave === '1A VEZ')).toMatchObject({ codigo: 'PRIMEIRA_CONSULTA', automatico: false });

    // As recusas e os avisos com a linha, o código, o motivo e o campo.
    const recusa = (codigo: string) => p.previa!.recusados.filter((x) => x.codigo === codigo).map((x) => [x.linha, x.motivo, x.campo]);
    expect(recusa('A-013')).toEqual([[linhaDe('A-013'), 'PESSOA_FALECIDA', 'codigo_paciente']]);
    expect(recusa('A-014')).toEqual([[linhaDe('A-014'), 'SITUACAO_FUTURA_INVALIDA', 'situacao']]);
    expect(recusa('A-015')).toEqual([[linhaDe('A-015'), 'AGENDA_NAO_IMPORTADA', 'codigo_agenda']]);
    expect(recusa('A-016')).toEqual([[linhaDe('A-016'), 'PESSOA_NAO_IMPORTADA', 'codigo_paciente']]);
    expect(recusa('A-030')).toEqual([[linhaDe('A-030'), 'DATA_INVALIDA', 'data']]);
    expect(recusa('A-031')).toEqual([[linhaDe('A-031'), 'HORARIO_INVALIDO', 'hora_inicio']]);
    expect(recusa('A-032')).toEqual([[linhaDe('A-032'), 'VALOR_INVALIDO', 'encaixe']]);
    expect(p.previa!.recusados.find((x) => x.linha === 24)).toMatchObject({ motivo: 'SEM_CODIGO', codigo: null });
    expect(p.previa!.recusados.find((x) => x.linha === 25)).toMatchObject({ motivo: 'LINHA_EXEMPLO' });
    expect(p.previa!.duplicados).toEqual([expect.objectContaining({ linha: 27, codigo: 'A-001', onde: 'ARQUIVO', criterio: 'CODIGO', linhaOriginal: 2, dadosDiferentes: true })]);
    expect(p.previa!.avisos.map((x) => [x.linha, x.codigo, x.motivo]).sort()).toEqual(
      [
        [linhaDe('A-003'), 'A-003', 'DIGITACAO_DESCONHECIDA'],
        [linhaDe('A-011'), 'A-011', 'ACIMA_DAS_VAGAS'],
        [linhaDe('A-012'), 'A-012', 'FORA_DA_GRADE'],
        [linhaDe('A-017'), 'A-017', 'UNIDADE_SOLICITANTE_CRIADA'],
      ].sort(),
    );
    const lista = (chave: string) => p.previa!.listas!.find((l) => l.chave === chave)!;
    expect(lista('agendamentosNovos').total).toBe(17);
    expect(lista('agendamentosNovos').itens.find((x) => x.codigo === 'A-008')!.valores).toEqual(['A-008', 'AG-2', br(d.pA), '13:00 (ficha 2)', 'Chegou', 'Passado']);
    expect(lista('conflitos').itens.map((x) => x.valores)).toEqual([
      ['A-011', 'AG-1', br(d.f1), '08:00', 'Acima das vagas'],
      ['A-012', 'AG-1', br(d.f1), '13:00', 'Fora da grade'],
    ]);
    expect(lista('unidadesExternas').itens.map((x) => x.valores)).toEqual([['U99', null, 'Posto Rural Teste']]);
    expect(p.avisos.join(' ')).not.toMatch(/digitação não veio/);

    // A prévia não grava nada.
    expect(await importados()).toBe(0);
    expect(await contar("SELECT count(*) AS n FROM legacy_links WHERE entity = 'AGENDAMENTOS'")).toBe(0);
    expect(await contar("SELECT count(*) AS n FROM units WHERE legacy_code = 'U99'")).toBe(0);
    // O de-para ficou guardado com o mapeamento da instituição (a tela não o vê como coluna).
    const salvo = (await t.http().get(`/api/migracao/entidades/AGENDAMENTOS/mapeamento?sistema=${SISTEMA}`).set(auth(gestora)).expect(200)).body;
    expect(Object.keys(salvo.mapeamento).sort()).toEqual([...CAMPOS_AG].sort());
    expect((await db.query("SELECT mapping->'@dePara' AS x FROM legacy_import_mappings WHERE entity = 'AGENDAMENTOS'")).rows[0].x).toEqual(DE_PARA_AG);
  });

  it('agendamentos, aplicação interrompida e retomada: passado sem trava, futuro na vaga, encaixe, remarcação, canal e histórico da importação', async () => {
    MigracaoService.loteAplicacao = 4;
    MigracaoService.ganchoDeTeste = async (etapa, _id, lote) => {
      if (etapa === 'APLICANDO' && lote === 2) throw new Error('queda simulada do servidor');
    };
    await t.http().post(`/api/migracao/importacoes/${principal}/aplicar`).set(auth(gestora)).expect(500);
    const parada = await detalhe(principal);
    expect(parada).toMatchObject({ status: 'APLICANDO', processamento: null, progresso: { processados: 8, total: 27 }, erro: { codigo: 'ERRO_INTERNO' } });
    expect(parada.resultado).toMatchObject({ novos: 8, lotes: 2 });
    expect(await importados()).toBe(8);
    MigracaoService.ganchoDeTeste = null;
    const fim = await aplicar(principal);
    expect(fim).toMatchObject({ progresso: { processados: 27, total: 27 }, erro: null });
    expect(fim.resultado).toMatchObject({ linhas: 27, novos: 17, recusados: 9, duplicadosNoArquivo: 1, lotes: 7 });
    expect(fim.resultado!.extras).toEqual({ passados: 10, futuros: 7, encaixes: 2, conflitos: 2, unidadesNovas: 1, remarcacoesLigadas: 1 });
    expect(fim.resultado!.recusadosNaAplicacao.map((x) => [x.codigo, x.motivo]).sort()).toEqual([
      ['A-013', 'PESSOA_FALECIDA'],
      ['A-015', 'AGENDA_NAO_IMPORTADA'],
      ['A-016', 'PESSOA_NAO_IMPORTADA'],
    ]);
    expect(fim.resultado!.avisosNaAplicacao!.map((x) => [x.codigo, x.motivo]).sort()).toEqual([
      ['A-011', 'ACIMA_DAS_VAGAS'],
      ['A-012', 'FORA_DA_GRADE'],
      ['A-017', 'UNIDADE_SOLICITANTE_CRIADA'],
    ]);
    // O acompanhamento (a tela a cada 2 s) e a lista vêm sem as listas da aplicação, que citam a pessoa e a agenda:
    // estão no detalhe, que vai para a trilha.
    const acompanhado = (await t.http().get(`/api/migracao/importacoes/${principal}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
    expect(acompanhado.resultado).toMatchObject({ novos: 17, recusadosNaAplicacao: [] });
    expect(acompanhado.resultado).not.toHaveProperty('avisosNaAplicacao');
    const naLista = ((await t.http().get('/api/migracao/importacoes').set(auth(gestora)).expect(200)).body as ResumoMigracao[]).find((x) => x.id === principal)!;
    expect(naLista.resultado).toMatchObject({ novos: 17, recusadosNaAplicacao: [] });
    expect(naLista.resultado).not.toHaveProperty('avisosNaAplicacao');
    expect(await importados()).toBe(17);
    expect(await contar('SELECT count(*) AS n FROM appointments WHERE legacy_code = ANY($1)', [['A-013', 'A-014', 'A-015', 'A-016', 'A-030', 'A-031', 'A-032', 'EXEMPLO-0001']])).toBe(0);

    // Passado: como aconteceu, sem conferir a vaga; quem marcou, a digitação, o prontuário.
    const a1 = (await agendamento('A-001'))!;
    expect(a1).toMatchObject({
      schedule_id: id.ag1,
      unit_id: id.ubs,
      requesting_unit_id: id.ubs,
      pessoa: 'P-001',
      status: 'ATENDIDO',
      kind: 'PRIMEIRA_CONSULTA',
      channel: 'IMPORTACAO',
      seat: 1,
      ticket: null,
      extra: false,
      dia: d.pA,
      inicio: utc(d.pA, '08:00'),
      fim: utc(d.pA, '08:30'),
      criado: utc(somarDias(d.pA, -3), '09:15'),
      created_by: id.medica,
      notes: 'Pressão alta: orientação dada',
    });
    expect(a1.legacy_data).toEqual({ situacao: 'Atendido', usuario: { nome: 'Médica do Sistema Anterior', cpf: CPF_MEDICA } });
    expect(await agendamento('A-002')).toMatchObject({ status: 'FALTOU', seat: 2, inicio: utc(d.pA, '08:00'), created_by: null });
    const a3 = (await agendamento('A-003'))!;
    expect(a3).toMatchObject({ status: 'AGENDADO', seat: 1, inicio: utc(d.pA, '14:00'), fim: utc(d.pA, '14:20') });
    expect(a3.legacy_data).toEqual({ situacao: 'Agendado', digitacaoDesconhecida: true });
    expect(await agendamento('A-004')).toMatchObject({ status: 'CANCELADO', cancelado: utc(somarDias(d.pA, -1), '10:00'), cancel_channel: 'IMPORTACAO', cancel_reason: 'Paciente desistiu' });
    expect(await agendamento('A-007')).toMatchObject({ extra: true, seat: null, ticket: null, extra_authorized_by: id.gestora, extra_reason: 'Encaixe importado do sistema anterior' });
    // Ordem de chegada: a ficha é a posição de 1 minuto a partir do começo do turno.
    expect(await agendamento('A-008')).toMatchObject({ schedule_id: id.ag2, ticket: 2, seat: 1, inicio: utc(d.pA, '13:01'), fim: utc(d.pA, '13:02') });
    expect(await agendamento('A-009')).toMatchObject({ schedule_id: id.ag2, ticket: 1, seat: 1, inicio: utc(d.pA, '13:00') });
    expect(await agendamento('880050')).toMatchObject({ code: 880050, dia: d.pB });
    const seq = (await db.query('SELECT last_value, is_called FROM appointments_code_seq')).rows[0];
    expect(Number(seq.last_value) + (seq.is_called ? 1 : 0)).toBeGreaterThan(880050);
    // O dia sem grade (antes da vigência) ganha a linha com 0 vagas, do legado.
    expect(await agendamento('A-022')).toMatchObject({ dia: d.antigo2, inicio: utc(d.antigo2, '08:00') });
    expect(await linhaDoDia(id.ag1, d.antigo2)).toEqual({ source: 'LEGADO', capacity: 0, blocked: 0, offered: 0 });
    expect(await linhaDoDia(id.ag1, d.pA)).toMatchObject({ source: 'LEGADO', offered: 6 });

    // Futuro: na vaga, acima das vagas (posição a mais) e fora da grade; a remarcação ligada à origem.
    expect(await agendamento('A-010')).toMatchObject({ status: 'AGENDADO', seat: 1, dia: d.f1 });
    expect(await agendamento('A-011')).toMatchObject({ status: 'CONFIRMADO', seat: 2, confirmation_channel: 'IMPORTACAO' });
    expect(await agendamento('A-012')).toMatchObject({ status: 'AGENDADO', seat: 1, inicio: utc(d.f1, '13:00') });
    expect(await agendamento('A-020')).toMatchObject({ status: 'AGENDADO', extra: true, seat: null, dia: d.f2 });
    const [a5, a6] = [(await agendamento('A-005'))!, (await agendamento('A-006'))!];
    expect(a6.rescheduled_from_id).toBe(a5.id);
    expect(a5).toMatchObject({ status: 'REMARCADO', rescheduled_from_id: null, cancelado: null, cancel_reason: null });
    // A data e o motivo da remarcação no legado ficam no legacy_data (as colunas são do cancelamento) e no evento REMARCADO
    // da origem, como a remarcação da equipe (o AG08): canal da importação, quem digitou o novo, de, para e o novo horário.
    expect(a5.legacy_data).toEqual({ situacao: 'Remarcado', canceladoEm: instanteLocal(somarDias(d.pB, -1), '10:00', fuso).toISOString(), motivoCancelamento: 'Paciente pediu outra data' });
    expect(a6).toMatchObject({ created_by: id.recepcao });
    const remarcado = (
      await db.query(
        `SELECT e.kind, e.channel, e.user_id, e.reason, e.data, ${hm('e.at')} AS em FROM appointment_events e JOIN appointments a ON a.id = e.appointment_id
          WHERE a.legacy_source = $1 AND e.kind <> 'IMPORTADO'`,
        [SISTEMA],
      )
    ).rows;
    expect(remarcado).toEqual([
      {
        kind: 'REMARCADO',
        channel: 'IMPORTACAO',
        user_id: id.recepcao,
        reason: 'Paciente pediu outra data',
        em: utc(somarDias(d.pB, -1), '10:00'),
        data: { importacao: principal, de: instanteLocal(d.pB, '09:00', fuso).toISOString(), para: a6.id, novoInicio: instanteLocal(d.f1, '09:00', fuso).toISOString(), novaAgendaId: id.ag1 },
      },
    ]);

    // As solicitantes: a nova entra como externa (com o nome do arquivo); a achada pelo CNES ganha o código do legado.
    const u99 = (await db.query("SELECT id, name, external FROM units WHERE legacy_source = $1 AND legacy_code = 'U99'", [SISTEMA])).rows[0];
    expect(u99).toMatchObject({ name: 'Posto Rural Teste', external: true });
    const a17 = (await agendamento('A-017'))!;
    expect(a17).toMatchObject({ requesting_unit_id: u99.id, kind: 'PRIMEIRA_CONSULTA', status: 'AGENDADO' });
    expect(a17.legacy_data).toEqual({ situacao: '7' });
    expect(await agendamento('A-018')).toMatchObject({ requesting_unit_id: id.ubs2 });
    expect((await db.query('SELECT legacy_code FROM units WHERE id = $1', [id.ubs2])).rows[0].legacy_code).toBe('U02');

    // O histórico: um evento IMPORTADO por agendamento, pelo canal da importação, com quem importou e o conflito (e o
    // REMARCADO da origem, acima).
    expect(await eventosImportados()).toBe(17);
    expect(
      await contar("SELECT count(*) AS n FROM appointment_events e JOIN appointments a ON a.id = e.appointment_id WHERE a.legacy_source = $1 AND e.kind = 'IMPORTADO' AND (e.channel <> 'IMPORTACAO' OR e.user_id <> $2)", [
        SISTEMA,
        id.gestora,
      ]),
    ).toBe(0);
    const ev = (await db.query("SELECT e.data FROM appointment_events e JOIN appointments a ON a.id = e.appointment_id WHERE a.legacy_code = 'A-011'")).rows[0].data;
    expect(ev).toMatchObject({ importacao: principal, linha: linhaDe('A-011'), codigoLegado: 'A-011', situacao: 'CONFIRMADO', posicao: 2, conflito: 'ACIMA_DAS_VAGAS' });

    // O prontuário: a pessoa na unidade realizadora, com o número do legado.
    expect((await db.query("SELECT p.legacy_code, r.source FROM patient_records r JOIN patients p ON p.id = r.patient_id WHERE r.unit_id = $1 AND r.number = 'PR-7781'", [id.ubs])).rows).toEqual([
      { legacy_code: 'P-001', source: SISTEMA },
    ]);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.agendamento.criar'")).toBe(17);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.retomar' AND entity_id = $1", [principal])).toBe(1);
  });

  it('conferência: totais por mês, situação e unidade; agendamentos por mês e situação (AG07) e cotas e utilizadas por mês (AG04); os CSVs', async () => {
    const x = await detalhe(principal);
    const c = x.conferencia!;
    expect(c.totais).toMatchObject({ origem: 27, recusados: 9, duplicados: 1, aceitos: 17, semDestino: 0, destino: 17, diferenca: 10, naoExplicada: 0, confere: true });
    expect(c.totais.pessoasNaBase).toBeUndefined();
    expect(c.rotulos).toEqual({ origem: 'Agendamentos no arquivo', destino: 'Agendamentos no OmniSaúde ligados ao arquivo' });
    expect(c.quebras.map((q) => q.dimensao)).toEqual(['MES', 'SITUACAO', 'UNIDADE']);
    for (const q of c.quebras) for (const l of q.linhas) expect(l.naoExplicada, `${q.dimensao} ${l.rotulo}`).toBe(0);
    const porSituacao = Object.fromEntries(c.quebras[1]!.linhas.map((l) => [l.categoria, l.destino]));
    expect(porSituacao).toMatchObject({ AGENDADO: 7, CONFIRMADO: 1, ATENDIDO: 6, FALTOU: 1, CANCELADO: 1, REMARCADO: 1 });
    expect(c.quebras[2]!.linhas.find((l) => l.categoria === id.ubs)).toMatchObject({ rotulo: 'UBS Centro', destino: 17 });

    const porMes = c.tabelas!.find((tab) => tab.chave === 'AGENDAMENTOS_POR_MES')!;
    // O "Agendamentos (AG07)" conta o cancelado, como o AG07 (entrega 4); o remarcado conta só na data nova.
    expect(['AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU', 'CANCELADO', 'REMARCADO', 'TOTAL', 'AG07'].map((k) => total(porMes, k))).toEqual([7, 1, 6, 1, 1, 1, 17, 16]);
    expect(porMes.colunas.find((col) => col.chave === 'AG07')).toEqual({ chave: 'AG07', rotulo: 'Agendamentos (AG07)', dica: 'Com os cancelados, sem os remarcados (como o AG07)' });
    const meses = [...new Set([d.pA, d.pB, d.f1, d.f2, d.antigo2].map((x) => x.slice(0, 7)))].sort();
    expect(porMes.linhas.map((l) => l.chave)).toEqual(meses);
    const cotas = c.tabelas!.find((tab) => tab.chave === 'COTAS_POR_MES')!;
    const soma = await contar('SELECT coalesce(sum(offered), 0) AS n FROM schedule_days WHERE schedule_id = ANY($1::uuid[]) AND date BETWEEN $2::date AND $3::date', [[id.ag1, id.ag2], d.antigo2, d.f2]);
    const dias = await contar('SELECT count(*) AS n FROM schedule_days WHERE schedule_id = ANY($1::uuid[]) AND date BETWEEN $2::date AND $3::date', [[id.ag1, id.ag2], d.antigo2, d.f2]);
    expect(['DIAS', 'COTAS', 'UTILIZADAS', 'RESTANTE', 'ENCAIXES'].map((k) => total(cotas, k))).toEqual([dias, soma, 13, soma - 13, 2]);

    // Refazer a conferência dá o mesmo.
    const refeita = (await t.http().post(`/api/migracao/importacoes/${principal}/conferencia`).set(auth(gestora)).expect(200)).body as ConferenciaMigracao;
    expect(refeita.totais).toMatchObject({ origem: 27, destino: 17, confere: true });

    const csv = await t.http().get(`/api/migracao/importacoes/${principal}/conferencia.csv`).set(auth(gestora)).buffer(true).expect(200);
    expect(csv.text.startsWith('﻿')).toBe(true);
    expect(csv.text).toContain('Agendamentos no arquivo (origem);27');
    expect(csv.text).toContain('Agendamentos no OmniSaúde ligados ao arquivo (destino);17');
    expect(csv.text).toContain('Agendamentos por mês e situação');
    expect(csv.text).toContain('Cotas e utilizadas por mês (AG04)');
    expect(csv.text).not.toContain('Idade calculada em');

    const pend = await t.http().get(`/api/migracao/importacoes/${principal}/pendencias.csv`).set(auth(gestora)).buffer(true).expect(200);
    const linhas = pend.text.replace(/^﻿/, '').split('\r\n');
    expect(linhas[0]).toBe('Tipo;Linha;Código no sistema anterior;Motivo;Campo;Valor;Detalhe');
    const comeca = (prefixo: string) => linhas.find((l) => l.startsWith(prefixo));
    expect(comeca(`Recusada;${linhaDe('A-013')};A-013;`)).toContain(MOTIVOS_RECUSA.PESSOA_FALECIDA);
    expect(comeca(`Recusada;${linhaDe('A-015')};A-015;`)).toContain(MOTIVOS_RECUSA.AGENDA_NAO_IMPORTADA);
    expect(comeca(`Aviso;${linhaDe('A-011')};A-011;`)).toContain(MOTIVOS_AVISO.ACIMA_DAS_VAGAS);
    expect(comeca(`Aviso;${linhaDe('A-012')};A-012;`)).toContain(MOTIVOS_AVISO.FORA_DA_GRADE);
    expect(comeca('Duplicada no arquivo;27;A-001;')).toContain('Repete a linha 2 (código A-001), com dados diferentes');
    // Cada pendência uma vez (a da aplicação no lugar da da prévia).
    expect(linhas.filter((l) => l.startsWith(`Aviso;${linhaDe('A-011')};`))).toHaveLength(1);
    expect(linhas.filter((l) => l.startsWith(`Recusada;${linhaDe('A-013')};`))).toHaveLength(1);
  });

  it('reimportar: o mesmo arquivo não muda nada; a situação que mudou no legado é atualizada, o resto fica, e nada se apaga', async () => {
    const eventos = await eventosImportados();
    const mesmo = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, agendamentosBase().map(linhaAg)), 'agendamentos-de-novo.csv');
    expect(mesmo.contagens).toMatchObject({ linhas: 27, novos: 0, alterados: 0, iguais: 17, recusados: 9, duplicadosNoArquivo: 1, comAviso: 1 });
    expect(mesmo.resultado).toMatchObject({ novos: 0, alterados: 0, iguais: 17 });
    expect(mesmo.conferencia!.totais).toMatchObject({ origem: 27, destino: 17, confere: true });
    expect(await importados()).toBe(17);
    expect(await eventosImportados()).toBe(eventos);
    expect(await contar("SELECT count(*) AS n FROM units WHERE legacy_code = 'U99'")).toBe(1);

    // O legado cancelou A-010 e mudou a observação de A-002; A-022 saiu do arquivo.
    const mudado = agendamentosBase()
      .filter((x) => x.codigo_agendamento !== 'A-022')
      .map((x) =>
        x.codigo_agendamento === 'A-010'
          ? { ...x, situacao: 'Cancelado', cancelado_em: `${br(somarDias(hoje, -1))} 10:00`, motivo_cancelamento: 'Desistência por telefone' }
          : x.codigo_agendamento === 'A-002'
            ? { ...x, observacao: 'Trazer os exames' }
            : x,
      );
    const p = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, mudado.map(linhaAg)), 'agendamentos-mudou.csv', { aplicar: false });
    expect(p.contagens).toMatchObject({ linhas: 26, novos: 0, alterados: 1, iguais: 15, recusados: 9, duplicadosNoArquivo: 1 });
    expect(p.contagens!.extras).toMatchObject({ futuros: 1 });
    expect(p.contagens!.motivosAviso).toMatchObject({ MUDOU_SEM_EFEITO: 1 });
    expect(p.previa!.listas!.find((l) => l.chave === 'agendamentosAlterados')!.itens.map((i) => i.valores)).toEqual([['A-010', (await agendamento('A-010'))!.code, 'Agendado', 'Cancelado']]);
    const a = await aplicar(p.id);
    expect(a.resultado).toMatchObject({ alterados: 1, iguais: 15 });
    expect(a.conferencia!.totais).toMatchObject({ origem: 26, destino: 16, naoExplicada: 0, confere: true });
    expect(await agendamento('A-010')).toMatchObject({ status: 'CANCELADO', seat: 1, cancelado: utc(somarDias(hoje, -1), '10:00'), cancel_channel: 'IMPORTACAO', cancel_reason: 'Desistência por telefone' });
    const mudou = (await db.query("SELECT e.data FROM appointment_events e JOIN appointments a ON a.id = e.appointment_id WHERE a.legacy_code = 'A-010' AND e.data ? 'mudou'")).rows;
    expect(mudou).toEqual([{ data: expect.objectContaining({ importacao: a.id, mudou: { situacao: { de: 'AGENDADO', para: 'CANCELADO' } } }) }]);
    expect(await eventosImportados()).toBe(eventos + 1);
    expect((await agendamento('A-002'))!.notes).toBeNull();
    expect(await agendamento('A-022')).toMatchObject({ status: 'ATENDIDO' });
    expect(await importados()).toBe(17);

    // O mesmo arquivo mudado de novo: nada muda e o aviso não volta.
    const de = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, mudado.map(linhaAg)), 'agendamentos-mudou-de-novo.csv');
    expect(de.contagens).toMatchObject({ novos: 0, alterados: 0, iguais: 16 });
    expect(de.contagens!.motivosAviso.MUDOU_SEM_EFEITO).toBeUndefined();
    expect(await eventosImportados()).toBe(eventos + 1);
  });

  it('cotas do dia reimportadas: a igual não muda; o dia da grade dá lugar às cotas do legado', async () => {
    const p = await importar('COTAS_DIA', utf8(CAB_COTAS, [`AG-1;${br(d.pA)};6;9000028:2`, `AG-1;${br(d.pB)};7;`]), 'cotas-de-novo.csv');
    expect(p.contagens).toMatchObject({ linhas: 2, novos: 0, iguais: 1, alterados: 1, recusados: 0 });
    expect(p.contagens!.extras).toMatchObject({ diasAtualizados: 1 });
    expect(await linhaDoDia(id.ag1, d.pA)).toEqual({ source: 'LEGADO', capacity: 6, blocked: 0, offered: 6 });
    expect(await linhaDoDia(id.ag1, d.pB)).toEqual({ source: 'LEGADO', capacity: 7, blocked: 0, offered: 7 });
    expect(p.conferencia!.tabelas!.map((tab) => tab.chave)).toEqual(['COTAS_POR_MES']);
  });

  it('arquivo em Latin-1 com acentos (a situação "Não compareceu" pelo nome); o modelo enviado como veio só tem a linha de exemplo', async () => {
    const linhas = [
      ag('A-040', 'AG-1', 'P-004', d.pC, '11:00', 'Retorno', 'Não compareceu', { observacao: 'Avisou que não viria, ligação às 10h' }),
      ag('A-041', 'AG-1', 'P-003', d.pC, '11:30', 'Primeira consulta', 'Atendido', { usuario_nome: 'José Antônio Recepção', remarcado_de: 'A-999' }),
    ].map(linhaAg);
    const r = await enviar('AGENDAMENTOS', latin1(CAB_AGENDAMENTOS, linhas), 'agendamentos-latin1.csv').expect(201);
    expect(r.body.estrutura.codificacao).toBe('LATIN1');
    const p = await previa(r.body.id, r.body.mapeamento);
    expect(p.contagens).toMatchObject({ linhas: 2, novos: 2, recusados: 0 });
    expect(p.contagens!.extras).toEqual({ passados: 2, remarcacoesSemOrigem: 1 });
    expect(p.previa!.dePara!.find((c) => c.campo === 'situacao')!.valores.find((v) => v.chave === 'NAO COMPARECEU')).toMatchObject({ exemplo: 'Não compareceu', codigo: 'FALTOU', automatico: true });
    expect((await aplicar(p.id)).resultado!.extras).toEqual({ passados: 2, remarcacoesSemOrigem: 1 });
    const a40 = (await agendamento('A-040'))!;
    expect(a40).toMatchObject({ status: 'FALTOU', notes: 'Avisou que não viria, ligação às 10h', dia: d.pC });
    expect(a40.legacy_data).toEqual({ situacao: 'Não compareceu' });
    // A origem da remarcação que não veio fica guardada (a reimportação com ela liga depois).
    expect(await agendamento('A-041')).toMatchObject({ rescheduled_from_id: null, legacy_data: { situacao: 'Atendido', usuario: { nome: 'José Antônio Recepção', cpf: null }, remarcadoDe: 'A-999' } });

    // O modelo baixado e enviado sem preencher: só a linha de exemplo, recusada.
    const modelo = await t.http().get('/api/migracao/entidades/AGENDAMENTOS/modelo?formato=csv').set(auth(gestora)).buffer(true).expect(200);
    const m = await enviar('AGENDAMENTOS', Buffer.from(modelo.text, 'utf8'), 'modelo.csv').expect(201);
    const pm = await previa(m.body.id, m.body.mapeamento);
    expect(pm.contagens).toMatchObject({ linhas: 1, novos: 0, recusados: 1 });
    expect(pm.contagens!.motivosRecusa).toEqual({ LINHA_EXEMPLO: 1 });
    await t.http().post(`/api/migracao/importacoes/${m.body.id}/descartar`).set(auth(gestora)).expect(200);
  });

  it('agendas reimportadas: a igual não muda; a grade nova de hoje em diante vira versão (com os afetados); a inativa no legado é encerrada', async () => {
    const versoes = async (agenda: string) =>
      (await db.query('SELECT valid_from::text AS de, valid_to::text AS ate FROM schedule_versions WHERE schedule_id = $1 AND discarded_at IS NULL ORDER BY valid_from', [agenda])).rows;
    const antes = await versoes(id.ag1);
    // O de-para do dia da semana ficou guardado: o mesmo arquivo entra sem escolher de novo, e nada muda.
    const igual = await importar('AGENDAS', utf8(CAB_AGENDAS, agendasBase()), 'agendas-de-novo.csv');
    expect(igual.contagens).toMatchObject({ linhas: 16, novos: 0, alterados: 0, iguais: 2, recusados: 2 });
    expect(await versoes(id.ag1)).toEqual(antes);

    // O legado mudou a grade da AG-1 a partir de f2 (só até as 10:00) e inativou a AG-2.
    const mudado = [...turnosAg1(d.vig, somarDias(d.f2, -1)), ...turnosAg1(d.f2, '', '10:00'), ...turnosAg2('I')];
    const p = await importar('AGENDAS', utf8(CAB_AGENDAS, mudado), 'agendas-mudou.csv', { aplicar: false });
    expect(p.contagens).toMatchObject({ linhas: 21, novos: 0, alterados: 2, iguais: 0, recusados: 0 });
    expect(p.contagens!.extras).toMatchObject({ linhasDeTurno: 21, versoesNovas: 1, encerradas: 1, afetados: 1 });
    const alteradas = p.previa!.listas!.find((l) => l.chave === 'agendasAlteradas')!.itens;
    expect(alteradas.find((x) => x.codigo === 'AG-1')!.valores[2]).toBe(`Grade nova a partir de ${br(d.f2)}`);
    expect(alteradas.find((x) => x.codigo === 'AG-1')!.valores[3]).toBe(1);
    expect(alteradas.find((x) => x.codigo === 'AG-2')!.valores[2]).toBe('Encerrada (inativa no sistema anterior)');
    await aplicar(p.id);
    expect(await versoes(id.ag1)).toEqual([
      { de: d.vig, ate: somarDias(d.f2, -1) },
      { de: d.f2, ate: null },
    ]);
    expect(await linhaDoDia(id.ag1, d.f2)).toMatchObject({ capacity: 4 });
    expect((await db.query('SELECT active, close_reason FROM schedules WHERE id = $1', [id.ag2])).rows[0]).toEqual({ active: false, close_reason: 'Inativa no sistema anterior' });
    // O agendado que a grade nova deixou fora continua lá (vai para os afetados da agenda).
    expect(await agendamento('A-018')).toMatchObject({ status: 'AGENDADO', dia: d.f2 });
  });

  it('reimportar depois do OmniSaúde: a chegada, o cancelamento e a vaga tomada no OmniSaúde não voltam atrás; a volta para a vaga ocupada não entra', async () => {
    const recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    const pessoas = [
      `P-101;Paciente Reimporta Um;10/01/1980;F;${cpf(101)};`,
      `P-102;Paciente Reimporta Dois;11/02/1981;M;${cpf(102)};`,
      `P-103;Paciente Reimporta Tres;12/03/1982;F;${cpf(103)};`,
      `P-104;Paciente Reimporta Quatro;13/04/1983;M;${cpf(104)};`,
    ];
    expect((await importar('PESSOAS', utf8(CAB_PESSOAS, pessoas), 'pessoas-reimporta.csv')).resultado).toMatchObject({ novos: 4, recusados: 0 });
    const pessoaId = async (codigo: string) => (await db.query('SELECT id FROM patients WHERE legacy_code = $1', [codigo])).rows[0].id as string;
    const f = d.f1;
    const primeira = [
      ag('R-101', 'AG-1', 'P-101', hoje, '11:00', 'Primeira consulta', 'Agendado'),
      ag('R-102', 'AG-1', 'P-102', f, '11:30', 'Primeira consulta', 'Agendado'),
      ag('R-103', 'AG-1', 'P-103', f, '11:00', 'Primeira consulta', 'Cancelado'),
    ];
    expect((await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, primeira.map(linhaAg)), 'agendamentos-reimporta-1.csv')).resultado).toMatchObject({ novos: 3, recusados: 0 });
    const r101 = (await agendamento('R-101'))!;
    const r102 = (await agendamento('R-102'))!;

    // No OmniSaúde: R-101 chega (atendido, com o atendimento aberto); R-102 é cancelado e a vaga vai para P-104; a vaga
    // de R-103 (cancelado no legado) vai para P-102.
    const acao = (agendamentoId: unknown, nome: string, corpo: object) => t.http().post(`/api/agenda/agendamentos/${agendamentoId}/${nome}`).set(auth(recepcao)).send(corpo);
    expect((await acao(r101.id, 'chegada', {})).status).toBe(200);
    expect((await acao(r102.id, 'cancelar', { motivo: 'Pessoa pediu pelo telefone', canal: 'TELEFONE' })).status).toBe(200);
    for (const [pessoa, hora] of [
      ['P-104', '11:30'],
      ['P-102', '11:00'],
    ] as const) {
      const r = await t
        .http()
        .post('/api/agenda/agendamentos')
        .set(auth(recepcao))
        .send({ agendaId: id.ag1, pacienteId: await pessoaId(pessoa), inicio: instanteLocal(f, hora, fuso).toISOString(), tipo: 'PRIMEIRA_CONSULTA' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }

    // No legado (durante a transição), R-101 foi cancelado, R-102 confirmado e R-103 voltou a agendado.
    const segunda = primeira.map((x, i) => ({ ...x, situacao: ['Cancelado', 'Confirmado', 'Agendado'][i]! }));
    const p = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, segunda.map(linhaAg)), 'agendamentos-reimporta-2.csv', { aplicar: false });
    expect(p.contagens).toMatchObject({ linhas: 3, novos: 0, alterados: 0, iguais: 3, recusados: 0, comAviso: 3 });
    expect(p.contagens!.motivosAviso).toEqual({ MUDOU_NO_OMNISAUDE: 2, VOLTA_SEM_VAGA: 1 });
    const a = await aplicar(p.id);
    expect(a.resultado).toMatchObject({ novos: 0, alterados: 0, iguais: 3 });
    const ativos = (hora: string) => contar("SELECT count(*) AS n FROM appointments WHERE schedule_id = $1 AND starts_at = $2 AND status IN ('AGENDADO', 'CONFIRMADO')", [id.ag1, instanteLocal(f, hora, fuso)]);
    expect([(await agendamento('R-101'))!.status, (await agendamento('R-102'))!.status, (await agendamento('R-103'))!.status]).toEqual(['ATENDIDO', 'CANCELADO', 'CANCELADO']);
    expect(await agendamento('R-102')).toMatchObject({ cancel_channel: 'TELEFONE', cancel_reason: 'Pessoa pediu pelo telefone' });
    expect(await contar('SELECT count(*) AS n FROM encounters WHERE appointment_id = $1', [r101.id])).toBe(1);
    expect([await ativos('11:00'), await ativos('11:30')]).toEqual([1, 1]);
    expect(await contar("SELECT count(*) AS n FROM appointment_events e JOIN appointments a ON a.id = e.appointment_id WHERE a.legacy_code IN ('R-101', 'R-102', 'R-103') AND e.data ? 'mudou'")).toBe(0);

    // O mesmo arquivo de novo: nada muda e o aviso não volta.
    const de = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, segunda.map(linhaAg)), 'agendamentos-reimporta-3.csv');
    expect(de.contagens).toMatchObject({ novos: 0, alterados: 0, iguais: 3 });
    expect([de.contagens!.motivosAviso.MUDOU_NO_OMNISAUDE, de.contagens!.motivosAviso.VOLTA_SEM_VAGA]).toEqual([undefined, undefined]);
  });

  // ─── A data e o motivo do cancelamento na reimportação (PENDENCIAS-94) ─────

  /** Os eventos REMARCADO do agendamento importado, com o instante em UTC ("AAAA-MM-DD HH:MM"). */
  const remarcados = async (codigo: string) =>
    (
      await db.query(
        `SELECT e.channel, e.user_id, e.reason, ${hm('e.at')} AS em FROM appointment_events e JOIN appointments a ON a.id = e.appointment_id
          WHERE a.legacy_source = $1 AND a.legacy_code = $2 AND e.kind = 'REMARCADO'`,
        [SISTEMA, codigo],
      )
    ).rows;

  it('reimportar a remarcação feita no legado entre duas importações: a data e o motivo de lá vão para legacy_data e para o REMARCADO', async () => {
    expect((await importar('PESSOAS', utf8(CAB_PESSOAS, [`P-111;Paciente Remarca Legado;14/05/1984;F;${cpf(111)};`]), 'pessoas-remarca.csv')).resultado).toMatchObject({
      novos: 1,
      recusados: 0,
    });
    const primeira = ag('R-111', 'AG-1', 'P-111', d.f1, '10:00', 'Primeira consulta', 'Agendado');
    expect((await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, [linhaAg(primeira)]), 'agendamentos-remarca-1.csv')).resultado).toMatchObject({ novos: 1, recusados: 0 });
    expect((await agendamento('R-111'))!.legacy_data).toEqual({ situacao: 'Agendado' });

    // No legado, a pessoa pediu outro dia: R-111 fica Remarcado (com a data e o motivo nas colunas do cancelamento) e
    // R-112 é a remarcação, digitada pela recepção.
    const segunda = [
      linhaAg({ ...primeira, situacao: 'Remarcado', cancelado_em: `${br(somarDias(hoje, -1))} 15:00`, motivo_cancelamento: 'Pessoa pediu outro dia' }),
      linhaAg(ag('R-112', 'AG-1', 'P-111', d.f1, '10:30', 'Primeira consulta', 'Agendado', { remarcado_de: 'R-111', usuario_cpf: staffCpf('recepcao') })),
    ];
    const a = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, segunda), 'agendamentos-remarca-2.csv');
    expect(a.resultado).toMatchObject({ novos: 1, alterados: 1, recusados: 0 });
    const r111 = (await agendamento('R-111'))!;
    expect(r111).toMatchObject({ status: 'REMARCADO', cancelado: null, cancel_reason: null });
    expect(r111.legacy_data).toEqual({ situacao: 'Remarcado', canceladoEm: instanteLocal(somarDias(hoje, -1), '15:00', fuso).toISOString(), motivoCancelamento: 'Pessoa pediu outro dia' });
    expect((await agendamento('R-112'))!.rescheduled_from_id).toBe(r111.id);
    // O REMARCADO da origem sai com a data e o motivo do legado (antes: o motivo padrão e a digitação de R-112).
    expect(await remarcados('R-111')).toEqual([{ channel: 'IMPORTACAO', user_id: id.recepcao, reason: 'Pessoa pediu outro dia', em: utc(somarDias(hoje, -1), '15:00') }]);

    // O mesmo arquivo de novo: nada muda, e o REMARCADO não se repete.
    const de = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, segunda), 'agendamentos-remarca-3.csv');
    expect(de.resultado).toMatchObject({ novos: 0, alterados: 0, iguais: 2 });
    expect(await remarcados('R-111')).toHaveLength(1);
  });

  it('reimportar a falta remarcada no legado (a situação não muda): a data e o motivo vão para legacy_data e para o REMARCADO; o cancelado não muda', async () => {
    const pessoas = [`P-112;Paciente Falta Legado;15/06/1985;M;${cpf(112)};`, `P-113;Paciente Cancela Legado;16/07/1986;F;${cpf(113)};`];
    expect((await importar('PESSOAS', utf8(CAB_PESSOAS, pessoas), 'pessoas-falta.csv')).resultado).toMatchObject({ novos: 2, recusados: 0 });
    const falta = ag('R-121', 'AG-1', 'P-112', d.pC, '08:00', 'Retorno', 'Faltou');
    const cancelado = ag('R-131', 'AG-1', 'P-113', d.pC, '08:30', 'Retorno', 'Cancelado', { cancelado_em: `${br(somarDias(d.pC, -1))} 10:00`, motivo_cancelamento: 'Desistiu' });
    const primeira = [falta, cancelado].map(linhaAg);
    expect((await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, primeira), 'agendamentos-falta-1.csv')).resultado).toMatchObject({ novos: 2, recusados: 0 });
    expect((await agendamento('R-121'))!.legacy_data).toEqual({ situacao: 'Faltou' });

    // No legado, a falta ganhou a data e o motivo da remarcação e o agendamento novo; o cancelado só mudou o motivo.
    const segunda = [
      linhaAg({ ...falta, cancelado_em: `${br(somarDias(d.pC, 1))} 09:00`, motivo_cancelamento: 'Faltou e pediu nova data' }),
      linhaAg(ag('R-122', 'AG-1', 'P-112', d.f1, '08:30', 'Retorno', 'Agendado', { remarcado_de: 'R-121', usuario_cpf: staffCpf('recepcao') })),
      linhaAg({ ...cancelado, motivo_cancelamento: 'Desistiu por telefone' }),
    ];
    const a = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, segunda), 'agendamentos-falta-2.csv');
    expect(a.resultado).toMatchObject({ novos: 1, alterados: 0, iguais: 2, recusados: 0 });
    const r121 = (await agendamento('R-121'))!;
    expect(r121).toMatchObject({ status: 'FALTOU', cancelado: null, cancel_reason: null });
    expect(r121.legacy_data).toEqual({ situacao: 'Faltou', canceladoEm: instanteLocal(somarDias(d.pC, 1), '09:00', fuso).toISOString(), motivoCancelamento: 'Faltou e pediu nova data' });
    expect((await agendamento('R-122'))!.rescheduled_from_id).toBe(r121.id);
    expect(await remarcados('R-121')).toEqual([{ channel: 'IMPORTACAO', user_id: id.recepcao, reason: 'Faltou e pediu nova data', em: utc(somarDias(d.pC, 1), '09:00') }]);
    // O cancelado tem as colunas: o legacy_data dele não ganha a data nem o motivo, e as colunas ficam como estavam.
    const r131 = (await agendamento('R-131'))!;
    expect(r131).toMatchObject({ status: 'CANCELADO', cancel_reason: 'Desistiu', cancelado: utc(somarDias(d.pC, -1), '10:00') });
    expect(r131.legacy_data).toEqual({ situacao: 'Cancelado' });

    // O mesmo arquivo de novo: nada muda, e o REMARCADO não se repete.
    const de = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, segunda), 'agendamentos-falta-3.csv');
    expect(de.resultado).toMatchObject({ novos: 0, alterados: 0, iguais: 3 });
    expect(await remarcados('R-121')).toHaveLength(1);
  });
});
