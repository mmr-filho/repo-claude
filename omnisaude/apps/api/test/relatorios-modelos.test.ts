import { randomUUID } from 'node:crypto';
import { canonicalJson, demoFixtures, payloadMatches, sha256, verifyAuditChain } from '@omnisaude/database';
import { localDateString, ROLE_PERMISSIONS, type Permission } from '@omnisaude/shared';
import { ACOES_AUDITORIA_RELATORIO, chaveDeBusca, ERROS_RELATORIO, normalizarEspecificacao, type ModeloRelatorio } from '@omnisaude/shared/relatorios';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { binario, criarDados, FUSO, idDoDemo, lerCsv, UNIDADE_A, UNIDADE_B, type DadosRelatorios } from './helpers/relatorios';

const enabled = await pgAvailable();

const MARCO = { tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-14' } as const;
const AGENDA_MARCO = {
  v: 1,
  fonte: 'agendamentos',
  periodo: MARCO,
  colunas: [{ campo: 'data_agendada' }, { campo: 'hora_inicial' }, { campo: 'paciente' }, { campo: 'situacao' }],
  ordenacao: [{ campo: 'data_hora_agendada' }],
};
const CPF_RECEPCAO = demoFixtures.STAFF.find((s) => s.key === 'recepcao')!.cpf;
/** Usa o CPF de quem marcou (auditoria.ler ou cadastros.profissionais): a recepção não vê. */
const COM_CPF_DE_QUEM_MARCOU = {
  v: 1,
  fonte: 'agendamentos',
  periodo: MARCO,
  colunas: [{ campo: 'paciente' }, { campo: 'marcado_por_cpf' }],
  filtros: [{ campo: 'marcado_por_cpf', operador: 'igual', valores: [CPF_RECEPCAO] }],
};

describe.runIf(enabled)('relatórios: modelos salvos (dono, compartilhado, permissões)', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let hugo: string;
  let recepcao: string;
  let hugoId: string;
  /** Modelos criados no caminho dos testes. */
  const m: Record<string, ModeloRelatorio> = {};
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const http = () => t.http();
  const criar = (token: string, corpo: Record<string, unknown>) => http().post('/api/relatorios/modelos').set(auth(token)).send(corpo);
  const ler = (token: string, id: string) => http().get(`/api/relatorios/modelos/${id}`).set(auth(token));
  const listar = (token: string, consulta = '') => http().get(`/api/relatorios/modelos${consulta}`).set(auth(token));
  const nomes = (body: { itens: { nome: string }[] }) => body.itens.map((i) => i.nome);
  const ultimaDaTrilha = (action: string, entityId?: string) => d.db.auditEntry.findFirstOrThrow({ where: { action, ...(entityId ? { entityId } : {}) }, orderBy: { seq: 'desc' } });
  const auditoria = (x: ModeloRelatorio, extra: { duplicadoDe?: string | null; donoId?: string | null } = {}) => ({
    modeloId: x.id,
    nome: x.nome,
    fonte: x.fonte,
    compartilhado: x.compartilhado,
    versao: x.versao,
    especificacaoHash: sha256(canonicalJson(x.especificacao)),
    duplicadoDe: extra.duplicadoDe ?? null,
    donoId: extra.donoId ?? null,
  });
  /** Troca as permissões de um papel enquanto `fn` roda (um papel que hoje não existe: personalizar sem compartilhar). */
  const comPermissoes = async (role: 'RECEPCAO', permissoes: Permission[], fn: () => Promise<void>) => {
    const tabela = ROLE_PERMISSIONS as Record<string, readonly Permission[]>;
    const original = tabela[role]!;
    tabela[role] = permissoes;
    try {
      await fn();
    } finally {
      tabela[role] = original;
    }
  };

  beforeAll(async () => {
    t = await startTestApp('relatorios_modelos');
    d = await criarDados(t);
    // Uma segunda pessoa da gestão (dona de outros modelos): a lotação de gestão na unidade B.
    hugoId = await idDoDemo(d.db, 'faturamento');
    await d.db.userAssignment.create({ data: { userId: hugoId, unitId: d.unidades.b, role: 'GESTOR', cbo: '131205' } });
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    hugo = await t.login('faturamento', UNIDADE_B, 'GESTOR');
    recepcao = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  it('criar: guarda a especificação normalizada, do dono, na versão 1, com a trilha na mesma transação', async () => {
    const res = await criar(gestora, { nome: '  Agendamentos da semana ', descricao: ' Março, todas as unidades ', especificacao: AGENDA_MARCO }).expect(201);
    m.semana = res.body;
    expect(res.body).toMatchObject({
      nome: 'Agendamentos da semana',
      descricao: 'Março, todas as unidades',
      fonte: 'agendamentos',
      modo: 'analitico',
      compartilhado: false,
      dono: { id: d.usuarios.gestora, nome: 'Íris Campos Gestora' },
      meu: true,
      versao: 1,
      disponivel: true,
      motivo: null,
      alteradoPor: { id: d.usuarios.gestora, nome: 'Íris Campos Gestora' },
    });
    expect(res.body.especificacao).toEqual(normalizarEspecificacao(AGENDA_MARCO as never));
    const linha = await d.db.reportModel.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(linha).toMatchObject({ ownerId: d.usuarios.gestora, nameKey: 'agendamentos da semana', source: 'agendamentos', shared: false, version: 1 });
    const entrada = await ultimaDaTrilha(ACOES_AUDITORIA_RELATORIO.modeloCriar, res.body.id);
    expect(entrada).toMatchObject({ entityType: 'ReportModel', userId: d.usuarios.gestora, role: 'GESTOR' });
    expect(payloadMatches(auditoria(res.body), entrada.payloadHash)).toBe(true);

    // A especificação inválida não cria nada; a que usa campo que o papel não vê dá 403 e fica na trilha como recusa.
    const antes = await d.db.reportModel.count();
    const invalida = await criar(gestora, { nome: 'Inválido', especificacao: { ...AGENDA_MARCO, colunas: [] } }).expect(400);
    expect(invalida.body).toMatchObject({ code: 'ESPECIFICACAO_INVALIDA', details: [{ codigo: 'SEM_COLUNAS', caminho: 'colunas' }] });
    const clinico = await criar(gestora, { nome: 'Com CID', especificacao: { v: 1, fonte: 'atendimentos', periodo: MARCO, colunas: [{ campo: 'cid_principal' }] } }).expect(403);
    expect(clinico.body.code).toBe('CAMPO_NAO_PERMITIDO');
    const recusa = await ultimaDaTrilha(ACOES_AUDITORIA_RELATORIO.recusar);
    expect(
      payloadMatches(
        {
          origem: 'MODELO',
          relatorioId: null,
          modeloId: null,
          fonte: 'atendimentos',
          erros: [{ codigo: 'CAMPO_NAO_PERMITIDO', caminho: 'colunas.0.campo', mensagem: 'Seu papel não tem acesso ao campo CID principal.' }],
        },
        recusa.payloadHash,
      ),
    ).toBe(true);
    // Corpo fora do contrato (nome vazio, campo a mais): 400 VALIDACAO.
    expect((await criar(gestora, { nome: '   ', especificacao: AGENDA_MARCO }).expect(400)).body.code).toBe('VALIDACAO');
    expect((await criar(gestora, { nome: 'X', especificacao: AGENDA_MARCO, dono: d.usuarios.recepcao }).expect(400)).body.code).toBe('VALIDACAO');
    expect(await d.db.reportModel.count()).toBe(antes);
  });

  it('o nome é único por dono, sem diferença de acento e caixa; outra pessoa pode repetir', async () => {
    const repetido = await criar(gestora, { nome: 'AGENDAMENTOS DA SÉMANA', especificacao: AGENDA_MARCO }).expect(409);
    expect(repetido.body).toMatchObject({ code: 'MODELO_NOME_DUPLICADO', message: ERROS_RELATORIO.MODELO_NOME_DUPLICADO.mensagem });
    const doHugo = await criar(hugo, { nome: 'Agendamentos da semana', especificacao: { ...AGENDA_MARCO, colunas: [{ campo: 'paciente' }] } }).expect(201);
    m.doHugo = doHugo.body;
    expect(doHugo.body).toMatchObject({ dono: { id: hugoId, nome: 'Hugo Martins Faturista' }, meu: true, compartilhado: false });
  });

  it('o modelo de outra pessoa que não está compartilhado não existe para quem pede (404, também na lista)', async () => {
    expect((await ler(gestora, m.doHugo!.id).expect(404)).body).toMatchObject({ code: 'MODELO_NAO_ENCONTRADO', message: ERROS_RELATORIO.MODELO_NAO_ENCONTRADO.mensagem });
    expect((await ler(gestora, 'nao-e-um-id').expect(404)).body.code).toBe('MODELO_NAO_ENCONTRADO');
    expect((await ler(gestora, '0190a000-0000-7000-8000-000000000000').expect(404)).body.code).toBe('MODELO_NAO_ENCONTRADO');
    expect((await listar(gestora).expect(200)).body.itens.map((i: { id: string }) => i.id)).not.toContain(m.doHugo!.id);
    for (const req of [
      http().patch(`/api/relatorios/modelos/${m.doHugo!.id}`).send({ versao: 1, nome: 'Tomado' }),
      http().post(`/api/relatorios/modelos/${m.doHugo!.id}/duplicar`).send({}),
      http().post(`/api/relatorios/modelos/${m.doHugo!.id}/executar`).send({}),
      http().post(`/api/relatorios/modelos/${m.doHugo!.id}/compartilhar`).send({ compartilhado: false }),
      http().delete(`/api/relatorios/modelos/${m.doHugo!.id}`),
    ])
      expect((await req.set(auth(gestora)).expect(404)).body.code).toBe('MODELO_NAO_ENCONTRADO');
    expect(await d.db.reportModel.count({ where: { id: m.doHugo!.id, version: 1, name: 'Agendamentos da semana' } })).toBe(1);
  });

  it('compartilhado: todos com relatorios.ler veem e executam; só o dono altera (403) e a versão evita a alteração perdida (409)', async () => {
    const comp = await http().post(`/api/relatorios/modelos/${m.doHugo!.id}/compartilhar`).set(auth(hugo)).send({ compartilhado: true, versao: 1 }).expect(200);
    expect(comp.body).toMatchObject({ compartilhado: true, versao: 2 });
    m.doHugo = comp.body;
    expect(payloadMatches(auditoria(comp.body), (await ultimaDaTrilha(ACOES_AUDITORIA_RELATORIO.modeloCompartilhar, m.doHugo!.id)).payloadHash)).toBe(true);
    // Pedido que não muda nada: o modelo como está, sem trilha nova.
    const trilha = await d.db.auditEntry.count();
    expect((await http().post(`/api/relatorios/modelos/${m.doHugo!.id}/compartilhar`).set(auth(hugo)).send({ compartilhado: true }).expect(200)).body.versao).toBe(2);
    expect(await d.db.auditEntry.count()).toBe(trilha);

    const lista = await listar(gestora).expect(200);
    expect(lista.body.itens.map((i: { nome: string; meu: boolean }) => `${i.nome}:${i.meu}`)).toEqual(['Agendamentos da semana:true', 'Agendamentos da semana:false']);
    expect(nomes((await listar(gestora, '?escopo=meus').expect(200)).body)).toEqual(['Agendamentos da semana']);
    expect((await listar(gestora, '?escopo=compartilhados').expect(200)).body.itens.map((i: { id: string }) => i.id)).toEqual([m.doHugo!.id]);
    expect((await listar(gestora, '?busca=hugo').expect(200)).body.itens.map((i: { id: string }) => i.id)).toEqual([m.doHugo!.id]);
    expect((await listar(gestora, '?fonte=atendimentos').expect(200)).body.itens).toEqual([]);
    expect((await listar(gestora, '?escopo=outros').expect(400)).body.code).toBe('VALIDACAO');
    expect((await listar(recepcao).expect(200)).body.itens.map((i: { id: string }) => i.id)).toEqual([m.doHugo!.id]);
    expect((await ler(recepcao, m.doHugo!.id).expect(200)).body).toMatchObject({ meu: false, disponivel: true, dono: { nome: 'Hugo Martins Faturista' } });

    // Só o dono altera.
    const alheio = await http().patch(`/api/relatorios/modelos/${m.doHugo!.id}`).set(auth(gestora)).send({ versao: 2, nome: 'Tomado' }).expect(403);
    expect(alheio.body).toMatchObject({ code: 'MODELO_SEM_ACESSO', message: ERROS_RELATORIO.MODELO_SEM_ACESSO.mensagem });
    const velha = await http().patch(`/api/relatorios/modelos/${m.doHugo!.id}`).set(auth(hugo)).send({ versao: 1, nome: 'Semana (Hugo)' }).expect(409);
    expect(velha.body).toMatchObject({ code: 'MODELO_ALTERADO', details: { versao: 2 } });
    const nova = await http()
      .patch(`/api/relatorios/modelos/${m.doHugo!.id}`)
      .set(auth(hugo))
      .send({ versao: 2, nome: 'Semana (Hugo)', descricao: null, especificacao: { ...AGENDA_MARCO, colunas: [{ campo: 'paciente' }, { campo: 'situacao' }] } })
      .expect(200);
    expect(nova.body).toMatchObject({ nome: 'Semana (Hugo)', descricao: null, versao: 3, alteradoPor: { id: hugoId } });
    expect(nova.body.especificacao.colunas.map((c: { campo: string }) => c.campo)).toEqual(['paciente', 'situacao']);
    m.doHugo = nova.body;
    expect(payloadMatches(auditoria(nova.body), (await ultimaDaTrilha(ACOES_AUDITORIA_RELATORIO.modeloAlterar, m.doHugo!.id)).payloadHash)).toBe(true);
    // A alteração com especificação que o papel não vê também recusa (403, com a trilha).
    const proibida = await http()
      .patch(`/api/relatorios/modelos/${m.doHugo!.id}`)
      .set(auth(hugo))
      .send({ versao: 3, especificacao: { v: 1, fonte: 'atendimentos', periodo: MARCO, colunas: [{ campo: 'desfecho' }] } })
      .expect(403);
    expect(proibida.body.code).toBe('CAMPO_NAO_PERMITIDO');
    expect((await d.db.reportModel.findUniqueOrThrow({ where: { id: m.doHugo!.id } })).version).toBe(3);
  });

  it('duplicar: a cópia é de quem pede, não compartilhada, com "(cópia)", "(cópia 2)" ou o nome dado', async () => {
    const dup = (token: string, id: string, corpo: Record<string, unknown> = {}) => http().post(`/api/relatorios/modelos/${id}/duplicar`).set(auth(token)).send(corpo);
    const c1 = await dup(gestora, m.doHugo!.id).expect(201);
    expect(c1.body).toMatchObject({ nome: 'Semana (Hugo) (cópia)', compartilhado: false, meu: true, versao: 1, dono: { id: d.usuarios.gestora } });
    expect(c1.body.especificacao).toEqual(m.doHugo!.especificacao);
    expect(payloadMatches(auditoria(c1.body, { duplicadoDe: m.doHugo!.id }), (await ultimaDaTrilha(ACOES_AUDITORIA_RELATORIO.modeloDuplicar, c1.body.id)).payloadHash)).toBe(true);
    expect((await dup(gestora, m.doHugo!.id).expect(201)).body.nome).toBe('Semana (Hugo) (cópia 2)');
    expect((await dup(gestora, m.doHugo!.id, { nome: 'Minha semana' }).expect(201)).body.nome).toBe('Minha semana');
    expect((await dup(gestora, m.doHugo!.id, { nome: 'minha  SEMANA' }).expect(409)).body.code).toBe('MODELO_NOME_DUPLICADO');
    // O nome longo é cortado para caber o sufixo.
    const longo = await criar(gestora, { nome: 'L'.repeat(120), especificacao: AGENDA_MARCO }).expect(201);
    const copiaLonga = await dup(gestora, longo.body.id).expect(201);
    expect(copiaLonga.body.nome).toBe(`${'L'.repeat(112)} (cópia)`);
    expect(copiaLonga.body.nome).toHaveLength(120);
  });

  it('para quem não vê um campo: indisponível com o motivo, sem os valores dos filtros, e a execução recusada com a trilha', async () => {
    const cpf = await criar(gestora, { nome: 'Marcados pela recepção', especificacao: COM_CPF_DE_QUEM_MARCOU, compartilhado: true }).expect(201);
    m.cpf = cpf.body;
    expect(cpf.body).toMatchObject({ compartilhado: true, disponivel: true });
    expect(cpf.body.especificacao.filtros[0].valores).toEqual([CPF_RECEPCAO]);
    const vista = await ler(recepcao, m.cpf!.id).expect(200);
    expect(vista.body).toMatchObject({ meu: false, disponivel: false, impedimento: 'acesso' });
    expect(vista.body.motivo).toMatch(/^Seu papel não tem acesso ao campo CPF de quem marcou\./);
    // O valor que a dona digitou não passa adiante: fica o campo e o operador.
    expect(vista.body.especificacao.filtros).toEqual([{ campo: 'marcado_por_cpf', operador: 'igual', valores: [] }]);
    expect(JSON.stringify((await listar(recepcao).expect(200)).body)).not.toContain(CPF_RECEPCAO);
    const resumo = (await listar(recepcao).expect(200)).body.itens.find((i: { id: string }) => i.id === m.cpf!.id);
    expect(resumo).toMatchObject({ disponivel: false });

    const recusas = await d.db.auditEntry.count({ where: { action: ACOES_AUDITORIA_RELATORIO.recusar } });
    const exec = await http().post(`/api/relatorios/modelos/${m.cpf!.id}/executar`).set(auth(recepcao)).send({}).expect(403);
    expect(exec.body).toMatchObject({ code: 'CAMPO_NAO_PERMITIDO', message: 'Seu papel não tem acesso ao campo CPF de quem marcou.' });
    const exp = await http().post(`/api/relatorios/modelos/${m.cpf!.id}/exportar`).set(auth(recepcao)).send({ formato: 'csv' }).expect(403);
    expect(exp.body.code).toBe('CAMPO_NAO_PERMITIDO');
    expect(await d.db.auditEntry.count({ where: { action: ACOES_AUDITORIA_RELATORIO.recusar } })).toBe(recusas + 2);
    const recusa = await ultimaDaTrilha(ACOES_AUDITORIA_RELATORIO.recusar);
    expect(recusa.userId).toBe(d.usuarios.recepcao);
    expect(
      payloadMatches(
        {
          origem: 'MODELO',
          relatorioId: null,
          modeloId: m.cpf!.id,
          fonte: 'agendamentos',
          erros: [
            { codigo: 'CAMPO_NAO_PERMITIDO', caminho: 'colunas.1.campo', mensagem: 'Seu papel não tem acesso ao campo CPF de quem marcou.' },
            { codigo: 'CAMPO_NAO_PERMITIDO', caminho: 'filtros.0.campo', mensagem: 'Seu papel não tem acesso ao campo CPF de quem marcou.' },
          ],
        },
        recusa.payloadHash,
      ),
    ).toBe(true);
  });

  it('o modelo salvo com campo que saiu do catálogo abre (lista e detalhe) com o motivo e o que usar; executar dá 400, nunca 500; o dono ajusta', async () => {
    // Gravados como a tela gravava antes da integração com a agenda da entrega 2: a remarcação era campo de
    // Agendamentos, e Vagas tinha turno e cotas por tipo. Direto na tabela: a API de hoje recusaria salvar.
    const gravar = async (nome: string, dono: string, especificacao: Record<string, unknown>, compartilhado = false) => {
      const agora = new Date();
      const spec = normalizarEspecificacao(especificacao as never);
      const linha = await d.db.reportModel.create({
        data: { id: randomUUID(), ownerId: dono, name: nome, nameKey: chaveDeBusca(nome), source: spec.fonte, spec: spec as never, shared: compartilhado, version: 1, createdAt: agora, updatedAt: agora, updatedBy: dono },
      });
      return linha.id;
    };
    const naRemarcacoes = 'a remarcação tem fonte própria, Remarcações (com quem remarcou, o motivo e o canal).';
    const remarcacoes = await gravar('Remarcações antigas', d.usuarios.gestora, {
      ...AGENDA_MARCO,
      colunas: [...AGENDA_MARCO.colunas, { campo: 'remarcado_por' }],
      filtros: [{ campo: 'canal_remarcacao', operador: 'igual', valores: ['TELEFONE'] }],
    });
    const turnos = await gravar(
      'Cotas por turno',
      hugoId,
      { v: 1, fonte: 'vagas', modo: 'sintetico', periodo: MARCO, agrupamentos: [{ campo: 'turno' }], totalizadores: [{ id: 't1', funcao: 'soma', campo: 'cotas_primeira' }] },
      true,
    );

    const lista = (await listar(gestora).expect(200)).body.itens as { id: string; disponivel: boolean; motivo: string | null; impedimento: string | null }[];
    expect(lista.find((i) => i.id === remarcacoes)).toMatchObject({
      disponivel: false,
      impedimento: 'ajuste',
      motivo: `Remarcado por saiu de Agendamentos: ${naRemarcacoes} (e mais 1 item a corrigir)`,
    });
    expect(lista.find((i) => i.id === turnos)).toMatchObject({
      meu: false,
      disponivel: false,
      impedimento: 'ajuste',
      motivo: 'Turno saiu de Vagas e cotas: a fonte agora tem uma linha por agenda e dia, sem turno. (e mais 1 item a corrigir)',
    });
    // A recepção (vê a agenda) também lista o compartilhado, com o mesmo motivo; abre o detalhe sem erro.
    expect((await ler(recepcao, turnos).expect(200)).body).toMatchObject({ disponivel: false, impedimento: 'ajuste', especificacao: { agrupamentos: [{ campo: 'turno' }] } });
    const detalhe = (await ler(gestora, remarcacoes).expect(200)).body as ModeloRelatorio;
    expect(detalhe.especificacao.colunas.map((c) => c.campo)).toEqual(['data_agendada', 'hora_inicial', 'paciente', 'situacao', 'remarcado_por']);

    // Executar e exportar: 400 com cada item no seu caminho (nunca 500); nada é gravado em report_runs.
    const runs = await d.db.reportRun.count();
    const exec = await http().post(`/api/relatorios/modelos/${remarcacoes}/executar`).set(auth(gestora)).send({}).expect(400);
    expect(exec.body).toMatchObject({ code: 'ESPECIFICACAO_INVALIDA' });
    expect(exec.body.details).toEqual([
      { codigo: 'CAMPO_DESCONHECIDO', caminho: 'colunas.4.campo', mensagem: `Remarcado por saiu de Agendamentos: ${naRemarcacoes}` },
      { codigo: 'CAMPO_DESCONHECIDO', caminho: 'filtros.0.campo', mensagem: `Canal da remarcação saiu de Agendamentos: ${naRemarcacoes}` },
    ]);
    expect((await http().post(`/api/relatorios/modelos/${turnos}/exportar`).set(auth(recepcao)).send({ formato: 'pdf' }).expect(400)).body.code).toBe('ESPECIFICACAO_INVALIDA');
    expect(await d.db.reportRun.count()).toBe(runs);

    // O dono tira o que saiu e o modelo volta a rodar; a cópia de quem não é o dono leva o modelo como está.
    const ajustado = await http()
      .patch(`/api/relatorios/modelos/${remarcacoes}`)
      .set(auth(gestora))
      .send({ versao: 1, especificacao: AGENDA_MARCO })
      .expect(200);
    expect(ajustado.body).toMatchObject({ versao: 2, disponivel: true, motivo: null, impedimento: null });
    expect((await http().post(`/api/relatorios/modelos/${remarcacoes}/executar`).set(auth(gestora)).send({}).expect(200)).body.totalLinhas).toBe(10);
    const copia = await http().post(`/api/relatorios/modelos/${turnos}/duplicar`).set(auth(gestora)).send({}).expect(201);
    expect(copia.body).toMatchObject({ nome: 'Cotas por turno (cópia)', meu: true, disponivel: false, impedimento: 'ajuste' });
    for (const id of [remarcacoes, turnos, copia.body.id as string]) await d.db.reportModel.delete({ where: { id } });
  });

  it('executar e exportar o modelo: o escopo de quem executa, o período do pedido no lugar do dele e report_runs com a origem', async () => {
    const sem = await http().post(`/api/relatorios/modelos/${m.semana!.id}/compartilhar`).set(auth(gestora)).send({ compartilhado: true }).expect(200);
    m.semana = sem.body;
    const daGestora = await http().post(`/api/relatorios/modelos/${m.semana!.id}/executar`).set(auth(gestora)).send({}).expect(200);
    expect(daGestora.body).toMatchObject({ titulo: 'Agendamentos da semana', totalLinhas: 10, escopo: { tipo: 'rede' }, periodo: { de: MARCO.de, ate: MARCO.ate } });
    const daRecepcao = await http().post(`/api/relatorios/modelos/${m.semana!.id}/executar`).set(auth(recepcao)).send({}).expect(200);
    expect(daRecepcao.body).toMatchObject({ totalLinhas: 7, escopo: { tipo: 'unidade', unidade: { id: d.unidades.a, nome: UNIDADE_A } } });
    const dia12 = await http()
      .post(`/api/relatorios/modelos/${m.semana!.id}/executar`)
      .set(auth(recepcao))
      .send({ periodo: { tipo: 'absoluto', de: '2031-03-12', ate: '2031-03-12' } })
      .expect(200);
    expect(dia12.body.linhas.map((l: { data_agendada: string; hora_inicial: string }) => `${l.data_agendada} ${l.hora_inicial}`)).toEqual(['2031-03-12 09:00', '2031-03-12 15:00']);
    expect(dia12.body.especificacao.periodo).toMatchObject({ campo: 'data_agendada', de: '2031-03-12', ate: '2031-03-12' });
    // O modelo guardado não muda.
    expect((await ler(gestora, m.semana!.id).expect(200)).body.especificacao.periodo).toMatchObject({ de: MARCO.de, ate: MARCO.ate });
    const run = await d.db.reportRun.findUniqueOrThrow({ where: { id: dia12.body.execucaoId } });
    expect(run).toMatchObject({ origin: 'MODELO', modelId: m.semana!.id, reportId: null, title: 'Agendamentos da semana', scope: 'UNIDADE', scopeUnitId: d.unidades.a, rowCount: 2, userId: d.usuarios.recepcao });

    const csv = await http().post(`/api/relatorios/modelos/${m.semana!.id}/exportar`).set(auth(recepcao)).send({ formato: 'csv' }).buffer(true).parse(binario).expect(200);
    expect(csv.headers['content-disposition']).toBe(`attachment; filename="agendamentos-da-semana_${localDateString(new Date(), FUSO)}.csv"`);
    expect(lerCsv(csv.body.toString('utf8'))).toHaveLength(8);
    const exp = await d.db.reportRun.findUniqueOrThrow({ where: { id: csv.headers['x-execucao-id'] } });
    expect(exp).toMatchObject({ action: 'EXPORTAR', origin: 'MODELO', modelId: m.semana!.id, format: 'csv', rowCount: 7 });
    expect(await d.db.auditEntry.count({ where: { action: ACOES_AUDITORIA_RELATORIO.exportar, entityId: exp.id } })).toBe(1);

    // No histórico de quem executou, com a origem e o modelo.
    const h = await http().get('/api/relatorios/historico').set(auth(recepcao)).expect(200);
    expect(h.body.itens[0]).toMatchObject({ acao: 'EXPORTAR', origem: 'MODELO', modeloId: m.semana!.id, formato: 'csv', linhas: 7, ok: true });
    expect(h.body.itens.some((i: { acao: string; ok: boolean; erro: string | null }) => i.acao === 'EXECUTAR' && i.ok)).toBe(true);
  });

  it('a recepção (relatorios.ler, sem personalizar) lê e executa, mas não cria, altera, duplica, compartilha nem exclui', async () => {
    const id = m.semana!.id;
    for (const req of [
      http().post('/api/relatorios/modelos').send({ nome: 'Meu', especificacao: AGENDA_MARCO }),
      http().patch(`/api/relatorios/modelos/${id}`).send({ versao: 2, nome: 'Outro' }),
      http().post(`/api/relatorios/modelos/${id}/duplicar`).send({}),
      http().post(`/api/relatorios/modelos/${id}/compartilhar`).send({ compartilhado: false }),
      http().delete(`/api/relatorios/modelos/${id}`),
      http().post('/api/relatorios/executar').send({ especificacao: AGENDA_MARCO }),
    ]) {
      const res = await req.set(auth(recepcao)).expect(403);
      expect(res.body.code).toBe('PROIBIDO');
    }
    expect((await d.db.reportModel.findUniqueOrThrow({ where: { id } })).shared).toBe(true);
  });

  it('um papel com personalizar e sem compartilhar: não cria compartilhado, não exclui nem tira do compartilhamento o de outra pessoa', async () => {
    await comPermissoes('RECEPCAO', [...ROLE_PERMISSIONS.RECEPCAO, 'relatorios.personalizar'], async () => {
      const comp = await criar(recepcao, { nome: 'Da recepção', especificacao: AGENDA_MARCO, compartilhado: true }).expect(403);
      expect(comp.body).toMatchObject({ code: 'PROIBIDO', message: 'Seu papel não pode compartilhar modelos com a instituição.' });
      const proprio = await criar(recepcao, { nome: 'Da recepção', especificacao: AGENDA_MARCO }).expect(201);
      expect(proprio.body).toMatchObject({ compartilhado: false, meu: true });
      // O dono exclui o próprio (a rota aceita personalizar); o de outra pessoa, não.
      const alheio = await http().delete(`/api/relatorios/modelos/${m.semana!.id}`).set(auth(recepcao)).expect(403);
      expect(alheio.body.code).toBe('MODELO_SEM_ACESSO');
      expect((await http().post(`/api/relatorios/modelos/${m.semana!.id}/compartilhar`).set(auth(recepcao)).send({ compartilhado: false }).expect(403)).body.code).toBe('PROIBIDO');
      // A cópia do modelo com campo que o papel não vê também é recusada (traria o valor que ela não pode ver).
      const dup = await http().post(`/api/relatorios/modelos/${m.cpf!.id}/duplicar`).set(auth(recepcao)).send({}).expect(403);
      expect(dup.body.code).toBe('CAMPO_NAO_PERMITIDO');
      // A do modelo que ela vê, sim.
      expect((await http().post(`/api/relatorios/modelos/${m.semana!.id}/duplicar`).set(auth(recepcao)).send({}).expect(201)).body.nome).toBe('Agendamentos da semana (cópia)');
      await http().delete(`/api/relatorios/modelos/${proprio.body.id}`).set(auth(recepcao)).expect(204);
    });
  });

  it('compartilhar e excluir: quem tem relatorios.compartilhar tira do compartilhamento e exclui o de outra pessoa (com o dono na trilha)', async () => {
    // Compartilhar o de outra pessoa, nunca.
    const cpfDaGestora = m.cpf!;
    expect((await http().post(`/api/relatorios/modelos/${cpfDaGestora.id}/compartilhar`).set(auth(hugo)).send({ compartilhado: true }).expect(403)).body.code).toBe('MODELO_SEM_ACESSO');
    const tirado = await http().post(`/api/relatorios/modelos/${cpfDaGestora.id}/compartilhar`).set(auth(hugo)).send({ compartilhado: false }).expect(200);
    expect(tirado.body).toMatchObject({ compartilhado: false, meu: false, versao: 2, alteradoPor: { id: hugoId } });
    const entrada = await ultimaDaTrilha(ACOES_AUDITORIA_RELATORIO.modeloCompartilhar, cpfDaGestora.id);
    expect(entrada.userId).toBe(hugoId);
    const doDono = (await ler(gestora, cpfDaGestora.id).expect(200)).body as ModeloRelatorio;
    expect(payloadMatches(auditoria(doDono, { donoId: d.usuarios.gestora }), entrada.payloadHash)).toBe(true);
    // Agora ele não vê mais.
    await ler(hugo, cpfDaGestora.id).expect(404);

    // Excluir o compartilhado de outra pessoa.
    const alvo = (await ler(gestora, m.doHugo!.id).expect(200)).body as ModeloRelatorio;
    await http().delete(`/api/relatorios/modelos/${alvo.id}`).set(auth(gestora)).expect(204);
    expect(await d.db.reportModel.count({ where: { id: alvo.id } })).toBe(0);
    const exclusao = await ultimaDaTrilha(ACOES_AUDITORIA_RELATORIO.modeloExcluir, alvo.id);
    expect(payloadMatches(auditoria(alvo, { donoId: hugoId }), exclusao.payloadHash)).toBe(true);
    await ler(hugo, alvo.id).expect(404);
    // O dono exclui o próprio.
    await http().delete(`/api/relatorios/modelos/${cpfDaGestora.id}`).set(auth(gestora)).expect(204);
    const propria = await ultimaDaTrilha(ACOES_AUDITORIA_RELATORIO.modeloExcluir, cpfDaGestora.id);
    expect(payloadMatches(auditoria({ ...doDono, compartilhado: false }, { donoId: null }), propria.payloadHash)).toBe(true);
    await http().delete(`/api/relatorios/modelos/${cpfDaGestora.id}`).set(auth(gestora)).expect(404);

    expect(await verifyAuditChain(d.db)).toMatchObject({ ok: true });
  });
});
