import { payloadMatches } from '@omnisaude/database';
import { cnsFromBase, completeCpf, formatCpf, normalizarCabecalho, type ConferenciaMigracao, type DetalheMigracao, type EstruturaArquivo, type ResumoMigracao } from '@omnisaude/shared';
import { strToU8, zipSync } from 'fflate';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MigracaoService } from '../src/modules/migracao/migracao.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

const enabled = await pgAvailable();

/*
 * Fase 1, entrega 1 (migração do legado, critério 3): o importador de pessoas de ponta a ponta. Envio do CSV e do XLSX
 * (estrutura, codificação e separador detectados, mapeamento sugerido e guardado pela instituição), prévia sem gravar
 * nada (novos, recusados por motivo com a linha, duplicados no arquivo e na base, vinculados a cadastros que já
 * existiam, possíveis duplicidades), aplicação em lotes com vínculos e trilha, reaplicação sem duplicar, alteração no
 * legado atualizando só o que mudou, aplicação interrompida e retomada, segundo plano (202), conferência de totais que
 * não conta os cadastros unificados, CSVs e a permissão só da gestão. Dados sintéticos: CPF e CNS com dígitos
 * calculados, nomes inventados (os cadastros da demonstração também são sintéticos).
 */

const cpf = (n: number) => completeCpf(String(830_000_000 + n));
const cns = (n: number) => cnsFromBase(String(28_300_000_000 + n));
/** O documento como os exemplos o mostram: "•" no lugar dos dígitos e só os 2 últimos. */
const oculto = (doc: string) => `${'•'.repeat(doc.replace(/\D/g, '').length - 2)}${doc.slice(-2)}`;
const JOBS_SECRET = 'segredo-dos-jobs-da-migracao-no-teste';
const CPF_MARIA = completeCpf('200000001');
const CPF_JOSE = completeCpf('200000002');
const CABECALHO = 'codigo_legado;nome;data_nascimento;sexo;cpf;cns;nome_mae;telefone_celular;telefone_fixo;bairro;municipio;uf';

/** O arquivo principal: 14 linhas, com cada caso uma vez (o comentário diz a linha no arquivo). */
const LINHAS_BASE = [
  `AP-0001;Ana Teste Migracao;10/05/1990;F;${cpf(1)};;Rosa Teste;(63) 99999-0001;;Centro;Gurupi;TO`, // 2 novo
  `AP-0002;Bruno Teste Migracao;20/06/1985;M;;${cns(2)};Clara Teste;;;Setor Central;Gurupi;TO`, // 3 novo
  `AP-0003;Caio Teste Migracao;01/01/2000;M;123.456.789-00;;;;;Centro;Gurupi;TO`, // 4 CPF inválido
  `AP-0004;;01/01/2000;F;;;;;;;;`, // 5 sem nome
  `AP-0005;Dora Teste Migracao;31/02/1999;F;;;;;;;;`, // 6 data inválida
  `AP-0001;Ana Teste Migracao;10/05/1990;F;${cpf(1)};;Rosa Teste;(63) 99999-0001;;Centro;Gurupi;TO`, // 7 código repetido
  `AP-0007;Ana Teste Migracao;10/05/1990;F;${cpf(1)};;;;;;;`, // 8 mesmo CPF da linha 2
  `AP-0008;Bruno Teste Migracao;20/06/1985;M;;;Clara Teste;;;;;`, // 9 mesmo nome, nascimento e mãe da linha 3
  `AP-0009;Maria Aparecida da Silva;12/04/1968;F;${CPF_MARIA};;Benedita da Silva;;(63) 3311-0009;Centro;Gurupi;TO`, // 10 vinculada pelo CPF
  `AP-0010;Outra Pessoa Teste;01/01/1999;M;${CPF_JOSE};;;;;;;`, // 11 CPF de outra pessoa da base
  `AP-0011;Elisa Legado Teste;03/03/1993;F;;;;;;Centro;Gurupi;TO`, // 12 vinculada pelo código digitado no cadastro
  `EXEMPLO-0001;Maria Exemplo da Silva;15/03/1985;F;;;;;;;;`, // 13 linha de exemplo
  `AP-0013;Fabio Teste Migracao;07/07/1977;M;;;;9999-0000;;Centro;Gurupi;TO`, // 14 novo com aviso (telefone)
  `AP-0014;Antônia Ferreira Lima;25/01/1980;F;;;;;;Centro;Gurupi;TO`, // 15 novo, possível duplicidade da base
];
const csv = (linhas: string[], cabecalho = CABECALHO) => Buffer.from(`﻿${[cabecalho, ...linhas].join('\r\n')}\r\n`, 'utf8');

describe.runIf(enabled)('migração do legado: pessoas', () => {
  let t: TestApp;
  let gestora: string;
  let recepcao: string;
  let db: Client;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const esperaPadrao = MigracaoService.esperaMs;
  const lotePadrao = MigracaoService.loteAplicacao;

  beforeAll(async () => {
    t = await startTestApp('migracao', { JOBS_SECRET });
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    const url = new URL(TEST_PG);
    db = new Client({ connectionString: `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/tenant_db_${t.slug.replace(/-/g, '_')}` });
    await db.connect();
  });
  afterEach(() => {
    MigracaoService.esperaMs = esperaPadrao;
    MigracaoService.loteAplicacao = lotePadrao;
    MigracaoService.ganchoDeTeste = null;
  });
  afterAll(async () => {
    await MigracaoService.aguardarTrabalhos();
    await db?.end();
    await t?.close();
  });

  const enviar = (conteudo: Buffer | Uint8Array, nome: string, qs = '') =>
    t
      .http()
      .post(`/api/migracao/importacoes?entidade=PESSOAS&nome=${encodeURIComponent(nome)}${qs}`)
      .set(auth(gestora))
      .set('content-type', 'application/octet-stream')
      .send(Buffer.from(conteudo));
  const detalhe = async (id: string) => (await t.http().get(`/api/migracao/importacoes/${id}`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
  const previa = (id: string, mapeamento: Record<string, number | null>) => t.http().post(`/api/migracao/importacoes/${id}/previa`).set(auth(gestora)).send({ mapeamento });
  const aplicar = (id: string) => t.http().post(`/api/migracao/importacoes/${id}/aplicar`).set(auth(gestora));
  /** Envio, prévia com o mapeamento sugerido e (opcional) aplicação, conferindo as respostas. */
  const importar = async (conteudo: Buffer | Uint8Array, nome: string, opcoes: { aplicar?: boolean } = {}) => {
    const r = await enviar(conteudo, nome).expect(201);
    const p = (await previa(r.body.id, r.body.mapeamento).expect(200)).body as DetalheMigracao;
    expect(p.status).toBe('PREVIA');
    if (opcoes.aplicar === false) return p;
    const a = (await aplicar(r.body.id).expect(200)).body as DetalheMigracao;
    expect(a.status).toBe('APLICADA');
    return a;
  };
  const contar = async (sql: string, params: unknown[] = []) => Number((await db.query(sql, params)).rows[0].n);
  const pacientes = () => contar('SELECT count(*) AS n FROM patients');
  const porCodigo = async (codigo: string) =>
    (await db.query('SELECT id, name, phone, landline_phone, district, city, email, deceased_at, deceased_source, legacy_code, merged_into_id FROM patients WHERE legacy_code = $1', [codigo])).rows[0];
  /** Espera o trabalho em segundo plano terminar (acompanhando o detalhe, como a tela). */
  const acompanhar = async (id: string, ate: (d: DetalheMigracao) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const d = (await t.http().get(`/api/migracao/importacoes/${id}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
      if (ate(d)) return d;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error('O trabalho em segundo plano não terminou');
  };

  /** Quantas vezes a ação foi para a trilha, nesta importação. */
  const trilha = (acao: string, id: string) => contar('SELECT count(*) AS n FROM audit_entries WHERE action = $1 AND entity_id = $2', [acao, id]);
  /** A estrutura como está no banco. */
  const estruturaGravada = async (id: string) => (await db.query('SELECT structure FROM legacy_imports WHERE id = $1', [id])).rows[0].structure as EstruturaArquivo;
  const semExemplos = (e: EstruturaArquivo) => e.colunas.every((c) => c.exemplos.length === 0);

  let principal: string;
  let elisaId: string;

  it('só a gestão importa: a recepção recebe 403 em todas as rotas', async () => {
    await t.http().get('/api/migracao/entidades').set(auth(recepcao)).expect(403);
    await t.http().get('/api/migracao/importacoes').set(auth(recepcao)).expect(403);
    await t.http().get('/api/migracao/entidades/PESSOAS/modelo?formato=csv').set(auth(recepcao)).expect(403);
    await t.http().post('/api/migracao/importacoes?entidade=PESSOAS&nome=x.csv').set(auth(recepcao)).set('content-type', 'application/octet-stream').send(csv(LINHAS_BASE)).expect(403);
    expect(await contar('SELECT count(*) AS n FROM legacy_imports')).toBe(0);
    await t.http().get('/api/migracao/importacoes').set(auth(gestora)).expect(200);
  });

  it('entidades registradas e modelos para baixar (CSV e XLSX); a entidade sem a anterior aplicada é recusada', async () => {
    const e = (await t.http().get('/api/migracao/entidades').set(auth(gestora)).expect(200)).body as { entidade: string; disponivel: boolean; entrega: number; colunas: unknown[] }[];
    expect(e.map((x) => [x.entidade, x.disponivel, x.entrega])).toEqual([
      ['PESSOAS', true, 1],
      ['AGENDAS', true, 2],
      ['COTAS_DIA', true, 2],
      ['AGENDAMENTOS', true, 2],
      ['ATENDIMENTOS', true, 3],
      ['ENCAMINHAMENTOS', true, 3],
    ]);
    expect(e[0]!.colunas.length).toBeGreaterThan(30);
    const c = await t.http().get('/api/migracao/entidades/PESSOAS/modelo?formato=csv').set(auth(gestora)).buffer(true).expect(200);
    expect(c.headers['content-type']).toMatch(/text\/csv/);
    expect(c.headers['content-disposition']).toContain('modelo-migracao-pessoas.csv');
    expect(c.text).toContain('codigo_legado;nome;nome_social;data_nascimento');
    const x = await t
      .http()
      .get('/api/migracao/entidades/PESSOAS/modelo?formato=xlsx')
      .set(auth(gestora))
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (p: Buffer) => partes.push(p));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      })
      .expect(200);
    expect(x.headers['content-type']).toMatch(/spreadsheetml/);
    expect((x.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const r = await t.http().post('/api/migracao/importacoes?entidade=ATENDIMENTOS&nome=a.csv').set(auth(gestora)).set('content-type', 'application/octet-stream').send(csv(LINHAS_BASE)).expect(422);
    expect(r.body).toMatchObject({ code: 'DEPENDENCIA_PENDENTE', message: expect.stringMatching(/^Aplique antes a importação de agendamentos/) });
  });

  it('envio: guarda o arquivo (RECEBIDA) com a estrutura e o mapeamento automático; nada vai para o cadastro', async () => {
    // Pessoa cadastrada na recepção com o código antigo digitado: a migração a acha pelo código.
    const elisa = await t.http().post('/api/patients').set(auth(recepcao)).send({ name: 'Elisa Legado Teste', birthDate: '1993-03-03', sex: 'F', legacyCode: 'AP-0011' }).expect(201);
    elisaId = elisa.body.id;
    const antes = await pacientes();
    const r = await enviar(csv(LINHAS_BASE), 'pessoas.csv').expect(201);
    const d = r.body as DetalheMigracao;
    principal = d.id;
    expect(d).toMatchObject({ status: 'RECEBIDA', entidade: 'PESSOAS', sistema: 'ASSESSOR_PUBLICO', formato: 'CSV', arquivo: 'pessoas.csv', origemMapeamento: 'AUTOMATICO', contagens: null });
    expect(d.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(d.estrutura).toMatchObject({ formato: 'CSV', codificacao: 'UTF8', separador: ';', linhaCabecalho: 1 });
    expect(d.estrutura!.colunas[1]).toEqual({ indice: 1, cabecalho: 'nome', exemplos: ['Ana Teste Migracao', 'Bruno Teste Migracao', 'Caio Teste Migracao'] });
    // O CPF e o CNS dos exemplos saem escondidos pela forma (o CPF inválido também), e o banco não os guarda inteiros;
    // o telefone com máscara fica como veio.
    expect(d.estrutura!.colunas[4]).toEqual({ indice: 4, cabecalho: 'cpf', exemplos: [oculto(cpf(1)), oculto('123.456.789-00'), oculto(CPF_MARIA)] });
    expect(d.estrutura!.colunas[5]!.exemplos).toEqual([oculto(cns(2))]);
    expect(d.estrutura!.colunas[7]!.exemplos).toEqual(['(63) 99999-0001', '9999-0000']);
    const gravada = JSON.stringify(await estruturaGravada(principal));
    for (const doc of [cpf(1), '123.456.789-00', CPF_MARIA, cns(2)]) expect(gravada).not.toContain(doc);
    expect(gravada).toContain(oculto(CPF_MARIA));
    expect(d.mapeamento).toMatchObject({ codigo_legado: 0, nome: 1, data_nascimento: 2, sexo: 3, cpf: 4, cns: 5, nome_mae: 6, telefone_celular: 7, telefone_fixo: 8, bairro: 9, municipio: 10, uf: 11, nis: null });
    expect(await pacientes()).toBe(antes);
    expect(await contar('SELECT count(*) AS n FROM legacy_links')).toBe(0);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.receber' AND entity_id = $1", [principal])).toBe(1);
  });

  it('a leitura do detalhe completo vai para a trilha (ver_importacao, com a situação); o acompanhamento vem sem dado nominal e sem trilha', async () => {
    expect(await trilha('migracao.ver_importacao', principal)).toBe(0);
    const d = await detalhe(principal);
    expect(d.estrutura!.colunas[4]!.exemplos).toHaveLength(3);
    const [entrada] = (await db.query("SELECT payload_hash FROM audit_entries WHERE action = 'migracao.ver_importacao' AND entity_id = $1", [principal])).rows;
    expect(payloadMatches({ status: 'RECEBIDA' }, entrada.payload_hash)).toBe(true);
    expect(await trilha('migracao.ver_previa', principal)).toBe(0);
    // A tela acompanhando a prévia ou a aplicação (a cada 2 s): sem os exemplos e com "Coluna N" no lugar dos
    // cabeçalhos (no arquivo sem linha de cabeçalho, a primeira pessoa), sem trilha. O número de colunas fica.
    const acompanhado = (await t.http().get(`/api/migracao/importacoes/${principal}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
    expect(acompanhado.estrutura!.colunas.map((c) => c.cabecalho)).toEqual(CABECALHO.split(';').map((_, i) => `Coluna ${i + 1}`));
    expect(semExemplos(acompanhado.estrutura!)).toBe(true);
    expect(await trilha('migracao.ver_importacao', principal)).toBe(1);
  });

  it('mapeamento conferido: obrigatório sem coluna e a mesma coluna em dois campos dão 400 no campo', async () => {
    const d = await detalhe(principal);
    const semNome = await previa(principal, { ...d.mapeamento!, nome: null }).expect(400);
    expect(semNome.body.details).toEqual([{ path: 'mapeamento.nome', message: expect.stringMatching(/obrigatória/) }]);
    const repetida = await previa(principal, { ...d.mapeamento!, nome_social: 1 }).expect(400);
    expect(repetida.body.details).toEqual([{ path: 'mapeamento.nome_social', message: expect.stringMatching(/mesma coluna/) }]);
    expect((await detalhe(principal)).status).toBe('RECEBIDA');
  });

  it('prévia: novos, recusados por motivo (com a linha), duplicados no arquivo, vinculados, possíveis duplicidades; sem gravar nada', async () => {
    const antes = await pacientes();
    const d = await detalhe(principal);
    const p = (await previa(principal, d.mapeamento!).expect(200)).body as DetalheMigracao;
    expect(p.status).toBe('PREVIA');
    expect(p.contagens).toMatchObject({
      linhas: 14,
      novos: 4,
      alterados: 0,
      iguais: 0,
      vinculados: 2,
      recusados: 5,
      duplicadosNoArquivo: 3,
      duplicadosNaBase: 0,
      possiveisDuplicidades: 1,
      comAviso: 1,
      motivosRecusa: { CPF_INVALIDO: 1, SEM_NOME: 1, NASCIMENTO_INVALIDO: 1, CPF_DE_OUTRA_PESSOA: 1, LINHA_EXEMPLO: 1 },
      motivosAviso: { TELEFONE_INVALIDO: 1 },
      criteriosDuplicado: { CODIGO: 1, CPF: 1, NOME_NASCIMENTO_MAE: 1 },
      criteriosVinculo: { CPF: 1, CODIGO: 1 },
    });
    const prev = p.previa!;
    expect(prev.recusados.map((r) => [r.linha, r.motivo, r.campo])).toEqual([
      [4, 'CPF_INVALIDO', 'cpf'],
      [5, 'SEM_NOME', 'nome'],
      [6, 'NASCIMENTO_INVALIDO', 'data_nascimento'],
      [13, 'LINHA_EXEMPLO', 'codigo_legado'],
      [11, 'CPF_DE_OUTRA_PESSOA', 'cpf'],
    ]);
    expect(prev.recusados.find((r) => r.linha === 11)).toMatchObject({ pessoa: { nome: 'José Carlos Pereira' }, mensagem: expect.stringMatching(/José Carlos Pereira, nascida\(o\) em 03\/09\/1975/) });
    expect(prev.recusados.find((r) => r.linha === 6)!.valor).toBe('31/02/1999');
    expect(prev.duplicados.map((x) => [x.linha, x.criterio, x.onde, x.linhaOriginal])).toEqual([
      [7, 'CODIGO', 'ARQUIVO', 2],
      [8, 'CPF', 'ARQUIVO', 2],
      [9, 'NOME_NASCIMENTO_MAE', 'ARQUIVO', 3],
    ]);
    expect(prev.vinculados.map((v) => [v.linha, v.criterio, v.pessoa.nome])).toEqual([
      [10, 'CPF', 'Maria Aparecida da Silva'],
      [12, 'CODIGO', 'Elisa Legado Teste'],
    ]);
    expect(prev.novos.map((n) => n.codigo)).toEqual(['AP-0001', 'AP-0002', 'AP-0013', 'AP-0014']);
    expect(prev.possiveisDuplicidades).toEqual([expect.objectContaining({ linha: 15, codigo: 'AP-0014', onde: 'BASE', pessoa: expect.objectContaining({ nome: 'Antônia Ferreira Lima' }) })]);
    expect(prev.avisos).toEqual([{ linha: 14, codigo: 'AP-0013', motivo: 'TELEFONE_INVALIDO', campo: 'telefone_celular', valor: '9999-0000' }]);
    // Nada gravado: nem cadastro, nem vínculo.
    expect(await pacientes()).toBe(antes);
    expect(await contar('SELECT count(*) AS n FROM legacy_links')).toBe(0);
    // O mapeamento ficou guardado pela instituição.
    const m = (await t.http().get('/api/migracao/entidades/PESSOAS/mapeamento').set(auth(gestora)).expect(200)).body;
    expect(m.mapeamento).toMatchObject({ codigo_legado: 'codigo_legado', nome: 'nome', nis: null });
    // As pendências saem num CSV, com a linha.
    const pend = await t.http().get(`/api/migracao/importacoes/${principal}/pendencias.csv`).set(auth(gestora)).expect(200);
    expect(pend.text).toContain('Recusada;4;AP-0003;CPF inválido;CPF;;');
    expect(pend.text).toContain('Duplicada no arquivo;8;AP-0007;CPF;;;Repete a linha 2 (código AP-0001)');
    expect(pend.text).toContain('Possível duplicidade;15;AP-0014');
  });

  it('aplicação: cria os novos, vincula os que existiam (completa os vazios e o código), grava os vínculos e a trilha', async () => {
    const antes = await pacientes();
    const a = (await aplicar(principal).expect(200)).body as DetalheMigracao;
    expect(a).toMatchObject({ status: 'APLICADA', progresso: { processados: 14, total: 14 }, erro: null, processamento: null, confere: true, ultimaAplicada: true });
    // A recusa decidida contra o banco (o CPF de outra pessoa) é refeita na aplicação e fica no resultado.
    expect(a.resultado).toMatchObject({ linhas: 14, novos: 4, vinculados: 2, recusados: 5, duplicadosNoArquivo: 3, lotes: 1 });
    expect(a.resultado!.recusadosNaAplicacao.map((r) => [r.linha, r.motivo])).toEqual([[11, 'CPF_DE_OUTRA_PESSOA']]);
    expect(a.aplicadoPor).toBe('Íris Campos Gestora');
    expect(await pacientes()).toBe(antes + 4);
    const ana = await porCodigo('AP-0001');
    expect(ana).toMatchObject({ name: 'Ana Teste Migracao', phone: '63999990001', district: 'Centro', city: 'Gurupi', legacy_code: 'AP-0001' });
    const maria = (await db.query('SELECT landline_phone, legacy_code, legacy_source FROM patients WHERE cpf = $1', [CPF_MARIA])).rows[0];
    expect(maria).toEqual({ landline_phone: '6333110009', legacy_code: 'AP-0009', legacy_source: 'ASSESSOR_PUBLICO' });
    expect((await porCodigo('AP-0011')).id).toBe(elisaId);
    // Vínculos: as 6 aceitas e as duas duplicadas com outro código (apontam para o cadastro da primeira).
    const vinculos = (await db.query("SELECT legacy_code, origin, duplicate_of, target_id FROM legacy_links WHERE entity = 'PESSOAS' ORDER BY legacy_code")).rows;
    expect(vinculos.map((v) => [v.legacy_code, v.origin, v.duplicate_of])).toEqual([
      ['AP-0001', 'CRIADO', null],
      ['AP-0002', 'CRIADO', null],
      ['AP-0007', 'DUPLICADO', 'AP-0001'],
      ['AP-0008', 'DUPLICADO', 'AP-0002'],
      ['AP-0009', 'EXISTENTE', null],
      ['AP-0011', 'EXISTENTE', null],
      ['AP-0013', 'CRIADO', null],
      ['AP-0014', 'CRIADO', null],
    ]);
    expect(vinculos.find((v) => v.legacy_code === 'AP-0007')!.target_id).toBe(ana.id);
    // Trilha: o envio, a prévia, a aplicação e cada pessoa criada ou vinculada.
    const acoes = (await db.query("SELECT action, count(*)::int AS n FROM audit_entries WHERE action LIKE 'migracao.%' GROUP BY action ORDER BY action")).rows;
    expect(Object.fromEntries(acoes.map((x) => [x.action, x.n]))).toMatchObject({
      'migracao.receber': 1,
      'migracao.previa': 1,
      'migracao.aplicar': 1,
      'migracao.aplicada': 1,
      'migracao.pessoa.criar': 4,
      'migracao.pessoa.vincular': 2,
    });
    // O arquivo não fica guardado depois de aplicado, nem os exemplos (na resposta e no banco); os cabeçalhos ficam.
    expect(await contar('SELECT count(*) AS n FROM legacy_imports WHERE id = $1 AND file IS NULL', [principal])).toBe(1);
    expect(semExemplos(a.estrutura!)).toBe(true);
    const gravada = await estruturaGravada(principal);
    expect(semExemplos(gravada)).toBe(true);
    expect(gravada.colunas.map((c) => c.cabecalho)).toEqual(CABECALHO.split(';'));

    // A lista e o acompanhamento vêm sem as recusas da aplicação (citam a pessoa da base) e sem trilha; o detalhe as
    // traz e vai para a trilha (ver_previa: tem a prévia).
    const leituras = () => contar("SELECT count(*) AS n FROM audit_entries WHERE action LIKE 'migracao.ver_%'");
    const leiturasAntes = await leituras();
    const naLista = ((await t.http().get('/api/migracao/importacoes').set(auth(gestora)).expect(200)).body as ResumoMigracao[]).find((x) => x.id === principal)!;
    expect(naLista.resultado).toMatchObject({ novos: 4, recusadosNaAplicacao: [] });
    const acompanhado = (await t.http().get(`/api/migracao/importacoes/${principal}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
    expect(acompanhado).toMatchObject({ status: 'APLICADA', previa: null, resultado: { novos: 4, recusadosNaAplicacao: [] } });
    expect(await leituras()).toBe(leiturasAntes);
    const completo = await detalhe(principal);
    expect(completo.resultado!.recusadosNaAplicacao.map((r) => [r.linha, r.motivo])).toEqual([[11, 'CPF_DE_OUTRA_PESSOA']]);
    expect(await trilha('migracao.ver_previa', principal)).toBe(1);
  });

  it('conferência origem × destino: totais e quebras com a diferença explicada pelos recusados e duplicados; CSV', async () => {
    const c = (await detalhe(principal)).conferencia as ConferenciaMigracao;
    expect(c.totais).toMatchObject({ origem: 14, recusados: 5, duplicados: 3, aceitos: 6, unificados: 0, semDestino: 0, destino: 6, diferenca: 8, naoExplicada: 0, confere: true });
    expect(c.totais.pessoasNaBase).toBe(await contar('SELECT count(*) AS n FROM patients WHERE merged_into_id IS NULL'));
    expect(c.quebras.map((q) => q.dimensao)).toEqual(['SEXO', 'FAIXA_ETARIA', 'MUNICIPIO', 'BAIRRO', 'CPF', 'CNS']);
    for (const q of c.quebras) {
      expect(
        q.linhas.reduce((s, l) => s + l.origem, 0),
        q.dimensao,
      ).toBe(14);
      expect(
        q.linhas.reduce((s, l) => s + l.destino, 0),
        q.dimensao,
      ).toBe(6);
      for (const l of q.linhas) expect(l.naoExplicada, `${q.dimensao} ${l.rotulo}`).toBe(0);
    }
    const cpfQ = c.quebras.find((q) => q.dimensao === 'CPF')!;
    expect(cpfQ.linhas.find((l) => l.categoria === 'INVALIDO')).toMatchObject({ origem: 1, recusados: 1, destino: 0 });
    const sexo = c.quebras.find((q) => q.dimensao === 'SEXO')!;
    expect(sexo.linhas.find((l) => l.categoria === 'F')).toMatchObject({ rotulo: 'Feminino', destino: 4 });
    const arquivo = await t.http().get(`/api/migracao/importacoes/${principal}/conferencia.csv`).set(auth(gestora)).expect(200);
    expect(arquivo.headers['content-disposition']).toMatch(/conferencia-pessoas-/);
    expect(arquivo.text).toContain('Linhas no arquivo (origem);14');
    expect(arquivo.text).toContain('Diferença sem explicação;0');
    expect(arquivo.text).toContain('Sexo;Feminino;');
  });

  it('reaplicar o mesmo arquivo não duplica: tudo igual, com aviso de arquivo já aplicado', async () => {
    const antes = await pacientes();
    const vinculosAntes = await contar('SELECT count(*) AS n FROM legacy_links');
    const r = await enviar(csv(LINHAS_BASE), 'pessoas-de-novo.csv').expect(201);
    expect(r.body.avisos.join(' ')).toMatch(/já foi aplicado/);
    expect(r.body.origemMapeamento).toBe('SALVO');
    const p = (await previa(r.body.id, r.body.mapeamento).expect(200)).body as DetalheMigracao;
    expect(p.contagens).toMatchObject({ novos: 0, alterados: 0, iguais: 6, vinculados: 0, recusados: 5, duplicadosNoArquivo: 3 });
    const a = (await aplicar(r.body.id).expect(200)).body as DetalheMigracao;
    expect(a.resultado).toMatchObject({ novos: 0, iguais: 6 });
    expect(a.conferencia!.totais).toMatchObject({ origem: 14, destino: 6, confere: true });
    expect(await pacientes()).toBe(antes);
    expect(await contar('SELECT count(*) AS n FROM legacy_links')).toBe(vinculosAntes);
    expect(await contar("SELECT count(*) AS n FROM legacy_links WHERE last_import_id = $1 AND origin <> 'DUPLICADO'", [r.body.id])).toBe(6);
    // A conferência da importação anterior não pode mais ser refeita (os vínculos agora são da nova).
    await t.http().post(`/api/migracao/importacoes/${principal}/conferencia`).set(auth(gestora)).expect(409);
  });

  it('linha repetida no arquivo com um código que já tem cadastro próprio: o vínculo dela não muda de cadastro', async () => {
    const fabio = await porCodigo('AP-0013');
    const linhas = [LINHAS_BASE[0]!, `AP-0013;Ana Teste Migracao;10/05/1990;F;${cpf(1)};;;;;;;`];
    const a = await importar(csv(linhas), 'repetida-com-vinculo.csv');
    expect(a.resultado).toMatchObject({ iguais: 1, duplicadosNoArquivo: 1, criteriosDuplicado: { CPF: 1 } });
    const v = (await db.query("SELECT target_id, origin FROM legacy_links WHERE legacy_code = 'AP-0013'")).rows[0];
    expect(v).toEqual({ target_id: fabio.id, origin: 'CRIADO' });
  });

  it('registro alterado no legado: só os campos que mudaram lá; o que mudou no OmniSaúde fica; óbito com os efeitos', async () => {
    const ana = await porCodigo('AP-0001');
    const bruno = await porCodigo('AP-0002');
    // Mudança feita no OmniSaúde depois da primeira importação (o e-mail não vem do legado).
    await t.http().patch(`/api/patients/${ana.id}`).set(auth(recepcao)).send({ email: 'ana.teste@example.com' }).expect(200);
    await t.http().post('/api/agenda/lista-espera').set(auth(recepcao)).send({ pacienteId: bruno.id, cbo: '225125' }).expect(201);
    // Um agendamento futuro do Bruno: o óbito que chega pela importação o cancela, com o evento de quem importou.
    const [vaga] = (await t.http().get('/api/agenda/vagas-livres?tipo=PRIMEIRA_CONSULTA&limite=1').set(auth(recepcao)).expect(200)).body as { agenda: { id: string }; inicio: string }[];
    const agendamento = (await t.http().post('/api/agenda/agendamentos').set(auth(recepcao)).send({ agendaId: vaga!.agenda.id, pacienteId: bruno.id, inicio: vaga!.inicio, tipo: 'PRIMEIRA_CONSULTA' }).expect(201)).body;
    const alteradas = LINHAS_BASE.map((l) => `${l};`);
    alteradas[0] = `AP-0001;Ana Teste Migracao;10/05/1990;F;${cpf(1)};;Rosa Teste;(63) 99999-0101;;Setor Sul;Gurupi;TO;`;
    alteradas[1] = `AP-0002;Bruno Teste Migracao;20/06/1985;M;;${cns(2)};Clara Teste;;;Setor Central;Gurupi;TO;01/12/2025`;
    const antes = await pacientes();
    const a = await importar(csv(alteradas, `${CABECALHO};data_obito`), 'pessoas-alteradas.csv');
    expect(a.resultado).toMatchObject({ novos: 0, alterados: 2, iguais: 4, recusados: 5 });
    expect(await pacientes()).toBe(antes);
    expect(await porCodigo('AP-0001')).toMatchObject({ phone: '63999990101', district: 'Setor Sul', email: 'ana.teste@example.com' });
    const b = await porCodigo('AP-0002');
    expect(b.deceased_at.toISOString().slice(0, 10)).toBe('2025-12-01');
    expect(b.deceased_source).toBe('OUTRA');
    expect((await db.query('SELECT status FROM waitlist_entries WHERE patient_id = $1', [bruno.id])).rows).toEqual([{ status: 'DESISTIU' }]);
    const cancelado = (await t.http().get(`/api/agenda/agendamentos/${agendamento.id}`).set(auth(recepcao)).expect(200)).body;
    expect(cancelado).toMatchObject({ situacao: 'CANCELADO', canalCancelamento: 'SISTEMA', motivoCancelamento: 'Óbito registrado no cadastro', canceladoPor: { id: expect.any(String) } });
    expect(cancelado.eventos.at(-1)).toMatchObject({ tipo: 'CANCELADO', canal: 'SISTEMA', motivo: 'Óbito registrado no cadastro', papel: 'GESTOR', dados: { obito: true } });
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.pessoa.atualizar'")).toBe(2);
  });

  it('a prévia mostra o que vai mudar (antes e depois) e os documentos aparecem escondidos', async () => {
    const linhas = [`AP-0001;Ana Teste Migracao;10/05/1990;F;${cpf(1)};;Rosa Teste;(63) 99999-0202;;Setor Sul;Gurupi;TO`];
    const p = await importar(csv(linhas), 'so-ana.csv', { aplicar: false });
    expect(p.contagens).toMatchObject({ alterados: 1 });
    expect(p.previa!.alterados[0]).toMatchObject({ linha: 2, codigo: 'AP-0001', campos: [{ campo: 'telefone_celular', rotulo: 'Celular', antes: '(63) 99999-0101', depois: '(63) 99999-0202' }] });
    // Com a prévia, a leitura vai para a trilha como ver_previa.
    expect((await detalhe(p.id)).estrutura!.colunas[4]!.exemplos).toEqual([oculto(cpf(1))]);
    expect([await trilha('migracao.ver_previa', p.id), await trilha('migracao.ver_importacao', p.id)]).toEqual([1, 0]);
    const d = await t.http().post(`/api/migracao/importacoes/${p.id}/descartar`).set(auth(gestora)).expect(200);
    expect(d.body).toMatchObject({ status: 'DESCARTADA', descartadoPor: 'Íris Campos Gestora', previa: null });
    // Descartada: os exemplos vão com o arquivo e a prévia; a leitura dela vai para a trilha como ver_importacao.
    expect(semExemplos((d.body as DetalheMigracao).estrutura!)).toBe(true);
    expect(semExemplos(await estruturaGravada(p.id))).toBe(true);
    expect((await detalhe(p.id)).status).toBe('DESCARTADA');
    expect([await trilha('migracao.ver_previa', p.id), await trilha('migracao.ver_importacao', p.id)]).toEqual([1, 1]);
    await previa(p.id, p.mapeamento!).expect(409);
    await aplicar(p.id).expect(409);
  });

  it('aplicação interrompida no meio continua do ponto em que parou, sem duplicar', async () => {
    const linhas = Array.from({ length: 10 }, (_, i) => `RT-${i + 1};Pessoa Retomada ${String.fromCharCode(65 + i)} Teste;0${(i % 9) + 1}/01/2001;${i % 2 ? 'M' : 'F'};${cpf(100 + i)};;;;;Centro;Gurupi;TO`);
    const p = await importar(csv(linhas), 'retomada.csv', { aplicar: false });
    MigracaoService.loteAplicacao = 3;
    MigracaoService.ganchoDeTeste = async (etapa, _id, lote) => {
      if (etapa === 'APLICANDO' && lote === 2) throw new Error('queda simulada do servidor');
    };
    const antes = await pacientes();
    await aplicar(p.id).expect(500);
    const parada = await detalhe(p.id);
    expect(parada).toMatchObject({ status: 'APLICANDO', processamento: null, progresso: { processados: 6, total: 10 }, erro: { codigo: 'ERRO_INTERNO' } });
    expect(parada.resultado).toMatchObject({ novos: 6, lotes: 2 });
    expect(await pacientes()).toBe(antes + 6);
    // Outra importação de pessoas não aplica enquanto esta não termina.
    const outra = await importar(csv([`RT-99;Outra Retomada Teste;01/01/2001;F;;;;;;;;`]), 'outra.csv', { aplicar: false });
    expect((await aplicar(outra.id).expect(409)).body.code).toBe('MIGRACAO_OCUPADA');
    MigracaoService.ganchoDeTeste = null;
    const fim = (await aplicar(p.id).expect(200)).body as DetalheMigracao;
    expect(fim).toMatchObject({ status: 'APLICADA', progresso: { processados: 10, total: 10 }, erro: null });
    expect(fim.resultado).toMatchObject({ linhas: 10, novos: 10, lotes: 4 });
    expect(fim.conferencia!.totais).toMatchObject({ origem: 10, destino: 10, confere: true });
    expect(await pacientes()).toBe(antes + 10);
    expect(await contar("SELECT count(*) AS n FROM patients WHERE legacy_code LIKE 'RT-%'")).toBe(10);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.retomar' AND entity_id = $1", [p.id])).toBe(1);
    await t.http().post(`/api/migracao/importacoes/${outra.id}/descartar`).set(auth(gestora)).expect(200);
  });

  it('conferência refeita depois da unificação: os cadastros unificados não contam como pessoas', async () => {
    const lista = (await t.http().get('/api/migracao/importacoes').set(auth(gestora)).expect(200)).body as ResumoMigracao[];
    const retomada = lista.find((i) => i.arquivo === 'retomada.csv')!;
    const a = await porCodigo('RT-1');
    const b = await porCodigo('RT-2');
    await t.http().post(`/api/patients/${a.id}/merge`).set(auth(gestora)).send({ duplicateId: b.id }).expect(201);
    const c = (await t.http().post(`/api/migracao/importacoes/${retomada.id}/conferencia`).set(auth(gestora)).expect(200)).body as ConferenciaMigracao;
    expect(c.totais).toMatchObject({ origem: 10, aceitos: 10, unificados: 1, destino: 9, diferenca: 1, naoExplicada: 0, confere: true });
    expect(c.totais.pessoasNaBase).toBe(await contar('SELECT count(*) AS n FROM patients WHERE merged_into_id IS NULL'));
    for (const q of c.quebras) for (const l of q.linhas) expect(l.naoExplicada, `${q.dimensao} ${l.rotulo}`).toBe(0);
    // Reaplicar depois da unificação: o vínculo segue até o cadastro que ficou, sem recriar o unificado.
    const antes = await pacientes();
    const linhas = Array.from({ length: 10 }, (_, i) => `RT-${i + 1};Pessoa Retomada ${String.fromCharCode(65 + i)} Teste;0${(i % 9) + 1}/01/2001;${i % 2 ? 'M' : 'F'};${cpf(100 + i)};;;;;Centro;Gurupi;TO`);
    const de = await importar(csv(linhas), 'retomada-de-novo.csv');
    expect(await pacientes()).toBe(antes);
    expect(de.conferencia!.totais).toMatchObject({ origem: 10, destino: 9, unificados: 1, confere: true });
  });

  it('planilha XLSX com cabeçalhos do legado (sinônimos) e célula de data; CSV em Latin-1 com vírgula', async () => {
    const ss = ['Cód. Paciente', 'Nome do Paciente', 'Data Nasc', 'Sexo', 'Cartão SUS', 'X-1', 'Gisele Planilha Teste', 'FEMININO'];
    const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1">${[0, 1, 2, 3, 4].map((i) => `<c r="${'ABCDE'[i]}1" t="s"><v>${i}</v></c>`).join('')}</row>
<row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2" t="s"><v>6</v></c><c r="C2" s="1"><v>32874</v></c><c r="D2" t="s"><v>7</v></c><c r="E2"><v>${cns(50)}</v></c></row>
</sheetData></worksheet>`;
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="Pacientes" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8(`<sst>${ss.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`),
      'xl/styles.xml': strToU8('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    });
    const r = await enviar(xlsx, 'pacientes.xlsx').expect(201);
    expect(r.body.estrutura).toMatchObject({ formato: 'XLSX', planilha: 'Pacientes', codificacao: null });
    expect(r.body.mapeamento).toMatchObject({ codigo_legado: 0, nome: 1, data_nascimento: 2, sexo: 3, cns: 4 });
    expect((await previa(r.body.id, r.body.mapeamento).expect(200)).body.contagens).toMatchObject({ novos: 1, recusados: 0 });
    expect((await aplicar(r.body.id).expect(200)).body.status).toBe('APLICADA');
    expect((await db.query("SELECT name, birth_date::text AS nascimento, sex, cns FROM patients WHERE legacy_code = 'X-1'")).rows[0]).toEqual({
      name: 'Gisele Planilha Teste',
      nascimento: '1990-01-01',
      sex: 'F',
      cns: cns(50),
    });

    const latin1 = Uint8Array.from([...`codigo_legado,nome,data_nascimento,sexo,bairro\nL-1,João Conceição Teste,1980-05-05,M,São José\n`].map((ch) => ch.charCodeAt(0)));
    const l = await enviar(latin1, 'latin1.csv').expect(201);
    expect(l.body.estrutura).toMatchObject({ codificacao: 'LATIN1', separador: ',' });
    expect((await previa(l.body.id, l.body.mapeamento).expect(200)).body.contagens).toMatchObject({ novos: 1 });
    await aplicar(l.body.id).expect(200);
    expect(await porCodigo('L-1')).toMatchObject({ name: 'João Conceição Teste', district: 'São José' });
  });

  it('em segundo plano: a prévia e a aplicação respondem 202 e a tela acompanha até o fim', async () => {
    MigracaoService.esperaMs = 0;
    const r = await enviar(csv([`BG-1;Helena Fundo Teste;02/02/1992;F;;;;;;;;`, `BG-2;Igor Fundo Teste;03/03/1993;M;;;;;;;;`]), 'fundo.csv').expect(201);
    const p = await previa(r.body.id, r.body.mapeamento).expect(202);
    expect(p.body).toEqual({ id: r.body.id, status: 'PROCESSANDO', emSegundoPlano: true });
    const pronta = await acompanhar(r.body.id, (d) => d.status === 'PREVIA');
    expect(pronta.contagens).toMatchObject({ novos: 2 });
    expect(pronta.previa).toBeNull();
    expect(pronta.estrutura!.colunas[1]!.cabecalho).toBe('Coluna 2');
    expect(semExemplos(pronta.estrutura!)).toBe(true);
    expect(semExemplos(await estruturaGravada(r.body.id))).toBe(false);
    const a = await aplicar(r.body.id).expect(202);
    expect(a.body).toMatchObject({ status: 'APLICANDO', emSegundoPlano: true });
    const fim = await acompanhar(r.body.id, (d) => d.status === 'APLICADA');
    expect(fim.resultado).toMatchObject({ novos: 2, recusadosNaAplicacao: [] });
    expect(fim.conferencia!.totais.confere).toBe(true);
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action LIKE 'migracao.ver_%' AND entity_id = $1", [r.body.id])).toBe(0);
  });

  it('a tarefa periódica expira a importação recebida ou com a prévia parada há mais de 7 dias, sem ninguém abrir a tela', async () => {
    const recebida = (await enviar(csv([`EX-1;Expira Recebida Teste;01/01/1991;F;${cpf(301)};;;;;;;`]), 'expira-recebida.csv').expect(201)).body as DetalheMigracao;
    const comPrevia = await importar(csv([`EX-2;Expira Previa Teste;02/02/1992;M;${cpf(302)};;;;;;;`]), 'expira-previa.csv', { aplicar: false });
    const nova = (await enviar(csv([`EX-3;Fica Recebida Teste;03/03/1993;F;${cpf(303)};;;;;;;`]), 'fica-recebida.csv').expect(201)).body as DetalheMigracao;
    // Paradas há 8 dias (desde o envio, sem prévia, e desde a última prévia); depois disso ninguém abre a tela.
    await db.query("UPDATE legacy_imports SET created_at = created_at - interval '8 days' WHERE id = $1", [recebida.id]);
    await db.query("UPDATE legacy_imports SET created_at = created_at - interval '9 days', previewed_at = previewed_at - interval '8 days' WHERE id = $1", [comPrevia.id]);
    // A importação aplicada antes de os exemplos irem com o arquivo (antes da entrega 7) ainda os tem no banco.
    const exemplosAntigos = (id: string) => db.query(`UPDATE legacy_imports SET structure = jsonb_set(structure, '{colunas,1,exemplos}', '["Pessoa Antiga Teste", "Outra Antiga Teste"]'::jsonb) WHERE id = $1`, [id]);
    await exemplosAntigos(principal);
    const r = await t.http().post('/api/jobs/tick?tasks=migracao').set('x-omni-jobs', JOBS_SECRET).expect(200);
    expect(r.body.migracao[t.slug]).toMatchObject({ expiradas: 2, exemplosAntigos: 1 });
    // A tarefa apaga esses exemplos (o fim da finalidade já passou); os cabeçalhos ficam.
    const aplicadaAntes = await estruturaGravada(principal);
    expect(semExemplos(aplicadaAntes)).toBe(true);
    expect(aplicadaAntes.colunas.map((c) => c.cabecalho)).toEqual(CABECALHO.split(';'));
    const estado = async (id: string) =>
      (await db.query('SELECT status::text AS status, file IS NULL AS sem_arquivo, preview IS NULL AS sem_previa, discarded_at IS NOT NULL AS descartada, discarded_by FROM legacy_imports WHERE id = $1', [id])).rows[0];
    for (const id of [recebida.id, comPrevia.id]) {
      expect(await estado(id)).toEqual({ status: 'DESCARTADA', sem_arquivo: true, sem_previa: true, descartada: true, discarded_by: null });
      const e = await estruturaGravada(id);
      expect(semExemplos(e)).toBe(true);
      expect(e.colunas[1]!.cabecalho).toBe('nome');
    }
    expect(await estado(nova.id)).toEqual({ status: 'RECEBIDA', sem_arquivo: false, sem_previa: true, descartada: false, discarded_by: null });
    expect((await estruturaGravada(nova.id)).colunas[4]!.exemplos).toEqual([oculto(cpf(303))]);
    // A tela mostra a expirada como expirada (sem quem descartou).
    expect(await detalhe(recebida.id)).toMatchObject({ status: 'DESCARTADA', expirada: true, descartadoPor: null });
    // A leitura do detalhe também apaga, antes de mostrar, os exemplos que ficaram na importação terminada.
    await exemplosAntigos(recebida.id);
    expect(semExemplos((await detalhe(recebida.id)).estrutura!)).toBe(true);
    expect(semExemplos(await estruturaGravada(recebida.id))).toBe(true);
    await t.http().post(`/api/migracao/importacoes/${nova.id}/descartar`).set(auth(gestora)).expect(200);
  });

  it('arquivo que não dá para ler é recusado com o motivo, sem criar importação', async () => {
    const n = await contar('SELECT count(*) AS n FROM legacy_imports');
    const r = await enviar(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]), 'antigo.xls').expect(422);
    expect(r.body).toMatchObject({ code: 'ARQUIVO_RECUSADO', message: expect.stringMatching(/\.xls/) });
    await enviar(Buffer.alloc(0), 'vazio.csv').expect(400);
    await t.http().post('/api/migracao/importacoes?entidade=PESSOAS&nome=x.csv').set(auth(gestora)).send({ a: 1 }).expect(415);
    expect(await contar('SELECT count(*) AS n FROM legacy_imports')).toBe(n);
  });

  // Por último: a prévia deste arquivo troca o mapeamento guardado das pessoas.
  it('arquivo sem linha de cabeçalho: o CPF e o CNS da primeira linha saem escondidos no cabeçalho e no mapeamento guardado; o gravado antes, na leitura', async () => {
    // A primeira linha faz as vezes do cabeçalho; o CPF e o CNS dela vêm como o número exportado em decimal (".0").
    const linhas = [`HL-1;Lara Sem Cabecalho Teste;04/04/1994;F;${cpf(401)}.0;${cns(401)}.0`, `HL-2;Mauro Sem Cabecalho Teste;05/05/1995;M;${cpf(402)};`];
    const r = await enviar(Buffer.from(`${linhas.join('\r\n')}\r\n`, 'utf8'), 'sem-cabecalho.csv').expect(201);
    const d = r.body as DetalheMigracao;
    const cabecalhos = ['HL-1', 'Lara Sem Cabecalho Teste', '04/04/1994', 'F', `${oculto(cpf(401))}.0`, `${oculto(cns(401))}.0`];
    expect(d.estrutura!.colunas.map((c) => c.cabecalho)).toEqual(cabecalhos);
    expect(d.estrutura!.colunas[4]!.exemplos).toEqual([oculto(cpf(402))]);
    // O acompanhamento não traz a primeira pessoa (os cabeçalhos viram "Coluna N") e não vai para a trilha.
    const leituras = () => contar("SELECT count(*) AS n FROM audit_entries WHERE action LIKE 'migracao.ver_%' AND entity_id = $1", [d.id]);
    const acompanhado = (await t.http().get(`/api/migracao/importacoes/${d.id}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
    expect(acompanhado.estrutura!.colunas.map((c) => c.cabecalho)).toEqual(cabecalhos.map((_, i) => `Coluna ${i + 1}`));
    expect(JSON.stringify(acompanhado)).not.toContain('Lara Sem Cabecalho Teste');
    expect(await leituras()).toBe(0);
    const mapeamento = { ...Object.fromEntries(Object.keys(d.mapeamento!).map((k) => [k, null])), codigo_legado: 0, nome: 1, data_nascimento: 2, sexo: 3, cpf: 4, cns: 5 };
    expect((await previa(d.id, mapeamento).expect(200)).body.contagens).toMatchObject({ linhas: 1, novos: 1 });
    // O mapeamento guardado pela instituição (para os próximos arquivos) fica com o cabeçalho escondido.
    const salvo = (await db.query("SELECT headers, mapping FROM legacy_import_mappings WHERE entity = 'PESSOAS' AND source = 'ASSESSOR_PUBLICO'")).rows[0];
    expect(salvo.headers).toEqual(cabecalhos);
    expect(salvo.mapping).toMatchObject({ codigo_legado: 'hl_1', nome: 'lara_sem_cabecalho_teste', cpf: `${cpf(401).slice(-2)}_0`, cns: `${cns(401).slice(-2)}_0` });
    for (const doc of [cpf(401), cns(401)]) expect(JSON.stringify(salvo)).not.toContain(doc);

    // Gravados antes da máscara (o banco ainda os tem): a leitura do detalhe e a do mapeamento guardado os escondem,
    // também a célula que juntava a data e o CPF com a máscara (normalizada: "10_05_1990_840_000_006_40").
    const antigo = formatCpf(cpf(403));
    const misto = normalizarCabecalho(`10/05/1990 ${formatCpf(cpf(405))}`);
    await db.query(
      `UPDATE legacy_import_mappings SET headers = jsonb_set(headers, '{4}', to_jsonb($1::text)), mapping = jsonb_set(jsonb_set(mapping, '{cpf}', to_jsonb($2::text)), '{cns}', to_jsonb($3::text))
        WHERE entity = 'PESSOAS' AND source = 'ASSESSOR_PUBLICO'`,
      [antigo, normalizarCabecalho(antigo), misto],
    );
    await db.query(`UPDATE legacy_imports SET structure = jsonb_set(jsonb_set(structure, '{colunas,4,cabecalho}', to_jsonb($1::text)), '{colunas,4,exemplos}', jsonb_build_array($2::text)) WHERE id = $3`, [
      antigo,
      cpf(404),
      d.id,
    ]);
    const lido = await detalhe(d.id);
    expect(lido.estrutura!.colunas[4]).toMatchObject({ cabecalho: oculto(cpf(403)), exemplos: [oculto(cpf(404))] });
    const leiturasDoMapeamento = () => contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.ver_mapeamento' AND entity_id = 'PESSOAS:ASSESSOR_PUBLICO'");
    const antes = await leiturasDoMapeamento();
    const m = (await t.http().get('/api/migracao/entidades/PESSOAS/mapeamento').set(auth(gestora)).expect(200)).body;
    expect(m.cabecalhos).toEqual([...cabecalhos.slice(0, 4), oculto(cpf(403)), cabecalhos[5]]);
    expect(m.mapeamento).toMatchObject({ nome: 'lara_sem_cabecalho_teste', cpf: cpf(403).slice(-2), cns: `10_05_1990_${cpf(405).slice(-2)}` });
    for (const x of [antigo, normalizarCabecalho(antigo), misto, normalizarCabecalho(formatCpf(cpf(405))), cpf(403), cpf(404), cpf(405)]) expect(JSON.stringify([lido, m])).not.toContain(x);
    // A leitura do mapeamento guardado vai para a trilha (no arquivo sem cabeçalho, ele traz a primeira pessoa).
    expect(await leiturasDoMapeamento()).toBe(antes + 1);
    const [entrada] = (await db.query("SELECT payload_hash FROM audit_entries WHERE action = 'migracao.ver_mapeamento' ORDER BY seq DESC LIMIT 1")).rows;
    expect(payloadMatches({ entidade: 'PESSOAS', sistema: 'ASSESSOR_PUBLICO', cabecalhos: 6 }, entrada.payload_hash)).toBe(true);
    await t.http().post(`/api/migracao/importacoes/${d.id}/descartar`).set(auth(gestora)).expect(200);
  });
});
