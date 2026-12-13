import { inflateSync } from 'node:zlib';
import { demoFixtures, type TenantClient, type TenantPrisma } from '@omnisaude/database';
import { cnsFromBase, completeCpf, fromZonedParts, personNameKey, type Role } from '@omnisaude/shared';
import type { RequestContext } from '../../src/core/context';
import { TenantsService } from '../../src/core/database';
import type { TestApp } from '../harness';

/**
 * Dados sintéticos dos testes dos relatórios (nomes inventados; CPF e CNS gerados com dígitos válidos), em março e julho
 * de 2031, longe da carga de demonstração, no modelo da agenda da 0036 (a linha do dia, a posição, a unidade solicitante,
 * o canal e o histórico). As horas são de Brasília (America/Sao_Paulo, o fuso da instituição de teste).
 *
 * Unidades: A (código do sistema anterior 0101), B (sem código: vale o CNES), Volume e a externa E (só solicita).
 * Agendas (código): manhã 9001 e tarde 10001 na A (Alice, código do sistema anterior 7001), pediatria 10002 na B
 * (Bento, sem código) e mutirão 10003 na Volume. Os códigos dos agendamentos estão na tabela (o importado guarda o do
 * sistema anterior, 55501: a ordem pelo código é numérica).
 *
 * Março de 2031, semana de 10 (segunda-feira) a 14 (sexta-feira):
 *
 * | #  | código | unidade | agenda         | dia | hora  | paciente | tipo     | situação   | solicitante | canal      | atendimento |
 * | -- | ------ | ------- | -------------- | --- | ----- | -------- | -------- | ---------- | ----------- | ---------- | ----------- |
 * | 1  | 100001 | A       | Clínica manhã  | 10  | 08:00 | 1        | primeira | ATENDIDO   | B           | recepção   | encerrado   |
 * | 2  | 100002 | A       | Clínica manhã  | 10  | 08:20 | 2        | retorno  | FALTOU     | A           | recepção   |             |
 * | 3  | 100003 | A       | Clínica manhã  | 10  | 08:40 | 3        | primeira | AGENDADO   | A           | telefone   |             |
 * | 4  | 100004 | A       | Clínica tarde  | 10  | 14:00 | 4        | primeira | CANCELADO  | A           | recepção   |             |
 * | 5  | 100005 | A       | Clínica manhã  | 12  | 09:00 | 5        | retorno  | ATENDIDO   | A           | recepção   | encerrado   |
 * | 6  | 100006 | A       | Clínica tarde  | 12  | 15:00 | 6        | primeira | CONFIRMADO | A           | WhatsApp   |             |
 * | 7  | 100007 | A       | Clínica manhã  | 14  | 22:00 | 1        | retorno  | ATENDIDO   | A           | recepção   | encerrado   |
 * | 8  | 100008 | B       | Pediatria      | 10  | 10:00 | 2        | primeira | ATENDIDO   | E (externa) | regulação  | encerrado   |
 * | 9  | 100009 | B       | Pediatria      | 11  | 10:00 | 3        | retorno  | FALTOU     | B           | recepção   |             |
 * | 10 | 55501  | B       | Pediatria      | 13  | 10:00 | 4        | primeira | AGENDADO   | B           | importação |             |
 *
 * As linhas do dia (schedule_days) da semana: manhã 6 vagas, tarde e pediatria 4; a manhã do dia 13 fechada por bloqueio
 * (o motivo digitado vai junto na descrição) e a pediatria do dia 12 por feriado; a pediatria do dia 10 reserva 1 vaga
 * para a externa E e 2 para a B; a do dia 13 veio do sistema anterior. Mais um atendimento sem agendamento na A (dia 11,
 * 09:30, encerrado), duas solicitações da regulação (A e B) e os prontuários da pessoa 1 (dois na A: vale o mais antigo,
 * 000123; um na B) e da pessoa 2 (só na B). Todo atendimento encerrado tem o registro assinado: é realizado (o
 * "executado" dos relatórios).
 *
 * Semana de 17 a 21 (remarcações, encaixe e o restante negativo):
 *
 * | linha    | código | agenda    | dia | hora  | paciente | situação  | o quê                                                        |
 * | -------- | ------ | --------- | --- | ----- | -------- | --------- | ------------------------------------------------------------ |
 * | r0       | 100011 | manhã     | 17  | 09:00 | 5        | REMARCADO | remarcado (evento REMARCADO em 05/03 10:00, recepção, A)      |
 * | r1       | 100012 | manhã     | 19  | 09:00 | 5        | AGENDADO  | o novo do r0                                                 |
 * | encaixe  | 100013 | manhã     | 19  | 09:00 | 2        | AGENDADO  | encaixe (não ocupa vaga)                                     |
 * | r2       | 100014 | pediatria | 18  | 10:00 | 6        | REMARCADO | remanejado em lote (evento REMANEJADO em 06/03 14:00, gestão) |
 * | r3       | 100015 | pediatria | 20  | 10:00 | 6        | AGENDADO  | o novo do r2                                                 |
 * | fechado  | 100016 | manhã     | 21  | 08:00 | 3        | AGENDADO  | tipo de vaga da instituição; o dia fechou depois (restante -1) |
 *
 * Na A, no dia 19, mais três atendimentos sem agendamento: um odontológico e uma urgência (entram no "Sem Agenda", de
 * todo tipo) e um ambulatorial cancelado (não entra em nada). Na unidade "Volume", 30.001 agendamentos em 01/07/2031 (os
 * 250 primeiros no mesmo instante, um por pessoa).
 */

export const UNIDADE_A = 'UBS Teste Relatórios A';
export const UNIDADE_B = 'UBS Teste Relatórios B';
export const UNIDADE_VOLUME = 'UBS Teste Relatórios Volume';
export const UNIDADE_EXTERNA = 'UBS Externa Teste';
export const LINHAS_VOLUME = 30_001;
export const EMPATADOS_VOLUME = 250;
export const FUSO = 'America/Sao_Paulo';
/** Códigos de exibição (a unidade A e a Alice vieram do sistema anterior; as agendas e os agendamentos, do sequencial). */
export const CODIGOS = {
  unidadeA: '0101',
  alice: '7001',
  agendas: { manha: 9001, tarde: 10001, pediatria: 10002, volume: 10003 },
  marco: [100001, 100002, 100003, 100004, 100005, 100006, 100007, 100008, 100009, 55501],
  semana: { r0: 100011, r1: 100012, encaixe: 100013, r2: 100014, r3: 100015, fechado: 100016 },
} as const;
/** Quem marcou o agendamento importado (o usuário do sistema anterior, sem cadastro no OmniSaúde). */
export const USUARIO_ANTIGO = { nome: 'Usuária Antiga Teste', cpf: completeCpf('900000199') };
export const TIPO_DA_INSTITUICAO = { code: 'GRUPO_TESTE', label: 'Grupo de teste' };

/** Instante UTC de uma data e hora de Brasília. */
export function deBrasilia(data: string, hora: string): Date {
  const [year, month, day] = data.split('-').map(Number) as [number, number, number];
  const [hour, minute] = hora.split(':').map(Number) as [number, number];
  return fromZonedParts({ year, month, day, hour, minute, second: 0 }, FUSO);
}

/** A data civil (coluna date) de um dia. */
const dia = (data: string) => new Date(`${data}T00:00:00Z`);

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
  unidades: { a: string; b: string; volume: string; externa: string };
  profissionais: { alice: string; bento: string };
  agendas: { manha: string; tarde: string; pediatria: string; volume: string };
  pacientes: PacienteTeste[];
  usuarios: { recepcao: string; gestora: string; medica: string };
  /** Os 10 agendamentos de março, na ordem da tabela. */
  agendamentos: string[];
  semana: { r0: string; r1: string; encaixe: string; r2: string; r3: string; fechado: string };
  /** O lote do remanejamento (r2 para r3). */
  lote: string;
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

type Agenda = 'manha' | 'tarde' | 'pediatria';
type Solicitante = 'a' | 'b' | 'externa';
type Canal = 'RECEPCAO' | 'TELEFONE' | 'WHATSAPP' | 'REGULACAO' | 'IMPORTACAO';

/** Agendamentos de março (a primeira tabela do comentário acima). */
const MARCO: { agenda: Agenda; dia: string; hora: string; paciente: number; tipo: 'PRIMEIRA_CONSULTA' | 'RETORNO'; situacao: string; solicitante: Solicitante; canal: Canal; encerrado: boolean }[] = [
  { agenda: 'manha', dia: '2031-03-10', hora: '08:00', paciente: 0, tipo: 'PRIMEIRA_CONSULTA', situacao: 'ATENDIDO', solicitante: 'b', canal: 'RECEPCAO', encerrado: true },
  { agenda: 'manha', dia: '2031-03-10', hora: '08:20', paciente: 1, tipo: 'RETORNO', situacao: 'FALTOU', solicitante: 'a', canal: 'RECEPCAO', encerrado: false },
  { agenda: 'manha', dia: '2031-03-10', hora: '08:40', paciente: 2, tipo: 'PRIMEIRA_CONSULTA', situacao: 'AGENDADO', solicitante: 'a', canal: 'TELEFONE', encerrado: false },
  { agenda: 'tarde', dia: '2031-03-10', hora: '14:00', paciente: 3, tipo: 'PRIMEIRA_CONSULTA', situacao: 'CANCELADO', solicitante: 'a', canal: 'RECEPCAO', encerrado: false },
  { agenda: 'manha', dia: '2031-03-12', hora: '09:00', paciente: 4, tipo: 'RETORNO', situacao: 'ATENDIDO', solicitante: 'a', canal: 'RECEPCAO', encerrado: true },
  { agenda: 'tarde', dia: '2031-03-12', hora: '15:00', paciente: 5, tipo: 'PRIMEIRA_CONSULTA', situacao: 'CONFIRMADO', solicitante: 'a', canal: 'WHATSAPP', encerrado: false },
  { agenda: 'manha', dia: '2031-03-14', hora: '22:00', paciente: 0, tipo: 'RETORNO', situacao: 'ATENDIDO', solicitante: 'a', canal: 'RECEPCAO', encerrado: true },
  { agenda: 'pediatria', dia: '2031-03-10', hora: '10:00', paciente: 1, tipo: 'PRIMEIRA_CONSULTA', situacao: 'ATENDIDO', solicitante: 'externa', canal: 'REGULACAO', encerrado: true },
  { agenda: 'pediatria', dia: '2031-03-11', hora: '10:00', paciente: 2, tipo: 'RETORNO', situacao: 'FALTOU', solicitante: 'b', canal: 'RECEPCAO', encerrado: false },
  { agenda: 'pediatria', dia: '2031-03-13', hora: '10:00', paciente: 3, tipo: 'PRIMEIRA_CONSULTA', situacao: 'AGENDADO', solicitante: 'b', canal: 'IMPORTACAO', encerrado: false },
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

  const unidade = (cnes: string, name: string, extra: { legacySource?: string; legacyCode?: string; external?: boolean } = {}) =>
    db.unit.create({ data: { cnes, name, type: 'UBS', ibgeCode: '3550308', ...extra }, select: { id: true } });
  const a = (await unidade('9990011', UNIDADE_A, { legacySource: 'TESTE', legacyCode: CODIGOS.unidadeA })).id;
  const b = (await unidade('9990028', UNIDADE_B)).id;
  const volume = (await unidade('9990036', UNIDADE_VOLUME)).id;
  const externa = (await unidade('9990044', UNIDADE_EXTERNA, { external: true })).id;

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

  // O código da Alice no sistema anterior, como a importação das agendas grava (o vínculo mais antigo vale).
  const importacao = await db.legacyImport.create({
    data: { entity: 'AGENDAS', source: 'TESTE', status: 'DESCARTADA', fileName: 'agendas-teste.csv', fileFormat: 'CSV', sha256: '0'.repeat(64), sizeBytes: 1, structure: {}, createdBy: gestora },
    select: { id: true },
  });
  for (const [legacyCode, criado] of [
    [CODIGOS.alice, '2031-01-05'],
    ['7999', '2031-02-05'],
  ] as const)
    await db.legacyLink.create({
      data: {
        entity: 'PROFISSIONAL',
        source: 'TESTE',
        legacyCode,
        targetId: alice,
        contentHash: legacyCode.padStart(64, '0'),
        data: {},
        origin: 'EXISTENTE',
        firstImportId: importacao.id,
        lastImportId: importacao.id,
        createdAt: dia(criado),
        updatedAt: dia(criado),
      },
    });

  const agenda = (code: number, unitId: string, professionalId: string, name: string, cbo: string) => db.schedule.create({ data: { code, unitId, professionalId, name, cbo }, select: { id: true } });
  const manha = (await agenda(CODIGOS.agendas.manha, a, alice, 'Clínica geral manhã', '225125')).id;
  const tarde = (await agenda(CODIGOS.agendas.tarde, a, alice, 'Clínica geral tarde', '225125')).id;
  const pediatria = (await agenda(CODIGOS.agendas.pediatria, b, bento, 'Pediatria', '225124')).id;
  const agendaVolume = (await agenda(CODIGOS.agendas.volume, volume, alice, 'Mutirão', '225125')).id;
  const agendas = { manha, tarde, pediatria, volume: agendaVolume };
  const unidades = { a, b, volume, externa };

  // As linhas do dia: segunda a sexta nas duas semanas (manhã 6 vagas; tarde e pediatria 4).
  const linhaDoDia = async (agendaId: string, data: string, vagas: number, extra: { fechadas?: number; motivo?: string; origem?: string; reservas?: [string, number][] } = {}) => {
    const fechadas = extra.fechadas ?? 0;
    const d = await db.scheduleDay.create({
      data: { scheduleId: agendaId, date: dia(data), capacity: vagas, blocked: fechadas, offered: vagas - fechadas, closedReason: extra.motivo ?? null, source: extra.origem ?? 'GRADE' },
      select: { id: true },
    });
    if (extra.reservas?.length) await db.scheduleDayRequester.createMany({ data: extra.reservas.map(([requestingUnitId, quota]) => ({ dayId: d.id, requestingUnitId, quota })) });
  };
  for (const data of ['2031-03-10', '2031-03-11', '2031-03-12', '2031-03-13', '2031-03-14']) {
    await linhaDoDia(manha, data, 6, data === '2031-03-13' ? { fechadas: 6, motivo: 'Bloqueio: Reunião de equipe' } : {});
    await linhaDoDia(tarde, data, 4);
    await linhaDoDia(
      pediatria,
      data,
      4,
      data === '2031-03-12'
        ? { fechadas: 4, motivo: 'Aniversário da cidade (teste)' }
        : data === '2031-03-10'
          ? {
              reservas: [
                [externa, 1],
                [b, 2],
              ],
            }
          : data === '2031-03-13'
            ? { origem: 'LEGADO' }
            : {},
    );
  }
  await linhaDoDia(manha, '2031-03-17', 6);
  await linhaDoDia(manha, '2031-03-19', 6);
  await linhaDoDia(manha, '2031-03-21', 6, { fechadas: 6, motivo: 'Férias: Descanso programado' });
  await linhaDoDia(pediatria, '2031-03-18', 4);
  await linhaDoDia(pediatria, '2031-03-20', 4);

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
  // Prontuários: a pessoa 1 tem dois na A (unificação de cadastros: vale o mais antigo) e um na B; a pessoa 2, só na B.
  await db.patientRecord.createMany({
    data: [
      { patientId: pacientes[0]!.id, unitId: a, number: '000999', source: 'OMNISAUDE', createdAt: dia('2031-02-01') },
      { patientId: pacientes[0]!.id, unitId: a, number: '000123', source: 'TESTE', createdAt: dia('2031-01-01') },
      { patientId: pacientes[0]!.id, unitId: b, number: 'B-1', source: 'OMNISAUDE', createdAt: dia('2031-01-01') },
      { patientId: pacientes[1]!.id, unitId: b, number: '777', source: 'OMNISAUDE', createdAt: dia('2031-01-01') },
    ],
  });
  await db.slotType.create({ data: { code: TIPO_DA_INSTITUICAO.code, label: TIPO_DA_INSTITUICAO.label, createdBy: gestora } });

  const unidadeDaAgenda = { manha: a, tarde: a, pediatria: b };
  const profissionalDaAgenda = { manha: alice, tarde: alice, pediatria: bento };
  const marcar = async (x: {
    codigo: number;
    agenda: Agenda;
    dia: string;
    hora: string;
    paciente: number;
    tipo: string;
    situacao: string;
    solicitante: Solicitante;
    canal: Canal;
    criadoEm?: string;
    extra?: Partial<TenantPrisma.AppointmentUncheckedCreateInput>;
  }) => {
    const inicio = deBrasilia(x.dia, x.hora);
    const cidadao = x.canal === 'WHATSAPP' || x.canal === 'IMPORTACAO';
    const ag = await db.appointment.create({
      data: {
        code: x.codigo,
        scheduleId: agendas[x.agenda],
        unitId: unidadeDaAgenda[x.agenda],
        requestingUnitId: unidades[x.solicitante],
        patientId: pacientes[x.paciente]!.id,
        professionalId: profissionalDaAgenda[x.agenda],
        date: dia(x.dia),
        startsAt: inicio,
        endsAt: new Date(inicio.getTime() + 20 * 60_000),
        seat: 1,
        kind: x.tipo,
        status: x.situacao as 'AGENDADO',
        channel: x.canal,
        createdBy: cidadao ? null : recepcao,
        createdAt: deBrasilia(x.criadoEm ?? '2031-03-01', '09:00'),
        ...x.extra,
      },
      select: { id: true },
    });
    return ag.id;
  };
  const cboDe: Record<string, string> = { [alice]: '225125', [bento]: '225124' };
  const atendimento = async (
    unitId: string,
    patient: number,
    responsibleId: string,
    inicio: Date,
    extra: { appointmentId?: string; kind?: 'AMBULATORIAL' | 'URGENCIA' | 'ODONTOLOGICO'; status?: 'ENCERRADO' | 'CANCELADO' } = {},
  ) => {
    const fim = new Date(inicio.getTime() + 20 * 60_000);
    const e = await db.encounter.create({
      data: {
        unitId,
        patientId: pacientes[patient]!.id,
        kind: extra.kind ?? 'AMBULATORIAL',
        status: extra.status ?? 'ENCERRADO',
        appointmentId: extra.appointmentId ?? null,
        responsibleId,
        startedAt: inicio,
        endedAt: fim,
        createdBy: recepcao,
        // O cancelado leva quando, quem e o motivo (CHECK encounters_cancelamento da 0038).
        ...(extra.status === 'CANCELADO' ? { cancelledAt: new Date(inicio.getTime() + 5 * 60_000), cancelledBy: recepcao, cancelReason: 'Aberto por engano' } : {}),
      },
      select: { id: true },
    });
    // O encerrado leva o registro assinado: o banco marca o realizado (realized_at, gatilhos da 0038), o "executado".
    if (extra.status !== 'CANCELADO')
      await db.clinicalNote.create({ data: { encounterId: e.id, authorId: responsibleId, role: 'MEDICO', cbo: cboDe[responsibleId] ?? '225125', kind: 'SOAP', status: 'ASSINADO', signedAt: fim } });
    return e;
  };

  const agendamentos: string[] = [];
  for (const [i, x] of MARCO.entries()) {
    const inicio = deBrasilia(x.dia, x.hora);
    const extra: Partial<TenantPrisma.AppointmentUncheckedCreateInput> = {};
    if (x.encerrado) Object.assign(extra, { arrivedAt: new Date(inicio.getTime() - 10 * 60_000), arrivedBy: recepcao });
    if (x.situacao === 'FALTOU') Object.assign(extra, { noShowAt: deBrasilia(x.dia, '18:00'), noShowBy: recepcao });
    if (x.situacao === 'CANCELADO') Object.assign(extra, { cancelledAt: deBrasilia('2031-03-05', '10:00'), cancelledBy: recepcao, cancelChannel: 'TELEFONE', cancelReason: 'Pessoa pediu para desmarcar' });
    if (x.situacao === 'CONFIRMADO') Object.assign(extra, { confirmedAt: deBrasilia('2031-03-11', '10:00'), confirmedBy: recepcao, confirmationChannel: 'TELEFONE' });
    if (x.canal === 'IMPORTACAO') Object.assign(extra, { legacySource: 'TESTE', legacyCode: String(CODIGOS.marco[i]), legacyData: { usuario: USUARIO_ANTIGO } });
    const id = await marcar({ ...x, codigo: CODIGOS.marco[i]!, extra });
    agendamentos.push(id);
    if (x.encerrado) await atendimento(unidadeDaAgenda[x.agenda], x.paciente, profissionalDaAgenda[x.agenda], new Date(inicio.getTime() + 5 * 60_000), { appointmentId: id });
  }
  // Atendimento sem agendamento (a conferência mostra como "Atendimento sem agendamento").
  await atendimento(a, 3, alice, deBrasilia('2031-03-11', '09:30'));

  // Semana de 17 a 21: remarcação (r0 para r1), encaixe, remanejamento em lote (r2 para r3) e o dia fechado com agendado.
  const r0 = await marcar({ codigo: CODIGOS.semana.r0, agenda: 'manha', dia: '2031-03-17', hora: '09:00', paciente: 4, tipo: 'RETORNO', situacao: 'REMARCADO', solicitante: 'a', canal: 'RECEPCAO' });
  const r1 = await marcar({
    codigo: CODIGOS.semana.r1,
    agenda: 'manha',
    dia: '2031-03-19',
    hora: '09:00',
    paciente: 4,
    tipo: 'RETORNO',
    situacao: 'AGENDADO',
    solicitante: 'a',
    canal: 'TELEFONE',
    criadoEm: '2031-03-05',
    extra: { rescheduledFromId: r0 },
  });
  const encaixe = await marcar({
    codigo: CODIGOS.semana.encaixe,
    agenda: 'manha',
    dia: '2031-03-19',
    hora: '09:00',
    paciente: 1,
    tipo: 'PRIMEIRA_CONSULTA',
    situacao: 'AGENDADO',
    solicitante: 'a',
    canal: 'RECEPCAO',
    criadoEm: '2031-03-18',
    extra: { seat: null, extra: true, extraAuthorizedBy: gestora, extraReason: 'Encaixe autorizado pela coordenação' },
  });
  const r2 = await marcar({ codigo: CODIGOS.semana.r2, agenda: 'pediatria', dia: '2031-03-18', hora: '10:00', paciente: 5, tipo: 'PRIMEIRA_CONSULTA', situacao: 'REMARCADO', solicitante: 'b', canal: 'RECEPCAO' });
  const r3 = await marcar({
    codigo: CODIGOS.semana.r3,
    agenda: 'pediatria',
    dia: '2031-03-20',
    hora: '10:00',
    paciente: 5,
    tipo: 'PRIMEIRA_CONSULTA',
    situacao: 'AGENDADO',
    solicitante: 'b',
    canal: 'RECEPCAO',
    criadoEm: '2031-03-06',
    extra: { rescheduledFromId: r2 },
  });
  const fechado = await marcar({
    codigo: CODIGOS.semana.fechado,
    agenda: 'manha',
    dia: '2031-03-21',
    hora: '08:00',
    paciente: 2,
    tipo: TIPO_DA_INSTITUICAO.code,
    situacao: 'AGENDADO',
    solicitante: 'a',
    canal: 'RECEPCAO',
  });
  const lote = '01890000-0000-7000-8000-000000000001';
  const inicioIso = (data: string, hora: string) => deBrasilia(data, hora).toISOString();
  await db.appointmentEvent.createMany({
    data: [
      {
        appointmentId: r0,
        kind: 'REMARCADO',
        at: deBrasilia('2031-03-05', '10:00'),
        userId: recepcao,
        role: 'RECEPCAO',
        unitId: a,
        channel: 'TELEFONE',
        reason: 'Profissional em capacitação',
        data: { de: inicioIso('2031-03-17', '09:00'), para: r1, novoInicio: inicioIso('2031-03-19', '09:00'), novaAgendaId: manha },
      },
      {
        appointmentId: r2,
        kind: 'REMANEJADO',
        at: deBrasilia('2031-03-06', '14:00'),
        userId: gestora,
        role: 'GESTOR',
        unitId: b,
        channel: 'RECEPCAO',
        reason: 'Agenda do dia 18 suspensa',
        data: { lote, de: inicioIso('2031-03-18', '10:00'), para: r3, novoInicio: inicioIso('2031-03-20', '10:00'), novaAgendaId: pediatria },
      },
    ],
  });
  // Sem agendamento no dia 19: o odontológico e a urgência entram no "Sem Agenda" (de todo tipo); o cancelado, não.
  await atendimento(a, 0, alice, deBrasilia('2031-03-19', '10:30'), { kind: 'ODONTOLOGICO' });
  await atendimento(a, 1, alice, deBrasilia('2031-03-19', '11:00'), { kind: 'URGENCIA' });
  await atendimento(a, 2, alice, deBrasilia('2031-03-19', '11:30'), { status: 'CANCELADO' });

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
    // 250 pessoas sintéticas (sem documento) e 30.001 agendamentos num dia: os 250 primeiros no mesmo instante (cada um
    // na sua posição da vaga), os outros um por segundo.
    await linhaDoDia(agendaVolume, '2031-07-01', LINHAS_VOLUME);
    await db.$executeRawUnsafe(
      `INSERT INTO patients (id, name, name_key, birth_date, sex, updated_at, legacy_source, legacy_code)
       SELECT gen_random_uuid(), 'Pessoa Sintética ' || lpad(g::text, 4, '0'), 'PESSOA SINTETICA ' || lpad(g::text, 4, '0'), date '1990-01-01' + g, 'F', now(), 'VOLUME', 'V' || lpad(g::text, 4, '0')
       FROM generate_series(1, ${EMPATADOS_VOLUME}) g`,
    );
    await db.$executeRawUnsafe(
      `INSERT INTO appointments (id, schedule_id, unit_id, requesting_unit_id, patient_id, professional_id, date, starts_at, ends_at, seat, kind, status, channel, created_by, created_at)
       SELECT gen_random_uuid(), $1::uuid, $2::uuid, $2::uuid, p.id, $3::uuid, date '2031-07-01', x.inicio, x.inicio + interval '20 minutes',
              CASE WHEN g < ${EMPATADOS_VOLUME} THEN g + 1 ELSE 1 END, 'PRIMEIRA_CONSULTA', 'AGENDADO', 'RECEPCAO', $4::uuid, timestamp '2031-06-01 12:00'
       FROM generate_series(0, ${LINHAS_VOLUME - 1}) g
       CROSS JOIN LATERAL (SELECT CASE WHEN g < ${EMPATADOS_VOLUME} THEN timestamp '2031-07-01 12:00' ELSE timestamp '2031-07-01 12:30' + g * interval '1 second' END AS inicio) x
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
    unidades,
    profissionais: { alice, bento },
    agendas,
    pacientes,
    usuarios: { recepcao, gestora, medica },
    agendamentos,
    semana: { r0, r1, encaixe, r2, r3, fechado },
    lote,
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
    // O tamanho vem do dicionário do fluxo: cortar só pelo "endstream" perdia o fluxo comprimido que termina em \r.
    const tamanho = /\/Length (\d+)\s*(?:\/|>>)/.exec(bin.slice(bin.lastIndexOf(' obj', m.index), m.index))?.[1];
    const bruto = Buffer.from(tamanho ? bin.slice(ini, ini + Number(tamanho)) : bin.slice(ini, fim).replace(/\r?\n$/, ''), 'latin1');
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
