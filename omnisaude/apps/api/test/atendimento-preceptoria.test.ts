import { demoFixtures, payloadMatches, type TenantClient, type TenantInfo } from '@omnisaude/database';
import {
  cnsFromBase,
  completeCpf,
  instanteLocal,
  localDateString,
  type DetalheAgenda,
  type DetalheAgendamento,
  type FilaPreceptoria,
  type ListaAtendimentos,
  type LotacaoPreceptoria,
  type OpcoesDePreceptor,
  type PainelAtendimento,
  type RegistroResumo,
  type TurnoDaGrade,
} from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MSG_ACADEMICO_FORA } from '../src/core/academico';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { textoDoPdf } from './helpers/relatorios';
import { makeTestPfx } from './test-certificate';

/**
 * O acadêmico e o preceptor (docs/ATENDIMENTO.md, decisão (c), e seção 9.1): a guarda do acadêmico, o que ele vê,
 * assumir com o preceptor, registrar e enviar, a fila, devolver, corrigir, encerrar aguardando o preceptor, validar (o
 * duplo clique), a troca de preceptor, as lotações e, na UPA, a produção em nome do preceptor.
 */
const enabled = await pgAvailable();

type Turno = Omit<TurnoDaGrade, 'id'>;
type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;
const COTAS_LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const todoDia = (inicio: string, fim: string): Turno[] =>
  [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, inicio, fim, modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario: 1, fichas: null, cotas: COTAS_LIVRES, reservas: [] }));
const endereco = { cep: '77405070', street: 'Rua da Preceptoria', number: '40', district: 'Setor Sul', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const SOAP = { kind: 'SOAP', subjective: 'Tosse produtiva há cinco dias', objective: 'Estertores em base direita', codes: [{ system: 'CID10', code: 'J18.9' }] };

describe.runIf(enabled)('atendimento: acadêmico e preceptor (API-ATENDIMENTO)', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  const tk = { academica: '', medica: '', cardiologista: '', gestora: '', recepcao: '', enfermeiro: '', academicaUpa: '', medicaUpa: '', gestoraUpa: '', recepcaoUpa: '' };
  const id = { academica: '', medica: '', cardiologista: '', enfermeiro: '', social: '', recepcao: '', ubs: '', upa: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();
  /** Os atendimentos de hoje na UBS: o avulso (sem agenda), o da agenda médica e o da agenda do serviço social. */
  const enc = { avulso: '', medico: '', social: '', troca: '' };
  /** O registro da acadêmica validado pela médica (o segundo teste), que o último assina com o certificado. */
  let registroValidado = '';

  beforeAll(async () => {
    t = await startTestApp('atendpreceptoria');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['academica', 'medica', 'cardiologista', 'enfermeiro', 'social', 'recepcao'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
    // Um segundo preceptor de medicina na UBS (o cardiologista da policlínica) e o estágio da acadêmica também na UPA.
    await db.userAssignment.create({ data: { userId: id.cardiologista, unitId: id.ubs, role: 'MEDICO', cbo: '225120', preceptor: true } });
    await db.userAssignment.create({ data: { userId: id.academica, unitId: id.upa, role: 'ACADEMICO', cbo: '225125' } });
    tk.academica = await t.login('academica', 'UBS Centro', 'ACADEMICO');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    tk.cardiologista = await t.login('cardiologista', 'UBS Centro', 'MEDICO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.enfermeiro = await t.login('enfermeiro', 'UBS Centro', 'ENFERMAGEM');
    tk.academicaUpa = await t.login('academica', 'UPA 24h Norte', 'ACADEMICO');
    tk.medicaUpa = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    tk.gestoraUpa = await t.login('gestora', 'UPA 24h Norte', 'GESTOR');
    tk.recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  async function pessoa(nome: string) {
    seq++;
    const r = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({
        name: nome,
        birthDate: '1990-07-14',
        sex: 'F',
        cpf: completeCpf(`4786${String(seq).padStart(5, '0')}`),
        cns: cnsFromBase(`2786${String(seq).padStart(7, '0')}`),
        motherName: 'Mae Preceptoria Teste',
        address: endereco,
        confirmNotDuplicate: true,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { id: r.body.id as string, cpf: r.body.cpf as string };
  }

  async function criarAgenda(nome: string, profissionalId: string, cbo: string) {
    const r = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId, cbo, nome, horizonteDias: 30, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia('08:00', '12:00') } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgenda;
  }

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

  /** A chegada de hoje na agenda (abre o atendimento ligado a ela). */
  async function chegou(agendaId: string, pacienteId: string, hora: string) {
    const g = await comRelogio(instante(hoje, '06:00'), async () => {
      const r = await t
        .http()
        .post('/api/agenda/agendamentos')
        .set(auth(tk.recepcao))
        .send({ agendaId, pacienteId, inicio: instante(hoje, hora), tipo: 'PRIMEIRA_CONSULTA' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body as DetalheAgendamento;
    });
    const r = await comRelogio(instante(hoje, '07:30'), () => t.http().post(`/api/agenda/agendamentos/${g.id}/chegada`).set(auth(tk.recepcao)).send({}));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.atendimentoId as string;
  }

  const acolher = async (pacienteId: string, token = tk.recepcao, kind = 'AMBULATORIAL') => {
    const r = await t.http().post('/api/reception/check-in').set(auth(token)).send({ patientId: pacienteId, kind, semAgendamento: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  const get = (url: string, token: string) => t.http().get(url).set(auth(token));
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const assumir = (e: string, preceptorId: string, token = tk.academica) => post(`/api/atendimento/encounters/${e}/academico`, token, { preceptorId });
  const nota = (e: string, corpo: object, token = tk.academica) => post(`/api/clinical/encounters/${e}/notes`, token, corpo);
  const enviar = (n: string, token = tk.academica) => post(`/api/atendimento/notes/${n}/enviar`, token);
  const validar = (n: string, corpo: object = {}, token = tk.medica) => post(`/api/atendimento/notes/${n}/validar`, token, corpo);
  const fila = async (token: string) => {
    const r = await get('/api/atendimento/preceptoria/fila', token);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as FilaPreceptoria;
  };
  const erro = (r: Resposta) => [r.status, r.body?.code];
  const caminhos = (r: Resposta) => ((r.body?.details ?? []) as { path: string }[]).map((x) => x.path).sort();
  const auditou = (action: string, entityId: string) => db.auditEntry.count({ where: { action, entityId } });

  it('o acadêmico: a guarda recusa as rotas sem permissão do acadêmico; vê só os aguardando da profissão dele, sem CNS nem prontuário', async () => {
    const avulsa = await pessoa('Alba Avulsa Preceptoria Teste');
    const medica = await pessoa('Berenice Agenda Medica Preceptoria Teste');
    const social = await pessoa('Cecilia Agenda Social Preceptoria Teste');
    const agMedica = await criarAgenda('Clínica médica da preceptoria', id.medica, '225125');
    const agSocial = await criarAgenda('Serviço social da preceptoria', id.social, '251605');
    enc.avulso = await acolher(avulsa.id);
    enc.medico = await chegou(agMedica.id, medica.id, '08:00');
    enc.social = await chegou(agSocial.id, social.id, '08:30');

    // A guarda: fora das rotas do acadêmico, 403 com a mensagem dele; a sessão (auth/me) passa.
    for (const url of ['/api/patients?q=Alba', '/api/reception/tickets', '/api/agenda/agendamentos', `/api/atendimento/encounters/${enc.avulso}/documentos`, '/api/atendimento/preceptoria/fila']) {
      const r = await get(url, tk.academica);
      expect(erro(r), url).toEqual([403, 'PROIBIDO']);
      expect(r.body.message, url).toBe(MSG_ACADEMICO_FORA);
    }
    expect((await get('/api/auth/me', tk.academica)).status).toBe(200);

    // A lista: os aguardando sem agenda ou da agenda médica; o da agenda do serviço social, não.
    const lista = (await get('/api/atendimento/lista', tk.academica)).body as ListaAtendimentos;
    const ids = lista.itens.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining([enc.avulso, enc.medico]));
    expect(ids).not.toContain(enc.social);
    expect(lista.itens.every((i) => i.paciente.cns === null && i.paciente.prontuario === null)).toBe(true);
    expect(lista.itens.find((i) => i.id === enc.avulso)!.acoes).toMatchObject({ assumirComoAcademico: true, assumir: false, cancelar: false, registrar: false });
    // Busca só por nome ou código (o CPF não acha nada para o acadêmico).
    expect(((await get(`/api/atendimento/lista?texto=${avulsa.cpf}`, tk.academica)).body as ListaAtendimentos).itens).toEqual([]);
    expect(((await get('/api/atendimento/lista?texto=Alba Avulsa', tk.academica)).body as ListaAtendimentos).itens.map((i) => i.id)).toEqual([enc.avulso]);

    // O painel: o aguardando sem os registros; o de outra profissão, 403; o clínico só no que conduz.
    const p = await get(`/api/atendimento/encounters/${enc.avulso}`, tk.academica);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body).toMatchObject({ registros: [], paciente: { cns: null, prontuario: null } });
    expect(erro(await get(`/api/atendimento/encounters/${enc.social}`, tk.academica))).toEqual([403, 'ACADEMICO_FORA_DO_ATENDIMENTO']);
    expect(erro(await get(`/api/clinical/encounters/${enc.avulso}`, tk.academica))).toEqual([403, 'ACADEMICO_FORA_DO_ATENDIMENTO']);
    expect(erro(await nota(enc.avulso, SOAP))).toEqual([403, 'ACADEMICO_FORA_DO_ATENDIMENTO']);

    // Os preceptores elegíveis: os de medicina habilitados na UBS; o sugerido é o da agenda, senão o padrão da lotação.
    const opcoes = async (e: string) => (await get(`/api/atendimento/preceptores?atendimentoId=${e}`, tk.academica)).body as OpcoesDePreceptor;
    const doMedico = await opcoes(enc.medico);
    expect(doMedico.elegiveis.map((x) => [x.id, x.daAgenda, x.padrao]).sort()).toEqual(
      [
        [id.cardiologista, false, false],
        [id.medica, true, true],
      ].sort(),
    );
    expect(doMedico.sugerido).toBe(id.medica);
    expect((await opcoes(enc.avulso)).sugerido).toBe(id.medica);
    expect(erro(await get(`/api/atendimento/preceptores?atendimentoId=${enc.social}`, tk.academica))).toEqual([403, 'ACADEMICO_FORA_DO_ATENDIMENTO']);
  });

  it('assumir, registrar, enviar, devolver, corrigir, encerrar aguardando o preceptor e validar (o duplo clique), com o realizado', async () => {
    expect(erro(await assumir(enc.avulso, id.enfermeiro))).toEqual([422, 'PRECEPTOR_INELEGIVEL']);
    expect(erro(await assumir(enc.avulso, id.medica, tk.medica))).toEqual([403, 'PROIBIDO']);
    const r = await assumir(enc.avulso, id.medica);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body as PainelAtendimento).toMatchObject({
      situacao: 'EM_ATENDIMENTO',
      academico: { id: id.academica },
      responsavel: { id: id.medica },
      acoes: { registrar: true, assumir: false, assumirComoAcademico: false, prescrever: false, encerrar: false },
    });
    expect(await auditou('atendimento.academico', enc.avulso)).toBe(1);
    expect((await assumir(enc.avulso, id.medica)).status).toBe(200);
    expect(erro(await assumir(enc.avulso, id.cardiologista))).toEqual([409, 'ATENDIMENTO_COM_ACADEMICO']);
    expect(erro(await post(`/api/clinical/encounters/${enc.avulso}/start`, tk.medica))).toEqual([409, 'ATENDIMENTO_COM_ACADEMICO']);

    // O clínico do que conduz, sem CPF e CNS; o registro nasce do acadêmico e não se assina.
    const clinico = await get(`/api/clinical/encounters/${enc.avulso}`, tk.academica);
    expect(clinico.status, JSON.stringify(clinico.body)).toBe(200);
    expect(clinico.body.patient).toMatchObject({ cpf: null, cns: null });
    const n = await nota(enc.avulso, SOAP);
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect(n.body).toMatchObject({ academicId: id.academica, authorId: id.academica, role: 'ACADEMICO', status: 'RASCUNHO' });
    const notaId = n.body.id as string;
    expect(erro(await post(`/api/clinical/notes/${notaId}/sign`, tk.academica))).toEqual([403, 'PROIBIDO']);
    expect(erro(await post(`/api/clinical/encounters/${enc.avulso}/exams`, tk.academica, { items: [{ sigtapCode: '0202020380', name: 'Hemograma completo' }] }))).toEqual([403, 'PROIBIDO']);
    // O envio confere como a assinatura (a avaliação do SOAP).
    expect(erro(await enviar(notaId))).toEqual([422, 'AVALIACAO_OBRIGATORIA']);
    expect((await t.http().patch(`/api/clinical/notes/${notaId}`).set(auth(tk.academica)).send({ assessment: 'Pneumonia adquirida na comunidade' })).status).toBe(200);
    const enviado = await enviar(notaId);
    expect(enviado.status, JSON.stringify(enviado.body)).toBe(200);
    expect(enviado.body as RegistroResumo).toMatchObject({ id: notaId, situacao: 'AGUARDANDO_PRECEPTOR', academico: { id: id.academica } });
    expect(await auditou('prontuario.enviar', notaId)).toBe(1);
    expect(erro(await t.http().patch(`/api/clinical/notes/${notaId}`).set(auth(tk.academica)).send({ plan: 'Retorno' }))).toEqual([409, 'REGISTRO_COM_PRECEPTOR']);
    expect(erro(await t.http().delete(`/api/clinical/notes/${notaId}`).set(auth(tk.academica)))).toEqual([409, 'REGISTRO_JA_ENVIADO']);
    expect(erro(await enviar(notaId))).toEqual([409, 'REGISTRO_COM_PRECEPTOR']);

    // A fila: a do preceptor responsável; a de outro preceptor vazia; sem a lotação de preceptor, desabilitada.
    const daMedica = await fila(tk.medica);
    expect(daMedica).toMatchObject({ preceptorHabilitado: true, devolvidos: [] });
    expect(daMedica.aguardando.map((i) => [i.registro.id, i.academico.id, i.atendimento.id])).toEqual([[notaId, id.academica, enc.avulso]]);
    expect((await fila(tk.cardiologista)).aguardando).toEqual([]);
    expect(await fila(tk.enfermeiro)).toEqual({ preceptorHabilitado: false, aguardando: [], devolvidos: [] });

    // Devolver com o comentário; o acadêmico corrige e envia de novo.
    expect(caminhos(await post(`/api/atendimento/notes/${notaId}/devolver`, tk.medica, { comentario: 'ok' }))).toEqual(['comentario']);
    expect(erro(await post(`/api/atendimento/notes/${notaId}/devolver`, tk.cardiologista, { comentario: 'Descreva o exame físico' }))).toEqual([403, 'PROIBIDO']);
    const devolvido = await post(`/api/atendimento/notes/${notaId}/devolver`, tk.medica, { comentario: 'Descreva o exame físico completo' });
    expect(devolvido.status, JSON.stringify(devolvido.body)).toBe(200);
    expect(devolvido.body).toMatchObject({ situacao: 'DEVOLVIDO', comentarioDevolucao: 'Descreva o exame físico completo', devolvidoPor: { id: id.medica } });
    expect((await fila(tk.medica)).devolvidos.map((i) => i.registro.id)).toEqual([notaId]);
    expect(erro(await post(`/api/atendimento/notes/${notaId}/devolver`, tk.medica, { comentario: 'De novo' }))).toEqual([409, 'REGISTRO_NAO_ENVIADO']);
    expect(erro(await validar(notaId))).toEqual([409, 'REGISTRO_NAO_ENVIADO']);
    expect((await t.http().patch(`/api/clinical/notes/${notaId}`).set(auth(tk.academica)).send({ objective: 'Estertores em base direita; FR 22 irpm' })).status).toBe(200);
    expect((await enviar(notaId)).body).toMatchObject({ situacao: 'AGUARDANDO_PRECEPTOR' });

    // O acadêmico encerra (desfecho administrativo): o atendimento fica aguardando o preceptor, sem o realizado. O CID
    // principal não é dele (o diagnóstico vale com a validação): 403, sem gravar nem notificar em nome dele.
    expect(erro(await post(`/api/clinical/encounters/${enc.avulso}/close`, tk.academica, { outcome: 'OBITO' }))).toEqual([403, 'DESFECHO_NAO_PERMITIDO']);
    const comCid = await post(`/api/clinical/encounters/${enc.avulso}/close`, tk.academica, { outcome: 'ALTA', mainCid: 'A90' });
    expect(erro(comCid)).toEqual([403, 'PROIBIDO']);
    expect(comCid.body.message).toContain('CID principal');
    expect(await db.encounter.findUniqueOrThrow({ where: { id: enc.avulso }, select: { status: true, mainCid: true } })).toEqual({ status: 'EM_ATENDIMENTO', mainCid: null });
    expect(await db.notification.count({ where: { encounterId: enc.avulso } })).toBe(0);
    const fim = await post(`/api/clinical/encounters/${enc.avulso}/close`, tk.academica, { outcome: 'ALTA' });
    expect(fim.status, JSON.stringify(fim.body)).toBe(200);
    expect(await db.encounter.findUniqueOrThrow({ where: { id: enc.avulso } })).toMatchObject({ status: 'ENCERRADO', endedBy: id.academica, realizedAt: null });
    const aguardando = (await get(`/api/atendimento/encounters/${enc.avulso}`, tk.medica)).body as PainelAtendimento;
    expect(aguardando).toMatchObject({ situacao: 'ENCERRADO', exibida: 'AGUARDANDO_PRECEPTOR', realizadoEm: null });

    // O duplo clique na validação: uma valida, a outra recebe 409 REGISTRO_NAO_ENVIADO; o registro passa a ser do preceptor.
    const duas = await Promise.all([validar(notaId, { plan: 'Amoxicilina por 7 dias; retorno em 48 horas' }), validar(notaId, { plan: 'Amoxicilina por 7 dias; retorno em 48 horas' })]);
    expect(duas.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(erro(duas.find((x) => x.status === 409)!)).toEqual([409, 'REGISTRO_NAO_ENVIADO']);
    expect(duas.find((x) => x.status === 200)!.body).toMatchObject({ id: notaId, situacao: 'VALIDADO', validadoPor: { id: id.medica }, academico: { id: id.academica }, autor: { id: id.medica } });
    expect(await db.clinicalNote.findUniqueOrThrow({ where: { id: notaId } })).toMatchObject({
      status: 'ASSINADO',
      authorId: id.medica,
      role: 'MEDICO',
      cbo: '225125',
      academicId: id.academica,
      validatedBy: id.medica,
      plan: 'Amoxicilina por 7 dias; retorno em 48 horas',
    });
    expect(await auditou('prontuario.validar', notaId)).toBe(1);
    const realizado = (await get(`/api/atendimento/encounters/${enc.avulso}`, tk.medica)).body as PainelAtendimento;
    expect(realizado).toMatchObject({ exibida: 'REALIZADO' });
    expect(realizado.realizadoEm).not.toBeNull();
    expect((await fila(tk.medica)).aguardando).toEqual([]);
    registroValidado = notaId;
  });

  it('o registro validado é assinado com o certificado pela preceptora (a autora), e o PDF diz quem registrou e quem validou; o acadêmico não assina', async () => {
    expect(registroValidado).not.toBe('');
    const medica = await db.user.findUniqueOrThrow({ where: { id: id.medica }, select: { name: true, cpf: true } });
    const academica = await db.user.findUniqueOrThrow({ where: { id: id.academica }, select: { name: true, socialName: true } });
    const certificado = makeTestPfx({ cpf: medica.cpf, name: medica.name.toUpperCase(), password: 'senha-da-preceptora' });
    expect((await post('/api/signatures/certificates', tk.medica, { pfxBase64: certificado.pfxBase64, password: certificado.password })).status).toBe(201);
    const pedido = { entityType: 'ClinicalNote', entityId: registroValidado, password: certificado.password };
    expect(erro(await post('/api/signatures/sign', tk.academica, pedido))).toEqual([403, 'PROIBIDO']);
    const assinado = await post('/api/signatures/sign', tk.medica, pedido);
    expect(assinado.status, JSON.stringify(assinado.body)).toBe(201);
    expect(assinado.body).toMatchObject({ kind: 'PRONTUARIO', entityId: registroValidado, cpf: medica.cpf });
    const pdf = await t
      .http()
      .get(`/api/signatures/${assinado.body.id}/pdf`)
      .set(auth(tk.medica))
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (c: Buffer) => partes.push(c));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      });
    expect(pdf.status).toBe(200);
    const texto = textoDoPdf(pdf.body as Buffer).replace(/\s+/g, ' ');
    expect(texto).toContain(`Registrado por ${academica.socialName ?? academica.name}; validado e assinado por ${medica.name}`);
  });

  it('a troca de preceptor (o acadêmico ou a gestão, com motivo, no histórico do atendimento) e as lotações de Administração > Preceptoria', async () => {
    const r = await assumir(enc.medico, id.medica);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((r.body as PainelAtendimento).trocasDePreceptor).toEqual([]);
    const n = await nota(enc.medico, { ...SOAP, assessment: 'Pneumonia' });
    expect((await enviar(n.body.id)).status).toBe(200);
    const MOTIVO = 'A preceptora foi chamada para a sala de urgência';
    const VOLTA = 'A preceptora voltou da sala de urgência';
    const trocar = (preceptorId: string, token: string, motivo = MOTIVO) => post(`/api/atendimento/encounters/${enc.medico}/preceptor`, token, { preceptorId, motivo });
    // O histórico do atendimento (encounter_events) e o nome de cada um, como o painel mostra.
    const eventos = () =>
      db.encounterEvent.findMany({ where: { encounterId: enc.medico }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { id: true, kind: true, userId: true, role: true, unitId: true, reason: true, data: true } });
    const nomes = new Map(
      (await db.user.findMany({ where: { id: { in: [id.academica, id.medica, id.cardiologista] } }, select: { id: true, name: true, socialName: true } })).map((u) => [u.id, { id: u.id, nome: u.socialName ?? u.name }]),
    );
    const gestora = await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'gestora')!.cpf }, select: { id: true, name: true, socialName: true } });
    nomes.set(gestora.id, { id: gestora.id, nome: gestora.socialName ?? gestora.name });
    // As recusas não gravam evento: sem a permissão, o preceptor inelegível e o motivo curto.
    expect(erro(await trocar(id.cardiologista, tk.enfermeiro))).toEqual([403, 'PROIBIDO']);
    expect(erro(await trocar(id.enfermeiro, tk.academica))).toEqual([422, 'PRECEPTOR_INELEGIVEL']);
    expect(caminhos(await trocar(id.cardiologista, tk.academica, 'x'))).toEqual(['motivo']);
    expect(await eventos()).toEqual([]);
    const trocado = await trocar(id.cardiologista, tk.academica);
    expect(trocado.status, JSON.stringify(trocado.body)).toBe(200);
    expect(trocado.body).toMatchObject({ responsavel: { id: id.cardiologista }, academico: { id: id.academica } });
    // O evento PRECEPTOR_TROCADO com quem trocou (usuário, papel e unidade da sessão), o motivo e os preceptores.
    const [primeiro] = await eventos();
    expect(await eventos()).toEqual([
      {
        id: primeiro!.id,
        kind: 'PRECEPTOR_TROCADO',
        userId: id.academica,
        role: 'ACADEMICO',
        unitId: id.ubs,
        reason: MOTIVO,
        data: { academicoId: id.academica, anteriorId: id.medica, preceptorId: id.cardiologista },
      },
    ]);
    // O painel devolvido já traz a troca, com o motivo.
    const p1 = trocado.body as PainelAtendimento;
    expect(p1.trocasDePreceptor).toEqual([{ em: expect.any(String), por: nomes.get(id.academica), de: nomes.get(id.medica), para: nomes.get(id.cardiologista), motivo: MOTIVO }]);
    expect(Math.abs(Date.parse(p1.trocasDePreceptor[0]!.em) - Date.now())).toBeLessThan(60_000);
    // A trilha leva o eventoId e não o motivo (o hash do payload confere sem ele).
    expect(await auditou('atendimento.preceptor', enc.medico)).toBe(1);
    const trilha = await db.auditEntry.findFirstOrThrow({ where: { action: 'atendimento.preceptor', entityId: enc.medico }, select: { payloadHash: true } });
    const payload = { academicoId: id.academica, anteriorId: id.medica, preceptorId: id.cardiologista, eventoId: primeiro!.id };
    expect(payloadMatches(payload, trilha.payloadHash)).toBe(true);
    expect(payloadMatches({ ...payload, motivo: MOTIVO }, trilha.payloadHash)).toBe(false);
    // Repetir o mesmo preceptor não grava nada.
    expect((await trocar(id.cardiologista, tk.academica)).status).toBe(200);
    expect(await eventos()).toHaveLength(1);
    expect(await auditou('atendimento.preceptor', enc.medico)).toBe(1);
    expect((await fila(tk.cardiologista)).aguardando.map((i) => i.registro.id)).toEqual([n.body.id]);
    expect((await fila(tk.medica)).aguardando).toEqual([]);
    expect(erro(await validar(n.body.id))).toEqual([403, 'PROIBIDO']);
    // A gestão troca de volta (o segundo evento, na ordem); validado, a troca não vale mais e não grava evento.
    expect((await trocar(id.medica, tk.gestora, VOLTA)).body).toMatchObject({ responsavel: { id: id.medica } });
    expect((await eventos()).map((e) => [e.userId, e.role, e.reason, e.data])).toEqual([
      [id.academica, 'ACADEMICO', MOTIVO, { academicoId: id.academica, anteriorId: id.medica, preceptorId: id.cardiologista }],
      [gestora.id, 'GESTOR', VOLTA, { academicoId: id.academica, anteriorId: id.cardiologista, preceptorId: id.medica }],
    ]);
    expect((await validar(n.body.id)).status).toBe(200);
    expect(erro(await trocar(id.cardiologista, tk.academica))).toEqual([422, 'TROCA_DE_PRECEPTOR']);
    expect(await eventos()).toHaveLength(2);
    // O painel lido pelo acadêmico traz as duas trocas, da mais antiga para a mais nova.
    const lido = await get(`/api/atendimento/encounters/${enc.medico}`, tk.academica);
    expect(lido.status, JSON.stringify(lido.body)).toBe(200);
    expect((lido.body as PainelAtendimento).trocasDePreceptor).toEqual([
      { em: expect.any(String), por: nomes.get(id.academica), de: nomes.get(id.medica), para: nomes.get(id.cardiologista), motivo: MOTIVO },
      { em: expect.any(String), por: nomes.get(gestora.id), de: nomes.get(id.cardiologista), para: nomes.get(id.medica), motivo: VOLTA },
    ]);
    // O atendimento sem troca: [].
    expect(((await get(`/api/atendimento/encounters/${enc.avulso}`, tk.medica)).body as PainelAtendimento).trocasDePreceptor).toEqual([]);

    // As lotações: a gestão habilita o preceptor (só de papel clínico e nível superior) e o padrão do acadêmico (um elegível).
    const l = await get('/api/atendimento/preceptoria/lotacoes', tk.gestora);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    const lotacoes = l.body as LotacaoPreceptoria[];
    const daAcademica = lotacoes.find((x) => x.usuario.id === id.academica)!;
    expect(daAcademica).toMatchObject({ papel: 'ACADEMICO', cbo: '225125', profissao: 'MEDICINA', preceptor: false, preceptorPadrao: { id: id.medica } });
    expect(lotacoes.at(-1)!.papel).toBe('ACADEMICO');
    expect(lotacoes.find((x) => x.usuario.id === id.medica && x.papel === 'MEDICO')).toMatchObject({ preceptor: true });
    const daEnfermagem = lotacoes.find((x) => x.usuario.id === id.enfermeiro)!;
    const alterar = (lotacaoId: string, corpo: object, token = tk.gestora) => t.http().patch(`/api/atendimento/preceptoria/lotacoes/${lotacaoId}`).set(auth(token)).send(corpo);
    const social = await db.userAssignment.findFirstOrThrow({ where: { userId: id.social, unitId: id.ubs } });
    expect(caminhos(await alterar(social.id, { preceptor: true }))).toEqual(['preceptor']);
    expect(caminhos(await alterar(daEnfermagem.id, { preceptorPadraoId: id.medica }))).toEqual(['preceptorPadraoId']);
    expect(caminhos(await alterar(daAcademica.id, {}))).toEqual(['preceptor']);
    expect(erro(await alterar(daAcademica.id, { preceptorPadraoId: id.enfermeiro }))).toEqual([422, 'PRECEPTOR_INELEGIVEL']);
    expect(erro(await alterar(daAcademica.id, { preceptorPadraoId: id.cardiologista }, tk.medica))).toEqual([403, 'PROIBIDO']);
    const padrao = await alterar(daAcademica.id, { preceptorPadraoId: id.cardiologista });
    expect(padrao.status, JSON.stringify(padrao.body)).toBe(200);
    expect(padrao.body).toMatchObject({ id: daAcademica.id, preceptorPadrao: { id: id.cardiologista } });
    expect(await auditou('preceptoria.alterar', daAcademica.id)).toBe(1);
    const enfermagem = await alterar(daEnfermagem.id, { preceptor: true });
    expect(enfermagem.body).toMatchObject({ preceptor: true, profissao: 'ENFERMAGEM' });
    // A enfermagem habilitada não é preceptora do acadêmico de medicina; a lotação de outra unidade responde 404.
    const outra = await pessoa('Dalva Outra Preceptoria Teste');
    enc.troca = await acolher(outra.id);
    const opcoes = (await get(`/api/atendimento/preceptores?atendimentoId=${enc.troca}`, tk.academica)).body as OpcoesDePreceptor;
    expect(opcoes.elegiveis.map((x) => x.id).sort()).toEqual([id.cardiologista, id.medica].sort());
    expect(opcoes.sugerido).toBe(id.cardiologista);
    const daUpa = await db.userAssignment.findFirstOrThrow({ where: { userId: id.medica, unitId: id.upa } });
    expect((await alterar(daUpa.id, { preceptor: true })).status).toBe(404);
  });

  it('na UPA, a validação do preceptor lança a produção em nome dele (com os procedimentos que ele conferiu)', async () => {
    const daUpa = await db.userAssignment.findFirstOrThrow({ where: { userId: id.medica, unitId: id.upa } });
    const hab = await t.http().patch(`/api/atendimento/preceptoria/lotacoes/${daUpa.id}`).set(auth(tk.gestoraUpa)).send({ preceptor: true });
    expect(hab.status, JSON.stringify(hab.body)).toBe(200);
    const p = await pessoa('Elvira Urgencia Preceptoria Teste');
    const e = await acolher(p.id, tk.recepcaoUpa, 'URGENCIA');
    expect((await assumir(e, id.medica, tk.academicaUpa)).status).toBe(200);
    const n = await nota(e, { ...SOAP, assessment: 'Pneumonia', data: { procedimentos: [{ codigo: '0301100039', quantidade: 1 }] } }, tk.academicaUpa);
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect((await enviar(n.body.id, tk.academicaUpa)).status).toBe(200);
    // Ninguém lança produção antes da validação.
    expect(await db.productionRecord.count({ where: { noteId: n.body.id } })).toBe(0);
    const v = await validar(n.body.id, { procedimentos: [{ codigo: '0214010015', quantidade: 1 }] }, tk.medicaUpa);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body.procedimentos).toMatchObject([{ codigo: '0214010015', lancado: true }]);
    const producao = await db.productionRecord.findMany({
      where: { noteId: n.body.id },
      orderBy: { procedureCode: 'asc' },
      select: { procedureCode: true, instrument: true, professionalId: true, cbo: true, cid: true, origin: true, encounterId: true },
    });
    expect(producao).toEqual([
      { procedureCode: '0214010015', instrument: 'BPA_C', professionalId: id.medica, cbo: '225125', cid: 'J189', origin: 'REGISTRO', encounterId: e },
      { procedureCode: '0301060061', instrument: 'BPA_I', professionalId: id.medica, cbo: '225125', cid: 'J189', origin: 'REGISTRO', encounterId: e },
    ]);
  });

  it('o CID notificável do registro do acadêmico não notifica no envio nem no encerramento: a notificação sai na validação, em nome do preceptor', async () => {
    const p = await pessoa('Fabiana Dengue Preceptoria Teste');
    const e = await acolher(p.id);
    expect((await assumir(e, id.medica)).status).toBe(200);
    const n = await nota(e, { ...SOAP, assessment: 'Dengue sem sinais de alarme', codes: [{ system: 'CID10', code: 'A90' }] });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect((await enviar(n.body.id)).status).toBe(200);
    const notificacoes = () => db.notification.findMany({ where: { encounterId: e }, select: { notifierId: true, conditionKey: true } });
    expect((await post(`/api/clinical/encounters/${e}/close`, tk.academica, { outcome: 'ALTA' })).status).toBe(200);
    expect(await notificacoes()).toEqual([]);
    const v = await validar(n.body.id);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(await notificacoes()).toEqual([{ notifierId: id.medica, conditionKey: 'dengue' }]);
  });
});
