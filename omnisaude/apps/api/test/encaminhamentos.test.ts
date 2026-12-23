import 'reflect-metadata';
import { demoFixtures, payloadMatches, verifyAuditChain, type TenantClient, type TenantInfo } from '@omnisaude/database';
import { planAppointmentReminder } from '@omnisaude/messaging';
import {
  AUDITORIA_ATENDIMENTO,
  cnsFromBase,
  completeCpf,
  diaDaSemana,
  ESPECIALIDADE_POR_CODIGO,
  ESPECIALIDADES,
  instanteLocal,
  localDateString,
  somarDias,
  type DestinoDto,
  type DetalheAgenda,
  type DetalheAgendamento,
  type DetalheEncaminhamento,
  type EventoDoAgendamento,
  type ListaEncaminhamentos,
  type ResultadoEncaminhamento,
  type TurnoDaGrade,
  type VagasDoDestino,
} from '@omnisaude/shared';
import { createHash, randomUUID } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { VagasService } from '../src/modules/agenda/vagas.service';
import { AVISO_SEM_VAGA } from '../src/modules/encaminhamentos/encaminhamentos.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * Encaminhamentos (docs/ATENDIMENTO.md, seções 3.8, 3.9, 5.2, 5.4 e 9.2): o catálogo de destinos (os 13 da 0038 com o
 * CBO de ESPECIALIDADES, cadastrar, alterar, desativar e as permissões); as regras do encaminhar; o interno no próximo
 * horário, no escolhido e aguardando vaga, com o canal ENCAMINHADO e a unidade solicitante no histórico do agendamento,
 * a auditoria agenda.marcar e a confirmação como na marcação pela recepção; a última vaga disputada com a recepção, o
 * próximo livre que passa ao seguinte e o agendar simultâneo; a situação exibida pelo agendamento (remarcado, faltou,
 * marcado de novo e realizado); o externo com a guia e o acompanhamento; cancelar (o interno agendado desmarca); os
 * recebidos pela unidade das agendas; a pessoa falecida e a unificação; o protocolo no ano local; a busca paginada e o
 * detalhe auditado; regulacaoEnabled no /auth/me. Cada cenário usa as suas pessoas; os internos marcam em agendas de
 * profissionais criados aqui, com CBO que a demonstração não tem (as vagas esperadas saem da rota de vagas, no mesmo
 * relógio).
 */
const enabled = await pgAvailable();

type Turno = Omit<TurnoDaGrade, 'id'>;
type Resposta = Awaited<ReturnType<ReturnType<TestApp['http']>['get']>>;
const UBS = 'UBS Centro';
const UPA = 'UPA 24h Norte';
const MOTIVO = 'Ansiedade com crises frequentes e prejuízo no trabalho, sem melhora com o manejo na unidade';
const COTAS_LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
const turno = (diaSemana: number, inicio: string, fim: string): Turno => ({ diaSemana, inicio, fim, modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario: 1, fichas: null, cotas: COTAS_LIVRES, reservas: [] });
const todoDia = (inicio: string, fim: string): Turno[] => [0, 1, 2, 3, 4, 5, 6].map((d) => turno(d, inicio, fim));
const endereco = { cep: '77405090', street: 'Rua do Encaminhamento', number: '90', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const mascara = (cpf: string) => `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
const dataBr = (d: string) => d.split('-').reverse().join('/');

/** Texto das linhas desenhadas no PDF (pdf-lib: fontes padrão, texto em hexadecimal WinAnsi, conteúdo comprimido). */
function textoDoPdf(pdf: Buffer): string {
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
const texto = (pdf: Buffer) => textoDoPdf(pdf).replace(/\s+/g, ' ');

function binario(res: NodeJS.EventEmitter, cb: (err: Error | null, body: Buffer) => void) {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(c));
  res.on('end', () => cb(null, Buffer.concat(partes)));
}

describe.runIf(enabled)('encaminhamentos: o catálogo, o interno, o externo, a guia e a busca (API-FLUXOS)', () => {
  let t: TestApp;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  let ano = 0;
  let seis = '';
  const tk = { recepcao: '', gestora: '', medica: '', enfermeiro: '', social: '', academica: '', recepcaoUpa: '', medicaUpa: '' };
  const id = { ubs: '', upa: '', medica: '', recepcao: '', social: '', enfermeiro: '', gestora: '' };
  const ag = {} as Record<'psi' | 'nutri' | 'fisio' | 'fono', DetalheAgenda>;
  const dst = {} as Record<'psi' | 'nutri' | 'fisio' | 'fono', DestinoDto>;
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();

  beforeAll(async () => {
    t = await startTestApp('encaminha');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    ano = Number(hoje.slice(0, 4));
    seis = instante(hoje, '06:00');
    const usuario = async (key: string) => (await db.user.findUniqueOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === key)!.cpf } })).id;
    id.medica = await usuario('medica');
    id.recepcao = await usuario('recepcao');
    id.social = await usuario('social');
    id.enfermeiro = await usuario('enfermeiro');
    id.gestora = await usuario('gestora');
    id.ubs = (await db.unit.findFirstOrThrow({ where: { name: UBS } })).id;
    id.upa = (await db.unit.findFirstOrThrow({ where: { name: UPA } })).id;
    tk.recepcao = await t.login('recepcao', UBS, 'RECEPCAO');
    tk.gestora = await t.login('gestora', UBS, 'GESTOR');
    tk.medica = await t.login('medica', UBS, 'MEDICO');
    tk.enfermeiro = await t.login('enfermeiro', UBS, 'ENFERMAGEM');
    tk.social = await t.login('social', UBS, 'SERVICO_SOCIAL');
    tk.academica = await t.login('academica', UBS, 'ACADEMICO');
    tk.recepcaoUpa = await t.login('recepcao', UPA, 'RECEPCAO');
    tk.medicaUpa = await t.login('medica', UPA, 'MEDICO');
    // Os profissionais dos destinos internos (lotados na UBS) e as agendas deles: a da fisioterapia tem uma vaga só (hoje, 07:00).
    const psi = await profissional('Paula Psicologa Encaminha Teste', '251510', 1);
    const nutri = await profissional('Nadia Nutricionista Encaminha Teste', '223710', 2);
    const fisio = await profissional('Fabio Fisioterapeuta Encaminha Teste', '223605', 3);
    const fono = await profissional('Flavia Fonoaudiologa Encaminha Teste', '223810', 4);
    ag.psi = await criarAgenda(psi, '251510', 'Psicologia dos encaminhamentos', { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia('07:00', '18:00') });
    ag.nutri = await criarAgenda(nutri, '223710', 'Nutrição dos encaminhamentos', { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia('07:00', '18:00') });
    ag.fisio = await criarAgenda(fisio, '223605', 'Fisioterapia da última vaga', { vigenciaDe: hoje, vigenciaAte: hoje, turnos: [turno(diaDaSemana(hoje), '07:00', '07:30')] });
    ag.fono = await criarAgenda(fono, '223810', 'Fonoaudiologia dos encaminhamentos', { vigenciaDe: hoje, vigenciaAte: null, turnos: todoDia('07:00', '18:00') });
    dst.psi = await criarDestino({
      codigo: 'PSICOLOGIA_UBS',
      nome: 'Psicologia da UBS',
      tipo: 'SERVICO',
      via: 'INTERNO',
      cbo: '251510',
      unidadeId: id.ubs,
      tipoVaga: 'PRIMEIRA_CONSULTA',
      orientacoes: 'Chegar 15 minutos antes, com o cartão do SUS',
    });
    dst.nutri = await criarDestino({ codigo: 'NUTRICAO_UBS', nome: 'Nutrição da UBS', tipo: 'SERVICO', via: 'INTERNO', cbo: '223710', unidadeId: id.ubs, tipoVaga: 'PRIMEIRA_CONSULTA' });
    dst.fisio = await criarDestino({ codigo: 'FISIOTERAPIA_UBS', nome: 'Fisioterapia da UBS', tipo: 'SERVICO', via: 'INTERNO', cbo: '223605', unidadeId: id.ubs, tipoVaga: 'PRIMEIRA_CONSULTA' });
    // Sem unidade: as agendas da unidade de quem encaminha.
    dst.fono = await criarDestino({ codigo: 'FONOAUDIOLOGIA', nome: 'Fonoaudiologia', tipo: 'SERVICO', via: 'INTERNO', cbo: '223810', tipoVaga: 'RETORNO' });
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  const post = (url: string, token: string, corpo: object = {}) => t.http().post(url).set(auth(token)).send(corpo);
  const patch = (url: string, token: string, corpo: object = {}) => t.http().patch(url).set(auth(token)).send(corpo);
  const get = (url: string, token: string, query: Record<string, string> = {}) => t.http().get(url).query(query).set(auth(token));
  const erro = (r: Resposta) => [r.status, r.body?.code];
  const caminhos = (r: Resposta) => ((r.body?.details ?? []) as { path: string }[]).map((x) => x.path).sort();
  /** O status com o campo e a mensagem de cada erro (a mesma mensagem da tela). */
  const mensagens = (r: Resposta) => ((r.body?.details ?? []) as { path: string; message: string }[]).map((x) => [r.status, x.path, x.message]);

  /** Troca o relógio da agenda (AgendasService.agora, o dos serviços da agenda, do atendimento e dos encaminhamentos) enquanto `fn` roda. */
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

  async function profissional(nome: string, cbo: string, n: number) {
    const r = await post('/api/admin/users', tk.gestora, { cpf: completeCpf(`4795000${String(n).padStart(2, '0')}`), name: nome, assignments: [{ unitId: id.ubs, role: 'MULTIPROFISSIONAL', cbo }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.user.id as string;
  }

  async function criarAgenda(profissionalId: string, cbo: string, nome: string, grade: { vigenciaDe: string; vigenciaAte: string | null; turnos: Turno[] }) {
    const r = await post('/api/agenda/agendas', tk.gestora, { profissionalId, cbo, nome, horizonteDias: 30, grade });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgenda;
  }

  async function criarDestino(corpo: object) {
    const r = await post('/api/encaminhamentos/destinos', tk.gestora, corpo);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DestinoDto;
  }

  async function destinos(token: string, query: Record<string, string> = {}) {
    const r = await get('/api/encaminhamentos/destinos', token, query);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as DestinoDto[];
  }

  /** Pessoa sintética (CPF e CNS gerados com dígitos válidos). */
  async function pessoa(nome: string, extra: object = {}) {
    seq++;
    const cpf = completeCpf(`4794${String(seq).padStart(5, '0')}`);
    const cns = cnsFromBase(`2794${String(seq).padStart(7, '0')}`);
    const r = await post('/api/patients', tk.recepcao, { name: nome, birthDate: '1958-03-21', sex: 'F', cpf, cns, motherName: 'Mae Encaminha Teste', address: endereco, confirmNotDuplicate: true, ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { id: r.body.id as string, nome, cpf, cns };
  }

  /** O atendimento avulso aberto pela recepção (na UBS, ou na unidade do token). */
  async function atendimento(pacienteId: string, token = tk.recepcao) {
    const r = await post('/api/reception/check-in', token, { patientId: pacienteId, kind: 'AMBULATORIAL', semAgendamento: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }
  const comAtendimento = async (nome: string, extra: object = {}) => {
    const p = await pessoa(nome, extra);
    return { ...p, atendimentoId: await atendimento(p.id) };
  };

  /** A médica assume o atendimento, registra o SOAP, assina e encerra com o desfecho (o atendimento fica realizado). */
  async function atenderEEncerrar(atendimentoId: string, desfecho: 'ALTA' | 'ENCAMINHAMENTO') {
    expect((await post(`/api/clinical/encounters/${atendimentoId}/start`, tk.medica)).status).toBe(200);
    const nota = await post(`/api/clinical/encounters/${atendimentoId}/notes`, tk.medica, {
      kind: 'SOAP',
      subjective: 'Retorno para seguimento',
      assessment: 'Hipertensão arterial em seguimento',
      codes: [{ system: 'CID10', code: 'I10' }],
    });
    expect(nota.status, JSON.stringify(nota.body)).toBe(201);
    expect((await post(`/api/clinical/notes/${nota.body.id}/sign`, tk.medica)).status).toBe(200);
    const fim = await post(`/api/clinical/encounters/${atendimentoId}/close`, tk.medica, { outcome: desfecho });
    expect(fim.status, JSON.stringify(fim.body)).toBe(200);
  }

  const encaminhar = (corpo: object, token = tk.medica) => post('/api/encaminhamentos', token, corpo);
  async function encaminhado(corpo: object, token = tk.medica) {
    const r = await encaminhar(corpo, token);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as ResultadoEncaminhamento;
  }
  async function vagas(destinoId: string, token: string, query: Record<string, string> = {}) {
    const r = await get(`/api/encaminhamentos/destinos/${destinoId}/vagas`, token, query);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as VagasDoDestino;
  }
  async function detalhe(encaminhamentoId: string, token = tk.medica) {
    const r = await get(`/api/encaminhamentos/${encaminhamentoId}`, token);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as DetalheEncaminhamento;
  }
  async function lista(token: string, query: Record<string, string>) {
    const r = await get('/api/encaminhamentos', token, query);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as ListaEncaminhamentos;
  }
  const ids = (l: ListaEncaminhamentos) => l.itens.map((i) => i.id);
  const agendar = (encaminhamentoId: string, corpo: object, token: string) => post(`/api/encaminhamentos/${encaminhamentoId}/agendar`, token, corpo);
  const acompanhar = (encaminhamentoId: string, corpo: object, token = tk.recepcao) => post(`/api/encaminhamentos/${encaminhamentoId}/acompanhamento`, token, corpo);
  const cancelar = (encaminhamentoId: string, motivo: string, token = tk.medica) => post(`/api/encaminhamentos/${encaminhamentoId}/cancelar`, token, { motivo });
  const guia = (encaminhamentoId: string, token: string) => t.http().post(`/api/encaminhamentos/${encaminhamentoId}/guia`).set(auth(token)).send({}).buffer(true).parse(binario);
  async function agendamento(agendamentoId: string, token = tk.recepcao) {
    const r = await get(`/api/agenda/agendamentos/${agendamentoId}`, token);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as DetalheAgendamento;
  }
  async function historico(agendamentoId: string) {
    const r = await get(`/api/agenda/agendamentos/${agendamentoId}/historico`, tk.recepcao);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as EventoDoAgendamento[];
  }
  const auditorias = (action: string, entityId: string) => db.auditEntry.findMany({ where: { action, entityId }, orderBy: { seq: 'asc' } });
  const doAtendimento = (encounterId: string) => db.referral.count({ where: { encounterId } });

  // ─── O catálogo ──────────────────────────────────────────────────────────────

  it('o catálogo: os 13 destinos da 0038 com o CBO de ESPECIALIDADES; os filtros; cadastrar e alterar com as regras; desativar e reativar; as permissões', async () => {
    // Os 13 da migração: externos, de especialidade, com o protocolo de mesmo código e o CBO da especialidade.
    const semeados = await db.referralDestination.findMany({ where: { createdBy: null }, orderBy: { sortOrder: 'asc' } });
    expect(semeados.map((d) => [d.code, d.cbo, d.protocol, d.route, d.kind, d.sortOrder, d.active])).toEqual(ESPECIALIDADES.map((e, i) => [e.codigo, e.cbos[0], e.codigo, 'EXTERNO', 'ESPECIALIDADE', (i + 1) * 10, true]));
    const todos = await destinos(tk.medica);
    const daMigracao = todos.filter((d) => ESPECIALIDADE_POR_CODIGO[d.codigo]);
    expect(daMigracao.map((d) => d.codigo)).toEqual(ESPECIALIDADES.map((e) => e.codigo));
    for (const d of daMigracao) {
      const e = ESPECIALIDADE_POR_CODIGO[d.codigo]!;
      expect(d, d.codigo).toMatchObject({ tipo: 'ESPECIALIDADE', via: 'EXTERNO', cbo: e.cbos[0], unidade: null, tipoVaga: null, protocolo: { codigo: e.codigo, nome: e.nome }, ativo: true, agendasAtivas: null });
    }
    expect(daMigracao.find((d) => d.codigo === 'CARDIOLOGIA')!.cboRotulo).toBe('Médico cardiologista');
    // Os internos daqui, depois dos da migração: a ocupação do CBO, a unidade das agendas e quantas agendas os atendem.
    expect(todos.slice(13).map((d) => [d.codigo, d.ordem])).toEqual([
      ['PSICOLOGIA_UBS', 140],
      ['NUTRICAO_UBS', 150],
      ['FISIOTERAPIA_UBS', 160],
      ['FONOAUDIOLOGIA', 170],
    ]);
    expect(todos.find((d) => d.id === dst.psi.id)).toMatchObject({
      tipo: 'SERVICO',
      via: 'INTERNO',
      cbo: '251510',
      cboRotulo: 'Psicólogo clínico',
      unidade: { id: id.ubs, nome: UBS },
      tipoVaga: { codigo: 'PRIMEIRA_CONSULTA' },
      protocolo: null,
      orientacoes: 'Chegar 15 minutos antes, com o cartão do SUS',
      agendasAtivas: 1,
    });
    // O destino sem unidade conta as agendas da unidade de quem encaminha: na UPA, nenhuma.
    expect(todos.find((d) => d.id === dst.fono.id)).toMatchObject({ unidade: null, tipoVaga: { codigo: 'RETORNO' }, agendasAtivas: 1 });
    const naUpa = await destinos(tk.medicaUpa);
    expect(naUpa.find((d) => d.id === dst.fono.id)).toMatchObject({ unidade: null, agendasAtivas: 0 });
    expect(naUpa.find((d) => d.id === dst.psi.id)).toMatchObject({ unidade: { id: id.ubs }, agendasAtivas: 1 });

    // Os filtros: a via e o texto (no nome, no código e no CBO, o número e a ocupação).
    expect((await destinos(tk.medica, { via: 'INTERNO' })).map((d) => d.codigo)).toEqual(['PSICOLOGIA_UBS', 'NUTRICAO_UBS', 'FISIOTERAPIA_UBS', 'FONOAUDIOLOGIA']);
    expect((await destinos(tk.medica, { via: 'EXTERNO' })).map((d) => d.codigo)).toEqual(ESPECIALIDADES.map((e) => e.codigo));
    for (const [q, esperado] of [
      ['cardio', ['CARDIOLOGIA']],
      ['225120', ['CARDIOLOGIA']],
      ['psicólogo clínico', ['PSICOLOGIA_UBS']],
      ['NUTRIÇÃO', ['NUTRICAO_UBS']],
      ['ortopedia trauma', ['ORTOPEDIA']],
      ['nada disso', []],
    ] as const)
      expect(
        (await destinos(tk.medica, { texto: q })).map((d) => d.codigo),
        q,
      ).toEqual(esperado);
    expect(caminhos(await get('/api/encaminhamentos/destinos', tk.medica, { ativos: 'sim' }))).toEqual(['ativos']);

    // Cadastrar: as regras de validarDestino, campo a campo.
    const invalido = await post('/api/encaminhamentos/destinos', tk.gestora, { codigo: 'terapia ocupacional', nome: '  ', tipo: 'SERVICO', via: 'INTERNO', cbo: '22390' });
    expect(erro(invalido)).toEqual([400, 'VALIDACAO']);
    expect(caminhos(invalido)).toEqual(['cbo', 'codigo', 'nome', 'tipoVaga']);
    const externoComAgenda = await post('/api/encaminhamentos/destinos', tk.gestora, {
      codigo: 'EXTERNO_TESTE',
      nome: 'Externo de teste',
      tipo: 'SERVICO',
      via: 'EXTERNO',
      unidadeId: id.ubs,
      tipoVaga: 'PRIMEIRA_CONSULTA',
      protocolo: 'ASTROLOGIA',
      ordem: 10000,
    });
    expect(caminhos(externoComAgenda)).toEqual(['ordem', 'protocolo', 'tipoVaga', 'unidadeId']);
    const semReferencia = await post('/api/encaminhamentos/destinos', tk.gestora, {
      codigo: 'TERAPIA_OCUPACIONAL',
      nome: 'Terapia ocupacional',
      tipo: 'SERVICO',
      via: 'INTERNO',
      cbo: '223905',
      unidadeId: randomUUID(),
      tipoVaga: 'NAO_EXISTE',
    });
    expect(erro(semReferencia)).toEqual([400, 'VALIDACAO']);
    expect(caminhos(semReferencia)).toEqual(['tipoVaga', 'unidadeId']);
    expect(await db.referralDestination.count({ where: { code: { in: ['TERAPIA_OCUPACIONAL', 'EXTERNO_TESTE'] } } })).toBe(0);
    // Sem unidade nem ordem: as agendas de quem encaminha e o fim do catálogo; as orientações sem os espaços das pontas.
    const to = await criarDestino({ codigo: 'TERAPIA_OCUPACIONAL', nome: 'Terapia ocupacional', tipo: 'SERVICO', via: 'INTERNO', cbo: '223905', tipoVaga: 'PRIMEIRA_CONSULTA', orientacoes: '  Levar o laudo  ' });
    expect(to).toMatchObject({ codigo: 'TERAPIA_OCUPACIONAL', ordem: 180, unidade: null, orientacoes: 'Levar o laudo', ativo: true, agendasAtivas: 0, cboRotulo: null });
    for (const codigo of ['TERAPIA_OCUPACIONAL', 'CARDIOLOGIA'])
      expect(erro(await post('/api/encaminhamentos/destinos', tk.gestora, { codigo, nome: 'Repetido', tipo: 'SERVICO', via: 'EXTERNO' })), codigo).toEqual([409, 'DESTINO_DUPLICADO']);

    // Só a gestão cadastra e altera; o serviço social e o acadêmico nem leem o catálogo.
    for (const token of [tk.medica, tk.recepcao, tk.enfermeiro, tk.social, tk.academica]) {
      expect((await post('/api/encaminhamentos/destinos', token, { codigo: 'SEM_PERMISSAO', nome: 'Sem permissão', tipo: 'SERVICO', via: 'EXTERNO' })).status).toBe(403);
      expect((await patch(`/api/encaminhamentos/destinos/${to.id}`, token, { nome: 'Sem permissão' })).status).toBe(403);
    }
    for (const token of [tk.social, tk.academica]) expect((await get('/api/encaminhamentos/destinos', token)).status).toBe(403);
    for (const token of [tk.gestora, tk.recepcao, tk.enfermeiro]) expect((await destinos(token)).some((d) => d.id === to.id)).toBe(true);

    // As vagas do destino: o externo não marca em agenda; sem agenda, a lista vazia; quem encaminha ou marca, e mais ninguém.
    const cardio = daMigracao.find((d) => d.codigo === 'CARDIOLOGIA')!;
    expect(erro(await get(`/api/encaminhamentos/destinos/${cardio.id}/vagas`, tk.medica))).toEqual([422, 'DESTINO_SEM_AGENDA']);
    expect(await vagas(to.id, tk.medica)).toMatchObject({ destino: { id: to.id }, vagas: [] });
    const dez = await vagas(dst.psi.id, tk.social);
    expect(dez.vagas).toHaveLength(10);
    expect(new Set(dez.vagas.map((v) => v.agenda.id))).toEqual(new Set([ag.psi.id]));
    expect((await vagas(dst.psi.id, tk.recepcao, { limite: '3' })).vagas).toEqual(dez.vagas.slice(0, 3));
    expect(caminhos(await get(`/api/encaminhamentos/destinos/${dst.psi.id}/vagas`, tk.medica, { limite: '51' }))).toEqual(['limite']);
    for (const token of [tk.gestora, tk.academica]) expect((await get(`/api/encaminhamentos/destinos/${dst.psi.id}/vagas`, token)).status).toBe(403);
    expect(erro(await get(`/api/encaminhamentos/destinos/${randomUUID()}/vagas`, tk.medica))).toEqual([404, 'NAO_ENCONTRADO']);

    // Alterar: o código não muda; o destino inteiro é conferido de novo (o interno que vira externo leva o tipo de vaga).
    const alterado = await patch(`/api/encaminhamentos/destinos/${to.id}`, tk.gestora, { nome: 'Terapia ocupacional da rede', orientacoes: null, codigo: 'OUTRO_CODIGO' });
    expect(alterado.status, JSON.stringify(alterado.body)).toBe(200);
    expect(alterado.body).toMatchObject({ codigo: 'TERAPIA_OCUPACIONAL', nome: 'Terapia ocupacional da rede', orientacoes: null, ativo: true });
    expect(caminhos(await patch(`/api/encaminhamentos/destinos/${to.id}`, tk.gestora, { via: 'EXTERNO' }))).toEqual(['tipoVaga']);
    expect(erro(await patch(`/api/encaminhamentos/destinos/${randomUUID()}`, tk.gestora, { nome: 'Não existe' }))).toEqual([404, 'NAO_ENCONTRADO']);

    // Desativar: sai do catálogo (fica nos desativados), não oferece vagas e não recebe encaminhamento; reativar volta.
    const desativado = await patch(`/api/encaminhamentos/destinos/${to.id}`, tk.gestora, { ativo: false });
    expect(desativado.body).toMatchObject({ ativo: false });
    expect((await destinos(tk.medica)).some((d) => d.id === to.id)).toBe(false);
    expect((await destinos(tk.medica, { ativos: 'false' })).map((d) => d.id)).toEqual([to.id]);
    expect(erro(await get(`/api/encaminhamentos/destinos/${to.id}/vagas`, tk.medica))).toEqual([422, 'DESTINO_INATIVO']);
    const p = await comAtendimento('Iolanda Destino Inativo Teste');
    expect(erro(await encaminhar({ atendimentoId: p.atendimentoId, destinoId: to.id, motivo: MOTIVO, prioridade: 'AZUL' }))).toEqual([422, 'DESTINO_INATIVO']);
    expect((await patch(`/api/encaminhamentos/destinos/${to.id}`, tk.gestora, { ativo: true })).body).toMatchObject({ ativo: true });
    // Reativado e sem agenda: o próximo livre recusa sem gravar nada; sem horário pedido, fica aguardando vaga.
    expect(erro(await encaminhar({ atendimentoId: p.atendimentoId, destinoId: to.id, motivo: MOTIVO, prioridade: 'AZUL', proximaVaga: true }))).toEqual([422, 'DESTINO_SEM_AGENDA']);
    expect(await doAtendimento(p.atendimentoId)).toBe(0);
    const aguardando = await encaminhado({ atendimentoId: p.atendimentoId, destinoId: to.id, motivo: MOTIVO, prioridade: 'AZUL' });
    expect(aguardando).toMatchObject({ aviso: null, agendamento: null, encaminhamento: { situacao: 'AGUARDANDO_VAGA', destino: { id: to.id, nome: 'Terapia ocupacional da rede' } } });

    // A trilha do destino: cadastrar, alterar, desativar e reativar (as recusas não gravam); só códigos e ids.
    const trilha = await auditorias('encaminhamento.destino', to.id);
    expect(trilha.map((a) => [a.userId, a.unitId])).toEqual(Array(4).fill([id.gestora, id.ubs]));
    const resumo = { codigo: 'TERAPIA_OCUPACIONAL', via: 'INTERNO', tipo: 'SERVICO', cbo: '223905', unidadeId: null, tipoVaga: 'PRIMEIRA_CONSULTA', protocolo: null, ordem: 180 };
    expect(payloadMatches({ acao: 'CRIAR', ...resumo, ativo: true }, trilha[0]!.payloadHash)).toBe(true);
    expect(payloadMatches({ acao: 'ALTERAR', campos: ['name', 'instructions'], ...resumo, ativo: true }, trilha[1]!.payloadHash)).toBe(true);
    expect(payloadMatches({ acao: 'DESATIVAR', campos: ['active'], ...resumo, ativo: false }, trilha[2]!.payloadHash)).toBe(true);
    expect(payloadMatches({ acao: 'REATIVAR', campos: ['active'], ...resumo, ativo: true }, trilha[3]!.payloadHash)).toBe(true);
  });

  // ─── Encaminhar: as regras ───────────────────────────────────────────────────

  it('encaminhar: as regras do pedido (400 por campo), o atendimento aberto da unidade e quem encaminha; nada é gravado na recusa', async () => {
    const p = await comAtendimento('Ursula Regras Encaminha Teste');
    const cardio = (await db.referralDestination.findUniqueOrThrow({ where: { code: 'CARDIOLOGIA' } })).id;
    const base = { atendimentoId: p.atendimentoId, destinoId: cardio, motivo: MOTIVO, prioridade: 'VERDE' };
    const r1 = await encaminhar({ ...base, destinoId: 'NAO_EXISTE', motivo: 'curto', prioridade: 'ROXA', cid: 'XX9' });
    expect(erro(r1)).toEqual([400, 'VALIDACAO']);
    expect(caminhos(r1)).toEqual(['cid', 'destinoId', 'motivo', 'prioridade']);
    expect((r1.body.details as { path: string; message: string }[]).find((x) => x.path === 'motivo')!.message).toBe('Escreva ao menos 10 caracteres');
    expect(caminhos(await encaminhar({ atendimentoId: p.atendimentoId, destinoId: cardio, prioridade: 'AZUL' }))).toEqual(['motivo']);
    expect(caminhos(await encaminhar({ ...base, criterios: ['ARRITMIA_SINTOMATICA', 'NAO_EXISTE'] }))).toEqual(['criterios']);
    // O externo não marca em agenda; o interno só marca nas agendas do destino.
    expect(caminhos(await encaminhar({ ...base, proximaVaga: true }))).toEqual(['vaga']);
    expect(caminhos(await encaminhar({ ...base, vaga: { agendaId: ag.psi.id, inicio: instante(somarDias(hoje, 1), '07:00') } }))).toEqual(['vaga']);
    expect(caminhos(await encaminhar({ ...base, atendimentoId: 'abc' }))).toEqual(['atendimentoId']);

    // O atendimento: de outra unidade ou inexistente, 404; cancelado, 422.
    const naUpa = await atendimento((await pessoa('Valda Upa Regras Teste')).id, tk.recepcaoUpa);
    expect(erro(await encaminhar({ ...base, atendimentoId: naUpa }))).toEqual([404, 'NAO_ENCONTRADO']);
    expect(erro(await encaminhar({ ...base, atendimentoId: randomUUID() }))).toEqual([404, 'NAO_ENCONTRADO']);
    const q = await comAtendimento('Vanda Atendimento Cancelado Teste');
    expect((await post(`/api/atendimento/encounters/${q.atendimentoId}/cancelar`, tk.recepcao, { motivo: 'Aberto por engano' })).status).toBe(200);
    expect(erro(await encaminhar({ ...base, atendimentoId: q.atendimentoId }))).toEqual([422, 'ENCAMINHAMENTO_SEM_ATENDIMENTO_ABERTO']);
    // Quem encaminha: a médica, a enfermagem e a equipe multiprofissional; a recepção, a gestão, o serviço social e o acadêmico, não.
    for (const token of [tk.recepcao, tk.gestora, tk.social, tk.academica]) expect((await encaminhar(base, token)).status).toBe(403);
    expect([await doAtendimento(p.atendimentoId), await doAtendimento(q.atendimentoId), await doAtendimento(naUpa)]).toEqual([0, 0, 0]);

    // O externo com os critérios (repetidos contam uma vez) e o CID: emitido, com as pendências do protocolo na emissão.
    const ok = await encaminhado({ ...base, prioridade: 'AMARELA', cid: 'i48', criterios: ['ARRITMIA_SINTOMATICA', 'ARRITMIA_SINTOMATICA'] }, tk.enfermeiro);
    expect(ok).toMatchObject({ agendamento: null, aviso: null });
    expect(ok.encaminhamento).toMatchObject({
      situacao: 'EMITIDO',
      exibida: 'EMITIDO',
      cid: 'I48',
      solicitante: { id: id.enfermeiro },
      criterios: [{ codigo: 'ARRITMIA_SINTOMATICA' }],
      pendenciasDoProtocolo: ['Sem Eletrocardiograma nos últimos 12 meses', 'Sem Creatinina nos últimos 12 meses'],
    });
    expect((await db.referral.findUniqueOrThrow({ where: { id: ok.encaminhamento.id } })).requesterCbo).toBe('223505');
  });

  // ─── O interno ───────────────────────────────────────────────────────────────

  it('o interno: no próximo horário, no escolhido e aguardando vaga; o canal ENCAMINHADO e a solicitante no histórico, agenda.marcar e a confirmação como na recepção', async () => {
    // No próximo horário: o primeiro da lista de vagas do destino, com a observação no agendamento e no histórico.
    const p1 = await comAtendimento('Rita Proximo Horario Teste');
    const v1 = await comRelogio(seis, () => vagas(dst.psi.id, tk.medica, { pacienteId: p1.id, limite: '3' }));
    expect(v1.destino).toMatchObject({ id: dst.psi.id, codigo: 'PSICOLOGIA_UBS', agendasAtivas: 1 });
    expect(v1.vagas.map((v) => [v.agenda.id, v.agenda.cbo, v.data])).toEqual(Array(3).fill([ag.psi.id, '251510', hoje]));
    const r1 = await comRelogio(seis, () =>
      encaminhado({ atendimentoId: p1.atendimentoId, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'VERDE', cid: 'F41.1', proximaVaga: true, observacao: 'Trazer a receita do clínico' }),
    );
    const e1 = r1.encaminhamento;
    const g1 = r1.agendamento!;
    expect(r1.aviso).toBeNull();
    expect(e1).toMatchObject({
      situacao: 'AGENDADO',
      exibida: 'AGENDADO',
      via: 'INTERNO',
      cbo: '251510',
      prioridade: 'VERDE',
      cid: 'F411',
      motivo: MOTIVO,
      destino: { id: dst.psi.id, nome: 'Psicologia da UBS', tipo: 'SERVICO' },
      paciente: { id: p1.id },
      atendimento: { id: p1.atendimentoId },
      unidade: { id: id.ubs },
      solicitante: { id: id.medica },
      criterios: [],
      pendenciasDoProtocolo: [],
      orientacoes: 'Chegar 15 minutos antes, com o cartão do SUS',
      acoes: { agendar: false, imprimirGuia: false, acompanhar: [], cancelar: true },
    });
    expect(e1.protocolo).toBe(`ENC-${ano}-${String(e1.codigo).padStart(6, '0')}`);
    expect(e1.criadoEm).toBe(seis);
    expect(e1.agendamento).toMatchObject({ id: g1.id, situacao: 'AGENDADO', canal: 'ENCAMINHADO', agenda: { id: ag.psi.id } });
    expect(g1).toMatchObject({
      inicio: v1.vagas[0]!.inicio,
      data: hoje,
      canal: 'ENCAMINHADO',
      solicitante: { id: id.ubs },
      unidade: { id: id.ubs },
      situacao: 'AGENDADO',
      tipo: { codigo: 'PRIMEIRA_CONSULTA' },
      observacao: 'Trazer a receita do clínico',
      paciente: { id: p1.id },
    });
    expect(e1.eventos.map((x) => [x.tipo, x.de, x.para, x.usuario?.id, x.papel, x.unidade?.id])).toEqual([
      ['CRIADO', null, 'AGUARDANDO_VAGA', id.medica, 'MEDICO', id.ubs],
      ['AGENDADO', 'AGUARDANDO_VAGA', 'AGENDADO', id.medica, 'MEDICO', id.ubs],
    ]);
    expect(e1.eventos[0]).toMatchObject({ observacao: 'Trazer a receita do clínico', dados: { atendimentoId: p1.atendimentoId, destinoId: dst.psi.id, via: 'INTERNO', prioridade: 'VERDE' } });
    expect(e1.eventos[1]!.dados).toEqual({ agendamentoId: g1.id, agendaId: ag.psi.id, inicio: g1.inicio });
    // O histórico do agendamento: marcado pelo canal ENCAMINHADO, com a solicitante, o protocolo e quem encaminhou.
    const h1 = await historico(g1.id);
    expect(h1.map((x) => [x.tipo, x.canal, x.usuario?.id, x.papel, x.unidade?.id])).toEqual([['MARCADO', 'ENCAMINHADO', id.medica, 'MEDICO', id.ubs]]);
    expect(h1[0]!.dados).toMatchObject({ solicitanteId: id.ubs, encaminhamentoId: e1.id, protocolo: e1.protocolo });
    // A trilha: agenda.marcar com os dados da marcação pela recepção (o canal ENCAMINHADO e o encaminhamento) e, por último, o encaminhamento.
    const marcacao = await auditorias('agenda.marcar', g1.id);
    expect(marcacao.map((a) => [a.userId, a.unitId, a.role, a.entityType])).toEqual([[id.medica, id.ubs, 'MEDICO', 'Appointment']]);
    expect(
      payloadMatches(
        { agendaId: ag.psi.id, data: hoje, inicio: g1.inicio, posicao: g1.posicao, ficha: null, tipo: 'PRIMEIRA_CONSULTA', canal: 'ENCAMINHADO', listaEsperaId: null, encaminhamentoId: e1.id },
        marcacao[0]!.payloadHash,
      ),
    ).toBe(true);
    const criacao = await auditorias('encaminhamento.criar', e1.id);
    expect(criacao).toHaveLength(1);
    expect(criacao[0]!.seq > marcacao[0]!.seq).toBe(true);
    expect(
      payloadMatches({ protocolo: e1.protocolo, atendimentoId: p1.atendimentoId, pacienteId: p1.id, destinoId: dst.psi.id, via: 'INTERNO', situacao: 'AGENDADO', agendamentoId: g1.id }, criacao[0]!.payloadHash),
    ).toBe(true);

    // No horário escolhido (três dias à frente, o terceiro da lista), pela enfermagem, para quem recebe pelo WhatsApp: a
    // confirmação é agendada como na marcação pela recepção (a mesma regra, o mesmo telefone).
    const whats = (n: number) => ({ phone: `(63) 98877-31${String(n).padStart(2, '0')}`, whatsappOptIn: true });
    const p2 = await comAtendimento('Sandra Horario Escolhido Teste', whats(1));
    const v2 = await comRelogio(seis, () => vagas(dst.psi.id, tk.enfermeiro, { pacienteId: p2.id, aPartirDe: somarDias(hoje, 3) }));
    expect(v2.vagas.length).toBeGreaterThanOrEqual(4);
    expect(v2.vagas.every((v) => v.data >= somarDias(hoje, 3))).toBe(true);
    const escolhida = v2.vagas[2]!;
    const r2 = await comRelogio(seis, () =>
      encaminhado({ atendimentoId: p2.atendimentoId, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'AZUL', vaga: { agendaId: escolhida.agenda.id, inicio: escolhida.inicio } }, tk.enfermeiro),
    );
    const g2 = r2.agendamento!;
    expect(g2).toMatchObject({ inicio: escolhida.inicio, data: escolhida.data, canal: 'ENCAMINHADO', solicitante: { id: id.ubs } });
    expect(r2.encaminhamento).toMatchObject({ situacao: 'AGENDADO', solicitante: { id: id.enfermeiro } });
    const p3 = await pessoa('Silvia Marcada Recepcao Teste', whats(2));
    const outra = v2.vagas[3]!;
    const pelaRecepcao = await comRelogio(seis, () => post('/api/agenda/agendamentos', tk.recepcao, { agendaId: outra.agenda.id, pacienteId: p3.id, inicio: outra.inicio, tipo: 'PRIMEIRA_CONSULTA' }));
    expect(pelaRecepcao.status, JSON.stringify(pelaRecepcao.body)).toBe(201);
    const plano = (inicio: string) => planAppointmentReminder({ startsAt: new Date(inicio) }, new Date(seis), fuso, { hoursBefore: tenant.settings.appointmentReminderHours })!.sendAt.toISOString();
    const confirmacoes = async (agendamentoId: string) =>
      (await db.messageLog.findMany({ where: { refId: agendamentoId, kind: 'CONFIRMACAO_CONSULTA', status: 'AGENDADA' } })).map((m) => [m.patientId, m.phone, m.scheduledFor.toISOString()]);
    expect(await confirmacoes(g2.id)).toEqual([[p2.id, '5563988773101', plano(g2.inicio)]]);
    expect(await confirmacoes(pelaRecepcao.body.id)).toEqual([[p3.id, '5563988773102', plano(outra.inicio)]]);
    // Sem telefone (p1), nenhuma mensagem.
    expect(await db.messageLog.count({ where: { refId: g1.id } })).toBe(0);

    // Aguardando vaga: sem horário pedido; agendar depois, pelo serviço social (agenda.marcar), no próximo livre.
    const p4 = await comAtendimento('Tereza Aguardando Vaga Teste');
    const r4 = await encaminhado({ atendimentoId: p4.atendimentoId, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'AMARELA' });
    const e4 = r4.encaminhamento;
    expect(r4).toMatchObject({ aviso: null, agendamento: null, encaminhamento: { situacao: 'AGUARDANDO_VAGA', exibida: 'AGUARDANDO_VAGA', agendamento: null, acoes: { agendar: true, cancelar: true } } });
    expect(e4.eventos.map((x) => x.tipo)).toEqual(['CRIADO']);
    const [c4] = await auditorias('encaminhamento.criar', e4.id);
    expect(payloadMatches({ protocolo: e4.protocolo, atendimentoId: p4.atendimentoId, pacienteId: p4.id, destinoId: dst.psi.id, via: 'INTERNO', situacao: 'AGUARDANDO_VAGA', agendamentoId: null }, c4!.payloadHash)).toBe(
      true,
    );
    // O horário de outra agenda recusa no campo; quem não marca nem encaminha, 403.
    const daNutricao = (await comRelogio(seis, () => vagas(dst.nutri.id, tk.social, { pacienteId: p4.id, limite: '1' }))).vagas[0]!;
    const errada = await comRelogio(seis, () => agendar(e4.id, { vaga: { agendaId: daNutricao.agenda.id, inicio: daNutricao.inicio } }, tk.social));
    expect(erro(errada)).toEqual([400, 'VALIDACAO']);
    expect(caminhos(errada)).toEqual(['vaga']);
    for (const token of [tk.gestora, tk.academica]) expect((await agendar(e4.id, { proximaVaga: true }, token)).status).toBe(403);
    expect(await db.appointment.count({ where: { patientId: p4.id } })).toBe(0);
    const proxima = (await comRelogio(seis, () => vagas(dst.psi.id, tk.social, { pacienteId: p4.id, limite: '1' }))).vagas[0]!;
    const a4 = await comRelogio(seis, () => agendar(e4.id, { proximaVaga: true }, tk.social));
    expect(a4.status, JSON.stringify(a4.body)).toBe(200);
    const res4 = a4.body as ResultadoEncaminhamento;
    const g4 = res4.agendamento!;
    expect(g4).toMatchObject({ inicio: proxima.inicio, canal: 'ENCAMINHADO', solicitante: { id: id.ubs }, paciente: { id: p4.id } });
    expect(res4.encaminhamento).toMatchObject({ situacao: 'AGENDADO', exibida: 'AGENDADO', acoes: { agendar: false } });
    expect(res4.encaminhamento.eventos.at(-1)).toMatchObject({ tipo: 'AGENDADO', de: 'AGUARDANDO_VAGA', para: 'AGENDADO', usuario: { id: id.social }, papel: 'SERVICO_SOCIAL' });
    expect(res4.encaminhamento.eventos.at(-1)!.dados).toEqual({ agendamentoId: g4.id, agendaId: ag.psi.id, inicio: g4.inicio, agendamentoAnterior: null });
    expect((await auditorias('agenda.marcar', g4.id)).map((a) => a.userId)).toEqual([id.social]);
    const [ag4] = await auditorias('encaminhamento.agendar', e4.id);
    expect(payloadMatches({ protocolo: e4.protocolo, agendamentoId: g4.id, agendamentoAnterior: null, de: 'AGUARDANDO_VAGA', exibida: 'AGUARDANDO_VAGA' }, ag4!.payloadHash)).toBe(true);
    expect((await historico(g4.id)).map((x) => [x.tipo, x.canal, x.usuario?.id])).toEqual([['MARCADO', 'ENCAMINHADO', id.social]]);
    // Já agendado: agendar de novo recusa.
    expect(erro(await comRelogio(seis, () => agendar(e4.id, { proximaVaga: true }, tk.social)))).toEqual([409, 'ENCAMINHAMENTO_SITUACAO']);
    expect(await db.appointment.count({ where: { patientId: p4.id } })).toBe(1);
  });

  // ─── A disputa e o próximo livre ─────────────────────────────────────────────

  it('a última vaga disputada com a recepção: um marca, o outro recebe 409 sem nada gravado; sem vaga, o próximo livre aguarda e o agendar recusa', async () => {
    const x = await comAtendimento('Joana Disputa Encaminha Teste');
    const y = await pessoa('Judite Disputa Recepcao Teste');
    const v = await comRelogio(seis, () => vagas(dst.fisio.id, tk.medica, { pacienteId: x.id }));
    expect(v.vagas.map((s) => [s.agenda.id, s.data, s.rotulo])).toEqual([[ag.fisio.id, hoje, '07:00']]);
    const vaga = { agendaId: ag.fisio.id, inicio: v.vagas[0]!.inicio };
    const [e, r] = await comRelogio(seis, () =>
      Promise.all([
        encaminhar({ atendimentoId: x.atendimentoId, destinoId: dst.fisio.id, motivo: MOTIVO, prioridade: 'VERDE', vaga }),
        post('/api/agenda/agendamentos', tk.recepcao, { agendaId: ag.fisio.id, pacienteId: y.id, inicio: vaga.inicio, tipo: 'PRIMEIRA_CONSULTA' }),
      ]),
    );
    expect([e.status, r.status].sort(), JSON.stringify([e.body, r.body])).toEqual([201, 409]);
    expect((e.status === 201 ? r : e).body.code).toBe('VAGA_OCUPADA');
    const ativos = await db.appointment.findMany({ where: { scheduleId: ag.fisio.id, status: { in: ['AGENDADO', 'CONFIRMADO'] } }, select: { patientId: true, channel: true } });
    if (e.status === 201) {
      expect(ativos).toEqual([{ patientId: x.id, channel: 'ENCAMINHADO' }]);
      expect((e.body as ResultadoEncaminhamento).encaminhamento).toMatchObject({ situacao: 'AGENDADO', exibida: 'AGENDADO' });
      expect(await db.appointment.count({ where: { patientId: y.id } })).toBe(0);
    } else {
      expect(ativos).toEqual([{ patientId: y.id, channel: 'RECEPCAO' }]);
      // O encaminhamento perdedor não ficou: nem ele, nem o histórico, nem um agendamento.
      expect(await doAtendimento(x.atendimentoId)).toBe(0);
      expect(await db.appointment.count({ where: { patientId: x.id } })).toBe(0);
    }

    // Sem vaga: a lista vem vazia, o próximo livre deixa aguardando (com o aviso) e o agendar recusa sem mudar nada.
    const z = await comAtendimento('Jussara Sem Vaga Encaminha Teste');
    expect((await comRelogio(seis, () => vagas(dst.fisio.id, tk.medica, { pacienteId: z.id }))).vagas).toEqual([]);
    const semVaga = await comRelogio(seis, () => encaminhado({ atendimentoId: z.atendimentoId, destinoId: dst.fisio.id, motivo: MOTIVO, prioridade: 'VERDE', proximaVaga: true }));
    expect(semVaga).toMatchObject({ aviso: AVISO_SEM_VAGA, agendamento: null, encaminhamento: { situacao: 'AGUARDANDO_VAGA', exibida: 'AGUARDANDO_VAGA', acoes: { agendar: true } } });
    expect(erro(await comRelogio(seis, () => agendar(semVaga.encaminhamento.id, { proximaVaga: true }, tk.social)))).toEqual([422, 'SEM_VAGA_NO_DESTINO']);
    expect((await detalhe(semVaga.encaminhamento.id)).eventos.map((ev) => ev.tipo)).toEqual(['CRIADO']);
    expect(await db.appointment.count({ where: { patientId: z.id } })).toBe(0);
    expect(await auditorias('encaminhamento.agendar', semVaga.encaminhamento.id)).toEqual([]);

    // A vaga escolhida que já foi levada: 409, sem gravar o encaminhamento.
    const w = await comAtendimento('Josefa Vaga Levada Teste');
    expect(erro(await comRelogio(seis, () => encaminhar({ atendimentoId: w.atendimentoId, destinoId: dst.fisio.id, motivo: MOTIVO, prioridade: 'VERDE', vaga })))).toEqual([409, 'VAGA_OCUPADA']);
    expect(await doAtendimento(w.atendimentoId)).toBe(0);
  });

  it('o próximo livre: o horário que outro pedido levou entre a busca e a marcação passa ao seguinte; levados os três, aguarda vaga e o agendar recusa', async () => {
    const vs = t.app.get(VagasService);
    const original = vs.vagasLivres;
    const tomadas: string[] = [];
    /**
     * Enquanto `fn` roda, a busca dos horários livres da pessoa `alvo` acha a lista e, antes de devolvê-la, a recepção
     * marca os `ocupantes` nos primeiros (outra transação, que termina antes): é a corrida entre a busca e a marcação.
     */
    async function levando<T>(alvo: string, ocupantes: string[], fn: () => Promise<T>): Promise<T> {
      vs.vagasLivres = async function (this: VagasService, ...args: Parameters<VagasService['vagasLivres']>) {
        const livres = await original.apply(this, args);
        if (args[1].pacienteId === alvo) {
          for (const [i, v] of livres.slice(0, ocupantes.length).entries()) {
            const r = await post('/api/agenda/agendamentos', tk.recepcao, { agendaId: v.agendaId, pacienteId: ocupantes[i], inicio: v.inicio, tipo: 'RETORNO' });
            expect(r.status, JSON.stringify(r.body)).toBe(201);
            tomadas.push(v.inicio);
          }
        }
        return livres;
      };
      try {
        return await fn();
      } finally {
        vs.vagasLivres = original;
      }
    }

    // Levado o primeiro: marca no segundo, na mesma transação (o destino sem unidade usa as agendas da UBS, de quem encaminha).
    const z1 = await comAtendimento('Katia Proximo Livre Teste');
    const q1 = await pessoa('Kelly Ocupa Primeiro Teste');
    const antes = (await comRelogio(seis, () => vagas(dst.fono.id, tk.medica, { pacienteId: z1.id, limite: '3' }))).vagas;
    expect(antes.map((v) => v.agenda.id)).toEqual(Array(3).fill(ag.fono.id));
    const r1 = await comRelogio(seis, () => levando(z1.id, [q1.id], () => encaminhado({ atendimentoId: z1.atendimentoId, destinoId: dst.fono.id, motivo: MOTIVO, prioridade: 'AZUL', proximaVaga: true })));
    expect(tomadas).toEqual([antes[0]!.inicio]);
    expect(r1.aviso).toBeNull();
    expect(r1.agendamento).toMatchObject({ inicio: antes[1]!.inicio, canal: 'ENCAMINHADO', tipo: { codigo: 'RETORNO' }, unidade: { id: id.ubs }, solicitante: { id: id.ubs } });
    expect(await db.appointment.findMany({ where: { scheduleId: ag.fono.id, startsAt: new Date(antes[0]!.inicio), status: 'AGENDADO' }, select: { patientId: true, channel: true } })).toEqual([
      { patientId: q1.id, channel: 'RECEPCAO' },
    ]);
    expect(await db.appointment.count({ where: { patientId: z1.id } })).toBe(1);
    expect(await auditorias('agenda.marcar', r1.agendamento!.id)).toHaveLength(1);

    // Levados os três: aguardando vaga, com o aviso; o agendar com os três levados de novo recusa; sem disputa, marca.
    const z2 = await comAtendimento('Kenia Tres Levados Teste');
    const ocupantes = async (nomes: string[]) => {
      const lista: string[] = [];
      for (const n of nomes) lista.push((await pessoa(n)).id);
      return lista;
    };
    const r2 = await comRelogio(seis, async () =>
      levando(z2.id, await ocupantes(['Lara Ocupa Teste', 'Lena Ocupa Teste', 'Lia Ocupa Teste']), () =>
        encaminhado({ atendimentoId: z2.atendimentoId, destinoId: dst.fono.id, motivo: MOTIVO, prioridade: 'AZUL', proximaVaga: true }),
      ),
    );
    expect(r2).toMatchObject({ aviso: AVISO_SEM_VAGA, agendamento: null, encaminhamento: { situacao: 'AGUARDANDO_VAGA' } });
    expect(tomadas).toHaveLength(4);
    const e2 = r2.encaminhamento.id;
    const recusa = await comRelogio(seis, async () => levando(z2.id, await ocupantes(['Lidia Ocupa Teste', 'Livia Ocupa Teste', 'Lucia Ocupa Teste']), () => agendar(e2, { proximaVaga: true }, tk.recepcao)));
    expect(erro(recusa)).toEqual([422, 'SEM_VAGA_NO_DESTINO']);
    expect(tomadas).toHaveLength(7);
    expect((await detalhe(e2)).eventos.map((ev) => ev.tipo)).toEqual(['CRIADO']);
    expect(await db.appointment.count({ where: { patientId: z2.id } })).toBe(0);
    const livre = (await comRelogio(seis, () => vagas(dst.fono.id, tk.recepcao, { pacienteId: z2.id, limite: '1' }))).vagas[0]!;
    expect(tomadas).not.toContain(livre.inicio);
    const ok = await comRelogio(seis, () => agendar(e2, { proximaVaga: true }, tk.recepcao));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((ok.body as ResultadoEncaminhamento).agendamento).toMatchObject({ inicio: livre.inicio, canal: 'ENCAMINHADO' });
  });

  it('dois pedidos simultâneos de agendar o mesmo encaminhamento marcam uma vez: o outro recebe 409 sem gravar', async () => {
    const z = await comAtendimento('Ligia Agendar Simultaneo Teste');
    const e = (await encaminhado({ atendimentoId: z.atendimentoId, destinoId: dst.fono.id, motivo: MOTIVO, prioridade: 'VERDE' })).encaminhamento;
    const [a, b] = await comRelogio(seis, () => Promise.all([agendar(e.id, { proximaVaga: true }, tk.recepcao), agendar(e.id, { proximaVaga: true }, tk.social)]));
    expect([a.status, b.status].sort(), JSON.stringify([a.body, b.body])).toEqual([200, 409]);
    expect((a.status === 409 ? a : b).body.code).toBe('ENCAMINHAMENTO_SITUACAO');
    const marcados = await db.appointment.findMany({ where: { patientId: z.id }, select: { id: true, status: true, channel: true } });
    expect(marcados).toEqual([{ id: (a.status === 200 ? a : b).body.agendamento.id, status: 'AGENDADO', channel: 'ENCAMINHADO' }]);
    const d = await detalhe(e.id);
    expect(d.eventos.map((x) => x.tipo)).toEqual(['CRIADO', 'AGENDADO']);
    expect(await auditorias('encaminhamento.agendar', e.id)).toHaveLength(1);
    expect(await auditorias('agenda.marcar', marcados[0]!.id)).toHaveLength(1);
  });

  // ─── A situação exibida ──────────────────────────────────────────────────────

  it('a situação exibida segue o agendamento no fim da cadeia: remarcado, não compareceu, agendado de novo e realizado', async () => {
    const n = await comAtendimento('Lourdes Situacao Exibida Teste');
    const v = (await comRelogio(seis, () => vagas(dst.nutri.id, tk.medica, { pacienteId: n.id, limite: '1' }))).vagas[0]!;
    expect([v.data, v.rotulo]).toEqual([hoje, '07:00']);
    const r = await comRelogio(seis, () => encaminhado({ atendimentoId: n.atendimentoId, destinoId: dst.nutri.id, motivo: MOTIVO, prioridade: 'VERDE', vaga: { agendaId: v.agenda.id, inicio: v.inicio } }));
    const e = r.encaminhamento;
    const g1 = r.agendamento!;

    // A recepção remarca para as 07:30: o encaminhamento segue agendado, com o agendamento novo (o fim da cadeia).
    const rem = await comRelogio(instante(hoje, '06:10'), () =>
      post(`/api/agenda/agendamentos/${g1.id}/remarcar`, tk.recepcao, { inicio: instante(hoje, '07:30'), motivo: 'A pessoa pediu outro horário', canal: 'TELEFONE' }),
    );
    expect(rem.status, JSON.stringify(rem.body)).toBe(201);
    const g2 = rem.body.novo as DetalheAgendamento;
    expect(g2).toMatchObject({ remarcadoDeId: g1.id, rotulo: '07:30', solicitante: { id: id.ubs } });
    let d = await detalhe(e.id);
    expect(d).toMatchObject({ situacao: 'AGENDADO', exibida: 'AGENDADO', agendamento: { id: g2.id, situacao: 'AGENDADO', rotulo: '07:30' }, acoes: { agendar: false, cancelar: true } });
    expect((await db.referral.findUniqueOrThrow({ where: { id: e.id } })).appointmentId).toBe(g1.id);

    // A falta no remarcado: não compareceu (o filtro e a contagem também), e agendar volta a valer.
    expect((await comRelogio(instante(hoje, '07:45'), () => post(`/api/agenda/agendamentos/${g2.id}/falta`, tk.recepcao))).status).toBe(200);
    d = await detalhe(e.id);
    expect(d).toMatchObject({ situacao: 'AGENDADO', exibida: 'NAO_COMPARECEU', agendamento: { id: g2.id, situacao: 'FALTOU' }, acoes: { agendar: true, cancelar: true } });
    const faltou = await lista(tk.medica, { pacienteId: n.id, situacao: 'NAO_COMPARECEU' });
    expect(ids(faltou)).toEqual([e.id]);
    expect(faltou.porSituacao).toMatchObject({ NAO_COMPARECEU: 1, AGENDADO: 0 });
    expect((await lista(tk.medica, { pacienteId: n.id, situacao: 'AGENDADO' })).total).toBe(0);

    // Agenda de novo no próximo livre (08:00), pela recepção: o anterior é o remarcado que faltou, não o primeiro.
    const novo = await comRelogio(instante(hoje, '07:45'), () => agendar(e.id, { proximaVaga: true }, tk.recepcao));
    expect(novo.status, JSON.stringify(novo.body)).toBe(200);
    const res = novo.body as ResultadoEncaminhamento;
    const g3 = res.agendamento!;
    expect(g3).toMatchObject({ data: hoje, rotulo: '08:00', canal: 'ENCAMINHADO', solicitante: { id: id.ubs } });
    expect(res.encaminhamento).toMatchObject({ situacao: 'AGENDADO', exibida: 'AGENDADO', agendamento: { id: g3.id } });
    expect(res.encaminhamento.eventos.at(-1)).toMatchObject({ tipo: 'AGENDADO', de: 'AGENDADO', para: 'AGENDADO', usuario: { id: id.recepcao } });
    expect(res.encaminhamento.eventos.at(-1)!.dados).toMatchObject({ agendamentoId: g3.id, agendamentoAnterior: g2.id });
    const [aud] = await auditorias('encaminhamento.agendar', e.id);
    expect(payloadMatches({ protocolo: e.protocolo, agendamentoId: g3.id, agendamentoAnterior: g2.id, de: 'AGENDADO', exibida: 'NAO_COMPARECEU' }, aud!.payloadHash)).toBe(true);
    expect((await db.referral.findUniqueOrThrow({ where: { id: e.id } })).appointmentId).toBe(g3.id);

    // Realizado: a médica encerra o atendimento em que encaminhou; a pessoa chega no agendamento novo e é atendida.
    await atenderEEncerrar(n.atendimentoId, 'ENCAMINHAMENTO');
    const chegada = await post(`/api/agenda/agendamentos/${g3.id}/chegada`, tk.recepcao);
    expect(chegada.status, JSON.stringify(chegada.body)).toBe(200);
    d = await detalhe(e.id);
    expect(d).toMatchObject({ exibida: 'AGENDADO', agendamento: { id: g3.id, situacao: 'ATENDIDO' }, realizadoEm: null });
    await atenderEEncerrar(chegada.body.atendimentoId as string, 'ALTA');
    const { realizedAt } = await db.encounter.findUniqueOrThrow({ where: { id: chegada.body.atendimentoId as string }, select: { realizedAt: true } });
    expect(realizedAt).not.toBeNull();
    d = await detalhe(e.id);
    expect(d).toMatchObject({ situacao: 'AGENDADO', exibida: 'REALIZADO', realizadoEm: realizedAt!.toISOString(), acoes: { agendar: false, cancelar: false } });
    expect(erro(await cancelar(e.id, 'Não precisa mais'))).toEqual([409, 'ENCAMINHAMENTO_SITUACAO']);
    expect(erro(await agendar(e.id, { proximaVaga: true }, tk.recepcao))).toEqual([409, 'ENCAMINHAMENTO_SITUACAO']);
    expect(ids(await lista(tk.medica, { pacienteId: n.id, situacao: 'REALIZADO' }))).toEqual([e.id]);
  });

  // ─── O externo ───────────────────────────────────────────────────────────────

  it('o externo: emitido, com a guia de referência (os dados que a regulação pede) e o acompanhamento até a contrarreferência; o cancelado não imprime', async () => {
    const p = await comAtendimento('Vera Guia Referencia Teste', { phone: '(63) 98877-3150' });
    const cardio = await db.referralDestination.findUniqueOrThrow({ where: { code: 'CARDIOLOGIA' } });
    const motivo = 'Palpitações com síncope há duas semanas; ECG da unidade com fibrilação atrial de resposta rápida';
    const criterio = ESPECIALIDADE_POR_CODIGO.CARDIOLOGIA!.criterios.find((c) => c.codigo === 'ARRITMIA_SINTOMATICA')!;
    const r = await comRelogio(instante(hoje, '09:15'), () => encaminhado({ atendimentoId: p.atendimentoId, destinoId: cardio.id, motivo, prioridade: 'AMARELA', cid: 'I48', criterios: [criterio.codigo] }));
    const e = r.encaminhamento;
    expect(r).toMatchObject({ agendamento: null, aviso: null });
    expect(e).toMatchObject({
      situacao: 'EMITIDO',
      exibida: 'EMITIDO',
      via: 'EXTERNO',
      cbo: '225120',
      destino: { id: cardio.id, nome: 'Cardiologia', tipo: 'ESPECIALIDADE' },
      agendamento: null,
      marcadoFora: null,
      criterios: [{ codigo: criterio.codigo, descricao: criterio.descricao }],
      acoes: { agendar: false, imprimirGuia: true, acompanhar: ['MARCADO_FORA', 'REALIZADO', 'CONTRARREFERENCIA', 'OBSERVACAO'], cancelar: true },
    });

    // A guia (a recepção imprime): o PDF, o sha256 no cabeçalho, o evento e a trilha.
    const resposta = await guia(e.id, tk.recepcao);
    expect(resposta.status).toBe(200);
    expect(resposta.headers['content-type']).toContain('application/pdf');
    expect(resposta.headers['content-disposition']).toBe(`inline; filename="guia-de-referencia-${e.protocolo}.pdf"`);
    expect(resposta.headers['cache-control']).toBe('no-store');
    const pdf = resposta.body as Buffer;
    const sha256 = createHash('sha256').update(pdf).digest('hex');
    expect(resposta.headers['x-documento-sha256']).toBe(sha256);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    const txt = texto(pdf);
    for (const trecho of [
      'GUIA DE REFERÊNCIA',
      UBS,
      `Paciente: ${p.nome}`,
      `CNS ${p.cns} · Nascimento 21/03/1958`,
      'Profissional: Carla Menezes Médica',
      `Protocolo ${e.protocolo} · emitido em ${dataBr(hoje)} 09:15`,
      'Destino: Cardiologia · CBO 225120 (Médico cardiologista)',
      'Prioridade: Urgência · Agravamento provável em dias: atendimento em até 7 dias.',
      'Sexo: Feminino',
      'Nome da mãe: Mae Encaminha Teste',
      'Telefone: (63) 98877-3150',
      'Município: Gurupi/TO',
      motivo,
      'CID-10 I48',
      criterio.descricao,
      'Eletrocardiograma (obrigatório)',
      'Sem Eletrocardiograma nos últimos 12 meses',
      `Guia de referência ${e.protocolo} · encaminhamento nº ${e.codigo} · apresente esta guia na regulação do município`,
      'DOCUMENTO SEM ASSINATURA DIGITAL',
      'Emitido pelo sistema por Ana Paula Recepção · CPF ***.000.001-**',
    ])
      expect(txt, trecho).toContain(trecho);
    // O CPF só sai sem o CNS.
    for (const cpf of [p.cpf, mascara(p.cpf)]) expect(txt).not.toContain(cpf);
    // Quem emitiu o documento sem certificado sai só com os dígitos do meio do CPF (a guia vai para a mão da pessoa).
    for (const cpf of ['10000000108', '100.000.001-08']) expect(txt).not.toContain(cpf);
    const comGuia = await detalhe(e.id);
    expect(comGuia.eventos.map((x) => x.tipo)).toEqual(['CRIADO', 'GUIA_IMPRESSA']);
    expect(comGuia.eventos[1]).toMatchObject({ usuario: { id: id.recepcao }, de: null, para: null, dados: { sha256 } });
    const [trilhaDaGuia] = await auditorias('encaminhamento.guia', e.id);
    expect(trilhaDaGuia).toMatchObject({ userId: id.recepcao, unitId: id.ubs, entityType: 'Referral' });
    expect(payloadMatches({ protocolo: e.protocolo, sha256 }, trilhaDaGuia!.payloadHash)).toBe(true);
    // O acadêmico e o serviço social não imprimem; outra unidade não acha.
    for (const token of [tk.academica, tk.social]) expect((await post(`/api/encaminhamentos/${e.id}/guia`, token)).status).toBe(403);
    expect(erro(await post(`/api/encaminhamentos/${e.id}/guia`, tk.medicaUpa))).toEqual([404, 'NAO_ENCONTRADO']);
    expect(await auditorias('encaminhamento.guia', e.id)).toHaveLength(1);

    // O acompanhamento (a recepção registra o que soube da regulação do município).
    const ok = async (corpo: object) => {
      const a = await acompanhar(e.id, corpo);
      expect(a.status, JSON.stringify(a.body)).toBe(200);
      return a.body as DetalheEncaminhamento;
    };
    expect(caminhos(await acompanhar(e.id, { acao: 'MARCADO_FORA' }))).toEqual(['em']);
    // A data marcada não é de antes do dia da emissão (PENDENCIAS-204; o registro, hoje às 09:15): 400 no campo, sem gravar.
    expect(mensagens(await acompanhar(e.id, { acao: 'MARCADO_FORA', em: instante(somarDias(hoje, -1), '14:00'), local: 'Hospital Regional' }))).toEqual([
      [400, 'em', `A data marcada não pode ser antes da emissão do encaminhamento (${dataBr(hoje)})`],
    ]);
    // O dia fora dos anos da tela é data inválida: o do ano 26 ("26-12-05") passava da regra da emissão pelo texto, e o
    // ano antes de Cristo sai com o número da era (-2026 vira "2027").
    for (const em of ['0026-12-05T12:00:00.000Z', '-002026-06-01T12:00:00.000Z']) {
      expect(mensagens(await acompanhar(e.id, { acao: 'MARCADO_FORA', em, local: 'Hospital Regional' })), em).toEqual([[400, 'em', 'Data e hora inválidas']]);
      expect(mensagens(await acompanhar(e.id, { acao: 'REALIZADO', em })), em).toEqual([[400, 'em', 'Data e hora inválidas']]);
    }
    const marcadoEm = instante(somarDias(hoje, 20), '09:00');
    let d = await ok({ acao: 'MARCADO_FORA', em: marcadoEm, local: 'Hospital Regional - ambulatório de cardiologia', codigoExterno: 'SISREG-778899' });
    expect(d).toMatchObject({
      situacao: 'AGENDADO',
      exibida: 'AGENDADO',
      marcadoFora: { em: marcadoEm, local: 'Hospital Regional - ambulatório de cardiologia', codigoExterno: 'SISREG-778899' },
      acoes: { acompanhar: ['MARCADO_FORA', 'DESMARCADO_FORA', 'REALIZADO', 'CONTRARREFERENCIA', 'OBSERVACAO'] },
    });
    expect(caminhos(await acompanhar(e.id, { acao: 'DESMARCADO_FORA' }))).toEqual(['texto']);
    d = await ok({ acao: 'DESMARCADO_FORA', texto: 'A regulação desmarcou: o ambulatório ficou sem médico' });
    expect(d).toMatchObject({ situacao: 'EMITIDO', marcadoFora: null });
    const remarcadoEm = instante(somarDias(hoje, 25), '14:00');
    expect(caminhos(await acompanhar(e.id, { acao: 'MARCADO_FORA', em: remarcadoEm, codigoExterno: 'X'.repeat(41) }))).toEqual(['codigoExterno']);
    d = await ok({ acao: 'MARCADO_FORA', em: remarcadoEm, local: 'Policlínica regional', codigoExterno: 'SISREG-778900' });
    expect(d).toMatchObject({ situacao: 'AGENDADO', marcadoFora: { em: remarcadoEm, codigoExterno: 'SISREG-778900' } });
    expect(caminhos(await acompanhar(e.id, { acao: 'REALIZADO', em: new Date(Date.now() + 86_400_000).toISOString() }))).toEqual(['em']);
    expect(mensagens(await acompanhar(e.id, { acao: 'REALIZADO', em: instante(somarDias(hoje, -1), '10:00') }))).toEqual([[400, 'em', `A realização não pode ser antes da emissão do encaminhamento (${dataBr(hoje)})`]]);
    // O relógio fixo: com o real, uma hora antes de agora cairia no dia anterior à emissão logo depois da meia-noite.
    const realizadoEm = instante(hoje, '09:30');
    d = await comRelogio(instante(hoje, '10:00'), () => ok({ acao: 'REALIZADO', em: realizadoEm }));
    expect(d).toMatchObject({ situacao: 'REALIZADO', exibida: 'REALIZADO', realizadoEm, acoes: { acompanhar: ['CONTRARREFERENCIA', 'OBSERVACAO'], cancelar: false, imprimirGuia: true } });
    const contrarreferencia = 'Fibrilação atrial paroxística; iniciada anticoagulação. Seguimento na UBS.';
    d = await ok({ acao: 'CONTRARREFERENCIA', texto: contrarreferencia });
    expect(d).toMatchObject({ situacao: 'CONTRARREFERENCIA', realizadoEm, contrarreferencia: { texto: contrarreferencia }, acoes: { acompanhar: ['OBSERVACAO'] } });
    d = await ok({ acao: 'OBSERVACAO', texto: 'A pessoa trouxe a contrarreferência impressa' });
    expect(d.situacao).toBe('CONTRARREFERENCIA');
    expect(caminhos(await acompanhar(e.id, { acao: 'MARCADO_FORA', em: remarcadoEm }))).toEqual(['acao']);
    expect(d.eventos.map((x) => [x.tipo, x.de, x.para])).toEqual([
      ['CRIADO', null, 'EMITIDO'],
      ['GUIA_IMPRESSA', null, null],
      ['MARCADO_FORA', 'EMITIDO', 'AGENDADO'],
      ['DESMARCADO_FORA', 'AGENDADO', 'EMITIDO'],
      ['MARCADO_FORA', 'EMITIDO', 'AGENDADO'],
      ['REALIZADO', 'AGENDADO', 'REALIZADO'],
      ['CONTRARREFERENCIA', 'REALIZADO', 'CONTRARREFERENCIA'],
      ['OBSERVACAO', null, null],
    ]);
    expect(d.eventos[3]).toMatchObject({ observacao: 'A regulação desmarcou: o ambulatório ficou sem médico', dados: { em: marcadoEm, codigoExterno: 'SISREG-778899' } });
    expect(await auditorias('encaminhamento.acompanhar', e.id)).toHaveLength(6);
    // Quem acompanha; outra unidade não acha; terminado, não se cancela.
    for (const token of [tk.social, tk.academica]) expect((await acompanhar(e.id, { acao: 'OBSERVACAO', texto: 'Sem permissão' }, token)).status).toBe(403);
    expect(erro(await acompanhar(e.id, { acao: 'OBSERVACAO', texto: 'Outra unidade' }, tk.medicaUpa))).toEqual([404, 'NAO_ENCONTRADO']);
    expect(erro(await cancelar(e.id, 'A pessoa desistiu'))).toEqual([409, 'ENCAMINHAMENTO_SITUACAO']);
    // O externo não agenda; o interno não tem guia nem acompanhamento.
    expect(erro(await agendar(e.id, { proximaVaga: true }, tk.recepcao))).toEqual([409, 'ENCAMINHAMENTO_SITUACAO']);
    const q = await comAtendimento('Wanda Interno Sem Guia Teste');
    const interno = (await encaminhado({ atendimentoId: q.atendimentoId, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'AZUL' })).encaminhamento;
    expect(erro(await post(`/api/encaminhamentos/${interno.id}/guia`, tk.recepcao))).toEqual([422, 'DOCUMENTO_INDISPONIVEL']);
    expect(erro(await acompanhar(interno.id, { acao: 'OBSERVACAO', texto: 'Ligou para saber' }))).toEqual([409, 'ENCAMINHAMENTO_SITUACAO']);

    // O externo cancelado: sem guia; só a observação vale.
    const oftalmo = await db.referralDestination.findUniqueOrThrow({ where: { code: 'OFTALMOLOGIA' } });
    const outro = (await encaminhado({ atendimentoId: p.atendimentoId, destinoId: oftalmo.id, motivo: 'Baixa visual progressiva em ambos os olhos há seis meses', prioridade: 'AZUL' })).encaminhamento;
    expect(caminhos(await cancelar(outro.id, 'ok'))).toEqual(['motivo']);
    const motivoDoCancelamento = 'A pessoa conseguiu consulta pelo plano de saúde';
    const c = await cancelar(outro.id, motivoDoCancelamento);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body).toMatchObject({
      situacao: 'CANCELADO',
      exibida: 'CANCELADO',
      cancelamento: { por: { id: id.medica }, motivo: motivoDoCancelamento },
      acoes: { agendar: false, imprimirGuia: false, acompanhar: ['OBSERVACAO'], cancelar: false },
    });
    expect(erro(await post(`/api/encaminhamentos/${outro.id}/guia`, tk.recepcao))).toEqual([409, 'ENCAMINHAMENTO_SITUACAO']);
    expect((await acompanhar(outro.id, { acao: 'OBSERVACAO', texto: 'Avisada por telefone' })).status).toBe(200);
    expect(caminhos(await acompanhar(outro.id, { acao: 'MARCADO_FORA', em: remarcadoEm }))).toEqual(['acao']);
  });

  it('o acompanhamento confere só a data enviada: o externo antigo, realizado antes da emissão, recebe a contrarreferência sem data e a observação (PENDENCIAS-204)', async () => {
    const p = await comAtendimento('Xenia Realizado Antes Teste');
    const oftalmo = await db.referralDestination.findUniqueOrThrow({ where: { code: 'OFTALMOLOGIA' } });
    const e = (await encaminhado({ atendimentoId: p.atendimentoId, destinoId: oftalmo.id, motivo: 'Baixa visual progressiva em ambos os olhos há seis meses', prioridade: 'AZUL' })).encaminhamento;
    // Gravado antes da regra (direto no banco): realizado dois dias antes do registro e do início do atendimento.
    const antigo = instante(somarDias(hoje, -2), '10:00');
    await db.referral.update({ where: { id: e.id }, data: { status: 'REALIZADO', performedAt: new Date(antigo) } });
    const texto = 'Catarata bilateral; cirurgia programada no hospital regional.';
    // A data que vem no pedido é conferida, também na contrarreferência (que manteria a realização gravada).
    expect(mensagens(await acompanhar(e.id, { acao: 'CONTRARREFERENCIA', em: antigo, texto }))).toEqual([[400, 'em', `A realização não pode ser antes da emissão do encaminhamento (${dataBr(hoje)})`]]);
    const c = await acompanhar(e.id, { acao: 'CONTRARREFERENCIA', texto });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body).toMatchObject({ situacao: 'CONTRARREFERENCIA', realizadoEm: antigo, contrarreferencia: { texto } });
    const o = await acompanhar(e.id, { acao: 'OBSERVACAO', texto: 'A pessoa trouxe a contrarreferência impressa' });
    expect(o.status, JSON.stringify(o.body)).toBe(200);
    expect(o.body).toMatchObject({ situacao: 'CONTRARREFERENCIA', realizadoEm: antigo });
    expect(await auditorias('encaminhamento.acompanhar', e.id)).toHaveLength(2);
  });

  it('o encaminhamento feito no atendimento com data passada: vale o dia do atendimento, que a mensagem nomeia, e a realização entre ele e o registro vale (PENDENCIAS-204)', async () => {
    const p = await pessoa('Yara Data Passada Encaminha Teste');
    const dia = somarDias(hoje, -3);
    const r = await post('/api/atendimento/data-passada', tk.medica, { pacienteId: p.id, data: dia, horario: '10:00', motivo: 'Queda de energia na unidade: atendimento anotado no papel' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const oftalmo = await db.referralDestination.findUniqueOrThrow({ where: { code: 'OFTALMOLOGIA' } });
    const e = (await encaminhado({ atendimentoId: r.body.id, destinoId: oftalmo.id, motivo: 'Baixa visual progressiva em ambos os olhos há seis meses', prioridade: 'AZUL' })).encaminhamento;
    // O registro é de hoje; o atendimento, de três dias atrás.
    expect(localDateString(new Date(e.criadoEm), fuso)).toBe(hoje);
    expect(e.atendimento).toMatchObject({ id: r.body.id, inicio: instante(dia, '10:00') });
    // Antes do dia do atendimento: recusa, com o dia dele e dizendo de onde ele vem (o detalhe mostra o registro em
    // "Emitido em").
    expect(mensagens(await acompanhar(e.id, { acao: 'MARCADO_FORA', em: instante(somarDias(dia, -1), '08:00'), local: 'Hospital Regional' }))).toEqual([
      [400, 'em', `A data marcada não pode ser antes do início do atendimento de origem (${dataBr(dia)})`],
    ]);
    expect(mensagens(await acompanhar(e.id, { acao: 'REALIZADO', em: instante(somarDias(dia, -1), '15:00') }))).toEqual([
      [400, 'em', `A realização não pode ser antes do início do atendimento de origem (${dataBr(dia)})`],
    ]);
    // Entre o atendimento e o registro (antes do dia do registro): vale.
    const realizadoEm = instante(somarDias(dia, 1), '09:00');
    const ok = await acompanhar(e.id, { acao: 'REALIZADO', em: realizadoEm });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ situacao: 'REALIZADO', realizadoEm });
    expect(await auditorias('encaminhamento.acompanhar', e.id)).toHaveLength(1);
  });

  // ─── Cancelar ────────────────────────────────────────────────────────────────

  it('cancelar: o interno agendado desmarca o agendamento (canal ENCAMINHADO, a confirmação cancelada); o atendimento só se cancela sem encaminhamento ativo', async () => {
    const p = await comAtendimento('Marta Cancela Encaminha Teste', { phone: '(63) 98877-3107', whatsappOptIn: true });
    const v = (await comRelogio(seis, () => vagas(dst.psi.id, tk.medica, { pacienteId: p.id, aPartirDe: somarDias(hoje, 4), limite: '1' }))).vagas[0]!;
    const r = await comRelogio(seis, () => encaminhado({ atendimentoId: p.atendimentoId, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'AZUL', vaga: { agendaId: v.agenda.id, inicio: v.inicio } }));
    const e = r.encaminhamento;
    const g = r.agendamento!;
    expect(await db.messageLog.count({ where: { refId: g.id, kind: 'CONFIRMACAO_CONSULTA', status: 'AGENDADA' } })).toBe(1);
    // O atendimento com encaminhamento ativo não se cancela (a regra do atendimento).
    expect(erro(await post(`/api/atendimento/encounters/${p.atendimentoId}/cancelar`, tk.recepcao, { motivo: 'Aberto por engano' }))).toEqual([422, 'CANCELAMENTO_ENCAMINHAMENTO']);
    // Quem cancela: quem encaminha ou acompanha, na unidade que encaminhou.
    for (const token of [tk.social, tk.academica]) expect((await cancelar(e.id, 'Sem permissão', token)).status).toBe(403);
    expect(erro(await cancelar(e.id, 'Outra unidade', tk.medicaUpa))).toEqual([404, 'NAO_ENCONTRADO']);
    expect(caminhos(await cancelar(e.id, 'ok'))).toEqual(['motivo']);
    const motivo = 'A pessoa vai seguir no serviço de saúde mental do município';
    const c = await comRelogio(instante(hoje, '06:30'), () => cancelar(e.id, motivo));
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const d = c.body as DetalheEncaminhamento;
    expect(d).toMatchObject({
      situacao: 'CANCELADO',
      exibida: 'CANCELADO',
      cancelamento: { por: { id: id.medica }, motivo },
      agendamento: { id: g.id, situacao: 'CANCELADO' },
      acoes: { agendar: false, cancelar: false },
    });
    expect(d.eventos.at(-1)).toMatchObject({ tipo: 'CANCELADO', de: 'AGENDADO', para: 'CANCELADO', observacao: motivo, dados: { agendamentoCancelado: g.id, agendamentoMantido: null } });
    // O agendamento: cancelado pelo canal ENCAMINHADO, por quem cancelou; a confirmação pelo WhatsApp, cancelada.
    const cancelado = await agendamento(g.id);
    expect(cancelado).toMatchObject({ situacao: 'CANCELADO', canalCancelamento: 'ENCAMINHADO', motivoCancelamento: motivo, canceladoPor: { id: id.medica } });
    expect(cancelado.eventos.map((x) => [x.tipo, x.canal])).toEqual([
      ['MARCADO', 'ENCAMINHADO'],
      ['CANCELADO', 'ENCAMINHADO'],
    ]);
    expect(await db.messageLog.count({ where: { refId: g.id, kind: 'CONFIRMACAO_CONSULTA', status: 'AGENDADA' } })).toBe(0);
    expect(await db.messageLog.count({ where: { refId: g.id, kind: 'CONFIRMACAO_CONSULTA', status: 'CANCELADA' } })).toBe(1);
    expect((await auditorias('agenda.cancelar', g.id)).map((a) => a.userId)).toEqual([id.medica]);
    const [trilha] = await auditorias('encaminhamento.cancelar', e.id);
    expect(payloadMatches({ protocolo: e.protocolo, de: 'AGENDADO', agendamentoCancelado: g.id, agendamentoMantido: null }, trilha!.payloadHash)).toBe(true);
    // De novo, 409; agendar o cancelado, 409.
    expect(erro(await cancelar(e.id, motivo))).toEqual([409, 'ENCAMINHAMENTO_SITUACAO']);
    expect(erro(await agendar(e.id, { proximaVaga: true }, tk.recepcao))).toEqual([409, 'ENCAMINHAMENTO_SITUACAO']);
    // Sem encaminhamento ativo, o atendimento aberto por engano se cancela.
    expect((await post(`/api/atendimento/encounters/${p.atendimentoId}/cancelar`, tk.recepcao, { motivo: 'Aberto por engano' })).status).toBe(200);

    // O aguardando vaga: cancela sem agendamento (a recepção, que acompanha, também cancela).
    const q = await comAtendimento('Mirtes Cancela Aguardando Teste');
    const aguardando = (await encaminhado({ atendimentoId: q.atendimentoId, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'AZUL' }, tk.enfermeiro)).encaminhamento;
    const c2 = await cancelar(aguardando.id, 'Encaminhado por engano', tk.recepcao);
    expect(c2.status, JSON.stringify(c2.body)).toBe(200);
    expect(c2.body).toMatchObject({ situacao: 'CANCELADO', cancelamento: { por: { id: id.recepcao } } });
    expect((c2.body as DetalheEncaminhamento).eventos.at(-1)!.dados).toEqual({ agendamentoCancelado: null, agendamentoMantido: null });
  });

  // ─── Os recebidos ────────────────────────────────────────────────────────────

  it('os recebidos: o interno que a UPA marca na agenda da UBS (solicitante a UPA); a UBS vê e agenda de novo, mas não cancela; a UPA não vê o da UBS', async () => {
    const p = await pessoa('Neusa Recebida Teste');
    const e = await atendimento(p.id, tk.recepcaoUpa);
    const r = await comRelogio(seis, () => encaminhado({ atendimentoId: e, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'VERDE', proximaVaga: true }, tk.medicaUpa));
    const enc = r.encaminhamento;
    const g = r.agendamento!;
    expect(enc).toMatchObject({ unidade: { id: id.upa }, situacao: 'AGENDADO', acoes: { cancelar: true } });
    expect(g).toMatchObject({ data: hoje, unidade: { id: id.ubs }, solicitante: { id: id.upa, nome: UPA }, canal: 'ENCAMINHADO', agenda: { id: ag.psi.id } });
    const h = await historico(g.id);
    expect(h.map((x) => [x.tipo, x.canal, x.usuario?.id, x.unidade?.id])).toEqual([['MARCADO', 'ENCAMINHADO', id.medica, id.upa]]);
    expect(h[0]!.dados).toMatchObject({ solicitanteId: id.upa, encaminhamentoId: enc.id, protocolo: enc.protocolo });

    // Na UBS: nos recebidos (não nos enviados), sem a guia, o acompanhamento e o cancelamento, que são de quem encaminhou.
    const recebidos = await lista(tk.recepcao, { lado: 'RECEBIDOS', pacienteId: p.id });
    expect(recebidos.itens.map((i) => [i.id, i.unidade.id])).toEqual([[enc.id, id.upa]]);
    expect(recebidos.itens[0]!.acoes).toEqual({ agendar: false, imprimirGuia: false, acompanhar: [], cancelar: false });
    expect((await lista(tk.recepcao, { pacienteId: p.id })).total).toBe(0);
    expect(ids(await lista(tk.medicaUpa, { pacienteId: p.id }))).toEqual([enc.id]);
    expect((await lista(tk.medicaUpa, { pacienteId: p.id, lado: 'RECEBIDOS' })).total).toBe(0);
    expect((await detalhe(enc.id, tk.recepcao)).agendamento).toMatchObject({ id: g.id });
    expect(erro(await cancelar(enc.id, 'Pela UBS', tk.recepcao))).toEqual([404, 'NAO_ENCONTRADO']);
    expect(erro(await acompanhar(enc.id, { acao: 'OBSERVACAO', texto: 'Pela UBS' }))).toEqual([404, 'NAO_ENCONTRADO']);

    // A pessoa falta: a UBS (o serviço social, que marca) agenda de novo, e a solicitante continua a UPA.
    const depois = new Date(new Date(g.inicio).getTime() + 60_000).toISOString();
    expect((await comRelogio(depois, () => post(`/api/agenda/agendamentos/${g.id}/falta`, tk.recepcao))).status).toBe(200);
    const faltou = await lista(tk.recepcao, { lado: 'RECEBIDOS', pacienteId: p.id, situacao: 'NAO_COMPARECEU' });
    expect(faltou.itens.map((i) => [i.id, i.acoes.agendar])).toEqual([[enc.id, true]]);
    const de = await comRelogio(depois, () => agendar(enc.id, { proximaVaga: true }, tk.social));
    expect(de.status, JSON.stringify(de.body)).toBe(200);
    const res = de.body as ResultadoEncaminhamento;
    const novo = res.agendamento!;
    expect(novo).toMatchObject({ unidade: { id: id.ubs }, solicitante: { id: id.upa }, canal: 'ENCAMINHADO' });
    expect(new Date(novo.inicio).getTime()).toBeGreaterThan(new Date(depois).getTime());
    expect(res.encaminhamento.eventos.at(-1)).toMatchObject({ tipo: 'AGENDADO', usuario: { id: id.social }, unidade: { id: id.ubs }, dados: { agendamentoAnterior: g.id } });
    expect(await detalhe(enc.id, tk.medicaUpa)).toMatchObject({ exibida: 'AGENDADO', agendamento: { id: novo.id, situacao: 'AGENDADO' } });

    // O encaminhamento da UBS (aguardando vaga) não existe para a UPA; o atendimento da UPA não existe para a UBS.
    const q = await comAtendimento('Nilza So Da UBS Teste');
    const daUbs = (await encaminhado({ atendimentoId: q.atendimentoId, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'AZUL' })).encaminhamento;
    expect(erro(await get(`/api/encaminhamentos/${daUbs.id}`, tk.medicaUpa))).toEqual([404, 'NAO_ENCONTRADO']);
    expect(erro(await agendar(daUbs.id, { proximaVaga: true }, tk.medicaUpa))).toEqual([404, 'NAO_ENCONTRADO']);
    expect(erro(await post(`/api/encaminhamentos/${daUbs.id}/guia`, tk.medicaUpa))).toEqual([404, 'NAO_ENCONTRADO']);
    expect(erro(await encaminhar({ atendimentoId: e, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'AZUL' }))).toEqual([404, 'NAO_ENCONTRADO']);
  });

  // ─── A pessoa: óbito e unificação ────────────────────────────────────────────

  it('a pessoa falecida não se agenda (o encaminhamento só se cancela); a unificação leva os encaminhamentos para o cadastro que fica', async () => {
    const f = await comAtendimento('Olga Falecida Encaminha Teste');
    const v = (await comRelogio(seis, () => vagas(dst.psi.id, tk.medica, { pacienteId: f.id, aPartirDe: somarDias(hoje, 2), limite: '1' }))).vagas[0]!;
    const agendado = (await comRelogio(seis, () => encaminhado({ atendimentoId: f.atendimentoId, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'VERDE', vaga: { agendaId: v.agenda.id, inicio: v.inicio } })))
      .encaminhamento;
    const aguardando = (await encaminhado({ atendimentoId: f.atendimentoId, destinoId: dst.nutri.id, motivo: MOTIVO, prioridade: 'AZUL' })).encaminhamento;
    const obito = await post(`/api/patients/${f.id}/obito`, tk.recepcao, { data: hoje, fonte: 'DECLARACAO_OBITO' });
    expect(obito.status, JSON.stringify(obito.body)).toBe(201);
    expect(obito.body.agendamentosCancelados).toBe(1);
    // O óbito cancelou o agendamento: a situação exibida mostra; nem um nem outro se agenda.
    expect(await detalhe(agendado.id)).toMatchObject({
      situacao: 'AGENDADO',
      exibida: 'AGENDAMENTO_CANCELADO',
      paciente: { falecidoEm: hoje },
      agendamento: { situacao: 'CANCELADO' },
      acoes: { agendar: false, cancelar: true },
    });
    expect((await detalhe(aguardando.id)).acoes).toMatchObject({ agendar: false, cancelar: true });
    for (const x of [agendado, aguardando]) expect(erro(await comRelogio(seis, () => agendar(x.id, { proximaVaga: true }, tk.recepcao))), x.id).toEqual([422, 'PACIENTE_FALECIDO']);
    expect(await db.appointment.count({ where: { patientId: f.id, status: { in: ['AGENDADO', 'CONFIRMADO'] } } })).toBe(0);
    // Nem um encaminhamento novo, nem o externo; os que existem se cancelam.
    const cardio = await db.referralDestination.findUniqueOrThrow({ where: { code: 'CARDIOLOGIA' } });
    expect(erro(await encaminhar({ atendimentoId: f.atendimentoId, destinoId: cardio.id, motivo: MOTIVO, prioridade: 'AZUL' }))).toEqual([422, 'PACIENTE_FALECIDO']);
    expect(await doAtendimento(f.atendimentoId)).toBe(2);
    for (const x of [agendado, aguardando]) {
      const c = await cancelar(x.id, 'Óbito da pessoa');
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      expect((c.body as DetalheEncaminhamento).eventos.at(-1)!.dados).toEqual({ agendamentoCancelado: null, agendamentoMantido: null });
    }

    // A unificação: os encaminhamentos do cadastro duplicado (o externo e o interno, com o histórico) passam ao que fica.
    const fica = await pessoa('Paulina Fica Encaminha Teste');
    const sai = await comAtendimento('Paulina Sai Encaminha Teste');
    const externo = (await encaminhado({ atendimentoId: sai.atendimentoId, destinoId: cardio.id, motivo: MOTIVO, prioridade: 'VERDE', criterios: ['HAS_RESISTENTE'] })).encaminhamento;
    const interno = (await encaminhado({ atendimentoId: sai.atendimentoId, destinoId: dst.psi.id, motivo: MOTIVO, prioridade: 'AZUL' })).encaminhamento;
    const m = await post(`/api/patients/${fica.id}/merge`, tk.recepcao, { duplicateId: sai.id });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    expect(m.body.moved.referrals).toBe(2);
    expect(await db.referral.count({ where: { patientId: sai.id } })).toBe(0);
    expect(ids(await lista(tk.medica, { pacienteId: fica.id })).sort()).toEqual([externo.id, interno.id].sort());
    expect((await lista(tk.medica, { pacienteId: sai.id })).total).toBe(0);
    const d = await detalhe(externo.id);
    expect(d.paciente.id).toBe(fica.id);
    expect(d.eventos.map((x) => x.tipo)).toEqual(['CRIADO']);
    // O interno segue com o cadastro que fica: agenda no próximo livre.
    const a = await comRelogio(seis, () => agendar(interno.id, { proximaVaga: true }, tk.recepcao));
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect((a.body as ResultadoEncaminhamento).agendamento).toMatchObject({ paciente: { id: fica.id }, canal: 'ENCAMINHADO' });
  });

  // ─── O protocolo ─────────────────────────────────────────────────────────────

  it('o protocolo usa o ano local da emissão: às 22:00 de 31/12 ainda é o ano que termina (em UTC já é 1º/1)', async () => {
    const anterior = ano - 1;
    const p = await comAtendimento('Quiteria Virada Teste');
    const neuro = await db.referralDestination.findUniqueOrThrow({ where: { code: 'NEUROLOGIA' } });
    const virada = instante(`${anterior}-12-31`, '22:00');
    expect(new Date(virada).getUTCFullYear()).toBe(ano);
    const r = (await comRelogio(virada, () => encaminhado({ atendimentoId: p.atendimentoId, destinoId: neuro.id, motivo: MOTIVO, prioridade: 'AZUL' }))).encaminhamento;
    expect(r.protocolo).toBe(`ENC-${anterior}-${String(r.codigo).padStart(6, '0')}`);
    expect(r.criadoEm).toBe(virada);
    const depois = (await comRelogio(instante(`${ano}-01-01`, '00:30'), () => encaminhado({ atendimentoId: p.atendimentoId, destinoId: neuro.id, motivo: MOTIVO, prioridade: 'AZUL' }))).encaminhamento;
    expect(depois.protocolo).toBe(`ENC-${ano}-${String(depois.codigo).padStart(6, '0')}`);
    expect(depois.codigo).toBeGreaterThan(r.codigo);
    // O período é o do dia local: o 31/12 traz o das 22:00; o 1º/1, o das 00:30.
    expect(ids(await lista(tk.medica, { pacienteId: p.id, de: `${anterior}-12-31`, ate: `${anterior}-12-31` }))).toEqual([r.id]);
    expect(ids(await lista(tk.medica, { pacienteId: p.id, de: `${ano}-01-01`, ate: `${ano}-01-01` }))).toEqual([depois.id]);
    // A guia mostra o protocolo e a emissão no horário local; a busca pelo protocolo acha.
    const resposta = await guia(r.id, tk.recepcao);
    expect(resposta.status).toBe(200);
    expect(texto(resposta.body as Buffer)).toContain(`Protocolo ${r.protocolo} · emitido em 31/12/${anterior} 22:00`);
    expect(ids(await lista(tk.medica, { texto: r.protocolo }))).toEqual([r.id]);
  });

  // ─── A busca ─────────────────────────────────────────────────────────────────

  it('a busca: por pessoa, CNS, CPF, protocolo, número e período, paginada e estável; os filtros e a contagem por situação; o detalhe audita, a lista não', async () => {
    const destino = await criarDestino({ codigo: 'SERVICO_EXTERNO_BUSCA', nome: 'Serviço externo da busca', tipo: 'SERVICO', via: 'EXTERNO' });
    const g1 = await comAtendimento('Rosana Busca Encaminha Teste');
    const g2 = await comAtendimento('Rosilda Pagina Encaminha Teste');
    const em = async (quando: string, a: { atendimentoId: string }, prioridade = 'AZUL') =>
      (await comRelogio(quando, () => encaminhado({ atendimentoId: a.atendimentoId, destinoId: destino.id, motivo: MOTIVO, prioridade }))).encaminhamento;
    const antigo = await em(instante(somarDias(hoje, -40), '10:00'), g1);
    const medio = await em(instante(somarDias(hoje, -10), '10:00'), g1);
    const recente = await em(instante(somarDias(hoje, -1), '10:00'), g1);
    // Cinco no mesmo instante: a ordem é a do id (a página não repete nem perde nenhum).
    const mesmoInstante = instante(somarDias(hoje, -5), '09:00');
    const doG2: DetalheEncaminhamento[] = [];
    for (const prioridade of ['AZUL', 'VERDE', 'AZUL', 'AMARELA', 'AZUL']) doG2.push(await em(mesmoInstante, g2, prioridade));
    expect((await cancelar(doG2[1]!.id, 'Encaminhado em duplicidade')).status).toBe(200);
    const porId = doG2
      .map((x) => x.id)
      .sort()
      .reverse();

    // A pessoa (o id, o nome, o CNS e o CPF, com ou sem a máscara): sem período, do mais novo ao mais antigo.
    const deG1 = [recente.id, medio.id, antigo.id];
    expect(ids(await lista(tk.medica, { pacienteId: g1.id }))).toEqual(deG1);
    for (const q of [g1.nome, 'rosana busca', g1.cns, g1.cpf, mascara(g1.cpf)]) expect(ids(await lista(tk.medica, { texto: q })), q).toEqual(deG1);
    expect(ids(await lista(tk.medica, { atendimentoId: g1.atendimentoId }))).toEqual(deG1);
    // O protocolo (com ou sem os zeros) e o número do encaminhamento.
    expect(ids(await lista(tk.medica, { texto: medio.protocolo }))).toEqual([medio.id]);
    expect(ids(await lista(tk.medica, { texto: `enc-${medio.protocolo.slice(4, 8)}-${medio.codigo}` }))).toEqual([medio.id]);
    expect(ids(await lista(tk.medica, { texto: String(medio.codigo) }))).toContain(medio.id);
    expect((await lista(tk.medica, { texto: `ENC-${ano}-999999999` })).total).toBe(0);
    // O período (o dia local da emissão): os dois, só o fim (os 30 dias antes dele) e só o início (até hoje).
    expect(ids(await lista(tk.medica, { pacienteId: g1.id, de: somarDias(hoje, -12), ate: somarDias(hoje, -8) }))).toEqual([medio.id]);
    expect(ids(await lista(tk.medica, { pacienteId: g1.id, ate: somarDias(hoje, -5) }))).toEqual([medio.id]);
    expect(ids(await lista(tk.medica, { pacienteId: g1.id, de: somarDias(hoje, -20) }))).toEqual([recente.id, medio.id]);
    // Sem pessoa nem texto: os últimos 30 dias (o destino separa os deste teste).
    expect(ids(await lista(tk.medica, { destinoId: destino.id }))).toEqual([recente.id, ...porId, medio.id]);
    expect(ids(await lista(tk.medica, { destinoId: destino.id, de: somarDias(hoje, -45), ate: hoje }))).toEqual([recente.id, ...porId, medio.id, antigo.id]);

    // Paginada e estável: as páginas de 2 juntam a lista inteira.
    expect(ids(await lista(tk.medica, { pacienteId: g2.id }))).toEqual(porId);
    const paginas: string[] = [];
    for (let n = 1; n <= 3; n++) {
      const l = await lista(tk.medica, { pacienteId: g2.id, porPagina: '2', pagina: String(n) });
      expect([l.total, l.pagina, l.porPagina]).toEqual([5, n, 2]);
      paginas.push(...ids(l));
    }
    expect(paginas).toEqual(porId);
    expect((await lista(tk.medica, { pacienteId: g2.id, porPagina: '2', pagina: '4' })).itens).toEqual([]);
    // Os filtros: a prioridade, a situação (uma ou várias) e a via; a contagem por situação é a de antes do filtro da situação.
    expect((await lista(tk.medica, { pacienteId: g2.id, prioridade: 'AZUL' })).total).toBe(3);
    const canceladas = await lista(tk.medica, { pacienteId: g2.id, situacao: 'CANCELADO' });
    expect(ids(canceladas)).toEqual([doG2[1]!.id]);
    expect(canceladas.porSituacao).toEqual({ AGUARDANDO_VAGA: 0, EMITIDO: 4, AGENDADO: 0, REALIZADO: 0, CONTRARREFERENCIA: 0, CANCELADO: 1, NAO_COMPARECEU: 0, AGENDAMENTO_CANCELADO: 0 });
    expect((await lista(tk.medica, { pacienteId: g2.id, situacao: 'emitido,cancelado' })).total).toBe(5);
    expect((await lista(tk.medica, { pacienteId: g2.id, via: 'INTERNO' })).total).toBe(0);
    // A lista não traz o dado clínico (o motivo, o CID, os critérios): só o detalhe, que audita.
    expect((await lista(tk.medica, { pacienteId: g1.id })).itens[0]).not.toHaveProperty('motivo');

    // As recusas: o fim antes do início (400), mais de um ano (422), os formatos (400 no campo).
    const invertido = await get('/api/encaminhamentos', tk.medica, { de: hoje, ate: somarDias(hoje, -1) });
    expect([...erro(invertido), ...caminhos(invertido)]).toEqual([400, 'VALIDACAO', 'ate']);
    expect(erro(await get('/api/encaminhamentos', tk.medica, { de: somarDias(hoje, -366), ate: hoje }))).toEqual([422, 'PERIODO_LONGO']);
    expect((await get('/api/encaminhamentos', tk.medica, { de: somarDias(hoje, -365), ate: hoje })).status).toBe(200);
    for (const [query, campo] of [
      [{ situacao: 'PERDIDO' }, 'situacao'],
      [{ porPagina: '201' }, 'porPagina'],
      [{ pagina: '0' }, 'pagina'],
      [{ lado: 'OUTRO' }, 'lado'],
      [{ prioridade: 'ROXA' }, 'prioridade'],
      [{ de: `${ano}-02-30` }, 'de'],
      [{ pacienteId: 'abc' }, 'pacienteId'],
    ] as const) {
      const r = await get('/api/encaminhamentos', tk.medica, query);
      expect([...erro(r), ...caminhos(r)], campo).toEqual([400, 'VALIDACAO', campo]);
    }

    // O escopo e as permissões: a UPA não vê os da UBS; a gestão, a enfermagem e a recepção leem; o serviço social e o acadêmico, não.
    expect((await lista(tk.medicaUpa, { pacienteId: g1.id })).total).toBe(0);
    for (const token of [tk.gestora, tk.enfermeiro, tk.recepcao]) expect(ids(await lista(token, { pacienteId: g1.id }))).toEqual(deG1);
    for (const token of [tk.social, tk.academica]) expect((await get('/api/encaminhamentos', token, { pacienteId: g1.id })).status).toBe(403);

    // O detalhe audita a leitura (encaminhamento.visualizar, só o id da pessoa); a lista e as recusas, não.
    const antes = (await auditorias('encaminhamento.visualizar', medio.id)).length;
    await lista(tk.medica, { pacienteId: g1.id });
    expect(erro(await get(`/api/encaminhamentos/${medio.id}`, tk.medicaUpa))).toEqual([404, 'NAO_ENCONTRADO']);
    expect((await get(`/api/encaminhamentos/${medio.id}`, tk.academica)).status).toBe(403);
    expect(await auditorias('encaminhamento.visualizar', medio.id)).toHaveLength(antes);
    expect(await detalhe(medio.id, tk.recepcao)).toMatchObject({ id: medio.id, motivo: MOTIVO, destino: { id: destino.id } });
    const vistas = await auditorias('encaminhamento.visualizar', medio.id);
    expect(vistas).toHaveLength(antes + 1);
    expect(vistas.at(-1)).toMatchObject({ userId: id.recepcao, unitId: id.ubs, role: 'RECEPCAO', entityType: 'Referral' });
    expect(payloadMatches({ pacienteId: g1.id }, vistas.at(-1)!.payloadHash)).toBe(true);
  });

  // ─── A chave da regulação e a trilha ─────────────────────────────────────────

  it('regulacaoEnabled no /auth/me: a plataforma desliga e religa; a trilha continua encadeada, com as ações da etapa', async () => {
    const features = async () => {
      const r = await get('/api/auth/me', tk.medica);
      expect(r.status).toBe(200);
      return r.body.features as Record<string, boolean>;
    };
    const antes = await features();
    expect(antes.regulacaoEnabled).toBe(true);
    const login = await t.http().post('/api/platform/login').send({ email: 'plataforma@omnisaude.dev', password: 'OmniSaude2026' });
    expect(login.status).toBe(200);
    const plataforma = { authorization: `Bearer ${login.body.token}` };
    const instituicao = ((await t.http().get('/api/platform/tenants').set(plataforma)).body as { id: string; slug: string }[]).find((x) => x.slug === t.slug)!;
    const mudar = (settings: object) => t.http().patch(`/api/platform/tenants/${instituicao.id}`).set(plataforma).send({ settings });
    expect((await mudar({ regulacaoEnabled: 'nao' })).status).toBe(400);
    const desligada = await mudar({ regulacaoEnabled: false });
    expect(desligada.status, JSON.stringify(desligada.body)).toBe(200);
    expect(desligada.body.settings.regulacaoEnabled).toBe(false);
    expect(await features()).toEqual({ ...antes, regulacaoEnabled: false });
    expect((await mudar({ regulacaoEnabled: true })).status).toBe(200);
    expect(await features()).toEqual(antes);

    // A trilha inteira confere (as gravações simultâneas não quebram o encadeamento) e tem cada ação dos encaminhamentos.
    expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
    const acoes = await db.auditEntry.findMany({ where: { action: { startsWith: 'encaminhamento.' } }, distinct: ['action'], select: { action: true } });
    expect(acoes.map((a) => a.action).sort()).toEqual(
      Object.keys(AUDITORIA_ATENDIMENTO)
        .filter((k) => k.startsWith('encaminhamento.'))
        .sort(),
    );
  });
});
