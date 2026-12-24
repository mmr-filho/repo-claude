import { randomUUID } from 'node:crypto';
import { GCProfiler, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { zipSync } from 'fflate';
import proj4 from 'proj4';
import { cnsFromBase, completeCpf, distanciaM, metrosPorGrau, type Posicao } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { CargasDoProcesso, MSG_ENVIO_DO_TENANT, MSG_SERVIDOR_OCUPADO } from '../src/core/raw-body';
import { StorageService } from '../src/core/storage.service';
import { lerCnefe } from '../src/modules/territorio/leitor-malha';
import { pgAvailable, startTestApp, type TestApp } from './harness';

const enabled = await pgAvailable();
const MiB = 1048576;

// Quarteirões de 80 m x 80 m separados por ruas de 20 m (passo de 100 m), em torno de um ponto de Gurupi/TO.
const C: Posicao = [-49.0686, -11.7298];
const mpg = metrosPorGrau(C[1]);
const desloca = (p: Posicao, lesteM: number, norteM: number): Posicao => [p[0] + lesteM / mpg.lng, p[1] + norteM / mpg.lat];
const quadrado = (centro: Posicao, lado = 80) => {
  const a = desloca(centro, -lado / 2, -lado / 2);
  const b = desloca(centro, lado / 2, lado / 2);
  return { type: 'Polygon' as const, coordinates: [[a, [b[0], a[1]], b, [a[0], b[1]], a]] };
};
/** Grade 3 x 3 de quarteirões numerados de 1 a 9 (linha a linha, de sudoeste a nordeste). */
const grade = (origem: Posicao) => [0, 1, 2].flatMap((lin) => [0, 1, 2].map((col) => ({ numero: String(lin * 3 + col + 1), centro: desloca(origem, (col - 1) * 100, (lin - 1) * 100) })));

const UTM22S_PRJ =
  'PROJCS["SIRGAS_2000_UTM_Zone_22S",GEOGCS["GCS_SIRGAS_2000",DATUM["D_SIRGAS_2000",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-51.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
const SAD69_PRJ =
  'PROJCS["SAD_1969_UTM_Zone_22S",GEOGCS["GCS_South_American_1969",DATUM["D_South_American_1969",SPHEROID["GRS_1967_Truncated",6378160.0,298.25]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-51.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

/** Shapefile mínimo (polígonos, anel externo no sentido horário como manda o formato) com um campo de texto. */
function shapefile(feicoes: { aneis: number[][][]; atributos: Record<string, string> }[], campos: string[]) {
  const be = (v: DataView, o: number, n: number) => v.setInt32(o, n, false);
  const registros = feicoes.map((f) => {
    const pontos = f.aneis.flat();
    const tam = 44 + 4 * f.aneis.length + 16 * pontos.length;
    const buf = new ArrayBuffer(tam);
    const v = new DataView(buf);
    const xs = pontos.map((p) => p[0]!);
    const ys = pontos.map((p) => p[1]!);
    v.setInt32(0, 5, true);
    [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((n, i) => v.setFloat64(4 + i * 8, n, true));
    v.setInt32(36, f.aneis.length, true);
    v.setInt32(40, pontos.length, true);
    let parte = 0;
    f.aneis.forEach((a, i) => {
      v.setInt32(44 + i * 4, parte, true);
      parte += a.length;
    });
    pontos.forEach((p, i) => {
      v.setFloat64(44 + 4 * f.aneis.length + i * 16, p[0]!, true);
      v.setFloat64(44 + 4 * f.aneis.length + i * 16 + 8, p[1]!, true);
    });
    return new Uint8Array(buf);
  });
  const todos = feicoes.flatMap((f) => f.aneis.flat());
  const caixa = [Math.min(...todos.map((p) => p[0]!)), Math.min(...todos.map((p) => p[1]!)), Math.max(...todos.map((p) => p[0]!)), Math.max(...todos.map((p) => p[1]!))];
  const cabecalho = (tamanhoBytes: number) => {
    const h = new DataView(new ArrayBuffer(100));
    be(h, 0, 9994);
    be(h, 24, tamanhoBytes / 2);
    h.setInt32(28, 1000, true);
    h.setInt32(32, 5, true);
    caixa.forEach((n, i) => h.setFloat64(36 + i * 8, n, true));
    return new Uint8Array(h.buffer);
  };
  const shpTam = 100 + registros.reduce((s, r) => s + 8 + r.length, 0);
  const shp = new Uint8Array(shpTam);
  shp.set(cabecalho(shpTam), 0);
  const shx = new Uint8Array(100 + 8 * registros.length);
  shx.set(cabecalho(shx.length), 0);
  let off = 100;
  registros.forEach((r, i) => {
    const h = new DataView(shp.buffer, off, 8);
    be(h, 0, i + 1);
    be(h, 4, r.length / 2);
    shp.set(r, off + 8);
    const x = new DataView(shx.buffer, 100 + i * 8, 8);
    be(x, 0, off / 2);
    be(x, 4, r.length / 2);
    off += 8 + r.length;
  });
  const larg = 20;
  const cab = 32 + 32 * campos.length + 1;
  const reg = 1 + larg * campos.length;
  const dbf = new Uint8Array(cab + reg * feicoes.length + 1);
  const d = new DataView(dbf.buffer);
  dbf[0] = 3;
  d.setUint32(4, feicoes.length, true);
  d.setUint16(8, cab, true);
  d.setUint16(10, reg, true);
  const enc = new TextEncoder();
  campos.forEach((c, i) => {
    dbf.set(enc.encode(c.slice(0, 10)), 32 + i * 32);
    dbf[32 + i * 32 + 11] = 'C'.charCodeAt(0);
    dbf[32 + i * 32 + 16] = larg;
  });
  dbf[cab - 1] = 0x0d;
  feicoes.forEach((f, i) => {
    const o = cab + i * reg;
    dbf[o] = 0x20;
    campos.forEach((c, j) => dbf.set(enc.encode((f.atributos[c] ?? '').padEnd(larg, ' ').slice(0, larg)), o + 1 + j * larg));
  });
  dbf[dbf.length - 1] = 0x1a;
  return { shp, shx, dbf };
}

describe.runIf(enabled)('Território georreferenciado (PLT-3)', () => {
  let t: TestApp;
  let gestora = '';
  let vig = '';
  let acs = '';
  let recepcao = '';
  let medica = '';
  let db: Awaited<ReturnType<TenantsService['client']>>;
  let localidade = '';
  let localidade2 = '';
  const auth = (tk: string) => ({ authorization: `Bearer ${tk}` });
  const b64 = (s: string | Uint8Array) => Buffer.from(s).toString('base64');
  const quarteiraoPorNumero = async (localityId: string, numero: string) => db.block.findFirstOrThrow({ where: { localityId, number: numero, active: true } });

  beforeAll(async () => {
    t = await startTestApp('territorio');
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
    vig = await t.login('vigilancia', 'Vigilância em Saúde', 'VIGILANCIA_EPIDEMIOLOGICA');
    acs = await t.login('acs', 'UBS Centro', 'ACS');
    recepcao = await t.login('recepcao', 'UBS Centro', 'RECEPCAO');
    medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    const tenants = t.app.get(TenantsService);
    db = await tenants.client((await tenants.resolve(t.slug)).id);
  });

  afterAll(async () => {
    await t?.close();
  });

  it('localidade (código de até 8 dígitos, único entre as ativas) e bairro com apelidos', async () => {
    localidade = (await t.http().post('/api/territorio/localidades').set(auth(gestora)).send({ code: '1', name: 'Gurupi (sede)', category: 'CIDADE', zone: 'URBANA' }).expect(201)).body.id;
    await t.http().post('/api/territorio/localidades').set(auth(gestora)).send({ code: '1', name: 'Outra' }).expect(409);
    await t.http().post('/api/territorio/localidades').set(auth(gestora)).send({ code: '123456789', name: 'Longo' }).expect(400);
    localidade2 = (await t.http().post('/api/territorio/localidades').set(auth(vig)).send({ code: '2', name: 'Trevo da Praia', category: 'POVOADO', zone: 'RURAL' }).expect(201)).body.id;
    const bairro = (
      await t
        .http()
        .post('/api/territorio/bairros')
        .set(auth(gestora))
        .send({ localityId: localidade, name: 'Setor Central', aliases: ['CENTRO'], geometry: quadrado(C, 400) })
        .expect(201)
    ).body;
    expect(bairro).toMatchObject({ name: 'Setor Central', aliases: ['CENTRO'] });
    await t.http().post('/api/territorio/localidades').set(auth(acs)).send({ code: '3', name: 'ACS não edita' }).expect(403);
    // Mesmo nome sem acento ou igual a um apelido de outro bairro ativo: é o mesmo bairro.
    await t.http().post('/api/territorio/bairros').set(auth(gestora)).send({ localityId: localidade, name: 'Sétor Central' }).expect(409);
    await t.http().post('/api/territorio/bairros').set(auth(gestora)).send({ localityId: localidade, name: 'Centro' }).expect(409);
    // Código em forma única ("0003" é o 3). Localidade sem quarteirões é extinta com os bairros; bairro novo nela é recusado.
    const extinguivel = (await t.http().post('/api/territorio/localidades').set(auth(gestora)).send({ code: '0003', name: 'Vila Extinta' }).expect(201)).body;
    expect(extinguivel.code).toBe('3');
    await t.http().post('/api/territorio/localidades').set(auth(gestora)).send({ code: '3', name: 'Outra Vila' }).expect(409);
    const bairroExtinto = (await t.http().post('/api/territorio/bairros').set(auth(gestora)).send({ localityId: extinguivel.id, name: 'Rua Única' }).expect(201)).body.id;
    await t.http().patch(`/api/territorio/localidades/${extinguivel.id}`).set(auth(gestora)).send({ status: 'EXTINTA' }).expect(200);
    expect((await db.neighborhood.findUniqueOrThrow({ where: { id: bairroExtinto } })).active).toBe(false);
    await t.http().post('/api/territorio/bairros').set(auth(gestora)).send({ localityId: extinguivel.id, name: 'Bairro Novo' }).expect(404);
    // Reativada, a localidade traz de volta os bairros que saíram com ela.
    await t.http().patch(`/api/territorio/localidades/${extinguivel.id}`).set(auth(gestora)).send({ status: 'ATIVA' }).expect(200);
    expect(await db.neighborhood.findUniqueOrThrow({ where: { id: bairroExtinto } })).toMatchObject({ active: true, inactivatedWithLocality: false });
    await t.http().patch(`/api/territorio/localidades/${extinguivel.id}`).set(auth(gestora)).send({ status: 'EXTINTA' }).expect(200);
  });

  it('importar a malha em GeoJSON liga cada domicílio ao seu quarteirão', async () => {
    // Imóveis com GPS antes da malha: um no meio de cada quarteirão da linha do meio e um na rua (8 m do quarteirão 5).
    const casas = [];
    for (const [i, g] of grade(C).entries()) {
      if (i < 3 || i > 5) continue;
      casas.push(
        (
          await t
            .http()
            .post('/api/households')
            .set(auth(recepcao))
            .send({ street: 'Rua Teste', number: String(100 + i), district: 'Setor Central', latitude: g.centro[1], longitude: g.centro[0] })
            .expect(201)
        ).body.id,
      );
    }
    const naRua = desloca(C, 48, 0);
    const casaRua = (await t.http().post('/api/households').set(auth(recepcao)).send({ street: 'Rua Teste', number: '200', latitude: naRua[1], longitude: naRua[0] }).expect(201)).body.id;
    expect((await db.household.findUniqueOrThrow({ where: { id: casas[0] } })).blockId).toBeNull();
    const fc = { type: 'FeatureCollection', features: grade(C).map((g) => ({ type: 'Feature', properties: { QUADRA: g.numero, BAIRRO: 'CENTRO' }, geometry: quadrado(g.centro) })) };
    const previa = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(gestora))
        .send({ tipo: 'QUARTEIROES', nomeArquivo: 'quadras.geojson', arquivoBase64: b64(JSON.stringify(fc)) })
        .expect(200)
    ).body;
    expect(previa).toMatchObject({ formato: 'GEOJSON', src: 'EPSG:4326', total: 9, validas: 9, sugestao: { numero: 'QUADRA', bairro: 'BAIRRO' } });
    const r = (
      await t
        .http()
        .post(`/api/territorio/importacoes/${previa.id}/aplicar`)
        .set(auth(gestora))
        .send({ mapeamento: { numero: 'QUADRA', bairro: 'BAIRRO' }, localidadeFixa: localidade })
        .expect(200)
    ).body;
    expect(r).toMatchObject({ criados: 9, atualizados: 0, totalErros: 0, sobreposicoes: [] });
    expect(r.imoveis.comQuarteirao).toBeGreaterThanOrEqual(4);
    for (const [k, id] of casas.entries()) expect((await db.household.findUniqueOrThrow({ where: { id } })).blockId).toBe((await quarteiraoPorNumero(localidade, String(4 + k))).id);
    // Na rua, a 8 m do quarteirão 5: ligado ao mais próximo (tolerância do GPS).
    expect((await db.household.findUniqueOrThrow({ where: { id: casaRua } })).blockId).toBe((await quarteiraoPorNumero(localidade, '5')).id);
    // O bairro veio pelo apelido (CENTRO).
    expect((await quarteiraoPorNumero(localidade, '1')).neighborhoodId).not.toBeNull();
    // A prévia não se aplica duas vezes.
    await t
      .http()
      .post(`/api/territorio/importacoes/${previa.id}/aplicar`)
      .set(auth(gestora))
      .send({ mapeamento: { numero: 'QUADRA' }, localidadeFixa: localidade })
      .expect(422);
  });

  it('um raio de 150 m devolve os quarteirões atingidos', async () => {
    const r = (await t.http().get(`/api/territorio/raio?lat=${C[1]}&lng=${C[0]}&metros=150`).set(auth(acs)).expect(200)).body;
    // Do centro do quarteirão 5, a borda dos vizinhos laterais fica a 60 m e a dos diagonais a ~85 m: os 9 entram.
    expect(r.quarteiroes.map((q: { numero: string }) => q.numero).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(r.quarteiroes[0]).toMatchObject({ numero: '5', distanciaM: 0, localidade: { code: '1' } });
    const r50 = (await t.http().get(`/api/territorio/raio?lat=${C[1]}&lng=${C[0]}&metros=50`).set(auth(acs)).expect(200)).body;
    expect(r50.quarteiroes.map((q: { numero: string }) => q.numero)).toEqual(['5']);
    // Padrão da instituição: 150 m.
    expect((await t.http().get(`/api/territorio/raio?lat=${C[1]}&lng=${C[0]}`).set(auth(acs)).expect(200)).body.raioM).toBe(150);
    // Controle da regra "até a borda": borda a 145 m entra (centro a 185 m); canto a 151,8 m fica fora, embora a caixa
    // envolvente encoste na do raio.
    const P0 = desloca(C, 0, -3000);
    const retangulo = (x0: number, y0: number, x1: number, y1: number) => {
      const a = desloca(P0, x0, y0);
      const b = desloca(P0, x1, y1);
      return { type: 'Polygon' as const, coordinates: [[a, [b[0], a[1]], b, [a[0], b[1]], a]] };
    };
    await t
      .http()
      .post('/api/territorio/quarteiroes')
      .set(auth(gestora))
      .send({ localityId: localidade, number: '90', geometry: retangulo(145, -40, 225, 40) })
      .expect(201);
    await t
      .http()
      .post('/api/territorio/quarteiroes')
      .set(auth(gestora))
      .send({ localityId: localidade, number: '91', geometry: retangulo(145, 45, 225, 125) })
      .expect(201);
    const controle = (await t.http().get(`/api/territorio/raio?lat=${P0[1]}&lng=${P0[0]}&metros=150`).set(auth(acs)).expect(200)).body;
    expect(controle.quarteiroes.map((q: { numero: string }) => q.numero)).toEqual(['90']);
    expect(controle.quarteiroes[0].distanciaM).toBeCloseTo(145, 0);
  });

  it('shapefile em SIRGAS 2000 / UTM 22S é reprojetado pela .prj; sem .prj ou em SAD 69 é recusado', async () => {
    const utm = proj4('EPSG:4326', UTM22S_PRJ);
    const origem = desloca(C, 2000, 0);
    const feicoes = grade(origem)
      .slice(0, 2)
      .map((g) => {
        const anel = quadrado(g.centro).coordinates[0]!.map((p) => utm.forward(p as number[]));
        return { aneis: [anel.slice().reverse()], atributos: { NUM_QUAD: g.numero.padStart(3, '0') } };
      });
    const { shp, shx, dbf } = shapefile(feicoes, ['NUM_QUAD']);
    const zip = zipSync({ 'quadras.shp': shp, 'quadras.shx': shx, 'quadras.dbf': dbf, 'quadras.prj': new TextEncoder().encode(UTM22S_PRJ), 'quadras.cpg': new TextEncoder().encode('UTF-8') });
    const previa = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(vig))
        .send({ tipo: 'QUARTEIROES', nomeArquivo: 'quadras.zip', arquivoBase64: b64(zip) })
        .expect(200)
    ).body;
    expect(previa).toMatchObject({ formato: 'SHAPEFILE', src: 'EPSG:31982', validas: 2, sugestao: { numero: 'NUM_QUAD' } });
    await t
      .http()
      .post(`/api/territorio/importacoes/${previa.id}/aplicar`)
      .set(auth(vig))
      .send({ mapeamento: { numero: 'NUM_QUAD' }, localidadeFixa: localidade2 })
      .expect(200);
    const q1 = await quarteiraoPorNumero(localidade2, '1');
    expect(distanciaM([q1.centerLng, q1.centerLat], grade(origem)[0]!.centro)).toBeLessThan(1);
    expect(q1.areaM2).toBeGreaterThan(6390);
    expect(q1.areaM2).toBeLessThan(6410);
    // Sem .prj: pede o sistema de referência; informado, aceita.
    const semPrj = zipSync({ 'q.shp': shp, 'q.shx': shx, 'q.dbf': dbf });
    const erro = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(vig))
        .send({ tipo: 'QUARTEIROES', nomeArquivo: 'q.zip', arquivoBase64: b64(semPrj) })
        .expect(400)
    ).body;
    expect(erro.message).toMatch(/\.prj/);
    expect(
      (
        await t
          .http()
          .post('/api/territorio/importacoes/previa')
          .set(auth(vig))
          .send({ tipo: 'QUARTEIROES', nomeArquivo: 'q.zip', arquivoBase64: b64(semPrj), src: 'EPSG:31982' })
          .expect(200)
      ).body.src,
    ).toBe('EPSG:31982');
    // SAD 69: precisa das grades do IBGE.
    const sad = zipSync({ 'q.shp': shp, 'q.shx': shx, 'q.dbf': dbf, 'q.prj': new TextEncoder().encode(SAD69_PRJ) });
    expect(
      (
        await t
          .http()
          .post('/api/territorio/importacoes/previa')
          .set(auth(vig))
          .send({ tipo: 'QUARTEIROES', nomeArquivo: 'q.zip', arquivoBase64: b64(sad) })
          .expect(400)
      ).body.message,
    ).toMatch(/SAD 69/);
    // GeoJSON em metros sem sistema declarado: recusado.
    const emMetros = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [feicoes[0]!.aneis[0]] } }] };
    await t
      .http()
      .post('/api/territorio/importacoes/previa')
      .set(auth(vig))
      .send({ tipo: 'QUARTEIROES', nomeArquivo: 'm.geojson', arquivoBase64: b64(JSON.stringify(emMetros)) })
      .expect(400);
  });

  it('importação robusta: SAD 69 dentro do zip, zip bomba, BOM, número com zeros, bairro preservado e malha completa com erro', async () => {
    const origem = desloca(C, 2000, 0);
    const [g1, g2] = grade(origem);
    const feicao = (num: string, centro: Posicao) => ({ type: 'Feature', properties: { NUM: num }, geometry: quadrado(centro) });
    // GeoJSON com crs do SAD 69 dentro do zip: recusado como o arquivo solto.
    const sad = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4618' } }, features: [feicao('1', g1!.centro)] };
    const zSad = zipSync({ 'q.geojson': new TextEncoder().encode(JSON.stringify(sad)) });
    expect(
      (
        await t
          .http()
          .post('/api/territorio/importacoes/previa')
          .set(auth(vig))
          .send({ tipo: 'QUARTEIROES', nomeArquivo: 'q.zip', arquivoBase64: b64(zSad) })
          .expect(400)
      ).body.message,
    ).toMatch(/SAD 69/);
    // Zip pequeno que vira mais de 150 MB: recusado sem descompactar.
    const bomba = zipSync({ 'q.geojson': [new Uint8Array(151 * 1024 * 1024), { level: 1 }] });
    expect(bomba.length).toBeLessThan(10 * 1024 * 1024);
    expect(
      (
        await t
          .http()
          .post('/api/territorio/importacoes/previa')
          .set(auth(vig))
          .send({ tipo: 'QUARTEIROES', nomeArquivo: 'q.zip', arquivoBase64: b64(bomba) })
          .expect(400)
      ).body.message,
    ).toMatch(/150 MB/);

    // O quarteirão 1 da localidade 2 ganha um bairro no editor; o arquivo novo não traz bairro.
    const praia = (await t.http().post('/api/territorio/bairros').set(auth(gestora)).send({ localityId: localidade2, name: 'Praia' }).expect(201)).body.id;
    const q1 = await quarteiraoPorNumero(localidade2, '1');
    await t.http().patch(`/api/territorio/quarteiroes/${q1.id}`).set(auth(gestora)).send({ neighborhoodId: praia }).expect(200);
    // Um imóvel com GPS dentro do quarteirão 2 da localidade 2.
    const casaNo2 = (await t.http().post('/api/households').set(auth(recepcao)).send({ street: 'Rua do Quarteirão Dois', number: '2', latitude: g2!.centro[1], longitude: g2!.centro[0] }).expect(201)).body.id;
    expect((await db.household.findUniqueOrThrow({ where: { id: casaNo2 } })).blockId).toBe((await quarteiraoPorNumero(localidade2, '2')).id);
    // Arquivo com BOM, "001" (é o 1) e uma feição com número inválido, marcado como malha completa: o 2 não veio, mas
    // como houve erro, nada é desativado.
    const fc = { type: 'FeatureCollection', features: [feicao('001', g1!.centro), feicao('X?', desloca(origem, 0, 400))] };
    const comBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(fc))]);
    const previa = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(vig))
        .send({ tipo: 'QUARTEIROES', nomeArquivo: 'q.geojson', arquivoBase64: b64(comBom) })
        .expect(200)
    ).body;
    const r = (
      await t
        .http()
        .post(`/api/territorio/importacoes/${previa.id}/aplicar`)
        .set(auth(vig))
        .send({ mapeamento: { numero: 'NUM' }, localidadeFixa: localidade2, desativarAusentes: true })
        .expect(200)
    ).body;
    expect(r).toMatchObject({ criados: 0, atualizados: 1, desativados: 0, totalErros: 1 });
    expect(r.avisos[0]).toMatch(/Nenhum quarteirão foi desativado/);
    expect((await quarteiraoPorNumero(localidade2, '2')).active).toBe(true);
    expect((await quarteiraoPorNumero(localidade2, '1')).neighborhoodId).toBe(praia);
    // Sem erro, a malha completa desativa o 2 e solta o imóvel dele.
    const so1 = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(vig))
        .send({ tipo: 'QUARTEIROES', nomeArquivo: 'q1.geojson', arquivoBase64: b64(JSON.stringify({ type: 'FeatureCollection', features: [feicao('1', g1!.centro)] })) })
        .expect(200)
    ).body;
    const rd = (
      await t
        .http()
        .post(`/api/territorio/importacoes/${so1.id}/aplicar`)
        .set(auth(vig))
        .send({ mapeamento: { numero: 'NUM' }, localidadeFixa: localidade2, desativarAusentes: true })
        .expect(200)
    ).body;
    expect(rd).toMatchObject({ atualizados: 1, desativados: 1, totalErros: 0 });
    expect(await db.block.count({ where: { localityId: localidade2, number: '2', active: true } })).toBe(0);
    expect((await db.household.findUniqueOrThrow({ where: { id: casaNo2 } })).blockId).toBeNull();

    // Bairro em duas feições com o mesmo nome: a segunda é erro, não sobrescreve a primeira.
    const bairros = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { NOME: 'Praia Norte' }, geometry: quadrado(desloca(C, 5000, 0), 300) },
        { type: 'Feature', properties: { NOME: 'PRAIA NORTE' }, geometry: quadrado(desloca(C, 5000, 600), 300) },
        // Apelido do bairro Praia: atualiza o contorno dele, sem criar outro.
        { type: 'Feature', properties: { NOME: 'Beira Rio' }, geometry: quadrado(desloca(C, 5000, 1200), 300) },
      ],
    };
    await t
      .http()
      .patch(`/api/territorio/bairros/${praia}`)
      .set(auth(gestora))
      .send({ aliases: ['BEIRA RIO'] })
      .expect(200);
    // Zip do CNEFE corrompido: 400 com orientação, não erro interno.
    const corrompido = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(vig))
        .send({ tipo: 'ENDERECOS', nomeArquivo: 'cnefe.zip', arquivoBase64: b64('isto não é um zip de verdade') })
        .expect(400)
    ).body;
    expect(corrompido.message).toMatch(/zip/);
    // Linha do CNEFE acima do teto (4.096 bytes, conferido antes de virar texto): 400 com o número da linha.
    const longa = `COD_UNICO_ENDERECO;NOM_SEGLOGR;LATITUDE;LONGITUDE;NV_GEO_COORD\n1;${'RUA SINTETICA '.repeat(300)};-11.7;-49.0;1\n`;
    expect(
      (
        await t
          .http()
          .post('/api/territorio/importacoes/previa')
          .set(auth(vig))
          .send({ tipo: 'ENDERECOS', nomeArquivo: 'cnefe.csv', arquivoBase64: b64(longa) })
          .expect(400)
      ).body,
    ).toMatchObject({ code: 'ARQUIVO_INVALIDO', message: 'A linha 2 do CSV passa de 4.096 bytes: confira se o arquivo é o CSV do CNEFE do município (uma linha por endereço).' });
    // Aplicação interrompida (processo caiu): depois de 20 min em APLICANDO, pode aplicar de novo; antes, não.
    const presa = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(vig))
        .send({ tipo: 'QUARTEIROES', nomeArquivo: 'p.geojson', arquivoBase64: b64(JSON.stringify({ type: 'FeatureCollection', features: [feicao('1', g1!.centro)] })) })
        .expect(200)
    ).body;
    await db.territoryImport.update({ where: { id: presa.id }, data: { status: 'APLICANDO', appliedAt: new Date(Date.now() - 5 * 60_000) } });
    await t
      .http()
      .post(`/api/territorio/importacoes/${presa.id}/aplicar`)
      .set(auth(vig))
      .send({ mapeamento: { numero: 'NUM' }, localidadeFixa: localidade2 })
      .expect(409);
    await db.territoryImport.update({ where: { id: presa.id }, data: { appliedAt: new Date(Date.now() - 25 * 60_000) } });
    await t
      .http()
      .post(`/api/territorio/importacoes/${presa.id}/aplicar`)
      .set(auth(vig))
      .send({ mapeamento: { numero: 'NUM' }, localidadeFixa: localidade2 })
      .expect(200);
    expect((await db.territoryImport.findUniqueOrThrow({ where: { id: presa.id } })).status).toBe('APLICADA');

    const pb = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(vig))
        .send({ tipo: 'BAIRROS', nomeArquivo: 'b.geojson', arquivoBase64: b64(JSON.stringify(bairros)) })
        .expect(200)
    ).body;
    const rb = (
      await t
        .http()
        .post(`/api/territorio/importacoes/${pb.id}/aplicar`)
        .set(auth(vig))
        .send({ mapeamento: { nome: 'NOME' }, localidadeFixa: localidade2 })
        .expect(200)
    ).body;
    expect(rb).toMatchObject({ criados: 1, atualizados: 1, totalErros: 1 });
    expect((await db.neighborhood.findUniqueOrThrow({ where: { id: praia } })).centerLat).not.toBeNull();

    // Localidade escolhida na tela e extinta antes de aplicar: nada é gravado nela.
    const efemera = (await t.http().post('/api/territorio/localidades').set(auth(gestora)).send({ code: '77', name: 'Efêmera' }).expect(201)).body.id;
    const pe = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(vig))
        .send({ tipo: 'QUARTEIROES', nomeArquivo: 'e.geojson', arquivoBase64: b64(JSON.stringify({ type: 'FeatureCollection', features: [feicao('1', desloca(C, 9000, 0))] })) })
        .expect(200)
    ).body;
    await t.http().patch(`/api/territorio/localidades/${efemera}`).set(auth(gestora)).send({ status: 'EXTINTA' }).expect(200);
    await t
      .http()
      .post(`/api/territorio/importacoes/${pe.id}/aplicar`)
      .set(auth(vig))
      .send({ mapeamento: { numero: 'NUM' }, localidadeFixa: efemera })
      .expect(404);
    expect(await db.block.count({ where: { localityId: efemera } })).toBe(0);
    expect(rb.erros[0].motivo).toMatch(/repetido/);
  });

  it('editor de quarteirões: recusa sobreposição, número repetido e contorno cruzado; edição concorrente dá conflito', async () => {
    const livre = desloca(C, 0, 400);
    await t
      .http()
      .post('/api/territorio/quarteiroes')
      .set(auth(gestora))
      .send({ localityId: localidade, number: '10', geometry: quadrado(desloca(C, 30, 0)) })
      .expect(409);
    await t
      .http()
      .post('/api/territorio/quarteiroes')
      .set(auth(gestora))
      .send({ localityId: localidade, number: '5', geometry: quadrado(livre) })
      .expect(409);
    const gravata = { type: 'Polygon', coordinates: [[desloca(livre, -40, -40), desloca(livre, 40, 40), desloca(livre, 40, -40), desloca(livre, -40, 40), desloca(livre, -40, -40)]] };
    await t.http().post('/api/territorio/quarteiroes').set(auth(gestora)).send({ localityId: localidade, number: '10', geometry: gravata }).expect(400);
    const casa = (await t.http().post('/api/households').set(auth(recepcao)).send({ street: 'Rua Nova', number: '1', latitude: livre[1], longitude: livre[0] }).expect(201)).body.id;
    const q = (
      await t
        .http()
        .post('/api/territorio/quarteiroes')
        .set(auth(gestora))
        .send({ localityId: localidade, number: '10-A', geometry: quadrado(livre) })
        .expect(201)
    ).body;
    expect(q).toMatchObject({ number: '10-A', religados: 1 });
    // "10a" é o mesmo 10-A.
    await t
      .http()
      .post('/api/territorio/quarteiroes')
      .set(auth(gestora))
      .send({ localityId: localidade, number: '10a', geometry: quadrado(desloca(livre, 0, 900)) })
      .expect(409);
    // Com uma importação segurando a trava, o editor avisa em vez de esperar até estourar o tempo.
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('territorio:quarteiroes'))`;
        const ocupado = await t
          .http()
          .post('/api/territorio/quarteiroes')
          .set(auth(gestora))
          .send({ localityId: localidade, number: '12', geometry: quadrado(desloca(livre, 0, 1200)) })
          .expect(409);
        expect(ocupado.body.message).toMatch(/andamento/);
      },
      { timeout: 20_000 },
    );
    expect((await db.household.findUniqueOrThrow({ where: { id: casa } })).blockId).toBe(q.id);
    await t.http().patch(`/api/territorio/quarteiroes/${q.id}`).set(auth(gestora)).send({ notes: 'Conferido em campo', versao: q.updatedAt }).expect(200);
    await t.http().patch(`/api/territorio/quarteiroes/${q.id}`).set(auth(gestora)).send({ notes: 'Outra pessoa', versao: q.updatedAt }).expect(409);
    // Mudar o contorno para longe solta o imóvel.
    const r = (
      await t
        .http()
        .patch(`/api/territorio/quarteiroes/${q.id}`)
        .set(auth(gestora))
        .send({ geometry: quadrado(desloca(livre, 0, 300)) })
        .expect(200)
    ).body;
    expect(r.religados).toBe(1);
    expect((await db.household.findUniqueOrThrow({ where: { id: casa } })).blockId).toBeNull();
    await t
      .http()
      .post('/api/territorio/quarteiroes')
      .set(auth(acs))
      .send({ localityId: localidade, number: '11', geometry: quadrado(desloca(livre, 0, 600)) })
      .expect(403);
  });

  it('posição do imóvel: marcada no mapa ou por GPS, com o raio normalizado e recusa acima de 50 m', async () => {
    const casa = (await t.http().post('/api/households').set(auth(recepcao)).send({ street: 'Rua Sem Ponto', number: '9' }).expect(201)).body.id;
    const p = desloca(C, 100, 100);
    const m = (await t.http().post(`/api/territorio/imoveis/${casa}/posicao`).set(auth(gestora)).send({ lat: p[1], lng: p[0], origem: 'MAPA', sequencia: '40-1' }).expect(200)).body;
    expect(m).toMatchObject({ precisao: 'MAPA', blockId: (await quarteiraoPorNumero(localidade, '9')).id });
    expect((await db.household.findUniqueOrThrow({ where: { id: casa } })).rgSequence).toBe('40-1');
    await t.http().post(`/api/territorio/imoveis/${casa}/posicao`).set(auth(acs)).send({ lat: p[1], lng: p[0], origem: 'GPS', accuracyM: 40, confianca: 68 }).expect(422);
    const g = (await t.http().post(`/api/territorio/imoveis/${casa}/posicao`).set(auth(acs)).send({ lat: p[1], lng: p[0], origem: 'GPS', accuracyM: 10, confianca: 68 }).expect(200)).body;
    expect(g.precisao).toBe('GPS_CAMPO');
    expect((await db.household.findUniqueOrThrow({ where: { id: casa } })).geoAccuracyM).toBeCloseTo(16.2, 1);
    const pend = (await t.http().get('/api/territorio/imoveis?situacao=SEM_POSICAO').set(auth(acs)).expect(200)).body as { id: string }[];
    expect(pend.map((x) => x.id)).not.toContain(casa);

    // O ACS não mexe em imóvel de outra unidade (fora da sua área) nem na sequência do reconhecimento geográfico.
    const outraUnidade = await db.unit.findFirstOrThrow({ where: { name: { not: 'UBS Centro' } } });
    const alheia = (await t.http().post('/api/households').set(auth(recepcao)).send({ street: 'Rua de Outra Unidade', number: '1' }).expect(201)).body.id;
    await db.household.update({ where: { id: alheia }, data: { unitId: outraUnidade.id } });
    await t.http().post(`/api/territorio/imoveis/${alheia}/posicao`).set(auth(acs)).send({ lat: p[1], lng: p[0], origem: 'MAPA' }).expect(403);
    await t.http().post(`/api/territorio/imoveis/${casa}/posicao`).set(auth(acs)).send({ lat: p[1], lng: p[0], origem: 'MAPA', sequencia: '9' }).expect(403);
    // No mapa, o imóvel de outra unidade aparece sem poder ser marcado pelo ACS.
    await db.household.update({ where: { id: alheia }, data: { latitude: p[1], longitude: p[0], geoPrecision: 'MAPA' } });
    const caixa = [p[0] - 0.001, p[1] - 0.001, p[0] + 0.001, p[1] + 0.001].join(',');
    const noMapa = (await t.http().get(`/api/territorio/mapa?bbox=${caixa}`).set(auth(acs)).expect(200)).body.imoveis as { id: string; campo: boolean }[];
    expect(noMapa.find((x) => x.id === alheia)?.campo).toBe(false);
    expect(noMapa.find((x) => x.id === casa)?.campo).toBe(true);
    await db.household.update({ where: { id: alheia }, data: { latitude: null, longitude: null, geoPrecision: null } });
    // Nem pela visita com GPS: a visita fica gravada, a posição do imóvel não.
    const vf = (
      await t
        .http()
        .post('/api/acs/sync')
        .set(auth(acs))
        .send({
          operacoes: [{ tipo: 'VISITA', clientId: randomUUID(), registradoEm: new Date().toISOString(), householdId: alheia, visita: { motivos: ['1'], desfecho: '3', latitude: p[1], longitude: p[0], precisaoGps: 5 } }],
        })
        .expect(200)
    ).body;
    expect(vf.resultados[0]).toMatchObject({ status: 'OK' });
    expect((await db.household.findUniqueOrThrow({ where: { id: alheia } })).latitude).toBeNull();
    // Pela edição do domicílio o ACS também não posiciona imóvel fora da sua área: o cadastro muda, a posição não.
    await t.http().patch(`/api/households/${alheia}`).set(auth(acs)).send({ complement: 'Fundos', latitude: p[1], longitude: p[0], geoAccuracyM: 5 }).expect(200);
    expect(await db.household.findUniqueOrThrow({ where: { id: alheia } })).toMatchObject({ complement: 'Fundos', latitude: null, geoPrecision: null });
    const doAcs = (await t.http().get('/api/territorio/imoveis?situacao=SEM_POSICAO').set(auth(acs)).expect(200)).body as { id: string }[];
    expect(doAcs.map((x) => x.id)).not.toContain(alheia);
    expect(((await t.http().get('/api/territorio/imoveis?situacao=SEM_POSICAO').set(auth(gestora)).expect(200)).body as { id: string }[]).map((x) => x.id)).toContain(alheia);

    // Visita do ACS com GPS num imóvel sem posição: a posição entra como GPS em campo e o imóvel vai ao quarteirão.
    const visitada = (await t.http().post('/api/households').set(auth(recepcao)).send({ street: 'Rua da Visita', number: '3' }).expect(201)).body.id;
    const pv = desloca(C, -100, 100);
    const sync = (
      await t
        .http()
        .post('/api/acs/sync')
        .set(auth(acs))
        .send({ operacoes: [{ tipo: 'VISITA', clientId: randomUUID(), registradoEm: new Date().toISOString(), householdId: visitada, visita: { motivos: ['1'], desfecho: '3', latitude: pv[1], longitude: pv[0] } }] })
        .expect(200)
    ).body;
    expect(sync.resultados[0]).toMatchObject({ status: 'OK' });
    expect(await db.household.findUniqueOrThrow({ where: { id: visitada } })).toMatchObject({ geoPrecision: 'GPS_CAMPO', geoSource: 'visita', blockId: (await quarteiraoPorNumero(localidade, '7')).id });
  });

  it('geocodificação só local pela base de endereços do IBGE (CNEFE): endereço, quadra/lote, logradouro e bairro', async () => {
    const p1 = desloca(C, -100, 0);
    const p2 = desloca(C, 0, -100);
    const ruaA = [desloca(C, 100, -90), desloca(C, 120, -90), desloca(C, 140, -90)];
    const cab =
      'COD_UNICO_ENDERECO;COD_UF;COD_MUNICIPIO;COD_DISTRITO;COD_SUBDISTRITO;COD_SETOR;NUM_QUADRA;NUM_FACE;CEP;DSC_LOCALIDADE;NOM_TIPO_SEGLOGR;NOM_TITULO_SEGLOGR;NOM_SEGLOGR;NUM_ENDERECO;DSC_MODIFICADOR;NOM_COMP_ELEM1;VAL_COMP_ELEM1;NOM_COMP_ELEM2;VAL_COMP_ELEM2;NOM_COMP_ELEM3;VAL_COMP_ELEM3;NOM_COMP_ELEM4;VAL_COMP_ELEM4;NOM_COMP_ELEM5;VAL_COMP_ELEM5;LATITUDE;LONGITUDE;NV_GEO_COORD;COD_ESPECIE;DSC_ESTABELECIMENTO;COD_INDICADOR_ESTAB_ENDERECO;COD_INDICADOR_CONST_ENDERECO;COD_INDICADOR_FINALIDADE_CONST;COD_TIPO_ESPECI';
    const linha = (id: string, rua: string, num: string, mod: string, comp: [string, string][], p: Posicao, nivel = 1) =>
      [
        id,
        '17',
        '1709500',
        '170950005',
        '17095000500',
        '170950005000001P',
        '001',
        '001',
        '77400000',
        'SETOR CENTRAL',
        'AVENIDA',
        '',
        rua,
        num,
        mod,
        ...comp.flat(),
        ...Array(10 - comp.length * 2).fill(''),
        p[1].toFixed(6),
        p[0].toFixed(6),
        String(nivel),
        '1',
        '',
        '',
        '',
        '',
        '1',
      ].join(';');
    const csv = [
      cab,
      linha('1', 'GOIAS', '1500', '', [], p1),
      linha('1', 'GOIAS', '1500', '', [], p1),
      linha(
        '2',
        'PARA',
        '0',
        'SN',
        [
          ['QUADRA', '12'],
          ['LOTE', '7'],
        ],
        p2,
      ),
      ...ruaA.map((p, i) => linha(String(10 + i), 'MARANHAO', String(10 + i), '', [], p, 1)),
    ].join('\r\n');
    const previa = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(gestora))
        .send({ tipo: 'ENDERECOS', nomeArquivo: '1709500_GURUPI.csv', arquivoBase64: b64(csv) })
        .expect(200)
    ).body;
    expect(previa).toMatchObject({ total: 5, municipios: ['1709500'], niveis: { 1: 5 } });
    await t.http().post(`/api/territorio/importacoes/${previa.id}/aplicar`).set(auth(gestora)).send({}).expect(200);
    const cria = async (dados: Record<string, unknown>) =>
      (
        await t
          .http()
          .post('/api/households')
          .set(auth(recepcao))
          .send({ ibgeCode: '1709500', ...dados })
          .expect(201)
      ).body.id as string;
    const porEndereco = await cria({ street: 'Av. Goiás', number: '1500' });
    const porQuadraLote = await cria({ street: 'Avenida Pará', number: 'S/N', complement: 'QD 12 LT 07' });
    const porRua = await cria({ street: 'Av Maranhão', number: '999' });
    const porBairro = await cria({ street: 'Rua Desconhecida', number: '1', district: 'Centro' });
    const comGps = await cria({ street: 'Av. Goiás', number: '1500', latitude: C[1], longitude: C[0] });
    const r = (
      await t
        .http()
        .post('/api/territorio/imoveis/geocodificar')
        .set(auth(gestora))
        .send({ ids: [porEndereco, porQuadraLote, porRua, porBairro, comGps] })
        .expect(200)
    ).body;
    expect(r).toMatchObject({ analisados: 5, atualizados: 4 });
    const h = async (id: string) => db.household.findUniqueOrThrow({ where: { id } });
    expect(await h(porEndereco)).toMatchObject({ geoPrecision: 'ENDERECO', geoSource: 'cnefe:endereco', blockId: (await quarteiraoPorNumero(localidade, '4')).id });
    expect(distanciaM([(await h(porEndereco)).longitude!, (await h(porEndereco)).latitude!], p1)).toBeLessThan(0.5);
    expect(await h(porQuadraLote)).toMatchObject({ geoPrecision: 'ENDERECO', geoSource: 'cnefe:quadra-lote' });
    expect(await h(porRua)).toMatchObject({ geoPrecision: 'LOGRADOURO', blockId: null });
    expect(await h(porBairro)).toMatchObject({ geoPrecision: 'LOCALIDADE', geoSource: 'centro-do-bairro', blockId: null });
    // GPS em campo não é trocado por posição pior.
    expect(await h(comGps)).toMatchObject({ geoPrecision: 'GPS_CAMPO', latitude: C[1] });

    // Endereço corrigido sem leitura nova: a posição do endereço antigo deixa de valer; a do GPS fica.
    await t.http().patch(`/api/households/${porEndereco}`).set(auth(recepcao)).send({ street: 'Rua Trocada', number: '10' }).expect(200);
    expect(await h(porEndereco)).toMatchObject({ latitude: null, geoPrecision: null, blockId: null });
    await t.http().patch(`/api/households/${comGps}`).set(auth(recepcao)).send({ number: '1501' }).expect(200);
    expect(await h(comGps)).toMatchObject({ geoPrecision: 'GPS_CAMPO', latitude: C[1] });
    // Imóvel de outro município, com bairro de mesmo nome, não recebe o centro do bairro daqui.
    // IBGE de 6 dígitos (o cadastro aceita) é o mesmo município: casa com a base do IBGE.
    const seisDigitos = await cria({ street: 'Av. Goiás', number: '1500', ibgeCode: '170950' });
    await t
      .http()
      .post('/api/territorio/imoveis/geocodificar')
      .set(auth(gestora))
      .send({ ids: [seisDigitos] })
      .expect(200);
    expect((await h(seisDigitos)).geoPrecision).toBe('ENDERECO');
    const deFora = await cria({ street: 'Rua Desconhecida', number: '2', district: 'Centro', ibgeCode: '1709302' });
    expect(
      (
        await t
          .http()
          .post('/api/territorio/imoveis/geocodificar')
          .set(auth(gestora))
          .send({ ids: [deFora] })
          .expect(200)
      ).body.atualizados,
    ).toBe(0);
    expect((await h(deFora)).latitude).toBeNull();
    // Leitura do GPS acima de 50 m (rede, ambiente fechado) não vira a posição do imóvel.
    const leituraRuim = await cria({ street: 'Rua do Sinal Fraco', number: '3', latitude: C[1], longitude: C[0], geoAccuracyM: 120 });
    expect(await h(leituraRuim)).toMatchObject({ latitude: null, geoPrecision: null });
    const leituraBoa = await cria({ street: 'Rua do Sinal Bom', number: '4', latitude: C[1], longitude: C[0], geoAccuracyM: 8 });
    expect(await h(leituraBoa)).toMatchObject({ geoPrecision: 'GPS_CAMPO', geoAccuracyM: 8 });

    // Edição de rotina do ACS (sem o IBGE no retrato do app, sem leitura nova) não apaga a posição do endereço.
    const doEndereco = await cria({ street: 'Av. Goiás', number: '1500' });
    await t
      .http()
      .post('/api/territorio/imoveis/geocodificar')
      .set(auth(gestora))
      .send({ ids: [doEndereco] })
      .expect(200);
    expect((await h(doEndereco)).geoPrecision).toBe('ENDERECO');
    // Na área do ACS (equipe e microárea dele), o imóvel vem no retrato do app com o IBGE e a precisão.
    const lotacao = await db.teamMember.findFirstOrThrow({ where: { active: true, microArea: '01', team: { unit: { name: 'UBS Centro' } } }, select: { teamId: true } });
    await db.household.update({ where: { id: doEndereco }, data: { teamId: lotacao.teamId, microArea: '01' } });
    const territorioAcs = (await t.http().get('/api/acs/territorio').set(auth(acs)).expect(200)).body;
    const retrato = territorioAcs.domicilios.find((d: { id: string }) => d.id === doEndereco);
    expect(retrato).toMatchObject({ ibgeCode: '1709500', geoPrecision: 'ENDERECO' });
    const sinc = (
      await t
        .http()
        .post('/api/acs/sync')
        .set(auth(acs))
        .send({
          operacoes: [
            {
              tipo: 'DOMICILIO',
              clientId: randomUUID(),
              registradoEm: new Date().toISOString(),
              householdId: doEndereco,
              dados: { street: 'Av. Goiás', number: '1500', ibgeCode: null, latitude: null, longitude: null, waterSupply: '02' },
            },
          ],
        })
        .expect(200)
    ).body;
    expect(sinc.resultados[0]).toMatchObject({ status: 'OK' });
    expect(await h(doEndereco)).toMatchObject({ geoPrecision: 'ENDERECO', ibgeCode: '1709500', waterSupply: '02' });
    // Endereço corrigido com leitura de GPS ruim: a posição do endereço antigo também sai.
    await t.http().patch(`/api/households/${doEndereco}`).set(auth(recepcao)).send({ number: '1600', latitude: C[1], longitude: C[0], geoAccuracyM: 90 }).expect(200);
    expect(await h(doEndereco)).toMatchObject({ latitude: null, geoPrecision: null });

    // Visita do ACS com GPS num imóvel com posição só da rua (confirmar em campo): a leitura de campo substitui.
    expect((await h(porRua)).geoPrecision).toBe('LOGRADOURO');
    const naRua = desloca(C, 100, -90);
    await t
      .http()
      .post('/api/acs/sync')
      .set(auth(acs))
      .send({
        operacoes: [
          { tipo: 'VISITA', clientId: randomUUID(), registradoEm: new Date().toISOString(), householdId: porRua, visita: { motivos: ['1'], desfecho: '3', latitude: naRua[1], longitude: naRua[0], precisaoGps: 6 } },
        ],
      })
      .expect(200);
    // Leitura acima de 50 m na visita fica só na visita.
    const naRuaRuim = await cria({ street: 'Av Maranhão', number: '998' });
    await t
      .http()
      .post('/api/territorio/imoveis/geocodificar')
      .set(auth(gestora))
      .send({ ids: [naRuaRuim] })
      .expect(200);
    expect((await h(naRuaRuim)).geoPrecision).toBe('LOGRADOURO');
    await t
      .http()
      .post('/api/acs/sync')
      .set(auth(acs))
      .send({
        operacoes: [
          { tipo: 'VISITA', clientId: randomUUID(), registradoEm: new Date().toISOString(), householdId: naRuaRuim, visita: { motivos: ['1'], desfecho: '3', latitude: naRua[1], longitude: naRua[0], precisaoGps: 80 } },
        ],
      })
      .expect(200);
    expect((await h(naRuaRuim)).geoPrecision).toBe('LOGRADOURO');
    expect(await h(porRua)).toMatchObject({ geoPrecision: 'GPS_CAMPO', geoSource: 'visita', geoAccuracyM: 6 });

    // Nome de bairro que existe em duas localidades é ambíguo: ninguém vai para o centro de um deles.
    await t
      .http()
      .post('/api/territorio/bairros')
      .set(auth(gestora))
      .send({ localityId: localidade2, name: 'Setor Central', geometry: quadrado(desloca(C, 8000, 0), 300) })
      .expect(201);
    const ambiguo = await cria({ street: 'Rua Sem Base', number: '7', district: 'Setor Central' });
    expect(
      (
        await t
          .http()
          .post('/api/territorio/imoveis/geocodificar')
          .set(auth(gestora))
          .send({ ids: [ambiguo] })
          .expect(200)
      ).body.atualizados,
    ).toBe(0);
    // A geocodificação em lote continua de onde parou (proximo/apos), sem repetir sempre os mesmos.
    const lote1 = (await t.http().post('/api/territorio/imoveis/geocodificar').set(auth(gestora)).send({ limite: 1 }).expect(200)).body;
    expect(lote1.analisados).toBe(1);
    expect(lote1.proximo).toEqual(expect.any(String));
    const lote2 = (await t.http().post('/api/territorio/imoveis/geocodificar').set(auth(gestora)).send({ limite: 1, apos: lote1.proximo }).expect(200)).body;
    expect(lote2.analisados).toBe(1);
    expect(lote2.proximo > lote1.proximo).toBe(true);
  });

  it('mapa de casos só para a vigilância, com o quarteirão do caso e os quarteirões no raio do bloqueio', async () => {
    const paciente = (
      await t
        .http()
        .post('/api/patients')
        .set(auth(recepcao))
        .send({
          name: 'Diego Dengue Territorio',
          birthDate: '1985-03-03',
          sex: 'M',
          cpf: completeCpf('483111001'),
          cns: cnsFromBase('28311100100'),
          motherName: 'Mae do Diego',
          phone: '(63) 97777-2525',
          address: { cep: '77405070', street: 'Rua da Saída', number: '25', district: 'Centro', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' },
        })
        .expect(201)
    ).body.id;
    await t
      .http()
      .post('/api/households')
      .set(auth(recepcao))
      .send({ street: 'Rua Mapa', number: '5', latitude: C[1], longitude: C[0], family: { responsibleId: paciente } })
      .expect(201);
    const n = (await t.http().post('/api/vigilancia/notificacoes').set(auth(medica)).send({ patientId: paciente, conditionKey: 'dengue' }).expect(201)).body;
    const hoje = new Date().toISOString().slice(0, 10);
    const ontem = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await t.http().get(`/api/vigilancia/mapa?de=${ontem}&ate=${hoje}`).set(auth(medica)).expect(403);
    await t.http().get(`/api/vigilancia/mapa?de=${ontem}&ate=${hoje}`).set(auth(acs)).expect(403);
    await t.http().get(`/api/vigilancia/mapa?de=${ontem}&ate=${hoje}`).set(auth(gestora)).expect(403);
    const auditadas = await db.auditEntry.count({ where: { action: 'vigilancia.mapa_casos' } });
    const mapa = (await t.http().get(`/api/vigilancia/mapa?de=${ontem}&ate=${hoje}`).set(auth(vig)).expect(200)).body;
    // Sem nome, documento nem endereço; cada consulta auditada.
    expect(JSON.stringify(mapa)).not.toMatch(/Diego|483111001|28311100100|Rua da Saída|Rua Mapa/);
    expect(await db.auditEntry.count({ where: { action: 'vigilancia.mapa_casos' } })).toBe(auditadas + 1);
    // O núcleo de vigilância de outra unidade (hospital) não vê o caso da UBS.
    const nucleo = await t.login('nucleo', 'Hospital Municipal São Lucas', 'NUCLEO_VIGILANCIA');
    const doNucleo = (await t.http().get(`/api/vigilancia/mapa?de=${ontem}&ate=${hoje}`).set(auth(nucleo)).expect(200)).body;
    expect(doNucleo.pontos.map((p: { id: string }) => p.id)).not.toContain(n.id);
    const ponto = mapa.pontos.find((p: { id: string }) => p.id === n.id);
    // A residência notificada (retrato da ficha, com GPS) é a usada no mapa.
    expect(ponto).toMatchObject({ precisao: 'GPS_CAMPO', fonte: 'ficha', blockId: (await quarteiraoPorNumero(localidade, '5')).id });
    expect(mapa.porQuarteirao.find((q: { numero: string }) => q.numero === '5').casos).toBeGreaterThanOrEqual(1);
    const raio = (await t.http().get(`/api/vigilancia/notificacoes/${n.id}/quarteiroes`).set(auth(vig)).expect(200)).body;
    expect(raio).toMatchObject({ regra: 'AUTOMATICO', raioM: 150, precisao: 'GPS_CAMPO' });
    expect(raio.quarteiroes.map((q: { numero: string }) => q.numero).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    await t.http().get(`/api/vigilancia/notificacoes/${n.id}/quarteiroes`).set(auth(medica)).expect(403);
    expect(JSON.stringify(raio)).not.toMatch(/Diego|483111001|Rua da Saída/);
    // O retrato da ficha guarda a precisão da residência.
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).residencePrecision).toBe('GPS_CAMPO');
    // Residência notificada com posição aproximada (face de quadra) e confirmada depois em campo, a poucos metros: no
    // mapa vale a confirmação; a ficha guarda o retrato.
    const casaMapa = await db.household.findFirstOrThrow({ where: { street: 'Rua Mapa' } });
    await db.household.update({ where: { id: casaMapa.id }, data: { geoPrecision: 'FACE' } });
    const faceAntes = (await t.http().post('/api/vigilancia/notificacoes').set(auth(medica)).send({ patientId: paciente, conditionKey: 'chikungunya' }).expect(201)).body;
    expect((await db.notification.findUniqueOrThrow({ where: { id: faceAntes.id } })).residencePrecision).toBe('FACE');
    const confirmada = desloca(C, 20, 0);
    await db.household.update({ where: { id: casaMapa.id }, data: { latitude: confirmada[1], longitude: confirmada[0], geoPrecision: 'GPS_CAMPO' } });
    const raioFace = (await t.http().get(`/api/vigilancia/notificacoes/${faceAntes.id}/quarteiroes`).set(auth(vig)).expect(200)).body;
    expect(raioFace).toMatchObject({ precisao: 'GPS_CAMPO', fonte: 'cadastro', regra: 'AUTOMATICO' });

    // Posição no centro do bairro não vai para os geo campos da ficha (não é a residência).
    const outro = (
      await t
        .http()
        .post('/api/patients')
        .set(auth(recepcao))
        .send({
          name: 'Elisa Dengue Territorio',
          birthDate: '1990-04-04',
          sex: 'F',
          cpf: completeCpf('483111002'),
          cns: cnsFromBase('28311100200'),
          motherName: 'Mae da Elisa',
          phone: '(63) 97777-2626',
          address: { cep: '77405070', street: 'Rua da Saída', number: '26', district: 'Centro', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' },
        })
        .expect(201)
    ).body.id;
    const casaDoBairro = (
      await t
        .http()
        .post('/api/households')
        .set(auth(recepcao))
        .send({ street: 'Rua Sem Número Conhecido', number: '1', family: { responsibleId: outro } })
        .expect(201)
    ).body.id;
    await db.household.update({ where: { id: casaDoBairro }, data: { latitude: C[1], longitude: C[0], geoPrecision: 'LOCALIDADE', geoSource: 'centro-do-bairro' } });
    const n2 = (await t.http().post('/api/vigilancia/notificacoes').set(auth(medica)).send({ patientId: outro, conditionKey: 'dengue' }).expect(201)).body;
    expect(await db.notification.findUniqueOrThrow({ where: { id: n2.id } })).toMatchObject({ residenceLat: null, residenceLng: null, residencePrecision: null });
  });

  it('configuração: raio do bloqueio e numeração por bairro (exige quarteirões ligados a bairros)', async () => {
    // Com malha: a localidade não é extinta e o bairro com quarteirões não é desativado.
    await t.http().patch(`/api/territorio/localidades/${localidade}`).set(auth(gestora)).send({ status: 'EXTINTA' }).expect(422);
    const setorCentral = await db.neighborhood.findFirstOrThrow({ where: { localityId: localidade, name: 'Setor Central', active: true } });
    await t.http().patch(`/api/territorio/bairros/${setorCentral.id}`).set(auth(gestora)).send({ active: false }).expect(422);
    await t.http().patch('/api/territorio/configuracoes').set(auth(gestora)).send({ raioBloqueioM: 30 }).expect(400);
    expect((await t.http().patch('/api/territorio/configuracoes').set(auth(gestora)).send({ raioBloqueioM: 200 }).expect(200)).body.raioBloqueioM).toBe(200);
    await t.http().patch('/api/territorio/configuracoes').set(auth(gestora)).send({ numeracaoQuarteirao: 'BAIRRO' }).expect(422);
    await t.http().patch('/api/territorio/configuracoes').set(auth(acs)).send({ raioBloqueioM: 300 }).expect(403);
    const resumo = (await t.http().get('/api/territorio/resumo').set(auth(acs)).expect(200)).body;
    expect(resumo).toMatchObject({ localidades: 2, quarteiroes: 13, baseDeEnderecos: 5, config: { raioBloqueioM: 200 } });

    // Com todos os quarteirões em bairros, numera por bairro; o mesmo número em outro bairro impede voltar à localidade.
    const semBairro = await db.block.findMany({ where: { active: true, neighborhoodId: null }, select: { localityId: true } });
    for (const l of new Set(semBairro.map((b) => b.localityId))) {
      const nb = await db.neighborhood.create({ data: { localityId: l, name: `Bairro Provisório ${l.slice(-4)}` } });
      await db.block.updateMany({ where: { active: true, neighborhoodId: null, localityId: l }, data: { neighborhoodId: nb.id } });
    }
    await t.http().patch('/api/territorio/configuracoes').set(auth(gestora)).send({ numeracaoQuarteirao: 'BAIRRO' }).expect(200);
    const outro = (await t.http().post('/api/territorio/bairros').set(auth(gestora)).send({ localityId: localidade, name: 'Vila Nova Teste' }).expect(201)).body.id;
    await t
      .http()
      .post('/api/territorio/quarteiroes')
      .set(auth(gestora))
      .send({ localityId: localidade, number: '1', geometry: quadrado(desloca(C, 3000, 3000)) })
      .expect(400);
    await t
      .http()
      .post('/api/territorio/quarteiroes')
      .set(auth(gestora))
      .send({ localityId: localidade, neighborhoodId: outro, number: '1', geometry: quadrado(desloca(C, 3000, 3000)) })
      .expect(201);
    const volta = await t.http().patch('/api/territorio/configuracoes').set(auth(gestora)).send({ numeracaoQuarteirao: 'LOCALIDADE' }).expect(422);
    expect(volta.body.code ?? volta.body.error).toBeDefined();
    expect(JSON.stringify(volta.body)).toContain('repetido');
  });

  it('aplicação do CNEFE: o que a leitura dá chega ao banco campo a campo, o código já gravado em outro município fica de fora e o heap não fica preso (30 mil endereços, ou 4 mil de linhas perto de 4 KB)', async () => {
    const cab =
      'COD_UNICO_ENDERECO;COD_MUNICIPIO;COD_SETOR;NUM_QUADRA;NUM_FACE;CEP;DSC_LOCALIDADE;NOM_TIPO_SEGLOGR;NOM_TITULO_SEGLOGR;NOM_SEGLOGR;NUM_ENDERECO;DSC_MODIFICADOR;NOM_COMP_ELEM1;VAL_COMP_ELEM1;NOM_COMP_ELEM2;VAL_COMP_ELEM2;LATITUDE;LONGITUDE;NV_GEO_COORD;COD_ESPECIE';
    // Endereços inventados, com quadra e lote, sem número (SN), com título na rua e todos os níveis e espécies.
    const linha = (i: number, mun: string, nome = `SINTETICA ${i % 700}`) =>
      [
        `9${String(i).padStart(14, '0')}`,
        mun,
        `${mun}0500000${i % 10}P`,
        String(i % 900).padStart(3, '0'),
        String(i % 9).padStart(3, '0'),
        '77000-000',
        'PLANO DIRETOR SUL',
        'RUA',
        i % 2 ? 'DOUTOR' : '',
        nome,
        i % 5 ? String(i % 3000) : '0',
        i % 5 ? '' : 'SN',
        'QUADRA',
        String(i % 90),
        'LOTE',
        String(i % 40),
        (-10.2 - (i % 1000) / 1e5).toFixed(6),
        (-48.3 - (i % 997) / 1e5).toFixed(6),
        String(1 + (i % 6)),
        String(1 + (i % 8)),
      ].join(';');
    const importar = async (csv: string | Uint8Array, nome: string) => {
      const previa = (
        await t
          .http()
          .post('/api/territorio/importacoes/previa')
          .set(auth(gestora))
          .send({ tipo: 'ENDERECOS', nomeArquivo: nome, arquivoBase64: b64(csv) })
          .expect(200)
      ).body;
      return async () => (await t.http().post(`/api/territorio/importacoes/${previa.id}/aplicar`).set(auth(gestora)).send({}).expect(200)).body;
    };
    const campos = ['externalId', 'ibgeCode', 'sector', 'quadra', 'face', 'cep', 'locality', 'street', 'streetKey', 'number', 'complement', 'quadraKey', 'loteKey', 'latitude', 'longitude', 'level', 'species'] as const;
    const so = (e: Record<(typeof campos)[number], unknown>) => Object.fromEntries(campos.map((k) => [k, e[k]]));

    const csv = [cab, ...Array.from({ length: 30_000 }, (_, i) => linha(i, '1721000'))].join('\r\n');
    const lidos = lerCnefe('1721000_PALMAS.csv', Buffer.from(csv)).enderecos;
    expect(lidos).toHaveLength(30_000);
    const aplicar = await importar(csv, '1721000_PALMAS.csv');
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    // O heap vivo durante a aplicação (o coletor roda a cada 100 ms enquanto ela grava; o maior heap depois dele, menos
    // o de antes) e o que fica preso depois dela. A aplicação relê o arquivo guardado, lote a lote: a lista inteira dos
    // endereços na memória, como na leitura do JSON que a prévia guardava antes, passaria do teto do vivo.
    const medir = async (aplicacao: () => Promise<unknown>, esperado: unknown) => {
      gc();
      gc();
      const antes = process.memoryUsage().heapUsed;
      let vivo = antes;
      const coleta = setInterval(() => {
        gc();
        vivo = Math.max(vivo, process.memoryUsage().heapUsed);
      }, 100);
      try {
        expect(await aplicacao()).toEqual(esperado);
      } finally {
        clearInterval(coleta);
      }
      gc();
      gc();
      const medida = { vivo: (vivo - antes) / MiB, retido: (process.memoryUsage().heapUsed - antes) / MiB };
      console.log('[memória da aplicação do CNEFE]', JSON.stringify({ vivo: +medida.vivo.toFixed(1), retido: +medida.retido.toFixed(1) }));
      return medida;
    };
    // O Prisma guarda os argumentos das últimas 100 chamadas: com os lotes de até 250 endereços ou uns 16 mil
    // caracteres, o que fica preso depois da aplicação tem teto.
    const palmas = await medir(aplicar, { enderecos: 30_000, municipios: ['1721000'] });
    expect(palmas.vivo).toBeLessThan(20);
    expect(palmas.retido).toBeLessThan(40);
    const gravados = await db.addressPoint.findMany({ where: { ibgeCode: '1721000' }, orderBy: { externalId: 'asc' } });
    expect(gravados.map(so)).toEqual(lidos.sort((a, b) => (a.externalId < b.externalId ? -1 : 1)).map(so));
    expect(gravados.every((g) => g.source === 'CNEFE2022' && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab]/.test(g.id))).toBe(true);
    expect(new Set(gravados.map((g) => g.level))).toEqual(new Set([1, 2, 3, 4, 5, 6]));

    // Linhas perto do teto de 4.096 bytes (a rua com 3.700 caracteres, um deles de 3 bytes): o lote para também nos 16
    // mil caracteres, com poucos endereços em cada um.
    const longas = [cab, ...Array.from({ length: 4000 }, (_, i) => linha(100_000 + i, '1718204', `€ ${'SINTETICA '.repeat(370)}${i}`))].join('\r\n');
    const aplicarLongas = await importar(zipSync({ '1718204_PORTO_NACIONAL.csv': Buffer.from(longas) }), '1718204_PORTO_NACIONAL.zip');
    const porto = await medir(aplicarLongas, { enderecos: 4000, municipios: ['1718204'] });
    expect(porto.vivo).toBeLessThan(20);
    expect(porto.retido).toBeLessThan(40);
    const longa = await db.addressPoint.findFirstOrThrow({ where: { ibgeCode: '1718204', externalId: `9${String(103_999).padStart(14, '0')}` } });
    expect(longa.street).toBe(`RUA DOUTOR € ${'SINTETICA '.repeat(370)}3999`);
    expect(await db.addressPoint.count({ where: { ibgeCode: '1718204' } })).toBe(4000);

    // Outro município com um código que já está no banco: esse endereço fica de fora (como no createMany com
    // skipDuplicates), e o outro entra.
    const outro = await importar([cab, linha(0, '1702109'), linha(30_000, '1702109')].join('\r\n'), '1702109_ARAGUAINA.csv');
    expect(await outro()).toEqual({ enderecos: 2, municipios: ['1702109'] });
    expect(await db.addressPoint.count({ where: { ibgeCode: '1721000' } })).toBe(30_000);
    expect((await db.addressPoint.findMany({ where: { ibgeCode: '1702109' } })).map((g) => g.externalId)).toEqual([`9${String(30_000).padStart(14, '0')}`]);
    await db.addressPoint.deleteMany({ where: { ibgeCode: { in: ['1721000', '1702109', '1718204'] } } });
  }, 120_000);

  it('histórico: sem o resumo da prévia e com o resultado sem municipios e erros, também com linhas grandes já gravadas', async () => {
    const quem = (await db.user.findFirstOrThrow({ select: { id: true } })).id;
    // Linhas grandes montadas direto no banco, uns 68 MB no total: dois resumos de uns 16 MB e dois resultados de uns
    // 18 MB, quase tudo nos erros, com municipios e erros (as chaves que a lista tira). A quinta, com um resultado que
    // não é objeto, passa pela projeção sem erro.
    const comResumo = async (nome: string) =>
      (
        await db.$queryRaw<{ id: string }[]>`
          INSERT INTO territory_imports (id, kind, file_name, status, summary, created_by)
          VALUES (gen_random_uuid(), 'ENDERECOS', ${nome}, 'PREVIA',
            jsonb_build_object('total', 110000, 'notas', (SELECT jsonb_agg('Nota sintética ' || lpad(i::text, 6, '0') || repeat('x', 120)) FROM generate_series(1, 110000) i)), ${quem}::uuid)
          RETURNING id::text AS id`
      )[0]!.id;
    const comResultado = async (nome: string) =>
      (
        await db.$queryRaw<{ id: string }[]>`
          INSERT INTO territory_imports (id, kind, file_name, status, summary, result, created_by, applied_by, applied_at)
          VALUES (gen_random_uuid(), 'QUARTEIROES', ${nome}, 'APLICADA', '{}'::jsonb,
            jsonb_build_object('criados', 3, 'atualizados', 1, 'totalErros', 120000, 'avisos', jsonb_build_array('Aviso sintético'),
              'municipios', jsonb_build_array('1709500', '1702109'),
              'erros', (SELECT jsonb_agg(jsonb_build_object('indice', i, 'motivo', 'Motivo sintético ' || repeat('y', 100))) FROM generate_series(1, 120000) i)),
            ${quem}::uuid, ${quem}::uuid, now())
          RETURNING id::text AS id`
      )[0]!.id;
    const resumos = [await comResumo('resumo-grande-1.csv'), await comResumo('resumo-grande-2.csv')];
    const resultados = [await comResultado('resultado-grande-1.geojson'), await comResultado('resultado-grande-2.geojson')];
    const [comTexto] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO territory_imports (id, kind, file_name, status, summary, result, created_by)
      VALUES (gen_random_uuid(), 'BAIRROS', 'resultado-texto.geojson', 'APLICADA', '{}'::jsonb, to_jsonb('texto sintético'::text), ${quem}::uuid)
      RETURNING id::text AS id`;
    const ids = [...resumos, ...resultados, comTexto!.id];
    const tamanhos = await db.$queryRaw<{ id: string; resumo: number; resultado: number }[]>`
      SELECT id::text AS id, octet_length(summary::text) AS resumo, coalesce(octet_length(result::text), 0) AS resultado FROM territory_imports WHERE id = ANY(${ids}::uuid[])`;
    const tamanho = new Map(tamanhos.map((x) => [x.id, x]));
    for (const id of resumos) expect(tamanho.get(id)!.resumo).toBeGreaterThan(15_000_000);
    for (const id of resultados) expect(tamanho.get(id)!.resultado).toBeGreaterThan(15_000_000);

    // O pico da lista: o maior heap amostrado a cada 5 ms e logo antes de cada coleta, menos o de antes do pedido. Só o
    // que a lista mostra sai do banco; ler o resumo ou o resultado inteiro e tirar as chaves no JavaScript passaria do
    // teto com estas linhas.
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    gc();
    gc();
    const antes = process.memoryUsage().heapUsed;
    let pico = antes;
    const amostra = setInterval(() => (pico = Math.max(pico, process.memoryUsage().heapUsed)), 5);
    const coletas = new GCProfiler();
    coletas.start();
    const res = await t.http().get('/api/territorio/importacoes').set(auth(gestora));
    clearInterval(amostra);
    for (const c of coletas.stop()?.statistics ?? []) pico = Math.max(pico, c.beforeGC.heapStatistics.usedHeapSize);
    pico = Math.max(pico, process.memoryUsage().heapUsed);
    console.log('[memória do histórico]', JSON.stringify({ picoMiB: +((pico - antes) / MiB).toFixed(1) }));
    expect(res.status).toBe(200);
    expect((pico - antes) / MiB).toBeLessThan(20);
    expect(Buffer.byteLength(res.text)).toBeLessThan(50 * 1024);
    const lista = res.body as { id: string; result: unknown }[];
    // A mesma lista, na mesma ordem (as 50 mais recentes), e cada linha com as mesmas chaves de antes, menos o summary.
    const ordem = await db.territoryImport.findMany({ orderBy: { createdAt: 'desc' }, take: 50, select: { id: true } });
    expect(lista.map((h) => h.id)).toEqual(ordem.map((o) => o.id));
    for (const h of lista) expect(Object.keys(h).sort()).toEqual(['appliedAt', 'createdAt', 'crs', 'fileName', 'id', 'kind', 'result', 'status']);
    const porId = new Map(lista.map((h) => [h.id, h]));
    for (const [i, id] of resumos.entries()) expect(porId.get(id)).toMatchObject({ kind: 'ENDERECOS', fileName: `resumo-grande-${i + 1}.csv`, status: 'PREVIA', crs: null, result: null, appliedAt: null });
    for (const id of resultados) {
      expect(porId.get(id)).toMatchObject({ kind: 'QUARTEIROES', status: 'APLICADA', appliedAt: expect.any(String) });
      expect(porId.get(id)!.result).toEqual({ criados: 3, atualizados: 1, totalErros: 120000, avisos: ['Aviso sintético'] });
    }
    expect(porId.get(comTexto!.id)!.result).toBe('texto sintético');
    await db.territoryImport.deleteMany({ where: { id: { in: ids } } });
  });

  it('resumo da malha com teto: até 300 propriedades com nome de até 80 caracteres, exemplos de até 100 e tipo desconhecido como outro', async () => {
    const previa = async (fc: unknown) =>
      (
        await t
          .http()
          .post('/api/territorio/importacoes/previa')
          .set(auth(gestora))
          .send({ tipo: 'QUARTEIROES', nomeArquivo: 'teto.geojson', arquivoBase64: b64(JSON.stringify(fc)) })
          .expect(200)
      ).body;
    const guardado = async (id: string) => (await db.territoryImport.findUniqueOrThrow({ where: { id } })).summary;
    const semSrc = 'Sem sistema de referência declarado: considerado WGS 84/SIRGAS 2000 em graus (padrão do GeoJSON).';
    const naoPoligono = 'A geometria precisa ser Polygon ou MultiPolygon';
    const origem = desloca(C, 20_000, 20_000);

    // Arquivo comum, com 5 propriedades: o mesmo resumo de antes do teto, na resposta e no banco.
    const comum = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { QUADRA: '101', BAIRRO: 'JARDIM SINTETICO', LOCALIDADE: '1', OBS: '  com espaço  ', AREA: 6400 }, geometry: quadrado(origem) },
        { type: 'Feature', properties: { QUADRA: '102', BAIRRO: 'JARDIM SINTETICO', LOCALIDADE: '1', OBS: '', AREA: null }, geometry: quadrado(desloca(origem, 100, 0)) },
        { type: 'Feature', properties: { QUADRA: '103' }, geometry: null },
        { type: 'Feature', properties: { QUADRA: '104' }, geometry: { type: 'Point', coordinates: desloca(origem, 200, 0) } },
      ],
    };
    const resumoComum = {
      formato: 'GEOJSON',
      src: 'EPSG:4326',
      total: 4,
      validas: 2,
      invalidas: [
        { indice: 3, motivo: naoPoligono },
        { indice: 4, motivo: naoPoligono },
      ],
      totalInvalidas: 2,
      tipos: { Polygon: 2, 'sem geometria': 1, Point: 1 },
      propriedades: [
        { nome: 'QUADRA', exemplos: ['101', '102'] },
        { nome: 'BAIRRO', exemplos: ['JARDIM SINTETICO'] },
        { nome: 'LOCALIDADE', exemplos: ['1'] },
        { nome: 'OBS', exemplos: ['com espaço'] },
        { nome: 'AREA', exemplos: ['6400'] },
      ],
      sugestao: { numero: 'QUADRA', nome: 'BAIRRO', localidade: 'LOCALIDADE', bairro: 'BAIRRO' },
      avisos: [semSrc],
    };
    const p1 = await previa(comum);
    expect(p1).toEqual({ id: expect.any(String), tipo: 'QUARTEIROES', ...resumoComum });
    expect(await guardado(p1.id)).toEqual(resumoComum);

    // 400 propriedades: uma com nome de 81 caracteres (o mapeamento não aceita), uma de 80, um exemplo de 500
    // caracteres, outro com um emoji no ponto do corte e, depois das 300 primeiras, a que a sugestão acharia (QUADRA).
    // A segunda feição tem um tipo de geometria que não existe no GeoJSON.
    const nome81 = 'L'.repeat(81);
    const nome80 = 'C'.repeat(80);
    const propriedades: Record<string, unknown> = { [nome81]: 'longo', [nome80]: 'oitenta', NOME: 'a'.repeat(500), EMOJI: `${'b'.repeat(99)}${'😀'.repeat(200)}` };
    for (let i = 1; i <= 395; i++) propriedades[`P${String(i).padStart(3, '0')}`] = `valor ${i}`;
    propriedades.QUADRA = '7';
    expect(Object.keys(propriedades)).toHaveLength(400);
    const grande = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: propriedades, geometry: quadrado(desloca(origem, 0, 1000)) },
        { type: 'Feature', properties: { QUADRA: '8' }, geometry: { type: 'Circulo', coordinates: desloca(origem, 0, 1100) } },
      ],
    };
    const p2 = await previa(grande);
    const lista = p2.propriedades as { nome: string; exemplos: string[] }[];
    expect(lista.map((p) => p.nome)).toEqual([nome80, 'NOME', 'EMOJI', ...Array.from({ length: 297 }, (_, i) => `P${String(i + 1).padStart(3, '0')}`)]);
    expect(lista.every((p) => p.nome.length <= 80 && p.exemplos.every((e) => e.length <= 100))).toBe(true);
    expect(lista.slice(0, 3)).toEqual([
      { nome: nome80, exemplos: ['oitenta'] },
      { nome: 'NOME', exemplos: ['a'.repeat(100)] },
      { nome: 'EMOJI', exemplos: ['b'.repeat(99)] },
    ]);
    expect(p2).toMatchObject({ total: 2, validas: 1, totalInvalidas: 1, invalidas: [{ indice: 2, motivo: naoPoligono }], tipos: { Polygon: 1, outro: 1 } });
    expect(Object.keys(p2.tipos).sort()).toEqual(['Polygon', 'outro']);
    // A sugestão olha só a lista cortada: o QUADRA, depois do teto, não é sugerido.
    expect(p2.sugestao).toEqual({ nome: 'NOME' });
    expect(p2.avisos).toEqual([semSrc, 'Algumas propriedades ficaram fora da lista (mais de 300, ou com nome de mais de 80 caracteres, que o mapeamento não aceita).']);
    const resumo = { ...p2 };
    delete resumo.id;
    delete resumo.tipo;
    expect(await guardado(p2.id)).toEqual(resumo);
  });

  /** CSV do CNEFE com endereços inventados: código, município, nível, espécie e latitude dados. */
  const CAB_CNEFE =
    'COD_UNICO_ENDERECO;COD_MUNICIPIO;COD_SETOR;NUM_QUADRA;NUM_FACE;CEP;DSC_LOCALIDADE;NOM_TIPO_SEGLOGR;NOM_TITULO_SEGLOGR;NOM_SEGLOGR;NUM_ENDERECO;DSC_MODIFICADOR;NOM_COMP_ELEM1;VAL_COMP_ELEM1;LATITUDE;LONGITUDE;NV_GEO_COORD;COD_ESPECIE';
  const linhaCnefe = (id: string, mun: string, nivel = '1', especie = '1', lat = '-11.729800') =>
    [id, mun, `${mun}05000001P`, '012', '003', '77400-000', 'SETOR SINTETICO', 'RUA', '', `SINTETICA ${id}`, '15', '', 'QUADRA', '7', lat, '-49.068600', nivel, especie].join(';');
  const aplicarImportacao = (id: string, corpo: object = {}) => t.http().post(`/api/territorio/importacoes/${id}/aplicar`).set(auth(gestora)).send(corpo);

  it('prévia do CNEFE: guarda o arquivo enviado (o CSV ou o zip), com o mesmo resumo, e a aplicação relê esse arquivo', async () => {
    const storage = t.app.get(StorageService);
    // Dois municípios (o 3550308 tem unidade cadastrada), os níveis de 0 (vazio) a 3, uma linha sem coordenada
    // (ignorada), um código repetido (uma linha por espécie), uma espécie que não é número e a marca do UTF-8.
    const csv = Buffer.from(
      '\ufeff' +
        [
          CAB_CNEFE,
          linhaCnefe('81', '1799901', '1', '1'),
          linhaCnefe('82', '1799901', '', '2'),
          linhaCnefe('82', '1799901', '1', '3'),
          linhaCnefe('83', '3550308', '2', 'X'),
          linhaCnefe('84', '3550308', '3', '1', ''),
          linhaCnefe('85', '1799901', '3', '1'),
        ].join('\r\n') +
        '\r\n',
    );
    const resumo = {
      total: 4,
      ignorados: 1,
      municipios: ['1799901', '3550308'],
      niveis: { 0: 1, 1: 1, 2: 1, 3: 1 },
      avisos: ['O arquivo é de município(s) sem unidade cadastrada: 1799901'],
      fonte: 'IBGE, Censo Demográfico 2022 (CNEFE)',
    };
    // O mesmo que a leitura do arquivo inteiro dá (a prévia de antes contava sobre lerCnefe).
    const lido = lerCnefe('1799901_SINTETICO.csv', csv);
    expect([lido.enderecos.length, lido.ignorados, lido.municipios]).toEqual([resumo.total, resumo.ignorados, resumo.municipios]);
    expect(lido.enderecos.map((e) => e.level)).toEqual([1, 0, 2, 3]);

    const zip = Buffer.from(zipSync({ '1799901_SINTETICO.csv': csv }));
    const previas: Record<string, string> = {};
    for (const [nome, enviado, extensao] of [
      ['1799901_SINTETICO.csv', csv, 'csv'],
      ['1799901_SINTETICO.ZIP', zip, 'zip'],
    ] as const) {
      const previa = (
        await t
          .http()
          .post('/api/territorio/importacoes/previa')
          .set(auth(gestora))
          .send({ tipo: 'ENDERECOS', nomeArquivo: nome, arquivoBase64: enviado.toString('base64') })
          .expect(200)
      ).body;
      expect(previa).toEqual({ id: expect.any(String), tipo: 'ENDERECOS', ...resumo });
      const gravada = await db.territoryImport.findUniqueOrThrow({ where: { id: previa.id } });
      expect(gravada).toMatchObject({ status: 'PREVIA', kind: 'ENDERECOS', fileName: nome, summary: resumo });
      // O arquivo enviado, byte a byte, com a terminação que diz o leitor.
      expect(gravada.storageKey).toBe(`territorio/${t.slug}/importacoes/${previa.id}.cnefe.${extensao}`);
      expect((await storage.get(gravada.storageKey!)).equals(enviado)).toBe(true);
      previas[extensao] = previa.id;
    }

    // A aplicação relê o arquivo guardado e grava os valores que a de antes lia do JSON da prévia (a espécie que não é
    // número fica nula), campo a campo.
    const campos = ['externalId', 'ibgeCode', 'sector', 'quadra', 'face', 'cep', 'locality', 'street', 'streetKey', 'number', 'complement', 'quadraKey', 'loteKey', 'latitude', 'longitude', 'level', 'species'] as const;
    const so = (e: Record<(typeof campos)[number], unknown>) => Object.fromEntries(campos.map((k) => [k, e[k]]));
    const esperados = (JSON.parse(JSON.stringify(lido.enderecos)) as Record<(typeof campos)[number], unknown>[]).map(so);
    expect(esperados.map((e) => e.species)).toEqual([1, 2, null, 1]);
    for (const extensao of ['zip', 'csv']) {
      expect((await aplicarImportacao(previas[extensao]!).expect(200)).body).toEqual({ enderecos: 4, municipios: ['1799901', '3550308'] });
      const gravados = await db.addressPoint.findMany({ where: { ibgeCode: { in: ['1799901', '3550308'] } }, orderBy: { externalId: 'asc' } });
      expect(gravados.map(so)).toEqual(esperados);
      expect(await db.territoryImport.findUniqueOrThrow({ where: { id: previas[extensao]! }, select: { status: true, result: true } })).toEqual({
        status: 'APLICADA',
        result: { enderecos: 4, municipios: ['1799901', '3550308'] },
      });
    }
    await db.addressPoint.deleteMany({ where: { ibgeCode: { in: ['1799901', '3550308'] } } });
  });

  it('prévia do CNEFE gravada antes da leitura linha a linha (os endereços em JSON): a aplicação responde 422 e a prévia fica aberta', async () => {
    const tenantId = (await t.app.get(TenantsService).resolve(t.slug)).id;
    const cargas = CargasDoProcesso.atual;
    const csv = [CAB_CNEFE, linhaCnefe('91', '1799902')].join('\r\n');
    const previa = (
      await t
        .http()
        .post('/api/territorio/importacoes/previa')
        .set(auth(gestora))
        .send({ tipo: 'ENDERECOS', nomeArquivo: '1799902_SINTETICO.csv', arquivoBase64: b64(csv) })
        .expect(200)
    ).body;
    // Como a prévia de antes deixava: a chave .json, com os endereços lidos em JSON.
    const chaveAntiga = `territorio/${t.slug}/importacoes/${previa.id}.json`;
    await db.$executeRaw`UPDATE territory_imports SET storage_key = ${chaveAntiga} WHERE id = ${previa.id}::uuid`;
    await t.app.get(StorageService).put(chaveAntiga, Buffer.from(JSON.stringify(lerCnefe('1799902_SINTETICO.csv', Buffer.from(csv)).enderecos)), 'application/json');
    expect((await aplicarImportacao(previa.id).expect(422)).body).toMatchObject({
      code: 'PREVIA_VENCIDA',
      message: 'A prévia foi feita antes de uma atualização do sistema: envie o arquivo de novo',
    });
    // Sem trava e sem a vez: a prévia continua aberta, nada foi gravado e a vez está livre.
    expect([cargas.total, cargas.porTenant.get(tenantId)]).toEqual([0, undefined]);
    expect(await db.territoryImport.findUniqueOrThrow({ where: { id: previa.id }, select: { status: true, appliedAt: true, result: true } })).toEqual({ status: 'PREVIA', appliedAt: null, result: null });
    expect(await db.addressPoint.count({ where: { ibgeCode: '1799902' } })).toBe(0);
  });

  it('a prévia e a aplicação (do CNEFE e das malhas) tomam a vez do processo e a soltam no fim, com sucesso ou com erro', async () => {
    const tenantId = (await t.app.get(TenantsService).resolve(t.slug)).id;
    const cargas = CargasDoProcesso.atual;
    const livre = () => expect([cargas.total, cargas.porTenant.get(tenantId)]).toEqual([0, undefined]);
    const previa = (corpo: object) => t.http().post('/api/territorio/importacoes/previa').set(auth(gestora)).send(corpo);
    const status = async (id: string) => (await db.territoryImport.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
    const cnefe = { tipo: 'ENDERECOS', nomeArquivo: '1799903_SINTETICO.csv', arquivoBase64: b64([CAB_CNEFE, linhaCnefe('93', '1799903')].join('\r\n')) };
    const malha = {
      tipo: 'LOCALIDADES',
      nomeArquivo: 'localidade-da-vez.geojson',
      arquivoBase64: b64(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: { CODIGO: '9901', NOME: 'Vila Sintética da Vez' }, geometry: { type: 'Point', coordinates: desloca(C, -30_000, 20_000) } }],
        }),
      ),
    };
    const mapeamento = { mapeamento: { codigo: 'CODIGO', nome: 'NOME' } };
    const abertaCnefe = (await previa(cnefe).expect(200)).body.id as string;
    livre();
    const abertaMalha = (await previa(malha).expect(200)).body.id as string;
    livre();

    // Com outra carga da instituição (a migração, a SIGTAP, a vigilância ou as planilhas do CNES) e com o processo no
    // teto (duas cargas de outras instituições): 409, sem ler o arquivo nem aplicar; as prévias continuam abertas.
    for (const [ocupar, message] of [
      [() => [cargas.reservar(tenantId)], MSG_ENVIO_DO_TENANT],
      [() => [cargas.reservar('outra-instituicao-a'), cargas.reservar('outra-instituicao-b')], MSG_SERVIDOR_OCUPADO],
    ] as const) {
      const soltar = ocupar();
      try {
        for (const corpo of [cnefe, malha]) expect((await previa(corpo).expect(409)).body).toMatchObject({ code: 'IMPORTACAO_SERVIDOR_OCUPADO', message });
        expect((await aplicarImportacao(abertaCnefe).expect(409)).body).toMatchObject({ code: 'IMPORTACAO_SERVIDOR_OCUPADO', message });
        expect((await aplicarImportacao(abertaMalha, mapeamento).expect(409)).body).toMatchObject({ code: 'IMPORTACAO_SERVIDOR_OCUPADO', message });
      } finally {
        soltar.forEach((s) => s());
      }
      livre();
      expect([await status(abertaCnefe), await status(abertaMalha)]).toEqual(['PREVIA', 'PREVIA']);
    }
    expect(await db.addressPoint.count({ where: { ibgeCode: '1799903' } })).toBe(0);
    expect(await db.locality.findFirst({ where: { code: '9901' } })).toBeNull();

    // Com a vaga solta, as duas passam, e a vez é solta depois do 200 e do 400 (o arquivo é lido dentro da vez).
    expect((await aplicarImportacao(abertaCnefe).expect(200)).body).toEqual({ enderecos: 1, municipios: ['1799903'] });
    livre();
    expect((await aplicarImportacao(abertaMalha, mapeamento).expect(200)).body).toMatchObject({ criadas: 1, atualizadas: 0, totalErros: 0 });
    livre();
    expect(await db.locality.findFirst({ where: { code: '9901' }, select: { name: true } })).toEqual({ name: 'Vila Sintética da Vez' });
    const comControle = { ...cnefe, arquivoBase64: b64([CAB_CNEFE, linhaCnefe('94\x01', '1799903')].join('\r\n')) };
    expect((await previa(comControle).expect(400)).body).toMatchObject({
      code: 'ARQUIVO_INVALIDO',
      message: 'A linha 2 do CSV tem um caractere de controle: confira se o arquivo é o CSV do CNEFE do município, em UTF-8.',
    });
    livre();
    // O arquivo guardado que não passa mais na leitura (trocado no armazenamento): 400, e a prévia continua aberta.
    const trocada = (await previa(cnefe).expect(200)).body.id as string;
    livre();
    const chave = (await db.territoryImport.findUniqueOrThrow({ where: { id: trocada } })).storageKey!;
    await t.app.get(StorageService).put(chave, Buffer.from([CAB_CNEFE, linhaCnefe('95', '17999')].join('\r\n')), 'text/csv');
    expect((await aplicarImportacao(trocada).expect(400)).body).toMatchObject({
      code: 'ARQUIVO_INVALIDO',
      message: 'A linha 2 do CSV tem o código do município fora do formato do IBGE (7 algarismos): confira se o arquivo é o CSV do CNEFE.',
    });
    livre();
    expect(await db.territoryImport.findUniqueOrThrow({ where: { id: trocada }, select: { status: true, appliedAt: true } })).toEqual({ status: 'PREVIA', appliedAt: null });
    // Os dois 422 (a importação já aplicada e a prévia de antes da leitura linha a linha) saem antes de o serviço
    // tomar a vez: aqui, livre() só confere que nada ficou reservado.
    expect((await aplicarImportacao(abertaCnefe).expect(422)).body.code).toBe('JA_APLICADA');
    livre();
    await db.$executeRaw`UPDATE territory_imports SET storage_key = ${`territorio/${t.slug}/importacoes/${trocada}.json`} WHERE id = ${trocada}::uuid`;
    expect((await aplicarImportacao(trocada).expect(422)).body.code).toBe('PREVIA_VENCIDA');
    livre();
    await db.addressPoint.deleteMany({ where: { ibgeCode: '1799903' } });
  });
});
