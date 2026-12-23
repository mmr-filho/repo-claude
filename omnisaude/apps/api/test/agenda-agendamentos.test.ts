import { createHmac, randomUUID } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { RequestMethod, type Type } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { demoFixtures, type TenantClient, type TenantInfo } from '@omnisaude/database';
import {
  cnsFromBase,
  completeCpf,
  feriadoNacional,
  instanteLocal,
  localDateString,
  roleHasPermission,
  ROLES,
  ROTAS_AGENDA,
  SITUACOES_AGENDAMENTO,
  somarDias,
  type DetalheAgenda,
  type DetalheAgendamento,
  type EventoDoAgendamento,
  type ItemListaEspera,
  type LinhaAbsenteismo,
  type ListaAgendamentos,
  type Permission,
  type ResultadoLote,
  type ResultadoRemarcacao,
  type Role,
  type TurnoDaGrade,
  type VagaLivre,
  type VagasDoDia,
} from '@omnisaude/shared';
import { PDFDocument } from 'pdf-lib';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PERMISSION_KEY } from '../src/core/context';
import { TenantsService } from '../src/core/database';
import { AgendaJobs } from '../src/modules/agenda/agenda.jobs';
import { AgendamentosController } from '../src/modules/agenda/agendamentos.controller';
import { AgendamentosService, slotId } from '../src/modules/agenda/agendamentos.service';
import { AgendasService } from '../src/modules/agenda/agendas.service';
import { RegulationController } from '../src/modules/regulation/regulation.controller';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';
import { startMocks } from './mocks';

const enabled = await pgAvailable();
const APP_SECRET = 'segredo-do-whatsapp-nos-agendamentos';

type Turno = Omit<TurnoDaGrade, 'id'>;
type Pedido = ReturnType<ReturnType<TestApp['http']>['get']>;
type Resposta = Awaited<Pedido>;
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
const SEMANA = [0, 1, 2, 3, 4, 5, 6];
/** Os mesmos turnos em todos os dias da semana: as agendas do teste atendem todo dia, e os dias só evitam os feriados nacionais. */
const todoDia = (...turnos: ((diaSemana: number) => Turno)[]) => SEMANA.flatMap((d) => turnos.map((t) => t(d)));
const endereco = { cep: '77405070', street: 'Rua das Agendas', number: '10', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const NOMES = ['Alice', 'Bruna', 'Carmem', 'Denise', 'Elaine', 'Fatima', 'Gisele', 'Helena', 'Irene', 'Joana', 'Karina', 'Lucia'];

/** O primeiro dia a partir de `de` (inclusive) sem feriado nacional. */
function diaLivre(de: string) {
  let d = de;
  while (feriadoNacional(d)) d = somarDias(d, 1);
  return d;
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

function binario(res: NodeJS.EventEmitter, cb: (err: Error | null, body: Buffer) => void) {
  const partes: Buffer[] = [];
  res.on('data', (c: Buffer) => partes.push(c));
  res.on('end', () => cb(null, Buffer.concat(partes)));
}

describe.runIf(enabled)('agenda: agendamentos (etapa AGENDAMENTOS)', () => {
  let t: TestApp;
  let mocks: Awaited<ReturnType<typeof startMocks>>;
  let db: TenantClient;
  let tenant: TenantInfo;
  let fuso = '';
  let hoje = '';
  let urlDoTenant = '';
  const tk = { recepcao: '', recepcaoUpa: '', gestora: '', gestoraUpa: '', social: '', medica: '', nir: '' };
  const id = { recepcao: '', medica: '', social: '', gestora: '', nir: '', ubs: '', ubs2: '', upa: '', poli: '' };
  let seq = 0;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const instante = (data: string, hora: string) => instanteLocal(data, hora, fuso).toISOString();
  const ddmm = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}`;

  beforeAll(async () => {
    mocks = await startMocks();
    t = await startTestApp('agendamentos', { MOCKS_URL: mocks.url, WHATSAPP_APP_SECRET: APP_SECRET });
    tk.recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    tk.recepcaoUpa = await t.login('recepcao', 'UPA 24h Norte', 'RECEPCAO');
    tk.gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    tk.gestoraUpa = await t.login('gestora', 'UPA 24h Norte', 'GESTOR');
    tk.social = await t.login('social', 'UBS Centro', 'SERVICO_SOCIAL');
    tk.medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    tk.nir = await t.login('nir', 'Policlínica Municipal', 'NIR');
    const tenants = t.app.get(TenantsService);
    tenant = await tenants.resolve(t.slug);
    db = await tenants.client(tenant.id);
    fuso = tenant.timeZone;
    hoje = localDateString(new Date(), fuso);
    const url = new URL(TEST_PG);
    url.pathname = `/${tenant.db.name}`;
    urlDoTenant = url.toString();
    const cpf = (k: string) => demoFixtures.STAFF.find((s) => s.key === k)!.cpf;
    for (const k of ['recepcao', 'medica', 'social', 'gestora', 'nir'] as const) id[k] = (await db.user.findUniqueOrThrow({ where: { cpf: cpf(k) } })).id;
    const unidade = async (nome: string) => (await db.unit.findFirstOrThrow({ where: { name: nome } })).id;
    id.ubs = await unidade('UBS Centro');
    id.ubs2 = await unidade('UBS Jardim das Flores');
    id.upa = await unidade('UPA 24h Norte');
    id.poli = await unidade('Policlínica Municipal');
  }, 120_000);
  // O dia de hoje de cada teste: a suíte inteira leva minutos e pode cruzar a meia-noite do fuso (a agenda criada com
  // a vigência no dia de ontem seria recusada com DIA_PASSADO).
  beforeEach(() => {
    hoje = localDateString(new Date(), fuso);
  });
  afterAll(async () => {
    await t?.close();
    await mocks?.close();
  });

  async function criarAgenda(a: {
    turnos: Turno[];
    profissionalId?: string;
    cbo?: string;
    nome?: string;
    horizonteDias?: number;
    encaixesPorDia?: number | null;
    orientacoes?: string | null;
    vigenciaDe?: string;
    vigenciaAte?: string | null;
    token?: string;
  }) {
    const r = await t
      .http()
      .post('/api/agenda/agendas')
      .set(auth(a.token ?? tk.gestora))
      .send({
        profissionalId: a.profissionalId ?? id.medica,
        cbo: a.cbo ?? '225125',
        nome: a.nome ?? `Agenda dos agendamentos ${++seq}`,
        horizonteDias: a.horizonteDias ?? 120,
        ...(a.encaixesPorDia !== undefined ? { encaixesPorDia: a.encaixesPorDia } : {}),
        ...(a.orientacoes ? { orientacoes: a.orientacoes } : {}),
        grade: { vigenciaDe: a.vigenciaDe ?? localDateString(new Date(), fuso), vigenciaAte: a.vigenciaAte ?? null, turnos: a.turnos },
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgenda;
  }

  let daUpa: DetalheAgenda | null = null;
  /** Uma agenda da UPA (a outra unidade dos testes de escopo). */
  async function agendaDaUpa() {
    daUpa ??= await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '12:00', 30)), nome: 'Clínica médica da UPA (agendamentos)', token: tk.gestoraUpa });
    return daUpa;
  }

  /** Profissional novo lotado na UBS com o CBO (para os filtros por especialidade e por profissional). */
  async function profissional(nome: string, cbo: string) {
    seq++;
    const r = await t
      .http()
      .post('/api/admin/users')
      .set(auth(tk.gestora))
      .send({ cpf: completeCpf(`4779${String(seq).padStart(5, '0')}`), name: nome, assignments: [{ unitId: id.ubs, role: 'MULTIPROFISSIONAL', cbo }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.user.id as string;
  }

  /** Pessoa sintética (CPF e CNS gerados com dígitos válidos). */
  async function pessoa(nome: string, extra: Record<string, unknown> = {}) {
    seq++;
    const cpf = completeCpf(`4772${String(seq).padStart(5, '0')}`);
    const cns = cnsFromBase(`2772${String(seq).padStart(7, '0')}`);
    const r = await t
      .http()
      .post('/api/patients')
      .set(auth(tk.recepcao))
      .send({ name: nome, birthDate: '1980-05-05', sex: 'F', cpf, cns, motherName: 'Mae Agendamento Teste', address: endereco, confirmNotDuplicate: true, ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { id: r.body.id as string, cpf, cns, nome };
  }

  async function pessoas(quantas: number, sobrenome: string) {
    const out: Awaited<ReturnType<typeof pessoa>>[] = [];
    for (let i = 0; i < quantas; i++) out.push(await pessoa(`${NOMES[i]} ${sobrenome} Teste`));
    return out;
  }

  type Marcacao = { tipo?: string; canal?: string; solicitanteId?: string; observacao?: string; listaEsperaId?: string; token?: string };
  const marcar = (agendaId: string, pacienteId: string, inicio: string, o: Marcacao = {}) =>
    t
      .http()
      .post('/api/agenda/agendamentos')
      .set(auth(o.token ?? tk.recepcao))
      .send({
        agendaId,
        pacienteId,
        inicio,
        tipo: o.tipo ?? 'PRIMEIRA_CONSULTA',
        ...(o.canal ? { canal: o.canal } : {}),
        ...(o.solicitanteId ? { solicitanteId: o.solicitanteId } : {}),
        ...(o.observacao !== undefined ? { observacao: o.observacao } : {}),
        ...(o.listaEsperaId ? { listaEsperaId: o.listaEsperaId } : {}),
      });

  async function marcado(agendaId: string, pacienteId: string, inicio: string, o: Marcacao = {}) {
    const r = await marcar(agendaId, pacienteId, inicio, o);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as DetalheAgendamento;
  }

  const acao = (agendamentoId: string, nome: string, corpo: object = {}, token = tk.recepcao) => t.http().post(`/api/agenda/agendamentos/${agendamentoId}/${nome}`).set(auth(token)).send(corpo);

  async function detalhe(agendamentoId: string, token = tk.recepcao) {
    const r = await t.http().get(`/api/agenda/agendamentos/${agendamentoId}`).set(auth(token));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as DetalheAgendamento;
  }

  const erro = (r: Resposta) => [r.status, r.body?.code];
  const caminhos = (r: Resposta) => ((r.body?.details ?? []) as { path: string }[]).map((x) => x.path);
  const auditou = (action: string, entityId: string) => db.auditEntry.count({ where: { action, entityId } });
  /** O histórico como a tela mostra: o que, por qual canal, quem, com que papel, de que unidade e o motivo. */
  const linhas = (eventos: EventoDoAgendamento[]) => eventos.map((e) => [e.tipo, e.canal, e.usuario?.nome ?? null, e.papel, e.unidade?.nome ?? null, e.motivo]);
  const situacaoDe = async (agendamentoId: string) => (await db.appointment.findUniqueOrThrow({ where: { id: agendamentoId }, select: { status: true } })).status;
  const statuses = (rs: Resposta[]) => rs.map((r) => r.status).sort((a, b) => a - b);
  /** O supertest só manda o pedido no then: aqui ele sai na hora (para os pedidos simultâneos). */
  const ir = (p: Pedido): Promise<Resposta> => p.then((r) => r);

  /** Troca o relógio da agenda (AgendasService.agora, o de todos os serviços da agenda) enquanto `fn` roda. */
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

  /** Espera até `quantos` pedidos da API estarem parados numa trava do banco do teste (pg_stat_activity); devolve quantos estão. */
  async function esperandoTrava(c: Client, quantos: number) {
    let n = 0;
    for (let i = 0; i < 500 && n < quantos; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const q = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`);
      n = q.rows[0]!.n;
    }
    return n;
  }

  /**
   * Concorrência de verdade: outra conexão trava a linha (FOR UPDATE), os pedidos saem e ficam esperando a trava
   * (contados em pg_stat_activity), e só então a trava sai. Cada pedido usa a sua conexão do pool da API. Juntos, quem
   * leva é o acaso; em ordem, cada pedido sai depois de o anterior estar esperando, e a fila da trava do Postgres deixa
   * passar primeiro o primeiro (para cobrir os dois lados da disputa).
   */
  async function comTrava(trava: { sql: string; params: unknown[] }, pedidos: (() => Pedido)[], o: { emOrdem?: boolean } = {}): Promise<Resposta[]> {
    const c = new Client({ connectionString: urlDoTenant });
    await c.connect();
    const enviados: Promise<Resposta>[] = [];
    try {
      await c.query('BEGIN');
      const travada = await c.query(trava.sql, trava.params);
      expect(travada.rowCount).toBe(1);
      let n = 0;
      if (o.emOrdem) {
        for (const [i, p] of pedidos.entries()) {
          enviados.push(ir(p()));
          n = await esperandoTrava(c, i + 1);
          if (n < i + 1) break;
        }
      } else {
        enviados.push(...pedidos.map((p) => ir(p())));
        n = await esperandoTrava(c, pedidos.length);
      }
      await c.query('COMMIT');
      const rs = await Promise.all(enviados);
      expect(n, `pedidos esperando a trava: ${JSON.stringify(rs.map((r) => [r.status, r.body?.code]))}`).toBeGreaterThanOrEqual(pedidos.length);
      return rs;
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      await c.end();
      await Promise.allSettled(enviados);
    }
  }
  const travaDoDia = (agendaId: string, data: string) => ({ sql: 'SELECT 1 FROM schedule_days WHERE schedule_id = $1::uuid AND date = $2::date FOR UPDATE', params: [agendaId, data] });
  const travaDoAgendamento = (agendamentoId: string) => ({ sql: 'SELECT 1 FROM appointments WHERE id = $1::uuid FOR UPDATE', params: [agendamentoId] });
  const travaDaPessoa = (pacienteId: string) => ({ sql: 'SELECT 1 FROM patients WHERE id = $1::uuid FOR UPDATE', params: [pacienteId] });

  it('os controladores implementam exatamente as rotas de ROTAS_AGENDA da etapa, com as permissões e o status', () => {
    const chave = (r: { metodo: string; caminho: string }) => `${r.metodo} ${r.caminho}`;
    const contrato = ROTAS_AGENDA.filter((r) => r.etapa === 'AGENDAMENTOS')
      .map((r) => ({ metodo: r.metodo, caminho: r.caminho, permissoes: [...r.permissoes].sort(), status: r.status }))
      .sort((a, b) => chave(a).localeCompare(chave(b)));
    expect(contrato).toHaveLength(22);
    // As duas de /regulacao ficam no controlador da regulação (a marcação regulada).
    const daRegulacao = new Set(contrato.filter((r) => r.caminho.startsWith('/regulacao/')).map(chave));
    expect(daRegulacao.size).toBe(2);
    const declaradas = [...rotasDoControlador(AgendamentosController), ...rotasDoControlador(RegulationController).filter((r) => daRegulacao.has(chave(r)))].sort((a, b) => chave(a).localeCompare(chave(b)));
    expect(declaradas).toEqual(contrato);
  });

  it('cada rota, com cada papel: sem sessão 401, sem a permissão 403, com a permissão passa da guarda', async () => {
    // O que o desenho decidiu (seção 9): marcam a recepção e o serviço social; encaixam a recepção e o gestor.
    const com = (p: Permission) => ROLES.filter((papel) => roleHasPermission(papel, p));
    expect(com('agenda.marcar')).toEqual(['RECEPCAO', 'SERVICO_SOCIAL']);
    expect(com('agenda.encaixar')).toEqual(['RECEPCAO', 'GESTOR']);
    expect(com('agenda.gerir')).toEqual(['GESTOR']);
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
      ['ACADEMICO', 'academica', 'UBS Centro'],
    ];
    expect(acessos.map(([papel]) => papel).sort()).toEqual([...ROLES].sort());
    const tokens: string[] = [];
    for (const [papel, chave, unidade] of acessos) tokens.push(await t.login(chave, unidade, papel));
    const qualquer = '00000000-0000-4000-8000-000000000000';
    for (const r of ROTAS_AGENDA.filter((x) => x.etapa === 'AGENDAMENTOS')) {
      const caminho = `/api${r.caminho.replace(':pacienteId', qualquer).replace(':id', qualquer)}`;
      const pedir = (token?: string) => {
        const req = t.http()[r.metodo.toLowerCase() as 'get' | 'post' | 'patch'](caminho);
        if (token) req.set(auth(token));
        // O corpo vazio para na validação (400) e o id que não existe dá 404 quando a guarda deixa passar: nada se grava.
        return r.metodo === 'GET' ? req : req.send({});
      };
      expect((await pedir()).status, `${r.metodo} ${r.caminho} sem sessão`).toBe(401);
      for (const [i, [papel]] of acessos.entries()) {
        const status = (await pedir(tokens[i])).status;
        if (r.permissoes.some((p) => roleHasPermission(papel, p))) expect([401, 403], `${r.metodo} ${r.caminho} com ${papel}`).not.toContain(status);
        else expect(status, `${r.metodo} ${r.caminho} com ${papel}`).toBe(403);
      }
    }
  }, 180_000);

  it('marca na vaga com a unidade solicitante, o canal, a observação e quem marcou; as recusas não gravam nada', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), horizonteDias: 30 });
    const d = diaLivre(somarDias(hoje, 2));
    const p = await pessoa('Marta Marcada Teste', { phone: '(63) 98877-0101', landlinePhone: '(63) 3312-0101', messagePhone: '(63) 98877-0101' });
    const g = await marcado(ag.id, p.id, instante(d, '08:00'), { tipo: 'RETORNO', canal: 'TELEFONE', solicitanteId: id.ubs2, observacao: '  Trazer a carteirinha  ' });
    expect(g).toMatchObject({
      situacao: 'AGENDADO',
      data: d,
      inicio: instante(d, '08:00'),
      fim: instante(d, '08:30'),
      rotulo: '08:00',
      posicao: 1,
      ficha: null,
      canal: 'TELEFONE',
      encaixe: false,
      tipo: { codigo: 'RETORNO', rotulo: 'Retorno' },
      agenda: { id: ag.id, codigo: ag.codigo },
      unidade: { id: id.ubs, nome: 'UBS Centro' },
      solicitante: { id: id.ubs2, nome: 'UBS Jardim das Flores' },
      profissional: { id: id.medica, nome: 'Carla Menezes Médica', ativo: true },
      cbo: '225125',
      observacao: 'Trazer a carteirinha',
      marcadoPor: { id: id.recepcao, nome: 'Ana Paula Recepção' },
      paciente: { id: p.id, nome: 'Marta Marcada Teste', nomeCivil: 'Marta Marcada Teste', cns: p.cns, telefones: ['63988770101', '6333120101'] },
      acoes: { confirmar: true, cancelar: true, falta: false, desfazerFalta: false, chegada: false, remarcar: true },
    });
    expect(JSON.stringify(g)).not.toContain(p.cpf);
    expect(g.eventos).toHaveLength(1);
    expect(g.eventos[0]).toMatchObject({
      tipo: 'MARCADO',
      canal: 'TELEFONE',
      usuario: { id: id.recepcao },
      papel: 'RECEPCAO',
      unidade: { id: id.ubs },
      motivo: null,
      dados: { inicio: instante(d, '08:00'), posicao: 1, ficha: null, solicitanteId: id.ubs2, listaEsperaId: null, remarcacaoDe: null },
    });
    expect(await auditou('agenda.marcar', g.id)).toBe(1);
    expect(await db.appointment.findUniqueOrThrow({ where: { id: g.id }, select: { requestingUnitId: true, createdBy: true, channel: true } })).toEqual({
      requestingUnitId: id.ubs2,
      createdBy: id.recepcao,
      channel: 'TELEFONE',
    });
    // Sem solicitante nem canal: a unidade da sessão e a recepção.
    const p2 = await pessoa('Nadia Padrao Teste');
    expect(await marcado(ag.id, p2.id, instante(d, '08:30'))).toMatchObject({ solicitante: { id: id.ubs }, canal: 'RECEPCAO', tipo: { codigo: 'PRIMEIRA_CONSULTA' }, observacao: null });

    // As recusas, cada uma com o seu código; nenhuma grava.
    const p3 = await pessoa('Olga Recusada Teste');
    const ocupada = await marcar(ag.id, p3.id, instante(d, '08:00'));
    expect([...erro(ocupada), ocupada.body.message]).toEqual([409, 'VAGA_OCUPADA', 'Horário sem vaga: escolha outro']);
    expect(erro(await marcar(ag.id, p.id, instante(d, '09:00')))).toEqual([409, 'PACIENTE_JA_MARCADO_NO_DIA']);
    expect(erro(await marcar(ag.id, p3.id, instante(d, '08:15')))).toEqual([422, 'FORA_DA_GRADE']);
    expect(erro(await marcar(ag.id, p3.id, instante(somarDias(hoje, -1), '08:00')))).toEqual([422, 'DIA_PASSADO']);
    expect(erro(await marcar(ag.id, p3.id, instante(somarDias(hoje, 45), '08:00')))).toEqual([422, 'FORA_DO_HORIZONTE']);
    const canal = await marcar(ag.id, p3.id, instante(d, '09:00'), { canal: 'APLICATIVO' });
    expect([canal.status, caminhos(canal)]).toEqual([400, ['canal']]);
    const tipo = await marcar(ag.id, p3.id, instante(d, '09:00'), { tipo: 'NAO_EXISTE' });
    expect([tipo.status, tipo.body.details]).toEqual([400, [{ path: 'tipo', message: 'Tipo de vaga inexistente' }]]);
    expect(erro(await marcar(ag.id, randomUUID(), instante(d, '09:00')))).toEqual([404, 'NAO_ENCONTRADO']);
    expect((await marcar(ag.id, p3.id, instante(d, '09:00'), { token: tk.medica })).status).toBe(403);
    expect(await db.appointment.count({ where: { patientId: p3.id } })).toBe(0);
  });

  it('concorrência na marcação (conexões separadas): a mesma vaga, a última da cota, as fichas e cinco pedidos juntos', async () => {
    const ag = await criarAgenda({
      turnos: todoDia(
        (x) =>
          turnoHM(x, '08:00', '09:00', 30, {
            cotas: [
              { tipo: 'PRIMEIRA_CONSULTA', cota: 1 },
              { tipo: 'RETORNO', cota: null },
            ],
          }),
        (x) => turnoFichas(x, '13:00', '15:00', 3),
      ),
      nome: 'Agenda da concorrência',
    });
    const d1 = diaLivre(somarDias(hoje, 3));
    const d2 = diaLivre(somarDias(d1, 1));
    const ps = await pessoas(12, 'Concorrente');

    // A mesma vaga: um leva, o outro recebe 409 VAGA_OCUPADA, e só um agendamento fica na vaga.
    const mesma = await comTrava(travaDoDia(ag.id, d1), [() => marcar(ag.id, ps[0]!.id, instante(d1, '08:00'), { tipo: 'RETORNO' }), () => marcar(ag.id, ps[1]!.id, instante(d1, '08:00'), { tipo: 'RETORNO' })]);
    expect(statuses(mesma)).toEqual([201, 409]);
    expect(mesma.find((r) => r.status === 409)!.body).toMatchObject({ code: 'VAGA_OCUPADA', message: 'Horário sem vaga: escolha outro' });
    expect(await db.appointment.count({ where: { scheduleId: ag.id, startsAt: new Date(instante(d1, '08:00')) } })).toBe(1);

    // A última vaga da cota (primeira consulta: 1 no turno), pedida em horários diferentes: um leva, o outro 409 COTA_ESGOTADA.
    const cota = await comTrava(travaDoDia(ag.id, d2), [() => marcar(ag.id, ps[2]!.id, instante(d2, '08:00')), () => marcar(ag.id, ps[3]!.id, instante(d2, '08:30'))]);
    expect(statuses(cota)).toEqual([201, 409]);
    expect(cota.find((r) => r.status === 409)!.body.code).toBe('COTA_ESGOTADA');
    expect(await db.appointment.count({ where: { scheduleId: ag.id, date: new Date(`${d2}T00:00:00Z`), kind: 'PRIMEIRA_CONSULTA' } })).toBe(1);

    // Ordem de chegada: três juntos no mesmo turno levam fichas seguidas, sem 409.
    const fichas = await comTrava(
      travaDoDia(ag.id, d2),
      [4, 5, 6].map((i) => () => marcar(ag.id, ps[i]!.id, instante(d2, '13:00'), { tipo: 'RETORNO' })),
    );
    expect(fichas.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(fichas.map((r) => r.body.ficha as number).sort()).toEqual([1, 2, 3]);

    // Cinco ao mesmo tempo, sem trava de fora: a trava do dia faz um esperar o outro; um leva.
    const cinco = await Promise.all([7, 8, 9, 10, 11].map((i) => ir(marcar(ag.id, ps[i]!.id, instante(d1, '08:30'), { tipo: 'RETORNO' }))));
    expect(statuses(cinco)).toEqual([201, 409, 409, 409, 409]);
    expect(cinco.filter((r) => r.status === 409).every((r) => r.body.code === 'VAGA_OCUPADA')).toBe(true);
    expect(await db.appointment.count({ where: { scheduleId: ag.id, startsAt: new Date(instante(d1, '08:30')) } })).toBe(1);
  }, 120_000);

  it('concorrência nas ações: duas remarcações juntas; remarcar e cancelar, o lote e a marcação, o cancelamento em lote e a remarcação, nas duas ordens', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '12:00', 30)), nome: 'Agenda das ações simultâneas' });
    const d = diaLivre(somarDias(hoje, 4));
    const e = diaLivre(somarDias(d, 1));
    const dr = diaLivre(somarDias(e, 1));
    const ps = await pessoas(9, 'Simultanea');
    const horas = ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00'];
    const gs: DetalheAgendamento[] = [];
    for (const [i, h] of horas.entries()) gs.push(await marcado(ag.id, ps[i]!.id, instante(d, h)));
    const remarcar = (agendamentoId: string, hora: string) => () => acao(agendamentoId, 'remarcar', { inicio: instante(dr, hora), motivo: 'Pessoa pediu outro horário', canal: 'TELEFONE' });
    const cancelar = (agendamentoId: string) => () => acao(agendamentoId, 'cancelar', { motivo: 'Pessoa desistiu da consulta', canal: 'TELEFONE' });
    const filhos = (agendamentoId: string) => db.appointment.count({ where: { rescheduledFromId: agendamentoId } });

    // Duas remarcações do mesmo agendamento ao mesmo tempo: uma passa, a outra recebe 409 JA_REMARCADO (um agendamento novo só).
    const duas = await comTrava(travaDoAgendamento(gs[0]!.id), [remarcar(gs[0]!.id, '08:00'), remarcar(gs[0]!.id, '08:30')]);
    expect(statuses(duas)).toEqual([201, 409]);
    expect(duas.find((r) => r.status === 409)!.body.code).toBe('JA_REMARCADO');
    expect([await filhos(gs[0]!.id), await situacaoDe(gs[0]!.id)]).toEqual([1, 'REMARCADO']);

    // Remarcar e cancelar: quem chega depois vê a situação que o primeiro deixou (409 SITUACAO_NAO_PERMITE, com ela na mensagem).
    const [rem1, can1] = await comTrava(travaDoAgendamento(gs[1]!.id), [remarcar(gs[1]!.id, '09:00'), cancelar(gs[1]!.id)], { emOrdem: true });
    expect([rem1!.status, ...erro(can1!)]).toEqual([201, 409, 'SITUACAO_NAO_PERMITE']);
    expect(can1!.body.message).toContain('(agendamento remarcado)');
    expect([await filhos(gs[1]!.id), await situacaoDe(gs[1]!.id)]).toEqual([1, 'REMARCADO']);
    const [can2, rem2] = await comTrava(travaDoAgendamento(gs[2]!.id), [cancelar(gs[2]!.id), remarcar(gs[2]!.id, '09:30')], { emOrdem: true });
    expect([can2!.status, ...erro(rem2!)]).toEqual([200, 409, 'SITUACAO_NAO_PERMITE']);
    expect(rem2!.body.message).toContain('(agendamento cancelado)');
    expect([await filhos(gs[2]!.id), await situacaoDe(gs[2]!.id)]).toEqual([0, 'CANCELADO']);

    // O remanejamento em lote e a marcação disputando a única vaga da agenda destino.
    const destino = async (n: number) => criarAgenda({ turnos: todoDia((x) => turnoHM(x, '10:00', '10:30', 30)), vigenciaDe: e, vigenciaAte: e, nome: `Destino do lote simultâneo ${n}` });
    const remanejar = (agendamentoId: string, agendaId: string) => () =>
      t
        .http()
        .post('/api/agenda/lotes/remanejar')
        .set(auth(tk.gestora))
        .send({ agendamentos: [agendamentoId], destino: { agendaId }, motivo: 'Médica afastada', canal: 'TELEFONE' });
    const ativosNo = (agendaId: string) => db.appointment.count({ where: { scheduleId: agendaId, status: { in: ['AGENDADO', 'CONFIRMADO'] } } });
    const destino1 = await destino(1);
    const [lote1, marcacao1] = await comTrava(travaDoDia(destino1.id, e), [remanejar(gs[3]!.id, destino1.id), () => marcar(destino1.id, ps[7]!.id, instante(e, '10:00'))], { emOrdem: true });
    expect(lote1!.status, JSON.stringify(lote1!.body)).toBe(200);
    expect((lote1!.body as ResultadoLote).feitos).toEqual([{ id: gs[3]!.id, novoId: expect.any(String), inicio: instante(e, '10:00') }]);
    expect(erro(marcacao1!)).toEqual([409, 'VAGA_OCUPADA']);
    expect([await situacaoDe(gs[3]!.id), await ativosNo(destino1.id)]).toEqual(['REMARCADO', 1]);
    const destino2 = await destino(2);
    const [marcacao2, lote2] = await comTrava(travaDoDia(destino2.id, e), [() => marcar(destino2.id, ps[8]!.id, instante(e, '10:00')), remanejar(gs[4]!.id, destino2.id)], {
      emOrdem: true,
    });
    expect(marcacao2!.status, JSON.stringify(marcacao2!.body)).toBe(201);
    expect(lote2!.status, JSON.stringify(lote2!.body)).toBe(200);
    expect(lote2!.body).toMatchObject({ feitos: [], recusados: [{ id: gs[4]!.id, codigo: 'AGENDA_SEM_VAGAS', mensagem: expect.stringContaining('Sem vaga livre na agenda destino') }] });
    expect([await situacaoDe(gs[4]!.id), await filhos(gs[4]!.id), await ativosNo(destino2.id)]).toEqual(['AGENDADO', 0, 1]);

    // O cancelamento em lote e a remarcação do mesmo agendamento.
    const cancelarLote = (agendamentoId: string) => () =>
      t
        .http()
        .post('/api/agenda/lotes/cancelar')
        .set(auth(tk.gestora))
        .send({ agendamentos: [agendamentoId], motivo: 'Médica afastada', canal: 'TELEFONE' });
    const [lc1, rm1] = await comTrava(travaDoAgendamento(gs[5]!.id), [cancelarLote(gs[5]!.id), remarcar(gs[5]!.id, '10:00')], { emOrdem: true });
    expect([lc1!.status, lc1!.body.feitos, lc1!.body.recusados]).toEqual([200, [{ id: gs[5]!.id, novoId: null, inicio: null }], []]);
    expect(erro(rm1!)).toEqual([409, 'SITUACAO_NAO_PERMITE']);
    expect([await situacaoDe(gs[5]!.id), await filhos(gs[5]!.id)]).toEqual(['CANCELADO', 0]);
    const [rm2, lc2] = await comTrava(travaDoAgendamento(gs[6]!.id), [remarcar(gs[6]!.id, '10:30'), cancelarLote(gs[6]!.id)], { emOrdem: true });
    expect(rm2!.status, JSON.stringify(rm2!.body)).toBe(201);
    expect([lc2!.status, lc2!.body.feitos, lc2!.body.recusados]).toEqual([200, [], [{ id: gs[6]!.id, codigo: 'SITUACAO_NAO_PERMITE', mensagem: expect.stringContaining('(agendamento remarcado)') }]]);
    expect([await situacaoDe(gs[6]!.id), await filhos(gs[6]!.id)]).toEqual(['REMARCADO', 1]);
  }, 120_000);

  it('concorrência com a grade: a marcação, o encaixe e a tarefa agenda que esperaram a linha do dia releem a grade que a versão nova e o encerramento gravaram', async () => {
    // Seção 4, passo 4: as versões e o encerramento se leem depois da trava do dia. Cada caso compara com o mesmo pedido
    // feito depois, sem a disputa (o controle).
    const umPorHorario = (vagasPorHorario: number) => todoDia((x) => turnoHM(x, '08:00', '10:00', 30, { vagasPorHorario }));
    const linhaDoDia = async (agendaId: string, data: string) =>
      (
        await db.$queryRaw<{ versao: string | null; capacidade: number; oferecidas: number }[]>`
          SELECT version_id::text AS versao, capacity AS capacidade, offered AS oferecidas FROM schedule_days WHERE schedule_id = ${agendaId}::uuid AND date = ${data}::date`
      )[0]!;
    const ativos = (agendaId: string, where: object) => db.appointment.count({ where: { scheduleId: agendaId, status: { in: ['AGENDADO', 'CONFIRMADO'] }, ...where } });
    const novaVersao = (agendaId: string, de: string) => () =>
      t
        .http()
        .post(`/api/agenda/agendas/${agendaId}/versoes`)
        .set(auth(tk.gestora))
        .send({ vigenciaDe: de, vigenciaAte: null, motivo: 'Uma vaga por horário', turnos: umPorHorario(1) });
    const encerrar = (agendaId: string, de: string) => () => t.http().post(`/api/agenda/agendas/${agendaId}/encerrar`).set(auth(tk.gestora)).send({ motivo: 'Profissional sai da unidade', aPartirDe: de });
    const encaixar = (agendaId: string, pacienteId: string, data: string, hora: string) => () =>
      t.http().post('/api/agenda/encaixes').set(auth(tk.recepcao)).send({ agendaId, pacienteId, data, hora, tipo: 'PRIMEIRA_CONSULTA', motivo: 'Encaixe pedido pela médica' });
    const ps = await pessoas(10, 'Grade Relida');

    // A versão nova (2 → 1 por horário) grava enquanto a marcação espera: a marcação vê a versão nova (o horário já tem
    // a primeira) e a linha do dia fica com a versão em vigor (4 vagas: 08:00 a 10:00, de 30 em 30, 1 por horário).
    const d1 = diaLivre(somarDias(hoje, 3));
    const ag1 = await criarAgenda({ turnos: umPorHorario(2), nome: 'Agenda da versão durante a marcação' });
    await marcado(ag1.id, ps[0]!.id, instante(d1, '08:00'));
    const [versao, marcacao] = await comTrava(travaDoDia(ag1.id, d1), [novaVersao(ag1.id, d1), () => marcar(ag1.id, ps[1]!.id, instante(d1, '08:00'))], { emOrdem: true });
    expect(versao!.status, JSON.stringify(versao!.body)).toBe(201);
    const controle1 = await marcar(ag1.id, ps[2]!.id, instante(d1, '08:00'));
    expect([erro(marcacao!), erro(controle1)]).toEqual([
      [409, 'VAGA_OCUPADA'],
      [409, 'VAGA_OCUPADA'],
    ]);
    expect(await ativos(ag1.id, { startsAt: new Date(instante(d1, '08:00')) })).toBe(1);
    const linha1 = await linhaDoDia(ag1.id, d1);
    expect({ ...linha1, versao: linha1.versao === versao!.body.versao.id }).toEqual({ versao: true, capacidade: 4, oferecidas: 4 });

    // O encerramento a partir de um dia futuro grava enquanto a marcação e o encaixe esperam: os dois veem o dia sem grade.
    const d2 = diaLivre(somarDias(hoje, 4));
    const ag2 = await criarAgenda({ turnos: umPorHorario(1), nome: 'Agenda do encerramento durante a marcação' });
    await marcado(ag2.id, ps[3]!.id, instante(d2, '09:00'));
    const [encerrou, marcacao2, encaixe2] = await comTrava(travaDoDia(ag2.id, d2), [encerrar(ag2.id, d2), () => marcar(ag2.id, ps[4]!.id, instante(d2, '08:00')), encaixar(ag2.id, ps[5]!.id, d2, '08:30')], {
      emOrdem: true,
    });
    expect(encerrou!.status, JSON.stringify(encerrou!.body)).toBe(200);
    const controle2 = await marcar(ag2.id, ps[6]!.id, instante(d2, '08:30'));
    const controleEncaixe2 = await encaixar(ag2.id, ps[7]!.id, d2, '09:30')();
    expect(erro(controle2)).toEqual([422, 'FORA_DA_GRADE']);
    expect([erro(marcacao2!), erro(encaixe2!)]).toEqual([erro(controle2), erro(controleEncaixe2)]);
    expect(controleEncaixe2.status).toBeGreaterThanOrEqual(400);
    // Só a marcação de antes do encerramento (afetada) fica no dia, e a linha do dia fica sem grade.
    expect(await ativos(ag2.id, { date: new Date(`${d2}T00:00:00Z`) })).toBe(1);
    expect(await linhaDoDia(ag2.id, d2)).toEqual({ versao: null, capacidade: 0, oferecidas: 0 });

    // A tarefa agenda que leu a grade antes da versão nova e esperou a linha do dia não volta os totais da grade velha.
    const d3 = diaLivre(somarDias(hoje, 6));
    const ag3 = await criarAgenda({ turnos: umPorHorario(2), nome: 'Agenda da versão durante a tarefa' });
    await marcado(ag3.id, ps[8]!.id, instante(d3, '08:00'));
    const c = new Client({ connectionString: urlDoTenant });
    await c.connect();
    let versao3: Promise<Resposta> | null = null;
    let tarefa: Promise<unknown> | null = null;
    try {
      await c.query('BEGIN');
      await c.query(travaDoDia(ag3.id, d3).sql, travaDoDia(ag3.id, d3).params);
      versao3 = ir(novaVersao(ag3.id, d3)());
      expect(await esperandoTrava(c, 1)).toBeGreaterThanOrEqual(1);
      tarefa = t.app.get(AgendaJobs).tarefa({ tenant, db });
      expect(await esperandoTrava(c, 2)).toBeGreaterThanOrEqual(2);
      await c.query('COMMIT');
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      await c.end();
    }
    const rv = await versao3!;
    expect(rv.status, JSON.stringify(rv.body)).toBe(201);
    expect(await tarefa!).toMatchObject({ falhas: 0 });
    const linha3 = await linhaDoDia(ag3.id, d3);
    expect({ ...linha3, versao: linha3.versao === rv.body.versao.id }).toEqual({ versao: true, capacidade: 4, oferecidas: 4 });
  }, 120_000);

  it('concorrência com a pessoa: a marcação e o registro do óbito, a marcação e a unificação, nas duas ordens', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Agenda do óbito e da unificação' });
    const d = diaLivre(somarDias(hoje, 5));
    const obito = (pacienteId: string) => () => t.http().post(`/api/patients/${pacienteId}/obito`).set(auth(tk.recepcao)).send({ data: hoje, fonte: 'FAMILIA' });
    const unificar = (fica: string, sai: string) => () => t.http().post(`/api/patients/${fica}/merge`).set(auth(tk.recepcao)).send({ duplicateId: sai });
    const ativosDe = (pacienteId: string) => db.appointment.count({ where: { patientId: pacienteId, status: { in: ['AGENDADO', 'CONFIRMADO'] } } });

    // A marcação travou a pessoa antes: o óbito, que esperou, cancela o agendamento (canal SISTEMA, quem registrou), e o
    // histórico mostra o cancelamento depois da marcação.
    const antes = await pessoa('Valeria Obito Teste');
    const [m1, o1] = await comTrava(travaDaPessoa(antes.id), [() => marcar(ag.id, antes.id, instante(d, '08:00')), obito(antes.id)], { emOrdem: true });
    expect([m1!.status, o1!.status, o1!.body.agendamentosCancelados]).toEqual([201, 201, 1]);
    const g = await detalhe(m1!.body.id);
    expect(g).toMatchObject({ situacao: 'CANCELADO', canalCancelamento: 'SISTEMA', motivoCancelamento: 'Óbito registrado no cadastro', canceladoPor: { id: id.recepcao } });
    expect(linhas(g.eventos)).toEqual([
      ['MARCADO', 'RECEPCAO', 'Ana Paula Recepção', 'RECEPCAO', 'UBS Centro', null],
      ['CANCELADO', 'SISTEMA', 'Ana Paula Recepção', 'RECEPCAO', 'UBS Centro', 'Óbito registrado no cadastro'],
    ]);
    expect(g.eventos[1]!.dados).toMatchObject({ obito: true });
    // O óbito travou a pessoa antes: a marcação, que esperou, relê e recusa.
    const depois = await pessoa('Vitoria Obito Teste');
    const [o2, m2] = await comTrava(travaDaPessoa(depois.id), [obito(depois.id), () => marcar(ag.id, depois.id, instante(d, '08:30'))], { emOrdem: true });
    expect([o2!.status, o2!.body.agendamentosCancelados, ...erro(m2!)]).toEqual([201, 0, 422, 'PACIENTE_FALECIDO']);
    expect(m2!.body.message).toContain(`em ${hoje.split('-').reverse().join('/')}`);
    expect([await ativosDe(antes.id), await ativosDe(depois.id)]).toEqual([0, 0]);
    expect(erro(await marcar(ag.id, antes.id, instante(d, '09:00')))).toEqual([422, 'PACIENTE_FALECIDO']);

    // A marcação travou o cadastro duplicado antes: a unificação, que esperou, leva o agendamento para o cadastro que fica.
    const fica1 = await pessoa('Ursula Fica Teste');
    const sai1 = await pessoa('Ursula Sai Teste');
    const [mm1, un1] = await comTrava(travaDaPessoa(sai1.id), [() => marcar(ag.id, sai1.id, instante(d, '09:00')), unificar(fica1.id, sai1.id)], { emOrdem: true });
    expect([mm1!.status, un1!.status]).toEqual([201, 201]);
    expect((await db.appointment.findUniqueOrThrow({ where: { id: mm1!.body.id } })).patientId).toBe(fica1.id);
    // A unificação travou antes: a marcação no duplicado, que esperou, recebe 409 com o cadastro que ficou.
    const fica2 = await pessoa('Yolanda Fica Teste');
    const sai2 = await pessoa('Yolanda Sai Teste');
    const [un2, mm2] = await comTrava(travaDaPessoa(sai2.id), [unificar(fica2.id, sai2.id), () => marcar(ag.id, sai2.id, instante(d, '09:30'))], { emOrdem: true });
    expect(un2!.status, JSON.stringify(un2!.body)).toBe(201);
    expect([...erro(mm2!), mm2!.body.details]).toEqual([409, 'PACIENTE_UNIFICADO', { mergedIntoId: fica2.id }]);
    expect([await db.appointment.count({ where: { patientId: sai1.id } }), await db.appointment.count({ where: { patientId: sai2.id } })]).toEqual([0, 0]);
    const depoisSai = await marcar(ag.id, sai1.id, instante(d, '08:30'));
    expect([...erro(depoisSai), depoisSai.body.details]).toEqual([409, 'PACIENTE_UNIFICADO', { mergedIntoId: fica1.id }]);
  }, 120_000);

  it('escopo da unidade: o agendamento e a agenda de outra unidade respondem 404 em todas as rotas', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Agenda do escopo' });
    const d = diaLivre(somarDias(hoje, 6));
    const p = await pessoa('Ubirajara Escopo Teste');
    const p2 = await pessoa('Ubiratan Escopo Teste');
    const g = await marcado(ag.id, p.id, instante(d, '08:00'));
    const outra = tk.recepcaoUpa;
    const naoAchou = async (pedido: Pedido, rotulo: string) => expect(erro(await pedido), rotulo).toEqual([404, 'NAO_ENCONTRADO']);
    await naoAchou(t.http().get(`/api/agenda/agendamentos/${g.id}`).set(auth(outra)), 'detalhe');
    await naoAchou(t.http().get(`/api/agenda/agendamentos/${g.id}/historico`).set(auth(outra)), 'histórico');
    await naoAchou(t.http().get(`/api/agenda/agendamentos/${g.id}/comprovante`).set(auth(outra)), 'comprovante');
    await naoAchou(t.http().get(`/api/agenda/agendamentos/${g.id}/comprovante?formato=pdf`).set(auth(outra)), 'comprovante em PDF');
    await naoAchou(acao(g.id, 'confirmar', {}, outra), 'confirmar');
    await naoAchou(acao(g.id, 'cancelar', { motivo: 'Teste de escopo', canal: 'RECEPCAO' }, outra), 'cancelar');
    await naoAchou(acao(g.id, 'falta', {}, outra), 'falta');
    await naoAchou(acao(g.id, 'desfazer-falta', { motivo: 'Teste de escopo' }, outra), 'desfazer a falta');
    await naoAchou(acao(g.id, 'chegada', {}, outra), 'chegada');
    await naoAchou(acao(g.id, 'remarcar', { inicio: instante(d, '09:00'), motivo: 'Teste de escopo', canal: 'RECEPCAO' }, outra), 'remarcar');
    await naoAchou(marcar(ag.id, p2.id, instante(d, '09:00'), { token: outra }), 'marcar');
    await naoAchou(t.http().post('/api/agenda/encaixes').set(auth(outra)).send({ agendaId: ag.id, pacienteId: p2.id, data: d, tipo: 'PRIMEIRA_CONSULTA', motivo: 'Teste de escopo' }), 'encaixe');
    await naoAchou(t.http().post('/api/agenda/faltas').set(auth(outra)).send({ data: hoje, agendaId: ag.id }), 'baixa de faltas');
    await naoAchou(
      t
        .http()
        .post('/api/agenda/lotes/remanejar')
        .set(auth(outra))
        .send({ agendamentos: [g.id], destino: { agendaId: ag.id }, motivo: 'Teste de escopo', canal: 'RECEPCAO' }),
      'remanejar para a agenda de outra unidade',
    );
    // O cancelamento em lote recusa o de outra unidade como não encontrado, sem parar o lote.
    const lc = await t
      .http()
      .post('/api/agenda/lotes/cancelar')
      .set(auth(outra))
      .send({ agendamentos: [g.id], motivo: 'Teste de escopo', canal: 'RECEPCAO' });
    expect(lc.status).toBe(200);
    expect(lc.body).toMatchObject({ feitos: [], avisos: [], recusados: [{ id: g.id, codigo: 'NAO_ENCONTRADO', mensagem: 'Agendamento não encontrado(a)' }] });
    const lista = (await t.http().get(`/api/agenda/agendamentos?data=${d}`).set(auth(outra)).expect(200)).body as ListaAgendamentos;
    expect(lista.itens.map((i) => i.id)).not.toContain(g.id);
    expect((await t.http().get(`/api/agenda/pacientes/${p.id}/agendamentos`).set(auth(outra)).expect(200)).body).toEqual({ proximos: [], anteriores: [], faltasUltimos12Meses: 0 });
    // A UBS não remarca para a agenda da UPA nem marca nela.
    const upa = await agendaDaUpa();
    await naoAchou(acao(g.id, 'remarcar', { agendaId: upa.id, inicio: instante(d, '09:00'), motivo: 'Teste de escopo', canal: 'RECEPCAO' }), 'remarcar para outra unidade');
    await naoAchou(marcar(upa.id, p2.id, instante(d, '09:00')), 'marcar na agenda de outra unidade');
    const depois = await detalhe(g.id);
    expect([depois.situacao, depois.eventos.map((e) => e.tipo)]).toEqual(['AGENDADO', ['MARCADO']]);
    expect(await db.appointment.count({ where: { patientId: p2.id } })).toBe(0);
  });

  it('motivo e canal obrigatórios onde o contrato pede; o banco também recusa o evento da equipe sem motivo', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Agenda dos motivos' });
    const d = diaLivre(somarDias(hoje, 7));
    const p = await pessoa('Mirela Motivo Teste');
    const g = await marcado(ag.id, p.id, instante(d, '08:00'));
    const invalido = async (pedido: Pedido) => {
      const r = await pedido;
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      return caminhos(r);
    };
    expect(await invalido(acao(g.id, 'cancelar', { canal: 'RECEPCAO' }))).toEqual(['motivo']);
    expect(await invalido(acao(g.id, 'cancelar', { motivo: 'ok', canal: 'RECEPCAO' }))).toEqual(['motivo']);
    expect(await invalido(acao(g.id, 'cancelar', { motivo: '    ', canal: 'RECEPCAO' }))).toEqual(['motivo']);
    expect(await invalido(acao(g.id, 'cancelar', { motivo: 'Pessoa desistiu' }))).toEqual(['canal']);
    expect(await invalido(acao(g.id, 'cancelar', { motivo: 'Pessoa desistiu', canal: 'APLICATIVO' }))).toEqual(['canal']);
    expect(await invalido(acao(g.id, 'remarcar', { inicio: instante(d, '09:00'), canal: 'RECEPCAO' }))).toEqual(['motivo']);
    expect(await invalido(acao(g.id, 'remarcar', { inicio: instante(d, '09:00'), motivo: 'Pessoa pediu outro horário' }))).toEqual(['canal']);
    expect(await invalido(acao(g.id, 'desfazer-falta', {}))).toEqual(['motivo']);
    expect(await invalido(t.http().post('/api/agenda/encaixes').set(auth(tk.recepcao)).send({ agendaId: ag.id, pacienteId: p.id, data: d, tipo: 'RETORNO' }))).toEqual(['motivo']);
    expect(
      await invalido(
        t
          .http()
          .post('/api/agenda/lotes/remanejar')
          .set(auth(tk.gestora))
          .send({ agendamentos: [g.id], destino: { agendaId: ag.id }, canal: 'RECEPCAO' }),
      ),
    ).toEqual(['motivo']);
    expect(
      await invalido(
        t
          .http()
          .post('/api/agenda/lotes/cancelar')
          .set(auth(tk.gestora))
          .send({ agendamentos: [g.id], motivo: 'Unidade fechada' }),
      ),
    ).toEqual(['canal']);
    const depois = await detalhe(g.id);
    expect([depois.situacao, depois.eventos.map((e) => e.tipo)]).toEqual(['AGENDADO', ['MARCADO']]);

    // O CHECK appointment_events_motivo: o evento da equipe sem motivo não entra; o do cidadão ou do sistema (sem usuário) entra.
    const c = new Client({ connectionString: urlDoTenant });
    await c.connect();
    try {
      await c.query('BEGIN');
      const semMotivo = await c
        .query(`INSERT INTO appointment_events (id, appointment_id, kind, user_id, role, unit_id, channel, reason) VALUES (gen_random_uuid(), $1, 'CANCELADO', $2, 'RECEPCAO', $3, 'RECEPCAO', '  ')`, [
          g.id,
          id.recepcao,
          id.ubs,
        ])
        .then(
          () => null,
          (e: { code?: string; constraint?: string }) => ({ code: e.code, constraint: e.constraint }),
        );
      expect(semMotivo).toEqual({ code: '23514', constraint: 'appointment_events_motivo' });
      await c.query('ROLLBACK');
      await c.query('BEGIN');
      const doSistema = await c.query(`INSERT INTO appointment_events (id, appointment_id, kind, user_id, role, unit_id, channel, reason) VALUES (gen_random_uuid(), $1, 'CANCELADO', NULL, NULL, NULL, 'SISTEMA', NULL)`, [
        g.id,
      ]);
      expect(doSistema.rowCount).toBe(1);
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      await c.end();
    }
  });

  it('confirmar e cancelar: o canal, quem fez, o motivo e a vaga oferecida à lista de espera; incluir e desistir da lista', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), profissionalId: id.social, cbo: '251605', nome: 'Serviço social (agendamentos)' });
    const d = diaLivre(somarDias(hoje, 8));
    const espera = await pessoa('Wanda Espera Teste');
    const marcada = await pessoa('Xenia Marcada Teste');
    const desiste = await pessoa('Yara Desiste Teste');
    const item = await t.http().post('/api/agenda/lista-espera').set(auth(tk.recepcao)).send({ pacienteId: espera.id, cbo: '251605', prioridade: 5, motivo: 'Benefício negado' });
    expect(item.status, JSON.stringify(item.body)).toBe(201);
    expect(item.body).toMatchObject({ situacao: 'AGUARDANDO', prioridade: 5, cbo: '251605', motivo: 'Benefício negado', paciente: { id: espera.id }, vagaOfertada: null });
    // Quem marca é a assistente social; quem confirma e cancela, a recepção.
    const g = await marcado(ag.id, marcada.id, instante(d, '08:00'), { token: tk.social });
    const conf = await acao(g.id, 'confirmar', { canal: 'TELEFONE' });
    expect(conf.status, JSON.stringify(conf.body)).toBe(200);
    expect(conf.body).toMatchObject({ situacao: 'CONFIRMADO', canalConfirmacao: 'TELEFONE', acoes: { confirmar: false, cancelar: true, remarcar: true } });
    const deNovo = await acao(g.id, 'confirmar', {});
    expect(erro(deNovo)).toEqual([409, 'SITUACAO_NAO_PERMITE']);
    expect(deNovo.body.message).toContain('(agendamento confirmado)');
    const canc = await acao(g.id, 'cancelar', { motivo: '  Pessoa internada no hospital  ', canal: 'TELEFONE' });
    expect(canc.status, JSON.stringify(canc.body)).toBe(200);
    expect(canc.body.ofertadaA).toMatchObject({ id: item.body.id, situacao: 'OFERTADO', ofertadoAgendamentoId: g.id });
    // Qual vaga foi oferecida: só a vaga (agenda, dia, início, ficha e encaixe), sem a pessoa que cancelou.
    const vagaDaOferta = { agenda: { id: ag.id, codigo: ag.codigo, nome: 'Serviço social (agendamentos)' }, data: d, inicio: instante(d, '08:00'), ficha: null, encaixe: false };
    expect(canc.body.ofertadaA.vagaOfertada).toEqual(vagaDaOferta);
    const cancelado = canc.body.agendamento as DetalheAgendamento;
    expect(cancelado).toMatchObject({ situacao: 'CANCELADO', canalCancelamento: 'TELEFONE', motivoCancelamento: 'Pessoa internada no hospital', canceladoPor: { id: id.recepcao } });
    expect(linhas(cancelado.eventos)).toEqual([
      ['MARCADO', 'RECEPCAO', 'Elisa Ramos Assistente Social', 'SERVICO_SOCIAL', 'UBS Centro', null],
      ['CONFIRMADO', 'TELEFONE', 'Ana Paula Recepção', 'RECEPCAO', 'UBS Centro', null],
      ['CANCELADO', 'TELEFONE', 'Ana Paula Recepção', 'RECEPCAO', 'UBS Centro', 'Pessoa internada no hospital'],
    ]);
    expect(cancelado.eventos.at(-1)!.dados).toEqual({ lote: null, ofertadaA: item.body.id });
    expect([await auditou('agenda.confirmar', g.id), await auditou('agenda.cancelar', g.id)]).toEqual([1, 1]);
    expect(erro(await acao(g.id, 'cancelar', { motivo: 'Cancelar de novo', canal: 'RECEPCAO' }))).toEqual([409, 'SITUACAO_NAO_PERMITE']);
    // A lista (GET ?situacao=OFERTADO) mostra a mesma vaga, para a recepção dizer na ligação qual é.
    const ofertados = (await t.http().get('/api/agenda/lista-espera?situacao=OFERTADO').set(auth(tk.recepcao)).expect(200)).body as ItemListaEspera[];
    expect(ofertados.find((i) => i.id === item.body.id)?.vagaOfertada).toEqual(vagaDaOferta);
    // A pessoa da lista de espera fica com a vaga liberada: o item passa a AGENDADO (a vaga continua no contrato).
    const daEspera = await marcado(ag.id, espera.id, instante(d, '08:00'), { listaEsperaId: item.body.id });
    expect(daEspera.eventos[0]!.dados).toMatchObject({ listaEsperaId: item.body.id });
    const agendados = (await t.http().get('/api/agenda/lista-espera?situacao=AGENDADO').set(auth(tk.recepcao)).expect(200)).body as ItemListaEspera[];
    expect(agendados.find((i) => i.id === item.body.id)?.vagaOfertada).toEqual(vagaDaOferta);
    // Desistir: sai da lista; de novo, 409. O item novo, sem oferta, vem sem vaga.
    const item2 = (await t.http().post('/api/agenda/lista-espera').set(auth(tk.recepcao)).send({ pacienteId: desiste.id, cbo: '251605' }).expect(201)).body as ItemListaEspera;
    expect([item2.situacao, item2.vagaOfertada]).toEqual(['AGUARDANDO', null]);
    const desistiu = await t.http().post(`/api/agenda/lista-espera/${item2.id}/desistir`).set(auth(tk.recepcao));
    expect([desistiu.status, desistiu.body.situacao]).toEqual([200, 'DESISTIU']);
    expect(erro(await t.http().post(`/api/agenda/lista-espera/${item2.id}/desistir`).set(auth(tk.recepcao)))).toEqual([409, 'SITUACAO_NAO_PERMITE']);
  });

  it('vaga oferecida da ficha e do encaixe: a ficha e o início do agendamento cancelado e se era encaixe, só a vaga', async () => {
    // CBO só deste teste: a oferta vai ao primeiro da lista do CBO na unidade.
    const nutri = await profissional('Teresa Nutricao Vaga Teste', '223710');
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoFichas(x, '13:00', '17:00', 10)), encaixesPorDia: 2, profissionalId: nutri, cbo: '223710', nome: 'Nutrição (vaga oferecida)' });
    const d = diaLivre(somarDias(hoje, 9));
    const [daFicha, doEncaixe, primeira, segunda, encaixada] = await pessoas(5, 'Vaga Oferecida');
    const naLista = async (pacienteId: string) => (await t.http().post('/api/agenda/lista-espera').set(auth(tk.recepcao)).send({ pacienteId, cbo: '223710' }).expect(201)).body as ItemListaEspera;
    const itemDaFicha = await naLista(daFicha!.id);
    const itemDoEncaixe = await naLista(doEncaixe!.id);
    // Duas marcações no turno: a 1ª leva a ficha 1 (13:00), a 2ª a ficha 2 (13:01), que é a cancelada.
    await marcado(ag.id, primeira!.id, instante(d, '13:00'));
    const ficha2 = await marcado(ag.id, segunda!.id, instante(d, '13:00'));
    expect([ficha2.ficha, ficha2.inicio, ficha2.encaixe]).toEqual([2, instante(d, '13:01'), false]);
    const r = await t
      .http()
      .post('/api/agenda/encaixes')
      .set(auth(tk.recepcao))
      .send({ agendaId: ag.id, pacienteId: encaixada!.id, data: d, hora: '13:30', tipo: 'PRIMEIRA_CONSULTA', motivo: 'Pessoa chegou com encaminhamento urgente' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const encaixe = r.body as DetalheAgendamento;
    expect([encaixe.ficha, encaixe.encaixe]).toEqual([null, true]);

    const agenda = { id: ag.id, codigo: ag.codigo, nome: 'Nutrição (vaga oferecida)' };
    const c1 = await acao(ficha2.id, 'cancelar', { motivo: 'Pessoa viajou', canal: 'TELEFONE' });
    expect(c1.status, JSON.stringify(c1.body)).toBe(200);
    expect(c1.body.ofertadaA).toMatchObject({ id: itemDaFicha.id, vagaOfertada: { agenda, data: d, inicio: instante(d, '13:01'), ficha: 2, encaixe: false } });
    const c2 = await acao(encaixe.id, 'cancelar', { motivo: 'Resolvido na UPA', canal: 'RECEPCAO' });
    expect(c2.status, JSON.stringify(c2.body)).toBe(200);
    expect(c2.body.ofertadaA).toMatchObject({ id: itemDoEncaixe.id, vagaOfertada: { agenda, data: d, inicio: instante(d, '13:30'), ficha: null, encaixe: true } });

    const lista = (await t.http().get('/api/agenda/lista-espera?situacao=OFERTADO').set(auth(tk.recepcao)).expect(200)).body as ItemListaEspera[];
    const vagas = new Map(lista.map((i) => [i.id, i.vagaOfertada]));
    expect([vagas.get(itemDaFicha.id), vagas.get(itemDoEncaixe.id)]).toEqual([
      { agenda, data: d, inicio: instante(d, '13:01'), ficha: 2, encaixe: false },
      { agenda, data: d, inicio: instante(d, '13:30'), ficha: null, encaixe: true },
    ]);
    // Nenhum dado de quem cancelou na resposta (nem o nome, nem o id do cadastro).
    const texto = JSON.stringify(lista);
    expect([texto.includes(segunda!.nome), texto.includes(segunda!.id), texto.includes(encaixada!.nome), texto.includes(encaixada!.id)]).toEqual([false, false, false, false]);
  }, 120_000);

  it('falta só depois do horário (na ficha, depois do fim do turno); baixa do dia; desfazer em até 7 dias; absenteísmo', async () => {
    const ag = await criarAgenda({
      turnos: todoDia(
        (x) => turnoHM(x, '08:00', '10:00', 30),
        (x) => turnoFichas(x, '13:00', '15:00', 3),
      ),
      nome: 'Agenda das faltas',
    });
    const d = diaLivre(somarDias(hoje, 3));
    const [p1, p2, p3, p4] = await pessoas(4, 'Faltosa');
    const g1 = await marcado(ag.id, p1!.id, instante(d, '08:00'));
    const g2 = await marcado(ag.id, p2!.id, instante(d, '09:00'));
    const g3 = await marcado(ag.id, p3!.id, instante(d, '09:30'));
    const gf = await marcado(ag.id, p4!.id, instante(d, '13:00'), { tipo: 'RETORNO' });
    expect([gf.ficha, gf.rotulo]).toEqual([1, 'Ficha 1']);
    const baixa = (data: string) => t.http().post('/api/agenda/faltas').set(auth(tk.recepcao)).send({ data, agendaId: ag.id });

    await comRelogio(instante(d, '08:10'), async () => {
      expect(erro(await acao(g2.id, 'falta'))).toEqual([422, 'FALTA_ANTES_DO_HORARIO']);
      const f = await acao(g1.id, 'falta');
      expect(f.status, JSON.stringify(f.body)).toBe(200);
      expect(f.body).toMatchObject({ situacao: 'FALTOU', faltaPor: { id: id.recepcao }, acoes: { falta: false, desfazerFalta: true, remarcar: true } });
      expect(f.body.eventos.at(-1)).toMatchObject({ tipo: 'FALTA', canal: 'RECEPCAO', papel: 'RECEPCAO', usuario: { id: id.recepcao }, dados: { baixa: false } });
      expect(await auditou('agenda.falta', g1.id)).toBe(1);
    });
    await comRelogio(instante(d, '09:10'), async () => {
      const futura = await baixa(somarDias(d, 1));
      expect([...erro(futura), futura.body.message]).toEqual([422, 'DIA_PASSADO', 'A baixa de faltas é de hoje ou de um dia que já passou']);
      expect((await baixa(d)).body).toEqual({ lancadas: 1, agendamentos: [g2.id] });
    });
    await comRelogio(instante(d, '14:00'), async () => {
      // A ficha: a pessoa ainda pode chegar enquanto o turno corre.
      expect(erro(await acao(gf.id, 'falta'))).toEqual([422, 'FALTA_ANTES_DO_HORARIO']);
      expect((await baixa(d)).body).toEqual({ lancadas: 1, agendamentos: [g3.id] });
    });
    await comRelogio(instante(d, '15:00'), async () => {
      expect((await baixa(d)).body).toEqual({ lancadas: 1, agendamentos: [gf.id] });
      expect((await baixa(d)).body).toEqual({ lancadas: 0, agendamentos: [] });
      const desfeita = await acao(gf.id, 'desfazer-falta', { motivo: 'Chegou atrasada e foi atendida no turno' });
      expect(desfeita.status, JSON.stringify(desfeita.body)).toBe(200);
      expect(desfeita.body.situacao).toBe('AGENDADO');
      expect(desfeita.body.eventos.at(-1)).toMatchObject({
        tipo: 'FALTA_DESFEITA',
        canal: 'RECEPCAO',
        papel: 'RECEPCAO',
        motivo: 'Chegou atrasada e foi atendida no turno',
        dados: { situacaoAnterior: 'AGENDADO' },
      });
    });
    expect((await detalhe(g2.id)).eventos.at(-1)).toMatchObject({ tipo: 'FALTA', canal: 'RECEPCAO', papel: 'RECEPCAO', usuario: { id: id.recepcao }, dados: { baixa: true } });
    await comRelogio(instante(somarDias(d, 7), '10:00'), async () => {
      const r = await acao(g2.id, 'desfazer-falta', { motivo: 'Falta lançada por engano' });
      expect([r.status, r.body.situacao]).toEqual([200, 'AGENDADO']);
    });
    await comRelogio(instante(somarDias(d, 8), '10:00'), async () => {
      expect(erro(await acao(g1.id, 'desfazer-falta', { motivo: 'Fora do prazo' }))).toEqual([422, 'PRAZO_DESFAZER_FALTA']);
      const abs = (await t.http().get(`/api/agenda/absenteismo?de=${d}&ate=${d}`).set(auth(tk.recepcao)).expect(200)).body as LinhaAbsenteismo[];
      expect(abs.find((l) => l.agenda.id === ag.id)).toEqual({ agenda: { id: ag.id, codigo: ag.codigo, nome: 'Agenda das faltas' }, total: 4, faltas: 2, atendidos: 0, semBaixa: 2 });
    });
    expect(erro(await acao(g1.id, 'falta'))).toEqual([409, 'SITUACAO_NAO_PERMITE']);
  }, 120_000);

  it('falta do encaixe num turno de fichas: como a da ficha, só depois do fim do turno (na ação, na tela e na baixa)', async () => {
    const ag = await criarAgenda({
      turnos: todoDia(
        (x) => turnoHM(x, '08:00', '10:00', 30),
        (x) => turnoFichas(x, '13:00', '17:00', 20),
      ),
      encaixesPorDia: 3,
      nome: 'Agenda dos encaixes nas fichas',
    });
    const d = diaLivre(somarDias(hoje, 3));
    const [p1, p2, p3] = await pessoas(3, 'Encaixe Ficha');
    const encaixe = async (pacienteId: string, hora: string | null) => {
      const r = await t.http().post('/api/agenda/encaixes').set(auth(tk.recepcao)).send({ agendaId: ag.id, pacienteId, data: d, hora, tipo: 'PRIMEIRA_CONSULTA', motivo: 'Pessoa chegou com encaminhamento urgente' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body as DetalheAgendamento;
    };
    const ficha = await marcado(ag.id, p1!.id, instante(d, '13:00'));
    const naFicha = await encaixe(p2!.id, '13:00');
    const naHoraMarcada = await encaixe(p3!.id, '08:30');
    const baixa = () => t.http().post('/api/agenda/faltas').set(auth(tk.recepcao)).send({ data: d, agendaId: ag.id });

    await comRelogio(instante(d, '13:40'), async () => {
      // O turno de fichas corre: nem a ficha nem o encaixe nele levam falta; o encaixe da hora marcada (08:30) leva.
      expect(erro(await acao(ficha.id, 'falta'))).toEqual([422, 'FALTA_ANTES_DO_HORARIO']);
      expect(erro(await acao(naFicha.id, 'falta'))).toEqual([422, 'FALTA_ANTES_DO_HORARIO']);
      expect([(await detalhe(naFicha.id)).acoes.falta, (await detalhe(naHoraMarcada.id)).acoes.falta]).toEqual([false, true]);
      const dia = (await t.http().get(`/api/agenda/agendas/${ag.id}/vagas?data=${d}`).set(auth(tk.recepcao)).expect(200)).body as VagasDoDia;
      expect(dia.encaixes.map((x) => [x.id, x.acoes.falta])).toEqual(
        expect.arrayContaining([
          [naFicha.id, false],
          [naHoraMarcada.id, true],
        ]),
      );
      expect((await baixa()).body).toEqual({ lancadas: 1, agendamentos: [naHoraMarcada.id] });
    });
    await comRelogio(instante(d, '17:00'), async () => {
      expect((await detalhe(naFicha.id)).acoes.falta).toBe(true);
      expect((await baixa()).body).toEqual({ lancadas: 2, agendamentos: [ficha.id, naFicha.id] });
    });
  }, 120_000);

  it('chegada: só no dia; duas ao mesmo tempo abrem um atendimento só, ligado ao agendamento', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Agenda das chegadas' });
    const d = diaLivre(somarDias(hoje, 4));
    const p = await pessoa('Clara Chegada Teste');
    const g = await marcado(ag.id, p.id, instante(d, '08:00'));
    expect(erro(await acao(g.id, 'chegada'))).toEqual([422, 'CHEGADA_FORA_DO_DIA']);
    await comRelogio(instante(d, '07:50'), async () => {
      const duas = await comTrava(travaDoAgendamento(g.id), [() => acao(g.id, 'chegada'), () => acao(g.id, 'chegada')]);
      expect(duas.map((r) => r.status)).toEqual([200, 200]);
      expect(duas.map((r) => r.body.jaRegistrada as boolean).sort()).toEqual([false, true]);
      const atendimentoId = duas[0]!.body.atendimentoId as string;
      expect(duas[1]!.body.atendimentoId).toBe(atendimentoId);
      const atendimentos = await db.encounter.findMany({ where: { appointmentId: g.id } });
      expect(atendimentos).toHaveLength(1);
      expect(atendimentos[0]).toMatchObject({ id: atendimentoId, patientId: p.id, unitId: id.ubs, kind: 'AMBULATORIAL', responsibleId: id.medica, createdBy: id.recepcao });
      const terceira = await acao(g.id, 'chegada');
      expect(terceira.body).toMatchObject({ jaRegistrada: true, atendimentoId, agendamento: { situacao: 'ATENDIDO', atendimentoId, chegadaEm: instante(d, '07:50') } });
      const chegadas = (terceira.body.agendamento as DetalheAgendamento).eventos.filter((e) => e.tipo === 'CHEGADA');
      expect(chegadas).toHaveLength(1);
      expect(chegadas[0]).toMatchObject({ canal: 'RECEPCAO', papel: 'RECEPCAO', usuario: { id: id.recepcao }, dados: { atendimentoId } });
      expect(await auditou('agenda.chegada', atendimentoId)).toBe(1);
      expect(erro(await acao(g.id, 'falta'))).toEqual([409, 'SITUACAO_NAO_PERMITE']);
      expect(erro(await acao(g.id, 'cancelar', { motivo: 'Teste da chegada', canal: 'RECEPCAO' }))).toEqual([409, 'SITUACAO_NAO_PERMITE']);
    });
  });

  it('acolhimento da recepção: é a chegada do agendamento de hoje (o único que combina liga sozinho; senão a recepção escolhe); a baixa de faltas só lança quem não chegou', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '12:00', 30)), nome: 'Agenda do acolhimento' });
    const enfermeira = await profissional('Enfermeira Acolhimento Teste', '223505');
    const ag2 = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '12:00', 30)), nome: 'Enfermagem do acolhimento', profissionalId: enfermeira, cbo: '223505' });
    const dentista = await profissional('Dentista Acolhimento Teste', '223208');
    const odonto = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '12:00', 30)), nome: 'Saúde bucal do acolhimento', profissionalId: dentista, cbo: '223208' });
    const [quiteria, rita, sara, tania] = await pessoas(4, 'Acolhida');
    const [aq, ar1, ar2, as, at] = await comRelogio(instante(hoje, '06:00'), async () => [
      await marcado(ag.id, quiteria!.id, instante(hoje, '08:00'), { tipo: 'RETORNO' }),
      await marcado(ag.id, rita!.id, instante(hoje, '08:30')),
      await marcado(ag2.id, rita!.id, instante(hoje, '09:00')),
      await marcado(odonto.id, sara!.id, instante(hoje, '10:00')),
      await marcado(ag.id, tania!.id, instante(hoje, '09:30')),
    ]);
    const acolher = (corpo: object) => t.http().post('/api/reception/check-in').set(auth(tk.recepcao)).send(corpo);
    await comRelogio(instante(hoje, '07:40'), async () => {
      // A senha do dia e o acolhimento padrão da unidade (ambulatorial): o único agendamento de hoje é a chegada.
      const senha = (await t.http().post('/api/reception/tickets').set(auth(tk.recepcao)).send({ kind: 'NORMAL' })).body as { id: string };
      const r = await acolher({ patientId: quiteria!.id, kind: 'AMBULATORIAL', ticketId: senha.id });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ appointmentId: aq!.id, patientId: quiteria!.id, unitId: id.ubs, kind: 'AMBULATORIAL', responsibleId: id.medica, ticketId: senha.id });
      expect(await situacaoDe(aq!.id)).toBe('ATENDIDO');
      expect((await detalhe(aq!.id)).eventos.filter((e) => e.tipo === 'CHEGADA')).toMatchObject([{ canal: 'RECEPCAO', usuario: { id: id.recepcao }, dados: { atendimentoId: r.body.id } }]);
      expect(await db.ticket.findUniqueOrThrow({ where: { id: senha.id } })).toMatchObject({ status: 'FINALIZADA', patientId: quiteria!.id, encounterId: r.body.id });
      expect(await auditou('agenda.chegada', r.body.id)).toBe(1);
      // Dois agendamentos hoje: a recepção escolhe o da chegada (o outro continua agendado).
      const duas = await acolher({ patientId: rita!.id, kind: 'AMBULATORIAL' });
      expect(erro(duas)).toEqual([409, 'AGENDADOS_HOJE']);
      expect(duas.body.details.agendamentos).toEqual([
        { id: ar1!.id, horario: '08:30', agenda: ag.nome },
        { id: ar2!.id, horario: '09:00', agenda: ag2.nome },
      ]);
      expect(await db.encounter.count({ where: { patientId: rita!.id } })).toBe(0);
      const escolhida = await acolher({ patientId: rita!.id, kind: 'AMBULATORIAL', agendamentoId: ar2!.id });
      expect(escolhida.status, JSON.stringify(escolhida.body)).toBe(201);
      expect(escolhida.body).toMatchObject({ appointmentId: ar2!.id, responsibleId: enfermeira });
      expect([await situacaoDe(ar1!.id), await situacaoDe(ar2!.id)]).toEqual(['AGENDADO', 'ATENDIDO']);
      // A agenda de saúde bucal e o acolhimento ambulatorial não combinam: a recepção escolhe; sem o agendamento, acolhe como antes.
      expect(erro(await acolher({ patientId: sara!.id, kind: 'AMBULATORIAL' }))).toEqual([409, 'AGENDADOS_HOJE']);
      expect(erro(await acolher({ patientId: sara!.id, kind: 'AMBULATORIAL', agendamentoId: aq!.id }))).toEqual([409, 'SITUACAO_NAO_PERMITE']);
      expect(erro(await acolher({ patientId: sara!.id, kind: 'AMBULATORIAL', agendamentoId: as!.id, semAgendamento: true }))).toEqual([400, 'VALIDACAO']);
      const sem = await acolher({ patientId: sara!.id, kind: 'URGENCIA', semAgendamento: true });
      expect(sem.status, JSON.stringify(sem.body)).toBe(201);
      expect(sem.body).toMatchObject({ appointmentId: null, kind: 'URGENCIA' });
      expect(await situacaoDe(as!.id)).toBe('AGENDADO');
    });
    // No fim do dia, a baixa de faltas da agenda lança a falta só de quem não chegou.
    const baixa = await comRelogio(instante(hoje, '23:00'), async () => t.http().post('/api/agenda/faltas').set(auth(tk.recepcao)).send({ data: hoje, agendaId: ag.id }));
    expect(baixa.status, JSON.stringify(baixa.body)).toBe(200);
    expect(baixa.body.agendamentos).toEqual([ar1!.id, at!.id]);
    expect(await situacaoDe(aq!.id)).toBe('ATENDIDO');
  });

  it('remarcar: motivo, canal e autor; o novo herda tipo, solicitante e observação; a falta remarcada continua falta', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Agenda das remarcações' });
    const outra = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '14:00', '16:00', 30)), nome: 'Outra agenda das remarcações' });
    const d1 = diaLivre(somarDias(hoje, 5));
    const d2 = diaLivre(somarDias(d1, 1));
    const p = await pessoa('Regina Remarcada Teste');
    const g = await marcado(ag.id, p.id, instante(d1, '08:00'), { tipo: 'RETORNO', solicitanteId: id.ubs2, observacao: 'Trazer os exames' });
    const r = await acao(g.id, 'remarcar', { inicio: instante(d2, '09:00'), motivo: 'Pessoa vai viajar', canal: 'TELEFONE' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const { anterior, novo } = r.body as ResultadoRemarcacao;
    expect(anterior).toMatchObject({
      id: g.id,
      situacao: 'REMARCADO',
      remarcadoParaId: novo.id,
      acoes: { confirmar: false, cancelar: false, falta: false, desfazerFalta: false, chegada: false, remarcar: false },
    });
    expect(novo).toMatchObject({
      situacao: 'AGENDADO',
      data: d2,
      rotulo: '09:00',
      tipo: { codigo: 'RETORNO' },
      solicitante: { id: id.ubs2 },
      observacao: 'Trazer os exames',
      canal: 'TELEFONE',
      remarcadoDeId: g.id,
      marcadoPor: { id: id.recepcao },
    });
    expect(anterior.eventos.at(-1)).toMatchObject({
      tipo: 'REMARCADO',
      canal: 'TELEFONE',
      motivo: 'Pessoa vai viajar',
      papel: 'RECEPCAO',
      usuario: { id: id.recepcao },
      unidade: { id: id.ubs },
      dados: { de: instante(d1, '08:00'), para: novo.id, novoInicio: instante(d2, '09:00'), novaAgendaId: ag.id },
    });
    expect(novo.eventos[0]).toMatchObject({ tipo: 'MARCADO', canal: 'TELEFONE', dados: { remarcacaoDe: g.id } });
    expect(await auditou('agenda.remarcar', novo.id)).toBe(1);
    expect(erro(await acao(g.id, 'remarcar', { inicio: instante(d2, '09:30'), motivo: 'Remarcar de novo', canal: 'RECEPCAO' }))).toEqual([409, 'JA_REMARCADO']);
    // Para o mesmo horário com outro tipo: o anterior sai antes de o novo entrar (a mesma posição).
    const mesmo = await acao(novo.id, 'remarcar', { inicio: instante(d2, '09:00'), tipo: 'PRIMEIRA_CONSULTA', motivo: 'Era primeira consulta', canal: 'RECEPCAO' });
    expect(mesmo.status, JSON.stringify(mesmo.body)).toBe(201);
    expect(mesmo.body.novo).toMatchObject({ rotulo: '09:00', posicao: novo.posicao, tipo: { codigo: 'PRIMEIRA_CONSULTA' }, observacao: 'Trazer os exames' });
    // Para outra agenda da unidade.
    const paraOutra = await acao(mesmo.body.novo.id, 'remarcar', { agendaId: outra.id, inicio: instante(d2, '14:00'), motivo: 'Mudou de profissional', canal: 'RECEPCAO' });
    expect(paraOutra.status, JSON.stringify(paraOutra.body)).toBe(201);
    expect(paraOutra.body.novo.agenda.id).toBe(outra.id);
    expect(paraOutra.body.anterior.eventos.at(-1).dados).toMatchObject({ novaAgendaId: outra.id });

    // O que faltou: remarca e continua FALTOU; com a remarcação ativa, não remarca de novo nem desfaz a falta.
    const p2 = await pessoa('Rosa Faltosa Teste');
    const gf = await marcado(ag.id, p2.id, instante(d1, '08:30'));
    await comRelogio(instante(d1, '08:40'), async () => {
      expect((await acao(gf.id, 'falta')).status).toBe(200);
    });
    const rf = await acao(gf.id, 'remarcar', { inicio: instante(d2, '08:00'), motivo: 'Faltou por doença', canal: 'TELEFONE' });
    expect(rf.status, JSON.stringify(rf.body)).toBe(201);
    expect(rf.body.anterior).toMatchObject({ situacao: 'FALTOU', remarcadoParaId: rf.body.novo.id, acoes: { remarcar: false, desfazerFalta: false } });
    expect(erro(await acao(gf.id, 'remarcar', { inicio: instante(d2, '08:30'), motivo: 'Remarcar de novo', canal: 'TELEFONE' }))).toEqual([409, 'JA_REMARCADO']);
    expect(erro(await acao(gf.id, 'desfazer-falta', { motivo: 'Desfazer a falta' }))).toEqual([409, 'JA_REMARCADO']);
  });

  it('encaixe: fora da cota só com a permissão, com motivo, sem ocupar a vaga e no limite do dia', async () => {
    const ag = await criarAgenda({
      turnos: todoDia((x) =>
        turnoHM(x, '08:00', '09:00', 30, {
          cotas: [
            { tipo: 'PRIMEIRA_CONSULTA', cota: 1 },
            { tipo: 'RETORNO', cota: null },
          ],
        }),
      ),
      encaixesPorDia: 1,
      nome: 'Agenda dos encaixes',
    });
    const d = diaLivre(somarDias(hoje, 6));
    const d2 = diaLivre(somarDias(d, 1));
    const [p1, p2, p3, p4, p5] = await pessoas(5, 'Encaixada');
    await marcado(ag.id, p1!.id, instante(d, '08:00'));
    expect(erro(await marcar(ag.id, p2!.id, instante(d, '08:30')))).toEqual([409, 'COTA_ESGOTADA']);
    const encaixe = (corpo: object, token = tk.recepcao) =>
      t
        .http()
        .post('/api/agenda/encaixes')
        .set(auth(token))
        .send({ agendaId: ag.id, tipo: 'PRIMEIRA_CONSULTA', ...corpo });
    const pedido = { pacienteId: p2!.id, data: d, hora: '08:30', motivo: 'Dor no peito: avaliar hoje' };
    expect((await encaixe(pedido, tk.social)).status).toBe(403);
    expect((await encaixe(pedido, tk.medica)).status).toBe(403);
    const semMotivo = await encaixe({ ...pedido, motivo: undefined });
    expect([semMotivo.status, caminhos(semMotivo)]).toEqual([400, ['motivo']]);
    const e = await encaixe(pedido);
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    expect(e.body).toMatchObject({
      encaixe: true,
      posicao: null,
      ficha: null,
      rotulo: '08:30',
      inicio: instante(d, '08:30'),
      fim: instante(d, '09:00'),
      encaixeAutorizadoPor: { id: id.recepcao },
      motivoEncaixe: 'Dor no peito: avaliar hoje',
      marcadoPor: { id: id.recepcao },
      tipo: { codigo: 'PRIMEIRA_CONSULTA' },
    });
    expect(e.body.eventos).toHaveLength(1);
    expect(e.body.eventos[0]).toMatchObject({
      tipo: 'ENCAIXE',
      canal: 'RECEPCAO',
      papel: 'RECEPCAO',
      usuario: { id: id.recepcao },
      motivo: 'Dor no peito: avaliar hoje',
      dados: { inicio: instante(d, '08:30'), autorizadoPor: id.recepcao },
    });
    expect(await auditou('agenda.encaixe', e.body.id)).toBe(1);
    // O encaixe não ocupa a vaga: o horário das 08:30 continua livre para quem cabe na cota.
    await marcado(ag.id, p3!.id, instante(d, '08:30'), { tipo: 'RETORNO' });
    const dia = (await t.http().get(`/api/agenda/agendas/${ag.id}/vagas?data=${d}`).set(auth(tk.recepcao)).expect(200)).body as VagasDoDia;
    expect(dia.encaixes.map((x) => x.id)).toEqual([e.body.id]);
    expect(erro(await encaixe({ pacienteId: p4!.id, data: d, hora: '08:00', motivo: 'Outro encaixe no dia' }))).toEqual([409, 'LIMITE_DE_ENCAIXES']);
    // Sem hora: o início do turno; o gestor também encaixa.
    const semHora = await encaixe({ pacienteId: p4!.id, data: d2, motivo: 'Encaixe no começo do turno' }, tk.gestora);
    expect(semHora.status, JSON.stringify(semHora.body)).toBe(201);
    expect(semHora.body).toMatchObject({ inicio: instante(d2, '08:00'), encaixeAutorizadoPor: { id: id.gestora } });
    expect(erro(await encaixe({ pacienteId: p5!.id, data: d2, hora: '12:00', motivo: 'Fora do turno' }))).toEqual([422, 'ENCAIXE_FORA_DO_TURNO']);
  });

  it('lotes: remanejar e cancelar com a lista de quem avisar e o comprovante novo; o histórico e a trilha', async () => {
    const origem = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Clínica médica da Dra. Carla (lote)' });
    const d = diaLivre(somarDias(hoje, 7));
    const e = diaLivre(somarDias(d, 1));
    const destino = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '13:00', '15:00', 30)), vigenciaDe: e, nome: 'Clínica médica da Dra. Carla (destino)' });
    const pa = await pessoa('Ana Lote Teste', { socialName: 'Aninha Lote', phone: '(63) 98877-1001', landlinePhone: '(63) 3312-1001', messagePhone: '(63) 98877-1001' });
    const pb = await pessoa('Bia Lote Teste', { phone: '(63) 98877-1002' });
    const pc = await pessoa('Cida Lote Teste');
    const ga = await marcado(origem.id, pa.id, instante(d, '09:00'), { tipo: 'RETORNO', solicitanteId: id.ubs2, observacao: 'Trazer os exames' });
    const gb = await marcado(origem.id, pb.id, instante(d, '08:30'));
    const gc = await marcado(origem.id, pc.id, instante(d, '08:00'));
    expect((await acao(gc.id, 'cancelar', { motivo: 'Pessoa desistiu', canal: 'RECEPCAO' })).status).toBe(200);

    // Os ids repetidos contam uma vez; o cancelado é recusado sem parar o lote; a ordem é a dos horários.
    const r = await t
      .http()
      .post('/api/agenda/lotes/remanejar')
      .set(auth(tk.gestora))
      .send({ agendamentos: [ga.id, gb.id, gb.id, gc.id], destino: { agendaId: destino.id }, motivo: 'Médica em capacitação.', canal: 'TELEFONE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const lote = r.body as ResultadoLote;
    expect(lote.feitos.map((f) => [f.id, f.inicio])).toEqual([
      [gb.id, instante(e, '13:00')],
      [ga.id, instante(e, '13:30')],
    ]);
    expect(lote.recusados).toEqual([{ id: gc.id, codigo: 'SITUACAO_NAO_PERMITE', mensagem: expect.stringContaining('(agendamento cancelado)') }]);
    expect(lote.avisos.map((a) => a.agendamentoId)).toEqual([gb.id, ga.id]);
    const novoA = lote.feitos.find((f) => f.id === ga.id)!.novoId!;
    expect(lote.avisos[1]).toEqual({
      agendamentoId: ga.id,
      paciente: { id: pa.id, nome: 'Aninha Lote' },
      telefones: ['63988771001', '6333121001'],
      mensagem: `Sua consulta de ${ddmm(d)} às 09:00 na UBS Centro foi remarcada para ${ddmm(e)} às 13:30. Motivo: Médica em capacitação.`,
    });
    expect(lote.avisos[0]).toMatchObject({ paciente: { id: pb.id, nome: 'Bia Lote Teste' }, telefones: ['63988771002'] });
    // O aviso pode ser lido por outra pessoa no telefone de recado: sem profissional, especialidade nem tipo de vaga.
    const texto = JSON.stringify(lote.avisos);
    for (const proibido of ['Carla', 'Médico clínico', 'Clínica médica', 'Retorno', 'Primeira consulta']) expect(texto).not.toContain(proibido);
    const anteriorA = await detalhe(ga.id);
    expect(anteriorA).toMatchObject({ situacao: 'REMARCADO', remarcadoParaId: novoA });
    expect(anteriorA.eventos.at(-1)).toMatchObject({
      tipo: 'REMANEJADO',
      canal: 'TELEFONE',
      motivo: 'Médica em capacitação.',
      papel: 'GESTOR',
      usuario: { id: id.gestora },
      unidade: { id: id.ubs },
      dados: { lote: lote.lote, de: instante(d, '09:00'), para: novoA, novoInicio: instante(e, '13:30'), novaAgendaId: destino.id },
    });
    expect(await detalhe(novoA)).toMatchObject({
      agenda: { id: destino.id },
      tipo: { codigo: 'RETORNO' },
      solicitante: { id: id.ubs2 },
      observacao: 'Trazer os exames',
      canal: 'TELEFONE',
      remarcadoDeId: ga.id,
      marcadoPor: { id: id.gestora },
    });
    expect(await auditou('agenda.lote_remanejar', novoA)).toBe(1);
    // O comprovante novo sai; o do anterior não.
    const comprovante = await t.http().get(`/api/agenda/agendamentos/${novoA}/comprovante`).set(auth(tk.recepcao));
    expect([comprovante.status, comprovante.body.data, comprovante.body.rotulo]).toEqual([200, e, '13:30']);
    expect(erro(await t.http().get(`/api/agenda/agendamentos/${ga.id}/comprovante`).set(auth(tk.recepcao)))).toEqual([409, 'SITUACAO_NAO_PERMITE']);

    // Cancelar em lote: o aviso com o motivo e o evento com o lote, sem oferta à lista de espera.
    const pd = await pessoa('Dalva Lote Teste', { phone: '(63) 98877-1004' });
    const gd = await marcado(origem.id, pd.id, instante(d, '08:30'));
    const c = await t
      .http()
      .post('/api/agenda/lotes/cancelar')
      .set(auth(tk.recepcao))
      .send({ agendamentos: [gd.id], motivo: 'Falta de energia na unidade', canal: 'WHATSAPP' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.feitos).toEqual([{ id: gd.id, novoId: null, inicio: null }]);
    expect(c.body.avisos).toEqual([
      {
        agendamentoId: gd.id,
        paciente: { id: pd.id, nome: 'Dalva Lote Teste' },
        telefones: ['63988771004'],
        mensagem: `Sua consulta de ${ddmm(d)} às 08:30 na UBS Centro foi cancelada. Motivo: Falta de energia na unidade. Procure a unidade para marcar de novo.`,
      },
    ]);
    const cancelado = await detalhe(gd.id);
    expect(cancelado).toMatchObject({ situacao: 'CANCELADO', canalCancelamento: 'WHATSAPP', motivoCancelamento: 'Falta de energia na unidade', canceladoPor: { id: id.recepcao } });
    expect(cancelado.eventos.at(-1)).toMatchObject({ tipo: 'CANCELADO', canal: 'WHATSAPP', papel: 'RECEPCAO', motivo: 'Falta de energia na unidade', dados: { lote: c.body.lote, ofertadaA: null } });
    expect(await auditou('agenda.lote_cancelar', gd.id)).toBe(1);
    const grande = await t
      .http()
      .post('/api/agenda/lotes/cancelar')
      .set(auth(tk.gestora))
      .send({ agendamentos: Array.from({ length: 201 }, () => randomUUID()), motivo: 'Lote grande demais', canal: 'RECEPCAO' });
    expect(erro(grande)).toEqual([422, 'LOTE_GRANDE']);
    expect(
      (
        await t
          .http()
          .post('/api/agenda/lotes/cancelar')
          .set(auth(tk.medica))
          .send({ agendamentos: [gd.id], motivo: 'Sem permissão', canal: 'RECEPCAO' })
      ).status,
    ).toBe(403);
  });

  it('lote para a mesma agenda a partir do mesmo dia: a pessoa vai para a vaga livre daquele dia (o agendamento que sai não a tira do dia)', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Agenda do lote no mesmo dia' });
    const d = diaLivre(somarDias(hoje, 4));
    const p = await pessoa('Caio Lote Teste');
    const g = await marcado(ag.id, p.id, instante(d, '08:00'));
    const bloqueio = await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(tk.gestora))
      .send({ escopo: 'AGENDA', agendaId: ag.id, diaInteiro: false, de: d, ate: d, horaInicio: '08:00', horaFim: '09:00', motivo: 'Profissional chega às 09:00' });
    expect(bloqueio.status, JSON.stringify(bloqueio.body)).toBe(201);
    const lote = await t
      .http()
      .post('/api/agenda/lotes/remanejar')
      .set(auth(tk.recepcao))
      .send({ agendamentos: [g.id], destino: { agendaId: ag.id, aPartirDe: d }, motivo: 'Profissional chega às 09:00', canal: 'TELEFONE' });
    expect(lote.status, JSON.stringify(lote.body)).toBe(200);
    expect((lote.body as ResultadoLote).feitos.map((f) => f.inicio)).toEqual([instante(d, '09:00')]);
    expect((await detalhe(g.id)).eventos.find((e) => e.tipo === 'REMANEJADO')?.dados).toMatchObject({ de: instante(d, '08:00'), novoInicio: instante(d, '09:00'), novaAgendaId: ag.id });
  });

  it('comprovante: os dados e o PDF abrem com o necessário, sem CPF nem telefone da pessoa; cada emissão vai para a trilha', async () => {
    await db.unit.update({ where: { id: id.ubs }, data: { phone: '(63) 3301-0000' } });
    const orientacoes = 'Traga os exames anteriores e a lista de remédios.';
    const ag = await criarAgenda({
      turnos: todoDia(
        (x) => turnoHM(x, '08:00', '10:00', 30),
        (x) => turnoFichas(x, '13:00', '15:00', 5),
      ),
      orientacoes,
      nome: 'Clínica médica (comprovante)',
    });
    const d = diaLivre(somarDias(hoje, 8));
    const p = await pessoa('Paula Comprovante Teste', { phone: '(63) 98877-3001' });
    const g = await marcado(ag.id, p.id, instante(d, '08:00'));
    const dados = await t.http().get(`/api/agenda/agendamentos/${g.id}/comprovante`).set(auth(tk.recepcao));
    expect(dados.status, JSON.stringify(dados.body)).toBe(200);
    expect(dados.body).toMatchObject({
      instituicao: tenant.name,
      unidade: { id: id.ubs, nome: 'UBS Centro', cnes: '9000011', externa: false, telefone: '(63) 3301-0000' },
      codigo: g.codigo,
      data: d,
      rotulo: '08:00',
      inicio: instante(d, '08:00'),
      modo: 'HORA_MARCADA',
      tipo: 'Primeira consulta',
      encaixe: false,
      agenda: { id: ag.id, codigo: ag.codigo, nome: 'Clínica médica (comprovante)' },
      profissional: { nome: 'Carla Menezes Médica', ocupacao: 'Médico clínico', conselho: 'CRM-SP 100003' },
      paciente: { nome: 'Paula Comprovante Teste', cns: p.cns, nascimento: '1980-05-05' },
      orientacoes,
      emitidoPor: 'Ana Paula Recepção',
    });
    expect(Object.keys(dados.body.paciente).sort()).toEqual(['cns', 'nascimento', 'nome', 'prontuario']);
    const bruto = JSON.stringify(dados.body);
    for (const proibido of [p.cpf, '988773001', 'Mae Agendamento', 'Rua das Agendas']) expect(bruto).not.toContain(proibido);

    const pdf = await t.http().get(`/api/agenda/agendamentos/${g.id}/comprovante?formato=pdf`).set(auth(tk.recepcao)).buffer(true).parse(binario);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toBe(`inline; filename="comprovante-${g.codigo}.pdf"`);
    expect(pdf.headers['cache-control']).toBe('no-store');
    const corpo = pdf.body as Buffer;
    expect(corpo.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((await PDFDocument.load(corpo)).getPageCount()).toBe(1);
    const texto = textoDoPdf(corpo);
    for (const linha of [
      tenant.name,
      'UBS Centro',
      'Telefone (63) 3301-0000 · CNES 9000011',
      'COMPROVANTE DE AGENDAMENTO',
      `Agendamento nº ${g.codigo}`,
      'Horário: 08:00 (hora marcada)',
      'Tipo: Primeira consulta',
      'Agenda: Clínica médica (comprovante)',
      'Profissional: Carla Menezes Médica · Médico clínico · CRM-SP 100003',
      'Nome: Paula Comprovante Teste',
      'Nascimento: 05/05/1980',
      `CNS: ${p.cns}`,
      orientacoes,
      'por Ana Paula Recepção.',
    ])
      expect(texto, linha).toContain(linha);
    for (const proibido of [p.cpf, '98877-3001', '988773001', 'Mae Agendamento']) expect(texto).not.toContain(proibido);
    expect(await auditou('agenda.comprovante', g.id)).toBe(2);

    // Na ficha: o começo do turno e o número da ficha.
    const pf = await pessoa('Fabiana Ficha Teste');
    const gf = await marcado(ag.id, pf.id, instante(d, '13:00'));
    expect((await t.http().get(`/api/agenda/agendamentos/${gf.id}/comprovante`).set(auth(tk.recepcao)).expect(200)).body).toMatchObject({ modo: 'ORDEM_CHEGADA', rotulo: 'Ficha 1' });
    const pdfFicha = await t.http().get(`/api/agenda/agendamentos/${gf.id}/comprovante?formato=pdf`).set(auth(tk.recepcao)).buffer(true).parse(binario);
    expect(textoDoPdf(pdfFicha.body as Buffer)).toContain('Ficha 1 · chegar a partir das 13:00 (ordem de chegada)');
    // O cancelado não tem comprovante; o formato desconhecido é 400; quem só lê a agenda também emite.
    expect((await acao(gf.id, 'cancelar', { motivo: 'Pessoa desistiu', canal: 'RECEPCAO' })).status).toBe(200);
    expect(erro(await t.http().get(`/api/agenda/agendamentos/${gf.id}/comprovante`).set(auth(tk.recepcao)))).toEqual([409, 'SITUACAO_NAO_PERMITE']);
    expect((await t.http().get(`/api/agenda/agendamentos/${g.id}/comprovante?formato=docx`).set(auth(tk.recepcao))).status).toBe(400);
    const daMedica = await t.http().get(`/api/agenda/agendamentos/${g.id}/comprovante`).set(auth(tk.medica));
    expect([daMedica.status, daMedica.body.emitidoPor]).toEqual([200, 'Carla Menezes Médica']);
  });

  it('lista do dia e da semana com os filtros, a ordem, a contagem por situação e a página (sem CPF)', async () => {
    const prof = await profissional('Fonoaudiologa Lista Teste', '223810');
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), profissionalId: prof, cbo: '223810', nome: 'Fonoaudiologia (lista)' });
    const d = diaLivre(somarDias(hoje, 9));
    const d3 = diaLivre(somarDias(d, 2));
    const p1 = await pessoa('Paulina Listada Primeira');
    const p2 = await pessoa('Quitéria Listada Segunda');
    const p3 = await pessoa('Rebeca Listada Terceira');
    const p4 = await pessoa('Sabrina Listada Quarta');
    const p5 = await pessoa('Tereza Listada Quinta');
    const l1 = await marcado(ag.id, p1.id, instante(d, '08:00'), { tipo: 'RETORNO', canal: 'TELEFONE', solicitanteId: id.ubs2 });
    const l2 = await marcado(ag.id, p2.id, instante(d, '08:30'));
    const l3 = await marcado(ag.id, p3.id, instante(d3, '09:00'));
    const l4 = (await t.http().post('/api/agenda/encaixes').set(auth(tk.recepcao)).send({ agendaId: ag.id, pacienteId: p4.id, data: d, hora: '08:00', tipo: 'PRIMEIRA_CONSULTA', motivo: 'Encaixe da lista' }).expect(201))
      .body as DetalheAgendamento;
    const l5 = await marcado(ag.id, p5.id, instante(d, '09:30'));
    expect((await acao(l5.id, 'cancelar', { motivo: 'Pessoa desistiu', canal: 'RECEPCAO' })).status).toBe(200);
    const listar = async (q: string, token = tk.recepcao) => {
      const r = await t.http().get(`/api/agenda/agendamentos?${q}`).set(auth(token));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body as ListaAgendamentos;
    };
    const ids = (l: ListaAgendamentos) => l.itens.map((i) => i.id);
    const daAgenda = `agendaId=${ag.id}`;

    // O dia: por horário, o encaixe depois da posição do mesmo horário; a contagem por situação para as abas.
    const dia = await listar(`data=${d}&${daAgenda}`);
    expect(ids(dia)).toEqual([l1.id, l4.id, l2.id, l5.id]);
    expect([dia.total, dia.pagina, dia.porPagina]).toEqual([4, 1, 50]);
    const zeros = Object.fromEntries(Object.keys(SITUACOES_AGENDAMENTO).map((s) => [s, 0]));
    expect(dia.porSituacao).toEqual({ ...zeros, AGENDADO: 3, CANCELADO: 1 });
    const cancelados = await listar(`data=${d}&${daAgenda}&situacao=CANCELADO`);
    expect([ids(cancelados), cancelados.total, cancelados.porSituacao]).toEqual([[l5.id], 1, dia.porSituacao]);
    expect((await listar(`data=${d}&${daAgenda}&situacao=agendado,confirmado`)).total).toBe(3);
    // A semana.
    expect(ids(await listar(`de=${d}&ate=${somarDias(d, 6)}&${daAgenda}`))).toEqual([l1.id, l4.id, l2.id, l5.id, l3.id]);
    // Os filtros.
    expect(ids(await listar(`data=${d}&profissionalId=${prof}`))).toEqual([l1.id, l4.id, l2.id, l5.id]);
    expect(ids(await listar(`data=${d}&cbo=223810`))).toEqual([l1.id, l4.id, l2.id, l5.id]);
    expect(ids(await listar(`data=${d}&pacienteId=${p1.id}`))).toEqual([l1.id]);
    expect(ids(await listar(`data=${d}&${daAgenda}&solicitanteId=${id.ubs2}`))).toEqual([l1.id]);
    expect(ids(await listar(`data=${d}&${daAgenda}&canal=TELEFONE`))).toEqual([l1.id]);
    expect(ids(await listar(`data=${d}&${daAgenda}&encaixe=true`))).toEqual([l4.id]);
    expect(ids(await listar(`data=${d}&${daAgenda}&encaixe=false`))).toEqual([l1.id, l2.id, l5.id]);
    // O texto: o nome sem acento, o CPF (só para achar), o código do agendamento e o CNS.
    expect(ids(await listar(`data=${d}&${daAgenda}&texto=${encodeURIComponent('quiteria listada')}`))).toEqual([l2.id]);
    expect(ids(await listar(`de=${d}&ate=${d3}&${daAgenda}&texto=${p3.cpf}`))).toEqual([l3.id]);
    expect(ids(await listar(`data=${d}&${daAgenda}&texto=${l2.codigo}`))).toEqual([l2.id]);
    expect(ids(await listar(`data=${d}&${daAgenda}&texto=${p1.cns}`))).toEqual([l1.id]);
    const semCpf = JSON.stringify(dia);
    for (const p of [p1, p2, p3, p4, p5]) expect(semCpf).not.toContain(p.cpf);
    expect(semCpf).not.toMatch(/"cpf"/);
    const pagina2 = await listar(`data=${d}&${daAgenda}&porPagina=2&pagina=2`);
    expect([ids(pagina2), pagina2.total]).toEqual([[l2.id, l5.id], 4]);
    // Os erros do filtro, por campo.
    const invalido = async (q: string) => {
      const r = await t.http().get(`/api/agenda/agendamentos?${q}`).set(auth(tk.recepcao));
      expect(r.status, q).toBe(400);
      return caminhos(r);
    };
    expect(await invalido(`data=${d}&de=${d}`)).toEqual(['data']);
    expect(await invalido(`ate=${d}`)).toEqual(['de']);
    expect(await invalido(`de=${d}&ate=${somarDias(d, 92)}`)).toEqual(['ate']);
    expect(await invalido('porPagina=201')).toEqual(['porPagina']);
    expect(await invalido('situacao=ESQUECIDO')).toEqual(['situacao']);
    expect(await invalido('canal=CARTA')).toEqual(['canal']);
    // Quem só lê a agenda vê a lista sem ações.
    const daMedica = await listar(`data=${d}&${daAgenda}`, tk.medica);
    expect(daMedica.itens.every((i) => Object.values(i.acoes).every((v) => !v))).toBe(true);
  });

  it('agendamentos da pessoa na unidade: os próximos, os anteriores e as faltas dos últimos 12 meses', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Agenda da pessoa' });
    const d1 = diaLivre(somarDias(hoje, 3));
    const d2 = diaLivre(somarDias(d1, 1));
    const d3 = diaLivre(somarDias(d2, 2));
    const p = await pessoa('Heloisa Historico Teste');
    const g1 = await marcado(ag.id, p.id, instante(d1, '08:00'));
    const g2 = await marcado(ag.id, p.id, instante(d2, '08:00'));
    const g3 = await marcado(ag.id, p.id, instante(d3, '08:00'));
    expect((await acao(g2.id, 'cancelar', { motivo: 'Pessoa desistiu', canal: 'RECEPCAO' })).status).toBe(200);
    const doPaciente = (token = tk.recepcao, pacienteId = p.id) => t.http().get(`/api/agenda/pacientes/${pacienteId}/agendamentos`).set(auth(token));
    const antes = (await doPaciente()).body;
    expect([antes.proximos.map((i: { id: string }) => i.id), antes.anteriores.map((i: { id: string }) => i.id), antes.faltasUltimos12Meses]).toEqual([[g1.id, g3.id], [g2.id], 0]);
    await comRelogio(instante(d1, '08:30'), async () => {
      expect((await acao(g1.id, 'falta')).status).toBe(200);
    });
    await comRelogio(instante(somarDias(d2, 1), '07:00'), async () => {
      const depois = (await doPaciente()).body;
      expect([depois.proximos.map((i: { id: string }) => i.id), depois.anteriores.map((i: { id: string; situacao: string }) => [i.id, i.situacao]), depois.faltasUltimos12Meses]).toEqual([
        [g3.id],
        [
          [g2.id, 'CANCELADO'],
          [g1.id, 'FALTOU'],
        ],
        1,
      ]);
    });
    expect((await doPaciente(tk.recepcaoUpa)).body).toEqual({ proximos: [], anteriores: [], faltasUltimos12Meses: 0 });
    expect(erro(await doPaciente(tk.recepcao, randomUUID()))).toEqual([404, 'NAO_ENCONTRADO']);
  });

  it('próximo horário livre por especialidade ou profissional, sem feriado, bloqueio nem ausência (a regra do WhatsApp e do assistente)', async () => {
    const fisio = await profissional('Fisioterapeuta Vagas Teste', '223605');
    const psico = await profissional('Psicologa Vagas Teste', '251510');
    let b = somarDias(hoje, 60);
    while ([0, 1, 2, 3].some((i) => feriadoNacional(somarDias(b, i)))) b = somarDias(b, 1);
    const dias = [0, 1, 2, 3].map((i) => somarDias(b, i));
    const grade = { turnos: todoDia((x) => turnoHM(x, '08:00', '09:00', 30)), vigenciaDe: dias[0], vigenciaAte: dias[3] };
    const agFisio = await criarAgenda({ ...grade, profissionalId: fisio, cbo: '223605', nome: 'Fisioterapia (vagas livres)' });
    const agPsico = await criarAgenda({ ...grade, profissionalId: psico, cbo: '251510', nome: 'Psicologia (vagas livres)' });
    // O feriado da instituição na UBS no primeiro dia; o bloqueio da agenda da fisioterapia no segundo; as férias da psicóloga no terceiro.
    await t.http().post('/api/agenda/feriados').set(auth(tk.gestora)).send({ data: dias[0], nome: 'Aniversário da UBS (teste)', abrangencia: 'INSTITUCIONAL', tipo: 'FERIADO', unidadeId: id.ubs }).expect(201);
    await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(tk.gestora))
      .send({ escopo: 'AGENDA', agendaId: agFisio.id, tipo: 'BLOQUEIO', diaInteiro: true, de: dias[1], ate: dias[1], motivo: 'Manutenção dos aparelhos' })
      .expect(201);
    await t.http().post('/api/agenda/bloqueios').set(auth(tk.gestora)).send({ escopo: 'PROFISSIONAL', profissionalId: psico, tipo: 'FERIAS', diaInteiro: true, de: dias[2], ate: dias[2], motivo: 'Férias' }).expect(201);
    const livres = async (q: string) => {
      const r = await t.http().get(`/api/agenda/vagas-livres?tipo=PRIMEIRA_CONSULTA&aPartirDe=${dias[0]}&limite=50&${q}`).set(auth(tk.recepcao));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return (r.body as VagaLivre[]).map((v) => [v.agenda.id, v.data, v.rotulo]);
    };
    const nos = (agendaId: string, ...ds: string[]) =>
      ds.flatMap((x) => [
        [agendaId, x, '08:00'],
        [agendaId, x, '08:30'],
      ]);
    expect(await livres('cbo=223605')).toEqual(nos(agFisio.id, dias[2]!, dias[3]!));
    expect(await livres(`profissionalId=${psico}`)).toEqual(nos(agPsico.id, dias[1]!, dias[3]!));
    // O mesmo cálculo é o dos horários que o WhatsApp oferece (proximosHorarios), com o id do botão.
    const servico = t.app.get(AgendamentosService);
    const sys = { tenant, db };
    const desde = new Date(instante(dias[0]!, '00:00'));
    const proximos = await servico.proximosHorarios(sys, agFisio.id, { limite: 10, tipo: 'PRIMEIRA_CONSULTA', aPartirDe: desde });
    expect(proximos.map((h) => h.startsAt.toISOString())).toEqual([instante(dias[2]!, '08:00'), instante(dias[2]!, '08:30'), instante(dias[3]!, '08:00'), instante(dias[3]!, '08:30')]);
    expect(proximos.map((h) => h.id)).toEqual(proximos.map((h) => slotId(h.startsAt)));
    // A pessoa que já tem horário num dia não recebe outro nesse dia.
    const p = await pessoa('Vilma Vagas Teste');
    await marcado(agFisio.id, p.id, instante(dias[2]!, '08:00'));
    expect(await livres(`cbo=223605&pacienteId=${p.id}`)).toEqual(nos(agFisio.id, dias[3]!));
    const daPessoa = await servico.proximosHorarios(sys, agFisio.id, { limite: 10, tipo: 'PRIMEIRA_CONSULTA', pacienteId: p.id, aPartirDe: desde });
    expect(daPessoa.map((h) => h.startsAt.toISOString())).toEqual([instante(dias[3]!, '08:00'), instante(dias[3]!, '08:30')]);
    // A marcação no dia fechado também é recusada.
    const p2 = await pessoa('Wilma Vagas Teste');
    expect(erro(await marcar(agFisio.id, p2.id, instante(dias[0]!, '08:00')))).toEqual([422, 'VAGA_FECHADA']);
    expect(erro(await marcar(agFisio.id, p2.id, instante(dias[1]!, '08:00')))).toEqual([422, 'VAGA_FECHADA']);
    expect(erro(await marcar(agPsico.id, p2.id, instante(dias[2]!, '08:00')))).toEqual([422, 'VAGA_FECHADA']);
  });

  it('WhatsApp e aplicativo: confirmar, remarcar e cancelar gravam o canal do cidadão, sem usuário da equipe', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Agenda do WhatsApp' });
    const d = diaLivre(somarDias(hoje, 10));
    const p = await pessoa('Zilda Whatsapp Teste', { phone: '(63) 98877-2001', whatsappOptIn: true });
    const FONE = '5563988772001';
    const g = await marcado(ag.id, p.id, instante(d, '08:00'));
    expect(await db.messageLog.count({ where: { refId: g.id, kind: 'CONFIRMACAO_CONSULTA', status: 'AGENDADA' } })).toBe(1);
    const webhook = (payload: string, from = FONE, assinatura?: string) => {
      const raw = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: '1' },
                  messages: [{ from, id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'button', button: { payload, text: 'Resposta' } }],
                },
              },
            ],
          },
        ],
      });
      const sig = assinatura ?? `sha256=${createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`;
      return t.http().post(`/api/webhooks/whatsapp/${t.slug}`).set('content-type', 'application/json').set('x-hub-signature-256', sig).send(raw);
    };
    expect((await webhook(`APPT:CONFIRM:${g.id}`, FONE, 'sha256=00')).status).toBe(401);
    // A resposta de outro telefone não vale.
    expect((await webhook(`APPT:CONFIRM:${g.id}`, '5563999990000')).status).toBe(200);
    expect((await detalhe(g.id)).situacao).toBe('AGENDADO');
    expect((await webhook(`APPT:CONFIRM:${g.id}`)).status).toBe(200);
    const confirmado = await detalhe(g.id);
    expect(confirmado).toMatchObject({ situacao: 'CONFIRMADO', canalConfirmacao: 'WHATSAPP' });
    expect(confirmado.eventos.at(-1)).toMatchObject({ tipo: 'CONFIRMADO', canal: 'WHATSAPP', usuario: null, papel: null, unidade: null });
    // Pedir outros horários: os três botões pulam os dias fechados (aqui, o bloqueio da agenda de hoje e de amanhã).
    await t
      .http()
      .post('/api/agenda/bloqueios')
      .set(auth(tk.gestora))
      .send({ escopo: 'AGENDA', agendaId: ag.id, tipo: 'BLOQUEIO', diaInteiro: true, de: hoje, ate: somarDias(hoje, 1), motivo: 'Reforma do consultório' })
      .expect(201);
    expect((await webhook(`APPT:RESCHEDULE:${g.id}`)).status).toBe(200);
    const oferta = await db.messageLog.findFirstOrThrow({ where: { refId: g.id, kind: 'REMARCACAO' }, orderBy: { createdAt: 'desc' } });
    const primeiroAberto = diaLivre(somarDias(hoje, 2));
    expect((oferta.payload as { message: { buttons: { id: string }[] } }).message.buttons.map((b) => b.id)).toEqual(
      ['08:00', '08:30', '09:00'].map((h) => `APPT:SLOT:${g.id}:${slotId(new Date(instante(primeiroAberto, h)))}`),
    );
    // O horário escolhido no botão: a remarcação pelo próprio cidadão.
    expect((await webhook(`APPT:SLOT:${g.id}:${slotId(new Date(instante(d, '09:00')))}`)).status).toBe(200);
    const anterior = await detalhe(g.id);
    expect(anterior.situacao).toBe('REMARCADO');
    expect(anterior.eventos.at(-1)).toMatchObject({ tipo: 'REMARCADO', canal: 'WHATSAPP', usuario: null, papel: null, unidade: null, motivo: 'Remarcado pelo cidadão pelo WhatsApp' });
    const novo = await detalhe(anterior.remarcadoParaId!);
    expect(novo).toMatchObject({ situacao: 'AGENDADO', inicio: instante(d, '09:00'), canal: 'WHATSAPP', marcadoPor: null, remarcadoDeId: g.id });
    expect(novo.eventos[0]).toMatchObject({ tipo: 'MARCADO', canal: 'WHATSAPP', usuario: null, papel: null });
    expect(await db.messageLog.count({ where: { refId: g.id, status: 'AGENDADA' } })).toBe(0);
    expect(await db.messageLog.count({ where: { refId: novo.id, kind: 'CONFIRMACAO_CONSULTA', status: 'AGENDADA' } })).toBe(1);
    // Cancelar pelo botão.
    expect((await webhook(`APPT:CANCEL:${novo.id}`)).status).toBe(200);
    const cancelado = await detalhe(novo.id);
    expect(cancelado).toMatchObject({ situacao: 'CANCELADO', canalCancelamento: 'WHATSAPP', canceladoPor: null, motivoCancelamento: 'Cancelado pelo paciente via WhatsApp' });
    expect(cancelado.eventos.at(-1)).toMatchObject({ tipo: 'CANCELADO', canal: 'WHATSAPP', usuario: null, papel: null, motivo: 'Cancelado pelo paciente via WhatsApp' });
    expect((await db.auditEntry.findFirstOrThrow({ where: { action: 'agenda.cancelar', entityId: novo.id } })).userId).toBeNull();

    // O aplicativo do cidadão confirma e cancela com o canal APLICATIVO.
    const g2 = await marcado(ag.id, p.id, instante(diaLivre(somarDias(d, 2)), '08:00'));
    const codigo = (await t.http().post('/api/cidadao/codigos').set(auth(tk.recepcao)).send({ patientId: p.id }).expect(201)).body.codigo as string;
    const token = (await t.http().post('/api/cidadao/acesso/confirmar').send({ tenant: t.slug, cpf: p.cpf, birthDate: '1980-05-05', codigo }).expect(200)).body.token as string;
    await t.http().post(`/api/cidadao/agenda/${g2.id}/confirmar`).set(auth(token)).expect(200);
    await t.http().post(`/api/cidadao/agenda/${g2.id}/cancelar`).set(auth(token)).send({ motivo: 'Vou viajar' }).expect(200);
    const doApp = await detalhe(g2.id);
    expect(doApp).toMatchObject({ situacao: 'CANCELADO', canalConfirmacao: 'APLICATIVO', canalCancelamento: 'APLICATIVO', canceladoPor: null, motivoCancelamento: 'Cancelado pelo cidadão no app: Vou viajar' });
    expect(linhas(doApp.eventos)).toEqual([
      ['MARCADO', 'RECEPCAO', 'Ana Paula Recepção', 'RECEPCAO', 'UBS Centro', null],
      ['CONFIRMADO', 'APLICATIVO', null, null, null, null],
      ['CANCELADO', 'APLICATIVO', null, null, null, 'Cancelado pelo cidadão no app: Vou viajar'],
    ]);
  }, 120_000);

  it('regulação: as agendas da executante, as vagas sem os marcados, agendar; a agenda remarca e lança a falta e a solicitação acompanha', async () => {
    const ag = await criarAgenda({ turnos: todoDia((x) => turnoHM(x, '08:00', '10:00', 30)), nome: 'Cardiologia da UBS (regulação)' });
    const d = diaLivre(somarDias(hoje, 11));
    const d2 = diaLivre(somarDias(d, 1));
    const d3 = diaLivre(somarDias(d2, 1));
    const p = await pessoa('Iolanda Regulada Teste');
    const outraPessoa = await pessoa('Jurema Marcada Teste');
    await marcado(ag.id, outraPessoa.id, instante(d, '09:30'));
    const sol = (
      await t
        .http()
        .post('/api/regulacao/solicitacoes')
        .set(auth(tk.medica))
        .send({
          patientId: p.id,
          kind: 'CONSULTA',
          specialty: 'CARDIOLOGIA',
          priority: 'VERDE',
          clinicalSummary: 'Hipertensão resistente apesar de três fármacos em dose otimizada; ECG com sobrecarga.',
          criteria: ['HAS_RESISTENTE'],
        })
        .expect(201)
    ).body as { id: string };
    const agendasDaSolicitacao = (token: string) => t.http().get(`/api/regulacao/solicitacoes/${sol.id}/agendas`).set(auth(token));
    expect(erro(await agendasDaSolicitacao(tk.nir))).toEqual([409, 'SITUACAO_INVALIDA']);
    await t.http().post(`/api/regulacao/solicitacoes/${sol.id}/autorizar`).set(auth(tk.nir)).send({ providerUnitId: id.ubs }).expect(200);
    const daRegulacao = await agendasDaSolicitacao(tk.nir);
    expect(daRegulacao.status, JSON.stringify(daRegulacao.body)).toBe(200);
    expect(daRegulacao.body).toMatchObject({ solicitacaoId: sol.id, executante: { id: id.ubs, nome: 'UBS Centro' }, tipo: 'PRIMEIRA_CONSULTA' });
    const minha = (daRegulacao.body.agendas as { agenda: { id: string }; proximas: VagaLivre[] }[]).find((a) => a.agenda.id === ag.id);
    expect(minha?.proximas).toHaveLength(3);
    // A unidade executante também vê; outra unidade, não.
    expect((await agendasDaSolicitacao(tk.recepcao)).status).toBe(200);
    expect((await agendasDaSolicitacao(tk.recepcaoUpa)).status).toBe(403);
    const vagas = await t.http().get(`/api/regulacao/solicitacoes/${sol.id}/vagas?agendaId=${ag.id}&data=${d}`).set(auth(tk.nir));
    expect(vagas.status, JSON.stringify(vagas.body)).toBe(200);
    expect(vagas.body).not.toHaveProperty('encaixes');
    expect(vagas.body).not.toHaveProperty('foraDaGrade');
    expect((vagas.body.vagas as Record<string, unknown>[]).some((v) => 'agendamentos' in v)).toBe(false);
    expect(vagas.body.vagas.find((v: { rotulo: string }) => v.rotulo === '09:30')).toMatchObject({ ocupadas: 1, livres: 0 });
    for (const proibido of [outraPessoa.id, 'Jurema']) expect(JSON.stringify(vagas.body)).not.toContain(proibido);
    const upa = await agendaDaUpa();
    expect(erro(await t.http().get(`/api/regulacao/solicitacoes/${sol.id}/vagas?agendaId=${upa.id}&data=${d}`).set(auth(tk.nir)))).toEqual([422, 'AGENDA_DE_OUTRA_UNIDADE']);

    // A regulação agenda: canal REGULACAO, com o usuário, o papel e a unidade de quem regulou.
    const agendada = await t
      .http()
      .post(`/api/regulacao/solicitacoes/${sol.id}/agendar`)
      .set(auth(tk.nir))
      .send({ scheduleId: ag.id, startsAt: instante(d, '08:00') });
    expect(agendada.status, JSON.stringify(agendada.body)).toBe(200);
    const x = agendada.body.agendamento.id as string;
    const gx = await detalhe(x);
    expect(gx).toMatchObject({ canal: 'REGULACAO', tipo: { codigo: 'PRIMEIRA_CONSULTA' }, solicitante: { id: id.ubs }, marcadoPor: { id: id.nir }, regulacao: { id: sol.id } });
    expect(linhas(gx.eventos)).toEqual([['MARCADO', 'REGULACAO', 'Fábio Teixeira NIR', 'NIR', 'Policlínica Municipal', null]]);

    // A recepção remarca: a solicitação segue o agendamento novo.
    const ry = await acao(x, 'remarcar', { inicio: instante(d, '09:00'), motivo: 'Pessoa pediu outro horário', canal: 'TELEFONE' });
    expect(ry.status, JSON.stringify(ry.body)).toBe(201);
    const y = ry.body.novo.id as string;
    const solicitacao = async () => (await t.http().get(`/api/regulacao/solicitacoes/${sol.id}`).set(auth(tk.nir)).expect(200)).body;
    const s1 = await solicitacao();
    expect([s1.status, s1.agendamento?.id]).toEqual(['AGENDADA', y]);
    expect(s1.eventos.at(-1)).toMatchObject({ kind: 'REMARCADA', notes: expect.stringContaining('(remarcado pela agenda)') });

    // A falta lançada na agenda e a remarcação do faltoso: a solicitação segue para o novo e conta a falta.
    let z = '';
    await comRelogio(instante(d, '09:10'), async () => {
      expect((await acao(y, 'falta')).status).toBe(200);
      const rz = await acao(y, 'remarcar', { inicio: instante(d2, '08:00'), motivo: 'Faltou por doença', canal: 'TELEFONE' });
      expect(rz.status, JSON.stringify(rz.body)).toBe(201);
      z = rz.body.novo.id;
    });
    const s2 = await solicitacao();
    expect([s2.status, s2.agendamento?.id, s2.noShowCount]).toEqual(['AGENDADA', z, 1]);

    // A falta no último: a solicitação volta a autorizada, e a agenda não remarca mais nem desfaz a falta (é com a regulação).
    await comRelogio(instante(d2, '08:10'), async () => {
      expect((await acao(z, 'falta')).status).toBe(200);
    });
    const s3 = await solicitacao();
    expect([s3.status, s3.agendamento, s3.noShowCount]).toEqual(['AUTORIZADA', null, 2]);
    const remarcarZ = await acao(z, 'remarcar', { inicio: instante(d3, '08:00'), motivo: 'Tentar de novo', canal: 'TELEFONE' });
    expect(erro(remarcarZ)).toEqual([409, 'SITUACAO_NAO_PERMITE']);
    expect(erro(await acao(z, 'desfazer-falta', { motivo: 'Tentar de novo' }))).toEqual([409, 'SITUACAO_NAO_PERMITE']);
    expect((await detalhe(z)).acoes).toMatchObject({ remarcar: false, desfazerFalta: false });
    const deNovo = await t
      .http()
      .post(`/api/regulacao/solicitacoes/${sol.id}/agendar`)
      .set(auth(tk.nir))
      .send({ scheduleId: ag.id, startsAt: instante(d3, '08:00') });
    expect([deNovo.status, deNovo.body.status]).toEqual([200, 'AGENDADA']);

    // O dia passou sem a falta lançada: a regulação não desmarca (o passado não muda: o AG04 e o AG07 daquele dia ficam,
    // e a vaga que passou não vai para a lista de espera); lança a falta.
    const w = deNovo.body.agendamento.id as string;
    const espera = await db.waitlistEntry.create({ data: { unitId: id.ubs, patientId: outraPessoa.id, cbo: '225125', priority: 0, reason: 'Aguardando a cardiologia' } });
    await comRelogio(instante(somarDias(d3, 1), '10:00'), async () => {
      const desmarcar = await t.http().post(`/api/regulacao/solicitacoes/${sol.id}/desmarcar`).set(auth(tk.nir)).send({ reason: 'Paciente pediu outra data por telefone.' });
      expect([...erro(desmarcar), desmarcar.body.message]).toEqual([409, 'SITUACAO_NAO_PERMITE', 'O agendamento é de um dia que já passou: lance a falta (desmarcar vale de hoje em diante)']);
      expect([await situacaoDe(w), (await db.waitlistEntry.findUniqueOrThrow({ where: { id: espera.id } })).status, (await solicitacao()).status]).toEqual(['AGENDADO', 'AGUARDANDO', 'AGENDADA']);
      expect((await t.http().post(`/api/regulacao/solicitacoes/${sol.id}/falta`).set(auth(tk.nir)).send({})).status).toBe(200);
    });
    const s4 = await solicitacao();
    expect([s4.status, s4.noShowCount, await situacaoDe(w)]).toEqual(['AUTORIZADA', 3, 'FALTOU']);
    // A vaga de hoje cujo horário já passou também não vai para a lista de espera quando é cancelada.
    const hojeCedo = await marcado(ag.id, p.id, instante(diaLivre(somarDias(d3, 2)), '08:00'));
    await comRelogio(instante(hojeCedo.data, '09:00'), async () => {
      const r = await acao(hojeCedo.id, 'cancelar', { motivo: 'Pessoa avisou que não vem', canal: 'TELEFONE' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.ofertadaA ?? null).toBeNull();
    });
    expect((await db.waitlistEntry.findUniqueOrThrow({ where: { id: espera.id } })).status).toBe('AGUARDANDO');
    await db.waitlistEntry.delete({ where: { id: espera.id } });
  }, 120_000);
});
