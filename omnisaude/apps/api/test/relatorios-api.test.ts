import { canonicalJson, payloadMatches, sha256, verifyAuditChain } from '@omnisaude/database';
import { localDateString, ROLE_PERMISSIONS, type Role } from '@omnisaude/shared';
import {
  CATALOGO_RELATORIOS,
  colunasDoResultado,
  ERROS_RELATORIO,
  FUNCOES_POR_TIPO,
  MENSAGEM_PDF_GRANDE,
  MENSAGEM_PDF_PAGINAS,
  normalizarEspecificacao,
  PAGINA_MAXIMA_RELATORIO,
  ROTAS_RELATORIOS,
  temAlgumaPermissao,
  TETO_LINHAS_RELATORIO,
  TETO_PESO_PDF,
  validarEspecificacao,
  type FonteCatalogo,
} from '@omnisaude/shared/relatorios';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DomainError } from '../src/core/errors';
import { TenantsService } from '../src/core/database';
import { lerXlsx } from '../src/modules/migracao/leitura/xlsx';
import { CATALOGO_SQL, colunasDoCampo, RELACOES_RELATORIOS } from '../src/modules/relatorios/catalogo';
import { ExecucaoRelatorios } from '../src/modules/relatorios/execucao';
import { EscritorPdf } from '../src/modules/relatorios/exportacao/pdf';
import { RegistroRelatoriosFixos } from '../src/modules/relatorios/fixos';
import { MotorRelatorios } from '../src/modules/relatorios/motor';
import { RelatoriosService } from '../src/modules/relatorios/relatorios.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import {
  binario,
  CODIGOS,
  contextoDoPapel,
  criarDados,
  EMPATADOS_VOLUME,
  FUSO,
  lerCsv,
  LINHAS_VOLUME,
  textoDoPdf,
  TIPO_DA_INSTITUICAO,
  UNIDADE_A,
  UNIDADE_B,
  UNIDADE_EXTERNA,
  UNIDADE_VOLUME,
  type DadosRelatorios,
} from './helpers/relatorios';

const enabled = await pgAvailable();

const MARCO = { tipo: 'absoluto', de: '2031-03-10', ate: '2031-03-14' } as const;
const JULHO = { tipo: 'absoluto', de: '2031-07-01', ate: '2031-07-01' } as const;
type Corpo = Record<string, unknown>;

/** Agendamentos de março por unidade e profissional, com contagens condicionais e medidas derivadas. */
const TOTAIS = {
  v: 1,
  fonte: 'agendamentos',
  colunas: [{ campo: 'data_agendada' }, { campo: 'hora_inicial' }, { campo: 'paciente' }, { campo: 'situacao' }],
  periodo: MARCO,
  agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'profissional' }],
  totalizadores: [
    { id: 'agendamentos', funcao: 'contagem' },
    { id: 'executados', funcao: 'contagem', rotulo: 'Executados', condicoes: [{ campo: 'executado', operador: 'igual', valores: [true] }] },
    { id: 'faltas', funcao: 'contagem', rotulo: 'Faltas', condicoes: [{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }] },
    { id: 'pct', funcao: 'derivado', operacao: 'percentual', operandos: ['executados', 'agendamentos'], rotulo: '% executados', casasDecimais: 1 },
    { id: 'pendentes', funcao: 'derivado', operacao: 'subtracao', operandos: ['agendamentos', 'executados'], rotulo: 'Não executados' },
  ],
  subtotais: true,
  totalGeral: true,
  ordenacao: [{ campo: 'data_hora_agendada' }],
};

/** Uma pessoa de cada tipo de dado, para o arquivo (CSV e XLSX). */
const PLANILHA = {
  v: 1,
  fonte: 'agendamentos',
  colunas: [
    { campo: 'data_agendada' },
    { campo: 'data_hora_agendada' },
    { campo: 'hora_inicial' },
    { campo: 'paciente' },
    { campo: 'paciente_cpf' },
    { campo: 'situacao' },
    { campo: 'executado' },
    { campo: 'unidade_realizadora' },
  ],
  periodo: MARCO,
  ordenacao: [{ campo: 'data_hora_agendada' }],
};

describe.runIf(enabled)('relatórios: execução, escopo, auditoria e exportação', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let recepcaoA: string;
  let recepcaoCentro: string;
  let svc: RelatoriosService;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const executar = (token: string, especificacao: unknown, extra: Corpo = {}) =>
    t
      .http()
      .post('/api/relatorios/executar')
      .set(auth(token))
      .send({ especificacao, ...extra });
  const exportar = (token: string, especificacao: unknown, formato: string, extra: Corpo = {}) =>
    t
      .http()
      .post('/api/relatorios/exportar')
      .set(auth(token))
      .send({ especificacao, formato, ...extra })
      .buffer(true)
      .parse(binario);
  const hoje = () => localDateString(new Date(), FUSO);

  beforeAll(async () => {
    t = await startTestApp('relatorios');
    d = await criarDados(t, { volume: true });
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcaoA = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
    recepcaoCentro = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    svc = t.app.get(RelatoriosService);
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  // ─── Catálogo e permissões ──────────────────────────────────────────────────

  it('o catálogo traz as fontes, os campos e o escopo do papel, o fuso, hoje e os formatos', async () => {
    const g = await t.http().get('/api/relatorios/catalogo').set(auth(gestora)).expect(200);
    expect(g.body).toMatchObject({ versao: 1, fusoHorario: FUSO, hoje: hoje(), unidade: { id: d.unidades.a, nome: UNIDADE_A }, formatos: ['pdf', 'xlsx', 'csv'] });
    expect(g.body.pode).toEqual({ personalizar: true, compartilhar: true, exportar: true, rede: true });
    expect(g.body.fontes.map((f: { chave: string; escopo: string }) => `${f.chave}:${f.escopo}`)).toEqual([
      'pessoas:rede',
      'agendamentos:rede',
      'remarcacoes:rede',
      'vagas:rede',
      'atendimentos:rede',
      'referencias:rede',
      'encaminhamentos:rede',
      'conferencia:rede',
    ]);
    const campos = (body: { fontes: { chave: string; campos: { chave: string }[] }[] }, fonte: string) => body.fontes.find((f) => f.chave === fonte)!.campos.map((c) => c.chave);
    expect(campos(g.body, 'agendamentos')).toContain('marcado_por_cpf');
    // A gestão não tem prontuario.ler: sem os campos clínicos. O número do prontuário e os códigos vieram com a agenda
    // (0036); o código e o resultado do atendimento, com a 0039 (nenhum campo pendente desde a entrega 4).
    expect(campos(g.body, 'atendimentos')).not.toContain('cid_principal');
    expect(campos(g.body, 'atendimentos')).toEqual(expect.arrayContaining(['atendimento_codigo', 'realizado']));
    expect(campos(g.body, 'agendamentos')).toEqual(
      expect.arrayContaining(['prontuario', 'unidade_solicitante', 'agendamento_codigo', 'profissional_codigo', 'agenda_codigo', 'atendimento_codigo', 'resultado_atendimento']),
    );

    const r = await t.http().get('/api/relatorios/catalogo').set(auth(recepcaoA)).expect(200);
    expect(r.body.pode).toEqual({ personalizar: false, compartilhar: false, exportar: true, rede: false });
    expect(r.body.fontes.map((f: { chave: string; escopo: string }) => `${f.chave}:${f.escopo}`)).toEqual([
      'pessoas:rede',
      'agendamentos:unidade',
      'remarcacoes:unidade',
      'vagas:unidade',
      'atendimentos:unidade',
      'referencias:unidade',
      'encaminhamentos:unidade',
      'conferencia:unidade',
    ]);
    expect(campos(r.body, 'agendamentos')).not.toContain('marcado_por_cpf');
    expect(campos(r.body, 'agendamentos')).toContain('paciente_cpf');
  });

  it('cada papel passa só nas rotas que ROTAS_RELATORIOS dá a ele (os outros: 403 PROIBIDO)', async () => {
    const umPorPapel = ['recepcao', 'enfermeiro', 'medica', 'dentista', 'social', 'nir', 'farmaceutica', 'faturamento', 'gestora', 'acs', 'vigilancia', 'nucleo', 'ace', 'supervisora', 'coordenador'];
    const vistos = new Set<string>();
    for (const chave of umPorPapel) {
      const token = await t.login(chave);
      const sessao = await t.http().get('/api/auth/me').set(auth(token));
      const role = sessao.body.context.role as Role;
      vistos.add(role);
      const perms = ROLE_PERMISSIONS[role];
      for (const [nome, rota] of Object.entries(ROTAS_RELATORIOS)) {
        const caminho = `/api${rota.caminho.replace(':lista', 'unidades').replace(':id', nome.includes('ixo') ? 'NAO_EXISTE' : '00000000-0000-4000-8000-000000000000')}`;
        const req = t.http()[rota.metodo.toLowerCase() as 'get' | 'post' | 'patch' | 'delete'](caminho).set(auth(token));
        const res = rota.metodo === 'GET' || rota.metodo === 'DELETE' ? await req : await req.send({});
        const pode = rota.permissoes.some((p) => perms.includes(p));
        if (pode) expect(res.status, `${role} ${nome}`).not.toBe(403);
        else {
          expect(res.status, `${role} ${nome}`).toBe(403);
          expect(res.body.code).toBe('PROIBIDO');
        }
      }
    }
    expect(vistos.size).toBe(umPorPapel.length);
    // A exportação pede também a leitura equivalente: a recepção (sem relatorios.personalizar) não exporta o avulso.
    const recusa = await exportar(recepcaoA, PLANILHA, 'csv').expect(403);
    expect(JSON.parse(recusa.body.toString()).code).toBe('PROIBIDO');
  });

  it('matriz por papel: a fonte, o campo pessoal e o clínico seguem as permissões das telas (403 com a trilha)', async () => {
    const periodoDe = (f: FonteCatalogo) => (f.periodoObrigatorio ? { ...MARCO, campo: f.campoPeriodo } : null);
    const umCampo = (f: FonteCatalogo, sensibilidade: string) => f.campos.find((c) => c.sensibilidade === sensibilidade && !c.pendencia && c.permissoes.length === 1);
    const resultado = async (role: Role, especificacao: Corpo) => {
      const ctx = await contextoDoPapel(t, d, role, d.unidades.a, d.usuarios.gestora);
      try {
        await svc.executar(ctx, { especificacao, pagina: 1 });
        return 'ok';
      } catch (e) {
        expect(e).toBeInstanceOf(DomainError);
        return (e as DomainError).code;
      }
    };
    const recusasAntes = await d.db.auditEntry.count({ where: { action: 'relatorio.recusado' } });
    let recusas = 0;
    const matriz: Record<string, Record<string, string>> = {};
    for (const role of Object.keys(ROLE_PERMISSIONS) as Role[]) {
      const perms = ROLE_PERMISSIONS[role];
      matriz[role] = {};
      for (const f of CATALOGO_RELATORIOS) {
        const admin = f.campos.find((c) => c.sensibilidade === 'administrativo' && !c.pendencia && c.permissoes.length === 0)!;
        const base = { v: 1, fonte: f.chave, periodo: periodoDe(f) };
        const fonte = await resultado(role, { ...base, colunas: [{ campo: admin.chave }] });
        expect(fonte, `${role} ${f.chave}`).toBe(temAlgumaPermissao(perms, f.permissoes) ? 'ok' : 'FONTE_NAO_PERMITIDA');
        matriz[role]![f.chave] = fonte;
        if (fonte !== 'ok') {
          recusas++;
          continue;
        }
        for (const sensibilidade of ['pessoal', 'clinico']) {
          const c = umCampo(f, sensibilidade);
          if (!c) continue;
          // Também só no filtro: não se filtra pelo que não se vê.
          const r = await resultado(role, { ...base, colunas: [{ campo: admin.chave }], filtros: [{ campo: c.chave, operador: 'nao_vazio' }] });
          const esperado = temAlgumaPermissao(perms, c.permissoes) ? 'ok' : 'CAMPO_NAO_PERMITIDO';
          expect(r, `${role} ${f.chave}.${c.chave}`).toBe(esperado);
          matriz[role]![`${f.chave}.${sensibilidade}`] = r;
          if (r !== 'ok') recusas++;
        }
      }
    }
    // Alguns pontos fixos da matriz, além da regra.
    expect(matriz.RECEPCAO).toMatchObject({ agendamentos: 'ok', 'agendamentos.pessoal': 'ok', remarcacoes: 'ok', 'remarcacoes.pessoal': 'ok', 'atendimentos.clinico': 'CAMPO_NAO_PERMITIDO' });
    expect(matriz.ENFERMAGEM).toMatchObject({ agendamentos: 'FONTE_NAO_PERMITIDA', remarcacoes: 'FONTE_NAO_PERMITIDA', 'atendimentos.clinico': 'ok', pessoas: 'ok' });
    expect(matriz.FARMACIA).toMatchObject({ pessoas: 'ok', agendamentos: 'FONTE_NAO_PERMITIDA', encaminhamentos: 'FONTE_NAO_PERMITIDA' });
    expect(matriz.ACE).toMatchObject({ pessoas: 'FONTE_NAO_PERMITIDA', agendamentos: 'FONTE_NAO_PERMITIDA' });
    expect(matriz.GESTOR).toMatchObject({ 'atendimentos.clinico': 'CAMPO_NAO_PERMITIDO', 'agendamentos.pessoal': 'ok' });
    // O CPF de quem marcou: só com auditoria.ler ou cadastros.profissionais (a gestão vê; a recepção, não).
    const cpfDeQuemMarcou = { v: 1, fonte: 'agendamentos', periodo: MARCO, colunas: [{ campo: 'marcado_por_cpf' }] };
    expect(await resultado('GESTOR', cpfDeQuemMarcou)).toBe('ok');
    expect(await resultado('RECEPCAO', cpfDeQuemMarcou)).toBe('CAMPO_NAO_PERMITIDO');
    recusas++;
    // Cada recusa (403) ficou na trilha como relatorio.recusado, só com os erros de acesso.
    expect(await d.db.auditEntry.count({ where: { action: 'relatorio.recusado' } })).toBe(recusasAntes + recusas);
  });

  // ─── Escopo da unidade ──────────────────────────────────────────────────────

  it('no escopo da unidade, cada fonte mostra só a unidade da sessão (e o filtro do pedido não abre outra)', async () => {
    const linhas = async (role: Role, unidade: string, especificacao: Corpo) => {
      const ctx = await contextoDoPapel(t, d, role, unidade, d.usuarios.recepcao);
      const r = await svc.executar(ctx, { especificacao, pagina: 1 });
      return { total: r.totalLinhas, escopo: r.escopo };
    };
    const agendamentos = { v: 1, fonte: 'agendamentos', periodo: MARCO, colunas: [{ campo: 'paciente' }] };
    expect(await linhas('RECEPCAO', d.unidades.a, agendamentos)).toEqual({ total: 7, escopo: { tipo: 'unidade', unidade: { id: d.unidades.a, nome: UNIDADE_A } } });
    // A unidade da sessão é a realizadora, como na lista da agenda: a B não vê o agendamento que pediu à A (o nº 1).
    expect((await linhas('RECEPCAO', d.unidades.b, agendamentos)).total).toBe(3);
    const pedidosPelaB = { ...agendamentos, filtros: [{ campo: 'unidade_solicitante', operador: 'igual', valores: [d.unidades.b] }] };
    expect((await linhas('RECEPCAO', d.unidades.b, pedidosPelaB)).total).toBe(2);
    expect((await linhas('RECEPCAO', d.unidades.a, pedidosPelaB)).total).toBe(1);
    expect((await linhas('GESTOR', d.unidades.a, pedidosPelaB)).total).toBe(3);
    expect(await linhas('GESTOR', d.unidades.a, agendamentos)).toEqual({ total: 10, escopo: { tipo: 'rede', unidade: null } });
    const outraUnidade = { ...agendamentos, filtros: [{ campo: 'unidade_realizadora', operador: 'igual', valores: [d.unidades.b] }] };
    expect((await linhas('RECEPCAO', d.unidades.a, outraUnidade)).total).toBe(0);
    expect((await linhas('GESTOR', d.unidades.a, outraUnidade)).total).toBe(3);

    expect((await linhas('RECEPCAO', d.unidades.a, { v: 1, fonte: 'vagas', periodo: MARCO, colunas: [{ campo: 'agenda' }] })).total).toBe(10);
    expect((await linhas('RECEPCAO', d.unidades.b, { v: 1, fonte: 'vagas', periodo: MARCO, colunas: [{ campo: 'agenda' }] })).total).toBe(5);
    expect((await linhas('RECEPCAO', d.unidades.a, { v: 1, fonte: 'atendimentos', periodo: MARCO, colunas: [{ campo: 'paciente' }] })).total).toBe(4);
    expect((await linhas('RECEPCAO', d.unidades.b, { v: 1, fonte: 'atendimentos', periodo: MARCO, colunas: [{ campo: 'paciente' }] })).total).toBe(1);
    // Conferência: os 7 agendamentos e o atendimento sem agendamento da A; na B, os 3 agendamentos. A especificação v1
    // sem filtro do registro continua sem o dia de agenda (0039), que só entra a pedido: os 9 dias da A (a manhã sem o
    // dia 13, fechado, e a tarde) e os 4 da pediatria na B (o dia 12 fechou por feriado).
    expect((await linhas('RECEPCAO', d.unidades.a, { v: 1, fonte: 'conferencia', periodo: MARCO, colunas: [{ campo: 'paciente' }] })).total).toBe(8);
    expect((await linhas('RECEPCAO', d.unidades.b, { v: 1, fonte: 'conferencia', periodo: MARCO, colunas: [{ campo: 'paciente' }] })).total).toBe(3);
    const comDias = (unidade: string) =>
      linhas('RECEPCAO', unidade, {
        v: 1,
        fonte: 'conferencia',
        periodo: MARCO,
        colunas: [{ campo: 'paciente' }],
        filtros: [{ campo: 'registro', operador: 'igual', valores: ['AGENDAMENTO', 'SEM_AGENDAMENTO', 'DIA_AGENDA'] }],
      });
    expect([(await comDias(d.unidades.a)).total, (await comDias(d.unidades.b)).total]).toEqual([17, 7]);
    // Remarcações: pela unidade do agendamento remarcado (a realizadora).
    const remarcacoes = { v: 1, fonte: 'remarcacoes', periodo: { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' }, colunas: [{ campo: 'paciente' }] };
    expect((await linhas('RECEPCAO', d.unidades.a, remarcacoes)).total).toBe(1);
    expect((await linhas('RECEPCAO', d.unidades.b, remarcacoes)).total).toBe(1);
    expect(await linhas('GESTOR', d.unidades.a, remarcacoes)).toEqual({ total: 2, escopo: { tipo: 'rede', unidade: null } });
    const encaminhamentos = { v: 1, fonte: 'encaminhamentos', periodo: { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' }, colunas: [{ campo: 'protocolo' }] };
    expect((await linhas('RECEPCAO', d.unidades.a, encaminhamentos)).total).toBe(1);
    // A regulação (regulacao.regular) vê a rede nos encaminhamentos, como na tela.
    expect(await linhas('NIR', d.unidades.a, encaminhamentos)).toEqual({ total: 2, escopo: { tipo: 'rede', unidade: null } });
    // Pessoas: o cadastro da rede, como a tela de Pessoas.
    const pessoas = { v: 1, fonte: 'pessoas', colunas: [{ campo: 'nome' }], filtros: [{ campo: 'codigo', operador: 'comeca_com', valores: ['T0'] }] };
    expect(await linhas('RECEPCAO', d.unidades.b, pessoas)).toEqual({ total: 6, escopo: { tipo: 'rede', unidade: null } });
  });

  it('o relatório fixo roda com o escopo de quem executa (a recepção pela rota, em cada unidade)', async () => {
    const registro = t.app.get(RegistroRelatoriosFixos);
    registro.registrar({
      id: 'TESTE_ESCOPO',
      codigo: 'T01',
      titulo: 'Agendamentos do período (teste)',
      descricao: 'Relatório de teste do escopo.',
      categoria: 'Teste',
      palavrasChave: ['escopo'],
      permissoes: [],
      especificacao: { v: 1, fonte: 'agendamentos', colunas: [{ campo: 'data_agendada' }, { campo: 'paciente' }] },
      formulario: [{ chave: 'periodo', rotulo: 'Período', tipo: 'periodo', campo: 'data_agendada', obrigatorio: true, padrao: 'hoje' }],
      layout: {
        orientacao: 'retrato',
        titulo: 'Agendamentos do período (teste)',
        grupos: [],
        detalhe: {
          modo: 'colunas',
          colunas: [
            { titulo: 'Data', partes: [{ campo: 'data_agendada' }], largura: 1 },
            { titulo: 'Paciente', partes: [{ campo: 'paciente' }], largura: 3 },
          ],
        },
        totaisGerais: [],
        filtrosNoCabecalho: true,
      },
    });
    const valores = { periodo: { de: MARCO.de, ate: MARCO.ate } };
    const a = await t.http().post('/api/relatorios/fixos/TESTE_ESCOPO/executar').set(auth(recepcaoA)).send({ valores }).expect(200);
    expect(a.body).toMatchObject({ totalLinhas: 7, escopo: { tipo: 'unidade', unidade: { nome: UNIDADE_A } }, filtrosDescritos: ['Período: 10/03/2031 a 14/03/2031'] });
    const centro = await t.http().post('/api/relatorios/fixos/TESTE_ESCOPO/executar').set(auth(recepcaoCentro)).send({ valores }).expect(200);
    expect(centro.body.totalLinhas).toBe(0);
    const g = await t.http().post('/api/relatorios/fixos/TESTE_ESCOPO/executar').set(auth(gestora)).send({ valores }).expect(200);
    expect(g.body.totalLinhas).toBe(10);
  });

  it('cada coluna do mapa da API existe na view, e todo campo de toda fonte roda no banco (coluna, grupo e totalizador)', async () => {
    const colunas = await d.db.$queryRaw<{ tabela: string; coluna: string }[]>`SELECT table_name AS tabela, column_name AS coluna FROM information_schema.columns WHERE table_schema = 'bi' AND table_name LIKE 'rel%'`;
    const porView = new Map<string, Set<string>>();
    for (const c of colunas) porView.set(`bi.${c.tabela}`, (porView.get(`bi.${c.tabela}`) ?? new Set()).add(c.coluna));
    for (const fonte of Object.values(CATALOGO_SQL)) {
      const existentes = typeof fonte.de === 'string' ? porView.get(fonte.de.replace(/ r$/, '')) : undefined;
      expect(existentes, fonte.chave).toBeDefined();
      for (const [chave, c] of Object.entries(fonte.campos)) for (const coluna of colunasDoCampo(c)) expect(existentes!.has(coluna), `${fonte.chave}.${chave}: ${coluna}`).toBe(true);
      for (const coluna of fonte.id) expect(existentes!.has(coluna), `${fonte.chave} (id): ${coluna}`).toBe(true);
    }
    // A dos bloqueios fica para a lista dos fechamentos (sem leitor ainda); a dos turnos saiu com o modelo antigo da agenda.
    expect(porView.has('bi.rel_agenda_bloqueios')).toBe(true);
    expect(porView.has('bi.rel_agenda_turnos')).toBe(false);

    // Todos os campos (os clínicos também: catálogo inteiro, sem papel) como coluna, como grupo e como totalizador.
    const motor = t.app.get(MotorRelatorios);
    const rodar = async (entrada: Corpo) => {
      const r = validarEspecificacao(entrada, CATALOGO_RELATORIOS, { hoje: hoje() });
      if (!r.ok) throw new Error(JSON.stringify(r.erros));
      const periodo = r.especificacao.periodo ? { de: '2031-03-01', ate: '2031-03-31' } : null;
      return motor.pagina({ tenantId: d.tenantId, spec: r.especificacao, contexto: { fuso: FUSO, hoje: hoje(), escopo: { tipo: 'rede', unidadeId: null }, periodo } }, 1);
    };
    const pedacos = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
    for (const f of CATALOGO_RELATORIOS) {
      const campos = f.campos.filter((c) => !c.pendencia);
      const base = { v: 1, fonte: f.chave, periodo: f.periodoObrigatorio ? { tipo: 'absoluto', de: '2031-03-01', ate: '2031-03-31' } : null };
      for (const lote of pedacos(campos, 40)) {
        const r = await rodar({
          ...base,
          colunas: lote.map((c) => ({ campo: c.chave })),
          ordenacao: lote
            .filter((c) => c.ordena)
            .slice(0, 6)
            .map((c) => ({ campo: c.chave })),
        });
        expect(r.linhas.length, f.chave).toBe(Math.min(r.totalLinhas, 200));
      }
      const totalizadores = campos.filter((c) => c.totaliza).map((c, i) => ({ id: `t${i}`, funcao: FUNCOES_POR_TIPO[c.tipo][i % FUNCOES_POR_TIPO[c.tipo].length], campo: c.chave }));
      for (const grupos of pedacos(
        campos.filter((c) => c.agrupa),
        4,
      ))
        for (const tot of pedacos(totalizadores, 12)) await rodar({ ...base, modo: 'sintetico', agrupamentos: grupos.map((c) => ({ campo: c.chave })), totalizadores: tot, subtotais: true });
    }
  });

  it('somente leitura: o pool do relatório não escreve nem lê fora das views, e o SQL que escreve não passa do guarda', async () => {
    const tenants = t.app.get(TenantsService);
    const pool = await tenants.readonlyPool(d.tenantId);
    await expect(pool.query('SELECT * FROM public.appointments LIMIT 1')).rejects.toThrow(/permission denied/);
    await expect(pool.query('SELECT * FROM public.report_runs LIMIT 1')).rejects.toThrow(/permission denied/);
    await expect(pool.query('DELETE FROM bi.rel_agendamentos')).rejects.toThrow();
    expect((await pool.query('SHOW transaction_read_only')).rows[0].transaction_read_only).toBe('on');
    const execucao = t.app.get(ExecucaoRelatorios);
    for (const sql of ['DELETE FROM bi.rel_agendamentos', 'SELECT * FROM public.users', 'SELECT pg_sleep(1)', 'SELECT 1; DROP TABLE appointments']) {
      await expect(execucao.executar(d.tenantId, 'tela', 10, (s) => s.consultar({ sql, valores: [] }))).rejects.toMatchObject({ code: 'CONSULTA_FALHOU', status: 422 });
    }
    expect(await d.db.appointment.count({ where: { unitId: d.unidades.a } })).toBe(11);
  });

  it('nenhuma rota recebe SQL do navegador: as do BI saíram (decisão 8) e respondem 404, sem chegar às views dos relatórios, que têm CPF, telefone e endereço', async () => {
    expect(RELACOES_RELATORIOS).toContain('bi.rel_pessoas');
    for (const relacao of RELACOES_RELATORIOS) {
      for (const rota of ['/api/bi/run', '/api/bi/export']) {
        const res = await t
          .http()
          .post(rota)
          .set(auth(gestora))
          .send({ sql: `select * from ${relacao}` })
          .expect(404);
        expect(res.body.code, `${rota} ${relacao}`).toBeUndefined();
      }
    }
  });

  // ─── Totais, fuso e paginação ───────────────────────────────────────────────

  it('analítico com grupos: subtotais, total geral, contagens condicionais e medidas derivadas conferem', async () => {
    const r = await executar(gestora, TOTAIS).expect(200);
    expect(r.body).toMatchObject({ totalLinhas: 10, paginas: 1, truncado: false, pagina: 1, tamanhoPagina: 200, periodo: { de: MARCO.de, ate: MARCO.ate } });
    const pct = (a: number, b: number) => (100 * a) / b;
    expect(r.body.grupos).toEqual([
      { nivel: 1, valores: { unidade_realizadora: UNIDADE_A }, inicio: 0, linhas: 7, totais: { agendamentos: 7, executados: 3, faltas: 1, pct: pct(3, 7), pendentes: 4 } },
      {
        nivel: 2,
        valores: { unidade_realizadora: UNIDADE_A, profissional: 'Alice Teste Relatório' },
        inicio: 0,
        linhas: 7,
        totais: { agendamentos: 7, executados: 3, faltas: 1, pct: pct(3, 7), pendentes: 4 },
      },
      { nivel: 1, valores: { unidade_realizadora: UNIDADE_B }, inicio: 7, linhas: 3, totais: { agendamentos: 3, executados: 1, faltas: 1, pct: pct(1, 3), pendentes: 2 } },
      {
        nivel: 2,
        valores: { unidade_realizadora: UNIDADE_B, profissional: 'Bento Teste Relatório' },
        inicio: 7,
        linhas: 3,
        totais: { agendamentos: 3, executados: 1, faltas: 1, pct: pct(1, 3), pendentes: 2 },
      },
    ]);
    expect(r.body.totalGeral).toEqual({ agendamentos: 10, executados: 4, faltas: 2, pct: 40, pendentes: 6 });
    // As linhas na ordem dos grupos e, dentro deles, da data e hora (a das 22h do dia 14 fecha a unidade A).
    expect(r.body.linhas.map((l: { hora_inicial: string }) => l.hora_inicial)).toEqual(['08:00', '08:20', '08:40', '14:00', '09:00', '15:00', '22:00', '10:00', '10:00', '10:00']);
    expect(r.body.totalizadores.map((c: { chave: string; rotulo: string }) => `${c.chave}:${c.rotulo}`)).toEqual([
      'agendamentos:Quantidade',
      'executados:Executados',
      'faltas:Faltas',
      'pct:% executados',
      'pendentes:Não executados',
    ]);
    expect(r.body.filtrosDescritos).toEqual(['Data agendada: 10/03/2031 a 14/03/2031']);
    expect(r.body.layout.grupos[0].rodape.map((x: { rotulo: string }) => x.rotulo)).toEqual(['Quantidade', 'Executados', 'Faltas', '% executados', 'Não executados']);
  });

  it('sintético: uma linha por grupo do último nível, os de fora como grupos, menor e maior data', async () => {
    const especificacao = {
      v: 1,
      fonte: 'agendamentos',
      modo: 'sintetico',
      periodo: MARCO,
      agrupamentos: [{ campo: 'unidade_realizadora' }, { campo: 'situacao' }],
      totalizadores: [
        { id: 'agendamentos', funcao: 'contagem' },
        { id: 'primeira', funcao: 'contagem', condicoes: [{ campo: 'tipo', operador: 'igual', valores: ['PRIMEIRA_CONSULTA'] }] },
        { id: 'primeiro_dia', funcao: 'minimo', campo: 'data_agendada' },
        { id: 'ultimo_dia', funcao: 'maximo', campo: 'data_agendada' },
      ],
      subtotais: true,
    };
    const r = await executar(gestora, especificacao).expect(200);
    const linha = (u: string, situacao: string, agendamentos: number, primeira: number, de: string, ate: string) => ({
      unidade_realizadora: u,
      situacao,
      agendamentos,
      primeira,
      primeiro_dia: de,
      ultimo_dia: ate,
    });
    expect(r.body.linhas).toEqual([
      linha(UNIDADE_A, 'AGENDADO', 1, 1, '2031-03-10', '2031-03-10'),
      linha(UNIDADE_A, 'CONFIRMADO', 1, 1, '2031-03-12', '2031-03-12'),
      linha(UNIDADE_A, 'ATENDIDO', 3, 1, '2031-03-10', '2031-03-14'),
      linha(UNIDADE_A, 'FALTOU', 1, 0, '2031-03-10', '2031-03-10'),
      linha(UNIDADE_A, 'CANCELADO', 1, 1, '2031-03-10', '2031-03-10'),
      linha(UNIDADE_B, 'AGENDADO', 1, 1, '2031-03-13', '2031-03-13'),
      linha(UNIDADE_B, 'ATENDIDO', 1, 1, '2031-03-10', '2031-03-10'),
      linha(UNIDADE_B, 'FALTOU', 1, 0, '2031-03-11', '2031-03-11'),
    ]);
    expect(r.body.totalLinhas).toBe(8);
    expect(r.body.grupos).toEqual([
      { nivel: 1, valores: { unidade_realizadora: UNIDADE_A }, inicio: 0, linhas: 5, totais: { agendamentos: 7, primeira: 4, primeiro_dia: '2031-03-10', ultimo_dia: '2031-03-14' } },
      { nivel: 1, valores: { unidade_realizadora: UNIDADE_B }, inicio: 5, linhas: 3, totais: { agendamentos: 3, primeira: 2, primeiro_dia: '2031-03-10', ultimo_dia: '2031-03-13' } },
    ]);
    expect(r.body.totalGeral).toEqual({ agendamentos: 10, primeira: 6, primeiro_dia: '2031-03-10', ultimo_dia: '2031-03-14' });

    // Soma das vagas das agendas da unidade A na semana (de segunda a sexta), da linha do dia: a manhã do dia 13 fechou
    // (bloqueio), e as utilizadas não contam o cancelado.
    const vagas = await executar(gestora, {
      v: 1,
      fonte: 'vagas',
      modo: 'sintetico',
      periodo: MARCO,
      filtros: [{ campo: 'unidade', operador: 'igual', valores: [d.unidades.a] }],
      agrupamentos: [{ campo: 'agenda' }],
      totalizadores: [
        { id: 'total_vagas', funcao: 'soma', campo: 'vagas' },
        { id: 'total_cotas', funcao: 'soma', campo: 'cotas' },
        { id: 'total_utilizadas', funcao: 'soma', campo: 'utilizadas' },
        { id: 'total_restante', funcao: 'soma', campo: 'restante' },
      ],
    }).expect(200);
    expect(vagas.body.linhas).toEqual([
      { agenda: 'Clínica geral manhã', total_vagas: 30, total_cotas: 24, total_utilizadas: 5, total_restante: 19 },
      { agenda: 'Clínica geral tarde', total_vagas: 20, total_cotas: 20, total_utilizadas: 1, total_restante: 19 },
    ]);
    expect(vagas.body.totalGeral).toEqual({ total_vagas: 50, total_cotas: 44, total_utilizadas: 6, total_restante: 38 });
  });

  it('as datas ficam no fuso da instituição: o agendamento das 22h de Brasília é do próprio dia', async () => {
    const especificacao = (de: string, ate: string, fonte = 'agendamentos', colunas = ['data_agendada', 'hora_inicial', 'data_hora_agendada']) => ({
      v: 1,
      fonte,
      periodo: { tipo: 'absoluto', de, ate },
      colunas: colunas.map((campo) => ({ campo })),
      filtros: [{ campo: fonte === 'agendamentos' ? 'agenda' : 'profissional', operador: 'igual', valores: [fonte === 'agendamentos' ? d.agendas.manha : d.profissionais.alice] }],
    });
    const dia14 = await executar(gestora, especificacao('2031-03-14', '2031-03-14')).expect(200);
    expect(dia14.body.linhas).toEqual([{ data_agendada: '2031-03-14', hora_inicial: '22:00', data_hora_agendada: '2031-03-14T22:00' }]);
    expect((await executar(gestora, especificacao('2031-03-15', '2031-03-15')).expect(200)).body.totalLinhas).toBe(0);
    const atendimento = await executar(gestora, especificacao('2031-03-14', '2031-03-14', 'atendimentos', ['data', 'hora', 'inicio'])).expect(200);
    expect(atendimento.body.linhas).toEqual([{ data: '2031-03-14', hora: '22:05', inicio: '2031-03-14T22:05' }]);
    // No grupo por dia, também o dia 14 (e o filtro "data agendada = 14/03" acha a das 22h).
    const porDia = await executar(gestora, {
      v: 1,
      fonte: 'agendamentos',
      modo: 'sintetico',
      periodo: MARCO,
      filtros: [{ campo: 'hora_inicial', operador: 'maior_igual', valores: ['21:00'] }],
      agrupamentos: [{ campo: 'data_agendada' }],
    }).expect(200);
    // A coluna do grupo por data leva a granularidade na chave (chaveDoGrupo).
    expect(porDia.body.linhas).toEqual([{ 'data_agendada:dia': '2031-03-14', quantidade: 1 }]);
  });

  it('paginação estável (empates pela identificação da linha), teto da tela e página fora do relatório', async () => {
    const especificacao = {
      v: 1,
      fonte: 'agendamentos',
      periodo: JULHO,
      colunas: [{ campo: 'paciente' }, { campo: 'data_hora_agendada' }],
      filtros: [{ campo: 'unidade_realizadora', operador: 'igual', valores: [d.unidades.volume] }],
      ordenacao: [{ campo: 'data_hora_agendada' }],
    };
    const p1 = await executar(gestora, especificacao, { pagina: 1 }).expect(200);
    expect(p1.body).toMatchObject({ totalLinhas: LINHAS_VOLUME, paginas: TETO_LINHAS_RELATORIO.tela / 200, truncado: true });
    expect(p1.body.linhas).toHaveLength(200);
    const p2 = await executar(gestora, especificacao, { pagina: 2 }).expect(200);
    const empatados = [...p1.body.linhas, ...p2.body.linhas.slice(0, EMPATADOS_VOLUME - 200)].map((l: { paciente: string; data_hora_agendada: string }) => {
      expect(l.data_hora_agendada).toBe('2031-07-01T09:00');
      return l.paciente;
    });
    expect(new Set(empatados).size).toBe(EMPATADOS_VOLUME);
    expect(p2.body.linhas[EMPATADOS_VOLUME - 200].data_hora_agendada).not.toBe('2031-07-01T09:00');
    // A mesma página de novo vem na mesma ordem.
    expect((await executar(gestora, especificacao, { pagina: 1 }).expect(200)).body.linhas).toEqual(p1.body.linhas);
    const ultima = await executar(gestora, especificacao, { pagina: 50 }).expect(200);
    expect(ultima.body.linhas).toHaveLength(200);
    // A 51 passa do teto da tela em páginas (PAGINA_MAXIMA_RELATORIO): recusada na validação, sem chegar ao banco.
    const alem = await executar(gestora, especificacao, { pagina: PAGINA_MAXIMA_RELATORIO + 1 }).expect(400);
    expect(alem.body.code).toBe('VALIDACAO');
    // Dentro do teto, a página além da última do relatório (aqui, 400 linhas em 2 páginas) diz quantas páginas há.
    const fora = await executar(gestora, { ...especificacao, limite: 400 }, { pagina: 3 }).expect(400);
    expect(fora.body).toMatchObject({ code: 'PAGINA_INVALIDA', message: ERROS_RELATORIO.PAGINA_INVALIDA.mensagem, details: { pagina: 3, paginas: 2 } });
  });

  // ─── Segurança com o banco ──────────────────────────────────────────────────

  it('aspas, ponto e vírgula, comentário e SQL nos valores e nos rótulos são só texto: nada chega ao SQL', async () => {
    const maldosos = ["'; DROP TABLE appointments; --", "Ana' OR '1'='1", 'x") UNION SELECT password_hash FROM users --', '/* */ pg_sleep(10)', '%', '_', '\\'];
    for (const valor of maldosos) {
      const r = await executar(gestora, {
        v: 1,
        fonte: 'agendamentos',
        periodo: MARCO,
        colunas: [{ campo: 'paciente', rotulo: valor.slice(0, 80) }],
        filtros: [{ campo: 'paciente', operador: 'contem', valores: [valor] }],
      }).expect(200);
      expect(r.body.totalLinhas, valor).toBe(0);
      expect(r.body.colunas[0].rotulo).toBe(valor.slice(0, 80).trim());
    }
    // A busca com % e _ procura o caractere, não o curinga: "Ana" acha uma pessoa só.
    const ana = await executar(gestora, { v: 1, fonte: 'agendamentos', periodo: MARCO, colunas: [{ campo: 'paciente' }], filtros: [{ campo: 'paciente', operador: 'contem', valores: ['ana zulmira'] }] }).expect(200);
    expect(ana.body.totalLinhas).toBe(2);
    expect(await d.db.appointment.count()).toBeGreaterThan(LINHAS_VOLUME);

    const recusados: [unknown, string][] = [
      [{ v: 1, fonte: 'public.users', colunas: [{ campo: 'nome' }] }, 'FONTE_DESCONHECIDA'],
      [{ v: 1, fonte: 'agendamentos', periodo: MARCO, colunas: [{ campo: 'paciente; DROP TABLE users' }] }, 'CAMPO_DESCONHECIDO'],
      [{ v: 1, fonte: 'agendamentos', periodo: MARCO, colunas: [{ campo: 'paciente_id' }] }, 'CAMPO_DESCONHECIDO'],
      [{ v: 1, fonte: 'agendamentos', periodo: MARCO, colunas: [{ campo: 'paciente' }], filtros: [{ campo: 'paciente', operador: 'LIKE', valores: ['x'] }] }, 'ESQUEMA'],
      [{ v: 1, fonte: 'agendamentos', periodo: MARCO, colunas: [{ campo: 'paciente' }], filtros: [{ campo: 'situacao', operador: 'igual', valores: ["AGENDADO' OR '1'='1"] }] }, 'VALOR_INVALIDO'],
      [{ v: 1, fonte: 'agendamentos', periodo: MARCO, colunas: [{ campo: 'paciente' }], filtros: [{ campo: 'agenda', operador: 'igual', valores: ["1' OR 1=1 --"] }] }, 'VALOR_INVALIDO'],
      [{ v: 1, fonte: 'agendamentos', modo: 'sintetico', periodo: MARCO, agrupamentos: [{ campo: 'situacao' }], totalizadores: [{ id: 'x; drop', funcao: 'contagem' }] }, 'TOTALIZADOR_INVALIDO'],
      [{ v: 1, fonte: 'agendamentos', periodo: MARCO, colunas: [{ campo: 'paciente' }], sql: 'SELECT 1' }, 'ESQUEMA'],
    ];
    for (const [especificacao, codigo] of recusados) {
      const r = await executar(gestora, especificacao).expect(400);
      expect(r.body.code).toBe('ESPECIFICACAO_INVALIDA');
      expect(r.body.details.map((e: { codigo: string }) => e.codigo)).toContain(codigo);
    }
  });

  // ─── Auditoria ──────────────────────────────────────────────────────────────

  it('cada execução (com a troca de página) e cada exportação grava report_runs e a trilha, sem os valores pessoais', async () => {
    const especificacao = {
      v: 1,
      fonte: 'agendamentos',
      periodo: MARCO,
      colunas: [{ campo: 'paciente' }, { campo: 'situacao' }],
      filtros: [
        { campo: 'paciente', operador: 'contem', valores: ['Ana Zulmira'] },
        { campo: 'situacao', operador: 'igual', valores: ['ATENDIDO'] },
      ],
    };
    const r = await executar(gestora, especificacao, { titulo: 'Atendidos da Ana' }).expect(200);
    expect(r.body.totalLinhas).toBe(2);
    const run = await d.db.reportRun.findUniqueOrThrow({ where: { id: r.body.execucaoId } });
    const spec = normalizarEspecificacao(especificacao as never);
    expect(run).toMatchObject({
      userId: d.usuarios.gestora,
      unitId: d.unidades.a,
      role: 'GESTOR',
      action: 'EXECUTAR',
      origin: 'AVULSO',
      title: 'Atendidos da Ana',
      titleKey: 'atendidos da ana',
      source: 'agendamentos',
      specHash: sha256(canonicalJson(spec)),
      scope: 'REDE',
      scopeUnitId: null,
      format: null,
      page: 1,
      rowCount: 2,
      truncated: false,
      ok: true,
      error: null,
    });
    expect(run.periodFrom?.toISOString().slice(0, 10)).toBe('2031-03-10');
    expect(run.spec).toEqual(spec);
    const payload = run.auditPayload as { filtros: unknown[]; camposSensiveis: string[]; execucaoId: string; periodo: unknown };
    expect(payload.filtros).toEqual([
      { campo: 'paciente', operador: 'contem', valores: null, quantidade: 1 },
      { campo: 'situacao', operador: 'igual', valores: ['ATENDIDO'], quantidade: 1 },
    ]);
    expect(payload).toMatchObject({ execucaoId: run.id, camposSensiveis: ['paciente'], periodo: { campo: 'data_agendada', de: '2031-03-10', ate: '2031-03-14' } });
    expect(JSON.stringify(payload)).not.toContain('Zulmira');
    const entrada = await d.db.auditEntry.findFirstOrThrow({ where: { action: 'relatorio.executar', entityId: run.id } });
    expect(entrada).toMatchObject({ entityType: 'ReportRun', userId: d.usuarios.gestora, unitId: d.unidades.a, role: 'GESTOR' });
    expect(payloadMatches(run.auditPayload, entrada.payloadHash)).toBe(true);

    // A exportação: o id da execução no cabeçalho, report_runs com o formato e a trilha.
    const csv = await exportar(gestora, especificacao, 'csv').expect(200);
    const id = csv.headers['x-execucao-id'];
    const exp = await d.db.reportRun.findUniqueOrThrow({ where: { id } });
    expect(exp).toMatchObject({ action: 'EXPORTAR', format: 'csv', page: null, rowCount: 2, ok: true });
    const entradaExp = await d.db.auditEntry.findFirstOrThrow({ where: { action: 'relatorio.exportar', entityId: id } });
    expect(payloadMatches(exp.auditPayload, entradaExp.payloadHash)).toBe(true);

    // A recusa por acesso (403) vai só para a trilha; o pedido inválido (400) não grava nada.
    const antes = { runs: await d.db.reportRun.count(), trilha: await d.db.auditEntry.count() };
    const proibido = await executar(gestora, { v: 1, fonte: 'atendimentos', periodo: MARCO, colunas: [{ campo: 'cid_principal' }] }).expect(403);
    expect(proibido.body).toMatchObject({ code: 'CAMPO_NAO_PERMITIDO', message: 'Seu papel não tem acesso ao campo CID principal.' });
    await executar(gestora, { v: 1, fonte: 'agendamentos', colunas: [] }).expect(400);
    expect(await d.db.reportRun.count()).toBe(antes.runs);
    expect(await d.db.auditEntry.count()).toBe(antes.trilha + 1);
    const recusa = await d.db.auditEntry.findFirstOrThrow({ where: { action: 'relatorio.recusado' }, orderBy: { seq: 'desc' } });
    expect(recusa).toMatchObject({ entityType: 'ReportRun', entityId: null });
    expect(
      payloadMatches(
        {
          origem: 'AVULSO',
          relatorioId: null,
          modeloId: null,
          fonte: 'atendimentos',
          erros: [{ codigo: 'CAMPO_NAO_PERMITIDO', caminho: 'colunas.0.campo', mensagem: 'Seu papel não tem acesso ao campo CID principal.' }],
        },
        recusa.payloadHash,
      ),
    ).toBe(true);
    expect(await verifyAuditChain(d.db)).toMatchObject({ ok: true });
  });

  // ─── Exportação ─────────────────────────────────────────────────────────────

  it('CSV: BOM, ";", CRLF, acentos, máscara, datas no formato da tela e o que parece fórmula com apóstrofo', async () => {
    const res = await exportar(gestora, PLANILHA, 'csv').expect(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="agendamentos_${hoje()}.csv"`);
    expect(res.headers['x-total-rows']).toBe('10');
    const texto = res.body.toString('utf8');
    expect(texto.charCodeAt(0)).toBe(0xfeff);
    expect(texto.split('\r\n')).toHaveLength(12);
    const linhas = lerCsv(texto);
    expect(linhas[0]).toEqual(colunasDoResultado(normalizarEspecificacao(PLANILHA as never)).map((c) => c.rotulo));
    expect(linhas[0]).toEqual(['Data agendada', 'Data e hora agendadas', 'Hora inicial', 'Paciente', 'CPF do paciente', 'Situação', 'Executado', 'Unidade realizadora']);
    const formula = linhas.find((l) => l[3]!.includes('Soma'))!;
    expect(formula).toEqual(['12/03/2031', '12/03/2031 15:00', '15:00', `'=Soma "Fictícia"; Júnior`, '910.000.006-05', 'Confirmado', 'Não', UNIDADE_A]);
    expect(texto).toContain(`"'=Soma ""Fictícia""; Júnior"`);
    expect(linhas.find((l) => l[3] === 'Célia Social Modelo')).toBeTruthy();
    expect(linhas[1]).toEqual(['10/03/2031', '10/03/2031 08:00', '08:00', 'Ana Zulmira Teste', '910.000.001-92', 'Chegou', 'Sim', UNIDADE_A]);
  });

  it('XLSX: abre no leitor da migração com as células e os tipos certos, e traz os totais e os filtros', async () => {
    const res = await exportar(gestora, { ...PLANILHA, agrupamentos: [{ campo: 'unidade_realizadora' }], totalizadores: [{ id: 'agendamentos', funcao: 'contagem' }], subtotais: true }, 'xlsx').expect(200);
    expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const tabela = lerXlsx(new Uint8Array(res.body));
    expect(tabela.planilha).toBe('Dados');
    expect(tabela.planilhas).toEqual(['Dados', 'Totais', 'Filtros']);
    expect(tabela.cabecalhos).toEqual(['Data agendada', 'Data e hora agendadas', 'Hora inicial', 'Paciente', 'CPF do paciente', 'Situação', 'Executado', 'Unidade realizadora']);
    const linhas = [...tabela.linhas()].map((l) => l.valores);
    expect(linhas).toHaveLength(10);
    // Data como data (o leitor devolve AAAA-MM-DD), texto como texto (nunca fórmula), sim/não por extenso.
    expect(linhas.find((l) => l[3]!.startsWith('=Soma'))).toEqual(['2031-03-12', '2031-03-12', '15:00', '=Soma "Fictícia"; Júnior', '910.000.006-05', 'Confirmado', 'Não', UNIDADE_A]);
    const zip = unzipSync(new Uint8Array(res.body));
    const dados = strFromU8(zip['xl/worksheets/sheet1.xml']!);
    expect(dados).not.toContain('<f>');
    expect(dados).toContain('<is><t xml:space="preserve">=Soma &quot;Fictícia&quot;; Júnior</t></is>');
    const totais = strFromU8(zip['xl/worksheets/sheet2.xml']!);
    expect(totais).toContain(UNIDADE_A);
    expect(totais).toContain('Total geral');
    const filtros = strFromU8(zip['xl/worksheets/sheet3.xml']!);
    expect(filtros).toContain('Data agendada: 10/03/2031 a 14/03/2031');
    expect(filtros).toContain('Consórcio Intermunicipal de Saúde Vale Verde');
  });

  it('PDF: páginas numeradas, cabeçalho da instituição, filtros, grupos com subtotais e o total geral', async () => {
    const res = await exportar(gestora, TOTAIS, 'pdf', { titulo: 'Agendamentos por unidade' }).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="agendamentos-por-unidade_${hoje()}.pdf"`);
    const pdf = await PDFDocument.load(res.body);
    expect(pdf.getTitle()).toBe('Agendamentos por unidade');
    const paginas = pdf.getPageCount();
    expect(paginas).toBeGreaterThanOrEqual(1);
    const texto = textoDoPdf(res.body);
    for (const trecho of [
      'Consórcio Intermunicipal de Saúde Vale Verde',
      'Agendamentos por unidade',
      `Página 1 de ${paginas}`,
      'Data agendada: 10/03/2031 a 14/03/2031',
      `Unidade realizadora: ${UNIDADE_A}`,
      'Profissional: Alice Teste Relatório',
      'Quantidade: 7',
      'Executados: 3',
      '% executados: 42,9%',
      'Total geral',
      'Quantidade: 10',
      '% executados: 40,0%',
      'Ana Zulmira Teste',
      'Usuário: Íris Campos Gestora',
    ])
      expect(texto, trecho).toContain(trecho);
    expect(texto).toMatch(/Gerado em \d\d\/\d\d\/\d{4} \d\d:\d\d/);

    // Mais de 6 colunas: paisagem.
    const largo = await exportar(gestora, PLANILHA, 'pdf').expect(200);
    const pagina = (await PDFDocument.load(largo.body)).getPage(0);
    expect(pagina.getWidth()).toBeGreaterThan(pagina.getHeight());
  });

  it('tetos: acima do teto do formato, 422 LINHAS_DEMAIS com a mensagem; abaixo, o arquivo inteiro em lotes', async () => {
    const volume = {
      v: 1,
      fonte: 'agendamentos',
      periodo: JULHO,
      colunas: [{ campo: 'paciente' }, { campo: 'data_hora_agendada' }],
      filtros: [{ campo: 'unidade_realizadora', operador: 'igual', valores: [d.unidades.volume] }],
      ordenacao: [{ campo: 'data_hora_agendada' }],
    };
    const pdf = await exportar(gestora, volume, 'pdf').expect(422);
    expect(JSON.parse(pdf.body.toString())).toMatchObject({
      code: 'LINHAS_DEMAIS',
      message: ERROS_RELATORIO.LINHAS_DEMAIS.mensagem,
      details: { linhas: LINHAS_VOLUME, teto: TETO_LINHAS_RELATORIO.pdf, formato: 'pdf', motivo: 'linhas' },
    });
    const falha = await d.db.reportRun.findFirstOrThrow({ where: { action: 'EXPORTAR', format: 'pdf', ok: false }, orderBy: { createdAt: 'desc' } });
    expect(falha).toMatchObject({ error: 'LINHAS_DEMAIS', rowCount: LINHAS_VOLUME });

    const csv = await exportar(gestora, volume, 'csv').expect(200);
    expect(csv.headers['x-total-rows']).toBe(String(LINHAS_VOLUME));
    const linhas = csv.body.toString('utf8').split('\r\n');
    expect(linhas).toHaveLength(LINHAS_VOLUME + 2);
    expect(new Set(linhas.slice(1, -1)).size).toBeGreaterThan(LINHAS_VOLUME - 10);
    expect(linhas.slice(1, 1 + EMPATADOS_VOLUME).every((l) => l.endsWith(';01/07/2031 09:00'))).toBe(true);
    // O arquivo sai na ordem da tela (a mesma ordem estável, com o desempate pela identificação da linha).
    const tela = await executar(gestora, volume, { pagina: 1 }).expect(200);
    expect(linhas.slice(1, 201).map((l) => l.split(';')[0])).toEqual(tela.body.linhas.map((l: { paciente: string }) => l.paciente));
  }, 60_000);

  it('PDF pesado demais (TETO_PESO_PDF) dentro do teto das linhas: 422 LINHAS_DEMAIS pelo peso, com o motivo; o XLSX sai', async () => {
    // As linhas do volume sem as 250 das 9h (29.751, abaixo das 30.000 do PDF) e 9 colunas: 10 por linha.
    const pesado = {
      v: 1,
      fonte: 'agendamentos',
      periodo: JULHO,
      colunas: ['paciente', 'paciente_cpf', 'data_agendada', 'hora_inicial', 'data_hora_agendada', 'situacao', 'executado', 'unidade_realizadora', 'profissional'].map((campo) => ({ campo })),
      filtros: [
        { campo: 'unidade_realizadora', operador: 'igual', valores: [d.unidades.volume] },
        { campo: 'hora_inicial', operador: 'maior_igual', valores: ['09:30'] },
      ],
      ordenacao: [{ campo: 'data_hora_agendada' }],
    };
    const linhas = (await executar(gestora, pesado, { pagina: 1 }).expect(200)).body.totalLinhas as number;
    expect(linhas).toBe(LINHAS_VOLUME - EMPATADOS_VOLUME);
    expect(linhas).toBeLessThanOrEqual(TETO_LINHAS_RELATORIO.pdf);
    expect(linhas * 10).toBeGreaterThan(TETO_PESO_PDF);
    const pdf = await exportar(gestora, pesado, 'pdf').expect(422);
    expect(JSON.parse(pdf.body.toString())).toMatchObject({
      code: 'LINHAS_DEMAIS',
      message: MENSAGEM_PDF_GRANDE,
      details: { linhas, teto: TETO_PESO_PDF / 10, formato: 'pdf', motivo: 'peso' },
    });
    const falha = await d.db.reportRun.findFirstOrThrow({ where: { action: 'EXPORTAR', format: 'pdf', ok: false }, orderBy: { createdAt: 'desc' } });
    expect(falha).toMatchObject({ error: 'LINHAS_DEMAIS', rowCount: linhas });
    const xlsx = await exportar(gestora, pesado, 'xlsx').expect(200);
    expect(xlsx.headers['x-total-rows']).toBe(String(linhas));

    // Páginas demais: a mensagem própria e o teto 0 (o escritor do PDF decide; aqui, forçado). Recusado antes do início,
    // e a vez do PDF fica livre: o PDF seguinte sai.
    const recusa = vi.spyOn(EscritorPdf.prototype, 'recusa').mockReturnValue({ teto: 0, motivo: 'paginas' });
    const inicio = vi.spyOn(EscritorPdf.prototype, 'inicio');
    try {
      const paginas = await exportar(gestora, TOTAIS, 'pdf').expect(422);
      expect(JSON.parse(paginas.body.toString())).toMatchObject({ code: 'LINHAS_DEMAIS', message: MENSAGEM_PDF_PAGINAS, details: { teto: 0, formato: 'pdf', motivo: 'paginas' } });
      expect(inicio).not.toHaveBeenCalled();
    } finally {
      recusa.mockRestore();
      inicio.mockRestore();
    }
    const depois = await exportar(gestora, TOTAIS, 'pdf').expect(200);
    expect(depois.headers['content-type']).toBe('application/pdf');
  }, 60_000);

  it('um PDF por vez no processo, pelo baixar de verdade: o segundo PDF só começa a desenhar depois do arquivo pronto do primeiro; o XLSX não espera', async () => {
    // O arquivo() do primeiro PDF fica preso até `soltar`: a consulta dele já terminou (saiu da vez da instituição), mas
    // ele ainda segura a vez do PDF no processo, que vai até o arquivo pronto.
    const original = EscritorPdf.prototype.arquivo;
    let soltar: () => void = () => undefined;
    let noArquivo!: () => void;
    const chegou = new Promise<void>((r) => (noArquivo = r));
    const arquivo = vi.spyOn(EscritorPdf.prototype, 'arquivo').mockImplementationOnce(async function (this: EscritorPdf) {
      noArquivo();
      await new Promise<void>((r) => (soltar = r));
      return original.call(this);
    });
    const inicio = vi.spyOn(EscritorPdf.prototype, 'inicio');
    const vez = vi.spyOn(ExecucaoRelatorios.prototype, 'vezDoArquivo');
    const pdfsNaVez = () => vez.mock.calls.filter(([formato]) => formato === 'pdf').length;
    const ate = async (condicao: () => boolean) => {
      for (let i = 0; i < 1000 && !condicao(); i++) await new Promise((r) => setTimeout(r, 10));
    };
    let primeiro: Promise<Awaited<ReturnType<typeof exportar>>> | undefined;
    let segundo: typeof primeiro;
    try {
      primeiro = exportar(gestora, TOTAIS, 'pdf').then((r) => r);
      await chegou;
      expect(inicio).toHaveBeenCalledTimes(1);
      segundo = exportar(gestora, PLANILHA, 'pdf').then((r) => r);
      // O segundo PDF chega à vez do processo (sem ela, iria direto ao desenho).
      await ate(() => pdfsNaVez() >= 2 || inicio.mock.calls.length >= 2);
      // O XLSX da mesma instituição não espera: a vaga dela está livre (o primeiro PDF já saiu dela, e o segundo espera
      // a vez do processo sem ocupar vaga).
      const xlsx = await exportar(gestora, TOTAIS, 'xlsx');
      expect(xlsx.status).toBe(200);
      await new Promise((r) => setTimeout(r, 200));
      // Enquanto o arquivo do primeiro não fica pronto, o segundo não desenha nada: espera na vez do processo.
      expect(inicio).toHaveBeenCalledTimes(1);
      expect(pdfsNaVez()).toBe(2);
      soltar();
      const [r1, r2] = await Promise.all([primeiro, segundo]);
      expect([r1.status, r2.status]).toEqual([200, 200]);
      expect(r2.headers['content-type']).toBe('application/pdf');
      expect(inicio).toHaveBeenCalledTimes(2);
      expect(arquivo).toHaveBeenCalledTimes(2);
    } finally {
      soltar();
      await Promise.allSettled([primeiro, segundo]);
      arquivo.mockRestore();
      inicio.mockRestore();
      vez.mockRestore();
    }
  }, 60_000);

  // ─── Opções, histórico e módulo ─────────────────────────────────────────────

  it('opções: só o que está no escopo (a unidade da sessão, as agendas dela e quem está lotado nela)', async () => {
    const opcoes = async (token: string, lista: string, consulta = '') =>
      (await t.http().get(`/api/relatorios/opcoes/${lista}${consulta}`).set(auth(token)).expect(200)).body.itens as { valor: string; rotulo: string; detalhe: string | null }[];
    const rotulos = (itens: { rotulo: string }[]) => itens.map((i) => i.rotulo);
    expect(rotulos(await opcoes(gestora, 'unidades', '?busca=teste relatorios'))).toEqual([UNIDADE_A, UNIDADE_B, UNIDADE_VOLUME]);
    // A unidade externa (só solicitante) não é unidade em operação: fica só na lista das solicitantes, marcada.
    expect(await opcoes(gestora, 'unidades', '?busca=externa')).toEqual([]);
    expect(await opcoes(recepcaoA, 'unidades')).toEqual([{ valor: d.unidades.a, rotulo: UNIDADE_A, detalhe: 'CNES 9990011' }]);
    expect(rotulos(await opcoes(recepcaoA, 'agendas'))).toEqual(['Clínica geral manhã', 'Clínica geral tarde']);
    expect((await opcoes(recepcaoA, 'agendas'))[0]!.detalhe).toBe(`Alice Teste Relatório · ${UNIDADE_A}`);
    expect(rotulos(await opcoes(gestora, 'agendas', '?busca=pediatria'))).toEqual(['Pediatria']);
    const profissionais = await opcoes(recepcaoA, 'profissionais');
    expect(rotulos(profissionais)).toEqual(['Alice Teste Relatório', 'Ana Paula Recepção', 'Carla Menezes Médica', 'Íris Campos Gestora']);
    expect(profissionais[0]!.detalhe).toBe('Médico clínico');
    expect(rotulos(await opcoes(recepcaoA, 'profissionais', '?busca=alice'))).toEqual(['Alice Teste Relatório']);
    // A unidade solicitante e o tipo de vaga não ficam no escopo (a linha já é da unidade realizadora): vêm todos, como na
    // marcação da agenda, com o código, o CNES e se é externa.
    const solicitantes = await opcoes(recepcaoA, 'unidades_solicitantes', '?busca=teste');
    expect(solicitantes.map((i) => [i.rotulo, i.detalhe])).toEqual([
      [UNIDADE_EXTERNA, 'CNES 9990044 · externa'],
      [UNIDADE_A, `Código ${CODIGOS.unidadeA} · CNES 9990011`],
      [UNIDADE_B, 'CNES 9990028'],
      [UNIDADE_VOLUME, 'CNES 9990036'],
    ]);
    expect(await opcoes(recepcaoA, 'tipos_vaga')).toEqual(
      expect.arrayContaining([
        { valor: TIPO_DA_INSTITUICAO.code, rotulo: TIPO_DA_INSTITUICAO.label, detalhe: null },
        { valor: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta', detalhe: null },
      ]),
    );
    expect(await opcoes(gestora, 'usuarios', '?limite=2')).toHaveLength(2);
    const ruim = await t.http().get('/api/relatorios/opcoes/pacientes').set(auth(gestora)).expect(400);
    expect(ruim.body.code).toBe('VALIDACAO');
    await t.http().get('/api/relatorios/opcoes/unidades?limite=500').set(auth(gestora)).expect(400);
  });

  it('histórico: só as do próprio usuário, sem a troca de página, com as que falharam e a busca no título', async () => {
    const h = await t.http().get('/api/relatorios/historico').set(auth(gestora)).expect(200);
    expect(h.body.pagina).toBe(1);
    const itens = h.body.itens as { acao: string; formato: string | null; ok: boolean; erro: string | null; titulo: string; em: string }[];
    expect(itens.length).toBeGreaterThan(5);
    expect(itens.every((i) => i.acao === 'EXPORTAR' || i.acao === 'EXECUTAR')).toBe(true);
    expect([...itens].sort((a, b) => b.em.localeCompare(a.em))).toEqual(itens);
    expect(itens.some((i) => i.acao === 'EXPORTAR' && i.formato === 'pdf' && !i.ok && i.erro === 'LINHAS_DEMAIS')).toBe(true);
    const runsDaPagina2 = await d.db.reportRun.count({ where: { userId: d.usuarios.gestora, page: { gt: 1 } } });
    expect(runsDaPagina2).toBeGreaterThan(0);
    const todos = await d.db.reportRun.count({ where: { userId: d.usuarios.gestora } });
    expect(itens.length).toBe(Math.min(50, todos - runsDaPagina2));
    const busca = await t.http().get('/api/relatorios/historico?busca=atendidos ana').set(auth(gestora)).expect(200);
    expect(busca.body.itens.map((i: { titulo: string }) => i.titulo)).toEqual(['Atendidos da Ana']);
    expect(busca.body.itens[0].especificacao.fonte).toBe('agendamentos');
    expect(busca.body.temMais).toBe(false);
    const daRecepcao = await t.http().get('/api/relatorios/historico').set(auth(recepcaoA)).expect(200);
    expect(daRecepcao.body.itens.every((i: { titulo: string }) => i.titulo !== 'Atendidos da Ana')).toBe(true);
  });

  it('com o módulo "relatorios" desligado na instituição, todas as rotas respondem 403 MODULO_DESLIGADO', async () => {
    const tenants = t.app.get(TenantsService);
    const comModulos = async (modulos: string[] | null) => {
      await tenants.master.tenant.update({ where: { slug: t.slug }, data: { settings: { modulos } } });
      tenants.connections.invalidate();
    };
    await comModulos(['pessoas', 'agenda', 'administracao']);
    try {
      for (const req of [
        t.http().get('/api/relatorios/catalogo'),
        t.http().get('/api/relatorios/historico'),
        t.http().get('/api/relatorios/fixos'),
        t.http().post('/api/relatorios/executar').send({ especificacao: TOTAIS }),
      ]) {
        const res = await req.set(auth(gestora)).expect(403);
        expect(res.body.code).toBe('MODULO_DESLIGADO');
      }
    } finally {
      await comModulos(null);
    }
    await t.http().get('/api/relatorios/catalogo').set(auth(gestora)).expect(200);
  });
});
