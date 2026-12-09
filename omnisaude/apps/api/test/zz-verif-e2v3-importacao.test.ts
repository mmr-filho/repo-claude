import { demoFixtures } from '@omnisaude/database';
import { completeCpf, feriadoNacional, localDateString, somarDias, type DetalheMigracao } from '@omnisaude/shared';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { MigracaoService } from '../src/modules/migracao/migracao.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

const enabled = await pgAvailable();

/*
 * Verificação adversarial (e2v3): o AG08 (reagendamentos) do período importado do legado. Importa pela API uma pessoa,
 * uma agenda e uma remarcação do sistema anterior (o agendamento de origem "Remarcado", com a data e o motivo, e o
 * novo com o código de origem) e roda a consulta do AG08 pela origem que o AGENDA.md (seções 7 e 13) dá: os eventos
 * REMARCADO e REMANEJADO. Dados sintéticos: CPF com dígitos calculados, nomes inventados.
 */

const SAIDA = process.env.ZZ_E2V3_SAIDA ?? '';
const SISTEMA = 'ASSESSOR_PUBLICO';
const cpf = (n: number) => completeCpf(String(861_000_000 + n));
const staffCpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
const br = (d: string) => d.split('-').reverse().join('/');
const utf8 = (cabecalho: string, linhas: string[]) => Buffer.from(`﻿${[cabecalho, ...linhas].join('\r\n')}\r\n`, 'utf8');
const CAB_PESSOAS = 'codigo_legado;nome;data_nascimento;sexo;cpf;data_obito';
const CAB_AGENDAS =
  'codigo_agenda;unidade;unidade_cnes;cpf_profissional;codigo_profissional;nome_profissional;cbo;nome;situacao;vigencia_de;vigencia_ate;dia_semana;inicio;fim;duracao_min;fichas;vagas_por_horario;cotas;reservas';
const CAB_AGENDAMENTOS =
  'codigo_agendamento;codigo_agenda;codigo_paciente;data;hora_inicio;hora_fim;ficha;tipo;situacao;encaixe;observacao;prontuario;solicitante;solicitante_cnes;solicitante_nome;data_digitacao;usuario_cpf;usuario_nome;cancelado_em;motivo_cancelamento;remarcado_de';
const DIAS = ['Domingo', 'Segunda-feira', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const MOTIVO = 'Paciente pediu outra data (motivo do legado)';

// A consulta do AG08 (a mesma de consultas-ag.sql): $1 de, $2 até, $3 unidade realizadora ou nulo, $4 fuso.
const AG08 = `
SELECT u.name AS unidade_realizadora, coalesce(pr.social_name, pr.name) AS profissional, s.cbo AS especialidade,
       to_char((ev.at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'YYYY-MM-DD') AS data_reagendamento, coalesce(pa.social_name, pa.name) AS paciente,
       to_char((a.starts_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'YYYY-MM-DD HH24:MI') AS anterior,
       to_char((n.starts_at AT TIME ZONE 'UTC') AT TIME ZONE $4, 'YYYY-MM-DD HH24:MI') AS nova,
       ev.kind AS tipo, ev.reason AS motivo, ev.channel AS canal,
       CASE WHEN us.id IS NOT NULL THEN us.cpf || '-' || coalesce(us.social_name, us.name) ELSE ev.channel END AS usuario
  FROM appointment_events ev
  JOIN appointments a ON a.id = ev.appointment_id
  LEFT JOIN appointments n ON n.id = (ev.data ->> 'para')::uuid
  JOIN schedules s ON s.id = a.schedule_id
  JOIN units u ON u.id = a.unit_id
  JOIN users pr ON pr.id = s.professional_id
  JOIN patients pa ON pa.id = a.patient_id
  LEFT JOIN users us ON us.id = ev.user_id
 WHERE ev.kind IN ('REMARCADO', 'REMANEJADO') AND ((ev.at AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $1::date AND $2::date
   AND ($3::uuid IS NULL OR a.unit_id = $3::uuid)
 ORDER BY u.name, profissional, ev.at`;

describe.runIf(enabled)('verificação e2v3: o AG08 do período importado do legado', () => {
  let t: TestApp;
  let gestora = '';
  let db: Client;
  let fuso = '';
  let hoje = '';
  let ubs = '';
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const semFeriado = (x: string) => {
    let y = x;
    while (feriadoNacional(y)) y = somarDias(y, -1);
    return y;
  };

  beforeAll(async () => {
    t = await startTestApp('impremarc');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    fuso = (await t.app.get(TenantsService).resolve(t.slug)).timeZone;
    hoje = localDateString(new Date(), fuso);
    const url = new URL(TEST_PG);
    db = new Client({ connectionString: `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/tenant_db_${t.slug.replace(/-/g, '_')}` });
    await db.connect();
    ubs = (await db.query("SELECT id FROM units WHERE cnes = '9000011'")).rows[0].id;
  }, 180_000);
  afterAll(async () => {
    await MigracaoService.aguardarTrabalhos();
    await db?.end();
    await t?.close();
  });

  const esperar = async (importacao: string) => {
    for (let i = 0; i < 600; i++) {
      const x = (await t.http().get(`/api/migracao/importacoes/${importacao}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
      if (!x.processamento) return (await t.http().get(`/api/migracao/importacoes/${importacao}`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error('O trabalho em segundo plano não terminou');
  };
  const importar = async (entidade: string, linhas: string[], cabecalho: string) => {
    const r = await t.http().post(`/api/migracao/importacoes?entidade=${entidade}&nome=${entidade.toLowerCase()}.csv`).set(auth(gestora)).set('content-type', 'application/octet-stream').send(utf8(cabecalho, linhas));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const p = await t.http().post(`/api/migracao/importacoes/${r.body.id}/previa`).set(auth(gestora)).send({ mapeamento: r.body.mapeamento });
    expect([200, 202], JSON.stringify(p.body)).toContain(p.status);
    const previa = p.status === 202 ? await esperar(r.body.id) : (p.body as DetalheMigracao);
    expect(previa.status, JSON.stringify(previa.erro)).toBe('PREVIA');
    const a = await t.http().post(`/api/migracao/importacoes/${r.body.id}/aplicar`).set(auth(gestora));
    expect([200, 202], JSON.stringify(a.body)).toContain(a.status);
    const fim = a.status === 202 ? await esperar(r.body.id) : (a.body as DetalheMigracao);
    expect(fim.status, JSON.stringify(fim.erro)).toBe('APLICADA');
    return { previa, fim };
  };

  it('a remarcação importada não aparece no AG08 (sem o evento REMARCADO) e o motivo e a data do legado se perdem', async () => {
    const vig = somarDias(hoje, -60);
    const pA = semFeriado(somarDias(hoje, -10));
    const pB = semFeriado(somarDias(hoje, -5));
    const recepcao = staffCpf('recepcao');
    await importar('PESSOAS', [`P-101;Paciente Remarcada Verificacao;10/01/1980;F;${cpf(1)};`], CAB_PESSOAS);
    await importar(
      'AGENDAS',
      DIAS.map((dia) => `AG-R;U01;9000011;${staffCpf('medica')};PROF-01;Medica do Sistema Anterior;225125;Clinica medica (verificacao);Ativa;${br(vig)};;${dia};08:00;12:00;30;;1;;`),
      CAB_AGENDAS,
    );
    // A origem foi remarcada no legado (com a data e o motivo); a nova aponta para ela pelo código.
    const ags = await importar(
      'AGENDAMENTOS',
      [
        `R-001;AG-R;P-101;${br(pA)};09:00;;;Retorno;Remarcado;;;;;;;${br(somarDias(pA, -5))} 08:00;${recepcao};Recepcao do Sistema Anterior;${br(somarDias(pA, -2))} 10:00;${MOTIVO};`,
        `R-002;AG-R;P-101;${br(pB)};10:00;;;Retorno;Atendido;;;;;;;${br(somarDias(pA, -2))} 10:00;${recepcao};Recepcao do Sistema Anterior;;;R-001`,
      ],
      CAB_AGENDAMENTOS,
    );
    expect(ags.fim.resultado).toMatchObject({ novos: 2, recusados: 0 });
    expect(ags.fim.resultado!.extras).toMatchObject({ remarcacoesLigadas: 1 });

    const origem = (await db.query('SELECT id, status::text AS status, cancelled_at, cancel_reason, legacy_data FROM appointments WHERE legacy_source = $1 AND legacy_code = $2', [SISTEMA, 'R-001'])).rows[0];
    const nova = (await db.query('SELECT id, rescheduled_from_id FROM appointments WHERE legacy_source = $1 AND legacy_code = $2', [SISTEMA, 'R-002'])).rows[0];
    expect(origem.status).toBe('REMARCADO');
    expect(nova.rescheduled_from_id, 'a remarcação foi ligada pelo código de origem').toBe(origem.id);

    const ag08 = (await db.query(AG08, [somarDias(hoje, -90), hoje, ubs, fuso])).rows.filter((l) => l.paciente === 'Paciente Remarcada Verificacao');
    const eventos = (await db.query('SELECT kind, channel, reason, data FROM appointment_events WHERE appointment_id = ANY($1::uuid[]) ORDER BY at', [[origem.id, nova.id]])).rows;
    const comMotivo = Number(
      (
        await db.query(
          `SELECT (SELECT count(*) FROM appointments WHERE legacy_source = $1 AND (cancel_reason = $2 OR notes = $2 OR legacy_data::text LIKE '%' || $2 || '%'))
                + (SELECT count(*) FROM appointment_events e JOIN appointments a ON a.id = e.appointment_id WHERE a.legacy_source = $1 AND (e.reason = $2 OR e.data::text LIKE '%' || $2 || '%')) AS n`,
          [SISTEMA, MOTIVO],
        )
      ).rows[0].n,
    );
    if (SAIDA) {
      mkdirSync(SAIDA, { recursive: true });
      writeFileSync(`${SAIDA}/importacao-ag08.json`, JSON.stringify({ pA, pB, origem, nova, ag08, eventos, comMotivo, avisos: ags.previa.avisos }, null, 2));
    }
    expect.soft(ag08.length, 'o AG08 (eventos REMARCADO e REMANEJADO) do período importado não traz a remarcação do legado').toBe(1);
    expect
      .soft(
        eventos.map((e) => e.kind),
        'a importação não grava o evento REMARCADO na origem (a 0036 grava para os de antes)',
      )
      .toContain('REMARCADO');
    expect.soft(comMotivo, 'o motivo da linha remarcada (motivo_cancelamento) não ficou em lugar nenhum').toBeGreaterThan(0);
  });
});
