import { demoFixtures } from '@omnisaude/database';
import { completeCpf, feriadoNacional, instanteLocal, localDateString, somarDias, type DetalheMigracao } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { MigracaoService } from '../src/modules/migracao/migracao.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

/*
 * Verificação adversarial (e2v1): a reimportação dos agendamentos (migracao/agendamentos.ts, "a situação que mudou no
 * legado desde a última importação muda o agendamento") passa por cima do que o OmniSaúde gravou depois da primeira
 * importação: a chegada (ATENDIDO, com o atendimento aberto) vira CANCELADO, e o cancelamento feito no OmniSaúde volta a
 * ocupar a vaga que outra pessoa já tomou. Dados sintéticos: CPF com dígitos calculados, nomes inventados.
 */

const enabled = await pgAvailable();
const SISTEMA = 'ASSESSOR_PUBLICO';
const cpf = (n: number) => completeCpf(String(861_000_000 + n));
const CPF_MEDICA = demoFixtures.STAFF.find((s) => s.key === 'medica')!.cpf;
const br = (d: string) => d.split('-').reverse().join('/');
const utf8 = (cabecalho: string, linhas: string[]) => Buffer.from(`﻿${[cabecalho, ...linhas].join('\r\n')}\r\n`, 'utf8');
const CAB_PESSOAS = 'codigo_legado;nome;data_nascimento;sexo;cpf;data_obito';
const CAB_AGENDAS =
  'codigo_agenda;unidade;unidade_cnes;cpf_profissional;codigo_profissional;nome_profissional;cbo;nome;situacao;vigencia_de;vigencia_ate;dia_semana;inicio;fim;duracao_min;fichas;vagas_por_horario;cotas;reservas';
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
const DIAS = ['Domingo', 'Segunda-feira', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

describe.runIf(enabled)('verificação e2v1: a reimportação dos agendamentos e o que o OmniSaúde gravou depois', () => {
  let t: TestApp;
  let gestora = '';
  let recepcao = '';
  let db: Client;
  let fuso = '';
  let hoje = '';
  let f1 = '';
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await startTestApp('zzverifreimp');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    const tenant = await t.app.get(TenantsService).resolve(t.slug);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    f1 = somarDias(hoje, 3);
    while (feriadoNacional(f1)) f1 = somarDias(f1, 1);
    const url = new URL(TEST_PG);
    db = new Client({ connectionString: `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/tenant_db_${t.slug.replace(/-/g, '_')}` });
    await db.connect();
  }, 120_000);
  afterAll(async () => {
    await MigracaoService.aguardarTrabalhos();
    await db?.end();
    await t?.close();
  });

  const enviar = (entidade: string, conteudo: Buffer, nome: string) =>
    t
      .http()
      .post(`/api/migracao/importacoes?entidade=${entidade}&nome=${encodeURIComponent(nome)}`)
      .set(auth(gestora))
      .set('content-type', 'application/octet-stream')
      .send(conteudo);
  const detalhe = async (importacao: string) => (await t.http().get(`/api/migracao/importacoes/${importacao}`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
  const esperar = async (importacao: string) => {
    for (let i = 0; i < 600; i++) {
      const x = (await t.http().get(`/api/migracao/importacoes/${importacao}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
      if (!x.processamento) return detalhe(importacao);
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error('O trabalho em segundo plano não terminou');
  };
  const importar = async (entidade: string, conteudo: Buffer, nome: string) => {
    const r = await enviar(entidade, conteudo, nome);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const p = await t.http().post(`/api/migracao/importacoes/${r.body.id}/previa`).set(auth(gestora)).send({ mapeamento: r.body.mapeamento });
    expect([200, 202], JSON.stringify(p.body)).toContain(p.status);
    const pv = p.status === 202 ? await esperar(r.body.id) : (p.body as DetalheMigracao);
    expect(pv.status, JSON.stringify(pv.erro)).toBe('PREVIA');
    const a = await t.http().post(`/api/migracao/importacoes/${r.body.id}/aplicar`).set(auth(gestora));
    expect([200, 202], JSON.stringify(a.body)).toContain(a.status);
    const ap = a.status === 202 ? await esperar(r.body.id) : (a.body as DetalheMigracao);
    expect(ap.status, JSON.stringify(ap.erro)).toBe('APLICADA');
    return ap;
  };
  const agendamento = async (codigo: string) =>
    (
      await db.query(
        `SELECT a.id, a.status::text AS status, a.seat, a.schedule_id, (SELECT count(*)::int FROM encounters e WHERE e.appointment_id = a.id) AS atendimentos
           FROM appointments a WHERE a.legacy_source = $1 AND a.legacy_code = $2`,
        [SISTEMA, codigo],
      )
    ).rows[0] as { id: string; status: string; seat: number | null; schedule_id: string; atendimentos: number };
  const ag = (codigo: string, pessoa: string, data: string, situacao: string): LinhaAg => ({
    codigo_agendamento: codigo,
    codigo_agenda: 'AG-1',
    codigo_paciente: pessoa,
    data: br(data),
    hora_inicio: '08:00',
    tipo: 'Primeira consulta',
    situacao,
    data_digitacao: `${br(somarDias(hoje, -2))} 08:00`,
  });

  it('o legado cancela depois da chegada no OmniSaúde e confirma depois do cancelamento no OmniSaúde: a reimportação passa por cima', async () => {
    const pessoas = [`P-001;Paciente Reimporta Um;10/01/1980;F;${cpf(1)};`, `P-002;Paciente Reimporta Dois;11/02/1981;M;${cpf(2)};`, `P-003;Paciente Reimporta Tres;12/03/1982;F;${cpf(3)};`];
    expect((await importar('PESSOAS', utf8(CAB_PESSOAS, pessoas), 'pessoas.csv')).resultado).toMatchObject({ novos: 3, recusados: 0 });
    const agendas = DIAS.map((dia) => `AG-1;U01;9000011;${CPF_MEDICA};PROF-01;Medica Verificacao;225125;Clinica medica (verificacao);Ativa;${br(somarDias(hoje, -30))};;${dia};08:00;12:00;30;;1;;`);
    expect((await importar('AGENDAS', utf8(CAB_AGENDAS, agendas), 'agendas.csv')).resultado).toMatchObject({ novos: 1, recusados: 0 });

    const primeira = [ag('R-001', 'P-001', hoje, 'Agendado'), ag('R-002', 'P-002', f1, 'Agendado')];
    expect((await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, primeira.map(linhaAg)), 'agendamentos-1.csv')).resultado).toMatchObject({ novos: 2, recusados: 0 });
    const r1 = await agendamento('R-001');
    const r2 = await agendamento('R-002');

    // No OmniSaúde: R-001 chega (ATENDIDO, com o atendimento aberto); R-002 é cancelado e a vaga vai para P-003.
    const chegada = await t.http().post(`/api/agenda/agendamentos/${r1.id}/chegada`).set(auth(recepcao)).send({});
    expect(chegada.status, JSON.stringify(chegada.body)).toBe(200);
    const cancelou = await t.http().post(`/api/agenda/agendamentos/${r2.id}/cancelar`).set(auth(recepcao)).send({ motivo: 'Paciente pediu pelo telefone', canal: 'TELEFONE' });
    expect(cancelou.status, JSON.stringify(cancelou.body)).toBe(200);
    const p3 = (await db.query("SELECT id FROM patients WHERE legacy_code = 'P-003'")).rows[0].id as string;
    const outra = await t
      .http()
      .post('/api/agenda/agendamentos')
      .set(auth(recepcao))
      .send({ agendaId: r2.schedule_id, pacienteId: p3, inicio: instanteLocal(f1, '08:00', fuso).toISOString(), tipo: 'PRIMEIRA_CONSULTA' });
    expect(outra.status, JSON.stringify(outra.body)).toBe(201);
    const antes = { r1: await agendamento('R-001'), r2: await agendamento('R-002') };
    expect([antes.r1.status, antes.r1.atendimentos, antes.r2.status]).toEqual(['ATENDIDO', 1, 'CANCELADO']);

    // No legado (durante a transição), R-001 foi cancelado e R-002 confirmado; a reimportação.
    const segunda = [ag('R-001', 'P-001', hoje, 'Cancelado'), ag('R-002', 'P-002', f1, 'Confirmado')];
    const reimportacao = await importar('AGENDAMENTOS', utf8(CAB_AGENDAMENTOS, segunda.map(linhaAg)), 'agendamentos-2.csv');
    const depois = { r1: await agendamento('R-001'), r2: await agendamento('R-002') };
    const ativosAs8 = Number(
      (await db.query("SELECT count(*) AS n FROM appointments WHERE schedule_id = $1 AND starts_at = $2 AND status IN ('AGENDADO', 'CONFIRMADO')", [r2.schedule_id, instanteLocal(f1, '08:00', fuso)])).rows[0].n,
    );
    const fatos = {
      resultado: reimportacao.resultado,
      r1: { antes: antes.r1.status, depois: depois.r1.status, atendimentosLigados: depois.r1.atendimentos },
      r2: { antes: antes.r2.status, depois: depois.r2.status },
      ativosNaVagaDe1: ativosAs8,
    };
    console.log('[e2v1-reimportacao]', JSON.stringify(fatos));
    // O esperado: o que o OmniSaúde gravou depois da importação (a chegada com o atendimento, o cancelamento) não volta atrás.
    expect(fatos.r1.depois, JSON.stringify(fatos)).toBe('ATENDIDO');
    expect(fatos.r2.depois, JSON.stringify(fatos)).toBe('CANCELADO');
    expect(fatos.ativosNaVagaDe1, JSON.stringify(fatos)).toBe(1);
  }, 120_000);
});
