import { PEDIDOS_SIMULADOS_IA } from '@omnisaude/ai-engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { ProvedorIaRelatorios } from '../src/modules/relatorios/ia/provedor';
import { pgAvailable, startTestApp, type TestApp } from './harness';

/**
 * O modelo simulado da IA de relatórios (OMNI_AI_SIMULADO=1 fora da produção; docs/RELATORIOS.md, "Modelo simulado"):
 * a API sobe sem chave do provedor e responde aos pedidos de exemplo (PEDIDOS_SIMULADOS_IA) pelo caminho de verdade (o
 * esquema, a conferência, o registro e a trilha). Que a produção ignora o simulado está em relatorios-ia.test.ts.
 */
const enabled = await pgAvailable();

describe.runIf(enabled)('relatórios: modelo simulado da IA (OMNI_AI_SIMULADO=1)', () => {
  let t: TestApp;
  let gestora: string;
  let provedor: ProvedorIaRelatorios;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const montar = (pedido: string) => t.http().post('/api/relatorios/ia/montar').set(auth(gestora)).send({ pedido });

  beforeAll(async () => {
    t = await startTestApp('relatoriosiasim', { OMNI_AI_SIMULADO: '1', ANTHROPIC_API_KEY: '' });
    gestora = await t.login('gestora', undefined, 'GESTOR');
    provedor = t.app.get(ProvedorIaRelatorios);
    const plataforma = (await t.http().post('/api/platform/login').send({ email: 'plataforma@omnisaude.dev', password: 'OmniSaude2026' }).expect(200)).body.token;
    const tenantId = (await t.app.get(TenantsService).resolve(t.slug)).id;
    await t
      .http()
      .patch(`/api/platform/tenants/${tenantId}`)
      .set(auth(plataforma))
      .send({ settings: { iaRelatoriosEnabled: true } })
      .expect(200);
  }, 240_000);

  afterAll(async () => {
    delete process.env.OMNI_AI_SIMULADO;
    await t?.close();
  });

  it('sobe sem chave do provedor, com o simulado, e o catálogo mostra a IA disponível', async () => {
    expect(provedor.simulado).toBe(true);
    expect(provedor.cliente).not.toBeNull();
    expect((await t.http().get('/api/relatorios/catalogo').set(auth(gestora)).expect(200)).body.ia).toMatchObject({ disponivel: true, motivo: null });
  });

  it('cada pedido de exemplo devolve o que a lista diz, pela rota de verdade', async () => {
    provedor.prazoMs = 300;
    const resultado = async (pedido: string) => {
      const r = await montar(pedido);
      return { status: r.status, body: r.body };
    };
    const r = Object.fromEntries(await Promise.all(PEDIDOS_SIMULADOS_IA.map(async (p) => [p.exemplo, await resultado(p.exemplo)] as const)));
    expect(r['simular erro do provedor']).toMatchObject({ status: 503, body: { code: 'IA_INDISPONIVEL', details: { motivo: 'PROVEDOR' } } });
    expect(r['simular recusa']).toMatchObject({ status: 422, body: { code: 'IA_RECUSOU' } });
    expect(r['simular demora']).toMatchObject({ status: 503, body: { code: 'IA_DEMOROU' } });
    expect(r['agendamentos do paciente de CPF 529.982.247-25']).toMatchObject({
      status: 200,
      body: { situacao: 'montado', mascaras: { cpf: 1 }, pedidoEnviado: 'agendamentos do paciente de CPF [CPF_1]', especificacao: { filtros: [{ campo: 'paciente_cpf', operador: 'igual', valores: ['52998224725'] }] } },
    });
    expect(r['agendamentos da Dra. Ana Lima este mês']).toMatchObject({ status: 200, body: { situacao: 'montado', pendencias: [{ campo: 'profissional', rotulo: 'Profissional' }] } });
    expect(r['agendamentos do mês passado por profissional, com as faltas']).toMatchObject({
      status: 200,
      body: { situacao: 'montado', tentativas: 1, modelo: 'fake', especificacao: { fonte: 'agendamentos', modo: 'sintetico', periodo: { tipo: 'relativo', unidade: 'mes', de: -1, ate: -1 } } },
    });
    expect(r['faltas por profissional este mês']).toMatchObject({ status: 200, body: { situacao: 'montado', especificacao: { filtros: [{ campo: 'nao_compareceu', valores: [true] }] } } });
    expect(r['encaminhamentos por destino e situação']).toMatchObject({ status: 200, body: { situacao: 'montado', especificacao: { fonte: 'referencias' } } });
    expect(r['atendimentos por situação da revisão do preceptor']).toMatchObject({ status: 200, body: { situacao: 'montado', especificacao: { fonte: 'atendimentos' } } });
    expect(r['cotas por unidade']).toMatchObject({ status: 200, body: { situacao: 'montado', tentativas: 2, especificacao: { fonte: 'vagas' } } });
    expect(r['quero um relatório']).toMatchObject({ status: 200, body: { situacao: 'esclarecer', especificacao: null } });
    expect(r['qualquer outro pedido']).toMatchObject({ status: 200, body: { situacao: 'fora_do_escopo', motivo: expect.stringContaining('modelo simulado') } });
  });
});
