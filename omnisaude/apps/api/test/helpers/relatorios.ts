import { inflateSync } from 'node:zlib';
import { demoFixtures, type TenantClient } from '@omnisaude/database';
import { cnsFromBase, completeCpf, fromZonedParts, personNameKey, type Role } from '@omnisaude/shared';
import type { RequestContext } from '../../src/core/context';
import { TenantsService } from '../../src/core/database';
import type { TestApp } from '../harness';

/**
 * Dados sintéticos dos testes dos relatórios (nomes inventados; CPF e CNS gerados com dígitos válidos), em março e julho
 * de 2031, longe da carga de demonstração. As horas são de Brasília (America/Sao_Paulo, o fuso da instituição de teste).
 *
 * Março de 2031 (10 = segunda-feira a 14 = sexta-feira):
 *
 * | #  | unidade | agenda         | dia | hora  | paciente | tipo     | situação   | atendimento |
 * | -- | ------- | -------------- | --- | ----- | -------- | -------- | ---------- | ----------- |
 * | 1  | A       | Clínica manhã  | 10  | 08:00 | 1        | primeira | ATENDIDO   | encerrado   |
 * | 2  | A       | Clínica manhã  | 10  | 08:20 | 2        | retorno  | FALTOU     |             |
 * | 3  | A       | Clínica manhã  | 10  | 08:40 | 3        | primeira | AGENDADO   |             |
 * | 4  | A       | Clínica tarde  | 10  | 14:00 | 4        | primeira | CANCELADO  |             |
 * | 5  | A       | Clínica manhã  | 12  | 09:00 | 5        | retorno  | ATENDIDO   | encerrado   |
 * | 6  | A       | Clínica tarde  | 12  | 15:00 | 6        | primeira | CONFIRMADO |             |
 * | 7  | A       | Clínica manhã  | 14  | 22:00 | 1        | retorno  | ATENDIDO   | encerrado   |
 * | 8  | B       | Pediatria      | 10  | 10:00 | 2        | primeira | ATENDIDO   | encerrado   |
 * | 9  | B       | Pediatria      | 11  | 10:00 | 3        | retorno  | FALTOU     |             |
 * | 10 | B       | Pediatria      | 13  | 10:00 | 4        | primeira | AGENDADO   |             |
 *
 * Mais um atendimento sem agendamento na unidade A (dia 11, 09:30, encerrado), duas solicitações da regulação (A e B) e,
 * na unidade "Volume", 30.001 agendamentos em 01/07/2031 (os 250 primeiros no mesmo instante, um por pessoa).
 */

export const UNIDADE_A = 'UBS Teste Relatórios A';
export const UNIDADE_B = 'UBS Teste Relatórios B';
export const UNIDADE_VOLUME = 'UBS Teste Relatórios Volume';
export const LINHAS_VOLUME = 30_001;
export const EMPATADOS_VOLUME = 250;
export const FUSO = 'America/Sao_Paulo';

/** Instante UTC de uma data e hora de Brasília. */
export function deBrasilia(data: string, hora: string): Date {
  const [year, month, day] = data.split('-').map(Number) as [number, number, number];
  const [hour, minute] = hora.split(':').map(Number) as [number, number];
  return fromZonedParts({ year, month, day, hour, minute, second: 0 }, FUSO);
}

export interface PacienteTeste {
  id: string;
  nome: string;
  cpf: string;
  cns: string;
  codigo: string;
}

export interface DadosRelatorios {
  tenantId: string;
  db: TenantClient;
  unidades: { a: string; b: string; volume: string };
  profissionais: { alice: string; bento: string };
  agendas: { manha: string; tarde: string; pediatria: string; volume: string };
  pacientes: PacienteTeste[];
  usuarios: { recepcao: string; gestora: string; medica: string };
  agendamentos: string[];
}

const PACIENTES: { nome: string; social?: string; sexo: 'M' | 'F'; nascimento: string; cidade: string; telefone: string; fixo: string | null }[] = [
  { nome: 'Ana Zulmira Teste', sexo: 'F', nascimento: '1950-01-15', cidade: 'São Paulo', telefone: '11999990001', fixo: '1133330001' },
  { nome: 'Bruno Xisto Exemplo', sexo: 'M', nascimento: '1962-02-15', cidade: 'Guarulhos', telefone: '11999990002', fixo: null },
  { nome: 'Célia Ávila Modelo', social: 'Célia Social Modelo', sexo: 'F', nascimento: '1974-03-15', cidade: 'São Paulo', telefone: '11999990003', fixo: null },
  { nome: 'Davi Ômega Inventado', sexo: 'M', nascimento: '1986-04-15', cidade: 'Osasco', telefone: '11999990004', fixo: null },
  { nome: 'Érica Úrsula Ficção', sexo: 'F', nascimento: '1998-05-15', cidade: 'São Paulo', telefone: '11999990005', fixo: null },
  // Começa como fórmula de planilha e tem ";" e aspas: o CSV e o XLSX não podem deixar virar fórmula nem quebrar a coluna.
  { nome: '=Soma "Fictícia"; Júnior', sexo: 'M', nascimento: '2010-06-15', cidade: 'Santo André', telefone: '11999990006', fixo: null },
];

/** Agendamentos de março (a tabela do comentário acima). */
const MARCO: { agenda: 'manha' | 'tarde' | 'pediatria'; dia: string; hora: string; paciente: number; tipo: 'PRIMEIRA_CONSULTA' | 'RETORNO'; situacao: string; encerrado: boolean }[] = [
  { agenda: 'manha', dia: '2031-03-10', hora: '08:00', paciente: 0, tipo: 'PRIMEIRA_CONSULTA', situacao: 'ATENDIDO', encerrado: true },
  { agenda: 'manha', dia: '2031-03-10', hora: '08:20', paciente: 1, tipo: 'RETORNO', situacao: 'FALTOU', encerrado: false },
  { agenda: 'manha', dia: '2031-03-10', hora: '08:40', paciente: 2, tipo: 'PRIMEIRA_CONSULTA', situacao: 'AGENDADO', encerrado: false },
  { agenda: 'tarde', dia: '2031-03-10', hora: '14:00', paciente: 3, tipo: 'PRIMEIRA_CONSULTA', situacao: 'CANCELADO', encerrado: false },
  { agenda: 'manha', dia: '2031-03-12', hora: '09:00', paciente: 4, tipo: 'RETORNO', situacao: 'ATENDIDO', encerrado: true },
  { agenda: 'tarde', dia: '2031-03-12', hora: '15:00', paciente: 5, tipo: 'PRIMEIRA_CONSULTA', situacao: 'CONFIRMADO', encerrado: false },
  { agenda: 'manha', dia: '2031-03-14', hora: '22:00', paciente: 0, tipo: 'RETORNO', situacao: 'ATENDIDO', encerrado: true },
  { agenda: 'pediatria', dia: '2031-03-10', hora: '10:00', paciente: 1, tipo: 'PRIMEIRA_CONSULTA', situacao: 'ATENDIDO', encerrado: true },
  { agenda: 'pediatria', dia: '2031-03-11', hora: '10:00', paciente: 2, tipo: 'RETORNO', situacao: 'FALTOU', encerrado: false },
  { agenda: 'pediatria', dia: '2031-03-13', hora: '10:00', paciente: 3, tipo: 'PRIMEIRA_CONSULTA', situacao: 'AGENDADO', encerrado: false },
];

export const idDoDemo = async (db: TenantClient, key: string) => {
  const staff = demoFixtures.STAFF.find((s) => s.key === key)!;
  return (await db.user.findUniqueOrThrow({ where: { cpf: staff.cpf }, select: { id: true } })).id;
};

export async function bancoDoTeste(t: TestApp): Promise<{ tenantId: string; db: TenantClient }> {
  const tenants = t.app.get(TenantsService);
  const tenant = await tenants.resolve(t.slug);
  return { tenantId: tenant.id, db: await tenants.client(tenant.id) };
}

/** Grava os dados sintéticos (uma vez por arquivo de teste, antes dos logins nas unidades de teste). */
export async function criarDados(t: TestApp, opcoes: { volume?: boolean } = {}): Promise<DadosRelatorios> {
  const { tenantId, db } = await bancoDoTeste(t);
  const recepcao = await idDoDemo(db, 'recepcao');
  const gestora = await idDoDemo(db, 'gestora');
  const medica = await idDoDemo(db, 'medica');

  const unidade = (cnes: string, name: string) => db.unit.create({ data: { cnes, name, type: 'UBS', ibgeCode: '3550308' }, select: { id: true } });
  const a = (await unidade('9990011', UNIDADE_A)).id;
  const b = (await unidade('9990028', UNIDADE_B)).id;
  const volume = (await unidade('9990036', UNIDADE_VOLUME)).id;

  const profissional = (cpf: string, name: string) => db.user.create({ data: { cpf: completeCpf(cpf), name, passwordHash: 'x' }, select: { id: true } });
  const alice = (await profissional('900000101', 'Alice Teste Relatório')).id;
  const bento = (await profissional('900000102', 'Bento Teste Relatório')).id;

  await db.userAssignment.createMany({
    data: [
      { userId: alice, unitId: a, role: 'MEDICO', cbo: '225125' },
      { userId: bento, unitId: b, role: 'MEDICO', cbo: '225124' },
      { userId: recepcao, unitId: a, role: 'RECEPCAO', cbo: '422105' },
      { userId: recepcao, unitId: b, role: 'RECEPCAO', cbo: '422105' },
      { userId: gestora, unitId: a, role: 'GESTOR', cbo: '131205' },
      { userId: medica, unitId: a, role: 'MEDICO', cbo: '225125' },
    ],
  });

  const agenda = (unitId: string, professionalId: string, name: string, cbo: string) => db.schedule.create({ data: { unitId, professionalId, name, cbo }, select: { id: true } });
  const manha = (await agenda(a, alice, 'Clínica geral manhã', '225125')).id;
  const tarde = (await agenda(a, alice, 'Clínica geral tarde', '225125')).id;
  const pediatria = (await agenda(b, bento, 'Pediatria', '225124')).id;
  const agendaVolume = (await agenda(volume, alice, 'Mutirão', '225125')).id;
  // Segunda a sexta: manhã 08:00-12:00 (4 primeiras + 2 retornos) na de manhã; 13:00-17:00 (3 + 1) na de tarde e na pediatria.
  await db.scheduleRule.createMany({
    data: [
      ...[1, 2, 3, 4, 5].map((weekday) => ({ scheduleId: manha, weekday, startTime: '08:00', endTime: '12:00', firstVisitQuota: 4, returnQuota: 2 })),
      ...[1, 2, 3, 4, 5].flatMap((weekday) => [tarde, pediatria].map((scheduleId) => ({ scheduleId, weekday, startTime: '13:00', endTime: '17:00', firstVisitQuota: 3, returnQuota: 1 }))),
    ],
  });

  const pacientes: PacienteTeste[] = [];
  for (const [i, p] of PACIENTES.entries()) {
    const cpf = completeCpf(String(910000001 + i));
    const cns = cnsFromBase(String(29100000101 + i));
    const codigo = `T${String(i + 1).padStart(4, '0')}`;
    const criado = await db.patient.create({
      data: {
        name: p.nome,
        nameKey: personNameKey(p.nome),
        socialName: p.social ?? null,
        socialNameKey: p.social ? personNameKey(p.social) : null,
        birthDate: new Date(`${p.nascimento}T00:00:00Z`),
        sex: p.sexo,
        cpf,
        cns,
        city: p.cidade,
        uf: 'SP',
        phone: p.telefone,
        landlinePhone: p.fixo,
        legacySource: 'TESTE',
        legacyCode: codigo,
      },
      select: { id: true },
    });
    pacientes.push({ id: criado.id, nome: p.social ?? p.nome, cpf, cns, codigo });
  }

  const agendas = { manha, tarde, pediatria, volume: agendaVolume };
  const unidadeDaAgenda = { manha: a, tarde: a, pediatria: b };
  const profissionalDaAgenda = { manha: alice, tarde: alice, pediatria: bento };
  const agendamentos: string[] = [];
  for (const x of MARCO) {
    const inicio = deBrasilia(x.dia, x.hora);
    const ag = await db.appointment.create({
      data: {
        scheduleId: agendas[x.agenda],
        unitId: unidadeDaAgenda[x.agenda],
        patientId: pacientes[x.paciente]!.id,
        professionalId: profissionalDaAgenda[x.agenda],
        startsAt: inicio,
        endsAt: new Date(inicio.getTime() + 20 * 60_000),
        kind: x.tipo,
        status: x.situacao as 'AGENDADO',
        createdBy: recepcao,
        createdAt: deBrasilia('2031-03-01', '09:00'),
      },
      select: { id: true },
    });
    agendamentos.push(ag.id);
    if (x.encerrado)
      await db.encounter.create({
        data: {
          unitId: unidadeDaAgenda[x.agenda],
          patientId: pacientes[x.paciente]!.id,
          kind: 'AMBULATORIAL',
          status: 'ENCERRADO',
          appointmentId: ag.id,
          responsibleId: profissionalDaAgenda[x.agenda],
          startedAt: new Date(inicio.getTime() + 5 * 60_000),
          endedAt: new Date(inicio.getTime() + 25 * 60_000),
          createdBy: recepcao,
        },
      });
  }
  // Atendimento sem agendamento (a conferência mostra como "Atendimento sem agendamento").
  await db.encounter.create({
    data: {
      unitId: a,
      patientId: pacientes[3]!.id,
      kind: 'AMBULATORIAL',
      status: 'ENCERRADO',
      responsibleId: alice,
      startedAt: deBrasilia('2031-03-11', '09:30'),
      endedAt: deBrasilia('2031-03-11', '09:50'),
      createdBy: recepcao,
    },
  });

  await db.regulationRequest.createMany({
    data: [
      {
        protocol: 'TESTE-REL-0001',
        kind: 'CONSULTA',
        specialty: 'Cardiologia',
        procedureCode: '0301010072',
        procedureName: 'Consulta médica em atenção especializada',
        patientId: pacientes[1]!.id,
        unitId: a,
        requesterId: alice,
        requesterCbo: '225125',
        priority: 'AMARELA',
        requestedPriority: 'VERDE',
        clinicalSummary: 'Resumo inventado para o teste.',
        status: 'AGENDADA',
        createdAt: deBrasilia('2031-03-03', '10:00'),
      },
      {
        protocol: 'TESTE-REL-0002',
        kind: 'EXAME',
        specialty: 'Pediatria',
        procedureCode: '0205020046',
        procedureName: 'Ultrassonografia de abdome total',
        patientId: pacientes[2]!.id,
        unitId: b,
        requesterId: bento,
        requesterCbo: '225124',
        priority: 'VERDE',
        requestedPriority: 'VERDE',
        clinicalSummary: 'Resumo inventado para o teste.',
        status: 'PENDENTE',
        createdAt: deBrasilia('2031-03-04', '11:00'),
      },
    ],
  });

  if (opcoes.volume) {
    // 250 pessoas sintéticas (sem documento) e 30.001 agendamentos num dia: os 250 primeiros no mesmo instante.
    await db.$executeRawUnsafe(
      `INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at, legacy_source, legacy_code)
       SELECT gen_random_uuid(), 'Pessoa Sintética ' || lpad(g::text, 4, '0'), 'PESSOA SINTETICA ' || lpad(g::text, 4, '0'), date '1990-01-01' + g, 'F', now(), 'VOLUME', 'V' || lpad(g::text, 4, '0')
       FROM generate_series(1, ${EMPATADOS_VOLUME}) g`,
    );
    await db.$executeRawUnsafe(
      `INSERT INTO appointments (id, schedule_id, unit_id, patient_id, professional_id, starts_at, ends_at, kind, status, created_by, created_at)
       SELECT gen_random_uuid(), $1::uuid, $2::uuid, p.id, $3::uuid,
              CASE WHEN g < ${EMPATADOS_VOLUME} THEN timestamp '2031-07-01 12:00' ELSE timestamp '2031-07-01 12:30' + g * interval '1 second' END,
              timestamp '2031-07-01 20:00', 'PRIMEIRA_CONSULTA', 'AGENDADO', $4::uuid, timestamp '2031-06-01 12:00'
       FROM generate_series(0, ${LINHAS_VOLUME - 1}) g
       JOIN (SELECT id, row_number() OVER (ORDER BY legacy_code) - 1 AS n FROM patients WHERE legacy_source = 'VOLUME') p ON p.n = g % ${EMPATADOS_VOLUME}`,
      agendaVolume,
      volume,
      alice,
      recepcao,
    );
  }

  return {
    tenantId,
    db,
    unidades: { a, b, volume },
    profissionais: { alice, bento },
    agendas,
    pacientes,
    usuarios: { recepcao, gestora, medica },
    agendamentos,
  };
}

/** Contexto de um papel para chamar o serviço direto (a matriz de permissões por papel). */
export async function contextoDoPapel(t: TestApp, dados: DadosRelatorios, role: Role, unitId: string, userId: string): Promise<RequestContext> {
  const tenants = t.app.get(TenantsService);
  const tenant = await tenants.resolve(t.slug);
  return {
    session: { tenantId: tenant.id, tenantSlug: tenant.slug, userId, unitId, role, mfa: false },
    tenant,
    db: dados.db,
    ip: '127.0.0.1',
    cbo: '',
  };
}

/** Texto dos fluxos de um PDF do pdf-lib (Helvetica: o texto vai em hexadecimal, WinAnsi). */
export function textoDoPdf(pdf: Buffer): string {
  const bin = pdf.toString('latin1');
  const partes: string[] = [];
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
    for (const t of conteudo.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) partes.push(Buffer.from(t[1]!, 'hex').toString('latin1'));
    for (const t of conteudo.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)) partes.push(t[1]!);
  }
  return partes.join('\n');
}

/** As linhas de um CSV com ";" (aspas dobradas dentro do campo entre aspas), sem o BOM. */
export function lerCsv(texto: string): string[][] {
  const s = texto.replace(/^﻿/, '');
  const linhas: string[][] = [];
  let linha: string[] = [];
  let campo = '';
  let aspas = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (aspas) {
      if (c === '"' && s[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ';') {
      linha.push(campo);
      campo = '';
    } else if (c === '\r' && s[i + 1] === '\n') {
      linha.push(campo);
      linhas.push(linha);
      linha = [];
      campo = '';
      i++;
    } else campo += c;
  }
  if (campo || linha.length) linhas.push([...linha, campo]);
  return linhas;
}

/** Corpo binário da resposta (supertest). */
export const binario = (res: { on: (e: string, f: (c?: Buffer) => void) => void }, cb: (err: Error | null, body: Buffer) => void) => {
  const partes: Buffer[] = [];
  res.on('data', (c?: Buffer) => partes.push(c!));
  res.on('end', () => cb(null, Buffer.concat(partes)));
};
