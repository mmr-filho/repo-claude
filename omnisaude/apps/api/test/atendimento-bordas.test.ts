import { createHash } from 'node:crypto';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import {
  cnsFromBase,
  completeCpf,
  instanteLocal,
  localDateString,
  somarDias,
  VIAS_DA_RECEITA,
  type DetalheAgenda,
  type DetalheAgendamento,
  type DocumentosDoAtendimento,
  type PainelAtendimento,
  type TurnoDaGrade,
} from '@omnisaude/shared';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { formatDate, formatDateTime } from '../src/modules/signatures/pdf';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { textoDoPdf } from './helpers/relatorios';

/**
 * As bordas do atendimento (docs/ATENDIMENTO.md, seção 9.1): o cancelamento recusado quando a regulação própria já deu o
 * agendamento como realizado; a pessoa falecida e a unificada não chegam; a chegada tardia do agendamento que a falta
 * devolveu à regulação; desfazer a chegada do confirmado (volta a confirmado e a vaga continua dele); a receita com as
 * vias e os itens fora, e os PDFs com os dados da pessoa certa; a produção do registro com data passada na virada da
 * competência e na competência seguinte quando a do dia já foi exportada; o atendimento cancelado não faz a pessoa
 * "da unidade" para a regulação.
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
const endereco = { cep: '77405070', street: 'Rua das Bordas', number: '70', district: 'Setor Aeroporto', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const MOTIVO = 'Aberto por engano na recepção';
/** O texto do PDF numa linha só (a quebra de linha do parágrafo vira espaço). */
const texto = (pdf: Buffer) => textoDoPdf(pdf).replace(/\s+/g, ' ');
const mascara = (cpf: string) => `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;

function binario(res: NodeJS.EventEmitter, cb: (err: Error | null, body: Buffer) => void) {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(c));
  res.on('end', () => cb(null, Buffer.concat(partes)));
}

describe.runIf(enabled)('atendimento: bordas (API-ATENDIMENTO)', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  const tk = { recepcao: '', gestora: '', medica: '', enfermeiro: '', recepcaoUpa: '', medicaUpa: '' };
  const id = { medica: '', ubs: '', upa: '' };
  let seq = 0;
  let ag: DetalheAgenda;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  beforeAll(async () => {
    t = await startTestApp('atendbordas');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    id.medica = (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'medica')!.cpf } })).id;
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: 'UBS Centro' } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: 'UPA 24h Norte' } })).id;
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    tk.enfermeiro = await t.login('enfermeiro', 'UBS Centro', 'ENFERMAGEM');
    tk.recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    tk.medicaUpa = await t.login('medica', 'UPA 24h Norte', 'MEDICO');
    ag = await criarAgenda('Clínica médica das bordas', todoDia('07:00', '12:00'));
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  async function criarAgenda(nome: string, turnos: Turno[]) {
    const r = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(tk.gestora))
      .send({ profissionalId: id.medica, cbo: '225125', nome, horizonteDias: 30, grade: { vigenciaDe: hoje, vigenciaAte: null, turnos } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgenda;
  }

  /** Pessoa sintética (CPF e CNS gerados com dígitos válidos). */
  async function pessoa(nome: string) {
    seq++;
    const cpf = completeCpf(`4790${String(seq).padStart(5, '0')}`);
    const cns = cnsFromBase(`2790${String(seq).padStart(7, '0')}`);
    const r = await t.http().post('/api/patients').set(auth(tk.recepcao)).send({ name: nome, birthDate: '1958-09-17', sex: 'F', cpf, cns, motherName: 'Mae Bordas Teste', address: endereco, confirmNotDuplicate: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { id: r.body.id as string, cpf, cns, nome };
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

  const marcar = (agendaId: string, pacienteId: string, hora: string) =>
    comRelogio(instante(hoje, '06:00'), () =>
      t
        .http()
        .post('/api/agenda/agendamentos')
        .set(auth(tk.recepcao))
        .send({ agendaId, pacienteId, inicio: instante(hoje, hora), tipo: 'PRIMEIRA_CONSULTA' }),
    );
  async function marcado(agendaId: string, pacienteId: string, hora: string) {
    const r = await marcar(agendaId, pacienteId, hora);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgendamento;
  }
  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const chegada = (agendamentoId: string) => comRelogio(instante(hoje, '06:50'), () => post(`/api/agenda/agendamentos/${agendamentoId}/chegada`, tk.recepcao));
  const acolher = (pacienteId: string, token = tk.recepcao) => post('/api/reception/check-in', token, { patientId: pacienteId, kind: 'AMBULATORIAL', semAgendamento: true });
  const erro = (r: Resposta) => [r.status, r.body?.code];
  const eventos = async (agendamentoId: string) => (await db.appointmentEvent.findMany({ where: { appointmentId: agendamentoId }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { kind: true } })).map((e) => e.kind);
  /** Uma solicitação da regulação própria (sintética, gravada direto), na situação e com o agendamento pedidos. */
  let protocolo = 0;
  const solicitacao = (pacienteId: string, unitId: string, status: 'PENDENTE' | 'AGENDADA' | 'REALIZADA', appointmentId: string | null = null) =>
    db.regulationRequest.create({
      data: {
        protocol: `REG-2026-99${String(++protocolo).padStart(4, '0')}`,
        kind: 'CONSULTA',
        specialty: 'CARDIOLOGIA',
        procedureCode: '0301010072',
        procedureName: 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA',
        patientId: pacienteId,
        unitId,
        requesterId: id.medica,
        requesterCbo: '225125',
        priority: 'AZUL',
        requestedPriority: 'AZUL',
        clinicalSummary: 'Resumo clínico sintético do teste',
        criteria: [],
        protocolIssues: [],
        status,
        appointmentId,
      },
    });

  it('a regulação própria que já deu o agendamento como realizado impede cancelar e desfazer a chegada', async () => {
    const p = await pessoa('Alice Regulacao Realizada Teste');
    const g = await marcado(ag.id, p.id, '07:30');
    const c = await chegada(g.id);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    await solicitacao(p.id, id.ubs, 'REALIZADA', g.id);
    expect(erro(await post(`/api/atendimento/encounters/${c.body.atendimentoId}/cancelar`, tk.recepcao, { motivo: MOTIVO }))).toEqual([422, 'CANCELAMENTO_REGULACAO_REALIZADA']);
    expect(erro(await post(`/api/atendimento/agendamentos/${g.id}/desfazer-chegada`, tk.recepcao, { motivo: MOTIVO }))).toEqual([422, 'CANCELAMENTO_REGULACAO_REALIZADA']);
    const painel = (await t.http().get(`/api/atendimento/encounters/${c.body.atendimentoId}`).set(auth(tk.medica))).body as PainelAtendimento;
    expect(painel.acoes).toMatchObject({ cancelar: false, desfazerChegada: false });
    expect(painel.acoes.motivos.cancelar).toMatch(/regulação/);
    expect((await db.encounter.findUniqueOrThrow({ where: { id: c.body.atendimentoId } })).status).toBe('ABERTO');
    expect((await db.appointment.findUniqueOrThrow({ where: { id: g.id } })).status).toBe('ATENDIDO');
  });

  it('a pessoa falecida e a unificada não chegam nem são acolhidas; a falecida tem registro com data passada de antes do óbito', async () => {
    const falecida = await pessoa('Benedita Falecida Teste');
    const gF = await marcado(ag.id, falecida.id, '08:00');
    await db.patient.update({ where: { id: falecida.id }, data: { deceasedAt: new Date(`${hoje}T00:00:00Z`) } });
    expect(erro(await chegada(gF.id))).toEqual([422, 'PACIENTE_FALECIDO']);
    expect(erro(await acolher(falecida.id))).toEqual([422, 'PACIENTE_FALECIDO']);
    const motivo = 'Atendimento de ontem registrado no papel durante a queda da rede';
    const ontem = await post('/api/atendimento/data-passada', tk.medica, { pacienteId: falecida.id, data: somarDias(hoje, -1), horario: '10:00', motivo });
    expect(ontem.status, JSON.stringify(ontem.body)).toBe(201);

    const duplicada = await pessoa('Carmem Duplicada Teste');
    const fica = await pessoa('Carmem Cadastro Que Fica Teste');
    const gU = await marcado(ag.id, duplicada.id, '08:30');
    await db.patient.update({ where: { id: duplicada.id }, data: { mergedIntoId: fica.id } });
    expect(erro(await chegada(gU.id))).toEqual([409, 'PACIENTE_UNIFICADO']);
    expect(erro(await acolher(duplicada.id))).toEqual([409, 'PACIENTE_UNIFICADO']);
    expect(erro(await post('/api/atendimento/data-passada', tk.medica, { pacienteId: duplicada.id, data: somarDias(hoje, -1), horario: '10:00', motivo }))).toEqual([409, 'PACIENTE_UNIFICADO']);
    expect(await db.encounter.count({ where: { patientId: { in: [falecida.id, duplicada.id] } } })).toBe(1);
    expect((await db.appointment.findMany({ where: { id: { in: [gF.id, gU.id] } }, select: { status: true } })).map((a) => a.status)).toEqual(['AGENDADO', 'AGENDADO']);
  });

  it('chegada tardia: o agendamento da regulação que a falta devolveu à solicitação fica com a regulação; o que ela ainda acompanha chega', async () => {
    const cedo = await criarAgenda('Clínica médica da chegada tardia da regulação', todoDia('07:00', '08:00'));
    const p = await pessoa('Dalila Tardia Regulacao Teste');
    const g = await marcado(cedo.id, p.id, '07:00');
    // Marcado pela regulação (canal REGULACAO), sem solicitação que o acompanhe: a falta o devolveu à fila.
    await db.appointment.update({ where: { id: g.id }, data: { channel: 'REGULACAO' } });
    const tardia = () => post(`/api/atendimento/agendamentos/${g.id}/chegada-tardia`, tk.recepcao, { motivo: 'Chegou depois da baixa das faltas' });
    await comRelogio(instante(hoje, '08:10'), async () => {
      expect((await post(`/api/agenda/agendamentos/${g.id}/falta`, tk.recepcao)).status).toBe(200);
      expect(erro(await tardia())).toEqual([422, 'CHEGADA_TARDIA_NAO_PERMITIDA']);
      expect((await db.appointment.findUniqueOrThrow({ where: { id: g.id } })).status).toBe('FALTOU');
      // A solicitação ainda agendada com ele: a chegada tardia vale.
      await solicitacao(p.id, id.ubs, 'AGENDADA', g.id);
      const r = await tardia();
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ jaRegistrada: false, agendamento: { situacao: 'ATENDIDO' } });
    });
  });

  it('desfazer a chegada do confirmado: volta a confirmado no mesmo horário, a vaga continua dele e o histórico tem a chegada e a anulação', async () => {
    const p = await pessoa('Eunice Confirmada Teste');
    const g = await marcado(ag.id, p.id, '09:00');
    const confirmado = await comRelogio(instante(hoje, '06:10'), () => post(`/api/agenda/agendamentos/${g.id}/confirmar`, tk.recepcao, { canal: 'TELEFONE' }));
    expect(confirmado.status, JSON.stringify(confirmado.body)).toBe(200);
    const c = await chegada(g.id);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const desfeita = await comRelogio(instante(hoje, '07:10'), () => post(`/api/atendimento/agendamentos/${g.id}/desfazer-chegada`, tk.recepcao, { motivo: MOTIVO }));
    expect(desfeita.status, JSON.stringify(desfeita.body)).toBe(200);
    expect(desfeita.body).toMatchObject({ atendimentoMantido: false, agendamento: { id: g.id, situacao: 'CONFIRMADO' }, atendimento: { situacao: 'CANCELADO' } });
    const a = await db.appointment.findUniqueOrThrow({ where: { id: g.id } });
    expect(a).toMatchObject({ status: 'CONFIRMADO', arrivedAt: null, arrivedBy: null, startsAt: new Date(instante(hoje, '09:00')) });
    expect(a.confirmedAt).not.toBeNull();
    expect(await eventos(g.id)).toEqual(['MARCADO', 'CONFIRMADO', 'CHEGADA', 'CHEGADA_ANULADA']);
    // A vaga é dele: outra pessoa não marca no mesmo horário.
    const outra = await pessoa('Fernanda Mesmo Horario Teste');
    expect(erro(await marcar(ag.id, outra.id, '09:00'))).toEqual([409, 'VAGA_OCUPADA']);
  });

  it('documentos: a receita comum e a de controle especial em duas vias cada, sem os itens de formulário próprio; os PDFs com os dados da pessoa certa', async () => {
    const p = await pessoa('Gloria Receita Documentos Teste');
    const outra = await pessoa('Helena Outra Pessoa Documentos Teste');
    expect((await acolher(outra.id)).status).toBe(201);
    const e = (await acolher(p.id)).body.id as string;
    expect((await post(`/api/clinical/encounters/${e}/start`, tk.medica)).status).toBe(200);
    const sertralina = await db.product.create({ data: { code: 'TST-C1-001', description: 'Sertralina 50 mg comprimido', activeIngredient: 'sertralina', unit: 'CP', controlledList: 'C1' } });
    const dipirona = await db.product.findUniqueOrThrow({ where: { code: 'MED001' } });
    const diazepam = await db.product.findUniqueOrThrow({ where: { code: 'MED015' } });
    const rx = await post(`/api/clinical/encounters/${e}/prescriptions`, tk.medica, {
      items: [
        { productId: dipirona.id, description: dipirona.description, dose: 1, doseUnit: 'CP', frequencyHours: 6, durationDays: 3 },
        { productId: sertralina.id, description: sertralina.description, dose: 1, doseUnit: 'CP', frequencyHours: 24, durationDays: 30 },
        { productId: diazepam.id, description: diazepam.description, dose: 1, doseUnit: 'CP', frequencyHours: 24, durationDays: 10 },
        { description: 'Soro fisiológico 0,9% para lavagem nasal', instructions: 'Duas vezes ao dia' },
      ],
      justification: 'Prescrição conferida com a pessoa',
    });
    expect(rx.status, JSON.stringify(rx.body)).toBe(201);
    const exame = await post(`/api/clinical/encounters/${e}/exams`, tk.medica, { items: [{ sigtapCode: '0202020380', name: 'Hemograma completo' }] });
    expect(exame.status, JSON.stringify(exame.body)).toBe(201);
    const docs = (await t.http().get(`/api/atendimento/encounters/${e}/documentos`).set(auth(tk.medica))).body as DocumentosDoAtendimento;
    expect(docs.disponiveis.find((d) => d.tipo === 'RECEITA')).toMatchObject({ referenciaId: rx.body.prescription.id, disponivel: true, itensFora: ['Diazepam 10 mg comprimido (lista B1)'], vias: 4 });

    const imprimir = (corpo: object, token = tk.medica) => t.http().post(`/api/atendimento/encounters/${e}/documentos`).set(auth(token)).send(corpo).buffer(true).parse(binario);
    const receita = await imprimir({ tipo: 'RECEITA', prescricaoId: rx.body.prescription.id });
    expect(receita.status).toBe(200);
    const pdf = receita.body as Buffer;
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(4);
    const sha256 = createHash('sha256').update(pdf).digest('hex');
    expect(receita.headers['x-documento-sha256']).toBe(sha256);
    expect(await db.auditEntry.count({ where: { action: 'documento.imprimir', entityId: `${e}:RECEITA:${rx.body.prescription.id}:${sha256}` } })).toBe(1);
    const tReceita = texto(pdf);
    expect(tReceita.split(`Paciente: ${p.nome}`).length - 1).toBe(4);
    expect(tReceita).toContain(`CNS ${p.cns}`);
    for (const via of [...VIAS_DA_RECEITA.COMUM, ...VIAS_DA_RECEITA.CONTROLE_ESPECIAL]) expect(tReceita).toContain(via);
    for (const item of ['Dipirona sódica 500 mg comprimido', 'Sertralina 50 mg comprimido', 'Soro fisiológico 0,9% para lavagem nasal']) expect(tReceita).toContain(item);
    expect(tReceita).toContain('Identificação do comprador');
    expect(tReceita).not.toContain('Diazepam');
    expect(tReceita).not.toContain(outra.nome);
    expect(tReceita).not.toContain(p.cpf);
    expect(tReceita).not.toContain(mascara(p.cpf));

    // Só com itens de formulário próprio, não há receita para imprimir.
    const soB1 = await post(`/api/clinical/encounters/${e}/prescriptions`, tk.medica, {
      items: [{ productId: diazepam.id, description: diazepam.description, dose: 1, doseUnit: 'CP' }],
      justification: 'Prescrição conferida com a pessoa',
    });
    expect(soB1.status, JSON.stringify(soB1.body)).toBe(201);
    expect(erro(await post(`/api/atendimento/encounters/${e}/documentos`, tk.medica, { tipo: 'RECEITA', prescricaoId: soB1.body.prescription.id }))).toEqual([422, 'DOCUMENTO_INDISPONIVEL']);

    // O pedido de exames (a enfermagem também imprime) e o comprovante (só o nome, sem CPF nem CNS).
    const pedido = await imprimir({ tipo: 'PEDIDO_EXAME' }, tk.enfermeiro);
    expect(pedido.status).toBe(200);
    const tPedido = texto(pedido.body as Buffer);
    expect(tPedido).toContain(`Paciente: ${p.nome}`);
    expect(tPedido).toContain('Hemograma completo (SIGTAP 0202020380)');
    expect(tPedido).not.toContain(outra.nome);
    const comprovante = await imprimir({ tipo: 'COMPROVANTE', acompanhante: 'Acompanhante Inventada Teste' }, tk.recepcao);
    expect(comprovante.status).toBe(200);
    const tComprovante = texto(comprovante.body as Buffer);
    expect(tComprovante).toContain(`Declaramos, para os devidos fins, que ${p.nome} esteve nesta unidade de saúde`);
    expect(tComprovante).toContain('Acompanhante: Acompanhante Inventada Teste');
    for (const dado of [p.cns, p.cpf, mascara(p.cpf), outra.nome]) expect(tComprovante).not.toContain(dado);
    expect(tComprovante).not.toContain('Registrado depois');
  });

  it('o registro com data passada: o comprovante e o pedido de exames trazem "Registrado depois", com quando e por quem, sem o motivo', async () => {
    const p = await pessoa('Mauro Data Passada Documentos Teste');
    const motivo = 'Queda de energia na unidade: atendimento anotado no papel';
    const r = await post('/api/atendimento/data-passada', tk.medica, { pacienteId: p.id, data: somarDias(hoje, -1), horario: '10:00', motivo });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const e = (r.body as PainelAtendimento).id;
    const exame = await post(`/api/clinical/encounters/${e}/exams`, tk.medica, { items: [{ sigtapCode: '0202020380', name: 'Hemograma completo' }] });
    expect(exame.status, JSON.stringify(exame.body)).toBe(201);
    const imprimir = (corpo: object, token: string) => t.http().post(`/api/atendimento/encounters/${e}/documentos`).set(auth(token)).send(corpo).buffer(true).parse(binario);
    const enc = await db.encounter.findUniqueOrThrow({ where: { id: e } });
    const medica = await db.user.findUniqueOrThrow({ where: { id: id.medica } });
    const marca = `Registrado depois (em ${formatDateTime(enc.createdAt, fuso)}, por ${medica.socialName ?? medica.name})`;
    for (const [corpo, token] of [
      [{ tipo: 'COMPROVANTE' }, tk.recepcao],
      [{ tipo: 'PEDIDO_EXAME' }, tk.medica],
    ] as const) {
      const pdf = await imprimir(corpo, token);
      expect(pdf.status).toBe(200);
      const tPdf = texto(pdf.body as Buffer);
      expect(tPdf).toContain(marca);
      expect(tPdf).not.toContain(motivo);
    }
    // O comprovante diz o dia e a hora verdadeiros (o início informado), sem o fim.
    expect(texto((await imprimir({ tipo: 'COMPROVANTE' }, tk.recepcao)).body as Buffer)).toContain(`esteve nesta unidade de saúde em ${formatDate(enc.startedAt, fuso)}, às 10:00.`);
  });

  it('data passada na UPA: a produção no dia verdadeiro, na competência do dia (virada do mês) ou na seguinte quando a do dia já foi exportada', async () => {
    // O relógio no dia 2 do mês: o dia 1 menos um é o último dia do mês anterior (outra competência).
    const mes = hoje.slice(0, 7);
    const relogio = instante(`${mes}-02`, '10:00');
    const ultimoDoMesAnterior = somarDias(`${mes}-01`, -1);
    const penultimo = somarDias(ultimoDoMesAnterior, -1);
    const comp = (data: string) => data.slice(0, 7).replace('-', '');
    const p = await pessoa('Iolanda Data Passada Producao Teste');
    const motivo = 'Atendimento da noite registrado no papel durante a queda de energia';
    const registrarEAssinar = async (data: string, horario: string) => {
      const r = await comRelogio(relogio, () => post('/api/atendimento/data-passada', tk.medicaUpa, { pacienteId: p.id, data, horario, motivo }));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const e = (r.body as PainelAtendimento).id;
      const n = await post(`/api/clinical/encounters/${e}/notes`, tk.medicaUpa, {
        kind: 'SOAP',
        subjective: 'Cefaleia',
        assessment: 'Hipertensão arterial',
        codes: [{ system: 'CID10', code: 'I10' }],
        data: { procedimentos: [{ codigo: '0301100039', quantidade: 2 }] },
      });
      expect(n.status, JSON.stringify(n.body)).toBe(201);
      const s = await post(`/api/clinical/notes/${n.body.id}/sign`, tk.medicaUpa);
      expect(s.status, JSON.stringify(s.body)).toBe(200);
      return db.productionRecord.findMany({
        where: { encounterId: e },
        orderBy: { procedureCode: 'asc' },
        select: { procedureCode: true, instrument: true, quantity: true, professionalId: true, cbo: true, competencia: true, performedAt: true, unitId: true, origin: true },
      });
    };
    const base = { professionalId: id.medica, cbo: '225125', unitId: id.upa, origin: 'REGISTRO' };

    // Sem exportação: a competência do dia verdadeiro (o mês anterior ao do registro).
    expect(await registrarEAssinar(ultimoDoMesAnterior, '22:30')).toEqual([
      { ...base, procedureCode: '0301010072', instrument: 'BPA_I', quantity: 1, competencia: comp(ultimoDoMesAnterior), performedAt: new Date(instante(ultimoDoMesAnterior, '22:30')) },
      { ...base, procedureCode: '0301100039', instrument: 'BPA_C', quantity: 2, competencia: comp(ultimoDoMesAnterior), performedAt: new Date(instante(ultimoDoMesAnterior, '22:30')) },
    ]);

    // O BPA-I daquela competência já foi exportado: o BPA-I vai para a próxima aberta; o BPA-C fica na do dia.
    await db.billingExport.create({
      data: { unitId: id.upa, competencia: comp(ultimoDoMesAnterior), instrument: 'BPA_I', fileName: 'PABPA.TST', content: '', lines: 0, controlField: '1111', createdBy: id.medica },
    });
    expect(await registrarEAssinar(penultimo, '15:00')).toEqual([
      { ...base, procedureCode: '0301010072', instrument: 'BPA_I', quantity: 1, competencia: comp(`${mes}-01`), performedAt: new Date(instante(penultimo, '15:00')) },
      { ...base, procedureCode: '0301100039', instrument: 'BPA_C', quantity: 2, competencia: comp(penultimo), performedAt: new Date(instante(penultimo, '15:00')) },
    ]);
  });

  it('o realizado pelo fechamento do dia: a recepção encerra (alta) o atendimento que a médica assinou e esqueceu aberto', async () => {
    const p = await pessoa('Kelly Esquecida Aberta Teste');
    const e = (await acolher(p.id)).body.id as string;
    expect((await post(`/api/clinical/encounters/${e}/start`, tk.medica)).status).toBe(200);
    const n = await post(`/api/clinical/encounters/${e}/notes`, tk.medica, { kind: 'SOAP', subjective: 'Tosse seca', assessment: 'Resfriado comum', codes: [{ system: 'CID10', code: 'J00' }] });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect((await post(`/api/clinical/notes/${n.body.id}/sign`, tk.medica)).status).toBe(200);
    expect((await db.encounter.findUniqueOrThrow({ where: { id: e } })).realizedAt).toBeNull();
    expect(erro(await post(`/api/clinical/encounters/${e}/close`, tk.recepcao, { outcome: 'INTERNACAO' }))).toEqual([403, 'DESFECHO_NAO_PERMITIDO']);
    const fim = await post(`/api/clinical/encounters/${e}/close`, tk.recepcao, { outcome: 'ALTA' });
    expect(fim.status, JSON.stringify(fim.body)).toBe(200);
    const enc = await db.encounter.findUniqueOrThrow({ where: { id: e } });
    const assinatura = (await db.clinicalNote.findUniqueOrThrow({ where: { id: n.body.id } })).signedAt!;
    expect(enc).toMatchObject({ status: 'ENCERRADO', outcome: 'ALTA', endedBy: (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'recepcao')!.cpf } })).id });
    expect(enc.realizedAt).toEqual(new Date(Math.max(enc.endedAt!.getTime(), assinatura.getTime())));
    const painel = (await t.http().get(`/api/atendimento/encounters/${e}`).set(auth(tk.medica))).body as PainelAtendimento;
    expect(painel).toMatchObject({ exibida: 'REALIZADO', desfecho: 'ALTA' });
  });

  it('o atendimento cancelado não faz a pessoa "da unidade": a solicitação da regulação de outra unidade continua fechada para a UBS', async () => {
    const p = await pessoa('Jacira Regulacao Outra Unidade Teste');
    const s = await solicitacao(p.id, id.upa, 'PENDENTE');
    const ver = () => t.http().get(`/api/regulacao/solicitacoes/${s.id}`).set(auth(tk.recepcao));
    expect((await ver()).status).toBe(403);
    const cancelado = (await acolher(p.id)).body.id as string;
    expect((await post(`/api/atendimento/encounters/${cancelado}/cancelar`, tk.recepcao, { motivo: MOTIVO })).status).toBe(200);
    expect((await ver()).status).toBe(403);
    expect((await acolher(p.id)).status).toBe(201);
    expect((await ver()).status).toBe(200);
  });
});
