import { RequestMethod, type Type } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import {
  cnsFromBase,
  completeCpf,
  diaDaSemana,
  feriadoNacional,
  feriadosNacionais,
  gerarDia,
  instanteLocal,
  localDateString,
  pontosFacultativosNacionais,
  roleHasPermission,
  ROLES,
  ROTAS_AGENDA,
  somarDias,
  type DetalheAgenda,
  type DiasDaAgenda,
  type Permission,
  type RespostaPrevia,
  type Role,
  type TurnoDaGrade,
  type VagasDoDia,
} from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERMISSION_KEY, type RequestContext } from '../src/core/context';
import { TenantsService } from '../src/core/database';
import { AgendasController } from '../src/modules/agenda/agendas.controller';
import { ManutencaoController } from '../src/modules/agenda/manutencao.controller';
import { VagasController } from '../src/modules/agenda/vagas.controller';
import { VagasService } from '../src/modules/agenda/vagas.service';
import { AssistantService } from '../src/modules/assistant/assistant.service';
import { CitizenService } from '../src/modules/citizen/citizen.service';
import { MessagingService } from '../src/modules/integrations/messaging.service';
import { SchedulingService } from '../src/modules/scheduling/scheduling.service';
import { NegativaService } from '../src/modules/vigilancia/negativa.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';

const enabled = await pgAvailable();
const JOBS_SECRET = 'segredo-dos-jobs-da-agenda-no-teste';
const FUSO = 'America/Sao_Paulo';

type Turno = Omit<TurnoDaGrade, 'id'>;
type Pedido = ReturnType<ReturnType<TestApp['http']>['get']>;
const COTAS_LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const turnoHM = (diaSemana: number, inicio: string, fim: string, duracaoMin: number, extra: Partial<Turno> = {}): Turno => ({
  diaSemana,
  inicio,
  fim,
  modo: 'HORA_MARCADA',
  duracaoMin,
  vagasPorHorario: 1,
  fichas: null,
  cotas: COTAS_LIVRES,
  reservas: [],
  ...extra,
});
const turnoFichas = (diaSemana: number, inicio: string, fim: string, fichas: number, extra: Partial<Turno> = {}): Turno => ({
  diaSemana,
  inicio,
  fim,
  modo: 'ORDEM_CHEGADA',
  duracaoMin: null,
  vagasPorHorario: 1,
  fichas,
  cotas: COTAS_LIVRES,
  reservas: [],
  ...extra,
});
const UTEIS = [1, 2, 3, 4, 5];
const SEMANA = [0, 1, 2, 3, 4, 5, 6];
const endereco = { cep: '77405070', street: 'Rua das Agendas', number: '10', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };

/** O próximo `diaSemana` a partir de `de` (inclusive), sem feriado nacional. */
function proximo(diaSemana: number, de: string) {
  let d = de;
  while (diaDaSemana(d) !== diaSemana || feriadoNacional(d)) d = somarDias(d, 1);
  return d;
}

/** Os dias úteis (sem sábado, domingo nem feriado nacional) a partir de `de`, inclusive. */
function diasUteis(de: string, quantos: number) {
  const out: string[] = [];
  for (let d = de; out.length < quantos; d = somarDias(d, 1)) if (diaDaSemana(d) % 6 !== 0 && !feriadoNacional(d)) out.push(d);
  return out;
}

/** As rotas que um controlador declara: método, caminho depois de /api, permissões e o status de sucesso. */
function rotasDoControlador(controlador: Type) {
  const base = String(Reflect.getMetadata(PATH_METADATA, controlador));
  const proto = controlador.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).flatMap((nome) => {
    const fn = proto[nome];
    if (typeof fn !== 'function' || nome === 'constructor') return [];
    const caminho = Reflect.getMetadata(PATH_METADATA, fn) as string | undefined;
    const metodo = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined;
    if (caminho === undefined || metodo === undefined) return [];
    const status = (Reflect.getMetadata(HTTP_CODE_METADATA, fn) as number | undefined) ?? (metodo === RequestMethod.POST ? 201 : 200);
    const permissoes = [...((Reflect.getMetadata(PERMISSION_KEY, fn) as string[] | undefined) ?? [])].sort();
    return [{ metodo: RequestMethod[metodo], caminho: `/${base}/${caminho}`, permissoes, status }];
  });
}

describe.runIf(enabled)('agenda: agendas, versões, vagas, feriados e bloqueios (etapa AGENDAS)', () => {
  let t: TestApp;
  let gestora: string;
  let gestoraUpa: string;
  let recepcao: string;
  let db: TenantClient;
  let tenant: TenantInfo;
  let hoje = '';
  const id = { medica: '', enfermeiro: '', social: '', gestora: '', ubs: '', ubs2: '', upa: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, FUSO).toISOString();
  const dataDb = (data: string) => new Date(`${data}T00:00:00Z`);

  beforeAll(async () => {
    t = await startTestApp('agendaagendas', { JOBS_SECRET });
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    gestoraUpa = await t.login('gestora', 'UPA 24h Norte', 'GESTOR');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    hoje = localDateString(new Date(), tenant.timeZone);
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['medica', 'enfermeiro', 'social', 'gestora'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    id.ubs2 = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Jardim das Flores' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  async function criarAgenda(a: { turnos: Turno[]; profissionalId?: string; cbo?: string; nome?: string; horizonteDias?: number; vigenciaDe?: string; vigenciaAte?: string | null }) {
    const r = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(gestora))
      .send({
        profissionalId: a.profissionalId ?? id.medica,
        cbo: a.cbo ?? '225125',
        nome: a.nome ?? `Agenda de teste ${++seq}`,
        ...(a.horizonteDias ? { horizonteDias: a.horizonteDias } : {}),
        grade: { vigenciaDe: a.vigenciaDe ?? hoje, vigenciaAte: a.vigenciaAte ?? null, turnos: a.turnos },
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgenda;
  }

  async function pessoa(nome: string) {
    seq++;
    const body = {
      name: nome,
      birthDate: '1980-05-05',
      sex: 'F',
      cpf: completeCpf(`4771${String(seq).padStart(5, '0')}`),
      cns: cnsFromBase(`2771${String(seq).padStart(7, '0')}`),
      motherName: 'Mae Agenda Teste',
      address: endereco,
    };
    const r = await t.http().post('/api/patients').set(auth(recepcao)).send(body);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  const marcar = (agendaId: string, pacienteId: string, startsAt: string, kind = 'PRIMEIRA_CONSULTA') =>
    t.http().post('/api/scheduling/appointments').set(auth(recepcao)).send({ scheduleId: agendaId, patientId: pacienteId, startsAt, kind });

  async function vagasDoDia(agendaId: string, data: string, token = recepcao) {
    const r = await t.http().get(`/api/agenda/agendas/${agendaId}/vagas?data=${data}`).set(auth(token));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as VagasDoDia;
  }

  async function dias(agendaId: string, de: string, ate: string) {
    const r = await t.http().get(`/api/agenda/agendas/${agendaId}/dias?de=${de}&ate=${ate}`).set(auth(recepcao));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as DiasDaAgenda;
  }

  /** Os afetados de uma agenda numa resposta (a do feriado de todas as unidades traz as outras agendas da unidade). */
  const afetadosDa = (agendaId: string, lista: { agendamento: { id: string; agenda: { id: string } }; motivo: string }[]) =>
    lista.filter((x) => x.agendamento.agenda.id === agendaId).map((x) => [x.agendamento.id, x.motivo]);

  const auditou = async (action: string, entityId: string) => (await db.auditEntry.count({ where: { action, entityId } })) > 0;

  it('os controladores implementam exatamente as rotas de ROTAS_AGENDA da etapa, com as permissões e o status', () => {
    const chave = (r: { metodo: string; caminho: string }) => `${r.metodo} ${r.caminho}`;
    const declaradas = [AgendasController, VagasController, ManutencaoController].flatMap(rotasDoControlador).sort((a, b) => chave(a).localeCompare(chave(b)));
    const contrato = ROTAS_AGENDA.filter((r) => r.etapa === 'AGENDAS')
      .map((r) => ({ metodo: r.metodo, caminho: r.caminho, permissoes: [...r.permissoes].sort(), status: r.status }))
      .sort((a, b) => chave(a).localeCompare(chave(b)));
    expect(contrato).toHaveLength(28);
    expect(declaradas).toEqual(contrato);
  });

  it('cada rota, com cada papel: sem sessão 401, sem a permissão 403, com a permissão passa da guarda', async () => {
    // O que o desenho decidiu (seção 9): a enfermagem não vê a agenda, só o gestor gere.
    const com = (p: Permission) => ROLES.filter((papel) => roleHasPermission(papel, p));
    expect(com('agenda.ler')).toEqual(['RECEPCAO', 'MEDICO', 'MULTIPROFISSIONAL', 'SERVICO_SOCIAL', 'NIR', 'GESTOR']);
    expect(com('agenda.gerir')).toEqual(['GESTOR']);
    // Um acesso de cada papel (a guarda olha o papel da sessão; a unidade não importa aqui).
    const acessos: [Role, string, string][] = [
      ['RECEPCAO', 'recepcao', 'UBS Centro'],
      ['ENFERMAGEM', 'enfermeiro', 'UBS Centro'],
      ['MEDICO', 'medica', 'UBS Centro'],
      ['MULTIPROFISSIONAL', 'dentista', 'CEO Sorriso'],
      ['SERVICO_SOCIAL', 'social', 'UBS Centro'],
      ['NIR', 'nir', 'Hospital Municipal São Lucas'],
      ['FARMACIA', 'farmaceutica', 'Farmácia Central'],
      ['FATURAMENTO', 'faturamento', 'UBS Centro'],
      ['GESTOR', 'gestora', 'UBS Centro'],
      ['ACS', 'acs', 'UBS Centro'],
      ['VIGILANCIA_EPIDEMIOLOGICA', 'vigilancia', 'Vigilância em Saúde'],
      ['NUCLEO_VIGILANCIA', 'nucleo', 'Hospital Municipal São Lucas'],
      ['ACE', 'ace', 'Vigilância em Saúde'],
      ['SUPERVISOR_ENDEMIAS', 'supervisora', 'Vigilância em Saúde'],
      ['COORDENADOR_ENDEMIAS', 'coordenador', 'Vigilância em Saúde'],
    ];
    expect(acessos.map(([papel]) => papel).sort()).toEqual([...ROLES].sort());
    const tokens: string[] = [];
    for (const [papel, chave, unidade] of acessos) tokens.push(await t.login(chave, unidade, papel));
    const qualquer = '00000000-0000-4000-8000-000000000000';
    for (const r of ROTAS_AGENDA.filter((x) => x.etapa === 'AGENDAS')) {
      const caminho = `/api${r.caminho.replace(':id', qualquer).replace(':codigo', 'RETORNO')}`;
      const pedir = (token?: string) => {
        const req = t.http()[r.metodo.toLowerCase() as 'get' | 'post' | 'patch'](caminho);
        if (token) req.set(auth(token));
        // O corpo vazio para na validação (400) quando a guarda deixa passar: nada se grava.
        return r.metodo === 'GET' ? req : req.send({});
      };
      expect((await pedir()).status, `${r.metodo} ${r.caminho} sem sessão`).toBe(401);
      for (const [i, [papel]] of acessos.entries()) {
        const status = (await pedir(tokens[i])).status;
        if (r.permissoes.some((p) => roleHasPermission(papel, p))) expect([401, 403], `${r.metodo} ${r.caminho} com ${papel}`).not.toContain(status);
        else expect(status, `${r.metodo} ${r.caminho} com ${papel}`).toBe(403);
      }
    }
  });

  it('agenda nova: a versão 1, as linhas dos dias até o horizonte e a trilha; erros da grade por campo', async () => {
    const a = await criarAgenda({ turnos: UTEIS.map((d) => turnoHM(d, '08:00', '12:00', 30)), horizonteDias: 30 });
    expect(a.situacao).toBe('ATIVA');
    expect(a.ofereceVagas).toBe(true);
    expect(a.vagasPorSemana).toBe(40);
    expect(a.versoes).toHaveLength(1);
    expect(a.versoes[0]).toMatchObject({ numero: 1, vigenciaDe: hoje, vigenciaAte: null, motivo: 'Grade inicial', modos: ['HORA_MARCADA'] });
    expect(await db.scheduleDay.count({ where: { scheduleId: a.id } })).toBe(31);
    expect(await auditou('agenda.criar', a.id)).toBe(true);
    const lista = (await t.http().get('/api/agenda/agendas').set(auth(recepcao)).expect(200)).body as { id: string }[];
    expect(lista.some((x) => x.id === a.id)).toBe(true);
    expect((await t.http().get(`/api/agenda/agendas/${a.id}`).set(auth(recepcao)).expect(200)).body.codigo).toBe(a.codigo);

    // A grade inválida: 400 VALIDACAO com o caminho de cada campo; o passado e o profissional sem a lotação do CBO: 422.
    const invalida = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(gestora))
      .send({ profissionalId: id.medica, cbo: '225125', grade: { vigenciaDe: hoje, turnos: [turnoHM(1, '12:00', '08:00', 30)] } })
      .expect(400);
    expect(invalida.body.code).toBe('VALIDACAO');
    expect(invalida.body.details.map((d: { path: string }) => d.path)).toContain('grade.turnos.0.fim');
    const passado = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(gestora))
      .send({ profissionalId: id.medica, cbo: '225125', grade: { vigenciaDe: somarDias(hoje, -1), turnos: [turnoHM(1, '08:00', '12:00', 30)] } })
      .expect(422);
    expect(passado.body.code).toBe('DIA_PASSADO');
    const semLotacao = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(gestora))
      .send({ profissionalId: id.medica, cbo: '223505', grade: { vigenciaDe: hoje, turnos: [turnoHM(1, '08:00', '12:00', 30)] } })
      .expect(422);
    expect(semLotacao.body.code).toBe('PROFISSIONAL_INVALIDO');
  });

  it('versão nova: os afetados, a anterior encerrada, a continuação e a descartada; o passado da agenda não muda', async () => {
    const a = await criarAgenda({ turnos: UTEIS.map((d) => turnoHM(d, '08:00', '12:00', 30)), horizonteDias: 120 });
    const d1 = proximo(1, somarDias(hoje, 7));
    const d2 = proximo(1, somarDias(d1, 7));
    const p1 = await pessoa('Paciente Versao Um');
    const p2 = await pessoa('Paciente Versao Dois');
    const ag1 = (await marcar(a.id, p1, instante(d1, '08:00')).expect(201)).body;
    const ag2 = (await marcar(a.id, p2, instante(d2, '08:00')).expect(201)).body;
    const linhaDeHoje = await db.scheduleDay.findUniqueOrThrow({ where: { scheduleId_date: { scheduleId: a.id, date: dataDb(hoje) } } });

    const r = await t
      .http()
      .post(`/api/agenda/agendas/${a.id}/versoes`)
      .set(auth(gestora))
      .send({ motivo: 'Mudança de turno na semana', vigenciaDe: d1, vigenciaAte: somarDias(d1, 6), turnos: UTEIS.map((d) => turnoHM(d, '13:00', '17:00', 30)) })
      .expect(201);
    expect(r.body.versao).toMatchObject({ numero: 2, vigenciaDe: d1, vigenciaAte: somarDias(d1, 6), motivo: 'Mudança de turno na semana' });
    expect(r.body.encerradas).toEqual([{ numero: 1, vigenciaAte: somarDias(d1, -1) }]);
    expect(r.body.continuacao).toMatchObject({ numero: 3, vigenciaDe: somarDias(d1, 7), vigenciaAte: null });
    expect(afetadosDa(a.id, r.body.afetados)).toEqual([[ag1.id, 'FORA_DA_GRADE']]);
    expect(await auditou('agenda.versao', a.id)).toBe(true);
    // Hoje e os dias antes de d1 continuam com a versão 1, com os mesmos totais.
    expect(await db.scheduleDay.findUniqueOrThrow({ where: { scheduleId_date: { scheduleId: a.id, date: dataDb(hoje) } } })).toMatchObject({
      versionId: linhaDeHoje.versionId,
      capacity: linhaDeHoje.capacity,
      offered: linhaDeHoje.offered,
    });

    const dia1 = await vagasDoDia(a.id, d1);
    expect(dia1.versao).toBe(2);
    expect(dia1.vagas[0]!.inicio).toBe(instante(d1, '13:00'));
    expect(dia1.foraDaGrade.map((x) => x.id)).toEqual([ag1.id]);
    const dia2 = await vagasDoDia(a.id, d2);
    expect(dia2.versao).toBe(3);
    expect(dia2.vagas.find((v) => v.inicio === instante(d2, '08:00'))!.agendamentos.map((x) => x.id)).toEqual([ag2.id]);
    // A lista dos afetados da agenda traz o mesmo agendamento, sem o CPF da pessoa.
    const lista = (await t.http().get(`/api/agenda/afetados?agendaId=${a.id}`).set(auth(recepcao)).expect(200)).body;
    expect(lista.total).toBe(1);
    expect(afetadosDa(a.id, lista.afetados)).toEqual([[ag1.id, 'FORA_DA_GRADE']]);
    expect(lista.afetados[0].agendamento.paciente).not.toHaveProperty('cpf');

    // A versão que começa no mesmo dia e não termina descarta as que ela cobre inteiras e devolve o agendado à grade.
    const r2 = await t
      .http()
      .post(`/api/agenda/agendas/${a.id}/versoes`)
      .set(auth(gestora))
      .send({ motivo: 'Volta ao horário da manhã', vigenciaDe: d1, vigenciaAte: null, turnos: UTEIS.map((d) => turnoHM(d, '08:00', '12:00', 30)) })
      .expect(201);
    expect(r2.body.versao.numero).toBe(4);
    expect([...r2.body.descartadas].sort()).toEqual([2, 3]);
    expect(r2.body.continuacao).toBeNull();
    expect(r2.body.afetados).toEqual([]);
    expect(r2.body.agenda.versoes.find((v: { numero: number }) => v.numero === 2).descartadaEm).toBeTruthy();
    expect((await vagasDoDia(a.id, d1)).versao).toBe(4);
    // Versão que começa antes de hoje: 422 DIA_PASSADO, com o campo.
    const antiga = await t
      .http()
      .post(`/api/agenda/agendas/${a.id}/versoes`)
      .set(auth(gestora))
      .send({ motivo: 'No passado', vigenciaDe: somarDias(hoje, -1), turnos: [turnoHM(1, '08:00', '09:00', 30)] })
      .expect(422);
    expect(antiga.body).toMatchObject({ code: 'DIA_PASSADO', details: [{ path: 'vigenciaDe' }] });
  });

  it('encerrar no futuro e hoje; reabrir', async () => {
    const a = await criarAgenda({ turnos: UTEIS.map((d) => turnoHM(d, '08:00', '12:00', 30)), horizonteDias: 60 });
    const d = proximo(2, somarDias(hoje, 10));
    const p = await pessoa('Paciente Encerramento');
    const ag = (await marcar(a.id, p, instante(d, '09:00')).expect(201)).body;

    const futuro = await t.http().post(`/api/agenda/agendas/${a.id}/encerrar`).set(auth(gestora)).send({ motivo: 'Profissional muda de unidade', aPartirDe: d }).expect(200);
    expect(futuro.body.agenda.situacao).toBe('ATIVA');
    expect(futuro.body.encerradas).toEqual([{ numero: 1, vigenciaAte: somarDias(d, -1) }]);
    expect(afetadosDa(a.id, futuro.body.afetados)).toEqual([[ag.id, 'FORA_DA_VIGENCIA']]);
    expect((await vagasDoDia(a.id, d)).versao).toBeNull();
    expect((await vagasDoDia(a.id, somarDias(d, -1))).versao).toBe(1);
    const passado = await t
      .http()
      .post(`/api/agenda/agendas/${a.id}/encerrar`)
      .set(auth(gestora))
      .send({ motivo: 'Teste', aPartirDe: somarDias(hoje, -1) })
      .expect(422);
    expect(passado.body.code).toBe('DIA_PASSADO');

    const agora = await t.http().post(`/api/agenda/agendas/${a.id}/encerrar`).set(auth(gestora)).send({ motivo: 'Agenda desativada' }).expect(200);
    expect(agora.body.agenda.situacao).toBe('ENCERRADA');
    expect(agora.body.agenda.ofereceVagas).toBe(false);
    expect(agora.body.agenda.encerramento.motivo).toBe('Agenda desativada');
    expect(await auditou('agenda.encerrar', a.id)).toBe(true);
    expect((await vagasDoDia(a.id, proximo(1, somarDias(hoje, 1)))).fechadoPor?.motivo).toBe('AGENDA_ENCERRADA');
    expect((await t.http().post(`/api/agenda/agendas/${a.id}/encerrar`).set(auth(gestora)).send({ motivo: 'De novo' }).expect(422)).body.code).toBe('AGENDA_ENCERRADA');
    const versao = await t
      .http()
      .post(`/api/agenda/agendas/${a.id}/versoes`)
      .set(auth(gestora))
      .send({ motivo: 'Grade nova', vigenciaDe: hoje, turnos: [turnoHM(1, '08:00', '09:00', 30)] })
      .expect(422);
    expect(versao.body.code).toBe('AGENDA_ENCERRADA');
    expect((await t.http().get('/api/agenda/agendas').set(auth(recepcao)).expect(200)).body.some((x: { id: string }) => x.id === a.id)).toBe(false);
    expect((await t.http().get('/api/agenda/agendas?situacao=TODAS').set(auth(recepcao)).expect(200)).body.some((x: { id: string }) => x.id === a.id)).toBe(true);

    const reaberta = await t.http().post(`/api/agenda/agendas/${a.id}/reabrir`).set(auth(gestora)).send({ motivo: 'Profissional voltou' }).expect(200);
    expect(reaberta.body.situacao).toBe('ATIVA');
    expect(reaberta.body.encerramento).toBeNull();
    // Sem grade, a reaberta não oferece vagas até a versão nova.
    expect(reaberta.body.ofereceVagas).toBe(false);
    expect(await auditou('agenda.reabrir', a.id)).toBe(true);
    // Reabrir a ativa devolve a agenda sem mudar nada.
    const deNovo = await t.http().post(`/api/agenda/agendas/${a.id}/reabrir`).set(auth(gestora)).send({ motivo: 'Sem efeito' }).expect(200);
    expect(deNovo.body.situacao).toBe('ATIVA');
    expect(await db.auditEntry.count({ where: { action: 'agenda.reabrir', entityId: a.id } })).toBe(1);
    await t
      .http()
      .post(`/api/agenda/agendas/${a.id}/versoes`)
      .set(auth(gestora))
      .send({ motivo: 'Grade nova depois da reabertura', vigenciaDe: hoje, turnos: UTEIS.map((x) => turnoHM(x, '08:00', '12:00', 30)) })
      .expect(201);
    expect((await vagasDoDia(a.id, d)).vagas.find((v) => v.inicio === instante(d, '09:00'))!.agendamentos.map((x) => x.id)).toEqual([ag.id]);
  });

  it('copiar a grade para outro profissional; tipos de vaga do sistema e em uso', async () => {
    const a = await criarAgenda({ turnos: [turnoHM(1, '08:00', '12:00', 30), turnoFichas(3, '07:00', '09:00', 10)] });
    const copia = await t
      .http()
      .post(`/api/agenda/agendas/${a.id}/copiar`)
      .set(auth(gestora))
      .send({ profissionalId: id.social, cbo: '251605', nome: null, vigenciaDe: somarDias(hoje, 1) })
      .expect(201);
    expect(copia.body.id).not.toBe(a.id);
    expect(copia.body.profissional.id).toBe(id.social);
    expect(copia.body.versoes).toHaveLength(1);
    expect(copia.body.versoes[0]).toMatchObject({ numero: 1, vigenciaDe: somarDias(hoje, 1), modos: ['HORA_MARCADA', 'ORDEM_CHEGADA'], vagasPorSemana: 18 });
    expect(copia.body.vigente).toBeNull(); // a cópia começa amanhã
    expect(copia.body.proxima).toMatchObject({ numero: 1, de: somarDias(hoje, 1) });
    expect(copia.body.avisos).toEqual([]);
    expect(await auditou('agenda.copiar', copia.body.id)).toBe(true);
    // O profissional sem lotação com o CBO: 422.
    await t.http().post(`/api/agenda/agendas/${a.id}/copiar`).set(auth(gestora)).send({ profissionalId: id.social, cbo: '225125', vigenciaDe: hoje }).expect(422);

    const tipo = await t.http().post('/api/agenda/tipos-vaga').set(auth(gestora)).send({ rotulo: 'Pré-natal de risco' }).expect(201);
    expect(tipo.body).toMatchObject({ codigo: 'PRE_NATAL_DE_RISCO', ativo: true, sistema: false });
    expect((await t.http().post('/api/agenda/tipos-vaga').set(auth(gestora)).send({ rotulo: 'Pré-natal de risco' }).expect(409)).body.code).toBe('TIPO_VAGA_DUPLICADO');
    await criarAgenda({ turnos: [turnoHM(2, '08:00', '10:00', 30, { cotas: [{ tipo: tipo.body.codigo, cota: null }] })] });
    expect((await t.http().patch(`/api/agenda/tipos-vaga/${tipo.body.codigo}`).set(auth(gestora)).send({ ativo: false }).expect(409)).body.code).toBe('TIPO_VAGA_EM_USO');
    expect((await t.http().patch('/api/agenda/tipos-vaga/PRIMEIRA_CONSULTA').set(auth(gestora)).send({ ativo: false }).expect(422)).body.code).toBe('TIPO_VAGA_DO_SISTEMA');
    const tipos = (await t.http().get('/api/agenda/tipos-vaga').set(auth(recepcao)).expect(200)).body as { codigo: string }[];
    expect(tipos.map((x) => x.codigo)).toEqual(expect.arrayContaining(['PRIMEIRA_CONSULTA', 'RETORNO', 'PRE_NATAL_DE_RISCO']));
  });

  it('prévia: os erros por campo, e as vagas da prévia são as da agenda (com ausência, bloqueio de parte do turno e feriado)', async () => {
    const erros = (
      await t
        .http()
        .post('/api/agenda/previa')
        .set(auth(gestora))
        .send({ grade: { vigenciaDe: hoje, turnos: [turnoHM(1, '12:00', '08:00', 30)] }, de: hoje, ate: somarDias(hoje, 6) })
        .expect(200)
    ).body as RespostaPrevia;
    expect(erros.erros.map((e) => e.campo)).toContain('turnos.0.fim');
    expect(erros.dias).toEqual([]);

    const turnos = [...UTEIS.map((d) => turnoHM(d, '08:00', '11:00', 20)), turnoFichas(2, '13:00', '15:00', 12), turnoFichas(4, '13:00', '17:00', 16)];
    const a = await criarAgenda({ turnos, profissionalId: id.enfermeiro, cbo: '223505', horizonteDias: 60 });
    const de = somarDias(hoje, 1);
    const ate = somarDias(hoje, 28);
    const quinta = proximo(4, somarDias(hoje, 3));
    const bloqueio = await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(gestora))
      .send({ escopo: 'AGENDA', agendaId: a.id, tipo: 'BLOQUEIO', diaInteiro: false, de: quinta, ate: quinta, horaInicio: '15:00', horaFim: '17:00', motivo: 'Reunião da equipe' })
      .expect(201);
    const ausencia = proximo(1, somarDias(hoje, 8));
    const curso = await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(gestora))
      .send({ escopo: 'PROFISSIONAL', profissionalId: id.enfermeiro, tipo: 'CAPACITACAO', diaInteiro: true, de: ausencia, ate: somarDias(ausencia, 1), motivo: 'Curso de atualização' })
      .expect(201);
    const feriado = proximo(3, somarDias(hoje, 15));
    const cadastrado = await t.http().post('/api/agenda/feriados').set(auth(gestora)).send({ data: feriado, nome: 'Feriado da prévia', abrangencia: 'INSTITUCIONAL', tipo: 'FERIADO', unidadeId: id.ubs }).expect(201);

    const pedido = { agendaId: a.id, grade: { vigenciaDe: de, turnos }, de, ate };
    const previa = (await t.http().post('/api/agenda/previa').set(auth(gestora)).send(pedido).expect(200)).body as RespostaPrevia;
    expect(previa.erros).toEqual([]);
    const reais = await dias(a.id, de, ate);
    const resumo = (d: { data: string; oferecidas: number; fechadoPor: { motivo: string } | null }) => [d.data, d.oferecidas, d.fechadoPor?.motivo ?? null];
    expect(previa.dias.map(resumo)).toEqual(reais.dias.map(resumo));
    const porData = new Map(previa.dias.map((d) => [d.data, d]));
    expect(porData.get(quinta)!.bloqueadas).toBe(8); // metade das 16 fichas da tarde: as últimas
    expect((await vagasDoDia(a.id, quinta)).vagas.filter((v) => v.situacao === 'FECHADA').map((v) => v.ficha)).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    expect(porData.get(ausencia)!.fechadoPor?.motivo).toBe('AUSENCIA');
    expect(porData.get(feriado)!.fechadoPor?.motivo).toBe('FERIADO');
    expect(previa.totais.dias).toBe(28);
    expect(previa.totais.oferecidas).toBe(previa.dias.reduce((s, d) => s + d.oferecidas, 0));

    // A prévia sem agenda, com o profissional: as ausências dele entram.
    const doProfissional = (
      await t
        .http()
        .post('/api/agenda/previa')
        .set(auth(gestora))
        .send({ profissionalId: id.enfermeiro, grade: { vigenciaDe: de, turnos }, de, ate })
        .expect(200)
    ).body as RespostaPrevia;
    expect(doProfissional.dias.find((d) => d.data === ausencia)!.fechadoPor?.motivo).toBe('AUSENCIA');

    // Desfeitos e removido, as vagas voltam (e não pesam nos testes seguintes).
    await t.http().post(`/api/agenda/bloqueios/${bloqueio.body.bloqueio.id}/desfazer`).set(auth(gestora)).send({ motivo: 'Reunião cancelada' }).expect(200);
    await t.http().post(`/api/agenda/bloqueios/${curso.body.bloqueio.id}/desfazer`).set(auth(gestora)).send({ motivo: 'Curso adiado' }).expect(200);
    await t.http().post(`/api/agenda/feriados/${cadastrado.body.feriado.id}/remover`).set(auth(gestora)).send({ motivo: 'Cadastrado para o teste' }).expect(200);
    const depois = (await t.http().post('/api/agenda/previa').set(auth(gestora)).send(pedido).expect(200)).body as RespostaPrevia;
    expect(depois.dias.find((d) => d.data === quinta)!.bloqueadas).toBe(0);
    expect(depois.dias.find((d) => d.data === ausencia)!.fechadoPor).toBeNull();
    expect(depois.dias.find((d) => d.data === feriado)!.fechadoPor).toBeNull();
  });

  it('feriados: o nacional fixo e o móvel fecham, o ponto facultativo sugerido não fecha, o cadastrado fecha e se desfaz', async () => {
    const a = await criarAgenda({ turnos: SEMANA.map((d) => turnoHM(d, '08:00', '09:00', 30)), horizonteDias: 366 });
    const anos = [Number(hoje.slice(0, 4)), Number(hoje.slice(0, 4)) + 1];
    const noHorizonte = (data: string) => data > hoje && data <= somarDias(hoje, 366);
    const futuros = anos.flatMap((ano) => feriadosNacionais(ano)).filter((f) => noHorizonte(f.data));
    const fixo = futuros.find((f) => !f.nome.startsWith('Sexta-feira Santa'))!;
    const movel = futuros.find((f) => f.nome.startsWith('Sexta-feira Santa'))!;
    const facultativo = anos.flatMap((ano) => pontosFacultativosNacionais(ano)).find((f) => noHorizonte(f.data) && !feriadoNacional(f.data))!;
    const ano = (
      await t
        .http()
        .get(`/api/agenda/feriados?ano=${movel.data.slice(0, 4)}`)
        .set(auth(recepcao))
        .expect(200)
    ).body;
    expect(ano.nacionais.map((f: { data: string }) => f.data)).toEqual(feriadosNacionais(Number(movel.data.slice(0, 4))).map((f) => f.data));
    expect(ano.nacionais.find((f: { data: string }) => f.data === movel.data)).toMatchObject({ id: null, abrangencia: 'NACIONAL', fecha: true });
    expect(ano.sugestoes.length).toBeGreaterThan(0);
    expect(ano.sugestoes.every((f: { tipo: string; cadastrado: boolean }) => f.tipo === 'PONTO_FACULTATIVO' && !f.cadastrado)).toBe(true);

    for (const f of [fixo, movel]) {
      const dia = await vagasDoDia(a.id, f.data);
      expect(dia.fechadoPor?.motivo, f.nome).toBe('FERIADO');
      expect(dia.oferecidas, f.nome).toBe(0);
      expect(dia.capacidade, f.nome).toBe(2);
    }
    const pf = await vagasDoDia(a.id, facultativo.data);
    expect(pf.fechadoPor).toBeNull();
    expect(pf.oferecidas).toBe(2);
    expect(pf.feriados).toEqual([expect.objectContaining({ tipo: 'PONTO_FACULTATIVO', fecha: false })]);

    // O cadastrado fecha os dias de hoje em diante e lista os agendados que ficaram dentro dele.
    const data = proximo(3, somarDias(hoje, 5));
    const p = await pessoa('Paciente do Feriado');
    const ag = (await marcar(a.id, p, instante(data, '08:30')).expect(201)).body;
    const criado = await t.http().post('/api/agenda/feriados').set(auth(gestora)).send({ data, nome: 'Aniversário da cidade', abrangencia: 'MUNICIPAL', tipo: 'FERIADO' }).expect(201);
    expect(criado.body.feriado).toMatchObject({ data, nome: 'Aniversário da cidade', abrangencia: 'MUNICIPAL', fecha: true, unidade: null });
    expect(afetadosDa(a.id, criado.body.afetados)).toEqual([[ag.id, 'FERIADO']]);
    expect(criado.body.diasRecalculados).toBeGreaterThanOrEqual(1);
    expect(await auditou('agenda.feriado', criado.body.feriado.id)).toBe(true);
    expect((await vagasDoDia(a.id, data)).fechadoPor).toEqual({ motivo: 'FERIADO', descricao: 'Aniversário da cidade' });
    const linha = async () => db.scheduleDay.findUniqueOrThrow({ where: { scheduleId_date: { scheduleId: a.id, date: dataDb(data) } } });
    const fechada = await linha();
    expect([fechada.capacity, fechada.blocked, fechada.offered, fechada.closedReason]).toEqual([2, 2, 0, 'Aniversário da cidade']);
    const repetido = await t.http().post('/api/agenda/feriados').set(auth(gestora)).send({ data, nome: 'Outro feriado', abrangencia: 'MUNICIPAL', tipo: 'FERIADO' }).expect(409);
    expect(repetido.body.code).toBe('FERIADO_DUPLICADO');
    const cadastrados = (
      await t
        .http()
        .get(`/api/agenda/feriados?ano=${data.slice(0, 4)}`)
        .set(auth(recepcao))
        .expect(200)
    ).body.cadastrados;
    expect(cadastrados.map((f: { id: string }) => f.id)).toContain(criado.body.feriado.id);

    // Vira ponto facultativo que não fecha: o dia reabre; volta a feriado; removido, sai e o dia reabre.
    const alterado = await t.http().patch(`/api/agenda/feriados/${criado.body.feriado.id}`).set(auth(gestora)).send({ tipo: 'PONTO_FACULTATIVO', fecha: false }).expect(200);
    expect(alterado.body.feriado.fecha).toBe(false);
    expect(alterado.body.afetados).toEqual([]);
    expect((await vagasDoDia(a.id, data)).fechadoPor).toBeNull();
    await t.http().patch(`/api/agenda/feriados/${criado.body.feriado.id}`).set(auth(gestora)).send({ tipo: 'FERIADO' }).expect(200);
    expect((await vagasDoDia(a.id, data)).fechadoPor?.motivo).toBe('FERIADO');
    const removido = await t.http().post(`/api/agenda/feriados/${criado.body.feriado.id}/remover`).set(auth(gestora)).send({ motivo: 'Cadastrado por engano' }).expect(200);
    expect(removido.body.afetados).toEqual([]);
    expect((await vagasDoDia(a.id, data)).fechadoPor).toBeNull();
    expect((await linha()).offered).toBe(2);
    expect(await db.holiday.count({ where: { id: criado.body.feriado.id, removedAt: { not: null } } })).toBe(1);
    await t.http().post(`/api/agenda/feriados/${criado.body.feriado.id}/remover`).set(auth(gestora)).send({ motivo: 'De novo' }).expect(404);

    // O recorrente cadastrado com a data do ano passado vale no mesmo dia deste ano: fecha a linha e lista o agendado.
    if (!data.endsWith('-02-29')) {
      const anoPassado = `${Number(data.slice(0, 4)) - 1}${data.slice(4)}`;
      const recorrente = await t.http().post('/api/agenda/feriados').set(auth(gestora)).send({ data: anoPassado, nome: 'Padroeira', abrangencia: 'MUNICIPAL', tipo: 'FERIADO', recorrente: true }).expect(201);
      expect(afetadosDa(a.id, recorrente.body.afetados)).toEqual([[ag.id, 'FERIADO']]);
      expect((await vagasDoDia(a.id, data)).fechadoPor).toEqual({ motivo: 'FERIADO', descricao: 'Padroeira' });
      expect((await linha()).offered).toBe(0);
      await t.http().post(`/api/agenda/feriados/${recorrente.body.feriado.id}/remover`).set(auth(gestora)).send({ motivo: 'Fim do teste' }).expect(200);
      expect((await linha()).offered).toBe(2);
    }
  });

  it('bloqueio e ausência: fecham as vagas, listam os afetados, guardam o histórico; desfazer reabre', async () => {
    const a = await criarAgenda({ turnos: UTEIS.map((d) => turnoHM(d, '08:00', '12:00', 30)), profissionalId: id.social, cbo: '251605', horizonteDias: 60 });
    const d = proximo(4, somarDias(hoje, 5));
    const p = await pessoa('Paciente do Bloqueio');
    const ag = (await marcar(a.id, p, instante(d, '09:00')).expect(201)).body;

    const criado = await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(gestora))
      .send({ escopo: 'AGENDA', agendaId: a.id, tipo: 'BLOQUEIO', diaInteiro: false, de: d, ate: d, horaInicio: '09:00', horaFim: '10:00', motivo: 'Reunião do conselho' })
      .expect(201);
    const bloqueioId = criado.body.bloqueio.id as string;
    expect(criado.body.bloqueio).toMatchObject({ escopo: 'AGENDA', tipo: 'BLOQUEIO', situacao: 'VIGENTE', de: d, ate: d, horaInicio: '09:00', horaFim: '10:00' });
    expect(afetadosDa(a.id, criado.body.afetados)).toEqual([[ag.id, 'BLOQUEIO']]);
    let dia = await vagasDoDia(a.id, d);
    expect([dia.capacidade, dia.bloqueadas, dia.oferecidas]).toEqual([8, 2, 6]);
    expect(dia.vagas.filter((v) => v.situacao === 'FECHADA').map((v) => v.inicio)).toEqual([instante(d, '09:00'), instante(d, '09:30')]);
    expect(await auditou('agenda.bloqueio', bloqueioId)).toBe(true);

    await t.http().patch(`/api/agenda/bloqueios/${bloqueioId}`).set(auth(gestora)).send({ horaFim: '11:00' }).expect(200);
    dia = await vagasDoDia(a.id, d);
    expect(dia.bloqueadas).toBe(4);
    const lista = (await t.http().get(`/api/agenda/bloqueios?agendaId=${a.id}`).set(auth(recepcao)).expect(200)).body;
    expect(lista.map((b: { id: string; horaFim: string }) => [b.id, b.horaFim])).toEqual([[bloqueioId, '11:00']]);

    const desfeito = await t.http().post(`/api/agenda/bloqueios/${bloqueioId}/desfazer`).set(auth(gestora)).send({ motivo: 'Reunião cancelada' }).expect(200);
    expect(desfeito.body.afetados).toEqual([]);
    expect(desfeito.body.bloqueio).toMatchObject({ situacao: 'DESFEITO', motivoDesfazer: 'Reunião cancelada' });
    dia = await vagasDoDia(a.id, d);
    expect(dia.bloqueadas).toBe(0);
    expect(dia.vagas.find((v) => v.inicio === instante(d, '09:00'))!.situacao).toBe('LOTADA');
    const historico = (await t.http().get(`/api/agenda/bloqueios/${bloqueioId}/historico`).set(auth(recepcao)).expect(200)).body;
    expect(historico.map((e: { tipo: string }) => e.tipo)).toEqual(['CRIADO', 'ALTERADO', 'DESFEITO']);
    expect(historico[1].dados).toMatchObject({ antes: { fim: instante(d, '10:00') }, depois: { fim: instante(d, '11:00') } });
    expect(historico[2].dados).toEqual({ motivo: 'Reunião cancelada' });
    expect((await t.http().post(`/api/agenda/bloqueios/${bloqueioId}/desfazer`).set(auth(gestora)).send({ motivo: 'De novo' }).expect(409)).body.code).toBe('BLOQUEIO_DESFEITO');
    expect((await t.http().patch(`/api/agenda/bloqueios/${bloqueioId}`).set(auth(gestora)).send({ horaFim: '12:00' }).expect(409)).body.code).toBe('BLOQUEIO_DESFEITO');
    expect((await t.http().get(`/api/agenda/bloqueios?agendaId=${a.id}`).set(auth(recepcao)).expect(200)).body).toEqual([]);
    expect((await t.http().get(`/api/agenda/bloqueios?agendaId=${a.id}&incluirDesfeitos=true`).set(auth(recepcao)).expect(200)).body).toHaveLength(1);

    // A ausência do profissional fecha as agendas dele na unidade; sem o tipo, 400; no passado, 422.
    const ausencia = await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(gestora))
      .send({ escopo: 'PROFISSIONAL', profissionalId: id.social, tipo: 'FERIAS', diaInteiro: true, de: d, ate: somarDias(d, 2), motivo: 'Férias' })
      .expect(201);
    expect(afetadosDa(a.id, ausencia.body.afetados)).toEqual([[ag.id, 'AUSENCIA']]);
    expect((await vagasDoDia(a.id, d)).fechadoPor).toEqual({ motivo: 'AUSENCIA', descricao: 'Férias: Férias' });
    const afetados = (await t.http().get(`/api/agenda/afetados?profissionalId=${id.social}`).set(auth(recepcao)).expect(200)).body;
    expect(afetados.total).toBe(1);
    expect(afetados.afetados[0]).toMatchObject({ motivo: 'AUSENCIA', agendamento: { id: ag.id } });
    const semTipo = await t.http().post('/api/agenda/bloqueios').set(auth(gestora)).send({ escopo: 'PROFISSIONAL', profissionalId: id.social, diaInteiro: true, de: d, ate: d, motivo: 'Sem tipo' }).expect(400);
    expect(semTipo.body.details.map((x: { path: string }) => x.path)).toContain('tipo');
    const passado = await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(gestora))
      .send({ escopo: 'AGENDA', agendaId: a.id, tipo: 'BLOQUEIO', diaInteiro: true, de: somarDias(hoje, -1), ate: d, motivo: 'No passado' })
      .expect(422);
    expect(passado.body.code).toBe('DIA_PASSADO');
    await t.http().post(`/api/agenda/bloqueios/${ausencia.body.bloqueio.id}/desfazer`).set(auth(gestora)).send({ motivo: 'Férias adiadas' }).expect(200);
    expect((await vagasDoDia(a.id, d)).fechadoPor).toBeNull();
    expect((await t.http().get(`/api/agenda/afetados?profissionalId=${id.social}`).set(auth(recepcao)).expect(200)).body.total).toBe(0);
  });

  it('profissional desativado ou sem lotação: a agenda não oferece vagas, os agendados viram afetados e a tarefa fecha as linhas', async () => {
    const criado = await t
      .http()
      .post('/api/admin/users')
      .set(auth(gestora))
      .send({ cpf: completeCpf('477300011'), name: 'Médica Temporária Teste', assignments: [{ unitId: id.ubs, role: 'MEDICO', cbo: '225125' }] })
      .expect(201);
    const profissionalId = criado.body.user.id as string;
    const a = await criarAgenda({ turnos: UTEIS.map((d) => turnoHM(d, '08:00', '10:00', 30)), profissionalId, horizonteDias: 30 });
    const d = proximo(2, somarDias(hoje, 3));
    const p = await pessoa('Paciente da Profissional Desativada');
    const ag = (await marcar(a.id, p, instante(d, '08:30')).expect(201)).body;
    const linha = async () => db.scheduleDay.findUniqueOrThrow({ where: { scheduleId_date: { scheduleId: a.id, date: dataDb(d) } } });
    const tarefa = () => t.http().post('/api/jobs/tick?tasks=agenda').set('x-omni-jobs', JOBS_SECRET).expect(200);

    await t.http().patch(`/api/admin/users/${profissionalId}`).set(auth(gestora)).send({ active: false }).expect(200);
    const detalhe = (await t.http().get(`/api/agenda/agendas/${a.id}`).set(auth(recepcao)).expect(200)).body as DetalheAgenda;
    expect(detalhe).toMatchObject({ situacao: 'ATIVA', ofereceVagas: false, profissional: { id: profissionalId, ativo: false } });
    const dia = await vagasDoDia(a.id, d);
    expect([dia.fechadoPor?.motivo, dia.oferecidas, dia.podeMarcar]).toEqual(['PROFISSIONAL_INATIVO', 0, false]);
    const afetados = (await t.http().get(`/api/agenda/afetados?agendaId=${a.id}`).set(auth(recepcao)).expect(200)).body;
    expect(afetadosDa(a.id, afetados.afetados)).toEqual([[ag.id, 'PROFISSIONAL_INATIVO']]);
    expect((await t.http().get(`/api/agenda/vagas-livres?agendaId=${a.id}&tipo=PRIMEIRA_CONSULTA`).set(auth(recepcao)).expect(200)).body).toEqual([]);
    expect((await marcar(a.id, await pessoa('Paciente Recusada pela Inativa'), instante(d, '09:00')).expect(422)).body.code).toBe('VAGA_FECHADA');
    // A Administração não recalcula as agendas: a tarefa de hora em hora grava o fechamento nas linhas de hoje em diante.
    expect((await linha()).offered).toBe(4);
    await tarefa();
    expect(await linha()).toMatchObject({ capacity: 4, blocked: 4, offered: 0, closedReason: 'Profissional desativado' });

    // Reativada, as vagas voltam na hora (a lista de afetados esvazia) e a tarefa reabre as linhas.
    await t.http().patch(`/api/admin/users/${profissionalId}`).set(auth(gestora)).send({ active: true }).expect(200);
    expect((await vagasDoDia(a.id, d)).fechadoPor).toBeNull();
    expect((await t.http().get(`/api/agenda/afetados?agendaId=${a.id}`).set(auth(recepcao)).expect(200)).body.total).toBe(0);
    await tarefa();
    expect(await linha()).toMatchObject({ blocked: 0, offered: 4, closedReason: null });

    // A lotação na unidade da agenda encerrada (o profissional segue ativo noutra unidade) fecha do mesmo jeito.
    await t
      .http()
      .put(`/api/admin/users/${profissionalId}/assignments`)
      .set(auth(gestora))
      .send([{ unitId: id.upa, role: 'MEDICO', cbo: '225125' }])
      .expect(200);
    expect((await vagasDoDia(a.id, d)).fechadoPor?.motivo).toBe('PROFISSIONAL_INATIVO');
    expect((await t.http().get(`/api/agenda/agendas/${a.id}`).set(auth(recepcao)).expect(200)).body.motivoSemVagas).toMatch(/sem lotação ativa/);
  });

  it('fichas: posições em sequência, o bloqueio de parte do turno fecha as últimas, a confirmação e o turno ofertado uma vez', async () => {
    const a = await criarAgenda({ turnos: UTEIS.map((d) => turnoFichas(d, '07:00', '11:00', 20)), horizonteDias: 60 });
    const d = proximo(1, somarDias(hoje, 4));
    const luana = (
      await t
        .http()
        .get(`/api/patients?q=${encodeURIComponent('luana costa')}`)
        .set(auth(recepcao))
        .expect(200)
    ).body[0].id as string;
    const outros = [await pessoa('Paciente Ficha Dois'), await pessoa('Paciente Ficha Tres')];
    const marcados: { id: string; ticket: number; startsAt: string }[] = [];
    // Qualquer ficha pedida do turno leva a menor livre: a ordem é a da marcação.
    for (const [i, p] of [luana, ...outros].entries()) marcados.push((await marcar(a.id, p, instante(d, i === 2 ? '07:05' : '07:00')).expect(201)).body);
    expect(marcados.map((m) => m.ticket)).toEqual([1, 2, 3]);
    expect(marcados.map((m) => m.startsAt)).toEqual([instante(d, '07:00'), instante(d, '07:01'), instante(d, '07:02')]);
    // Fora das posições do turno (10:59 não é ficha): 422 FORA_DA_GRADE.
    expect((await marcar(a.id, await pessoa('Paciente Ficha Fora'), instante(d, '10:59')).expect(422)).body.code).toBe('FORA_DA_GRADE');
    // A confirmação do WhatsApp diz o começo do turno e a ficha; o aplicativo traz o mesmo horário.
    const log = await db.messageLog.findFirstOrThrow({ where: { refId: marcados[0]!.id, kind: 'CONFIRMACAO_CONSULTA' } });
    expect((log.payload as { template: { bodyParams: string[] } }).template.bodyParams[3]).toBe('07:00, ficha 1');
    const app = await t.app.get(CitizenService).agenda({ tenant, db, patientId: outros[1]!, ip: '127.0.0.1' });
    expect(app.proximos.find((x) => x.id === marcados[2]!.id)).toMatchObject({ ficha: 3, horario: '07:00, ficha 3' });

    // Bloquear a última hora (1/4 do turno) fecha as 5 últimas fichas.
    await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(gestora))
      .send({ escopo: 'AGENDA', agendaId: a.id, tipo: 'BLOQUEIO', diaInteiro: false, de: d, ate: d, horaInicio: '10:00', horaFim: '11:00', motivo: 'Visita domiciliar' })
      .expect(201);
    const dia = await vagasDoDia(a.id, d);
    expect(dia.modos).toEqual(['ORDEM_CHEGADA']);
    expect(dia.vagas.filter((v) => v.situacao === 'FECHADA').map((v) => v.ficha)).toEqual([16, 17, 18, 19, 20]);
    expect([dia.capacidade, dia.bloqueadas, dia.oferecidas, dia.ocupadas, dia.restantes]).toEqual([20, 5, 15, 3, 12]);
    expect(dia.vagas[0]!.rotulo).toBe('Ficha 1');
    expect(dia.vagas[0]!.agendamentos.map((x) => x.id)).toEqual([marcados[0]!.id]);

    // O próximo horário livre: a ficha entra uma vez por turno (a menor livre).
    const [, segundo, terceiro] = diasUteis(d, 3);
    const livres = (await t.http().get(`/api/agenda/vagas-livres?agendaId=${a.id}&tipo=PRIMEIRA_CONSULTA&aPartirDe=${d}&limite=3`).set(auth(recepcao)).expect(200)).body;
    expect(livres.map((v: { data: string; ficha: number; rotulo: string }) => [v.data, v.ficha, v.rotulo])).toEqual([
      [d, 4, 'Ficha 4'],
      [segundo, 1, 'Ficha 1'],
      [terceiro, 1, 'Ficha 1'],
    ]);
    expect(livres[0]).not.toHaveProperty('agendaId');
    // O mesmo no WhatsApp e no assistente (nextFreeSlots), com o começo do turno e a ficha no botão.
    const slots = await t.app.get(SchedulingService).nextFreeSlots({ tenant, db }, a.id, 3, instanteLocal(d, '00:00', FUSO));
    expect(slots.map((s) => [localDateString(s.startsAt, FUSO), s.ficha])).toEqual(livres.map((v: { data: string; ficha: number }) => [v.data, v.ficha]));
    const botoes = t.app
      .get(MessagingService)
      .buildRescheduleMessage(marcados[0]!.id, slots, 'UBS Centro', FUSO)
      .buttons.map((b) => b.title);
    const ddmm = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}`;
    expect(botoes).toEqual([`${ddmm(d)} 07:00, ficha 4`, `${ddmm(segundo!)} 07:00, ficha 1`, `${ddmm(terceiro!)} 07:00, ficha 1`]);
    expect(botoes.every((b) => b.length <= 20)).toBe(true);
  });

  it('vagas por horário e cotas por tipo e por unidade solicitante', async () => {
    const a = await criarAgenda({
      turnos: UTEIS.flatMap((d) => [turnoHM(d, '08:00', '09:00', 30, { vagasPorHorario: 2 }), turnoHM(d, '14:00', '15:00', 30, { reservas: [{ unidadeId: id.ubs2, vagas: 1 }] })]),
      horizonteDias: 60,
    });
    const d = proximo(2, somarDias(hoje, 4));
    const p = await Promise.all([1, 2, 3, 4, 5].map((n) => pessoa(`Paciente Vaga ${n}`)));
    expect((await marcar(a.id, p[0]!, instante(d, '08:00')).expect(201)).body.seat).toBe(1);
    expect((await marcar(a.id, p[1]!, instante(d, '08:00')).expect(201)).body.seat).toBe(2);
    expect((await marcar(a.id, p[2]!, instante(d, '08:00')).expect(409)).body.code).toBe('VAGA_OCUPADA');
    expect((await marcar(a.id, p[2]!, instante(d, '08:30')).expect(201)).body.seat).toBe(1);
    expect((await marcar(a.id, p[0]!, instante(d, '08:30')).expect(409)).body.code).toBe('PACIENTE_JA_MARCADO_NO_DIA');
    expect((await marcar(a.id, p[3]!, instante(d, '08:10')).expect(422)).body.code).toBe('FORA_DA_GRADE');

    // 2 vagas à tarde, 1 reservada à UBS Jardim das Flores: a UBS Centro usa só a aberta.
    await marcar(a.id, p[3]!, instante(d, '14:00')).expect(201);
    expect((await marcar(a.id, p[4]!, instante(d, '14:30')).expect(409)).body.code).toBe('COTA_SOLICITANTE_ESGOTADA');
    const reservada = await t.app
      .get(SchedulingService)
      .book({ tenant, db }, { scheduleId: a.id, patientId: p[4]!, startsAt: instante(d, '14:30'), kind: 'PRIMEIRA_CONSULTA', canal: 'REGULACAO', solicitanteId: id.ubs2 }, id.gestora);
    expect(reservada.requestingUnitId).toBe(id.ubs2);
    expect(await db.appointmentEvent.findFirstOrThrow({ where: { appointmentId: reservada.id } })).toMatchObject({ kind: 'MARCADO', channel: 'REGULACAO' });

    const dia = await vagasDoDia(a.id, d);
    const tarde = dia.turnos.find((x) => x.janela.startsWith('14:00'))!;
    expect(tarde.porSolicitante).toEqual([{ unidade: expect.objectContaining({ id: id.ubs2, externa: false }), reservadas: 1, usadas: 1 }]);
    expect(tarde.abertas).toEqual({ vagas: 1, usadas: 1 });
    const manha = dia.turnos.find((x) => x.janela.startsWith('08:00'))!;
    expect(manha).toMatchObject({ vagas: 4, oferecidas: 4, ocupadas: 3 });
    expect(dia.vagas.find((v) => v.inicio === instante(d, '08:00'))).toMatchObject({ capacidade: 2, ocupadas: 2, livres: 0, situacao: 'LOTADA' });
    expect(dia.vagas.find((v) => v.inicio === instante(d, '08:30'))).toMatchObject({ capacidade: 2, ocupadas: 1, livres: 1, situacao: 'LIVRE' });
    // A reserva vai para a linha do dia (as "Unidades Solicitantes" do AG04).
    const linha = await db.scheduleDay.findUniqueOrThrow({ where: { scheduleId_date: { scheduleId: a.id, date: dataDb(d) } }, include: { requesters: true } });
    expect(linha.requesters.map((r) => [r.requestingUnitId, r.quota])).toEqual([[id.ubs2, 1]]);

    // Pelo tipo: a cota que acabou recusa com 409 COTA_ESGOTADA.
    const comCota = await criarAgenda({
      turnos: [
        turnoHM(diaDaSemana(d), '10:00', '11:00', 30, {
          cotas: [
            { tipo: 'PRIMEIRA_CONSULTA', cota: 1 },
            { tipo: 'RETORNO', cota: 1 },
          ],
        }),
      ],
    });
    await marcar(comCota.id, p[0]!, instante(d, '10:00'), 'RETORNO').expect(201);
    expect((await marcar(comCota.id, p[1]!, instante(d, '10:30'), 'RETORNO').expect(409)).body.code).toBe('COTA_ESGOTADA');
    await marcar(comCota.id, p[1]!, instante(d, '10:30'), 'PRIMEIRA_CONSULTA').expect(201);
    const usoCota = (await vagasDoDia(comCota.id, d)).turnos[0]!.porTipo.map((x) => [x.tipo, x.cota, x.usadas, x.restantes]);
    expect(usoCota).toEqual([
      ['PRIMEIRA_CONSULTA', 1, 1, 0],
      ['RETORNO', 1, 1, 0],
    ]);
  });

  it('fuso: America/Araguaina e America/Sao_Paulo perto da meia-noite e na virada do mês', async () => {
    const vagas = t.app.get(VagasService);
    // O domingo que é o último dia do mês (a virada do mês à meia-noite), sem feriado nacional nos dois dias.
    let domingo = somarDias(hoje, 1);
    while (diaDaSemana(domingo) !== 0 || !somarDias(domingo, 1).endsWith('-01') || feriadoNacional(domingo) || feriadoNacional(somarDias(domingo, 1))) domingo = somarDias(domingo, 1);
    const segunda = somarDias(domingo, 1);
    const a = await criarAgenda({ turnos: [turnoHM(0, '23:00', '24:00', 30), turnoHM(1, '00:00', '01:00', 30)], horizonteDias: 366 });
    const agenda = await vagas.carregarAgenda(db, a.id, FUSO);
    for (const fuso of ['America/Araguaina', 'America/Sao_Paulo']) {
      const meiaNoite = instanteLocal(segunda, '00:00', fuso);
      expect(meiaNoite.toISOString(), fuso).toBe(`${segunda}T03:00:00.000Z`);
      expect(vagas.hoje(fuso, new Date(meiaNoite.getTime() - 1000)), fuso).toBe(domingo);
      expect(vagas.hoje(fuso, meiaNoite), fuso).toBe(segunda);
      const dom = gerarDia({ data: domingo, fuso, versoes: agenda.versoes, fechamentos: [] });
      expect(
        dom.vagas.map((v) => v.inicio.getTime()),
        fuso,
      ).toEqual([instanteLocal(domingo, '23:00', fuso).getTime(), instanteLocal(domingo, '23:30', fuso).getTime()]);
      expect(dom.vagas.at(-1)!.fim.getTime(), fuso).toBe(meiaNoite.getTime());
      // Às 23:40 de domingo: as do domingo já passaram; a primeira livre é a da meia-noite de segunda, no mês seguinte.
      const agora = instanteLocal(domingo, '23:40', fuso);
      const livres = await vagas.vagasLivres(db, { agendas: [agenda], tipo: 'PRIMEIRA_CONSULTA', solicitanteId: id.ubs, limite: 2, fuso, agora });
      expect(
        livres.map((v) => [v.data, v.inicioData.getTime()]),
        fuso,
      ).toEqual([
        [segunda, meiaNoite.getTime()],
        [segunda, instanteLocal(segunda, '00:30', fuso).getTime()],
      ]);
      const dia = await vagas.vagasDoDia(db, { agendaId: a.id, data: domingo, unidadeId: id.ubs, fuso, agora, podeMarcar: true });
      expect(
        dia.vagas.map((v) => v.situacao),
        fuso,
      ).toEqual(['PASSADA', 'PASSADA']);
      const seg = await vagas.vagasDoDia(db, { agendaId: a.id, data: segunda, unidadeId: id.ubs, fuso, agora, podeMarcar: true });
      expect(
        seg.vagas.map((v) => [v.inicio, v.situacao]),
        fuso,
      ).toEqual([
        [meiaNoite.toISOString(), 'LIVRE'],
        [instanteLocal(segunda, '00:30', fuso).toISOString(), 'LIVRE'],
      ]);
      expect(localDateString(meiaNoite, fuso), fuso).toBe(segunda);
    }
    // A marcação pela API na meia-noite da virada do mês: a data do agendamento é a de segunda (o mês seguinte).
    const p = await pessoa('Paciente da Meia Noite');
    const ag = (await marcar(a.id, p, instante(segunda, '00:00')).expect(201)).body;
    expect((await db.appointment.findUniqueOrThrow({ where: { id: ag.id } })).date.toISOString().slice(0, 10)).toBe(segunda);
    expect((await vagasDoDia(a.id, segunda)).ocupadas).toBe(1);
    expect((await vagasDoDia(a.id, domingo)).ocupadas).toBe(0);
  });

  it('escopo da unidade: a agenda, o bloqueio e o feriado de outra unidade respondem 404', async () => {
    const a = await criarAgenda({ turnos: UTEIS.map((d) => turnoHM(d, '08:00', '09:00', 30)) });
    const d = proximo(5, somarDias(hoje, 3));
    const b = (await t.http().post('/api/agenda/bloqueios').set(auth(gestora)).send({ escopo: 'AGENDA', agendaId: a.id, tipo: 'BLOQUEIO', diaInteiro: true, de: d, ate: d, motivo: 'Dedetização' }).expect(201)).body
      .bloqueio;
    const f = (
      await t
        .http()
        .post('/api/agenda/feriados')
        .set(auth(gestora))
        .send({ data: proximo(5, somarDias(d, 7)), nome: 'Festa da unidade', abrangencia: 'INSTITUCIONAL', tipo: 'FERIADO', unidadeId: id.ubs })
        .expect(201)
    ).body.feriado;
    const upa = (req: Pedido) => req.set(auth(gestoraUpa));
    const http = () => t.http();
    const grade = { vigenciaDe: hoje, turnos: [turnoHM(1, '08:00', '09:00', 30)] };
    const pedidos: [string, Pedido][] = [
      ['detalhe', upa(http().get(`/api/agenda/agendas/${a.id}`))],
      ['alterar', upa(http().patch(`/api/agenda/agendas/${a.id}`)).send({ nome: 'Outro nome' })],
      ['versão', upa(http().post(`/api/agenda/agendas/${a.id}/versoes`)).send({ motivo: 'Grade nova', ...grade })],
      ['encerrar', upa(http().post(`/api/agenda/agendas/${a.id}/encerrar`)).send({ motivo: 'Encerrar' })],
      ['reabrir', upa(http().post(`/api/agenda/agendas/${a.id}/reabrir`)).send({ motivo: 'Reabrir' })],
      ['copiar', upa(http().post(`/api/agenda/agendas/${a.id}/copiar`)).send({ profissionalId: id.medica, vigenciaDe: hoje })],
      ['vagas', upa(http().get(`/api/agenda/agendas/${a.id}/vagas`))],
      ['dias', upa(http().get(`/api/agenda/agendas/${a.id}/dias?de=${hoje}&ate=${hoje}`))],
      ['vagas-livres', upa(http().get(`/api/agenda/vagas-livres?agendaId=${a.id}&tipo=RETORNO`))],
      ['afetados', upa(http().get(`/api/agenda/afetados?agendaId=${a.id}`))],
      ['prévia', upa(http().post('/api/agenda/previa')).send({ agendaId: a.id, grade, de: hoje, ate: hoje })],
      ['bloqueio na agenda', upa(http().post('/api/agenda/bloqueios')).send({ escopo: 'AGENDA', agendaId: a.id, tipo: 'BLOQUEIO', diaInteiro: true, de: d, ate: d, motivo: 'Outra unidade' })],
      ['bloqueios da agenda', upa(http().get(`/api/agenda/bloqueios?agendaId=${a.id}`))],
      ['alterar bloqueio', upa(http().patch(`/api/agenda/bloqueios/${b.id}`)).send({ motivo: 'Outra unidade' })],
      ['desfazer bloqueio', upa(http().post(`/api/agenda/bloqueios/${b.id}/desfazer`)).send({ motivo: 'Outra unidade' })],
      ['histórico', upa(http().get(`/api/agenda/bloqueios/${b.id}/historico`))],
      ['alterar feriado', upa(http().patch(`/api/agenda/feriados/${f.id}`)).send({ nome: 'Outro feriado' })],
      ['remover feriado', upa(http().post(`/api/agenda/feriados/${f.id}/remover`)).send({ motivo: 'Outra unidade' })],
      ['feriado de outra unidade', upa(http().post('/api/agenda/feriados')).send({ data: d, nome: 'Feriado alheio', abrangencia: 'INSTITUCIONAL', tipo: 'FERIADO', unidadeId: id.ubs })],
    ];
    for (const [nome, p] of pedidos) expect((await p).status, nome).toBe(404);
    // A ausência de quem não é lotado na unidade da sessão: 422.
    const naoLotado = await upa(http().post('/api/agenda/bloqueios')).send({ escopo: 'PROFISSIONAL', profissionalId: id.social, tipo: 'FOLGA', diaInteiro: true, de: d, ate: d, motivo: 'Outra unidade' });
    expect([naoLotado.status, naoLotado.body.code]).toEqual([422, 'PROFISSIONAL_INVALIDO']);
    const daUpa = (await t.http().get('/api/agenda/agendas?situacao=TODAS').set(auth(gestoraUpa)).expect(200)).body as { id: string }[];
    expect(daUpa.some((x) => x.id === a.id)).toBe(false);
    expect((await t.http().get('/api/agenda/bloqueios').set(auth(gestoraUpa)).expect(200)).body.some((x: { id: string }) => x.id === b.id)).toBe(false);
    // O feriado de todas as unidades é da instituição: a gestora da UPA o mantém (e ele fecha a agenda da UBS).
    const geral = await t.http().post('/api/agenda/feriados').set(auth(gestoraUpa)).send({ data: d, nome: 'Feriado de todas', abrangencia: 'MUNICIPAL', tipo: 'FERIADO' }).expect(201);
    expect((await vagasDoDia(a.id, d)).feriados.map((x) => x.nome)).toContain('Feriado de todas');
    await t.http().post(`/api/agenda/feriados/${geral.body.feriado.id}/remover`).set(auth(gestora)).send({ motivo: 'Fim do teste' }).expect(200);
    // Nada mudou na agenda nem no bloqueio da UBS.
    expect((await t.http().get(`/api/agenda/agendas/${a.id}`).set(auth(gestora)).expect(200)).body).toMatchObject({ situacao: 'ATIVA', versoes: [expect.objectContaining({ numero: 1 })] });
    expect((await t.http().get(`/api/agenda/bloqueios/${b.id}/historico`).set(auth(gestora)).expect(200)).body).toHaveLength(1);
  });

  it('unidade externa: CNES provisório, sem lotação e fora do diretório, da administração, do aplicativo, do assistente e da negativa', async () => {
    const criada = await t.http().post('/api/agenda/unidades-solicitantes').set(auth(gestora)).send({ nome: 'Clínica Conveniada Teste' }).expect(201);
    expect(criada.body).toMatchObject({ nome: 'Clínica Conveniada Teste', externa: true, cnesProvisorio: true, ativa: true, tipo: 'UBS' });
    expect(criada.body.cnes).toMatch(/^X\d{6}$/);
    const externa = criada.body.id as string;
    expect(await auditou('agenda.unidade_externa', externa)).toBe(true);
    const ubs = await db.unit.findUniqueOrThrow({ where: { id: id.ubs } });
    expect((await t.http().post('/api/agenda/unidades-solicitantes').set(auth(gestora)).send({ nome: 'Clínica Repetida', cnes: ubs.cnes }).expect(409)).body.code).toBe('CNES_EM_USO');
    await t.http().patch(`/api/agenda/unidades-solicitantes/${id.ubs}`).set(auth(gestora)).send({ nome: 'Não muda' }).expect(404);
    const lista = (await t.http().get('/api/agenda/unidades-solicitantes').set(auth(recepcao)).expect(200)).body as { id: string; externa: boolean }[];
    expect(lista.at(-1)).toMatchObject({ id: externa, externa: true });
    expect(lista.some((u) => u.id === id.ubs && !u.externa)).toBe(true);

    // Pode ter vagas reservadas na grade.
    await criarAgenda({ turnos: [turnoHM(3, '08:00', '09:00', 30, { reservas: [{ unidadeId: externa, vagas: 1 }] })] });

    const diretorio = (await t.http().get('/api/directory').set(auth(recepcao)).expect(200)).body.units as { id: string }[];
    expect(diretorio.some((u) => u.id === id.ubs)).toBe(true);
    expect(diretorio.some((u) => u.id === externa)).toBe(false);
    const unidadesAdmin = (await t.http().get('/api/admin/units?includeInactive=true').set(auth(gestora)).expect(200)).body as { id: string }[];
    expect(unidadesAdmin.some((u) => u.id === externa)).toBe(false);
    await t.http().patch(`/api/admin/units/${externa}`).set(auth(gestora)).send({ name: 'Não muda aqui' }).expect(404);
    // A Administração não aceita o CNES provisório na unidade da rede.
    await t.http().patch(`/api/admin/units/${id.ubs2}`).set(auth(gestora)).send({ cnes: 'X000001' }).expect(400);
    const usuario = await t
      .http()
      .post('/api/admin/users')
      .set(auth(gestora))
      .send({ cpf: completeCpf('477299901'), name: 'Profissional Externo Teste', assignments: [{ unitId: externa, role: 'MEDICO', cbo: '225125' }] })
      .expect(422);
    expect(usuario.body.code).toBe('UNIDADE_EXTERNA');
    expect(await db.userAssignment.count({ where: { unitId: externa } })).toBe(0);
    const pacienteId = await pessoa('Paciente do Aplicativo');
    const doApp = await t.app.get(CitizenService).unidades({ tenant, db, patientId: pacienteId, ip: '127.0.0.1' });
    expect(doApp.some((u) => u.id === id.ubs)).toBe(true);
    expect(doApp.some((u) => u.id === externa)).toBe(false);
    const assistente = t.app.get(AssistantService) as unknown as { unidadesPublicas: (sys: unknown) => Promise<{ nome: string }[]> };
    const doAssistente = await assistente.unidadesPublicas({ tenant, db });
    expect(doAssistente.some((u) => u.nome === 'UBS Centro')).toBe(true);
    expect(doAssistente.some((u) => u.nome === 'Clínica Conveniada Teste')).toBe(false);
    const negativa = JSON.stringify(await t.app.get(NegativaService).unidadesNotificantes({ tenant, db } as RequestContext));
    expect(negativa).toContain(id.ubs);
    expect(negativa).not.toContain(externa);

    // Troca o provisório pelo CNES de verdade e desativa; o CNES inválido é 400.
    const alterada = await t.http().patch(`/api/agenda/unidades-solicitantes/${externa}`).set(auth(gestora)).send({ cnes: '9100017', ativa: false }).expect(200);
    expect(alterada.body).toMatchObject({ cnes: '9100017', cnesProvisorio: false, ativa: false });
    await t.http().patch(`/api/agenda/unidades-solicitantes/${externa}`).set(auth(gestora)).send({ cnes: '1111111' }).expect(400);
  });

  it('a tarefa agenda garante as linhas até o horizonte e recalcula de hoje em diante, também pelo tick', async () => {
    const a = await criarAgenda({ turnos: SEMANA.map((d) => turnoHM(d, '08:00', '10:00', 30)), horizonteDias: 20 });
    expect(await db.scheduleDay.count({ where: { scheduleId: a.id } })).toBe(21);
    let alvo = somarDias(hoje, 2);
    while (feriadoNacional(alvo)) alvo = somarDias(alvo, 1);
    await db.scheduleDay.deleteMany({ where: { scheduleId: a.id, date: { gte: dataDb(somarDias(hoje, 10)) } } });
    // A linha que a migração criou (ou que ficou velha) volta à conta da grade.
    await db.scheduleDay.updateMany({ where: { scheduleId: a.id, date: dataDb(alvo) }, data: { offered: 99, capacity: 99, source: 'MIGRACAO' } });
    await t.http().post('/api/jobs/tick?tasks=agenda').expect(401);
    const r = await t.http().post('/api/jobs/tick?tasks=agenda').set('x-omni-jobs', JOBS_SECRET).expect(200);
    expect(r.body.agenda[t.slug]).toMatchObject({ falhas: 0 });
    expect(r.body.agenda[t.slug].agendas).toBeGreaterThanOrEqual(1);
    expect(await db.scheduleDay.count({ where: { scheduleId: a.id } })).toBe(21);
    const corrigida = await db.scheduleDay.findUniqueOrThrow({ where: { scheduleId_date: { scheduleId: a.id, date: dataDb(alvo) } } });
    expect([corrigida.capacity, corrigida.offered, corrigida.source]).toEqual([4, 4, 'GRADE']);
  });

  it('as respostas antigas de /scheduling com uma agenda mista (fichas de manhã, hora marcada à tarde)', async () => {
    const d = proximo(3, somarDias(hoje, 3));
    const a = await criarAgenda({
      turnos: [
        turnoFichas(3, '07:00', '09:00', 4),
        turnoHM(3, '13:00', '14:00', 20, {
          cotas: [
            { tipo: 'PRIMEIRA_CONSULTA', cota: 2 },
            { tipo: 'RETORNO', cota: null },
          ],
        }),
      ],
      nome: 'Agenda mista de teste',
    });
    const antigas = (await t.http().get('/api/scheduling/schedules').set(auth(recepcao)).expect(200)).body as {
      id: string;
      slotMinutes: number | null;
      rules: { weekday: number; startTime: string; firstVisitQuota: number; returnQuota: number; tickets: number | null }[];
    }[];
    const mista = antigas.find((x) => x.id === a.id)!;
    expect(mista.slotMinutes).toBe(20);
    expect(mista.rules.map((r) => [r.weekday, r.startTime, r.tickets, r.firstVisitQuota, r.returnQuota])).toEqual([
      [3, '07:00', 4, 4, 4],
      [3, '13:00', null, 2, 3],
    ]);
    const slots = (await t.http().get(`/api/scheduling/schedules/${a.id}/slots?date=${d}`).set(auth(recepcao)).expect(200)).body;
    expect(slots.slots.map((s: { startsAt: string; ficha: number | null; status: string }) => [s.startsAt, s.ficha, s.status])).toEqual([
      [instante(d, '07:00'), 1, 'LIVRE'],
      [instante(d, '07:01'), 2, 'LIVRE'],
      [instante(d, '07:02'), 3, 'LIVRE'],
      [instante(d, '07:03'), 4, 'LIVRE'],
      [instante(d, '13:00'), null, 'LIVRE'],
      [instante(d, '13:20'), null, 'LIVRE'],
      [instante(d, '13:40'), null, 'LIVRE'],
    ]);
    expect(slots.quotas.map((q: { window: string; firstVisit: { quota: number } }) => [q.window, q.firstVisit.quota])).toEqual([
      ['07:00-09:00', 4],
      ['13:00-14:00', 2],
    ]);
    await t.http().get(`/api/scheduling/schedules/${a.id}/slots?date=2026-02-30`).set(auth(recepcao)).expect(400);
  });

  it('o AG04 de ontem não muda com feriado, bloqueio ou versão nova', async () => {
    const demo = ((await t.http().get('/api/agenda/agendas?texto=Carla').set(auth(recepcao)).expect(200)).body as { id: string; nome: string }[]).find((x) => x.nome === 'Clínica médica - Dra. Carla')!;
    let ontem = somarDias(hoje, -1);
    while (diaDaSemana(ontem) % 6 === 0 || feriadoNacional(ontem)) ontem = somarDias(ontem, -1);
    const antes = await vagasDoDia(demo.id, ontem);
    const calendario = await dias(demo.id, ontem, ontem);
    expect(antes.versao).toBe(1);
    expect(antes.oferecidas).toBe(12);
    const linha = async () => {
      const l = await db.scheduleDay.findUniqueOrThrow({ where: { scheduleId_date: { scheduleId: demo.id, date: dataDb(ontem) } }, include: { requesters: true } });
      return { versao: l.versionId, capacidade: l.capacity, bloqueadas: l.blocked, oferecidas: l.offered, motivo: l.closedReason, calculadaEm: l.computedAt, reservas: l.requesters };
    };
    const linhaAntes = await linha();

    await t.http().post('/api/agenda/feriados').set(auth(gestora)).send({ data: ontem, nome: 'Feriado lançado depois', abrangencia: 'MUNICIPAL', tipo: 'FERIADO' }).expect(201);
    await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(gestora))
      .send({ escopo: 'UNIDADE', tipo: 'BLOQUEIO', diaInteiro: false, de: hoje, ate: hoje, horaInicio: '23:00', horaFim: '23:30', motivo: 'Manutenção elétrica' })
      .expect(201);
    // O bloqueio que pede o passado não entra.
    await t.http().post('/api/agenda/bloqueios').set(auth(gestora)).send({ escopo: 'UNIDADE', tipo: 'BLOQUEIO', diaInteiro: true, de: ontem, ate: hoje, motivo: 'Pedido no passado' }).expect(422);
    const versao = await t
      .http()
      .post(`/api/agenda/agendas/${demo.id}/versoes`)
      .set(auth(gestora))
      .send({ motivo: 'Turno da tarde', vigenciaDe: hoje, turnos: UTEIS.map((d) => turnoHM(d, '13:00', '15:00', 20)) })
      .expect(201);
    expect(versao.body.encerradas).toEqual([{ numero: 1, vigenciaAte: somarDias(hoje, -1) }]);

    expect(await linha()).toEqual(linhaAntes);
    const depois = await vagasDoDia(demo.id, ontem);
    const retrato = (v: VagasDoDia) => [v.versao, v.capacidade, v.bloqueadas, v.oferecidas, v.ocupadas, v.fechadoPor];
    expect(retrato(depois)).toEqual(retrato(antes));
    expect(depois.feriados.map((f) => f.nome)).toContain('Feriado lançado depois');
    const doCalendario = (x: DiasDaAgenda) => x.dias.map((d) => [d.oferecidas, d.ocupadas, d.fechadoPor]);
    expect(doCalendario(await dias(demo.id, ontem, ontem))).toEqual(doCalendario(calendario));
  });
});
