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
  type DetalheEncaminhamento,
  type DetalheMigracao,
  type EntidadeMigracaoInfo,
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
 * Fase 1, entrega 3 (migração do legado, docs/ATENDIMENTO.md seção 10): a importação do histórico dos atendimentos e dos
 * encaminhamentos de ponta a ponta. A ordem (pessoas, agendas, agendamentos, atendimentos, encaminhamentos) com a
 * mensagem do que falta; os modelos; o de-para dos valores na prévia (a situação, o tipo, o destino) guardado para a
 * próxima vez; o de-para das referências (a pessoa e o agendamento pelo código importado antes, o profissional pelo CPF,
 * a unidade pelo código ou pelo CNES, o atendimento de origem do encaminhamento); a ligação com o agendamento importado
 * sem quebrar a regra de um atendimento por agendamento (o agendado até hoje passa a atendido, o que já tem outro
 * atendimento ou está em outra situação fica sem a ligação, o cancelado só guarda o agendamento); as recusas por linha
 * com o motivo; a aplicação interrompida e retomada; a conferência (por mês, profissional ou destino, situação e unidade,
 * e as tabelas por mês e por mês e profissional ou destino); a reimportação sem duplicar, só com o que mudou e sem passar
 * por cima do que o OmniSaúde gravou depois; o protocolo do encaminhamento; nenhuma produção nem mensagem para a pessoa;
 * os arquivos com acento em UTF-8 e em Latin-1. Dados sintéticos: CPF com dígitos calculados, nomes inventados.
 */

const SISTEMA = 'ASSESSOR_PUBLICO';
const cpf = (n: number) => completeCpf(String(860_000_000 + n));
const staffCpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
const CPF_MEDICA = staffCpf('medica');
const CPF_ENFERMEIRO = staffCpf('enfermeiro');
const br = (d: string) => d.split('-').reverse().join('/');
/** "AAAA-MM-DD HH:MM" (ou só a data) no formato do legado. */
const brHora = (x: string) => {
  const [data, hora] = x.split(' ');
  return hora ? `${br(data!)} ${hora}` : br(data!);
};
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
const CAMPOS_AG = ['codigo_agendamento', 'codigo_agenda', 'codigo_paciente', 'data', 'hora_inicio', 'tipo', 'situacao', 'data_digitacao', 'cancelado_em', 'motivo_cancelamento'] as const;
type LinhaAg = Partial<Record<(typeof CAMPOS_AG)[number], string>>;
const CAB_AGENDAMENTOS = CAMPOS_AG.join(';');
const linhaAg = (v: LinhaAg) => CAMPOS_AG.map((c) => v[c] ?? '').join(';');
const CAMPOS_AT = [
  'codigo_atendimento',
  'codigo_paciente',
  'inicio',
  'hora_inicio',
  'fim',
  'situacao',
  'tipo',
  'cid',
  'codigo_agendamento',
  'unidade',
  'unidade_cnes',
  'cpf_profissional',
  'nome_profissional',
  'cbo',
] as const;
type LinhaAt = Partial<Record<(typeof CAMPOS_AT)[number], string>>;
const CAB_ATENDIMENTOS = CAMPOS_AT.join(';');
const linhaAt = (v: LinhaAt) => CAMPOS_AT.map((c) => v[c] ?? '').join(';');
const CAMPOS_EN = [
  'codigo_encaminhamento',
  'data',
  'codigo_paciente',
  'codigo_atendimento',
  'destino',
  'via',
  'prioridade',
  'motivo',
  'cid',
  'unidade',
  'unidade_cnes',
  'cpf_solicitante',
  'nome_solicitante',
  'situacao',
  'data_marcada',
  'data_realizacao',
  'data_contrarreferencia',
  'data_cancelamento',
  'motivo_cancelamento',
] as const;
type LinhaEn = Partial<Record<(typeof CAMPOS_EN)[number], string>>;
const CAB_ENCAMINHAMENTOS = CAMPOS_EN.join(';');
const linhaEn = (v: LinhaEn) => CAMPOS_EN.map((c) => v[c] ?? '').join(';');

describe.runIf(enabled)('migração do legado: histórico dos atendimentos e dos encaminhamentos', () => {
  let t: TestApp;
  let gestora: string;
  let db: Client;
  let fuso = '';
  let hoje = '';
  let nomeMedica = '';
  const d = { vig: '', pA: '', pB: '', pC: '', f1: '', f2: '' };
  const id = { medica: '', enfermeiro: '', gestora: '', ubs: '', ubs2: '', encontroDaChegada: '' };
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
    t = await startTestApp('migracaoatendimento');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    const tenant = await t.app.get(TenantsService).resolve(t.slug);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    d.vig = somarDias(hoje, -60);
    d.pA = semFeriado(somarDias(hoje, -10), -1);
    d.pB = semFeriado(somarDias(d.pA, -1), -1);
    d.pC = semFeriado(somarDias(d.pB, -1), -1);
    d.f1 = semFeriado(somarDias(hoje, 5), 1);
    d.f2 = semFeriado(somarDias(d.f1, 1), 1);
    const url = new URL(TEST_PG);
    db = new Client({ connectionString: `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/tenant_db_${t.slug.replace(/-/g, '_')}` });
    await db.connect();
    const usuario = async (c: string) => (await db.query('SELECT id, coalesce(social_name, name) AS nome FROM users WHERE cpf = $1', [c])).rows[0] as { id: string; nome: string };
    const medica = await usuario(CPF_MEDICA);
    id.medica = medica.id;
    nomeMedica = medica.nome;
    id.enfermeiro = (await usuario(CPF_ENFERMEIRO)).id;
    id.gestora = (await usuario(staffCpf('gestora'))).id;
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
  /** O instante local da instituição em UTC, como `hm` mostra. */
  const utc = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString().slice(0, 16).replace('T', ' ');
  const agendamento = async (codigo: string) =>
    (
      await db.query(
        `SELECT a.id, a.code, a.status::text AS status, a.arrived_by, ${hm('a.arrived_at')} AS chegada
           FROM appointments a WHERE a.legacy_source = $1 AND a.legacy_code = $2`,
        [SISTEMA, codigo],
      )
    ).rows[0] as { id: string; code: number; status: string; arrived_by: string | null; chegada: string | null };
  /** O atendimento importado pelo código do legado, com os instantes em UTC ("AAAA-MM-DD HH:MM"). */
  const atendimento = async (codigo: string) =>
    (
      await db.query(
        `SELECT e.id, e.code, e.unit_id, e.responsible_id, e.kind::text AS kind, e.status::text AS status, e.outcome::text AS outcome, e.main_cid,
                e.appointment_id, e.former_appointment_id, e.created_by, e.cancel_reason, e.cancelled_by, e.legacy_data, p.legacy_code AS pessoa,
                ${hm('e.started_at')} AS inicio, ${hm('e.ended_at')} AS fim, ${hm('e.realized_at')} AS realizado, ${hm('e.created_at')} AS criado,
                ${hm('e.cancelled_at')} AS cancelado
           FROM encounters e JOIN patients p ON p.id = e.patient_id
          WHERE e.legacy_source = $1 AND e.legacy_code = $2`,
        [SISTEMA, codigo],
      )
    ).rows[0] as Record<string, unknown> | undefined;
  const encaminhamento = async (codigo: string) =>
    (
      await db.query(
        `SELECT r.id, r.code, r.protocol, r.status, r.route, r.destination_id, r.destination_name, r.cbo, r.requester_id, r.requester_cbo, r.priority,
                r.reason, r.cid, r.encounter_id, r.unit_id, r.appointment_id, r.cancel_reason, r.created_by, r.legacy_data, p.legacy_code AS pessoa,
                ${hm('r.created_at')} AS criado, ${hm('r.external_scheduled_at')} AS marcado, ${hm('r.performed_at')} AS realizado,
                ${hm('r.counter_referral_at')} AS contrarreferencia, ${hm('r.cancelled_at')} AS cancelado
           FROM referrals r JOIN patients p ON p.id = r.patient_id
          WHERE r.legacy_source = $1 AND r.legacy_code = $2`,
        [SISTEMA, codigo],
      )
    ).rows[0] as Record<string, unknown> | undefined;
  /** Uma consulta por vez (o cliente do teste é um só). */
  const emSequencia = async <T>(codigos: readonly string[], f: (codigo: string) => Promise<T>) => {
    const r: T[] = [];
    for (const c of codigos) r.push(await f(c));
    return r;
  };
  const atendimentosImportados = () => contar('SELECT count(*) AS n FROM encounters WHERE legacy_source = $1', [SISTEMA]);
  const encaminhamentosImportados = () => contar('SELECT count(*) AS n FROM referrals WHERE legacy_source = $1', [SISTEMA]);
  /** O que a importação do histórico não pode gerar: produção, mensagem para a pessoa e pesquisa de satisfação. */
  const efeitos = async () => ({
    producao: await contar('SELECT count(*) AS n FROM production_records'),
    mensagens: await contar('SELECT count(*) AS n FROM outbox_messages'),
    pesquisas: await contar('SELECT count(*) AS n FROM satisfaction_surveys'),
  });
  const eventosDaImportacao = () => contar("SELECT count(*) AS n FROM appointment_events WHERE kind = 'IMPORTADO' AND data ? 'atendimento'");
  /** O valor da coluna (pela chave) no total da tabela da conferência. */
  const total = (tab: TabelaConferencia, coluna: string) => tab.total[tab.colunas.findIndex((c) => c.chave === coluna)];
  const baixar = (caminho: string) =>
    t
      .http()
      .get(caminho)
      .set(auth(gestora))
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (p: Buffer) => partes.push(p));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      })
      .expect(200);

  // ─── Os arquivos ──────────────────────────────────────────────────────────

  const ag = (codigo: string, pessoa: string, data: string, hora: string, situacao: string, extra: LinhaAg = {}): LinhaAg => ({
    codigo_agendamento: codigo,
    codigo_agenda: 'AG-1',
    codigo_paciente: pessoa,
    data: br(data),
    hora_inicio: hora,
    tipo: 'Primeira consulta',
    situacao,
    data_digitacao: `${br(somarDias(data < hoje ? data : hoje, -2))} 08:00`,
    ...extra,
  });
  const agendamentosBase = (): LinhaAg[] => [
    ag('A-001', 'P-001', d.pA, '08:00', 'Atendido'),
    ag('A-002', 'P-002', d.pA, '08:30', 'Agendado'),
    ag('A-003', 'P-003', d.pA, '09:00', 'Confirmado'),
    ag('A-004', 'P-004', d.pA, '09:30', 'Faltou'),
    ag('A-005', 'P-005', d.pA, '10:00', 'Cancelado', { cancelado_em: `${br(somarDias(d.pA, -1))} 10:00`, motivo_cancelamento: 'Pessoa desistiu' }),
    ag('A-006', 'P-001', d.f1, '08:00', 'Agendado'),
    ag('A-007', 'P-002', d.pB, '08:00', 'Atendido'),
    ag('A-008', 'P-003', d.pB, '08:30', 'Atendido'),
    ag('A-009', 'P-004', d.pB, '09:00', 'Faltou'),
    ag('A-010', 'P-003', hoje, '11:00', 'Agendado'),
  ];
  const at = (codigo: string, pessoa: string, inicio: string, situacao: string, extra: LinhaAt = {}): LinhaAt => ({
    codigo_atendimento: codigo,
    codigo_paciente: pessoa,
    inicio: /^\d{4}-/.test(inicio) ? brHora(inicio) : inicio,
    situacao,
    unidade: 'U01',
    cpf_profissional: CPF_MEDICA,
    nome_profissional: 'Médica do Sistema Anterior',
    cbo: '225125',
    ...extra,
  });
  /** O arquivo principal dos atendimentos: um caso por linha (o comentário diz o caso; a linha é a posição + 2). */
  const atendimentosBase = (): LinhaAt[] => [
    // Realizado com o fim, o CID e a unidade pelo código (com o CNES), ligado ao agendamento já atendido.
    at('AT-001', 'P-001', `${d.pA} 08:05`, 'Atendido', { fim: `${br(d.pA)} 08:25`, tipo: 'Ambulatorial', cid: 'I10', codigo_agendamento: 'A-001', unidade_cnes: '9000011' }),
    at('AT-002', 'P-002', `${d.pA} 08:30`, 'Atendido', { fim: '08:50', codigo_agendamento: 'A-002' }), // o agendado passa a atendido; o fim só com a hora
    at('AT-003', 'P-003', `${d.pA} 09:02`, 'Realizado', { codigo_agendamento: 'A-003', cid: 'e11.9' }), // o confirmado passa a atendido
    at('AT-004', 'P-004', `${d.pA} 09:30`, 'Atendido', { codigo_agendamento: 'A-004' }), // o agendamento com falta: sem a ligação (aviso)
    at('AT-005', 'P-005', `${d.pA} 10:00`, 'Cancelado', { codigo_agendamento: 'A-005' }), // cancelado: só guarda o agendamento
    at('AT-006', 'P-001', `${hoje} 07:00`, 'Atendido', { codigo_agendamento: 'A-006' }), // o agendamento do futuro: sem a ligação (aviso)
    at('AT-007', 'P-002', `${d.pB} 08:00`, 'Atendido', { fim: `${br(d.pB)} 08:20`, codigo_agendamento: 'A-007' }),
    at('AT-008', 'P-002', `${d.pB} 08:40`, 'Evasão', { tipo: 'Urgência', codigo_agendamento: 'A-007' }), // o agendamento é da linha de cima (aviso)
    at('AT-009', 'P-001', `${d.pB} 08:30`, 'Atendido', { codigo_agendamento: 'A-008' }), // o agendamento é de outra pessoa
    at('AT-010', 'P-003', `${hoje} 11:00`, 'Atendido', { codigo_agendamento: 'A-010' }), // a chegada no OmniSaúde já abriu o atendimento (aviso)
    at('AT-011', 'P-999', `${d.pB} 09:00`, 'Atendido'), // pessoa não importada
    at('AT-012', 'P-001', `${d.pB} 09:00`, 'Atendido', { cpf_profissional: cpf(999), nome_profissional: 'Fulano Sem Cadastro' }), // ninguém com o CPF
    at('AT-013', 'P-001', `${d.pB} 09:00`, 'Atendido', { unidade: 'U77' }), // unidade desconhecida
    at('AT-014', 'P-001', `${d.pB} 09:00`, 'Atendido', { codigo_agendamento: 'A-999' }), // agendamento não importado
    at('AT-015', 'P-001', `${somarDias(hoje, 1)} 08:00`, 'Atendido'), // depois de hoje
    at('AT-016', 'P-001', '31/02/2026 08:00', 'Atendido'), // data inválida
    at('', 'P-001', `${d.pB} 09:00`, 'Atendido'), // sem código
    at('EXEMPLO-0001', 'P-001', `${d.pB} 09:00`, 'Atendido'), // linha de exemplo
    at('AT-001', 'P-001', `${d.pA} 08:10`, 'Atendido'), // código repetido, com outros dados
    at('990050', 'P-004', `${d.pB} 10:00`, 'Atendido'), // código numérico livre; sem agendamento
    at('AT-018', 'P-005', d.pC, 'Encerrado', { cid: 'XYZ', cbo: '1234' }), // sem a hora; CID e CBO fora do formato; encerrado sem registro
    at('AT-019', 'P-003', d.pC, 'Atendido', { hora_inicio: '14:30', fim: '15:10', tipo: 'Domiciliar', unidade: '9000028' }), // a hora em outra coluna; a unidade pelo CNES
    at('AT-020', 'P-001', `${d.pC} 10:00`, 'Atendido', { fim: '09:00' }), // o fim antes do início
    at('AT-021', 'P-002', `${d.pC} 10:30`, '7'), // a situação em número: o de-para
    at('AT-022', 'P-004', `${d.pC} 11:00`, 'Atendido', { tipo: 'Teleconsulta' }), // o tipo que o OmniSaúde não conhece: o de-para
    at('AT-023', 'P-005', `${d.pC} 11:30`, 'Atendido', { unidade: 'U02', unidade_cnes: '9000028' }), // a unidade pelo CNES ganha o código
    at('AT-024', 'P-004', `${d.pB} 09:00`, 'Faltou', { codigo_agendamento: 'A-009' }), // não compareceu: só guarda o agendamento
  ];
  const linhaAtDe = (codigo: string) => 2 + atendimentosBase().findIndex((x) => x.codigo_atendimento === codigo);
  const DE_PARA_AT: DePara = { situacao: { '7': 'REALIZADO' }, tipo: { TELECONSULTA: 'AMBULATORIAL' } };
  const DIAS = ['Domingo', 'Segunda-feira', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

  let principal = '';

  it('a ordem da migração: atendimentos pedem os agendamentos, encaminhamentos pedem os atendimentos; os modelos', async () => {
    const e = await entidades();
    expect(e.filter((x) => x.entrega === 3).map((x) => [x.entidade, x.disponivel, x.depende, x.dependenciaAplicadaEm])).toEqual([
      ['ATENDIMENTOS', true, 'AGENDAMENTOS', []],
      ['ENCAMINHAMENTOS', true, 'ATENDIMENTOS', []],
    ]);
    const r1 = await enviar('ATENDIMENTOS', utf8(CAB_ATENDIMENTOS, []), 'atendimentos.csv').expect(422);
    expect(r1.body).toMatchObject({
      code: 'DEPENDENCIA_PENDENTE',
      message: expect.stringMatching(/^Aplique antes a importação de agendamentos \(.+\)\. A ordem da migração é pessoas, agendas .*, agendamentos, atendimentos e encaminhamentos/),
    });
    const r2 = await enviar('ENCAMINHAMENTOS', utf8(CAB_ENCAMINHAMENTOS, []), 'encaminhamentos.csv').expect(422);
    expect(r2.body).toMatchObject({ code: 'DEPENDENCIA_PENDENTE', message: expect.stringMatching(/^Aplique antes a importação de atendimentos/) });
    expect(await contar('SELECT count(*) AS n FROM legacy_imports')).toBe(0);

    // Os modelos: o CSV com as explicações em comentário, o cabeçalho e a linha de exemplo; o XLSX com as duas folhas.
    for (const [entidade, cabecalho] of [
      ['ATENDIMENTOS', CAB_ATENDIMENTOS],
      ['ENCAMINHAMENTOS', CAB_ENCAMINHAMENTOS],
    ] as const) {
      const c = await t.http().get(`/api/migracao/entidades/${entidade}/modelo?formato=csv`).set(auth(gestora)).buffer(true).expect(200);
      expect(c.headers['content-disposition']).toContain(`modelo-migracao-${entidade.toLowerCase()}.csv`);
      const linhas = c.text.replace(/^﻿/, '').split('\r\n');
      expect(linhas.find((l) => !l.startsWith('#'))).toBe(cabecalho);
      expect(linhas[linhas.findIndex((l) => l === cabecalho) + 1]).toMatch(/^EXEMPLO-/);
      const x = await baixar(`/api/migracao/entidades/${entidade}/modelo?formato=xlsx`);
      const zip = unzipSync(new Uint8Array(x.body as Buffer));
      const dados = strFromU8(zip['xl/worksheets/sheet1.xml']!);
      for (const campo of cabecalho.split(';')) expect(dados).toContain(`>${campo}<`);
      expect(dados).toContain('>EXEMPLO-');
      expect(strFromU8(zip['xl/workbook.xml']!)).toContain('Instruções');
    }
  });

  it('antes: pessoas, agenda e agendamentos importados; a chegada de hoje no OmniSaúde abre um atendimento', async () => {
    const pessoas = [
      `P-001;Paciente Atende Um;10/01/1980;F;${cpf(1)};`,
      `P-002;Paciente Atende Dois;11/02/1981;M;${cpf(2)};`,
      `P-003;Paciente Atende Três;12/03/1982;F;${cpf(3)};`,
      `P-004;Paciente Atende Quatro;13/04/1983;M;${cpf(4)};`,
      `P-005;Paciente Atende Cinco;14/05/1984;F;${cpf(5)};`,
    ];
    expect((await importar('PESSOAS', utf8(CAB_PESSOAS, pessoas), 'pessoas.csv')).resultado).toMatchObject({ novos: 5, recusados: 0 });
    const agendas = DIAS.map((dia) => `AG-1;U01;9000011;${CPF_MEDICA};PROF-01;Médica do Sistema Anterior;225125;Clínica médica (importada);Ativa;${br(d.vig)};;${dia};08:00;12:00;30;;1;;`);
    expect((await importar('AGENDAS', utf8(CAB_AGENDAS, agendas), 'agendas.csv')).resultado).toMatchObject({ novos: 1, recusados: 0 });
    // Ainda sem os agendamentos, os atendimentos não entram.
    await enviar('ATENDIMENTOS', utf8(CAB_ATENDIMENTOS, []), 'atendimentos.csv').expect(422);
    const a = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, agendamentosBase().map(linhaAg)), 'agendamentos.csv');
    expect(a.resultado).toMatchObject({ novos: 10, recusados: 0 });
    expect([(await agendamento('A-002')).status, (await agendamento('A-003')).status, (await agendamento('A-004')).status]).toEqual(['AGENDADO', 'CONFIRMADO', 'FALTOU']);
    const e = await entidades();
    expect(e.find((x) => x.entidade === 'ATENDIMENTOS')!.dependenciaAplicadaEm).toEqual([SISTEMA]);
    expect(e.find((x) => x.entidade === 'ENCAMINHAMENTOS')!.dependenciaAplicadaEm).toEqual([]);
    await enviar('ENCAMINHAMENTOS', utf8(CAB_ENCAMINHAMENTOS, []), 'encaminhamentos.csv').expect(422);

    // A chegada de hoje (no OmniSaúde, durante a transição) abre o atendimento ligado ao agendamento.
    const recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    const a10 = await agendamento('A-010');
    const r = await t.http().post(`/api/agenda/agendamentos/${a10.id}/chegada`).set(auth(recepcao)).send({});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    id.encontroDaChegada = (await db.query('SELECT id FROM encounters WHERE appointment_id = $1', [a10.id])).rows[0].id;
  });

  it('atendimentos, prévia: nada gravado; o de-para da situação e do tipo; as recusas por linha com o motivo; a ligação com os agendamentos', async () => {
    const r = await enviar('ATENDIMENTOS', utf8(CAB_ATENDIMENTOS, atendimentosBase().map(linhaAt)), 'atendimentos.csv').expect(201);
    expect(r.body.estrutura).toMatchObject({ codificacao: 'UTF8', separador: ';' });
    expect(Object.values(r.body.mapeamento).every((v) => v !== null)).toBe(true);
    principal = r.body.id;

    // Sem o de-para, a situação desconhecida entra encerrada sem registro e o tipo desconhecido fica de fora.
    const p1 = await previa(principal, r.body.mapeamento);
    expect(p1.contagens).toMatchObject({ linhas: 27, novos: 15, recusados: 11, duplicadosNoArquivo: 1 });
    expect(p1.contagens!.motivosRecusa).toEqual({
      AGENDAMENTO_DE_OUTRA_PESSOA: 1,
      PESSOA_NAO_IMPORTADA: 1,
      PROFISSIONAL_NAO_ENCONTRADO: 1,
      UNIDADE_NAO_ENCONTRADA: 1,
      AGENDAMENTO_NAO_IMPORTADO: 1,
      DATA_FUTURA: 1,
      DATA_INVALIDA: 1,
      SEM_CODIGO: 1,
      LINHA_EXEMPLO: 1,
      HORARIO_INVALIDO: 1,
      VALOR_SEM_DE_PARA: 1,
    });
    const situacao = p1.previa!.dePara!.find((c) => c.campo === 'situacao')!;
    expect(situacao.opcoes.map((o) => o.codigo)).toEqual(['REALIZADO', 'ENCERRADO_SEM_REGISTRO', 'EVADIU', 'NAO_COMPARECEU', 'CANCELADO']);
    expect(situacao.valores.find((v) => v.chave === 'ATENDIDO')).toMatchObject({ codigo: 'REALIZADO', automatico: true });
    expect(situacao.valores.find((v) => v.chave === 'EVASAO')).toMatchObject({ exemplo: 'Evasão', codigo: 'EVADIU', automatico: true });
    expect(situacao.valores.find((v) => v.chave === 'FALTOU')).toMatchObject({ codigo: 'NAO_COMPARECEU', automatico: true });
    expect(situacao.valores.find((v) => v.chave === 'ENCERRADO')).toMatchObject({ codigo: 'ENCERRADO_SEM_REGISTRO', automatico: true });
    expect(situacao.valores.find((v) => v.chave === '7')).toMatchObject({ codigo: 'ENCERRADO_SEM_REGISTRO', automatico: true, linhas: 1 });
    const tipo = p1.previa!.dePara!.find((c) => c.campo === 'tipo')!;
    expect(tipo.valores.find((v) => v.chave === '')).toMatchObject({ exemplo: '(vazio)', codigo: 'AMBULATORIAL', automatico: true });
    expect(tipo.valores.find((v) => v.chave === 'URGENCIA')).toMatchObject({ exemplo: 'Urgência', codigo: 'URGENCIA', automatico: true });
    expect(tipo.valores.find((v) => v.chave === 'TELECONSULTA')).toMatchObject({ codigo: null, linhas: 1 });
    expect(p1.avisos.join(' ')).toMatch(/1 valor\(es\) do arquivo sem correspondência no de-para/);

    // Com o de-para escolhido (e guardado para a instituição): o tipo desconhecido entra e o "7" é realizado.
    const p = await previa(principal, r.body.mapeamento, { dePara: DE_PARA_AT });
    expect(p.contagens).toMatchObject({ linhas: 27, novos: 16, alterados: 0, iguais: 0, recusados: 10, duplicadosNoArquivo: 1, comAviso: 5 });
    expect(p.contagens!.extras).toEqual({ realizados: 12, semRegistro: 2, cancelados: 2, agendamentosLigados: 4, semLigacao: 4, agendamentosAtendidos: 2 });
    expect(p.contagens!.motivosAviso).toEqual({ AGENDAMENTO_EM_OUTRA_SITUACAO: 2, AGENDAMENTO_COM_OUTRO_ATENDIMENTO: 2, HORA_DESCONHECIDA: 1, CID_INVALIDO: 1, CBO_IGNORADO: 1 });
    expect(p.previa!.dePara!.find((c) => c.campo === 'situacao')!.valores.find((v) => v.chave === '7')).toMatchObject({ codigo: 'REALIZADO', automatico: false });
    // Os avisos gerais: só a linha de exemplo (todas as colunas vieram no arquivo).
    expect(p.avisos).toEqual(['A linha de exemplo do modelo ficou no arquivo: ela é recusada (não entra).']);

    // As recusas e os avisos com a linha, o código, o motivo e o campo.
    const recusa = (codigo: string) => p.previa!.recusados.filter((x) => x.codigo === codigo).map((x) => [x.linha, x.motivo, x.campo]);
    expect(recusa('AT-009')).toEqual([[linhaAtDe('AT-009'), 'AGENDAMENTO_DE_OUTRA_PESSOA', 'codigo_agendamento']]);
    expect(recusa('AT-011')).toEqual([[linhaAtDe('AT-011'), 'PESSOA_NAO_IMPORTADA', 'codigo_paciente']]);
    expect(recusa('AT-012')).toEqual([[linhaAtDe('AT-012'), 'PROFISSIONAL_NAO_ENCONTRADO', 'cpf_profissional']]);
    expect(p.previa!.recusados.find((x) => x.codigo === 'AT-012')!.valor).toBe('Fulano Sem Cadastro');
    expect(recusa('AT-013')).toEqual([[linhaAtDe('AT-013'), 'UNIDADE_NAO_ENCONTRADA', 'unidade']]);
    expect(recusa('AT-014')).toEqual([[linhaAtDe('AT-014'), 'AGENDAMENTO_NAO_IMPORTADO', 'codigo_agendamento']]);
    expect(recusa('AT-015')).toEqual([[linhaAtDe('AT-015'), 'DATA_FUTURA', 'inicio']]);
    expect(recusa('AT-016')).toEqual([[linhaAtDe('AT-016'), 'DATA_INVALIDA', 'inicio']]);
    expect(recusa('AT-020')).toEqual([[linhaAtDe('AT-020'), 'HORARIO_INVALIDO', 'fim']]);
    expect(p.previa!.recusados.find((x) => x.codigo === 'AT-020')!.mensagem).toContain('o fim é antes do início');
    expect(p.previa!.recusados.find((x) => x.linha === 18)).toMatchObject({ motivo: 'SEM_CODIGO', codigo: null });
    expect(p.previa!.recusados.find((x) => x.linha === 19)).toMatchObject({ motivo: 'LINHA_EXEMPLO' });
    expect(p.previa!.duplicados).toEqual([expect.objectContaining({ linha: 20, codigo: 'AT-001', onde: 'ARQUIVO', criterio: 'CODIGO', linhaOriginal: 2, dadosDiferentes: true })]);
    expect(p.previa!.avisos.map((x) => [x.linha, x.codigo, x.motivo]).sort()).toEqual(
      [
        [linhaAtDe('AT-004'), 'AT-004', 'AGENDAMENTO_EM_OUTRA_SITUACAO'],
        [linhaAtDe('AT-006'), 'AT-006', 'AGENDAMENTO_EM_OUTRA_SITUACAO'],
        [linhaAtDe('AT-008'), 'AT-008', 'AGENDAMENTO_COM_OUTRO_ATENDIMENTO'],
        [linhaAtDe('AT-010'), 'AT-010', 'AGENDAMENTO_COM_OUTRO_ATENDIMENTO'],
        [linhaAtDe('AT-018'), 'AT-018', 'HORA_DESCONHECIDA'],
        [linhaAtDe('AT-018'), 'AT-018', 'CID_INVALIDO'],
        [linhaAtDe('AT-018'), 'AT-018', 'CBO_IGNORADO'],
      ].sort(),
    );
    expect(p.previa!.avisos.find((x) => x.codigo === 'AT-004')!.valor).toBe(`A-004: Faltou em ${br(d.pA)}`);
    expect(p.previa!.avisos.find((x) => x.codigo === 'AT-006')!.valor).toBe(`A-006: Agendado em ${br(d.f1)}`);
    const lista = (chave: string) => p.previa!.listas!.find((l) => l.chave === chave)!;
    expect(lista('atendimentosNovos').total).toBe(16);
    const novo = (codigo: string) => lista('atendimentosNovos').itens.find((x) => x.codigo === codigo)!.valores;
    expect(novo('AT-001')).toEqual(['AT-001', `${br(d.pA)} 08:05`, nomeMedica, 'Realizado', 'A-001']);
    expect(novo('AT-004')).toEqual(['AT-004', `${br(d.pA)} 09:30`, nomeMedica, 'Realizado', 'A-004 (sem a ligação)']);
    expect(novo('AT-005')).toEqual(['AT-005', `${br(d.pA)} 10:00`, nomeMedica, 'Cancelado', 'A-005 (só guardado)']);
    expect(novo('AT-008')).toEqual(['AT-008', `${br(d.pB)} 08:40`, nomeMedica, 'Evasão', 'A-007 (sem a ligação)']);
    expect(novo('990050')).toEqual(['990050', `${br(d.pB)} 10:00`, nomeMedica, 'Realizado', 'Sem agenda']);
    expect(novo('AT-018')).toEqual(['AT-018', `${br(d.pC)} 00:00`, nomeMedica, 'Encerrado sem registro', 'Sem agenda']);
    expect(lista('agendamentosAtendidos').itens.map((x) => x.valores)).toEqual([
      [(await agendamento('A-002')).code, 'Agendado', 'Chegou', 'AT-002'],
      [(await agendamento('A-003')).code, 'Confirmado', 'Chegou', 'AT-003'],
    ]);

    // A prévia não grava nada.
    expect(await atendimentosImportados()).toBe(0);
    expect(await contar("SELECT count(*) AS n FROM legacy_links WHERE entity = 'ATENDIMENTOS'")).toBe(0);
    expect((await agendamento('A-002')).status).toBe('AGENDADO');
    expect((await db.query('SELECT legacy_code FROM units WHERE id = $1', [id.ubs2])).rows[0].legacy_code).toBeNull();
    // O de-para ficou guardado com o mapeamento da instituição (a tela não o vê como coluna).
    const salvo = (await t.http().get(`/api/migracao/entidades/ATENDIMENTOS/mapeamento?sistema=${SISTEMA}`).set(auth(gestora)).expect(200)).body;
    expect(Object.keys(salvo.mapeamento).sort()).toEqual([...CAMPOS_AT].sort());
    expect((await db.query("SELECT mapping->'@dePara' AS x FROM legacy_import_mappings WHERE entity = 'ATENDIMENTOS'")).rows[0].x).toEqual(DE_PARA_AT);
  });

  it('atendimentos, aplicação interrompida e retomada: encerrados, evasão e cancelados como no legado; a ligação única; sem produção nem mensagem', async () => {
    const antes = await efeitos();
    const naoImportados = await contar('SELECT count(*) AS n FROM encounters WHERE legacy_source IS NULL');
    MigracaoService.loteAplicacao = 4;
    MigracaoService.ganchoDeTeste = async (etapa, _id, lote) => {
      if (etapa === 'APLICANDO' && lote === 2) throw new Error('queda simulada do servidor');
    };
    await t.http().post(`/api/migracao/importacoes/${principal}/aplicar`).set(auth(gestora)).expect(500);
    const parada = await detalhe(principal);
    expect(parada).toMatchObject({ status: 'APLICANDO', processamento: null, progresso: { processados: 8, total: 27 }, erro: { codigo: 'ERRO_INTERNO' } });
    expect(parada.resultado).toMatchObject({ novos: 8, lotes: 2 });
    expect(await atendimentosImportados()).toBe(8);
    MigracaoService.ganchoDeTeste = null;
    const fim = await aplicar(principal);
    expect(fim).toMatchObject({ progresso: { processados: 27, total: 27 }, erro: null });
    expect(fim.resultado).toMatchObject({ linhas: 27, novos: 16, recusados: 10, duplicadosNoArquivo: 1, lotes: 7 });
    expect(fim.resultado!.extras).toEqual({ realizados: 12, semRegistro: 2, cancelados: 2, agendamentosLigados: 4, semLigacao: 4, agendamentosAtendidos: 2 });
    expect(fim.resultado!.recusadosNaAplicacao.map((x) => [x.codigo, x.motivo]).sort()).toEqual([
      ['AT-009', 'AGENDAMENTO_DE_OUTRA_PESSOA'],
      ['AT-011', 'PESSOA_NAO_IMPORTADA'],
      ['AT-012', 'PROFISSIONAL_NAO_ENCONTRADO'],
      ['AT-013', 'UNIDADE_NAO_ENCONTRADA'],
      ['AT-014', 'AGENDAMENTO_NAO_IMPORTADO'],
    ]);
    expect(fim.resultado!.avisosNaAplicacao!.map((x) => [x.codigo, x.motivo]).sort()).toEqual([
      ['AT-004', 'AGENDAMENTO_EM_OUTRA_SITUACAO'],
      ['AT-006', 'AGENDAMENTO_EM_OUTRA_SITUACAO'],
      ['AT-008', 'AGENDAMENTO_COM_OUTRO_ATENDIMENTO'],
      ['AT-010', 'AGENDAMENTO_COM_OUTRO_ATENDIMENTO'],
    ]);
    expect(await atendimentosImportados()).toBe(16);
    expect(await contar('SELECT count(*) AS n FROM encounters WHERE legacy_code = ANY($1)', [['AT-009', 'AT-011', 'AT-012', 'AT-013', 'AT-014', 'AT-015', 'AT-016', 'AT-020', 'EXEMPLO-0001']])).toBe(0);
    expect(await contar('SELECT count(*) AS n FROM encounters WHERE legacy_source IS NULL')).toBe(naoImportados);

    // O realizado: encerrado, com o realizado no fim, ligado ao agendamento já atendido (que não muda).
    const [a1, a2, a3, a4, a5, a7, a8, a10] = await emSequencia(['A-001', 'A-002', 'A-003', 'A-004', 'A-005', 'A-007', 'A-008', 'A-010'], agendamento);
    const e1 = (await atendimento('AT-001'))!;
    expect(e1).toMatchObject({
      pessoa: 'P-001',
      unit_id: id.ubs,
      responsible_id: id.medica,
      kind: 'AMBULATORIAL',
      status: 'ENCERRADO',
      outcome: null,
      main_cid: 'I10',
      appointment_id: a1!.id,
      former_appointment_id: null,
      inicio: utc(d.pA, '08:05'),
      fim: utc(d.pA, '08:25'),
      realizado: utc(d.pA, '08:25'),
      criado: utc(d.pA, '08:05'),
      cancelado: null,
      created_by: id.gestora,
    });
    expect(e1.legacy_data).toEqual({ situacao: 'Atendido', importadoComo: 'REALIZADO', cbo: '225125', agendamento: 'A-001' });
    expect(a1!.status).toBe('ATENDIDO');
    // O agendado e o confirmado até hoje passam a atendidos, com a chegada no início e o evento da importação.
    expect(await atendimento('AT-002')).toMatchObject({ appointment_id: a2!.id, status: 'ENCERRADO', fim: utc(d.pA, '08:50'), realizado: utc(d.pA, '08:50') });
    expect(a2).toMatchObject({ status: 'ATENDIDO', chegada: utc(d.pA, '08:30'), arrived_by: null });
    expect(await atendimento('AT-003')).toMatchObject({ appointment_id: a3!.id, main_cid: 'E119', fim: utc(d.pA, '09:02'), realizado: utc(d.pA, '09:02') });
    expect(a3).toMatchObject({ status: 'ATENDIDO', chegada: utc(d.pA, '09:02') });
    const ev = (await db.query("SELECT e.kind, e.channel, e.user_id, e.data FROM appointment_events e WHERE e.appointment_id = $1 AND e.data ? 'atendimento'", [a2!.id])).rows;
    expect(ev).toEqual([
      { kind: 'IMPORTADO', channel: 'IMPORTACAO', user_id: id.gestora, data: { importacao: principal, linha: linhaAtDe('AT-002'), atendimento: 'AT-002', mudou: { situacao: { de: 'AGENDADO', para: 'ATENDIDO' } } } },
    ]);
    expect(await eventosDaImportacao()).toBe(2);
    // Sem a ligação: o agendamento com falta, o do futuro, o que já tem outro atendimento (do arquivo ou da chegada).
    expect(await atendimento('AT-004')).toMatchObject({ appointment_id: null, former_appointment_id: null, status: 'ENCERRADO' });
    expect(a4!.status).toBe('FALTOU');
    expect(await atendimento('AT-006')).toMatchObject({ appointment_id: null, inicio: utc(hoje, '07:00') });
    expect((await agendamento('A-006')).status).toBe('AGENDADO');
    expect(await atendimento('AT-007')).toMatchObject({ appointment_id: a7!.id });
    expect(await atendimento('AT-008')).toMatchObject({ appointment_id: null, kind: 'URGENCIA', status: 'EVADIU', outcome: 'EVASAO', fim: utc(d.pB, '08:40'), realizado: null });
    expect(await atendimento('AT-010')).toMatchObject({ appointment_id: null, status: 'ENCERRADO' });
    expect((await db.query('SELECT id, status::text AS status, legacy_source FROM encounters WHERE appointment_id = $1', [a10!.id])).rows).toEqual([{ id: id.encontroDaChegada, status: 'ABERTO', legacy_source: null }]);
    expect(a8!.status).toBe('ATENDIDO');
    // O cancelado e o de quem não compareceu: só guardam o agendamento, que fica como o legado deixou.
    const e5 = (await atendimento('AT-005'))!;
    expect(e5).toMatchObject({
      status: 'CANCELADO',
      appointment_id: null,
      former_appointment_id: a5!.id,
      fim: null,
      realizado: null,
      cancelado: utc(d.pA, '10:00'),
      cancel_reason: 'Cancelado no sistema anterior',
      cancelled_by: null,
    });
    expect(a5!.status).toBe('CANCELADO');
    const e24 = (await atendimento('AT-024'))!;
    expect(e24).toMatchObject({ status: 'CANCELADO', former_appointment_id: (await agendamento('A-009')).id, cancel_reason: 'Não compareceu (sistema anterior)' });
    expect(e24.legacy_data).toEqual({ situacao: 'Faltou', importadoComo: 'NAO_COMPARECEU', cbo: '225125', agendamento: 'A-009' });
    expect((await agendamento('A-009')).status).toBe('FALTOU');
    // Sem a hora (00:00, guardado), o CID e o CBO fora do formato ficam de fora; encerrado sem registro não é realizado.
    const e18 = (await atendimento('AT-018'))!;
    expect(e18).toMatchObject({ status: 'ENCERRADO', realizado: null, main_cid: null, inicio: utc(d.pC, '00:00'), fim: utc(d.pC, '00:00') });
    expect(e18.legacy_data).toEqual({ situacao: 'Encerrado', importadoComo: 'ENCERRADO_SEM_REGISTRO', horaDesconhecida: true });
    // A hora em outra coluna; a unidade pelo CNES (a que tem o código no arquivo ganha o código do legado); o de-para.
    expect(await atendimento('AT-019')).toMatchObject({ unit_id: id.ubs2, kind: 'DOMICILIAR', inicio: utc(d.pC, '14:30'), fim: utc(d.pC, '15:10') });
    expect(await atendimento('AT-023')).toMatchObject({ unit_id: id.ubs2 });
    expect((await db.query('SELECT legacy_source, legacy_code FROM units WHERE id = $1', [id.ubs2])).rows[0]).toEqual({ legacy_source: SISTEMA, legacy_code: 'U02' });
    const e21 = (await atendimento('AT-021'))!;
    expect(e21).toMatchObject({ status: 'ENCERRADO', realizado: utc(d.pC, '10:30') });
    expect(e21.legacy_data).toMatchObject({ situacao: '7', importadoComo: 'REALIZADO' });
    expect(await atendimento('AT-022')).toMatchObject({ kind: 'AMBULATORIAL', status: 'ENCERRADO' });
    // O código numérico livre vira o código do atendimento, e a sequência fica depois dele.
    expect(await atendimento('990050')).toMatchObject({ code: 990050, appointment_id: null });
    const seq = (await db.query('SELECT last_value, is_called FROM encounters_code_seq')).rows[0];
    expect(Number(seq.last_value) + (seq.is_called ? 1 : 0)).toBeGreaterThan(990050);

    // O histórico importado não gera produção, mensagem para a pessoa nem pesquisa de satisfação.
    expect(await efeitos()).toEqual(antes);
    expect(await contar('SELECT count(*) AS n FROM clinical_notes n JOIN encounters e ON e.id = n.encounter_id WHERE e.legacy_source = $1', [SISTEMA])).toBe(0);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.atendimento.criar'")).toBe(16);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.retomar' AND entity_id = $1", [principal])).toBe(1);
    expect((await entidades()).find((x) => x.entidade === 'ENCAMINHAMENTOS')!.dependenciaAplicadaEm).toEqual([SISTEMA]);
  });

  it('atendimentos, conferência: totais por mês, profissional, situação e unidade; as tabelas por mês e por mês e profissional; os CSVs', async () => {
    const x = await detalhe(principal);
    const c = x.conferencia!;
    expect(c.totais).toMatchObject({ origem: 27, recusados: 10, duplicados: 1, aceitos: 16, semDestino: 0, destino: 16, diferenca: 11, naoExplicada: 0, confere: true });
    expect(c.rotulos).toEqual({ origem: 'Atendimentos no arquivo', destino: 'Atendimentos no OmniSaúde ligados ao arquivo' });
    expect(c.quebras.map((q) => q.dimensao)).toEqual(['MES', 'PROFISSIONAL', 'SITUACAO', 'UNIDADE']);
    for (const q of c.quebras) for (const l of q.linhas) expect(l.naoExplicada, `${q.dimensao} ${l.rotulo}`).toBe(0);
    const quebra = (dim: string) => Object.fromEntries(c.quebras.find((q) => q.dimensao === dim)!.linhas.map((l) => [l.categoria, l.destino]));
    expect(quebra('SITUACAO')).toMatchObject({ REALIZADO: 12, ENCERRADO_SEM_REGISTRO: 1, EVADIU: 1, NAO_COMPARECEU: 1, CANCELADO: 1 });
    expect(quebra('PROFISSIONAL')).toMatchObject({ [id.medica]: 16 });
    expect(quebra('UNIDADE')).toMatchObject({ [id.ubs]: 14, [id.ubs2]: 2 });

    const porMes = c.tabelas!.find((tab) => tab.chave === 'ATENDIMENTOS_POR_MES')!;
    expect(['REALIZADOS', 'SEM_REGISTRO', 'EVASAO', 'CANCELADOS', 'TOTAL', 'EXECUTADOS', 'SEM_AGENDA'].map((k) => total(porMes, k))).toEqual([12, 1, 1, 2, 14, 4, 10]);
    const meses = [...new Set([d.pA, d.pB, d.pC, hoje].map((x) => x.slice(0, 7)))].sort();
    expect(porMes.linhas.map((l) => l.chave)).toEqual(meses);
    const porProfissional = c.tabelas!.find((tab) => tab.chave === 'ATENDIMENTOS_POR_PROFISSIONAL')!;
    expect(porProfissional.linhas.map((l) => l.chave)).toEqual(meses.map((m) => `${m}|${id.medica}`));
    expect(porProfissional.linhas.every((l) => l.rotulo.endsWith(` · ${nomeMedica}`))).toBe(true);
    expect(porProfissional.total).toEqual(porMes.total);

    // Refazer a conferência dá o mesmo.
    const refeita = (await t.http().post(`/api/migracao/importacoes/${principal}/conferencia`).set(auth(gestora)).expect(200)).body as ConferenciaMigracao;
    expect(refeita.totais).toMatchObject({ origem: 27, destino: 16, confere: true });

    const csv = await t.http().get(`/api/migracao/importacoes/${principal}/conferencia.csv`).set(auth(gestora)).buffer(true).expect(200);
    expect(csv.text.startsWith('﻿')).toBe(true);
    expect(csv.text).toContain('Atendimentos no arquivo (origem);27');
    expect(csv.text).toContain('Atendimentos no OmniSaúde ligados ao arquivo (destino);16');
    expect(csv.text).toContain('Atendimentos por mês e profissional');
    expect(csv.text).toContain('Executados (AG07)');

    const pend = await t.http().get(`/api/migracao/importacoes/${principal}/pendencias.csv`).set(auth(gestora)).buffer(true).expect(200);
    const linhas = pend.text.replace(/^﻿/, '').split('\r\n');
    expect(linhas[0]).toBe('Tipo;Linha;Código no sistema anterior;Motivo;Campo;Valor;Detalhe');
    const comeca = (prefixo: string) => linhas.find((l) => l.startsWith(prefixo));
    expect(comeca(`Recusada;${linhaAtDe('AT-009')};AT-009;`)).toContain(MOTIVOS_RECUSA.AGENDAMENTO_DE_OUTRA_PESSOA);
    expect(comeca(`Recusada;${linhaAtDe('AT-012')};AT-012;`)).toContain('Fulano Sem Cadastro');
    expect(comeca(`Aviso;${linhaAtDe('AT-008')};AT-008;`)).toContain(MOTIVOS_AVISO.AGENDAMENTO_COM_OUTRO_ATENDIMENTO);
    expect(comeca(`Aviso;${linhaAtDe('AT-004')};AT-004;`)).toContain(MOTIVOS_AVISO.AGENDAMENTO_EM_OUTRA_SITUACAO);
    expect(comeca('Duplicada no arquivo;20;AT-001;')).toContain('Repete a linha 2 (código AT-001), com dados diferentes');
    // Cada pendência uma vez (a da aplicação no lugar da da prévia).
    expect(linhas.filter((l) => l.startsWith(`Aviso;${linhaAtDe('AT-008')};`))).toHaveLength(1);
    expect(linhas.filter((l) => l.startsWith(`Recusada;${linhaAtDe('AT-009')};`))).toHaveLength(1);
  });

  it('atendimentos reimportados: o mesmo arquivo não muda nada; o que mudou no legado é atualizado (a ligação desfeita devolve o agendamento); o que o OmniSaúde gravou fica', async () => {
    const eventos = await eventosDaImportacao();
    const mesmo = await importar('ATENDIMENTOS', utf8(CAB_ATENDIMENTOS, atendimentosBase().map(linhaAt)), 'atendimentos-de-novo.csv');
    expect(mesmo.contagens).toMatchObject({ linhas: 27, novos: 0, alterados: 0, iguais: 16, recusados: 10, duplicadosNoArquivo: 1 });
    expect(mesmo.contagens!.extras).toBeUndefined();
    expect(mesmo.resultado).toMatchObject({ novos: 0, alterados: 0, iguais: 16 });
    expect(mesmo.conferencia!.totais).toMatchObject({ origem: 27, destino: 16, confere: true });
    expect(await atendimentosImportados()).toBe(16);
    expect(await eventosDaImportacao()).toBe(eventos);

    // No OmniSaúde, AT-001 ganhou produção digitada no faturamento.
    const e1 = (await atendimento('AT-001'))!;
    await db.query(
      `INSERT INTO production_records (id, unit_id, competencia, encounter_id, patient_id, professional_id, cbo, procedure_code, performed_at, instrument, origin)
       SELECT gen_random_uuid(), e.unit_id, to_char(e.started_at, 'YYYYMM'), e.id, e.patient_id, e.responsible_id, '225125', '0301010064', e.started_at, 'BPA_I', 'FATURAMENTO'
         FROM encounters e WHERE e.id = $1`,
      [e1.id],
    );
    // No legado: AT-002 foi cancelado, AT-007 perdeu o agendamento (que AT-008 tinha) e AT-001 mudou o fim; AT-018 saiu do arquivo.
    const mudado = atendimentosBase()
      .filter((x) => x.codigo_atendimento !== 'AT-018')
      .map((x, i) =>
        x.codigo_atendimento === 'AT-002'
          ? { ...x, situacao: 'Cancelado' }
          : x.codigo_atendimento === 'AT-007'
            ? { ...x, codigo_agendamento: '' }
            : x.codigo_atendimento === 'AT-001' && i === 0
              ? { ...x, fim: `${br(d.pA)} 08:35` }
              : x,
      );
    const p = await importar('ATENDIMENTOS', utf8(CAB_ATENDIMENTOS, mudado.map(linhaAt)), 'atendimentos-mudou.csv', { aplicar: false });
    expect(p.contagens).toMatchObject({ linhas: 26, novos: 0, alterados: 3, iguais: 12, recusados: 10, duplicadosNoArquivo: 1 });
    expect(p.contagens!.extras).toEqual({ realizados: 1, semRegistro: 1, cancelados: 1, agendamentosLigados: 1 });
    expect(p.contagens!.motivosAviso).toEqual({ MUDOU_NO_OMNISAUDE: 1, AGENDAMENTO_EM_OUTRA_SITUACAO: 2, AGENDAMENTO_COM_OUTRO_ATENDIMENTO: 1 });
    expect(p.previa!.avisos.find((x) => x.motivo === 'MUDOU_NO_OMNISAUDE')).toMatchObject({ codigo: 'AT-001', valor: 'Realizado no OmniSaúde, com registro' });
    const codigo = async (c: string) => (await atendimento(c))!.code;
    expect(p.previa!.listas!.find((l) => l.chave === 'atendimentosAlterados')!.itens.map((i) => i.valores)).toEqual([
      ['AT-002', await codigo('AT-002'), 'situação, fim, agendamento, dados do sistema anterior'],
      ['AT-007', await codigo('AT-007'), 'agendamento, dados do sistema anterior'],
      ['AT-008', await codigo('AT-008'), 'agendamento'],
    ]);
    const a2 = await agendamento('A-002');
    expect(p.previa!.listas!.find((l) => l.chave === 'agendamentosAtendidos')!.itens.map((i) => i.valores)).toEqual([[a2.code, 'Chegou', 'Agendado', 'AT-002']]);
    const a = await aplicar(p.id);
    expect(a.resultado).toMatchObject({ alterados: 3, iguais: 12 });
    expect(a.conferencia!.totais).toMatchObject({ origem: 26, destino: 15, naoExplicada: 0, confere: true });

    // AT-002 cancelado: sem a ligação, o agendamento guardado, que volta a agendado (com o evento da importação).
    expect(await atendimento('AT-002')).toMatchObject({
      status: 'CANCELADO',
      appointment_id: null,
      former_appointment_id: a2.id,
      fim: null,
      realizado: null,
      cancelado: utc(d.pA, '08:50'),
      cancel_reason: 'Cancelado no sistema anterior',
    });
    expect(await agendamento('A-002')).toMatchObject({ status: 'AGENDADO', chegada: null });
    const mudou = (await db.query("SELECT e.data FROM appointment_events e WHERE e.appointment_id = $1 AND e.data ? 'atendimento' ORDER BY e.at, e.id", [a2.id])).rows;
    expect(mudou.map((x) => x.data.mudou)).toEqual([{ situacao: { de: 'AGENDADO', para: 'ATENDIDO' } }, { situacao: { de: 'ATENDIDO', para: 'AGENDADO' } }]);
    expect(mudou[1].data).toMatchObject({ importacao: a.id, atendimento: 'AT-002' });
    // A ligação de AT-007 desfeita (o agendamento já era atendido e fica) passa para AT-008.
    const a7 = await agendamento('A-007');
    expect(await atendimento('AT-007')).toMatchObject({ appointment_id: null });
    expect(await atendimento('AT-008')).toMatchObject({ appointment_id: a7.id, status: 'EVADIU' });
    expect(a7.status).toBe('ATENDIDO');
    // AT-001 fica como estava (o OmniSaúde gravou produção nele); AT-018 continua lá.
    expect(await atendimento('AT-001')).toMatchObject({ fim: utc(d.pA, '08:25'), appointment_id: (await agendamento('A-001')).id });
    expect(await atendimento('AT-018')).toMatchObject({ status: 'ENCERRADO' });
    expect(await atendimentosImportados()).toBe(16);
    expect(await eventosDaImportacao()).toBe(eventos + 1);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.atendimento.atualizar'")).toBe(3);

    // O mesmo arquivo mudado de novo: nada muda e o aviso não volta.
    const de = await importar('ATENDIMENTOS', utf8(CAB_ATENDIMENTOS, mudado.map(linhaAt)), 'atendimentos-mudou-de-novo.csv');
    expect(de.contagens).toMatchObject({ novos: 0, alterados: 0, iguais: 15 });
    expect(de.contagens!.motivosAviso.MUDOU_NO_OMNISAUDE).toBeUndefined();
    expect(await eventosDaImportacao()).toBe(eventos + 1);
  });

  it('atendimentos em Latin-1 com acentos ("Não compareceu" e "Odontológico" pelo nome); o modelo enviado como veio só tem a linha de exemplo', async () => {
    const linhas = [
      at('AT-030', 'P-001', `${d.pC} 15:00`, 'Não compareceu', { nome_profissional: 'Médica Antônia' }),
      at('AT-031', 'P-002', `${d.pC} 15:30`, 'Atendido', { tipo: 'Odontológico', cid: 'K02.1', fim: '15:50' }),
    ].map(linhaAt);
    const r = await enviar('ATENDIMENTOS', latin1(CAB_ATENDIMENTOS, linhas), 'atendimentos-latin1.csv').expect(201);
    expect(r.body.estrutura.codificacao).toBe('LATIN1');
    const p = await previa(r.body.id, r.body.mapeamento);
    expect(p.contagens).toMatchObject({ linhas: 2, novos: 2, recusados: 0 });
    expect(p.contagens!.extras).toEqual({ realizados: 1, cancelados: 1 });
    expect(p.previa!.dePara!.find((c) => c.campo === 'situacao')!.valores.find((v) => v.chave === 'NAO COMPARECEU')).toMatchObject({
      exemplo: 'Não compareceu',
      codigo: 'NAO_COMPARECEU',
      automatico: true,
    });
    expect(p.previa!.dePara!.find((c) => c.campo === 'tipo')!.valores.find((v) => v.chave === 'ODONTOLOGICO')).toMatchObject({ exemplo: 'Odontológico', codigo: 'ODONTOLOGICO' });
    await aplicar(p.id);
    const e30 = (await atendimento('AT-030'))!;
    expect(e30).toMatchObject({ status: 'CANCELADO', cancel_reason: 'Não compareceu (sistema anterior)', former_appointment_id: null, cancelado: utc(d.pC, '15:00') });
    expect(e30.legacy_data).toEqual({ situacao: 'Não compareceu', importadoComo: 'NAO_COMPARECEU', cbo: '225125' });
    expect(await atendimento('AT-031')).toMatchObject({ kind: 'ODONTOLOGICO', main_cid: 'K021', status: 'ENCERRADO', realizado: utc(d.pC, '15:50') });

    // O modelo baixado e enviado sem preencher: só a linha de exemplo, recusada.
    const modelo = await t.http().get('/api/migracao/entidades/ATENDIMENTOS/modelo?formato=csv').set(auth(gestora)).buffer(true).expect(200);
    const m = await enviar('ATENDIMENTOS', Buffer.from(modelo.text, 'utf8'), 'modelo.csv').expect(201);
    const pm = await previa(m.body.id, m.body.mapeamento);
    expect(pm.contagens).toMatchObject({ linhas: 1, novos: 0, recusados: 1 });
    expect(pm.contagens!.motivosRecusa).toEqual({ LINHA_EXEMPLO: 1 });
    await t.http().post(`/api/migracao/importacoes/${m.body.id}/descartar`).set(auth(gestora)).expect(200);
  });

  // ─── Encaminhamentos ──────────────────────────────────────────────────────

  const en = (codigo: string, pessoa: string, data: string, destino: string, extra: LinhaEn = {}): LinhaEn => ({
    codigo_encaminhamento: codigo,
    data: brHora(data),
    codigo_paciente: pessoa,
    destino,
    motivo: 'Avaliação do especialista',
    unidade: 'U01',
    ...extra,
  });
  /** O arquivo principal dos encaminhamentos: um caso por linha (a linha é a posição + 2). */
  const encaminhamentosBase = (): LinhaEn[] => [
    // Pendente externo (a via do catálogo), do atendimento: quem encaminhou é o profissional do atendimento, com o CBO dele.
    en('E-001', 'P-001', `${d.pA} 08:30`, 'Cardiologia', { codigo_atendimento: 'AT-001', prioridade: 'Eletivo', motivo: 'Hipertensão de difícil controle', cid: 'I10', situacao: 'Pendente' }),
    // O destino pelo de-para; agendado na regulação do município, com a data marcada.
    en('E-002', 'P-002', d.pA, 'Ortopedista', { codigo_atendimento: 'AT-002', via: 'E', prioridade: 'Urgência', situacao: 'Agendado', data_marcada: `${br(d.f1)} 09:00` }),
    // Interno, sem atendimento, quem encaminhou pelo CPF; sem a situação, a da data: a contrarreferência do interno é realizado.
    en('E-003', 'P-003', d.pB, 'Psicologia', { cpf_solicitante: CPF_ENFERMEIRO, data_contrarreferencia: br(d.pA) }),
    en('E-004', 'P-004', d.pB, 'Cardiologia', { codigo_atendimento: 'AT-004', via: 'Externo', prioridade: 'Vermelha', data_realizacao: br(d.pA) }), // realizado pela data
    en('E-005', 'P-005', d.pB, 'Cardiologia', { codigo_atendimento: 'AT-005', situacao: 'Cancelado', data_cancelamento: br(d.pA), motivo_cancelamento: 'Pessoa desistiu' }),
    en('E-006', 'P-001', d.pA, 'Cardiologia', { codigo_atendimento: 'AT-002' }), // o atendimento é de outra pessoa
    en('E-007', 'P-001', d.pA, 'Cardiologia', { codigo_atendimento: 'AT-999' }), // atendimento não importado
    en('E-008', 'P-001', d.pA, 'Hematologia'), // destino fora do catálogo
    en('E-009', 'P-001', d.pA, 'Cardiologia', { via: 'Talvez' }), // via inválida
    en('E-010', 'P-001', somarDias(hoje, 2), 'Cardiologia'), // depois de hoje
    en('E-011', 'P-001', d.pA, 'Cardiologia', { data_realizacao: br(d.pB) }), // realizado antes do encaminhamento
    en('', 'P-001', d.pA, 'Cardiologia'), // sem código
    en('E-001', 'P-001', d.pA, 'Cardiologia', { prioridade: 'Urgência' }), // código repetido, com outros dados
    en('E-012', 'P-002', d.pA, 'Cardiologia', { cpf_solicitante: cpf(998), nome_solicitante: 'Doutor Desconhecido' }), // ninguém com o CPF (aviso)
    en('E-013', 'P-999', d.pA, 'Cardiologia'), // pessoa não importada
    en('E-014', 'P-003', d.pC, 'Psicologia', { codigo_atendimento: 'AT-019', via: 'I', prioridade: 'Prioridade', situacao: 'Agendado', data_marcada: `${br(d.f2)} 10:00` }), // interno agendado no legado
    en('E-015', 'P-004', d.pC, 'Cardiologia', { unidade: 'U77' }), // unidade desconhecida
    en('E-016', 'P-005', d.pC, 'Cardiologia', { via: 'Externo', situacao: 'Contrarreferência recebida', data_realizacao: br(d.pC), data_contrarreferencia: br(hoje) }),
  ];
  const linhaEnDe = (codigo: string) => 2 + encaminhamentosBase().findIndex((x) => x.codigo_encaminhamento === codigo);
  const DE_PARA_EN: DePara = { destino: { ORTOPEDISTA: 'ORTOPEDIA' } };
  let encPrincipal = '';
  const destinos = { cardiologia: '', ortopedia: '', psicologia: '' };

  it('encaminhamentos, prévia e aplicação: o destino do catálogo (e o de-para), a via, a situação pela data, o protocolo novo e o evento da importação', async () => {
    // O destino interno cadastrado antes, no catálogo dos encaminhamentos.
    const psicologia = await t
      .http()
      .post('/api/encaminhamentos/destinos')
      .set(auth(gestora))
      .send({ codigo: 'PSICOLOGIA', nome: 'Psicologia', tipo: 'ESPECIALIDADE', via: 'INTERNO', cbo: '251510', tipoVaga: 'PRIMEIRA_CONSULTA' });
    expect(psicologia.status, JSON.stringify(psicologia.body)).toBe(201);
    const destinoId = async (code: string) => (await db.query('SELECT id FROM referral_destinations WHERE code = $1', [code])).rows[0].id as string;
    destinos.cardiologia = await destinoId('CARDIOLOGIA');
    destinos.ortopedia = await destinoId('ORTOPEDIA');
    destinos.psicologia = await destinoId('PSICOLOGIA');

    const r = await enviar('ENCAMINHAMENTOS', utf8(CAB_ENCAMINHAMENTOS, encaminhamentosBase().map(linhaEn)), 'encaminhamentos.csv').expect(201);
    expect(Object.values(r.body.mapeamento).every((v) => v !== null)).toBe(true);
    encPrincipal = r.body.id;
    const p1 = await previa(encPrincipal, r.body.mapeamento);
    expect(p1.contagens).toMatchObject({ linhas: 18, novos: 7, recusados: 10, duplicadosNoArquivo: 1 });
    expect(p1.contagens!.motivosRecusa).toEqual({
      ATENDIMENTO_DE_OUTRA_PESSOA: 1,
      ATENDIMENTO_NAO_IMPORTADO: 1,
      VALOR_SEM_DE_PARA: 2,
      VALOR_INVALIDO: 1,
      DATA_FUTURA: 1,
      DATA_INVALIDA: 1,
      SEM_CODIGO: 1,
      PESSOA_NAO_IMPORTADA: 1,
      UNIDADE_NAO_ENCONTRADA: 1,
    });
    const destino = p1.previa!.dePara!.find((c) => c.campo === 'destino')!;
    expect(destino.opcoes).toHaveLength(14);
    expect(destino.opcoes.find((o) => o.codigo === 'PSICOLOGIA')).toEqual({ codigo: 'PSICOLOGIA', rotulo: 'Psicologia' });
    expect(destino.valores.find((v) => v.chave === 'CARDIOLOGIA')).toMatchObject({ codigo: 'CARDIOLOGIA', automatico: true });
    expect(destino.valores.find((v) => v.chave === 'PSICOLOGIA')).toMatchObject({ codigo: 'PSICOLOGIA', automatico: true, linhas: 2 });
    expect(destino.valores.find((v) => v.chave === 'ORTOPEDISTA')).toMatchObject({ exemplo: 'Ortopedista', codigo: null, linhas: 1 });
    expect(destino.valores.find((v) => v.chave === 'HEMATOLOGIA')).toMatchObject({ codigo: null });
    const prioridade = p1.previa!.dePara!.find((c) => c.campo === 'prioridade')!;
    expect(prioridade.opcoes.find((o) => o.codigo === 'AMARELA')!.rotulo).toBe('Urgência (amarela)');
    expect(prioridade.valores.find((v) => v.chave === '')).toMatchObject({ codigo: 'AZUL', automatico: true });
    expect(prioridade.valores.find((v) => v.chave === 'URGENCIA')).toMatchObject({ codigo: 'AMARELA', automatico: true });
    expect(prioridade.valores.find((v) => v.chave === 'PRIORIDADE')).toMatchObject({ codigo: 'VERDE', automatico: true });
    const situacao = p1.previa!.dePara!.find((c) => c.campo === 'situacao')!;
    expect(situacao.valores.find((v) => v.chave === 'CONTRARREFERENCIA RECEBIDA')).toMatchObject({ exemplo: 'Contrarreferência recebida', codigo: 'CONTRARREFERENCIA', automatico: true });

    const p = await previa(encPrincipal, r.body.mapeamento, { dePara: DE_PARA_EN });
    expect(p.contagens).toMatchObject({ linhas: 18, novos: 8, recusados: 9, duplicadosNoArquivo: 1, comAviso: 1 });
    expect(p.contagens!.extras).toEqual({ atendimentosLigados: 5, paraAcompanhar: 4, cancelados: 1 });
    expect(p.contagens!.motivosAviso).toEqual({ SOLICITANTE_NAO_ENCONTRADO: 1 });
    const recusa = (codigo: string) => p.previa!.recusados.filter((x) => x.codigo === codigo).map((x) => [x.linha, x.motivo, x.campo]);
    expect(recusa('E-006')).toEqual([[linhaEnDe('E-006'), 'ATENDIMENTO_DE_OUTRA_PESSOA', 'codigo_atendimento']]);
    expect(recusa('E-007')).toEqual([[linhaEnDe('E-007'), 'ATENDIMENTO_NAO_IMPORTADO', 'codigo_atendimento']]);
    expect(recusa('E-008')).toEqual([[linhaEnDe('E-008'), 'VALOR_SEM_DE_PARA', 'destino']]);
    expect(p.previa!.recusados.find((x) => x.codigo === 'E-008')!.mensagem).toContain('cadastre o destino no catálogo dos encaminhamentos');
    expect(recusa('E-009')).toEqual([[linhaEnDe('E-009'), 'VALOR_INVALIDO', 'via']]);
    expect(recusa('E-010')).toEqual([[linhaEnDe('E-010'), 'DATA_FUTURA', 'data']]);
    expect(recusa('E-011')).toEqual([[linhaEnDe('E-011'), 'DATA_INVALIDA', 'data_realizacao']]);
    expect(p.previa!.recusados.find((x) => x.codigo === 'E-011')!.mensagem).toContain('antes da data do encaminhamento');
    expect(recusa('E-013')).toEqual([[linhaEnDe('E-013'), 'PESSOA_NAO_IMPORTADA', 'codigo_paciente']]);
    expect(recusa('E-015')).toEqual([[linhaEnDe('E-015'), 'UNIDADE_NAO_ENCONTRADA', 'unidade']]);
    expect(p.previa!.recusados.find((x) => x.linha === 13)).toMatchObject({ motivo: 'SEM_CODIGO' });
    expect(p.previa!.duplicados).toEqual([expect.objectContaining({ linha: 14, codigo: 'E-001', linhaOriginal: 2, dadosDiferentes: true })]);
    expect(p.previa!.avisos.map((x) => [x.linha, x.codigo, x.motivo, x.valor])).toEqual([[linhaEnDe('E-012'), 'E-012', 'SOLICITANTE_NAO_ENCONTRADO', 'Doutor Desconhecido']]);
    const novos = p.previa!.listas!.find((l) => l.chave === 'encaminhamentosNovos')!;
    expect(novos.total).toBe(8);
    const novo = (codigo: string) => novos.itens.find((x) => x.codigo === codigo)!.valores;
    expect(novo('E-001')).toEqual(['E-001', br(d.pA), 'Cardiologia', 'Externo', 'Eletivo', 'Guia emitida']);
    expect(novo('E-002')).toEqual(['E-002', br(d.pA), 'Ortopedia e traumatologia', 'Externo', 'Urgência', 'Agendado']);
    expect(novo('E-003')).toEqual(['E-003', br(d.pB), 'Psicologia', 'Interno', 'Eletivo', 'Realizado']);
    expect(novo('E-014')).toEqual(['E-014', br(d.pC), 'Psicologia', 'Interno', 'Prioridade', 'Agendado']);
    expect(await encaminhamentosImportados()).toBe(0);

    const antes = await efeitos();
    const seq = Number((await db.query("SELECT nextval('referrals_code_seq') AS n")).rows[0].n);
    const a = await aplicar(encPrincipal);
    expect(a.resultado).toMatchObject({ linhas: 18, novos: 8, recusados: 9, duplicadosNoArquivo: 1 });
    expect(a.resultado!.recusadosNaAplicacao.map((x) => [x.codigo, x.motivo]).sort()).toEqual([
      ['E-006', 'ATENDIMENTO_DE_OUTRA_PESSOA'],
      ['E-007', 'ATENDIMENTO_NAO_IMPORTADO'],
      ['E-013', 'PESSOA_NAO_IMPORTADA'],
      ['E-015', 'UNIDADE_NAO_ENCONTRADA'],
    ]);
    expect(await encaminhamentosImportados()).toBe(8);
    expect(await efeitos()).toEqual(antes);

    // O protocolo novo (o ano da data do encaminhamento e o código seguinte), o código do legado guardado.
    const [e1, e2, e3, e4, e5, e12, e14, e16] = await emSequencia(['E-001', 'E-002', 'E-003', 'E-004', 'E-005', 'E-012', 'E-014', 'E-016'], encaminhamento);
    const at1 = (await atendimento('AT-001'))!;
    expect(e1).toMatchObject({
      protocol: `ENC-${d.pA.slice(0, 4)}-${String(e1!.code).padStart(6, '0')}`,
      pessoa: 'P-001',
      status: 'EMITIDO',
      route: 'EXTERNO',
      destination_id: destinos.cardiologia,
      destination_name: 'Cardiologia',
      cbo: '225120',
      requester_id: id.medica,
      requester_cbo: '225125',
      priority: 'AZUL',
      reason: 'Hipertensão de difícil controle',
      cid: 'I10',
      encounter_id: at1.id,
      unit_id: id.ubs,
      appointment_id: null,
      created_by: id.gestora,
      criado: utc(d.pA, '08:30'),
    });
    expect(e1!.legacy_data).toEqual({ situacao: 'Pendente', atendimento: 'AT-001' });
    expect(Math.min(...[e1, e2, e3, e4, e5, e12, e14, e16].map((x) => x!.code as number))).toBeGreaterThan(seq);
    expect(e2).toMatchObject({ status: 'AGENDADO', route: 'EXTERNO', destination_id: destinos.ortopedia, destination_name: 'Ortopedia e traumatologia', priority: 'AMARELA', marcado: utc(d.f1, '09:00') });
    expect(e3).toMatchObject({ status: 'REALIZADO', route: 'INTERNO', destination_id: destinos.psicologia, requester_id: id.enfermeiro, requester_cbo: null, encounter_id: null, contrarreferencia: null });
    expect(e3!.legacy_data).toEqual({ contrarreferenciaEm: instanteLocal(d.pA, '00:00', fuso).toISOString() });
    expect(e4).toMatchObject({ status: 'REALIZADO', route: 'EXTERNO', priority: 'VERMELHA', realizado: utc(d.pA, '00:00') });
    expect(e5).toMatchObject({ status: 'CANCELADO', cancelado: utc(d.pA, '00:00'), cancel_reason: 'Pessoa desistiu' });
    expect(e12).toMatchObject({ status: 'EMITIDO', requester_id: null, requester_cbo: null });
    expect(e12!.legacy_data).toEqual({ solicitante: { cpf: cpf(998), nome: 'Doutor Desconhecido' } });
    // O interno agendado no legado não liga agendamento (o legado não diz qual): a data marcada fica guardada.
    expect(e14).toMatchObject({ status: 'AGENDADO', route: 'INTERNO', appointment_id: null, priority: 'VERDE', marcado: null, encounter_id: (await atendimento('AT-019'))!.id });
    expect(e14!.legacy_data).toEqual({ situacao: 'Agendado', atendimento: 'AT-019', marcadaEm: instanteLocal(d.f2, '10:00', fuso).toISOString() });
    expect(e16).toMatchObject({ status: 'CONTRARREFERENCIA', realizado: utc(d.pC, '00:00'), contrarreferencia: utc(hoje, '00:00') });

    // O histórico: um evento IMPORTADO por encaminhamento, com a importação, a linha e a situação.
    const ev = (await db.query('SELECT v.kind, v.from_status, v.to_status, v.user_id, v.data FROM referral_events v WHERE v.referral_id = $1', [e1!.id])).rows;
    expect(ev).toEqual([{ kind: 'IMPORTADO', from_status: null, to_status: 'EMITIDO', user_id: id.gestora, data: { importacao: encPrincipal, linha: 2, codigoLegado: 'E-001' } }]);
    expect(await contar("SELECT count(*) AS n FROM referral_events v JOIN referrals r ON r.id = v.referral_id WHERE r.legacy_source = $1 AND v.kind = 'IMPORTADO'", [SISTEMA])).toBe(8);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.encaminhamento.criar'")).toBe(8);

    // A tela dos encaminhamentos mostra o importado, com o protocolo, o código do legado e o histórico.
    const det = (await t.http().get(`/api/encaminhamentos/${e1!.id}`).set(auth(gestora)).expect(200)).body as DetalheEncaminhamento;
    expect(det).toMatchObject({ protocolo: e1!.protocol, situacao: 'EMITIDO', via: 'EXTERNO', legado: { sistema: SISTEMA, codigo: 'E-001' }, atendimento: { codigo: at1.code } });
    expect(det.eventos.map((x) => x.tipo)).toEqual(['IMPORTADO']);
    for (const x of [e3, e14]) {
      const r2 = await t.http().get(`/api/encaminhamentos/${x!.id}`).set(auth(gestora));
      expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    }
  });

  it('encaminhamentos, conferência: totais por mês, destino, situação e unidade; as tabelas por mês e por mês e destino', async () => {
    const c = (await detalhe(encPrincipal)).conferencia!;
    expect(c.totais).toMatchObject({ origem: 18, recusados: 9, duplicados: 1, aceitos: 8, destino: 8, naoExplicada: 0, confere: true });
    expect(c.rotulos).toEqual({ origem: 'Encaminhamentos no arquivo', destino: 'Encaminhamentos no OmniSaúde ligados ao arquivo' });
    expect(c.quebras.map((q) => q.dimensao)).toEqual(['MES', 'DESTINO', 'SITUACAO', 'UNIDADE']);
    for (const q of c.quebras) for (const l of q.linhas) expect(l.naoExplicada, `${q.dimensao} ${l.rotulo}`).toBe(0);
    const quebra = (dim: string) => Object.fromEntries(c.quebras.find((q) => q.dimensao === dim)!.linhas.map((l) => [l.categoria, l.destino]));
    expect(quebra('DESTINO')).toMatchObject({ [destinos.cardiologia]: 5, [destinos.ortopedia]: 1, [destinos.psicologia]: 2 });
    expect(quebra('SITUACAO')).toMatchObject({ EMITIDO: 2, AGENDADO: 2, REALIZADO: 2, CONTRARREFERENCIA: 1, CANCELADO: 1 });
    const porMes = c.tabelas!.find((tab) => tab.chave === 'ENCAMINHAMENTOS_POR_MES')!;
    expect(['PENDENTES', 'AGENDADOS', 'REALIZADOS', 'CONTRARREFERENCIA', 'CANCELADOS', 'TOTAL'].map((k) => total(porMes, k))).toEqual([2, 2, 2, 1, 1, 8]);
    expect(porMes.linhas.map((l) => l.chave)).toEqual([...new Set([d.pA, d.pB, d.pC].map((x) => x.slice(0, 7)))].sort());
    const porDestino = c.tabelas!.find((tab) => tab.chave === 'ENCAMINHAMENTOS_POR_DESTINO')!;
    expect(porDestino.total).toEqual(porMes.total);
    expect(porDestino.linhas.filter((l) => l.rotulo.endsWith(' · Psicologia')).reduce((s, l) => s + l.valores[5]!, 0)).toBe(2);
    const csv = await t.http().get(`/api/migracao/importacoes/${encPrincipal}/conferencia.csv`).set(auth(gestora)).buffer(true).expect(200);
    expect(csv.text).toContain('Encaminhamentos no arquivo (origem);18');
    expect(csv.text).toContain('Encaminhamentos por mês e destino');
  });

  it('encaminhamentos reimportados: o mesmo arquivo não muda nada; o que mudou no legado é atualizado (o protocolo fica); o acompanhado no OmniSaúde fica; Latin-1', async () => {
    const eventos = () => contar('SELECT count(*) AS n FROM referral_events v JOIN referrals r ON r.id = v.referral_id WHERE r.legacy_source = $1', [SISTEMA]);
    const n = await eventos();
    const mesmo = await importar('ENCAMINHAMENTOS', utf8(CAB_ENCAMINHAMENTOS, encaminhamentosBase().map(linhaEn)), 'encaminhamentos-de-novo.csv');
    expect(mesmo.contagens).toMatchObject({ linhas: 18, novos: 0, alterados: 0, iguais: 8, recusados: 9, duplicadosNoArquivo: 1, comAviso: 0 });
    expect(mesmo.conferencia!.totais).toMatchObject({ origem: 18, destino: 8, confere: true });
    expect(await eventos()).toBe(n);

    // No OmniSaúde, E-001 foi marcado na regulação do município (o acompanhamento do externo).
    const e1 = (await encaminhamento('E-001'))!;
    const marcado = await t
      .http()
      .post(`/api/encaminhamentos/${e1.id}/acompanhamento`)
      .set(auth(gestora))
      .send({ acao: 'MARCADO_FORA', em: instanteLocal(d.f1, '10:00', fuso).toISOString(), local: 'Hospital Regional', codigoExterno: 'SIS-0001' });
    expect(marcado.status, JSON.stringify(marcado.body)).toBe(200);
    // No legado, E-001 mudou o motivo e E-012 foi realizado.
    const mudado = encaminhamentosBase().map((x, i) =>
      x.codigo_encaminhamento === 'E-001' && i === 0 ? { ...x, motivo: 'Hipertensão resistente' } : x.codigo_encaminhamento === 'E-012' ? { ...x, situacao: 'Realizado', data_realizacao: br(hoje) } : x,
    );
    const p = await importar('ENCAMINHAMENTOS', utf8(CAB_ENCAMINHAMENTOS, mudado.map(linhaEn)), 'encaminhamentos-mudou.csv', { aplicar: false });
    expect(p.contagens).toMatchObject({ linhas: 18, novos: 0, alterados: 1, iguais: 7, recusados: 9 });
    expect(p.contagens!.motivosAviso).toEqual({ MUDOU_NO_OMNISAUDE: 1, SOLICITANTE_NAO_ENCONTRADO: 1 });
    expect(p.previa!.avisos.find((x) => x.motivo === 'MUDOU_NO_OMNISAUDE')).toMatchObject({ codigo: 'E-001', valor: `Agendado no OmniSaúde (${e1.protocol})` });
    const e12 = (await encaminhamento('E-012'))!;
    expect(p.previa!.listas!.find((l) => l.chave === 'encaminhamentosAlterados')!.itens.map((i) => i.valores)).toEqual([['E-012', e12.protocol, 'situação, acompanhamento, dados do sistema anterior']]);
    const a = await aplicar(p.id);
    expect(a.resultado).toMatchObject({ alterados: 1, iguais: 7 });
    expect(a.conferencia!.totais).toMatchObject({ origem: 18, destino: 8, naoExplicada: 0, confere: true });
    expect(await encaminhamento('E-001')).toMatchObject({ status: 'AGENDADO', reason: 'Hipertensão de difícil controle', marcado: utc(d.f1, '10:00') });
    expect(await encaminhamento('E-012')).toMatchObject({ protocol: e12.protocol, code: e12.code, status: 'REALIZADO', realizado: utc(hoje, '00:00') });
    const ev = (await db.query('SELECT v.from_status, v.to_status, v.data FROM referral_events v WHERE v.referral_id = $1 ORDER BY v.at, v.id', [e12.id])).rows;
    expect(ev.map((x) => [x.from_status, x.to_status])).toEqual([
      [null, 'EMITIDO'],
      ['EMITIDO', 'REALIZADO'],
    ]);
    expect(ev[1].data).toEqual({ importacao: a.id, linha: linhaEnDe('E-012'), codigoLegado: 'E-012', mudou: ['situação', 'acompanhamento', 'dados do sistema anterior'] });
    expect(await encaminhamentosImportados()).toBe(8);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.encaminhamento.atualizar'")).toBe(1);

    // O mesmo arquivo mudado de novo: nada muda e o aviso não volta.
    const de = await importar('ENCAMINHAMENTOS', utf8(CAB_ENCAMINHAMENTOS, mudado.map(linhaEn)), 'encaminhamentos-mudou-de-novo.csv');
    expect(de.contagens).toMatchObject({ novos: 0, alterados: 0, iguais: 8 });
    expect(de.contagens!.motivosAviso.MUDOU_NO_OMNISAUDE).toBeUndefined();

    // Latin-1 com acentos: o destino pelo nome do catálogo, a situação e o motivo com acento.
    const linhas = [en('E-020', 'P-001', d.pC, 'Ortopedia e traumatologia', { motivo: 'Avaliação da dor lombar crônica', situacao: 'Contrarreferência', data_contrarreferencia: br(d.pB) })].map(linhaEn);
    const r = await enviar('ENCAMINHAMENTOS', latin1(CAB_ENCAMINHAMENTOS, linhas), 'encaminhamentos-latin1.csv').expect(201);
    expect(r.body.estrutura.codificacao).toBe('LATIN1');
    const pl = await previa(r.body.id, r.body.mapeamento);
    expect(pl.contagens).toMatchObject({ linhas: 1, novos: 1, recusados: 0 });
    await aplicar(pl.id);
    expect(await encaminhamento('E-020')).toMatchObject({ status: 'CONTRARREFERENCIA', destination_id: destinos.ortopedia, reason: 'Avaliação da dor lombar crônica', contrarreferencia: utc(d.pB, '00:00') });
    expect((await encaminhamento('E-020'))!.legacy_data).toEqual({ situacao: 'Contrarreferência' });
  });
});
