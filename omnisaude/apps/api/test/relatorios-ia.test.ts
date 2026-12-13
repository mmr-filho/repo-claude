import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { AnthropicLlmClient, construtorIa as c, FakeLlmClient, LlmRefusalError, LlmUnavailableError, montarPromptSistemaIa, type LlmClient } from '@omnisaude/ai-engine';
import { canonicalJson, payloadMatches, sha256, verifyAuditChain } from '@omnisaude/database';
import { cnsFromBase, ROLE_PERMISSIONS, type Role } from '@omnisaude/shared';
import { catalogoPermitido, LIMITES_RELATORIO, MENSAGENS_IA_INDISPONIVEL, type PedidoIaAuditoria, type RespostaIa } from '@omnisaude/shared/relatorios';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/core/config';
import { TenantsService } from '../src/core/database';
import { IaRelatoriosService } from '../src/modules/relatorios/ia/ia.service';
import { ProvedorIaRelatorios } from '../src/modules/relatorios/ia/provedor';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, contextoDoPapel, criarDados, UNIDADE_A, UNIDADE_B, UNIDADE_EXTERNA, type DadosRelatorios, type PacienteTeste } from './helpers/relatorios';

/**
 * IA que monta a especificação (entrega 6; docs/RELATORIOS.md, "IA que monta a especificação"): POST
 * /relatorios/ia/montar com o FakeLlmClient no lugar do provedor (nenhum teste chama o provedor). As situações (montado,
 * fora do escopo, esclarecer, correção, não montou, recusa, provedor fora, prazo e erro interno), a máscara (o cliente
 * não recebe número, a especificação devolvida tem), o catálogo de cada papel e a chave da regulação, a chave da
 * instituição, a falta de provedor e de permissão, os limites, o registro e a trilha de cada situação, e a execução e a
 * exportação com a origem IA e o pedidoIa conferido. Dados sintéticos (helpers/relatorios).
 */
const enabled = await pgAvailable();

const MARCO = c.periodoAbsoluto('2031-03-10', '2031-03-14');

/** O pedido do critério de aceite, com o período dos dados de teste (março de 2031). */
const PORPROFISSIONAL: RespostaIa = c.resposta({
  situacao: 'montado',
  titulo: 'Agendamentos por profissional, com as faltas',
  explicacao: 'Agendamentos de 10 a 14 de março de 2031 por profissional, com as faltas lançadas e o percentual.',
  especificacao: c.especificacao('agendamentos', {
    periodo: MARCO,
    agrupamentos: [c.agrupamento('profissional')],
    totalizadores: [
      c.totalizador('agendamentos', { rotulo: 'Agendamentos' }),
      c.totalizador('faltas', { condicoes: [c.filtro('nao_compareceu', 'igual', ['true'])], rotulo: 'Faltas' }),
      c.totalizador('percentual_faltas', { funcao: 'derivado', operacao: 'percentual', operandos: ['faltas', 'agendamentos'], rotulo: '% de faltas', casasDecimais: 1 }),
    ],
    ordenacao: [c.ordenacao('profissional')],
  }),
});

const comCampo = (campo: string): RespostaIa =>
  c.resposta({ situacao: 'montado', titulo: 'Inválido', especificacao: c.especificacao('agendamentos', { periodo: MARCO, agrupamentos: [c.agrupamento(campo)], totalizadores: [c.totalizador('n')] }) });

describe.runIf(enabled)('relatórios: IA que monta a especificação (POST /relatorios/ia/montar)', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let recepcaoA: string;
  let medica: string;
  let academica: string;
  let plataforma: string;
  let tenantId: string;
  let provedor: ProvedorIaRelatorios;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const montar = (token: string, pedido: unknown) => t.http().post('/api/relatorios/ia/montar').set(auth(token)).send({ pedido });
  const catalogo = (token: string) => t.http().get('/api/relatorios/catalogo').set(auth(token));
  const preferencias = (settings: Record<string, unknown>) => t.http().patch(`/api/platform/tenants/${tenantId}`).set(auth(plataforma)).send({ settings }).expect(200);
  /** Os pedidos de antes saem das janelas dos limites (ficam dois dias mais velhos); a trilha não muda. */
  const envelhecer = () => d.db.$executeRaw`UPDATE report_ai_requests SET created_at = created_at - interval '2 days'`;
  const usar = (llm: LlmClient | null) => {
    provedor.cliente = llm;
    return llm;
  };

  /** A linha de report_ai_requests e a entrada da trilha do pedido: o mesmo conteúdo, sem o texto do pedido. */
  async function registroDoPedido(pedidoId: string, quem: { userId: string; unitId: string; role: Role } = { userId: d.usuarios.gestora, unitId: d.unidades.a, role: 'GESTOR' }) {
    const linha = await d.db.reportAiRequest.findUniqueOrThrow({ where: { id: pedidoId } });
    expect(linha).toMatchObject({ userId: quem.userId, unitId: quem.unitId, role: quem.role });
    expect(linha.requestHash).toBe(sha256(linha.requestText));
    expect(linha.finishedAt).not.toBeNull();
    const entradas = await d.db.auditEntry.findMany({ where: { entityId: pedidoId } });
    expect(entradas).toHaveLength(1);
    expect(entradas[0]).toMatchObject({ action: 'relatorio.ia_montar', entityType: 'ReportAiRequest', ...quem });
    expect(payloadMatches(linha.auditPayload, entradas[0]!.payloadHash)).toBe(true);
    const payload = linha.auditPayload as unknown as PedidoIaAuditoria;
    expect(payload).toMatchObject({ pedidoId, situacao: linha.status, pedidoHash: linha.requestHash, tamanho: linha.requestText.length, tentativas: linha.attempts });
    expect(JSON.stringify(payload)).not.toContain(linha.requestText);
    return { linha, payload };
  }

  beforeAll(async () => {
    t = await startTestApp('relatoriosia');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcaoA = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
    medica = await t.login('medica', UNIDADE_A, 'MEDICO');
    academica = await t.login('academica', undefined, 'ACADEMICO');
    plataforma = (await t.http().post('/api/platform/login').send({ email: 'plataforma@omnisaude.dev', password: 'OmniSaude2026' }).expect(200)).body.token;
    tenantId = (await t.app.get(TenantsService).resolve(t.slug)).id;
    provedor = t.app.get(ProvedorIaRelatorios);
    await preferencias({ iaRelatoriosEnabled: true, regulacaoEnabled: true });
  }, 240_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    usar(null);
    provedor.prazoMs = LIMITES_RELATORIO.ia.prazoMs;
    await envelhecer();
  });

  it('o catálogo diz se a IA está disponível e, se não, por quê (sem permissão, desligada, sem provedor)', async () => {
    usar(new FakeLlmClient([]));
    const limites = { pedidoMinimo: 5, pedido: 1000, porUsuarioPorHora: 20, porInstituicaoPorDia: 300 };
    expect((await catalogo(gestora).expect(200)).body.ia).toEqual({ disponivel: true, motivo: null, mensagem: null, limites });
    // A recepção lê relatórios, mas não personaliza: o painel some.
    expect((await catalogo(recepcaoA).expect(200)).body.ia).toEqual({ disponivel: false, motivo: 'SEM_PERMISSAO', mensagem: MENSAGENS_IA_INDISPONIVEL.SEM_PERMISSAO, limites });
    // Médico e acadêmico nem chegam ao catálogo (sem permissão de relatórios).
    await catalogo(medica).expect(403);
    await catalogo(academica).expect(403);
    usar(null);
    expect((await catalogo(gestora).expect(200)).body.ia).toMatchObject({ disponivel: false, motivo: 'SEM_PROVEDOR', mensagem: MENSAGENS_IA_INDISPONIVEL.SEM_PROVEDOR });
    try {
      await preferencias({ iaRelatoriosEnabled: false });
      usar(new FakeLlmClient([]));
      expect((await catalogo(gestora).expect(200)).body.ia).toMatchObject({ disponivel: false, motivo: 'DESLIGADA', mensagem: MENSAGENS_IA_INDISPONIVEL.DESLIGADA });
    } finally {
      await preferencias({ iaRelatoriosEnabled: true });
    }
  });

  it('desligada na instituição: 403 IA_DESATIVADA; sem provedor: 503 IA_INDISPONIVEL; sem relatorios.personalizar: 403; nada sai nem é gravado', async () => {
    const antes = { pedidos: await d.db.reportAiRequest.count(), trilha: await d.db.auditEntry.count() };
    const llm = new FakeLlmClient([PORPROFISSIONAL]);
    try {
      await preferencias({ iaRelatoriosEnabled: false });
      usar(llm);
      expect((await montar(gestora, 'faltas por profissional').expect(403)).body).toMatchObject({ code: 'IA_DESATIVADA', message: 'A IA de relatórios está desligada nesta instituição.' });
    } finally {
      await preferencias({ iaRelatoriosEnabled: true });
    }
    usar(null);
    expect((await montar(gestora, 'faltas por profissional').expect(503)).body).toMatchObject({ code: 'IA_INDISPONIVEL', message: MENSAGENS_IA_INDISPONIVEL.SEM_PROVEDOR, details: { motivo: 'SEM_PROVEDOR' } });
    usar(llm);
    for (const token of [recepcaoA, medica, academica]) expect((await montar(token, 'faltas por profissional').expect(403)).body.code).toBe('PROIBIDO');
    // O pedido de 5 a 1.000 caracteres.
    expect((await montar(gestora, 'abc').expect(400)).body.code).toBe('VALIDACAO');
    await montar(gestora, 'x'.repeat(1001)).expect(400);
    await montar(gestora, 42).expect(400);
    expect(llm.calls).toHaveLength(0);
    expect({ pedidos: await d.db.reportAiRequest.count(), trilha: await d.db.auditEntry.count() }).toEqual(antes);
  });

  it('critério de aceite: o pedido vira especificação válida, que a pessoa executa, exporta em PDF, XLSX e CSV e salva como modelo, com a origem IA rastreável', async () => {
    const llm = usar(new FakeLlmClient([PORPROFISSIONAL])) as FakeLlmClient;
    const pedido = 'agendamentos de 10 a 14 de março de 2031 por profissional, com as faltas';
    const r = await montar(gestora, pedido).expect(200);
    expect(r.body).toMatchObject({
      situacao: 'montado',
      titulo: PORPROFISSIONAL.titulo,
      explicacao: PORPROFISSIONAL.explicacao,
      pendencias: [],
      motivo: null,
      mascaras: { cpf: 0, cns: 0, telefone: 0, email: 0 },
      pedidoEnviado: pedido,
      tentativas: 1,
      modelo: 'fake',
      avisos: [],
    });
    expect(r.body.especificacao).toMatchObject({ v: 1, fonte: 'agendamentos', modo: 'sintetico', periodo: { tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-14' } });
    expect(llm.calls).toHaveLength(1);
    const { pedidoId, especificacao, titulo } = r.body;
    const { linha, payload } = await registroDoPedido(pedidoId);
    expect(linha).toMatchObject({ status: 'MONTADO', attempts: 1, model: 'fake', source: 'agendamentos', requestText: pedido, error: null, inputTokens: 0, outputTokens: 0 });
    expect(linha.spec).toEqual(especificacao);
    expect(linha.specHash).toBe(sha256(canonicalJson(especificacao)));
    expect(payload).toMatchObject({ situacao: 'MONTADO', fonte: 'agendamentos', especificacaoHash: linha.specHash, erro: null, modelo: 'fake', mascaras: { cpf: 0, cns: 0, telefone: 0, email: 0 } });

    // A prévia: a execução de sempre, com a origem IA e o pedido.
    const exec = await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao, titulo, origem: 'IA', pedidoIa: pedidoId }).expect(200);
    const porProfissional = Object.fromEntries(exec.body.linhas.map((l: Record<string, unknown>) => [l.profissional, [l.agendamentos, l.faltas]]));
    expect(porProfissional).toEqual({ 'Alice Teste Relatório': [7, 1], 'Bento Teste Relatório': [3, 1] });
    const run = await d.db.reportRun.findUniqueOrThrow({ where: { id: exec.body.execucaoId } });
    expect(run).toMatchObject({ origin: 'IA', action: 'EXECUTAR', specHash: linha.specHash, title: titulo });
    expect(run.auditPayload).toMatchObject({ origem: 'IA', pedidoIa: pedidoId });
    const entrada = await d.db.auditEntry.findFirstOrThrow({ where: { action: 'relatorio.executar', entityId: run.id } });
    expect(payloadMatches(run.auditPayload, entrada.payloadHash)).toBe(true);

    // Os três formatos, com a origem IA.
    for (const formato of ['pdf', 'xlsx', 'csv']) {
      const exp = await t.http().post('/api/relatorios/exportar').set(auth(gestora)).send({ especificacao, titulo, formato, origem: 'IA', pedidoIa: pedidoId }).buffer(true).parse(binario).expect(200);
      expect((exp.body as Buffer).length, formato).toBeGreaterThan(100);
      const id = exp.headers['x-execucao-id'] as string;
      const runExp = await d.db.reportRun.findUniqueOrThrow({ where: { id } });
      expect(runExp, formato).toMatchObject({ origin: 'IA', action: 'EXPORTAR', format: formato });
      expect(runExp.auditPayload).toMatchObject({ origem: 'IA', pedidoIa: pedidoId, formato });
      const entradaExp = await d.db.auditEntry.findFirstOrThrow({ where: { action: 'relatorio.exportar', entityId: id } });
      expect(payloadMatches(runExp.auditPayload, entradaExp.payloadHash)).toBe(true);
    }

    // Salvar como modelo: a especificação montada é uma especificação como as outras.
    const modelo = await t.http().post('/api/relatorios/modelos').set(auth(gestora)).send({ nome: 'Faltas por profissional (IA)', especificacao }).expect(201);
    expect(modelo.body.especificacao).toEqual(especificacao);
  });

  it('a máscara: o cliente não recebe CPF, CNS, telefone nem e-mail; o filtro devolvido tem o número; nada de dado, nome de pessoa nem lista de pessoas vai ao modelo', async () => {
    const paciente = d.pacientes[0]!;
    const llm = usar(
      new FakeLlmClient(() =>
        c.resposta({
          situacao: 'montado',
          titulo: 'Agendamentos do paciente [CPF_1]',
          explicacao: 'Agendamentos do paciente com o CPF [CPF_1] em março de 2031.',
          pendencias: [{ campo: 'paciente_telefone', mensagem: 'O telefone [TELEFONE_1] não entra no filtro.' }],
          especificacao: c.especificacao('agendamentos', {
            modo: 'analitico',
            colunas: [c.coluna('data_agendada'), c.coluna('hora_inicial'), c.coluna('paciente', 'Paciente [CPF_1]')],
            filtros: [c.filtro('paciente_cpf', 'igual', ['[CPF_1]'])],
            periodo: MARCO,
            ordenacao: [c.ordenacao('data_agendada'), c.ordenacao('hora_inicial')],
          }),
        }),
      ),
    ) as FakeLlmClient;
    const cns = cnsFromBase('16485987320');
    const pedido = `agendamentos do paciente de CPF ${paciente.cpf.slice(0, 3)}.${paciente.cpf.slice(3, 6)}.${paciente.cpf.slice(6, 9)}-${paciente.cpf.slice(9)}, CNS ${cns}, telefone (63) 98765-4321 e e-mail fulano@exemplo.com`;
    const r = await montar(gestora, pedido).expect(200);
    expect(r.body.mascaras).toEqual({ cpf: 1, cns: 1, telefone: 1, email: 1 });
    expect(r.body.pedidoEnviado).toBe('agendamentos do paciente de CPF [CPF_1], CNS [CNS_1], telefone [TELEFONE_1] e e-mail [EMAIL_1]');
    // O valor volta só no filtro: o título, a explicação, a pendência e o rótulo ficam com o nome do dado.
    expect(r.body.especificacao.filtros).toEqual([{ campo: 'paciente_cpf', operador: 'igual', valores: [paciente.cpf] }]);
    expect(r.body.titulo).toBe('Agendamentos do paciente [CPF]');
    expect(r.body.explicacao).toBe('Agendamentos do paciente com o CPF [CPF] em março de 2031.');
    expect(r.body.pendencias).toEqual([{ campo: 'paciente_telefone', rotulo: 'Celular', mensagem: 'O telefone [TELEFONE] não entra no filtro.' }]);
    expect(r.body.especificacao.colunas[2]).toMatchObject({ campo: 'paciente', rotulo: 'Paciente [CPF]' });

    // O que o cliente recebeu: o catálogo da gestão (só o esquema), hoje, as unidades e os tipos de vaga e o pedido mascarado.
    const enviado = JSON.stringify(llm.calls);
    for (const valor of [paciente.cpf, cns, '98765', '4321', 'fulano@exemplo.com']) expect(enviado).not.toContain(valor);
    const [chamada] = llm.calls as [{ system: string; content: string }];
    expect(chamada.system).toBe(montarPromptSistemaIa(catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: { regulacao: true } })));
    expect(chamada.content).toContain(`- ${d.unidades.a}: ${UNIDADE_A}`);
    expect(chamada.content).toContain(`- ${d.unidades.b}: ${UNIDADE_B}`);
    expect(chamada.content).toContain('Unidades solicitantes');
    expect(chamada.content).toContain(`- ${d.unidades.externa}: ${UNIDADE_EXTERNA}`);
    expect(chamada.content).toContain('Tipos de vaga');
    expect(chamada.content).toContain('<pedido>\nagendamentos do paciente de CPF [CPF_1], CNS [CNS_1], telefone [TELEFONE_1] e e-mail [EMAIL_1]\n</pedido>');
    // Nenhum nome de pessoa (paciente, profissional ou usuário) nem documento de pessoa do banco.
    const pessoas = await d.db.patient.findMany({ select: { name: true, socialName: true, cpf: true, cns: true } });
    const usuarios = await d.db.user.findMany({ select: { name: true, socialName: true, cpf: true } });
    for (const p of [...pessoas, ...usuarios]) for (const v of [p.name, p.socialName, p.cpf, 'cns' in p ? p.cns : null].filter((x): x is string => !!x && x.length > 4)) expect(enviado, v).not.toContain(v);
    // A tabela guarda o texto mascarado, sem os números.
    const { linha } = await registroDoPedido(r.body.pedidoId);
    expect(linha.requestText).toBe(r.body.pedidoEnviado);
    expect(linha.masks).toEqual({ cpf: 1, cns: 1, telefone: 1, email: 1 });
    // E a execução do filtro recolocado acha os agendamentos do paciente.
    const exec = await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao: r.body.especificacao, origem: 'IA', pedidoIa: r.body.pedidoId }).expect(200);
    expect(exec.body.linhas.map((l: Record<string, unknown>) => l.data_agendada)).toEqual(['2031-03-10', '2031-03-14']);
  });

  it('a máscara pega o CPF com espaços, o CNS com hífens e o celular e o fixo escritos de jeito comum: nada disso vai ao provedor, ao registro nem à trilha', async () => {
    const llm = usar(new FakeLlmClient(() => c.resposta({ situacao: 'esclarecer', motivo: 'De qual período?' }))) as FakeLlmClient;
    const p = d.pacientes[0]!;
    const cns = cnsFromBase('16485987320');
    const numeros = [
      `${p.cpf.slice(0, 3)} ${p.cpf.slice(3, 6)} ${p.cpf.slice(6, 9)} ${p.cpf.slice(9)}`,
      `${cns.slice(0, 3)}-${cns.slice(3, 7)}-${cns.slice(7, 11)}-${cns.slice(11)}`,
      '63 9 8765-4321',
      '63 3312-0000',
      '3212-3456',
    ];
    const pedido = `agendamentos da paciente ${numeros[0]}, carteirinha ${numeros[1]}, que atende no ${numeros[2]}, no telefone fixo ${numeros[3]} ou no ${numeros[4]}`;
    const r = await montar(gestora, pedido).expect(200);
    expect(r.body.mascaras).toEqual({ cpf: 1, cns: 1, telefone: 3, email: 0 });
    expect(r.body.pedidoEnviado).toBe('agendamentos da paciente [CPF_1], carteirinha [CNS_1], que atende no [TELEFONE_1], no telefone fixo [TELEFONE_2] ou no [TELEFONE_3]');
    const [chamada] = llm.calls as [{ content: string }];
    const linha = await d.db.reportAiRequest.findUniqueOrThrow({ where: { id: r.body.pedidoId } });
    const trilha = JSON.stringify(await d.db.auditEntry.findMany({ where: { entityId: r.body.pedidoId } }), (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
    for (const numero of [...numeros, p.cpf, cns, '987654321', '33120000', '32123456']) {
      expect(chamada.content, `ao provedor: ${numero}`).not.toContain(numero);
      expect(linha.requestText, `no registro: ${numero}`).not.toContain(numero);
      expect(trilha, `na trilha: ${numero}`).not.toContain(numero);
    }
    expect(linha.masks).toEqual({ cpf: 1, cns: 1, telefone: 3, email: 0 });
    await registroDoPedido(r.body.pedidoId);
  });

  it('a máscara pega o número colado de PDF ou do Word (hífen tipográfico, travessão) e com " - ", dois espaços, a vírgula ou a quebra de linha entre os grupos, também depois do rótulo: nada vai ao provedor, ao registro nem à trilha', async () => {
    const llm = usar(new FakeLlmClient(() => c.resposta({ situacao: 'esclarecer', motivo: 'De qual período?' }))) as FakeLlmClient;
    const [p0, p1, p2] = d.pacientes as [PacienteTeste, PacienteTeste, PacienteTeste];
    const cpf = (v: string, s: string, dv = s) => `${v.slice(0, 3)}${s}${v.slice(3, 6)}${s}${v.slice(6, 9)}${dv}${v.slice(9)}`;
    const cns = (v: string, s: string) => `${v.slice(0, 3)}${s}${v.slice(3, 7)}${s}${v.slice(7, 11)}${s}${v.slice(11)}`;
    const pedido = [
      `agendamentos da paciente ${cpf(p0.cpf, '.', '\u2013')}`,
      `do CPF ${cpf(p1.cpf, '.', ' - ')}`,
      `do CPF\n${cpf(p2.cpf, '  ')}`,
      `do cartão SUS ${cns(p0.cns, '\u2011')}`,
      `do CNS ${cns(p1.cns, ' - ')}`,
      `do paciente ${cns(p2.cns, ',')}`,
      `de quem tem o celular (63) 98765\u20134321`,
      `ou o fixo 63\u00a03212\u20103456, em março de 2031`,
    ].join(', ');
    const esperado =
      'agendamentos da paciente [CPF_1], do CPF [CPF_2], do CPF\n[CPF_3], do cartão SUS [CNS_1], do CNS [CNS_2], do paciente [CNS_3], de quem tem o celular [TELEFONE_1], ou o fixo [TELEFONE_2], em março de 2031';
    const r = await montar(gestora, pedido).expect(200);
    expect(r.body.mascaras).toEqual({ cpf: 3, cns: 3, telefone: 2, email: 0 });
    expect(r.body.pedidoEnviado).toBe(esperado);
    const [chamada] = llm.calls as [{ content: string }];
    expect(chamada.content).toContain(`<pedido>\n${esperado}\n</pedido>`);
    const linha = await d.db.reportAiRequest.findUniqueOrThrow({ where: { id: r.body.pedidoId } });
    expect(linha.requestText).toBe(esperado);
    const trilha = JSON.stringify(await d.db.auditEntry.findMany({ where: { entityId: r.body.pedidoId } }), (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
    const digitos = (s: string) => s.replace(/\D/g, '');
    const pedidoNoProvedor = chamada.content.slice(chamada.content.indexOf('<pedido>'));
    for (const numero of [p0.cpf, p1.cpf, p2.cpf, p0.cns, p1.cns, p2.cns, '63987654321', '6332123456']) {
      expect(digitos(pedidoNoProvedor), `ao provedor: ${numero}`).not.toContain(numero);
      expect(digitos(linha.requestText), `no registro: ${numero}`).not.toContain(numero);
      expect(digitos(trilha), `na trilha: ${numero}`).not.toContain(numero);
    }
    expect(linha.masks).toEqual({ cpf: 3, cns: 3, telefone: 2, email: 0 });
    await registroDoPedido(r.body.pedidoId);
  });

  it('o pedido que cita um profissional pelo nome volta montado sem o filtro, com a pendência no campo', async () => {
    usar(
      new FakeLlmClient([
        c.resposta({
          situacao: 'montado',
          titulo: 'Agendamentos de março',
          explicacao: 'Agendamentos de 10 a 14 de março de 2031.',
          pendencias: [{ campo: 'profissional', mensagem: 'Escolha a profissional citada no filtro Profissional.' }],
          especificacao: c.especificacao('agendamentos', { modo: 'analitico', colunas: [c.coluna('data_agendada'), c.coluna('profissional')], periodo: MARCO }),
        }),
      ]),
    );
    const r = await montar(gestora, 'agendamentos da Dra. Alice em março de 2031').expect(200);
    expect(r.body.pendencias).toEqual([{ campo: 'profissional', rotulo: 'Profissional', mensagem: 'Escolha a profissional citada no filtro Profissional.' }]);
    expect(r.body.especificacao.filtros).toEqual([]);
  });

  it('o filtro por id que não veio da mensagem (o profissional, que não vai ao modelo, ou a unidade fora da lista do papel) não sai montado: volta para a correção', async () => {
    const porProfissional = c.resposta({
      situacao: 'montado',
      titulo: 'Agendamentos do profissional',
      especificacao: c.especificacao('agendamentos', {
        periodo: MARCO,
        filtros: [c.filtro('profissional', 'igual', [randomUUID()])],
        agrupamentos: [c.agrupamento('data_agendada')],
        totalizadores: [c.totalizador('n')],
      }),
    });
    const llm = usar(new FakeLlmClient(() => porProfissional)) as FakeLlmClient;
    const r = await montar(gestora, 'agendamentos do doutor Fulano de Tal em março de 2031').expect(422);
    expect(r.body).toMatchObject({ code: 'IA_NAO_MONTOU', details: { tentativas: 3, erros: [expect.objectContaining({ codigo: 'VALOR_INVALIDO', caminho: 'especificacao.filtros.0.valores' })] } });
    expect(llm.calls[1]!.content).toContain('A mensagem não traz a lista de profissionais: tire esse filtro e deixe uma pendência no campo profissional.');

    // A recepção (no serviço: a rota pede relatorios.personalizar) recebe na mensagem só a unidade da sessão; o filtro
    // pela unidade B volta para a correção, e a segunda resposta, com a unidade da lista, monta.
    const ia = t.app.get(IaRelatoriosService);
    const ctx = await contextoDoPapel(t, d, 'RECEPCAO', d.unidades.a, d.usuarios.recepcao);
    const daUnidade = (unidade: string) =>
      c.resposta({
        situacao: 'montado',
        titulo: 'Agendamentos da unidade',
        especificacao: c.especificacao('agendamentos', {
          periodo: MARCO,
          filtros: [c.filtro('unidade_realizadora', 'igual', [unidade])],
          agrupamentos: [c.agrupamento('profissional')],
          totalizadores: [c.totalizador('n')],
        }),
      });
    const daRecepcao = usar(new FakeLlmClient([daUnidade(d.unidades.b), daUnidade(d.unidades.a)])) as FakeLlmClient;
    const corrigido = await ia.montar(ctx, { pedido: 'agendamentos da UBS B em março de 2031' });
    const unidadesDaMensagem = String(daRecepcao.calls[0]!.content)
      .split('\n\n')
      .find((p) => p.startsWith('Unidades que você pode usar'));
    expect(unidadesDaMensagem).toContain(`- ${d.unidades.a}: ${UNIDADE_A}`);
    expect(unidadesDaMensagem).not.toContain(d.unidades.b);
    expect(daRecepcao.calls[1]!.content).toContain('Use só ids da lista de unidades da mensagem');
    expect(corrigido).toMatchObject({ situacao: 'montado', tentativas: 2 });
    expect(corrigido.especificacao!.filtros).toEqual([{ campo: 'unidade_realizadora', operador: 'igual', valores: [d.unidades.a] }]);
  });

  it('fora do escopo e esclarecer: 200 sem especificação, com o motivo; o registro e a trilha de cada um', async () => {
    usar(new FakeLlmClient([c.resposta({ situacao: 'fora_do_escopo', titulo: '', motivo: 'O catálogo não tem estoque de medicamentos. Peça, por exemplo, os atendimentos por mês.' })]));
    const fora = await montar(gestora, 'estoque de dipirona na farmácia').expect(200);
    expect(fora.body).toMatchObject({ situacao: 'fora_do_escopo', especificacao: null, motivo: 'O catálogo não tem estoque de medicamentos. Peça, por exemplo, os atendimentos por mês.', avisos: [] });
    expect((await registroDoPedido(fora.body.pedidoId)).linha).toMatchObject({ status: 'FORA_DO_ESCOPO', attempts: 1, spec: null, specHash: null, source: null, error: null });

    usar(new FakeLlmClient([c.resposta({ situacao: 'esclarecer', motivo: 'Quais dados e de qual período?' })]));
    const esclarecer = await montar(gestora, 'quero um relatório').expect(200);
    expect(esclarecer.body).toMatchObject({ situacao: 'esclarecer', especificacao: null, motivo: 'Quais dados e de qual período?' });
    expect((await registroDoPedido(esclarecer.body.pedidoId)).linha).toMatchObject({ status: 'ESCLARECER', attempts: 1 });
  });

  it('a correção na segunda tentativa monta; três tentativas sem passar: 422 IA_NAO_MONTOU com os erros', async () => {
    const llm = usar(new FakeLlmClient([comCampo('campo_que_nao_existe'), PORPROFISSIONAL])) as FakeLlmClient;
    const r = await montar(gestora, 'agendamentos por profissional em março de 2031').expect(200);
    expect(r.body).toMatchObject({ situacao: 'montado', tentativas: 2 });
    expect(llm.calls[1]!.system).toBe(llm.calls[0]!.system);
    expect(llm.calls[1]!.content).toContain('especificacao.agrupamentos.0.campo [CAMPO_DESCONHECIDO]');
    expect((await registroDoPedido(r.body.pedidoId)).linha).toMatchObject({ status: 'MONTADO', attempts: 2 });

    usar(new FakeLlmClient(() => comCampo('campo_que_nao_existe')));
    const falhou = await montar(gestora, 'agendamentos por algo que não existe').expect(422);
    expect(falhou.body).toMatchObject({ code: 'IA_NAO_MONTOU', details: { tentativas: 3, erros: [expect.objectContaining({ codigo: 'CAMPO_DESCONHECIDO', caminho: 'especificacao.agrupamentos.0.campo' })] } });
    const { linha, payload } = await registroDoPedido(falhou.body.details.pedidoId);
    expect(linha).toMatchObject({ status: 'NAO_MONTOU', attempts: 3, error: 'IA_NAO_MONTOU', spec: null, specHash: null });
    expect(linha.errorDetail).toContain('especificacao.agrupamentos.0.campo [CAMPO_DESCONHECIDO]');
    expect(payload).toMatchObject({ situacao: 'NAO_MONTOU', erro: 'IA_NAO_MONTOU', especificacaoHash: null, fonte: null });
  });

  it('a resposta com caractere nulo na chave da fonte ou do campo: 422 IA_NAO_MONTOU, com o registro fechado e a trilha (não 400 com o registro EM_ANDAMENTO)', async () => {
    const naFonte = c.resposta({ situacao: 'montado', titulo: 'Agendamentos', especificacao: c.especificacao('agendamentos\u0000', { periodo: MARCO, totalizadores: [c.totalizador('n')] }) });
    for (const [caso, resposta] of [
      ['fonte', naFonte],
      ['campo', comCampo('profissional\u0000')],
    ] as const) {
      const llm = usar(new FakeLlmClient(() => resposta)) as FakeLlmClient;
      const falhou = await montar(gestora, `agendamentos por profissional em março de 2031 (${caso})`).expect(422);
      expect(falhou.body, caso).toMatchObject({ code: 'IA_NAO_MONTOU', details: { tentativas: 3 } });
      expect(llm.calls, caso).toHaveLength(3);
      // Nem a resposta, nem a correção que volta ao modelo, nem o registro levam o caractere de controle.
      expect(JSON.stringify(falhou.body), caso).not.toContain('\\u0000');
      expect(llm.calls[1]!.content, caso).not.toContain('\u0000');
      const { linha } = await registroDoPedido(falhou.body.details.pedidoId);
      expect(linha, caso).toMatchObject({ status: 'NAO_MONTOU', attempts: 3, error: 'IA_NAO_MONTOU' });
      expect(linha.errorDetail, caso).toContain(caso === 'fonte' ? 'FONTE_DESCONHECIDA' : 'CAMPO_DESCONHECIDO');
      expect(linha.errorDetail, caso).not.toMatch(/[\u0000-\u0008]/);
    }
  });

  it('a gravação do resultado que falha fecha o pedido como FALHOU, com a trilha, e responde 500 (nunca o resultado sem registro)', async () => {
    const ia = t.app.get(IaRelatoriosService);
    const fechar = vi.spyOn(ia as unknown as { fechar: () => Promise<void> }, 'fechar').mockRejectedValueOnce(new Error('falha simulada ao gravar'));
    const erros = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      usar(new FakeLlmClient([PORPROFISSIONAL]));
      const r = await montar(gestora, 'agendamentos por profissional em março de 2031').expect(500);
      expect(r.body).toMatchObject({ message: 'Erro interno' });
      expect(fechar).toHaveBeenCalledTimes(2);
      const ultimo = await d.db.reportAiRequest.findFirstOrThrow({ where: { userId: d.usuarios.gestora }, orderBy: { createdAt: 'desc' } });
      const { linha, payload } = await registroDoPedido(ultimo.id);
      expect(linha).toMatchObject({ status: 'FALHOU', error: 'ERRO_INTERNO', errorDetail: 'A gravação de MONTADO falhou.', spec: null, specHash: null, attempts: 1 });
      expect(payload).toMatchObject({ situacao: 'FALHOU', erro: 'ERRO_INTERNO', especificacaoHash: null });
    } finally {
      fechar.mockRestore();
      erros.mockRestore();
    }
  });

  it('recusa (422 IA_RECUSOU), provedor fora (503 IA_INDISPONIVEL), prazo (503 IA_DEMOROU) e erro interno (500): todos registrados', async () => {
    usar(
      new FakeLlmClient(() => {
        throw new LlmRefusalError('cyber', null);
      }),
    );
    const recusa = await montar(gestora, 'pedido que o modelo recusa').expect(422);
    expect(recusa.body).toMatchObject({ code: 'IA_RECUSOU', details: { pedidoId: expect.any(String) } });
    expect((await registroDoPedido(recusa.body.details.pedidoId)).linha).toMatchObject({ status: 'RECUSADO', attempts: 1, error: 'IA_RECUSOU' });

    usar(
      new FakeLlmClient(() => {
        throw new LlmUnavailableError('Provedor fora do ar (teste).', true);
      }),
    );
    const fora = await montar(gestora, 'pedido com o provedor fora').expect(503);
    expect(fora.body).toMatchObject({ code: 'IA_INDISPONIVEL', message: 'A IA de relatórios está indisponível no momento. Tente de novo em instantes.', details: { motivo: 'PROVEDOR' } });
    const { linha: linhaFora } = await registroDoPedido(fora.body.details.pedidoId);
    expect(linhaFora).toMatchObject({ status: 'INDISPONIVEL', error: 'IA_INDISPONIVEL' });
    expect(linhaFora.errorDetail).toContain('Provedor fora do ar (teste).');

    provedor.prazoMs = 200;
    usar(new FakeLlmClient(() => new Promise(() => undefined)));
    const inicio = Date.now();
    const demorou = await montar(gestora, 'pedido que demora demais').expect(503);
    expect(Date.now() - inicio).toBeLessThan(5000);
    expect(demorou.body).toMatchObject({ code: 'IA_DEMOROU', details: { pedidoId: expect.any(String) } });
    expect((await registroDoPedido(demorou.body.details.pedidoId)).linha).toMatchObject({ status: 'DEMOROU', error: 'IA_DEMOROU' });

    // Erro nosso (não do modelo): FALHOU no registro e na trilha, 500 na resposta.
    const pedidosAntes = await d.db.reportAiRequest.count({ where: { status: 'FALHOU' } });
    usar({
      generateStructured: async () => ({
        output: {
          situacao: 'montado',
          get especificacao(): never {
            throw new Error('falha interna simulada');
          },
        },
        model: 'quebrado',
      }),
    } as unknown as LlmClient);
    await montar(gestora, 'pedido que quebra a conferência').expect(500);
    const falhou = await d.db.reportAiRequest.findFirstOrThrow({ where: { status: 'FALHOU' }, orderBy: { createdAt: 'desc' } });
    expect(await d.db.reportAiRequest.count({ where: { status: 'FALHOU' } })).toBe(pedidosAntes + 1);
    expect((await registroDoPedido(falhou.id)).linha).toMatchObject({ status: 'FALHOU', error: 'ERRO_INTERNO', errorDetail: 'falha interna simulada' });
  });

  it('o catálogo de cada papel vai ao modelo, com as unidades do escopo: a recepção e o médico só a unidade da sessão; o acadêmico, nada', async () => {
    const ia = t.app.get(IaRelatoriosService);
    const papeis: [Role, string][] = [
      ['GESTOR', d.usuarios.gestora],
      ['RECEPCAO', d.usuarios.recepcao],
      ['MEDICO', d.usuarios.medica],
      ['ACADEMICO', d.usuarios.medica],
    ];
    for (const [role, userId] of papeis) {
      const llm = usar(new FakeLlmClient([c.resposta({ situacao: 'fora_do_escopo', motivo: 'Teste do catálogo.' })])) as FakeLlmClient;
      const ctx = await contextoDoPapel(t, d, role, d.unidades.a, userId);
      const r = await ia.montar(ctx, { pedido: 'faltas por profissional este mês' });
      expect(r.situacao, role).toBe('fora_do_escopo');
      const [chamada] = llm.calls as [{ system: string; content: string }];
      const fontes = catalogoPermitido(ROLE_PERMISSIONS[role], { chaves: { regulacao: true } });
      expect(chamada.system, role).toBe(montarPromptSistemaIa(fontes));
      if (role === 'ACADEMICO') {
        expect(fontes).toEqual([]);
        expect(chamada.content).not.toContain('Unidades');
      } else {
        expect(chamada.content, role).toContain(`- ${d.unidades.a}: ${UNIDADE_A}`);
        // A unidade B só para quem tem a rede (a gestão); a recepção e o médico ficam na unidade da sessão.
        const unidadesDoFiltro = chamada.content.split('Unidades solicitantes')[0]!;
        expect(unidadesDoFiltro.includes(d.unidades.b), role).toBe(role === 'GESTOR');
      }
      await registroDoPedido(r.pedidoId, { userId, unitId: d.unidades.a, role });
    }
  });

  it('a fonte da regulação acompanha a chave da instituição: desligada, sai do catálogo enviado e nunca sai montada', async () => {
    const regulacao = c.resposta({
      situacao: 'montado',
      titulo: 'Solicitações à regulação',
      especificacao: c.especificacao('encaminhamentos', { modo: 'analitico', colunas: [c.coluna('protocolo')], periodo: MARCO }),
    });
    const ligada = usar(new FakeLlmClient([regulacao])) as FakeLlmClient;
    const ok = await montar(gestora, 'solicitações à regulação de março de 2031').expect(200);
    expect(ok.body.especificacao.fonte).toBe('encaminhamentos');
    expect(ligada.calls[0]!.system).toContain('"chave":"encaminhamentos"');
    try {
      await preferencias({ regulacaoEnabled: false });
      const desligada = usar(new FakeLlmClient(() => regulacao)) as FakeLlmClient;
      const r = await montar(gestora, 'solicitações à regulação de março de 2031').expect(422);
      expect(r.body).toMatchObject({ code: 'IA_NAO_MONTOU', details: { tentativas: 3, erros: [expect.objectContaining({ codigo: 'FONTE_NAO_PERMITIDA', caminho: 'especificacao.fonte' })] } });
      expect(desligada.calls[0]!.system).not.toContain('"chave":"encaminhamentos"');
      expect(desligada.calls[0]!.system).toBe(montarPromptSistemaIa(catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: { regulacao: false } })));
      // O pedidoIa que montou com a chave ligada não reabre a fonte: a execução recusa pela validação (403).
      await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao: ok.body.especificacao, origem: 'IA', pedidoIa: ok.body.pedidoId }).expect(403);
    } finally {
      await preferencias({ regulacaoEnabled: true });
    }
  });

  it('limites: 20 pedidos por usuário na última hora e 300 por instituição no dia (429 LIMITE_IA, registrado; o barrado não conta)', async () => {
    const llm = usar(new FakeLlmClient(() => PORPROFISSIONAL)) as FakeLlmClient;
    const agora = Date.now();
    const linha = (userId: string, minutosAtras: number, status = 'MONTADO') => ({
      id: randomUUID(),
      userId,
      unitId: d.unidades.a,
      role: 'GESTOR',
      requestText: 'pedido de teste',
      requestHash: sha256('pedido de teste'),
      masks: { cpf: 0, cns: 0, telefone: 0, email: 0 },
      status,
      createdAt: new Date(agora - minutosAtras * 60_000),
    });
    // 19 da gestora na última hora (o mais velho há 50 min), mais um de 61 min atrás e um barrado: o 20º passa, o 21º não.
    await d.db.reportAiRequest.createMany({ data: [...Array.from({ length: 19 }, (_, i) => linha(d.usuarios.gestora, 50 - i)), linha(d.usuarios.gestora, 61), linha(d.usuarios.gestora, 5, 'LIMITE')] });
    await montar(gestora, 'agendamentos por profissional em março de 2031').expect(200);
    const barrado = await montar(gestora, 'agendamentos por profissional em março de 2031').expect(429);
    expect(barrado.body).toMatchObject({ code: 'LIMITE_IA', details: { limite: 'usuario', maximo: 20, pedidoId: expect.any(String) } });
    expect(barrado.body.message).toMatch(/^Você chegou ao limite de 20 pedidos à IA por hora\. Tente de novo às \d{2}:\d{2}\.$/);
    // Volta quando o mais velho da janela faz uma hora.
    const tenteDeNovoEm = Date.parse(barrado.body.details.tenteDeNovoEm);
    expect(Math.abs(tenteDeNovoEm - (agora + 10 * 60_000))).toBeLessThan(5_000);
    expect(barrado.body.details.segundos).toBeGreaterThan(500);
    expect(barrado.body.details.segundos).toBeLessThanOrEqual(600);
    expect(llm.calls).toHaveLength(1);
    const { linha: linhaBarrada, payload } = await registroDoPedido(barrado.body.details.pedidoId);
    expect(linhaBarrada).toMatchObject({ status: 'LIMITE', attempts: 0, error: 'LIMITE_IA', model: null });
    expect(payload).toMatchObject({ situacao: 'LIMITE', erro: 'LIMITE_IA', tentativas: 0 });
    await envelhecer();

    // A instituição: 300 no dia, de outras pessoas (o barrado não conta).
    const outra = randomUUID();
    await d.db.reportAiRequest.createMany({ data: Array.from({ length: LIMITES_RELATORIO.ia.porInstituicaoPorDia }, () => linha(outra, 0)) });
    const daInstituicao = await montar(gestora, 'agendamentos por profissional em março de 2031').expect(429);
    expect(daInstituicao.body).toMatchObject({ code: 'LIMITE_IA', message: 'A instituição chegou ao limite de 300 pedidos à IA por dia. Tente de novo amanhã.', details: { limite: 'instituicao', maximo: 300 } });
    expect(Date.parse(daInstituicao.body.details.tenteDeNovoEm)).toBeGreaterThan(Date.now());
    expect(llm.calls).toHaveLength(1);
    await registroDoPedido(daInstituicao.body.details.pedidoId);
  });

  it('execução e exportação com o pedidoIa: só o do próprio usuário, montado e com a mesma especificação (400 PEDIDO_IA_INVALIDO, sem gravar)', async () => {
    usar(new FakeLlmClient([PORPROFISSIONAL, c.resposta({ situacao: 'fora_do_escopo', motivo: 'Fora.' })]));
    const montado = (await montar(gestora, 'agendamentos por profissional em março de 2031').expect(200)).body;
    const fora = (await montar(gestora, 'estoque da farmácia central').expect(200)).body;
    // Um pedido montado de outra pessoa, com a mesma especificação.
    const deOutra = randomUUID();
    await d.db.reportAiRequest.create({
      data: {
        id: deOutra,
        userId: d.usuarios.recepcao,
        unitId: d.unidades.a,
        role: 'RECEPCAO',
        requestText: 'x',
        requestHash: sha256('x'),
        masks: {},
        status: 'MONTADO',
        specHash: sha256(canonicalJson(montado.especificacao)),
        createdAt: new Date(),
      },
    });
    const executar = (corpo: Record<string, unknown>) => t.http().post('/api/relatorios/executar').set(auth(gestora)).send(corpo);
    const exportar = (corpo: Record<string, unknown>) =>
      t
        .http()
        .post('/api/relatorios/exportar')
        .set(auth(gestora))
        .send({ formato: 'csv', ...corpo });
    const antes = { runs: await d.db.reportRun.count(), trilha: await d.db.auditEntry.count() };
    const casos: [Record<string, unknown>, string][] = [
      [{ especificacao: montado.especificacao, origem: 'IA', pedidoIa: deOutra }, 'NAO_ENCONTRADO'],
      [{ especificacao: montado.especificacao, origem: 'IA', pedidoIa: randomUUID() }, 'NAO_ENCONTRADO'],
      [{ especificacao: montado.especificacao, origem: 'IA', pedidoIa: fora.pedidoId }, 'NAO_MONTADO'],
      [{ especificacao: { ...montado.especificacao, subtotais: false, totalGeral: false }, origem: 'IA', pedidoIa: montado.pedidoId }, 'ESPECIFICACAO_DIFERENTE'],
    ];
    for (const [corpo, motivo] of casos) {
      for (const pedido of [executar, exportar]) {
        const r = await pedido(corpo).expect(400);
        expect(r.body, motivo).toMatchObject({ code: 'PEDIDO_IA_INVALIDO', details: { motivo } });
      }
    }
    // A origem IA sem o pedido (e o pedido sem a origem IA) não passa na validação do corpo.
    expect((await executar({ especificacao: montado.especificacao, origem: 'IA' }).expect(400)).body.code).toBe('VALIDACAO');
    expect((await executar({ especificacao: montado.especificacao, pedidoIa: montado.pedidoId }).expect(400)).body.code).toBe('VALIDACAO');
    expect({ runs: await d.db.reportRun.count(), trilha: await d.db.auditEntry.count() }).toEqual(antes);
    // O próprio, montado e igual: executa e exporta (a mesma especificação, de novo normalizada, dá o mesmo hash).
    await executar({ especificacao: montado.especificacao, origem: 'IA', pedidoIa: montado.pedidoId }).expect(200);
    await exportar({ especificacao: montado.especificacao, origem: 'IA', pedidoIa: montado.pedidoId }).expect(200);
    // Mudou o relatório: a tela executa como avulso.
    const avulso = await executar({ especificacao: { ...montado.especificacao, subtotais: false } }).expect(200);
    expect((await d.db.reportRun.findUniqueOrThrow({ where: { id: avulso.body.execucaoId } })).origin).toBe('AVULSO');
  });

  it('a trilha encadeada continua íntegra', async () => {
    expect(await verifyAuditChain(d.db)).toMatchObject({ ok: true });
  });
});

describe('provedor da IA de relatórios (ProvedorIaRelatorios)', () => {
  const env = { JWT_SECRET: 'segredo-de-teste-com-mais-de-32-caracteres!!', DATA_KEY: Buffer.alloc(32, 7).toString('base64'), MASTER_DATABASE_URL: 'postgresql://x:y@localhost:5432/z' };

  it('o modelo simulado só vale fora da produção; na produção é ignorado, com aviso no log', () => {
    const aviso = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const nota = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      const fora = new ProvedorIaRelatorios(loadConfig({ ...env, NODE_ENV: 'test', OMNI_AI_SIMULADO: '1' }));
      expect(fora.simulado).toBe(true);
      expect(fora.cliente).not.toBeNull();
      expect(aviso).not.toHaveBeenCalled();
      const producao = new ProvedorIaRelatorios(loadConfig({ ...env, NODE_ENV: 'production', OMNI_AI_SIMULADO: '1' }));
      expect(producao.simulado).toBe(false);
      expect(producao.cliente).toBeNull();
      expect(aviso).toHaveBeenCalledWith(expect.stringContaining('OMNI_AI_SIMULADO ignorado'));
      // Com a chave, o cliente do provedor (nenhuma chamada na construção); sem chave nem simulado, nenhum.
      expect(new ProvedorIaRelatorios(loadConfig({ ...env, NODE_ENV: 'production', ANTHROPIC_API_KEY: 'chave-de-teste' })).cliente).toBeInstanceOf(AnthropicLlmClient);
      expect(new ProvedorIaRelatorios(loadConfig({ ...env, NODE_ENV: 'development' })).cliente).toBeNull();
    } finally {
      aviso.mockRestore();
      nota.mockRestore();
    }
  });
});
