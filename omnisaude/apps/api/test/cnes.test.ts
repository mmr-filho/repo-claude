import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { demoFixtures } from '@omnisaude/database';
import { CNES_PENDENTE, completeCpf } from '@omnisaude/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { CargasDoProcesso, MSG_ENVIO_DO_TENANT, MSG_SERVIDOR_OCUPADO } from '../src/core/raw-body';
import { StorageService } from '../src/core/storage.service';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { startMocks } from './mocks';

const enabled = await pgAvailable();

type Row = { cnes: string; action: string; [k: string]: unknown };

describe.runIf(enabled)('importação do CNES', () => {
  let t: TestApp;
  let mocks: Awaited<ReturnType<typeof startMocks>>;
  let gestora: string;
  let importId = '';
  let stagedId = '';
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const apply = (id: string, body: object = {}) => t.http().post(`/api/admin/cnes/imports/${id}/aplicar`).set(auth(gestora)).send(body);

  beforeAll(async () => {
    mocks = await startMocks();
    t = await startTestApp('cnes', { CNES_API_URL: mocks.url });
    gestora = await t.login('gestora', 'UBS Centro', 'GESTOR');
  });
  afterAll(async () => {
    await t?.close();
    await mocks?.close();
  });

  it('busca os estabelecimentos do município no DATASUS e concilia com as unidades cadastradas', async () => {
    const res = await t.http().post('/api/admin/cnes/estabelecimentos/previa').set(auth(gestora)).send({ ibgeCode: '1709500' }).expect(200);
    expect(res.body.ibgeCode).toBe('170950');
    expect(res.body.summary).toMatchObject({ total: 8, publicos: 6, privadosSus: 0, novos: 6, atualizar: 1, inativos: 1, foraDoCnes: 8 });
    const rows = res.body.rows as Row[];
    const ubs = rows.find((r) => r.cnes === '9000011')!;
    expect(ubs).toMatchObject({ action: 'atualizar', name: 'UBS Centro', existing: { name: 'UBS Centro', type: 'UBS' } });
    expect(ubs.changes).toEqual(expect.arrayContaining(['e-mail', 'coordenadas']));
    expect(rows.find((r) => r.cnes === '3331326')).toMatchObject({ action: 'novo', suggestedType: 'UPA', isPublic: true, name: 'UPA Dra. Márcia Mucky', openingHours: '24 horas', preselected: true, management: 'M' });
    expect(rows.find((r) => r.cnes === '2786109')).toMatchObject({ suggestedType: 'HOSPITAL', management: 'E', address: 'Av Para, 1800 - Centro - CEP 77403-010' });
    expect(rows.find((r) => r.cnes === '0549126')).toMatchObject({ suggestedType: null, name: 'Coordenadoria de Vigilância Epidemiológica', openingHours: 'Manhã e tarde' });
    expect(rows.find((r) => r.cnes === '9695214')).toMatchObject({ isPublic: false, preselected: false });
    expect(rows.find((r) => r.cnes === '2546523')?.action).toBe('inativo');
    expect(res.body.missing.map((m: { cnes: string }) => m.cnes)).not.toContain('9000011');
    // Sem unidade sem CNES, nada a completar nem a sugerir.
    expect(res.body.pendente).toBeNull();
    expect(rows.some((r) => r.sugestao)).toBe(false);
    importId = res.body.importId;
    await t.http().post('/api/admin/cnes/estabelecimentos/previa').set(auth(gestora)).send({ ibgeCode: '9999999' }).expect(404);
  });

  it('aplica só o selecionado, pede o tipo quando não há sugestão e completa a unidade existente sem renomear', async () => {
    const denied = await apply(importId, { cnes: ['0549126'] }).expect(422);
    expect(denied.body.code).toBe('TIPO_NECESSARIO');
    const res = await apply(importId, { cnes: ['9000011', '3331326', '2786109', '0549126', '2546523'], types: { '0549126': 'VIGILANCIA_SAUDE' } }).expect(200);
    expect([...res.body.created].sort()).toEqual(['Coordenadoria de Vigilância Epidemiológica', 'Hospital Regional de Gurupi', 'UPA Dra. Márcia Mucky']);
    expect(res.body.updated).toEqual(['UBS Centro']);
    const units = (await t.http().get('/api/admin/units').set(auth(gestora)).expect(200)).body as Record<string, unknown>[];
    expect(units.find((u) => u.cnes === '3331326')).toMatchObject({ type: 'UPA', source: 'CNES', openingHours: '24 horas', latitude: -11.74, cnesTypeCode: '73', ibgeCode: '1709500' });
    expect(units.find((u) => u.cnes === '2786109')).toMatchObject({ type: 'HOSPITAL', management: 'E', legalNature: '1023' });
    expect(units.find((u) => u.cnes === '0549126')).toMatchObject({ type: 'VIGILANCIA_SAUDE' });
    expect(units.find((u) => u.cnes === '9000011')).toMatchObject({ name: 'UBS Centro', email: 'ubs.centro@gurupi.to.gov.br', cnesTypeCode: '02', susAmbulatory: true });
    expect(units.find((u) => u.cnes === '2546523')).toBeUndefined();
    // A prévia já aplicada não pode ser reaplicada; o histórico guarda o resultado.
    await apply(importId, { cnes: ['9000011'] }).expect(409);
    const list = await t.http().get('/api/admin/cnes/imports').set(auth(gestora)).expect(200);
    expect(list.body[0]).toMatchObject({ kind: 'ESTABELECIMENTOS', status: 'APLICADA', summary: { aplicado: { criadas: 3, atualizadas: 1 } } });
  });

  it('importa equipes por planilha', async () => {
    const csv = ['ine;tipo;nome;cnes;area', '0000123456;70;eSF Vila Nova;3331326;01', '0000123457;eSB;;9000011;01', '0000123458;99;Tipo ruim;9000011;', '0000123459;70;Sem unidade;1111111;'].join('\n');
    const prev = await t.http().post('/api/admin/cnes/equipes/previa').set(auth(gestora)).send({ csv }).expect(200);
    expect(prev.body.summary).toMatchObject({ linhas: 4, novas: 2, atualizar: 0, erros: 2 });
    expect(prev.body.rows[1]).toMatchObject({ typeCode: '71', name: 'eSB UBS Centro', unitName: 'UBS Centro', status: 'nova' });
    expect(prev.body.rows[2].errors[0]).toMatch(/tipo de equipe/);
    const res = await apply(prev.body.importId).expect(200);
    expect(res.body.created).toHaveLength(2);
    const teams = await t.http().get('/api/admin/teams').set(auth(gestora)).expect(200);
    // A demonstração já traz equipes próprias (ESF Centro I, Saúde Bucal e eMulti); conferimos só as importadas.
    expect(
      teams.body
        .map((x: { ine: string }) => x.ine)
        .filter((ine: string) => ine.startsWith('00001234'))
        .sort(),
    ).toEqual(['0000123456', '0000123457']);
    expect(teams.body.find((x: { ine: string }) => x.ine === '0000123456')).toMatchObject({ typeLabel: expect.stringContaining('eSF'), unitName: 'UPA Dra. Márcia Mucky', members: 0 });
  });

  it('importa profissionais por planilha: cria acesso, lota quem já existe e deixa pré-cadastro sem CPF', async () => {
    const novo = completeCpf('300000001');
    const medica = demoFixtures.STAFF.find((s) => s.key === 'medica')!;
    const csv = [
      'cpf;cns;nome;cbo;cnes;ine;papel;conselho;email',
      `${novo};;Helena Prado Enfermeira;223505;3331326;0000123456;;COREN-TO 555;Helena@Gurupi.to.gov.br`,
      `${medica.cpf};;${medica.name};225125;3331326;0000123456;MEDICO;;`,
      ';;Pedro Alves Agente;515105;9000011;0000123457;;;',
      '111.111.111-11;;CPF Invalido Teste;223505;3331326;;;;',
    ].join('\n');
    const prev = await t.http().post('/api/admin/cnes/profissionais/previa').set(auth(gestora)).send({ csv }).expect(200);
    expect(prev.body.summary).toMatchObject({ linhas: 4, acessos: 1, existentes: 1, preCadastro: 1, erros: 1 });
    expect(prev.body.rows[0]).toMatchObject({ role: 'ENFERMAGEM', unitName: 'UPA Dra. Márcia Mucky', teamFound: true, status: 'acesso', email: 'helena@gurupi.to.gov.br' });
    expect(prev.body.rows[2]).toMatchObject({ role: 'ACS', status: 'pre_cadastro', cboLabel: 'Agente comunitário de saúde' });
    expect(prev.body.rows[3].errors).toContain('CPF inválido');

    const res = await apply(prev.body.importId, { createAccess: true }).expect(200);
    expect(res.body.access).toHaveLength(1);
    expect(res.body.access[0]).toMatchObject({ cpf: novo, name: 'Helena Prado Enfermeira' });
    expect(res.body.linked).toEqual([medica.name]);
    expect(res.body.staged).toEqual(['Pedro Alves Agente']);
    expect(res.body.errors).toHaveLength(1);

    const login = await t.http().post('/api/auth/login').send({ tenant: t.slug, cpf: novo, password: res.body.access[0].provisionalPassword }).expect(200);
    expect(login.body.assignments[0]).toMatchObject({ unitName: 'UPA Dra. Márcia Mucky', role: 'ENFERMAGEM' });
    const carla = (await t.http().get('/api/admin/users?q=Carla').set(auth(gestora)).expect(200)).body[0];
    expect(carla.assignments.filter((a: { active: boolean }) => a.active).map((a: { unitName: string }) => a.unitName)).toContain('UPA Dra. Márcia Mucky');
    const teams = await t.http().get('/api/admin/teams').set(auth(gestora)).expect(200);
    expect(teams.body.find((x: { ine: string }) => x.ine === '0000123456').members).toBe(2);
    expect(teams.body.find((x: { ine: string }) => x.ine === '0000123457').members).toBe(1);
    const staged = await t.http().get('/api/admin/cnes/pre-cadastro').set(auth(gestora)).expect(200);
    expect(staged.body).toHaveLength(1);
    expect(staged.body[0]).toMatchObject({ name: 'Pedro Alves Agente', suggestedRole: 'ACS', unitName: 'UBS Centro', ine: '0000123457' });
    stagedId = staged.body[0].id;
  });

  it('completa o pré-cadastro ao criar o acesso e passa a equipe para o usuário', async () => {
    const units = (await t.http().get('/api/admin/units').set(auth(gestora)).expect(200)).body as { id: string; cnes: string }[];
    const ubs = units.find((u) => u.cnes === '9000011')!;
    await t
      .http()
      .post('/api/admin/users')
      .set(auth(gestora))
      .send({ cpf: completeCpf('300000002'), name: 'Pedro Alves Agente', stagedId, assignments: [{ unitId: ubs.id, role: 'ACS', cbo: '515105' }] })
      .expect(201);
    expect((await t.http().get('/api/admin/cnes/pre-cadastro').set(auth(gestora)).expect(200)).body).toHaveLength(0);
    const teams = await t.http().get('/api/admin/teams').set(auth(gestora)).expect(200);
    expect(teams.body.find((x: { ine: string }) => x.ine === '0000123457').members).toBe(1);
    // Um pré-cadastro pode ser descartado.
    const csv = 'nome;cbo;cnes\nFulano Descartado Teste;515105;9000011';
    const prev = await t.http().post('/api/admin/cnes/profissionais/previa').set(auth(gestora)).send({ csv }).expect(200);
    await apply(prev.body.importId, { createAccess: false }).expect(200);
    const pending = (await t.http().get('/api/admin/cnes/pre-cadastro?q=Descartado').set(auth(gestora)).expect(200)).body;
    expect(pending).toHaveLength(1);
    await t.http().patch(`/api/admin/cnes/pre-cadastro/${pending[0].id}/ignorar`).set(auth(gestora)).expect(200);
    expect((await t.http().get('/api/admin/cnes/pre-cadastro?q=Descartado').set(auth(gestora)).expect(200)).body).toHaveLength(0);
    const modelo = await t.http().get('/api/admin/cnes/modelos/profissionais').set(auth(gestora)).expect(200);
    expect(modelo.body.content.split('\n')[0]).toBe('cpf;cns;nome;cbo;cnes;ine;papel;conselho;email;telefone');
    // A aspa que não fecha leva o resto da planilha para um valor só: acima de 65.536 caracteres, 422 com a linha.
    const semAspa = `nome;cbo;cnes\nFulano Descartado Teste;515105;9000011\n"Beltrano Sem Aspa;515105;9000011\n${'Ciclano Teste;515105;9000011\n'.repeat(2400)}`;
    for (const rota of ['profissionais', 'equipes']) {
      const recusa = await t.http().post(`/api/admin/cnes/${rota}/previa`).set(auth(gestora)).send({ csv: semAspa }).expect(422);
      expect(recusa.body).toMatchObject({
        code: 'PLANILHA_INVALIDA',
        message: 'O registro da linha 3 passa de 65.536 caracteres: confira se falta a aspa que fecha um valor (sem ela, o resto da planilha vira um valor só).',
      });
    }
  });

  describe('a unidade sem CNES (criada pela plataforma sem o número)', () => {
    let db: Awaited<ReturnType<TenantsService['client']>>;
    let pendente: { id: string; name: string };
    let previaId = '';
    const unidades = async () => (await t.http().get('/api/admin/units?includeInactive=true').set(auth(gestora)).expect(200)).body as Record<string, unknown>[];

    beforeAll(async () => {
      const tenants = t.app.get(TenantsService);
      db = await tenants.client((await tenants.resolve(t.slug)).id);
      // Com telefone e sem endereço: a importação só preenche o que está vazio. O tipo é o escolhido na criação.
      pendente = await db.unit.create({ data: { name: 'Policlínica Ulisses do Centro', type: 'POLICLINICA', cnes: CNES_PENDENTE, ibgeCode: '1709500', phone: '6333159999' } });
      const cpf = demoFixtures.STAFF.find((s) => s.key === 'gestora')!.cpf;
      const user = await db.user.findFirstOrThrow({ where: { cpf } });
      await db.userAssignment.create({ data: { userId: user.id, unitId: pendente.id, role: 'GESTOR', cbo: '131205' } });
    });

    it('a prévia pergunta qual estabelecimento do CNES é ela e sugere os de nome parecido', async () => {
      const res = await t.http().post('/api/admin/cnes/estabelecimentos/previa').set(auth(gestora)).send({ ibgeCode: '1709500' }).expect(200);
      expect(res.body.pendente).toEqual({ id: pendente.id, nome: 'Policlínica Ulisses do Centro', tipo: 'POLICLINICA' });
      const rows = res.body.rows as (Row & { sugestao: boolean })[];
      // "Ulisses" e "Centro" em comum; a UBS Centro também tem "Centro", mas o CNES dela já é de uma unidade.
      expect(
        rows
          .filter((r) => r.sugestao)
          .map((r) => r.cnes)
          .sort(),
      ).toEqual(['2546434', '9695214']);
      expect(rows.find((r) => r.cnes === '9000011')).toMatchObject({ sugestao: false, existing: { name: 'UBS Centro' } });
      // A sugestão pode ser a própria unidade: não vem marcada para virar unidade nova (o público continuaria).
      expect(rows.find((r) => r.cnes === '2546434')).toMatchObject({ isPublic: true, action: 'novo', preselected: false });
      expect(rows.find((r) => r.cnes === '8395594')).toMatchObject({ isPublic: true, action: 'novo', preselected: true, sugestao: false });
      // Ela tem o aviso próprio: não entra na lista das unidades que não constam no CNES.
      expect(res.body.missing.map((m: { id: string }) => m.id)).not.toContain(pendente.id);
      expect(res.body.summary.foraDoCnes).toBe(res.body.missing.length);
      previaId = res.body.importId;
    });

    it('recusa o CNES de outra unidade, o estabelecimento fora da prévia e a unidade que deixou de estar sem CNES, sem aplicar nada', async () => {
      const antes = (await unidades()).length;
      const outra = await apply(previaId, { cnes: ['2546434'], completarPendente: '3331326' }).expect(409);
      expect(outra.body).toMatchObject({
        code: 'CNES_EM_USO',
        message: 'O CNES 3331326 já é da unidade UPA Dra. Márcia Mucky: escolha outro estabelecimento para completar a unidade Policlínica Ulisses do Centro.',
      });
      expect((await apply(previaId, { completarPendente: '2546523' }).expect(422)).body.code).toBe('ESTABELECIMENTO_INVALIDO');
      expect((await apply(previaId, { completarPendente: '1234567' }).expect(422)).body.code).toBe('ESTABELECIMENTO_INVALIDO');
      // Alguém informou o número em Unidades depois da prévia.
      await t.http().patch(`/api/admin/units/${pendente.id}`).set(auth(gestora)).send({ cnes: '9000990' }).expect(200);
      const ja = await apply(previaId, { completarPendente: '2546434' }).expect(409);
      expect(ja.body).toMatchObject({ code: 'UNIDADE_NAO_PENDENTE', message: 'A unidade Policlínica Ulisses do Centro não está mais sem CNES (já tem o 9000990): busque no CNES de novo.' });
      await db.unit.update({ where: { id: pendente.id }, data: { cnes: CNES_PENDENTE } });
      // Nada mudou e a prévia continua aberta.
      expect((await unidades()).length).toBe(antes);
      expect((await db.cnesImport.findUniqueOrThrow({ where: { id: previaId } })).status).toBe('PREVIA');
      expect((await db.unit.findUniqueOrThrow({ where: { id: pendente.id } })).cnes).toBe(CNES_PENDENTE);
    });

    it('com a escolha, a linha completa a unidade sem CNES: mesmo id, gestor lotado, tipo e nome mantidos, só o vazio preenchido', async () => {
      const res = await apply(previaId, { cnes: [], completarPendente: '2546434' }).expect(200);
      expect(res.body).toMatchObject({ created: [], updated: [], completada: { id: pendente.id, nome: 'Policlínica Ulisses do Centro', cnes: '2546434' } });
      const todas = await unidades();
      expect(todas.filter((u) => u.cnes === '2546434').map((u) => u.id)).toEqual([pendente.id]);
      expect(todas.find((u) => u.id === pendente.id)).toMatchObject({
        name: 'Policlínica Ulisses do Centro',
        type: 'POLICLINICA',
        phone: '6333159999',
        address: expect.stringContaining('Rua 12'),
        openingHours: 'Manhã, tarde e noite',
        cnesTypeCode: '02',
        latitude: -11.73,
        active: true,
      });
      // O gestor continua lotado: entra na unidade, agora com o número do CNES.
      const token = await t.login('gestora', 'Policlínica Ulisses do Centro', 'GESTOR');
      expect((await t.http().get('/api/auth/me').set(auth(token)).expect(200)).body.context.unitId).toBe(pendente.id);
      // A trilha da importação guarda a unidade completada.
      const hist = (await t.http().get('/api/admin/cnes/imports').set(auth(gestora)).expect(200)).body as { id: string; summary: Record<string, unknown> }[];
      expect(hist.find((i) => i.id === previaId)!.summary).toMatchObject({
        aplicado: { criadas: 0, atualizadas: 0, completadas: 1 },
        unidadeCompletada: { id: pendente.id, nome: 'Policlínica Ulisses do Centro', cnes: '2546434' },
      });
      // Na próxima busca, ela é uma unidade como as outras.
      const nova = await t.http().post('/api/admin/cnes/estabelecimentos/previa').set(auth(gestora)).send({ ibgeCode: '1709500' }).expect(200);
      expect(nova.body.pendente).toBeNull();
      expect(nova.body.rows.find((r: Row) => r.cnes === '2546434')).toMatchObject({ existing: { id: pendente.id }, sugestao: false });
      // A prévia sem unidade sem CNES não completa nada.
      expect((await apply(nova.body.importId, { completarPendente: '9695214' }).expect(422)).body.code).toBe('SEM_UNIDADE_PENDENTE');
    });

    it('com a escolha e o nome do CNES marcado, renomeia; sem a escolha, cria outra unidade e a sem CNES continua esperando (como hoje)', async () => {
      const farmacia = await db.unit.create({ data: { name: 'Farmácia Provisória', type: 'FARMACIA_CENTRAL', cnes: CNES_PENDENTE, ibgeCode: '1709500' } });
      const prev = await t.http().post('/api/admin/cnes/estabelecimentos/previa').set(auth(gestora)).send({ ibgeCode: '1709500' }).expect(200);
      expect(prev.body.pendente).toMatchObject({ id: farmacia.id, nome: 'Farmácia Provisória' });
      expect(prev.body.rows.filter((r: { sugestao: boolean }) => r.sugestao).map((r: Row) => r.cnes)).toEqual(['8395594']);
      const res = await apply(prev.body.importId, { cnes: ['8395594'], types: { '8395594': 'FARMACIA_CENTRAL' } }).expect(200);
      expect(res.body).toMatchObject({ created: ['Farmácia Central'], completada: null });
      expect((await db.unit.findUniqueOrThrow({ where: { id: farmacia.id } })).cnes).toBe(CNES_PENDENTE);
      expect((await db.unit.findUniqueOrThrow({ where: { cnes: '8395594' } })).id).not.toBe(farmacia.id);
      // Agora o estabelecimento da farmácia já é de outra unidade: escolhê-lo para a provisória é recusado.
      const outra = await t.http().post('/api/admin/cnes/estabelecimentos/previa').set(auth(gestora)).send({ ibgeCode: '1709500' }).expect(200);
      expect((await apply(outra.body.importId, { completarPendente: '8395594' }).expect(409)).body.code).toBe('CNES_EM_USO');
      // O privado que sobrou completa a provisória, com o nome do CNES.
      const ok = await apply(outra.body.importId, { completarPendente: '9695214', updateNames: true }).expect(200);
      const noCnes = outra.body.rows.find((r: Row) => r.cnes === '9695214').name as string;
      expect(noCnes).toMatch(/^Reavitta Centro de Saúde/);
      expect(ok.body.completada).toEqual({ id: farmacia.id, nome: noCnes, cnes: '9695214' });
      expect(await db.unit.findUniqueOrThrow({ where: { id: farmacia.id } })).toMatchObject({ type: 'FARMACIA_CENTRAL', cnes: '9695214' });
    });
  });

  describe('as linhas da prévia das planilhas no armazenamento e a vez do processo', () => {
    let db: Awaited<ReturnType<TenantsService['client']>>;
    let tenantId = '';
    let gestoraId = '';
    const previa = (rota: 'profissionais' | 'equipes', csv: string) => t.http().post(`/api/admin/cnes/${rota}/previa`).set(auth(gestora)).send({ csv });
    const chaveDe = (importId: string) => `cnes/${t.slug}/importacoes/${importId}.linhas`;
    /** O objeto guardado, linha a linha: cada linha termina em vírgula, menos a última. */
    const linhasGuardadas = async (importId: string) => {
      const linhas = (await t.app.get(StorageService).get(chaveDe(importId))).toString('utf8').split('\n');
      expect(linhas.map((l) => l.endsWith(','))).toEqual(linhas.map((_, i) => i < linhas.length - 1));
      return linhas.map((l) => JSON.parse(l.replace(/,$/, '')) as unknown);
    };

    beforeAll(async () => {
      const tenants = t.app.get(TenantsService);
      tenantId = (await tenants.resolve(t.slug)).id;
      db = await tenants.client(tenantId);
      gestoraId = (await db.user.findFirstOrThrow({ where: { cpf: demoFixtures.STAFF.find((s) => s.key === 'gestora')!.cpf } })).id;
    });

    it('a prévia guarda as linhas no armazenamento, o payload só o marcador, e responde o mesmo JSON de antes', async () => {
      const csv = ['nome;cbo;cnes;ine', 'Íris Armazenada Teste;515105;9000011;0000123457', 'Joel Armazenado Teste;515105;9000011;', 'Sem Unidade Teste;515105;1234567;'].join('\n');
      const res = await previa('profissionais', csv).expect(200);
      expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(Number(res.headers['content-length'])).toBe(Buffer.byteLength(res.text));
      // O mesmo objeto, na mesma ordem das chaves: só uma quebra de linha entre as linhas.
      expect(Object.keys(res.body)).toEqual(['importId', 'summary', 'rows', 'columns']);
      expect(res.text.replace(/\n/g, '')).toBe(JSON.stringify(res.body));
      expect(res.body.summary).toEqual({ linhas: 3, acessos: 0, existentes: 0, preCadastro: 2, erros: 1, semEquipe: 0 });
      expect(res.body.columns).toEqual(['cbo', 'cnes', 'ine', 'name']);
      expect(res.body.rows[0]).toEqual({
        line: 2,
        name: 'Íris Armazenada Teste',
        cpf: null,
        cns: null,
        cbo: '515105',
        cboLabel: 'Agente comunitário de saúde',
        cnes: '9000011',
        unitId: expect.any(String),
        unitName: 'UBS Centro',
        ine: '0000123457',
        teamFound: true,
        role: 'ACS',
        council: null,
        email: null,
        phone: null,
        status: 'pre_cadastro',
        errors: [],
      });
      const imp = await db.cnesImport.findUniqueOrThrow({ where: { id: res.body.importId } });
      expect(imp).toMatchObject({ kind: 'PROFISSIONAIS', source: 'planilha', status: 'PREVIA', summary: res.body.summary });
      expect(imp.payload).toEqual({ formato: 'linhas-v1', storageKey: chaveDe(res.body.importId), linhas: 3 });
      expect(await linhasGuardadas(res.body.importId)).toEqual(res.body.rows);
      // A aplicação lê as linhas guardadas e faz o mesmo de antes.
      const aplicado = await apply(res.body.importId, { createAccess: false }).expect(200);
      expect(aplicado.body).toEqual({
        access: [],
        linked: [],
        staged: ['Íris Armazenada Teste', 'Joel Armazenado Teste'],
        warnings: [],
        errors: ['linha 4: unidade com CNES 1234567 não cadastrada (importe os estabelecimentos antes)'],
      });
      const pendentes = (await t.http().get('/api/admin/cnes/pre-cadastro?q=Armazenad').set(auth(gestora)).expect(200)).body as { name: string; ine: string | null }[];
      expect(pendentes).toHaveLength(2);
      expect(Object.fromEntries(pendentes.map((p) => [p.name, p.ine]))).toEqual({ 'Íris Armazenada Teste': '0000123457', 'Joel Armazenado Teste': null });
      const hist = (await t.http().get('/api/admin/cnes/imports').set(auth(gestora)).expect(200)).body as { id: string; status: string; summary: object }[];
      expect(hist.find((i) => i.id === res.body.importId)).toMatchObject({ status: 'APLICADA', summary: { ...res.body.summary, aplicado: { acessos: 0, vinculados: 0, preCadastros: 2 } } });

      const eq = await previa('equipes', ['ine;tipo;nome;cnes', '0000777001;70;eSF Armazenada;9000011', '0000777002;99;Tipo Ruim;9000011'].join('\n')).expect(200);
      expect(eq.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(eq.text.replace(/\n/g, '')).toBe(JSON.stringify(eq.body));
      expect(eq.body.summary).toEqual({ linhas: 2, novas: 1, atualizar: 0, erros: 1 });
      expect((await db.cnesImport.findUniqueOrThrow({ where: { id: eq.body.importId } })).payload).toEqual({ formato: 'linhas-v1', storageKey: chaveDe(eq.body.importId), linhas: 2 });
      expect(await linhasGuardadas(eq.body.importId)).toEqual(eq.body.rows);
      expect((await apply(eq.body.importId).expect(200)).body).toEqual({ created: ['0000777001 eSF Armazenada'], updated: [] });
      expect(await db.team.findUniqueOrThrow({ where: { ine: '0000777001' } })).toMatchObject({ name: 'eSF Armazenada', typeCode: '70', source: 'planilha' });
    });

    it('a prévia gravada antes do armazenamento (as linhas no payload) se aplica na vez do processo, lida em páginas, até 30.000 linhas', async () => {
      const cargas = CargasDoProcesso.atual;
      const livre = () => expect([cargas.total, cargas.porTenant.get(tenantId)]).toEqual([0, undefined]);
      const csv = ['nome;cbo;cnes', 'Lia Formato Antigo;515105;9000011', 'Mauro Formato Antigo;515105;9000011', 'Nina Sem Unidade;515105;7654321'].join('\n');
      const nova = await previa('profissionais', csv).expect(200);
      // A mesma prévia como era gravada antes: as linhas no payload, sem o marcador nem o objeto guardado.
      const antiga = await db.cnesImport.create({ data: { kind: 'PROFISSIONAIS', source: 'planilha', summary: nova.body.summary, payload: { rows: nova.body.rows }, actorId: gestoraId } });
      // Ela também toma a vez do processo: com outra carga da instituição, 409 sem aplicar nada.
      const soltar = cargas.reservar(tenantId);
      try {
        expect((await apply(antiga.id, { createAccess: false }).expect(409)).body).toMatchObject({ code: 'IMPORTACAO_SERVIDOR_OCUPADO', message: MSG_ENVIO_DO_TENANT });
      } finally {
        soltar();
      }
      livre();
      expect((await db.cnesImport.findUniqueOrThrow({ where: { id: antiga.id } })).status).toBe('PREVIA');
      expect(await db.cnesProfessional.count({ where: { name: { endsWith: 'Formato Antigo' } } })).toBe(0);
      const deAntes = await apply(antiga.id, { createAccess: false }).expect(200);
      livre();
      expect(deAntes.body).toEqual({
        access: [],
        linked: [],
        staged: ['Lia Formato Antigo', 'Mauro Formato Antigo'],
        warnings: [],
        errors: ['linha 4: unidade com CNES 7654321 não cadastrada (importe os estabelecimentos antes)'],
      });
      expect((await apply(nova.body.importId, { createAccess: false }).expect(200)).body).toEqual(deAntes.body);
      // A aplicada de antes fica com o resumo da aplicação e o payload como estava.
      const gravada = await db.cnesImport.findUniqueOrThrow({ where: { id: antiga.id } });
      expect(gravada).toMatchObject({ status: 'APLICADA', summary: { ...nova.body.summary, aplicado: { acessos: 0, vinculados: 0, preCadastros: 2 } } });
      expect(gravada.payload).toEqual({ rows: nova.body.rows });

      // As linhas de antes vêm do banco em páginas de 1.000, na ordem da prévia: 2.500 linhas, as válidas nas bordas
      // das páginas.
      const [valida, comErro] = [nova.body.rows[0], nova.body.rows[2]] as { status: string }[];
      const bordas = [0, 999, 1000, 1999, 2000, 2499];
      const rows = Array.from({ length: 2500 }, (_, i) => (bordas.includes(i) ? { ...valida, line: i + 2, name: `Página Antiga ${i + 2} Teste` } : { ...comErro, line: i + 2 }));
      const paginada = await db.cnesImport.create({ data: { kind: 'PROFISSIONAIS', source: 'planilha', summary: nova.body.summary, payload: { rows }, actorId: gestoraId } });
      expect((await apply(paginada.id, { createAccess: false }).expect(200)).body).toEqual({
        access: [],
        linked: [],
        staged: bordas.map((i) => `Página Antiga ${i + 2} Teste`),
        warnings: [],
        errors: rows.filter((r) => r.status === 'erro').map((r) => `linha ${r.line}: unidade com CNES 7654321 não cadastrada (importe os estabelecimentos antes)`),
      });
      livre();

      // Com mais de 30.000 linhas (o teto de hoje), 422 antes de ler as linhas, e a prévia continua aberta.
      const eq = await previa('equipes', 'ine;tipo;nome;cnes\n0000777003;70;eSF Formato Antigo;9000011').expect(200);
      for (const [kind, linha] of [
        ['PROFISSIONAIS', comErro],
        ['EQUIPES', { ...eq.body.rows[0], status: 'erro', errors: ['tipo de equipe inválido'] }],
      ] as const) {
        const vencida = await db.cnesImport.create({ data: { kind, source: 'planilha', summary: {}, payload: {}, actorId: gestoraId } });
        await db.$executeRaw`UPDATE cnes_imports SET payload = jsonb_build_object('rows', (SELECT jsonb_agg(${JSON.stringify(linha)}::jsonb || jsonb_build_object('line', n + 1) ORDER BY n) FROM generate_series(1, 30001) AS n)) WHERE id = ${vencida.id}::uuid`;
        expect((await apply(vencida.id, { createAccess: false }).expect(422)).body).toMatchObject({
          code: 'PREVIA_VENCIDA',
          message: 'A prévia foi feita antes de uma atualização do sistema e tem mais de 30.000 linhas: separe a planilha em arquivos menores e faça a prévia de novo.',
        });
        livre();
        expect((await db.cnesImport.findUniqueOrThrow({ where: { id: vencida.id } })).status).toBe('PREVIA');
      }

      const antigaEq = await db.cnesImport.create({ data: { kind: 'EQUIPES', source: 'planilha', summary: eq.body.summary, payload: { rows: eq.body.rows }, actorId: gestoraId } });
      expect((await apply(antigaEq.id).expect(200)).body).toEqual({ created: ['0000777003 eSF Formato Antigo'], updated: [] });
      expect((await apply(eq.body.importId).expect(200)).body).toEqual({ created: [], updated: ['0000777003 eSF Formato Antigo'] });
      livre();
    });

    it('dez prévias de 29.999 profissionais com CPF e INE deixam menos de 40 MiB presos (as consultas vão em pedaços)', async () => {
      // CPF (11 algarismos, inválidos de propósito) e INE (10 algarismos) distintos em todas as linhas: as listas de
      // CPF e de INE vão ao banco em pedaços de 1.000, e os argumentos que o Prisma guarda (das últimas 100 chamadas)
      // ficam pequenos.
      const num = (i: number, w: number) => String(i).padStart(w, '0');
      const csv = ['nome;cbo;cnes;cpf;ine', ...Array.from({ length: 29_999 }, (_, i) => `Pessoa Anel ${num(i, 6)};225125;9000011;9${num(i, 10)};8${num(i, 9)}`)].join('\n');
      setFlagsFromString('--expose-gc');
      const gc = runInNewContext('gc') as () => void;
      // As respostas ficam dentro da função (a última não fica presa no quadro do teste), e o cliente HTTP do teste
      // solta as que leu nas voltas seguintes do laço de eventos: a medida vem depois de uma pausa.
      const dezPrevias = async () => {
        for (let k = 0; k < 10; k++) expect((await previa('profissionais', csv).expect(200)).body.summary.linhas).toBe(29_999);
      };
      const heapDepoisDaPausa = async () => {
        await new Promise((ok) => setTimeout(ok, 500));
        gc();
        gc();
        return process.memoryUsage().heapUsed;
      };
      const antes = await heapDepoisDaPausa();
      await dezPrevias();
      const retido = ((await heapDepoisDaPausa()) - antes) / 1048576;
      console.log(`[anel do CNES] preso depois de 10 prévias: ${retido.toFixed(1)} MiB`);
      expect(retido).toBeLessThan(40);
    }, 120_000);

    it('a aplicação das equipes tem o prazo das cargas grandes, não os 5 s do Prisma', async () => {
      const eq = await previa('equipes', 'ine;tipo;nome;cnes\n0000777012;70;eSF Do Prazo;9000011').expect(200);
      // Outra transação segura a trilha por 6 s: a aplicação espera por ela no fim e termina, sem 409 pelo prazo.
      let travou = () => {};
      const travada = new Promise<void>((ok) => (travou = ok));
      const segurar = db.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('omnisaude_audit_chain'))`;
          travou();
          await new Promise((ok) => setTimeout(ok, 6_000));
        },
        { timeout: 30_000 },
      );
      await travada;
      const inicio = Date.now();
      const aplicada = apply(eq.body.importId);
      expect((await aplicada).body).toEqual({ created: ['0000777012 eSF Do Prazo'], updated: [] });
      expect(Date.now() - inicio).toBeGreaterThan(5_000);
      await segurar;
    }, 60_000);

    it('as prévias e a aplicação tomam a vez do processo e a soltam no fim, com sucesso ou erro', async () => {
      const cargas = CargasDoProcesso.atual;
      const livre = () => expect([cargas.total, cargas.porTenant.get(tenantId)]).toEqual([0, undefined]);
      const csvP = 'nome;cbo;cnes\nOtto Na Vez Teste;515105;9000011';
      const csvE = 'ine;tipo;nome;cnes\n0000777009;70;eSF Na Vez;9000011';
      const aberta = await previa('profissionais', csvP).expect(200);
      livre();
      // Com outra carga da instituição (uma importação da migração, da SIGTAP ou da vigilância) e com o processo no
      // teto (duas cargas de outras instituições): 409, sem ler a planilha nem aplicar; a prévia continua aberta.
      for (const [ocupar, message] of [
        [() => [cargas.reservar(tenantId)], MSG_ENVIO_DO_TENANT],
        [() => [cargas.reservar('outra-instituicao-a'), cargas.reservar('outra-instituicao-b')], MSG_SERVIDOR_OCUPADO],
      ] as const) {
        const soltar = ocupar();
        try {
          for (const [rota, csv] of [
            ['profissionais', csvP],
            ['equipes', csvE],
          ] as const)
            expect((await previa(rota, csv).expect(409)).body).toMatchObject({ code: 'IMPORTACAO_SERVIDOR_OCUPADO', message });
          expect((await apply(aberta.body.importId, { createAccess: false }).expect(409)).body).toMatchObject({ code: 'IMPORTACAO_SERVIDOR_OCUPADO', message });
        } finally {
          soltar.forEach((s) => s());
        }
        livre();
        expect((await db.cnesImport.findUniqueOrThrow({ where: { id: aberta.body.importId } })).status).toBe('PREVIA');
      }
      expect(await db.team.findUnique({ where: { ine: '0000777009' } })).toBeNull();

      // A vez é solta depois do 200, do 409 e dos 422. O 400 vem da validação, antes de o serviço tomar a vez.
      await apply(aberta.body.importId, { createAccess: false }).expect(200);
      livre();
      expect((await apply(aberta.body.importId, { createAccess: false }).expect(409)).body.code).toBe('IMPORTACAO_FECHADA');
      livre();
      expect((await previa('equipes', 'curta').expect(400)).body.code).toBe('VALIDACAO');
      livre();
      for (const rota of ['profissionais', 'equipes'] as const) {
        const controle = await previa(rota, rota === 'profissionais' ? `${csvP}\nPaulo\x01 Teste;515105;9000011` : `${csvE}\n0000777010;70;eSF\x00;9000011`).expect(422);
        expect(controle.body).toMatchObject({ code: 'PLANILHA_INVALIDA', message: 'A linha 3 da planilha tem um caractere de controle: salve de novo como CSV e envie.' });
        livre();
      }
      const semValidas = await previa('equipes', 'ine;tipo;nome;cnes\n0000777011;99;Tipo Ruim;9000011').expect(200);
      livre();
      expect((await apply(semValidas.body.importId).expect(422)).body.code).toBe('NADA_A_IMPORTAR');
      livre();
      // O objeto guardado que não confere com o total do marcador (cortado): 422, e a prévia continua aberta.
      const cortada = await previa('profissionais', `${csvP}\nQuitéria Na Vez Teste;515105;9000011`).expect(200);
      const guardado = await t.app.get(StorageService).get(chaveDe(cortada.body.importId));
      await t.app.get(StorageService).put(chaveDe(cortada.body.importId), guardado.subarray(0, guardado.indexOf(0x0a)), 'application/x-ndjson');
      expect((await apply(cortada.body.importId, { createAccess: false }).expect(422)).body).toMatchObject({
        code: 'PREVIA_INCOMPLETA',
        message: 'As linhas guardadas desta prévia não conferem: faça a prévia de novo.',
      });
      livre();
      expect((await db.cnesImport.findUniqueOrThrow({ where: { id: cortada.body.importId } })).status).toBe('PREVIA');
    });
  });

  it('é exclusivo dos papéis de cadastro', async () => {
    const medica = await t.login('medica', 'UBS Centro', 'MEDICO');
    await t.http().post('/api/admin/cnes/estabelecimentos/previa').set(auth(medica)).send({ ibgeCode: '1709500' }).expect(403);
    await t.http().get('/api/admin/cnes/pre-cadastro').set(auth(medica)).expect(403);
    await t.http().get('/api/admin/teams').set(auth(medica)).expect(403);
  });
});
