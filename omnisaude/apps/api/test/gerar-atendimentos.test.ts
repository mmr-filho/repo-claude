import 'reflect-metadata';
import { RequestMethod, type Type } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import {
  cnsFromBase,
  completeCpf,
  instanteLocal,
  localDateString,
  ROTAS_ALTERADAS,
  ROTAS_ATENDIMENTO,
  somarDias,
  type DetalheAgenda,
  type DetalheAgendamento,
  type DiaDeAtendimentos,
  type LinhaDoDia,
  type ListaAtendimentos,
  type PreviaFechamento,
  type ResultadoChegadaEmLote,
  type ResultadoFechamento,
  type TurnoDaGrade,
} from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { PERMITE_ACADEMICO_KEY } from '../src/core/academico';
import { PERMISSION_KEY } from '../src/core/context';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { DestinosController } from '../src/modules/encaminhamentos/destinos.controller';
import { EncaminhamentosController } from '../src/modules/encaminhamentos/encaminhamentos.controller';
import { DiaController } from '../src/modules/gerar-atendimentos/dia.controller';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * Gerar Atendimentos (docs/ATENDIMENTO.md, seções 5.2 e 9.2): os controladores da etapa API-FLUXOS conferidos com o
 * contrato; o dia da unidade com a situação e as ações de cada agendado; a chegada em lote (registrada, já registrada e
 * recusada, cada uma na sua transação); as chegadas em lote simultâneas do mesmo agendamento; o fuso (o lote preparado
 * antes da meia-noite e enviado depois); o fechamento do dia (só as vencidas, idempotente, o resumo) e os fechamentos
 * simultâneos, com o lote e sem ele. Cada cenário usa as suas pessoas e os seus agendamentos: a demonstração tem outros
 * na UBS (as asserções são sobre os ids de cada teste); o fechamento sequencial usa a UPA e os simultâneos o hospital.
 */
const enabled = await pgAvailable();

// ─── As rotas da etapa (sem banco) ────────────────────────────────────────────

interface RotaDeclarada {
  metodo: string;
  caminho: string;
  permissoes: string[];
  status: number;
  academico: boolean;
}

const juntar = (...partes: string[]) => `/${partes.join('/')}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');

function rotasDoControlador(controlador: Type): RotaDeclarada[] {
  const base = String(Reflect.getMetadata(PATH_METADATA, controlador) ?? '');
  const proto = controlador.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).flatMap((nome) => {
    const fn = proto[nome];
    if (typeof fn !== 'function' || nome === 'constructor') return [];
    const caminho = Reflect.getMetadata(PATH_METADATA, fn) as string | string[] | undefined;
    const metodo = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined;
    if (caminho === undefined || metodo === undefined) return [];
    const status = (Reflect.getMetadata(HTTP_CODE_METADATA, fn) as number | undefined) ?? (metodo === RequestMethod.POST ? 201 : 200);
    const permissoes = [...((Reflect.getMetadata(PERMISSION_KEY, fn) as string[] | undefined) ?? (Reflect.getMetadata(PERMISSION_KEY, controlador) as string[] | undefined) ?? [])].sort();
    const academico = Reflect.getMetadata(PERMITE_ACADEMICO_KEY, fn) === true || Reflect.getMetadata(PERMITE_ACADEMICO_KEY, controlador) === true;
    return (Array.isArray(caminho) ? caminho : [caminho]).map((c) => ({ metodo: RequestMethod[metodo], caminho: juntar(base, c), permissoes, status, academico }));
  });
}

function controladoresDaApi(): Type[] {
  const vistos = new Set<unknown>();
  const controladores = new Set<Type>();
  const visitar = (m: unknown) => {
    const mod = (m && typeof m === 'object' && 'module' in m ? (m as { module: unknown }).module : m) as Type | undefined;
    if (!mod || vistos.has(mod)) return;
    vistos.add(mod);
    for (const c of (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, mod) as Type[] | undefined) ?? []) controladores.add(c);
    for (const i of (Reflect.getMetadata(MODULE_METADATA.IMPORTS, mod) as unknown[] | undefined) ?? []) visitar(i);
  };
  visitar(AppModule);
  return [...controladores];
}

const chave = (r: { metodo: string; caminho: string }) => `${r.metodo} ${r.caminho}`;

describe('gerar atendimentos: as rotas da etapa API-FLUXOS conferidas com o contrato', () => {
  it('os três controladores declaram exatamente as 15 rotas da etapa: método, caminho, permissões, status e sem o acadêmico', () => {
    const daEtapa = ROTAS_ATENDIMENTO.filter((r) => r.etapa === 'API-FLUXOS');
    expect(daEtapa).toHaveLength(15);
    const declaradas = [DiaController, DestinosController, EncaminhamentosController].flatMap(rotasDoControlador);
    const esperado = daEtapa.map((r) => ({ metodo: r.metodo, caminho: r.caminho, permissoes: [...r.permissoes].sort(), status: r.status, academico: r.academico }));
    const ordem = (a: RotaDeclarada, b: RotaDeclarada) => chave(a).localeCompare(chave(b));
    expect(declaradas.sort(ordem)).toEqual(esperado.sort(ordem));
    expect(declaradas.filter((r) => r.academico)).toEqual([]);
    // Os controladores estão registrados (o AppModule os alcança) e nenhuma outra rota da API repete uma da etapa.
    const todas = controladoresDaApi().flatMap(rotasDoControlador).map(chave);
    for (const r of daEtapa)
      expect(
        todas.filter((k) => k === chave(r)),
        chave(r),
      ).toHaveLength(1);
  });

  it('a rota que muda na etapa (ROTAS_ALTERADAS): a unificação continua com paciente.unificar e sem o acadêmico', () => {
    const daEtapa = ROTAS_ALTERADAS.filter((r) => r.etapa === 'API-FLUXOS');
    expect(daEtapa.map(chave)).toEqual(['POST /patients/:id/merge']);
    const porChave = new Map(
      controladoresDaApi()
        .flatMap(rotasDoControlador)
        .map((r) => [chave(r), r]),
    );
    for (const r of daEtapa) {
      const d = porChave.get(chave(r));
      expect(d, `${chave(r)} não existe na API`).toBeDefined();
      expect({ permissoes: d!.permissoes, academico: d!.academico }).toEqual({ permissoes: [...r.permissoes].sort(), academico: r.academico });
    }
  });
});

// ─── O dia, o lote e o fechamento (com banco) ─────────────────────────────────

type Turno = Omit<TurnoDaGrade, 'id'>;
type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;
const COTAS_LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const todoDia = (inicio: string, fim: string): Turno[] =>
  [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, inicio, fim, modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario: 1, fichas: null, cotas: COTAS_LIVRES, reservas: [] }));
const endereco = { cep: '77405080', street: 'Rua do Dia', number: '80', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const UBS = 'UBS Centro';
const UPA = 'UPA 24h Norte';
const HOSPITAL = 'Hospital Municipal São Lucas';

describe.runIf(enabled)('gerar atendimentos: o dia, a chegada em lote e o fechamento (API-FLUXOS)', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  const tk = { recepcao: '', gestora: '', medica: '', enfermeiro: '', social: '', academica: '', recepcaoUpa: '', gestoraUpa: '', medicaUpa: '', gestoraHosp: '', socialHosp: '' };
  const id = { medica: '', gestora: '', recepcao: '', ubs: '', upa: '', hosp: '' };
  const ag = { ubs: null as unknown as DetalheAgenda, upa: null as unknown as DetalheAgenda, hosp: null as unknown as DetalheAgenda };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();
  const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);

  beforeAll(async () => {
    t = await startTestApp('gerardia');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    const usuario = async (key: string) => (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === key)!.cpf } })).id;
    id.medica = await usuario('medica');
    id.gestora = await usuario('gestora');
    id.recepcao = await usuario('recepcao');
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: UBS } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: UPA } })).id;
    id.hosp = (await db.unit.findFirstOrThrow({ where: { name: HOSPITAL } })).id;
    tk.recepcao = await t.login('recepcao', UBS, 'RECEPCAO');
    tk.gestora = await t.login('gestora', UBS, 'GESTOR');
    tk.medica = await t.login('medica', UBS, 'MEDICO');
    tk.enfermeiro = await t.login('enfermeiro', UBS, 'ENFERMAGEM');
    tk.social = await t.login('social', UBS, 'SERVICO_SOCIAL');
    tk.academica = await t.login('academica', UBS, 'ACADEMICO');
    tk.recepcaoUpa = await t.login('recepcao', UPA, 'RECEPCAO');
    tk.gestoraUpa = await t.login('gestora', UPA, 'GESTOR');
    tk.medicaUpa = await t.login('medica', UPA, 'MEDICO');
    tk.gestoraHosp = await t.login('gestora', HOSPITAL, 'GESTOR');
    tk.socialHosp = await t.login('social', HOSPITAL, 'SERVICO_SOCIAL');
    ag.ubs = await criarAgenda(tk.gestora, 'Clínica médica do dia', todoDia('07:00', '18:00'));
    ag.upa = await criarAgenda(tk.gestoraUpa, 'Clínica médica do fechamento', todoDia('07:00', '18:00'));
    ag.hosp = await criarAgenda(tk.gestoraHosp, 'Clínica médica do hospital', todoDia('07:00', '18:00'));
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  async function criarAgenda(token: string, nome: string, turnos: Turno[]) {
    const r = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(token))
      .send({ profissionalId: id.medica, cbo: '225125', nome, horizonteDias: 30, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgenda;
  }

  /** Pessoa sintética (CPF e CNS gerados com dígitos válidos). */
  async function pessoa(nome: string) {
    seq++;
    const cpf = completeCpf(`4793${String(seq).padStart(5, '0')}`);
    const cns = cnsFromBase(`2793${String(seq).padStart(7, '0')}`);
    const r = await t.http().post('/api/patients').set(auth(tk.recepcao)).send({ name: nome, birthDate: '1961-04-12', sex: 'F', cpf, cns, motherName: 'Mae Dia Teste', address: endereco, confirmNotDuplicate: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  /** Troca o relógio da agenda (AgendasService.agora, o de todos os serviços da agenda, do atendimento e do dia) enquanto `fn` roda. */
  async function comRelogio<T>(quando: string, fn: () => Promise<T>): Promise<T> {
    const agendas = t.app.get(AgendasService);
    const antes = agendas.agora;
    const fixo = new Date(quando).getTime();
    agendas.agora = () => new Date(fixo);
    try {
      return await fn();
    } finally {
      agendas.agora = antes;
    }
  }

  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const get = (url: string, token: string, query: Record<string, string> = {}) => t.http().get(url).query(query).set(auth(token));
  const erro = (r: Resposta) => [r.status, r.body?.code];
  const caminhos = (r: Resposta) => ((r.body?.details ?? []) as { path: string }[]).map((x) => x.path).sort();

  /** Marca às 06:00 de hoje (antes de todos os horários) na agenda pedida, com a recepção da unidade. */
  async function marcado(agenda: DetalheAgenda, token: string, pacienteId: string, hora: string) {
    const r = await comRelogio(instante(hoje, '06:00'), () => post('/api/agenda/agendamentos', token, { agendaId: agenda.id, pacienteId, inicio: instante(hoje, hora), tipo: 'PRIMEIRA_CONSULTA' }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgendamento;
  }
  const naUbs = async (nome: string, hora: string) => marcado(ag.ubs, tk.recepcao, await pessoa(nome), hora);
  const naUpa = async (nome: string, hora: string) => marcado(ag.upa, tk.recepcaoUpa, await pessoa(nome), hora);
  const noHospital = async (nome: string, hora: string) => marcado(ag.hosp, tk.socialHosp, await pessoa(nome), hora);

  async function dia(token: string, query: Record<string, string> = {}) {
    const r = await get('/api/atendimento/dia', token, query);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as DiaDeAtendimentos;
  }
  const lote = (ids: string[], token = tk.recepcao) => post('/api/atendimento/dia/chegadas', token, { agendamentoIds: ids });
  async function loteOk(ids: string[], token = tk.recepcao) {
    const r = await lote(ids, token);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as ResultadoChegadaEmLote;
  }
  async function previa(token: string, query: Record<string, string> = {}) {
    const r = await get('/api/atendimento/dia/fechamento', token, query);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as PreviaFechamento;
  }
  const fechar = (token: string, data: string = hoje) => post('/api/atendimento/dia/fechamento', token, { data });
  async function fechado(token: string, data: string = hoje) {
    const r = await fechar(token, data);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as ResultadoFechamento;
  }
  const situacao = async (agendamentoId: string) => (await db.appointment.findUniqueOrThrow({ where: { id: agendamentoId }, select: { status: true } })).status;
  const eventos = async (agendamentoId: string, tipo: string) => db.appointmentEvent.count({ where: { appointmentId: agendamentoId, kind: tipo } });
  const auditou = (action: string, where: { entityId?: string; unitId?: string } = {}) => db.auditEntry.count({ where: { action, ...where } });
  const linhaDe = (d: DiaDeAtendimentos, agendamentoId: string) => d.linhas.find((l) => l.agendamento.id === agendamentoId);

  it('o dia: cada agendado com a situação no dia e as ações, a contagem dos filtros e as agendas; a agenda, o profissional e a data filtram', async () => {
    const g1 = await naUbs('Alzira Chega Dia Teste', '07:00');
    const g2 = await naUbs('Berenice Confirma Dia Teste', '07:30');
    const g3 = await naUbs('Cassandra Cancela Dia Teste', '08:00');
    const g4 = await naUbs('Diva Falta Dia Teste', '08:30');
    const g5 = await naUbs('Eneida Agendada Dia Teste', '09:00');
    await comRelogio(instante(hoje, '06:30'), async () => {
      expect((await post(`/api/agenda/agendamentos/${g2.id}/confirmar`, tk.recepcao, { canal: 'TELEFONE' })).status).toBe(200);
      expect((await post(`/api/agenda/agendamentos/${g3.id}/cancelar`, tk.recepcao, { motivo: 'A pessoa pediu para desmarcar', canal: 'TELEFONE' })).status).toBe(200);
      expect((await post(`/api/agenda/agendamentos/${g1.id}/chegada`, tk.recepcao)).status).toBe(200);
    });
    const falta = await comRelogio(instante(hoje, '08:45'), () => post(`/api/agenda/agendamentos/${g4.id}/falta`, tk.recepcao));
    expect(falta.status, JSON.stringify(falta.body)).toBe(200);

    const d = await comRelogio(instante(hoje, '08:50'), () => dia(tk.recepcao, { agendaId: ag.ubs.id }));
    expect(d.data).toBe(hoje);
    expect(d.linhas.map((l) => l.agendamento.id)).toEqual([g1.id, g2.id, g3.id, g4.id, g5.id]);
    const resumo = (l: LinhaDoDia) => ({ situacao: l.situacao, agendamento: l.agendamento.situacao, acoes: l.acoes, atendimento: l.atendimento ? { tipo: l.atendimento.tipo, situacao: l.atendimento.situacao } : null });
    expect(d.linhas.map(resumo)).toEqual([
      { situacao: 'CHEGOU', agendamento: 'ATENDIDO', acoes: { chegada: false, chegadaTardia: false, desfazerChegada: true }, atendimento: { tipo: 'AMBULATORIAL', situacao: 'ABERTO' } },
      { situacao: 'CONFIRMADO', agendamento: 'CONFIRMADO', acoes: { chegada: true, chegadaTardia: false, desfazerChegada: false }, atendimento: null },
      { situacao: 'CANCELADO', agendamento: 'CANCELADO', acoes: { chegada: false, chegadaTardia: false, desfazerChegada: false }, atendimento: null },
      { situacao: 'FALTOU', agendamento: 'FALTOU', acoes: { chegada: false, chegadaTardia: true, desfazerChegada: false }, atendimento: null },
      { situacao: 'AGENDADO', agendamento: 'AGENDADO', acoes: { chegada: true, chegadaTardia: false, desfazerChegada: false }, atendimento: null },
    ]);
    const l1 = linhaDe(d, g1.id)!;
    expect(l1.agendamento).toMatchObject({ codigo: g1.codigo, inicio: instante(hoje, '07:00'), rotulo: '07:00', ficha: null, encaixe: false, tipo: { codigo: 'PRIMEIRA_CONSULTA' } });
    expect(l1.agendamento.agenda).toMatchObject({ id: ag.ubs.id, nome: 'Clínica médica do dia' });
    expect(l1.agendamento.profissional).toEqual({ id: id.medica, nome: 'Carla Menezes Médica', ativo: true });
    expect(l1.agendamento.paciente).toMatchObject({ nome: 'Alzira Chega Dia Teste' });
    expect(l1.agendamento.chegadaEm).not.toBeNull();
    expect(linhaDe(d, g2.id)!.agendamento.confirmadoEm).not.toBeNull();
    expect(d.porFiltro).toEqual({ TODOS: 5, A_CHEGAR: 2, PRESENTES: 1, CONCLUIDOS: 0, FALTAS: 1, CANCELADOS: 1 });
    expect(d.agendas.find((a) => a.id === ag.ubs.id)).toMatchObject({ nome: 'Clínica médica do dia', profissional: { id: id.medica, ativo: true } });
    expect(d.fechamento).toBeNull();

    // Sem filtro: o dia inteiro da unidade (com os desta agenda); o profissional filtra; outro dia não os traz.
    const todos = await dia(tk.recepcao);
    for (const g of [g1, g2, g3, g4, g5]) expect(linhaDe(todos, g.id), g.id).toBeDefined();
    expect((await dia(tk.recepcao, { profissionalId: id.medica })).linhas.filter((l) => l.agendamento.agenda.id === ag.ubs.id)).toHaveLength(5);
    expect((await dia(tk.recepcao, { profissionalId: id.gestora })).linhas).toEqual([]);
    expect((await dia(tk.recepcao, { data: somarDias(hoje, 1), agendaId: ag.ubs.id })).linhas).toEqual([]);
    // A gestão gera atendimentos e desfaz a chegada; a agenda de outra unidade não aparece na sessão da UPA.
    const gestao = await dia(tk.gestora, { agendaId: ag.ubs.id });
    expect(gestao.linhas.map((l) => l.acoes.chegada)).toEqual([false, true, false, false, true]);
    expect(linhaDe(gestao, g1.id)!.acoes.desfazerChegada).toBe(true);
    expect((await dia(tk.recepcaoUpa, { agendaId: ag.ubs.id })).linhas).toEqual([]);
    // Quem não gera atendimentos não vê o dia; o filtro inválido é 400.
    for (const token of [tk.medica, tk.enfermeiro, tk.social, tk.academica]) expect((await get('/api/atendimento/dia', token)).status).toBe(403);
    const invalido = await get('/api/atendimento/dia', tk.recepcao, { data: '2026-02-30', agendaId: 'x' });
    expect(erro(invalido)).toEqual([400, 'VALIDACAO']);
    expect(caminhos(invalido)).toEqual(['agendaId', 'data']);
  });

  it('a chegada em lote: registrada, já registrada e recusada (o código, a mensagem e o atendimento que impede), cada uma na sua transação', async () => {
    const registra = await naUbs('Fabiana Registra Lote Teste', '09:30');
    const jaChegou = await naUbs('Gilda Ja Chegou Lote Teste', '10:00');
    const cancelado = await naUbs('Heloisa Cancelada Lote Teste', '10:30');
    const comUrgencia = await naUbs('Iracema Urgencia Lote Teste', '11:00');
    const outraUnidade = await noHospital('Joana Outra Unidade Lote Teste', '17:30');
    const antes = await post(`/api/agenda/agendamentos/${jaChegou.id}/chegada`, tk.recepcao);
    expect(antes.status, JSON.stringify(antes.body)).toBe(200);
    const canc = await comRelogio(instante(hoje, '06:30'), () => post(`/api/agenda/agendamentos/${cancelado.id}/cancelar`, tk.recepcao, { motivo: 'A pessoa pediu para desmarcar', canal: 'RECEPCAO' }));
    expect(canc.status, JSON.stringify(canc.body)).toBe(200);
    const urgencia = await post('/api/reception/check-in', tk.recepcao, { patientId: comUrgencia.paciente.id, kind: 'URGENCIA', semAgendamento: true });
    expect(urgencia.status, JSON.stringify(urgencia.body)).toBe(201);
    const inexistente = '00000000-0000-4000-8000-000000000001';
    const lotesAntes = await auditou('atendimento.chegada_lote');

    // O repetido conta uma vez; a ordem do pedido é a dos itens.
    const r = await loteOk([registra.id, jaChegou.id, cancelado.id, comUrgencia.id, outraUnidade.id, inexistente, registra.id]);
    expect(r.itens.map((i) => [i.agendamentoId, i.resultado, i.erro?.codigo ?? null])).toEqual([
      [registra.id, 'REGISTRADA', null],
      [jaChegou.id, 'JA_REGISTRADA', null],
      [cancelado.id, 'RECUSADA', 'SITUACAO_NAO_PERMITE'],
      [comUrgencia.id, 'RECUSADA', 'ATENDIMENTO_ABERTO'],
      [outraUnidade.id, 'RECUSADA', 'NAO_ENCONTRADO'],
      [inexistente, 'RECUSADA', 'NAO_ENCONTRADO'],
    ]);
    expect([r.registradas, r.jaRegistradas, r.recusadas]).toEqual([1, 1, 4]);
    const enc = await db.encounter.findUniqueOrThrow({ where: { appointmentId: registra.id } });
    expect(r.itens[0]).toMatchObject({ atendimento: { id: enc.id, tipo: 'AMBULATORIAL', situacao: 'ABERTO' }, erro: null });
    expect(r.itens[1]!.atendimento?.id).toBe(antes.body.atendimentoId);
    expect(r.itens[2]!.erro!.mensagem).toContain('cancelado');
    expect(r.itens[2]!.atendimento).toBeNull();
    // Na recusa por atendimento aberto, o que impede (a tela leva a ele).
    expect(r.itens[3]).toMatchObject({ atendimento: { id: urgencia.body.id, tipo: 'URGENCIA', situacao: 'ABERTO' } });
    expect(r.itens[4]!.erro!.mensagem).toBe('Agendamento não encontrado(a)');

    // Cada uma na sua transação: a registrada ficou, as recusadas ficaram como estavam.
    expect(await situacao(registra.id)).toBe('ATENDIDO');
    expect([await situacao(cancelado.id), await situacao(comUrgencia.id), await situacao(outraUnidade.id)]).toEqual(['CANCELADO', 'AGENDADO', 'AGENDADO']);
    expect(await db.encounter.count({ where: { patientId: comUrgencia.paciente.id } })).toBe(1);
    expect(await db.encounter.count({ where: { appointmentId: jaChegou.id } })).toBe(1);
    expect([await eventos(registra.id, 'CHEGADA'), await eventos(jaChegou.id, 'CHEGADA')]).toEqual([1, 1]);
    expect(await auditou('agenda.chegada', { entityId: enc.id })).toBe(1);
    expect(await auditou('atendimento.chegada_lote')).toBe(lotesAntes + 1);

    // O lote vazio, o inválido e o grande; quem não gera atendimentos.
    const vazio = await lote([]);
    expect(erro(vazio)).toEqual([400, 'VALIDACAO']);
    expect(caminhos(vazio)).toEqual(['agendamentoIds']);
    expect(erro(await lote(['nao-e-um-id']))).toEqual([400, 'VALIDACAO']);
    const grande = Array.from({ length: 201 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect(erro(await lote(grande))).toEqual([422, 'LOTE_GRANDE']);
    // Até 200 (sem contar o repetido) o lote vai: cada item é conferido e recusado sozinho.
    const limite = await loteOk([...grande.slice(0, 200), grande[0]!]);
    expect([limite.itens.length, limite.recusadas]).toEqual([200, 200]);
    expect((await lote([registra.id], tk.medica)).status).toBe(403);
    expect((await lote([registra.id], tk.social)).status).toBe(403);
    expect(await auditou('atendimento.chegada_lote')).toBe(lotesAntes + 2);
  });

  it('chegadas em lote simultâneas do mesmo agendamento dão um atendimento (também na ordem trocada)', async () => {
    const um = await naUbs('Karina Simultanea Lote Teste', '12:00');
    const [r1, r2] = await Promise.all([lote([um.id]), lote([um.id], tk.gestora)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const itens = [(r1.body as ResultadoChegadaEmLote).itens[0]!, (r2.body as ResultadoChegadaEmLote).itens[0]!];
    expect(itens.map((i) => i.resultado).sort()).toEqual(['JA_REGISTRADA', 'REGISTRADA']);
    expect(itens[0]!.atendimento!.id).toBe(itens[1]!.atendimento!.id);
    expect(await db.encounter.count({ where: { appointmentId: um.id } })).toBe(1);
    expect(await eventos(um.id, 'CHEGADA')).toBe(1);

    // Dois lotes com os mesmos dois agendamentos em ordens trocadas: cada um na sua transação, sem impasse.
    const x = await naUbs('Leticia Ordem Trocada Lote Teste', '12:30');
    const y = await naUbs('Marta Ordem Trocada Lote Teste', '13:00');
    const [a, b] = await Promise.all([loteOk([x.id, y.id]), loteOk([y.id, x.id], tk.gestora)]);
    for (const g of [x, y]) {
      const resultados = [...a.itens, ...b.itens].filter((i) => i.agendamentoId === g.id);
      expect(resultados.map((i) => i.resultado).sort(), g.id).toEqual(['JA_REGISTRADA', 'REGISTRADA']);
      expect(await db.encounter.count({ where: { appointmentId: g.id } })).toBe(1);
      expect(await situacao(g.id)).toBe('ATENDIDO');
    }
    expect(a.registradas + b.registradas).toBe(2);
  });

  it('o fuso: o dia é o da instituição; o lote preparado antes da meia-noite e enviado depois recusa cada item (CHEGADA_FORA_DO_DIA)', async () => {
    const amanha = somarDias(hoje, 1);
    const tarde = await naUbs('Nair Fuso Lote Teste', '13:30');
    const noite = await naUbs('Odete Fuso Noite Teste', '14:00');
    // Às 23:30 a data em UTC já é a de amanhã, mas no fuso da instituição ainda é hoje: a chegada é registrada.
    expect(instante(hoje, '23:30').slice(0, 10)).toBe(amanha);
    const tardeDaNoite = await comRelogio(instante(hoje, '23:30'), () => loteOk([noite.id]));
    expect(tardeDaNoite.itens[0]).toMatchObject({ resultado: 'REGISTRADA', erro: null });
    // Às 23:55 a tela mostra o dia de hoje, com a chegada permitida: o lote é preparado.
    const preparado = await comRelogio(instante(hoje, '23:55'), () => dia(tk.recepcao, { agendaId: ag.ubs.id }));
    expect(preparado.data).toBe(hoje);
    expect(linhaDe(preparado, tarde.id)!.acoes.chegada).toBe(true);
    // Enviado às 00:05: o dia virou no fuso da instituição e o item é recusado; o agendamento fica como estava.
    const enviado = await comRelogio(instante(amanha, '00:05'), () => loteOk([tarde.id]));
    expect(enviado.itens[0]).toMatchObject({ agendamentoId: tarde.id, resultado: 'RECUSADA', atendimento: null, erro: { codigo: 'CHEGADA_FORA_DO_DIA' } });
    expect(await situacao(tarde.id)).toBe('AGENDADO');
    expect(await db.encounter.count({ where: { appointmentId: tarde.id } })).toBe(0);
    // Sem data, às 00:05 o dia já é o de amanhã (sem os agendamentos de hoje); a data pedida continua valendo.
    const depois = await comRelogio(instante(amanha, '00:05'), () => dia(tk.recepcao, { agendaId: ag.ubs.id }));
    expect(depois.data).toBe(amanha);
    expect(linhaDe(depois, tarde.id)).toBeUndefined();
    const ontem = await comRelogio(instante(amanha, '00:05'), () => dia(tk.recepcao, { agendaId: ag.ubs.id, data: hoje }));
    expect(linhaDe(ontem, tarde.id)!.acoes.chegada).toBe(false);
  });

  it('o fechamento do dia: a prévia, só as vencidas viram falta, o resumo, idempotente; refeito mais tarde lança as que venceram depois', async () => {
    // A UPA não tem agendamento hoje na demonstração: o dia de lá é só deste teste (os atendimentos abertos da fila, sim).
    expect(await db.appointment.count({ where: { unitId: id.upa, date: dataDb(hoje) } })).toBe(0);
    const base = await comRelogio(instante(hoje, '09:00'), () => previa(tk.gestoraUpa));
    expect(base).toMatchObject({ data: hoje, faltasALancar: 0, aindaNoHorario: 0, fechamento: null });

    const sete = await naUpa('Paula Vencida Fechamento Teste', '07:00');
    const seteMeia = await naUpa('Quiteria Confirmada Fechamento Teste', '07:30');
    const oito = await naUpa('Rosana Chegou Fechamento Teste', '08:00');
    const oitoMeia = await naUpa('Sonia Cancelada Fechamento Teste', '08:30');
    const onzeMeia = await naUpa('Tereza No Horario Fechamento Teste', '11:30');
    await comRelogio(instante(hoje, '06:30'), async () => {
      expect((await post(`/api/agenda/agendamentos/${seteMeia.id}/confirmar`, tk.recepcaoUpa, {})).status).toBe(200);
      expect((await post(`/api/agenda/agendamentos/${oitoMeia.id}/cancelar`, tk.recepcaoUpa, { motivo: 'A pessoa pediu para desmarcar', canal: 'TELEFONE' })).status).toBe(200);
    });
    const chegou = await comRelogio(instante(hoje, '07:55'), () => post(`/api/agenda/agendamentos/${oito.id}/chegada`, tk.recepcaoUpa));
    expect(chegou.status, JSON.stringify(chegou.body)).toBe(200);

    // A prévia às 09:00: as duas vencidas (agendada e confirmada) viram falta; a das 11:30 ainda está no horário.
    const p = await comRelogio(instante(hoje, '09:00'), () => previa(tk.recepcaoUpa));
    expect(p).toEqual({ data: hoje, faltasALancar: 2, aindaNoHorario: 1, abertosDoDia: base.abertosDoDia + 1, pendentesAnteriores: base.pendentesAnteriores, fechamento: null });
    expect(await situacao(sete.id)).toBe('AGENDADO');

    const r1 = await comRelogio(instante(hoje, '09:00'), () => fechado(tk.gestoraUpa));
    expect(r1.faltasLancadas).toBe(2);
    expect(r1.fechamento).toMatchObject({ data: hoje, vezes: 1, primeiroEm: instante(hoje, '09:00'), ultimoEm: instante(hoje, '09:00'), primeiroPor: { id: id.gestora }, ultimoPor: { id: id.gestora } });
    expect(r1.fechamento.resumo).toMatchObject({ agendados: 4, chegadas: 1, faltas: 2, faltasLancadas: 2, deixadosAbertos: base.abertosDoDia + 1, pendentesAnteriores: base.pendentesAnteriores });
    expect([await situacao(sete.id), await situacao(seteMeia.id), await situacao(oito.id), await situacao(oitoMeia.id), await situacao(onzeMeia.id)]).toEqual(['FALTOU', 'FALTOU', 'ATENDIDO', 'CANCELADO', 'AGENDADO']);
    expect(await db.appointment.findUniqueOrThrow({ where: { id: sete.id } })).toMatchObject({ noShowBy: id.gestora, noShowAt: new Date(instante(hoje, '09:00')) });
    // O fechamento não encerra nenhum atendimento: o de quem chegou continua aberto.
    expect((await db.encounter.findUniqueOrThrow({ where: { id: chegou.body.atendimentoId } })).status).toBe('ABERTO');

    // De novo, às 09:10 e pela recepção: nada a lançar, mais uma vez; quem fechou primeiro fica.
    const r2 = await comRelogio(instante(hoje, '09:10'), () => fechado(tk.recepcaoUpa));
    expect(r2.faltasLancadas).toBe(0);
    expect(r2.fechamento).toMatchObject({ vezes: 2, primeiroEm: instante(hoje, '09:00'), primeiroPor: { id: id.gestora }, ultimoEm: instante(hoje, '09:10'), ultimoPor: { id: id.recepcao } });
    expect(r2.fechamento.resumo).toMatchObject({ agendados: 4, chegadas: 1, faltas: 2, faltasLancadas: 0 });
    expect([await eventos(sete.id, 'FALTA'), await eventos(seteMeia.id, 'FALTA')]).toEqual([1, 1]);
    expect(await situacao(onzeMeia.id)).toBe('AGENDADO');

    // Ao meio-dia, a das 11:30 venceu: o fechamento refeito a lança.
    const p3 = await comRelogio(instante(hoje, '12:00'), () => previa(tk.gestoraUpa));
    expect(p3).toMatchObject({ faltasALancar: 1, aindaNoHorario: 0, fechamento: { vezes: 2 } });
    const r3 = await comRelogio(instante(hoje, '12:00'), () => fechado(tk.gestoraUpa));
    expect(r3.faltasLancadas).toBe(1);
    expect(r3.fechamento).toMatchObject({ vezes: 3, ultimoEm: instante(hoje, '12:00') });
    expect(r3.fechamento.resumo).toMatchObject({ agendados: 4, chegadas: 1, faltas: 3, faltasLancadas: 1 });
    expect(await situacao(onzeMeia.id)).toBe('FALTOU');

    // Uma linha por unidade e dia; a trilha de cada fechamento; o dia mostra o fechamento e a chegada tardia da falta de hoje.
    const linha = await db.dayClosing.findUniqueOrThrow({ where: { unitId_date: { unitId: id.upa, date: dataDb(hoje) } } });
    expect(linha).toMatchObject({ runs: 3, firstClosedBy: id.gestora, closedBy: id.gestora });
    expect(await auditou('atendimento.fechar_dia', { entityId: linha.id })).toBe(3);
    expect(await auditou('agenda.baixa_faltas', { unitId: id.upa })).toBe(2);
    const d = await comRelogio(instante(hoje, '12:05'), () => dia(tk.recepcaoUpa, { agendaId: ag.upa.id }));
    expect(d.fechamento).toMatchObject({ data: hoje, vezes: 3, resumo: { faltas: 3 } });
    expect(linhaDe(d, sete.id)).toMatchObject({ situacao: 'FALTOU', acoes: { chegada: false, chegadaTardia: true } });
    // A prévia de hoje já mostra o fechamento; a UBS continua sem fechar.
    expect((await previa(tk.recepcaoUpa)).fechamento).toMatchObject({ vezes: 3 });
    expect((await previa(tk.recepcao)).fechamento).toBeNull();
  });

  it('o fechamento confere o dia: futuro (422), além dos 7 dias (422), vazio ou inválido (400); só quem gera atendimentos', async () => {
    const amanha = somarDias(hoje, 1);
    expect(erro(await fechar(tk.gestoraUpa, amanha))).toEqual([422, 'DIA_FUTURO']);
    expect(erro(await fechar(tk.gestoraUpa, somarDias(hoje, -8)))).toEqual([422, 'FECHAMENTO_FORA_DO_PRAZO']);
    for (const data of ['', '2026-02-30', '10/12/2026']) {
      const r = await fechar(tk.gestoraUpa, data);
      expect(erro(r), data).toEqual([400, 'VALIDACAO']);
      expect(caminhos(r)).toEqual(['data']);
    }
    expect(erro(await post('/api/atendimento/dia/fechamento', tk.gestoraUpa, {}))).toEqual([400, 'VALIDACAO']);
    expect(erro(await get('/api/atendimento/dia/fechamento', tk.gestoraUpa, { data: amanha }))).toEqual([422, 'DIA_FUTURO']);
    expect(erro(await get('/api/atendimento/dia/fechamento', tk.gestoraUpa, { data: somarDias(hoje, -8) }))).toEqual([422, 'FECHAMENTO_FORA_DO_PRAZO']);
    expect(erro(await get('/api/atendimento/dia/fechamento', tk.gestoraUpa, { data: 'ontem' }))).toEqual([400, 'VALIDACAO']);
    // Sete dias atrás ainda se fecha (sem agendamentos: nada a lançar).
    const semana = await fechado(tk.gestoraUpa, somarDias(hoje, -7));
    expect(semana).toMatchObject({ faltasLancadas: 0, fechamento: { data: somarDias(hoje, -7), vezes: 1, resumo: { agendados: 0, faltas: 0, faltasLancadas: 0 } } });
    for (const token of [tk.medicaUpa, tk.socialHosp]) {
      expect((await fechar(token)).status).toBe(403);
      expect((await get('/api/atendimento/dia/fechamento', token)).status).toBe(403);
    }
  });

  it('dois fechamentos simultâneos do dia lançam cada falta uma vez, gravam uma linha e somam runs; a falta lançada recusa a chegada do lote', async () => {
    const faltasDoHospital = () => db.appointment.count({ where: { unitId: id.hosp, date: dataDb(hoje), status: 'FALTOU' } });
    const antes = await comRelogio(instante(hoje, '09:00'), () => previa(tk.gestoraHosp));
    const h1 = await noHospital('Ursula Simultaneo Fechamento Teste', '07:00');
    const h2 = await noHospital('Vania Simultaneo Fechamento Teste', '07:30');
    const h3 = await noHospital('Wanda No Horario Simultaneo Teste', '11:00');
    const p = await comRelogio(instante(hoje, '09:00'), () => previa(tk.gestoraHosp));
    expect(p).toMatchObject({ faltasALancar: antes.faltasALancar + 2, aindaNoHorario: antes.aindaNoHorario + 1, fechamento: null });

    const [a, b] = await comRelogio(instante(hoje, '09:00'), () => Promise.all([fechar(tk.gestoraHosp), fechar(tk.gestoraHosp)]));
    expect([a.status, b.status], JSON.stringify([a.body, b.body])).toEqual([200, 200]);
    const ra = a.body as ResultadoFechamento;
    const rb = b.body as ResultadoFechamento;
    expect(ra.faltasLancadas + rb.faltasLancadas).toBe(p.faltasALancar);
    expect([ra.fechamento.vezes, rb.fechamento.vezes].sort()).toEqual([1, 2]);
    // A fotografia do dia é a mesma nos dois (a baixa trava os agendamentos: o segundo lê depois do primeiro).
    const faltas = await faltasDoHospital();
    expect([ra.fechamento.resumo.faltas, rb.fechamento.resumo.faltas]).toEqual([faltas, faltas]);
    expect([await eventos(h1.id, 'FALTA'), await eventos(h2.id, 'FALTA')]).toEqual([1, 1]);
    expect(await situacao(h3.id)).toBe('AGENDADO');
    const linhas = await db.dayClosing.findMany({ where: { unitId: id.hosp, date: dataDb(hoje) } });
    expect(linhas.map((l) => l.runs)).toEqual([2]);
    expect(await auditou('atendimento.fechar_dia', { entityId: linhas[0]!.id })).toBe(2);

    // Quem virou falta não chega pelo lote (a chegada tardia é a rota dela).
    const r = await loteOk([h1.id, h3.id], tk.gestoraHosp);
    expect(r.itens.map((i) => [i.resultado, i.erro?.codigo ?? null])).toEqual([
      ['RECUSADA', 'SITUACAO_NAO_PERMITE'],
      ['REGISTRADA', null],
    ]);
    expect(await situacao(h1.id)).toBe('FALTOU');
    expect(await db.encounter.count({ where: { appointmentId: h1.id } })).toBe(0);
  });

  it('o lote e o fechamento simultâneos: quem chegou não vira falta; quem virou falta tem a chegada recusada', async () => {
    const antes = await comRelogio(instante(hoje, '15:00'), () => previa(tk.gestoraHosp));
    const faltasAntes = await db.appointment.count({ where: { unitId: id.hosp, date: dataDb(hoje), status: 'FALTOU' } });
    const gs: DetalheAgendamento[] = [];
    for (const [i, hora] of ['12:00', '12:30', '13:00', '13:30', '14:00', '14:30'].entries()) gs.push(await noHospital(`Xenia ${'ABCDEF'[i]} Lote Fechamento Teste`, hora));
    const ids = gs.map((g) => g.id);
    const p = await comRelogio(instante(hoje, '15:00'), () => previa(tk.gestoraHosp));
    expect(p.faltasALancar).toBe(antes.faltasALancar + 6);

    const [l, f] = await comRelogio(instante(hoje, '15:00'), () => Promise.all([lote(ids, tk.gestoraHosp), fechar(tk.gestoraHosp)]));
    expect([l.status, f.status], JSON.stringify([l.body, f.body])).toEqual([200, 200]);
    const rl = l.body as ResultadoChegadaEmLote;
    const rf = f.body as ResultadoFechamento;
    for (const g of gs) {
      const item = rl.itens.find((i) => i.agendamentoId === g.id)!;
      const s = await situacao(g.id);
      const atendimentos = await db.encounter.count({ where: { appointmentId: g.id } });
      const faltas = await eventos(g.id, 'FALTA');
      if (s === 'ATENDIDO') expect({ item: [item.resultado, item.erro], atendimentos, faltas }, g.id).toEqual({ item: ['REGISTRADA', null], atendimentos: 1, faltas: 0 });
      else {
        expect(s, g.id).toBe('FALTOU');
        expect({ item: [item.resultado, item.erro?.codigo], atendimentos, faltas }, g.id).toEqual({ item: ['RECUSADA', 'SITUACAO_NAO_PERMITE'], atendimentos: 0, faltas: 1 });
      }
    }
    expect(rl.registradas + rf.faltasLancadas).toBe(p.faltasALancar);
    expect(rl.registradas).toBe(rl.itens.filter((i) => i.resultado === 'REGISTRADA').length);
    expect(rf.fechamento.resumo.faltas).toBe(faltasAntes + rf.faltasLancadas);
  });

  // Reverificação 1 (atr1): a gestão marcava a evasão da internação pelo Fechar o dia; o leito ficava ocupado, a
  // internação ativa e a evolução da médica era recusada (ATENDIMENTO_ENCERRADO).
  const MOTIVO_INTERNACAO = 'O paciente está internado: o atendimento se encerra pela alta do leito, em Leitos';

  it('quem só fecha o dia não encerra nem marca a evasão da internação (leito ocupado): 422 e nada muda; a médica continua evoluindo', async () => {
    // A internação da demonstração (leito CM-03 do hospital, de dois dias atrás).
    const cm03 = await db.bed.findFirstOrThrow({ where: { code: 'CM-03', ward: { unitId: id.hosp } } });
    const adm = await db.admission.findFirstOrThrow({ where: { bedId: cm03.id, dischargedAt: null } });
    expect(await db.encounter.findUniqueOrThrow({ where: { id: adm.encounterId } })).toMatchObject({ kind: 'INTERNACAO', status: 'EM_ATENDIMENTO' });
    for (const outcome of ['EVASAO', 'ALTA', 'ENCAMINHAMENTO']) expect(erro(await post(`/api/clinical/encounters/${adm.encounterId}/close`, tk.gestoraHosp, { outcome })), outcome).toEqual([422, 'INTERNACAO_ATIVA']);
    expect(await db.encounter.findUniqueOrThrow({ where: { id: adm.encounterId } })).toMatchObject({ status: 'EM_ATENDIMENTO', outcome: null, endedAt: null, endedBy: null });
    expect((await db.admission.findUniqueOrThrow({ where: { id: adm.id } })).dischargedAt).toBeNull();
    expect((await db.bed.findUniqueOrThrow({ where: { id: adm.bedId! } })).status).toBe('OCUPADO');
    expect(await auditou('atendimento.encerrar', { entityId: adm.encounterId })).toBe(0);
    // Nos abertos da unidade (sem o filtro do Fechar o dia), sem encerrar nem evasão para a gestão, com o motivo.
    const geral = await get('/api/atendimento/lista', tk.gestoraHosp, { data: hoje, abertos: 'true', porPagina: '200' });
    expect(geral.status, JSON.stringify(geral.body)).toBe(200);
    expect((geral.body as ListaAtendimentos).itens.find((i) => i.id === adm.encounterId)?.acoes).toMatchObject({
      encerrar: false,
      evasao: false,
      cancelar: false,
      motivos: { encerrar: MOTIVO_INTERNACAO, evasao: MOTIVO_INTERNACAO },
    });
    // Com a pessoa no leito, a médica evolui; a alta é pelo leito (Leitos), que encerra o atendimento.
    const medicaHosp = await t.login('medica', HOSPITAL, 'MEDICO');
    const evolucao = await post(`/api/clinical/encounters/${adm.encounterId}/notes`, medicaHosp, { kind: 'EVOLUCAO', subjective: 'Evolução do dia: afebril, aceitando a dieta.' });
    expect(evolucao.status, JSON.stringify(evolucao.body)).toBe(201);
  });

  it('a internação fica fora do Fechar o dia: nem nos abertos (semInternacao), nem na prévia, nem no resumo', async () => {
    const antes = await previa(tk.gestoraHosp);
    // Duas internações pelo NIR em leitos vagos: uma de dois dias atrás (pendente de antes) e uma de hoje.
    const nir = await t.login('nir', HOSPITAL, 'NIR');
    const internacoes: string[] = [];
    for (const nome of ['Yolanda Internada Antes Teste', 'Zenaide Internada Hoje Teste']) {
      const vago = await db.bed.findFirstOrThrow({ where: { status: 'VAGO', ward: { unitId: id.hosp, kind: 'CLINICA_MEDICA' } }, orderBy: { code: 'asc' } });
      const internou = await post('/api/admissions', nir, { patientId: await pessoa(nome), bedId: vago.id, mainCid: 'J189' });
      expect(internou.status, JSON.stringify(internou.body)).toBe(201);
      internacoes.push(internou.body.encounterId as string);
    }
    await db.encounter.update({ where: { id: internacoes[0] }, data: { startedAt: new Date(Date.now() - 2 * 24 * 3600 * 1000) } });
    expect(await db.encounter.count({ where: { id: { in: internacoes }, kind: 'INTERNACAO', status: 'EM_ATENDIMENTO' } })).toBe(2);

    // A lista do Fechar o dia não traz nenhuma das duas e bate com a prévia, que não as conta.
    const r = await get('/api/atendimento/lista', tk.gestoraHosp, { data: hoje, abertos: 'true', semInternacao: 'true', situacao: 'ABERTO,TRIADO,EM_ATENDIMENTO', porPagina: '200' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const doFechamento = r.body as ListaAtendimentos;
    expect(doFechamento.itens.filter((i) => internacoes.includes(i.id) || i.tipo === 'INTERNACAO')).toEqual([]);
    const p = await previa(tk.gestoraHosp);
    expect([p.abertosDoDia, p.pendentesAnteriores]).toEqual([antes.abertosDoDia, antes.pendentesAnteriores]);
    expect(doFechamento.total).toBe(p.abertosDoDia + p.pendentesAnteriores);
    // Sem o filtro, a lista continua com elas (a médica chega à internação pelos abertos de dias anteriores).
    const geral = (await get('/api/atendimento/lista', tk.gestoraHosp, { data: hoje, abertos: 'true', porPagina: '200' })).body as ListaAtendimentos;
    expect(geral.itens.filter((i) => internacoes.includes(i.id)).map((i) => i.tipo)).toEqual(['INTERNACAO', 'INTERNACAO']);
    // O resumo gravado no fechamento também não as conta (os abertos do dia e os de antes são os da prévia).
    const f = await fechado(tk.gestoraHosp);
    expect([f.fechamento.resumo.deixadosAbertos, f.fechamento.resumo.pendentesAnteriores]).toEqual([p.abertosDoDia, p.pendentesAnteriores]);
    expect(await db.encounter.count({ where: { id: { in: internacoes }, status: 'EM_ATENDIMENTO' } })).toBe(2);
  });
});
