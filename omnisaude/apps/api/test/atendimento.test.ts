import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import {
  cnsFromBase,
  completeCpf,
  DIAS_DATA_PASSADA,
  DIAS_PARA_DESFAZER_FALTA,
  feriadoNacional,
  instanteLocal,
  localDateString,
  somarDias,
  type AgendamentoParaDataPassada,
  type DetalheAgenda,
  type DetalheAgendamento,
  type ListaAtendimentos,
  type PainelAtendimento,
  type ResultadoCancelamentoAtendimento,
  type TurnoDaGrade,
} from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * O atendimento (docs/ATENDIMENTO.md, seção 9.1): a chegada com atendimento aberto (decidirChegada) e o tipo pela agenda;
 * cancelar e desfazer a chegada, com as recusas; a chegada tardia; o registro com data passada; a lista e o painel; a
 * unidade da sessão; e o realizado da carga de demonstração. A preceptoria e o clínico ficam nos outros arquivos
 * atendimento-*.test.ts.
 */
const enabled = await pgAvailable();

type Turno = Omit<TurnoDaGrade, 'id'>;
type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;
const COTAS_LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const turnoHM = (diaSemana: number, inicio: string, fim: string, duracaoMin: number): Turno => ({
  diaSemana,
  inicio,
  fim,
  modo: 'HORA_MARCADA',
  duracaoMin,
  vagasPorHorario: 1,
  fichas: null,
  cotas: COTAS_LIVRES,
  reservas: [],
});
const SEMANA = [0, 1, 2, 3, 4, 5, 6];
const todoDia = (inicio: string, fim: string) => SEMANA.map((d) => turnoHM(d, inicio, fim, 30));
const endereco = { cep: '77405070', street: 'Rua do Atendimento', number: '20', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const MOTIVO = 'Aberto por engano na recepção';

/** O primeiro dia sem feriado nacional a partir de `de`, para trás. */
function diaUtilAntes(de: string) {
  let d = de;
  while (feriadoNacional(d)) d = somarDias(d, -1);
  return d;
}

describe.runIf(enabled)('atendimento: chegada, cancelamento, chegada tardia, data passada, lista e painel (API-ATENDIMENTO)', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  const tk = { recepcao: '', recepcaoUpa: '', gestora: '', medica: '', medicaUpa: '', enfermeiro: '' };
  const id = { recepcao: '', medica: '', enfermeiro: '', academica: '', ubs: '', upa: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  beforeAll(async () => {
    t = await startTestApp('atendimento');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    tk.medicaUpa = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    tk.enfermeiro = await t.login('enfermeiro', 'UBS Centro', 'ENFERMAGEM');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['recepcao', 'medica', 'enfermeiro', 'academica'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  async function criarAgenda(a: { turnos: Turno[]; nome: string; profissionalId?: string; cbo?: string; vigenciaDe?: string }) {
    const r = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId: a.profissionalId ?? id.medica, cbo: a.cbo ?? '225125', nome: a.nome, horizonteDias: 60, grade: { vigenciaDe: a.vigenciaDe ?? hoje, vigenciaAte: null, turnos: a.turnos } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgenda;
  }

  /** Profissional novo lotado na UBS (multiprofissional, com o CBO). */
  async function profissional(nome: string, cbo: string) {
    seq++;
    const r = await t
      .http()
      .post('/api/admin/users')
      .set(auth(tk.gestora))
      .send({ cpf: completeCpf(`4783${String(seq).padStart(5, '0')}`), name: nome, assignments: [{ unitId: id.ubs, role: 'MULTIPROFISSIONAL', cbo }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.user.id as string;
  }

  /** Pessoa sintética (CPF e CNS gerados com dígitos válidos). */
  async function pessoa(nome: string) {
    seq++;
    const r = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: nome,
        birthDate: '1975-03-08',
        sex: 'F',
        cpf: completeCpf(`4784${String(seq).padStart(5, '0')}`),
        cns: cnsFromBase(`2784${String(seq).padStart(7, '0')}`),
        motherName: 'Mae Atendimento Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }

  async function marcado(agendaId: string, pacienteId: string, inicio: string) {
    const r = await t.http().post('/api/agenda/agendamentos').set(auth(tk.recepcao)).send({ agendaId, pacienteId, inicio, tipo: 'PRIMEIRA_CONSULTA' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgendamento;
  }

  const acao = (agendamentoId: string, nome: string, corpo: object = {}, token = tk.recepcao) => t.http().post(`/api/agenda/agendamentos/${agendamentoId}/${nome}`).set(auth(token)).send(corpo);
  const acolher = (patientId: string, kind: 'AMBULATORIAL' | 'URGENCIA' | 'ODONTOLOGICO', token = tk.recepcao) => t.http().post('/api/reception/check-in').set(auth(token)).send({ patientId, kind, semAgendamento: true });
  const cancelar = (encounterId: string, token = tk.recepcao, motivo = MOTIVO) => t.http().post(`/api/atendimento/encounters/${encounterId}/cancelar`).set(auth(token)).send({ motivo });
  const desfazerChegada = (agendamentoId: string, token = tk.recepcao, motivo = MOTIVO) => t.http().post(`/api/atendimento/agendamentos/${agendamentoId}/desfazer-chegada`).set(auth(token)).send({ motivo });
  const painel = async (encounterId: string, token = tk.medica) => {
    const r = await t.http().get(`/api/atendimento/encounters/${encounterId}`).set(auth(token));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as PainelAtendimento;
  };
  const lista = async (query: Record<string, string>, token = tk.recepcao) => {
    const r = await t.http().get('/api/atendimento/lista').query(query).set(auth(token));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as ListaAtendimentos;
  };
  const erro = (r: Resposta) => [r.status, r.body?.code];
  const caminhos = (r: Resposta) => ((r.body?.details ?? []) as { path: string }[]).map((x) => x.path).sort();
  const auditou = (action: string, entityId: string) => db.auditEntry.count({ where: { action, entityId } });
  const situacaoDe = async (agendamentoId: string) => (await db.appointment.findUniqueOrThrow({ where: { id: agendamentoId }, select: { status: true } })).status;
  /** Os eventos do agendamento de um tipo (os da mesma transação têm o mesmo instante: a ordem entre eles não conta). */
  const eventos = async (agendamentoId: string, tipo: string) =>
    (await db.appointmentEvent.findMany({ where: { appointmentId: agendamentoId, kind: tipo }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { reason: true, data: true } })).map((e) => [e.reason, e.data]);

  /** Troca o relógio da agenda (AgendasService.agora, o de todos os serviços da agenda e do atendimento) enquanto `fn` roda. */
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

  it('chegada: sem aberto abre com o tipo da agenda; o avulso de hoje que combina é ligado; outro aberto recusa (409 ATENDIMENTO_ABERTO)', async () => {
    const ag = await criarAgenda({ turnos: todoDia('07:00', '12:00'), nome: 'Clínica médica do atendimento' });
    const dentista = await profissional('Dentista Atendimento Teste', '223208');
    const odonto = await criarAgenda({ turnos: todoDia('07:00', '12:00'), nome: 'Saúde bucal do atendimento', profissionalId: dentista, cbo: '223208' });
    const abre = await pessoa('Adriana Abre Atendimento Teste');
    const liga = await pessoa('Beatriz Liga Atendimento Teste');
    const recusa = await pessoa('Celia Recusa Atendimento Teste');
    const duas = await pessoa('Debora Duas Agendas Teste');
    const [gAbre, gLiga, gRecusa, gOdonto, gDuas] = await comRelogio(instante(hoje, '06:00'), async () => [
      await marcado(ag.id, abre, instante(hoje, '08:00')),
      await marcado(ag.id, liga, instante(hoje, '08:30')),
      await marcado(ag.id, recusa, instante(hoje, '09:00')),
      await marcado(odonto.id, duas, instante(hoje, '09:30')),
      await marcado(ag.id, duas, instante(hoje, '10:00')),
    ]);
    await comRelogio(instante(hoje, '07:30'), async () => {
      // Sem atendimento aberto: abre o do tipo da agenda, com o profissional dela.
      const r1 = await acao(gAbre!.id, 'chegada');
      expect(r1.status, JSON.stringify(r1.body)).toBe(200);
      expect(await db.encounter.findUniqueOrThrow({ where: { id: r1.body.atendimentoId } })).toMatchObject({
        appointmentId: gAbre!.id,
        kind: 'AMBULATORIAL',
        status: 'ABERTO',
        responsibleId: id.medica,
        createdBy: id.recepcao,
      });

      // O avulso de hoje (acolhido sem o agendamento), do mesmo tipo e sem responsável: a chegada o liga ao agendamento.
      const avulso = await acolher(liga, 'AMBULATORIAL');
      expect(avulso.status, JSON.stringify(avulso.body)).toBe(201);
      expect(avulso.body).toMatchObject({ appointmentId: null, responsibleId: null });
      const r2 = await acao(gLiga!.id, 'chegada');
      expect(r2.status, JSON.stringify(r2.body)).toBe(200);
      expect(r2.body).toMatchObject({ atendimentoId: avulso.body.id, jaRegistrada: false, agendamento: { situacao: 'ATENDIDO' } });
      expect(await db.encounter.findUniqueOrThrow({ where: { id: avulso.body.id } })).toMatchObject({ appointmentId: gLiga!.id, responsibleId: id.medica, status: 'ABERTO' });
      expect(await db.encounter.count({ where: { patientId: liga } })).toBe(1);
      expect(await eventos(gLiga!.id, 'CHEGADA')).toEqual([[null, { atendimentoId: avulso.body.id, ligado: true }]]);

      // A urgência aberta não se liga: a chegada recusa, com o atendimento que impede, e o agendamento fica como estava.
      const urgencia = await acolher(recusa, 'URGENCIA');
      expect(urgencia.status, JSON.stringify(urgencia.body)).toBe(201);
      const r3 = await acao(gRecusa!.id, 'chegada');
      expect(erro(r3)).toEqual([409, 'ATENDIMENTO_ABERTO']);
      expect(r3.body.details).toMatchObject({ encounterId: urgencia.body.id, atendimento: { id: urgencia.body.id, tipo: 'URGENCIA', situacao: 'ABERTO', codigo: urgencia.body.code } });
      expect(await situacaoDe(gRecusa!.id)).toBe('AGENDADO');
      expect(await db.encounter.count({ where: { patientId: recusa } })).toBe(1);

      // A agenda de saúde bucal abre o odontológico; o aberto ligado a outro agendamento de hoje não impede a segunda chegada.
      const r4 = await acao(gOdonto!.id, 'chegada');
      expect(r4.status, JSON.stringify(r4.body)).toBe(200);
      expect(await db.encounter.findUniqueOrThrow({ where: { id: r4.body.atendimentoId } })).toMatchObject({ kind: 'ODONTOLOGICO', responsibleId: dentista, appointmentId: gOdonto!.id });
      const r5 = await acao(gDuas!.id, 'chegada');
      expect(r5.status, JSON.stringify(r5.body)).toBe(200);
      expect(r5.body.atendimentoId).not.toBe(r4.body.atendimentoId);
      expect(await db.encounter.findUniqueOrThrow({ where: { id: r5.body.atendimentoId } })).toMatchObject({ kind: 'AMBULATORIAL', responsibleId: id.medica });

      // O acolhimento sem agendamento também recusa quem já tem atendimento aberto na unidade.
      expect(erro(await acolher(abre, 'URGENCIA'))).toEqual([409, 'ATENDIMENTO_ABERTO']);
    });

    // Desfazer a chegada que ligou o avulso: só a ligação se desfaz, o atendimento continua aberto.
    const desfeita = await desfazerChegada(gLiga!.id);
    expect(desfeita.status, JSON.stringify(desfeita.body)).toBe(200);
    const corpo = desfeita.body as ResultadoCancelamentoAtendimento;
    expect(corpo).toMatchObject({ atendimentoMantido: true, rascunhosDescartados: 0, examesCancelados: 0, atendimento: { situacao: 'ABERTO' }, agendamento: { id: gLiga!.id, situacao: 'AGENDADO' } });
    expect(await db.encounter.findUniqueOrThrow({ where: { id: corpo.atendimento.id } })).toMatchObject({ status: 'ABERTO', appointmentId: null, cancelledAt: null });
    expect(await eventos(gLiga!.id, 'CHEGADA_ANULADA')).toEqual([[MOTIVO, { atendimentoId: corpo.atendimento.id, situacao: 'AGENDADO', atendimentoMantido: true }]]);
    expect(await auditou('agenda.chegada_desfeita', gLiga!.id)).toBe(1);
    expect(await auditou('atendimento.cancelar', corpo.atendimento.id)).toBe(0);
    // Sem chegada não há o que desfazer.
    expect(erro(await desfazerChegada(gLiga!.id))).toEqual([409, 'SITUACAO_NAO_PERMITE']);

    // Cancelar o atendimento da chegada: cancela e desfaz a chegada (a vaga continua da pessoa); a chegada de novo abre outro.
    const encAbre = (await db.encounter.findUniqueOrThrow({ where: { appointmentId: gAbre!.id } })).id;
    const cancelado = await cancelar(encAbre);
    expect(cancelado.status, JSON.stringify(cancelado.body)).toBe(200);
    expect(cancelado.body).toMatchObject({ atendimentoMantido: false, atendimento: { id: encAbre, situacao: 'CANCELADO', exibida: 'CANCELADO' }, agendamento: { id: gAbre!.id, situacao: 'AGENDADO' } });
    expect(await db.encounter.findUniqueOrThrow({ where: { id: encAbre } })).toMatchObject({ status: 'CANCELADO', appointmentId: null, formerAppointmentId: gAbre!.id, cancelledBy: id.recepcao, cancelReason: MOTIVO });
    expect(await eventos(gAbre!.id, 'CHEGADA_ANULADA')).toEqual([[MOTIVO, { atendimentoId: encAbre, situacao: 'AGENDADO', atendimentoMantido: false }]]);
    expect(await auditou('atendimento.cancelar', encAbre)).toBe(1);
    expect(await auditou('agenda.chegada_desfeita', gAbre!.id)).toBe(1);
    const p = await painel(encAbre);
    const codigoAgendamento = (await db.appointment.findUniqueOrThrow({ where: { id: gAbre!.id }, select: { code: true } })).code;
    expect(p).toMatchObject({ situacao: 'CANCELADO', agendamento: null, chegadaDesfeitaDe: { id: gAbre!.id, codigo: codigoAgendamento }, cancelamento: { por: { id: id.recepcao }, motivo: MOTIVO } });
    expect(p.acoes).toMatchObject({ cancelar: false, encerrar: false, registrar: false, atestado: false, comprovante: false });
    expect(erro(await cancelar(encAbre))).toEqual([422, 'CANCELAMENTO_NAO_ABERTO']);
    const deNovo = await comRelogio(instante(hoje, '08:10'), () => acao(gAbre!.id, 'chegada'));
    expect(deNovo.status, JSON.stringify(deNovo.body)).toBe(200);
    expect(deNovo.body.atendimentoId).not.toBe(encAbre);
    expect(deNovo.body).toMatchObject({ jaRegistrada: false, agendamento: { situacao: 'ATENDIDO' } });

    // A lista do dia da pessoa: o cancelado e o novo, com as contagens por situação.
    const l = await lista({ pacienteId: abre });
    expect(l.itens.map((i) => [i.id, i.situacao])).toEqual([
      [encAbre, 'CANCELADO'],
      [deNovo.body.atendimentoId, 'ABERTO'],
    ]);
    expect(l.porSituacao).toMatchObject({ CANCELADO: 1, ABERTO: 1, EM_ATENDIMENTO: 0, REALIZADO: 0 });
    expect(l.itens[1]).toMatchObject({ agendamento: { id: gAbre!.id }, responsavel: { id: id.medica }, abertoDesde: null, registradoDepois: false });
  });

  it('cancelar: as recusas (rascunho de outro, registro assinado, prazo), quem cancela, os rascunhos e os exames, e a unidade', async () => {
    const ag = await criarAgenda({ turnos: todoDia('13:00', '18:00'), nome: 'Clínica médica dos cancelamentos' });
    const rascunho = await pessoa('Elza Rascunho Atendimento Teste');
    const assinado = await pessoa('Fabia Assinado Atendimento Teste');
    const prazo = await pessoa('Gilda Prazo Atendimento Teste');
    const outro = await pessoa('Heloisa Outro Profissional Teste');
    const gPrazo = await comRelogio(instante(hoje, '06:00'), () => marcado(ag.id, prazo, instante(hoje, '13:00')));

    // O rascunho de outro profissional impede a recepção; a médica (responsável) cancela e o rascunho dela vai junto.
    const e1 = (await acolher(rascunho, 'AMBULATORIAL')).body.id as string;
    expect((await t.http().post(`/api/clinical/encounters/${e1}/start`).set(auth(tk.medica))).status).toBe(200);
    const nota = await t.http().post(`/api/clinical/encounters/${e1}/notes`).set(auth(tk.medica)).send({ kind: 'SOAP', subjective: 'Queixa registrada por engano' });
    expect(nota.status, JSON.stringify(nota.body)).toBe(201);
    const exames = await t
      .http()
      .post(`/api/clinical/encounters/${e1}/exams`)
      .set(auth(tk.medica))
      .send({ items: [{ sigtapCode: '0202020380', name: 'Hemograma completo' }] });
    expect(exames.status, JSON.stringify(exames.body)).toBe(201);
    expect(erro(await cancelar(e1))).toEqual([422, 'CANCELAMENTO_RASCUNHO_DE_OUTRO']);
    expect((await painel(e1, tk.medica)).acoes).toMatchObject({ cancelar: true, desfazerChegada: false });
    // O profissional que não abriu nem é o responsável não cancela.
    expect(erro(await cancelar(e1, tk.enfermeiro))).toEqual([403, 'PROIBIDO']);
    const r1 = await cancelar(e1, tk.medica);
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    expect(r1.body).toMatchObject({ rascunhosDescartados: 1, examesCancelados: 1, agendamento: null, atendimento: { situacao: 'CANCELADO' } });
    expect(await db.clinicalNote.count({ where: { encounterId: e1 } })).toBe(0);
    expect(await db.examRequest.findMany({ where: { encounterId: e1 }, select: { status: true } })).toEqual([{ status: 'CANCELADO' }]);
    // Depois do cancelamento, nada de novo no atendimento.
    expect(erro(await t.http().post(`/api/clinical/encounters/${e1}/notes`).set(auth(tk.medica)).send({ kind: 'SOAP' }))).toEqual([422, 'ATENDIMENTO_ENCERRADO']);
    expect(erro(await t.http().post(`/api/clinical/encounters/${e1}/start`).set(auth(tk.medica)))).toEqual([422, 'ATENDIMENTO_ENCERRADO']);

    // O registro assinado: o atendimento aconteceu (encerra-se, não se cancela).
    const e2 = (await acolher(assinado, 'AMBULATORIAL')).body.id as string;
    await t.http().post(`/api/clinical/encounters/${e2}/start`).set(auth(tk.medica));
    const soap = await t
      .http()
      .post(`/api/clinical/encounters/${e2}/notes`)
      .set(auth(tk.medica))
      .send({ kind: 'SOAP', subjective: 'Cefaleia', assessment: 'Cefaleia tensional', codes: [{ system: 'CID10', code: 'G44.2' }] });
    expect((await t.http().post(`/api/clinical/notes/${soap.body.id}/sign`).set(auth(tk.medica))).status).toBe(200);
    expect(erro(await cancelar(e2, tk.medica))).toEqual([422, 'CANCELAMENTO_REGISTRO_ASSINADO']);
    expect((await painel(e2)).acoes).toMatchObject({ cancelar: false, encerrar: true, motivos: { cancelar: expect.stringContaining('assinado') } });

    // O prazo de desfazer a chegada: depois de DIAS_PARA_DESFAZER_FALTA dias, o atendimento do agendamento não se cancela.
    const chegada = await comRelogio(instante(hoje, '12:50'), () => acao(gPrazo.id, 'chegada'));
    expect(chegada.status, JSON.stringify(chegada.body)).toBe(200);
    const e3 = chegada.body.atendimentoId as string;
    const depois = instante(somarDias(hoje, DIAS_PARA_DESFAZER_FALTA + 1), '10:00');
    expect(erro(await comRelogio(depois, () => cancelar(e3)))).toEqual([422, 'CANCELAMENTO_PRAZO']);
    expect(erro(await comRelogio(depois, () => desfazerChegada(gPrazo.id)))).toEqual([422, 'CANCELAMENTO_PRAZO']);
    expect(await situacaoDe(gPrazo.id)).toBe('ATENDIDO');

    // Outra unidade: 404 (o atendimento e o agendamento); a recepção sem a permissão do painel recebe 403.
    expect((await cancelar(e3, tk.recepcaoUpa)).status).toBe(404);
    expect((await desfazerChegada(gPrazo.id, tk.recepcaoUpa)).status).toBe(404);
    expect((await t.http().get(`/api/atendimento/encounters/${e3}`).set(auth(tk.medicaUpa))).status).toBe(404);
    expect((await t.http().get(`/api/clinical/encounters/${e3}`).set(auth(tk.medicaUpa))).status).toBe(404);
    expect(erro(await t.http().get(`/api/atendimento/encounters/${e3}`).set(auth(tk.recepcao)))).toEqual([403, 'PROIBIDO']);

    // O motivo é obrigatório (3 a 500 caracteres, numa linha).
    const semMotivo = await cancelar(e3, tk.recepcao, 'ok');
    expect(erro(semMotivo)).toEqual([400, 'VALIDACAO']);
    expect(caminhos(semMotivo)).toEqual(['motivo']);

    // A enfermagem cancela o que abriu (o acolhimento dela não existe aqui: a recepção abre), não o da médica.
    const e4 = (await acolher(outro, 'AMBULATORIAL')).body.id as string;
    await t.http().post(`/api/clinical/encounters/${e4}/start`).set(auth(tk.medica));
    expect(erro(await cancelar(e4, tk.enfermeiro))).toEqual([403, 'PROIBIDO']);
    expect((await painel(e4, tk.enfermeiro)).acoes).toMatchObject({ cancelar: false });
    const r4 = await cancelar(e4, tk.gestora);
    expect(r4.status, JSON.stringify(r4.body)).toBe(200);
    expect(await auditou('atendimento.cancelar', e4)).toBe(1);
  });

  it('chegada tardia: a falta de hoje volta e a chegada abre o atendimento (só da falta, só no dia)', async () => {
    const ag = await criarAgenda({ turnos: todoDia('07:00', '09:00'), nome: 'Clínica médica da chegada tardia' });
    const tardia = await pessoa('Iris Chegada Tardia Teste');
    const naoFaltou = await pessoa('Jussara Nao Faltou Teste');
    const [g1, g2] = await comRelogio(instante(hoje, '06:00'), async () => [await marcado(ag.id, tardia, instante(hoje, '07:00')), await marcado(ag.id, naoFaltou, instante(hoje, '07:30'))]);
    await comRelogio(instante(hoje, '09:10'), async () => {
      expect((await acao(g1!.id, 'falta')).status).toBe(200);
      expect(await situacaoDe(g1!.id)).toBe('FALTOU');
      const motivo = 'A pessoa chegou depois da baixa das faltas';
      const r = await t.http().post(`/api/atendimento/agendamentos/${g1!.id}/chegada-tardia`).set(auth(tk.recepcao)).send({ motivo });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ jaRegistrada: false, agendamento: { id: g1!.id, situacao: 'ATENDIDO' } });
      const encontro = await db.encounter.findUniqueOrThrow({ where: { id: r.body.atendimentoId } });
      expect(encontro).toMatchObject({ appointmentId: g1!.id, status: 'ABERTO', responsibleId: id.medica });
      expect(await eventos(g1!.id, 'FALTA_DESFEITA')).toEqual([[motivo, { situacaoAnterior: 'AGENDADO', chegadaTardia: true }]]);
      expect(await eventos(g1!.id, 'CHEGADA')).toEqual([[null, { atendimentoId: r.body.atendimentoId, tardia: true }]]);
      expect(await auditou('agenda.falta_desfeita', g1!.id)).toBe(1);
      // Repetir devolve o mesmo atendimento; o agendado (que não faltou) não tem chegada tardia.
      const de = await t.http().post(`/api/atendimento/agendamentos/${g1!.id}/chegada-tardia`).set(auth(tk.recepcao)).send({ motivo });
      expect(de.body).toMatchObject({ jaRegistrada: true, atendimentoId: r.body.atendimentoId });
      expect(erro(await t.http().post(`/api/atendimento/agendamentos/${g2!.id}/chegada-tardia`).set(auth(tk.recepcao)).send({ motivo }))).toEqual([422, 'CHEGADA_TARDIA_NAO_PERMITIDA']);
    });
    // No dia seguinte, a falta de ontem não tem chegada tardia.
    await comRelogio(instante(hoje, '09:20'), () => acao(g2!.id, 'falta'));
    const amanha = instante(somarDias(hoje, 1), '08:00');
    expect(erro(await comRelogio(amanha, () => t.http().post(`/api/atendimento/agendamentos/${g2!.id}/chegada-tardia`).set(auth(tk.recepcao)).send({ motivo: 'Chegou no outro dia' })))).toEqual([
      422,
      'CHEGADA_TARDIA_NAO_PERMITIDA',
    ]);
  });

  it('data passada: o prazo, o formato, o avulso no dia e na hora, e o agendamento daquele dia (a falta se desfaz)', async () => {
    const dia = diaUtilAntes(somarDias(hoje, -3));
    const semAgenda = await pessoa('Katia Data Passada Teste');
    const comAgenda = await pessoa('Lidia Data Passada Agendada Teste');
    const registrar = (corpo: object, token = tk.medica) => t.http().post('/api/atendimento/data-passada').set(auth(token)).send(corpo);
    const motivo = 'Atendimento registrado no papel durante a queda da rede';

    expect(erro(await registrar({ pacienteId: semAgenda, data: somarDias(hoje, -(DIAS_DATA_PASSADA + 1)), horario: '10:00', motivo }))).toEqual([422, 'PRAZO_DATA_PASSADA']);
    const semHorario = await registrar({ pacienteId: semAgenda, data: dia, motivo: 'ok' });
    expect(erro(semHorario)).toEqual([400, 'VALIDACAO']);
    expect(caminhos(semHorario)).toEqual(['horario', 'motivo']);
    expect(caminhos(await registrar({ pacienteId: semAgenda, data: hoje, horario: '10:00', motivo }))).toEqual(['data']);
    expect(erro(await registrar({ pacienteId: semAgenda, data: dia, horario: '10:00', motivo }, tk.recepcao))).toEqual([403, 'PROIBIDO']);

    // Sem agendamento: no dia e na hora informados, já em atendimento, em nome de quem registra.
    const r1 = await registrar({ pacienteId: semAgenda, data: dia, horario: '10:00', motivo });
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    const p1 = r1.body as PainelAtendimento;
    expect(p1).toMatchObject({
      situacao: 'EM_ATENDIMENTO',
      tipo: 'AMBULATORIAL',
      inicio: instante(dia, '10:00'),
      responsavel: { id: id.medica },
      agendamento: null,
      dataPassada: { motivo, registradoPor: { id: id.medica } },
    });
    expect(await auditou('atendimento.data_passada', p1.id)).toBe(1);

    // Com o agendamento daquele dia (que faltou): fica atendido, com a chegada no início, e a falta se desfaz.
    const ag = await comRelogio(instante(dia, '05:00'), () => criarAgenda({ turnos: todoDia('08:00', '10:00'), nome: 'Clínica médica da data passada', vigenciaDe: dia }));
    const g = await comRelogio(instante(dia, '06:00'), () => marcado(ag.id, comAgenda, instante(dia, '08:30')));
    await comRelogio(instante(dia, '10:30'), () => acao(g.id, 'falta'));
    const opcoes = async () => {
      const r = await t.http().get('/api/atendimento/data-passada/agendamentos').query({ pacienteId: comAgenda, data: dia }).set(auth(tk.medica));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body as AgendamentoParaDataPassada[];
    };
    expect(await opcoes()).toMatchObject([{ id: g.id, situacao: 'FALTOU', elegivel: true, motivo: null }]);
    const r2 = await registrar({ pacienteId: comAgenda, data: dia, agendamentoId: g.id, motivo });
    expect(r2.status, JSON.stringify(r2.body)).toBe(201);
    const p2 = r2.body as PainelAtendimento;
    expect(p2).toMatchObject({ situacao: 'EM_ATENDIMENTO', inicio: instante(dia, '08:30'), agendamento: { id: g.id }, dataPassada: { motivo } });
    expect(await db.appointment.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ status: 'ATENDIDO', arrivedAt: new Date(instante(dia, '08:30')), arrivedBy: id.medica, noShowAt: null });
    expect(await eventos(g.id, 'FALTA_DESFEITA')).toEqual([[motivo, { situacaoAnterior: 'AGENDADO', dataPassada: true }]]);
    expect(await eventos(g.id, 'CHEGADA')).toEqual([[null, { atendimentoId: p2.id, dataPassada: true }]]);
    expect(await auditou('agenda.falta_desfeita', g.id)).toBe(1);
    expect(await opcoes()).toMatchObject([{ id: g.id, elegivel: false, motivo: 'já tem atendimento' }]);
    expect(erro(await registrar({ pacienteId: comAgenda, data: dia, agendamentoId: g.id, motivo }))).toEqual([409, 'AGENDAMENTO_INELEGIVEL']);
    expect(erro(await registrar({ pacienteId: semAgenda, data: dia, agendamentoId: g.id, motivo }))).toEqual([409, 'AGENDAMENTO_INELEGIVEL']);

    // Na lista: os abertos de antes vêm com abertoDesde; o filtro dataPassada traz só os registrados depois.
    const abertos = await lista({ abertos: 'true', pacienteId: semAgenda }, tk.medica);
    expect(abertos.itens.map((i) => [i.id, i.abertoDesde, i.registradoDepois])).toEqual([[p1.id, dia, true]]);
    const depois = await lista({ dataPassada: 'true', de: dia, ate: hoje }, tk.medica);
    expect(depois.itens.map((i) => i.id).sort()).toEqual([p1.id, p2.id].sort());
    expect(depois.itens.every((i) => i.registradoDepois)).toBe(true);
  });

  it('lista: período, situação, texto e paginação; o painel audita a leitura', async () => {
    const pessoaDaLista = await pessoa('Marta Lista Atendimento Teste');
    const e = (await acolher(pessoaDaLista, 'AMBULATORIAL')).body as { id: string; code: number };
    const porCodigo = await lista({ texto: String(e.code) });
    expect(porCodigo.itens.map((i) => i.id)).toEqual([e.id]);
    expect(porCodigo.itens[0]).toMatchObject({ codigo: e.code, situacao: 'ABERTO', exibida: 'ABERTO', paciente: { id: pessoaDaLista }, acoes: { cancelar: true } });
    expect((await lista({ texto: 'Marta Lista' })).itens.map((i) => i.id)).toEqual([e.id]);
    const cancelados = await lista({ situacao: 'CANCELADO' });
    expect(cancelados.itens.length).toBeGreaterThan(0);
    expect(cancelados.itens.every((i) => i.situacao === 'CANCELADO')).toBe(true);
    expect(cancelados.total).toBe(cancelados.porSituacao.CANCELADO);
    const pagina = await lista({ porPagina: '1', pagina: '2' });
    expect(pagina).toMatchObject({ pagina: 2, porPagina: 1 });
    expect(pagina.itens).toHaveLength(1);
    // O período tem até 31 dias; data e período não vão juntos.
    const longo = await t
      .http()
      .get('/api/atendimento/lista')
      .query({ de: somarDias(hoje, -40), ate: hoje })
      .set(auth(tk.recepcao));
    expect(erro(longo)).toEqual([400, 'VALIDACAO']);
    expect(erro(await t.http().get('/api/atendimento/lista').query({ data: hoje, de: hoje }).set(auth(tk.recepcao)))).toEqual([400, 'VALIDACAO']);
    // A outra unidade não vê os da UBS.
    const daUpa = await lista({ texto: String(e.code) }, tk.recepcaoUpa);
    expect(daUpa.itens).toEqual([]);
    // O painel audita prontuario.visualizar.
    const antes = await auditou('prontuario.visualizar', e.id);
    const p = await painel(e.id);
    expect(p).toMatchObject({ id: e.id, unidade: { id: id.ubs }, registros: [], encaminhamentosAtivos: 0, cancelamento: null, dataPassada: null, legado: null });
    expect(p.acoes).toMatchObject({ assumir: true, registrar: true, cancelar: false });
    expect(await auditou('prontuario.visualizar', e.id)).toBe(antes + 1);
  });

  it('a carga de demonstração: o realizado é o do banco e a acadêmica tem a preceptora padrão', async () => {
    const [conta] = await db.$queryRaw<{ total: number; realizados: number; divergentes: number }[]>`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE realized_at IS NOT NULL)::int AS realizados,
             count(*) FILTER (WHERE (realized_at IS NULL) <> (omni_realizado_em(id, status::text, ended_at, started_at) IS NULL))::int AS divergentes
        FROM encounters WHERE legacy_source IS NULL AND status = 'ENCERRADO'`;
    expect(conta!.total).toBeGreaterThan(0);
    expect(conta!.realizados).toBeGreaterThan(0);
    expect(conta!.divergentes).toBe(0);
    const [semRegistro] = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM encounters e
       WHERE e.realized_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM clinical_notes n WHERE n.encounter_id = e.id AND n.status = 'ASSINADO' AND n.kind <> 'ATESTADO')`;
    expect(semRegistro!.n).toBe(0);
    expect(await db.userAssignment.findFirstOrThrow({ where: { userId: id.academica, unitId: id.ubs }, select: { role: true, cbo: true, defaultPreceptorId: true, preceptor: true } })).toEqual({
      role: 'ACADEMICO',
      cbo: '225125',
      defaultPreceptorId: id.medica,
      preceptor: false,
    });
    expect((await db.userAssignment.findFirstOrThrow({ where: { userId: id.medica, unitId: id.ubs, role: 'MEDICO' } })).preceptor).toBe(true);
    expect(await db.encounter.count({ where: { status: 'CANCELADO', cancelledAt: null } })).toBe(0);
  });
});
