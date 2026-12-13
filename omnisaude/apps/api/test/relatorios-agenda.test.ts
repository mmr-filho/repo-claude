import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RelatoriosService } from '../src/modules/relatorios/relatorios.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, CODIGOS, contextoDoPapel, criarDados, deBrasilia, lerCsv, textoDoPdf, TIPO_DA_INSTITUICAO, UNIDADE_A, UNIDADE_B, USUARIO_ANTIGO, type DadosRelatorios } from './helpers/relatorios';

const enabled = await pgAvailable();

/*
 * Os relatórios sobre a agenda da entrega 2 (0036), com os dados de helpers/relatorios.ts (março de 2031): as vagas de
 * cada agenda por dia (a linha do dia), as remarcações (o histórico do agendamento), os códigos de exibição e a ordem
 * numérica deles, o prontuário da unidade realizadora, o tipo de vaga da instituição (pelo nome, também nos arquivos), os
 * canais, quem marcou sem usuário, o "Sem Agenda" da conferência e a remarcação importada entre unidades (o último teste:
 * ele acrescenta dados).
 */

const SEMANAS = { tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-21' } as const;
type Linha = Record<string, unknown>;

describe.runIf(enabled)('relatórios sobre a agenda da entrega 2', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const linhas = async (token: string, especificacao: Record<string, unknown>): Promise<Linha[]> => {
    const r = await t.http().post('/api/relatorios/executar').set(auth(token)).send({ especificacao }).expect(200);
    return r.body.linhas as Linha[];
  };
  /** A recepção não monta relatório (sem relatorios.personalizar): o escopo dela é conferido no serviço, como no modelo. */
  const daRecepcao = async (unidade: 'a' | 'b', especificacao: Record<string, unknown>): Promise<Linha[]> => {
    const ctx = await contextoDoPapel(t, d, 'RECEPCAO', d.unidades[unidade], d.usuarios.recepcao);
    return (await t.app.get(RelatoriosService).executar(ctx, { especificacao: especificacao as never, pagina: 1 })).linhas as Linha[];
  };
  const colunas = (...campos: string[]) => campos.map((campo) => ({ campo }));

  beforeAll(async () => {
    t = await startTestApp('relatorios_agenda');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('vagas do dia: a grade, as fechadas, as cotas, as utilizadas sem o encaixe, o restante (até negativo), as reservas e a origem', async () => {
    const VAGAS = {
      v: 1,
      fonte: 'vagas',
      periodo: SEMANAS,
      colunas: colunas('data', 'agenda_codigo', 'vagas', 'vagas_fechadas', 'cotas', 'utilizadas', 'encaixes', 'restante', 'dia_fechado', 'motivo_fechamento', 'unidades_solicitantes', 'vagas_reservadas', 'origem'),
      ordenacao: [{ campo: 'data' }, { campo: 'agenda_codigo' }],
    };
    const r = await linhas(gestora, VAGAS);
    const compacta = (l: Linha) => [l.data, l.agenda_codigo, l.vagas, l.vagas_fechadas, l.cotas, l.utilizadas, l.encaixes, l.restante, l.dia_fechado, l.motivo_fechamento, l.vagas_reservadas, l.origem].join(' ');
    // A agenda 9001 vem antes da 10001 (a ordem do código é numérica).
    expect(r.map(compacta)).toEqual([
      '2031-03-10 9001 6 0 6 3 0 3 false  0 GRADE',
      '2031-03-10 10001 4 0 4 0 0 4 false  0 GRADE',
      '2031-03-10 10002 4 0 4 1 0 3 false  3 GRADE',
      '2031-03-11 9001 6 0 6 0 0 6 false  0 GRADE',
      '2031-03-11 10001 4 0 4 0 0 4 false  0 GRADE',
      '2031-03-11 10002 4 0 4 1 0 3 false  0 GRADE',
      '2031-03-12 9001 6 0 6 1 0 5 false  0 GRADE',
      '2031-03-12 10001 4 0 4 1 0 3 false  0 GRADE',
      '2031-03-12 10002 4 4 0 0 0 0 true FERIADO 0 GRADE',
      '2031-03-13 9001 6 6 0 0 0 0 true BLOQUEIO 0 GRADE',
      '2031-03-13 10001 4 0 4 0 0 4 false  0 GRADE',
      '2031-03-13 10002 4 0 4 1 0 3 false  0 LEGADO',
      '2031-03-14 9001 6 0 6 1 0 5 false  0 GRADE',
      '2031-03-14 10001 4 0 4 0 0 4 false  0 GRADE',
      '2031-03-14 10002 4 0 4 0 0 4 false  0 GRADE',
      // O remarcado (r0) e o cancelado não ocupam a vaga.
      '2031-03-17 9001 6 0 6 0 0 6 false  0 GRADE',
      '2031-03-18 10002 4 0 4 0 0 4 false  0 GRADE',
      // O encaixe fica à parte: não gasta cota.
      '2031-03-19 9001 6 0 6 1 1 5 false  0 GRADE',
      '2031-03-20 10002 4 0 4 1 0 3 false  0 GRADE',
      // O dia fechou depois de marcado: o restante fica negativo.
      '2031-03-21 9001 6 6 0 1 0 -1 true AUSENCIA 0 GRADE',
    ]);
    expect(r[2]?.unidades_solicitantes).toBe('9990044-UBS Externa Teste (1), 9990028-UBS Teste Relatórios B (2)');
    expect(r.filter((l) => l.unidades_solicitantes !== null)).toHaveLength(1);
    // Só a categoria do fechamento: o motivo digitado no bloqueio e na ausência (e o nome do feriado) não sai.
    const texto = JSON.stringify(r);
    for (const digitado of ['Reunião de equipe', 'Descanso programado', 'Aniversário da cidade', 'Bloqueio:', 'Férias:']) expect(texto).not.toContain(digitado);

    // Filtros pela categoria e pelo dia fechado; a recepção vê só as agendas da unidade dela.
    const ausencia = await linhas(gestora, { ...VAGAS, filtros: [{ campo: 'motivo_fechamento', operador: 'igual', valores: ['AUSENCIA', 'BLOQUEIO'] }] });
    expect(ausencia.map((l) => `${l.data} ${l.agenda_codigo}`)).toEqual(['2031-03-13 9001', '2031-03-21 9001']);
    const abertos = await linhas(gestora, {
      ...VAGAS,
      filtros: [
        { campo: 'dia_fechado', operador: 'igual', valores: [false] },
        { campo: 'restante', operador: 'menor', valores: [4] },
      ],
    });
    expect(abertos.map((l) => `${l.data} ${l.agenda_codigo} ${l.restante}`)).toEqual(['2031-03-10 9001 3', '2031-03-10 10002 3', '2031-03-11 10002 3', '2031-03-12 10001 3', '2031-03-13 10002 3', '2031-03-20 10002 3']);
    expect(new Set((await daRecepcao('a', VAGAS)).map((l) => l.agenda_codigo))).toEqual(new Set([String(CODIGOS.agendas.manha), String(CODIGOS.agendas.tarde)]));
    expect(new Set((await daRecepcao('b', VAGAS)).map((l) => l.agenda_codigo))).toEqual(new Set([String(CODIGOS.agendas.pediatria)]));
  });

  it('agendamentos: os códigos (em ordem numérica), o prontuário da realizadora, o tipo de vaga, o canal, o encaixe e quem marcou', async () => {
    const AGENDAMENTOS = {
      v: 1,
      fonte: 'agendamentos',
      periodo: SEMANAS,
      colunas: colunas(
        'agendamento_codigo',
        'agendamento_codigo_legado',
        'agenda_codigo',
        'unidade_realizadora_codigo',
        'unidade_solicitante_codigo',
        'profissional_codigo',
        'paciente_codigo',
        'prontuario',
        'tipo',
        'tipo_nome',
        'canal',
        'situacao',
        'encaixe',
        'posicao',
        'marcado_por',
        'remarcacao',
        'remarcado_de',
      ),
      ordenacao: [{ campo: 'agendamento_codigo' }],
    };
    const r = await linhas(gestora, AGENDAMENTOS);
    const compacta = (l: Linha) =>
      [
        l.agendamento_codigo,
        l.agenda_codigo,
        l.unidade_realizadora_codigo,
        l.unidade_solicitante_codigo,
        l.profissional_codigo ?? '-',
        l.paciente_codigo,
        l.prontuario ?? '-',
        l.tipo,
        l.canal,
        l.situacao,
        l.encaixe ? 'encaixe' : `posição ${l.posicao}`,
        l.marcado_por,
      ].join(' | ');
    // O importado (55501) vem antes dos do sequencial (100001...): a ordem do código é numérica.
    expect(r.map(compacta)).toEqual([
      `55501 | 10002 | 9990028 | 9990028 | - | T0004 | - | PRIMEIRA_CONSULTA | IMPORTACAO | AGENDADO | posição 1 | ${USUARIO_ANTIGO.nome}`,
      '100001 | 9001 | 0101 | 9990028 | 7001 | T0001 | 000123 | PRIMEIRA_CONSULTA | RECEPCAO | ATENDIDO | posição 1 | Ana Paula Recepção',
      '100002 | 9001 | 0101 | 0101 | 7001 | T0002 | - | RETORNO | RECEPCAO | FALTOU | posição 1 | Ana Paula Recepção',
      '100003 | 9001 | 0101 | 0101 | 7001 | T0003 | - | PRIMEIRA_CONSULTA | TELEFONE | AGENDADO | posição 1 | Ana Paula Recepção',
      '100004 | 10001 | 0101 | 0101 | 7001 | T0004 | - | PRIMEIRA_CONSULTA | RECEPCAO | CANCELADO | posição 1 | Ana Paula Recepção',
      '100005 | 9001 | 0101 | 0101 | 7001 | T0005 | - | RETORNO | RECEPCAO | ATENDIDO | posição 1 | Ana Paula Recepção',
      // Marcado pelo cidadão (sem usuário): o canal no lugar de quem marcou.
      '100006 | 10001 | 0101 | 0101 | 7001 | T0006 | - | PRIMEIRA_CONSULTA | WHATSAPP | CONFIRMADO | posição 1 | WhatsApp',
      '100007 | 9001 | 0101 | 0101 | 7001 | T0001 | 000123 | RETORNO | RECEPCAO | ATENDIDO | posição 1 | Ana Paula Recepção',
      // O prontuário é o da unidade realizadora (a B), não o da A; a solicitante externa tem o CNES como código.
      '100008 | 10002 | 9990028 | 9990044 | - | T0002 | 777 | PRIMEIRA_CONSULTA | REGULACAO | ATENDIDO | posição 1 | Ana Paula Recepção',
      '100009 | 10002 | 9990028 | 9990028 | - | T0003 | - | RETORNO | RECEPCAO | FALTOU | posição 1 | Ana Paula Recepção',
      '100011 | 9001 | 0101 | 0101 | 7001 | T0005 | - | RETORNO | RECEPCAO | REMARCADO | posição 1 | Ana Paula Recepção',
      '100012 | 9001 | 0101 | 0101 | 7001 | T0005 | - | RETORNO | TELEFONE | AGENDADO | posição 1 | Ana Paula Recepção',
      '100013 | 9001 | 0101 | 0101 | 7001 | T0002 | - | PRIMEIRA_CONSULTA | RECEPCAO | AGENDADO | encaixe | Ana Paula Recepção',
      '100014 | 10002 | 9990028 | 9990028 | - | T0006 | - | PRIMEIRA_CONSULTA | RECEPCAO | REMARCADO | posição 1 | Ana Paula Recepção',
      '100015 | 10002 | 9990028 | 9990028 | - | T0006 | - | PRIMEIRA_CONSULTA | RECEPCAO | AGENDADO | posição 1 | Ana Paula Recepção',
      `100016 | 9001 | 0101 | 0101 | 7001 | T0003 | - | ${TIPO_DA_INSTITUICAO.code} | RECEPCAO | AGENDADO | posição 1 | Ana Paula Recepção`,
    ]);
    const porCodigo = (codigo: number) => r.find((l) => l.agendamento_codigo === String(codigo))!;
    expect(porCodigo(55501)).toMatchObject({ agendamento_codigo_legado: '55501', tipo_nome: 'Primeira consulta' });
    expect(porCodigo(100001)).toMatchObject({ agendamento_codigo_legado: null, tipo_nome: 'Primeira consulta' });
    expect(porCodigo(CODIGOS.semana.fechado).tipo_nome).toBe(TIPO_DA_INSTITUICAO.label);
    expect(porCodigo(CODIGOS.semana.r1)).toMatchObject({ remarcacao: true, remarcado_de: '2031-03-17T09:00' });
    expect(porCodigo(CODIGOS.semana.r3)).toMatchObject({ remarcacao: true, remarcado_de: '2031-03-18T10:00' });
    expect(r.filter((l) => l.remarcacao).map((l) => l.agendamento_codigo)).toEqual([String(CODIGOS.semana.r1), String(CODIGOS.semana.r3)]);

    // Filtros: o tipo de vaga da instituição (valor fora da lista do sistema), os canais do cidadão, o prontuário e o código.
    const so = async (filtros: unknown[]) => (await linhas(gestora, { ...AGENDAMENTOS, filtros })).map((l) => l.agendamento_codigo);
    expect(await so([{ campo: 'tipo', operador: 'igual', valores: [TIPO_DA_INSTITUICAO.code] }])).toEqual([String(CODIGOS.semana.fechado)]);
    expect(await so([{ campo: 'canal', operador: 'igual', valores: ['WHATSAPP', 'IMPORTACAO'] }])).toEqual(['55501', '100006']);
    expect(await so([{ campo: 'prontuario', operador: 'igual', valores: ['000123'] }])).toEqual(['100001', '100007']);
    expect(await so([{ campo: 'agendamento_codigo', operador: 'comeca_com', valores: ['10001'] }])).toEqual(['100011', '100012', '100013', '100014', '100015', '100016']);
    expect(await so([{ campo: 'encaixe', operador: 'igual', valores: [true] }])).toEqual([String(CODIGOS.semana.encaixe)]);

    // A recepção da A vê só os realizados na A (também o pedido pela B); a da B, só os da pediatria.
    expect((await daRecepcao('a', AGENDAMENTOS)).map((l) => l.unidade_realizadora_codigo)).toEqual(Array(11).fill(CODIGOS.unidadeA));
    expect((await daRecepcao('b', AGENDAMENTOS)).map((l) => l.agendamento_codigo)).toEqual(['55501', '100008', '100009', '100014', '100015']);
  });

  it('cancelamento e confirmação: o canal e o motivo; quem marcou pelo sistema anterior leva o CPF de lá', async () => {
    const r = await linhas(gestora, {
      v: 1,
      fonte: 'agendamentos',
      periodo: SEMANAS,
      colunas: colunas('agendamento_codigo', 'canal_confirmacao', 'confirmado_por', 'canal_cancelamento', 'cancelado_por', 'motivo_cancelamento', 'marcado_por_cpf'),
      filtros: [{ campo: 'agendamento_codigo', operador: 'igual', valores: ['55501', '100004', '100006'] }],
      ordenacao: [{ campo: 'agendamento_codigo' }],
    });
    expect(r).toEqual([
      expect.objectContaining({ agendamento_codigo: '55501', canal_confirmacao: null, canal_cancelamento: null, marcado_por_cpf: USUARIO_ANTIGO.cpf }),
      expect.objectContaining({ agendamento_codigo: '100004', canal_cancelamento: 'TELEFONE', cancelado_por: 'Ana Paula Recepção', motivo_cancelamento: 'Pessoa pediu para desmarcar' }),
      expect.objectContaining({ agendamento_codigo: '100006', canal_confirmacao: 'TELEFONE', confirmado_por: 'Ana Paula Recepção', marcado_por_cpf: null }),
    ]);
  });

  it('remarcações: uma linha por evento, com o agendamento anterior e o novo, quem remarcou, o papel, a unidade, o canal e o motivo', async () => {
    const REMARCACOES = {
      v: 1,
      fonte: 'remarcacoes',
      periodo: { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' },
      colunas: colunas(
        'remarcado_em',
        'tipo',
        'agendamento_codigo',
        'situacao',
        'novo_agendamento_codigo',
        'nova_situacao',
        'nova_agenda',
        'data_hora_anterior',
        'nova_data_hora',
        'remarcado_por',
        'remarcado_por_papel',
        'remarcado_na_unidade',
        'canal',
        'motivo',
        'unidade_realizadora_codigo',
        'agenda_codigo',
        'profissional_codigo',
        'paciente_codigo',
      ),
      ordenacao: [{ campo: 'remarcado_em' }],
    };
    expect(await linhas(gestora, REMARCACOES)).toMatchObject([
      {
        remarcado_em: '2031-03-05T10:00',
        tipo: 'REMARCADO',
        agendamento_codigo: String(CODIGOS.semana.r0),
        situacao: 'REMARCADO',
        novo_agendamento_codigo: String(CODIGOS.semana.r1),
        nova_situacao: 'AGENDADO',
        nova_agenda: 'Clínica geral manhã',
        data_hora_anterior: '2031-03-17T09:00',
        nova_data_hora: '2031-03-19T09:00',
        remarcado_por: 'Ana Paula Recepção',
        remarcado_por_papel: 'RECEPCAO',
        remarcado_na_unidade: UNIDADE_A,
        canal: 'TELEFONE',
        motivo: 'Profissional em capacitação',
        unidade_realizadora_codigo: CODIGOS.unidadeA,
        agenda_codigo: String(CODIGOS.agendas.manha),
        profissional_codigo: CODIGOS.alice,
        paciente_codigo: 'T0005',
      },
      {
        remarcado_em: '2031-03-06T14:00',
        tipo: 'REMANEJADO',
        agendamento_codigo: String(CODIGOS.semana.r2),
        situacao: 'REMARCADO',
        novo_agendamento_codigo: String(CODIGOS.semana.r3),
        nova_situacao: 'AGENDADO',
        nova_agenda: 'Pediatria',
        data_hora_anterior: '2031-03-18T10:00',
        nova_data_hora: '2031-03-20T10:00',
        remarcado_por: 'Íris Campos Gestora',
        remarcado_por_papel: 'GESTOR',
        remarcado_na_unidade: UNIDADE_B,
        canal: 'RECEPCAO',
        motivo: 'Agenda do dia 18 suspensa',
        unidade_realizadora_codigo: '9990028',
        agenda_codigo: String(CODIGOS.agendas.pediatria),
        profissional_codigo: null,
        paciente_codigo: 'T0006',
      },
    ]);
    // O período também pode ser pela data nova; o tipo filtra o remanejamento em lote.
    const pelaNova = await linhas(gestora, { ...REMARCACOES, periodo: { tipo: 'absoluto', campo: 'nova_data_hora', de: '2031-03-20', ate: '2031-03-20' } });
    expect(pelaNova.map((l) => l.tipo)).toEqual(['REMANEJADO']);
    const lote = await linhas(gestora, { ...REMARCACOES, filtros: [{ campo: 'tipo', operador: 'igual', valores: ['REMANEJADO'] }] });
    expect(lote.map((l) => l.agendamento_codigo)).toEqual([String(CODIGOS.semana.r2)]);
  });

  it('conferência do dia 19: o agendado, o encaixe, o atendimento sem agendamento de todo tipo ("Sem Agenda", com o tipo) e, a pedido, o dia de agenda; o cancelado fica fora', async () => {
    // Uma visita domiciliar sem agendamento no mesmo dia (o tipo que não passa pela recepção também entra).
    await d.db.encounter.create({
      data: {
        unitId: d.unidades.a,
        patientId: d.pacientes[3]!.id,
        kind: 'DOMICILIAR',
        status: 'ABERTO',
        responsibleId: d.profissionais.alice,
        startedAt: deBrasilia('2031-03-19', '14:00'),
        createdBy: d.usuarios.recepcao,
      },
    });
    const especificacao = {
      v: 1,
      fonte: 'conferencia',
      periodo: { tipo: 'absoluto', de: '2031-03-19', ate: '2031-03-19' },
      colunas: colunas(
        'registro',
        'hora',
        'agendamento_codigo',
        'encaixe',
        'paciente_codigo',
        'situacao_agendamento',
        'atendimento_situacao',
        'atendimento_tipo',
        'nao_compareceu',
        'nao_compareceu_sem_atendimento',
        'data',
        'agenda_codigo',
        'profissional_codigo',
        'resultado_atendimento',
      ),
      ordenacao: [{ campo: 'hora' }, { campo: 'agendamento_codigo' }],
    };
    const texto = (l: Record<string, unknown>) => [l.registro, l.hora, l.agendamento_codigo, l.encaixe, l.paciente_codigo, l.situacao_agendamento, l.atendimento_situacao, l.atendimento_tipo].join(' ');
    // Sem filtro do registro, a especificação v1 de antes da entrega 4: os agendamentos e os atendimentos, sem o dia de
    // agenda (a v: 1 nunca muda de sentido).
    expect((await linhas(gestora, especificacao)).map(texto)).toEqual([
      `AGENDAMENTO 09:00 ${CODIGOS.semana.r1} false T0005 AGENDADO  `,
      `AGENDAMENTO 09:00 ${CODIGOS.semana.encaixe} true T0002 AGENDADO  `,
      'SEM_AGENDAMENTO 10:30   T0001  ENCERRADO ODONTOLOGICO',
      'SEM_AGENDAMENTO 11:00   T0002  ENCERRADO URGENCIA',
      'SEM_AGENDAMENTO 14:00   T0004  ABERTO DOMICILIAR',
    ]);
    // O dia de agenda entra a pedido (o filtro do registro com ele, como o AG09 faz).
    const r = await linhas(gestora, { ...especificacao, filtros: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO', 'SEM_AGENDAMENTO', 'DIA_AGENDA'] }] });
    expect(r.map(texto)).toEqual([
      `AGENDAMENTO 09:00 ${CODIGOS.semana.r1} false T0005 AGENDADO  `,
      `AGENDAMENTO 09:00 ${CODIGOS.semana.encaixe} true T0002 AGENDADO  `,
      'SEM_AGENDAMENTO 10:30   T0001  ENCERRADO ODONTOLOGICO',
      'SEM_AGENDAMENTO 11:00   T0002  ENCERRADO URGENCIA',
      'SEM_AGENDAMENTO 14:00   T0004  ABERTO DOMICILIAR',
      // O dia da agenda da manhã (a linha do dia com vaga oferecida): sem hora, sem paciente; a data é a do dia.
      'DIA_AGENDA       ',
    ]);
    expect(r[5]).toMatchObject({ data: '2031-03-19', agenda_codigo: String(CODIGOS.agendas.manha), profissional_codigo: CODIGOS.alice, resultado_atendimento: null });
    // Só o dia de agenda; e o "diferente" não pede (o dia de agenda continua fora).
    expect((await linhas(gestora, { ...especificacao, filtros: [{ campo: 'registro', operador: 'igual', valores: ['DIA_AGENDA'] }] })).map((l) => l.registro)).toEqual(['DIA_AGENDA']);
    expect((await linhas(gestora, { ...especificacao, filtros: [{ campo: 'registro', operador: 'diferente', valores: ['SEM_AGENDAMENTO'] }] })).map((l) => l.registro)).toEqual([
      'AGENDAMENTO',
      'AGENDAMENTO',
    ]);
    // Sem atendimento realizado, os dois agendados "não compareceram" (a leitura do usuário); falta lançada, nenhuma. O
    // resultado do atendimento sem agendamento: realizado (encerrado com registro assinado) ou não (o domiciliar aberto).
    expect(r.map((l) => `${l.nao_compareceu}/${l.nao_compareceu_sem_atendimento}/${l.resultado_atendimento}`)).toEqual([
      'false/true/null',
      'false/true/null',
      'false/false/ATENDIDO',
      'false/false/ATENDIDO',
      'false/false/NAO_ATENDIDO',
      'null/null/null',
    ]);
    // O tipo filtra (a definição do AG09 pode ficar só com o ambulatorial e o odontológico, se a entrega 4 pedir).
    const soAmbulatorio = await linhas(gestora, {
      v: 1,
      fonte: 'conferencia',
      periodo: { tipo: 'absoluto', de: '2031-03-19', ate: '2031-03-19' },
      colunas: colunas('registro', 'atendimento_tipo'),
      filtros: [
        { campo: 'registro', operador: 'igual', valores: ['SEM_AGENDAMENTO'] },
        { campo: 'atendimento_tipo', operador: 'igual', valores: ['AMBULATORIAL', 'ODONTOLOGICO'] },
      ],
    });
    expect(soAmbulatorio.map((l) => l.atendimento_tipo)).toEqual(['ODONTOLOGICO']);
    expect(d.semana.encaixe).toBeTruthy();
  });

  it('o tipo de vaga da instituição sai pelo nome na tela, nos filtros descritos e nos arquivos (não pelo código)', async () => {
    const ESPEC = {
      v: 1,
      fonte: 'agendamentos',
      periodo: SEMANAS,
      colunas: colunas('agendamento_codigo', 'tipo', 'tipo_nome'),
      filtros: [{ campo: 'tipo', operador: 'igual', valores: [TIPO_DA_INSTITUICAO.code] }],
      agrupamentos: [{ campo: 'tipo' }],
    };
    const exportar = (formato: string) => t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao: ESPEC, formato }).buffer(true).parse(binario).expect(200);
    const r = await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao: ESPEC }).expect(200);
    expect(r.body.linhas.map((l: Linha) => [l.agendamento_codigo, l.tipo, l.tipo_nome])).toEqual([[String(CODIGOS.semana.fechado), TIPO_DA_INSTITUICAO.code, TIPO_DA_INSTITUICAO.label]]);
    // A coluna leva o tipo da instituição entre os valores (a tela formata pelo rótulo dela).
    const coluna = (r.body.colunas as { chave: string; valores?: { valor: string; rotulo: string }[] }[]).find((c) => c.chave === 'tipo')!;
    expect(coluna.valores).toContainEqual({ valor: TIPO_DA_INSTITUICAO.code, rotulo: TIPO_DA_INSTITUICAO.label });
    // Os filtros descritos (tela, cabeçalho do PDF e folha Filtros do XLSX).
    expect(r.body.filtrosDescritos).toContain(`Tipo de vaga é ${TIPO_DA_INSTITUICAO.label}`);
    const csv = lerCsv((await exportar('csv')).body.toString('utf8'));
    expect(csv[1]![csv[0]!.indexOf('Tipo de vaga')]).toBe(TIPO_DA_INSTITUICAO.label);
    // O PDF: o cabeçalho do grupo, a célula e os filtros; o código cru não aparece.
    const pdf = textoDoPdf((await exportar('pdf')).body);
    expect(pdf).toContain(`Tipo de vaga: ${TIPO_DA_INSTITUICAO.label}`);
    expect(pdf).toContain(`Tipo de vaga é ${TIPO_DA_INSTITUICAO.label}`);
    expect(pdf).not.toContain(TIPO_DA_INSTITUICAO.code);
  });

  it('remarcação importada entre unidades: a linha de cada unidade não traz o agendamento da outra (só o horário novo do próprio evento)', async () => {
    // O 100003 (UBS A) remarcado no sistema anterior para a pediatria da UBS B, como a importação grava: a origem passa a
    // REMARCADO, o novo aponta para ela e a origem ganha o evento REMARCADO (canal IMPORTACAO, data.para e data.novoInicio).
    const origem = await d.db.appointment.update({ where: { id: d.agendamentos[2]! }, data: { status: 'REMARCADO' } });
    const novoInicio = deBrasilia('2031-03-20', '11:00');
    const novo = await d.db.appointment.create({
      data: {
        code: 100099,
        scheduleId: d.agendas.pediatria,
        unitId: d.unidades.b,
        requestingUnitId: d.unidades.b,
        patientId: origem.patientId,
        professionalId: d.profissionais.bento,
        date: new Date('2031-03-20T00:00:00Z'),
        startsAt: novoInicio,
        endsAt: new Date(novoInicio.getTime() + 20 * 60_000),
        seat: 1,
        kind: 'RETORNO',
        status: 'ATENDIDO',
        channel: 'IMPORTACAO',
        rescheduledFromId: origem.id,
      },
    });
    await d.db.appointmentEvent.create({
      data: {
        appointmentId: origem.id,
        kind: 'REMARCADO',
        at: deBrasilia('2031-03-09', '10:00'),
        channel: 'IMPORTACAO',
        reason: 'Remarcado no sistema anterior',
        data: { importacao: randomUUID(), de: origem.startsAt.toISOString(), para: novo.id, novoInicio: novoInicio.toISOString(), novaAgendaId: d.agendas.pediatria },
      },
    });
    const remarcacoes = {
      v: 1,
      fonte: 'remarcacoes',
      periodo: { tipo: 'absoluto', de: '2031-03-09', ate: '2031-03-09' },
      colunas: colunas('agendamento_codigo', 'unidade_realizadora', 'nova_data_hora', 'nova_agenda', 'novo_agendamento_codigo', 'nova_situacao'),
    };
    // A recepção da A: a agenda, o código e a situação atual do novo (a pessoa foi atendida na B) não vêm; o horário novo,
    // que o histórico do agendamento já mostra a ela, vem do evento. A rede lê a mesma linha.
    const esperado = { agendamento_codigo: '100003', unidade_realizadora: UNIDADE_A, nova_data_hora: '2031-03-20T11:00', nova_agenda: null, novo_agendamento_codigo: null, nova_situacao: null };
    expect(await daRecepcao('a', remarcacoes)).toMatchObject([esperado]);
    expect(await linhas(gestora, remarcacoes)).toMatchObject([esperado]);
    // A recepção da B: o novo é remarcação, sem a data e a hora do agendamento da A.
    const agendamentosB = await daRecepcao('b', {
      v: 1,
      fonte: 'agendamentos',
      periodo: { tipo: 'absoluto', de: '2031-03-20', ate: '2031-03-20' },
      colunas: colunas('agendamento_codigo', 'remarcacao', 'remarcado_de'),
      filtros: [{ campo: 'agendamento_codigo', operador: 'igual', valores: ['100099'] }],
    });
    expect(agendamentosB).toMatchObject([{ agendamento_codigo: '100099', remarcacao: true, remarcado_de: null }]);
  });
});
