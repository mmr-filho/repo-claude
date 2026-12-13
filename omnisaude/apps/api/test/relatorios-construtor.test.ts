import { completeCpf, ROLE_PERMISSIONS } from '@omnisaude/shared';
import {
  ACOES_AUDITORIA_RELATORIO,
  avisoDasColunasNoPdf,
  colunasNoPdf,
  cortarTextoPdf,
  fontesDesligadas,
  medirTextoPdf,
  PAGINA_PDF,
  ROTULOS_SITUACAO_AGENDAMENTO,
  ROTULOS_SITUACAO_ENCAMINHAMENTO,
  type OpcaoLista,
} from '@omnisaude/shared/relatorios';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, deBrasilia, lerCsv, textoDoPdf, UNIDADE_A, UNIDADE_B, type DadosRelatorios } from './helpers/relatorios';

/**
 * O construtor da entrega 5 na API: a fonte Encaminhamentos (referencias, os encaminhamentos do atendimento) com o
 * escopo e a situação da tela de Encaminhamentos (os enviados pela unidade e os recebidos nela; o interno segue o fim
 * da cadeia das remarcações); os campos novos dos atendimentos (o acadêmico, a revisão do preceptor, o lançado com data
 * passada, os procedimentos) no filtro, no grupo, na contagem e na ordem; o que a correção da entrega 5 trouxe das telas
 * (a agenda e o profissional do agendamento do interno, o atendimento importado e a agenda dele, os campos codificados da
 * pessoa); a exportação; e a chave da regulação: com a
 * regulação própria desligada, as Solicitações à regulação saem do catálogo, a especificação, o modelo salvo e o
 * histórico dela são recusados com a mensagem, e voltam quando a regulação volta.
 */
const enabled = await pgAvailable();

const SEMANA = { tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-14' } as const;
const PADRAO = ['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'agendado_para'];
const ENCAMINHAMENTOS = { v: 1, fonte: 'referencias', periodo: SEMANA, colunas: PADRAO.map((campo) => ({ campo })), ordenacao: [{ campo: 'protocolo' }] };
const REGULACAO = { v: 1, fonte: 'encaminhamentos', periodo: SEMANA, colunas: [{ campo: 'protocolo' }, { campo: 'situacao' }] };
const DESLIGADA = 'A fonte Solicitações à regulação não está disponível: a regulação própria está desligada na instituição.';
type Linha = Record<string, unknown>;

describe.runIf(enabled)('relatórios: o construtor da entrega 5 (encaminhamentos, atendimentos e a chave da regulação)', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let recepcaoA: string;
  let recepcaoB: string;
  /** Os atendimentos novos, pelo papel no teste. */
  const E: Record<string, string> = {};
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const executar = (token: string, especificacao: unknown) => t.http().post('/api/relatorios/executar').set(auth(token)).send({ especificacao });
  const exportar = (token: string, especificacao: unknown, formato: string) => t.http().post('/api/relatorios/exportar').set(auth(token)).send({ especificacao, formato }).buffer(true).parse(binario);
  const catalogo = (token: string) => t.http().get('/api/relatorios/catalogo').set(auth(token)).expect(200);
  let mudarRegulacao: (ligada: boolean) => Promise<void>;

  beforeAll(async () => {
    t = await startTestApp('relatorios_construtor');
    d = await criarDados(t);
    const { db } = d;
    const { a, b } = d.unidades;
    const { alice, bento } = d.profissionais;
    const recepcao = d.usuarios.recepcao;
    const academico = (await db.user.create({ data: { cpf: completeCpf('900000301'), name: 'Caio Teste Acadêmico', passwordHash: 'x' }, select: { id: true } })).id;

    // Os atendimentos de origem (um em cada unidade), realizados.
    const atendimento = async (
      chave: string,
      dados: { unitId: string; paciente: number; responsavel: string; inicio: Date; appointmentId?: string; academicId?: string; status?: 'ENCERRADO' | 'EM_ATENDIMENTO'; lancado?: Date; dataPassada?: string },
    ) => {
      const e = await db.encounter.create({
        data: {
          unitId: dados.unitId,
          patientId: d.pacientes[dados.paciente]!.id,
          kind: 'AMBULATORIAL',
          status: dados.status ?? 'ENCERRADO',
          appointmentId: dados.appointmentId ?? null,
          responsibleId: dados.responsavel,
          academicId: dados.academicId ?? null,
          startedAt: dados.inicio,
          endedAt: (dados.status ?? 'ENCERRADO') === 'ENCERRADO' ? new Date(dados.inicio.getTime() + 20 * 60_000) : null,
          endedBy: (dados.status ?? 'ENCERRADO') === 'ENCERRADO' ? (dados.academicId ?? dados.responsavel) : null,
          lateEntryReason: dados.dataPassada ?? null,
          createdBy: recepcao,
          createdAt: dados.lancado ?? dados.inicio,
        },
        select: { id: true },
      });
      E[chave] = e.id;
      return e.id;
    };
    const assinar = (encounterId: string, autor: string, cbo: string, em: Date, procedimentos?: unknown[]) =>
      db.clinicalNote.create({ data: { encounterId, authorId: autor, role: 'MEDICO', cbo, kind: 'SOAP', status: 'ASSINADO', signedAt: em, data: procedimentos ? { procedimentos } : {} } });
    await assinar(await atendimento('origemA', { unitId: a, paciente: 0, responsavel: alice, inicio: deBrasilia('2031-03-10', '07:00') }), alice, '225125', deBrasilia('2031-03-10', '07:30'));
    await assinar(await atendimento('origemB', { unitId: b, paciente: 1, responsavel: bento, inicio: deBrasilia('2031-03-10', '07:00') }), bento, '225124', deBrasilia('2031-03-10', '07:30'));

    // Os agendamentos dos internos: na pediatria (unidade B) e na manhã (unidade A); a cadeia R1 → R2 na pediatria.
    const agendar = async (agenda: 'manha' | 'pediatria', diaHora: [string, string], paciente: number, status: string, extra: { rescheduledFromId?: string; criado?: Date } = {}) => {
      const inicio = deBrasilia(...diaHora);
      return (
        await db.appointment.create({
          data: {
            scheduleId: d.agendas[agenda],
            unitId: agenda === 'manha' ? a : b,
            requestingUnitId: agenda === 'manha' ? b : a,
            patientId: d.pacientes[paciente]!.id,
            professionalId: agenda === 'manha' ? alice : bento,
            date: new Date(`${diaHora[0]}T00:00:00Z`),
            startsAt: inicio,
            endsAt: new Date(inicio.getTime() + 20 * 60_000),
            seat: 1,
            kind: 'PRIMEIRA_CONSULTA',
            status: status as 'AGENDADO',
            channel: 'RECEPCAO',
            createdBy: recepcao,
            createdAt: extra.criado ?? deBrasilia('2031-03-10', '09:30'),
            rescheduledFromId: extra.rescheduledFromId ?? null,
          },
          select: { id: true },
        })
      ).id;
    };
    // A pessoa de cada encaminhamento é a de índice igual ao número dele (módulo 6).
    const pediatria = await agendar('pediatria', ['2031-03-11', '11:00'], 1, 'AGENDADO');
    const faltou = await agendar('manha', ['2031-03-11', '11:30'], 2, 'FALTOU');
    const r1 = await agendar('pediatria', ['2031-03-11', '12:00'], 5, 'REMARCADO');
    const r2 = await agendar('pediatria', ['2031-03-14', '12:00'], 5, 'ATENDIDO', { rescheduledFromId: r1, criado: deBrasilia('2031-03-11', '08:00') });
    await assinar(await atendimento('fimDaCadeia', { unitId: b, paciente: 5, responsavel: bento, inicio: deBrasilia('2031-03-14', '12:05'), appointmentId: r2 }), bento, '225124', deBrasilia('2031-03-14', '13:00'));

    // Os destinos: a pediatria interna (teste) e a cardiologia externa do catálogo da 0038.
    const interno = (
      await db.referralDestination.create({ data: { code: 'PEDIATRIA_TESTE', name: 'Pediatria (teste)', kind: 'ESPECIALIDADE', route: 'INTERNO', cbo: '225124', slotType: 'PRIMEIRA_CONSULTA' }, select: { id: true } })
    ).id;
    const externo = (await db.referralDestination.findUniqueOrThrow({ where: { code: 'CARDIOLOGIA' }, select: { id: true } })).id;
    const encaminhar = (n: number, dados: { unitId: string; origem: string; requester: string; route: 'INTERNO' | 'EXTERNO'; status: string; appointmentId?: string; criado: Date; prioridade?: string; extra?: object }) =>
      db.referral.create({
        data: {
          protocol: `ENC-2031-${String(n).padStart(6, '0')}`,
          patientId: d.pacientes[n % d.pacientes.length]!.id,
          encounterId: E[dados.origem]!,
          unitId: dados.unitId,
          destinationId: dados.route === 'INTERNO' ? interno : externo,
          destinationName: dados.route === 'INTERNO' ? 'Pediatria (teste)' : 'Cardiologia',
          route: dados.route,
          cbo: dados.route === 'INTERNO' ? '225124' : '225120',
          requesterId: dados.requester,
          requesterCbo: dados.requester === alice ? '225125' : '225124',
          priority: dados.prioridade ?? 'VERDE',
          reason: `Motivo sintético ${n}`,
          cid: 'J45',
          status: dados.status,
          appointmentId: dados.appointmentId ?? null,
          createdBy: dados.requester,
          createdAt: dados.criado,
          ...dados.extra,
        },
      });
    // 1: de A para a pediatria de B (agendado); 2: de B para a manhã de A (faltou); 3: de B, externo emitido; 4: de A,
    // externo realizado; 5: de A, a cadeia remarcada até o atendimento realizado em B; 6: de A, aguardando vaga.
    await encaminhar(1, { unitId: a, origem: 'origemA', requester: alice, route: 'INTERNO', status: 'AGENDADO', appointmentId: pediatria, criado: deBrasilia('2031-03-10', '08:00'), prioridade: 'AMARELA' });
    await encaminhar(2, { unitId: b, origem: 'origemB', requester: bento, route: 'INTERNO', status: 'AGENDADO', appointmentId: faltou, criado: deBrasilia('2031-03-10', '08:10') });
    await encaminhar(3, { unitId: b, origem: 'origemB', requester: bento, route: 'EXTERNO', status: 'EMITIDO', criado: deBrasilia('2031-03-10', '08:20') });
    await encaminhar(4, {
      unitId: a,
      origem: 'origemA',
      requester: alice,
      route: 'EXTERNO',
      status: 'REALIZADO',
      criado: deBrasilia('2031-03-10', '08:30'),
      extra: { externalScheduledAt: deBrasilia('2031-03-12', '14:00'), externalPlace: 'Hospital Sintético', performedAt: deBrasilia('2031-03-12', '15:00') },
    });
    await encaminhar(5, { unitId: a, origem: 'origemA', requester: alice, route: 'INTERNO', status: 'AGENDADO', appointmentId: r1, criado: deBrasilia('2031-03-10', '08:40'), prioridade: 'VERMELHA' });
    await encaminhar(6, { unitId: a, origem: 'origemA', requester: alice, route: 'INTERNO', status: 'AGUARDANDO_VAGA', criado: deBrasilia('2031-03-13', '16:00'), prioridade: 'AZUL' });

    // Os atendimentos do acadêmico na unidade A: validado pelo preceptor (com os procedimentos), enviado e esperando o
    // preceptor, e conduzindo; e um lançado com data passada.
    const validado = await atendimento('validado', { unitId: a, paciente: 3, responsavel: alice, academicId: academico, inicio: deBrasilia('2031-03-12', '07:00') });
    await db.clinicalNote.create({
      data: {
        encounterId: validado,
        authorId: alice,
        role: 'MEDICO',
        cbo: '225125',
        kind: 'SOAP',
        status: 'ASSINADO',
        academicId: academico,
        submittedAt: deBrasilia('2031-03-12', '07:15'),
        validatedBy: alice,
        signedAt: deBrasilia('2031-03-12', '09:00'),
        data: {
          procedimentos: [
            { codigo: '0301010064', quantidade: 2 },
            { codigo: '0301100039', quantidade: 1 },
          ],
        },
      },
    });
    const aguardando = await atendimento('aguardando', { unitId: a, paciente: 4, responsavel: alice, academicId: academico, inicio: deBrasilia('2031-03-12', '07:30') });
    await db.clinicalNote.create({
      data: { encounterId: aguardando, authorId: academico, role: 'ACADEMICO', cbo: '225125', kind: 'SOAP', status: 'RASCUNHO', academicId: academico, submittedAt: deBrasilia('2031-03-12', '07:45') },
    });
    await atendimento('conduzindo', { unitId: a, paciente: 5, responsavel: alice, academicId: academico, inicio: deBrasilia('2031-03-12', '08:00'), status: 'EM_ATENDIMENTO' });
    await assinar(
      await atendimento('dataPassada', { unitId: a, paciente: 5, responsavel: alice, inicio: deBrasilia('2031-03-11', '07:00'), lancado: deBrasilia('2031-03-13', '10:00'), dataPassada: 'Sistema fora do ar (teste)' }),
      alice,
      '225125',
      deBrasilia('2031-03-13', '10:05'),
      [{ codigo: '0301010064', quantidade: 3 }],
    );

    // Um atendimento importado do sistema anterior (fora da semana dos outros testes) e os campos codificados de uma
    // pessoa (indígena com a etnia, estrangeira, escolaridade, trabalho, ocupação e situação de rua).
    E.importado = (
      await db.encounter.create({
        data: {
          unitId: a,
          patientId: d.pacientes[2]!.id,
          kind: 'AMBULATORIAL',
          status: 'ENCERRADO',
          responsibleId: alice,
          startedAt: deBrasilia('2031-02-03', '07:00'),
          endedAt: deBrasilia('2031-02-03', '07:20'),
          createdBy: recepcao,
          createdAt: deBrasilia('2031-02-03', '07:00'),
          legacySource: 'TESTE',
          legacyCode: 'AT-77',
        },
        select: { id: true },
      })
    ).id;
    await db.patient.update({
      where: { id: d.pacientes[3]!.id },
      data: { racaCor: '05', etnia: '0105', nationality: '045', education: '10', workSituation: '07', occupationCbo: '715505', homeless: true },
    });

    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcaoA = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
    recepcaoB = await t.login('recepcao', UNIDADE_B, 'RECEPCAO');

    const login = await t.http().post('/api/platform/login').send({ email: 'plataforma@omnisaude.dev', password: 'OmniSaude2026' }).expect(200);
    const plataforma = { authorization: `Bearer ${login.body.token}` };
    const instituicao = ((await t.http().get('/api/platform/tenants').set(plataforma)).body as { id: string; slug: string }[]).find((x) => x.slug === t.slug)!;
    mudarRegulacao = async (ligada) => {
      await t
        .http()
        .patch(`/api/platform/tenants/${instituicao.id}`)
        .set(plataforma)
        .send({ settings: { regulacaoEnabled: ligada } })
        .expect(200);
    };
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('o catálogo traz a fonte Encaminhamentos e as Solicitações à regulação, a chave ligada e nenhuma fonte desligada', async () => {
    const g = (await catalogo(gestora)).body;
    expect(g.fontes.map((f: { chave: string; escopo: string }) => `${f.chave}:${f.escopo}`)).toEqual([
      'pessoas:rede',
      'agendamentos:rede',
      'remarcacoes:rede',
      'vagas:rede',
      'atendimentos:rede',
      'referencias:rede',
      'encaminhamentos:rede',
      'conferencia:rede',
    ]);
    const fonte = (chave: string) => g.fontes.find((f: { chave: string }) => f.chave === chave);
    expect(fonte('referencias')).toMatchObject({ rotulo: 'Encaminhamentos' });
    expect(fonte('encaminhamentos')).toMatchObject({ rotulo: 'Solicitações à regulação', exigeChave: 'regulacao' });
    expect(g).toMatchObject({ chaves: { regulacao: true }, fontesDesligadas: [] });
    // O CID é clínico: a gestão (sem prontuario.ler) não o vê.
    expect(fonte('referencias').campos.map((c: { chave: string }) => c.chave)).not.toContain('cid');
    const r = (await catalogo(recepcaoA)).body;
    expect(r.fontes.find((f: { chave: string }) => f.chave === 'referencias')).toMatchObject({ escopo: 'unidade' });
  });

  it('encaminhamentos: o escopo e a situação da tela (enviados e recebidos), a data e o agendamento do fim da cadeia', async () => {
    const g = await executar(gestora, ENCAMINHAMENTOS).expect(200);
    expect(g.body.escopo).toEqual({ tipo: 'rede', unidade: null });
    expect(g.body.linhas.map((l: Linha) => [l.protocolo, l.via, l.situacao, l.agendado_para])).toEqual([
      ['ENC-2031-000001', 'INTERNO', 'AGENDADO', '2031-03-11T11:00'],
      ['ENC-2031-000002', 'INTERNO', 'NAO_COMPARECEU', '2031-03-11T11:30'],
      ['ENC-2031-000003', 'EXTERNO', 'EMITIDO', null],
      ['ENC-2031-000004', 'EXTERNO', 'REALIZADO', '2031-03-12T14:00'],
      // A cadeia: o agendamento remarcado (11/03) seguiu para o de 14/03, atendido e realizado.
      ['ENC-2031-000005', 'INTERNO', 'REALIZADO', '2031-03-14T12:00'],
      ['ENC-2031-000006', 'INTERNO', 'AGUARDANDO_VAGA', null],
    ]);
    expect(g.body.linhas[0]).toMatchObject({ encaminhado_em: '2031-03-10T08:00', destino: 'Pediatria (teste)', prioridade: 'AMARELA', paciente: d.pacientes[1]!.nome });

    // A recepção roda o modelo compartilhado pela gestão: só o que a tela de Encaminhamentos mostra na unidade dela (os
    // enviados e os recebidos), com a mesma situação.
    const modelo = await t.http().post('/api/relatorios/modelos').set(auth(gestora)).send({ nome: 'Encaminhamentos da semana', especificacao: ENCAMINHAMENTOS, compartilhado: true }).expect(201);
    const naTela = async (token: string) => {
      const itens: { protocolo: string; exibida: string }[] = [];
      for (const lado of ['ENVIADOS', 'RECEBIDOS']) itens.push(...(await t.http().get(`/api/encaminhamentos?lado=${lado}&de=2031-03-10&ate=2031-03-14&porPagina=200`).set(auth(token)).expect(200)).body.itens);
      return [...new Map(itens.map((i) => [i.protocolo, i.exibida])).entries()].sort();
    };
    for (const [token, unidade, esperado] of [
      [recepcaoA, UNIDADE_A, ['ENC-2031-000001', 'ENC-2031-000002', 'ENC-2031-000004', 'ENC-2031-000005', 'ENC-2031-000006']],
      [recepcaoB, UNIDADE_B, ['ENC-2031-000001', 'ENC-2031-000002', 'ENC-2031-000003', 'ENC-2031-000005']],
    ] as const) {
      const r = await t.http().post(`/api/relatorios/modelos/${modelo.body.id}/executar`).set(auth(token)).send({}).expect(200);
      expect(r.body.escopo).toMatchObject({ tipo: 'unidade', unidade: { nome: unidade } });
      expect(r.body.linhas.map((l: Linha) => l.protocolo)).toEqual(esperado);
      expect(r.body.linhas.map((l: Linha) => [l.protocolo, l.situacao])).toEqual(await naTela(token));
    }
  });

  it('encaminhamentos: os campos novos filtram, agrupam, contam e ordenam', async () => {
    const filtrado = await executar(gestora, {
      ...ENCAMINHAMENTOS,
      colunas: [{ campo: 'protocolo' }, { campo: 'unidade_destino' }, { campo: 'realizado_em' }, { campo: 'dias_ate_realizacao' }, { campo: 'agendamento_codigo' }],
      filtros: [{ campo: 'situacao', operador: 'igual', valores: ['REALIZADO', 'NAO_COMPARECEU'] }],
      ordenacao: [{ campo: 'agendado_para', direcao: 'desc' }],
    }).expect(200);
    expect(filtrado.body.linhas.map((l: Linha) => [l.protocolo, l.unidade_destino, l.realizado_em, l.dias_ate_realizacao])).toEqual([
      ['ENC-2031-000005', UNIDADE_B, '2031-03-14T13:00', 4],
      ['ENC-2031-000004', null, '2031-03-12T15:00', 2],
      ['ENC-2031-000002', UNIDADE_A, null, null],
    ]);
    const sintetico = await executar(gestora, {
      v: 1,
      fonte: 'referencias',
      modo: 'sintetico',
      periodo: SEMANA,
      agrupamentos: [{ campo: 'via' }, { campo: 'situacao' }],
      totalizadores: [
        { id: 'n', funcao: 'contagem' },
        { id: 'urgentes', funcao: 'contagem', condicoes: [{ campo: 'prioridade', operador: 'igual', valores: ['VERMELHA', 'AMARELA'] }] },
      ],
      totalGeral: true,
    }).expect(200);
    expect(sintetico.body.linhas).toEqual([
      { via: 'INTERNO', situacao: 'AGUARDANDO_VAGA', n: 1, urgentes: 0 },
      { via: 'INTERNO', situacao: 'AGENDADO', n: 1, urgentes: 1 },
      { via: 'INTERNO', situacao: 'NAO_COMPARECEU', n: 1, urgentes: 0 },
      { via: 'INTERNO', situacao: 'REALIZADO', n: 1, urgentes: 1 },
      { via: 'EXTERNO', situacao: 'EMITIDO', n: 1, urgentes: 0 },
      { via: 'EXTERNO', situacao: 'REALIZADO', n: 1, urgentes: 0 },
    ]);
    expect(sintetico.body.totalGeral).toEqual({ n: 6, urgentes: 2 });
    // O período por outra data (o realizado em) e o CID recusado para quem não lê prontuário.
    const realizados = await executar(gestora, { ...ENCAMINHAMENTOS, periodo: { ...SEMANA, campo: 'realizado_em' } }).expect(200);
    expect(realizados.body.linhas.map((l: Linha) => l.protocolo)).toEqual(['ENC-2031-000004', 'ENC-2031-000005']);
    const cid = await executar(gestora, { ...ENCAMINHAMENTOS, colunas: [{ campo: 'protocolo' }, { campo: 'cid' }] }).expect(403);
    expect(cid.body.code).toBe('CAMPO_NAO_PERMITIDO');
  });

  it('atendimentos: o acadêmico, a revisão do preceptor, a situação da tela, o lançado com data passada e os procedimentos', async () => {
    const base = { v: 1, fonte: 'atendimentos', periodo: SEMANA, filtros: [{ campo: 'unidade', operador: 'igual', valores: [d.unidades.a] }] };
    const r = await executar(gestora, {
      ...base,
      colunas: ['atendimento_codigo', 'situacao_tela', 'academico', 'revisao_preceptor', 'validado_por', 'validado_em', 'encerrado_por', 'lancado_em', 'data_passada', 'procedimentos'].map((campo) => ({ campo })),
      filtros: [...base.filtros, { campo: 'revisao_preceptor', operador: 'diferente', valores: ['SEM_ACADEMICO'] }],
      ordenacao: [{ campo: 'lancado_em' }],
    }).expect(200);
    expect(r.body.linhas.map(({ atendimento_codigo: _c, ...l }: Linha) => l)).toEqual([
      {
        situacao_tela: 'REALIZADO',
        academico: 'Caio Teste Acadêmico',
        revisao_preceptor: 'VALIDADO',
        validado_por: 'Alice Teste Relatório',
        validado_em: '2031-03-12T09:00',
        encerrado_por: 'Caio Teste Acadêmico',
        lancado_em: '2031-03-12T07:00',
        data_passada: false,
        procedimentos: 3,
      },
      {
        situacao_tela: 'AGUARDANDO_PRECEPTOR',
        academico: 'Caio Teste Acadêmico',
        revisao_preceptor: 'AGUARDANDO_PRECEPTOR',
        validado_por: null,
        validado_em: null,
        encerrado_por: 'Caio Teste Acadêmico',
        lancado_em: '2031-03-12T07:30',
        data_passada: false,
        procedimentos: 0,
      },
      {
        situacao_tela: 'EM_ATENDIMENTO',
        academico: 'Caio Teste Acadêmico',
        revisao_preceptor: 'COM_ACADEMICO',
        validado_por: null,
        validado_em: null,
        encerrado_por: null,
        lancado_em: '2031-03-12T08:00',
        data_passada: false,
        procedimentos: 0,
      },
    ]);
    const passada = await executar(gestora, {
      ...base,
      colunas: [{ campo: 'data' }, { campo: 'lancado_em' }, { campo: 'procedimentos' }],
      filtros: [...base.filtros, { campo: 'data_passada', operador: 'igual', valores: [true] }],
    }).expect(200);
    expect(passada.body.linhas).toEqual([{ data: '2031-03-11', lancado_em: '2031-03-13T10:00', procedimentos: 3 }]);
    const porRevisao = await executar(gestora, {
      ...base,
      modo: 'sintetico',
      agrupamentos: [{ campo: 'revisao_preceptor' }],
      totalizadores: [
        { id: 'n', funcao: 'contagem' },
        { id: 'proc', funcao: 'soma', campo: 'procedimentos' },
      ],
    }).expect(200);
    const porValor = Object.fromEntries(porRevisao.body.linhas.map((l: Linha) => [l.revisao_preceptor, [l.n, l.proc]]));
    expect(porValor).toMatchObject({ VALIDADO: [1, 3], AGUARDANDO_PRECEPTOR: [1, 0], COM_ACADEMICO: [1, 0] });
    expect(porValor.SEM_ACADEMICO[0]).toBeGreaterThan(0);
  });

  it('o que as telas mostram e entrou na correção: a agenda e o profissional do interno, o importado e a agenda do atendimento, a pessoa codificada', async () => {
    // Encaminhamentos: a agenda e o profissional do agendamento do interno (o do fim da cadeia), como a lista e o detalhe.
    const agenda = await executar(gestora, {
      ...ENCAMINHAMENTOS,
      colunas: ['protocolo', 'cbo', 'agenda', 'agenda_codigo', 'profissional_agendamento', 'profissional_agendamento_codigo'].map((campo) => ({ campo })),
    }).expect(200);
    expect(agenda.body.colunas.find((c: { chave: string }) => c.chave === 'cbo').rotulo).toBe('CBO do destino');
    expect(agenda.body.linhas.map((l: Linha) => [l.protocolo, l.agenda, l.agenda_codigo, l.profissional_agendamento, l.profissional_agendamento_codigo])).toEqual([
      ['ENC-2031-000001', 'Pediatria', '10002', 'Bento Teste Relatório', null],
      ['ENC-2031-000002', 'Clínica geral manhã', '9001', 'Alice Teste Relatório', '7001'],
      ['ENC-2031-000003', null, null, null, null],
      ['ENC-2031-000004', null, null, null, null],
      ['ENC-2031-000005', 'Pediatria', '10002', 'Bento Teste Relatório', null],
      ['ENC-2031-000006', null, null, null, null],
    ]);
    const porAgenda = await executar(gestora, { ...ENCAMINHAMENTOS, colunas: [{ campo: 'protocolo' }], filtros: [{ campo: 'agenda', operador: 'igual', valores: [d.agendas.pediatria] }] }).expect(200);
    expect(porAgenda.body.linhas.map((l: Linha) => l.protocolo)).toEqual(['ENC-2031-000001', 'ENC-2031-000005']);

    // Atendimentos: o importado (fora da semana) e a agenda do atendimento que veio da agenda.
    const fevereiro = { tipo: 'absoluto', de: '2031-02-01', ate: '2031-03-14' } as const;
    const importados = await executar(gestora, {
      v: 1,
      fonte: 'atendimentos',
      periodo: fevereiro,
      colunas: [{ campo: 'data' }, { campo: 'importado' }],
      filtros: [{ campo: 'importado', operador: 'igual', valores: [true] }],
    }).expect(200);
    expect(importados.body.linhas).toEqual([{ data: '2031-02-03', importado: true }]);
    const comAgenda = await executar(gestora, {
      v: 1,
      fonte: 'atendimentos',
      periodo: SEMANA,
      colunas: [{ campo: 'data' }, { campo: 'agenda' }, { campo: 'agenda_codigo' }, { campo: 'importado' }],
      filtros: [{ campo: 'agenda', operador: 'igual', valores: [d.agendas.pediatria] }],
      ordenacao: [{ campo: 'inicio' }],
    }).expect(200);
    expect(comAgenda.body.linhas).toEqual([
      { data: '2031-03-10', agenda: 'Pediatria', agenda_codigo: '10002', importado: false },
      { data: '2031-03-14', agenda: 'Pediatria', agenda_codigo: '10002', importado: false },
    ]);
    const semAgenda = await executar(gestora, { v: 1, fonte: 'atendimentos', periodo: SEMANA, colunas: [{ campo: 'agendado' }], filtros: [{ campo: 'agenda', operador: 'vazio' }] }).expect(200);
    expect(semAgenda.body.linhas.length).toBeGreaterThan(0);
    expect(semAgenda.body.linhas.every((l: Linha) => l.agendado === false)).toBe(true);

    // Pessoas: os campos codificados do cadastro, no filtro, na coluna e no CSV com os rótulos.
    const pessoa = { v: 1, fonte: 'pessoas', colunas: ['nome', 'etnia', 'nacionalidade', 'escolaridade', 'situacao_trabalho', 'ocupacao', 'situacao_rua'].map((campo) => ({ campo })) };
    const naRua = await executar(gestora, { ...pessoa, filtros: [{ campo: 'situacao_rua', operador: 'igual', valores: [true] }] }).expect(200);
    expect(naRua.body.linhas).toEqual([{ nome: d.pacientes[3]!.nome, etnia: '0105', nacionalidade: '045', escolaridade: '10', situacao_trabalho: '07', ocupacao: '715505', situacao_rua: true }]);
    const estrangeiras = await executar(gestora, { ...pessoa, colunas: [{ campo: 'nome' }], filtros: [{ campo: 'nacionalidade', operador: 'diferente', valores: ['010'] }] }).expect(200);
    expect(estrangeiras.body.linhas).toEqual([{ nome: d.pacientes[3]!.nome }]);
    const csv = lerCsv((await exportar(gestora, { ...pessoa, filtros: [{ campo: 'situacao_rua', operador: 'igual', valores: [true] }] }, 'csv').expect(200)).body.toString('utf8'));
    expect(csv).toEqual([
      ['Nome', 'Etnia', 'Nacionalidade', 'Escolaridade', 'Situação no mercado de trabalho', 'Ocupação (CBO)', 'Em situação de rua'],
      [d.pacientes[3]!.nome, '0105', '045', 'Ensino médio', 'Desempregado', '715505', 'Sim'],
    ]);
  });

  it('exporta os encaminhamentos em CSV, XLSX e PDF, com os rótulos da tela', async () => {
    const csv = await exportar(gestora, ENCAMINHAMENTOS, 'csv').expect(200);
    const linhas = lerCsv(csv.body.toString('utf8'));
    expect(linhas[0]).toEqual(['Protocolo', 'Encaminhado em', 'Destino', 'Via', 'Prioridade', 'Situação', 'Paciente', 'Agendado para']);
    expect(linhas.slice(1).map((l) => [l[0], l[3], l[4], l[5]])).toEqual([
      ['ENC-2031-000001', 'Interno', 'Urgência', 'Agendado'],
      ['ENC-2031-000002', 'Interno', 'Prioridade', ROTULOS_SITUACAO_ENCAMINHAMENTO.NAO_COMPARECEU],
      ['ENC-2031-000003', 'Externo', 'Prioridade', 'Guia emitida'],
      ['ENC-2031-000004', 'Externo', 'Prioridade', 'Realizado'],
      ['ENC-2031-000005', 'Interno', 'Emergência', 'Realizado'],
      ['ENC-2031-000006', 'Interno', 'Eletivo', 'Aguardando vaga'],
    ]);
    const xlsx = await exportar(gestora, ENCAMINHAMENTOS, 'xlsx').expect(200);
    expect(xlsx.body.subarray(0, 2).toString()).toBe('PK');
    const pdf = await exportar(gestora, ENCAMINHAMENTOS, 'pdf').expect(200);
    expect((await PDFDocument.load(pdf.body)).getPageCount()).toBeGreaterThan(0);
    const texto = textoDoPdf(pdf.body);
    for (const trecho of ['ENC-2031-000002', 'Não compareceu', 'Agendado para']) expect(texto).toContain(trecho);
  });

  it('a regulação desligada: as Solicitações à regulação saem do catálogo; a especificação, o modelo salvo e o histórico dela são recusados com a mensagem; e voltam', async () => {
    // Antes: a gestão roda e salva o relatório da regulação (fica no histórico).
    await executar(gestora, REGULACAO).expect(200);
    const modelo = await t.http().post('/api/relatorios/modelos').set(auth(gestora)).send({ nome: 'Solicitações da semana', especificacao: REGULACAO, compartilhado: true }).expect(201);
    expect(modelo.body).toMatchObject({ fonte: 'encaminhamentos', disponivel: true });
    const doHistorico = (await t.http().get('/api/relatorios/historico').set(auth(gestora)).expect(200)).body.itens.find((i: { fonte: string; acao: string }) => i.fonte === 'encaminhamentos' && i.acao === 'EXECUTAR');
    expect(doHistorico).toBeDefined();

    await mudarRegulacao(false);
    try {
      const g = (await catalogo(gestora)).body;
      expect(g.fontes.map((f: { chave: string }) => f.chave)).not.toContain('encaminhamentos');
      expect(g.fontes.map((f: { chave: string }) => f.chave)).toContain('referencias');
      expect(g.chaves).toEqual({ regulacao: false });
      expect(g.fontesDesligadas).toEqual([{ chave: 'encaminhamentos', rotulo: 'Solicitações à regulação', motivo: DESLIGADA }]);
      expect(g.fontesDesligadas).toEqual(fontesDesligadas(ROLE_PERMISSIONS.GESTOR, { regulacao: false }));
      // A recepção (com regulacao.ler) também é avisada.
      expect((await catalogo(recepcaoA)).body.fontesDesligadas.map((f: { chave: string }) => f.chave)).toEqual(['encaminhamentos']);

      const recusas = await d.db.auditEntry.count({ where: { action: ACOES_AUDITORIA_RELATORIO.recusar } });
      expect((await executar(gestora, REGULACAO).expect(403)).body).toMatchObject({ code: 'FONTE_NAO_PERMITIDA', message: DESLIGADA });
      expect((await exportar(gestora, REGULACAO, 'csv').expect(403)).body.toString('utf8')).toContain(DESLIGADA);
      // O histórico continua com a execução; repeti-la (a especificação gravada) dá a mesma recusa.
      expect((await executar(gestora, doHistorico.especificacao).expect(403)).body.message).toBe(DESLIGADA);
      // O modelo salvo continua na lista, indisponível com o motivo; executar e exportar são recusados.
      const lista = (await t.http().get('/api/relatorios/modelos').set(auth(gestora)).expect(200)).body.itens.find((i: { id: string }) => i.id === modelo.body.id);
      expect(lista).toMatchObject({ disponivel: false, impedimento: 'acesso', motivo: DESLIGADA });
      expect((await t.http().get(`/api/relatorios/modelos/${modelo.body.id}`).set(auth(recepcaoA)).expect(200)).body).toMatchObject({ disponivel: false, motivo: DESLIGADA });
      expect((await t.http().post(`/api/relatorios/modelos/${modelo.body.id}/executar`).set(auth(recepcaoA)).send({}).expect(403)).body).toMatchObject({ code: 'FONTE_NAO_PERMITIDA', message: DESLIGADA });
      expect((await t.http().post(`/api/relatorios/modelos/${modelo.body.id}/exportar`).set(auth(gestora)).send({ formato: 'csv' }).expect(403)).body.code).toBe('FONTE_NAO_PERMITIDA');
      expect(await d.db.auditEntry.count({ where: { action: ACOES_AUDITORIA_RELATORIO.recusar } })).toBe(recusas + 5);
      // As outras fontes seguem: os encaminhamentos do atendimento não dependem da regulação.
      expect((await executar(gestora, ENCAMINHAMENTOS).expect(200)).body.totalLinhas).toBe(6);
    } finally {
      await mudarRegulacao(true);
    }
    expect((await catalogo(gestora)).body).toMatchObject({ chaves: { regulacao: true }, fontesDesligadas: [] });
    expect((await t.http().get(`/api/relatorios/modelos/${modelo.body.id}`).set(auth(gestora)).expect(200)).body).toMatchObject({ disponivel: true, motivo: null });
    await executar(gestora, REGULACAO).expect(200);
  });

  it('os tipos de vaga da instituição no PDF: o construtor lê a lista de opções e avisa o que o PDF da API imprime (a reverificação 2)', async () => {
    // Tipos inventados de começo igual, cadastrados pela agenda, nos quatro agendamentos de 10/03 da unidade A (#1 a #4).
    // Antes, o PDF media a coluna do tipo com eles e o aviso do construtor só com os do sistema: a tela dizia que cabia, e
    // o PDF saía com a página inteira estreita ("Agend…") e os quatro tipos em dois textos ("Fisiote…", "Consul…").
    const tipos = [
      { codigo: 'FISIO_AVALIACAO', rotulo: 'Fisioterapia - avaliação' },
      { codigo: 'FISIO_SESSAO', rotulo: 'Fisioterapia - sessão' },
      { codigo: 'ENF_CONSULTA', rotulo: 'Consulta de enfermagem' },
      { codigo: 'ENF_PUERICULTURA', rotulo: 'Consulta de enfermagem - puericultura' },
      { codigo: 'ENF_PRE_NATAL', rotulo: 'Consulta de enfermagem - pré-natal' },
    ];
    for (const tipo of tipos) await t.http().post('/api/agenda/tipos-vaga').set(auth(gestora)).send(tipo).expect(201);
    const usados = ['FISIO_AVALIACAO', 'FISIO_SESSAO', 'ENF_PUERICULTURA', 'ENF_PRE_NATAL'];
    for (const [i, kind] of usados.entries()) await d.db.appointment.update({ where: { id: d.agendamentos[i]! }, data: { kind } });
    // O que o construtor lê: a lista de opções dos tipos de vaga (a mesma rota dos filtros).
    const itens: OpcaoLista[] = (await t.http().get('/api/relatorios/opcoes/tipos_vaga?limite=200').set(auth(gestora)).expect(200)).body.itens;
    expect(itens.map((o) => o.rotulo)).toEqual(expect.arrayContaining(tipos.map((x) => x.rotulo)));
    const cadastro = { tipos_vaga: itens };
    const nomeDoTipo = new Map(itens.map((o) => [o.valor, o.rotulo]));
    const medir = (texto: string) => medirTextoPdf(texto, 'regular', PAGINA_PDF.corpo);

    const listas = [
      ['data_agendada', 'hora_inicial', 'situacao', 'unidade_realizadora', 'profissional', 'paciente', 'tipo', 'canal_cancelamento', 'atendimento_situacao', 'protocolo_regulacao', 'hora_final'],
      ['data_agendada', 'hora_inicial', 'situacao', 'unidade_realizadora', 'profissional', 'paciente', 'tipo', 'cbo', 'ficha', 'chegada_em', 'hora_final', 'protocolo_regulacao'],
    ];
    const extras = [
      ['posicao', 'falta_em', 'paciente_faixa_etaria', 'paciente_idade', 'data_hora_agendada'],
      ['unidade_solicitante_cnes', 'paciente_uf', 'remarcacao', 'canal', 'atendimento_codigo'],
    ];
    for (const [i, lista] of listas.entries()) {
      const campos = [...lista, ...extras[i]!];
      const nome = `${campos.length} colunas`;
      const especificacao = {
        v: 1,
        fonte: 'agendamentos',
        periodo: { tipo: 'absoluto', campo: 'data_agendada', de: '2031-03-01', ate: '2031-03-31' },
        colunas: campos.map((campo) => ({ campo })),
        filtros: [{ campo: 'tipo', operador: 'igual', valores: usados }],
        ordenacao: [{ campo: 'data_agendada' }, { campo: 'hora_inicial' }],
      };
      const r = await executar(gestora, especificacao).expect(200);
      expect(r.body.totalLinhas, nome).toBe(4);
      // O aviso do construtor (avisoDoPdf: colunasNoPdf com o cadastro), na especificação normalizada.
      const tela = colunasNoPdf(r.body.especificacao, { cadastro })!;
      expect(avisoDasColunasNoPdf(tela), nome).toBe('No PDF, o texto de Tipo de vaga sai cortado, e valores diferentes podem sair iguais. Tire colunas ou exporte em XLSX ou CSV.');
      // O PDF imprime o que a tela previu: cada célula cortada na largura que a tela calculou. Os quatro tipos saem em dois
      // textos (o aviso é verdadeiro); as situações, legíveis.
      const pdf = textoDoPdf((await exportar(gestora, especificacao, 'pdf').expect(200)).body)
        .replace(/\x85/g, '…')
        .split('\n');
      const maximo = (chave: string) => tela.colunas.find((c) => c.chave === chave)!.largura - 2 * PAGINA_PDF.espacoCelula;
      const nomes = r.body.linhas.map((l: Linha) => nomeDoTipo.get(l.tipo as string)!);
      const previstos: string[] = nomes.map((n: string) => cortarTextoPdf(n, maximo('tipo'), medir));
      expect(new Set(previstos).size, nome).toBe(2);
      expect(
        pdf.filter((x) => previstos.includes(x)),
        nome,
      ).toHaveLength(4);
      const situacoes = r.body.linhas.map((l: Linha) => ROTULOS_SITUACAO_AGENDAMENTO[l.situacao as keyof typeof ROTULOS_SITUACAO_AGENDAMENTO]);
      for (const s of situacoes) expect(pdf, nome).toContain(cortarTextoPdf(s, maximo('situacao'), medir));
      expect(tela.colunas.find((c) => c.chave === 'situacao')!.espremida, nome).toBe(false);
      // A tela e o CSV têm os nomes inteiros.
      const csv = (await exportar(gestora, especificacao, 'csv').expect(200)).body.toString('utf8');
      for (const n of nomes) expect(csv, nome).toContain(n);
    }
  });
});
