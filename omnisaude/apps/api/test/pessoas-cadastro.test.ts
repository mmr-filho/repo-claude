import { cnsFromBase, completeCpf, localDateString, MSG_PESSOA } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { MessagingService } from '../src/modules/integrations/messaging.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';

const enabled = await pgAvailable();

/*
 * Fase 1, entrega 1 (Pessoa): campos novos do cadastro (etnia, nacionalidade, telefones fixo e de recado, ponto de
 * referência, responsável legal, código do sistema anterior), formato conferido com 400 no campo (e não 500 do banco),
 * óbito com rota própria e efeitos na agenda, nas mensagens e na lista de espera, situação do cadastro, busca por
 * nascimento, mãe, telefone, nome social e código antigo, lista paginada com filtros, duplicidade enquanto digita e os
 * 409 com código próprio. Dados sintéticos: CPF e CNS com dígitos calculados, nomes inventados.
 */

/** Próximo dia útil (seg-sex) a pelo menos `minDays` de hoje, pela data local. */
function nextWeekday(minDays: number) {
  const d = new Date(Date.now() + minDays * 86_400_000);
  while ([0, 6].includes(new Date(`${localDateString(d)}T12:00:00Z`).getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return localDateString(d);
}

describe.runIf(enabled)('pessoa: cadastro, óbito, situação e busca', () => {
  let t: TestApp;
  let recepcao: string;
  let medica: string;
  let ace: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const cpf = (n: number) => completeCpf(String(870_000_000 + n));
  const cns = (n: number) => cnsFromBase(String(18_700_000_000 + n));

  beforeAll(async () => {
    t = await startTestApp('pessoas');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    medica = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    ace = await t.login('ace', 'Vigilância em Saúde', 'ACE');
  });
  afterAll(async () => {
    await t?.close();
  });

  const criar = (body: Record<string, unknown>) => t.http().post('/api/patients').set(auth(recepcao)).send(body);
  const ficha = async (id: string) => (await t.http().get(`/api/patients/${id}`).set(auth(recepcao)).expect(200)).body;
  const busca = async (q: string) =>
    (
      await t
        .http()
        .get(`/api/patients?q=${encodeURIComponent(q)}`)
        .set(auth(recepcao))
        .expect(200)
    ).body as { id: string; deceasedAt: string | null; status: string; legacyCode: string | null }[];
  const lista = async (qs: string) =>
    (await t.http().get(`/api/patients/lista?${qs}`).set(auth(recepcao)).expect(200)).body as {
      total: number;
      pagina: number;
      porPagina: number;
      itens: { id: string; name: string; status: string; deceasedAt: string | null }[];
    };

  it('cadastra com os campos novos e devolve na ficha; a etnia só fica com raça/cor indígena', async () => {
    const criado = await criar({
      name: 'Iracema Potiguara Teste',
      birthDate: '1988-04-19',
      sex: 'F',
      cpf: cpf(1),
      racaCor: '05',
      etnia: '0123',
      nationality: '010',
      phone: '(63) 99999-0101',
      landlinePhone: '(63) 3215-0101',
      messagePhone: '+55 63 99999-0102',
      messageContact: 'Vizinha Rosa',
      legacyCode: 'AP-000101',
      address: { cep: '77405-070', street: 'Rua das Mangueiras', number: '10', referencePoint: 'Em frente à praça da igreja' },
    }).expect(201);
    const p = await ficha(criado.body.id);
    expect(p).toMatchObject({
      etnia: '0123',
      nationality: '010',
      phone: '63999990101',
      landlinePhone: '6332150101',
      messagePhone: '63999990102',
      messageContact: 'Vizinha Rosa',
      legacyCode: 'AP-000101',
      legacySource: 'ASSESSOR_PUBLICO',
      status: 'ATIVO',
      deceased: null,
      deceasedAt: null,
      guardian: null,
      address: { cep: '77405070', referencePoint: 'Em frente à praça da igreja' },
    });
    // Outra raça/cor: a etnia sai sozinha (o BPA e o e-SUS só a levam com raça/cor 05).
    await t.http().patch(`/api/patients/${p.id}`).set(auth(recepcao)).send({ racaCor: '03' }).expect(200);
    expect((await ficha(p.id)).etnia).toBeNull();
  });

  it('responsável legal de menor: nome, CPF e vínculo; CPF do responsável conferido', async () => {
    const menor = await criar({ name: 'Caio Responsavel Teste', birthDate: '2019-08-02', sex: 'M', guardian: { name: 'ROSANA  DA PAZ', cpf: cpf(2), relationship: 'MAE' } }).expect(201);
    expect((await ficha(menor.body.id)).guardian).toEqual({ name: 'Rosana da Paz', cpf: cpf(2), relationship: 'MAE' });
    const ruim = await criar({ name: 'Davi Responsavel Teste', birthDate: '2020-01-10', sex: 'M', guardian: { name: 'Rosana da Paz', cpf: '12345678900', relationship: 'MAE' } }).expect(400);
    expect(ruim.body.details).toEqual([{ path: 'guardian.cpf', message: MSG_PESSOA.responsavelCpf }]);
    const semVinculo = await criar({ name: 'Davi Responsavel Teste', birthDate: '2020-01-10', sex: 'M', guardian: { name: 'Rosana da Paz' } }).expect(400);
    expect(semVinculo.body.details).toEqual([{ path: 'guardian.relationship', message: MSG_PESSOA.responsavelVinculo }]);
    // null apaga o responsável.
    await t.http().patch(`/api/patients/${menor.body.id}`).set(auth(recepcao)).send({ guardian: null }).expect(200);
    expect((await ficha(menor.body.id)).guardian).toBeNull();
  });

  it('NIS, CEP, telefone e datas fora do formato voltam 400 com a mensagem do campo (antes, 500 do banco)', async () => {
    const base = { name: 'Formato Invalido Teste', birthDate: '1990-01-01', sex: 'F' };
    const nis = await criar({ ...base, nis: '123456789012345' }).expect(400);
    expect(nis.body).toMatchObject({ code: 'VALIDACAO', details: [{ path: 'nis', message: MSG_PESSOA.nis }] });
    expect((await criar({ ...base, nis: '1'.repeat(400) }).expect(400)).body.details[0].path).toBe('nis');
    expect((await criar({ ...base, address: { cep: '774050700' } }).expect(400)).body.details).toEqual([{ path: 'address.cep', message: MSG_PESSOA.cep }]);
    expect((await criar({ ...base, phone: '9999-0001' }).expect(400)).body.details).toEqual([{ path: 'phone', message: MSG_PESSOA.telefone }]);
    expect((await criar({ ...base, landlinePhone: '(20) 3215-0000' }).expect(400)).body.details[0].path).toBe('landlinePhone');
    expect((await criar({ ...base, birthDate: '1990-02-30' }).expect(400)).body.details[0].path).toBe('birthDate');
    expect((await criar({ ...base, etnia: '12' }).expect(400)).body.details[0].path).toBe('etnia');
    // Na edição, só o campo enviado é conferido; o NIS errado também volta 400.
    const ok = await criar({ ...base, cpf: cpf(3), nis: '123.45678.90-1' }).expect(201);
    await t.http().patch(`/api/patients/${ok.body.id}`).set(auth(recepcao)).send({ nis: '12' }).expect(400);
    expect((await ficha(ok.body.id)).nis).toBe('12345678901');
  });

  it('duplicidade: 409 com código próprio e conferência enquanto digita (CPF, CNS ou nome com nascimento)', async () => {
    const body = { name: 'Gertrudes Duplicada Teste', birthDate: '1950-06-06', sex: 'F', cpf: cpf(4), cns: cns(4), motherName: 'Olinda Teste' };
    const a = await criar(body).expect(201);
    const mesmoCpf = await criar(body).expect(409);
    expect(mesmoCpf.body).toMatchObject({ code: 'PACIENTE_DUPLICADO', details: { duplicates: [{ id: a.body.id, reason: 'CPF' }] } });
    const homonimo = await criar({ ...body, cpf: cpf(5), cns: null }).expect(409);
    expect(homonimo.body).toMatchObject({ code: 'POSSIVEL_DUPLICIDADE', details: { needsConfirmation: true } });

    const dup = (b: Record<string, unknown>) => t.http().post('/api/patients/duplicates').set(auth(recepcao)).send(b).expect(201);
    expect((await dup({ cpf: cpf(4) })).body.map((d: { id: string }) => d.id)).toEqual([a.body.id]);
    expect((await dup({ cns: cns(4) })).body[0]).toMatchObject({ id: a.body.id, reason: 'CNS' });
    expect((await dup({ name: 'gertrudes duplicada teste', birthDate: '1950-06-06' })).body[0]).toMatchObject({ id: a.body.id, reason: 'NOME_NASCIMENTO' });
    // Sem critério completo (só o nome, CPF pela metade), nada; na edição, o próprio cadastro não conta.
    expect((await dup({ name: 'Gertrudes Duplicada Teste' })).body).toEqual([]);
    expect((await dup({ cpf: cpf(4).slice(0, 6) })).body).toEqual([]);
    expect((await dup({ cpf: cpf(4), excludeId: a.body.id })).body).toEqual([]);
  });

  it('código do sistema anterior: um por sistema, achado na busca e na lista', async () => {
    const a = await criar({ name: 'Leopoldina Legado Teste', birthDate: '1961-03-03', sex: 'F', legacyCode: 'UNI-7781' }).expect(201);
    const repetido = await criar({ name: 'Outra Legado Teste', birthDate: '1962-03-03', sex: 'F', legacyCode: 'UNI-7781' }).expect(409);
    expect(repetido.body).toMatchObject({ code: 'CODIGO_LEGADO_EM_USO', details: { patient: { id: a.body.id } } });
    // Outro sistema de origem pode repetir o número.
    await criar({ name: 'Outra Legado Teste', birthDate: '1962-03-03', sex: 'F', legacyCode: 'UNI-7781', legacySource: 'OUTRO' }).expect(201);
    expect((await busca('uni-7781')).map((p) => p.id)).toContain(a.body.id);
    const l = await lista('codigoLegado=UNI-7781');
    expect(l.total).toBe(2);
  });

  it('busca por nascimento, nome com nascimento, mãe, telefone, nome social e palavras fora de ordem', async () => {
    const p = await criar({
      name: 'Zenaide Buscavel Teste',
      socialName: 'Zeca Buscavel',
      birthDate: '1977-11-23',
      sex: 'F',
      motherName: 'Josefa Antônia Cardoso',
      phone: '(63) 99876-0303',
      landlinePhone: '(63) 3311-0303',
    }).expect(201);
    const id = p.body.id as string;
    expect((await busca('23/11/1977')).map((x) => x.id)).toContain(id);
    expect((await busca('zenaide 23/11/1977')).map((x) => x.id)).toEqual([id]);
    expect(await busca('zenaide 24/11/1977')).toEqual([]);
    expect((await busca('teste zenaide')).map((x) => x.id)).toContain(id);
    expect((await busca('zeca')).map((x) => x.id)).toContain(id);
    expect((await busca('99876-0303')).map((x) => x.id)).toContain(id);
    expect((await busca('(63) 3311-0303')).map((x) => x.id)).toContain(id);
    expect((await lista('mae=josefa%20antonia')).itens.map((x) => x.id)).toEqual([id]);
    expect((await lista('telefone=33110303')).itens.map((x) => x.id)).toEqual([id]);
    // O +55 do país e o 0 da discagem saem, como no cadastro.
    expect((await busca('+55 63 99876-0303')).map((x) => x.id)).toContain(id);
    expect((await busca('063 99876-0303')).map((x) => x.id)).toContain(id);
    expect((await lista(`telefone=${encodeURIComponent('+55 (63) 99876-0303')}`)).itens.map((x) => x.id)).toEqual([id]);
    expect((await lista('nascimento=23/11/1977')).itens.map((x) => x.id)).toContain(id);
    await t.http().get('/api/patients/lista?nascimento=31/02/1977').set(auth(recepcao)).expect(400);
    // Sem permissão de ler pessoas (agente de endemias): 403.
    await t.http().get('/api/patients/lista').set(auth(ace)).expect(403);
  });

  it('busca a mãe e o nome social com letras fora do português e do espanhol (ś, š, ć: a chave da migração 0043)', async () => {
    // Antes da 0043, a chave guardada era 'AGNIESZKA WI NIEWSKA' e 'DU AN ORI': nem a grafia exata achava, porque o
    // termo digitado passa por personNameKey ('WISNIEWSKA', 'DUSAN'). O nome civil não tem as palavras procuradas.
    const p = await criar({ name: 'Milena Letras Teste', socialName: 'Dušan Ćorić', birthDate: '1985-02-14', sex: 'F', motherName: 'Agnieszka Wiśniewska' }).expect(201);
    const id = p.body.id as string;
    expect((await lista('mae=wisniewska')).itens.map((x) => x.id)).toEqual([id]);
    expect((await lista(`mae=${encodeURIComponent('Wiśniewska')}`)).itens.map((x) => x.id)).toEqual([id]);
    expect((await lista(`mae=${encodeURIComponent('agnieszka WIŚNIEWSKA')}`)).itens.map((x) => x.id)).toEqual([id]);
    expect((await busca('dusan')).map((x) => x.id)).toContain(id);
    expect((await busca('Dušan Ćorić')).map((x) => x.id)).toContain(id);
    expect((await busca('coric dusan')).map((x) => x.id)).toContain(id);
    expect((await lista('busca=dusan')).itens.map((x) => x.id)).toEqual([id]);
  });

  it('lista paginada com total, ordem e atalhos de situação', async () => {
    for (let i = 0; i < 7; i++) await criar({ name: `Paginada ${String.fromCharCode(65 + i)}lfa Teste`, birthDate: `1970-01-0${i + 1}`, sex: 'M' }).expect(201);
    const p1 = await lista('busca=paginada&porPagina=5');
    expect(p1).toMatchObject({ total: 7, pagina: 1, porPagina: 5 });
    expect(p1.itens.map((x) => x.name)).toEqual(['Paginada Alfa Teste', 'Paginada Blfa Teste', 'Paginada Clfa Teste', 'Paginada Dlfa Teste', 'Paginada Elfa Teste']);
    const p2 = await lista('busca=paginada&porPagina=5&pagina=2');
    expect(p2.itens.map((x) => x.name)).toEqual(['Paginada Flfa Teste', 'Paginada Glfa Teste']);
    const inativa = p2.itens[1]!.id;
    const semMotivo = await t.http().post(`/api/patients/${inativa}/situacao`).set(auth(recepcao)).send({ situacao: 'INATIVO' }).expect(400);
    expect(semMotivo.body.details[0].path).toBe('motivo');
    const r = await t.http().post(`/api/patients/${inativa}/situacao`).set(auth(recepcao)).send({ situacao: 'INATIVO', motivo: 'Mudou-se para outro estado' }).expect(201);
    expect(r.body).toMatchObject({ status: 'INATIVO', statusReason: 'Mudou-se para outro estado', statusChangedBy: { name: 'Ana Paula Recepção' } });
    expect((await lista('busca=paginada&situacao=INATIVO')).itens.map((x) => x.id)).toEqual([inativa]);
    expect((await lista('busca=paginada&situacao=ATIVO')).total).toBe(6);
    expect((await busca('paginada glfa')).find((x) => x.id === inativa)?.status).toBe('INATIVO');
    await t.http().post(`/api/patients/${inativa}/situacao`).set(auth(recepcao)).send({ situacao: 'ATIVO' }).expect(201);
    expect((await ficha(inativa)).status).toBe('ATIVO');
    // Médica não cadastra pessoas: não muda a situação.
    await t.http().post(`/api/patients/${inativa}/situacao`).set(auth(medica)).send({ situacao: 'INATIVO', motivo: 'Teste' }).expect(403);
  });

  it('óbito: rota própria, agenda recusa, mensagens e lista de espera saem, listas marcam; desfazer', async () => {
    const tenants = t.app.get(TenantsService);
    const tenant = await tenants.resolve(t.slug);
    const sys = { tenant, db: await tenants.client(tenant.id) };
    const p = (await criar({ name: 'Sebastiana Obito Teste', birthDate: '1940-05-05', sex: 'F', cpf: cpf(9), phone: '(63) 99999-0909', whatsappOptIn: true }).expect(201)).body;

    // Um agendamento futuro, uma mensagem agendada e a lista de espera.
    const [livre] = (
      await t
        .http()
        .get(`/api/agenda/vagas-livres?tipo=RETORNO&aPartirDe=${nextWeekday(3)}&limite=1`)
        .set(auth(recepcao))
        .expect(200)
    ).body as { agenda: { id: string }; inicio: string }[];
    if (!livre) throw new Error('Nenhum horário livre nas próximas semanas');
    const scheduleId = livre.agenda.id;
    const appt = await t.http().post('/api/agenda/agendamentos').set(auth(recepcao)).send({ agendaId: scheduleId, pacienteId: p.id, inicio: livre.inicio, tipo: 'RETORNO' }).expect(201);
    await sys.db.messageLog.create({ data: { patientId: p.id, phone: '5563999990909', kind: 'LEMBRETE_MEDICACAO', scheduledFor: new Date(Date.now() + 86_400_000), payload: {} } });
    // A resposta da ouvidoria continua (a manifestação pode ter sido aberta pela família).
    const caso = await sys.db.ombudsmanCase.create({
      data: { protocol: 'OUV-TESTE-F1-0001', kind: 'RECLAMACAO', channel: 'TELEFONE', subject: 'Atendimento', text: 'Manifestação de teste', patientId: p.id, dueAt: new Date(Date.now() + 30 * 86_400_000) },
    });
    const ouvidoria = await sys.db.messageLog.create({ data: { patientId: p.id, phone: '5563999990909', kind: 'AVISO', refId: caso.id, scheduledFor: new Date(Date.now() + 3_600_000), payload: {} } });
    await t.http().post('/api/agenda/lista-espera').set(auth(recepcao)).send({ pacienteId: p.id, cbo: '225142' }).expect(201);

    // Regras da data.
    const amanha = localDateString(new Date(Date.now() + 2 * 86_400_000), tenant.timeZone);
    expect((await t.http().post(`/api/patients/${p.id}/obito`).set(auth(recepcao)).send({ data: amanha, fonte: 'FAMILIA' }).expect(422)).body.code).toBe('DATA_OBITO_FUTURA');
    expect((await t.http().post(`/api/patients/${p.id}/obito`).set(auth(recepcao)).send({ data: '1939-01-01', fonte: 'FAMILIA' }).expect(422)).body.code).toBe('DATA_OBITO_ANTES_DO_NASCIMENTO');
    expect((await t.http().post(`/api/patients/${p.id}/obito`).set(auth(recepcao)).send({ data: '2026-01-01', fonte: 'XYZ' }).expect(400)).body.details[0].path).toBe('fonte');
    await t.http().post(`/api/patients/${p.id}/obito`).set(auth(medica)).send({ data: '2026-01-01', fonte: 'FAMILIA' }).expect(403);

    const hoje = localDateString(new Date(), tenant.timeZone);
    // O lembrete criado aqui e a confirmação da consulta (WhatsApp ligado na demonstração); a da ouvidoria não conta.
    const agendadas = (await sys.db.messageLog.count({ where: { patientId: p.id, status: 'AGENDADA' } })) - 1;
    expect(agendadas).toBeGreaterThanOrEqual(1);
    const reg = await t.http().post(`/api/patients/${p.id}/obito`).set(auth(recepcao)).send({ data: hoje, fonte: 'DECLARACAO_OBITO', observacao: 'DO nº 123456' }).expect(201);
    expect(reg.body).toMatchObject({ agendamentosCancelados: 1, mensagensSuspensas: agendadas, saiuDaListaDeEspera: 1 });
    expect(reg.body.patient.deceased).toMatchObject({ date: hoje, source: 'DECLARACAO_OBITO', notes: 'DO nº 123456', recordedBy: { name: 'Ana Paula Recepção' } });
    const agendamento = await sys.db.appointment.findUniqueOrThrow({ where: { id: appt.body.id } });
    expect(agendamento).toMatchObject({ status: 'CANCELADO', cancelReason: 'Óbito registrado no cadastro', cancelChannel: 'SISTEMA', cancelledBy: reg.body.patient.deceased.recordedBy.id });
    // O histórico do agendamento: CANCELADO pelo sistema, com quem registrou o óbito (papel e unidade da sessão).
    const evento = await sys.db.appointmentEvent.findFirstOrThrow({ where: { appointmentId: appt.body.id, kind: 'CANCELADO' } });
    expect(evento).toMatchObject({ channel: 'SISTEMA', reason: 'Óbito registrado no cadastro', role: 'RECEPCAO', userId: reg.body.patient.deceased.recordedBy.id });
    expect(evento.data).toMatchObject({ obito: true });
    expect((await sys.db.messageLog.findMany({ where: { patientId: p.id, status: 'AGENDADA' } })).map((m) => m.id)).toEqual([ouvidoria.id]);
    expect(await sys.db.waitlistEntry.count({ where: { patientId: p.id, status: 'AGUARDANDO' } })).toBe(0);

    // Não recebe novo agendamento nem volta à lista de espera.
    const recusa = await t.http().post('/api/agenda/agendamentos').set(auth(recepcao)).send({ agendaId: scheduleId, pacienteId: p.id, inicio: livre.inicio, tipo: 'RETORNO' }).expect(422);
    expect(recusa.body.code).toBe('PACIENTE_FALECIDO');
    expect((await t.http().post('/api/agenda/lista-espera').set(auth(recepcao)).send({ pacienteId: p.id, cbo: '225142' }).expect(422)).body.code).toBe('PACIENTE_FALECIDO');
    expect((await t.http().post(`/api/patients/${p.id}/obito`).set(auth(recepcao)).send({ data: hoje, fonte: 'FAMILIA' }).expect(409)).body.code).toBe('OBITO_JA_REGISTRADO');

    // A mensagem que entrar depois não sai: o envio a cancela.
    const tardia = await sys.db.messageLog.create({ data: { patientId: p.id, phone: '5563999990909', kind: 'AVISO', scheduledFor: new Date(Date.now() - 60_000), payload: {} } });
    await t.app.get(MessagingService).dispatchDue(sys);
    expect((await sys.db.messageLog.findUniqueOrThrow({ where: { id: tardia.id } })).status).toBe('CANCELADA');

    // Marcada nas listas.
    expect((await busca('sebastiana obito')).find((x) => x.id === p.id)?.deceasedAt).toBe(hoje);
    expect((await lista('busca=sebastiana&falecidos=somente')).itens.map((x) => x.id)).toEqual([p.id]);
    expect((await lista('busca=sebastiana&falecidos=excluir')).total).toBe(0);

    // Desfazer (motivo obrigatório): o cadastro volta, os cancelamentos ficam.
    await t.http().post(`/api/patients/${p.id}/obito/desfazer`).set(auth(recepcao)).send({ motivo: '' }).expect(400);
    const desfeito = await t.http().post(`/api/patients/${p.id}/obito/desfazer`).set(auth(recepcao)).send({ motivo: 'Registrado no cadastro errado' }).expect(201);
    expect(desfeito.body.deceased).toBeNull();
    expect((await sys.db.appointment.findUniqueOrThrow({ where: { id: appt.body.id } })).status).toBe('CANCELADO');
    expect((await t.http().post(`/api/patients/${p.id}/obito/desfazer`).set(auth(recepcao)).send({ motivo: 'De novo, por engano' }).expect(409)).body.code).toBe('SEM_OBITO');
    const trilha = await sys.db.auditEntry.findMany({ where: { entityId: p.id, action: { startsWith: 'paciente.obito' } }, orderBy: { seq: 'asc' } });
    expect(trilha.map((e) => e.action)).toEqual(['paciente.obito.registrar', 'paciente.obito.desfazer']);
  });

  it('unificação leva o código antigo, o responsável e o óbito do duplicado', async () => {
    const fica = (await criar({ name: 'Unificada Fica Teste', birthDate: '2015-02-02', sex: 'F', cpf: cpf(11) }).expect(201)).body;
    const sai = (
      await criar({ name: 'Unificada Sai Teste', birthDate: '2015-02-02', sex: 'F', legacyCode: 'M-11', guardian: { name: 'Tutora Teste', relationship: 'TUTOR' }, landlinePhone: '(63) 3215-1111' }).expect(201)
    ).body;
    await t.http().post(`/api/patients/${sai.id}/obito`).set(auth(recepcao)).send({ data: '2026-01-02', fonte: 'CERTIDAO_OBITO' }).expect(201);
    await t.http().post(`/api/patients/${fica.id}/merge`).set(auth(recepcao)).send({ duplicateId: sai.id }).expect(201);
    const p = await ficha(fica.id);
    expect(p).toMatchObject({
      legacyCode: 'M-11',
      legacySource: 'ASSESSOR_PUBLICO',
      landlinePhone: '6332151111',
      guardian: { name: 'Tutora Teste', relationship: 'TUTOR' },
      deceasedAt: '2026-01-02',
      deceased: { source: 'CERTIDAO_OBITO' },
    });
    expect((await busca('m-11')).map((x) => x.id)).toEqual([fica.id]);
  });
});
