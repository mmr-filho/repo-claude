import { completeCpf, type ConferenciaMigracao, type DetalheMigracao } from '@omnisaude/shared';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MigracaoService } from '../src/modules/migracao/migracao.service';
import { pgAvailable, startTestApp, TEST_PG, type TestApp } from './harness';

const enabled = await pgAvailable();

/*
 * Fase 1, entrega 1 (migração do legado), rodada de correção: a identidade da pessoa entre importações. O cadastro
 * duplicado no legado (outro código da mesma pessoa) que a exportação repete; o código que ficou num cadastro unificado
 * no OmniSaúde; o vínculo DUPLICADO, que não decide a atualização do cadastro da pessoa; e a saída para a aplicação que
 * parou com um erro que se repete. Dados sintéticos: CPF com dígitos calculados, nomes inventados.
 */

const cpf = (n: number) => completeCpf(String(876_000_000 + n));
const CABECALHO = 'codigo_legado;nome;data_nascimento;sexo;cpf;nome_mae;situacao;motivo_inativacao';
const csv = (linhas: string[]) => Buffer.from(`﻿${[CABECALHO, ...linhas].join('\r\n')}\r\n`, 'utf8');

describe.runIf(enabled)('migração do legado: identidade entre importações', () => {
  let t: TestApp;
  let gestora: string;
  let recepcao: string;
  let db: Client;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const lotePadrao = MigracaoService.loteAplicacao;
  const esperaPadrao = MigracaoService.esperaMs;

  beforeAll(async () => {
    t = await startTestApp('migracaoidentidade');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    const url = new URL(TEST_PG);
    db = new Client({ connectionString: `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/tenant_db_${t.slug.replace(/-/g, '_')}` });
    await db.connect();
  });
  afterEach(() => {
    MigracaoService.loteAplicacao = lotePadrao;
    MigracaoService.esperaMs = esperaPadrao;
    MigracaoService.ganchoDeTeste = null;
  });
  afterAll(async () => {
    await MigracaoService.aguardarTrabalhos();
    await db?.end();
    await t?.close();
  });

  const enviar = (conteudo: Buffer, nome: string, sistema = 'ASSESSOR_PUBLICO') =>
    t
      .http()
      .post(`/api/migracao/importacoes?entidade=PESSOAS&sistema=${sistema}&nome=${encodeURIComponent(nome)}`)
      .set(auth(gestora))
      .set('content-type', 'application/octet-stream')
      .send(conteudo);
  const detalhe = async (id: string) => (await t.http().get(`/api/migracao/importacoes/${id}?acompanhar=1`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
  const previa = async (id: string, mapeamento: unknown) => (await t.http().post(`/api/migracao/importacoes/${id}/previa`).set(auth(gestora)).send({ mapeamento }).expect(200)).body as DetalheMigracao;
  const aplicar = (id: string) => t.http().post(`/api/migracao/importacoes/${id}/aplicar`).set(auth(gestora));
  /** Envio, prévia e aplicação, conferindo que a aplicação termina (200, APLICADA). */
  const importar = async (conteudo: Buffer, nome: string, sistema?: string) => {
    const r = await enviar(conteudo, nome, sistema).expect(201);
    const p = await previa(r.body.id, r.body.mapeamento);
    const a = await aplicar(r.body.id);
    const d = await detalhe(r.body.id);
    expect({ aplicar: a.status, status: d.status, erro: d.erro }).toEqual({ aplicar: 200, status: 'APLICADA', erro: null });
    return { previa: p, aplicada: a.body as DetalheMigracao };
  };
  const contar = async (sql: string, params: unknown[] = []) => Number((await db.query(sql, params)).rows[0].n);
  const cadastro = async (codigo: string) =>
    (await db.query('SELECT id::text AS id, cpf, status::text AS status, status_reason, birth_date::text AS nascimento FROM patients WHERE legacy_code = $1', [codigo])).rows[0] as
      | { id: string; cpf: string | null; status: string; status_reason: string | null; nascimento: string }
      | undefined;
  const vinculo = async (codigo: string) =>
    (await db.query('SELECT target_id::text AS destino, origin, duplicate_of FROM legacy_links WHERE legacy_code = $1', [codigo])).rows[0] as { destino: string; origin: string; duplicate_of: string | null } | undefined;

  it('o cadastro duplicado no legado que a exportação repete: a segunda vez é "mesmo código", e a aplicação termina', async () => {
    const linhas = [
      `ID-100;Rita Identidade Duplo;11/04/1975;F;${cpf(1)};Ana Mae Identidade;;`, // 2 nova
      `ID-200;Rita Identidade Duplo;11/04/1975;F;${cpf(1)};Ana Mae Identidade;;`, // 3 o mesmo CPF e nome da linha 2 (outro código da mesma pessoa)
      `ID-200;Rita Identidade Duplo;11/04/1975;F;${cpf(1)};Ana Mae Identidade;;`, // 4 a linha 3 repetida pela exportação
      `ID-300;Sonia Identidade Outra;02/02/1982;F;${cpf(2)};;;`, // 5 nova
    ];
    const { previa: p, aplicada } = await importar(csv(linhas), 'duplicado-repetido.csv');
    expect(p.contagens).toMatchObject({ linhas: 4, novos: 2, duplicadosNoArquivo: 2, criteriosDuplicado: { CPF: 1, CODIGO: 1 }, recusados: 0 });
    expect(p.previa!.duplicados.map((d) => [d.linha, d.criterio, d.linhaOriginal, d.codigoOriginal])).toEqual([
      [3, 'CPF', 2, 'ID-100'],
      [4, 'CODIGO', 3, 'ID-200'],
    ]);
    expect(aplicada.resultado).toMatchObject({ novos: 2, duplicadosNoArquivo: 2 });
    expect(aplicada.conferencia!.totais).toMatchObject({ origem: 4, destino: 2, confere: true });
    const rita = await cadastro('ID-100');
    expect(await vinculo('ID-200')).toEqual({ destino: rita!.id, origin: 'DUPLICADO', duplicate_of: 'ID-100' });
    expect(await contar("SELECT count(*) AS n FROM patients WHERE legacy_code LIKE 'ID-%'")).toBe(2);
  });

  it('o código duplicado que volta com outro CPF, no mesmo lote ou no seguinte: a aplicação faz o que a prévia mostrou', async () => {
    const linhas = (p: string) => {
      const [nome, nascimento, n] = p === 'IV' ? ['Vera Identidade Volta', '09/09/1969', 11] : ['Vilma Identidade Lote', '10/10/1968', 21];
      return [
        `${p}-1;${nome};${nascimento};F;${cpf(n)};Ines Mae Identidade;;`, // 2 nova
        `${p}-2;${nome};${nascimento};F;${cpf(n)};;;`, // 3 duplicada da linha 2 (mesmo CPF e nome)
        `${p}-2;${nome};${nascimento};F;${cpf(n + 1)};;;`, // 4 o mesmo código de novo, com outro CPF
      ];
    };
    for (const [prefixo, lote] of [
      ['IV', 250],
      ['IW', 2],
    ] as const) {
      MigracaoService.loteAplicacao = lote; // 2: a linha 4 cai no lote seguinte (o mesmo que linhas a mais de 250 de distância)
      const { previa: p, aplicada } = await importar(csv(linhas(prefixo)), `volta-${prefixo}.csv`);
      const visto = {
        previa: { novos: p.contagens!.novos, alterados: p.contagens!.alterados, duplicados: p.contagens!.duplicadosNoArquivo },
        aplicada: { novos: aplicada.resultado!.novos, alterados: aplicada.resultado!.alterados, duplicados: aplicada.resultado!.duplicadosNoArquivo },
      };
      expect(visto, prefixo).toEqual({ previa: { novos: 1, alterados: 0, duplicados: 2 }, aplicada: { novos: 1, alterados: 0, duplicados: 2 } });
      const vera = await cadastro(`${prefixo}-1`);
      expect(vera!.cpf).toBe(cpf(prefixo === 'IV' ? 11 : 21));
      expect(await vinculo(`${prefixo}-2`)).toMatchObject({ destino: vera!.id, origin: 'DUPLICADO' });
    }
  });

  it('o código do legado que ficou num cadastro unificado segue até o cadastro que ficou, na prévia e na aplicação', async () => {
    // A recepção cadastrou a mesma pessoa duas vezes, cada uma com o código do sistema anterior; a gestão unificou. O
    // código do que saiu fica no cadastro unificado (o que ficou já tinha o seu).
    const fica = (await t.http().post('/api/patients').set(auth(recepcao)).send({ name: 'Joana Identidade Fica', birthDate: '1970-07-07', sex: 'F', legacyCode: 'IU-1' }).expect(201)).body;
    const sai = (await t.http().post('/api/patients').set(auth(recepcao)).send({ name: 'Joana Identidade Sai', birthDate: '1970-07-07', sex: 'F', legacyCode: 'IU-2' }).expect(201)).body;
    await t.http().post(`/api/patients/${fica.id}/merge`).set(auth(gestora)).send({ duplicateId: sai.id }).expect(201);
    const antes = await contar('SELECT count(*) AS n FROM patients');
    const { previa: p, aplicada } = await importar(csv(['IU-1;Joana Identidade Fica;07/07/1970;F;;;;', 'IU-2;Joana Identidade Sai;07/07/1970;F;;;;']), 'unificado.csv');
    expect(p.contagens).toMatchObject({ novos: 0, vinculados: 1, duplicadosNaBase: 1 });
    expect(p.previa!.duplicados).toEqual([{ linha: 3, codigo: 'IU-2', criterio: 'CODIGO', onde: 'BASE', linhaOriginal: null, codigoOriginal: 'IU-1' }]);
    expect(aplicada.resultado).toMatchObject({ novos: 0, vinculados: 1, duplicadosNaBase: 1 });
    expect(await contar('SELECT count(*) AS n FROM patients')).toBe(antes);
    expect(await vinculo('IU-2')).toEqual({ destino: fica.id, origin: 'DUPLICADO', duplicate_of: 'IU-1' });

    // Um código só, digitado no cadastro que saiu, unificado num cadastro que a importação criou.
    await importar(csv(['IY-1;Clara Identidade Sequeira;08/08/1971;F;;;;']), 'unificado-2a.csv');
    const criado = (await cadastro('IY-1'))!;
    const outro = (await t.http().post('/api/patients').set(auth(recepcao)).send({ name: 'Clara Identidade Siqueira', birthDate: '1971-08-08', sex: 'F', legacyCode: 'IX-2' }).expect(201)).body;
    await t.http().post(`/api/patients/${criado.id}/merge`).set(auth(gestora)).send({ duplicateId: outro.id }).expect(201);
    const antes2 = await contar('SELECT count(*) AS n FROM patients');
    const r = await importar(csv(['IY-1;Clara Identidade Sequeira;08/08/1971;F;;;;', 'IX-2;Clara Identidade Siqueira;08/08/1971;F;;;;']), 'unificado-2b.csv');
    expect(r.previa.contagens).toMatchObject({ novos: 0, iguais: 1, duplicadosNaBase: 1 });
    expect(await contar('SELECT count(*) AS n FROM patients')).toBe(antes2);
    expect(await vinculo('IX-2')).toEqual({ destino: criado.id, origin: 'DUPLICADO', duplicate_of: 'IY-1' });
  });

  it('o vínculo DUPLICADO não atualiza o cadastro da pessoa: o legado limpa o cadastro duplicado (tira o CPF e inativa)', async () => {
    await importar(csv([`IC-1;Clara Identidade Unica;05/05/1980;F;${cpf(31)};Marta Mae Identidade;ATIVO;`, `IC-2;Clara Identidade Unica;05/05/1980;F;${cpf(31)};;ATIVO;`]), 'limpeza-1.csv');
    const clara = (await cadastro('IC-1'))!;
    expect(await vinculo('IC-2')).toMatchObject({ destino: clara.id, origin: 'DUPLICADO' });
    const antes = await contar('SELECT count(*) AS n FROM patients');
    const { previa: p } = await importar(
      csv([`IC-1;Clara Identidade Unica;05/05/1980;F;${cpf(31)};Marta Mae Identidade;ATIVO;`, `IC-2;Clara Identidade Unica;05/05/1980;F;;;INATIVO;Cadastro duplicado`]),
      'limpeza-2.csv',
    );
    // A linha do duplicado continua duplicada (mesmo nome e nascimento do cadastro a que já estava ligada): nada muda no cadastro.
    expect(p.contagens).toMatchObject({ alterados: 0, iguais: 1, novos: 0, duplicadosNaBase: 1, criteriosDuplicado: { DUPLICADO_ANTES: 1 } });
    expect(p.previa!.duplicados).toEqual([{ linha: 3, codigo: 'IC-2', criterio: 'DUPLICADO_ANTES', onde: 'BASE', linhaOriginal: null, codigoOriginal: 'IC-1' }]);
    expect(await cadastro('IC-1')).toMatchObject({ cpf: cpf(31), status: 'ATIVO', status_reason: null });
    expect(await vinculo('IC-2')).toMatchObject({ destino: clara.id, origin: 'DUPLICADO', duplicate_of: 'IC-1' });
    expect(await contar('SELECT count(*) AS n FROM patients')).toBe(antes);

    // Só inativado (com o CPF), e a exportação traz o duplicado antes da pessoa: continua duplicado, nada muda.
    const { previa: p2, aplicada } = await importar(
      csv([`IC-2;Clara Identidade Unica;05/05/1980;F;${cpf(31)};;INATIVO;Cadastro duplicado`, `IC-1;Clara Identidade Unica;05/05/1980;F;${cpf(31)};Marta Mae Identidade;ATIVO;`]),
      'limpeza-3.csv',
    );
    expect(p2.contagens).toMatchObject({ alterados: 0, novos: 0, duplicadosNaBase: 1, duplicadosNoArquivo: 1 });
    expect(aplicada.conferencia!.totais).toMatchObject({ confere: true, naoExplicada: 0 });
    expect(await cadastro('IC-1')).toMatchObject({ cpf: cpf(31), status: 'ATIVO', status_reason: null });
    expect(await vinculo('IC-2')).toMatchObject({ destino: clara.id, origin: 'DUPLICADO' });
  });

  it('o homônimo com o CPF da outra pessoa digitado por engano: corrigido no legado, ganha o próprio cadastro', async () => {
    await importar(csv([`IT-1;Maria Identidade Homonima;10/10/1960;F;${cpf(41)};Lucia Mae Identidade;;`, `IT-2;Maria Identidade Homonima;03/03/1991;F;${cpf(41)};;;`]), 'homonima-1.csv');
    const maria = (await cadastro('IT-1'))!;
    expect(await vinculo('IT-2')).toMatchObject({ destino: maria.id, origin: 'DUPLICADO' });
    const { previa: p } = await importar(csv([`IT-1;Maria Identidade Homonima;10/10/1960;F;${cpf(41)};Lucia Mae Identidade;;`, `IT-2;Maria Identidade Homonima;03/03/1991;F;${cpf(42)};;;`]), 'homonima-2.csv');
    expect(p.contagens).toMatchObject({ alterados: 0, novos: 1, iguais: 1 });
    expect(await cadastro('IT-1')).toMatchObject({ cpf: cpf(41), nascimento: '1960-10-10' });
    const outra = (await cadastro('IT-2'))!;
    expect(outra).toMatchObject({ cpf: cpf(42), nascimento: '1991-03-03' });
    expect(await vinculo('IT-2')).toEqual({ destino: outra.id, origin: 'CRIADO', duplicate_of: null });
  });

  it('reaplicar a parte do arquivo que só tem o duplicado: a linha conta como duplicada e a conferência confere', async () => {
    await importar(csv([`IE-1;Lia Identidade Parte;01/01/1990;F;${cpf(51)};;;`]), 'parte-1.csv');
    const parte2 = csv([`IE-2;Lia Identidade Parte;01/01/1990;F;${cpf(51)};;;`]);
    const primeira = (await importar(parte2, 'parte-2.csv')).aplicada.conferencia as ConferenciaMigracao;
    const segunda = await importar(parte2, 'parte-2.csv');
    expect(primeira.totais).toMatchObject({ confere: true, naoExplicada: 0 });
    expect(segunda.previa.contagens).toMatchObject({ iguais: 0, duplicadosNaBase: 1 });
    expect(segunda.aplicada.conferencia!.totais).toMatchObject({ origem: 1, duplicados: 1, destino: 0, naoExplicada: 0, confere: true });
  });

  it('aplicação parada por um erro que se repete: encerrar mantém o que foi gravado, solta a vez e fica na trilha', async () => {
    const linhas = Array.from({ length: 6 }, (_, i) => `IP-${i + 1};Pessoa Parada ${String.fromCharCode(65 + i)} Identidade;0${i + 1}/02/2002;F;${cpf(60 + i)};;;`);
    const r = await enviar(csv(linhas), 'parada.csv', 'OUTRO').expect(201);
    await previa(r.body.id, r.body.mapeamento);
    MigracaoService.loteAplicacao = 2;
    // O erro que volta a cada tentativa (como uma linha que o banco recusa): cada aplicação grava um lote e para.
    MigracaoService.ganchoDeTeste = async (etapa) => {
      if (etapa === 'APLICANDO') throw new Error('falha simulada que se repete');
    };
    await aplicar(r.body.id).expect(500);
    await aplicar(r.body.id).expect(500);
    const parada = await detalhe(r.body.id);
    expect(parada).toMatchObject({ status: 'APLICANDO', processamento: null, progresso: { processados: 4, total: 6 }, erro: { codigo: 'ERRO_INTERNO' } });
    // Enquanto está parada, segura a vez das importações de pessoas do mesmo sistema.
    const fila = await enviar(csv([`IP-9;Teresa Identidade Fila;03/03/1993;F;;;;`]), 'fila.csv', 'OUTRO').expect(201);
    await previa(fila.body.id, fila.body.mapeamento);
    expect((await aplicar(fila.body.id).expect(409)).body.code).toBe('MIGRACAO_OCUPADA');

    // Encerrar: o que foi gravado fica, o resto do arquivo não entra, o arquivo é apagado e a vez fica livre.
    MigracaoService.ganchoDeTeste = null;
    const e = (await t.http().post(`/api/migracao/importacoes/${r.body.id}/descartar`).set(auth(gestora)).expect(200)).body as DetalheMigracao;
    expect(e).toMatchObject({ status: 'DESCARTADA', descartadoPor: 'Íris Campos Gestora', progresso: { processados: 4, total: 6 }, resultado: { novos: 4 }, erro: null });
    expect(await contar("SELECT count(*) AS n FROM patients WHERE legacy_code LIKE 'IP-%'")).toBe(4);
    expect(await contar('SELECT count(*) AS n FROM legacy_imports WHERE id = $1 AND file IS NULL', [r.body.id])).toBe(1);
    // Os exemplos vão com o arquivo (na resposta e no banco); os cabeçalhos ficam.
    expect(e.estrutura!.colunas.flatMap((c) => c.exemplos)).toEqual([]);
    const gravada = (await db.query('SELECT structure FROM legacy_imports WHERE id = $1', [r.body.id])).rows[0].structure as DetalheMigracao['estrutura'];
    expect(gravada!.colunas.flatMap((c) => c.exemplos)).toEqual([]);
    expect(gravada!.colunas.map((c) => c.cabecalho)).toEqual(CABECALHO.split(';'));
    expect(await contar("SELECT count(*) AS n FROM audit_entries WHERE action = 'migracao.encerrar' AND entity_id = $1", [r.body.id])).toBe(1);
    await aplicar(r.body.id).expect(409);
    const fim = (await aplicar(fila.body.id).expect(200)).body as DetalheMigracao;
    expect(fim.status).toBe('APLICADA');
  });

  it('a aplicação em andamento não é encerrada (409); a recebida e a prévia continuam com o descarte de antes', async () => {
    const r = await enviar(csv([`IQ-1;Pessoa Andamento Identidade;04/04/2004;F;;;;`]), 'andamento.csv').expect(201);
    await previa(r.body.id, r.body.mapeamento);
    let soltar!: () => void;
    const preso = new Promise<void>((ok) => (soltar = ok));
    MigracaoService.esperaMs = 50;
    MigracaoService.ganchoDeTeste = async (etapa) => {
      if (etapa === 'APLICANDO') await preso;
    };
    try {
      await aplicar(r.body.id).expect(202);
      expect((await t.http().post(`/api/migracao/importacoes/${r.body.id}/descartar`).set(auth(gestora)).expect(409)).body.message).toMatch(/em andamento/);
    } finally {
      soltar();
      await MigracaoService.aguardarTrabalhos();
    }
    expect((await detalhe(r.body.id)).status).toBe('APLICADA');
  });
});
