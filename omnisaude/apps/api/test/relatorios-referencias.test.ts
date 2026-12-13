import { canonicalJson, completarDemoNoBanco, demoFixtures, payloadMatches, sha256, verifyAuditChain, type TenantClient } from '@omnisaude/database';
import { PRIORIDADES, ROLE_PERMISSIONS, type Permission } from '@omnisaude/shared';
import {
  ACOES_AUDITORIA_RELATORIO,
  celulaCsv,
  montarCsv,
  normalizarEspecificacao,
  ROTULOS_SITUACAO_ENCAMINHAMENTO,
  ROTULOS_VIA_ENCAMINHAMENTO,
  type ExecucaoRelatorio,
  type ModeloRelatorio,
  type ResultadoRelatorio,
  type ValorCelula,
} from '@omnisaude/shared/relatorios';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lerXlsx } from '../src/modules/migracao/leitura/xlsx';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';
import { bancoDoTeste, binario, idDoDemo, lerCsv, textoDoPdf } from './helpers/relatorios';

/**
 * A fonte nova do construtor (Encaminhamentos, `referencias`) de ponta a ponta pela API, com os encaminhamentos
 * sintéticos da demonstração (a complementação da partida, decisão 7 da entrega 5): a gestão executa a lista por unidade
 * solicitante (com os subtotais e o total geral) e o resumo por situação e exporta os dois em PDF, XLSX e CSV com os
 * mesmos números da tela; salva a lista como modelo e o compartilha; a recepção da mesma unidade abre o modelo, executa
 * e exporta com o escopo da tela de Encaminhamentos (os enviados pela unidade e os recebidos nela); o histórico de cada
 * uma repete a execução com os mesmos números; e a trilha tem cada execução, exportação, criação e compartilhamento. Tudo
 * com a regulação própria ligada e desligada: a fonte nova não depende dela (o modelo e o histórico de antes seguem com
 * o mesmo sentido); as Solicitações à regulação, sim.
 */
const enabled = await pgAvailable();

const { ENCAMINHAMENTOS_DEMO, PATIENTS, STAFF } = demoFixtures;
const UBS = 'UBS Centro';
const UPA = 'UPA 24h Norte';
const GESTORA = STAFF.find((s) => s.key === 'gestora')!.name;
const RECEPCAO = STAFF.find((s) => s.key === 'recepcao')!.name;
/** Os encaminhamentos da demonstração saem nos últimos dias úteis (o mais antigo, 15 dias úteis antes de hoje). */
const ULTIMOS_45_DIAS = { tipo: 'relativo', unidade: 'dia', de: -44, ate: 0 } as const;
const URGENTES = ['VERMELHA', 'AMARELA'];
const REALIZADOS = ['REALIZADO', 'CONTRARREFERENCIA'];
const TOTALIZADORES = [
  { id: 'encaminhamentos', funcao: 'contagem', rotulo: 'Encaminhamentos' },
  { id: 'urgentes', funcao: 'contagem', rotulo: 'Urgentes', condicoes: [{ campo: 'prioridade', operador: 'igual', valores: URGENTES }] },
  { id: 'realizados', funcao: 'contagem', rotulo: 'Realizados', condicoes: [{ campo: 'situacao', operador: 'igual', valores: REALIZADOS }] },
];
/** A lista: os encaminhamentos de cada unidade solicitante, com os subtotais e o total geral. */
const LISTA = {
  v: 1,
  fonte: 'referencias',
  periodo: ULTIMOS_45_DIAS,
  colunas: ['protocolo', 'encaminhado_em', 'destino', 'via', 'prioridade', 'situacao', 'paciente', 'agendado_para', 'unidade_solicitante', 'unidade_destino'].map((campo) => ({ campo })),
  agrupamentos: [{ campo: 'unidade_solicitante' }],
  totalizadores: TOTALIZADORES,
  subtotais: true,
  totalGeral: true,
  ordenacao: [{ campo: 'protocolo' }],
};
/** O resumo: quantos em cada situação da tela, e os urgentes. */
const POR_SITUACAO = { v: 1, fonte: 'referencias', modo: 'sintetico', periodo: ULTIMOS_45_DIAS, agrupamentos: [{ campo: 'situacao' }], totalizadores: TOTALIZADORES.slice(0, 2), totalGeral: true };
const REGULACAO = { v: 1, fonte: 'encaminhamentos', periodo: ULTIMOS_45_DIAS, colunas: [{ campo: 'protocolo' }, { campo: 'situacao' }] };
const DESLIGADA = 'A fonte Solicitações à regulação não está disponível: a regulação própria está desligada na instituição.';
const SEM_ACESSO = 'Seu papel não tem acesso à fonte Encaminhamentos.';

type Formato = 'pdf' | 'xlsx' | 'csv';
type Linha = Record<string, unknown>;
type Arquivo = { headers: Record<string, string>; body: Buffer };
/** Um encaminhamento como a lista deve mostrar: do banco (o protocolo e as unidades) e do roteiro da demonstração. */
interface Esperado {
  protocolo: string;
  via: string;
  prioridade: string;
  situacao: string;
  paciente: string;
  unidade_solicitante: string;
  unidade_destino: string | null;
}
/** Uma execução ou exportação, como report_runs, o histórico e a trilha a guardam. */
interface Execucao {
  id: string;
  acao: 'EXECUTAR' | 'EXPORTAR';
  formato: Formato | null;
  origem: 'AVULSO' | 'MODELO';
  modeloId: string | null;
  linhas: number;
  usuario: string;
  /** A unidade do escopo (null: a rede). */
  unidade: string | null;
  periodo: { de: string; ate: string };
  /** Os campos pessoais que a execução tocou (o nome da pessoa vai só como o nome do campo). */
  sensiveis: string[];
}
/** O que a execução com a regulação ligada deixou, para conferir com ela desligada. */
interface Fluxo {
  lista: ResultadoRelatorio;
  resumo: ResultadoRelatorio;
  daRecepcao: ResultadoRelatorio;
  modelo: ModeloRelatorio;
  doHistorico: ExecucaoRelatorio;
}

const urgentesDe = (linhas: readonly Esperado[]) => linhas.filter((l) => URGENTES.includes(l.prioridade)).length;
/** Os totalizadores da lista sobre as linhas esperadas. */
const totaisDe = (linhas: readonly Esperado[]) => ({ encaminhamentos: linhas.length, urgentes: urgentesDe(linhas), realizados: linhas.filter((l) => REALIZADOS.includes(l.situacao)).length });
/** A ordem da lista: os grupos pela unidade solicitante e, dentro de cada um, o protocolo. */
const naOrdem = (linhas: readonly Esperado[]) => [...linhas].sort((a, b) => a.unidade_solicitante.localeCompare(b.unidade_solicitante, 'pt-BR') || a.protocolo.localeCompare(b.protocolo));
/** O que a tela e os arquivos têm de igual numa execução (sem o id, a hora e o tempo). */
const numeros = (r: ResultadoRelatorio) => ({ totalLinhas: r.totalLinhas, linhas: r.linhas, grupos: r.grupos, totalGeral: r.totalGeral, periodo: r.periodo, escopo: r.escopo });
/** A célula como o CSV a escreve (o formato da tela), lida de volta. */
const comoNoCsv = (r: ResultadoRelatorio) => r.linhas.map((l) => lerCsv(montarCsv([r.colunas.map((c) => celulaCsv(l[c.chave] ?? null, c))]))[0]!);

/** As linhas de uma folha do XLSX (`xl/worksheets/<nome>`), célula a célula (o número como texto; a célula vazia, ''). */
function folhaXlsx(arquivo: Buffer, nome: string): string[][] {
  const xml = strFromU8(unzipSync(new Uint8Array(arquivo))[`xl/worksheets/${nome}`]!);
  const coluna = (letras: string) => [...letras].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const texto = (s: string) =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
  return [...xml.matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map(([, linha]) => {
    const celulas: string[] = [];
    for (const [, ref, corpo] of linha!.matchAll(/<c r="([A-Z]+)\d+"[^>]*>(.*?)<\/c>/gs)) celulas[coluna(ref!)] = texto(/<v>(.*?)<\/v>/.exec(corpo!)?.[1] ?? /<t[^>]*>(.*?)<\/t>/s.exec(corpo!)?.[1] ?? '');
    return Array.from(celulas, (c) => c ?? '');
  });
}

/** A data (AAAA-MM-DD) ou a data e hora (AAAA-MM-DDTHH:MM) do número de série do Excel; a célula vazia, null. */
function doSerial(valor: string, tipo: 'data' | 'data_hora'): string | null {
  if (valor === '') return null;
  const dias = Math.floor(Number(valor));
  const minutos = Math.round((Number(valor) - dias) * 1440);
  return new Date(Date.UTC(1899, 11, 30) + dias * 86_400_000 + minutos * 60_000).toISOString().slice(0, tipo === 'data' ? 10 : 16);
}

/** O trecho aparece no PDF nesta ordem, um texto desenhado logo depois do outro. */
const emSequencia = (textos: readonly string[], trecho: readonly string[]) => textos.some((_, i) => trecho.every((x, k) => textos[i + k] === x));
/** O texto desenhado na célula do PDF é o inteiro ou o começo dele com as reticências (0x85 na WinAnsi), quando não cabe. */
const inteiroOuCortado = (desenhado: string, inteiro: string) => desenhado === inteiro || (desenhado.length > 1 && desenhado.endsWith('\u0085') && inteiro.startsWith(desenhado.slice(0, -1)));

describe.runIf(enabled)('relatórios: a fonte Encaminhamentos de ponta a ponta pela API (com os encaminhamentos da demonstração)', () => {
  let t: TestApp;
  let db: TenantClient;
  let gestora: string;
  let recepcao: string;
  const usuarios = { gestora: '', recepcao: '' };
  /** Os encaminhamentos da demonstração na rede, e os que a tela de Encaminhamentos da UBS Centro mostra. */
  let daRede: Esperado[];
  let daUbs: Esperado[];
  let mudarRegulacao: (ligada: boolean) => Promise<void>;
  let comALigada: Fluxo | undefined;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const http = () => t.http();
  const executar = (token: string, especificacao: unknown) => http().post('/api/relatorios/executar').set(auth(token)).send({ especificacao });
  const exportar = async (token: string, especificacao: unknown, formato: Formato): Promise<Arquivo> =>
    await http().post('/api/relatorios/exportar').set(auth(token)).send({ especificacao, formato }).buffer(true).parse(binario).expect(200);
  const lerModelo = (token: string, id: string) => http().get(`/api/relatorios/modelos/${id}`).set(auth(token));
  const executarModelo = (token: string, id: string) => http().post(`/api/relatorios/modelos/${id}/executar`).set(auth(token)).send({});
  const exportarModelo = async (token: string, id: string, formato: Formato): Promise<Arquivo> =>
    await http().post(`/api/relatorios/modelos/${id}/exportar`).set(auth(token)).send({ formato }).buffer(true).parse(binario).expect(200);
  const catalogo = async (token: string) => (await http().get('/api/relatorios/catalogo').set(auth(token)).expect(200)).body;
  const historico = async (token: string) => (await http().get('/api/relatorios/historico').set(auth(token)).expect(200)).body.itens as ExecucaoRelatorio[];
  /** A tela de Encaminhamentos da unidade da sessão (os enviados e os recebidos): o protocolo e a situação exibida. */
  const naTela = async (token: string, periodo: { de: string; ate: string }) => {
    const itens: [string, string][] = [];
    for (const lado of ['ENVIADOS', 'RECEBIDOS'])
      itens.push(
        ...(await http().get(`/api/encaminhamentos?lado=${lado}&de=${periodo.de}&ate=${periodo.ate}&porPagina=200`).set(auth(token)).expect(200)).body.itens.map(
          (i: { protocolo: string; exibida: string }) => [i.protocolo, i.exibida] as [string, string],
        ),
      );
    return [...new Map(itens).entries()].sort();
  };
  /** Troca as permissões de um papel enquanto `fn` roda. */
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
    t = await startTestApp('relreferencias');
    // Os encaminhamentos da demonstração, como a partida da produção os cria na instituição já populada.
    const url = new URL(TEST_PG);
    const feito = await completarDemoNoBanco(`postgresql://omni_app:omni_app@${url.hostname}:${url.port}/tenant_db_${t.slug.replace(/-/g, '_')}`);
    expect(feito.encaminhamentos).toHaveLength(ENCAMINHAMENTOS_DEMO.length);
    ({ db } = await bancoDoTeste(t));
    usuarios.gestora = await idDoDemo(db, 'gestora');
    usuarios.recepcao = await idDoDemo(db, 'recepcao');

    const unidades = new Map((await db.unit.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const lidos = await db.referral.findMany({
      select: { protocol: true, route: true, unitId: true, patient: { select: { cpf: true, name: true, socialName: true } }, destination: { select: { code: true } }, appointment: { select: { unitId: true } } },
      orderBy: { protocol: 'asc' },
    });
    daRede = naOrdem(
      lidos.map((r) => {
        const roteiro = ENCAMINHAMENTOS_DEMO.find((e) => PATIENTS.find((p) => p.key === e.paciente)!.cpfBase === r.patient.cpf.slice(0, 9) && e.destino === r.destination.code)!;
        return {
          protocolo: r.protocol,
          via: r.route,
          prioridade: roteiro.prioridade,
          situacao: roteiro.situacao,
          paciente: r.patient.socialName ?? r.patient.name,
          unidade_solicitante: unidades.get(r.unitId)!,
          unidade_destino: r.appointment ? unidades.get(r.appointment.unitId)! : null,
        };
      }),
    );
    daUbs = daRede.filter((e) => e.unidade_solicitante === UBS || e.unidade_destino === UBS);
    // A demonstração cobre o caminho inteiro: as oito situações e as quatro prioridades; na UBS Centro, os enviados por ela
    // e os recebidos da UPA.
    expect(new Set(daRede.map((e) => e.situacao))).toEqual(new Set(Object.keys(ROTULOS_SITUACAO_ENCAMINHAMENTO)));
    expect(new Set(daRede.map((e) => e.prioridade))).toEqual(new Set(Object.keys(PRIORIDADES)));
    expect(new Set(daUbs.map((e) => e.unidade_solicitante))).toEqual(new Set([UBS, UPA]));

    gestora = await t.login('gestora', UBS, 'GESTOR');
    recepcao = await t.login('recepcao', UBS, 'RECEPCAO');
    const login = await http().post('/api/platform/login').send({ email: 'plataforma@omnisaude.dev', password: 'OmniSaude2026' }).expect(200);
    const plataforma = { authorization: `Bearer ${login.body.token}` };
    const instituicao = ((await http().get('/api/platform/tenants').set(plataforma)).body as { id: string; slug: string }[]).find((x) => x.slug === t.slug)!;
    mudarRegulacao = async (ligada) => {
      await http()
        .patch(`/api/platform/tenants/${instituicao.id}`)
        .set(plataforma)
        .send({ settings: { regulacaoEnabled: ligada } })
        .expect(200);
    };
  }, 240_000);
  afterAll(async () => {
    await t?.close();
  });

  /** A lista da tela contra o esperado: as linhas (por unidade solicitante e protocolo), os subtotais e o total geral. */
  function conferirLista(tela: ResultadoRelatorio, esperado: readonly Esperado[]) {
    expect(
      tela.linhas.map((l: Linha) => ({
        protocolo: l.protocolo,
        via: l.via,
        prioridade: l.prioridade,
        situacao: l.situacao,
        paciente: l.paciente,
        unidade_solicitante: l.unidade_solicitante,
        unidade_destino: l.unidade_destino,
      })),
    ).toEqual(esperado);
    expect(tela.totalLinhas).toBe(esperado.length);
    const grupos = [...new Set(esperado.map((e) => e.unidade_solicitante))];
    expect(tela.grupos.map((g) => [g.nivel, g.valores.unidade_solicitante, g.linhas, g.totais])).toEqual(
      grupos.map((u) => {
        const doGrupo = esperado.filter((e) => e.unidade_solicitante === u);
        return [1, u, doGrupo.length, totaisDe(doGrupo)];
      }),
    );
    expect(tela.totalGeral).toEqual(totaisDe(esperado));
  }

  /** O resumo da tela contra o esperado: uma linha por situação que aparece, na ordem da tela, e o total geral. */
  function conferirResumo(tela: ResultadoRelatorio, esperado: readonly Esperado[]) {
    expect(tela.linhas).toEqual(
      Object.keys(ROTULOS_SITUACAO_ENCAMINHAMENTO).flatMap((situacao) => {
        const daSituacao = esperado.filter((e) => e.situacao === situacao);
        return daSituacao.length ? [{ situacao, encaminhamentos: daSituacao.length, urgentes: urgentesDe(daSituacao) }] : [];
      }),
    );
    expect(tela.totalGeral).toEqual({ encaminhamentos: esperado.length, urgentes: urgentesDe(esperado) });
  }

  /**
   * O PDF, o XLSX e o CSV do mesmo pedido, com os números da tela: o total de linhas (no cabeçalho de cada um), cada
   * linha célula a célula (o CSV como a tela mostra; o XLSX com os tipos; o PDF na ordem), os subtotais e o total geral
   * (a aba Totais e os rodapés do PDF) e os filtros. Devolve o id de cada exportação.
   */
  async function conferirArquivos(tela: ResultadoRelatorio, pedir: (formato: Formato) => Promise<Arquivo>, usuario: string): Promise<Record<Formato, string>> {
    const titulos = tela.colunas.map((c) => c.rotulo);
    const csvRes = await pedir('csv');
    const csv = lerCsv(csvRes.body.toString('utf8'));
    expect(csv[0]).toEqual(titulos);
    expect(csv.slice(1)).toEqual(comoNoCsv(tela));

    const xlsxRes = await pedir('xlsx');
    const xlsx = lerXlsx(new Uint8Array(xlsxRes.body));
    expect(xlsx.planilhas).toEqual(['Dados', 'Totais', 'Filtros']);
    expect(xlsx.cabecalhos).toEqual(titulos);
    const dados = [...xlsx.linhas()].map((l) => l.valores);
    expect(dados).toHaveLength(tela.totalLinhas);
    // As células com o tipo (na folha, o número e a data como número): o número da tela, a data e hora da tela (o número
    // de série com a hora) e o texto como no CSV.
    const celulas = folhaXlsx(xlsxRes.body, 'sheet1.xml').slice(1);
    tela.colunas.forEach((c, i) => {
      const lido =
        c.tipo === 'numero' ? celulas.map((l) => (l[i] ? Number(l[i]) : null)) : c.tipo === 'data' || c.tipo === 'data_hora' ? celulas.map((l) => doSerial(l[i] ?? '', c.tipo as 'data')) : dados.map((l) => l[i] ?? '');
      expect(lido, c.rotulo).toEqual(c.tipo === 'numero' || c.tipo === 'data' || c.tipo === 'data_hora' ? tela.linhas.map((l) => l[c.chave] ?? null) : csv.slice(1).map((l) => l[i]));
    });
    const deGrupo = tela.especificacao.agrupamentos.map((g) => tela.colunas.find((c) => c.chave === g.campo)).filter((c) => c !== undefined);
    const totais = folhaXlsx(xlsxRes.body, 'sheet2.xml');
    expect(totais[0]).toEqual(['Nível', ...deGrupo.map((c) => c.rotulo), 'Linhas', ...tela.totalizadores.map((tz) => tz.rotulo)]);
    expect(totais.slice(1)).toEqual([
      ...tela.grupos.map((g) => [String(g.nivel), ...deGrupo.map((c) => String(g.valores[c.chave])), String(g.linhas), ...tela.totalizadores.map((tz) => String(g.totais[tz.chave]))]),
      ['Total geral', ...deGrupo.map(() => ''), String(tela.totalLinhas), ...tela.totalizadores.map((tz) => String(tela.totalGeral![tz.chave]))],
    ]);
    const filtros = folhaXlsx(xlsxRes.body, 'sheet3.xml');
    for (const f of [...tela.filtrosDescritos, usuario]) expect(filtros.map((l) => l[1])).toContain(f);
    expect(filtros[filtros.length - 1]).toEqual(['Linhas', String(tela.totalLinhas)]);

    const pdfRes = await pedir('pdf');
    const paginas = (await PDFDocument.load(pdfRes.body)).getPageCount();
    const textos = textoDoPdf(pdfRes.body).split('\n');
    for (const trecho of [...tela.filtrosDescritos, `Página 1 de ${paginas}`, `Usuário: ${usuario}`]) expect(textos, trecho).toContain(trecho);
    if (tela.especificacao.modo === 'sintetico') {
      // Cada linha do resumo, célula a célula, como no CSV.
      for (const linha of csv.slice(1)) expect(emSequencia(textos, linha), linha.join(' | ')).toBe(true);
    } else {
      // Cada linha na ordem da tela: o protocolo (com reticências quando a coluna não o comporta) e a data do encaminhamento;
      // e o cabeçalho de cada grupo.
      const linhas = textos.flatMap((x, i) => (x.startsWith('ENC-') ? [[x, textos[i + 1]!]] : []));
      expect(linhas.map(([, data]) => data)).toEqual(csv.slice(1).map((l) => l[1]));
      linhas.forEach(([protocolo], i) => expect(inteiroOuCortado(protocolo!, csv[i + 1]![0]!), protocolo).toBe(true));
      for (const g of tela.grupos) for (const c of deGrupo) expect(textos).toContain(`${c.rotulo}: ${g.valores[c.chave]}`);
    }
    // O rodapé de cada grupo com os subtotais e, no fim, o total geral.
    const rodape = (totais: Record<string, ValorCelula>) => tela.totalizadores.map((tz) => `${tz.rotulo}: ${totais[tz.chave]}`).join('     ');
    expect(textos.filter((x) => x.startsWith(`${tela.totalizadores[0]!.rotulo}: `))).toEqual([...tela.grupos.map((g) => rodape(g.totais)), rodape(tela.totalGeral!)]);
    expect(textos.slice(textos.lastIndexOf('Total geral') + 1, textos.lastIndexOf('Total geral') + 2)).toEqual([rodape(tela.totalGeral!)]);

    for (const r of [csvRes, xlsxRes, pdfRes]) expect(r.headers['x-total-rows']).toBe(String(tela.totalLinhas));
    return { csv: csvRes.headers['x-execucao-id']!, xlsx: xlsxRes.headers['x-execucao-id']!, pdf: pdfRes.headers['x-execucao-id']! };
  }

  /**
   * Cada execução e exportação em report_runs, no histórico de quem fez e na trilha encadeada: a ação, a origem (o
   * modelo), o escopo, o período, as linhas e os campos pessoais tocados, sem os nomes das pessoas.
   */
  async function conferirTrilha(execucoes: readonly Execucao[], token: string) {
    const itens = new Map((await historico(token)).map((i) => [i.id, i]));
    for (const x of execucoes) {
      const run = await db.reportRun.findUniqueOrThrow({ where: { id: x.id } });
      expect(run).toMatchObject({
        source: 'referencias',
        action: x.acao,
        format: x.formato,
        origin: x.origem,
        modelId: x.modeloId,
        rowCount: x.linhas,
        scope: x.unidade ? 'UNIDADE' : 'REDE',
        scopeUnitId: x.unidade,
        userId: x.usuario,
        ok: true,
        error: null,
      });
      expect(itens.get(x.id), x.id).toMatchObject({ acao: x.acao, formato: x.formato, origem: x.origem, modeloId: x.modeloId, fonte: 'referencias', periodo: x.periodo, linhas: x.linhas, ok: true });
      const entrada = await db.auditEntry.findFirstOrThrow({ where: { action: x.acao === 'EXECUTAR' ? ACOES_AUDITORIA_RELATORIO.executar : ACOES_AUDITORIA_RELATORIO.exportar, entityId: x.id } });
      expect(entrada).toMatchObject({ entityType: 'ReportRun', userId: x.usuario });
      expect(payloadMatches(run.auditPayload, entrada.payloadHash)).toBe(true);
      expect(run.auditPayload).toMatchObject({
        execucaoId: x.id,
        acao: x.acao,
        origem: x.origem,
        modeloId: x.modeloId,
        fonte: 'referencias',
        escopo: x.unidade ? 'unidade' : 'rede',
        unidadeEscopo: x.unidade,
        periodo: { campo: 'encaminhado_em', ...x.periodo },
        camposSensiveis: x.sensiveis,
        formato: x.formato,
        linhas: x.linhas,
      });
      for (const e of daRede) expect(JSON.stringify(run.auditPayload)).not.toContain(e.paciente);
    }
  }

  /** O caminho inteiro, no estado da regulação de agora. */
  async function fluxo(ligada: boolean): Promise<Fluxo> {
    // O catálogo: a fonte nova nos dois estados (a gestão na rede, a recepção na unidade); as Solicitações à regulação, só
    // com a regulação ligada.
    const cg = await catalogo(gestora);
    expect(cg.fontes.find((f: { chave: string }) => f.chave === 'referencias')).toMatchObject({ rotulo: 'Encaminhamentos', escopo: 'rede' });
    expect(cg.fontes.some((f: { chave: string }) => f.chave === 'encaminhamentos')).toBe(ligada);
    expect(cg.chaves).toEqual({ regulacao: ligada });
    expect(cg.fontesDesligadas.map((f: { chave: string }) => f.chave)).toEqual(ligada ? [] : ['encaminhamentos']);
    expect((await catalogo(recepcao)).fontes.find((f: { chave: string }) => f.chave === 'referencias')).toMatchObject({ escopo: 'unidade' });
    if (ligada) await executar(gestora, REGULACAO).expect(200);
    else expect((await executar(gestora, REGULACAO).expect(403)).body).toMatchObject({ code: 'FONTE_NAO_PERMITIDA', message: DESLIGADA });

    // A gestão executa a lista e o resumo (a rede) e exporta os dois nos três formatos.
    const lista = (await executar(gestora, LISTA).expect(200)).body as ResultadoRelatorio;
    expect(lista.escopo).toEqual({ tipo: 'rede', unidade: null });
    conferirLista(lista, daRede);
    const resumo = (await executar(gestora, POR_SITUACAO).expect(200)).body as ResultadoRelatorio;
    conferirResumo(resumo, daRede);
    // Os rótulos da tela nos arquivos: a via, a prioridade e a situação.
    expect(comoNoCsv(lista).map((l) => [l[0], l[3], l[4], l[5]])).toEqual(
      daRede.map((e) => [e.protocolo, ROTULOS_VIA_ENCAMINHAMENTO[e.via as 'INTERNO'], PRIORIDADES[e.prioridade as 'AZUL'].label, ROTULOS_SITUACAO_ENCAMINHAMENTO[e.situacao as 'EMITIDO']]),
    );
    const daLista = await conferirArquivos(lista, (formato) => exportar(gestora, LISTA, formato), GESTORA);
    const doResumo = await conferirArquivos(resumo, (formato) => exportar(gestora, POR_SITUACAO, formato), GESTORA);

    // Salva a lista como modelo (só dela): a recepção da unidade ainda não o vê. Depois, compartilha com a instituição.
    const nome = `Encaminhamentos por unidade (regulação ${ligada ? 'ligada' : 'desligada'})`;
    const criado = (await http().post('/api/relatorios/modelos').set(auth(gestora)).send({ nome, especificacao: LISTA }).expect(201)).body as ModeloRelatorio;
    expect(criado).toMatchObject({ nome, fonte: 'referencias', modo: 'analitico', compartilhado: false, meu: true, versao: 1, disponivel: true, motivo: null });
    expect(criado.especificacao).toEqual(normalizarEspecificacao(LISTA as never));
    expect((await lerModelo(recepcao, criado.id).expect(404)).body.code).toBe('MODELO_NAO_ENCONTRADO');
    expect((await http().get('/api/relatorios/modelos').set(auth(recepcao)).expect(200)).body.itens.map((i: { id: string }) => i.id)).not.toContain(criado.id);
    const modelo = (await http().post(`/api/relatorios/modelos/${criado.id}/compartilhar`).set(auth(gestora)).send({ compartilhado: true, versao: 1 }).expect(200)).body as ModeloRelatorio;
    expect(modelo).toMatchObject({ compartilhado: true, versao: 2, disponivel: true });

    // A recepção da mesma unidade abre o modelo (na lista, de outra pessoa), executa e exporta: o escopo da unidade, que é
    // o da tela de Encaminhamentos dela (os enviados pela UBS Centro e os recebidos da UPA), com os números da unidade.
    expect((await http().get('/api/relatorios/modelos').set(auth(recepcao)).expect(200)).body.itens.find((i: { id: string }) => i.id === modelo.id)).toMatchObject({
      nome,
      meu: false,
      disponivel: true,
      dono: { nome: GESTORA },
    });
    const aberto = (await lerModelo(recepcao, modelo.id).expect(200)).body as ModeloRelatorio;
    expect(aberto).toMatchObject({ compartilhado: true, versao: 2, meu: false, disponivel: true, impedimento: null });
    expect(aberto.especificacao).toEqual(modelo.especificacao);
    const daRecepcao = (await executarModelo(recepcao, modelo.id).expect(200)).body as ResultadoRelatorio;
    expect(daRecepcao).toMatchObject({ titulo: nome, escopo: { tipo: 'unidade', unidade: { nome: UBS } }, periodo: lista.periodo });
    conferirLista(daRecepcao, daUbs);
    expect(daRecepcao.linhas.map((l: Linha) => [l.protocolo, l.situacao]).sort()).toEqual(await naTela(recepcao, daRecepcao.periodo!));
    const daRecepcaoArquivos = await conferirArquivos(daRecepcao, (formato) => exportarModelo(recepcao, modelo.id, formato), RECEPCAO);

    // O histórico de cada uma e a trilha: as execuções e as exportações (a da recepção, pelo modelo), a criação e o
    // compartilhamento do modelo, e a cadeia da trilha inteira. A lista toca o nome da pessoa (campo pessoal); o resumo, não.
    const execucoes = (r: ResultadoRelatorio, arquivos: Record<Formato, string>, x: Pick<Execucao, 'origem' | 'modeloId' | 'usuario' | 'unidade' | 'sensiveis'>): Execucao[] =>
      [{ id: r.execucaoId, formato: null }, ...(['csv', 'xlsx', 'pdf'] as const).map((formato) => ({ id: arquivos[formato], formato }))].map(({ id, formato }) => ({
        ...x,
        id,
        acao: formato ? 'EXPORTAR' : 'EXECUTAR',
        formato,
        linhas: r.totalLinhas,
        periodo: r.periodo!,
      }));
    const avulsa = { origem: 'AVULSO', modeloId: null, usuario: usuarios.gestora, unidade: null } as const;
    await conferirTrilha([...execucoes(lista, daLista, { ...avulsa, sensiveis: ['paciente'] }), ...execucoes(resumo, doResumo, { ...avulsa, sensiveis: [] })], gestora);
    const ubs = daRecepcao.escopo.unidade!.id;
    await conferirTrilha(execucoes(daRecepcao, daRecepcaoArquivos, { origem: 'MODELO', modeloId: modelo.id, usuario: usuarios.recepcao, unidade: ubs, sensiveis: ['paciente'] }), recepcao);
    const auditoria = (m: ModeloRelatorio) => ({
      modeloId: m.id,
      nome: m.nome,
      fonte: m.fonte,
      compartilhado: m.compartilhado,
      versao: m.versao,
      especificacaoHash: sha256(canonicalJson(m.especificacao)),
      duplicadoDe: null,
      donoId: null,
    });
    for (const [acao, m] of [
      [ACOES_AUDITORIA_RELATORIO.modeloCriar, criado],
      [ACOES_AUDITORIA_RELATORIO.modeloCompartilhar, modelo],
    ] as const) {
      const entrada = await db.auditEntry.findFirstOrThrow({ where: { action: acao, entityId: m.id } });
      expect(entrada).toMatchObject({ entityType: 'ReportModel', userId: usuarios.gestora, role: 'GESTOR' });
      expect(payloadMatches(auditoria(m), entrada.payloadHash), acao).toBe(true);
    }

    // Repetir do histórico: a especificação gravada dá os mesmos números.
    const doHistorico = (await historico(gestora)).find((i) => i.id === lista.execucaoId)!;
    expect(doHistorico.especificacao).toEqual(lista.especificacao);
    expect(numeros((await executar(gestora, doHistorico.especificacao).expect(200)).body)).toEqual(numeros(lista));
    expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
    return { lista, resumo, daRecepcao, modelo, doHistorico };
  }

  it('com a regulação ligada: executar, exportar (PDF, XLSX e CSV com os mesmos números), salvar, compartilhar, abrir com a recepção da unidade, histórico e trilha', async () => {
    comALigada = await fluxo(true);
  }, 120_000);

  it('com a regulação desligada: o mesmo caminho com os mesmos números; o modelo e o histórico de antes seguem iguais; e a regulação volta', async () => {
    expect(comALigada).toBeDefined();
    const antes = comALigada!;
    await mudarRegulacao(false);
    try {
      const agora = await fluxo(false);
      expect([numeros(agora.lista), numeros(agora.resumo), numeros(agora.daRecepcao)]).toEqual([numeros(antes.lista), numeros(antes.resumo), numeros(antes.daRecepcao)]);
      // O modelo salvo com a regulação ligada abre e roda na recepção; o item do histórico de antes repete igual.
      expect((await lerModelo(recepcao, antes.modelo.id).expect(200)).body).toMatchObject({ disponivel: true, motivo: null, impedimento: null });
      expect(numeros((await executarModelo(recepcao, antes.modelo.id).expect(200)).body)).toEqual(numeros(antes.daRecepcao));
      expect(numeros((await executar(gestora, antes.doHistorico.especificacao).expect(200)).body)).toEqual(numeros(antes.lista));
    } finally {
      await mudarRegulacao(true);
    }
    const cg = await catalogo(gestora);
    expect(cg).toMatchObject({ chaves: { regulacao: true }, fontesDesligadas: [] });
    expect(cg.fontes.map((f: { chave: string }) => f.chave)).toEqual(expect.arrayContaining(['referencias', 'encaminhamentos']));
    await executar(gestora, REGULACAO).expect(200);
    expect(numeros((await executarModelo(recepcao, antes.modelo.id).expect(200)).body)).toEqual(numeros(antes.daRecepcao));
  }, 120_000);

  it('sem encaminhamento.ler, a recepção da unidade não tem a fonte, a tela nem o modelo compartilhado (como a tela de Encaminhamentos)', async () => {
    const modelo = comALigada!.modelo;
    const periodo = comALigada!.lista.periodo!;
    await comPermissoes(
      'RECEPCAO',
      ROLE_PERMISSIONS.RECEPCAO.filter((p) => p !== 'encaminhamento.ler'),
      async () => {
        expect((await catalogo(recepcao)).fontes.map((f: { chave: string }) => f.chave)).not.toContain('referencias');
        await http().get(`/api/encaminhamentos?lado=ENVIADOS&de=${periodo.de}&ate=${periodo.ate}`).set(auth(recepcao)).expect(403);
        expect((await lerModelo(recepcao, modelo.id).expect(200)).body).toMatchObject({ disponivel: false, impedimento: 'acesso', motivo: SEM_ACESSO });
        expect((await executarModelo(recepcao, modelo.id).expect(403)).body).toMatchObject({ code: 'FONTE_NAO_PERMITIDA', message: SEM_ACESSO });
        expect((await http().post(`/api/relatorios/modelos/${modelo.id}/exportar`).set(auth(recepcao)).send({ formato: 'csv' }).expect(403)).body.code).toBe('FONTE_NAO_PERMITIDA');
      },
    );
    // Com a permissão de volta, o modelo volta a rodar.
    expect(numeros((await executarModelo(recepcao, modelo.id).expect(200)).body)).toEqual(numeros(comALigada!.daRecepcao));
  });
});
